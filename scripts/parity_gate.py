#!/usr/bin/env python3
"""Refuse a publication whose precomputed values disagree with the source files.

The browser reads ranks and the current clean streak from carrier_signals.parquet
and falls back to safety.parquet / inspections_history.parquet on older files.
Both answers must be the same, so this recomputes the fallback formulas of
web/app/composables/useDuckDB.ts (getOosRatePlaces, getCurrentCleanStreak) for
every USDOT. Change those formulas and this file together.

Usage: parity_gate.py <export directory or base URL>
"""
import sys

import duckdb

SIGNAL_COLUMNS = {
    "dot", "current_clean_streak", "states", "history_total", "history_states",
    "history_scale_rows", "history_road_rows", "vehicle_place", "vehicle_of",
    "driver_place", "driver_of", "shipper_top", "shipper_top_loads", "shipper_named_loads",
}
SORTED_BY_DOT = {
    "carriers_details.parquet": "dot",
    "safety.parquet": "dot_number",
    "carrier_signals.parquet": "dot",
}


def main(base: str) -> int:
    con = duckdb.connect()
    path = lambda name: f"{base.rstrip('/')}/{name}".replace("'", "''")
    signals, safety, history = (path(n) for n in (
        "carrier_signals.parquet", "safety.parquet", "inspections_history.parquet"))
    failures = []

    columns = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM '{signals}'").fetchall()}
    if missing := sorted(SIGNAL_COLUMNS - columns):
        print(f"parity gate: carrier_signals is missing {', '.join(missing)}", file=sys.stderr)
        return 1

    for name, key in SORTED_BY_DOT.items():
        bad = con.execute(f"""
            SELECT count(*) FROM (
                SELECT stats_min_value::BIGINT AS low,
                    lag(stats_max_value::BIGINT) OVER (ORDER BY row_group_id) AS previous_high
                FROM parquet_metadata('{path(name)}') WHERE path_in_schema = '{key}'
            ) WHERE low < previous_high
        """).fetchone()[0]
        if bad:
            failures.append(f"{name}: {bad} row groups out of {key} order")

    for axis in ("vehicle", "driver"):
        bad, checked = con.execute(f"""
            WITH pool AS (
                SELECT dot_number AS dot, {axis}_oos_rate AS rate FROM '{safety}' WHERE {axis}_insp >= 5
            ), counts AS (
                SELECT rate, count(*) AS n FROM pool GROUP BY rate
            ), better AS (
                SELECT rate, coalesce(sum(n) OVER (ORDER BY rate NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS below
                FROM counts
            ), expected AS (
                SELECT p.dot,
                    CASE WHEN p.rate IS NULL THEN 1 ELSE b.below + 1 END AS place,
                    (SELECT count(*) FROM pool) AS total
                FROM pool p JOIN better b ON b.rate IS NOT DISTINCT FROM p.rate
            )
            SELECT count(*) FILTER (WHERE s.{axis}_place IS DISTINCT FROM e.place
                    OR (e.dot IS NOT NULL AND s.{axis}_of IS DISTINCT FROM e.total)),
                count(e.dot)
            FROM expected e FULL OUTER JOIN '{signals}' s ON s.dot = e.dot
        """).fetchone()
        print(f"parity gate: {axis} places {bad} mismatches over {checked} carriers")
        if bad:
            failures.append(f"{axis} OOS place: {bad} mismatches")

    have = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM '{history}'").fetchall()}
    keys = ["date", "st", "lvl", "fac", "loc"] + [
        k for k in ("report_no", "inspection_id", "gcvw", "dur_min") if k in have]
    order = ", ".join(f"{k} DESC" for k in keys)
    bad, checked = con.execute(f"""
        WITH ordered AS (
            SELECT dot, row_number() OVER (PARTITION BY dot ORDER BY {order}) AS n,
                (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
                    AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean
            FROM '{history}' WHERE dot IS NOT NULL
        ), expected AS (
            SELECT dot, coalesce(min(n) FILTER (WHERE NOT clean) - 1, count(*)) AS streak
            FROM ordered GROUP BY dot
        )
        SELECT count(*) FILTER (WHERE s.current_clean_streak IS DISTINCT FROM e.streak), count(*)
        FROM expected e LEFT JOIN '{signals}' s ON s.dot = e.dot
    """).fetchone()
    print(f"parity gate: clean streak {bad} mismatches over {checked} carriers")
    if bad:
        failures.append(f"clean streak: {bad} mismatches")

    for failure in failures:
        print(f"parity gate: {failure}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        raise SystemExit(64)
    raise SystemExit(main(sys.argv[1]))
