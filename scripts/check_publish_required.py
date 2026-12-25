#!/usr/bin/env python3
"""Check that a harvest generation or fallback release has every required file."""
import pathlib
import sys

from verify_publication import REQUIRED_PARQUETS

# Files the FMCSA producer staging steps must leave in data/export before
# fuel/footer steps run. Keep this in one place; the workflow calls this script.
PRODUCER_FILES = tuple(f"{name}.parquet" for name in REQUIRED_PARQUETS) + (
    "meta.json",
    "change-feed-meta.json",
    "inspection_analytics.json",
    "carrier_signals.parquet",
    "snapshot_stats.json",
    "stats/index.json",
)

# A fallback release must also carry the side artifacts staged later, but not
# stats/index.json: that file is extracted from stats-scopes.tar.gz after this
# check.
RELEASE_FILES = tuple(name for name in PRODUCER_FILES if name != "stats/index.json") + (
    "fuel_latest.json",
    "fuel_history.json",
    "footer_stats.json",
    "processed/truck_analytics.json",
    "stats-scopes.tar.gz",
    "generation.json",
    "publication-manifest.json",
)


def main(argv: list[str]) -> int:
    args = list(argv)
    mode = "producer"
    if args and args[0] == "--release":
        mode = "release"
        args.pop(0)
    root = pathlib.Path(args[0] if args else "data/export")
    files = RELEASE_FILES if mode == "release" else PRODUCER_FILES
    missing = [name for name in files if not (root / name).is_file() or (root / name).stat().st_size == 0]
    if missing:
        for name in missing:
            print(f"::error::Required {mode} artifact missing: {name}", file=sys.stderr)
        return 1
    print(f"{mode} artifacts present ({len(files)} files)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
