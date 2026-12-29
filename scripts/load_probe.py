#!/usr/bin/env python3
"""Measure a live query_api.py under concurrent desk searches.

Sends the same mixed workload a visitor desk issues (exact key, prefix text,
state-predicate search, a preset, a filepoints sort, and a board step) at a
set concurrency, and reports latency percentiles, HTTP status counts, and the
server's own /api/load snapshot before and after. No requests are invented:
each URL is a desk query string the web app also writes.

  python3 scripts/load_probe.py --base http://127.0.0.1:18788 --concurrency 8 16 32
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

WORKLOAD = [
    "q=53467&limit=25",
    "q=TRUCK&st.in=TX&limit=25",
    "st.in=TX&power_units.gte=10&q=TRUCK&limit=25",
    "preset=unrated&q=TRUCK&limit=25",
    "q=TRUCK&sort=filepoints&order=desc&limit=25",
    "f=1&run=clean&runv=5&q=TRUCK&limit=25",
    "q=MC%20653914&limit=25",
    "q=WERNER&limit=25",
]


def percentile(values: list[float], p: float) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(p * len(ordered)) - 1)]


def one(base: str, path: str, timeout: float) -> tuple[int, float, int]:
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(f"{base}/api/search?{path}", timeout=timeout) as res:
            payload = res.read()
            return res.status, (time.perf_counter() - started) * 1000, len(payload)
    except urllib.error.HTTPError as err:
        err.read()
        return err.code, (time.perf_counter() - started) * 1000, 0
    except Exception:
        return 0, (time.perf_counter() - started) * 1000, 0


def load_snapshot(base: str) -> dict | None:
    try:
        with urllib.request.urlopen(f"{base}/api/load", timeout=5) as res:
            return json.loads(res.read())
    except Exception:
        return None


def run_round(base: str, concurrency: int, requests: int, timeout: float) -> dict:
    paths = [WORKLOAD[i % len(WORKLOAD)] for i in range(requests)]
    before = load_snapshot(base)
    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        results = list(pool.map(lambda p: one(base, p, timeout), paths))
    elapsed = (time.perf_counter() - started) * 1000
    statuses: dict[str, int] = {}
    for status, _ms, _size in results:
        statuses[str(status)] = statuses.get(str(status), 0) + 1
    latencies = [ms for _status, ms, _size in results]
    ok = [ms for status, ms, _size in results if status == 200]
    return {
        "concurrency": concurrency,
        "requests": requests,
        "wall_ms": round(elapsed, 1),
        "throughput_per_s": round(requests / (elapsed / 1000), 2),
        "statuses": statuses,
        "p50_ms": round(percentile(latencies, 0.50), 1),
        "p95_ms": round(percentile(latencies, 0.95), 1),
        "p99_ms": round(percentile(latencies, 0.99), 1),
        "ok_mean_ms": round(statistics.fmean(ok), 1) if ok else None,
        "load_before": before,
        "load_after": load_snapshot(base),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:18788")
    parser.add_argument("--concurrency", type=int, nargs="+", default=[1, 4, 8, 16])
    parser.add_argument("--requests", type=int, default=0,
                        help="requests per round (default: concurrency * 4)")
    parser.add_argument("--timeout", type=float, default=180)
    args = parser.parse_args()
    base = args.base.rstrip("/")
    for concurrency in args.concurrency:
        requests = args.requests or concurrency * 4
        report = run_round(base, concurrency, requests, args.timeout)
        print(json.dumps(report), flush=True)


if __name__ == "__main__":
    main()
