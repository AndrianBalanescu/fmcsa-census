#!/usr/bin/env python3
"""Build a strict publication file list and verify a complete dataset generation."""
import hashlib
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

REQUIRED_PARQUETS = (
    "carriers_details", "safety", "changes", "inspections_history",
    "carrier_shippers", "broker_bonds", "vin_plate_index",
)
REQUIRED_JSON = (
    "meta.json", "change-feed-meta.json", "inspection_analytics.json",
    "fuel_latest.json", "fuel_history.json", "footer_stats.json",
    "processed/truck_analytics.json",
)
# Present after market_pulse runs. Absent on a fallback to an older release.
OPTIONAL_JSON = (
    "market_weeks.json", "market_snapshots.json", "violation_codes.json",
    "violation_code_tops.json",
    "snapshot_stats.json", "category_pool.json", "oos_recent.json",
    "vin_undecoded.json",
)
# Written when the source CSV is present. Absent on a generation built before it.
OPTIONAL_PARQUETS = (
    "inactive_contacts",
    "violations",
    "inspection_violations",
    "authority_history",
    "roadside_units",
    "insurance_filings",
    "inactive_census",
    "trailer_seen",
    "carrier_signals",
    "inspection_pulse",
    "oos_orders",
    "vin_decode",
    "carrier_vehicles",
    "carrier_fleet_summary",
)

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def verify_local_manifest(root):
    root = pathlib.Path(root)
    manifest = json.loads((root / "meta.json").read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("meta.json must contain a JSON object")
    version = manifest.get("dataset_version")
    if not isinstance(version, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", version):
        raise ValueError("meta.json dataset_version is not a YYYY-MM-DD date")
    hashes, sizes = manifest.get("sha256"), manifest.get("bytes")
    if not isinstance(hashes, dict) or not isinstance(sizes, dict):
        raise ValueError("meta.json must contain sha256 and bytes objects")
    summary_path = root / "carrier_fleet_summary.parquet"
    if summary_path.is_file() and summary_path.stat().st_size > 0:
        from ingest.build_carrier_vehicles import verify_fleet_summary
        roadside_path = root / "roadside_units.parquet"
        decode_path = root / "vin_decode.parquet"
        try:
            verify_fleet_summary(str(summary_path), str(roadside_path), str(decode_path))
        except (OSError, ValueError, RuntimeError, TypeError) as exc:
            raise ValueError(f"carrier_fleet_summary receipt invalid: {exc}") from exc
    catalog = manifest.get("source_catalog")
    if catalog is not None:
        if not isinstance(catalog, list):
            raise ValueError("meta.json source_catalog must be a list")
        catalog_keys = []
        for entry in catalog:
            if not isinstance(entry, dict):
                raise ValueError("meta.json source_catalog entries must be objects")
            for field in ("key", "id", "name", "use", "mode", "download"):
                if not isinstance(entry.get(field), str) or not entry[field].strip():
                    raise ValueError(f"meta.json source_catalog entry missing {field}")
            if entry["mode"] not in ("whole", "changes"):
                raise ValueError(f"meta.json source_catalog mode is invalid: {entry['mode']}")
            catalog_keys.append(entry["key"])
        if len(set(catalog_keys)) != len(catalog_keys):
            raise ValueError("meta.json source_catalog has duplicate keys")
        sources = manifest.get("sources")
        if isinstance(sources, dict) and sources and set(catalog_keys) != set(sources):
            raise ValueError("meta.json source_catalog keys do not match sources keys")
    files = []
    for name in REQUIRED_PARQUETS:
        path = root / f"{name}.parquet"
        if not path.is_file() or path.stat().st_size == 0:
            raise ValueError(f"required parquet missing or empty: {path}")
        expected_hash = hashes.get(name)
        expected_size = sizes.get(name)
        if not isinstance(expected_hash, str) or len(expected_hash) != 64 or any(char not in "0123456789abcdef" for char in expected_hash):
            raise ValueError(f"manifest sha256 is malformed: {path}")
        if not isinstance(expected_size, int) or isinstance(expected_size, bool) or expected_size < 0:
            raise ValueError(f"manifest byte count is malformed: {path}")
        actual_hash = digest(path)
        if expected_hash != actual_hash:
            raise ValueError(f"manifest sha256 mismatch: {path}")
        if expected_size != path.stat().st_size:
            raise ValueError(f"manifest byte count mismatch: {path}")
        files.append(path)
    for name in REQUIRED_JSON:
        path = root / name
        if not path.is_file() or path.stat().st_size == 0:
            raise ValueError(f"required publication artifact missing or empty: {path}")
        json.loads(path.read_text(encoding="utf-8"))
        files.append(path)
    for name in OPTIONAL_PARQUETS:
        path = root / f"{name}.parquet"
        if path.is_file() and path.stat().st_size > 0:
            files.append(path)
    for name in OPTIONAL_JSON:
        path = root / name
        if path.is_file() and path.stat().st_size > 0:
            json.loads(path.read_text(encoding="utf-8"))
            files.append(path)
    # Every key in meta.json is a dynamic artifact for this generation. Verify
    # each one against its actual top-level file, including companions and any
    # future file not named in the static lists above.
    verified = {str(path.relative_to(root)) for path in files}
    if set(hashes) != set(sizes):
        raise ValueError("manifest sha256 and bytes keys do not match")
    for key, expected_hash in hashes.items():
        if not isinstance(expected_hash, str) or len(expected_hash) != 64 or any(char not in "0123456789abcdef" for char in expected_hash):
            raise ValueError(f"manifest sha256 is malformed for key: {key}")
        expected_size = sizes.get(key)
        if not isinstance(expected_size, int) or isinstance(expected_size, bool) or expected_size < 0:
            raise ValueError(f"manifest byte count is malformed for key: {key}")
        matches = sorted(path for path in root.iterdir() if path.is_file() and path.stem == key)
        if not matches:
            raise ValueError(f"manifest key has no file in publication root: {key}")
        path = matches[0]
        relative = str(path.relative_to(root))
        if expected_size != path.stat().st_size:
            raise ValueError(f"manifest byte count mismatch: {path}")
        if expected_hash != digest(path):
            raise ValueError(f"manifest sha256 mismatch: {path}")
        if relative not in verified:
            files.append(path)
            verified.add(relative)
    stats = root / "stats" / "index.json"
    if not stats.is_file() or stats.stat().st_size == 0:
        raise ValueError(f"required stats index missing: {stats}")
    files.append(stats)
    stats_index = json.loads(stats.read_text(encoding="utf-8"))
    if not isinstance(stats_index, dict):
        raise ValueError("stats index must contain a JSON object")
    scopes = stats_index.get("scopes")
    if not isinstance(scopes, dict) or not scopes:
        raise ValueError("stats index has no valid scopes object")
    for scope_name, entry in scopes.items():
        if not isinstance(scope_name, str) or not isinstance(entry, dict):
            raise ValueError("stats index scope entries must be named objects")
        name = entry.get("file")
        if not isinstance(name, str) or pathlib.Path(name).name != name or name in {"", ".", ".."}:
            raise ValueError("stats index scope file is not a safe basename")
        byte_count, expected_hash = entry.get("bytes"), entry.get("sha256")
        if not isinstance(byte_count, int) or isinstance(byte_count, bool) or byte_count < 0:
            raise ValueError(f"stats scope has invalid byte count: {name}")
        if not isinstance(expected_hash, str) or len(expected_hash) != 64 or any(char not in "0123456789abcdef" for char in expected_hash):
            raise ValueError(f"stats scope has invalid SHA-256: {name}")
        path = stats.parent / name
        if not path.is_file() or byte_count != path.stat().st_size or expected_hash != digest(path):
            raise ValueError(f"stats scope hash/bytes mismatch or missing: {name}")
        files.append(path)
    receipt = {
        "schema": "publication-files-v1",
        "files": {
            str(path.relative_to(root)): {"sha256": digest(path), "bytes": path.stat().st_size}
            for path in sorted(files)
        },
    }
    (root / "publication-manifest.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt

if __name__ == "__main__":
    try:
        verify_local_manifest(sys.argv[1])
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"publication verification failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
    print("complete publication generation verified; publication-manifest.json records every required file hash and byte count")
