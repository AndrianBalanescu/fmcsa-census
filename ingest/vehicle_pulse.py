"""National roadside fleet counts for /stats.

Counts come from the artifacts of this harvest. A sighting is a roadside row,
not a unique vehicle and not a truck a company owns. Unit type is the recorded
`unit_type_desc` / `unit_type_desc2` text. A generation whose roadside parquet
has no unit-type columns still reports VIN, make, trailer-seen, and filed-vs-seen
counts; the type fields stay null.

Parser coverage uses the same WMI, VDS, year, and recorded-make maps as
`web/app/composables/useCarrierFleet.ts`. Display-make groups are a wider
recorded-text map used only on this stats table.
"""
from __future__ import annotations

# Browser decoder maps. Keep in lockstep with useCarrierFleet.ts.
WMI_MAKE = {
    "1FU": "Freightliner", "1FV": "Freightliner", "3AK": "Freightliner", "3AL": "Freightliner",
    "1XK": "Kenworth", "1NK": "Kenworth", "3WK": "Kenworth",
    "1XP": "Peterbilt", "1NP": "Peterbilt", "2XP": "Peterbilt",
    "4V1": "Volvo", "4V2": "Volvo", "4V4": "Volvo", "4V5": "Volvo", "4VG": "Volvo", "4VH": "Volvo",
    "1HS": "International", "1HT": "International", "2HS": "International", "3HS": "International", "3HT": "International",
    "1M1": "Mack", "1M2": "Mack",
    "5KJ": "Western Star", "5KK": "Western Star",
}
NORM_MAP = {
    "FRHT": "Freightliner", "FREIGHTLIN": "Freightliner", "FREIG": "Freightliner", "FRTL": "Freightliner", "FRTV": "Freightliner",
    "KW": "Kenworth", "KENWORTH": "Kenworth", "KENWORTH M": "Kenworth",
    "PTRB": "Peterbilt", "PETERBILT": "Peterbilt", "PETER": "Peterbilt",
    "VOLVO": "Volvo", "VOLV": "Volvo", "VOLK": "Volvo",
    "INTERNATIO": "International", "INTL": "International", "ITNL": "International", "INTE": "International", "NAVISTAR": "International",
    "MACK": "Mack", "MCK": "Mack",
    "WESTERN ST": "Western Star", "WSTR": "Western Star", "WST": "Western Star", "WEST": "Western Star",
    "FORD": "Ford", "DODGE": "Dodge / Ram", "RAM": "Dodge / Ram", "DODG": "Dodge / Ram",
}
VDS_MAP = {
    "JHHD", "JGLD", "JHLD", "JA6C", "NC9E", "WC9E", "NC9T", "YD49", "YDP9", "YAD9",
    "BD49", "BDP9", "5DB9", "XD49", "DZAP", "DJAP", "AN4G", "AN07",
}
YEAR_CODES = set("SRPNMLKJHGFEDCBA987654321YX") | {"V"}

# Wider recorded-text groups for the /stats make table. Not the card decoder.
DISPLAY_MAKE = {
    **NORM_MAP,
    "FTL": "Freightliner",
    "KENW": "Kenworth", "KENS": "Kenworth", "KNNW": "Kenworth",
    "PETR": "Peterbilt",
    "MACK TRUCK": "Mack",
    "HINO": "Hino",
    "ISUZU": "Isuzu", "ISU": "Isuzu",
    "CHEVROLET": "Chevrolet", "CHEV": "Chevrolet",
    "GMC": "GMC",
    "THMS": "Thomas", "THOMAS BUI": "Thomas",
    "BLUB": "Blue Bird",
    "PREVOST": "Prevost", "PREO": "Prevost",
    "MCI": "MCI", "MCIN": "MCI",
    "ICRP": "IC Bus",
    "STERLING T": "Sterling",
}

PASSENGER_TYPES = ("BUS", "SCHOOL BUS", "MOTOR COACH", "LIMOUSINE", "PASSENGER VAN")
TRAILER_PRED = "(type LIKE '%TRAILER%' OR type = 'INTERMODAL CHASSIS')"


def _sql_string(value: str) -> str:
    return value.replace("'", "''")


def _sql_in(values) -> str:
    return ", ".join("'" + _sql_string(v) + "'" for v in values)


def _case_map(expr: str, mapping: dict[str, str]) -> str:
    parts = " ".join(f"WHEN '{_sql_string(k)}' THEN '{_sql_string(v)}'" for k, v in mapping.items())
    return f"CASE {expr} {parts} END"


def _columns(con, source: str) -> set[str]:
    rows = con.execute(f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(source)}')").fetchall()
    return {str(row[0]).lower() for row in rows}


def _int(value) -> int:
    return int(value or 0)


def compute(con, roadside: str, profile: str, trailer_seen: str | None) -> dict:
    """National fleet pulse. Type fields are null when the roadside file has no unit type."""
    cols = _columns(con, roadside)
    has_types = "unit_type_desc" in cols and "unit_type_desc2" in cols
    road = _sql_string(roadside)
    details = _sql_string(profile)
    vin1 = "upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g'))"
    vin2 = "upper(regexp_replace(coalesce(vin2, ''), '\\s', '', 'g'))"
    recorded = "upper(trim(coalesce(unit_make, '')))"
    recorded2 = "upper(trim(coalesce(unit_make2, '')))"
    wmi_case = _case_map(f"substr({vin1}, 1, 3)", WMI_MAKE)
    norm_case = _case_map(recorded, NORM_MAP)
    display_case = _case_map(recorded, DISPLAY_MAKE)

    base = con.execute(f"""
        SELECT
            count(*)::BIGINT AS roadside_rows,
            count(DISTINCT dot)::BIGINT AS roadside_dots,
            min(ymd) AS ymd_min,
            max(ymd) AS ymd_max,
            count(*) FILTER (WHERE {vin1} <> '' AND length({vin1}) = 17)::BIGINT AS vin1_17,
            count(*) FILTER (WHERE vin IS NULL OR trim(vin) = '')::BIGINT AS vin1_blank,
            count(*) FILTER (WHERE vin IS NOT NULL AND trim(vin) <> '' AND length({vin1}) <> 17)::BIGINT AS vin1_not_17,
            count(DISTINCT {vin1}) FILTER (WHERE length({vin1}) = 17)::BIGINT AS distinct_vin1_17,
            count(*) FILTER (WHERE length({vin2}) = 17)::BIGINT AS vin2_17,
            count(DISTINCT {vin2}) FILTER (WHERE length({vin2}) = 17)::BIGINT AS distinct_vin2_17,
            count(*) FILTER (WHERE length({vin1}) = 17 AND substr({vin1}, 1, 3) IN ({_sql_in(WMI_MAKE)}))::BIGINT AS wmi_hit,
            count(*) FILTER (WHERE length({vin1}) = 17 AND substr({vin1}, 4, 4) IN ({_sql_in(VDS_MAP)}))::BIGINT AS vds_hit,
            count(*) FILTER (WHERE length({vin1}) = 17 AND substr({vin1}, 10, 1) IN ({_sql_in(YEAR_CODES)}))::BIGINT AS year_hit,
            count(*) FILTER (WHERE length({vin1}) = 17 AND substr({vin1}, 10, 1) = 'T')::BIGINT AS year_t,
            count(*) FILTER (WHERE length({vin1}) = 17 AND substr({vin1}, 10, 1) = 'W')::BIGINT AS year_w,
            count(*) FILTER (WHERE length({vin1}) = 17 AND substr({vin1}, 4, 4) = 'MMMM')::BIGINT AS vds_mmmm,
            count(*) FILTER (WHERE {recorded} IN ({_sql_in(NORM_MAP)}))::BIGINT AS recorded_norm_hit,
            count(*) FILTER (WHERE {recorded} = '')::BIGINT AS recorded_blank,
            count(DISTINCT {recorded}) FILTER (WHERE {recorded} <> '')::BIGINT AS distinct_recorded_makes,
            count(*) FILTER (
                WHERE length({vin1}) = 17
                  AND {wmi_case} IS NOT NULL
                  AND {norm_case} IS NOT NULL
                  AND {wmi_case} <> {norm_case}
            )::BIGINT AS wmi_recorded_disagree
        FROM read_parquet('{road}')
    """).fetchone()

    union = con.execute(f"""
        WITH u AS (
            SELECT {vin1} AS vin FROM read_parquet('{road}') WHERE length({vin1}) = 17
            UNION
            SELECT {vin2} FROM read_parquet('{road}') WHERE length({vin2}) = 17
        )
        SELECT count(*)::BIGINT FROM u
    """).fetchone()[0]

    seen = con.execute(f"""
        WITH profile AS (
            SELECT dot, power_units, truck_units, bus_units
            FROM read_parquet('{details}')
            WHERE status IN ('A', 'P')
        ),
        roadside AS (
            SELECT DISTINCT dot FROM read_parquet('{road}')
        )
        SELECT
            count(*)::BIGINT AS profile,
            count(*) FILTER (WHERE r.dot IS NOT NULL)::BIGINT AS profile_seen,
            count(*) FILTER (WHERE r.dot IS NULL)::BIGINT AS profile_unseen,
            (SELECT count(*) FROM roadside s
             LEFT JOIN profile p ON p.dot = s.dot
             WHERE p.dot IS NULL)::BIGINT AS roadside_outside_profile,
            count(*) FILTER (WHERE power_units BETWEEN 1 AND 9999)::BIGINT AS filed_pu_filings,
            coalesce(sum(power_units) FILTER (WHERE power_units BETWEEN 1 AND 9999), 0)::BIGINT AS filed_pu_sum,
            count(*) FILTER (WHERE power_units >= 10000)::BIGINT AS filed_pu_ge_10000,
            count(*) FILTER (WHERE truck_units BETWEEN 1 AND 9999)::BIGINT AS filed_truck_filings,
            coalesce(sum(truck_units) FILTER (WHERE truck_units BETWEEN 1 AND 9999), 0)::BIGINT AS filed_truck_sum,
            count(*) FILTER (WHERE bus_units > 0)::BIGINT AS filed_bus,
            count(*) FILTER (WHERE bus_units > 0 AND r.dot IS NOT NULL)::BIGINT AS filed_bus_seen
        FROM profile p
        LEFT JOIN roadside r ON r.dot = p.dot
    """).fetchone()

    makes = [
        {"make": row[0], "n": int(row[1])}
        for row in con.execute(f"""
            SELECT coalesce({display_case}, nullif({recorded}, ''), 'Blank') AS make, count(*)::BIGINT AS n
            FROM read_parquet('{road}')
            GROUP BY 1
            ORDER BY n DESC, make
            LIMIT 12
        """).fetchall()
    ]
    makes2 = [
        {"make": row[0], "n": int(row[1])}
        for row in con.execute(f"""
            SELECT coalesce(nullif({recorded2}, ''), 'Blank') AS make, count(*)::BIGINT AS n
            FROM read_parquet('{road}')
            GROUP BY 1
            ORDER BY n DESC, make
            LIMIT 10
        """).fetchall()
    ]

    trailer_dots = trailer_pairs = trailer_shared = None
    if trailer_seen:
        trail = con.execute(f"""
            SELECT count(*)::BIGINT, coalesce(sum(trailers), 0)::BIGINT, coalesce(sum(shared), 0)::BIGINT
            FROM read_parquet('{_sql_string(trailer_seen)}')
        """).fetchone()
        trailer_dots, trailer_pairs, trailer_shared = _int(trail[0]), _int(trail[1]), _int(trail[2])

    pulse = {
        "roadside_rows": _int(base[0]),
        "roadside_dots": _int(base[1]),
        "ymd_min": None if base[2] is None else int(base[2]),
        "ymd_max": None if base[3] is None else int(base[3]),
        "vin1_17": _int(base[4]),
        "vin1_blank": _int(base[5]),
        "vin1_not_17": _int(base[6]),
        "distinct_vin1_17": _int(base[7]),
        "vin2_17": _int(base[8]),
        "distinct_vin2_17": _int(base[9]),
        "distinct_vin_union": _int(union),
        "wmi_hit": _int(base[10]),
        "vds_hit": _int(base[11]),
        "year_hit": _int(base[12]),
        "year_t": _int(base[13]),
        "year_w": _int(base[14]),
        "vds_mmmm": _int(base[15]),
        "recorded_norm_hit": _int(base[16]),
        "recorded_blank": _int(base[17]),
        "distinct_recorded_makes": _int(base[18]),
        "wmi_recorded_disagree": _int(base[19]),
        "profile": _int(seen[0]),
        "profile_seen": _int(seen[1]),
        "profile_unseen": _int(seen[2]),
        "roadside_outside_profile": _int(seen[3]),
        "filed_pu_filings": _int(seen[4]),
        "filed_pu_sum": _int(seen[5]),
        "filed_pu_ge_10000": _int(seen[6]),
        "filed_truck_filings": _int(seen[7]),
        "filed_truck_sum": _int(seen[8]),
        "filed_bus": _int(seen[9]),
        "filed_bus_seen": _int(seen[10]),
        "trailer_dots": trailer_dots,
        "trailer_pairs": trailer_pairs,
        "trailer_shared_pairs": trailer_shared,
        "types_present": has_types,
        "makes": makes,
        "makes2": makes2,
        "unit1_tractor_rows": None,
        "unit1_straight_rows": None,
        "unit1_school_rows": None,
        "unit1_bus_rows": None,
        "unit1_coach_rows": None,
        "unit1_van_rows": None,
        "unit1_limo_rows": None,
        "unit1_other_rows": None,
        "unit1_blank_type_rows": None,
        "dots_tractor": None,
        "dots_straight": None,
        "dots_tractor_and_straight": None,
        "dots_passenger": None,
        "dots_school": None,
        "dots_bus": None,
        "dots_coach": None,
        "dots_tractor_and_passenger": None,
        "dots_trailer": None,
        "distinct_tractor_vin": None,
        "distinct_straight_vin": None,
        "distinct_passenger_vin": None,
        "distinct_trailer_vin": None,
        "unit2_semi_rows": None,
        "unit2_chassis_rows": None,
    }
    if not has_types:
        return pulse

    types = con.execute(f"""
        WITH units AS (
            SELECT
                dot,
                upper(trim(coalesce(unit_type_desc, ''))) AS type1,
                upper(trim(coalesce(unit_type_desc2, ''))) AS type2,
                {vin1} AS vin1,
                {vin2} AS vin2
            FROM read_parquet('{road}')
        ),
        dots AS (
            SELECT
                dot,
                max(CASE WHEN type1 = 'TRUCK TRACTOR' OR type2 = 'TRUCK TRACTOR' THEN 1 ELSE 0 END) AS tractor,
                max(CASE WHEN type1 = 'STRAIGHT TRUCK' OR type2 = 'STRAIGHT TRUCK' THEN 1 ELSE 0 END) AS straight,
                max(CASE WHEN type1 IN ({_sql_in(PASSENGER_TYPES)}) OR type2 IN ({_sql_in(PASSENGER_TYPES)}) THEN 1 ELSE 0 END) AS passenger,
                max(CASE WHEN type1 = 'SCHOOL BUS' OR type2 = 'SCHOOL BUS' THEN 1 ELSE 0 END) AS school,
                max(CASE WHEN type1 = 'BUS' OR type2 = 'BUS' THEN 1 ELSE 0 END) AS bus,
                max(CASE WHEN type1 = 'MOTOR COACH' OR type2 = 'MOTOR COACH' THEN 1 ELSE 0 END) AS coach,
                max(CASE WHEN {TRAILER_PRED.replace('type', 'type1')} OR {TRAILER_PRED.replace('type', 'type2')} THEN 1 ELSE 0 END) AS trailer
            FROM units
            GROUP BY dot
        )
        SELECT
            (SELECT count(*) FROM units WHERE type1 = 'TRUCK TRACTOR')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'STRAIGHT TRUCK')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'SCHOOL BUS')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'BUS')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'MOTOR COACH')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'PASSENGER VAN')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'LIMOUSINE')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = 'OTHER')::BIGINT,
            (SELECT count(*) FROM units WHERE type1 = '')::BIGINT,
            (SELECT count(*) FROM dots WHERE tractor = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE straight = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE tractor = 1 AND straight = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE passenger = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE school = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE bus = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE coach = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE tractor = 1 AND passenger = 1)::BIGINT,
            (SELECT count(*) FROM dots WHERE trailer = 1)::BIGINT,
            (SELECT count(DISTINCT vin1) FROM units WHERE type1 = 'TRUCK TRACTOR' AND length(vin1) = 17)::BIGINT,
            (SELECT count(DISTINCT vin1) FROM units WHERE type1 = 'STRAIGHT TRUCK' AND length(vin1) = 17)::BIGINT,
            (SELECT count(DISTINCT vin1) FROM units WHERE type1 IN ({_sql_in(PASSENGER_TYPES)}) AND length(vin1) = 17)::BIGINT,
            (SELECT count(*) FROM units WHERE type2 = 'SEMI-TRAILER')::BIGINT,
            (SELECT count(*) FROM units WHERE type2 = 'INTERMODAL CHASSIS')::BIGINT
    """).fetchone()

    trailer_vins = con.execute(f"""
        WITH units AS (
            SELECT
                upper(trim(coalesce(unit_type_desc, ''))) AS type1,
                upper(trim(coalesce(unit_type_desc2, ''))) AS type2,
                {vin1} AS vin1,
                {vin2} AS vin2
            FROM read_parquet('{road}')
        ),
        trail AS (
            SELECT vin1 AS vin FROM units
            WHERE length(vin1) = 17 AND {TRAILER_PRED.replace('type', 'type1')}
            UNION
            SELECT vin2 FROM units
            WHERE length(vin2) = 17 AND {TRAILER_PRED.replace('type', 'type2')}
        )
        SELECT count(*)::BIGINT FROM trail
    """).fetchone()[0]

    keys = [
        "unit1_tractor_rows", "unit1_straight_rows", "unit1_school_rows", "unit1_bus_rows",
        "unit1_coach_rows", "unit1_van_rows", "unit1_limo_rows", "unit1_other_rows",
        "unit1_blank_type_rows", "dots_tractor", "dots_straight", "dots_tractor_and_straight",
        "dots_passenger", "dots_school", "dots_bus", "dots_coach", "dots_tractor_and_passenger",
        "dots_trailer", "distinct_tractor_vin", "distinct_straight_vin", "distinct_passenger_vin",
        "unit2_semi_rows", "unit2_chassis_rows",
    ]
    for i, key in enumerate(keys):
        pulse[key] = _int(types[i])
    pulse["distinct_trailer_vin"] = _int(trailer_vins)
    return pulse
