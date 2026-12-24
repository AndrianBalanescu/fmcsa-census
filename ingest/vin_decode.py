#!/usr/bin/env python3
"""Decode roadside VINs with NHTSA vPIC and write the undecoded list.

One decode key is VIN positions 1-8 plus position 10 (the year character).
The check digit is skipped. A sample 17-character VIN stands for that key.
Make, model, model year, body, GVWR, engine, and trailer fields come from
NHTSA DecodeVINValuesBatch. A blank NHTSA field stays blank.

Outputs in --output-dir:
  vin_decode.parquet   one row per decode key
  vin_undecoded.json   distinct VINs that are not 17 valid characters, or
                       whose NHTSA row has no make
"""
from __future__ import annotations

import argparse
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

import duckdb

VPIC_BATCH = "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVINValuesBatch/"
USER_AGENT = "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)"
BATCH_SIZE = 50
WORKERS = 3
CHECKPOINT_EVERY = 25
VIN_SQL = "^[A-HJ-NPR-Z0-9]{17}$"
DECODE_FIELDS = (
    "make", "model", "model_year", "trim", "series", "vehicle_type",
    "body_class", "gvwr", "engine_model", "fuel", "drive_type",
    "trailer_type", "trailer_body", "trailer_length", "axles",
    "plant_city", "plant_country", "error_code", "error_text",
)


def pattern_key(vin: str) -> str:
    return vin[:8] + vin[9]


def _sql_path(path: Path) -> str:
    return str(path).replace("'", "''")


def _blank(value) -> str:
    text = "" if value is None else str(value).strip()
    if text.lower() in {"", "not applicable", "null"}:
        return ""
    return text


def _year(value) -> int | None:
    text = _blank(value)
    if not text.isdigit():
        return None
    year = int(text)
    return year if 1980 <= year <= 2039 else None


def fetch_batch(vins: list[str]) -> list[dict]:
    payload = urllib.parse.urlencode({"format": "json", "data": ";".join(vins)}).encode()
    last_error = None
    for attempt in range(1, 6):
        try:
            req = urllib.request.Request(
                VPIC_BATCH,
                data=payload,
                headers={"User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded"},
            )
            with urllib.request.urlopen(req, timeout=90) as resp:
                body = json.load(resp)
            rows = body.get("Results")
            if not isinstance(rows, list):
                raise RuntimeError("NHTSA batch response has no Results list")
            return rows
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ConnectionError, OSError, json.JSONDecodeError, RuntimeError) as error:
            last_error = error
            retryable = True
            if isinstance(error, urllib.error.HTTPError) and error.code not in {408, 409, 425, 429, 500, 502, 503, 504}:
                retryable = False
            if not retryable or attempt >= 5:
                raise
            time.sleep(min(60, 2 ** attempt))
    raise RuntimeError(f"NHTSA batch failed: {last_error}")


def row_from_vpic(sample_vin: str, raw: dict) -> dict:
    make = _blank(raw.get("Make"))
    model = _blank(raw.get("Model"))
    return {
        "pattern": pattern_key(sample_vin),
        "sample_vin": sample_vin,
        "make": make,
        "model": model,
        "model_year": _year(raw.get("ModelYear")),
        "trim": _blank(raw.get("Trim")),
        "series": _blank(raw.get("Series")),
        "vehicle_type": _blank(raw.get("VehicleType")),
        "body_class": _blank(raw.get("BodyClass")),
        "gvwr": _blank(raw.get("GVWR")),
        "engine_model": _blank(raw.get("EngineModel")),
        "fuel": _blank(raw.get("FuelTypePrimary")),
        "drive_type": _blank(raw.get("DriveType")),
        "trailer_type": _blank(raw.get("TrailerType")),
        "trailer_body": _blank(raw.get("TrailerBodyType")),
        "trailer_length": _blank(raw.get("TrailerLength")),
        "axles": _blank(raw.get("Axles")),
        "plant_city": _blank(raw.get("PlantCity")),
        "plant_country": _blank(raw.get("PlantCountry")),
        "error_code": _blank(raw.get("ErrorCode")),
        "error_text": _blank(raw.get("ErrorText")),
        "decoded": bool(make),
        "partial": bool(make) and not model,
    }


def load_cache(path: Path) -> dict[str, dict]:
    if not path.is_file() or path.stat().st_size < 64:
        return {}
    con = duckdb.connect()
    try:
        rows = con.execute(f"SELECT * FROM read_parquet('{_sql_path(path)}')").fetchall()
        cols = [d[0] for d in con.description]
    finally:
        con.close()
    cache = {}
    for row in rows:
        item = dict(zip(cols, row))
        pattern = str(item.get("pattern") or "")
        if pattern:
            cache[pattern] = item
    return cache


def _reader(source: Path, con: duckdb.DuckDBPyConnection) -> tuple[str, str]:
    src = _sql_path(source)
    if source.suffix.lower() == ".csv":
        reader = f"read_csv('{src}', header=true, all_varchar=true)"
        cols = {str(r[0]).lower() for r in con.execute(f"DESCRIBE SELECT * FROM {reader}").fetchall()}
        if "vin" not in cols:
            raise RuntimeError(f"{source} has no vin column")
        vin2_expr = "vin2" if "vin2" in cols else "NULL"
        return reader, vin2_expr
    return f"read_parquet('{src}')", "vin2"


def collect_vins(source: Path) -> tuple[dict[str, dict], dict[str, dict], dict[str, dict]]:
    """Return pattern samples, invalid-length VINs, and invalid-character VINs."""
    con = duckdb.connect()
    reader, vin2_expr = _reader(source, con)
    kept = f"""
        WITH raw AS (
            SELECT upper(trim(CAST(vin AS VARCHAR))) AS vin, 1 AS slot FROM {reader}
            UNION ALL
            SELECT upper(trim(CAST({vin2_expr} AS VARCHAR))), 2 FROM {reader}
        )
        SELECT vin, slot FROM raw WHERE vin IS NOT NULL AND vin <> ''
    """
    pattern_rows = con.execute(f"""
        WITH kept AS ({kept})
        SELECT substr(vin, 1, 8) || substr(vin, 10, 1) AS pattern,
               min(vin) AS sample_vin,
               count(*)::BIGINT AS sightings
        FROM kept
        WHERE regexp_matches(vin, '{VIN_SQL}')
        GROUP BY 1
    """).fetchall()
    invalid_length_rows = con.execute(f"""
        WITH kept AS ({kept})
        SELECT vin, count(*)::BIGINT AS sightings,
               count(*) FILTER (WHERE slot = 1)::BIGINT AS unit1,
               count(*) FILTER (WHERE slot = 2)::BIGINT AS unit2
        FROM kept
        WHERE length(vin) <> 17
        GROUP BY vin
    """).fetchall()
    invalid_char_rows = con.execute(f"""
        WITH kept AS ({kept})
        SELECT vin, count(*)::BIGINT AS sightings,
               count(*) FILTER (WHERE slot = 1)::BIGINT AS unit1,
               count(*) FILTER (WHERE slot = 2)::BIGINT AS unit2
        FROM kept
        WHERE length(vin) = 17 AND NOT regexp_matches(vin, '{VIN_SQL}')
        GROUP BY vin
    """).fetchall()
    con.close()

    patterns = {
        pattern: {"sample_vin": sample_vin, "sightings": int(sightings)}
        for pattern, sample_vin, sightings in pattern_rows
    }
    invalid_length = {
        vin: {"vin": vin, "sightings": int(sightings), "unit1": int(unit1), "unit2": int(unit2)}
        for vin, sightings, unit1, unit2 in invalid_length_rows
    }
    invalid_chars = {
        vin: {"vin": vin, "sightings": int(sightings), "unit1": int(unit1), "unit2": int(unit2)}
        for vin, sightings, unit1, unit2 in invalid_char_rows
    }
    return patterns, invalid_length, invalid_chars


def decode_missing(patterns: dict[str, dict], cache: dict[str, dict], checkpoint) -> dict[str, dict]:
    missing = [patterns[key]["sample_vin"] for key in sorted(patterns) if key not in cache or not cache[key].get("sample_vin")]
    retry = []
    for key, item in cache.items():
        if key in patterns and not item.get("make") and not item.get("error_code") and not item.get("error_text"):
            retry.append(patterns[key]["sample_vin"])
    todo = sorted(set(missing + retry))
    print(f"Decode keys {len(patterns):,}; cached {len(cache):,}; to fetch {len(todo):,}", flush=True)
    if not todo:
        return cache

    batches = [todo[i:i + BATCH_SIZE] for i in range(0, len(todo), BATCH_SIZE)]
    done = 0
    failed_batches = 0

    def run(batch: list[str]) -> list[dict]:
        raw_rows = fetch_batch(batch)
        by_vin = {str(row.get("VIN") or "").strip().upper(): row for row in raw_rows}
        out = []
        for vin in batch:
            raw = by_vin.get(vin) or {}
            out.append(row_from_vpic(vin, raw))
        return out

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = {pool.submit(run, batch): batch for batch in batches}
        for future in as_completed(futures):
            batch = futures[future]
            try:
                for item in future.result():
                    cache[item["pattern"]] = item
            except Exception as error:
                failed_batches += 1
                print(f"  [vin-decode] batch starting {batch[0]} failed: {type(error).__name__}: {error}", flush=True)
            done += 1
            if done % CHECKPOINT_EVERY == 0 or done == len(batches):
                print(f"  [vin-decode] {done}/{len(batches)} batches", flush=True)
                checkpoint(cache)
    if failed_batches:
        print(f"  [vin-decode] {failed_batches} batches failed; those keys stay absent until the next run", flush=True)
    return cache


def write_parquet(path: Path, cache: dict[str, dict], patterns: dict[str, dict]) -> int:
    rows = []
    for key in sorted(patterns):
        item = cache.get(key)
        if not item:
            continue
        rows.append({
            "pattern": key,
            "sample_vin": item.get("sample_vin") or patterns[key]["sample_vin"],
            "sightings": int(patterns[key]["sightings"]),
            **{field: item.get(field) for field in DECODE_FIELDS},
            "decoded": bool(item.get("make")),
            "partial": bool(item.get("make")) and not item.get("model"),
        })
    temporary = path.with_suffix(".parquet.part")
    con = duckdb.connect()
    try:
        con.execute("DROP TABLE IF EXISTS vin_decode")
        con.execute("""
            CREATE TABLE vin_decode (
                pattern VARCHAR, sample_vin VARCHAR, sightings BIGINT,
                make VARCHAR, model VARCHAR, model_year INTEGER, trim VARCHAR, series VARCHAR,
                vehicle_type VARCHAR, body_class VARCHAR, gvwr VARCHAR, engine_model VARCHAR,
                fuel VARCHAR, drive_type VARCHAR, trailer_type VARCHAR, trailer_body VARCHAR,
                trailer_length VARCHAR, axles VARCHAR, plant_city VARCHAR, plant_country VARCHAR,
                error_code VARCHAR, error_text VARCHAR, decoded BOOLEAN, partial BOOLEAN
            )
        """)
        con.executemany(
            "INSERT INTO vin_decode VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(
                r["pattern"], r["sample_vin"], r["sightings"], r["make"], r["model"], r["model_year"],
                r["trim"], r["series"], r["vehicle_type"], r["body_class"], r["gvwr"], r["engine_model"],
                r["fuel"], r["drive_type"], r["trailer_type"], r["trailer_body"], r["trailer_length"],
                r["axles"], r["plant_city"], r["plant_country"], r["error_code"], r["error_text"],
                r["decoded"], r["partial"],
            ) for r in rows],
        )
        con.execute(f"COPY (SELECT * FROM vin_decode ORDER BY pattern) TO '{_sql_path(temporary)}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    finally:
        con.close()
    os.replace(temporary, path)
    return len(rows)


def write_undecoded(path: Path, cache: dict[str, dict], patterns: dict[str, dict],
                    invalid_length: dict[str, dict], invalid_chars: dict[str, dict],
                    source: Path) -> dict:
    undecoded = []
    partial = []
    missing_keys = []
    for key, meta in patterns.items():
        item = cache.get(key)
        if item is None:
            missing_keys.append({
                "vin": meta["sample_vin"], "pattern": key, "sightings": meta["sightings"],
                "reason": "not_decoded",
            })
            continue
        if not item.get("make"):
            undecoded.append({
                "vin": item.get("sample_vin") or meta["sample_vin"],
                "pattern": key,
                "sightings": meta["sightings"],
                "reason": "nhtsa_no_make",
                "error_code": item.get("error_code") or "",
                "error_text": item.get("error_text") or "",
            })
        elif not item.get("model"):
            partial.append({
                "vin": item.get("sample_vin") or meta["sample_vin"],
                "pattern": key,
                "sightings": meta["sightings"],
                "make": item.get("make") or "",
                "model_year": item.get("model_year"),
                "reason": "nhtsa_make_without_model",
                "error_code": item.get("error_code") or "",
                "error_text": item.get("error_text") or "",
            })

    def ranked(rows):
        return sorted(rows, key=lambda row: (-int(row.get("sightings") or 0), row.get("vin") or ""))

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "NHTSA vPIC DecodeVINValuesBatch",
        "roadside_source": str(source),
        "decode_key": "VIN positions 1-8 plus position 10",
        "counts": {
            "decode_keys": len(patterns),
            "decoded_keys": sum(1 for key in patterns if cache.get(key, {}).get("make") and cache.get(key, {}).get("model")),
            "partial_keys": len(partial),
            "undecoded_keys": len(undecoded),
            "not_decoded_keys": len(missing_keys),
            "invalid_length_vins": len(invalid_length),
            "invalid_char_vins": len(invalid_chars),
        },
        "undecoded": ranked(undecoded + missing_keys),
        "partial": ranked(partial),
        "invalid_chars": ranked(list(invalid_chars.values())),
        "invalid_length": ranked(list(invalid_length.values())),
    }
    temporary = path.with_suffix(".json.part")
    temporary.write_text(json.dumps(payload, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    os.replace(temporary, path)
    return payload


def resolve_source(explicit: Path | None) -> Path:
    if explicit:
        if not explicit.is_file():
            raise FileNotFoundError(explicit)
        return explicit
    candidates = [
        Path("data/raw/roadside_units.csv"),
        Path("data/export/roadside_units.parquet"),
    ]
    for path in candidates:
        if path.is_file() and path.stat().st_size > 0:
            return path
    raise FileNotFoundError("roadside_units.csv or roadside_units.parquet is required")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=None)
    parser.add_argument("--output-dir", type=Path, default=Path("data/export"))
    parser.add_argument("--limit-keys", type=int, default=0, help="Decode only the first N keys; 0 means all")
    args = parser.parse_args()
    source = resolve_source(args.source)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    parquet_path = args.output_dir / "vin_decode.parquet"
    undecoded_path = args.output_dir / "vin_undecoded.json"
    print(f"Reading VINs from {source}", flush=True)
    patterns, invalid_length, invalid_chars = collect_vins(source)
    if args.limit_keys and args.limit_keys > 0:
        # Prefer keys that look like manufacturer VINs so a smoke run is not
        # only placeholder strings that sort first.
        ranked = sorted(patterns.items(), key=lambda item: (-item[1]["sightings"], item[0]))
        patterns = dict(ranked[: args.limit_keys])
    cache = load_cache(parquet_path)

    def checkpoint(current: dict[str, dict]) -> None:
        write_parquet(parquet_path, current, patterns)

    cache = decode_missing(patterns, cache, checkpoint)
    written = write_parquet(parquet_path, cache, patterns)
    payload = write_undecoded(undecoded_path, cache, patterns, invalid_length, invalid_chars, source)
    print(
        f"Wrote {written:,} decode rows to {parquet_path}; "
        f"undecoded keys {payload['counts']['undecoded_keys']:,}; "
        f"partial {payload['counts']['partial_keys']:,}; "
        f"invalid length {payload['counts']['invalid_length_vins']:,}; "
        f"invalid chars {payload['counts']['invalid_char_vins']:,}",
        flush=True,
    )


if __name__ == "__main__":
    main()
