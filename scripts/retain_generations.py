#!/usr/bin/env python3
"""List or remove old R2 generation objects, protecting recovery selections.

Dry-run by default. Credentials and the bucket must be explicitly configured;
no endpoint or bucket is inferred. Requires boto3. The R2 S3 ETag is checked
against the authenticated publication receipt before deletion.
"""
import argparse
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import PurePosixPath

try:
    import boto3
except ImportError:
    boto3 = None

SAFE_GENERATION = re.compile(r"[A-Za-z0-9_-]+")


def load_selection(s3, bucket, key):
    raw = s3.get_object(Bucket=bucket, Key=key)["Body"].read()
    document = json.loads(raw)
    if not isinstance(document, dict):
        raise ValueError(f"{key} is not a generation selector")
    generation = document.get("generation")
    if not isinstance(generation, str) or not SAFE_GENERATION.fullmatch(generation):
        raise ValueError(f"{key} has an unsafe generation id")
    return generation, raw


def authenticated_generation(s3, bucket, generation):
    prefix = f"generations/{generation}/data/"
    _, raw = load_selection(s3, bucket, prefix + "generation.json")
    selection = json.loads(raw)
    if selection.get("generation") != generation:
        raise ValueError(f"generation selector mismatch: {generation}")
    receipt_raw = s3.get_object(Bucket=bucket, Key=prefix + "publication-manifest.json")["Body"].read()
    if hashlib.sha256(receipt_raw).hexdigest() != selection.get("publication_manifest_sha256"):
        raise ValueError(f"publication receipt digest mismatch: {generation}")
    receipt = json.loads(receipt_raw)
    entries = receipt.get("files")
    if not isinstance(entries, dict) or not entries:
        raise ValueError(f"empty or invalid publication receipt: {generation}")
    keys = {prefix + name for name in entries} | {prefix + "generation.json", prefix + "publication-manifest.json"}
    for name, entry in entries.items():
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or str(path) != name:
            raise ValueError(f"unsafe publication path: {name!r}")
        if not isinstance(entry.get("bytes"), int) or isinstance(entry["bytes"], bool) or entry["bytes"] < 0:
            raise ValueError(f"invalid receipt byte count: {name}")
        if not isinstance(entry.get("sha256"), str) or not re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]):
            raise ValueError(f"invalid receipt SHA-256: {name}")
        head = s3.head_object(Bucket=bucket, Key=prefix + name)
        if head.get("ContentLength") != entry["bytes"] or head.get("ETag", "").strip('"') != entry["sha256"]:
            raise ValueError(f"R2 metadata does not authenticate receipt: {generation}/{name}")
    return keys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="delete listed objects; default only prints the plan")
    parser.add_argument("--bucket", default=os.environ.get("R2_BUCKET"))
    parser.add_argument("--keep", type=int, default=14, help="minimum newest generations to retain (default: 14)")
    parser.add_argument("--older-than-days", type=int, default=30, help="only consider objects older than this age (default: 30)")
    parser.add_argument("--protect-generation", action="append", default=[], help="generation id to retain; repeatable")
    parser.add_argument("--rollback-generation", default=os.environ.get("R2_ROLLBACK_GENERATION"), help="known rollback generation; also set R2_ROLLBACK_GENERATION for scheduled use")
    parser.add_argument("--protect-pointer-key", default="data/generation.json", help="live generation selector key")
    args = parser.parse_args()
    if not args.bucket or args.keep < 1 or args.older_than_days < 0:
        parser.error("R2_BUCKET/--bucket is required; keep must be positive and age nonnegative")
    if args.protect_pointer_key.startswith("/") or ".." in PurePosixPath(args.protect_pointer_key).parts:
        parser.error("unsafe live pointer key")
    for generation in [*args.protect_generation, args.rollback_generation]:
        if generation and not SAFE_GENERATION.fullmatch(generation):
            parser.error(f"unsafe protected generation: {generation!r}")
    if boto3 is None:
        print("boto3 is required to run retain_generations.py against R2 S3 API (pip install boto3)", file=sys.stderr)
        return 1
    endpoint = os.environ.get("R2_ENDPOINT_URL")
    if not endpoint and os.environ.get("CLOUDFLARE_ACCOUNT_ID"):
        endpoint = "https://" + os.environ["CLOUDFLARE_ACCOUNT_ID"] + ".r2.cloudflarestorage.com"
    if not endpoint:
        parser.error("set R2_ENDPOINT_URL or CLOUDFLARE_ACCOUNT_ID")
    s3 = boto3.client("s3", endpoint_url=endpoint, region_name="auto")
    live, _ = load_selection(s3, args.bucket, args.protect_pointer_key)
    protected = {live, *args.protect_generation}
    if args.rollback_generation:
        protected.add(args.rollback_generation)
    pages = s3.get_paginator("list_objects_v2").paginate(Bucket=args.bucket, Prefix="generations/")
    generations = {}
    for page in pages:
        for obj in page.get("Contents", []):
            parts = PurePosixPath(obj["Key"]).parts
            if len(parts) < 4 or parts[0] != "generations" or parts[2] != "data" or not SAFE_GENERATION.fullmatch(parts[1]):
                raise ValueError(f"unexpected object under generations/: {obj['Key']}")
            generations.setdefault(parts[1], []).append(obj)
    # A previous verified generation is the built-in rollback even without an
    # explicit pin. Only complete, receipt-authenticated candidates are eligible.
    ordered = sorted(generations, reverse=True)
    previous = next((generation for generation in ordered if generation != live), None)
    if previous:
        try:
            authenticated_generation(s3, args.bucket, previous)
            protected.add(previous)
        except Exception as exc:
            print(f"Previous generation {previous} is not receipt-authenticated; it is not selected as rollback: {exc}", file=sys.stderr)
    for generation in sorted(protected):
        if generation not in generations:
            raise ValueError(f"protected generation has no objects: {generation}")
    candidates = []
    cutoff = datetime.now(timezone.utc) - timedelta(days=args.older_than_days)
    for generation in ordered[args.keep:]:
        if generation in protected:
            continue
        objects = generations[generation]
        if any(obj["LastModified"] > cutoff for obj in objects):
            continue
        expected = authenticated_generation(s3, args.bucket, generation)
        actual = {obj["Key"] for obj in objects}
        if actual != expected:
            print(f"SKIP {generation}: authenticated receipt does not match exact object set ({len(actual)} objects, {len(expected)} expected)")
            continue
        candidates.append((generation, objects))
    for generation, objects in candidates:
        print(f"{'DELETE' if args.apply else 'DRY-RUN'} {generation}: {len(objects)} objects, {sum(obj['Size'] for obj in objects)} bytes")
        if args.apply:
            for obj in objects:
                # Re-check pointer immediately before each destructive batch.
                current, _ = load_selection(s3, args.bucket, args.protect_pointer_key)
                if current != live:
                    raise RuntimeError("live generation changed during retention; stopping")
            s3.delete_objects(Bucket=args.bucket, Delete={"Objects": [{"Key": obj["Key"]} for obj in objects], "Quiet": True})
    print(json.dumps({"mode": "apply" if args.apply else "dry-run", "protected": sorted(protected), "delete_candidates": [g for g, _ in candidates], "objects": sum(len(o) for _, o in candidates)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
