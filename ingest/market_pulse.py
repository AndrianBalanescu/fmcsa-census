#!/usr/bin/env python3
"""Weekly outcome mix from inspections_history, plus one row per published snapshot.

Driver and vehicle denominators match build_safety_24mo: levels 1/2/3/6 and
1/2/5/6. A day sets a wick only when that category has at least WICK_FLOOR
history rows. The week's pooled rate still counts every row.

Hazmat weeks, upload lag, and weekly crash reports are filled only when the
raw inspection or crash CSV is in raw_dir. The history parquet has no hazmat
column and no upload date.

TRUCK TRACTOR weeks are filled only from roadside_units.csv (rbkj-cgst): unit
sightings with unit_type_desc='TRUCK TRACTOR', same nonzero OOS reading as
truck_analytics. That population is not a CDL credential and not Class 8 GVWR.
"""
import argparse
import json
import os
from datetime import date, datetime

import duckdb

try:
    from ingest.federal_dates import federal_date_sql
except ImportError:
    from federal_dates import federal_date_sql

WICK_FLOOR = 1000
CONSTANTS = {"driver": 5.51, "vehicle": 20.72, "hazmat": 4.5, "year": "2009-2010"}

_WEEKS_SQL = """
WITH base AS (
    SELECT
        date_trunc('week', try_strptime(printf('%08d', date), '%Y%m%d'))::DATE AS week,
        try_strptime(printf('%08d', date), '%Y%m%d')::DATE AS dday,
        lvl, viol, oos, d_oos, v_oos
    FROM read_parquet(?)
    WHERE date IS NOT NULL
      AND try_strptime(printf('%08d', date), '%Y%m%d') IS NOT NULL
),
daily AS (
    SELECT
        week,
        dday,
        count(*)::INTEGER AS inspections,
        count(*) FILTER (WHERE lvl IN (1, 2, 3, 6))::INTEGER AS driver_insp,
        count(*) FILTER (WHERE lvl IN (1, 2, 3, 6) AND d_oos > 0)::INTEGER AS driver_oos,
        count(*) FILTER (WHERE lvl IN (1, 2, 5, 6))::INTEGER AS vehicle_insp,
        count(*) FILTER (WHERE lvl IN (1, 2, 5, 6) AND v_oos > 0)::INTEGER AS vehicle_oos,
        count(*) FILTER (WHERE viol > 0)::INTEGER AS viol_present,
        count(*) FILTER (WHERE viol = 0)::INTEGER AS viol_zero,
        count(*) FILTER (WHERE viol IS NULL)::INTEGER AS viol_blank,
        count(*) FILTER (WHERE viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0)::INTEGER AS clean,
        count(*) FILTER (WHERE lvl = 1)::INTEGER AS l1,
        count(*) FILTER (WHERE lvl = 2)::INTEGER AS l2,
        count(*) FILTER (WHERE lvl = 3)::INTEGER AS l3,
        count(*) FILTER (WHERE lvl = 5)::INTEGER AS l5,
        count(*) FILTER (WHERE lvl NOT IN (1, 2, 3, 5))::INTEGER AS lother
    FROM base
    GROUP BY 1, 2
)
SELECT
    week,
    count(*)::INTEGER AS days,
    sum(inspections)::INTEGER AS inspections,
    sum(driver_insp)::INTEGER AS driver_insp,
    sum(driver_oos)::INTEGER AS driver_oos,
    sum(vehicle_insp)::INTEGER AS vehicle_insp,
    sum(vehicle_oos)::INTEGER AS vehicle_oos,
    sum(viol_present)::INTEGER AS viol_present,
    sum(viol_zero)::INTEGER AS viol_zero,
    sum(viol_blank)::INTEGER AS viol_blank,
    sum(clean)::INTEGER AS clean,
    sum(l1)::INTEGER AS l1,
    sum(l2)::INTEGER AS l2,
    sum(l3)::INTEGER AS l3,
    sum(l5)::INTEGER AS l5,
    sum(lother)::INTEGER AS lother,
    round(min(CASE WHEN driver_insp >= {floor} THEN 100.0 * driver_oos / driver_insp END), 2) AS driver_low,
    round(max(CASE WHEN driver_insp >= {floor} THEN 100.0 * driver_oos / driver_insp END), 2) AS driver_high,
    count(*) FILTER (WHERE driver_insp >= {floor})::INTEGER AS driver_wick_days,
    round(min(CASE WHEN vehicle_insp >= {floor} THEN 100.0 * vehicle_oos / vehicle_insp END), 2) AS vehicle_low,
    round(max(CASE WHEN vehicle_insp >= {floor} THEN 100.0 * vehicle_oos / vehicle_insp END), 2) AS vehicle_high,
    count(*) FILTER (WHERE vehicle_insp >= {floor})::INTEGER AS vehicle_wick_days
FROM daily
GROUP BY week
ORDER BY week
""".format(floor=WICK_FLOOR)


def _iso(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def _num(value):
    if value is None:
        return None
    return float(value)


def compute_weeks(con, history_path):
    rows = con.execute(_WEEKS_SQL, [history_path]).fetchall()
    weeks = []
    for row in rows:
        weeks.append({
            "week": _iso(row[0]),
            "days": row[1],
            "inspections": row[2],
            "driver_insp": row[3],
            "driver_oos": row[4],
            "vehicle_insp": row[5],
            "vehicle_oos": row[6],
            "viol_present": row[7],
            "viol_zero": row[8],
            "viol_blank": row[9],
            "clean": row[10],
            "levels": {"1": row[11], "2": row[12], "3": row[13], "5": row[14], "other": row[15]},
            "driver_low": _num(row[16]),
            "driver_high": _num(row[17]),
            "driver_wick_days": row[18],
            "vehicle_low": _num(row[19]),
            "vehicle_high": _num(row[20]),
            "vehicle_wick_days": row[21],
        })
    return weeks


def _merge_hazmat_and_lag(con, weeks, insp_csv):
    """Same hazmat inspection definition as build_safety_24mo. Median upload lag in days."""
    by_week = {row["week"]: row for row in weeks}
    con.execute("""
    CREATE OR REPLACE TEMP TABLE t_market_insp AS
    SELECT
        try_strptime(nullif(trim(insp_date), ''), '%Y%m%d')::DATE AS dday,
        date_trunc('week', try_strptime(nullif(trim(insp_date), ''), '%Y%m%d'))::DATE AS week,
        (
            nullif(trim(hazmat_placard_req), '') IS NOT NULL
            OR try_cast(nullif(trim(hazmat_oos_total), '') AS INTEGER) > 0
            OR try_cast(nullif(trim(hazmat_viol_total), '') AS INTEGER) > 0
        ) AS hazmat_insp,
        try_cast(nullif(trim(hazmat_oos_total), '') AS INTEGER) > 0 AS hazmat_oos,
        date_diff('day',
            try_strptime(nullif(trim(insp_date), ''), '%Y%m%d'),
            try_strptime(substr(trim(upload_date), 1, 8), '%Y%m%d')
        ) AS upload_lag_days
    FROM read_csv(?, header=true, all_varchar=true, ignore_errors=true)
    WHERE try_strptime(nullif(trim(insp_date), ''), '%Y%m%d') IS NOT NULL
    """, [insp_csv])
    daily = con.execute(f"""
    WITH daily AS (
        SELECT week, dday,
            count(*) FILTER (WHERE hazmat_insp)::INTEGER AS hazmat_insp,
            count(*) FILTER (WHERE hazmat_oos)::INTEGER AS hazmat_oos
        FROM t_market_insp
        GROUP BY 1, 2
    ),
    lagged AS (
        SELECT week, round(median(upload_lag_days), 1) AS lag_med
        FROM t_market_insp
        WHERE upload_lag_days IS NOT NULL
        GROUP BY week
    )
    SELECT d.week,
        sum(d.hazmat_insp)::INTEGER,
        sum(d.hazmat_oos)::INTEGER,
        round(min(CASE WHEN d.hazmat_insp >= {WICK_FLOOR} THEN 100.0 * d.hazmat_oos / d.hazmat_insp END), 2),
        round(max(CASE WHEN d.hazmat_insp >= {WICK_FLOOR} THEN 100.0 * d.hazmat_oos / d.hazmat_insp END), 2),
        any_value(l.lag_med)
    FROM daily d
    LEFT JOIN lagged l ON d.week = l.week
    GROUP BY d.week
    ORDER BY d.week
    """).fetchall()
    con.execute("DROP TABLE t_market_insp")
    for week, hinsp, hoos, low, high, lag in daily:
        key = _iso(week)
        target = by_week.get(key)
        if target is None:
            continue
        target["hazmat_insp"] = hinsp
        target["hazmat_oos"] = hoos
        target["hazmat_low"] = _num(low)
        target["hazmat_high"] = _num(high)
        target["upload_lag_median"] = _num(lag)
    return True


def _crash_weeks(con, crash_csv):
    rows = con.execute("""
    SELECT
        date_trunc('week', try_strptime(nullif(trim(report_date), ''), '%Y%m%d'))::DATE AS week,
        count(DISTINCT crash_id)::INTEGER AS crashes,
        count(DISTINCT CASE WHEN try_cast(fatalities AS INTEGER) > 0 THEN crash_id END)::INTEGER AS fatal_crashes,
        count(DISTINCT CASE WHEN try_cast(injuries AS INTEGER) > 0 THEN crash_id END)::INTEGER AS injury_crashes,
        count(DISTINCT CASE WHEN upper(trim(tow_away)) = 'Y' THEN crash_id END)::INTEGER AS tow_away
    FROM read_csv(?, header=true, all_varchar=true, ignore_errors=true)
    WHERE try_strptime(nullif(trim(report_date), ''), '%Y%m%d') IS NOT NULL
    GROUP BY 1
    ORDER BY 1
    """, [crash_csv]).fetchall()
    return [{
        "week": _iso(row[0]),
        "crashes": row[1],
        "fatal_crashes": row[2],
        "injury_crashes": row[3],
        "tow_away": row[4],
    } for row in rows]


def _tractor_weeks(con, roadside_csv):
    """Monday weeks of rbkj unit rows. Tractor rates use TRUCK TRACTOR sightings only.

    all_units is every roadside unit row that week (any unit_type_desc) so the UI
    can show tractor share. OOS uses the same nonzero text filter as truck_analytics.
    """
    parsed = (
        "coalesce(try_strptime(nullif(trim(insp_date), ''), '%Y%m%d'), "
        + federal_date_sql("insp_date")
        + ")"
    )
    rows = con.execute("""
    WITH base AS (
        SELECT
            date_trunc('week', __PARSED__)::DATE AS week,
            upper(trim(coalesce(unit_type_desc, ''))) AS unit_type,
            nullif(trim(driver_oos_total), '') IS NOT NULL
                AND nullif(trim(driver_oos_total), '') <> '0' AS driver_oos,
            nullif(trim(vehicle_oos_total), '') IS NOT NULL
                AND nullif(trim(vehicle_oos_total), '') <> '0' AS vehicle_oos
        FROM read_csv(?, header=true, all_varchar=true, ignore_errors=true)
        WHERE __PARSED__ IS NOT NULL
    ),
    all_w AS (
        SELECT week, count(*)::INTEGER AS all_units
        FROM base
        GROUP BY week
    ),
    tractor AS (
        SELECT
            week,
            count(*)::INTEGER AS units,
            count(*) FILTER (WHERE driver_oos)::INTEGER AS driver_oos,
            count(*) FILTER (WHERE vehicle_oos)::INTEGER AS vehicle_oos
        FROM base
        WHERE unit_type = 'TRUCK TRACTOR'
        GROUP BY week
    )
    SELECT
        coalesce(t.week, a.week) AS week,
        coalesce(t.units, 0)::INTEGER,
        coalesce(t.driver_oos, 0)::INTEGER,
        coalesce(t.vehicle_oos, 0)::INTEGER,
        coalesce(a.all_units, 0)::INTEGER
    FROM tractor t
    FULL OUTER JOIN all_w a ON t.week = a.week
    WHERE coalesce(t.units, 0) > 0 OR coalesce(a.all_units, 0) > 0
    ORDER BY 1
    """.replace("__PARSED__", parsed), [roadside_csv]).fetchall()
    return [{
        "week": _iso(row[0]),
        "units": row[1],
        "driver_oos": row[2],
        "vehicle_oos": row[3],
        "all_units": row[4],
    } for row in rows]


def _snapshot_row(con, safety_path, details_path, meta):
    pooled = con.execute(f"""
    SELECT
        sum(driver_oos)::BIGINT, sum(driver_insp)::BIGINT,
        sum(vehicle_oos)::BIGINT, sum(vehicle_insp)::BIGINT,
        sum(hazmat_oos)::BIGINT, sum(hazmat_insp)::BIGINT,
        sum(insp_total)::BIGINT, sum(crash_total)::BIGINT
    FROM read_parquet(?)
    """, [safety_path]).fetchone()
    profile_rows = live_orders = past_rescind = None
    if details_path and os.path.exists(details_path):
        profile_rows, live_orders, past_rescind = con.execute(f"""
        SELECT count(*)::BIGINT,
               count(*) FILTER (WHERE oos_date IS NOT NULL)::BIGINT,
               count(*) FILTER (WHERE oos_rescinded_date IS NOT NULL)::BIGINT
        FROM read_parquet(?)
        """, [details_path]).fetchone()
    return {
        "dataset_version": meta.get("dataset_version"),
        "generated_at": meta.get("generated_at"),
        "driver_oos": int(pooled[0] or 0),
        "driver_insp": int(pooled[1] or 0),
        "vehicle_oos": int(pooled[2] or 0),
        "vehicle_insp": int(pooled[3] or 0),
        "hazmat_oos": int(pooled[4] or 0),
        "hazmat_insp": int(pooled[5] or 0),
        "insp_total": int(pooled[6] or 0),
        "crash_total": int(pooled[7] or 0),
        "profile_rows": int(profile_rows) if profile_rows is not None else None,
        "live_orders": int(live_orders) if live_orders is not None else None,
        "past_rescind_rows": int(past_rescind) if past_rescind is not None else None,
    }


def _destinations(out_dir):
    dests = [os.path.abspath(out_dir)]
    pub = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web", "public", "data"))
    if os.path.isdir(pub) and pub not in dests:
        dests.append(pub)
    return dests


def _load_snapshots(paths):
    for path in paths:
        file_path = os.path.join(path, "market_snapshots.json")
        if os.path.exists(file_path):
            with open(file_path, encoding="utf-8") as handle:
                payload = json.load(handle)
            rows = payload.get("rows") if isinstance(payload, dict) else None
            if isinstance(rows, list):
                return rows
    return []


def write_market_pulse(out_dir, raw_dir=None):
    history = os.path.join(out_dir, "inspections_history.parquet")
    safety = os.path.join(out_dir, "safety.parquet")
    details = os.path.join(out_dir, "carriers_details.parquet")
    meta_path = os.path.join(out_dir, "meta.json")
    if not os.path.exists(history) or not os.path.exists(safety) or not os.path.exists(meta_path):
        print("  [market_pulse] history, safety, or meta missing; weekly file not written")
        return None
    with open(meta_path, encoding="utf-8") as handle:
        meta = json.load(handle)
    con = duckdb.connect()
    try:
        weeks = compute_weeks(con, history)
        hazmat = False
        crash_weeks = None
        tractor_weeks = None
        insp_csv = os.path.join(raw_dir, "inspections.csv") if raw_dir else ""
        crash_csv = os.path.join(raw_dir, "crashes.csv") if raw_dir else ""
        roadside_csv = os.path.join(raw_dir, "roadside_units.csv") if raw_dir else ""
        if insp_csv and os.path.exists(insp_csv):
            hazmat = _merge_hazmat_and_lag(con, weeks, insp_csv)
        if crash_csv and os.path.exists(crash_csv):
            crash_weeks = _crash_weeks(con, crash_csv)
        if roadside_csv and os.path.exists(roadside_csv):
            tractor_weeks = _tractor_weeks(con, roadside_csv)
        span = con.execute(
            "SELECT min(date), max(date), count(*) FROM read_parquet(?)",
            [history],
        ).fetchone()
        snapshot = _snapshot_row(con, safety, details, meta)
    finally:
        con.close()
    payload = {
        "schema_version": 1,
        "source": "inspections_history.parquet",
        "dataset_version": meta.get("dataset_version"),
        "generated_at": meta.get("generated_at"),
        "row_count": int(span[2]),
        "min_date": str(span[0]),
        "max_date": str(span[1]),
        "week_start": "monday",
        "wick_floor": WICK_FLOOR,
        "constants": CONSTANTS,
        "hazmat_from_source_csv": hazmat,
        "tractor_from_roadside_csv": bool(tractor_weeks),
        "crash_weeks": crash_weeks,
        "tractor_weeks": tractor_weeks,
        "weeks": weeks,
    }
    dests = _destinations(out_dir)
    prior = _load_snapshots(dests)
    version = snapshot.get("dataset_version")
    prior = [row for row in prior if row.get("dataset_version") != version]
    prior.append(snapshot)
    prior.sort(key=lambda row: str(row.get("dataset_version") or ""))
    snapshots = {
        "schema_version": 1,
        "constants": CONSTANTS,
        "note": "One row per published snapshot. A roadside out-of-service rate and a company order are separate counts.",
        "rows": prior,
    }
    for dest in dests:
        os.makedirs(dest, exist_ok=True)
        with open(os.path.join(dest, "market_weeks.json"), "w", encoding="utf-8") as handle:
            json.dump(payload, handle, separators=(",", ":"))
        with open(os.path.join(dest, "market_snapshots.json"), "w", encoding="utf-8") as handle:
            json.dump(snapshots, handle, separators=(",", ":"))
    tractor_n = len(tractor_weeks) if tractor_weeks else 0
    crash_n = len(crash_weeks) if crash_weeks else 0
    print(
        f"  [market_pulse] {len(weeks)} weeks, {tractor_n} tractor weeks, "
        f"{crash_n} crash weeks, snapshot {version}, {len(dests)} destination(s)"
    )
    return payload


def main():
    parser = argparse.ArgumentParser(description="Write market_weeks.json and market_snapshots.json")
    parser.add_argument("--out-dir", default=os.path.join("web", "public", "data"))
    parser.add_argument("--raw-dir", default=os.path.join("data", "raw"))
    args = parser.parse_args()
    written = write_market_pulse(args.out_dir, args.raw_dir)
    if not written:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
