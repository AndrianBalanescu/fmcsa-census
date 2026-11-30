#!/usr/bin/env python3
"""
TransparentDOT Pipeline — FMCSA Carrier Profile & Safety Ingest Pipeline.

Generates 2 ultra-optimized, high-density Parquet files for CDN hosting:
  1. carriers_details.parquet (~110 MB): 46-column profile (31 census + 10
     authority/insurance + 3 OOS/revocation + 2 computed). Field coverage vs the
     official QCMobile API covers 46 of 53 snapshot fields (87%) in bulk + 24
     fields beyond it (OOS orders from Socrata p2mt-9ige match the official API).
     - Identification & Status (legal name, DBA, MC/dockets, state)
     - Operating Authorities (Common, Contract, Broker statuses)
     - Insurance Policies (BIPD, Bond, Cargo on file + required flags)
     - Contacts, Addresses, Officers
     - Fleet, Drivers, CDL, MCS-150 biennial status
     - Safety Ratings & Federal Audit Dates
  2. safety.parquet (~8 MB): Rolling 24-month inspections, crashes, violations,
                            and exact driver/vehicle OOS rates vs. national averages.
"""

import argparse
import gzip
import hashlib
import json
import os
import sys
import time
import urllib.request
import zlib
from datetime import datetime, timedelta, timezone
import duckdb

try:
    from ingest.carrier_insights import generate_carrier_insights
except ImportError:
    from carrier_insights import generate_carrier_insights

DATA_DIR = "data"
RAW_DIR = os.path.join(DATA_DIR, "raw")
OUT_DIR = os.path.join(DATA_DIR, "export")

SOURCES = {
    "census": "https://data.transportation.gov/api/views/az4n-8mr2/rows.csv?accessType=DOWNLOAD",
    "crashes": "https://data.transportation.gov/api/views/aayw-vxb3/rows.csv?accessType=DOWNLOAD",
    "inspections": "https://data.transportation.gov/api/views/fx4q-ay7w/rows.csv?accessType=DOWNLOAD",
    "carrier_awh": "https://data.transportation.gov/api/views/6eyk-hxee/rows.csv?accessType=DOWNLOAD",
    "oos_orders": "https://data.transportation.gov/api/views/p2mt-9ige/rows.csv?accessType=DOWNLOAD",
    # NOTE: wb4f-neki is "Motus RevokeSuspend – All With History" — operating-authority
    # suspension orders (~34k rows: involuntary/voluntary suspension notices), NOT the
    # sa6p-acbp "Revocation - All With History" dataset (1.5M rows) referenced by
    # registry/rulebook/v1.yaml rule no_involuntary_revocation. Distinct FMCSA
    # datasets; auth_revocations below counts suspension orders from wb4f-neki.
    "revocations": "https://data.transportation.gov/api/views/wb4f-neki/rows.csv?accessType=DOWNLOAD",
    # Roadside unit records (tractor VIN, plate, report number) for the VIN/plate index.
    "roadside_units": "https://data.transportation.gov/api/views/rbkj-cgst/rows.csv?accessType=DOWNLOAD",
}

SOURCE_IDS = {
    "census": "az4n-8mr2",
    "crashes": "aayw-vxb3",
    "inspections": "fx4q-ay7w",
    "carrier_awh": "6eyk-hxee",
    "oos_orders": "p2mt-9ige",
    "revocations": "wb4f-neki",
    "roadside_units": "rbkj-cgst",
}

SOURCE_PATHS = {
    "census": os.path.join(DATA_DIR, "census_raw.csv"),
    "crashes": os.path.join(RAW_DIR, "crashes.csv"),
    "inspections": os.path.join(RAW_DIR, "inspections.csv"),
    "carrier_awh": os.path.join(RAW_DIR, "carrier_awh.csv"),
    "oos_orders": os.path.join(RAW_DIR, "oos_orders.csv"),
    "revocations": os.path.join(RAW_DIR, "revocations.csv"),
    "roadside_units": os.path.join(RAW_DIR, "roadside_units.csv"),
}


def _download_stream(url, target_path, max_retries=5):
    """Download a large file with gzip transport, streaming decompression, and retry logic."""
    temporary = target_path + ".part"
    headers = {
        "User-Agent": "TransparentDOT/1.0",
        "Accept-Encoding": "gzip, deflate",
    }
    for attempt in range(1, max_retries + 1):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=180) as response:
                encoding = response.headers.get("Content-Encoding", "").lower()
                is_gzip = "gzip" in encoding
                is_deflate = "deflate" in encoding

                with open(temporary, "wb") as output:
                    if is_gzip:
                        decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
                    elif is_deflate:
                        decompressor = zlib.decompressobj(-zlib.MAX_WBITS)
                    else:
                        decompressor = None

                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        if decompressor:
                            output.write(decompressor.decompress(chunk))
                        else:
                            output.write(chunk)

                    if decompressor:
                        output.write(decompressor.flush())

            os.replace(temporary, target_path)
            return True
        except Exception as e:
            if os.path.exists(temporary):
                try:
                    os.remove(temporary)
                except OSError:
                    pass
            if attempt == max_retries:
                print(f"  [source] Download failed after {max_retries} attempts: {e}")
                raise
            backoff = attempt * 5
            print(f"  [source] Transient download failure ({e}); retrying in {backoff}s (attempt {attempt}/{max_retries})...")
            time.sleep(backoff)


def refresh_sources(force=False):
    """Download only FMCSA source files whose public rowsUpdatedAt changed."""
    state_file = os.path.join(OUT_DIR, "source_versions.json")
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
            previous = saved_state.get("sources", saved_state)
    except (OSError, ValueError):
        previous = {}

    current = {}
    for name, dataset_id in SOURCE_IDS.items():
        metadata = None
        last_err = None
        for attempt in range(1, 4):
            try:
                req = urllib.request.Request(
                    f"https://data.transportation.gov/api/views/{dataset_id}.json",
                    headers={"Accept": "application/json"},
                )
                with urllib.request.urlopen(req, timeout=30) as response:
                    metadata = json.load(response)
                break
            except urllib.error.HTTPError as e:
                # Socrata returns transient 410/429/5xx during maintenance and
                # rate-limit windows; the hourly cron retries at the next slot,
                # but killing the run on a single poll failure leaves the data
                # stale with no signal difference from a genuine outage.
                last_err = e
                if e.code in (410, 429, 500, 502, 503, 504) and attempt < 3:
                    import time as _time
                    _time.sleep(15 * attempt)
                    continue
                raise
        if metadata is None:
            raise RuntimeError(f"Socrata metadata for {name} unreachable after retries: {last_err}")
        version = metadata.get("rowsUpdatedAt") or metadata.get("dataUpdatedAt")
        if not version:
            raise RuntimeError(f"FMCSA metadata for {name} did not contain an update timestamp")
        current[name] = version

    changed = force or any(previous.get(name) != version for name, version in current.items())
    if not changed:
        # Sources unchanged at FMCSA — but a fresh runner has no raw CSVs at all
        # (only data/export restores from the release; data/raw is not tracked).
        # A full rebuild branch (schema_stale etc.) that falls through would then
        # die on a missing roadside_units.csv. Fetch exactly the missing files.
        missing = [name for name, path in SOURCE_PATHS.items() if not os.path.exists(path)]
        if not missing:
            print("  [freshness] All FMCSA source datasets are unchanged and raw sources cached; skipping ETL and downloads.")
            return False, current
        print(f"  [freshness] Sources unchanged, but {len(missing)} cached raw file(s) missing: {missing}")
        for name in missing:
            target = SOURCE_PATHS[name]
            os.makedirs(os.path.dirname(target), exist_ok=True)
            print(f"  [source] Restoring missing cached file {name} (${SOURCE_IDS[name]}) ...")
            _download_stream(SOURCES[name], target)
        return False, current

    # A changed source requires a coherent rebuild of the coupled Parquet outputs.
    # Reuse cached sources when present; fetch every missing source file on the runner.
    for name, dataset_id in SOURCE_IDS.items():
        target = SOURCE_PATHS[name]
        if not force and previous.get(name) == current[name] and os.path.exists(target):
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        print(f"  [source] Downloading {name} ({current[name]}) ...")
        _download_stream(SOURCES[name], target)

    return True, current


def save_source_versions(versions):
    state_file = os.path.join(OUT_DIR, "source_versions.json")
    os.makedirs(DATA_DIR, exist_ok=True)
    temporary_state = state_file + ".part"
    with open(temporary_state, "w", encoding="utf-8") as f:
        json.dump({"sources": versions, "checked_at": datetime.now(timezone.utc).isoformat()}, f, indent=2)
    os.replace(temporary_state, state_file)


def _sql_string(value):
    return value.replace("'", "''")


_OOS_SHAPE_CACHE = {}


def assert_oos_source_shape(con, oos_csv):
    """Detect and quarantine structurally shifted rows in the raw OOS file.

    p2mt-9ige is read with `all_varchar=true, ignore_errors=true` so one bad row
    can never abort a 2.2M-row ingest. The cost of that tolerance: a row whose
    fields have SHIFTED (an unescaped quote pushing a status word into
    RESCIND_DATE) is read as if it were well-formed, and would then be used as
    ground truth for oos_date.

    Measured on the 2026-10-25 file: 118 of 402,957 rows are shifted this way,
    all of them INACTIVE. They are dropped by the ACTIVE filter anyway, so
    nothing wrong shipped — but that was luck, not a guard. One ACTIVE row among
    them could publish a fabricated oos_date or hide a real one.

    So this does two things:
      1. Returns a SQL predicate marking a row as `shifted`, which the
         derivation below uses to EXCLUDE those rows explicitly, rather than
         relying on a downstream filter catching them by accident.
      2. Fails the build if any shifted row is ACTIVE, because dropping an
         actively-effective order would silently hide a real one.

    A shift signature is unambiguous: no legitimate row carries a STATUS value
    ('ACTIVE'/'INACTIVE') in RESCIND_DATE, a parseable date in OOS_REASON, or a
    non-empty unparseable OOS_DATE.
    """
    shifted_predicate = """(
        upper(trim(coalesce(rescind_date,''))) IN ('ACTIVE','INACTIVE')
        OR try_strptime(trim(coalesce(oos_reason,'')),'%Y-%m-%d') IS NOT NULL
        OR (nullif(trim(coalesce(oos_date,'')),'') IS NOT NULL
            AND try_strptime(trim(oos_date),'%Y-%m-%d') IS NULL)
    )"""
    cache_key = (id(con), os.path.abspath(oos_csv), os.path.getmtime(oos_csv))
    if cache_key in _OOS_SHAPE_CACHE:
        return _OOS_SHAPE_CACHE[cache_key]

    total, shifted, shifted_active = con.execute(f"""
        SELECT count(*),
               count(*) FILTER (WHERE {shifted_predicate}),
               count(*) FILTER (WHERE {shifted_predicate} AND upper(trim(coalesce(status,''))) = 'ACTIVE')
        FROM read_csv('{_sql_string(oos_csv)}', header=true, all_varchar=true, ignore_errors=true)
    """).fetchone()

    if shifted_active:
        raise RuntimeError(
            f"OOS source shape moved: {shifted_active} of {shifted} structurally shifted "
            "rows are ACTIVE. Their fields no longer line up with the header, so oos_date "
            "cannot be derived from them correctly, and dropping them could hide a live "
            "order. Refusing to build — inspect the raw CSV before re-running."
        )
    if shifted:
        print(
            f"  [validate] {shifted:,} of {total:,} raw OOS rows are structurally shifted "
            f"(unescaped quotes); all are INACTIVE and are excluded from derivation."
        )
    else:
        print(f"  [validate] OOS source shape intact ({total:,} rows, 0 shifted)")
    _OOS_SHAPE_CACHE[cache_key] = shifted_predicate
    return shifted_predicate


def build_change_ledger(con, census_csv, awh_csv, crash_csv, insp_csv, previous_snapshot, snapshot_path, out_parquet, previous_versions=None):
    """Build a 30-day event feed and field-level carrier snapshot diffs."""
    observed = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S+00")
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y%m%d")
    parts = []

    # These event rows are keyed by FMCSA stable IDs; event date is separate from source change time.
    if os.path.exists(crash_csv):
        parts.append(f"""SELECT 'crash:'||CAST(crash_id AS VARCHAR) change_id,
          try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,CAST(NULL AS VARCHAR) st,
          'crash' category,'crash_record_changed' change_type,'Crash record changed in FMCSA source' title,
          'Source update date and crash report date are distinct.' description,
          try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC' source_updated_at,
          try_strptime(nullif(trim(report_date),''),'%Y%m%d') event_date,CAST(NULL AS VARCHAR) old_value,
          concat('Fatalities: ',coalesce(nullif(trim(fatalities),''),'Not reported'),'; injuries: ',coalesce(nullif(trim(injuries),''),'Not reported'),'; tow-away: ',coalesce(nullif(trim(tow_away),''),'Not reported')) new_value,
          '{observed}'::TIMESTAMPTZ first_observed_at,'aayw-vxb3' source_dataset
          FROM read_csv('{_sql_string(crash_csv)}',header=true,all_varchar=true,ignore_errors=true)
          WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            AND (try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC') >= (try_strptime('{cutoff}','%Y%m%d') AT TIME ZONE 'UTC')""")
    if os.path.exists(insp_csv):
        parts.append(f"""SELECT 'inspection:'||CAST(inspection_id AS VARCHAR) change_id,
          try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,CAST(NULL AS VARCHAR) st,
          'inspection' category,'inspection_record_changed' change_type,'Inspection record changed in FMCSA source' title,
          concat('Level: ',coalesce(nullif(trim(insp_level_id),''),'Not reported'),'; driver OOS: ',coalesce(nullif(trim(driver_oos_total),''),'Not reported'),'; vehicle OOS: ',coalesce(nullif(trim(vehicle_oos_total),''),'Not reported')) description,
          try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC' source_updated_at,
          try_strptime(nullif(trim(insp_date),''),'%Y%m%d') event_date,CAST(NULL AS VARCHAR) old_value,
          concat('Level ',coalesce(nullif(trim(insp_level_id),''),'Not reported'),'; violations ',coalesce(nullif(trim(viol_total),''),'Not reported')) new_value,
          '{observed}'::TIMESTAMPTZ first_observed_at,'fx4q-ay7w' source_dataset
          FROM read_csv('{_sql_string(insp_csv)}',header=true,all_varchar=true,ignore_errors=true)
          WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            AND (try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC') >= (try_strptime('{cutoff}','%Y%m%d') AT TIME ZONE 'UTC')""")

    # Snapshot contains comparison fields only; never copy names, addresses, phones or email into the history artifact.
    snapshot_sql=f"""SELECT try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,
      nullif(trim(c.phy_state),'') st,nullif(trim(c.status_code),'') status,
      nullif(trim(c.carrier_operation),'') op_type,nullif(trim(c.mcs150_date),'') mcs150_date,
      nullif(trim(c.add_date),'') add_date,nullif(trim(c.hm_ind),'') hazmat_indicator,nullif(trim(c.crgo_genfreight),'') general_freight,
      nullif(trim(a.common_stat),'') common_auth,nullif(trim(a.contract_stat),'') contract_auth,nullif(trim(a.broker_stat),'') broker_auth,
      nullif(trim(a.bipd_file),'') bipd_on_file,nullif(trim(a.bond_file),'') bond_on_file,nullif(trim(a.cargo_file),'') cargo_file,
      try_cast(nullif(trim(a.min_cov_amount),'') AS INTEGER) bipd_required_amount,try_cast(nullif(trim(c.power_units),'') AS INTEGER) power_units,
      try_cast(nullif(trim(c.truck_units),'') AS INTEGER) truck_units,try_cast(nullif(trim(c.total_drivers),'') AS INTEGER) drivers,
      try_cast(nullif(trim(c.total_cdl),'') AS INTEGER) cdl_drivers,nullif(trim(c.safety_rating),'') safety_rating
      FROM read_csv('{_sql_string(census_csv)}',header=true,all_varchar=true,ignore_errors=true) c
      LEFT JOIN (SELECT * EXCLUDE(rn) FROM (SELECT *,row_number() OVER(
        PARTITION BY try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)
        ORDER BY common_stat,contract_stat,broker_stat,bipd_file,min_cov_amount,bond_file,cargo_file) rn
        FROM read_csv('{_sql_string(awh_csv)}',header=true,all_varchar=true,ignore_errors=true) WHERE true) WHERE rn=1) a
        ON try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER)=try_cast(regexp_replace(coalesce(a.dot_number,''),'[^0-9]','','g') AS UINTEGER)
      WHERE try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL AND c.status_code IN ('A','P')"""
    con.execute(f"COPY ({snapshot_sql}) TO '{_sql_string(snapshot_path)}' (FORMAT PARQUET,COMPRESSION ZSTD)")

    all_status_path=snapshot_path+'.all-status'
    status_sql=f"""SELECT try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,nullif(trim(status_code),'') status
      FROM read_csv('{_sql_string(census_csv)}',header=true,all_varchar=true,ignore_errors=true)
      WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL AND status_code IN ('A','P','I')"""
    con.execute(f"COPY ({status_sql}) TO '{_sql_string(all_status_path)}' (FORMAT PARQUET,COMPRESSION ZSTD)")

    # A first run establishes a baseline, rather than pretending all 2.2M existing carriers are new.
    if previous_snapshot and os.path.exists(previous_snapshot):
        fields=[('status','carrier_status','Operating status changed'),('op_type','operations','Carrier operation changed'),('mcs150_date','registration','MCS-150 date changed'),('hazmat_indicator','operations','Hazmat indicator changed'),
          ('general_freight','operations','General freight indicator changed'),('common_auth','authority','Common authority changed'),('contract_auth','authority','Contract authority changed'),
          ('broker_auth','authority','Broker authority changed'),('bipd_on_file','insurance','BIPD filing changed'),('bond_on_file','insurance','Bond filing changed'),
          ('cargo_file','insurance','Cargo filing changed'),('bipd_required_amount','insurance','Required BIPD amount changed'),('power_units','fleet','Power units changed'),
          ('truck_units','fleet','Straight trucks changed'),('drivers','fleet','Driver count changed'),('cdl_drivers','fleet','CDL driver count changed'),
          ('safety_rating','safety_rating','Safety rating changed')]
        for field,category,title in fields:
            parts.append(f"""SELECT 'profile:'||CAST(c.dot AS VARCHAR)||':{field}:'||hash(coalesce(CAST(p.{field} AS VARCHAR),'∅')||'→'||coalesce(CAST(c.{field} AS VARCHAR),'∅')) change_id,
              c.dot,c.st,'{category}' category,'{field}_changed' change_type,'{title}' title,
              'Observed by comparing successive FMCSA snapshots; effective date not supplied.' description,
              CAST(NULL AS TIMESTAMPTZ) source_updated_at,CAST(NULL AS TIMESTAMP) event_date,CAST(p.{field} AS VARCHAR) old_value,CAST(c.{field} AS VARCHAR) new_value,
              '{observed}'::TIMESTAMPTZ first_observed_at,'az4n-8mr2+6eyk-hxee' source_dataset
              FROM read_parquet('{_sql_string(snapshot_path)}') c JOIN read_parquet('{_sql_string(previous_snapshot)}') p USING(dot)
              WHERE p.{field} IS DISTINCT FROM c.{field}""")
        if os.path.exists(previous_snapshot+'.all-status'):
            parts.append(f"""SELECT 'profile:status:'||CAST(p.dot AS VARCHAR)||':'||p.status||'→'||c.status change_id,
              p.dot,CAST(NULL AS VARCHAR) st,'carrier_status' category,
              CASE WHEN p.status IN ('A','P') AND c.status='I' THEN 'carrier_deactivated' ELSE 'carrier_reactivated' END change_type,
              CASE WHEN p.status IN ('A','P') AND c.status='I' THEN 'Carrier status changed to inactive' ELSE 'Carrier returned to active/pending' END title,
              'Inferred by comparing successive census status snapshots; effective date not supplied.' description,
              CAST(NULL AS TIMESTAMPTZ) source_updated_at,CAST(NULL AS TIMESTAMP) event_date,p.status old_value,c.status new_value,
              '{observed}'::TIMESTAMPTZ first_observed_at,'az4n-8mr2' source_dataset
              FROM read_parquet('{_sql_string(previous_snapshot+'.all-status')}') p JOIN read_parquet('{_sql_string(all_status_path)}') c USING(dot)
              WHERE p.status IS DISTINCT FROM c.status AND ((p.status IN ('A','P') AND c.status='I') OR (p.status='I' AND c.status IN ('A','P')))""")
    if not parts:
        # Legitimate state on a first run: no prior snapshot to diff against and
        # no crash/inspection rows inside the 30-day window. That is a baseline,
        # not an error — write an empty ledger so downstream consumers still get
        # a well-formed artifact, and say plainly why it is empty.
        print("  [change-feed] No events in the current window and no prior snapshot:")
        print("  [change-feed] writing an EMPTY ledger (baseline run, not an error).")
        con.execute(f"""COPY (SELECT CAST(NULL AS VARCHAR) change_id,
          CAST(NULL AS UINTEGER) dot, CAST(NULL AS VARCHAR) st,
          CAST(NULL AS VARCHAR) category, CAST(NULL AS VARCHAR) change_type,
          CAST(NULL AS VARCHAR) title, CAST(NULL AS VARCHAR) description,
          CAST(NULL AS TIMESTAMPTZ) source_updated_at, CAST(NULL AS TIMESTAMP) event_date,
          CAST(NULL AS VARCHAR) old_value, CAST(NULL AS VARCHAR) new_value,
          CAST(NULL AS TIMESTAMPTZ) first_observed_at, CAST(NULL AS VARCHAR) source_dataset
          WHERE false) TO '{_sql_string(out_parquet)}' (FORMAT PARQUET,COMPRESSION ZSTD)""")
        print("  done: 0 changes (baseline ledger established)")
        return
    existing=f"UNION ALL SELECT * FROM read_parquet('{_sql_string(out_parquet)}')" if os.path.exists(out_parquet) else ''
    # ORDER BY is load-bearing, not cosmetic. Without it DuckDB writes rows in
    # whatever order the window functions produced, so two runs over identical
    # input produce two different files and therefore two different SHA-256
    # values in meta.json (measured: same 271,875 rows, different bytes; adding
    # this ORDER BY made two consecutive builds byte-identical). Every offline
    # client keys its cache on that hash, so an unstable hash invalidates a
    # complete 190 MB download after a refresh that changed nothing.
    con.execute(f"""COPY (WITH combined AS ({' UNION ALL '.join(parts)} {existing}),ranked AS (
      SELECT *,min(first_observed_at) OVER(PARTITION BY change_id) first_seen,
        row_number() OVER(PARTITION BY change_id ORDER BY source_updated_at DESC NULLS LAST,first_observed_at ASC) rn
      FROM combined WHERE coalesce(source_updated_at,first_observed_at)>=current_timestamp-INTERVAL 30 DAY)
      SELECT change_id,dot,st,category,change_type,title,description,source_updated_at,event_date,old_value,new_value,first_seen first_observed_at,source_dataset
      FROM ranked WHERE rn=1
      ORDER BY change_id, source_dataset) TO '{_sql_string(out_parquet+'.part')}' (FORMAT PARQUET,COMPRESSION ZSTD)""")
    os.replace(out_parquet+'.part',out_parquet)
    count=con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  done: {count:,} changes in rolling 30-day feed")

def get_24_month_cutoff():
    cutoff = datetime.now() - timedelta(days=731)
    return cutoff.strftime("%Y%m%d")

def build_carriers_details(con, census_csv, awh_csv, oos_csv, rev_csv, out_parquet):
    print("\n--- 1. Building carriers_details.parquet (Full Profile) ---")
    t0 = time.time()
    
    awh_join = ""
    awh_select = """
        NULL AS common_authority_status,
        NULL AS contract_authority_status,
        NULL AS broker_authority_status,
        NULL AS bipd_insurance_on_file,
        NULL AS bipd_insurance_required,
        NULL AS bipd_required_amount,
        NULL AS bond_insurance_on_file,
        NULL AS bond_insurance_required,
        NULL AS cargo_insurance_on_file,
        NULL AS cargo_insurance_required,
    """
    if awh_csv and os.path.exists(awh_csv):
        # The All-With-History source carries one row per authority record; ~10.4k
        # carriers have several (multiple dockets/history), which duplicated whole
        # profile rows. Keep a deterministic pick — same ordering the change-ledger
        # snapshot uses (alphabetical status order puts 'A'ctive first).
        awh_join = f"""
        LEFT JOIN (
            SELECT
                try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                nullif(trim(common_stat), '') AS common_authority_status,
                nullif(trim(contract_stat), '') AS contract_authority_status,
                nullif(trim(broker_stat), '') AS broker_authority_status,
                nullif(trim(bipd_file), '') AS bipd_insurance_on_file,
                coalesce(nullif(trim(cargo_req), ''), 'N') AS bipd_insurance_required,
                try_cast(nullif(trim(min_cov_amount), '') AS INTEGER) AS bipd_required_amount,
                nullif(trim(bond_file), '') AS bond_insurance_on_file,
                coalesce(nullif(trim(bond_req), ''), 'N') AS bond_insurance_required,
                nullif(trim(cargo_file), '') AS cargo_insurance_on_file,
                coalesce(nullif(trim(cargo_req), ''), 'N') AS cargo_insurance_required
            FROM (
                SELECT * EXCLUDE(rn) FROM (
                    SELECT *, row_number() OVER (
                        PARTITION BY try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)
                        ORDER BY common_stat, contract_stat, broker_stat, bipd_file, min_cov_amount, bond_file, cargo_file) rn
                    FROM read_csv('{awh_csv}', header=true, all_varchar=true, ignore_errors=true)
                    WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL)
                WHERE rn = 1)
        ) awh ON c.dot = awh.dot_num
        """
        awh_select = """
            awh.common_authority_status,
            awh.contract_authority_status,
            awh.broker_authority_status,
            awh.bipd_insurance_on_file,
            awh.bipd_insurance_required,
            awh.bipd_required_amount,
            awh.bond_insurance_on_file,
            awh.bond_insurance_required,
            awh.cargo_insurance_on_file,
            awh.cargo_insurance_required,
        """

    # New-entrant OOS orders (Socrata p2mt-9ige). The dataset has NO order-status
    # field: per FMCSA's OOS Data Dictionary (Rev03, 2025-01-24), STATUS is the
    # USDOT *registration* status ("an Active USDOT number does not indicate an
    # entity has the authority to operate"), while order state lives only in
    # OOS_RESCIND_DATE. Live-verified 2026-10-24/25 against the official QCMobile
    # API (22 carriers across rescind eras + 5-carrier control): rescinded orders
    # yield oosDate=null/allowedToOperate=Y regardless of STATUS. Derive order
    # state from rescind dates alone: effective only while no rescind has passed
    # (e.g. DOT 1438 rescinded 2022-07-11 => API oosDate=null).
    oos_join = ""
    oos_hist_join = ""
    oos_select = "NULL AS oos_date, NULL AS oos_reason, NULL AS oos_rescinded_date,"
    if oos_csv and os.path.exists(oos_csv):
        # Rows whose fields shifted under an unescaped quote are excluded here
        # explicitly. Today the ACTIVE filter happens to drop all of them; this
        # makes that a stated rule instead of a coincidence (see
        # assert_oos_source_shape).
        not_shifted = f"""NOT {assert_oos_source_shape(con, oos_csv)}"""
        oos_join = f"""
        LEFT JOIN (
            SELECT dot_num, oos_date, oos_reason FROM (
                SELECT
                    try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                    strftime(coalesce(
                        try_strptime(nullif(trim(oos_date),''),'%Y-%m-%d'),
                        try_strptime(nullif(trim(oos_date),''),'%m/%d/%Y'),
                        try_strptime(nullif(trim(oos_date),''),'%Y%m%d')),'%Y-%m-%d') AS oos_date,
                    nullif(trim(oos_reason),'') AS oos_reason,
                    strftime(coalesce(
                        try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                        try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                        try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')),'%Y-%m-%d') AS rescind_date,
                    row_number() OVER (PARTITION BY try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)
                        ORDER BY coalesce(
                            try_strptime(nullif(trim(oos_date),''),'%Y-%m-%d'),
                            try_strptime(nullif(trim(oos_date),''),'%m/%d/%Y'),
                            try_strptime(nullif(trim(oos_date),''),'%Y%m%d')) DESC NULLS LAST) rn
                FROM read_csv('{oos_csv}', header=true, all_varchar=true, ignore_errors=true)
                WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
                  AND {not_shifted}
                  AND upper(nullif(trim(status),'')) = 'ACTIVE'
                  AND (nullif(trim(rescind_date),'') IS NULL
                       OR coalesce(
                           try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                           try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                           try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')) >= current_date)
            )
            WHERE rn = 1
        ) oos ON c.dot = oos.dot_num
        """
        oos_hist_join = f"""
        LEFT JOIN (
            SELECT dot_num, rescind_date FROM (
                SELECT
                    try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                    strftime(coalesce(
                        try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                        try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                        try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')),'%Y-%m-%d') AS rescind_date,
                    row_number() OVER (PARTITION BY try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)
                        ORDER BY coalesce(
                            try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                            try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                            try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')) DESC NULLS LAST) rn
                FROM read_csv('{oos_csv}', header=true, all_varchar=true, ignore_errors=true)
                WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
                  AND {not_shifted}
                  AND upper(nullif(trim(status),'')) = 'ACTIVE'
                  AND nullif(trim(rescind_date),'') IS NOT NULL
                  AND coalesce(
                      try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                      try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                      try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')) < current_date
            )
            WHERE rn = 1
        ) oosh ON c.dot = oosh.dot_num
        """
        oos_select = "oos.oos_date, oos.oos_reason, oosh.rescind_date AS oos_rescinded_date,"

    # Authority suspension/revocation history (Socrata wb4f-neki, all-with-history).
    rev_join = ""
    rev_select = "0 AS auth_revocations,"
    if rev_csv and os.path.exists(rev_csv):
        rev_join = f"""
        LEFT JOIN (
            SELECT try_cast(regexp_replace(coalesce(usdot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                   count(*)::UINTEGER AS auth_revocations
            FROM read_csv('{rev_csv}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(regexp_replace(coalesce(usdot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            GROUP BY 1
        ) rv ON c.dot = rv.dot_num
        """
        rev_select = "coalesce(rv.auth_revocations, 0) AS auth_revocations,"

    query = f"""
    COPY (
        WITH c AS (
            SELECT 
                try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                try_cast(CASE WHEN docket1prefix IN ('MC', 'FF') 
                              THEN regexp_replace(coalesce(docket1,''), '[^0-9]', '', 'g') 
                              ELSE NULL END AS UINTEGER) AS mc,
                coalesce(nullif(trim(legal_name), ''), '(NAME NOT ON FILE)') AS name,
                nullif(trim(dba_name), '') AS dba,
                nullif(trim(status_code), '') AS status,
                nullif(trim(phy_street), '') AS street,
                nullif(trim(phy_city), '') AS city,
                nullif(trim(phy_state), '') AS st,
                nullif(trim(phy_zip), '') AS zip,
                coalesce(nullif(trim(phy_country), ''), 'US') AS country,
                regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g') AS phone,
                nullif(trim(email_address), '') AS email,
                nullif(trim(company_officer_1), '') AS officer_1,
                nullif(trim(company_officer_2), '') AS officer_2,
                try_cast(nullif(trim(power_units), '') AS UINTEGER) AS power_units,
                try_cast(nullif(trim(truck_units), '') AS UINTEGER) AS truck_units,
                try_cast(nullif(trim(total_drivers), '') AS UINTEGER) AS drivers,
                try_cast(nullif(trim(total_cdl), '') AS UINTEGER) AS total_cdl,
                try_cast(nullif(trim(total_intrastate_drivers), '') AS UINTEGER) AS intrastate_drivers,
                nullif(trim(mcs150_date), '') AS mcs150_date,
                nullif(trim(add_date), '') AS add_date,
                nullif(trim(carrier_operation), '') AS op_type,
                nullif(trim(safety_rating), '') AS safety_rating,
                nullif(trim(safety_rating_date), '') AS safety_rating_date,
                nullif(trim(review_date), '') AS review_date,
                nullif(trim(review_type), '') AS review_type,
                nullif(trim(hm_ind), '') AS hazmat_indicator,
                nullif(trim(crgo_genfreight), '') AS general_freight,
                try_cast(nullif(trim(bus_units),'') AS UINTEGER) AS bus_units,
                nullif(trim(carship), '') AS carship,
                nullif(trim(business_org_desc), '') AS business_org_desc
            FROM read_csv('{census_csv}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
              AND status_code IN ('A', 'P')
            )
        SELECT 
            c.*,
            {awh_select}
            {oos_select}
            {rev_select}
            -- Bulk FMCSA datasets do not provide official operating permission (allowedToOperate).
            -- We export NULL (unknown) to preserve schema compatibility without inventing permission;
            -- official Y/N is only displayed upon live identity-matched QCMobile verification.
            CAST(NULL AS VARCHAR) AS allowed_to_operate,
            CASE WHEN c.mcs150_date IS NOT NULL AND c.mcs150_date < '{get_24_month_cutoff()}'
                 THEN 'Y' ELSE 'N' END AS mcs150_outdated
        FROM c
        {awh_join}
        {oos_join}
        {oos_hist_join}
        {rev_join}
        ORDER BY c.st, c.city, c.name
    ) TO '{out_parquet}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 19)
    """
    con.execute(query)
    count = con.execute(f"SELECT count(*) FROM read_parquet('{out_parquet}')").fetchone()[0]
    mb = os.path.getsize(out_parquet) / 1e6
    print(f"  done: {count:,} full details in {time.time()-t0:.1f}s ({mb:.2f} MB)")

def build_safety_24mo(con, crash_csv, insp_csv, out_parquet):
    print("\n--- 2. Building safety.parquet (Rolling 24-Month Activity) ---")
    t0 = time.time()
    cutoff = get_24_month_cutoff()
    print(f"  filtering 24-month activity window >= {cutoff} ...")

    parts = []
    if insp_csv and os.path.exists(insp_csv):
        parts.append(f"""
        SELECT 
            try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_number,
            count(*) AS insp_total,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','3','6')) AS driver_insp,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','5','6')) AS vehicle_insp,
            count(*) FILTER (WHERE nullif(trim(hazmat_placard_req),'') IS NOT NULL
                                OR try_cast(nullif(trim(hazmat_oos_total),'') AS INTEGER) > 0
                                OR try_cast(nullif(trim(hazmat_viol_total),'') AS INTEGER) > 0) AS hazmat_insp,
            sum(try_cast(nullif(trim(driver_viol_total),'') AS INTEGER)) AS driver_viol_total,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','3','6') AND try_cast(nullif(trim(driver_oos_total),'') AS INTEGER) > 0) AS driver_oos,
            sum(try_cast(nullif(trim(vehicle_viol_total),'') AS INTEGER)) AS vehicle_viol_total,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','5','6') AND try_cast(nullif(trim(vehicle_oos_total),'') AS INTEGER) > 0) AS vehicle_oos,
            sum(try_cast(nullif(trim(hazmat_viol_total),'') AS INTEGER)) AS hazmat_viol_total,
            count(*) FILTER (WHERE try_cast(nullif(trim(hazmat_oos_total),'') AS INTEGER) > 0) AS hazmat_oos,
            sum(try_cast(nullif(trim(viol_total),'') AS INTEGER)) AS viol_total,
            max(nullif(trim(insp_date),'')) AS last_insp_date,
            0 AS crash_total, 0 AS crash_fatal, 0 AS crash_injury, 0 AS crash_tow,
            NULL AS last_crash_date
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND nullif(trim(insp_date),'') >= '{cutoff}'
        GROUP BY 1
        """)

    if crash_csv and os.path.exists(crash_csv):
        parts.append(f"""
        SELECT 
            try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_number,
            0 AS insp_total, 0 AS driver_insp, 0 AS vehicle_insp, 0 AS hazmat_insp,
            0 AS driver_viol_total, 0 AS driver_oos, 0 AS vehicle_viol_total, 0 AS vehicle_oos, 
            0 AS hazmat_viol_total, 0 AS hazmat_oos, 0 AS viol_total, NULL AS last_insp_date,
            count(*) AS crash_total,
            sum(CASE WHEN try_cast(nullif(trim(fatalities),'') AS INTEGER) > 0 THEN 1 ELSE 0 END) AS crash_fatal,
            sum(CASE WHEN try_cast(nullif(trim(injuries),'') AS INTEGER) > 0 THEN 1 ELSE 0 END) AS crash_injury,
            sum(CASE WHEN upper(trim(coalesce(tow_away,''))) = 'Y' THEN 1 ELSE 0 END) AS crash_tow,
            max(nullif(trim(report_date),'')) AS last_crash_date
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND nullif(trim(report_date),'') >= '{cutoff}'
        GROUP BY 1
        """)

    if not parts:
        print("  no safety inputs found; skipping")
        return

    union_sql = " UNION ALL ".join(parts)
    query = f"""
    COPY (
        SELECT 
            dot_number,
            sum(insp_total)::UINTEGER AS insp_total,
            sum(driver_insp)::UINTEGER AS driver_insp,
            sum(vehicle_insp)::UINTEGER AS vehicle_insp,
            sum(hazmat_insp)::UINTEGER AS hazmat_insp,
            sum(driver_oos)::UINTEGER AS driver_oos,
            sum(vehicle_oos)::UINTEGER AS vehicle_oos,
            sum(hazmat_oos)::UINTEGER AS hazmat_oos,
            sum(viol_total)::UINTEGER AS viol_total,
            max(last_insp_date) AS last_insp_date,
            -- Inspection-event rates: SAFER Help defines OOS as one or more
            -- violations in a single inspection, with category-specific levels.
            CASE WHEN sum(driver_insp) > 0
                 THEN least(100.0, round(sum(driver_oos)::FLOAT / sum(driver_insp) * 100, 2))
                 ELSE 0.0 END AS driver_oos_rate,
            5.51::FLOAT AS nat_driver_oos_avg,
            CASE WHEN sum(vehicle_insp) > 0
                 THEN least(100.0, round(sum(vehicle_oos)::FLOAT / sum(vehicle_insp) * 100, 2))
                 ELSE 0.0 END AS vehicle_oos_rate,
            20.72::FLOAT AS nat_vehicle_oos_avg,
            CASE WHEN sum(hazmat_insp) > 0 
                 THEN least(100.0, round(sum(hazmat_oos)::FLOAT / sum(hazmat_insp) * 100, 2))
                 ELSE 0.0 END AS hazmat_oos_rate,
            4.5::FLOAT AS nat_hazmat_oos_avg,
            '2009-2010'::VARCHAR AS nat_avg_year,
            -- Crash breakdown
            sum(crash_total)::UINTEGER AS crash_total,
            sum(crash_fatal)::UINTEGER AS crash_fatal,
            sum(crash_injury)::UINTEGER AS crash_injury,
            sum(crash_tow)::UINTEGER AS crash_tow,
            max(last_crash_date) AS last_crash_date
        FROM ({union_sql})
        GROUP BY dot_number
    ) TO '{out_parquet}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 19)
    """
    con.execute(query)
    count = con.execute(f"SELECT count(*) FROM read_parquet('{out_parquet}')").fetchone()[0]
    mb = os.path.getsize(out_parquet) / 1e6
    print(f"  done: {count:,} carriers with 24-month safety stats in {time.time()-t0:.1f}s ({mb:.2f} MB)")

def build_vin_plate_index(con, rbkj_csv, out_parquet):
    """One row per roadside unit: VIN and plate as recorded, keyed to carrier DOT.

    Keys are normalized (uppercase, whitespace stripped) so a typed search matches the
    stored value. Malformed federal values are kept as recorded; the check digit is
    not a filter here, because a search must find the record exactly as it was filed.
    A VIN or plate can appear under more than one DOT; the index keeps every pairing.
    """
    print("\n--- 3. Building vin_plate_index.parquet (roadside unit VIN/plate -> DOT) ---")
    t0 = time.time()
    if not (rbkj_csv and os.path.exists(rbkj_csv)):
        print("  roadside units CSV missing; skipping index.")
        return
    con.execute(f"""
        COPY (
            SELECT DISTINCT
                upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g'))            AS vin_norm,
                upper(regexp_replace(coalesce(unit_license, ''), '\\s', '', 'g'))   AS plate_norm,
                try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                upper(trim(coalesce(unit_license_state, '')))                        AS lic_state,
                trim(coalesce(report_number, ''))                                    AS report_number,
                trim(coalesce(report_state, ''))                                     AS report_state,
                trim(coalesce(insp_date, ''))                                        AS insp_date
            FROM read_csv('{_sql_string(rbkj_csv)}', all_varchar=true, header=true)
            WHERE nullif(upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g')), '') IS NOT NULL
               OR nullif(upper(regexp_replace(coalesce(unit_license, ''), '\\s', '', 'g')), '') IS NOT NULL
        ) TO '{_sql_string(out_parquet)}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  wrote {rows:,} VIN/plate rows in {time.time() - t0:.1f}s")


def write_dataset_meta(out_dir, source_versions=None):
    """Write the manifest clients use to verify dataset freshness and integrity.

    source_versions maps each source key to its Socrata rowsUpdatedAt epoch.
    It lands in meta.json as "sources" so a client can tie the output parquet
    hashes to the exact federal input versions — the chain is input version →
    input CSV sha256 (published in change-feed-meta.json) → output sha256.
    """
    t0 = time.time()
    now = datetime.now(timezone.utc)
    files = [
        "carriers_details.parquet",
        "safety.parquet",
        "changes.parquet",
        "inspections_history.parquet",
        "carrier_shippers.parquet",
        "broker_bonds.parquet",
        "vin_plate_index.parquet",
    ]
    sha256, row_counts, sizes = {}, {}, {}
    con = duckdb.connect()
    for filename in files:
        key = filename[:-len(".parquet")]
        path = os.path.join(out_dir, filename)
        if not os.path.exists(path):
            continue
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                digest.update(chunk)
        sha256[key] = digest.hexdigest()
        sizes[key] = os.path.getsize(path)
        row_counts[key] = con.execute(f"SELECT count(*) FROM read_parquet('{path}')").fetchone()[0]

    # Coverage figures the UI must not hardcode. RateConGate carried
    # "1,706,307 of 2,244,301" and "537,994" as literals; both stopped
    # reproducing the moment the pipeline refreshed, which is exactly the
    # failure AGENTS.md §3.9 forbids ("re-derive any number you are about to
    # publish"). Publishing the counts here means the rendered sentence is
    # derived from the artifact it describes instead of from a note.
    email_coverage = None
    details_path = os.path.join(out_dir, "carriers_details.parquet")
    if os.path.exists(details_path):
        total, with_email, unique_addresses = con.execute(f"""
            WITH base AS (
                SELECT dot, nullif(trim(email), '') AS email
                FROM read_parquet('{details_path}')
            ), addr AS (
                SELECT lower(email) AS e, count(DISTINCT dot) AS n
                FROM base WHERE email IS NOT NULL GROUP BY 1
            )
            SELECT
                (SELECT count(*) FROM base),
                (SELECT count(*) FROM base WHERE email IS NOT NULL),
                (SELECT count(*) FROM addr WHERE n = 1)
        """).fetchone()
        email_coverage = {
            "total_carriers": total,
            "publishing_email": with_email,
            "no_email": total - with_email,
            "unique_addresses": unique_addresses,
        }
    con.close()

    # The combined stats.json was dropped 2026-10-27 (13.4 MB duplicating the
    # per-scope files the app actually fetches). The per-scope stats/ tree is
    # published as stats-scopes.tar.gz and is not hashed into this manifest.

    derived_schema = {
        "insight_phone_key": "VARCHAR",
        "insight_email_key": "VARCHAR",
        "insight_address_key": "VARCHAR",
        "phone_carrier_count": "UINTEGER",
        "email_carrier_count": "UINTEGER",
        "address_carrier_count": "UINTEGER"
        # rank_* dropped 2026-10-27: 100 of 2,244,301 rows populated, and a rank we
        # compute is a verdict, not a federal fact. Leaderboards live in stats/.
    }

    meta = {
        "dataset_version": now.strftime("%Y-%m-%d"),
        "generated_at": now.isoformat(timespec="seconds"),
        "sha256": sha256,
        "row_counts": row_counts,
        "bytes": sizes,
        "derived_fields": derived_schema,
        "email_coverage": email_coverage
    }
    if source_versions:
        meta["sources"] = {
            key: {"socrata_rows_updated_at": version}
            for key, version in sorted(source_versions.items())
        }
    with open(os.path.join(out_dir, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    total_rows = sum(row_counts.values())
    print(f"  meta.json: version {meta['dataset_version']}, {total_rows:,} rows across {len(sha256)} files ({time.time()-t0:.1f}s)")
    return meta


def main():
    parser = argparse.ArgumentParser(description="FMCSA static datasets and change-feed ingest pipeline")
    parser.add_argument("--skip-safety", action="store_true")
    parser.add_argument("--check-freshness", action="store_true", help="Skip if FMCSA metadata has not changed")
    parser.add_argument("--force-download", action="store_true")
    args = parser.parse_args()

    state_file = os.path.join(OUT_DIR, "source_versions.json")
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
        previous_versions = saved_state.get("sources", saved_state)
    except (OSError, ValueError):
        previous_versions = {}
    os.makedirs(OUT_DIR, exist_ok=True)
    if args.check_freshness:
        changed, source_versions = refresh_sources(args.force_download)
        if not changed:
            # Check if derived carrier insights/stats or schema in meta.json are missing
            details_path = os.path.join(OUT_DIR, "carriers_details.parquet")
            meta_path = os.path.join(OUT_DIR, "meta.json")
            needs_insights_rebuild = False
            if not os.path.exists(details_path) or not os.path.exists(os.path.join(OUT_DIR, "stats", "index.json")) or not os.path.exists(os.path.join(OUT_DIR, "stats-scopes.tar.gz")):
                needs_insights_rebuild = True
            elif os.path.exists(details_path):
                try:
                    chk_con = duckdb.connect()
                    chk_cols = [c[0] for c in chk_con.execute(f"DESCRIBE SELECT * FROM read_parquet('{details_path}')").fetchall()]
                    chk_con.close()
                    if "insight_phone_key" not in chk_cols or "rank_clean" in chk_cols:
                        needs_insights_rebuild = True
                except Exception:
                    needs_insights_rebuild = True
            if os.path.exists(meta_path):
                try:
                    with open(meta_path, "r", encoding="utf-8") as mf:
                        m_data = json.load(mf)
                    if "derived_fields" not in m_data:
                        needs_insights_rebuild = True
                except Exception:
                    needs_insights_rebuild = True
            else:
                needs_insights_rebuild = True

            # A carriers_details.parquet lacking the rescind guardrail columns or containing
            # legacy derived/guessed allowed_to_operate values ('Y'/'N') is stale and must
            # be rebuilt from cached sources so bulk output faithfully exports NULL/unknown.
            schema_stale = True
            if os.path.exists(details_path):
                try:
                    chk_con = duckdb.connect()
                    chk_cols = [c[0] for c in chk_con.execute(f"DESCRIBE SELECT * FROM read_parquet('{details_path}')").fetchall()]
                    # Schema marker: oos_rescinded_date must exist, and the ghost
                    # column rescind_date must NOT (it was structurally NULL: the
                    # active-orders subquery keeps only orders whose rescind is NULL
                    # or future-dated, and the source has zero future-dated rescinds).
                    # Testing for its absence is what makes this a forward stamp;
                    # testing for its presence would loop a full rebuild forever.
                    has_rescind_cols = (
                        "oos_rescinded_date" in chk_cols and "rescind_date" not in chk_cols
                    )
                    has_guessed_allowed = chk_con.execute(
                        f"SELECT 1 FROM read_parquet('{details_path}') WHERE allowed_to_operate IS NOT NULL LIMIT 1"
                    ).fetchone() is not None
                    chk_con.close()
                    schema_stale = (not has_rescind_cols) or has_guessed_allowed
                except Exception:
                    schema_stale = True

            if schema_stale:
                print("  [freshness] carriers_details predates rescind guardrails or contains guessed allowed_to_operate; running full rebuild from cached sources.")
                # Fall through: skip the unchanged-exit below so the full rebuild runs.
            elif needs_insights_rebuild:
                print("  [freshness] FMCSA source metadata unchanged, but derived carrier insights/stats/schema missing; rebuilding derived artifacts...")
                generate_carrier_insights(out_dir=OUT_DIR, raw_dir=RAW_DIR)
                write_dataset_meta(OUT_DIR, source_versions)
                github_output = os.environ.get("GITHUB_OUTPUT")
                if github_output:
                    with open(github_output, "a", encoding="utf-8") as output:
                        output.write("changed=true\n")
                print("✨ Derived insights rebuild complete.")
                sys.exit(0)
            else:
                github_output = os.environ.get("GITHUB_OUTPUT")
                if github_output:
                    with open(github_output, "a", encoding="utf-8") as output:
                        output.write("changed=false\n")
                sys.exit(0)

        github_output = os.environ.get("GITHUB_OUTPUT")
        if github_output:
            with open(github_output, "a", encoding="utf-8") as output:
                output.write("changed=true\n")
    else:
        source_versions = previous_versions

    census_csv = SOURCE_PATHS["census"]
    awh_csv = SOURCE_PATHS["carrier_awh"]
    crash_csv = SOURCE_PATHS["crashes"]
    insp_csv = SOURCE_PATHS["inspections"]
    oos_csv = SOURCE_PATHS["oos_orders"]
    rev_csv = SOURCE_PATHS["revocations"]
    snapshot_path = os.path.join(OUT_DIR, "carrier_snapshot.parquet")
    next_snapshot = os.path.join(OUT_DIR, "carrier_snapshot.next.parquet")
    changes_path = os.path.join(OUT_DIR, "changes.parquet")

    # Preserve the previous successful snapshot until diff generation completes.
    previous_snapshot = snapshot_path if os.path.exists(snapshot_path) else None
    if previous_snapshot and not os.path.exists(previous_snapshot + '.all-status'):
        previous_snapshot = None
    con = duckdb.connect()
    build_carriers_details(con, census_csv, awh_csv, oos_csv, rev_csv, os.path.join(OUT_DIR, "carriers_details.parquet"))

    if not args.skip_safety:
        build_safety_24mo(con, crash_csv, insp_csv, os.path.join(OUT_DIR, "safety.parquet"))

    build_vin_plate_index(con, SOURCE_PATHS["roadside_units"], os.path.join(OUT_DIR, "vin_plate_index.parquet"))

    generate_carrier_insights(out_dir=OUT_DIR, raw_dir=RAW_DIR, con=con)

    try:
        build_change_ledger(
            con, census_csv, awh_csv, crash_csv, insp_csv,
            previous_snapshot, next_snapshot, changes_path,
            previous_versions=previous_versions if previous_snapshot else {},
        )
        os.replace(next_snapshot, snapshot_path)
        os.replace(next_snapshot + '.all-status', snapshot_path + '.all-status')
    except Exception:
        if os.path.exists(next_snapshot):
            os.remove(next_snapshot)
        if os.path.exists(next_snapshot + '.all-status'):
            os.remove(next_snapshot + '.all-status')
        raise

    # Input provenance: sha256 of each downloaded source CSV, so anyone can
    # re-download from Socrata and verify our inputs byte-for-byte before the
    # transform. Paired with the output parquet hashes in meta.json, this is
    # the full chain: Socrata version → input hash → output hash.
    input_hashes = {}
    for key, path in SOURCE_PATHS.items():
        if os.path.exists(path):
            digest = hashlib.sha256()
            with open(path, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    digest.update(chunk)
            input_hashes[key] = {
                "csv_sha256": digest.hexdigest(),
                "csv_bytes": os.path.getsize(path),
                "socrata_rows_updated_at": source_versions.get(key),
            }

    source_versions_payload = {
        "sources": source_versions,
        "input_files": input_hashes,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "change_feed_window_days": 30,
    }
    with open(os.path.join(OUT_DIR, "change-feed-meta.json"), "w", encoding="utf-8") as f:
        json.dump(source_versions_payload, f, indent=2)
    if args.check_freshness:
        save_source_versions(source_versions)

    write_dataset_meta(OUT_DIR, source_versions)

    print("\n✨ FMCSA datasets and 30-day change ledger generated.")

if __name__ == "__main__":
    main()
