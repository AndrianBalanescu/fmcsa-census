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
import datetime
import hashlib
import json
import os
import sys
import time

import duckdb

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _sql_string(value: str) -> str:
    return value.replace("'", "''")


SUMMARY_RECEIPT_COLUMNS = ("roadside_sha256", "roadside_bytes", "decode_sha256", "decode_bytes")


def _file_digest(path: str) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def _input_receipt(roadside: str, decode: str) -> tuple[str, int, str, int]:
    roadside_sha256, roadside_bytes = _file_digest(roadside)
    decode_sha256, decode_bytes = _file_digest(decode)
    return roadside_sha256, roadside_bytes, decode_sha256, decode_bytes


def _fleet_cutoff(roadside: str, meta: str | None) -> int:
    path = meta or os.path.join(os.path.dirname(roadside), 'meta.json')
    with open(path, encoding='utf-8') as stream:
        snapshot = json.load(stream)
    version = snapshot.get('dataset_version') if isinstance(snapshot, dict) else None
    if not isinstance(version, str) or datetime.date.fromisoformat(version).isoformat() != version:
        raise ValueError(f'{path}: expected dataset_version in YYYY-MM-DD format')
    return (int(version[:4]) - 2) * 10000 + 101


def verify_fleet_summary(summary: str, roadside: str, decode: str, meta: str | None = None) -> None:
    """Require one matching snapshot cutoff and source receipt across all rows."""
    if not os.path.isfile(summary) or os.path.getsize(summary) == 0:
        raise ValueError("fleet summary is missing or empty")
    for label, path in (("roadside parquet", roadside), ("VIN decode parquet", decode)):
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            raise ValueError(f"{label} missing: {path}")
    con = duckdb.connect()
    try:
        columns = {row[0] for row in con.execute(
            f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(summary)}')"
        ).fetchall()}
        missing = [name for name in (*SUMMARY_RECEIPT_COLUMNS, 'cutoff') if name not in columns]
        if missing:
            raise ValueError(f"fleet summary has no source receipt: {', '.join(missing)}")
        rows = con.execute(f"""
            SELECT DISTINCT roadside_sha256, roadside_bytes, decode_sha256, decode_bytes, cutoff
            FROM read_parquet('{_sql_string(summary)}')
        """).fetchall()
    finally:
        con.close()
    if len(rows) != 1:
        raise ValueError("fleet summary rows do not carry one complete source receipt")
    if rows[0][4] != _fleet_cutoff(roadside, meta):
        raise ValueError('fleet summary cutoff does not match dataset_version')
    if rows[0][:4] != _input_receipt(roadside, decode):
        raise ValueError("fleet summary receipt does not match its roadside and decode inputs")


def build_fleet_summary(roadside: str, decode: str, output: str, cutoff: int) -> None:
    """Aggregate the same capped power-unit observations used by the browser."""
    max_rows = 25000
    temporary = output + '.part'
    roadside_sha256, roadside_bytes, decode_sha256, decode_bytes = _input_receipt(roadside, decode)
    road, dec, part = map(_sql_string, (roadside, decode, temporary))
    con = duckdb.connect()
    try:
        columns = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{road}')").fetchall()}
        has_roadside_types = {'unit_type_desc', 'unit_type_desc2'} <= columns
        type1 = "trim(coalesce(unit_type_desc, ''))" if 'unit_type_desc' in columns else "''"
        type2 = "trim(coalesce(unit_type_desc2, ''))" if 'unit_type_desc2' in columns else "''"
        order_state = "report_state" if 'report_state' in columns else "''"
        order_report = "report_number" if 'report_number' in columns else "''"
        con.execute(f"""
        COPY (
          WITH ranked AS (
            SELECT dot, ymd, upper(trim(coalesce(vin, ''))) vin, upper(trim(coalesce(vin2, ''))) vin2,
                   {type1} roadside_type, {type2} roadside_type2,
                   upper(trim(coalesce(unit_make, ''))) recorded,
                   row_number() OVER (PARTITION BY dot ORDER BY ymd DESC, {order_state}, {order_report}, vin, vin2) seq
            FROM read_parquet('{road}') WHERE dot > 0 AND ymd >= {cutoff}
          ), selected AS (SELECT * FROM ranked WHERE seq <= {max_rows}), decoded AS (
            SELECT s.*, trim(coalesce(d.make, '')) decoded_make,
              trim(coalesce(d.model, '')) decoded_model,
              coalesce(nullif(trim(coalesce(d.engine_model, '')), ''),
                       nullif(trim(coalesce(d.trailer_body, '')), ''),
                       nullif(trim(coalesce(d.trailer_type, '')), ''), '') extra,
              try_cast(d.model_year AS INTEGER) model_year,
              trim(coalesce(d.vehicle_type, '')) vehicle_type, trim(coalesce(d.body_class, '')) body_class,
              trim(coalesce(d2.vehicle_type, '')) vehicle_type2, trim(coalesce(d2.body_class, '')) body_class2
            FROM selected s LEFT JOIN read_parquet('{dec}') d
              ON length(s.vin) = 17 AND d.pattern = substr(s.vin, 1, 8) || substr(s.vin, 10, 1)
            LEFT JOIN read_parquet('{dec}') d2
              ON length(s.vin2) = 17 AND d2.pattern = substr(s.vin2, 1, 8) || substr(s.vin2, 10, 1)
            WHERE seq <= {max_rows}
          ), labeled AS (
            SELECT *, CASE WHEN decoded_make <> '' THEN decoded_make
              WHEN recorded IN ('FRHT','FREIGHTLIN','FREIG','FRTL','FRTV') THEN 'Freightliner'
              WHEN recorded IN ('KW','KENWORTH','KENWORTH M') THEN 'Kenworth'
              WHEN recorded IN ('PTRB','PETERBILT','PETER') THEN 'Peterbilt'
              WHEN recorded IN ('VOLVO','VOLV','VOLK') THEN 'Volvo'
              WHEN recorded IN ('INTERNATIO','INTL','ITNL','INTE','NAVISTAR') THEN 'International'
              WHEN recorded IN ('MACK','MCK') THEN 'Mack'
              WHEN recorded IN ('WESTERN ST','WSTR','WST','WEST') THEN 'Western Star'
              WHEN recorded = 'FORD' THEN 'Ford'
              WHEN recorded IN ('DODGE','RAM','DODG') THEN 'Dodge / Ram'
              ELSE upper(substr(recorded, 1, 1)) || lower(substr(recorded, 2)) END make,
              CASE WHEN decoded_make = '' THEN ''
                   WHEN decoded_model <> '' AND extra <> '' THEN decoded_model || ' · ' || extra
                   ELSE decoded_model || extra END model,
              CASE WHEN decoded_make <> '' AND model_year BETWEEN 1980 AND 2039 THEN model_year END AS vehicle_year
            FROM decoded
          ), totals AS (
            SELECT dot, count(*) total, count(DISTINCT vin) FILTER (WHERE length(vin) = 17) distinct_vins
            FROM labeled GROUP BY dot
          ), makes AS (
            SELECT dot, make, count(*) count,
              count(DISTINCT CASE WHEN length(vin) = 17 THEN vin END) vins,
              min(seq) first_seen
            FROM labeled GROUP BY dot, make
          ), models AS (
            SELECT dot, make, model, count(*) count,
              count(DISTINCT CASE WHEN length(vin) = 17 THEN vin END) vins,
              min(seq) first_seen
            FROM labeled GROUP BY dot, make, model
          ), years AS (
            SELECT dot, vehicle_year, count(*) count FROM labeled WHERE vehicle_year IS NOT NULL GROUP BY dot, vehicle_year
          ), type_sightings AS (
            SELECT dot, 'roadside' kind, roadside_type label, vin FROM labeled UNION ALL
            SELECT dot, 'roadside', roadside_type2, vin2 FROM labeled UNION ALL
            SELECT dot, 'vehicle', vehicle_type, vin FROM labeled UNION ALL
            SELECT dot, 'vehicle', vehicle_type2, vin2 FROM labeled UNION ALL
            SELECT dot, 'body', body_class, vin FROM labeled UNION ALL
            SELECT dot, 'body', body_class2, vin2 FROM labeled
          ), type_counts AS (
            SELECT dot, kind, label, count(*) count,
              count(DISTINCT CASE WHEN length(vin) = 17 THEN vin END) vins
            FROM type_sightings WHERE label <> '' GROUP BY dot, kind, label
          )
          SELECT t.dot, {cutoff} cutoff, t.total, t.distinct_vins,
            '{roadside_sha256}' roadside_sha256, {roadside_bytes} roadside_bytes,
            '{decode_sha256}' decode_sha256, {decode_bytes} decode_bytes,
            (SELECT to_json(list(struct_pack(make := m.make, count := m.count, vins := m.vins) ORDER BY m.first_seen)) FROM makes m WHERE m.dot=t.dot) makes,
            (SELECT to_json(list(struct_pack(make := m.make, model := m.model, count := m.count, vins := m.vins) ORDER BY m.first_seen)) FROM models m WHERE m.dot=t.dot) models,
            coalesce((SELECT to_json(list(struct_pack(year := y.vehicle_year, count := y.count) ORDER BY y.vehicle_year DESC)) FROM years y WHERE y.dot=t.dot), '[]') AS "years",
            CASE WHEN {str(has_roadside_types).lower()} THEN coalesce((SELECT to_json(list(struct_pack(label := c.label, count := c.count, vins := c.vins) ORDER BY c.vins DESC, c.count DESC, c.label)) FROM type_counts c WHERE c.dot=t.dot AND c.kind='roadside'), '[]') ELSE NULL END roadside_types,
            coalesce((SELECT to_json(list(struct_pack(label := c.label, count := c.count, vins := c.vins) ORDER BY c.vins DESC, c.count DESC, c.label)) FROM type_counts c WHERE c.dot=t.dot AND c.kind='vehicle'), '[]') decoded_vehicle_types,
            coalesce((SELECT to_json(list(struct_pack(label := c.label, count := c.count, vins := c.vins) ORDER BY c.vins DESC, c.count DESC, c.label)) FROM type_counts c WHERE c.dot=t.dot AND c.kind='body'), '[]') decoded_body_classes
          FROM totals t ORDER BY t.dot
        ) TO '{part}' (FORMAT PARQUET, COMPRESSION ZSTD)
        """)
        rows = con.execute(f"SELECT count(*) FROM read_parquet('{part}')").fetchone()[0]
        if _input_receipt(roadside, decode) != (roadside_sha256, roadside_bytes, decode_sha256, decode_bytes):
            raise RuntimeError("fleet summary inputs changed while the summary was being built")
        if rows == 0:
            raise RuntimeError(f'fleet summary built no rows for cutoff {cutoff}')
        os.replace(temporary, output)
        print(f'carrier_fleet_summary rows={rows:,} cutoff={cutoff}')
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        con.close()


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
    parser.add_argument("--summary-out", default=None)
    parser.add_argument("--meta", help="Snapshot meta.json (default: beside roadside parquet)")
    parser.add_argument("--verify-summary", action="store_true")
    args = parser.parse_args()
    summary_out = args.summary_out or os.path.join(os.path.dirname(args.out), 'carrier_fleet_summary.parquet')
    if args.verify_summary:
        verify_fleet_summary(summary_out, args.roadside, args.decode, args.meta)
        return
    cutoff = _fleet_cutoff(args.roadside, args.meta)
    build(args.roadside, args.decode, args.out)
    build_fleet_summary(args.roadside, args.decode, summary_out, cutoff)


if __name__ == "__main__":
    main()
