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
                           inspection-run boards, the roadside date window).

Inputs are the artifacts the harvest already writes. None of them is a raw CSV,
so this runs after the main build and can be re-run without a source refresh.

Nothing in this file scores a carrier. File points are this snapshot's pooled
out-of-service share minus the company's share, the same arithmetic the browser
used to run per row; they are not a safety rating.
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


def _board_row(rank: int, dot: int, name, city, st, value, label: str, tied: int | None = None) -> dict:
    location = ", ".join(part for part in [str(city or "").strip(), str(st or "").strip()] if part)
    subtext = f"USDOT {dot}" + (f" · {location}" if location else "")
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
                row_number() OVER (PARTITION BY dot ORDER BY mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC) AS rn
            FROM read_parquet('{details}')
            WHERE status = 'A'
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

    avg_board_rows = con.execute(f"""
        WITH heads AS (
            SELECT fp_avg, min(dot) AS dot, count(*) AS tied
            FROM fp WHERE fp_avg IS NOT NULL
            GROUP BY fp_avg
            ORDER BY fp_avg DESC
            LIMIT {BOARD_SIZE}
        )
        SELECT h.dot, h.fp_avg, c.name, c.city, c.st, h.tied,
               dense_rank() OVER (ORDER BY h.fp_avg DESC) AS rk
        FROM heads h LEFT JOIN details_canonical c ON c.dot = h.dot
        ORDER BY h.fp_avg DESC
    """).fetchall()
    file_points_board = [
        _board_row(int(r[6]), r[0], r[2], r[3], r[4], float(r[1]), "AVG", tied=int(r[5])) for r in avg_board_rows
    ]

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
                SELECT dot,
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
            )
            SELECT dot,
                max(streak) FILTER (WHERE kind = 'clean') AS run_clean,
                max(streak) FILTER (WHERE kind = 'violation') AS run_violation,
                max(streak) FILTER (WHERE kind = 'vclear') AS run_vclear,
                max(streak) FILTER (WHERE kind = 'dclear') AS run_dclear
            FROM best GROUP BY dot
        """)
        for kind, column in [("clean", "run_clean"), ("violation", "run_violation"), ("vclear", "run_vclear"), ("dclear", "run_dclear")]:
            rows = con.execute(f"""
                WITH heads AS (
                    SELECT {column} AS value, min(dot) AS dot, count(*) AS tied
                    FROM runs WHERE {column} IS NOT NULL
                    GROUP BY {column}
                    ORDER BY {column} DESC
                    LIMIT {BOARD_SIZE}
                )
                SELECT h.dot, h.value, c.name, c.city, c.st, h.tied,
                       dense_rank() OVER (ORDER BY h.value DESC) AS rk
                FROM heads h LEFT JOIN details_canonical c ON c.dot = h.dot
                ORDER BY h.value DESC
            """).fetchall()
            run_boards[kind] = [_board_row(int(r[6]), r[0], r[2], r[3], r[4], int(r[1]), RUN_LABEL[kind], tied=int(r[5])) for r in rows]
            run_carriers[kind] = con.execute(f"SELECT count(*) FROM runs WHERE {column} IS NOT NULL").fetchone()[0]
    else:
        con.execute("CREATE OR REPLACE TEMP TABLE runs (dot UINTEGER, run_clean UINTEGER, run_violation UINTEGER, run_vclear UINTEGER, run_dclear UINTEGER)")

    # ---- one row per DOT ----------------------------------------------------
    temporary = out_parquet + ".part"
    part = _sql_string(temporary)
    con.execute(f"""
        COPY (
            SELECT
                coalesce(f.dot, c.dot, v.dot, r.dot) AS dot,
                f.fp_vehicle, f.fp_driver, f.fp_avg, f.fp_place,
                c.cat_stops, c.cat_unsafe, c.cat_hos, c.cat_maint, c.cat_drugs, c.cat_hazmat, c.cat_fitness,
                v.vin_seen,
                r.run_clean, r.run_violation, r.run_vclear, r.run_dclear
            FROM fp f
            FULL OUTER JOIN cat c ON c.dot = f.dot
            FULL OUTER JOIN vin_seen v ON v.dot = coalesce(f.dot, c.dot)
            FULL OUTER JOIN runs r ON r.dot = coalesce(f.dot, c.dot, v.dot)
            -- vin_plate_index has no dot filter, so its group can hold a NULL or 0
            -- key. A row with no USDOT is not a carrier row.
            WHERE coalesce(f.dot, c.dot, v.dot, r.dot) IS NOT NULL
            ORDER BY dot
        ) TO '{part}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 32768)
    """)
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{part}')").fetchone()[0]
    if rows < 1:
        raise RuntimeError("carrier_signals came out empty; refusing to publish an empty artifact")
    os.replace(temporary, out_parquet)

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
