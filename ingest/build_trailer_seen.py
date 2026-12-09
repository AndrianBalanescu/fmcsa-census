#!/usr/bin/env python3
"""Distinct trailer VINs per USDOT from the roadside CSV already on disk.

A trailer is a 17-character VIN whose recorded unit type contains TRAILER or is
INTERMODAL CHASSIS. Unit 2 is the hitch. Unit 1 counts only when that type was
recorded there. shared is how many of those VINs also appear on another USDOT.
There is no filed trailer count to subtract.
"""
import argparse
import os
import sys
import time

import duckdb

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _sql_string(value: str) -> str:
    return value.replace("'", "''")


def build(csv_path: str, out_parquet: str) -> None:
    if not os.path.isfile(csv_path) or os.path.getsize(csv_path) == 0:
        raise FileNotFoundError(f"roadside CSV missing: {csv_path}")
    os.makedirs(os.path.dirname(out_parquet) or ".", exist_ok=True)
    con = duckdb.connect()
    t0 = time.time()
    csv = _sql_string(csv_path)
    # Write beside the target and rename only after the row count reads back. A
    # crash mid-COPY must not leave a truncated parquet that fetch_publish.sh
    # accepts on file size alone and then publishes.
    temporary = out_parquet + ".part"
    part = _sql_string(temporary)
    try:
        con.execute(f"""
        COPY (
            WITH units AS (
                SELECT
                    try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                    upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g')) AS vin1,
                    upper(trim(coalesce(unit_type_desc, ''))) AS type1,
                    upper(regexp_replace(coalesce(vin2, ''), '\\s', '', 'g')) AS vin2,
                    upper(trim(coalesce(unit_type_desc2, ''))) AS type2
                FROM read_csv('{csv}', all_varchar=true, header=true)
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
        ) TO '{part}' (FORMAT PARQUET, COMPRESSION ZSTD)
        """)
        rows, trailers, shared = con.execute(
            f"SELECT count(*), coalesce(sum(trailers), 0), coalesce(sum(shared), 0) FROM read_parquet('{part}')"
        ).fetchone()
        os.replace(temporary, out_parquet)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        con.close()
    print(f"trailer_seen rows={rows:,} trailer_vins={trailers:,} shared_slots={shared:,} in {time.time() - t0:.1f}s")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", default="data/raw/roadside_units.csv")
    parser.add_argument("--out", default="data/export/trailer_seen.parquet")
    args = parser.parse_args()
    build(args.csv, args.out)


if __name__ == "__main__":
    main()
