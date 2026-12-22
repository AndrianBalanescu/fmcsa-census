"""Remaining az4n-8mr2 company filing columns.

The change ledger can only compare columns stored on carrier_snapshot.parquet.
These fields are on the census CSV and were not in that snapshot. A blank stays
NULL. A counted 0 stays 0. X, N, and Y stay the census letters.
"""

# snapshot name, census column, kind, ledger category, ledger title
# kind: text | int | bigint
CENSUS_COMPANY_FIELDS = (
    ("duns", "dun_bradstreet_no", "text", "identity", "DUNS number changed"),
    ("business_org_id", "business_org_id", "text", "identity", "Business organization id changed"),
    ("classdef", "classdef", "text", "identity", "Classification changed"),
    ("fleetsize", "fleetsize", "text", "fleet", "Fleet size code changed"),
    ("docket1_prefix", "docket1prefix", "text", "identity", "Docket 1 prefix changed"),
    ("docket1", "docket1", "text", "identity", "Docket 1 changed"),
    ("docket1_status", "docket1_status_code", "text", "identity", "Docket 1 status changed"),
    ("docket2_prefix", "docket2prefix", "text", "identity", "Docket 2 prefix changed"),
    ("docket2", "docket2", "text", "identity", "Docket 2 changed"),
    ("docket2_status", "docket2_status_code", "text", "identity", "Docket 2 status changed"),
    ("docket3_prefix", "docket3prefix", "text", "identity", "Docket 3 prefix changed"),
    ("docket3", "docket3", "text", "identity", "Docket 3 changed"),
    ("docket3_status", "docket3_status_code", "text", "identity", "Docket 3 status changed"),
    ("prior_revoke_flag", "prior_revoke_flag", "text", "identity", "Prior revoke flag changed"),
    ("prior_revoke_dot", "prior_revoke_dot_number", "text", "identity", "Prior revoke USDOT changed"),
    ("phy_cnty", "phy_cnty", "text", "contact", "Physical county changed"),
    ("mail_cnty", "carrier_mailing_cnty", "text", "contact", "Mailing county changed"),
    ("phy_barrio", "phy_barrio", "text", "contact", "Physical barrio changed"),
    ("mail_barrio", "mail_barrio", "text", "contact", "Mailing barrio changed"),
    ("undeliv_phy", "undeliv_phy", "text", "contact", "Physical undeliverable flag changed"),
    ("mail_und_date", "carrier_mailing_und_date", "text", "contact", "Mailing undeliverable date changed"),
    ("phy_nationality", "phy_nationality_indicator", "text", "contact", "Physical nationality indicator changed"),
    ("mail_nationality", "mail_nationality_indicator", "text", "contact", "Mailing nationality indicator changed"),
    ("phy_omc_region", "phy_omc_region", "text", "registration", "Physical OMC region changed"),
    ("safety_inv_terr", "safety_inv_terr", "text", "registration", "Safety investigation territory changed"),
    ("mcs150_update_code", "mcs150_update_code_id", "text", "registration", "MCS-150 update code changed"),
    ("review_id", "review_id", "text", "safety_rating", "Review id changed"),
    ("recordable_crash_rate", "recordable_crash_rate", "text", "safety_rating", "Recordable crash rate changed"),
    ("pointnum", "pointnum", "text", "registration", "Point number changed"),
    ("mcsip_step", "mcsipstep", "text", "registration", "MCSIP step changed"),
    ("mcsip_date", "mcsipdate", "text", "registration", "MCSIP date changed"),
    ("mcs151_mileage", "mcs151_mileage", "bigint", "fleet", "MCS-151 mileage changed"),
    ("total_cars", "total_cars", "int", "fleet", "Car count changed"),
    ("interstate_beyond_100", "interstate_beyond_100_miles", "int", "fleet", "Interstate drivers beyond 100 miles changed"),
    ("interstate_within_100", "interstate_within_100_miles", "int", "fleet", "Interstate drivers within 100 miles changed"),
    ("intrastate_beyond_100", "intrastate_beyond_100_miles", "int", "fleet", "Intrastate drivers beyond 100 miles changed"),
    ("intrastate_within_100", "intrastate_within_100_miles", "int", "fleet", "Intrastate drivers within 100 miles changed"),
    ("avg_drivers_leased", "avg_drivers_leased_per_month", "int", "fleet", "Average drivers leased per month changed"),
    ("driver_inter_total", "driver_inter_total", "int", "fleet", "Interstate driver total changed"),
    ("crgo_household", "crgo_household", "text", "operations", "Household goods cargo flag changed"),
    ("crgo_metalsheet", "crgo_metalsheet", "text", "operations", "Metal sheet cargo flag changed"),
    ("crgo_motoveh", "crgo_motoveh", "text", "operations", "Motor vehicle cargo flag changed"),
    ("crgo_drivetow", "crgo_drivetow", "text", "operations", "Driveaway/towaway cargo flag changed"),
    ("crgo_logpole", "crgo_logpole", "text", "operations", "Log/pole cargo flag changed"),
    ("crgo_bldgmat", "crgo_bldgmat", "text", "operations", "Building materials cargo flag changed"),
    ("crgo_mobilehome", "crgo_mobilehome", "text", "operations", "Mobile home cargo flag changed"),
    ("crgo_machlrg", "crgo_machlrg", "text", "operations", "Large machinery cargo flag changed"),
    ("crgo_produce", "crgo_produce", "text", "operations", "Produce cargo flag changed"),
    ("crgo_liqgas", "crgo_liqgas", "text", "operations", "Liquids/gases cargo flag changed"),
    ("crgo_intermodal", "crgo_intermodal", "text", "operations", "Intermodal cargo flag changed"),
    ("crgo_passengers", "crgo_passengers", "text", "operations", "Passenger cargo flag changed"),
    ("crgo_oilfield", "crgo_oilfield", "text", "operations", "Oilfield cargo flag changed"),
    ("crgo_livestock", "crgo_livestock", "text", "operations", "Livestock cargo flag changed"),
    ("crgo_grainfeed", "crgo_grainfeed", "text", "operations", "Grain/feed cargo flag changed"),
    ("crgo_coalcoke", "crgo_coalcoke", "text", "operations", "Coal/coke cargo flag changed"),
    ("crgo_meat", "crgo_meat", "text", "operations", "Meat cargo flag changed"),
    ("crgo_garbage", "crgo_garbage", "text", "operations", "Garbage cargo flag changed"),
    ("crgo_usmail", "crgo_usmail", "text", "operations", "US mail cargo flag changed"),
    ("crgo_chem", "crgo_chem", "text", "operations", "Chemical cargo flag changed"),
    ("crgo_drybulk", "crgo_drybulk", "text", "operations", "Dry bulk cargo flag changed"),
    ("crgo_coldfood", "crgo_coldfood", "text", "operations", "Cold food cargo flag changed"),
    ("crgo_beverages", "crgo_beverages", "text", "operations", "Beverage cargo flag changed"),
    ("crgo_paperprod", "crgo_paperprod", "text", "operations", "Paper product cargo flag changed"),
    ("crgo_utility", "crgo_utility", "text", "operations", "Utility cargo flag changed"),
    ("crgo_farmsupp", "crgo_farmsupp", "text", "operations", "Farm supply cargo flag changed"),
    ("crgo_construct", "crgo_construct", "text", "operations", "Construction cargo flag changed"),
    ("crgo_waterwell", "crgo_waterwell", "text", "operations", "Water well cargo flag changed"),
    ("crgo_cargoothr", "crgo_cargoothr", "text", "operations", "Other cargo flag changed"),
    ("crgo_cargoothr_desc", "crgo_cargoothr_desc", "text", "operations", "Other cargo description changed"),
    ("owntruck", "owntruck", "int", "fleet", "Owned trucks changed"),
    ("owntract", "owntract", "int", "fleet", "Owned tractors changed"),
    ("owntrail", "owntrail", "int", "fleet", "Owned trailers changed"),
    ("owncoach", "owncoach", "int", "fleet", "Owned coaches changed"),
    ("ownschool_1_8", "ownschool_1_8", "int", "fleet", "Owned school buses 1-8 changed"),
    ("ownschool_9_15", "ownschool_9_15", "int", "fleet", "Owned school buses 9-15 changed"),
    ("ownschool_16", "ownschool_16", "int", "fleet", "Owned school buses 16+ changed"),
    ("ownbus_16", "ownbus_16", "int", "fleet", "Owned buses 16+ changed"),
    ("ownvan_1_8", "ownvan_1_8", "int", "fleet", "Owned vans 1-8 changed"),
    ("ownvan_9_15", "ownvan_9_15", "int", "fleet", "Owned vans 9-15 changed"),
    ("ownlimo_1_8", "ownlimo_1_8", "int", "fleet", "Owned limos 1-8 changed"),
    ("ownlimo_9_15", "ownlimo_9_15", "int", "fleet", "Owned limos 9-15 changed"),
    ("ownlimo_16", "ownlimo_16", "int", "fleet", "Owned limos 16+ changed"),
    ("trmtruck", "trmtruck", "int", "fleet", "Term-leased trucks changed"),
    ("trmtract", "trmtract", "int", "fleet", "Term-leased tractors changed"),
    ("trmtrail", "trmtrail", "int", "fleet", "Term-leased trailers changed"),
    ("trmcoach", "trmcoach", "int", "fleet", "Term-leased coaches changed"),
    ("trmschool_1_8", "trmschool_1_8", "int", "fleet", "Term-leased school buses 1-8 changed"),
    ("trmschool_9_15", "trmschool_9_15", "int", "fleet", "Term-leased school buses 9-15 changed"),
    ("trmschool_16", "trmschool_16", "int", "fleet", "Term-leased school buses 16+ changed"),
    ("trmbus_16", "trmbus_16", "int", "fleet", "Term-leased buses 16+ changed"),
    ("trmvan_1_8", "trmvan_1_8", "int", "fleet", "Term-leased vans 1-8 changed"),
    ("trmvan_9_15", "trmvan_9_15", "int", "fleet", "Term-leased vans 9-15 changed"),
    ("trmlimo_1_8", "trmlimo_1_8", "int", "fleet", "Term-leased limos 1-8 changed"),
    ("trmlimo_9_15", "trmlimo_9_15", "int", "fleet", "Term-leased limos 9-15 changed"),
    ("trmlimo_16", "trmlimo_16", "int", "fleet", "Term-leased limos 16+ changed"),
    ("trptruck", "trptruck", "int", "fleet", "Trip-leased trucks changed"),
    ("trptract", "trptract", "int", "fleet", "Trip-leased tractors changed"),
    ("trptrail", "trptrail", "int", "fleet", "Trip-leased trailers changed"),
    ("trpcoach", "trpcoach", "int", "fleet", "Trip-leased coaches changed"),
    ("trpschool_1_8", "trpschool_1_8", "int", "fleet", "Trip-leased school buses 1-8 changed"),
    ("trpschool_9_15", "trpschool_9_15", "int", "fleet", "Trip-leased school buses 9-15 changed"),
    ("trpschool_16", "trpschool_16", "int", "fleet", "Trip-leased school buses 16+ changed"),
    ("trpbus_16", "trpbus_16", "int", "fleet", "Trip-leased buses 16+ changed"),
    ("trpvan_1_8", "trpvan_1_8", "int", "fleet", "Trip-leased vans 1-8 changed"),
    ("trpvan_9_15", "trpvan_9_15", "int", "fleet", "Trip-leased vans 9-15 changed"),
    ("trplimo_1_8", "trplimo_1_8", "int", "fleet", "Trip-leased limos 1-8 changed"),
    ("trplimo_9_15", "trplimo_9_15", "int", "fleet", "Trip-leased limos 9-15 changed"),
    ("trplimo_16", "trplimo_16", "int", "fleet", "Trip-leased limos 16+ changed"),
)

CENSUS_COMPANY_FIELD_NAMES = tuple(name for name, *_ in CENSUS_COMPANY_FIELDS)


def census_company_select(alias=""):
    """SQL select list for the extra census company columns."""
    prefix = f"{alias}." if alias else ""
    parts = []
    for name, source, kind, _category, _title in CENSUS_COMPANY_FIELDS:
        col = f"{prefix}{source}"
        if kind == "int":
            parts.append(f"try_cast(nullif(trim({col}), '') AS INTEGER) AS {name}")
        elif kind == "bigint":
            parts.append(f"try_cast(nullif(trim({col}), '') AS BIGINT) AS {name}")
        else:
            parts.append(f"nullif(trim({col}), '') AS {name}")
    return ",\n      ".join(parts)


def census_company_ledger_fields():
    return [(name, category, title) for name, _source, _kind, category, title in CENSUS_COMPANY_FIELDS]
