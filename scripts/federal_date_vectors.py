#!/usr/bin/env python3
"""The DD-MON-YY rule is 20xx, in Python and in the SQL expression.

DuckDB '%y' is printed so the pivot stays visible. It is not the rule.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import duckdb

from ingest.federal_dates import (
    INVALID_VECTORS,
    VECTORS,
    dd_mon_yy_to_ymd,
    federal_date_sql,
    federal_ymd_sql,
)


def main() -> None:
    con = duckdb.connect()
    # The expression mentions the column more than once. Bind it once.
    ymd_sql = "SELECT " + federal_ymd_sql("col") + " FROM (SELECT ? AS col)"
    date_sql = "SELECT strftime(" + federal_date_sql("col") + ", '%Y%m%d') FROM (SELECT ? AS col)"
    for text, expect in VECTORS:
        got = dd_mon_yy_to_ymd(text)
        if got != expect:
            raise SystemExit(f"python {text}: {got} != {expect}")
        sql_ymd = con.execute(ymd_sql, [text]).fetchone()[0]
        if sql_ymd != expect:
            raise SystemExit(f"sql ymd {text}: {sql_ymd} != {expect}")
        sql_date = con.execute(date_sql, [text]).fetchone()[0]
        if sql_date != f"{expect:08d}":
            raise SystemExit(f"sql date {text}: {sql_date} != {expect:08d}")
        duck = con.execute("SELECT strftime(try_strptime(?, '%d-%b-%y'), '%Y%m%d')", [text]).fetchone()[0]
        print(f"{text}  rule={expect}  duckdb_%y={duck}")
    if dd_mon_yy_to_ymd("not-a-date") is not None:
        raise SystemExit("unparseable text must stay None")
    blank = con.execute(ymd_sql, ["not-a-date"]).fetchone()[0]
    if blank is not None:
        raise SystemExit(f"unparseable SQL must stay NULL, got {blank}")
    for text in INVALID_VECTORS:
        if dd_mon_yy_to_ymd(text) is not None:
            raise SystemExit(f"impossible day must stay None: {text}")
        sql_day = con.execute(ymd_sql, [text]).fetchone()[0]
        if sql_day is not None:
            raise SystemExit(f"impossible day must stay NULL in SQL: {text} -> {sql_day}")
    print("federal date vectors hold")


if __name__ == "__main__":
    main()
