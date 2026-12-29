#!/usr/bin/env python3
"""Check the deployed app shell and its currently selected immutable data generation."""
import argparse
import ast
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlparse

from verify_publication import REQUIRED_PARQUETS, REQUIRED_JSON
APP_MARKERS = ("/_nuxt/", "<div id=\"__nuxt\"", "<div id=\"app\"")


def fetch(url, headers=None, expected_bytes=None):
    host = urlparse(url).hostname or ""
    # The public file host rejects the library client. Federal catalog calls get the project identity.
    agent = "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)" if host.endswith(("transportation.gov", "dot.gov", "eia.gov")) else "curl/8.5.0"
    def attempt(target):
        request = urllib.request.Request(target, headers={"User-Agent": agent, "Accept-Encoding": "identity", **(headers or {})})
        return urllib.request.urlopen(request, timeout=30)
    try:
        response = attempt(url)
    except urllib.error.HTTPError as error:
        # A freshly uploaded object can sit behind a cached negative response on
        # the public host (observed: 404 with age/cf-cache-status HIT for a
        # manifest that exists). One cache-busting retry tells a stale negative
        # cache apart from a truly absent object.
        if error.code != 404 or "?" in url:
            raise
        response = attempt(url + "?nocache=1")
    with response:
        if (headers or {}).get("Range"):
            body = response.read(5)
        elif expected_bytes is not None:
            # The receipt names the exact byte count, so that is the bound.
            # Read one extra byte to detect a longer body; no arbitrary ceiling.
            body = response.read(expected_bytes + 1)
            if len(body) > expected_bytes:
                raise ValueError(f"{url}: response is longer than the receipt's {expected_bytes} bytes")
        else:
            body = response.read()
        return response.status, response.headers, body


def json_response(url):
    status, headers, body = fetch(url, {"Accept": "application/json"})
    if status != 200:
        raise ValueError(f"{url}: HTTP {status}")
    content_type = headers.get("Content-Type", "").lower()
    if "json" not in content_type:
        raise ValueError(f"{url}: expected JSON Content-Type, received {content_type!r}")
    try:
        return json.loads(body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"{url}: invalid JSON response") from exc


def verify_live_publication(site_url, r2_public_base_url, max_source_lag_hours):
    for name, value in (("SITE_URL", site_url), ("R2_PUBLIC_BASE_URL", r2_public_base_url)):
        parsed = urlparse(value)
        if parsed.scheme != "https" or not parsed.netloc or parsed.query or parsed.fragment:
            raise ValueError(f"{name} must be configured as an HTTPS URL without query/fragment")
    root = r2_public_base_url.rstrip("/")
    if root.endswith("/data") or "/generations/" in root:
        raise ValueError("R2_PUBLIC_BASE_URL must be the configured public root before generations/ and data/")

    status, headers, body = fetch(site_url, {"Accept": "text/html"})
    if status != 200:
        raise ValueError(f"SITE_URL returned HTTP {status}")
    if "html" not in headers.get("Content-Type", "").lower():
        raise ValueError("SITE_URL did not return an HTML Content-Type")
    html = body.decode("utf-8", errors="replace").lower()
    if not any(marker.lower() in html for marker in APP_MARKERS):
        raise ValueError("SITE_URL response lacks expected Nuxt application markers; may be an infrastructure page")

    # Stable app-served selector (copied from the data-latest release by deploy).
    selection = json_response(urljoin(site_url.rstrip("/") + "/", "data/generation.json"))
    if not isinstance(selection, dict):
        raise ValueError("app generation selector is not a JSON object")
    generation = selection.get("generation")
    data_base = selection.get("data_base_url")
    receipt_digest = selection.get("publication_manifest_sha256")
    if not all(isinstance(value, str) and value for value in (generation, data_base, receipt_digest)):
        raise ValueError("app generation.json is missing generation, data_base_url, or publication_manifest_sha256")
    generation_url = urlparse(data_base)
    if generation_url.scheme != "https" or generation_url.netloc != urlparse(root).netloc:
        raise ValueError("app-selected immutable data URL is not on the configured R2 public origin")
    if data_base.rstrip("/") != root + "/generations/" + generation:
        raise ValueError("app generation selector does not point to its named immutable generation")

    base = data_base.rstrip("/") + "/data/"
    immutable_selection = json_response(urljoin(base, "generation.json"))
    if immutable_selection != selection:
        raise ValueError("app selector differs from immutable generation metadata")
    manifest_bytes = fetch(urljoin(base, "publication-manifest.json"))[2]
    if hashlib.sha256(manifest_bytes).hexdigest() != receipt_digest:
        raise ValueError("publication-manifest.json digest does not match app generation selector")
    receipt = json.loads(manifest_bytes)
    if not isinstance(receipt, dict):
        raise ValueError("publication receipt is not a JSON object")
    entries = receipt.get("files")
    if not isinstance(entries, dict):
        raise ValueError("publication manifest has no files map")
    documents = {}
    for required in (*[f"{name}.parquet" for name in REQUIRED_PARQUETS], *REQUIRED_JSON, "stats/index.json"):
        if required not in entries:
            raise ValueError(f"publication receipt lacks {required}")
    for required, entry in entries.items():
        if required.startswith("/") or ".." in required.split("/") or urlparse(required).scheme:
            raise ValueError(f"unsafe publication receipt path: {required}")
        if not isinstance(entry, dict) or not isinstance(entry.get("sha256"), str) or not isinstance(entry.get("bytes"), int):
            raise ValueError(f"invalid publication receipt entry: {required}")
        if required.endswith(".json"):
            raw = fetch(urljoin(base, required), expected_bytes=entry["bytes"])[2]
            if len(raw) != entry["bytes"] or hashlib.sha256(raw).hexdigest() != entry["sha256"]:
                raise ValueError(f"publication receipt hash/size mismatch: {required}")
            documents[required] = json.loads(raw)
            if not isinstance(documents[required], dict):
                raise ValueError(f"publication JSON is not an object: {required}")
        elif entry["bytes"] <= 4:
            raise ValueError(f"invalid published byte count for {required}")
    meta = documents["meta.json"]
    scopes = documents["stats/index.json"].get("scopes", {})
    if not scopes:
        raise ValueError("stats index has no scopes")
    for scope in scopes.values():
        filename = scope.get("file")
        if not isinstance(filename, str) or Path(filename).name != filename:
            raise ValueError("unsafe stats scope basename")
        entry = entries.get("stats/" + filename)
        if not entry or entry != {"sha256": scope.get("sha256"), "bytes": scope.get("bytes")}:
            raise ValueError(f"stats scope receipt mismatch: {filename}")

    # Reuse pipeline source IDs without importing its heavy DuckDB dependencies.
    tree = ast.parse((Path(__file__).resolve().parent.parent / "ingest/pipeline.py").read_text())
    source_ids = next(ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign)
                      and any(isinstance(target, ast.Name) and target.id == "SOURCE_IDS" for target in node.targets))
    now = datetime.now(timezone.utc).timestamp()
    source_checks = {}
    for name, dataset_id in source_ids.items():
        published = meta.get("sources", {}).get(name, {}).get("socrata_rows_updated_at")
        if not isinstance(published, (int, float)) or published <= 0:
            raise ValueError(f"manifest missing source vintage: {name}")
        upstream = json_response(f"https://data.transportation.gov/api/views/{dataset_id}.json")
        current = upstream.get("rowsUpdatedAt") or upstream.get("dataUpdatedAt")
        if not isinstance(current, (int, float)) or current <= 0:
            raise ValueError(f"upstream source vintage missing: {name}")
        source_checks[name] = {"published": published, "upstream": current}
        if current > published and now - current > max_source_lag_hours * 3600:
            raise ValueError(f"source {name} advanced beyond published vintage more than {max_source_lag_hours} hours ago")

    # Compare source observations, not age of unchanged artifact generation.
    from fuel_price import fetch_live_eia_diesel
    live_fuel = fetch_live_eia_diesel()
    fuel = documents["fuel_latest.json"]
    history = documents["fuel_history.json"]
    if fuel.get("observation_date") != history.get("weekly_max_date") or fuel.get("national_average") != history.get("latest_price"):
        raise ValueError("published fuel snapshot/history date or value mismatch")
    upstream_release = datetime.strptime(live_fuel["release_date"], "%B %d, %Y").replace(tzinfo=timezone.utc)
    if (fuel.get("observation_date") != live_fuel["observation_date"] or fuel.get("national_average") != live_fuel["national_average"]) and now - upstream_release.timestamp() > max_source_lag_hours * 3600:
        raise ValueError("published EIA fuel vintage/value is behind upstream beyond configured source lag")

    if meta.get("dataset_version") != meta.get("generated_at", "")[:10]:
        raise ValueError("dataset manifest version and generated_at date disagree")

    parsed_site = urlparse(site_url)
    origin = f"{parsed_site.scheme}://{parsed_site.netloc}"
    for name in REQUIRED_PARQUETS:
        if meta.get("sha256", {}).get(name) != entries[name + '.parquet']['sha256'] or meta.get("bytes", {}).get(name) != entries[name + '.parquet']['bytes']:
            raise ValueError(f"meta and publication receipt disagree for {name}")
        url = urljoin(base, f"{name}.parquet")
        status, range_headers, payload = fetch(url, {"Range": "bytes=0-3", "Origin": origin})
        if status != 206:
            raise ValueError(f"{name}.parquet returned HTTP {status}, expected 206")
        content_range = range_headers.get("Content-Range", "")
        if not re.fullmatch(rf"bytes 0-3/{entries[name + '.parquet']['bytes']}", content_range, re.IGNORECASE):
            raise ValueError(f"{name}.parquet returned invalid Content-Range {content_range!r}")
        if payload != b"PAR1":
            raise ValueError(f"{name}.parquet range payload is not exact PAR1 magic")
        allow_origin = range_headers.get("Access-Control-Allow-Origin", "")
        if allow_origin != "*" and allow_origin != origin:
            raise ValueError(f"{name}.parquet CORS does not allow configured app origin")

    return {
        "site_url": site_url,
        "generation": generation,
        "data_base_url": data_base,
        "dataset_version": meta.get("dataset_version"),
        "generated_at": meta.get("generated_at"),
        "sources": source_checks,
        "parquet_count": len(REQUIRED_PARQUETS),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site-url", default=os.environ.get("SITE_URL"))
    parser.add_argument("--r2-public-base-url", default=os.environ.get("R2_PUBLIC_BASE_URL"))
    parser.add_argument("--max-source-lag-hours", type=float, default=36, help="allow daily ingestion 36 hours after an upstream update")
    args = parser.parse_args()
    if args.max_source_lag_hours <= 0:
        parser.error("max-source-lag-hours must be positive")
    if not args.site_url or not args.r2_public_base_url:
        parser.error("SITE_URL and R2_PUBLIC_BASE_URL must be supplied via flags or environment")
    try:
        print(json.dumps(verify_live_publication(args.site_url, args.r2_public_base_url, args.max_source_lag_hours), indent=2))
    except (OSError, ValueError, KeyError, urllib.error.URLError, json.JSONDecodeError) as exc:
        print(f"publication monitor failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
