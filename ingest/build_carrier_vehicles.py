#!/usr/bin/env python3
"""Vehicle attributes seen on each USDOT, from the roadside rows and the VIN decode.

One row per USDOT that has at least one decoded 17-character VIN on a roadside
stop. Every field is a list, because a carrier runs more than one vehicle.

  makes            NHTSA make, uppercase
  models           "MAKE MODEL" where the decoded model is not the make again
  years            NHTSA model year, 1900 through 2100
  trailer_bodies   NHTSA trailer body class
  trailer_lengths  NHTSA trailer length in feet, 8 through 60
  body_classes     NHTSA body class

The VIN decode is keyed on positions 1-8 plus position 10, so one decode row
covers many vehicles. A list entry means this USDOT had at least one roadside
sighting whose VIN key decoded to that value. It is not a filed fleet count and
not ownership. A generation without the decode cannot build this file.
"""
import argparse
import os
import sys
import time

import duckdb

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _sql_string(value: str) -> str:
    return value.replace("'", "''")


def build(roadside: str, decode: str, out_parquet: str) -> None:
    for label, path in (("roadside parquet", roadside), ("VIN decode parquet", decode)):
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            raise FileNotFoundError(f"{label} missing: {path}")
    os.makedirs(os.path.dirname(out_parquet) or ".", exist_ok=True)
    con = duckdb.connect()
    t0 = time.time()
    # Write beside the target and rename only after the row count reads back, so a
    # crash mid-COPY never leaves a truncated parquet that a later staging step
    # accepts on file size alone.
    temporary = out_parquet + ".part"
    road = _sql_string(roadside)
    dec = _sql_string(decode)
    part = _sql_string(temporary)
    try:
        con.execute(f"""
        COPY (
            WITH units AS (
                SELECT dot, vin FROM (
                    SELECT try_cast(dot AS BIGINT) AS dot,
                           upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g')) AS vin
                    FROM read_parquet('{road}')
                    UNION ALL
                    SELECT try_cast(dot AS BIGINT) AS dot,
                           upper(regexp_replace(coalesce(vin2, ''), '\\s', '', 'g')) AS vin
                    FROM read_parquet('{road}')
                )
                WHERE dot > 0 AND length(vin) = 17
            ),
            joined AS (
                SELECT
                    u.dot,
                    nullif(upper(trim(coalesce(d.make, ''))), '') AS make,
                    nullif(upper(trim(coalesce(d.model, ''))), '') AS model,
                    try_cast(d.model_year AS INTEGER) AS model_year,
                    nullif(upper(trim(coalesce(d.trailer_body, ''))), '') AS trailer_body,
                    try_cast(d.trailer_length AS INTEGER) AS trailer_length,
                    nullif(upper(trim(coalesce(d.body_class, ''))), '') AS body_class
                FROM units u
                JOIN read_parquet('{dec}') d
                  ON d.pattern = substr(u.vin, 1, 8) || substr(u.vin, 10, 1)
            )
            SELECT
                dot,
                list(DISTINCT make ORDER BY make) FILTER (WHERE make IS NOT NULL) AS makes,
                list(DISTINCT make || ' ' || model ORDER BY make || ' ' || model)
                    FILTER (WHERE make IS NOT NULL AND model IS NOT NULL AND model <> make) AS models,
                list(DISTINCT model_year ORDER BY model_year)
                    FILTER (WHERE model_year BETWEEN 1900 AND 2100) AS years,
                list(DISTINCT trailer_body ORDER BY trailer_body)
                    FILTER (WHERE trailer_body IS NOT NULL) AS trailer_bodies,
                list(DISTINCT trailer_length ORDER BY trailer_length)
                    FILTER (WHERE trailer_length BETWEEN 8 AND 60) AS trailer_lengths,
                list(DISTINCT body_class ORDER BY body_class)
                    FILTER (WHERE body_class IS NOT NULL) AS body_classes
            FROM joined
            GROUP BY dot
            ORDER BY dot
        ) TO '{part}' (FORMAT PARQUET, COMPRESSION ZSTD)
        """)
        rows, makes, bodies = con.execute(f"""
            SELECT count(*), coalesce(sum(len(makes)), 0), coalesce(sum(len(trailer_bodies)), 0)
            FROM read_parquet('{part}')
        """).fetchone()
        if rows == 0:
            raise RuntimeError("carrier_vehicles built no rows; the decode or roadside file matched nothing")
        os.replace(temporary, out_parquet)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        con.close()
    print(f"carrier_vehicles rows={rows:,} make_slots={makes:,} trailer_body_slots={bodies:,} in {time.time() - t0:.1f}s")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--roadside", default="data/export/roadside_units.parquet")
    parser.add_argument("--decode", default="data/export/vin_decode.parquet")
    parser.add_argument("--out", default="data/export/carrier_vehicles.parquet")
    args = parser.parse_args()
    build(args.roadside, args.decode, args.out)


if __name__ == "__main__":
    main()
