#!/usr/bin/env python3
"""Browser↔ingest parity vectors for the file-points arithmetic.

The browser (web/app/composables/useFilePoints.ts, round1) and the harvest
(ingest/build_desk_signals.py:_file_points) must print the same signed gap for
the same 24-month counts. This runs every vector through both the client
functions (via bun) and the ingest SQL expression (via DuckDB) and exits 1 on
any disagreement. No dataset is required.
"""
import json
import pathlib
import subprocess
import sys

import duckdb

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ingest"))
from build_desk_signals import _file_points  # noqa: E402

VECTORS = [
    (1, 0, 0, 10),
    (4, 0, 0, 50),
    (5, 1, 20, 20),
    (7, 2, 28.5714, 20),
    (5, 1, None, 20),
    # Below the floor with no numerator and no rate: the gap must be NULL, not
    # a clean record invented by coalesce(oos, 0). All three implementations agree.
    (2, None, None, 50),
    (0, 0, 0, 10),
    (None, 0, 0, 10),
    (6, 1, 10.16, 10.1),
    (6, 1, 10.3, 10.06),
]
MEANS = [(2, -1), (2, None), (-2, -1.8), (1.9, 2.1)]


def lit(value):
    return "NULL" if value is None else str(value)


def sql_value(con, expr):
    row = con.execute(f"SELECT {expr}").fetchone()
    value = row[0]
    if value is None:
        return None
    return round(float(value), 6)


def main() -> int:
    client = subprocess.run(
        ["bun", "scripts/parity-check.ts"],
        cwd=ROOT / "web",
        capture_output=True,
        text=True,
        check=True,
    )
    got = json.loads(client.stdout)
    con = duckdb.connect()
    failures = []

    for index, (insp, oos, rate, pooled) in enumerate(VECTORS):
        expr = _file_points(lit(oos), lit(insp), lit(rate), lit(pooled))
        server = sql_value(con, expr)
        client_value = got["filePoints"][index]
        client_value = None if client_value is None else round(float(client_value), 6)
        if server != client_value:
            failures.append(f"filePoints {VECTORS[index]}: ingest={server} client={client_value}")

    for index, (vehicle, driver) in enumerate(MEANS):
        v_fp, d_fp = lit(vehicle), lit(driver)
        expr = f"CASE WHEN ({v_fp}) IS NULL OR ({d_fp}) IS NULL THEN NULL ELSE round((({v_fp}) + ({d_fp})) / 2, 1) END"
        server = sql_value(con, expr)
        client_value = got["mean"][index]
        client_value = None if client_value is None else round(float(client_value), 6)
        if server != client_value:
            failures.append(f"mean {MEANS[index]}: ingest={server} client={client_value}")

    if failures:
        print("\n".join(failures))
        return 1
    print(f"parity ok: {len(VECTORS)} file-point vectors, {len(MEANS)} mean vectors")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
