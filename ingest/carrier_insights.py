#!/usr/bin/env python3
"""
ingest/carrier_insights.py

Generates:
1. stats/: Top-100 summary leaderboards for ALL and per-jurisdiction scopes as one
   index plus independently cacheable scope files (the app fetches ALL then the
   selected jurisdiction). The former combined stats.json was dropped 2026-10-27:
   13.4 MB duplicating these scopes and fetched by nothing.
2. carriers_details.parquet: Enriched with insight_phone_key, insight_email_key,
   insight_address_key and shared-carrier counts. The top-100 national rank
   columns were dropped 2026-10-27 (100 of 2,244,301 rows populated, and a rank we
   compute is a verdict, not a federal fact).
"""

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
import duckdb
try:
    from ingest.federal_dates import get_24_month_cutoff
except ImportError:
    from federal_dates import get_24_month_cutoff

SCHEMA_VERSION = 1

# Shared-identifier suppression registry (registry/suppression/*.csv).
#
# A phone/address that appears on hundreds or thousands of unrelated carriers is
# a switchboard, registered agent or virtual office — not an identity signal.
# Ranking those as "top shared identifiers" is technically true and practically
# misleading, so they are excluded from the leader-boards that feed stats.json.
#
# This was documented as an active guardrail long before it was wired up; the
# registry shipped with real data (332 phones, 60 addresses) and zero consumers.
SUPPRESSION_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "registry", "suppression")


def load_suppressed_keys() -> tuple[set[str], set[str]]:
    """Return (suppressed_phone_digits, suppressed_address_keys).

    Address keys are built with the same normalization the pipeline uses:
    'STREET|CITY|STATE|ZIP|COUNTRY' upper-cased. The registry CSV carries
    street/city/state only, so matching is done on the (street,city,state)
    prefix of the key.
    """
    phones: set[str] = set()
    addresses: set[str] = set()
    import csv as _csv

    phone_csv = os.path.join(SUPPRESSION_DIR, "phones.csv")
    if os.path.exists(phone_csv):
        with open(phone_csv, newline="", encoding="utf-8") as f:
            for row in _csv.DictReader(f):
                digits = re.sub(r"[^0-9]", "", row.get("phone") or "")
                if digits:
                    # Normalise a leading US country code the same way phone_key does.
                    if len(digits) == 11 and digits.startswith("1"):
                        digits = digits[1:]
                    phones.add(digits)

    addr_csv = os.path.join(SUPPRESSION_DIR, "addresses.csv")
    if os.path.exists(addr_csv):
        with open(addr_csv, newline="", encoding="utf-8") as f:
            for row in _csv.DictReader(f):
                street = (row.get("street") or "").strip().upper()
                city = (row.get("city") or "").strip().upper()
                state = (row.get("state") or "").strip().upper()
                if street and city and state:
                    addresses.add(f"{street}|{city}|{state}")
    return phones, addresses

DERIVED_INSIGHT_COLUMNS = [
    "insight_phone_key", "insight_email_key", "insight_address_key",
    "phone_carrier_count", "email_carrier_count", "address_carrier_count",
    "phone_inactive_count", "email_inactive_count", "address_inactive_count",
    # rank_* were removed on purpose (2026-10-27): only 100 of 2,244,301 rows were
    # ever populated, and a rank we compute ourselves is a verdict about a carrier,
    # not a federal fact. useDuckDB already refused to read them. The leaderboards
    # in stats.json are computed separately from t_active_safety and are unaffected.
]


def sql_escape(s):
    if s is None:
        return ""
    return str(s).replace("'", "''")


def compute_time_series(con, raw_dir, cutoff_str, max_date_str):
    """
    Computes compact monthly time-series for inspections and crashes from raw CSVs.
    Validates date window: >= cutoff_str and <= max_date_str.
    Tracks unparsed/invalid date exclusions accurately.
    """
    time_series = {
        "inspections": [],
        "inspection_levels": [],
        "inspection_statuses": [],
        "crashes": []
    }
    excluded_insp_dates = 0
    excluded_crash_dates = 0

    if not raw_dir:
        return time_series, {
            "time_series_window": f">= {cutoff_str} and <= {max_date_str}",
            "ci_status_semantics": "CI_STATUS_CODE tracks MCMIS processing and closeout; closed status does NOT indicate clean or violation-free",
            "excluded_unparsed_dates": 0
        }

    insp_csv = os.path.join(raw_dir, "inspections.csv")
    crash_csv = os.path.join(raw_dir, "crashes.csv")

    if os.path.exists(insp_csv):
        print("  [carrier_insights] Computing inspections time series from raw CSV...")
        # Check invalid/out-of-window dates
        q_insp_excl = f"""
        SELECT count(*)::INTEGER
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE INSP_DATE IS NULL 
           OR try_strptime(INSP_DATE, '%Y%m%d') IS NULL
           OR INSP_DATE < '{cutoff_str}'
           OR INSP_DATE > '{max_date_str}';
        """
        excluded_insp_dates = con.execute(q_insp_excl).fetchone()[0]

        q_insp = f"""
        SELECT 
            strftime(try_strptime(INSP_DATE, '%Y%m%d'), '%Y-%m') AS month,
            coalesce(nullif(trim(REPORT_STATE), ''), '??') AS state,
            count(DISTINCT INSPECTION_ID)::INTEGER as total,
            count(DISTINCT CASE WHEN try_cast(VIOL_TOTAL AS INTEGER) > 0 THEN INSPECTION_ID END)::INTEGER as with_violations,
            count(DISTINCT CASE WHEN try_cast(OOS_TOTAL AS INTEGER) > 0 THEN INSPECTION_ID END)::INTEGER as with_oos,
            count(DISTINCT CASE WHEN try_cast(VIOL_TOTAL AS INTEGER) = 0 THEN INSPECTION_ID END)::INTEGER as zero_recorded_violations,
            count(DISTINCT CASE WHEN try_cast(VIOL_TOTAL AS INTEGER) IS NULL THEN INSPECTION_ID END)::INTEGER as unknown_outcome,
            count(DISTINCT CASE WHEN try_cast(DRIVER_OOS_TOTAL AS INTEGER) > 0 THEN INSPECTION_ID END)::INTEGER as driver_oos_inspections,
            count(DISTINCT CASE WHEN try_cast(VEHICLE_OOS_TOTAL AS INTEGER) > 0 THEN INSPECTION_ID END)::INTEGER as vehicle_oos_inspections
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE INSP_DATE >= '{cutoff_str}' 
          AND INSP_DATE <= '{max_date_str}'
          AND try_strptime(INSP_DATE, '%Y%m%d') IS NOT NULL
        GROUP BY 1, 2
        ORDER BY 1 DESC, 2 ASC;
        """
        rows = con.execute(q_insp).fetchall()
        for r in rows:
            time_series["inspections"].append({
                "month": r[0],
                "state": r[1],
                "total": r[2],
                "with_violations": r[3],
                "with_oos": r[4],
                "zero_recorded_violations": r[5],
                "unknown_outcome": r[6],
                "driver_oos_inspections": r[7],
                "vehicle_oos_inspections": r[8]
            })

        q_levels = f"""
        SELECT 
            coalesce(nullif(trim(INSP_LEVEL_ID), ''), 'UNKNOWN') as level,
            count(DISTINCT INSPECTION_ID)::INTEGER as total
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE INSP_DATE >= '{cutoff_str}' 
          AND INSP_DATE <= '{max_date_str}'
          AND try_strptime(INSP_DATE, '%Y%m%d') IS NOT NULL
        GROUP BY 1
        ORDER BY 2 DESC;
        """
        rows_lvl = con.execute(q_levels).fetchall()
        for r in rows_lvl:
            time_series["inspection_levels"].append({
                "level": str(r[0]),
                "total": r[1]
            })

        q_statuses = f"""
        SELECT 
            coalesce(nullif(trim(CI_STATUS_CODE), ''), 'UNKNOWN') as status,
            count(DISTINCT INSPECTION_ID)::INTEGER as total
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE INSP_DATE >= '{cutoff_str}' 
          AND INSP_DATE <= '{max_date_str}'
          AND try_strptime(INSP_DATE, '%Y%m%d') IS NOT NULL
        GROUP BY 1
        ORDER BY 2 DESC;
        """
        rows_st = con.execute(q_statuses).fetchall()
        for r in rows_st:
            time_series["inspection_statuses"].append({
                "status": str(r[0]),
                "total": r[1]
            })

    if os.path.exists(crash_csv):
        print("  [carrier_insights] Computing crashes time series from raw CSV...")
        q_crash_excl = f"""
        SELECT count(*)::INTEGER
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE REPORT_DATE IS NULL 
           OR try_strptime(REPORT_DATE, '%Y%m%d') IS NULL
           OR REPORT_DATE < '{cutoff_str}'
           OR REPORT_DATE > '{max_date_str}';
        """
        excluded_crash_dates = con.execute(q_crash_excl).fetchone()[0]

        q_crashes = f"""
        SELECT 
            strftime(try_strptime(REPORT_DATE, '%Y%m%d'), '%Y-%m') AS month,
            coalesce(nullif(trim(REPORT_STATE), ''), nullif(trim(STATE), ''), '??') AS state,
            count(DISTINCT CRASH_ID)::INTEGER as total,
            count(DISTINCT CASE WHEN try_cast(FATALITIES AS INTEGER) > 0 THEN CRASH_ID END)::INTEGER as fatal_crashes,
            count(DISTINCT CASE WHEN try_cast(INJURIES AS INTEGER) > 0 THEN CRASH_ID END)::INTEGER as injury_crashes,
            count(DISTINCT CASE WHEN upper(trim(TOW_AWAY)) = 'Y' THEN CRASH_ID END)::INTEGER as tow_away,
            sum(coalesce(try_cast(FATALITIES AS INTEGER), 0))::INTEGER as fatalities,
            sum(coalesce(try_cast(INJURIES AS INTEGER), 0))::INTEGER as injuries
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE REPORT_DATE >= '{cutoff_str}' 
          AND REPORT_DATE <= '{max_date_str}'
          AND try_strptime(REPORT_DATE, '%Y%m%d') IS NOT NULL
        GROUP BY 1, 2
        ORDER BY 1 DESC, 2 ASC;
        """
        rows = con.execute(q_crashes).fetchall()
        for r in rows:
            time_series["crashes"].append({
                "month": r[0],
                "state": r[1],
                "total": r[2],
                "fatal_crashes": r[3],
                "injury_crashes": r[4],
                "tow_away": r[5],
                "fatalities": r[6],
                "injuries": r[7]
            })

    methodology_notes = {
        "time_series_window": f">= {cutoff_str} to {max_date_str}",
        "inspections_source": "FMCSA MCMIS Inspections dataset (reporting state, distinct INSPECTION_ID)",
        "crashes_source": "FMCSA MCMIS Crashes dataset (coalesced report/event state, distinct CRASH_ID)",
        "ci_status_semantics": "CI_STATUS_CODE tracks MCMIS processing and closeout; closed status does NOT indicate clean or violation-free",
        "excluded_unparsed_dates": {
            "inspections_excluded_or_out_of_window": excluded_insp_dates,
            "crashes_excluded_or_out_of_window": excluded_crash_dates
        }
    }
    return time_series, methodology_notes


LEVEL_DESCRIPTIONS = {
    "1": "North American Standard (Full Vehicle & Driver)",
    "2": "Walk-Around Driver & Vehicle Inspection",
    "3": "Driver, Credential & ELD-Only Inspection",
    "4": "Special Study / One-Time Examination",
    "5": "Vehicle-Only Inspection (No Driver Present)",
    "6": "Enhanced NAS Radioactive Hazmat Inspection",
}

DOW_NAMES = {
    1: "Mon",
    2: "Tue",
    3: "Wed",
    4: "Thu",
    5: "Fri",
    6: "Sat",
    7: "Sun",
}


def compute_inspection_analytics(con, raw_dir, generated_at=None):
    """
    Compiles multi-dimensional observatory statistics from raw inspections.csv (fx4q-ay7w):
    - National ('ALL') and per-jurisdiction summaries (durations, OOS, facility type, special flags)
    - 24-hour clock distributions (by scope)
    - Day-of-week distributions (by scope)
    - 7x24 Day x Hour matrix (national)
    - Inspection level duration & outcome breakdown (by scope)
    - Weigh station / scale house & roadside location rankings (top 100 ALL + top 25 per state)
    - Source office / agency rankings (top 40 ALL + top 12 per state)
    - Gross Combination Vehicle Weight (GCVW) bracket distributions
    """
    if not raw_dir:
        return None
    insp_csv = os.path.join(raw_dir, "inspections.csv")
    if not os.path.exists(insp_csv):
        return None

    t0 = time.time()
    print("  [carrier_insights] Compiling deep inspection observatory analytics from fx4q-ay7w...")
    if not generated_at:
        generated_at = datetime.now(timezone.utc).isoformat(timespec="seconds")

    con.execute(f"""
    CREATE OR REPLACE TEMP TABLE t_insp_obs AS
    SELECT
        try_cast(inspection_id AS UINTEGER) AS inspection_id,
        try_cast(regexp_replace(coalesce(dot_number, ''), '[^0-9]', '', 'g') AS UINTEGER) AS dot_num,
        coalesce(nullif(trim(insp_carrier_name), ''), '') AS carrier_name,
        coalesce(nullif(trim(report_state), ''), '??') AS state,
        nullif(trim(insp_date), '') AS insp_date,
        try_strptime(nullif(trim(insp_date), ''), '%Y%m%d') AS dt,
        CASE
            WHEN length(trim(insp_start_time)) BETWEEN 3 AND 4
             AND try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 1, 2) AS INTEGER) BETWEEN 0 AND 23
             AND try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 3, 2) AS INTEGER) BETWEEN 0 AND 59
            THEN try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 1, 2) AS INTEGER)
            ELSE NULL
        END AS start_hr,
        CASE
            WHEN length(trim(insp_start_time)) BETWEEN 3 AND 4
             AND length(trim(insp_end_time)) BETWEEN 3 AND 4
             AND try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 1, 2) AS INTEGER) BETWEEN 0 AND 23
             AND try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 3, 2) AS INTEGER) BETWEEN 0 AND 59
             AND try_cast(substr(lpad(trim(insp_end_time), 4, '0'), 1, 2) AS INTEGER) BETWEEN 0 AND 23
             AND try_cast(substr(lpad(trim(insp_end_time), 4, '0'), 3, 2) AS INTEGER) BETWEEN 0 AND 59
            THEN (try_cast(substr(lpad(trim(insp_end_time), 4, '0'), 1, 2) AS INTEGER) * 60 + try_cast(substr(lpad(trim(insp_end_time), 4, '0'), 3, 2) AS INTEGER))
               - (try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 1, 2) AS INTEGER) * 60 + try_cast(substr(lpad(trim(insp_start_time), 4, '0'), 3, 2) AS INTEGER))
            ELSE NULL
        END AS raw_dur_min,
        coalesce(nullif(trim(insp_level_id), ''), 'UNKNOWN') AS level,
        coalesce(nullif(trim(insp_facility), ''), 'U') AS facility,
        coalesce(nullif(trim(location), ''), '') AS loc_code,
        coalesce(nullif(trim(location_desc), ''), '') AS loc_desc,
        coalesce(nullif(trim(source_office), ''), '') AS source_office,
        coalesce(nullif(trim(service_center), ''), '') AS service_center,
        coalesce(nullif(trim(traffic_enf), ''), 'U') AS traffic_enf,
        coalesce(nullif(trim(size_weight_enf), ''), 'U') AS size_weight_enf,
        coalesce(nullif(trim(post_acc_ind), ''), 'U') AS post_acc,
        coalesce(nullif(trim(alcohol_control_sub), ''), 'U') AS alcohol_sub,
        coalesce(nullif(trim(drug_intrdctn_search), ''), 'U') AS drug_search,
        coalesce(try_cast(nullif(trim(drug_intrdctn_arrests), '') AS INTEGER), 0) AS drug_arrests,
        coalesce(nullif(trim(hazmat_placard_req), ''), 'U') AS hm_placard,
        coalesce(nullif(trim(cargo_tank), ''), '') AS cargo_tank,
        coalesce(try_cast(nullif(trim(gross_comb_veh_wt), '') AS BIGINT), 0) AS gcvw,
        coalesce(try_cast(nullif(trim(viol_total), '') AS INTEGER), 0) AS viol_total,
        coalesce(try_cast(nullif(trim(oos_total), '') AS INTEGER), 0) AS oos_total,
        coalesce(try_cast(nullif(trim(driver_oos_total), '') AS INTEGER), 0) AS drv_oos,
        coalesce(try_cast(nullif(trim(vehicle_oos_total), '') AS INTEGER), 0) AS veh_oos,
        coalesce(try_cast(nullif(trim(hazmat_oos_total), '') AS INTEGER), 0) AS hm_oos,
        date_diff('day', try_strptime(nullif(trim(insp_date), ''), '%Y%m%d'), try_strptime(substr(trim(upload_date), 1, 8), '%Y%m%d')) AS upload_lag_days
    FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
    WHERE try_strptime(nullif(trim(insp_date), ''), '%Y%m%d') IS NOT NULL
    """)

    win_row = con.execute("""
        SELECT count(*)::INTEGER,
               min(insp_date),
               max(insp_date),
               count(*) FILTER (WHERE raw_dur_min BETWEEN 1 AND 360)::INTEGER
        FROM t_insp_obs
    """).fetchone()

    summary_by_scope = {}
    for r in con.execute("""
        SELECT
            coalesce(state, 'ALL') AS sc,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            count(*) FILTER (WHERE drv_oos > 0)::INTEGER AS driver_oos,
            count(*) FILTER (WHERE veh_oos > 0)::INTEGER AS vehicle_oos,
            count(*) FILTER (WHERE hm_oos > 0)::INTEGER AS hazmat_oos,
            coalesce(round(median(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS med_dur,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur,
            count(*) FILTER (WHERE raw_dur_min BETWEEN 1 AND 360)::INTEGER AS valid_dur_cnt,
            count(*) FILTER (WHERE facility = 'R')::INTEGER AS roadside_cnt,
            count(*) FILTER (WHERE facility = 'R' AND oos_total > 0)::INTEGER AS roadside_oos,
            count(*) FILTER (WHERE facility = 'F')::INTEGER AS fixed_cnt,
            count(*) FILTER (WHERE facility = 'F' AND oos_total > 0)::INTEGER AS fixed_oos,
            count(*) FILTER (WHERE post_acc = 'Y')::INTEGER AS post_acc_cnt,
            count(*) FILTER (WHERE post_acc = 'Y' AND oos_total > 0)::INTEGER AS post_acc_oos,
            count(*) FILTER (WHERE traffic_enf = 'Y')::INTEGER AS traffic_enf_cnt,
            count(*) FILTER (WHERE traffic_enf = 'Y' AND oos_total > 0)::INTEGER AS traffic_enf_oos,
            count(*) FILTER (WHERE size_weight_enf = 'Y')::INTEGER AS size_weight_cnt,
            count(*) FILTER (WHERE size_weight_enf = 'Y' AND oos_total > 0)::INTEGER AS size_weight_oos,
            count(*) FILTER (WHERE alcohol_sub = 'Y')::INTEGER AS alcohol_cnt,
            count(*) FILTER (WHERE drug_search = 'Y')::INTEGER AS drug_search_cnt,
            coalesce(sum(CASE WHEN drug_arrests > 0 THEN drug_arrests ELSE 0 END), 0)::INTEGER AS drug_arrests_total,
            count(*) FILTER (WHERE hm_placard = 'Y')::INTEGER AS hm_placard_cnt,
            count(*) FILTER (WHERE cargo_tank NOT IN ('', 'NON', 'N'))::INTEGER AS cargo_tank_cnt,
            coalesce(round(median(CASE WHEN upload_lag_days BETWEEN 0 AND 365 THEN upload_lag_days END), 1), 0.0) AS med_upload_lag
        FROM t_insp_obs
        GROUP BY GROUPING SETS ((state), ())
    """).fetchall():
        summary_by_scope[r[0]] = {
            "total": r[1],
            "with_violations": r[2],
            "with_oos": r[3],
            "driver_oos": r[4],
            "vehicle_oos": r[5],
            "hazmat_oos": r[6],
            "median_duration_min": float(r[7]),
            "avg_duration_min": float(r[8]),
            "valid_duration_count": r[9],
            "roadside_count": r[10],
            "roadside_oos": r[11],
            "fixed_scale_count": r[12],
            "fixed_scale_oos": r[13],
            "post_accident_count": r[14],
            "post_accident_oos": r[15],
            "traffic_enf_count": r[16],
            "traffic_enf_oos": r[17],
            "size_weight_count": r[18],
            "size_weight_oos": r[19],
            "alcohol_sub_count": r[20],
            "drug_search_count": r[21],
            "drug_arrests_total": r[22],
            "hazmat_placard_count": r[23],
            "cargo_tank_count": r[24],
            "median_upload_lag_days": float(r[25]),
        }

    hourly_by_scope = {}
    for r in con.execute("""
        SELECT
            coalesce(state, 'ALL') AS sc,
            start_hr AS hr,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur
        FROM t_insp_obs
        WHERE start_hr IS NOT NULL
        GROUP BY GROUPING SETS ((state, start_hr), (start_hr))
        ORDER BY sc, hr
    """).fetchall():
        hourly_by_scope.setdefault(r[0], []).append({
            "hour": r[1],
            "total": r[2],
            "with_violations": r[3],
            "with_oos": r[4],
            "avg_duration_min": float(r[5]),
        })

    dow_by_scope = {}
    for r in con.execute("""
        SELECT
            coalesce(state, 'ALL') AS sc,
            isodow(dt)::INTEGER AS dow,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur
        FROM t_insp_obs
        WHERE dt IS NOT NULL
        GROUP BY GROUPING SETS ((state, isodow(dt)), (isodow(dt)))
        ORDER BY sc, dow
    """).fetchall():
        dow_by_scope.setdefault(r[0], []).append({
            "dow": r[1],
            "day": DOW_NAMES.get(r[1], str(r[1])),
            "total": r[2],
            "with_violations": r[3],
            "with_oos": r[4],
            "avg_duration_min": float(r[5]),
        })

    day_hour_matrix = []
    for r in con.execute("""
        SELECT
            isodow(dt)::INTEGER AS dow,
            start_hr AS hr,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur
        FROM t_insp_obs
        WHERE dt IS NOT NULL AND start_hr IS NOT NULL
        GROUP BY 1, 2
        ORDER BY 1, 2
    """).fetchall():
        day_hour_matrix.append({
            "dow": r[0],
            "day": DOW_NAMES.get(r[0], str(r[0])),
            "hour": r[1],
            "total": r[2],
            "with_oos": r[3],
            "avg_duration_min": float(r[4]),
        })

    levels_by_scope = {}
    for r in con.execute("""
        SELECT
            coalesce(state, 'ALL') AS sc,
            level,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            count(*) FILTER (WHERE drv_oos > 0)::INTEGER AS driver_oos,
            count(*) FILTER (WHERE veh_oos > 0)::INTEGER AS vehicle_oos,
            coalesce(round(median(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS med_dur,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur
        FROM t_insp_obs
        WHERE level IN ('1', '2', '3', '4', '5', '6')
        GROUP BY GROUPING SETS ((state, level), (level))
        ORDER BY sc, level
    """).fetchall():
        levels_by_scope.setdefault(r[0], []).append({
            "level": r[1],
            "description": LEVEL_DESCRIPTIONS.get(r[1], f"Level {r[1]}"),
            "total": r[2],
            "with_violations": r[3],
            "with_oos": r[4],
            "driver_oos": r[5],
            "vehicle_oos": r[6],
            "median_duration_min": float(r[7]),
            "avg_duration_min": float(r[8]),
        })

    # Weigh stations & named locations: exclude generic bare 2-letter state codes and generic 'ROADSIDE'
    locations_by_scope = {"ALL": []}
    con.execute("""
        CREATE OR REPLACE TEMP TABLE t_loc_top_carrier AS
        SELECT
            state,
            loc_desc,
            arg_max(dot_num, cnt)::INTEGER AS top_dot,
            arg_max(cname, cnt) AS top_carrier_name,
            max(cnt)::INTEGER AS top_carrier_count
        FROM (
            SELECT
                state,
                loc_desc,
                dot_num,
                any_value(carrier_name) AS cname,
                count(*)::INTEGER AS cnt
            FROM t_insp_obs
            WHERE length(loc_desc) > 2
              AND loc_desc NOT IN ('ROADSIDE', 'UNKNOWN', 'NONE', 'N/A', 'NA')
              AND loc_desc != state
              AND dot_num IS NOT NULL
            GROUP BY 1, 2, 3
        )
        GROUP BY 1, 2
    """)

    con.execute("""
        CREATE OR REPLACE TEMP TABLE t_loc_agg AS
        SELECT
            b.*,
            tc.top_dot,
            tc.top_carrier_name,
            tc.top_carrier_count
        FROM (
            SELECT
                state,
                loc_desc,
                mode(loc_code) AS loc_code,
                mode(facility) AS facility,
                count(*)::INTEGER AS total,
                count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
                count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
                count(*) FILTER (WHERE drv_oos > 0)::INTEGER AS driver_oos,
                count(*) FILTER (WHERE veh_oos > 0)::INTEGER AS vehicle_oos,
                coalesce(round(median(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS med_dur,
                coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur,
                count(*) FILTER (WHERE level = '1')::INTEGER AS level1_cnt,
                count(*) FILTER (WHERE level = '2')::INTEGER AS level2_cnt,
                count(*) FILTER (WHERE level = '3')::INTEGER AS level3_cnt
            FROM t_insp_obs
            WHERE length(loc_desc) > 2
              AND loc_desc NOT IN ('ROADSIDE', 'UNKNOWN', 'NONE', 'N/A', 'NA')
              AND loc_desc != state
            GROUP BY state, loc_desc
            HAVING count(*) >= 25
        ) b
        LEFT JOIN t_loc_top_carrier tc USING (state, loc_desc)
    """)

    # Build a DOT -> MC lookup for top station carriers + leaderboard carriers
    dot_mc_map = {}
    details_pq = os.path.join(os.path.dirname(raw_dir), "export", "carriers_details.parquet")
    if os.path.exists(details_pq):
        import glob as _glob
        lb_dots = set()
        stats_glob = os.path.join(os.path.dirname(raw_dir), "export", "stats", "*.json")
        for sp in _glob.glob(stats_glob):
            if sp.endswith("index.json"):
                continue
            sc_code = os.path.basename(sp).split("-")[0]
            try:
                with open(sp, "r", encoding="utf-8") as sf:
                    sdata = json.load(sf)
                lim = 100 if sc_code == "ALL" else 15
                for items in sdata.values():
                    if isinstance(items, list):
                        for it in items[:lim]:
                            if isinstance(it, dict) and it.get("dot"):
                                lb_dots.add(int(it["dot"]))
            except Exception:
                pass
        for r in con.execute("SELECT DISTINCT top_dot FROM t_loc_agg WHERE top_dot IS NOT NULL").fetchall():
            lb_dots.add(int(r[0]))
        if lb_dots:
            dot_csv = ",".join(str(d) for d in sorted(lb_dots))
            for d_val, mc_val in con.execute(
                f"SELECT dot, mc FROM read_parquet('{details_pq}') WHERE dot IN ({dot_csv}) AND mc IS NOT NULL"
            ).fetchall():
                dot_mc_map[str(int(d_val))] = int(mc_val)

    for r in con.execute("""
        SELECT state, loc_desc, loc_code, facility, total, with_violations, with_oos,
               driver_oos, vehicle_oos, med_dur, avg_dur, level1_cnt, level2_cnt, level3_cnt,
               top_dot, top_carrier_name, top_carrier_count
        FROM t_loc_agg
        ORDER BY total DESC, state ASC, loc_desc ASC
        LIMIT 120
    """).fetchall():
        tdot = int(r[14]) if r[14] is not None else None
        locations_by_scope["ALL"].append({
            "state": r[0],
            "location_desc": r[1],
            "location_code": r[2],
            "facility": r[3],
            "total": r[4],
            "with_violations": r[5],
            "with_oos": r[6],
            "driver_oos": r[7],
            "vehicle_oos": r[8],
            "median_duration_min": float(r[9]),
            "avg_duration_min": float(r[10]),
            "level1_count": r[11],
            "level2_count": r[12],
            "level3_count": r[13],
            "top_dot": tdot,
            "top_mc": dot_mc_map.get(str(tdot)) if tdot else None,
            "top_carrier_name": r[15] or None,
            "top_carrier_count": int(r[16]) if r[16] is not None else None,
        })

    for r in con.execute("""
        SELECT state, loc_desc, loc_code, facility, total, with_violations, with_oos,
               driver_oos, vehicle_oos, med_dur, avg_dur, level1_cnt, level2_cnt, level3_cnt,
               top_dot, top_carrier_name, top_carrier_count
        FROM (
            SELECT *, row_number() OVER (PARTITION BY state ORDER BY total DESC, loc_desc ASC) AS rn
            FROM t_loc_agg
        )
        WHERE rn <= 25
        ORDER BY state ASC, total DESC
    """).fetchall():
        tdot = int(r[14]) if r[14] is not None else None
        locations_by_scope.setdefault(r[0], []).append({
            "state": r[0],
            "location_desc": r[1],
            "location_code": r[2],
            "facility": r[3],
            "total": r[4],
            "with_violations": r[5],
            "with_oos": r[6],
            "driver_oos": r[7],
            "vehicle_oos": r[8],
            "median_duration_min": float(r[9]),
            "avg_duration_min": float(r[10]),
            "level1_count": r[11],
            "level2_count": r[12],
            "level3_count": r[13],
            "top_dot": tdot,
            "top_mc": dot_mc_map.get(str(tdot)) if tdot else None,
            "top_carrier_name": r[15] or None,
            "top_carrier_count": int(r[16]) if r[16] is not None else None,
        })

    # Compact docket join for scale (F) rows: the carrier docket carries only
    # state + location_desc, no location_code, so the key is report state and
    # the normalized description. Normalization is trim + uppercase + collapse
    # inner whitespace runs — the same three steps the docket applies
    # (useStats.normalizeStationText). Road (R) rows are excluded: this map
    # answers "was this a weigh station", and a road row never is.
    # HAVING 25 matches the floor on t_loc_agg; see MEASUREMENTS.md for the
    # named-station coverage that floor leaves out.
    station_lookup = {}
    con.execute("""
        CREATE OR REPLACE TEMP TABLE t_station_obs AS
        SELECT
            state,
            regexp_replace(upper(trim(loc_desc)), '\\s+', ' ', 'g') AS k,
            mode(loc_code) AS loc_code,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            coalesce(round(median(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS med_dur
        FROM t_insp_obs
        WHERE facility = 'F'
          AND length(loc_desc) > 2
          AND loc_desc NOT IN ('ROADSIDE', 'UNKNOWN', 'NONE', 'N/A', 'NA')
          AND loc_desc != state
        GROUP BY 1, 2
        HAVING count(*) >= 25
    """)
    con.execute("""
        CREATE OR REPLACE TEMP TABLE t_station_tops AS
        SELECT state, k,
            arg_max(dot_num, cnt)::INTEGER AS top_dot,
            arg_max(cname, cnt) AS top_carrier_name,
            max(cnt)::INTEGER AS top_carrier_count
        FROM (
            SELECT
                state,
                regexp_replace(upper(trim(loc_desc)), '\\s+', ' ', 'g') AS k,
                dot_num,
                any_value(carrier_name) AS cname,
                count(*)::INTEGER AS cnt
            FROM t_insp_obs
            WHERE facility = 'F'
              AND length(loc_desc) > 2
              AND loc_desc NOT IN ('ROADSIDE', 'UNKNOWN', 'NONE', 'N/A', 'NA')
              AND loc_desc != state
              AND dot_num IS NOT NULL
            GROUP BY 1, 2, 3
        )
        GROUP BY 1, 2
    """)
    for r in con.execute("""
        SELECT o.state, o.k, o.loc_code, o.total, o.with_violations, o.with_oos,
               o.med_dur, t.top_dot, t.top_carrier_name, t.top_carrier_count
        FROM t_station_obs o
        LEFT JOIN t_station_tops t USING (state, k)
        ORDER BY o.total DESC, o.state ASC, o.k ASC
    """).fetchall():
        tdot = int(r[7]) if r[7] is not None else None
        station_lookup[f"{r[0]}|{r[1]}"] = [
            r[2] or "", int(r[3]), int(r[4]), int(r[5]), float(r[6]),
            tdot, r[8] or None, int(r[9]) if r[9] is not None else None,
        ]

    offices_by_scope = {"ALL": []}
    con.execute("""
        CREATE OR REPLACE TEMP TABLE t_off_agg AS
        SELECT
            state,
            source_office,
            mode(service_center) AS service_center,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE viol_total > 0)::INTEGER AS with_violations,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur,
            coalesce(round(median(CASE WHEN upload_lag_days BETWEEN 0 AND 365 THEN upload_lag_days END), 1), 0.0) AS med_lag
        FROM t_insp_obs
        WHERE source_office != ''
        GROUP BY state, source_office
        HAVING count(*) >= 20
    """)

    for r in con.execute("""
        SELECT state, source_office, service_center, total, with_violations, with_oos, avg_dur, med_lag
        FROM t_off_agg
        ORDER BY total DESC, state ASC, source_office ASC
        LIMIT 50
    """).fetchall():
        offices_by_scope["ALL"].append({
            "state": r[0],
            "office": r[1],
            "service_center": r[2],
            "total": r[3],
            "with_violations": r[4],
            "with_oos": r[5],
            "avg_duration_min": float(r[6]),
            "median_upload_lag_days": float(r[7]),
        })

    for r in con.execute("""
        SELECT state, source_office, service_center, total, with_violations, with_oos, avg_dur, med_lag
        FROM (
            SELECT *, row_number() OVER (PARTITION BY state ORDER BY total DESC, source_office ASC) AS rn
            FROM t_off_agg
        )
        WHERE rn <= 12
        ORDER BY state ASC, total DESC
    """).fetchall():
        offices_by_scope.setdefault(r[0], []).append({
            "state": r[0],
            "office": r[1],
            "service_center": r[2],
            "total": r[3],
            "with_violations": r[4],
            "with_oos": r[5],
            "avg_duration_min": float(r[6]),
            "median_upload_lag_days": float(r[7]),
        })

    weights_by_scope = {}
    for r in con.execute("""
        WITH bucketed AS (
            SELECT
                state,
                CASE
                    WHEN gcvw <= 0 THEN 0
                    WHEN gcvw <= 26000 THEN 1
                    WHEN gcvw <= 60000 THEN 2
                    WHEN gcvw <= 80000 THEN 3
                    WHEN gcvw <= 120000 THEN 4
                    ELSE 5
                END AS b_idx,
                oos_total,
                raw_dur_min
            FROM t_insp_obs
        )
        SELECT
            coalesce(state, 'ALL') AS sc,
            b_idx,
            count(*)::INTEGER AS total,
            count(*) FILTER (WHERE oos_total > 0)::INTEGER AS with_oos,
            coalesce(round(avg(CASE WHEN raw_dur_min BETWEEN 1 AND 360 THEN raw_dur_min END), 1), 0.0) AS avg_dur
        FROM bucketed
        GROUP BY GROUPING SETS ((state, b_idx), (b_idx))
        ORDER BY sc, b_idx
    """).fetchall():
        b_labels = {
            0: ("unreported", "Unreported / 0 lbs"),
            1: ("light_26k", "Light / Medium (1–26,000 lbs)"),
            2: ("medium_60k", "Straight / Light Combo (26,001–60,000 lbs)"),
            3: ("standard_80k", "Standard Class 8 (60,001–80,000 lbs)"),
            4: ("heavy_120k", "Heavy / Permit (80,001–120,000 lbs)"),
            5: ("superload", "Super-Load (>120,000 lbs)"),
        }
        bid, blabel = b_labels.get(r[1], (str(r[1]), str(r[1])))
        weights_by_scope.setdefault(r[0], []).append({
            "id": bid,
            "label": blabel,
            "total": r[2],
            "with_oos": r[3],
            "avg_duration_min": float(r[4]),
        })

    min_d = str(win_row[1] or "")
    max_d = str(win_row[2] or "")
    min_fmt = f"{min_d[:4]}-{min_d[4:6]}-{min_d[6:8]}" if len(min_d) == 8 else min_d
    max_fmt = f"{max_d[:4]}-{max_d[4:6]}-{max_d[6:8]}" if len(max_d) == 8 else max_d

    payload = {
        "schema_version": 1,
        "generated_at": generated_at,
        "window": {
            "source_id": "fx4q-ay7w",
            "source_name": "FMCSA MCMIS Vehicle Inspection File",
            "min_date": min_fmt,
            "max_date": max_fmt,
            "total_records": int(win_row[0] or 0),
            "valid_duration_records": int(win_row[3] or 0),
            "duration_rule": "Calculated from reported INSP_START_TIME and INSP_END_TIME where duration is between 1 and 360 minutes",
            "privacy_note": "Per FMCSA Socrata metadata, individual driver names/IDs, officer names, and VINs are excluded from fx4q-ay7w. Figures are recorded inspection events in this snapshot.",
        },
        "summary_by_scope": summary_by_scope,
        "hourly_by_scope": hourly_by_scope,
        "dow_by_scope": dow_by_scope,
        "day_hour_matrix": day_hour_matrix,
        "levels_by_scope": levels_by_scope,
        "locations_by_scope": locations_by_scope,
        "offices_by_scope": offices_by_scope,
        "weights_by_scope": weights_by_scope,
        "station_lookup": station_lookup,
        "dot_mc_map": dot_mc_map,
    }
    print(f"  [carrier_insights] Inspection observatory compiled in {time.time()-t0:.1f}s ({win_row[0]:,} records).")
    return payload


def format_phone_display(phone_digits):
    if len(phone_digits) == 10:
        return f"({phone_digits[:3]}) {phone_digits[3:6]}-{phone_digits[6:]}"
    return phone_digits


def generate_carrier_insights(out_dir, raw_dir=None, con=None):
    """
    Main entrypoint for insights and stats generation.
    Idempotent on previously enriched parquet files.
    Materializes intermediate tables before atomic replacement at final success.
    """
    t0 = time.time()
    details_parquet = os.path.join(out_dir, "carriers_details.parquet")
    safety_parquet = os.path.join(out_dir, "safety.parquet")

    if not os.path.exists(details_parquet):
        raise FileNotFoundError(f"Missing required artifact: {details_parquet}")

    has_safety = os.path.exists(safety_parquet)
    if not has_safety:
        print(f"  [carrier_insights] Warning: {safety_parquet} not found; safety ranks will default to NULL.")

    close_con = False
    if con is None:
        con = duckdb.connect()
        close_con = True

    try:
        print(f"\n--- Ingest-Time Carrier Insights & Dataset Stats ---")
        now_dt = datetime.now(timezone.utc)
        generated_at = now_dt.isoformat(timespec="seconds")
        max_date_str = now_dt.strftime("%Y%m%d")
        cutoff_str = get_24_month_cutoff()

        # Check existing columns in details parquet for idempotence
        existing_cols = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{details_parquet}')").fetchall()]
        cols_to_exclude = [c for c in DERIVED_INSIGHT_COLUMNS if c in existing_cols]
        exclude_clause = f"EXCLUDE({', '.join(cols_to_exclude)})" if cols_to_exclude else ""

        print("  [carrier_insights] Materializing base and canonical active registrations...")
        # Base table free of previous derived columns
        con.execute(f"""
        CREATE OR REPLACE TEMP TABLE t_base_clean AS
        SELECT * {exclude_clause} FROM read_parquet('{details_parquet}');
        """)

        # Materialize canonical active carriers table
        con.execute("""
        CREATE OR REPLACE TEMP TABLE t_active_canonical AS
        WITH dedup AS (
            SELECT 
                *,
                row_number() OVER (
                    PARTITION BY dot 
                    ORDER BY mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
                ) as rn
            FROM t_base_clean
            WHERE status = 'A'
        )
        SELECT * EXCLUDE(rn) FROM dedup WHERE rn = 1;
        """)

        total_records = con.execute("SELECT count(*) FROM t_base_clean").fetchone()[0]
        active_records = con.execute("SELECT count(*) FROM t_base_clean WHERE status = 'A'").fetchone()[0]
        active_dedup_dot = con.execute("SELECT count(*) FROM t_active_canonical").fetchone()[0]

        # Step 2: Materialize cleaned keys for active canonical records
        con.execute(r"""
        CREATE OR REPLACE TEMP TABLE t_clean_active_keys AS
        WITH raw_keys AS (
            SELECT 
                dot,
                name,
                st,
                city,
                CASE 
                    WHEN length(phone) = 11 AND starts_with(phone, '1') THEN substr(phone, 2)
                    WHEN length(phone) = 10 THEN phone
                    ELSE NULL 
                END AS raw_phone,
                lower(trim(email)) AS raw_email,
                upper(trim(regexp_replace(coalesce(street, ''), '\s+', ' ', 'g'))) AS street_clean,
                upper(trim(regexp_replace(coalesce(city, ''), '\s+', ' ', 'g'))) AS city_clean,
                upper(trim(regexp_replace(coalesce(st, ''), '\s+', ' ', 'g'))) AS st_clean,
                upper(trim(regexp_replace(coalesce(zip, ''), '\s+', ' ', 'g'))) AS zip_clean,
                upper(trim(regexp_replace(coalesce(country, ''), '\s+', ' ', 'g'))) AS country_clean
            FROM t_active_canonical
        )
        SELECT
            dot,
            name,
            st,
            city,
            CASE 
                WHEN raw_phone IS NOT NULL 
                 AND raw_phone NOT IN ('0000000000', '1111111111', '2222222222', '3333333333', '4444444444', '5555555555', '6666666666', '7777777777', '8888888888', '9999999999', '1234567890', '0123456789', '9876543210')
                 AND NOT starts_with(raw_phone, '0')
                 AND NOT starts_with(raw_phone, '1')
                THEN raw_phone
                ELSE NULL 
            END AS phone_key,
            CASE 
                WHEN length(raw_email) >= 5 
                 AND raw_email LIKE '%@%.%' 
                 AND raw_email NOT LIKE '% %'
                 AND raw_email NOT IN ('none@none.com', 'no@email.com', 'na@na.com', 'noemail@noemail.com', 'test@test.com', 'refused@refused.com', 'n/a@n/a.com', 'none@gmail.com', 'null@null.com', 'no@no.com', 'fake@fake.com', 'none@yahoo.com')
                THEN raw_email
                ELSE NULL
            END AS email_key,
            CASE 
                WHEN length(street_clean) > 3 
                 AND street_clean NOT IN ('PO BOX', 'P.O. BOX', 'P O BOX', 'UNKNOWN', 'NONE', 'N/A', 'NA', 'SAME', 'SAME AS ABOVE', 'TBD', '.', 'NOT APPLICABLE', 'NULL')
                 AND length(city_clean) > 1
                 AND length(st_clean) >= 2
                THEN street_clean || '|' || city_clean || '|' || st_clean || '|' || zip_clean || '|' || country_clean
                ELSE NULL
            END AS address_key,
            street_clean || ', ' || city_clean || ', ' || st_clean || ' ' || zip_clean || ', ' || country_clean AS display_address
        FROM raw_keys;
        """)

        # Step 3: Materialize key counts tables
        con.execute("""
        CREATE OR REPLACE TEMP TABLE t_phone_counts AS
        SELECT phone_key, count(DISTINCT dot)::UINTEGER as p_cnt
        FROM t_clean_active_keys WHERE phone_key IS NOT NULL
        GROUP BY phone_key;

        CREATE OR REPLACE TEMP TABLE t_email_counts AS
        SELECT email_key, count(DISTINCT dot)::UINTEGER as e_cnt
        FROM t_clean_active_keys WHERE email_key IS NOT NULL
        GROUP BY email_key;

        CREATE OR REPLACE TEMP TABLE t_address_counts AS
        SELECT address_key, count(DISTINCT dot)::UINTEGER as a_cnt
        FROM t_clean_active_keys WHERE address_key IS NOT NULL
        GROUP BY address_key;
        """)

        # Inactive census filings that share a phone, email, or address with an
        # active registration. The profile stays active/pending. These counts
        # and the companion file are the inactive half of the same key.
        census_csv = os.path.join(os.path.dirname(out_dir), "census_raw.csv")
        inactive_path = os.path.join(out_dir, "inactive_contacts.parquet")
        if os.path.exists(census_csv):
            census_sql = census_csv.replace("'", "''")
            print("  [carrier_insights] Counting inactive filings on active contact keys...")
            con.execute(f"""
            CREATE OR REPLACE TEMP TABLE t_inactive_keys AS
            WITH raw_keys AS (
                SELECT
                    try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                    coalesce(nullif(trim(legal_name), ''), '(NAME NOT ON FILE)') AS name,
                    nullif(trim(phy_street), '') AS street,
                    nullif(trim(phy_city), '') AS city,
                    nullif(trim(phy_state), '') AS st,
                    nullif(trim(phy_zip), '') AS zip,
                    CASE
                        WHEN length(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g')) = 11
                         AND starts_with(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g'), '1')
                        THEN substr(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g'), 2)
                        WHEN length(regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g')) = 10
                        THEN regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g')
                        ELSE NULL
                    END AS raw_phone,
                    lower(trim(email_address)) AS raw_email,
                    upper(trim(regexp_replace(coalesce(phy_street, ''), '\\s+', ' ', 'g'))) AS street_clean,
                    upper(trim(regexp_replace(coalesce(phy_city, ''), '\\s+', ' ', 'g'))) AS city_clean,
                    upper(trim(regexp_replace(coalesce(phy_state, ''), '\\s+', ' ', 'g'))) AS st_clean,
                    upper(trim(regexp_replace(coalesce(phy_zip, ''), '\\s+', ' ', 'g'))) AS zip_clean,
                    upper(trim(regexp_replace(coalesce(phy_country, ''), '\\s+', ' ', 'g'))) AS country_clean
                FROM read_csv('{census_sql}', header=true, all_varchar=true, ignore_errors=true)
                WHERE status_code = 'I'
                  AND try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            )
            SELECT
                dot, name, street, city, st, zip,
                CASE
                    WHEN raw_phone IS NOT NULL
                     AND raw_phone NOT IN ('0000000000', '1111111111', '2222222222', '3333333333', '4444444444', '5555555555', '6666666666', '7777777777', '8888888888', '9999999999', '1234567890', '0123456789', '9876543210')
                     AND NOT starts_with(raw_phone, '0')
                     AND NOT starts_with(raw_phone, '1')
                    THEN raw_phone ELSE NULL
                END AS phone_key,
                CASE
                    WHEN length(raw_email) >= 5 AND raw_email LIKE '%@%.%' AND raw_email NOT LIKE '% %'
                     AND raw_email NOT IN ('none@none.com', 'no@email.com', 'na@na.com', 'noemail@noemail.com', 'test@test.com', 'refused@refused.com', 'n/a@n/a.com', 'none@gmail.com', 'null@null.com', 'no@no.com', 'fake@fake.com', 'none@yahoo.com')
                    THEN raw_email ELSE NULL
                END AS email_key,
                CASE
                    WHEN length(street_clean) > 3
                     AND street_clean NOT IN ('PO BOX', 'P.O. BOX', 'P O BOX', 'UNKNOWN', 'NONE', 'N/A', 'NA', 'SAME', 'SAME AS ABOVE', 'TBD', '.', 'NOT APPLICABLE', 'NULL')
                     AND length(city_clean) > 1 AND length(st_clean) >= 2
                    THEN street_clean || '|' || city_clean || '|' || st_clean || '|' || zip_clean || '|' || coalesce(nullif(country_clean, ''), 'US')
                    ELSE NULL
                END AS address_key
            FROM raw_keys
            """)
            con.execute("""
            CREATE OR REPLACE TEMP TABLE t_phone_inactive AS
            SELECT phone_key, count(DISTINCT dot)::UINTEGER AS p_in
            FROM t_inactive_keys
            WHERE phone_key IS NOT NULL
              AND phone_key IN (SELECT phone_key FROM t_clean_active_keys WHERE phone_key IS NOT NULL)
            GROUP BY phone_key;
            CREATE OR REPLACE TEMP TABLE t_email_inactive AS
            SELECT email_key, count(DISTINCT dot)::UINTEGER AS e_in
            FROM t_inactive_keys
            WHERE email_key IS NOT NULL
              AND email_key IN (SELECT email_key FROM t_clean_active_keys WHERE email_key IS NOT NULL)
            GROUP BY email_key;
            CREATE OR REPLACE TEMP TABLE t_address_inactive AS
            SELECT address_key, count(DISTINCT dot)::UINTEGER AS a_in
            FROM t_inactive_keys
            WHERE address_key IS NOT NULL
              AND address_key IN (SELECT address_key FROM t_clean_active_keys WHERE address_key IS NOT NULL)
            GROUP BY address_key;
            """)
            inactive_out = inactive_path.replace("'", "''")
            con.execute(f"""
            COPY (
                SELECT dot, name, 'I' AS status, street, city, st, zip,
                       phone_key AS insight_phone_key,
                       email_key AS insight_email_key,
                       address_key AS insight_address_key
                FROM t_inactive_keys
                WHERE phone_key IN (SELECT phone_key FROM t_phone_inactive)
                   OR email_key IN (SELECT email_key FROM t_email_inactive)
                   OR address_key IN (SELECT address_key FROM t_address_inactive)
                ORDER BY dot
            ) TO '{inactive_out}' (FORMAT PARQUET, COMPRESSION ZSTD)
            """)
            inactive_rows = con.execute(f"SELECT count(*) FROM read_parquet('{inactive_out}')").fetchone()[0]
            print(f"  [carrier_insights] inactive contact rows that share an active key: {inactive_rows:,}")
        else:
            print("  [carrier_insights] census CSV absent; inactive contact counts stay empty")
            con.execute("""
            CREATE OR REPLACE TEMP TABLE t_phone_inactive AS
            SELECT CAST(NULL AS VARCHAR) AS phone_key, 0::UINTEGER AS p_in WHERE false;
            CREATE OR REPLACE TEMP TABLE t_email_inactive AS
            SELECT CAST(NULL AS VARCHAR) AS email_key, 0::UINTEGER AS e_in WHERE false;
            CREATE OR REPLACE TEMP TABLE t_address_inactive AS
            SELECT CAST(NULL AS VARCHAR) AS address_key, 0::UINTEGER AS a_in WHERE false;
            """)

        # Step 4: Active safety metrics table
        safety_join = ""
        safety_cols = """
            0::UINTEGER as insp_total,
            0::UINTEGER as vehicle_insp,
            0::UINTEGER as viol_total,
            0::UINTEGER as crash_total,
            0::UINTEGER as hazmat_insp,
            0::UINTEGER as driver_oos,
            0::UINTEGER as vehicle_oos
        """
        if has_safety:
            safety_join = f"LEFT JOIN read_parquet('{safety_parquet}') s ON c.dot = s.dot_number"
            safety_cols = """
                coalesce(s.insp_total, 0)::UINTEGER as insp_total,
                coalesce(s.vehicle_insp, 0)::UINTEGER as vehicle_insp,
                coalesce(s.viol_total, 0)::UINTEGER as viol_total,
                coalesce(s.crash_total, 0)::UINTEGER as crash_total,
                coalesce(s.hazmat_insp, 0)::UINTEGER as hazmat_insp,
                coalesce(s.driver_oos, 0)::UINTEGER as driver_oos,
                coalesce(s.vehicle_oos, 0)::UINTEGER as vehicle_oos
            """

        vin_parquet = os.path.join(out_dir, "vin_plate_index.parquet")
        if os.path.isfile(vin_parquet):
            vin_sql = vin_parquet.replace("'", "''")
            vin_join = f"""LEFT JOIN (
                SELECT dot, count(DISTINCT vin_norm)::UINTEGER AS vin_seen
                FROM read_parquet('{vin_sql}')
                WHERE length(vin_norm) = 17
                GROUP BY dot
            ) vin ON vin.dot = c.dot"""
            vin_col = "coalesce(vin.vin_seen, 0)::UINTEGER as vin_seen"
        else:
            vin_join = ""
            vin_col = "0::UINTEGER as vin_seen"
        con.execute(f"""
        CREATE OR REPLACE TEMP TABLE t_active_safety AS
        SELECT 
            c.dot,
            c.name,
            c.city,
            c.st,
            coalesce(c.power_units, 0)::UINTEGER as power_units,
            coalesce(c.truck_units, 0)::UINTEGER as truck_units,
            coalesce(c.drivers, 0)::UINTEGER as drivers,
            coalesce(c.total_cdl, 0)::UINTEGER as total_cdl,
            {vin_col},
            {safety_cols}
        FROM t_active_canonical c
        {safety_join}
        {vin_join};
        """)

        # Step 6: Compile scope leaderboards BEFORE writing parquet (so both succeed together)
        print("  [carrier_insights] Compiling Top-100 summaries for ALL and state scopes...")
        distinct_states = [r[0] for r in con.execute("""
            SELECT DISTINCT st FROM t_active_canonical 
            WHERE st IS NOT NULL AND length(trim(st)) >= 2
            ORDER BY st ASC;
        """).fetchall()]

        all_scopes = ["ALL"] + distinct_states
        scopes_payload = {}

        cities_agg = con.execute("""
            SELECT 
                upper(trim(city)) as city_clean,
                upper(trim(st)) as st_clean,
                count(DISTINCT dot)::INTEGER as active_carriers
            FROM t_active_canonical
            WHERE city IS NOT NULL AND st IS NOT NULL
            GROUP BY 1, 2
            ORDER BY active_carriers DESC, city_clean ASC;
        """).fetchall()

        states_agg = con.execute("""
            SELECT 
                upper(trim(st)) as st_clean,
                count(DISTINCT dot)::INTEGER as active_carriers
            FROM t_active_canonical
            WHERE st IS NOT NULL
            GROUP BY 1
            ORDER BY active_carriers DESC, st_clean ASC;
        """).fetchall()

        def get_top_carriers(category_field, where_extra="", metric_label="Reported Volume", min_val=1, scope_state=None):
            st_filter = f"AND st = '{sql_escape(scope_state)}'" if scope_state else ""
            q = f"""
            SELECT dot, name, city, st, {category_field} as val
            FROM t_active_safety
            WHERE {category_field} >= {min_val} {where_extra} {st_filter}
            ORDER BY {category_field} DESC, dot ASC
            LIMIT 100;
            """
            rows = con.execute(q).fetchall()
            items = []
            for idx, r in enumerate(rows, 1):
                dot_num = int(r[0])
                name = r[1] or "(NAME NOT ON FILE)"
                city = r[2] or ""
                st = r[3] or ""
                loc = f"{city}, {st}".strip(", ")
                subtext = f"USDOT {dot_num}" + (f" · {loc}" if loc else "")
                val = int(r[4])
                items.append({
                    "rank": idx,
                    "dot": dot_num,
                    "name": name,
                    "subtext": subtext,
                    "value": val,
                    "metricLabel": metric_label,
                    "st": st
                })
            return items

        suppressed_phones, suppressed_addresses = load_suppressed_keys()

        def get_top_shared(key_col, display_col, subtext_label, metric_label, scope_state=None):
            st_filter = f"WHERE st = '{sql_escape(scope_state)}' AND {key_col} IS NOT NULL" if scope_state else f"WHERE {key_col} IS NOT NULL"
            q = f"""
            SELECT
                {key_col} as k,
                max({display_col}) as display_val,
                count(DISTINCT dot)::INTEGER as cnt,
                max(st) as sample_st
            FROM t_clean_active_keys
            {st_filter}
            GROUP BY {key_col}
            HAVING count(DISTINCT dot) > 1
            ORDER BY cnt DESC, k ASC
            LIMIT {100 + 400};
            """
            rows = con.execute(q).fetchall()
            items = []
            for r in rows:
                k = r[0]
                if k is None:
                    continue
                # Exclude known non-identity keys (switchboards, registered
                # agents, virtual offices) from the "shared identifier" boards.
                if key_col == "phone_key":
                    digits = re.sub(r"[^0-9]", "", str(k))
                    if len(digits) == 11 and digits.startswith("1"):
                        digits = digits[1:]
                    if digits in suppressed_phones:
                        continue
                    # Structural placeholders the registry has not enumerated yet:
                    # a number whose subscriber part is all zeros / one repeated
                    # digit (e.g. 787-000-0000, 800-555-5555) is an exchange
                    # placeholder, never one company's real switchboard.
                    local = digits[3:] if len(digits) == 10 else digits
                    if local and len(set(local)) == 1:
                        continue
                elif key_col == "address_key":
                    parts = str(k).split("|")
                    if len(parts) >= 3 and "|".join(parts[:3]) in suppressed_addresses:
                        continue
                if len(items) >= 100:
                    break
                disp = r[1]
                cnt = int(r[2])
                st = r[3] or (scope_state or "")
                items.append({
                    "rank": len(items) + 1,
                    "name": disp,
                    "subtext": subtext_label,
                    "value": cnt,
                    "metricLabel": metric_label,
                    "st": st,
                    "key": k
                })
            return items

        def attach_inactive(items, table, key_col, count_col):
            if not items:
                return
            keys = ",".join("'" + sql_escape(item.get("key") or "") + "'" for item in items)
            found = {
                row[0]: int(row[1])
                for row in con.execute(
                    f"SELECT {key_col}, {count_col} FROM {table} WHERE {key_col} IN ({keys})"
                ).fetchall()
            }
            for item in items:
                item["inactiveCount"] = found.get(item.get("key"), 0)

        def field_left_off(declared, vins, vehicle_insp):
            return declared >= 100 and vins * 100 < declared and vehicle_insp * 10 < declared

        def get_reported_miles(scope_state=None, recent_years=None, any_year=False):
            """MCS-150 mileage board, newest filed year window or any year.

            Same rule as the browser board it replaces: active canonical row,
            mileage above 0, one row per DOT, 100 rows.
            """
            lo, hi = recent_years or (datetime.now(timezone.utc).year - 1, datetime.now(timezone.utc).year)
            st_filter = f"AND st = '{sql_escape(scope_state)}'" if scope_state else ""
            window = "" if any_year else f"WHERE yr BETWEEN {int(lo)} AND {int(hi)}"
            rows = con.execute(f"""
                WITH base AS (
                    SELECT dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date,
                        try_cast(nullif(trim(cast(mcs150_mileage_year AS VARCHAR)), '') AS INTEGER) AS yr
                    FROM t_active_canonical
                    WHERE mcs150_mileage > 0 {st_filter}
                ), ranked AS (
                    SELECT *, row_number() OVER (ORDER BY mcs150_mileage DESC, dot ASC) AS rk
                    FROM base
                    {window}
                )
                SELECT * FROM ranked WHERE rk <= 100 ORDER BY rk
            """).fetchall()
            items = []
            for r in rows:
                dot_num = int(r[0])
                loc = f"{r[2] or ''}, {r[3] or ''}".strip(", ")
                year = str(r[5] or "").strip()
                filed = str(r[6] or "").strip()
                day = f"{filed[:4]}-{filed[4:6]}-{filed[6:8]}" if re.fullmatch(r"\d{8}", filed) else filed
                bits = [f"USDOT {dot_num}"]
                if loc:
                    bits.append(loc)
                bits.append(f"year {year or 'blank'}")
                if day:
                    bits.append(f"MCS-150 {day}")
                items.append({
                    "rank": len(items) + 1,
                    "dot": dot_num,
                    "name": r[1] or "(NAME NOT ON FILE)",
                    "subtext": " · ".join(bits),
                    "value": int(r[4] or 0),
                    "metricLabel": "Reported miles",
                    "st": r[3] or "",
                })
            return items

        def get_left_off(scope_state=None):
            if not has_safety:
                return []
            st_filter = f"AND st = '{sql_escape(scope_state)}'" if scope_state else ""
            rows = con.execute(f"""
                SELECT dot, name, city, st, power_units, truck_units, drivers, total_cdl, vin_seen, vehicle_insp
                FROM t_active_safety
                WHERE (
                    (power_units >= 100 AND vin_seen::BIGINT * 100 < power_units::BIGINT AND vehicle_insp::BIGINT * 10 < power_units::BIGINT)
                    OR (truck_units >= 100 AND vin_seen::BIGINT * 100 < truck_units::BIGINT AND vehicle_insp::BIGINT * 10 < truck_units::BIGINT)
                    OR (drivers >= 100 AND vin_seen::BIGINT * 100 < drivers::BIGINT AND vehicle_insp::BIGINT * 10 < drivers::BIGINT)
                    OR (total_cdl >= 100 AND vin_seen::BIGINT * 100 < total_cdl::BIGINT AND vehicle_insp::BIGINT * 10 < total_cdl::BIGINT)
                ) {st_filter}
                ORDER BY greatest(
                    CASE WHEN power_units >= 100 AND vin_seen::BIGINT * 100 < power_units::BIGINT AND vehicle_insp::BIGINT * 10 < power_units::BIGINT THEN power_units ELSE 0 END,
                    CASE WHEN truck_units >= 100 AND vin_seen::BIGINT * 100 < truck_units::BIGINT AND vehicle_insp::BIGINT * 10 < truck_units::BIGINT THEN truck_units ELSE 0 END,
                    CASE WHEN drivers >= 100 AND vin_seen::BIGINT * 100 < drivers::BIGINT AND vehicle_insp::BIGINT * 10 < drivers::BIGINT THEN drivers ELSE 0 END,
                    CASE WHEN total_cdl >= 100 AND vin_seen::BIGINT * 100 < total_cdl::BIGINT AND vehicle_insp::BIGINT * 10 < total_cdl::BIGINT THEN total_cdl ELSE 0 END
                ) DESC, dot ASC
                LIMIT 100
            """).fetchall()
            items = []
            labels = (
                ("power units", 4),
                ("straight trucks", 5),
                ("drivers", 6),
                ("CDL", 7),
            )
            for r in rows:
                vins = int(r[8] or 0)
                vehicle = int(r[9] or 0)
                tripped = [(label, int(r[idx] or 0)) for label, idx in labels if field_left_off(int(r[idx] or 0), vins, vehicle)]
                if not tripped:
                    continue
                tripped.sort(key=lambda pair: (-pair[1], pair[0]))
                dot_num = int(r[0])
                city = r[2] or ""
                st = r[3] or ""
                loc = f"{city}, {st}".strip(", ")
                filed = " · ".join(f"{label} {val:,}" for label, val in tripped)
                sub = f"USDOT {dot_num}" + (f" · {loc}" if loc else "")
                sub += f" · {filed} · {vins:,} VINs · {vehicle:,} vehicle inspections"
                items.append({
                    "rank": len(items) + 1,
                    "dot": dot_num,
                    "name": r[1] or "(NAME NOT ON FILE)",
                    "subtext": sub,
                    "value": tripped[0][1],
                    "metricLabel": "Filed count left off the size boards",
                    "st": st,
                })
            return items

        for sc in all_scopes:
            scope_st = None if sc == "ALL" else sc
            scope_dict = {}

            # Size boards skip a declared count of 100+ when the distinct unit
            # VINs are under 1% of that count and vehicle inspections are under
            # 10% of it. Search still shows the filed number.
            def declared_size_gate(field):
                if not has_safety:
                    return ""
                return f"""AND NOT (
                    {field} >= 100
                    AND coalesce(vin_seen, 0) * 100 < {field}
                    AND coalesce(vehicle_insp, 0) * 10 < {field}
                )"""

            scope_dict["fleets"] = get_top_carriers("power_units", where_extra=declared_size_gate("power_units"), metric_label="Power Units", scope_state=scope_st)
            scope_dict["drivers"] = get_top_carriers("drivers", where_extra=declared_size_gate("drivers"), metric_label="Drivers", scope_state=scope_st)
            scope_dict["trucks"] = get_top_carriers("truck_units", where_extra=declared_size_gate("truck_units"), metric_label="Straight Trucks", scope_state=scope_st)
            scope_dict["cdl"] = get_top_carriers("total_cdl", where_extra=declared_size_gate("total_cdl"), metric_label="CDL Drivers", scope_state=scope_st)
            scope_dict["inspections"] = get_top_carriers("insp_total", metric_label="Inspections (24M)", scope_state=scope_st)
            scope_dict["violations"] = get_top_carriers("viol_total", metric_label="Violations (24M)", scope_state=scope_st)
            scope_dict["crashes"] = get_top_carriers("crash_total", metric_label="Crashes (24M)", scope_state=scope_st)
            scope_dict["hazmat"] = get_top_carriers("hazmat_insp", metric_label="Hazmat Inspections (24M)", scope_state=scope_st)
            scope_dict["left_off"] = get_left_off(scope_state=scope_st)
            scope_dict["reported_miles"] = get_reported_miles(scope_state=scope_st)
            scope_dict["reported_miles_any"] = get_reported_miles(scope_state=scope_st, any_year=True)

            scope_dict["addresses"] = get_top_shared("address_key", "display_address", "Shared Physical Address", "Active Carriers", scope_state=scope_st)
            scope_dict["phones"] = get_top_shared("phone_key", "phone_key", "Shared Contact Phone", "Active Carriers", scope_state=scope_st)
            for item in scope_dict["phones"]:
                item["name"] = format_phone_display(item["name"])

            scope_dict["emails"] = get_top_shared("email_key", "email_key", "Shared Contact Email", "Active Carriers", scope_state=scope_st)
            attach_inactive(scope_dict["addresses"], "t_address_inactive", "address_key", "a_in")
            attach_inactive(scope_dict["phones"], "t_phone_inactive", "phone_key", "p_in")
            attach_inactive(scope_dict["emails"], "t_email_inactive", "email_key", "e_in")

            if scope_st:
                filtered_cities = [c for c in cities_agg if c[1] == scope_st][:100]
            else:
                filtered_cities = cities_agg[:100]
            scope_dict["cities"] = [
                {
                    "rank": idx,
                    "name": f"{c[0]}, {c[1]}",
                    "subtext": "Registrations by City",
                    "value": c[2],
                    "metricLabel": "Active Carriers",
                    "st": c[1]
                }
                for idx, c in enumerate(filtered_cities, 1)
            ]

            if sc == "ALL":
                scope_dict["states"] = [
                    {
                        "rank": idx,
                        "name": s[0],
                        "subtext": "Registrations by Jurisdiction",
                        "value": s[1],
                        "metricLabel": "Active Carriers",
                        "st": s[0]
                    }
                    for idx, s in enumerate(states_agg[:100], 1)
                ]
            else:
                matching_st = next((s for s in states_agg if s[0] == sc), None)
                if matching_st:
                    scope_dict["states"] = [{
                        "rank": 1,
                        "name": matching_st[0],
                        "subtext": "Registrations in Jurisdiction",
                        "value": matching_st[1],
                        "metricLabel": "Active Carriers",
                        "st": matching_st[0]
                    }]
                else:
                    scope_dict["states"] = []

            scopes_payload[sc] = scope_dict

        # Step 7: Compute compact time-series and deep inspection observatory analytics
        time_series_payload, ts_notes = compute_time_series(con, raw_dir, cutoff_str, max_date_str)
        inspection_analytics = compute_inspection_analytics(con, raw_dir, generated_at=generated_at)

        # Assemble the stats payload (population/methodology + leaderboards)
        stats_payload = {
            "schema_version": SCHEMA_VERSION,
            "generated_at": generated_at,
            "population": {
                "total_records": total_records,
                "active_records": active_records,
                "active_dedup_dot": active_dedup_dot,
                "scopes_count": len(scopes_payload)
            },
            "methodology": {
                "fleet_driver_labels": "Reported counts from MCS-150 census filings. A declared power-unit, straight-truck, driver, or CDL count of 100 or more is left off that size board when distinct 17-character unit VINs are under 1% of that declared count and vehicle inspections are under 10% of it. Those filings are listed on left_off, ranked by the largest declared count that tripped the rule. The carrier stays in search. The filed number is unchanged.",
                "ranking": "Stable ranking by value DESC, dot ASC with ordinal rank 1..100",
                "normalization": "Deterministic canonical keys: phone digits with US 1 prefix normalization excluding repeated placeholders; email lowercased and trimmed; address uppercase normalized street+city+state+zip+country",
                "shared_clusters": "Shared contact and address keys reflect common filings/agent hubs; neutral counts without fraud or virtual-office assertions",
                "privacy": "These keys are normalised, NOT anonymised: they retain the raw public-record phone number, email address and street address published by FMCSA in the census file. OhMyCarrier republishes public records as received and does not add contact data of its own.",
                **ts_notes
            },
            "scopes": scopes_payload,
            "time_series": time_series_payload,
            "inspection_analytics": inspection_analytics
        }

        # Step 8: Build enriched carriers_details to a temporary file
        print("  [carrier_insights] Enriching carriers_details.parquet with insight columns...")
        enriched_tmp = details_parquet + ".insights.tmp"
        if os.path.exists(enriched_tmp):
            os.remove(enriched_tmp)

        query_enrich = f"""
        COPY (
            WITH base_with_keys AS (
                SELECT 
                    c.*,
                    CASE 
                        WHEN length(c.phone) = 11 AND starts_with(c.phone, '1') THEN substr(c.phone, 2)
                        WHEN length(c.phone) = 10 THEN c.phone
                        ELSE NULL 
                    END AS _raw_p,
                    lower(trim(c.email)) AS _raw_e,
                    upper(trim(regexp_replace(coalesce(c.street, ''), '\\s+', ' ', 'g'))) AS _str,
                    upper(trim(regexp_replace(coalesce(c.city, ''), '\\s+', ' ', 'g'))) AS _cit,
                    upper(trim(regexp_replace(coalesce(c.st, ''), '\\s+', ' ', 'g'))) AS _st,
                    upper(trim(regexp_replace(coalesce(c.zip, ''), '\\s+', ' ', 'g'))) AS _zip,
                    upper(trim(regexp_replace(coalesce(c.country, ''), '\\s+', ' ', 'g'))) AS _cty
                FROM t_base_clean c
            ),
            base_evaluated AS (
                SELECT
                    b.* EXCLUDE(_raw_p, _raw_e, _str, _cit, _st, _zip, _cty),
                    CASE 
                        WHEN _raw_p IS NOT NULL 
                         AND _raw_p NOT IN ('0000000000', '1111111111', '2222222222', '3333333333', '4444444444', '5555555555', '6666666666', '7777777777', '8888888888', '9999999999', '1234567890', '0123456789', '9876543210')
                         AND NOT starts_with(_raw_p, '0')
                         AND NOT starts_with(_raw_p, '1')
                        THEN _raw_p
                        ELSE NULL 
                    END AS insight_phone_key,
                    CASE 
                        WHEN length(_raw_e) >= 5 
                         AND _raw_e LIKE '%@%.%' 
                         AND _raw_e NOT LIKE '% %'
                         AND _raw_e NOT IN ('none@none.com', 'no@email.com', 'na@na.com', 'noemail@noemail.com', 'test@test.com', 'refused@refused.com', 'n/a@n/a.com', 'none@gmail.com', 'null@null.com', 'no@no.com', 'fake@fake.com', 'none@yahoo.com')
                        THEN _raw_e
                        ELSE NULL
                    END AS insight_email_key,
                    CASE 
                        WHEN length(_str) > 3 
                         AND _str NOT IN ('PO BOX', 'P.O. BOX', 'P O BOX', 'UNKNOWN', 'NONE', 'N/A', 'NA', 'SAME', 'SAME AS ABOVE', 'TBD', '.', 'NOT APPLICABLE', 'NULL')
                         AND length(_cit) > 1
                         AND length(_st) >= 2
                        THEN _str || '|' || _cit || '|' || _st || '|' || _zip || '|' || _cty
                        ELSE NULL
                    END AS insight_address_key
                FROM base_with_keys b
            )
            -- A key is stored only where something shares it: another active
            -- registration, or an inactive filing. A key held by one carrier
            -- repeats that row's own phone, email or address.
            SELECT 
                b.* REPLACE (
                    CASE WHEN pc.p_cnt > 1 OR pi.p_in > 0 THEN b.insight_phone_key END AS insight_phone_key,
                    CASE WHEN ec.e_cnt > 1 OR ei.e_in > 0 THEN b.insight_email_key END AS insight_email_key,
                    CASE WHEN ac.a_cnt > 1 OR ai.a_in > 0 THEN b.insight_address_key END AS insight_address_key
                ),
                pc.p_cnt AS phone_carrier_count,
                ec.e_cnt AS email_carrier_count,
                ac.a_cnt AS address_carrier_count,
                coalesce(pi.p_in, 0) AS phone_inactive_count,
                coalesce(ei.e_in, 0) AS email_inactive_count,
                coalesce(ai.a_in, 0) AS address_inactive_count
            FROM base_evaluated b
            LEFT JOIN t_phone_counts pc ON b.insight_phone_key = pc.phone_key
            LEFT JOIN t_email_counts ec ON b.insight_email_key = ec.email_key
            LEFT JOIN t_address_counts ac ON b.insight_address_key = ac.address_key
            LEFT JOIN t_phone_inactive pi ON b.insight_phone_key = pi.phone_key
            LEFT JOIN t_email_inactive ei ON b.insight_email_key = ei.email_key
            LEFT JOIN t_address_inactive ai ON b.insight_address_key = ai.address_key
            -- Exact USDOT lookups must not download every row group. Keep the
            -- existing canonical tie-break order stable inside each USDOT.
            ORDER BY b.dot, b.mcs150_date DESC NULLS LAST, b.add_date DESC NULLS LAST, b.name
        ) TO '{enriched_tmp}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 19, ROW_GROUP_SIZE 32768);
        """
        con.execute(query_enrich)

        # Step 9: Final validation and atomic commits
        enriched_count = con.execute(f"SELECT count(*) FROM read_parquet('{enriched_tmp}')").fetchone()[0]
        if enriched_count != total_records:
            if os.path.exists(enriched_tmp):
                os.remove(enriched_tmp)
            raise RuntimeError(f"Row count mismatch after enrichment! Expected {total_records:,}, got {enriched_count:,}")

        # Write a small stats index plus one independently cacheable scope file.
        # Clients fetch only ALL then the selected jurisdiction. No combined stats.json.
        stats_dir = os.path.join(out_dir, "stats")
        stats_dir_tmp = stats_dir + ".tmp"
        if os.path.exists(stats_dir_tmp):
            import shutil
            shutil.rmtree(stats_dir_tmp)
        os.makedirs(stats_dir_tmp, exist_ok=True)
        import hashlib
        import tarfile
        scope_files = {}
        for scope, scope_payload in scopes_payload.items():
            encoded = json.dumps(scope_payload, separators=(",", ":")).encode("utf-8")
            digest = hashlib.sha256(encoded).hexdigest()
            filename = f"{scope}-{digest[:16]}.json"
            with open(os.path.join(stats_dir_tmp, filename), "wb") as f:
                f.write(encoded)
            scope_files[scope] = {"file": filename, "sha256": digest, "bytes": len(encoded)}
        stats_index = {
            "schema_version": SCHEMA_VERSION,
            "generated_at": generated_at,
            "population": stats_payload["population"],
            "methodology": stats_payload["methodology"],
            "scopes": scope_files,
            "time_series": time_series_payload,
            "inspection_analytics": inspection_analytics
        }
        with open(os.path.join(stats_dir_tmp, "index.json"), "w", encoding="utf-8") as f:
            json.dump(stats_index, f, separators=(",", ":"))
        if inspection_analytics:
            with open(os.path.join(out_dir, "inspection_analytics.json"), "w", encoding="utf-8") as f:
                json.dump(inspection_analytics, f, separators=(",", ":"))
            pub_data = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web", "public", "data")
            if os.path.isdir(pub_data):
                with open(os.path.join(pub_data, "inspection_analytics.json"), "w", encoding="utf-8") as f:
                    json.dump(inspection_analytics, f, separators=(",", ":"))
        if os.path.exists(stats_dir):
            import shutil
            shutil.rmtree(stats_dir)
        os.replace(stats_dir_tmp, stats_dir)
        # One release asset transports the split tree; Pages serves individual JSON files.
        archive = os.path.join(out_dir, "stats-scopes.tar.gz")
        with tarfile.open(archive + ".tmp", "w:gz") as bundle:
            bundle.add(stats_dir, arcname="stats")
        os.replace(archive + ".tmp", archive)

        # The combined stats.json (13.4 MB) was dropped 2026-10-27. It duplicated the
        # per-scope files in stats/ that the app actually fetches (useStats.ts reads
        # data/stats/index.json, never stats.json), so it was 13.4 MB served to nobody.
        # The split scopes + stats-scopes.tar.gz remain the published form.
        stats_mb = sum(f["bytes"] for f in scope_files.values()) / 1e6

        # Replace carriers_details.parquet atomically only after stats artifacts are written
        os.replace(enriched_tmp, details_parquet)
        print(f"  [carrier_insights] carriers_details.parquet atomically replaced ({enriched_count:,} rows).")
        print(f"  [carrier_insights] stats scopes generated ({stats_mb:.2f} MB total, {len(scopes_payload)} scopes) in {time.time()-t0:.1f}s.")

        return stats_payload

    finally:
        if close_con:
            con.close()


def generate_only_inspection_analytics(out_dir, raw_dir):
    con = duckdb.connect()
    try:
        payload = compute_inspection_analytics(con, raw_dir)
        if not payload:
            raise RuntimeError(f"Could not compile inspection analytics from {raw_dir}")
        os.makedirs(out_dir, exist_ok=True)
        out_file = os.path.join(out_dir, "inspection_analytics.json")
        with open(out_file, "w", encoding="utf-8") as f:
            json.dump(payload, f, separators=(",", ":"))
        idx_file = os.path.join(out_dir, "stats", "index.json")
        if os.path.exists(idx_file):
            with open(idx_file, "r", encoding="utf-8") as f:
                idx_data = json.load(f)
            idx_data["inspection_analytics"] = payload
            with open(idx_file, "w", encoding="utf-8") as f:
                json.dump(idx_data, f, separators=(",", ":"))
        pub_data = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web", "public", "data")
        if os.path.isdir(pub_data):
            with open(os.path.join(pub_data, "inspection_analytics.json"), "w", encoding="utf-8") as f:
                json.dump(payload, f, separators=(",", ":"))
            pub_idx = os.path.join(pub_data, "stats", "index.json")
            if os.path.exists(pub_idx):
                with open(pub_idx, "r", encoding="utf-8") as f:
                    p_idx = json.load(f)
                p_idx["inspection_analytics"] = payload
                with open(pub_idx, "w", encoding="utf-8") as f:
                    json.dump(p_idx, f, separators=(",", ":"))
        print(f"  [carrier_insights] Wrote {out_file} ({os.path.getsize(out_file) / 1024:.1f} KB)")
        return payload
    finally:
        con.close()


def main():
    parser = argparse.ArgumentParser(description="Generate dataset insights, top-100 stats, and enriched carrier detail columns")
    parser.add_argument("--out-dir", default=os.path.join("data", "export"), help="Directory containing exported parquet datasets")
    parser.add_argument("--raw-dir", default=os.path.join("data", "raw"), help="Directory containing raw FMCSA CSV datasets (for time series)")
    parser.add_argument("--only-inspection-analytics", action="store_true", help="Compile only inspection_analytics.json and inject into stats/index.json")
    args = parser.parse_args()

    if args.only_inspection_analytics:
        generate_only_inspection_analytics(out_dir=args.out_dir, raw_dir=args.raw_dir)
    else:
        generate_carrier_insights(out_dir=args.out_dir, raw_dir=args.raw_dir)


if __name__ == "__main__":
    main()
