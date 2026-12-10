#!/usr/bin/env python3
"""
TransparentDOT Pipeline — FMCSA Carrier Profile & Safety Ingest Pipeline.

Generates seven browser Parquet artifacts (see DATASET_FILES below) plus JSON
manifests for the static app: carriers_details, safety, changes,
inspections_history, carrier_shippers, broker_bonds and vin_plate_index.
`meta.json` records per-file SHA-256, byte size and row count. Profile columns
cover census identity/contacts/fleet, selected authority and insurance fields,
OOS order fields and computed insight keys. Safety aggregates cover a rolling
731-day window; any `nat_*_oos_avg` values carried in safety.parquet are
hardcoded 2009-2010 literals, not current national benchmarks.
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
    # Motus active/pending insurance policies, not the retired pre-Motus Insur file.
    "insurance": "https://data.transportation.gov/api/views/c5y8-a4uz/rows.csv?accessType=DOWNLOAD",
    # SMS citation text. One row per FMCSR citation. Not one of the seven search files.
    "violations": "https://data.transportation.gov/api/views/8mt8-2mdr/rows.csv?accessType=DOWNLOAD",
    # AuthHist. The profile keeps one authority row; this file keeps the served-date history.
    "authority_history": "https://data.transportation.gov/api/views/9mw4-x3tu/rows.csv?accessType=DOWNLOAD",
}

SOURCE_IDS = {
    "census": "az4n-8mr2",
    "crashes": "aayw-vxb3",
    "inspections": "fx4q-ay7w",
    "carrier_awh": "6eyk-hxee",
    "oos_orders": "p2mt-9ige",
    "revocations": "wb4f-neki",
    "roadside_units": "rbkj-cgst",
    "insurance": "c5y8-a4uz",
    "violations": "8mt8-2mdr",
    "authority_history": "9mw4-x3tu",
}

SOURCE_PATHS = {
    "census": os.path.join(DATA_DIR, "census_raw.csv"),
    "crashes": os.path.join(RAW_DIR, "crashes.csv"),
    "inspections": os.path.join(RAW_DIR, "inspections.csv"),
    "carrier_awh": os.path.join(RAW_DIR, "carrier_awh.csv"),
    "oos_orders": os.path.join(RAW_DIR, "oos_orders.csv"),
    "revocations": os.path.join(RAW_DIR, "revocations.csv"),
    "roadside_units": os.path.join(RAW_DIR, "roadside_units.csv"),
    "insurance": os.path.join(RAW_DIR, "insurance.csv"),
    "violations": os.path.join(RAW_DIR, "violations.csv"),
    "authority_history": os.path.join(RAW_DIR, "authority_history.csv"),
}

DATASET_FILES = (
    "carriers_details.parquet", "safety.parquet", "changes.parquet",
    "inspections_history.parquet", "carrier_shippers.parquet",
    "broker_bonds.parquet", "vin_plate_index.parquet",
)
# On-demand companions. A browser range-reads one USDOT. They are not in the
# seven-file offline download and they are not required for an older generation.
COMPANION_FILES = (
    "violations.parquet",
    "authority_history.parquet",
    "roadside_units.parquet",
    "insurance_filings.parquet",
    "inactive_census.parquet",
    "violation_codes.json",
    "trailer_seen.parquet",
)


def _download_stream(url, target_path, max_retries=5):
    """Download a large source, retaining only validator-bound identity partials.

    HTTP range offsets refer to representation bytes. Therefore only identity
    encoded bodies with a durable source validator may be resumed; compressed
    responses are decoded from zero and discarded on interruption.
    """
    temporary = target_path + ".part"
    checkpoint = temporary + ".json"

    def discard_partial():
        for path in (temporary, checkpoint, checkpoint + ".tmp"):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass

    def content_length(response):
        value = response.headers.get("Content-Length")
        if value is None:
            return None
        if not value.isascii() or not value.isdecimal():
            raise ValueError("invalid Content-Length")
        return int(value)

    for attempt in range(1, max_retries + 1):
        keep_partial = False
        try:
            saved = None
            resume_from = 0
            try:
                with open(checkpoint, encoding="utf-8") as state_file:
                    candidate = json.load(state_file)
                if (isinstance(candidate, dict) and candidate.get("url") == url
                        and candidate.get("encoding") == "identity"
                        and candidate.get("validator_header") in ("ETag", "Last-Modified")
                        and isinstance(candidate.get("validator"), str)
                        and candidate["validator"] and candidate.get("response_url")
                        and (candidate.get("total") is None
                             or type(candidate["total"]) is int and candidate["total"] > 0)):
                    saved = candidate
                    resume_from = os.path.getsize(temporary)
            except (FileNotFoundError, ValueError):
                pass
            if not resume_from:
                discard_partial()
                saved = None

            headers = {"User-Agent": "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)", "Accept-Encoding": "identity"}
            if resume_from:
                headers["Range"] = f"bytes={resume_from}-"
                headers["If-Range"] = saved["validator"]
                print(f"    [download] requesting resume at byte {resume_from:,}: {os.path.basename(target_path)}")
            keep_partial = saved is not None
            request = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(request, timeout=180) as response:
                keep_partial = False
                encoding = (response.headers.get("Content-Encoding") or "identity").strip().lower()
                length = content_length(response)
                total = length
                if response.status == 200:
                    # Range ignored or If-Range changed: use this full body from zero.
                    if resume_from:
                        print("    [download] source returned HTTP 200; restarting full body from byte zero")
                    discard_partial()
                    resume_from = 0
                    saved = None
                    if response.headers.get("Content-Range"):
                        raise ValueError("unexpected Content-Range on full response")
                elif response.status == 206 and saved:
                    if encoding != "identity":
                        raise ValueError("compressed range cannot resume decoded CSV bytes")
                    if (response.geturl() != saved["response_url"]
                            or response.headers.get(saved["validator_header"]) != saved["validator"]):
                        raise ValueError("range source identity or validator changed")
                    unit, byte_range = response.headers.get("Content-Range", "").split(" ", 1)
                    bounds, total_value = byte_range.split("/", 1)
                    start_value, end_value = bounds.split("-", 1)
                    values = (start_value, end_value, total_value)
                    if unit != "bytes" or not all(v.isascii() and v.isdecimal() for v in values):
                        raise ValueError("invalid Content-Range syntax")
                    start, end, total = map(int, values)
                    if (start != resume_from or not start <= end < total or end != total - 1
                            or saved["total"] is not None and total != saved["total"]):
                        raise ValueError("Content-Range does not match requested suffix/source length")
                    expected = end - start + 1
                    if length is not None and length != expected:
                        raise ValueError("Content-Length disagrees with Content-Range")
                    length = expected
                else:
                    raise ValueError(f"unexpected HTTP status {response.status}")

                decompressor = None
                if encoding == "gzip":
                    decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
                elif encoding == "deflate":
                    decompressor = zlib.decompressobj(-zlib.MAX_WBITS)
                elif encoding != "identity":
                    raise ValueError(f"unsupported Content-Encoding {encoding!r}")

                etag = response.headers.get("ETag", "")
                strong_etag = etag.startswith('"') and etag.endswith('"') and len(etag) > 1
                modified = response.headers.get("Last-Modified")
                validator_header = "ETag" if strong_etag else "Last-Modified"
                validator = etag if strong_etag else modified
                with open(temporary, "ab" if resume_from else "wb") as output:
                    if encoding == "identity" and validator:
                        state = {"url": url, "response_url": response.geturl(),
                                 "encoding": encoding, "validator_header": validator_header,
                                 "validator": validator, "total": total}
                        with open(checkpoint + ".tmp", "w", encoding="utf-8") as state_file:
                            json.dump(state, state_file)
                            state_file.flush()
                            os.fsync(state_file.fileno())
                        os.replace(checkpoint + ".tmp", checkpoint)
                        keep_partial = True
                    received = 0
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        received += len(chunk)
                        if length is not None and received > length:
                            keep_partial = False
                            raise ValueError("response exceeded declared length")
                        output.write(decompressor.decompress(chunk) if decompressor else chunk)
                    if length is not None and received != length:
                        raise ValueError(f"incomplete response: received {received}, expected {length}")
                    if decompressor:
                        output.write(decompressor.flush())
                        if not decompressor.eof or decompressor.unused_data:
                            raise ValueError("incomplete or trailing compressed stream")
                    output.flush()
                    os.fsync(output.fileno())
                if encoding == "identity" and total is not None and os.path.getsize(temporary) != total:
                    keep_partial = False
                    raise ValueError("completed identity body length does not match source total")
            os.replace(temporary, target_path)
            discard_partial()
            return True
        except Exception as error:
            if isinstance(error, urllib.error.HTTPError) and error.code == 416:
                keep_partial = False
                print("    [download] source rejected resume (HTTP 416); restarting from byte zero")
            if not keep_partial:
                discard_partial()
            detail = (f"kept {os.path.getsize(temporary):,} identity bytes with source checkpoint"
                      if keep_partial and os.path.exists(temporary) else "partial discarded; retry from zero")
            print(f"    [download] attempt {attempt}/{max_retries}: {type(error).__name__}: {str(error)[:120]}; {detail}")
            if attempt >= max_retries:
                raise
            time.sleep(15 * attempt)
    raise RuntimeError(f"_download_stream exhausted retries for {url}")


def refresh_sources(force=False):
    """Download only FMCSA source files whose public rowsUpdatedAt changed."""
    state_file = os.path.join(OUT_DIR, "source_versions.json")
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
    except (OSError, ValueError):
        saved_state = {}
    # A hand-edited or truncated checkpoint must degrade to "no prior versions",
    # not crash the hourly job with AttributeError outside the except tuple.
    previous = saved_state.get("sources", saved_state) if isinstance(saved_state, dict) else {}
    if not isinstance(previous, dict):
        previous = {}

    current = {}
    for name, dataset_id in SOURCE_IDS.items():
        metadata = None
        last_err = None
        for attempt in range(1, 4):
            try:
                req = urllib.request.Request(
                    f"https://data.transportation.gov/api/views/{dataset_id}.json",
                    headers={"Accept": "application/json", "User-Agent": "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)"},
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
        if isinstance(version, str) and version.strip().isdigit():
            version = int(version.strip())
        # A dict/list/empty version must not be stored: it would compare unequal to
        # every future epoch and force a multi-gigabyte download on every run.
        if isinstance(version, bool) or not isinstance(version, (int, float)) or version <= 0:
            raise RuntimeError(
                f"FMCSA metadata for {name} did not contain a usable update timestamp: {version!r}"
            )
        current[name] = version

    # A raw file that disappeared must be fetched again even when the public
    # version has not moved. Otherwise the caller sees "unchanged", exits before
    # the download loop, and the build dies on the missing CSV.
    missing = [name for name in SOURCE_IDS if not os.path.exists(SOURCE_PATHS[name])]
    changed = force or bool(missing) or any(
        previous.get(name) != version for name, version in current.items())
    if not changed:
        # A fresh runner restores outputs, not raw CSVs. Let main decide whether
        # any rebuild is needed before paying for multi-gigabyte downloads.
        print("  [freshness] FMCSA source versions unchanged; checking output artifacts.")
        return False, current

    # A changed source requires a coherent rebuild of the coupled Parquet outputs.
    # Reuse a source file by its own stamp, not by the last successful build:
    # a run that downloads a 1.8 GB CSV and then fails later must not pay for
    # the same body again on the next timer tick.
    if missing:
        print(f"  [source] Missing cached sources: {', '.join(missing)}")
    for name, dataset_id in SOURCE_IDS.items():
        target = SOURCE_PATHS[name]
        if not force and os.path.exists(target) and _source_is_current(target, name, current[name]):
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        print(f"  [source] Downloading {name} ({current[name]}) ...")
        _download_stream(SOURCES[name], target)
        _write_source_stamp(target, name, current[name])

    return True, current


def _source_stamp(target_path):
    """Version of the body on disk, written only after a completed download."""
    try:
        with open(target_path + ".source", "r", encoding="utf-8") as f:
            stamp = json.load(f)
    except (OSError, ValueError):
        return None
    return stamp if isinstance(stamp, dict) else None


def _source_is_current(target_path, name, version):
    """True when the body on disk is already at the public version.

    The stamp is exact. Without one, a body written after the source's update
    epoch is at least that version: a download that finished before a later
    failure is still the current body, so the next run must not fetch it again.
    """
    if _source_stamp(target_path) == {"dataset": name, "version": version}:
        return True
    try:
        return os.path.getmtime(target_path) >= float(version)
    except (OSError, TypeError, ValueError):
        return False


def _write_source_stamp(target_path, name, version):
    temporary = target_path + ".source.tmp"
    with open(temporary, "w", encoding="utf-8") as f:
        json.dump({"dataset": name, "version": version}, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temporary, target_path + ".source")


def save_source_versions(versions):
    state_file = os.path.join(OUT_DIR, "source_versions.json")
    os.makedirs(DATA_DIR, exist_ok=True)
    temporary_state = state_file + ".part"
    with open(temporary_state, "w", encoding="utf-8") as f:
        json.dump({"sources": versions, "checked_at": datetime.now(timezone.utc).isoformat()}, f, indent=2)
    os.replace(temporary_state, state_file)


def _sql_string(value):
    return value.replace("'", "''")


def _restore_missing_sources(names):
    for name in names:
        target = SOURCE_PATHS[name]
        if not os.path.exists(target):
            os.makedirs(os.path.dirname(target), exist_ok=True)
            print(f"  [source] Restoring {name} ({SOURCE_IDS[name]}) ...")
            _download_stream(SOURCES[name], target)


def _copy_supplementary(con, query, path):
    """Never replace a previously usable artifact with a partially written file."""
    temporary = path + ".part"
    try:
        con.execute(f"COPY ({query}) TO '{_sql_string(temporary)}' "
                    "(FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 32768)")
        rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(temporary)}')").fetchone()[0]
        os.replace(temporary, path)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    print(f"  wrote {rows:,} rows: {os.path.basename(path)}")


def build_inspection_supplementary(con, insp_csv, out_dir):
    """Project fx4q-ay7w once for history and observed shipper associations.

    `loads` is the number of inspection observations carrying that shipper name,
    not a count of unique waybills or an estimate of total freight volume.
    Keep recorded names (uppercase/whitespace normalization only), never aliases.
    """
    t0 = time.time()
    # Strict CSV reading: a shifted row must not turn another field into a shipper.
    # Only selected fields are materialized; do not retain the 60-column raw file.
    con.execute(f"""CREATE OR REPLACE TEMP TABLE supplementary_inspections AS
        SELECT try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
            nullif(trim(report_state), '') st,
            strftime(strptime(nullif(trim(insp_date), ''), '%Y%m%d'), '%Y%m%d')::INTEGER date,
            try_cast(nullif(trim(insp_level_id), '') AS INTEGER) lvl,
            nullif(trim(insp_facility), '') fac, nullif(trim(location_desc), '') loc,
            try_cast(nullif(trim(viol_total), '') AS INTEGER) viol,
            try_cast(nullif(trim(oos_total), '') AS INTEGER) oos,
            try_cast(nullif(trim(driver_oos_total), '') AS INTEGER) d_oos,
            try_cast(nullif(trim(vehicle_oos_total), '') AS INTEGER) v_oos,
            try_strptime(nullif(trim(insp_start_time), ''), '%H%M')::TIME start_time,
            try_strptime(nullif(trim(insp_end_time), ''), '%H%M')::TIME end_time,
            try_cast(nullif(trim(gross_comb_veh_wt), '') AS INTEGER) gcvw,
            nullif(trim(report_number), '') report_no,
            nullif(trim(inspection_id), '') inspection_id,
            nullif(upper(regexp_replace(trim(shipper_name), '\\s+', ' ', 'g')), '') shipper
        FROM read_csv('{_sql_string(insp_csv)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
    """)
    try:
        _copy_supplementary(con, """SELECT dot, st, date, lvl, fac, loc,
            viol, oos, d_oos, v_oos,
            CASE WHEN start_time IS NOT NULL AND end_time IS NOT NULL
                       AND end_time >= start_time
                 THEN date_diff('minute', start_time, end_time)
                 ELSE NULL END::INTEGER dur_min, gcvw, report_no, inspection_id, shipper
            FROM supplementary_inspections
            ORDER BY dot, date DESC, st, lvl, fac, loc, viol, oos, d_oos, v_oos, dur_min, gcvw, report_no, inspection_id, shipper
        """, os.path.join(out_dir, 'inspections_history.parquet'))
        # Explicit missing-value tokens observed in the federal shipper field;
        # no fuzzy corporate-name merging or guessed entity resolution.
        _copy_supplementary(con, """SELECT dot, shipper, count(*)::INTEGER loads,
            max(date)::INTEGER last_date FROM supplementary_inspections
            WHERE shipper IS NOT NULL AND shipper NOT IN
                ('N/A', 'NA', 'NONE', 'UNKNOWN', 'NOT APPLICABLE')
            GROUP BY dot, shipper ORDER BY dot, shipper
        """, os.path.join(out_dir, 'carrier_shippers.parquet'))
    finally:
        con.execute("DROP TABLE supplementary_inspections")
    print(f"  inspection supplementary outputs in {time.time() - t0:.1f}s")


def build_broker_bonds(con, insurance_csv, out_parquet):
    """Current/pending BMC-84/85 filings from Motus c5y8-a4uz.

    Federal schema inspected 2026-12-01: USDOT_NUMBER is directly supplied,
    INS_FORM_CODE values are BMC-84/BMC-85; EFFECTIVE_DATE is YYYYMMDD.
    This source has no cancellation date. Preserve unknown as native DATE NULL,
    rather than reusing the retired qh9u-swkp file or inventing a cancellation.
    These filings are not a guarantee that a broker has operating permission.
    """
    _copy_supplementary(con, f"""SELECT DISTINCT
        try_cast(nullif(trim(usdot_number), '') AS UINTEGER) dot,
        nullif(trim(docket_number), '') docket,
        trim(ins_form_code) form_code,
        nullif(trim(insurance_company_name), '') surety_company,
        nullif(trim(policy_no), '') policy_no,
        strptime(nullif(trim(effective_date), ''), '%Y%m%d')::DATE effective_date,
        cast(NULL AS DATE) cancel_date
        FROM read_csv('{_sql_string(insurance_csv)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(usdot_number), '') AS UINTEGER) > 0
            AND trim(ins_form_code) IN ('BMC-84', 'BMC-85')
        ORDER BY dot, effective_date DESC, docket, form_code, surety_company, policy_no
    """, out_parquet)


def _federal_ymd(column):
    """DD-MON-YY text to YYYYMMDD. The year is 20xx, the same reading as the docket. Unparseable values stay NULL."""
    col = f"upper(trim({column}))"
    month = f"substr({col}, 4, 3)"
    return f"""CASE WHEN regexp_matches({col}, '^[0-9]{{2}}-[A-Z]{{3}}-[0-9]{{2}}$')
        THEN try_cast('20' || substr({col}, 8, 2) || CASE {month}
            WHEN 'JAN' THEN '01' WHEN 'FEB' THEN '02' WHEN 'MAR' THEN '03'
            WHEN 'APR' THEN '04' WHEN 'MAY' THEN '05' WHEN 'JUN' THEN '06'
            WHEN 'JUL' THEN '07' WHEN 'AUG' THEN '08' WHEN 'SEP' THEN '09'
            WHEN 'OCT' THEN '10' WHEN 'NOV' THEN '11' WHEN 'DEC' THEN '12'
            ELSE NULL END || substr({col}, 1, 2) AS INTEGER)
        ELSE NULL END"""


def build_violations(con, csv_path, out_parquet, out_json, updated):
    """Citation rows for one USDOT, plus a code census small enough to load once."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"violations CSV missing: {csv_path}")
    print("\n--- Building violations.parquet ---")
    t0 = time.time()
    ymd = _federal_ymd("insp_date")
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
        nullif(trim(unique_id), '') unique_id,
        nullif(trim(insp_date), '') insp_date,
        {ymd} ymd,
        nullif(upper(trim(viol_code)), '') viol_code,
        nullif(trim(basic_desc), '') basic_desc,
        nullif(trim(group_desc), '') group_desc,
        nullif(trim(section_desc), '') section_desc,
        lower(trim(coalesce(oos_indicator, ''))) = 'true' oos,
        try_cast(nullif(trim(severity_weight), '') AS DOUBLE) severity_weight
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
        ORDER BY dot, ymd DESC, viol_code, unique_id
    """, out_parquet)
    codes = con.execute(f"""
        SELECT viol_code, any_value(basic_desc) basic_desc,
            count(*)::BIGINT cites, count(DISTINCT dot)::BIGINT carriers
        FROM read_parquet('{_sql_string(out_parquet)}')
        WHERE viol_code IS NOT NULL AND viol_code <> ''
        GROUP BY viol_code
        ORDER BY cites DESC, viol_code
    """).fetchall()
    census = con.execute(f"""
        SELECT count(*)::BIGINT,
            count(DISTINCT dot)::BIGINT,
            count(DISTINCT viol_code)::BIGINT
        FROM read_parquet('{_sql_string(out_parquet)}')
    """).fetchone()
    payload = {
        "rows": int(census[0]),
        "carriers": int(census[1]),
        "codes": int(census[2]),
        "updated": updated,
        "items": [
            {
                "violCode": code,
                "basicDesc": desc or "",
                "cites": int(cites),
                "carriers": int(carriers),
            }
            for code, desc, cites, carriers in codes
            if code
        ],
    }
    temporary = out_json + ".part"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"))
    os.replace(temporary, out_json)
    print(f"  wrote {payload['rows']:,} citation rows and {len(payload['items']):,} codes in {time.time() - t0:.1f}s")


def build_authority_history(con, csv_path, out_parquet):
    """AuthHist rows, one file, ordered so a USDOT read takes the newest served dates."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"authority history CSV missing: {csv_path}")
    print("\n--- Building authority_history.parquet ---")
    t0 = time.time()
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
        nullif(trim(docket_number), '') docket,
        nullif(trim(op_auth_type), '') authority,
        nullif(trim(original_action_desc), '') action,
        nullif(trim(orig_served_date), '') served,
        coalesce(
            try_strptime(nullif(trim(orig_served_date), ''), '%Y%m%d'),
            try_strptime(nullif(trim(orig_served_date), ''), '%m/%d/%Y'),
            try_strptime(nullif(trim(orig_served_date), ''), '%Y-%m-%d')
        )::DATE served_on,
        nullif(trim(disp_action_desc), '') disposition,
        nullif(trim(disp_served_date), '') disposition_served
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
        ORDER BY dot, served_on DESC NULLS LAST, docket, action
    """, out_parquet)
    print(f"  authority history in {time.time() - t0:.1f}s")


def build_roadside_units(con, csv_path, out_parquet):
    """Unit rows the VIN index does not keep: make, trailer, and the OOS counts on that stop."""
    try:
        from ingest.build_roadside_units import build
    except ImportError:
        from build_roadside_units import build
    print("\n--- Building roadside_units.parquet ---")
    build(csv_path, out_parquet, con=con)


def build_insurance_filings(con, csv_path, out_parquet):
    """Every Motus form row. broker_bonds.parquet still keeps only BMC-84 and BMC-85."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"insurance CSV missing: {csv_path}")
    print("\n--- Building insurance_filings.parquet ---")
    t0 = time.time()
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(usdot_number), '') AS UINTEGER) dot,
        nullif(trim(docket_number), '') docket,
        nullif(trim(ins_form_code), '') form_code,
        nullif(trim(ins_type_code), '') type_code,
        nullif(trim(ins_class_code), '') class_code,
        nullif(trim(insurance_company_name), '') company,
        nullif(trim(policy_no), '') policy_no,
        nullif(trim(effective_date), '') effective_date,
        nullif(trim(max_cov_amount), '') max_cov_amount,
        nullif(trim(underl_lim_amount), '') underl_lim_amount,
        nullif(trim(trans_date), '') trans_date
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(usdot_number), '') AS UINTEGER) > 0
        ORDER BY dot, effective_date DESC, docket, form_code, policy_no
    """, out_parquet)
    print(f"  insurance filings in {time.time() - t0:.1f}s")


def build_inactive_census(con, csv_path, out_parquet):
    """Status I identity rows. Name search stays on active and pending."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"census CSV missing: {csv_path}")
    print("\n--- Building inactive_census.parquet ---")
    t0 = time.time()
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
        CASE WHEN nullif(trim(docket1prefix), '') = 'MC'
            THEN try_cast(nullif(trim(docket1), '') AS UINTEGER) ELSE NULL END mc,
        nullif(trim(status_code), '') status,
        nullif(trim(legal_name), '') legal_name,
        nullif(trim(dba_name), '') dba_name,
        nullif(trim(phy_street), '') phy_street,
        nullif(trim(phy_city), '') phy_city,
        nullif(trim(phy_state), '') phy_state,
        nullif(trim(phy_zip), '') phy_zip,
        nullif(trim(phy_country), '') phy_country,
        nullif(trim(phone), '') phone,
        nullif(trim(email_address), '') email_address,
        nullif(trim(company_officer_1), '') company_officer_1,
        nullif(trim(company_officer_2), '') company_officer_2,
        nullif(trim(power_units), '') power_units,
        nullif(trim(truck_units), '') truck_units,
        nullif(trim(bus_units), '') bus_units,
        nullif(trim(carship), '') carship,
        nullif(trim(business_org_desc), '') business_org_desc,
        nullif(trim(total_drivers), '') total_drivers,
        nullif(trim(total_cdl), '') total_cdl,
        nullif(trim(total_intrastate_drivers), '') total_intrastate_drivers,
        nullif(trim(mcs150_date), '') mcs150_date,
        nullif(trim(add_date), '') add_date,
        nullif(trim(mcs150_mileage), '') mcs150_mileage,
        nullif(trim(mcs150_mileage_year), '') mcs150_mileage_year,
        nullif(trim(carrier_operation), '') carrier_operation,
        nullif(trim(safety_rating), '') safety_rating,
        nullif(trim(safety_rating_date), '') safety_rating_date,
        nullif(trim(review_date), '') review_date,
        nullif(trim(review_type), '') review_type,
        nullif(trim(hm_ind), '') hm_ind,
        nullif(trim(crgo_genfreight), '') crgo_genfreight
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE nullif(trim(status_code), '') = 'I'
            AND try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
        ORDER BY dot
    """, out_parquet)
    print(f"  inactive census in {time.time() - t0:.1f}s")


def _supplementary_schema_stale(con, out_dir):
    required = {
        'inspections_history': {'dot', 'st', 'date', 'lvl', 'fac', 'loc', 'viol', 'oos', 'd_oos', 'v_oos', 'dur_min', 'gcvw', 'report_no', 'inspection_id', 'shipper'},
        'carrier_shippers': {'dot', 'shipper', 'loads', 'last_date'},
        'broker_bonds': {'dot', 'docket', 'form_code', 'surety_company', 'policy_no', 'effective_date', 'cancel_date'},
    }
    for name, columns in required.items():
        path = _sql_string(os.path.join(out_dir, name + '.parquet'))
        try:
            schema = dict((row[0], row[1]) for row in con.execute(
                f"DESCRIBE SELECT * FROM read_parquet('{path}')").fetchall())
            if not columns.issubset(schema):
                return True
            if name == 'broker_bonds' and any(
                not schema[key].startswith(('DATE', 'TIMESTAMP'))
                for key in ('effective_date', 'cancel_date')
            ):
                return True
        except duckdb.Error:
            return True
    # Companion files are only written when their source CSV is present, so an
    # absent file is not stale. A present file written before a column was added
    # is stale: the browser would otherwise range-read an old shape forever.
    companions = {
        'roadside_units': {'dot', 'insp_date', 'ymd', 'vin', 'unit_make',
                           'vehicle_oos_total', 'driver_oos_total'},
        'trailer_seen': {'dot', 'trailers', 'shared'},
        'insurance_filings': {'dot', 'form_code', 'effective_date'},
    }
    for name, columns in companions.items():
        path = os.path.join(out_dir, name + '.parquet')
        if not os.path.exists(path):
            continue
        try:
            schema = {row[0] for row in con.execute(
                f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(path)}')").fetchall()}
        except duckdb.Error:
            return True
        if not columns.issubset(schema):
            return True
    return False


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
    ('ACTIVE'/'INACTIVE') in RESCIND_DATE or a parseable date in OOS_REASON.
    A non-empty unparseable OOS_DATE is NOT a shift signature: it is an order whose
    date is unknown. Treating it as a shift dropped unrescinded orders silently, so
    derivation counts those rows in oos_unknown_date_orders instead.
    """
    # Detection must use the same three date formats the derivation below accepts.
    # Probing only %Y-%m-%d would flag a legitimate YYYYMMDD order date as shifted
    # (a false ACTIVE shift fails the build) and miss a shifted MM/DD/YYYY reason.
    parsed_reason_date = """coalesce(
        try_strptime(trim(coalesce(oos_reason,'')),'%Y-%m-%d'),
        try_strptime(trim(coalesce(oos_reason,'')),'%m/%d/%Y'),
        try_strptime(trim(coalesce(oos_reason,'')),'%Y%m%d'))"""
    shifted_predicate = f"""(
        upper(trim(coalesce(rescind_date,''))) IN ('ACTIVE','INACTIVE')
        OR {parsed_reason_date} IS NOT NULL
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
            f"  [validate] {shifted:,} of {total:,} raw OOS rows have fields that no longer "
            f"match the header; they are excluded from derivation."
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

    # One current row per DOT. The year log stores a row only when a value changes.
    snapshot_sql=f"""SELECT try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,
      nullif(trim(c.phy_state),'') st,nullif(trim(c.status_code),'') status,
      nullif(trim(c.legal_name),'') name, nullif(trim(c.dba_name),'') dba,
      nullif(trim(c.phy_street),'') street, nullif(trim(c.phy_city),'') city, nullif(trim(c.phy_zip),'') zip,
      nullif(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),'') phone,
      nullif(trim(c.email_address),'') email,
      nullif(trim(c.company_officer_1),'') officer_1, nullif(trim(c.company_officer_2),'') officer_2,
      nullif(trim(c.carrier_operation),'') op_type,nullif(trim(c.mcs150_date),'') mcs150_date,
      nullif(trim(c.add_date),'') add_date,nullif(trim(c.hm_ind),'') hazmat_indicator,nullif(trim(c.crgo_genfreight),'') general_freight,
      try_cast(nullif(trim(c.mcs150_mileage),'') AS BIGINT) mcs150_mileage,nullif(trim(c.mcs150_mileage_year),'') mcs150_mileage_year,
      nullif(trim(a.common_stat),'') common_auth,nullif(trim(a.contract_stat),'') contract_auth,nullif(trim(a.broker_stat),'') broker_auth,
      nullif(trim(a.property_chk),'') property_chk,nullif(trim(a.passenger_chk),'') passenger_chk,nullif(trim(a.hhg_chk),'') hhg_chk,
      nullif(trim(a.private_auth_chk),'') private_auth_chk,nullif(trim(a.enterprise_chk),'') enterprise_chk,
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
        previous_cols = {row[0] for row in con.execute(
            f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(previous_snapshot)}')").fetchall()}
        fields=[('status','carrier_status','Operating status changed'),('op_type','operations','Carrier operation changed'),('mcs150_date','registration','MCS-150 date changed'),('hazmat_indicator','operations','Hazmat indicator changed'),
          ('general_freight','operations','General freight indicator changed'),('common_auth','authority','Common authority changed'),('contract_auth','authority','Contract authority changed'),
          ('broker_auth','authority','Broker authority changed'),
          ('property_chk','authority','Property check changed'),('passenger_chk','authority','Passenger check changed'),
          ('hhg_chk','authority','Household goods check changed'),('private_auth_chk','authority','Private authority check changed'),
          ('enterprise_chk','authority','Enterprise check changed'),
          ('bipd_on_file','insurance','BIPD filing changed'),('bond_on_file','insurance','Bond filing changed'),
          ('cargo_file','insurance','Cargo filing changed'),('bipd_required_amount','insurance','Required BIPD amount changed'),('power_units','fleet','Power units changed'),
          ('truck_units','fleet','Straight trucks changed'),('drivers','fleet','Driver count changed'),('cdl_drivers','fleet','CDL driver count changed'),
          ('mcs150_mileage','fleet','Reported mileage changed'),('mcs150_mileage_year','fleet','Reported mileage year changed'),
          ('safety_rating','safety_rating','Safety rating changed')]
        for field,category,title in fields:
            if field not in previous_cols:
                continue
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

# Compared when both snapshots have the column. Contact fields start on the
# second run after the snapshot gains them, so the first new snapshot is a
# baseline rather than a change for every DOT.
PROFILE_HISTORY_FIELDS = (
    'st', 'status', 'name', 'dba', 'street', 'city', 'zip', 'phone', 'email', 'officer_1', 'officer_2',
    'op_type', 'mcs150_date', 'hazmat_indicator', 'general_freight',
    'common_auth', 'contract_auth', 'broker_auth',
    'property_chk', 'passenger_chk', 'hhg_chk', 'private_auth_chk', 'enterprise_chk',
    'bipd_on_file', 'bond_on_file', 'cargo_file',
    'bipd_required_amount', 'power_units', 'truck_units', 'drivers', 'cdl_drivers',
    'mcs150_mileage', 'mcs150_mileage_year', 'safety_rating',
)
PROFILE_HISTORY_DAYS = 366 * 3

def append_profile_history(con, previous_snapshot, next_snapshot, history_path):
    """Append field steps for three years. Rows are observed differences, not filing times."""
    observed = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S+00")
    empty = f"""SELECT CAST(NULL AS UINTEGER) dot, CAST(NULL AS VARCHAR) field,
      CAST(NULL AS VARCHAR) old_value, CAST(NULL AS VARCHAR) new_value,
      CAST(NULL AS TIMESTAMPTZ) observed_at WHERE false"""
    if not (previous_snapshot and next_snapshot and os.path.exists(previous_snapshot) and os.path.exists(next_snapshot)):
        if not os.path.exists(history_path):
            con.execute(f"COPY ({empty}) TO '{_sql_string(history_path)}' (FORMAT PARQUET, COMPRESSION ZSTD)")
        print("  [profile-history] baseline only; no previous snapshot to compare")
        return 0
    previous_cols = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(previous_snapshot)}')").fetchall()}
    next_cols = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(next_snapshot)}')").fetchall()}
    comparable = [field for field in PROFILE_HISTORY_FIELDS if field in previous_cols and field in next_cols]
    parts = []
    for field in comparable:
        parts.append(f"""SELECT c.dot, '{field}' field, CAST(p.{field} AS VARCHAR) old_value, CAST(c.{field} AS VARCHAR) new_value,
          '{observed}'::TIMESTAMPTZ observed_at
          FROM read_parquet('{_sql_string(next_snapshot)}') c
          JOIN read_parquet('{_sql_string(previous_snapshot)}') p USING (dot)
          WHERE p.{field} IS DISTINCT FROM c.{field}""")
    fresh = ' UNION ALL '.join(parts) if parts else empty
    prior = f"UNION ALL SELECT dot, field, old_value, new_value, observed_at FROM read_parquet('{_sql_string(history_path)}')" if os.path.exists(history_path) else ''
    con.execute(f"""COPY (
      SELECT dot, field, old_value, new_value, min(observed_at) observed_at FROM (
        SELECT * FROM ({fresh}) steps {prior}
      ) WHERE observed_at >= current_timestamp - INTERVAL {PROFILE_HISTORY_DAYS} DAY
      GROUP BY dot, field, old_value, new_value
      ORDER BY observed_at, dot, field
    ) TO '{_sql_string(history_path + '.part')}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    os.replace(history_path + '.part', history_path)
    count = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(history_path)}')").fetchone()[0]
    print(f"  [profile-history] {count:,} steps retained, {len(comparable)} fields compared")
    return count

def get_24_month_cutoff():
    # UTC, matching carrier_insights.get_24_month_cutoff and the documented window.
    # A naive local now() shifted the cutoff by up to a day from every other producer.
    cutoff = datetime.now(timezone.utc) - timedelta(days=731)
    return cutoff.strftime("%Y%m%d")

def build_carriers_details(con, census_csv, awh_csv, oos_csv, rev_csv, out_parquet, insurance_csv=None):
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
        NULL AS property_chk,
        NULL AS passenger_chk,
        NULL AS hhg_chk,
        NULL AS private_auth_chk,
        NULL AS enterprise_chk,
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
                -- 6eyk-hxee column list read 2026-12-03 has no BIPD required
                -- yes/no field. cargo_req is the cargo flag. The BIPD figure
                -- in this file is min_cov_amount.
                NULL AS bipd_insurance_required,
                try_cast(nullif(trim(min_cov_amount), '') AS INTEGER) AS bipd_required_amount,
                nullif(trim(bond_file), '') AS bond_insurance_on_file,
                nullif(trim(bond_req), '') AS bond_insurance_required,
                nullif(trim(cargo_file), '') AS cargo_insurance_on_file,
                nullif(trim(cargo_req), '') AS cargo_insurance_required,
                nullif(trim(property_chk), '') AS property_chk,
                nullif(trim(passenger_chk), '') AS passenger_chk,
                nullif(trim(hhg_chk), '') AS hhg_chk,
                nullif(trim(private_auth_chk), '') AS private_auth_chk,
                nullif(trim(enterprise_chk), '') AS enterprise_chk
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
            awh.property_chk,
            awh.passenger_chk,
            awh.hhg_chk,
            awh.private_auth_chk,
            awh.enterprise_chk,
        """

    # New-entrant OOS orders (Socrata p2mt-9ige). The dataset has NO order-status
    # field: per FMCSA's OOS Data Dictionary (Rev03, 2025-01-24), STATUS is the
    # USDOT *registration* status while order state lives only in
    # OOS_RESCIND_DATE. Authenticated 27-DOT QCMobile comparison on 2026-12-01
    # (docs/DATA-SEMANTICS.md): the API flag is N iff any unrescinded order
    # exists, independent of registration status, and QCMobile returns the
    # EARLIEST unrescinded order date (DOT 1000206: two unrescinded orders =>
    # 2011-03-01). Derivation therefore filters eligible rows on rescind state
    # alone and selects the EARLIEST qualifying order. Registration status
    # filters the carrier population, not individual OOS rows.
    # Rescind boundary (one rule for both the order and the past-rescind bucket):
    # a rescind dated on or before today is rescinded; a rescind dated after today,
    # or no rescind, keeps the order in effect. Unparseable nonempty rescind dates
    # fail the predicate. Unparseable order dates are not selected: they are
    # counted in oos_unknown_date_orders, so an unrescinded order is never shown as none.
    oos_join = ""
    oos_hist_join = ""
    oos_unknown_join = ""
    oos_select = ("NULL AS oos_date, NULL AS oos_reason, NULL AS oos_rescinded_date,"
                  " CAST(NULL AS UINTEGER) AS oos_unknown_date_orders,")
    if oos_csv and os.path.exists(oos_csv):
        # Rows whose fields shifted under an unescaped quote are excluded here
        # explicitly; this makes that a stated rule instead of a coincidence (see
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
                            try_strptime(nullif(trim(oos_date),''),'%Y%m%d')) ASC NULLS LAST,
                            nullif(trim(oos_reason),'') ASC NULLS LAST) rn
                FROM read_csv('{oos_csv}', header=true, all_varchar=true, ignore_errors=true)
                WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
                  AND {not_shifted}
                  AND (nullif(trim(rescind_date),'') IS NULL
                       OR coalesce(
                           try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                           try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                           try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')) > current_date)
            )
            WHERE rn = 1 AND oos_date IS NOT NULL
        ) oos ON c.dot = oos.dot_num
        """
        parsed_oos_sql = """coalesce(
            try_strptime(nullif(trim(oos_date),''),'%Y-%m-%d'),
            try_strptime(nullif(trim(oos_date),''),'%m/%d/%Y'),
            try_strptime(nullif(trim(oos_date),''),'%Y%m%d'))"""
        oos_unknown_join = f"""
        LEFT JOIN (
            SELECT
                try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                count(*)::UINTEGER AS oos_unknown_date_orders
            FROM read_csv('{oos_csv}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
              AND {not_shifted}
              AND {parsed_oos_sql} IS NULL
              AND (nullif(trim(rescind_date),'') IS NULL
                   OR coalesce(
                       try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                       try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                       try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')) > current_date)
            GROUP BY 1
        ) oosu ON c.dot = oosu.dot_num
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
                  AND nullif(trim(rescind_date),'') IS NOT NULL
                  AND coalesce(
                      try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
                      try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
                      try_strptime(nullif(trim(rescind_date),''),'%Y%m%d')) <= current_date
            )
            WHERE rn = 1
        ) oosh ON c.dot = oosh.dot_num
        """
        oos_select = ("oos.oos_date, oos.oos_reason, oosh.rescind_date AS oos_rescinded_date,"
                      " coalesce(oosu.oos_unknown_date_orders, 0) AS oos_unknown_date_orders,")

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

    # Motus c5y8-a4uz is one row per insurance form (BMC-91X, BMC-91, BMC-84, BMC-85).
    # The broker-bond file keeps only BMC-84/85. This count is every form row for the DOT.
    # Zero means the file was read and this DOT has no row. A missing file stays NULL.
    ins_join = ""
    ins_select = "NULL AS insurance_filings,"
    if insurance_csv and os.path.exists(insurance_csv):
        ins_join = f"""
        LEFT JOIN (
            SELECT try_cast(nullif(trim(usdot_number), '') AS UINTEGER) AS dot_num,
                   count(*)::UINTEGER AS insurance_filings
            FROM read_csv('{_sql_string(insurance_csv)}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(nullif(trim(usdot_number), '') AS UINTEGER) IS NOT NULL
            GROUP BY 1
        ) ins ON c.dot = ins.dot_num
        """
        ins_select = "coalesce(ins.insurance_filings, 0) AS insurance_filings,"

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
                try_cast(nullif(trim(mcs150_mileage), '') AS BIGINT) AS mcs150_mileage,
                nullif(trim(mcs150_mileage_year), '') AS mcs150_mileage_year,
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
            {ins_select}
            -- Bulk FMCSA datasets do not provide official operating permission (allowedToOperate).
            -- We export NULL (unknown) to preserve schema compatibility without inventing permission;
            -- official Y/N is only displayed upon live identity-matched QCMobile verification.
            CAST(NULL AS VARCHAR) AS allowed_to_operate,
            -- A missing MCS-150 date is unknown, not 'N' (not outdated).
            CASE WHEN c.mcs150_date IS NULL THEN NULL
                 WHEN c.mcs150_date < '{get_24_month_cutoff()}' THEN 'Y' ELSE 'N' END AS mcs150_outdated
        FROM c
        {awh_join}
        {oos_join}
        {oos_hist_join}
        {oos_unknown_join}
        {rev_join}
        {ins_join}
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
            NULL AS last_crash_date,
            0 AS crash_older
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND try_strptime(nullif(trim(insp_date),''),'%Y%m%d') IS NOT NULL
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
            max(nullif(trim(report_date),'')) AS last_crash_date,
            0 AS crash_older
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND try_strptime(nullif(trim(report_date),''),'%Y%m%d') IS NOT NULL
          AND nullif(trim(report_date),'') >= '{cutoff}'
        GROUP BY 1
        """)
        parts.append(f"""
        SELECT
            try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_number,
            0 AS insp_total, 0 AS driver_insp, 0 AS vehicle_insp, 0 AS hazmat_insp,
            0 AS driver_viol_total, 0 AS driver_oos, 0 AS vehicle_viol_total, 0 AS vehicle_oos,
            0 AS hazmat_viol_total, 0 AS hazmat_oos, 0 AS viol_total, NULL AS last_insp_date,
            0 AS crash_total, 0 AS crash_fatal, 0 AS crash_injury, 0 AS crash_tow,
            NULL AS last_crash_date,
            count(*) AS crash_older
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND try_strptime(nullif(trim(report_date),''),'%Y%m%d') IS NOT NULL
          AND nullif(trim(report_date),'') < '{cutoff}'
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
            sum(driver_viol_total)::UINTEGER AS driver_viol_total,
            sum(vehicle_viol_total)::UINTEGER AS vehicle_viol_total,
            sum(hazmat_viol_total)::UINTEGER AS hazmat_viol_total,
            sum(viol_total)::UINTEGER AS viol_total,
            max(last_insp_date) AS last_insp_date,
            -- Inspection-event rates: SAFER Help defines OOS as one or more
            -- violations in a single inspection, with category-specific levels.
            -- No inspections of that kind means no rate: NULL, not 0.
            CASE WHEN sum(driver_insp) > 0
                 THEN least(100.0, round(sum(driver_oos)::FLOAT / sum(driver_insp) * 100, 2))
                 ELSE NULL END AS driver_oos_rate,
            5.51::FLOAT AS nat_driver_oos_avg,
            CASE WHEN sum(vehicle_insp) > 0
                 THEN least(100.0, round(sum(vehicle_oos)::FLOAT / sum(vehicle_insp) * 100, 2))
                 ELSE NULL END AS vehicle_oos_rate,
            20.72::FLOAT AS nat_vehicle_oos_avg,
            CASE WHEN sum(hazmat_insp) > 0 
                 THEN least(100.0, round(sum(hazmat_oos)::FLOAT / sum(hazmat_insp) * 100, 2))
                 ELSE NULL END AS hazmat_oos_rate,
            4.5::FLOAT AS nat_hazmat_oos_avg,
            '2009-2010'::VARCHAR AS nat_avg_year,
            -- Crash breakdown
            sum(crash_total)::UINTEGER AS crash_total,
            sum(crash_fatal)::UINTEGER AS crash_fatal,
            sum(crash_injury)::UINTEGER AS crash_injury,
            sum(crash_tow)::UINTEGER AS crash_tow,
            max(last_crash_date) AS last_crash_date,
            sum(crash_older)::UINTEGER AS crash_older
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


def build_trailer_seen(con, rbkj_csv, out_parquet):
    """Distinct trailer VINs seen on a USDOT, and how many of those VINs also appear on another USDOT.

    A trailer is a 17-character VIN whose recorded unit type says trailer or chassis.
    Unit 2 is the usual hitch. Unit 1 counts only when the officer recorded that type there.
    A second power unit in vin2 does not count. There is no filed trailer count to subtract.
    """
    print("\n--- Building trailer_seen.parquet (distinct trailer VINs by DOT) ---")
    t0 = time.time()
    if not (rbkj_csv and os.path.exists(rbkj_csv)):
        print("  roadside units CSV missing; skipping trailer counts.")
        return
    con.execute(f"""
        COPY (
            WITH units AS (
                SELECT
                    try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                    upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g')) AS vin1,
                    upper(trim(coalesce(unit_type_desc, ''))) AS type1,
                    upper(regexp_replace(coalesce(vin2, ''), '\\s', '', 'g')) AS vin2,
                    upper(trim(coalesce(unit_type_desc2, ''))) AS type2
                FROM read_csv('{_sql_string(rbkj_csv)}', all_varchar=true, header=true)
            ),
            pairs AS (
                SELECT DISTINCT dot, vin1 AS vin_norm
                FROM units
                WHERE dot > 0 AND length(vin1) = 17
                  AND (type1 LIKE '%TRAILER%' OR type1 = 'INTERMODAL CHASSIS')
                UNION
                SELECT DISTINCT dot, vin2 AS vin_norm
                FROM units
                WHERE dot > 0 AND length(vin2) = 17
                  AND (type2 LIKE '%TRAILER%' OR type2 = 'INTERMODAL CHASSIS')
            ),
            multi AS (
                SELECT vin_norm
                FROM pairs
                GROUP BY vin_norm
                HAVING count(DISTINCT dot) > 1
            )
            SELECT
                p.dot,
                count(*)::UINTEGER AS trailers,
                count(m.vin_norm)::UINTEGER AS shared
            FROM pairs p
            LEFT JOIN multi m USING (vin_norm)
            GROUP BY p.dot
            ORDER BY p.dot
        ) TO '{_sql_string(out_parquet)}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  wrote {rows:,} trailer-count rows in {time.time() - t0:.1f}s")


def publish_market_pulse(out_dir):
    """Write the weekly outcome file and append this snapshot's pooled row."""
    try:
        from ingest.market_pulse import write_market_pulse
    except ImportError:
        from market_pulse import write_market_pulse
    write_market_pulse(out_dir, RAW_DIR)


def write_dataset_meta(out_dir, source_versions=None):
    """Write the manifest clients use to verify dataset freshness and integrity.

    source_versions maps each source key to its Socrata rowsUpdatedAt epoch.
    It lands in meta.json as "sources" so a client can tie the output parquet
    hashes to the exact federal input versions — the chain is input version →
    input CSV sha256 (published in change-feed-meta.json) → output sha256.
    """
    t0 = time.time()
    now = datetime.now(timezone.utc)
    files = DATASET_FILES
    sha256, row_counts, sizes = {}, {}, {}
    con = duckdb.connect()
    missing = [filename for filename in files if not os.path.isfile(os.path.join(out_dir, filename))]
    if missing:
        con.close()
        raise FileNotFoundError(
            f"Cannot write dataset manifest; required dataset artifact(s) missing: {', '.join(missing)}"
        )
    for filename in files:
        key = filename[:-len(".parquet")]
        path = os.path.join(out_dir, filename)
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                digest.update(chunk)
        sha256[key] = digest.hexdigest()
        sizes[key] = os.path.getsize(path)
        row_counts[key] = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(path)}')").fetchone()[0]

    for filename in COMPANION_FILES:
        path = os.path.join(out_dir, filename)
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            continue
        key = filename[:-len(".parquet")] if filename.endswith(".parquet") else filename[:-len(".json")]
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                digest.update(chunk)
        sha256[key] = digest.hexdigest()
        sizes[key] = os.path.getsize(path)
        if filename.endswith(".parquet"):
            row_counts[key] = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(path)}')").fetchone()[0]
        elif filename == "violation_codes.json":
            with open(path, encoding="utf-8") as handle:
                book = json.load(handle)
            codes = book.get("codes")
            if isinstance(codes, int) and codes >= 0:
                row_counts[key] = codes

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
    census_status = None
    census_csv = SOURCE_PATHS["census"]
    if os.path.isfile(census_csv):
        counted = con.execute(f"""
            SELECT nullif(trim(status_code), '') status, count(*)::BIGINT n
            FROM read_csv('{_sql_string(census_csv)}', header=true, all_varchar=true)
            WHERE nullif(trim(status_code), '') IN ('A', 'P', 'I')
            GROUP BY 1
        """).fetchall()
        counts = {status: int(n) for status, n in counted if status in ("A", "P", "I")}
        if all(code in counts for code in ("A", "P", "I")):
            census_status = {"A": counts["A"], "P": counts["P"], "I": counts["I"]}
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
        "email_coverage": email_coverage,
        "census_status": census_status,
    }
    if source_versions:
        meta["sources"] = {
            key: {"socrata_rows_updated_at": version}
            for key, version in sorted(source_versions.items())
        }
    # Atomic replace: a crash mid-write must not leave a truncated meta.json that
    # clients and verify_publication.py then reject as a corrupt publication.
    meta_path = os.path.join(out_dir, "meta.json")
    temporary_meta = meta_path + ".part"
    with open(temporary_meta, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    os.replace(temporary_meta, meta_path)
    total_rows = sum(row_counts.values())
    print(f"  meta.json: version {meta['dataset_version']}, {total_rows:,} rows across {len(sha256)} files ({time.time()-t0:.1f}s)")
    return meta


def main():
    parser = argparse.ArgumentParser(description="FMCSA static datasets and change-feed ingest pipeline")
    parser.add_argument("--skip-safety", action="store_true",
                        help="Reuse existing safety.parquet; fail if it is missing")
    parser.add_argument("--check-freshness", action="store_true", help="Skip if FMCSA metadata has not changed")
    parser.add_argument("--force-download", action="store_true")
    args = parser.parse_args()

    if args.skip_safety and not os.path.isfile(os.path.join(OUT_DIR, "safety.parquet")):
        parser.error("--skip-safety requires an existing safety.parquet; omit the flag to build it")

    state_file = os.path.join(OUT_DIR, "source_versions.json")
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
        previous_versions = saved_state.get("sources", saved_state)
    except (OSError, ValueError):
        previous_versions = {}
    if not isinstance(previous_versions, dict):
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
                        and "oos_unknown_date_orders" in chk_cols
                    )
                    has_guessed_allowed = chk_con.execute(
                        f"SELECT 1 FROM read_parquet('{details_path}') WHERE allowed_to_operate IS NOT NULL LIMIT 1"
                    ).fetchone() is not None
                    chk_con.close()
                    schema_stale = (not has_rescind_cols) or has_guessed_allowed
                except Exception:
                    schema_stale = True

            # Restored releases must contain every browser dataset. In particular,
            # insights-only repair must not exit with supplementary files absent.
            missing_outputs = [name for name in DATASET_FILES
                               if not os.path.exists(os.path.join(OUT_DIR, name))]
            missing_companions = [name for name in COMPANION_FILES
                                  if not os.path.isfile(os.path.join(OUT_DIR, name))]
            with duckdb.connect() as chk_con:
                supplementary_stale = _supplementary_schema_stale(chk_con, OUT_DIR)
            if missing_outputs or missing_companions or supplementary_stale:
                print(f"  [freshness] Missing outputs {missing_outputs} companions {missing_companions} or stale supplementary schema; rebuilding.")
                schema_stale = True

            if schema_stale:
                print("  [freshness] Core schema or required dataset outputs are stale; running full rebuild.")
                # Fall through: skip the unchanged-exit below so the full rebuild runs.
            elif needs_insights_rebuild:
                print("  [freshness] FMCSA source metadata unchanged, but derived carrier insights/stats/schema missing; rebuilding derived artifacts...")
                _restore_missing_sources(('inspections', 'crashes'))
                generate_carrier_insights(out_dir=OUT_DIR, raw_dir=RAW_DIR)
                write_dataset_meta(OUT_DIR, source_versions)
                publish_market_pulse(OUT_DIR)
                github_output = os.environ.get("GITHUB_OUTPUT")
                if github_output:
                    with open(github_output, "a", encoding="utf-8") as output:
                        output.write("changed=true\n")
                print("✨ Derived insights rebuild complete.")
                sys.exit(0)
            else:
                publish_market_pulse(OUT_DIR)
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

    if args.check_freshness:
        _restore_missing_sources(SOURCE_PATHS)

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
    con = duckdb.connect()
    build_carriers_details(con, census_csv, awh_csv, oos_csv, rev_csv, os.path.join(OUT_DIR, "carriers_details.parquet"), SOURCE_PATHS["insurance"])

    if not args.skip_safety:
        build_safety_24mo(con, crash_csv, insp_csv, os.path.join(OUT_DIR, "safety.parquet"))

    build_vin_plate_index(con, SOURCE_PATHS["roadside_units"], os.path.join(OUT_DIR, "vin_plate_index.parquet"))
    build_trailer_seen(con, SOURCE_PATHS["roadside_units"], os.path.join(OUT_DIR, "trailer_seen.parquet"))
    build_roadside_units(con, SOURCE_PATHS["roadside_units"], os.path.join(OUT_DIR, "roadside_units.parquet"))

    build_inspection_supplementary(con, insp_csv, OUT_DIR)
    build_broker_bonds(con, SOURCE_PATHS["insurance"], os.path.join(OUT_DIR, "broker_bonds.parquet"))
    build_insurance_filings(con, SOURCE_PATHS["insurance"], os.path.join(OUT_DIR, "insurance_filings.parquet"))
    build_inactive_census(con, census_csv, os.path.join(OUT_DIR, "inactive_census.parquet"))
    violation_updated = ""
    violation_version = source_versions.get("violations") if isinstance(source_versions, dict) else None
    if isinstance(violation_version, (int, float)) and violation_version > 0:
        violation_updated = datetime.fromtimestamp(violation_version, timezone.utc).strftime("%Y-%m-%d")
    build_violations(
        con,
        SOURCE_PATHS["violations"],
        os.path.join(OUT_DIR, "violations.parquet"),
        os.path.join(OUT_DIR, "violation_codes.json"),
        violation_updated,
    )
    build_authority_history(con, SOURCE_PATHS["authority_history"], os.path.join(OUT_DIR, "authority_history.parquet"))

    generate_carrier_insights(out_dir=OUT_DIR, raw_dir=RAW_DIR, con=con)

    try:
        build_change_ledger(
            con, census_csv, awh_csv, crash_csv, insp_csv,
            previous_snapshot, next_snapshot, changes_path,
            previous_versions=previous_versions if previous_snapshot else {},
        )
        append_profile_history(con, previous_snapshot, next_snapshot, os.path.join(OUT_DIR, "profile_history.parquet"))
        os.replace(next_snapshot, snapshot_path)
        os.replace(next_snapshot + '.all-status', snapshot_path + '.all-status')
    except Exception:
        if os.path.exists(next_snapshot):
            os.remove(next_snapshot)
        if os.path.exists(next_snapshot + '.all-status'):
            os.remove(next_snapshot + '.all-status')
        history_part = os.path.join(OUT_DIR, "profile_history.parquet.part")
        if os.path.exists(history_part):
            os.remove(history_part)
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
    feed_meta_path = os.path.join(OUT_DIR, "change-feed-meta.json")
    temporary_feed = feed_meta_path + ".part"
    with open(temporary_feed, "w", encoding="utf-8") as f:
        json.dump(source_versions_payload, f, indent=2)
    os.replace(temporary_feed, feed_meta_path)
    if args.check_freshness:
        save_source_versions(source_versions)

    write_dataset_meta(OUT_DIR, source_versions)
    publish_market_pulse(OUT_DIR)

    print("\n✨ FMCSA datasets and 30-day change ledger generated.")

if __name__ == "__main__":
    main()
