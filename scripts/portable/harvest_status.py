#!/usr/bin/env python3
"""scripts/portable/harvest_status.py — write the mutable harvest heartbeat.

Every VM timer tick (changed or not) updates data/harvest-status.json: the last
metadata check, the outcome, the stage, the FMCSA source stamps the timer saw,
and the last published generation. It is a mutable pointer at the R2 root
beside data/generation.json, not part of any generation receipt or manifest.
An upload failure is reported on stderr and never fails the harvest.
"""
import argparse
import datetime
import json
import os
import pathlib
import sys

SCHEMA = "harvest-status-v1"
OUTCOMES = ("no_change", "deferred", "published", "unchanged", "harvested", "failed")


def utc_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_sources(path: str) -> dict:
    doc = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    sources = doc.get("sources", doc) if isinstance(doc, dict) else {}
    out: dict[str, int] = {}
    if not isinstance(sources, dict):
        return out
    for key, value in sources.items():
        if not isinstance(key, str):
            continue
        if isinstance(value, dict):
            value = value.get("socrata_rows_updated_at")
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            out[key] = int(value)
    return out


def write_atomic(path: pathlib.Path, text: str) -> None:
    part = path.with_suffix(path.suffix + ".part")
    part.write_text(text, encoding="utf-8")
    os.replace(part, path)


def upload_status(text: str) -> None:
    needed = ("CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY", "R2_BUCKET")
    missing = [name for name in needed if not os.environ.get(name)]
    if missing:
        print("harvest status upload skipped: missing " + ", ".join(missing), file=sys.stderr)
        return
    try:
        import boto3
        from botocore.config import Config
        s3 = boto3.client(
            "s3",
            endpoint_url="https://" + os.environ["CLOUDFLARE_ACCOUNT_ID"] + ".r2.cloudflarestorage.com",
            region_name="auto",
            aws_access_key_id=os.environ["CLOUDFLARE_R2_ACCESS_KEY_ID"],
            aws_secret_access_key=os.environ["CLOUDFLARE_R2_SECRET_ACCESS_KEY"],
            aws_session_token=os.environ.get("CLOUDFLARE_R2_SESSION_TOKEN") or None,
            config=Config(connect_timeout=15, read_timeout=60, retries={"max_attempts": 2}),
        )
        s3.put_object(
            Bucket=os.environ["R2_BUCKET"],
            Key="data/harvest-status.json",
            Body=text.encode("utf-8"),
            ContentType="application/json",
            CacheControl="no-cache",
        )
    except Exception as exc:  # noqa: BLE001 - the heartbeat must never fail the harvest
        print(f"harvest status upload failed: {type(exc).__name__}: {exc}", file=sys.stderr)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-dir", required=True)
    parser.add_argument("--mode", required=True)
    parser.add_argument("--outcome", required=True, choices=OUTCOMES)
    parser.add_argument("--stage", default="")
    parser.add_argument("--exit-code", type=int, default=0)
    parser.add_argument("--line", type=int)
    parser.add_argument("--reason", default="")
    parser.add_argument("--sources-file")
    parser.add_argument("--changed-sources")
    parser.add_argument("--upload", action="store_true")
    args = parser.parse_args()

    state_root = pathlib.Path(args.state_dir)
    published_dir = state_root / "portable-published"
    export_dir = state_root / "export"
    published_dir.mkdir(parents=True, exist_ok=True)
    export_dir.mkdir(parents=True, exist_ok=True)
    state_path = published_dir / "harvest-status.json"
    out_path = export_dir / "harvest-status.json"

    previous: dict = {}
    if state_path.is_file():
        try:
            loaded = json.loads(state_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                previous = loaded
        except (OSError, json.JSONDecodeError):
            previous = {}

    now = utc_now()
    prior_sources = previous.get("sources_seen")
    prior_sources = prior_sources if isinstance(prior_sources, dict) else {}
    sources = prior_sources
    if args.sources_file and pathlib.Path(args.sources_file).is_file():
        read = load_sources(args.sources_file)
        if read:
            sources = read

    if args.changed_sources is not None:
        changed = [part.strip() for part in args.changed_sources.split(",") if part.strip()]
    elif prior_sources:
        changed = sorted(key for key in set(prior_sources) | set(sources) if prior_sources.get(key) != sources.get(key))
    else:
        changed = []

    generation = os.environ.get("GENERATION") or ""
    doc = {
        "schema": SCHEMA,
        "updated_at": now,
        "last_check_at": now,
        "mode": args.mode,
        "outcome": args.outcome,
        "stage": args.stage or previous.get("stage") or None,
        "exit_code": args.exit_code,
        "changed_sources": changed,
        "sources_seen": sources,
        "last_published": previous.get("last_published"),
        "last_success_at": previous.get("last_success_at"),
        "last_failure": previous.get("last_failure"),
    }
    if args.outcome == "failed":
        doc["last_failure"] = {
            "at": now,
            "mode": args.mode,
            "stage": args.stage or previous.get("stage") or None,
            "exit_code": args.exit_code,
            "line": args.line,
        }
        if args.reason:
            doc["failure_reason"] = args.reason
    else:
        doc["last_success_at"] = now
        if args.outcome == "published" and generation:
            doc["last_published"] = {"generation": generation, "published_at": now}

    text = json.dumps(doc, indent=2) + "\n"
    write_atomic(state_path, text)
    write_atomic(out_path, text)
    if args.upload:
        upload_status(text)
    print(f"harvest status {args.outcome} written ({now})")


if __name__ == "__main__":
    main()
