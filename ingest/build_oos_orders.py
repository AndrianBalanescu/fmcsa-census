"""Publish the OOS order file and the recent order/rescind lists.

p2mt-9ige is a dated bulk snapshot. The browser does not query SODA live.
`oos_orders.parquet` keeps every kept source row, sorted by USDOT, so a later
card can range-read one carrier. `oos_recent.json` is the tiny /stats bite:
daily counts for 30 UTC days, the named rows for the last 7 UTC days, and the
rescind pace for orders that have had time to be observed.

STATUS on this file is the USDOT registration letter, not the order state.
Order state is RESCIND_DATE. Shifted rows are excluded with the same predicate
as `oos_selection`. Ancient years such as 0019 stay as written.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone

try:
    from ingest.oos_selection import (
        DOT_NUM,
        PARSED_OOS_DATE,
        PARSED_RESCIND_DATE,
        _read_csv,
        _sql_string,
        shifted_predicate,
    )
except ImportError:
    from oos_selection import (
        DOT_NUM,
        PARSED_OOS_DATE,
        PARSED_RESCIND_DATE,
        _read_csv,
        _sql_string,
        shifted_predicate,
    )

LIST_DAYS = 7
COUNT_DAYS = 30
PACE_DAYS = (7, 30, 90, 365)


def _copy_orders(con, query, path):
    temporary = path + ".part"
    previous_threads = con.execute("SELECT current_setting('threads')").fetchone()[0]
    try:
        con.execute("SET threads TO 1")
        con.execute(
            f"COPY ({query}) TO '{_sql_string(temporary)}' "
            "(FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 32768)"
        )
        rows = con.execute(
            f"SELECT count(*) FROM read_parquet('{_sql_string(temporary)}')"
        ).fetchone()[0]
        os.replace(temporary, path)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        con.execute(f"SET threads TO {int(previous_threads)}")
    return rows


def _rescind_pace(con, parquet_sql, as_of):
    """Share of order rows rescinded, and days from order date to rescind date.

    A horizon only counts orders whose OOS_DATE is at least that many days
    before `as_of`, so a fresh order is not treated as a failed rescind.
    Duration uses rows whose rescind date is on or after the order date.
    """
    as_of_sql = as_of.isoformat()
    kept, in_effect, rescinded, before_order = con.execute(
        f"""
        SELECT
            count(*)::BIGINT,
            count(*) FILTER (
                WHERE rescind_date IS NULL OR rescind_on > DATE '{as_of_sql}'
            )::BIGINT,
            count(*) FILTER (
                WHERE rescind_date IS NOT NULL
                  AND rescind_on IS NOT NULL
                  AND rescind_on <= DATE '{as_of_sql}'
            )::BIGINT,
            count(*) FILTER (
                WHERE oos_on IS NOT NULL
                  AND rescind_on IS NOT NULL
                  AND rescind_on < oos_on
            )::BIGINT
        FROM {parquet_sql}
        """
    ).fetchone()
    duration_n, p25, median, p75, p90 = con.execute(
        f"""
        SELECT
            count(*)::BIGINT,
            quantile_cont(date_diff('day', oos_on, rescind_on), 0.25),
            median(date_diff('day', oos_on, rescind_on)),
            quantile_cont(date_diff('day', oos_on, rescind_on), 0.75),
            quantile_cont(date_diff('day', oos_on, rescind_on), 0.90)
        FROM {parquet_sql}
        WHERE oos_on IS NOT NULL
          AND rescind_on IS NOT NULL
          AND rescind_on <= DATE '{as_of_sql}'
          AND rescind_on >= oos_on
        """
    ).fetchone()
    horizons = []
    for days in PACE_DAYS:
        eligible, within, still_open = con.execute(
            f"""
            SELECT
                count(*)::BIGINT,
                count(*) FILTER (
                    WHERE rescind_on IS NOT NULL
                      AND rescind_on <= DATE '{as_of_sql}'
                      AND rescind_on >= oos_on
                      AND date_diff('day', oos_on, rescind_on) <= {int(days)}
                )::BIGINT,
                count(*) FILTER (
                    WHERE rescind_date IS NULL OR rescind_on > DATE '{as_of_sql}'
                )::BIGINT
            FROM {parquet_sql}
            WHERE oos_on IS NOT NULL
              AND oos_on <= DATE '{as_of_sql}' - INTERVAL {int(days)} DAY
            """
        ).fetchone()
        horizons.append({
            "days": int(days),
            "eligible": int(eligible),
            "rescinded_within": int(within),
            "still_open": int(still_open),
        })
    return {
        "as_of": as_of_sql,
        "kept_rows": int(kept),
        "in_effect": int(in_effect),
        "rescinded": int(rescinded),
        "rescind_before_order": int(before_order),
        "duration_rows": int(duration_n),
        "duration_days": {
            "p25": None if p25 is None else round(float(p25), 1),
            "median": None if median is None else round(float(median), 1),
            "p75": None if p75 is None else round(float(p75), 1),
            "p90": None if p90 is None else round(float(p90), 1),
        },
        "horizons": horizons,
    }


def _row(record):
    return {
        "dot": int(record[0]),
        "name": record[1],
        "dba": record[2],
        "oos_date": record[3],
        "oos_on": record[4],
        "reason": record[5],
        "status": record[6],
        "rescind_date": record[7],
        "rescind_on": record[8],
    }


def build(con, csv_path, parquet_path, json_path, source_updated_at=None):
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"OOS CSV missing: {csv_path}")
    print("\n--- Building oos_orders.parquet + oos_recent.json ---")
    shifted = shifted_predicate(con, csv_path)
    kept = f"NOT ({shifted}) AND {DOT_NUM} > 0"
    source_rows, shifted_rows = con.execute(
        f"SELECT count(*), count(*) FILTER (WHERE {shifted}) FROM {_read_csv(csv_path)}"
    ).fetchone()
    query = f"""
        SELECT
            {DOT_NUM} AS dot,
            nullif(trim(legal_name), '') AS name,
            nullif(trim(dba_name), '') AS dba,
            nullif(trim(oos_date), '') AS oos_date,
            CAST({PARSED_OOS_DATE} AS DATE) AS oos_on,
            nullif(trim(oos_reason), '') AS reason,
            nullif(trim(status), '') AS status,
            nullif(trim(rescind_date), '') AS rescind_date,
            CAST({PARSED_RESCIND_DATE} AS DATE) AS rescind_on
        FROM {_read_csv(csv_path)}
        WHERE {kept}
        ORDER BY dot, oos_on DESC NULLS LAST, oos_date, rescind_date, reason
    """
    kept_rows = _copy_orders(con, query, parquet_path)
    print(f"  wrote {kept_rows:,} rows: {os.path.basename(parquet_path)}")

    now = datetime.now(timezone.utc)
    window_end = now.date()
    list_start = window_end - timedelta(days=LIST_DAYS - 1)
    count_start = window_end - timedelta(days=COUNT_DAYS - 1)
    parquet_sql = f"read_parquet('{_sql_string(parquet_path)}')"

    max_oos, max_rescind = con.execute(
        f"SELECT max(oos_on), max(rescind_on) FROM {parquet_sql}"
    ).fetchone()

    day_rows = {
        str(day): {"day": str(day), "orders": 0, "orders_unrescinded": 0, "rescinds": 0}
        for day in (count_start + timedelta(days=offset) for offset in range(COUNT_DAYS))
    }
    for day, orders, unrescinded in con.execute(
        f"""
        SELECT CAST(oos_on AS VARCHAR),
               count(*)::BIGINT,
               count(*) FILTER (
                   WHERE rescind_on IS NULL OR rescind_on > DATE '{window_end.isoformat()}'
               )::BIGINT
        FROM {parquet_sql}
        WHERE oos_on BETWEEN DATE '{count_start.isoformat()}' AND DATE '{window_end.isoformat()}'
        GROUP BY 1
        """
    ).fetchall():
        if day in day_rows:
            day_rows[day]["orders"] = int(orders)
            day_rows[day]["orders_unrescinded"] = int(unrescinded)
    for day, rescinds in con.execute(
        f"""
        SELECT CAST(rescind_on AS VARCHAR), count(*)::BIGINT
        FROM {parquet_sql}
        WHERE rescind_on BETWEEN DATE '{count_start.isoformat()}' AND DATE '{window_end.isoformat()}'
        GROUP BY 1
        """
    ).fetchall():
        if day in day_rows:
            day_rows[day]["rescinds"] = int(rescinds)

    select_row = """
        dot, name, dba, oos_date, CAST(oos_on AS VARCHAR), reason, status,
        rescind_date, CAST(rescind_on AS VARCHAR)
    """
    orders = [
        _row(record)
        for record in con.execute(
            f"""
            SELECT {select_row}
            FROM {parquet_sql}
            WHERE oos_on BETWEEN DATE '{list_start.isoformat()}' AND DATE '{window_end.isoformat()}'
            ORDER BY oos_on DESC, dot, oos_date, rescind_date
            """
        ).fetchall()
    ]
    rescinds = [
        _row(record)
        for record in con.execute(
            f"""
            SELECT {select_row}
            FROM {parquet_sql}
            WHERE rescind_on BETWEEN DATE '{list_start.isoformat()}' AND DATE '{window_end.isoformat()}'
            ORDER BY rescind_on DESC, dot, oos_date, rescind_date
            """
        ).fetchall()
    ]

    payload = {
        "schema_version": 1,
        "source": "p2mt-9ige",
        "generated_at": now.isoformat(timespec="seconds"),
        "dataset_version": window_end.isoformat(),
        "source_rows_updated_at": source_updated_at,
        "source_rows": int(source_rows),
        "kept_rows": int(kept_rows),
        "shifted_excluded": int(shifted_rows),
        "max_oos_on": str(max_oos) if max_oos else None,
        "max_rescind_on": str(max_rescind) if max_rescind else None,
        "list_days": LIST_DAYS,
        "count_days": COUNT_DAYS,
        "window_start": list_start.isoformat(),
        "window_end": window_end.isoformat(),
        "count_start": count_start.isoformat(),
        "days": [day_rows[day] for day in sorted(day_rows)],
        "orders": orders,
        "rescinds": rescinds,
        "rescind_pace": _rescind_pace(con, parquet_sql, window_end),
        "note": (
            "Company out-of-service orders from p2mt-9ige. "
            "STATUS is the USDOT registration letter on that file, not the order state. "
            "An order is in effect when RESCIND_DATE is blank or after the UTC date. "
            "Rescind pace counts order rows, not distinct carriers. A horizon only "
            "includes orders old enough to have been observed for that many days. "
            "These lists are rows in the snapshot file, not a live QCMobile lookup."
        ),
    }
    temporary = json_path + ".part"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")
    os.replace(temporary, json_path)
    print(
        f"  wrote {os.path.basename(json_path)}: "
        f"{len(orders):,} orders and {len(rescinds):,} rescinds "
        f"from {list_start.isoformat()} through {window_end.isoformat()}"
    )
    return payload


if __name__ == "__main__":
    import argparse
    import duckdb

    parser = argparse.ArgumentParser(description="Build OOS order companions from the raw CSV")
    parser.add_argument("--csv", default="data/raw/oos_orders.csv")
    parser.add_argument("--parquet", default="data/export/oos_orders.parquet")
    parser.add_argument("--json", default="data/export/oos_recent.json")
    args = parser.parse_args()
    os.makedirs(os.path.dirname(args.parquet) or ".", exist_ok=True)
    con = duckdb.connect()
    build(con, args.csv, args.parquet, args.json)
