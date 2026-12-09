#!/usr/bin/env python3
"""Roadside unit rows from the CSV already on disk.

The VIN index keeps a search key. This file keeps the make, the second unit,
and the out-of-service counts on that stop. insp_date on rbkj-cgst is DD-MON-YY.
ymd is YYYYMMDD so a browser can range-read one USDOT inside a window.
"""
import argparse
import os
import sys
import time

import duckdb

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _sql_string(value: str) -> str:
    return value.replace("'", "''")


def _federal_ymd(column: str) -> str:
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


def build(csv_path: str, out_parquet: str, con=None) -> None:
    if not os.path.isfile(csv_path) or os.path.getsize(csv_path) == 0:
        raise FileNotFoundError(f"roadside units CSV missing: {csv_path}")
    os.makedirs(os.path.dirname(out_parquet) or ".", exist_ok=True)
    own = con is None
    if own:
        con = duckdb.connect()
        con.execute("SET memory_limit='8GB'")
        con.execute("SET threads=4")
    t0 = time.time()
    ymd = _federal_ymd("insp_date")
    temporary = out_parquet + ".part"
    csv = _sql_string(csv_path)
    part = _sql_string(temporary)
    try:
        con.execute(f"""COPY (
            SELECT
                try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
                nullif(trim(unit_make), '') unit_make,
                nullif(trim(vin), '') vin,
                nullif(trim(unit_license), '') unit_license,
                nullif(trim(unit_license_state), '') unit_license_state,
                nullif(trim(report_state), '') report_state,
                nullif(trim(report_number), '') report_number,
                nullif(trim(insp_date), '') insp_date,
                {ymd} ymd,
                nullif(trim(unit_make2), '') unit_make2,
                nullif(trim(vin2), '') vin2,
                try_cast(nullif(trim(vehicle_oos_total), '') AS INTEGER) vehicle_oos_total,
                try_cast(nullif(trim(driver_oos_total), '') AS INTEGER) driver_oos_total,
                try_cast(nullif(trim(basic_viol), '') AS INTEGER) basic_viol,
                try_cast(nullif(trim(unsafe_viol), '') AS INTEGER) unsafe_viol,
                try_cast(nullif(trim(fatigued_viol), '') AS INTEGER) fatigued_viol,
                try_cast(nullif(trim(dr_fitness_viol), '') AS INTEGER) dr_fitness_viol,
                try_cast(nullif(trim(subt_alcohol_viol), '') AS INTEGER) subt_alcohol_viol,
                try_cast(nullif(trim(vh_maint_viol), '') AS INTEGER) vh_maint_viol,
                try_cast(nullif(trim(hm_viol), '') AS INTEGER) hm_viol
            FROM read_csv('{csv}', header=true, all_varchar=true)
            WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
            ORDER BY dot, ymd DESC, report_number, vin
        ) TO '{part}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 32768)""")
        rows = con.execute(f"SELECT count(*) FROM read_parquet('{part}')").fetchone()[0]
        os.replace(temporary, out_parquet)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    print(f"roadside_units rows={rows:,} bytes={os.path.getsize(out_parquet):,} in {time.time() - t0:.1f}s")
    if own:
        con.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", default="data/raw/roadside_units.csv")
    parser.add_argument("--out", default="data/export/roadside_units.parquet")
    args = parser.parse_args()
    build(args.csv, args.out)


if __name__ == "__main__":
    main()
