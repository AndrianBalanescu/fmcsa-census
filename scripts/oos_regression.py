#!/usr/bin/env python3
"""Run the named OOS selection cases in docs/OOS-REGRESSION.md against build_carriers_details.

Census status I stays out of the profile: the producer keeps STATUS_CODE A/P only.
The "do not drop a non-active registration" case is an OOS STATUS of INACTIVE on an
A/P carrier. That is the filter the SQL is forbidden to apply.
"""
import sys
import tempfile
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ingest.census_company_fields import CENSUS_COMPANY_FIELDS
from ingest.pipeline import build_carriers_details
from ingest.oos_selection import TODAY_UTC

BASE_COLUMNS = [
    "dot_number", "docket1prefix", "docket1", "legal_name", "dba_name", "status_code",
    "phy_street", "phy_city", "phy_state", "phy_zip", "phy_country", "phone", "email_address",
    "company_officer_1", "company_officer_2", "power_units", "truck_units", "total_drivers",
    "total_cdl", "total_intrastate_drivers", "mcs150_date", "add_date", "mcs150_mileage",
    "mcs150_mileage_year", "carrier_operation", "safety_rating", "safety_rating_date",
    "review_date", "review_type", "hm_ind", "crgo_genfreight", "bus_units", "carship",
    "business_org_desc",
]
# Columns build_carriers_details reads besides the profile fields above.
EXTRA_COLUMNS = [
    "fax", "cell_phone", "carrier_mailing_street", "carrier_mailing_city",
    "carrier_mailing_state", "carrier_mailing_zip", "carrier_mailing_country",
]
# The query selects every census company field; a missing CSV column binds as a
# self-referencing alias in DuckDB 2.0 instead of an absent source, so the fixture
# carries the same column set the producer reads.
CENSUS_COLUMNS = list(dict.fromkeys(
    BASE_COLUMNS + EXTRA_COLUMNS + [field[1] for field in CENSUS_COMPANY_FIELDS]
))
CENSUS_HEADER = ",".join(CENSUS_COLUMNS)
OOS_HEADER = "dot_number,legal_name,dba_name,oos_date,oos_reason,status,rescind_date"


def census_row(dot, status):
    fields = [""] * len(CENSUS_COLUMNS)
    fields[CENSUS_COLUMNS.index("dot_number")] = str(dot)
    fields[CENSUS_COLUMNS.index("legal_name")] = f"Name {dot}"
    fields[CENSUS_COLUMNS.index("status_code")] = status
    return ",".join(fields)


def main():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        # Same boundary expression the producer uses, so the case does not depend on the host time zone.
        today = duckdb.connect().execute(f"SELECT {TODAY_UTC}").fetchone()[0]
        census = tmp / "census.csv"
        oos = tmp / "oos.csv"
        out = tmp / "carriers_details.parquet"
        census.write_text(
            "\n".join([
                CENSUS_HEADER,
                census_row(7989, "A"),
                census_row(1000206, "A"),
                census_row(1001, "A"),
                census_row(1002, "A"),
                census_row(999999, "I"),
                census_row(1003, "A"),
                census_row(1004, "A"),
            ]) + "\n",
            encoding="utf-8",
        )
        oos.write_text(
            "\n".join([
                OOS_HEADER,
                "1000206,X,,2010-04-13,reason,ACTIVE,2010-04-23",
                "1000206,X,,2011-07-11,reason,INACTIVE,",
                "1000206,X,,2011-03-01,reason,INACTIVE,",
                "1001,X,,2024-02-01,reason,INACTIVE,",
                "1002,X,,2019-01-01,reason,ACTIVE,2020-01-01",
                "999999,X,,2024-02-01,reason,INACTIVE,",
                "1003,X,,03/31/20xx,reason,INACTIVE,",
                f"1004,X,,2024-01-01,reason,INACTIVE,{today.isoformat()}",
            ]) + "\n",
            encoding="utf-8",
        )
        con = duckdb.connect()
        build_carriers_details(con, str(census), None, str(oos), None, str(out))
        rows = {
            int(dot): (oos_date, oos_reason, rescinded, allowed, unknown)
            for dot, oos_date, oos_reason, rescinded, allowed, unknown in con.execute(
                "SELECT dot, oos_date, oos_reason, oos_rescinded_date, allowed_to_operate, oos_unknown_date_orders "
                f"FROM read_parquet('{out}')"
            ).fetchall()
        }
        # A non-empty rescind date the file cannot read is neither in effect nor
        # rescinded. The producer must refuse the file, not drop the order.
        bad = tmp / "oos_unreadable_rescind.csv"
        bad.write_text(
            "\n".join([
                OOS_HEADER,
                "1005,X,,2024-01-01,reason,INACTIVE,N/A",
            ]) + "\n",
            encoding="utf-8",
        )
        refused = False
        try:
            build_carriers_details(
                duckdb.connect(), str(census), None, str(bad), None, str(tmp / "bad_rescind.parquet")
            )
        except RuntimeError as exc:
            if "rescind date the file cannot read" not in str(exc):
                raise
            refused = True
    expected = {
        7989: (None, None, None, None, 0),
        1000206: ("2011-03-01", "reason", "2010-04-23", None, 0),
        1001: ("2024-02-01", "reason", None, None, 0),
        1002: (None, None, "2020-01-01", None, 0),
        1003: (None, None, None, None, 1),
        1004: (None, None, today.isoformat(), None, 0),
    }
    failed = False
    for dot, want in expected.items():
        got = rows.get(dot)
        if got != want:
            print(f"DOT {dot}: got {got}, want {want}", file=sys.stderr)
            failed = True
    if 999999 in rows:
        print("DOT 999999 census status I is in the profile; A/P filter failed", file=sys.stderr)
        failed = True
    if not refused:
        print("an unreadable rescind date did not refuse the build", file=sys.stderr)
        failed = True
    if failed:
        raise SystemExit(1)
    print("OOS selection cases matched the producer")


if __name__ == "__main__":
    main()
