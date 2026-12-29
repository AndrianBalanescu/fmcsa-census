#!/usr/bin/env python3
"""Snapshot-invariant desk signals, computed once at harvest instead of per browser.

Every figure in here depends only on this snapshot. Nothing here depends on what
a visitor searches, filters or sorts, so computing it once at harvest and reading
a small artifact is strictly cheaper than recomputing it in every browser on
every page load.

Two outputs:

  carrier_signals.parquet  one row per USDOT that has at least one signal, sorted
                           by dot. Narrow numeric columns only. This is what a
                           collapsed list row needs; the raw tables stay behind
                           the opened record.
  snapshot_stats.json      the snapshot-wide scalars (pooled out-of-service
                           rates, heavy-count greens, the AVG ranking head, the
                           inspection-run boards, the roadside date window,
                           the national census coverage counts, the roadside
                           fleet counts, the seven category-gap boards, the
                           shipper head, the 180-day fleet-step boards, and
                           inspection rows by level and month).

Inputs are the artifacts the harvest already writes. None of them is a raw CSV,
so this runs after the main build and can be re-run without a source refresh.

File points are this snapshot's pooled out-of-service share minus the company's
share, the same arithmetic the browser used to run per row.
"""
import argparse
import hashlib
import json
import os
import sys
import time
from datetime import datetime, timezone

import duckdb

try:
    from ingest.federal_dates import federal_date_sql
except ImportError:
    from federal_dates import federal_date_sql

# Mirrors web/app/composables/useFilePoints.ts. The browser keeps its own copy
# for the arithmetic it still does on the opened record; if these move, both
# sides move in the same change and DATA-SEMANTICS.md says so.
FILE_POINTS_FLOOR = 5
HEAVY_COUNT_LEADERS = 100
HOLY_COW_POINTS = 12.9

TOP_PLACES = 1000
BOARD_SIZE = 100

RUN_LABEL = {
    "clean": "clean inspections in a row",
    "violation": "inspections with a violation in a row",
    "vclear": "history rows in a row without vehicle OOS",
    "dclear": "history rows in a row without driver OOS",
}


def _sql_string(value: str) -> str:
    return value.replace("'", "''")


def _sha256(path: str) -> str | None:
    if not os.path.isfile(path):
        return None
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _source(export_dir: str, name: str) -> str:
    """Local path in the harvest, or a published URL when rebuilding from a generation."""
    if export_dir.startswith("http://") or export_dir.startswith("https://"):
        return f"{export_dir.rstrip('/')}/{name}"
    return os.path.join(export_dir, name)


def _readable(con: duckdb.DuckDBPyConnection, source: str) -> bool:
    """True when the parquet is there and its footer reads. A host error is not a missing file."""
    try:
        con.execute(f"SELECT count(*) FROM parquet_metadata('{_sql_string(source)}')").fetchone()
        return True
    except Exception as error:
        # Absent file or URL (HTTP 404) is a real absence, which the caller
        # handles. That is checked first because DuckDB also reports it as an
        # IOException.
        if "404" in str(error) or "No files found" in str(error) or "does not exist" in str(error):
            return False
        if isinstance(error, duckdb.IOException):
            # The footer cannot be read: a truncated file, or a host that answered
            # with an error. Publishing the signals without this source would turn
            # "unknown" into "absent", so the build stops instead.
            raise RuntimeError(f"Required source is unreadable, not absent: {source}: {error}") from error
        raise RuntimeError(f"Required source is unreadable, not absent: {source}: {error}") from error


def _file_points(oos: str, insp: str, rate: str, pooled: str) -> str:
    """Same arithmetic as filePointSql() in useDuckDB.ts. `pooled` is a percent."""
    floor = FILE_POINTS_FLOOR
    return f"""CASE
        WHEN {insp} IS NULL OR {insp} < 1 OR {pooled} IS NULL THEN NULL
        WHEN {insp} < {floor} AND {oos} IS NULL AND {rate} IS NULL THEN NULL
        WHEN {insp} < {floor} THEN round({pooled} - (100.0 * (coalesce({oos}, 0) + ({floor}.0 - {insp}) * ({pooled} / 100.0)) / {floor}.0), 1)
        ELSE round({pooled} - {rate}, 1)
    END"""


# Outcome columns: what a run measures. They are never an ordering key, because
# ordering by them would group clean rows together and inflate every run.
RUN_OUTCOME_COLUMNS = {"viol", "oos", "d_oos", "v_oos"}
# Neutral keys, tried in this order after the five the browser has always used.
RUN_TIEBREAK_COLUMNS = ["report_no", "inspection_id", "gcvw", "dur_min"]


def _run_order(con: duckdb.DuckDBPyConnection, history: str) -> str:
    """Deterministic row order for run counting.

    The original order was (date, st, lvl, fac, loc). Real rows tie on all five
    and differ on the outcome, so the run boundaries depended on whatever order
    the scan happened to produce: the harvest and a browser could legitimately
    report different run lengths for the same snapshot. Adding the identifier
    and measurement columns the file carries makes the order reproducible.
    """
    described = con.execute(f"DESCRIBE SELECT * FROM read_parquet('{history}')").fetchall()
    present = {str(row[0]) for row in described}
    keys = ["date", "st", "lvl", "fac", "loc"]
    keys += [name for name in RUN_TIEBREAK_COLUMNS if name in present and name not in RUN_OUTCOME_COLUMNS]
    return ", ".join(keys)


def _standout_order(name: str, insp: str, streak: str, dot: str) -> str:
    """Who is named on a tied step.

    A legal name on the active or pending profile, then the latest inspection
    date in the safety file, then the longest driver-clear run, then the lowest
    USDOT. The number is the last key, so the same small USDOT does not own the row.
    """
    return (
        f"CASE WHEN nullif(trim({name}), '') IS NOT NULL AND {name} <> '(NAME NOT ON FILE)' THEN 0 ELSE 1 END, "
        f"{insp} DESC NULLS LAST, {streak} DESC NULLS LAST, {dot} ASC"
    )


def _insp_label(value) -> str:
    text = str(value or "").strip()
    if len(text) == 8 and text.isdigit():
        return f"{text[0:4]}-{text[4:6]}-{text[6:8]}"
    return text


def _census_pulse(con: duckdb.DuckDBPyConnection, details: str, safety: str, history: str | None) -> dict:
    """National census coverage for /stats. Counts are profile rows.

    A missing 24-month inspection is a missing roadside row. It is not a finding
    that the filing is idle, inactive, or a ghost.
    """
    row = con.execute(f"""
        WITH profile AS (
            SELECT dot, status, op_type, power_units, truck_units, carship, safety_rating
            FROM read_parquet('{details}')
            WHERE status IN ('A', 'P')
        ),
        joined AS (
            SELECT
                p.dot, p.status, p.op_type, p.power_units, p.truck_units, p.carship, p.safety_rating,
                coalesce(s.insp_total, 0) AS insp_total,
                coalesce(s.vehicle_insp, 0) AS vehicle_insp,
                coalesce(s.driver_insp, 0) AS driver_insp,
                coalesce(s.crash_total, 0) AS crash_total
            FROM profile p
            LEFT JOIN read_parquet('{safety}') s ON s.dot_number = p.dot
        )
        SELECT
            count(*)::BIGINT AS profile,
            count(*) FILTER (WHERE status = 'A')::BIGINT AS status_a,
            count(*) FILTER (WHERE status = 'P')::BIGINT AS status_p,
            count(*) FILTER (WHERE insp_total >= 1)::BIGINT AS insp_any,
            count(*) FILTER (WHERE insp_total = 0)::BIGINT AS insp_none,
            count(*) FILTER (WHERE vehicle_insp = 0)::BIGINT AS vehicle_0,
            count(*) FILTER (WHERE vehicle_insp BETWEEN 1 AND 4)::BIGINT AS vehicle_1_4,
            count(*) FILTER (WHERE vehicle_insp >= 5)::BIGINT AS vehicle_5,
            count(*) FILTER (WHERE driver_insp >= 5)::BIGINT AS driver_5,
            count(*) FILTER (WHERE insp_total >= 1 AND vehicle_insp = 0)::BIGINT AS vehicle_0_insp,
            count(*) FILTER (WHERE vehicle_insp = 0 AND driver_insp >= 1)::BIGINT AS driver_only,
            count(*) FILTER (WHERE insp_total >= 1 AND vehicle_insp = 0 AND driver_insp = 0)::BIGINT AS insp_neither,
            count(*) FILTER (WHERE vehicle_insp >= 1 AND driver_insp = 0)::BIGINT AS vehicle_only,
            count(*) FILTER (WHERE power_units = 1)::BIGINT AS power_units_1,
            count(*) FILTER (WHERE power_units = 0)::BIGINT AS power_units_0,
            count(*) FILTER (WHERE op_type = 'A')::BIGINT AS interstate,
            count(*) FILTER (WHERE op_type = 'A' AND insp_total >= 1)::BIGINT AS interstate_insp,
            count(*) FILTER (WHERE op_type = 'A' AND power_units >= 100)::BIGINT AS interstate_100,
            count(*) FILTER (WHERE op_type = 'A' AND power_units >= 100 AND insp_total >= 1)::BIGINT AS interstate_100_insp,
            count(*) FILTER (WHERE op_type = 'C')::BIGINT AS intrastate_c,
            count(*) FILTER (WHERE op_type = 'C' AND insp_total = 0)::BIGINT AS intrastate_c_none,
            count(*) FILTER (WHERE carship = 'B')::BIGINT AS carship_b,
            count(*) FILTER (WHERE carship = 'B' AND insp_total = 0)::BIGINT AS carship_b_none,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;C;%')::BIGINT AS carship_c,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%')::BIGINT AS carship_b_letter,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;C;%' AND (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%')::BIGINT AS carship_c_and_b,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND (';' || upper(trim(cast(carship AS VARCHAR))) || ';') NOT LIKE '%;C;%')::BIGINT AS carship_b_only,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;C;%' AND power_units >= 1 AND insp_total >= 1)::BIGINT AS carship_c_pu_insp,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND power_units >= 1)::BIGINT AS carship_b_pu,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND insp_total >= 1)::BIGINT AS carship_b_insp,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND power_units >= 1 AND insp_total >= 1)::BIGINT AS carship_b_pu_insp,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND truck_units >= 1 AND insp_total >= 1)::BIGINT AS carship_b_truck_insp,
            count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND (';' || upper(trim(cast(carship AS VARCHAR))) || ';') NOT LIKE '%;C;%' AND power_units >= 1 AND insp_total >= 1)::BIGINT AS carship_b_only_pu_insp,
            count(*) FILTER (WHERE safety_rating IS NULL OR trim(safety_rating) = '')::BIGINT AS unrated,
            count(*) FILTER (WHERE crash_total > 0)::BIGINT AS crash_any,
            count(*) FILTER (WHERE crash_total > 0 AND insp_total = 0)::BIGINT AS crash_no_insp
        FROM joined
    """).fetchone()
    keys = [
        "profile", "status_a", "status_p", "insp_any", "insp_none",
        "vehicle_0", "vehicle_1_4", "vehicle_5", "driver_5",
        "vehicle_0_insp", "driver_only", "insp_neither", "vehicle_only",
        "power_units_1", "power_units_0",
        "interstate", "interstate_insp", "interstate_100", "interstate_100_insp",
        "intrastate_c", "intrastate_c_none", "carship_b", "carship_b_none",
        "carship_c", "carship_b_letter", "carship_c_and_b", "carship_b_only",
        "carship_c_pu_insp", "carship_b_pu", "carship_b_insp", "carship_b_pu_insp",
        "carship_b_truck_insp", "carship_b_only_pu_insp",
        "unrated", "crash_any", "crash_no_insp",
    ]
    pulse = {key: int(row[i] or 0) for i, key in enumerate(keys)}
    pulse["vehicle_5_safety"] = int(con.execute(
        f"SELECT count(*) FROM read_parquet('{safety}') WHERE vehicle_insp >= 5"
    ).fetchone()[0] or 0)
    pulse["safety_outside_profile"] = int(con.execute(f"""
        SELECT count(*)
        FROM read_parquet('{safety}') s
        LEFT JOIN (
            SELECT dot FROM read_parquet('{details}') WHERE status IN ('A', 'P')
        ) p ON s.dot_number = p.dot
        WHERE p.dot IS NULL
    """).fetchone()[0] or 0)
    pulse["history_profile"] = None
    pulse["history_no_24"] = None
    pulse["no_history_no_24"] = None
    pulse["history_min"] = None
    pulse["history_max"] = None
    pulse["gap_level_3_dots"] = None
    pulse["gap_level_3_rows"] = None
    pulse["neither_level_4_dots"] = None
    pulse["neither_level_9_dots"] = None
    pulse["vehicle_only_level_5_dots"] = None
    if history:
        hist = con.execute(f"""
            WITH profile AS (
                SELECT dot FROM read_parquet('{details}') WHERE status IN ('A', 'P')
            ),
            h AS (
                SELECT DISTINCT dot FROM read_parquet('{history}') WHERE dot IS NOT NULL
            )
            SELECT
                count(*) FILTER (WHERE h.dot IS NOT NULL)::BIGINT,
                count(*) FILTER (WHERE coalesce(s.insp_total, 0) = 0 AND h.dot IS NOT NULL)::BIGINT,
                count(*) FILTER (WHERE coalesce(s.insp_total, 0) = 0 AND h.dot IS NULL)::BIGINT
            FROM profile p
            LEFT JOIN read_parquet('{safety}') s ON s.dot_number = p.dot
            LEFT JOIN h ON h.dot = p.dot
        """).fetchone()
        window = con.execute(
            f"SELECT min(date), max(date) FROM read_parquet('{history}')"
        ).fetchone()
        pulse["history_profile"] = int(hist[0] or 0)
        pulse["history_no_24"] = int(hist[1] or 0)
        pulse["no_history_no_24"] = int(hist[2] or 0)
        pulse["history_min"] = str(window[0]) if window and window[0] is not None else None
        pulse["history_max"] = str(window[1]) if window and window[1] is not None else None
        levels = con.execute(f"""
            WITH profile AS (
                SELECT dot FROM read_parquet('{details}') WHERE status IN ('A', 'P')
            ),
            joined AS (
                SELECT
                    p.dot,
                    coalesce(s.insp_total, 0) AS insp_total,
                    coalesce(s.vehicle_insp, 0) AS vehicle_insp,
                    coalesce(s.driver_insp, 0) AS driver_insp
                FROM profile p
                LEFT JOIN read_parquet('{safety}') s ON s.dot_number = p.dot
            ),
            bounds AS (
                SELECT min(last_insp_date) AS dmin
                FROM read_parquet('{safety}')
                WHERE insp_total > 0 AND last_insp_date IS NOT NULL
            )
            SELECT
                count(DISTINCT h.dot) FILTER (WHERE j.driver_insp >= 1 AND h.lvl = 3)::BIGINT,
                count(*) FILTER (WHERE j.driver_insp >= 1 AND h.lvl = 3)::BIGINT,
                count(DISTINCT h.dot) FILTER (WHERE j.insp_total >= 1 AND j.vehicle_insp = 0 AND j.driver_insp = 0 AND h.lvl = 4)::BIGINT,
                count(DISTINCT h.dot) FILTER (WHERE j.insp_total >= 1 AND j.vehicle_insp = 0 AND j.driver_insp = 0 AND h.lvl = 9)::BIGINT,
                count(DISTINCT h.dot) FILTER (WHERE j.vehicle_insp >= 1 AND j.driver_insp = 0 AND h.lvl = 5)::BIGINT
            FROM joined j
            JOIN read_parquet('{history}') h ON h.dot = j.dot
            JOIN bounds b ON h.date >= CAST(b.dmin AS INTEGER)
            WHERE (j.insp_total >= 1 AND j.vehicle_insp = 0)
               OR (j.vehicle_insp >= 1 AND j.driver_insp = 0)
        """).fetchone()
        pulse["gap_level_3_dots"] = int(levels[0] or 0)
        pulse["gap_level_3_rows"] = int(levels[1] or 0)
        pulse["neither_level_4_dots"] = int(levels[2] or 0)
        pulse["neither_level_9_dots"] = int(levels[3] or 0)
        pulse["vehicle_only_level_5_dots"] = int(levels[4] or 0)
    return pulse


GAP_BOARD_KEYS = (
    ("unsafe", "cat_unsafe", "cat_stops"),
    ("crash", "crash_total", "insp_total"),
    ("hos", "cat_hos", "cat_stops"),
    ("maint", "cat_maint", "cat_stops"),
    ("drugs", "cat_drugs", "cat_stops"),
    ("hazmat", "cat_hazmat", "cat_stops"),
    ("fitness", "cat_fitness", "cat_stops"),
)


def _read_json(path: str):
    if path.startswith("http://") or path.startswith("https://"):
        import urllib.request
        try:
            request = urllib.request.Request(path, headers={"User-Agent": "OhMyCarrier/1.0"})
            with urllib.request.urlopen(request, timeout=60) as handle:
                return json.load(handle)
        except Exception:
            return None
    if not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def _gap_expr(hits: str, denom: str, rate: float) -> str:
    share = (
        f"CASE WHEN {denom} >= 5 THEN 100.0 * coalesce({hits}, 0) / {denom} "
        f"ELSE 100.0 * (coalesce({hits}, 0) + (5 - {denom}) * ({rate} / 100.0)) / 5 END"
    )
    return f"CASE WHEN {denom} IS NULL OR {denom} < 1 THEN NULL ELSE round(({rate} - ({share})) * 10) / 10 END"


def _gap_boards(con, details: str, safety: str, signals: str, pool: dict, crash_rate) -> list | None:
    """Same seven top-100 gap boards the browser used to rank from carrier_signals."""
    if not pool or crash_rate is None:
        return None
    stops = int(pool.get("stops") or 0)
    if stops < 1:
        return None
    rates = {
        "unsafe": (100.0 * int(pool.get("unsafe") or 0)) / stops,
        "hos": (100.0 * int(pool.get("hos") or 0)) / stops,
        "maint": (100.0 * int(pool.get("maint") or 0)) / stops,
        "drugs": (100.0 * int(pool.get("drugs") or 0)) / stops,
        "hazmat": (100.0 * int(pool.get("hazmat") or 0)) / stops,
        "fitness": (100.0 * int(pool.get("fitness") or 0)) / stops,
        "crash": float(crash_rate),
    }
    gap_columns = ",\n            ".join(
        f"CASE WHEN confirmed THEN {_gap_expr(hits, denom, rates[key])} ELSE NULL END AS gap_{key}"
        for key, hits, denom in GAP_BOARD_KEYS
    )
    standout = _standout_order("name", "last_insp", "run_dclear", "dot")
    arms = "\n            UNION ALL\n            ".join(
        f"""
            SELECT '{key}' AS kind, gap, tied, dot FROM (
                SELECT gap, tied, dot, row_number() OVER (ORDER BY gap DESC) AS step FROM (
                    SELECT gap_{key} AS gap, count(*)::INTEGER AS tied,
                        min(dot) FILTER (WHERE pick = 1) AS dot
                    FROM (
                        SELECT gap_{key}, dot,
                            row_number() OVER (PARTITION BY gap_{key} ORDER BY {standout}) AS pick
                        FROM gap_scored
                        WHERE gap_{key} IS NOT NULL
                    )
                    GROUP BY gap_{key}
                )
            ) WHERE step <= {BOARD_SIZE}
        """
        for key, _, _ in GAP_BOARD_KEYS
    )
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE gap_scored AS
        WITH details AS (
            SELECT dot, name, city, st, power_units FROM (
                SELECT dot, name, city, st, power_units,
                    row_number() OVER (
                        PARTITION BY dot
                        ORDER BY CASE status WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,
                            mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
                    ) AS rn
                FROM read_parquet('{details}')
                WHERE status IN ('A', 'P')
            ) WHERE rn = 1
        ),
        safety_one AS (
            SELECT dot, insp_total, crash_total, vehicle_insp FROM (
                SELECT dot_number AS dot, insp_total, crash_total, vehicle_insp,
                    row_number() OVER (PARTITION BY dot_number ORDER BY dot_number) AS rn
                FROM read_parquet('{safety}')
            ) WHERE rn = 1
        ),
        universe AS (
            SELECT dot_number AS dot FROM read_parquet('{safety}')
            UNION
            SELECT dot FROM read_parquet('{signals}')
        )
        SELECT
            dot, name, city, st, last_insp, run_dclear,
            {gap_columns}
        FROM (
            SELECT
                u.dot, d.name, d.city, d.st, i.last_insp, s.run_dclear,
                f.insp_total, f.crash_total,
                s.cat_stops, s.cat_unsafe, s.cat_hos, s.cat_maint, s.cat_drugs, s.cat_hazmat, s.cat_fitness,
                NOT (
                    coalesce(d.power_units, 0) >= 100
                    AND coalesce(s.vin_seen, 0) * 100 < coalesce(d.power_units, 0)
                    AND coalesce(f.vehicle_insp, 0) * 10 < coalesce(d.power_units, 0)
                ) AS confirmed
            FROM universe u
            JOIN details d ON d.dot = u.dot
            LEFT JOIN safety_one f ON f.dot = u.dot
            LEFT JOIN (
                SELECT dot_number AS dot, max(last_insp_date) AS last_insp
                FROM read_parquet('{safety}')
                GROUP BY 1
            ) i ON i.dot = u.dot
            LEFT JOIN read_parquet('{signals}') s ON s.dot = u.dot
        )
    """)
    rows = con.execute(f"""
        WITH heads AS ({arms})
        SELECT h.kind, h.gap, h.tied, h.dot, d.name, d.city, d.st, d.last_insp, d.run_dclear
        FROM heads h
        LEFT JOIN gap_scored d ON d.dot = h.dot
    """).fetchall()
    buckets = {key: [] for key, _, _ in GAP_BOARD_KEYS}
    tie_by_step = {}
    for kind, gap, tied, dot, name, city, st, last_insp, run_dclear in rows:
        if kind not in buckets or dot is None:
            continue
        gap_n = float(gap or 0)
        tied_n = int(tied or 1)
        tie_by_step[f"{kind}:{gap_n}"] = tied_n
        row = _board_row(0, int(dot), name, city, st, gap_n, "gap", tied=tied_n, last_insp=last_insp, driver_run=run_dclear)
        row["metricLabel"] = "points versus the pool"
        buckets[kind].append(row)
    boards = []
    for key, _, _ in GAP_BOARD_KEYS:
        ranked = sorted(buckets[key], key=lambda row: (-float(row["value"]), int(row["dot"])))
        for index, row in enumerate(ranked, start=1):
            row["rank"] = index
        values = [float(row["value"]) for row in ranked]
        top_value = values[0] if values else None
        boards.append({
            "id": f"gap_{key}",
            "rows": ranked,
            "min": min(values) if values else 0,
            "max": max(values) if values else 0,
            "mean": round((sum(values) / len(values)) * 10) / 10 if values else 0,
            "topTied": tie_by_step.get(f"{key}:{top_value}", 1) if top_value is not None else 0,
        })
    return boards


def _shipper_board(con, shippers: str) -> list:
    rows = con.execute(f"""
        SELECT
            shipper,
            count(DISTINCT dot)::INTEGER AS unique_carriers,
            sum(loads)::INTEGER AS total_loads,
            max(last_date)::INTEGER AS last_seen
        FROM read_parquet('{shippers}')
        GROUP BY shipper
        HAVING sum(loads) >= 5
        ORDER BY total_loads DESC
        LIMIT 60
    """).fetchall()
    return [
        {
            "shipper": str(shipper or ""),
            "uniqueCarriers": int(unique or 0),
            "totalLoads": int(loads or 0),
            "lastSeen": int(last_seen or 0),
        }
        for shipper, unique, loads, last_seen in rows
    ]


def _fleet_steps(con, changes: str, details: str) -> dict:
    rows = con.execute(f"""
        WITH steps AS (
            SELECT ch.dot, ch.change_type,
                try_cast(ch.old_value AS INTEGER) AS old_n,
                try_cast(ch.new_value AS INTEGER) AS new_n,
                ch.first_observed_at,
                c.name AS carrier_name,
                coalesce(ch.st, c.st) AS st
            FROM read_parquet('{changes}') ch
            LEFT JOIN (SELECT DISTINCT dot, name, st FROM read_parquet('{details}')) c ON ch.dot = c.dot
            WHERE ch.change_type IN ('power_units_changed', 'cdl_drivers_changed')
                AND try_cast(ch.old_value AS INTEGER) IS NOT NULL
                AND try_cast(ch.new_value AS INTEGER) IS NOT NULL
                AND epoch(coalesce(ch.source_updated_at, ch.first_observed_at)) >= (
                    SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - 180 * 86400
                    FROM read_parquet('{changes}')
                )
        ),
        latest AS (
            SELECT *, row_number() OVER (
                PARTITION BY dot, change_type
                ORDER BY first_observed_at DESC NULLS LAST
            ) AS rn
            FROM steps
            WHERE new_n > old_n
        )
        SELECT dot, change_type, old_n, new_n, new_n - old_n AS delta,
            CAST(first_observed_at AS VARCHAR) AS first_observed_at, carrier_name, st
        FROM latest
        WHERE rn = 1
        ORDER BY delta DESC
    """).fetchall()
    fleet_events = con.execute(f"""
        SELECT count(*) FROM read_parquet('{changes}')
        WHERE change_type IN ('power_units_changed', 'cdl_drivers_changed')
            AND epoch(coalesce(source_updated_at, first_observed_at)) >= (
                SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - 180 * 86400
                FROM read_parquet('{changes}')
            )
    """).fetchone()[0]
    trucks, cdl = [], []
    for dot, change_type, old_n, new_n, delta, observed, name, st in rows:
        item = {
            "dot": int(dot),
            "name": str(name or "(Carrier name unavailable)"),
            "st": str(st) if st else None,
            "change_type": str(change_type),
            "old_n": int(old_n),
            "new_n": int(new_n),
            "delta": int(delta),
            "observed_at": str(observed) if observed is not None else None,
        }
        if change_type == "power_units_changed" and len(trucks) < BOARD_SIZE:
            trucks.append(item)
        if change_type == "cdl_drivers_changed" and len(cdl) < BOARD_SIZE:
            cdl.append(item)
    return {"trucks": trucks, "cdl": cdl, "fleetEvents": int(fleet_events or 0)}


def _level_months(con, history: str) -> list:
    rows = con.execute(f"""
        SELECT (date / 100)::INTEGER AS month,
            CAST(lvl AS VARCHAR) AS lvl,
            count(*)::INTEGER AS n
        FROM read_parquet('{history}')
        WHERE date IS NOT NULL AND date > 0
        GROUP BY 1, 2
        ORDER BY 1, 2
    """).fetchall()
    return [
        {"month": int(month), "lvl": str(lvl or "").strip(), "n": int(n)}
        for month, lvl, n in rows
        if month and int(month) >= 190001 and int(n) > 0
    ]


def _board_row(rank: int, dot: int, name, city, st, value, label: str, tied: int | None = None, last_insp=None, driver_run=None) -> dict:
    location = ", ".join(part for part in [str(city or "").strip(), str(st or "").strip()] if part)
    subtext = f"USDOT {dot}" + (f" · {location}" if location else "")
    insp = _insp_label(last_insp)
    if insp:
        subtext += f" · last inspection {insp}"
    if driver_run is not None and int(driver_run) > 0:
        subtext += f" · driver run {int(driver_run):,}"
    if tied and tied > 1:
        subtext += f" · {tied:,} share this {label}"
    return {
        "rank": rank,
        "dot": int(dot),
        "name": str(name or "").strip() or "(NAME NOT ON FILE)",
        "subtext": subtext,
        "value": value,
        "metricLabel": label,
        "st": str(st or "").strip(),
    }


def build(export_dir: str, out_parquet: str, out_json: str) -> None:
    os.makedirs(os.path.dirname(out_parquet) or ".", exist_ok=True)
    os.makedirs(os.path.dirname(out_json) or ".", exist_ok=True)

    con = duckdb.connect()
    con.execute("SET memory_limit='8GB'")
    if export_dir.startswith("http"):
        con.execute("INSTALL httpfs; LOAD httpfs;")
    t0 = time.time()

    required = ["safety.parquet", "carriers_details.parquet"]
    missing = [name for name in required if not _readable(con, _source(export_dir, name))]
    if missing:
        raise FileNotFoundError(f"desk signals need {', '.join(missing)} in {export_dir}")

    optional = {
        "roadside": "roadside_units.parquet",
        "vin": "vin_plate_index.parquet",
        "history": "inspections_history.parquet",
    }
    present = {key: _readable(con, _source(export_dir, name)) for key, name in optional.items()}

    safety = _sql_string(_source(export_dir, "safety.parquet"))
    details = _sql_string(_source(export_dir, "carriers_details.parquet"))
    # carriers_details is not one row per DOT. Every board joins it for a name,
    # so it is deduplicated once, with the same rule the browser uses.
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE details_canonical AS
        SELECT dot, name, city, st FROM (
            SELECT dot, name, city, st,
                row_number() OVER (
                    PARTITION BY dot
                    ORDER BY CASE status WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,
                        mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
                ) AS rn
            FROM read_parquet('{details}')
            WHERE status IN ('A', 'P')
        ) WHERE rn = 1
    """)

    # ---- snapshot pool -----------------------------------------------------
    pool_row = con.execute(f"""
        SELECT
            sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0)::DOUBLE,
            sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0)::DOUBLE,
            sum(driver_oos) FILTER (WHERE driver_insp > 0)::DOUBLE,
            sum(driver_insp) FILTER (WHERE driver_insp > 0)::DOUBLE,
            sum(hazmat_oos) FILTER (WHERE hazmat_insp > 0)::DOUBLE,
            sum(hazmat_insp) FILTER (WHERE hazmat_insp > 0)::DOUBLE,
            sum(insp_total)::DOUBLE,
            sum(crash_total)::DOUBLE
        FROM read_parquet('{safety}')
    """).fetchone()
    vehicle_insp = float(pool_row[1] or 0)
    driver_insp = float(pool_row[3] or 0)
    hazmat_insp = float(pool_row[5] or 0)
    insp_total = float(pool_row[6] or 0)
    crash_total = float(pool_row[7] or 0)
    pool = {
        "vehicleRate": (float(pool_row[0] or 0) / vehicle_insp) * 100 if vehicle_insp > 0 else None,
        "vehicleInsp": vehicle_insp,
        "driverRate": (float(pool_row[2] or 0) / driver_insp) * 100 if driver_insp > 0 else None,
        "driverInsp": driver_insp,
        "hazmatRate": (float(pool_row[4] or 0) / hazmat_insp) * 100 if hazmat_insp > 0 else None,
        "hazmatInsp": hazmat_insp,
        "inspTotal": insp_total,
        "crashTotal": crash_total,
        "crashRate": (crash_total / insp_total) * 100 if insp_total > 0 else None,
    }

    # ---- file points + place, per DOT --------------------------------------
    vehicle_fp = _file_points("vehicle_oos", "vehicle_insp", "vehicle_oos_rate", "pool.vehicle_rate")
    driver_fp = _file_points("driver_oos", "driver_insp", "driver_oos_rate", "pool.driver_rate")
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE fp AS
        WITH pool AS (
            SELECT
                100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
                100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
            FROM read_parquet('{safety}')
        ), scored AS (
            SELECT s.dot_number AS dot, {vehicle_fp} AS fp_vehicle, {driver_fp} AS fp_driver
            FROM read_parquet('{safety}') s CROSS JOIN pool
        ), averaged AS (
            SELECT dot, fp_vehicle, fp_driver,
                CASE WHEN fp_vehicle IS NULL OR fp_driver IS NULL THEN NULL ELSE round((fp_vehicle + fp_driver) / 2, 1) END AS fp_avg
            FROM scored
        )
        SELECT dot, fp_vehicle, fp_driver, fp_avg,
            -- Shared rank, not a row number: 12,147 carriers tie at the top AVG,
            -- and numbering them 1..12,147 invented an order the data does not have.
            CASE WHEN fp_avg IS NULL THEN NULL ELSE rank() OVER (ORDER BY fp_avg DESC NULLS LAST) END AS fp_place
        FROM averaged
    """)
    fp_carriers = con.execute("SELECT count(*) FROM fp WHERE fp_avg IS NOT NULL").fetchone()[0]

    # ---- heavy-count greens (snapshot scalars) ------------------------------
    heavy_row = con.execute(f"""
        WITH pool AS (
            SELECT
                100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
                100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
            FROM read_parquet('{safety}')
        ), scored AS (
            SELECT crash_total, viol_total, dot_number,
                CASE WHEN ({vehicle_fp}) IS NULL OR ({driver_fp}) IS NULL THEN NULL
                     ELSE round((({vehicle_fp}) + ({driver_fp})) / 2, 1) END AS mean_pts
            FROM read_parquet('{safety}') CROSS JOIN pool
        ), ranked AS (
            SELECT mean_pts,
                row_number() OVER (ORDER BY crash_total DESC, dot_number ASC) AS crash_rank,
                row_number() OVER (ORDER BY viol_total DESC, dot_number ASC) AS viol_rank
            FROM scored
        )
        SELECT
            count(*) FILTER (WHERE crash_rank <= {HEAVY_COUNT_LEADERS} AND mean_pts > 0)::INTEGER,
            count(*) FILTER (WHERE crash_rank <= {HEAVY_COUNT_LEADERS} AND mean_pts > {HOLY_COW_POINTS})::INTEGER,
            count(*) FILTER (WHERE viol_rank <= {HEAVY_COUNT_LEADERS} AND mean_pts > 0)::INTEGER,
            count(*) FILTER (WHERE viol_rank <= {HEAVY_COUNT_LEADERS} AND mean_pts > {HOLY_COW_POINTS})::INTEGER
        FROM ranked
    """).fetchone()
    heavy = {
        "leaders": HEAVY_COUNT_LEADERS,
        "crashGreen": int(heavy_row[0] or 0),
        "crashHoly": int(heavy_row[1] or 0),
        "violGreen": int(heavy_row[2] or 0),
        "violHoly": int(heavy_row[3] or 0),
    }

    # ---- AVG ranking head + board, with names ------------------------------
    top_rows = con.execute(f"""
        SELECT f.dot, f.fp_avg, f.fp_place, count(*) OVER (PARTITION BY f.fp_avg) AS tied
        FROM fp f WHERE f.fp_place IS NOT NULL AND f.fp_place <= {TOP_PLACES}
        ORDER BY f.fp_avg DESC, f.dot ASC
    """).fetchall()
    file_points_top = [{"dot": int(r[0]), "points": float(r[1]), "place": int(r[2]), "tied": int(r[3])} for r in top_rows]

    # The AVG board is named after the run table exists, so the driver-clear
    # run can break a tie. file_points_top above stays ordered by USDOT: that
    # list is the shared place, not the name on the card.

    # ---- roadside category stops, per DOT ----------------------------------
    if present["roadside"]:
        roadside = _sql_string(_source(export_dir, "roadside_units.parquet"))
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE cat AS
            WITH units AS (
                SELECT dot,
                    coalesce(report_state, '') || '|' || coalesce(report_number, '') || '|' || coalesce(insp_date, '') AS stop_key,
                    coalesce(unsafe_viol, 0) AS unsafe_viol,
                    coalesce(fatigued_viol, 0) AS fatigued_viol,
                    coalesce(vh_maint_viol, 0) AS vh_maint_viol,
                    coalesce(subt_alcohol_viol, 0) AS subt_alcohol_viol,
                    coalesce(hm_viol, 0) AS hm_viol,
                    coalesce(dr_fitness_viol, 0) AS dr_fitness_viol
                FROM read_parquet('{roadside}')
                WHERE dot > 0
            ), stops AS (
                SELECT dot, stop_key,
                    max(CASE WHEN unsafe_viol > 0 THEN 1 ELSE 0 END) AS unsafe,
                    max(CASE WHEN fatigued_viol > 0 THEN 1 ELSE 0 END) AS hos,
                    max(CASE WHEN vh_maint_viol > 0 THEN 1 ELSE 0 END) AS maint,
                    max(CASE WHEN subt_alcohol_viol > 0 THEN 1 ELSE 0 END) AS drugs,
                    max(CASE WHEN hm_viol > 0 THEN 1 ELSE 0 END) AS hazmat,
                    max(CASE WHEN dr_fitness_viol > 0 THEN 1 ELSE 0 END) AS fitness
                FROM units GROUP BY 1, 2
            )
            SELECT dot,
                count(*)::UINTEGER AS cat_stops,
                sum(unsafe)::UINTEGER AS cat_unsafe,
                sum(hos)::UINTEGER AS cat_hos,
                sum(maint)::UINTEGER AS cat_maint,
                sum(drugs)::UINTEGER AS cat_drugs,
                sum(hazmat)::UINTEGER AS cat_hazmat,
                sum(fitness)::UINTEGER AS cat_fitness
            FROM stops GROUP BY dot
        """)
    else:
        con.execute("CREATE OR REPLACE TEMP TABLE cat (dot UINTEGER, cat_stops UINTEGER, cat_unsafe UINTEGER, cat_hos UINTEGER, cat_maint UINTEGER, cat_drugs UINTEGER, cat_hazmat UINTEGER, cat_fitness UINTEGER)")

    # ---- distinct 17-character VINs per DOT + roadside date window ---------
    if present["vin"]:
        vin = _sql_string(_source(export_dir, "vin_plate_index.parquet"))
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE vin_seen AS
            SELECT dot, count(DISTINCT vin_norm)::UINTEGER AS vin_seen
            FROM read_parquet('{vin}')
            WHERE length(vin_norm) = 17
            GROUP BY dot
        """)
        if present["roadside"]:
            road = _sql_string(_source(export_dir, "roadside_units.parquet"))
            window_sql = f"""
                SELECT strftime(min(d), '%Y-%m-%d'), strftime(max(d), '%Y-%m-%d')
                FROM (
                    SELECT try_strptime(printf('%08d', ymd), '%Y%m%d') AS d
                    FROM read_parquet('{road}')
                    WHERE ymd IS NOT NULL
                )
            """
        else:
            window_sql = """
                SELECT strftime(min(d), '%Y-%m-%d'), strftime(max(d), '%Y-%m-%d')
                FROM (SELECT __DATE__ AS d FROM read_parquet('__VIN__'))
                WHERE d IS NOT NULL
            """.replace("__DATE__", federal_date_sql("insp_date")).replace("__VIN__", vin)
        window_row = con.execute(window_sql).fetchone()
        vin_window = {"minDate": window_row[0], "maxDate": window_row[1]}
    else:
        con.execute("CREATE OR REPLACE TEMP TABLE vin_seen (dot UINTEGER, vin_seen UINTEGER)")
        vin_window = {"minDate": None, "maxDate": None}

    # ---- longest inspection runs per DOT -----------------------------------
    run_boards: dict[str, list] = {}
    run_carriers: dict[str, int] = {}
    run_order_keys: list[str] = []
    if present["history"]:
        history = _sql_string(_source(export_dir, "inspections_history.parquet"))
        run_order = _run_order(con, history)
        run_order_keys = [key.strip() for key in run_order.split(",")]
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE runs AS
            WITH ordered AS (
                SELECT dot, st,
                    row_number() OVER (PARTITION BY dot ORDER BY {run_order}) AS n,
                    (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
                      AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean,
                    (viol IS NOT NULL AND viol > 0) AS has_viol,
                    (coalesce(v_oos, 0) = 0) AS vclear,
                    (coalesce(d_oos, 0) = 0) AS dclear
                FROM read_parquet('{history}')
            ), tagged AS (
                SELECT dot, 'clean' AS kind, n - row_number() OVER (PARTITION BY dot ORDER BY n) AS grp FROM ordered WHERE clean
                UNION ALL
                SELECT dot, 'violation', n - row_number() OVER (PARTITION BY dot ORDER BY n) FROM ordered WHERE has_viol
                UNION ALL
                SELECT dot, 'vclear', n - row_number() OVER (PARTITION BY dot ORDER BY n) FROM ordered WHERE vclear
                UNION ALL
                SELECT dot, 'dclear', n - row_number() OVER (PARTITION BY dot ORDER BY n) FROM ordered WHERE dclear
            ), best AS (
                SELECT dot, kind, max(cnt)::UINTEGER AS streak
                FROM (SELECT dot, kind, count(*)::UINTEGER AS cnt FROM tagged GROUP BY dot, kind, grp)
                GROUP BY dot, kind
            ), summary AS (
                -- current_clean_streak counts clean rows from the NEWEST
                -- inspection backwards until the first non-clean row. The
                -- outer run_order is ascending (for longest-run islands),
                -- so this streak uses its exact reverse order, matching the
                -- browser's orderNewest tie-break direction.
                SELECT dot,
                    count(*)::UINTEGER AS history_total,
                    count(*) FILTER (WHERE clean AND n < first_not_clean)::UINTEGER AS current_clean_streak,
                    to_json(list(DISTINCT upper(trim(st)) ORDER BY upper(trim(st)))
                        FILTER (WHERE st IS NOT NULL AND regexp_matches(upper(trim(st)), '^[A-Z]{2}$'))) AS states
                FROM (
                    SELECT dot, st, n, clean,
                        coalesce(min(n) FILTER (WHERE NOT clean) OVER (PARTITION BY dot), count(*) OVER (PARTITION BY dot) + 1) AS first_not_clean
                    FROM (
                        SELECT dot, st,
                            row_number() OVER (PARTITION BY dot ORDER BY {', '.join(f'{k} DESC' for k in run_order_keys)}) AS n,
                            (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
                              AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean
                        FROM read_parquet('{history}')
                    ) desc_ordered
                ) grouped GROUP BY dot
            )
            SELECT dot,
                max(streak) FILTER (WHERE kind = 'clean') AS run_clean,
                max(streak) FILTER (WHERE kind = 'violation') AS run_violation,
                max(streak) FILTER (WHERE kind = 'vclear') AS run_vclear,
                max(streak) FILTER (WHERE kind = 'dclear') AS run_dclear,
                max(history_total) AS history_total,
                max(current_clean_streak) AS current_clean_streak,
                max(states) AS states
            FROM best NATURAL JOIN summary GROUP BY dot
        """)
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE history_mix AS
            SELECT dot, count(*) FILTER (WHERE fac = 'F')::UINTEGER AS history_scale_rows,
                count(*) FILTER (WHERE fac = 'R')::UINTEGER AS history_road_rows,
                count(DISTINCT st) FILTER (WHERE st IS NOT NULL AND st <> '')::UINTEGER AS history_states
            FROM read_parquet('{history}') GROUP BY dot
        """)
        for kind, column in [("clean", "run_clean"), ("violation", "run_violation"), ("vclear", "run_vclear"), ("dclear", "run_dclear")]:
            rows = con.execute(f"""
                WITH scored AS (
                    SELECT r.dot, r.{column} AS value, c.name, c.city, c.st, s.last_insp_date, r.run_dclear
                    FROM runs r
                    LEFT JOIN details_canonical c ON c.dot = r.dot
                    LEFT JOIN (
                        SELECT dot_number AS dot, max(last_insp_date) AS last_insp_date
                        FROM read_parquet('{safety}')
                        GROUP BY 1
                    ) s ON s.dot = r.dot
                    WHERE r.{column} IS NOT NULL
                ), heads AS (
                    SELECT value, dot, name, city, st, tied, last_insp_date, run_dclear FROM (
                        SELECT value, dot, name, city, st, last_insp_date, run_dclear,
                            count(*) OVER (PARTITION BY value) AS tied,
                            row_number() OVER (
                                PARTITION BY value
                                ORDER BY {_standout_order('name', 'last_insp_date', 'run_dclear', 'dot')}
                            ) AS rn
                        FROM scored
                    ) WHERE rn = 1
                )
                SELECT dot, value, name, city, st, tied,
                       dense_rank() OVER (ORDER BY value DESC) AS rk,
                       last_insp_date, run_dclear
                FROM heads
                ORDER BY value DESC
                LIMIT {BOARD_SIZE}
            """).fetchall()
            run_boards[kind] = [
                _board_row(int(r[6]), r[0], r[2], r[3], r[4], int(r[1]), RUN_LABEL[kind], tied=int(r[5]), last_insp=r[7], driver_run=r[8])
                for r in rows
            ]
            run_carriers[kind] = con.execute(f"SELECT count(*) FROM runs WHERE {column} IS NOT NULL").fetchone()[0]
    else:
        con.execute("CREATE OR REPLACE TEMP TABLE history_mix (dot UINTEGER, history_scale_rows UINTEGER, history_road_rows UINTEGER, history_states UINTEGER)")
        con.execute("CREATE OR REPLACE TEMP TABLE runs (dot UINTEGER, run_clean UINTEGER, run_violation UINTEGER, run_vclear UINTEGER, run_dclear UINTEGER, history_total UINTEGER, current_clean_streak UINTEGER, states VARCHAR)")

    avg_board_rows = con.execute(f"""
        WITH scored AS (
            SELECT f.dot, f.fp_avg, c.name, c.city, c.st, s.last_insp_date, r.run_dclear
            FROM fp f
            LEFT JOIN details_canonical c ON c.dot = f.dot
            LEFT JOIN (
                SELECT dot_number AS dot, max(last_insp_date) AS last_insp_date
                FROM read_parquet('{safety}')
                GROUP BY 1
            ) s ON s.dot = f.dot
            LEFT JOIN runs r ON r.dot = f.dot
            WHERE f.fp_avg IS NOT NULL
        ), heads AS (
            SELECT fp_avg, dot, name, city, st, tied, last_insp_date, run_dclear FROM (
                SELECT fp_avg, dot, name, city, st, last_insp_date, run_dclear,
                    count(*) OVER (PARTITION BY fp_avg) AS tied,
                    row_number() OVER (
                        PARTITION BY fp_avg
                        ORDER BY {_standout_order('name', 'last_insp_date', 'run_dclear', 'dot')}
                    ) AS rn
                FROM scored
            ) WHERE rn = 1
        )
        SELECT dot, fp_avg, name, city, st, tied,
               dense_rank() OVER (ORDER BY fp_avg DESC) AS rk,
               last_insp_date, run_dclear
        FROM heads
        ORDER BY fp_avg DESC
        LIMIT {BOARD_SIZE}
    """).fetchall()
    file_points_board = [
        _board_row(int(r[6]), r[0], r[2], r[3], r[4], float(r[1]), "AVG", tied=int(r[5]), last_insp=r[7], driver_run=r[8])
        for r in avg_board_rows
    ]

    # ---- one row per DOT ----------------------------------------------------
    # OOS rate places: identical ties and ordering to the browser fallback in
    # getOosRatePlaces (count of better rates among carriers with >=5 insp,
    # plus 1). Each axis ranks only its own eligible pool, not every row.
    # Verified 0 mismatches on all 126,328 vehicle and 180,743 driver rows.
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE oos_places AS
        SELECT coalesce(v.dot, d.dot) AS dot, v.vehicle_place, v.vehicle_of, d.driver_place, d.driver_of
        FROM (
            SELECT dot_number AS dot,
                rank() OVER (ORDER BY vehicle_oos_rate ASC NULLS LAST) AS vehicle_place,
                count(*) OVER () AS vehicle_of
            FROM read_parquet('{safety}') WHERE vehicle_insp >= 5
        ) v
        FULL OUTER JOIN (
            SELECT dot_number AS dot,
                rank() OVER (ORDER BY driver_oos_rate ASC NULLS LAST) AS driver_place,
                count(*) OVER () AS driver_of
            FROM read_parquet('{safety}') WHERE driver_insp >= 5
        ) d ON d.dot = v.dot
    """)
    shipper_source = _source(export_dir, "carrier_shippers.parquet")
    if _readable(con, shipper_source):
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE shipper_summary AS
            WITH ranked AS (
                SELECT dot, shipper, loads,
                    sum(loads) OVER (PARTITION BY dot)::UINTEGER AS named_loads,
                    row_number() OVER (PARTITION BY dot ORDER BY loads DESC, last_date DESC) AS rn
                FROM read_parquet('{_sql_string(shipper_source)}')
            )
            SELECT dot, nullif(trim(shipper), '') AS shipper_top,
                CASE WHEN nullif(trim(shipper), '') IS NOT NULL AND loads > 0 THEN loads::UINTEGER END AS shipper_top_loads,
                CASE WHEN nullif(trim(shipper), '') IS NOT NULL AND loads > 0 THEN named_loads END AS shipper_named_loads
            FROM ranked WHERE rn = 1
        """)
    else:
        con.execute("CREATE OR REPLACE TEMP TABLE shipper_summary (dot UINTEGER, shipper_top VARCHAR, shipper_top_loads UINTEGER, shipper_named_loads UINTEGER)")

    # The published pool is the browser's first choice (its grouping is not
    # interchangeable with summing the per-DOT stop counts).
    category_pool = _read_json(_source(export_dir, "category_pool.json"))
    category_keys = ("stops", "unsafe", "hos", "maint", "drugs", "hazmat", "fitness")
    pool_valid = isinstance(category_pool, dict) and all(
        isinstance(category_pool.get(key), int) and not isinstance(category_pool[key], bool)
        and category_pool[key] >= 0 for key in category_keys
    ) and category_pool["stops"] > 0
    category_ready = present["roadside"] and present["vin"] and pool_valid
    pool_columns = ", ".join(
        f"{int(category_pool[key]) if category_ready else 'NULL'}::BIGINT AS category_pool_{key}"
        for key in category_keys
    )

    # Only a DOT with a single distinct set of filing inputs is reusable for a
    # search row. Duplicate filings with different inputs remain on the browser path.
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE category_filing AS
        SELECT dot, min(power_units) AS power_units, min(vehicle_insp) AS vehicle_insp,
            min(insp_total) AS insp_total, min(crash_total) AS crash_total
        FROM (
            SELECT d.dot, d.power_units, s.vehicle_insp, s.insp_total, s.crash_total
            FROM read_parquet('{details}') d
            LEFT JOIN read_parquet('{safety}') s ON s.dot_number = d.dot
            WHERE d.status IN ('A', 'P')
        ) GROUP BY dot
        HAVING count(DISTINCT struct_pack(p := power_units, v := vehicle_insp,
            i := insp_total, c := crash_total)) = 1
    """)
    gap_columns = []
    for key, hits, denom in GAP_BOARD_KEYS:
        rate = pool.get('crashRate') if key == 'crash' else (
            (100.0 * category_pool[key] / category_pool['stops']) if category_ready else None
        )
        numerator = f'q.category_{hits}' if key == 'crash' else f'q.{hits}'
        denominator = f'q.category_{denom}' if key == 'crash' else f'q.{denom}'
        if rate is None:
            expr = 'NULL'
        else:
            share = (f"CASE WHEN {denominator} >= 5 THEN (100.0 * {numerator}) / {denominator} "
                     f"ELSE (100.0 * ({numerator} + (5 - {denominator}) * ({rate!r} / 100.0))) / 5 END")
            expr = (f"CASE WHEN {numerator} IS NULL OR {denominator} IS NULL OR {denominator} < 1 "
                    f"THEN NULL ELSE floor(({rate!r} - ({share})) * 10 + 0.5) / 10 END")
        gap_columns.append(f"CASE WHEN q.category_inputs_ready AND q.category_filing_present AND NOT (coalesce(q.category_power_units, 0) >= 100 "
            f"AND coalesce(q.category_vehicle_insp, 0) * 10 < coalesce(q.category_power_units, 0) "
            f"AND coalesce(q.vin_seen, 0) * 100 < q.category_power_units) "
            f"THEN {expr} ELSE NULL END AS gap_{key}")

    # ---- one row per DOT ----------------------------------------------------
    temporary = out_parquet + ".part"
    part = _sql_string(temporary)
    previous_threads = con.execute("SELECT current_setting('threads')").fetchone()[0]
    con.execute("SET threads=1")
    try:
        con.execute(f"""
        COPY (
            SELECT q.*, {', '.join(gap_columns)} FROM (SELECT
                coalesce(f.dot, c.dot, v.dot, r.dot) AS dot,
                f.fp_vehicle, f.fp_driver, f.fp_avg, f.fp_place,
                c.cat_stops, c.cat_unsafe, c.cat_hos, c.cat_maint, c.cat_drugs, c.cat_hazmat, c.cat_fitness,
                v.vin_seen,
                {str(category_ready).lower()} AS category_inputs_ready,
                {pool_columns},
                cf.dot IS NOT NULL AS category_filing_present,
                cf.power_units AS category_power_units, cf.vehicle_insp AS category_vehicle_insp,
                cf.insp_total AS category_insp_total, cf.crash_total AS category_crash_total,
                {repr(pool.get('crashRate')) if pool.get('crashRate') is not None else 'NULL'}::DOUBLE AS category_crash_rate,
                r.run_clean, r.run_violation, r.run_vclear, r.run_dclear,
                r.history_total, m.history_scale_rows, m.history_road_rows, m.history_states,
                r.current_clean_streak, r.states,
                o.vehicle_place, o.vehicle_of, o.driver_place, o.driver_of,
                sh.shipper_top, sh.shipper_top_loads, sh.shipper_named_loads
            FROM fp f
            FULL OUTER JOIN cat c ON c.dot = f.dot
            FULL OUTER JOIN vin_seen v ON v.dot = coalesce(f.dot, c.dot)
            FULL OUTER JOIN runs r ON r.dot = coalesce(f.dot, c.dot, v.dot)
            LEFT JOIN history_mix m ON m.dot = r.dot
            LEFT JOIN oos_places o ON o.dot = coalesce(f.dot, c.dot, v.dot, r.dot)
            LEFT JOIN shipper_summary sh ON sh.dot = coalesce(f.dot, c.dot, v.dot, r.dot)
            LEFT JOIN category_filing cf ON cf.dot = coalesce(f.dot, c.dot, v.dot, r.dot)
            -- vin_plate_index has no dot filter, so its group can hold a NULL or 0
            -- key. A row with no USDOT is not a carrier row.
            WHERE coalesce(f.dot, c.dot, v.dot, r.dot) IS NOT NULL) q
            ORDER BY dot
        ) TO '{part}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 32768)
        """)
    finally:
        con.execute(f"SET threads={previous_threads}")
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{part}')").fetchone()[0]
    if rows < 1:
        raise RuntimeError("carrier_signals came out empty; refusing to publish an empty artifact")
    os.replace(temporary, out_parquet)

    history_source = _sql_string(_source(export_dir, "inspections_history.parquet")) if present["history"] else None
    census = _census_pulse(con, details, safety, history_source)
    vehicles = None
    if present["roadside"]:
        try:
            from ingest.vehicle_pulse import compute as vehicle_pulse
        except ImportError:
            from vehicle_pulse import compute as vehicle_pulse
        trailer_source = _source(export_dir, "trailer_seen.parquet")
        vehicles = vehicle_pulse(
            con,
            _source(export_dir, "roadside_units.parquet"),
            _source(export_dir, "carriers_details.parquet"),
            trailer_source if _readable(con, trailer_source) else None,
        )

    gap_boards = None
    pool_json = _read_json(_source(export_dir, "category_pool.json"))
    signals_path = _sql_string(out_parquet)
    if pool_json and os.path.isfile(out_parquet):
        gap_boards = _gap_boards(con, details, safety, signals_path, pool_json, pool.get("crashRate"))
    shippers = None
    shipper_source = _source(export_dir, "carrier_shippers.parquet")
    if _readable(con, shipper_source):
        shippers = _shipper_board(con, _sql_string(shipper_source))
    fleet_steps = None
    changes_source = _source(export_dir, "changes.parquet")
    if _readable(con, changes_source):
        fleet_steps = _fleet_steps(con, _sql_string(changes_source), details)
    level_months = None
    if history_source:
        level_months = _level_months(con, history_source)

    payload = {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "inputs": {
            "safety": _sha256(_source(export_dir, "safety.parquet")),
            "carriers_details": _sha256(_source(export_dir, "carriers_details.parquet")),
            "roadside_units": _sha256(_source(export_dir, "roadside_units.parquet")) if present["roadside"] else None,
            "vin_plate_index": _sha256(_source(export_dir, "vin_plate_index.parquet")) if present["vin"] else None,
            "inspections_history": _sha256(_source(export_dir, "inspections_history.parquet")) if present["history"] else None,
        },
        "sources": {"roadside": present["roadside"], "vin": present["vin"], "history": present["history"]},
        "pool": pool,
        "heavy": heavy,
        "file_points": {
            "carriers": int(fp_carriers),
            "top": file_points_top,
            "board": file_points_board,
        },
        "runs": {"order": run_order_keys, "boards": run_boards, "carriers": run_carriers},
        "vin": vin_window,
        "census": census,
        "vehicles": vehicles,
        "gaps": gap_boards,
        "shippers": shippers,
        "fleet_steps": fleet_steps,
        "level_months": level_months,
    }
    json_tmp = out_json + ".part"
    with open(json_tmp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"))
    os.replace(json_tmp, out_json)
    con.close()
    print(
        f"carrier_signals rows={rows:,} bytes={os.path.getsize(out_parquet):,} "
        f"json_bytes={os.path.getsize(out_json):,} in {time.time() - t0:.1f}s"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--export-dir", default="data/export")
    parser.add_argument("--out", default="data/export/carrier_signals.parquet")
    parser.add_argument("--stats", default="data/export/snapshot_stats.json")
    args = parser.parse_args()
    build(args.export_dir, args.out, args.stats)


if __name__ == "__main__":
    sys.exit(main())
