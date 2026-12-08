#!/usr/bin/env python3
"""Build a strict publication file list and verify a complete dataset generation."""
import hashlib
import json
import pathlib
import sys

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
OPTIONAL_JSON = ("market_weeks.json", "market_snapshots.json", "violation_codes.json")
# Written when the source CSV is present. Absent on a generation built before it.
OPTIONAL_PARQUETS = (
    "inactive_contacts",
    "violations",
    "authority_history",
    "roadside_units",
    "insurance_filings",
    "inactive_census",
    "trailer_seen",
)

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def verify(root):
    root = pathlib.Path(root)
    manifest = json.loads((root / "meta.json").read_text(encoding="utf-8"))
    hashes, sizes = manifest.get("sha256", {}), manifest.get("bytes", {})
    files = []
    for name in REQUIRED_PARQUETS:
        path = root / f"{name}.parquet"
        if not path.is_file() or path.stat().st_size == 0:
            raise ValueError(f"required parquet missing or empty: {path}")
        actual_hash = digest(path)
        if hashes.get(name) != actual_hash:
            raise ValueError(f"manifest sha256 mismatch: {path}")
        if sizes.get(name) != path.stat().st_size:
            raise ValueError(f"manifest byte count missing or mismatched: {path}")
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
    stats = root / "stats" / "index.json"
    if not stats.is_file() or stats.stat().st_size == 0:
        raise ValueError(f"required stats index missing: {stats}")
    files.append(stats)
    stats_index = json.loads(stats.read_text(encoding="utf-8"))
    scopes = stats_index.get("scopes", {})
    if not scopes:
        raise ValueError("stats index has no scopes")
    for entry in scopes.values():
        name = entry.get("file")
        if not isinstance(name, str) or pathlib.Path(name).name != name:
            raise ValueError("stats index scope file is not a safe basename")
        path = stats.parent / name
        if not path.is_file() or entry.get("bytes") != path.stat().st_size or entry.get("sha256") != digest(path):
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
        verify(sys.argv[1])
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"publication verification failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
    print("complete publication generation verified; publication-manifest.json records every required file hash and byte count")
