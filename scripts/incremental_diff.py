#!/usr/bin/env python3
"""Compare two vintages of an FMCSA inspection or crash CSV.

The harvest still downloads a whole file when rowsUpdatedAt moves. This script
measures whether that file is only new rows, or the same ids with a later
CHANGE_DATE. It reads local CSVs. It does not call Socrata and it does not
replace refresh_sources.

  python3 scripts/incremental_diff.py \
    --old data/hold/inspections-20261211.csv \
    --new data/raw/inspections.csv \
    --kind inspections
"""

import argparse
import duckdb


KINDS = {
    "inspections": {
        "id": "INSPECTION_ID",
        "event": "INSP_DATE",
        "added": "MCMIS_ADD_DATE",
        "changed": "CHANGE_DATE",
    },
    "crashes": {
        "id": "CRASH_ID",
        "event": "REPORT_DATE",
        "added": "ADD_DATE",
        "changed": "CHANGE_DATE",
    },
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--old", required=True)
    parser.add_argument("--new", required=True)
    parser.add_argument("--kind", choices=sorted(KINDS), required=True)
    args = parser.parse_args()
    spec = KINDS[args.kind]
    con = duckdb.connect()
    con.execute("SET memory_limit='2GB'")
    con.execute("SET threads=2")
    con.execute(
        f"""
        CREATE TEMP TABLE old_rows AS
        SELECT {spec['id']} AS id,
               substr({spec['event']}, 1, 8) AS event_date,
               substr({spec['added']}, 1, 8) AS added,
               substr({spec['changed']}, 1, 8) AS changed
        FROM read_csv(?, header=true, all_varchar=true)
        """,
        [args.old],
    )
    con.execute(
        f"""
        CREATE TEMP TABLE new_rows AS
        SELECT {spec['id']} AS id,
               substr({spec['event']}, 1, 8) AS event_date,
               substr({spec['added']}, 1, 8) AS added,
               substr({spec['changed']}, 1, 8) AS changed
        FROM read_csv(?, header=true, all_varchar=true)
        """,
        [args.new],
    )
    row = con.execute(
        """
        SELECT
          (SELECT count(*) FROM old_rows),
          (SELECT count(*) FROM new_rows),
          (SELECT count(*) FROM new_rows n ANTI JOIN old_rows o ON n.id = o.id),
          (SELECT count(*) FROM old_rows o ANTI JOIN new_rows n ON o.id = n.id),
          (SELECT count(*) FROM new_rows n JOIN old_rows o ON n.id = o.id
             WHERE n.changed IS DISTINCT FROM o.changed),
          (SELECT count(*) FROM old_rows WHERE changed > added),
          (SELECT min(event_date) FROM old_rows),
          (SELECT max(event_date) FROM old_rows),
          (SELECT max(changed) FROM old_rows)
        """
    ).fetchone()
    labels = (
        "old_rows",
        "new_rows",
        "added_ids",
        "removed_ids",
        "same_id_change_date_moved",
        "old_rows_edited_after_add",
        "old_min_event",
        "old_max_event",
        "old_max_change",
    )
    for label, value in zip(labels, row):
        print(f"{label}={value}")


if __name__ == "__main__":
    main()
