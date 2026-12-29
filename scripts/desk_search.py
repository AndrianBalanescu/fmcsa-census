#!/usr/bin/env python3
"""Server-side carrier search that mirrors the browser desk query.

The browser builds its carrier search SQL in web/app/composables/useDuckDB.ts
(searchCarriersInner, buildOptimizedProfileQuery, buildSafetyFilteredQuery) from
predicates decoded by useCarrierFilters.ts and SQL text built in carrierSql.ts,
useSnapshotPresets.ts and useBoardStep.ts. This module ports those builders so a
desk URL (the same query parameters the page writes) returns the same rows,
order, count and row shape as the DuckDB-WASM query.

No score is computed here, no QCMobile call is made, and allowed_to_operate
stays null exactly as mapCarrierRow writes it.
"""

from __future__ import annotations

import json
import math
import re
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

import duckdb

from ingest.census_company_fields import CENSUS_COMPANY_FIELDS

STATE_CODES = {
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL",
    "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT",
    "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
    "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
}

SAFETY_COLUMNS = [
    "driver_oos", "vehicle_oos", "hazmat_oos",
    "driver_insp", "vehicle_insp", "hazmat_insp",
    "driver_oos_rate", "vehicle_oos_rate", "hazmat_oos_rate",
    "nat_driver_oos_avg", "nat_vehicle_oos_avg", "nat_hazmat_oos_avg", "nat_avg_year",
    "insp_total", "viol_total", "driver_viol_total", "vehicle_viol_total",
    "hazmat_viol_total", "crash_total", "crash_fatal", "crash_injury", "crash_tow",
    "crash_older", "last_crash_date", "last_insp_date",
]

CENSUS_KEYS = [name for name, _source, _kind, _category, _title in CENSUS_COMPANY_FIELDS]

# DETAIL_COLUMNS in useDuckDB.ts: (name, alias or None). power_units appears twice,
# once aliased to trucks, exactly as the browser selects it.
DETAIL_COLUMNS: list[tuple[str, str | None]] = [
    ("dot", None), ("mc", None), ("name", None), ("dba", None), ("status", None),
    ("street", None), ("city", None), ("st", None), ("zip", None), ("country", None),
    ("phone", None), ("fax", None), ("cell_phone", None), ("email", None),
    ("officer_1", None), ("officer_2", None),
    ("mail_street", None), ("mail_city", None), ("mail_st", None), ("mail_zip", None),
    ("mail_country", None),
    ("power_units", "trucks"), ("power_units", None), ("truck_units", None),
    ("bus_units", None), ("carship", None), ("business_org_desc", None),
    ("drivers", None), ("total_cdl", None), ("intrastate_drivers", None),
    ("mcs150_date", None), ("add_date", None), ("mcs150_mileage", None),
    ("mcs150_mileage_year", None), ("op_type", None),
    ("safety_rating", None), ("safety_rating_date", None), ("review_date", None),
    ("review_type", None), ("hazmat_indicator", None), ("general_freight", None),
    ("common_authority_status", "common_auth"),
    ("contract_authority_status", "contract_auth"),
    ("broker_authority_status", "broker_auth"),
    ("property_chk", None), ("passenger_chk", None), ("hhg_chk", None),
    ("private_auth_chk", None), ("enterprise_chk", None),
    ("bipd_insurance_on_file", "bipd_on_file"),
    ("bipd_insurance_required", "bipd_required"), ("bipd_required_amount", None),
    ("bond_insurance_on_file", "bond_on_file"),
    ("bond_insurance_required", "bond_required"),
    ("cargo_insurance_on_file", "cargo_on_file"),
    ("cargo_insurance_required", "cargo_required"),
    ("allowed_to_operate", None), ("mcs150_outdated", None),
    ("oos_date", None), ("oos_reason", None), ("oos_rescinded_date", None),
    ("oos_unknown_date_orders", None), ("auth_revocations", None),
    ("insurance_filings", None),
    ("phone_carrier_count", None), ("email_carrier_count", None),
    ("address_carrier_count", None), ("phone_inactive_count", None),
    ("email_inactive_count", None), ("address_inactive_count", None),
    ("insight_phone_key", None), ("insight_email_key", None),
    ("insight_address_key", None),
    *[(name, None) for name in CENSUS_KEYS],
]

FILE_POINTS_FLOOR = 5
MAX_AGE_DAYS = 36500
SEARCH_FIELDS = {"all", "name", "dot", "mc", "officer", "phone", "email", "vehicle"}
SORT_KEYS = {
    "carrier", "dot", "mc", "fleet", "drivers", "cdl",
    "add_date", "mcs150", "safety", "crash", "filepoints", "last_insp",
}
SORT_KEY_ALIASES = {"trucks": "fleet"}
VEHICLE_PARAM_SEP = "|"
TRAILER_LENGTH_MAX = 200

NUMBER_FIELDS = [
    "power_units", "truck_units", "bus_units", "drivers", "total_cdl",
    "intrastate_drivers", "mcs150_mileage", "bipd_required_amount",
    "insurance_filings", "phone_carrier_count", "email_carrier_count",
    "address_carrier_count", "insp_total", "driver_insp", "vehicle_insp",
    "crash_total", "viol_total",
]
SAFETY_FIELDS = {
    "insp_total", "driver_insp", "vehicle_insp", "crash_total", "viol_total",
    "last_insp_date", "last_crash_date",
}
FLAG_FIELDS = [
    "property_chk", "passenger_chk", "hhg_chk", "private_auth_chk", "enterprise_chk",
    "bipd_insurance_on_file", "bond_insurance_on_file", "cargo_insurance_on_file",
    "hazmat_indicator", "general_freight", "mcs150_outdated",
]
AUTHORITY_FIELDS = [
    "common_authority_status", "contract_authority_status", "broker_authority_status",
]

CARSHIP_LETTERS = {"C", "S", "B", "R", "F", "I", "T"}
OP_LETTERS = {"A", "B", "C"}
RATING_LETTERS = {"S", "C", "U"}

RUN_STEP_COLUMN = {
    "clean": "run_clean", "violation": "run_violation",
    "vclear": "run_vclear", "dclear": "run_dclear",
}
BOARD_GAP_KEYS = {"unsafe", "crash", "hos", "maint", "drugs", "hazmat", "fitness"}

PRESET_NEEDS = {
    "history_profile": (True, False), "history_no_24": (True, False),
    "no_history_no_24": (True, False), "gap_level_3": (True, False),
    "neither_level_4": (True, False), "neither_level_9": (True, False),
    "vehicle_only_level_5": (True, False),
    "profile_seen": (False, True), "profile_unseen": (False, True),
    "filed_bus_seen": (False, True),
}

PRESET_IDS = {
    "profile", "status_a", "status_p", "insp_none", "insp_any", "vehicle_0_insp",
    "driver_only", "insp_neither", "vehicle_0", "vehicle_1_4", "vehicle_5",
    "driver_5", "vehicle_only", "power_units_1", "power_units_0", "interstate",
    "interstate_insp", "interstate_100_insp", "intrastate_c", "intrastate_c_none",
    "carship_b", "carship_b_none", "carship_c", "carship_b_letter",
    "carship_c_and_b", "carship_b_only", "carship_c_pu_insp", "carship_b_pu",
    "carship_b_insp", "carship_b_pu_insp", "carship_b_truck_insp",
    "carship_b_only_pu_insp", "unrated", "crash_any", "crash_no_insp",
    "history_profile", "history_no_24", "no_history_no_24", "gap_level_3",
    "neither_level_4", "neither_level_9", "vehicle_only_level_5", "profile_seen",
    "profile_unseen", "filed_pu_1_9999", "filed_pu_ge_10000", "filed_bus",
    "filed_bus_seen",
}

_schema_cache: dict[str, set[str]] = {}


class SearchError(ValueError):
    pass


def sql_literal(value: str) -> str:
    return value.replace("'", "''")


def repr_sql(value: str) -> str:
    return "'" + sql_literal(value) + "'"


def describe(con: duckdb.DuckDBPyConnection, path: Path) -> set[str]:
    key = str(path)
    cached = _schema_cache.get(key)
    if cached is not None:
        return cached
    rows = con.execute("DESCRIBE SELECT * FROM read_parquet(?)", [str(path)]).fetchall()
    cols = {str(row[0]) for row in rows}
    _schema_cache[key] = cols
    return cols


def source(path: Path) -> str:
    return "'" + sql_literal(str(path)) + "'"


def col_expr(prefix: str, cols: set[str], name: str, alias: str | None = None) -> str:
    as_ = alias or name
    if name not in cols:
        return f"NULL AS {as_}"
    qual = f"{prefix}." if prefix else ""
    return f"{qual}{name} AS {as_}" if alias else f"{qual}{name}"


# ---- URL decoding (useCarrierFilters.ts) ------------------------------------

def _clean_text(raw: str) -> str:
    return " ".join(raw.split())[:80]


def _parse_bound(raw: str) -> int | None:
    text = raw.strip()
    if not text:
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    if not math.isfinite(value):
        return None
    whole = math.trunc(value)
    return whole if whole >= 0 else None


def _parse_year(raw: str) -> int | None:
    text = raw.strip()
    if not re.fullmatch(r"\d{4}", text):
        return None
    year = int(text)
    return year if 1900 <= year <= 2100 else None


def _param(params: dict[str, list[str]], name: str) -> str:
    values = params.get(name) or []
    return values[-1].strip() if values else ""


def decode_predicates(params: dict[str, list[str]]) -> list[dict]:
    """Mirror decodePredicates() in useCarrierFilters.ts, in the same order."""
    out: list[dict] = []
    states = [c.strip().upper() for c in _param(params, "st.in").split(",")]
    states = [c for c in states if c in STATE_CODES]
    if states:
        out.append({"kind": "states", "values": states})

    city = _clean_text(_param(params, "city.contains"))
    if city:
        out.append({"kind": "text", "id": "city", "value": city})
    zip_ = re.sub(r"[^A-Z0-9]", "", _clean_text(_param(params, "zip.prefix")).upper())
    if zip_:
        out.append({"kind": "text", "id": "zip", "value": zip_})
    country = re.sub(r"[^A-Z]", "", _clean_text(_param(params, "country.ieq")).upper())[:2]
    if country:
        out.append({"kind": "text", "id": "country", "value": country})
    org = _clean_text(_param(params, "business_org_desc.contains"))
    if org:
        out.append({"kind": "text", "id": "business_org_desc", "value": org})

    for field in NUMBER_FIELDS:
        if field == "mcs150_mileage":
            low = _parse_bound(_param(params, "mcs150_mileage.gte"))
            high = _parse_bound(_param(params, "mcs150_mileage.lte"))
            ylow = _parse_year(_param(params, "mcs150_mileage_year.gte"))
            yhigh = _parse_year(_param(params, "mcs150_mileage_year.lte"))
            if low is not None or high is not None or ylow is not None or yhigh is not None:
                out.append({
                    "kind": "range", "field": field, "min": low, "max": high,
                    "yearMin": ylow, "yearMax": yhigh,
                })
            continue
        low = _parse_bound(_param(params, f"{field}.gte"))
        high = _parse_bound(_param(params, f"{field}.lte"))
        if low is not None or high is not None:
            if low is not None and high is not None and low > high:
                continue
            out.append({"kind": "range", "field": field, "min": low, "max": high})

    op_letters = [v.strip().upper() for v in _param(params, "op_type.in").split(",")]
    op_values = [v for v in op_letters if v in OP_LETTERS]
    if _param(params, "op_type.null") == "true":
        op_values.append("blank")
    if op_values:
        out.append({"kind": "op", "values": op_values})

    carship_letters = [v.strip().upper() for v in _param(params, "carship.has").split(",")]
    carship_values = [v for v in carship_letters if v in CARSHIP_LETTERS]
    if _param(params, "carship.null") == "true":
        carship_values.append("blank")
    if carship_values:
        out.append({"kind": "carship", "values": carship_values})

    if _param(params, "authority") == "any":
        out.append({"kind": "anyAuthority"})
    for field in AUTHORITY_FIELDS:
        if _param(params, f"{field}.null") == "true":
            out.append({"kind": "authority", "field": field, "value": "blank"})
        else:
            value = _param(params, field)
            if value in ("A", "I"):
                out.append({"kind": "authority", "field": field, "value": value})
    for field in FLAG_FIELDS:
        if _param(params, f"{field}.null") == "true":
            out.append({"kind": "flag", "field": field, "value": "blank"})
        else:
            value = _param(params, field)
            if value in ("Y", "N"):
                out.append({"kind": "flag", "field": field, "value": value})

    ratings = [v.strip().upper() for v in _param(params, "safety_rating.in").split(",")]
    rating_values = [v for v in ratings if v in RATING_LETTERS]
    if _param(params, "safety_rating.null") == "true":
        rating_values.append("unrated")
    if rating_values:
        out.append({"kind": "rating", "values": rating_values})

    statuses = [v.strip().upper() for v in _param(params, "status.in").split(",")]
    statuses = [v for v in statuses if v in ("A", "P")]
    if statuses:
        out.append({"kind": "status", "values": statuses})

    if _param(params, "oos_date.present") == "1":
        out.append({"kind": "oos", "value": "present"})
    elif _param(params, "oos_date.null") == "true":
        out.append({"kind": "oos", "value": "absent"})

    for field in ("add_date", "mcs150_date"):
        before = _param(params, f"{field}.before")
        after = _param(params, f"{field}.after")
        if re.fullmatch(r"\d{8}", before):
            out.append({"kind": "date", "field": field, "op": "before", "day": before})
        elif re.fullmatch(r"\d{8}", after):
            out.append({"kind": "date", "field": field, "op": "after", "day": after})

    for field in ("last_insp_date", "last_crash_date"):
        root = "last_insp" if field == "last_insp_date" else "last_crash"
        if _param(params, f"{root}.none") == "1":
            out.append({"kind": "age", "field": field, "op": "none"})
            continue
        within = _parse_bound(_param(params, f"{root}.within"))
        if within is not None:
            out.append({"kind": "age", "field": field, "op": "within", "days": min(within, MAX_AGE_DAYS)})
            continue
        older = _parse_bound(_param(params, f"{root}.older"))
        if older is not None:
            out.append({"kind": "age", "field": field, "op": "older", "days": min(older, MAX_AGE_DAYS)})

    def vehicle_values(name: str) -> list[str]:
        seen: list[str] = []
        for piece in _param(params, name).split(VEHICLE_PARAM_SEP):
            clean = " ".join(piece.split()).upper()[:80]
            if clean and clean not in seen:
                seen.append(clean)
        return seen[:50]

    make = vehicle_values("vehicle_make.in")
    if make:
        out.append({"kind": "vehicleList", "field": "make", "values": make})
    model = vehicle_values("vehicle_model.in")
    if model:
        out.append({"kind": "vehicleList", "field": "model", "values": model})
    bodies = vehicle_values("trailer_body.in")
    if bodies:
        out.append({"kind": "vehicleList", "field": "trailer_body", "values": bodies})

    year_min = _parse_year(_param(params, "vehicle_year.gte"))
    year_max = _parse_year(_param(params, "vehicle_year.lte"))
    if (year_min is not None or year_max is not None) and not (
        year_min is not None and year_max is not None and year_min > year_max
    ):
        out.append({"kind": "vehicleRange", "field": "year", "min": year_min, "max": year_max})

    len_min = _parse_bound(_param(params, "trailer_length.gte"))
    len_max = _parse_bound(_param(params, "trailer_length.lte"))
    low_len = None if len_min is None else min(len_min, TRAILER_LENGTH_MAX)
    high_len = None if len_max is None else min(len_max, TRAILER_LENGTH_MAX)
    if (low_len is not None or high_len is not None) and not (
        low_len is not None and high_len is not None and low_len > high_len
    ):
        out.append({"kind": "vehicleRange", "field": "trailer_length", "min": low_len, "max": high_len})

    return out


def parse_board_step(params: dict[str, list[str]]) -> dict | None:
    """Mirror parseBoardStep() in useBoardStep.ts."""
    def finite(name: str) -> float | None:
        raw = _param(params, name)
        if raw == "":
            return None
        try:
            value = float(raw)
        except ValueError:
            return None
        return value if math.isfinite(value) else None

    avg = finite("avg")
    if avg is not None:
        return {"kind": "avg", "value": avg}
    gap = _param(params, "gap")
    gapv = finite("gapv")
    if gap in BOARD_GAP_KEYS and gapv is not None:
        return {"kind": "gap", "key": gap, "value": gapv}
    run = _param(params, "run")
    runv = finite("runv")
    if run in RUN_STEP_COLUMN and runv is not None:
        return {"kind": "run", "key": run, "value": runv}
    return None


# ---- SQL text builders (carrierSql.ts) --------------------------------------

def _blank_column(column: str) -> str:
    return f"nullif(trim(cast({column} AS VARCHAR)), '') IS NULL"


def _flag_yes(column: str) -> str:
    return f"upper(trim(cast({column} AS VARCHAR))) IN ('Y', 'X')"


def _flag_no(column: str) -> str:
    return f"upper(trim(cast({column} AS VARCHAR))) = 'N'"


def _flag_blank(column: str) -> str:
    return f"upper(trim(coalesce(cast({column} AS VARCHAR), ''))) NOT IN ('Y', 'X', 'N')"


def _bound(column: str, low, high) -> list[str]:
    parts: list[str] = []
    if isinstance(low, (int, float)) and math.isfinite(low) and low >= 0:
        parts.append(f"{column} >= {int(low)}")
    if isinstance(high, (int, float)) and math.isfinite(high) and high >= 0:
        parts.append(f"{column} <= {int(high)}")
    return parts


def _utc_days_ago(days: int) -> str:
    now = datetime.now(timezone.utc)
    return datetime.fromtimestamp(now.timestamp() - days * 86400, tz=timezone.utc).strftime("%Y-%m-%d")


def _age_clause(column: str, op: str, days: int | None) -> str:
    parsed = f"CAST(try_strptime(nullif(trim(cast({column} AS VARCHAR)), ''), '%Y%m%d') AS DATE)"
    if op == "none":
        return f"{parsed} IS NULL"
    n = min(int(days), MAX_AGE_DAYS) if isinstance(days, (int, float)) and math.isfinite(days) else -1
    if n < 0:
        return "FALSE"
    cutoff = _utc_days_ago(n)
    if op == "within":
        return f"{parsed} >= DATE '{cutoff}'"
    return f"{parsed} < DATE '{cutoff}'"


def carship_has(column: str, letter: str) -> str:
    if not re.fullmatch(r"[A-Z]", letter or ""):
        raise SearchError(f"Invalid carship letter: {letter}")
    return f"(';' || upper(trim(cast({column} AS VARCHAR))) || ';') LIKE '%;{sql_literal(letter)};%'"


def _predicate_uses_safety(predicate: dict) -> bool:
    return (predicate["kind"] == "range" and predicate["field"] in SAFETY_FIELDS) or predicate["kind"] == "age"


def _predicate_uses_vehicles(predicate: dict) -> bool:
    return predicate["kind"] in ("vehicleList", "vehicleRange")


def census_clauses(predicates: list[dict], prefix: str) -> list[str]:
    clauses: list[str] = []
    for p in predicates:
        kind = p["kind"]
        if kind == "states":
            col = f"{prefix}st"
            values = p["values"]
            if len(values) == 1:
                clauses.append(f"{col} = '{sql_literal(values[0])}'")
            elif values:
                clauses.append(f"{col} IN ({', '.join(repr_sql(v) for v in values)})")
        elif kind == "text":
            column = f"{prefix}{p['id']}"
            value = sql_literal(p["value"].upper())
            if p["id"] in ("city", "business_org_desc"):
                clauses.append(f"UPPER({column}) LIKE '%{value}%'")
            elif p["id"] == "zip":
                cleaned = sql_literal(re.sub(r"[^A-Z0-9]", "", p["value"].upper()))
                clauses.append(f"UPPER(trim(cast({column} AS VARCHAR))) LIKE '{cleaned}%'")
            elif p["id"] == "country":
                clauses.append(f"UPPER(trim(cast({column} AS VARCHAR))) = '{sql_literal(p['value'])}'")
        elif kind == "range" and not _predicate_uses_safety(p):
            clauses.extend(_bound(f"{prefix}{p['field']}", p.get("min"), p.get("max")))
            if p["field"] == "mcs150_mileage" and (p.get("yearMin") is not None or p.get("yearMax") is not None):
                year = f"try_cast(nullif(trim(cast({prefix}mcs150_mileage_year AS VARCHAR)), '') AS INTEGER)"
                clauses.extend(_bound(year, p.get("yearMin"), p.get("yearMax")))
        elif kind == "carship":
            column = f"{prefix}carship"
            parts = [carship_has(column, v) for v in p["values"] if v != "blank"]
            if "blank" in p["values"]:
                parts.append(_blank_column(column))
            if parts:
                clauses.append(parts[0] if len(parts) == 1 else "(" + " OR ".join(parts) + ")")
        elif kind == "op":
            column = f"{prefix}op_type"
            letters = [repr_sql(v) for v in p["values"] if v != "blank"]
            parts = []
            if len(letters) == 1:
                parts.append(f"upper(trim(cast({column} AS VARCHAR))) = {letters[0]}")
            elif len(letters) > 1:
                parts.append(f"upper(trim(cast({column} AS VARCHAR))) IN ({', '.join(letters)})")
            if "blank" in p["values"]:
                parts.append(_blank_column(column))
            if parts:
                clauses.append(parts[0] if len(parts) == 1 else "(" + " OR ".join(parts) + ")")
        elif kind == "authority":
            column = f"{prefix}{p['field']}"
            if p["value"] == "blank":
                clauses.append(_blank_column(column))
            else:
                clauses.append(f"upper(trim(cast({column} AS VARCHAR))) = '{sql_literal(p['value'])}'")
        elif kind == "anyAuthority":
            clauses.append(
                f"({prefix}common_authority_status = 'A' OR {prefix}contract_authority_status = 'A' "
                f"OR {prefix}broker_authority_status = 'A')"
            )
        elif kind == "flag":
            column = f"{prefix}{p['field']}"
            if p["value"] == "Y":
                clauses.append(_flag_yes(column))
            elif p["value"] == "N":
                clauses.append(_flag_no(column))
            else:
                clauses.append(_flag_blank(column))
        elif kind == "rating":
            column = f"{prefix}safety_rating"
            letters = [repr_sql(v) for v in p["values"] if v != "unrated"]
            parts = []
            if len(letters) == 1:
                parts.append(f"upper(trim(cast({column} AS VARCHAR))) = {letters[0]}")
            elif len(letters) > 1:
                parts.append(f"upper(trim(cast({column} AS VARCHAR))) IN ({', '.join(letters)})")
            if "unrated" in p["values"]:
                parts.append(f"upper(trim(coalesce(cast({column} AS VARCHAR), ''))) IN ('', 'NONE')")
            if parts:
                clauses.append(parts[0] if len(parts) == 1 else "(" + " OR ".join(parts) + ")")
        elif kind == "status":
            column = f"{prefix}status"
            letters = [repr_sql(v) for v in p["values"]]
            if len(letters) == 1:
                clauses.append(f"upper(trim(cast({column} AS VARCHAR))) = {letters[0]}")
            else:
                clauses.append(f"upper(trim(cast({column} AS VARCHAR))) IN ({', '.join(letters)})")
        elif kind == "oos":
            column = f"{prefix}oos_date"
            clauses.append(f"NOT ({_blank_column(column)})" if p["value"] == "present" else _blank_column(column))
        elif kind == "date":
            if not re.fullmatch(r"\d{8}", p.get("day", "")):
                raise SearchError(f"Invalid date filter day: {p.get('day')}")
            normalized = f"replace(substr(trim(cast({prefix}{p['field']} AS VARCHAR)), 1, 10), '-', '')"
            cmp_ = "<=" if p["op"] == "before" else ">="
            clauses.append(f"(regexp_matches({normalized}, '^[0-9]{{8}}$') AND {normalized} {cmp_} '{p['day']}')")
    return clauses


def safety_clauses(predicates: list[dict], prefix: str) -> list[str]:
    clauses: list[str] = []
    for p in predicates:
        if p["kind"] == "range" and _predicate_uses_safety(p):
            clauses.extend(_bound(f"{prefix}{p['field']}", p.get("min"), p.get("max")))
        elif p["kind"] == "age":
            clauses.append(_age_clause(f"{prefix}{p['field']}", p["op"], p.get("days")))
    return clauses


VEHICLE_LIST_COLUMN = {"make": "makes", "model": "models", "trailer_body": "trailer_bodies"}
VEHICLE_RANGE_COLUMN = {"year": "years", "trailer_length": "trailer_lengths"}
VEHICLE_COLUMNS = ["dot", "makes", "models", "years", "trailer_bodies", "trailer_lengths"]


def vehicle_clauses(predicates: list[dict], dot_expr: str, vehicle_source: str) -> list[str]:
    clauses: list[str] = []
    for p in predicates:
        if p["kind"] == "vehicleList":
            column = VEHICLE_LIST_COLUMN[p["field"]]
            values = [repr_sql(v) for v in p["values"]]
            if not values:
                continue
            list_sql = f"[{values[0]}]" if len(values) == 1 else f"[{', '.join(values)}]"
            clauses.append(f"{dot_expr} IN (SELECT dot FROM {vehicle_source} WHERE list_has_any({column}, {list_sql}))")
        elif p["kind"] == "vehicleRange":
            column = VEHICLE_RANGE_COLUMN[p["field"]]
            bounds: list[str] = []
            low, high = p.get("min"), p.get("max")
            if isinstance(low, (int, float)) and math.isfinite(low):
                bounds.append(f"list_max({column}) >= {int(low)}")
            if isinstance(high, (int, float)) and math.isfinite(high):
                edge = int(high) + 1
                if 1 <= edge <= 4000:
                    bounds.append(f"list_min({column}) < {edge}")
            if bounds:
                clauses.append(
                    f"{dot_expr} IN (SELECT dot FROM {vehicle_source} WHERE {column} IS NOT NULL AND {' AND '.join(bounds)})"
                )
    return clauses


# ---- Snapshot presets (useSnapshotPresets.ts) --------------------------------

def snapshot_preset_sql(preset: str, dot: str, urls: dict[str, str | None], census: str) -> str:
    if preset not in PRESET_IDS:
        raise SearchError(f"Unknown snapshot preset {preset}.")

    def safety_count(col: str) -> str:
        return f"coalesce((SELECT s.{col} FROM {urls['safety']} s WHERE s.dot_number = {dot}), 0)"

    def history_window() -> str:
        return f"(SELECT min(last_insp_date) FROM {urls['safety']} WHERE insp_total > 0 AND last_insp_date IS NOT NULL)"

    def history_exists(extra: str = "") -> str:
        if not urls.get("history"):
            raise SearchError("This snapshot has no inspections_history file, so that preset cannot run.")
        return f"EXISTS (SELECT 1 FROM {urls['history']} h WHERE h.dot = {dot}{extra})"

    def roadside_exists() -> str:
        if not urls.get("roadside"):
            raise SearchError("This snapshot has no roadside_units file, so that preset cannot run.")
        return f"EXISTS (SELECT 1 FROM {urls['roadside']} r WHERE r.dot = {dot})"

    insp = safety_count("insp_total")
    vehicle = safety_count("vehicle_insp")
    driver = safety_count("driver_insp")
    crash = safety_count("crash_total")

    def col(name: str) -> str:
        return f"{census}{name}"

    if preset == "profile":
        return "TRUE"
    static = {
        "status_a": f"{col('status')} = 'A'",
        "status_p": f"{col('status')} = 'P'",
        "insp_none": f"{insp} = 0",
        "insp_any": f"{insp} >= 1",
        "vehicle_0_insp": f"{insp} >= 1 AND {vehicle} = 0",
        "driver_only": f"{vehicle} = 0 AND {driver} >= 1",
        "insp_neither": f"{insp} >= 1 AND {vehicle} = 0 AND {driver} = 0",
        "vehicle_0": f"{vehicle} = 0",
        "vehicle_1_4": f"{vehicle} BETWEEN 1 AND 4",
        "vehicle_5": f"{vehicle} >= 5",
        "driver_5": f"{driver} >= 5",
        "vehicle_only": f"{vehicle} >= 1 AND {driver} = 0",
        "power_units_1": f"{col('power_units')} = 1",
        "power_units_0": f"{col('power_units')} = 0",
        "interstate": f"{col('op_type')} = 'A'",
        "interstate_insp": f"{col('op_type')} = 'A' AND {insp} >= 1",
        "interstate_100_insp": f"{col('op_type')} = 'A' AND {col('power_units')} >= 100 AND {insp} >= 1",
        "intrastate_c": f"{col('op_type')} = 'C'",
        "intrastate_c_none": f"{col('op_type')} = 'C' AND {insp} = 0",
        "carship_b": f"{col('carship')} = 'B'",
        "carship_b_none": f"{col('carship')} = 'B' AND {insp} = 0",
        "carship_c": carship_has(col("carship"), "C"),
        "carship_b_letter": carship_has(col("carship"), "B"),
        "carship_c_and_b": f"{carship_has(col('carship'), 'C')} AND {carship_has(col('carship'), 'B')}",
        "carship_b_only": f"{carship_has(col('carship'), 'B')} AND NOT {carship_has(col('carship'), 'C')}",
        "carship_c_pu_insp": f"{carship_has(col('carship'), 'C')} AND {col('power_units')} >= 1 AND {insp} >= 1",
        "carship_b_pu": f"{carship_has(col('carship'), 'B')} AND {col('power_units')} >= 1",
        "carship_b_insp": f"{carship_has(col('carship'), 'B')} AND {insp} >= 1",
        "carship_b_pu_insp": f"{carship_has(col('carship'), 'B')} AND {col('power_units')} >= 1 AND {insp} >= 1",
        "carship_b_truck_insp": f"{carship_has(col('carship'), 'B')} AND {col('truck_units')} >= 1 AND {insp} >= 1",
        "carship_b_only_pu_insp": (
            f"{carship_has(col('carship'), 'B')} AND NOT {carship_has(col('carship'), 'C')} "
            f"AND {col('power_units')} >= 1 AND {insp} >= 1"
        ),
        "unrated": f"({col('safety_rating')} IS NULL OR trim(cast({col('safety_rating')} AS VARCHAR)) = '')",
        "crash_any": f"{crash} > 0",
        "crash_no_insp": f"{crash} > 0 AND {insp} = 0",
        "filed_pu_1_9999": f"{col('power_units')} BETWEEN 1 AND 9999",
        "filed_pu_ge_10000": f"{col('power_units')} >= 10000",
        "filed_bus": f"{col('bus_units')} > 0",
    }
    if preset in static:
        return static[preset]
    if preset == "filed_bus_seen":
        return f"{col('bus_units')} > 0 AND {roadside_exists()}"
    if preset == "history_profile":
        return history_exists()
    if preset == "history_no_24":
        return f"{insp} = 0 AND {history_exists()}"
    if preset == "no_history_no_24":
        return f"{insp} = 0 AND NOT {history_exists()}"
    if preset == "gap_level_3":
        return f"{driver} >= 1 AND {vehicle} = 0 AND {history_exists(f' AND h.lvl = 3 AND h.date >= CAST({history_window()} AS INTEGER)')}"
    if preset == "neither_level_4":
        return f"{insp} >= 1 AND {vehicle} = 0 AND {driver} = 0 AND {history_exists(f' AND h.lvl = 4 AND h.date >= CAST({history_window()} AS INTEGER)')}"
    if preset == "neither_level_9":
        return f"{insp} >= 1 AND {vehicle} = 0 AND {driver} = 0 AND {history_exists(f' AND h.lvl = 9 AND h.date >= CAST({history_window()} AS INTEGER)')}"
    if preset == "vehicle_only_level_5":
        return f"{vehicle} >= 1 AND {driver} = 0 AND {history_exists(f' AND h.lvl = 5 AND h.date >= CAST({history_window()} AS INTEGER)')}"
    if preset == "profile_seen":
        return roadside_exists()
    if preset == "profile_unseen":
        return f"NOT {roadside_exists()}"
    raise SearchError(f"Unknown snapshot preset {preset}.")


# ---- Board steps (useDuckDB.ts boardStepClause) -----------------------------

def file_point_sql(oos: str, insp: str, rate: str, pooled: str) -> str:
    return f"""CASE
    WHEN {insp} IS NULL OR {insp} < 1 OR {pooled} IS NULL THEN NULL
    WHEN {insp} < {FILE_POINTS_FLOOR} AND {oos} IS NULL AND {rate} IS NULL THEN NULL
    WHEN {insp} < {FILE_POINTS_FLOOR} THEN round({pooled} - (100.0 * (coalesce({oos}, 0) + ({FILE_POINTS_FLOOR}.0 - {insp}) * ({pooled} / 100.0)) / {FILE_POINTS_FLOOR}.0), 1)
    ELSE round({pooled} - {rate}, 1)
  END"""


def _pooled_rate_sql(safety: str, oos: str, insp: str) -> str:
    return f"(SELECT 100.0 * sum({oos}) FILTER (WHERE {insp} > 0) / nullif(sum({insp}) FILTER (WHERE {insp} > 0), 0) FROM {safety})"


def _mean_file_points_sql(prefix: str, vehicle_pooled: str, driver_pooled: str) -> str:
    vehicle = file_point_sql(f"{prefix}vehicle_oos", f"{prefix}vehicle_insp", f"{prefix}vehicle_oos_rate", vehicle_pooled)
    driver = file_point_sql(f"{prefix}driver_oos", f"{prefix}driver_insp", f"{prefix}driver_oos_rate", driver_pooled)
    return f"CASE WHEN ({vehicle}) IS NULL OR ({driver}) IS NULL THEN NULL ELSE round((({vehicle}) + ({driver})) / 2, 1) END"


def _num(value: float) -> str:
    if not math.isfinite(value):
        raise SearchError("Category pool rate is not a number")
    return repr(float(value))


class Directory:
    """Files of one published generation and the small JSON files it carries."""

    def __init__(self, path: Path):
        self.path = path
        self._json: dict[str, dict | None] = {}

    def file(self, name: str) -> Path:
        return self.path / name

    def has(self, name: str) -> bool:
        return self.file(name).is_file()

    def parquet(self, name: str) -> str | None:
        return source(self.file(name)) if self.has(name) else None

    def read_json(self, name: str) -> dict | None:
        if name not in self._json:
            try:
                self._json[name] = json.loads(self.file(name).read_text())
            except (OSError, json.JSONDecodeError):
                self._json[name] = None
        return self._json[name]


def board_step_clause(directory: Directory, step: dict | None, dot_expr: str) -> str:
    if not step:
        return ""
    value = _num(float(step["value"]))
    signals = directory.parquet("carrier_signals.parquet")
    if step["kind"] == "avg":
        if signals:
            return f"{dot_expr} IN (SELECT dot FROM {signals} WHERE round(fp_avg, 1) = {value})"
        safety = directory.parquet("safety.parquet")
        if not safety:
            raise SearchError("This snapshot has no safety file, so that step cannot run.")
        vehicle = file_point_sql("s.vehicle_oos", "s.vehicle_insp", "s.vehicle_oos_rate", "pool.vehicle_rate")
        driver = file_point_sql("s.driver_oos", "s.driver_insp", "s.driver_oos_rate", "pool.driver_rate")
        return (
            f"{dot_expr} IN (WITH pool AS ("
            f"SELECT 100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate, "
            f"100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate "
            f"FROM {safety}) SELECT s.dot_number FROM {safety} s CROSS JOIN pool "
            f"WHERE ({vehicle}) IS NOT NULL AND ({driver}) IS NOT NULL AND round((({vehicle}) + ({driver})) / 2, 1) = {value})"
        )
    if step["kind"] == "run":
        column = RUN_STEP_COLUMN[step["key"]]
        if not signals:
            raise SearchError("This snapshot cannot list that shared inspection-run step.")
        return f"{dot_expr} IN (SELECT dot FROM {signals} WHERE {column} = {value})"

    safety = directory.parquet("safety.parquet")
    details = directory.parquet("carriers_details.parquet")
    pool_json = directory.read_json("category_pool.json")
    stats = directory.read_json("snapshot_stats.json")
    crash_rate = stats.get("pool", {}).get("crashRate") if isinstance(stats, dict) else None
    if not safety or not details or not signals or not pool_json or crash_rate is None:
        raise SearchError("This snapshot cannot list that shared gap step.")
    stops = float(pool_json.get("stops") or 0)
    if stops < 1:
        raise SearchError("This snapshot cannot list that shared gap step.")
    rates = {
        key: _num(100.0 * float(pool_json.get(key) or 0) / stops)
        for key in ("unsafe", "hos", "maint", "drugs", "hazmat", "fitness")
    }
    rates["crash"] = _num(float(crash_rate))
    key = step["key"]
    if key not in rates:
        raise SearchError("This snapshot cannot list that shared gap step.")
    rate = rates[key]
    hits = "f.crash_total" if key == "crash" else f"s.cat_{key}"
    denom = "f.insp_total" if key == "crash" else "s.cat_stops"
    share = (
        f"CASE WHEN {denom} >= 5 THEN 100.0 * coalesce({hits}, 0) / {denom} "
        f"ELSE 100.0 * (coalesce({hits}, 0) + (5 - {denom}) * ({rate} / 100.0)) / 5 END"
    )
    gap = f"CASE WHEN {denom} IS NULL OR {denom} < 1 THEN NULL ELSE round(({rate} - ({share})) * 10) / 10 END"
    return f"""{dot_expr} IN (
    WITH details AS (
      SELECT dot, power_units FROM (
        SELECT dot, power_units,
          row_number() OVER (
            PARTITION BY dot
            ORDER BY CASE status WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,
              mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
          ) AS rn
        FROM {details}
        WHERE status IN ('A', 'P')
      ) WHERE rn = 1
    ),
    safety_one AS (
      SELECT dot, insp_total, crash_total, vehicle_insp FROM (
        SELECT dot_number AS dot, insp_total, crash_total, vehicle_insp,
          row_number() OVER (PARTITION BY dot_number ORDER BY dot_number) AS rn
        FROM {safety}
      ) WHERE rn = 1
    ),
    universe AS (
      SELECT dot_number AS dot FROM {safety}
      UNION
      SELECT dot FROM {signals}
    )
    SELECT u.dot
    FROM universe u
    JOIN details d ON d.dot = u.dot
    LEFT JOIN safety_one f ON f.dot = u.dot
    LEFT JOIN {signals} s ON s.dot = u.dot
    WHERE NOT (
        coalesce(d.power_units, 0) >= 100
        AND coalesce(s.vin_seen, 0) * 100 < coalesce(d.power_units, 0)
        AND coalesce(f.vehicle_insp, 0) * 10 < coalesce(d.power_units, 0)
      )
      AND {gap} = {value}
  )"""


# ---- Profile query builders (useDuckDB.ts) ----------------------------------

def _sort_expression(sort: dict, scope: str, safety_source: str) -> str:
    d = "joined" if scope == "joined" else "c"
    sp = "" if scope == "joined" else "s."
    key = sort["key"]
    if key == "carrier":
        return f"{d}.name"
    if key == "dot":
        return f"{d}.dot"
    if key == "mc":
        return f"coalesce({d}.mc, 0)"
    if key == "fleet":
        return f"coalesce({d}.power_units, 0)"
    if key == "drivers":
        return f"coalesce({d}.drivers, 0)"
    if key == "cdl":
        return f"coalesce({d}.total_cdl, 0)"
    if key == "add_date":
        return f"try_strptime(nullif(trim(cast({d}.add_date AS VARCHAR)), ''), '%Y%m%d')"
    if key == "mcs150":
        return f"try_strptime(nullif(trim(cast({d}.mcs150_date AS VARCHAR)), ''), '%Y%m%d')"
    if key == "crash":
        return f"coalesce({sp}crash_total, 0)"
    if key == "safety":
        return f"coalesce({sp}insp_total, 0)"
    if key == "last_insp":
        return f"try_strptime(nullif(trim(cast({sp}last_insp_date AS VARCHAR)), ''), '%Y%m%d')"
    if key == "filepoints":
        return _mean_file_points_sql(
            sp,
            _pooled_rate_sql(safety_source, "vehicle_oos", "vehicle_insp"),
            _pooled_rate_sql(safety_source, "driver_oos", "driver_insp"),
        )
    return f"coalesce({d}.power_units, 0)"


def _sort_needs_safety(sort: dict | None) -> bool:
    return bool(sort) and sort["key"] in ("crash", "safety", "filepoints", "last_insp")


def _sort_nulls(sort: dict | None) -> str:
    if not sort:
        return ""
    return " NULLS LAST" if sort["key"] in ("filepoints", "last_insp", "add_date", "mcs150") else ""


def _profile_projection(dcols: set[str]) -> str:
    names = list(dict.fromkeys(name for name, _alias in DETAIL_COLUMNS))
    return ", ".join(f'c."{name}"' for name in names if name in dcols)


def _oos_marker(dcols: set[str]) -> str:
    return (
        f", '{'present' if 'oos_date' in dcols else 'missing'}' AS oos_col_present"
        f", '{'present' if 'mail_street' in dcols else 'missing'}' AS mailing_cols_present"
        f", '{'present' if 'classdef' in dcols else 'missing'}' AS census_profile_cols_present"
    )


def _build_safety_filtered_query(
    details_source: str, safety_source: str, dcols: set[str], scols: set[str],
    where_clause: str, order_by_clause: str, limit: int, offset: int,
    with_total: bool, sort: dict | None, safety_where: str, oos_marker: str,
) -> str:
    safe_limit = max(1, min(1000, int(limit)))
    offset_clause = f"OFFSET {max(0, int(offset))}" if offset > 0 else ""
    direction = "ASC" if sort and sort["direction"] == "asc" else "DESC"
    nulls = _sort_nulls(sort)
    is_file_points = bool(sort) and sort["key"] == "filepoints"
    pool_cte = ""
    if is_file_points:
        pool_cte = (
            "pool AS (SELECT 100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate, "
            "100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate "
            f"FROM {safety_source}),"
        )
    mean = f", {_mean_file_points_sql('', 'pool.vehicle_rate', 'pool.driver_rate')} AS mean_file_points" if is_file_points else ""
    pool_join = "CROSS JOIN pool" if is_file_points else ""
    safety_select = ", ".join(col_expr("s", scols, n) for n in SAFETY_COLUMNS)
    projected = _profile_projection(dcols)
    safety_aliased = ", ".join(f'"{n}"' for n in SAFETY_COLUMNS)
    detail_joined = ", ".join(col_expr("joined", dcols, n, a) for n, a in DETAIL_COLUMNS)
    if is_file_points:
        order = f"ORDER BY mean_file_points {direction} NULLS LAST, joined.dot ASC"
    elif sort:
        tail = "" if sort["key"] == "dot" else ", joined.dot ASC"
        order = f"ORDER BY {_sort_expression(sort, 'joined', safety_source)} {direction}{nulls}{tail}"
    else:
        rank = re.sub(r"^\s*ORDER BY\s*", "", order_by_clause, flags=re.I).strip()
        rank = re.sub(r"\bc\.", "joined.", rank)
        order = f"ORDER BY {rank}" if rank else ""
    total_tail = ",\n      match_total" if with_total else ""
    total_sel = ",\n        count(*) OVER () AS match_total" if with_total else ""
    return f"""
    WITH {pool_cte} matched AS (
      SELECT {projected}
      FROM {details_source} c
      {where_clause}
    ), joined_rows AS (
      SELECT c.*, {safety_select}{mean}
      FROM matched c
      LEFT JOIN {safety_source} s ON c.dot = s.dot_number
      {pool_join}
    ), filtered AS (
      SELECT *{total_sel}
      FROM joined_rows
      WHERE {safety_where}
    )
    SELECT
      {detail_joined}{oos_marker},
      {safety_aliased}{total_tail}
    FROM filtered AS joined
    {order}
    LIMIT {safe_limit}
    {offset_clause}
  """


def build_profile_query(
    details_source: str, safety_source: str, dcols: set[str], scols: set[str],
    where_clause: str, order_by_clause: str, limit: int, offset: int = 0,
    with_total: bool = False, sort: dict | None = None, safety_where: str = "",
) -> str:
    s = ", ".join(col_expr("s", scols, n) for n in SAFETY_COLUMNS)
    safe_limit = max(1, min(1000, int(limit)))
    offset_clause = f"OFFSET {int(offset)}" if offset > 0 else ""
    oos_marker = _oos_marker(dcols)
    detail_select = ", ".join(col_expr("c", dcols, n, a) for n, a in DETAIL_COLUMNS) + oos_marker
    rank = re.sub(r"^\s*ORDER BY\s*", "", order_by_clause, flags=re.I).strip()
    direction = "ASC" if sort and sort["direction"] == "asc" else "DESC"
    nulls = _sort_nulls(sort)
    if safety_where.strip():
        return _build_safety_filtered_query(
            details_source, safety_source, dcols, scols, where_clause,
            order_by_clause, limit, offset, with_total, sort, safety_where, oos_marker,
        )
    details_sort = ""
    joined_sort = ""
    if sort:
        tail = "" if sort["key"] == "dot" else ", c.dot ASC"
        details_sort = f"{_sort_expression(sort, 'details', safety_source)} {direction}{nulls}{tail}"
        jtail = "" if sort["key"] == "dot" else ", joined.dot ASC"
        joined_sort = f"{_sort_expression(sort, 'joined', safety_source)} {direction}{nulls}{jtail}"
    page_order = f"ORDER BY {details_sort}" if sort else order_by_clause
    if sort:
        outer_order = f"ORDER BY {joined_sort if _sort_needs_safety(sort) else details_sort}"
    else:
        outer_order = f"ORDER BY {rank}" if rank else ""

    if sort and sort["key"] == "filepoints":
        safety_aliased = ", ".join(f'"{n}"' for n in SAFETY_COLUMNS)
        mean = _mean_file_points_sql("", "pool.vehicle_rate", "pool.driver_rate")
        detail_joined = ", ".join(col_expr("joined", dcols, n, a) for n, a in DETAIL_COLUMNS)
        total_joined = ",\n        count(*) OVER () AS match_total" if with_total else ""
        total_tail = ",\n      match_total" if with_total else ""
        return f"""
    WITH pool AS (
      SELECT
        100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
        100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
      FROM {safety_source}
    ), matched AS (
      SELECT {_profile_projection(dcols)} FROM {details_source} c
      {where_clause}
    ), joined AS (
      SELECT c.*, {s}{total_joined},
        {mean} AS mean_file_points
      FROM matched c
      LEFT JOIN {safety_source} s ON c.dot = s.dot_number
      CROSS JOIN pool
    )
    SELECT
      {detail_joined}{oos_marker},
      {safety_aliased}{total_tail}
    FROM joined
    ORDER BY mean_file_points {direction} NULLS LAST, joined.dot ASC
    LIMIT {safe_limit}
    {offset_clause}
  """
    if sort and _sort_needs_safety(sort):
        safety_aliased = ", ".join(f'"{n}"' for n in SAFETY_COLUMNS)
        detail_joined = ", ".join(col_expr("joined", dcols, n, a) for n, a in DETAIL_COLUMNS)
        total_joined = ",\n        count(*) OVER () AS match_total" if with_total else ""
        total_tail = ",\n      match_total" if with_total else ""
        return f"""
    WITH matched AS (
      SELECT {_profile_projection(dcols)}
      FROM {details_source} c
      {where_clause}
    ), joined AS (
      SELECT
        c.*,
        {s}{total_joined}
      FROM matched c
      LEFT JOIN {safety_source} s ON c.dot = s.dot_number
    )
    SELECT
      {detail_joined}{oos_marker},
      {safety_aliased}{total_tail}
    FROM joined
    ORDER BY {joined_sort}
    LIMIT {safe_limit}
    {offset_clause}
  """
    if with_total:
        return f"""
    WITH matched AS (
      SELECT {_profile_projection(dcols)}, count(*) OVER () AS match_total
      FROM {details_source} c
      {where_clause}
    ), paged AS (
      SELECT *
      FROM matched c
      {page_order}
      LIMIT {safe_limit}
      {offset_clause}
    )
    SELECT
      {detail_select},
      {s},
      match_total
    FROM paged c
    LEFT JOIN {safety_source} s ON c.dot = s.dot_number
    {outer_order}
  """
    return f"""
    WITH matched AS (
      SELECT {_profile_projection(dcols)}
      FROM {details_source} c
      {where_clause}
    ), paged AS (
      SELECT *
      FROM matched c
      {page_order}
      LIMIT {safe_limit}
      {offset_clause}
    )
    SELECT
      {detail_select},
      {s}
    FROM paged c
    LEFT JOIN {safety_source} s ON c.dot = s.dot_number
    {outer_order}
  """


# ---- Row shape (mapCarrierRow) ----------------------------------------------

def _text(value) -> str | None:
    if value is None or value == "":
        return None
    return str(value)


def _number(value) -> int | float | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return int(value)
    number = float(value)
    if not math.isfinite(number):
        return None
    return int(number) if number.is_integer() else number


def _zero(value) -> int | float:
    number = _number(value)
    return 0 if number is None else number


def map_carrier_row(row: dict) -> dict:
    out: dict = {
        "dot": int(row.get("dot") or 0),
        "mc": int(row["mc"]) if row.get("mc") else None,
        "name": str(row.get("name") or ""),
        "dba": _text(row.get("dba")),
        "status": str(row.get("status") or "A"),
    }
    for key in (
        "street", "city", "st", "zip", "country", "phone", "fax", "cell_phone", "email",
        "officer_1", "officer_2", "mail_street", "mail_city", "mail_st", "mail_zip",
        "mail_country",
    ):
        out[key] = _text(row.get(key))
    out["trucks"] = _zero(row.get("trucks"))
    out["power_units"] = _zero(row.get("power_units"))
    out["truck_units"] = _zero(row.get("truck_units"))
    out["bus_units"] = _number(row.get("bus_units"))
    out["carship"] = _text(row.get("carship"))
    out["business_org_desc"] = _text(row.get("business_org_desc"))
    out["drivers"] = _zero(row.get("drivers"))
    out["total_cdl"] = _zero(row.get("total_cdl"))
    out["intrastate_drivers"] = _number(row.get("intrastate_drivers"))
    out["mcs150_date"] = _text(row.get("mcs150_date"))
    out["add_date"] = _text(row.get("add_date"))
    out["mcs150_mileage"] = _number(row.get("mcs150_mileage"))
    out["mcs150_mileage_year"] = _text(row.get("mcs150_mileage_year"))
    out["op_type"] = _text(row.get("op_type"))
    for key in ("safety_rating", "safety_rating_date", "review_date", "review_type",
                "hazmat_indicator", "general_freight"):
        out[key] = _text(row.get(key))
    for key in ("common_auth", "contract_auth", "broker_auth", "property_chk",
                "passenger_chk", "hhg_chk", "private_auth_chk", "enterprise_chk",
                "bipd_on_file", "bipd_required"):
        out[key] = _text(row.get(key))
    out["bipd_required_amount"] = _number(row.get("bipd_required_amount"))
    for key in ("bond_on_file", "bond_required", "cargo_on_file", "cargo_required"):
        out[key] = _text(row.get(key))
    # Bulk datasets do not carry official operating permission.
    out["allowed_to_operate"] = None
    out["mcs150_outdated"] = _text(row.get("mcs150_outdated"))
    out["oos_date"] = _text(row.get("oos_date"))
    out["oos_col_present"] = str(row.get("oos_col_present") or "present") != "missing"
    out["mailing_cols_present"] = str(row.get("mailing_cols_present") or "missing") != "missing"
    out["census_profile_cols_present"] = str(row.get("census_profile_cols_present") or "missing") != "missing"
    for name, _source_name, kind, _category, _title in CENSUS_COMPANY_FIELDS:
        value = row.get(name)
        if kind == "text":
            out[name] = None if value is None or value == "" else str(value)
        else:
            out[name] = _number(value)
    out["oos_reason"] = _text(row.get("oos_reason"))
    out["oos_rescinded_date"] = _text(row.get("oos_rescinded_date"))
    out["oos_unknown_date_orders"] = _number(row.get("oos_unknown_date_orders"))
    out["auth_revocations"] = _zero(row.get("auth_revocations"))
    out["insurance_filings"] = _number(row.get("insurance_filings"))
    out["live_census"] = row.get("live_census") is True
    for key in ("driver_oos", "vehicle_oos", "hazmat_oos", "driver_insp",
                "vehicle_insp", "hazmat_insp"):
        out[key] = _zero(row.get(key))
    for key in ("driver_oos_rate", "vehicle_oos_rate", "hazmat_oos_rate",
                "nat_driver_oos_avg", "nat_vehicle_oos_avg", "nat_hazmat_oos_avg"):
        out[key] = _number(row.get(key))
    out["nat_avg_year"] = _text(row.get("nat_avg_year"))
    out["insp_total"] = _zero(row.get("insp_total"))
    out["viol_total"] = _zero(row.get("viol_total"))
    for key in ("driver_viol_total", "vehicle_viol_total", "hazmat_viol_total"):
        out[key] = _number(row.get(key))
    for key in ("crash_total", "crash_fatal", "crash_injury", "crash_tow"):
        out[key] = _zero(row.get(key))
    out["crash_older"] = _number(row.get("crash_older"))
    out["last_crash_date"] = _text(row.get("last_crash_date"))
    out["last_insp_date"] = _text(row.get("last_insp_date"))
    for key in ("phone_carrier_count", "email_carrier_count", "address_carrier_count",
                "phone_inactive_count", "email_inactive_count", "address_inactive_count"):
        out[key] = _number(row.get(key))
    for key in ("insight_phone_key", "insight_email_key", "insight_address_key"):
        out[key] = _text(row.get(key))
    return out


def map_inactive_row(row: dict) -> dict:
    """lookupMissedRegistration: an inactive census row, shown as its own profile."""
    out: dict = {key: None for key in map_carrier_row({"dot": 1, "name": "x"}).keys()}
    out.update({
        "dot": int(row.get("dot") or 0),
        "mc": _number(row.get("mc")),
        "name": _text(row.get("legal_name")) or "(NAME NOT ON FILE)",
        "dba": _text(row.get("dba_name")),
        "status": str(row.get("status") or "").strip().upper(),
        "street": _text(row.get("phy_street")),
        "city": _text(row.get("phy_city")),
        "st": _text(row.get("phy_state")),
        "zip": _text(row.get("phy_zip")),
        "country": _text(row.get("phy_country")) or "US",
        "phone": _text(row.get("phone")),
        "fax": _text(row.get("fax")),
        "cell_phone": _text(row.get("cell_phone")),
        "email": _text(row.get("email_address")),
        "officer_1": _text(row.get("company_officer_1")),
        "officer_2": _text(row.get("company_officer_2")),
        "mail_street": _text(row.get("carrier_mailing_street")),
        "mail_city": _text(row.get("carrier_mailing_city")),
        "mail_st": _text(row.get("carrier_mailing_state")),
        "mail_zip": _text(row.get("carrier_mailing_zip")),
        "mail_country": _text(row.get("carrier_mailing_country")),
        "trucks": _number(row.get("power_units")) or 0,
        "power_units": _number(row.get("power_units")) or 0,
        "truck_units": _number(row.get("truck_units")) or 0,
        "bus_units": _number(row.get("bus_units")),
        "carship": _text(row.get("carship")),
        "business_org_desc": _text(row.get("business_org_desc")),
        "drivers": _number(row.get("total_drivers")) or 0,
        "total_cdl": _number(row.get("total_cdl")) or 0,
        "intrastate_drivers": _number(row.get("total_intrastate_drivers")),
        "mcs150_date": _text(row.get("mcs150_date")),
        "add_date": _text(row.get("add_date")),
        "mcs150_mileage": _number(row.get("mcs150_mileage")),
        "mcs150_mileage_year": _text(row.get("mcs150_mileage_year")),
        "op_type": _text(row.get("carrier_operation")),
        "safety_rating": _text(row.get("safety_rating")),
        "safety_rating_date": _text(row.get("safety_rating_date")),
        "review_date": _text(row.get("review_date")),
        "review_type": _text(row.get("review_type")),
        "hazmat_indicator": _text(row.get("hm_ind")),
        "general_freight": _text(row.get("crgo_genfreight")),
        "oos_col_present": False,
        "mailing_cols_present": False,
        "census_profile_cols_present": False,
        "live_census": True,
        "auth_revocations": 0,
    })
    for key in ("driver_oos", "vehicle_oos", "hazmat_oos", "driver_insp",
                "vehicle_insp", "hazmat_insp", "insp_total", "viol_total",
                "crash_total", "crash_fatal", "crash_injury", "crash_tow"):
        out[key] = 0
    return out


def json_ready(value):
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _clean_rows(rows: list[dict]) -> list[dict]:
    return [{k: json_ready(v) for k, v in row.items()} for row in rows]


def _rows(con: duckdb.DuckDBPyConnection, sql: str, params: list | None = None) -> list[dict]:
    cursor = con.execute(sql, params or [])
    names = [item[0] for item in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


# ---- The search itself (searchCarriersInner) --------------------------------

def search_carriers(
    directory: Path,
    params: dict[str, list[str]],
    limit: int = 50,
    offset: int = 0,
) -> tuple[int, dict]:
    """Run one desk search against the pinned Parquet files.

    `params` is the desk URL query: q, f, filters (st.in, power_units.gte, ...),
    preset, avg/gap/run, sort/order and optional search_field. Returns the same
    profile rows the browser gets plus the exact match total.
    """
    if limit < 1 or limit > 1000:
        raise SearchError("limit must be between 1 and 1000")
    if offset < 0:
        raise SearchError("offset cannot be negative")

    d = Directory(directory)
    details_path = d.file("carriers_details.parquet")
    if not details_path.is_file():
        return 503, {"error": "carriers_details.parquet is not in the data directory"}
    safety_path = d.file("safety.parquet")
    safety_available = safety_path.is_file()

    con = duckdb.connect()
    try:
        dcols = describe(con, details_path)
        scols = describe(con, safety_path) if safety_available else set()
        details_source = source(details_path)
        safety_source = source(safety_path) if safety_available else "''"

        q = _param(params, "q").strip()
        predicates = decode_predicates(params)
        preset = _param(params, "preset") or None
        step = parse_board_step(params)
        search_field = _param(params, "search_field") or "all"
        if search_field not in SEARCH_FIELDS:
            raise SearchError(f"search_field must be one of {sorted(SEARCH_FIELDS)}")

        sort = None
        raw_sort = _param(params, "sort")
        if raw_sort:
            key = SORT_KEY_ALIASES.get(raw_sort, raw_sort)
            if key not in SORT_KEYS:
                raise SearchError(f"sort column {raw_sort!r} is not a desk sort")
            sort = {"key": key, "direction": "asc" if _param(params, "order") == "asc" else "desc"}

        has_browse = bool(predicates) or bool(preset) or bool(step)
        if not q and not has_browse:
            return 200, {
                "resource": "carriers", "rows": [], "total": 0, "limit": limit,
                "offset": offset, "snapshot": _snapshot_label(directory),
                "search_field": search_field,
            }

        missing = _missing_predicate_columns(predicates, dcols, scols)
        if missing:
            raise SearchError(f"This snapshot has no {', '.join(missing)} column, so that filter cannot run.")

        census_clause_list = census_clauses(predicates, "c.")
        vehicle_clause_list = _vehicle_predicates_sql(d, predicates, "c.dot")
        preset_sql = snapshot_preset_clause(d, preset, "c.dot", "c.")
        step_sql = board_step_clause(d, step, "c.dot")
        safety_where = " AND ".join(safety_clauses(predicates, ""))
        if safety_where and not safety_available:
            raise SearchError("This snapshot has no safety file, so that filter cannot run.")

        rows, total = _run_search(
            con, d, q, search_field, predicates, census_clause_list,
            vehicle_clause_list, preset_sql, step_sql, safety_where,
            details_source, safety_source, dcols, scols, limit, offset, sort,
        )
    finally:
        con.close()

    return 200, {
        "resource": "carriers",
        "rows": _clean_rows(rows),
        "total": total,
        "limit": limit,
        "offset": offset,
        "snapshot": _snapshot_label(directory),
        "search_field": search_field,
    }


def _snapshot_label(directory: Path) -> str | None:
    meta = directory / "meta.json"
    if not meta.is_file():
        return None
    try:
        version = json.loads(meta.read_text()).get("dataset_version")
    except (OSError, json.JSONDecodeError):
        return None
    return version if isinstance(version, str) and version else None


def _missing_predicate_columns(predicates: list[dict], dcols: set[str], scols: set[str]) -> list[str]:
    missing: list[str] = []
    for p in predicates:
        kind = p["kind"]
        if kind == "states":
            need_d, need_s = ["st"], []
        elif kind == "text":
            need_d, need_s = [p["id"]], []
        elif kind == "range":
            if _predicate_uses_safety(p):
                need_d, need_s = [], [p["field"]]
            else:
                need_d = []
                if p.get("min") is not None or p.get("max") is not None or p["field"] != "mcs150_mileage":
                    need_d.append(p["field"])
                if p["field"] == "mcs150_mileage" and (p.get("yearMin") is not None or p.get("yearMax") is not None):
                    need_d.append("mcs150_mileage_year")
                if not need_d:
                    need_d = [p["field"]]
                need_s = []
        elif kind == "op":
            need_d, need_s = ["op_type"], []
        elif kind == "carship":
            need_d, need_s = ["carship"], []
        elif kind == "authority":
            need_d, need_s = [p["field"]], []
        elif kind == "anyAuthority":
            need_d = ["common_authority_status", "contract_authority_status", "broker_authority_status"]
            need_s = []
        elif kind == "flag":
            need_d, need_s = [p["field"]], []
        elif kind == "rating":
            need_d, need_s = ["safety_rating"], []
        elif kind == "status":
            need_d, need_s = ["status"], []
        elif kind == "oos":
            need_d, need_s = ["oos_date"], []
        elif kind == "date":
            need_d, need_s = [p["field"]], []
        elif kind == "age":
            need_d, need_s = [], [p["field"]]
        else:
            need_d, need_s = [], []
        for name in need_d:
            if name not in dcols:
                missing.append(name)
        for name in need_s:
            if name not in scols:
                missing.append(name)
    return list(dict.fromkeys(missing))


def _vehicle_predicates_sql(d: Directory, predicates: list[dict], dot_expr: str) -> list[str]:
    wanted = [p for p in predicates if _predicate_uses_vehicles(p)]
    if not wanted:
        return []
    vehicles = d.file("carrier_vehicles.parquet")
    if not vehicles.is_file():
        raise SearchError("This snapshot has no carrier_vehicles file, so a vehicle filter cannot run.")
    con = duckdb.connect()
    try:
        cols = describe(con, vehicles)
    finally:
        con.close()
    for name in VEHICLE_COLUMNS:
        if name not in cols:
            raise SearchError(f"carrier_vehicles.parquet is missing {name}, so a vehicle filter cannot run.")
    return vehicle_clauses(wanted, dot_expr, source(vehicles))


def snapshot_preset_clause(d: Directory, preset: str | None, dot_expr: str, census_prefix: str) -> str:
    if not preset:
        return ""
    if preset not in PRESET_IDS:
        raise SearchError(f"Unknown snapshot preset {preset}.")
    need_history, need_roadside = PRESET_NEEDS.get(preset, (False, False))
    urls: dict[str, str | None] = {"safety": d.parquet("safety.parquet")}
    if not urls["safety"]:
        raise SearchError("This snapshot has no safety file, so that preset cannot run.")
    if need_history:
        urls["history"] = d.parquet("inspections_history.parquet")
        if not urls["history"]:
            raise SearchError("This snapshot has no inspections_history file, so that preset cannot run.")
    if need_roadside:
        urls["roadside"] = d.parquet("roadside_units.parquet")
        if not urls["roadside"]:
            raise SearchError("This snapshot has no roadside_units file, so that preset cannot run.")
    return snapshot_preset_sql(preset, dot_expr, urls, census_prefix)


def _run_search(
    con: duckdb.DuckDBPyConnection, d: Directory, q: str, search_field: str,
    predicates: list[dict], census_clause_list: list[str], vehicle_clause_list: list[str],
    preset_sql: str, step_sql: str, safety_where: str,
    details_source: str, safety_source: str, dcols: set[str], scols: set[str],
    limit: int, offset: int, sort: dict | None,
) -> tuple[list[dict], int]:
    def carriers_for_dots(dots: list[int]) -> tuple[list[dict], int]:
        unique = [n for n in dict.fromkeys(dots) if isinstance(n, int) and n > 0]
        if not unique:
            return [], 0
        conditions = [f"c.dot IN ({', '.join(str(n) for n in unique)})"]
        conditions.extend(census_clause_list)
        conditions.extend(vehicle_clause_list)
        if preset_sql:
            conditions.append(preset_sql)
        if step_sql:
            conditions.append(step_sql)
        where = "WHERE " + " AND ".join(conditions)
        sql = build_profile_query(
            details_source, safety_source, dcols, scols, where, "", limit, offset,
            True, sort, safety_where,
        )
        raw = _rows(con, sql)
        total = int(raw[0]["match_total"]) if raw and "match_total" in raw[0] else 0
        return [map_carrier_row(r) for r in raw], total

    if q:
        address_phrase = " ".join(p for p in re.split(r"[|,;]+|\s+", q.upper()) if p)
        wrote_separator = bool(re.search(r"[|,;]", q))
        looks_like_street = bool(re.match(r"^\d+\s+\S", address_phrase)) and bool(
            re.search(r"\b\d{5}(?:-\d{4})?\b", address_phrase)
        )
        if search_field == "all" and (wrote_separator or looks_like_street) and len(address_phrase.split(" ")) >= 3 \
                and all(col in dcols for col in ("street", "city", "st", "zip", "country", "status")):
            dots = _address_dots(con, address_phrase, details_source)
            if dots:
                rows, total = carriers_for_dots(dots)
                if rows:
                    return rows, total

        digits = re.sub(r"\D", "", q)
        compact = re.sub(r"\s+", "", q.upper())

        is_report_key = bool(re.fullmatch(r"[A-Z0-9]{10}", compact)) and any(c.isdigit() for c in compact)
        is_inspection_key = bool(re.fullmatch(r"\d{8}", compact))
        if search_field == "all" and (is_report_key or is_inspection_key):
            if is_report_key:
                rows, total = carriers_for_dots(_report_number_dots(d, compact))
                if rows:
                    return rows, total
                return [], 0
            dot = _inspection_id_dot(d, compact)
            if dot is not None:
                rows, total = carriers_for_dots([dot])
                if rows:
                    return rows, total

        is_pure_number = bool(re.fullmatch(r"\d+", q))
        is_mc_number = bool(re.fullmatch(r"MC\s*\d+", q, flags=re.I))
        if (is_pure_number or is_mc_number or search_field in ("dot", "mc")) and len(digits) >= 2:
            parsed = int(digits)
            if 0 < parsed <= 4294967295:
                if is_mc_number or search_field == "mc":
                    key_conditions = [f"c.mc = {parsed}"]
                elif search_field == "dot":
                    key_conditions = [f"c.dot = {parsed}"]
                else:
                    key_conditions = [f"(c.dot = {parsed} OR c.mc = {parsed})"]
                key_conditions.extend(census_clause_list)
                key_conditions.extend(vehicle_clause_list)
                if preset_sql:
                    key_conditions.append(preset_sql)
                if step_sql:
                    key_conditions.append(step_sql)
                key_rows = _rows(
                    con,
                    f"SELECT c.dot FROM {details_source} c WHERE {' AND '.join(key_conditions)}",
                )
                key_dots = [
                    int(r["dot"]) for r in key_rows
                    if r.get("dot") is not None and int(r["dot"]) > 0
                ]
                if key_dots:
                    rows, total = carriers_for_dots(key_dots)
                    if rows:
                        return rows, total
                if not (predicates or preset_sql or step_sql):
                    inactive = _inactive_registration(d, parsed, is_mc_number or search_field == "mc")
                    if inactive is not None:
                        return [inactive], 1

        is_vin = bool(re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", compact))
        is_plate = (not is_vin) and bool(re.fullmatch(r"[A-Z0-9]{5,9}", compact)) \
            and any(c.isalpha() for c in compact) and any(c.isdigit() for c in compact)
        if search_field == "vehicle" and not is_vin and not is_plate:
            return [], 0
        if is_vin or is_plate:
            idx = d.parquet("vin_plate_index.parquet")
            if idx:
                col = "vin_norm" if is_vin else "plate_norm"
                idx_rows = _rows(
                    con,
                    f"SELECT DISTINCT dot FROM {idx} WHERE {col} = '{sql_literal(compact)}' AND dot IS NOT NULL",
                )
                dots = [
                    int(r["dot"]) for r in idx_rows
                    if r.get("dot") is not None and int(r["dot"]) > 0
                ]
                rows, total = carriers_for_dots(dots)
                if rows:
                    return rows, total
            if search_field == "vehicle":
                return [], 0

    conditions: list[str] = []
    order_by = ""
    if q:
        escaped = sql_literal(q.upper())
        words = [sql_literal(w) for w in q.upper().split() if w]
        digits = re.sub(r"\D", "", q)
        if search_field == "officer":
            if len(words) > 1:
                parts = [
                    f"(UPPER(coalesce(c.officer_1, '')) LIKE '%{w}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%{w}%')"
                    for w in words
                ]
                conditions.append(f"({' AND '.join(parts)})")
            else:
                conditions.append(
                    f"(UPPER(coalesce(c.officer_1, '')) LIKE '%{escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%{escaped}%')"
                )
        elif search_field == "name":
            if len(words) > 1:
                parts = [
                    f"(UPPER(c.name) LIKE '%{w}%' OR UPPER(coalesce(c.dba, '')) LIKE '%{w}%')"
                    for w in words
                ]
                conditions.append(f"({' AND '.join(parts)})")
            else:
                conditions.append(
                    f"(UPPER(c.name) LIKE '%{escaped}%' OR UPPER(coalesce(c.dba, '')) LIKE '%{escaped}%')"
                )
        elif search_field == "phone":
            conditions.append(f"c.phone LIKE '%{digits}%'")
        elif search_field == "email":
            conditions.append(f"UPPER(coalesce(c.email, '')) LIKE '%{escaped}%'")
        elif search_field == "dot":
            if digits:
                parsed = int(digits)
                if 0 < parsed <= 4294967295:
                    conditions.append(f"(c.dot = {parsed} OR CAST(c.dot AS VARCHAR) LIKE '{digits}%')")
                else:
                    conditions.append(f"CAST(c.dot AS VARCHAR) LIKE '{digits}%'")
        elif search_field == "mc":
            if digits:
                parsed = int(digits)
                if 0 < parsed <= 4294967295:
                    conditions.append(f"(c.mc = {parsed} OR CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '{digits}%')")
                else:
                    conditions.append(f"CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '{digits}%'")
        else:
            if len(words) > 1:
                clauses = []
                for w in words:
                    mail = ""
                    if "mail_street" in dcols:
                        mail = (
                            f" OR UPPER(coalesce(c.mail_street, '')) LIKE '%{w}%'"
                            f" OR UPPER(coalesce(c.mail_city, '')) LIKE '%{w}%'"
                        )
                    clauses.append(
                        f"(UPPER(c.name) LIKE '%{w}%'"
                        f" OR UPPER(coalesce(c.dba, '')) LIKE '%{w}%'"
                        f" OR UPPER(coalesce(c.officer_1, '')) LIKE '%{w}%'"
                        f" OR UPPER(coalesce(c.officer_2, '')) LIKE '%{w}%'"
                        f" OR UPPER(coalesce(c.street, '')) LIKE '%{w}%'"
                        f" OR UPPER(coalesce(c.city, '')) LIKE '%{w}%'"
                        f" OR UPPER(coalesce(c.email, '')) LIKE '%{w}%'{mail})"
                    )
                conditions.append("(" + " AND ".join(clauses) + ")")
            else:
                ors = [
                    f"UPPER(c.name) LIKE '%{escaped}%'",
                    f"UPPER(coalesce(c.dba, '')) LIKE '%{escaped}%'",
                    f"UPPER(coalesce(c.officer_1, '')) LIKE '%{escaped}%'",
                    f"UPPER(coalesce(c.officer_2, '')) LIKE '%{escaped}%'",
                    f"UPPER(coalesce(c.street, '')) LIKE '%{escaped}%'",
                    f"UPPER(coalesce(c.city, '')) LIKE '%{escaped}%'",
                    f"UPPER(coalesce(c.email, '')) LIKE '%{escaped}%'",
                ]
                if "mail_street" in dcols:
                    ors.append(f"UPPER(coalesce(c.mail_street, '')) LIKE '%{escaped}%'")
                if "mail_city" in dcols:
                    ors.append(f"UPPER(coalesce(c.mail_city, '')) LIKE '%{escaped}%'")
                if digits:
                    parsed = int(digits)
                    if 0 < parsed <= 4294967295:
                        ors.append(f"c.dot = {parsed}")
                        ors.append(f"c.mc = {parsed}")
                    if len(digits) >= 3:
                        ors.append(f"CAST(c.dot AS VARCHAR) LIKE '{digits}%'")
                        ors.append(f"CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '{digits}%'")
                    if len(digits) >= 7:
                        ors.append(f"c.phone LIKE '%{digits}%'")
                        if "fax" in dcols:
                            ors.append(f"c.fax LIKE '%{digits}%'")
                        if "cell_phone" in dcols:
                            ors.append(f"c.cell_phone LIKE '%{digits}%'")
                conditions.append("(" + " OR ".join(ors) + ")")

    conditions.extend(census_clause_list)
    conditions.extend(vehicle_clause_list)
    if preset_sql:
        conditions.append(preset_sql)
    if step_sql:
        conditions.append(step_sql)
    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    if q and search_field in ("officer", "name", "all"):
        order_by = _relevance_order(q, search_field)

    two_step = bool(order_by) and not sort and not safety_where.strip()
    if two_step:
        safe_limit = max(1, min(1000, int(limit)))
        sql = (
            f"SELECT c.dot, count(*) OVER () AS match_total FROM {details_source} c "
            f"{where} {order_by} LIMIT {safe_limit} OFFSET {offset}"
        )
        key_rows = _rows(con, sql)
        total = int(key_rows[0]["match_total"]) if key_rows else 0
        page_dots = [int(r["dot"]) for r in key_rows if r.get("dot") is not None and int(r["dot"]) > 0]
        if not page_dots:
            return [], total
        page_where = f"WHERE c.dot IN ({', '.join(str(n) for n in page_dots)})"
        step_two_order = f"ORDER BY array_position([{', '.join(str(n) for n in page_dots)}]::INTEGER[], c.dot)"
        raw = _rows(
            con,
            build_profile_query(
                details_source, safety_source, dcols, scols, page_where,
                step_two_order, safe_limit, 0, False, sort, safety_where,
            ),
        )
        return [map_carrier_row(r) for r in raw], total

    sql = build_profile_query(
        details_source, safety_source, dcols, scols, where, order_by, limit, offset,
        True, sort, safety_where,
    )
    raw = _rows(con, sql)
    total = int(raw[0]["match_total"]) if raw and "match_total" in raw[0] else 0
    return [map_carrier_row(r) for r in raw], total


def _relevance_order(q: str, search_field: str) -> str:
    escaped = sql_literal(q.upper())
    words = [sql_literal(w) for w in q.upper().split() if w]
    digits = re.sub(r"\D", "", q)
    if search_field == "officer":
        multi = ""
        if len(words) > 1:
            checks = " AND ".join(
                f"(UPPER(coalesce(c.officer_1,'')) LIKE '%{w}%' OR UPPER(coalesce(c.officer_2,'')) LIKE '%{w}%')"
                for w in words
            )
            multi = f"WHEN ({checks}) THEN 70"
        return f"""ORDER BY (
        CASE
          WHEN UPPER(coalesce(c.officer_1, '')) = '{escaped}' OR UPPER(coalesce(c.officer_2, '')) = '{escaped}' THEN 100
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '{escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '{escaped}%' THEN 90
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '%{escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%{escaped}%' THEN 80
          {multi}
          ELSE 30
        END
      ) DESC, c.power_units DESC, c.dot ASC"""
    if search_field == "name":
        return f"""ORDER BY (
        CASE
          WHEN UPPER(c.name) = '{escaped}' THEN 1000
          WHEN UPPER(coalesce(c.dba, '')) = '{escaped}' THEN 980
          WHEN UPPER(c.name) LIKE '{escaped} %' OR UPPER(c.name) LIKE '{escaped},%' OR UPPER(c.name) LIKE '{escaped}.%' THEN 900
          WHEN UPPER(coalesce(c.dba, '')) LIKE '{escaped} %' OR UPPER(coalesce(c.dba, '')) LIKE '{escaped},%' THEN 880
          WHEN UPPER(c.name) LIKE '{escaped}%' THEN 800
          WHEN UPPER(coalesce(c.dba, '')) LIKE '{escaped}%' THEN 780
          WHEN UPPER(c.name) LIKE '%{escaped}%' THEN 600
          WHEN UPPER(coalesce(c.dba, '')) LIKE '%{escaped}%' THEN 580
          ELSE 30
        END
      ) DESC, c.power_units DESC, c.dot ASC"""
    num_check = ""
    if digits:
        num_check = f"""
      WHEN CAST(c.dot AS VARCHAR) = '{digits}' THEN 100
      WHEN CAST(coalesce(c.mc, 0) AS VARCHAR) = '{digits}' THEN 98
      WHEN CAST(c.dot AS VARCHAR) LIKE '{digits}%' THEN 92
      WHEN CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '{digits}%' THEN 90
    """
    multi_officer = ""
    if len(words) > 1:
        checks = " AND ".join(
            f"(UPPER(coalesce(c.officer_1,'')) LIKE '%{w}%' OR UPPER(coalesce(c.officer_2,'')) LIKE '%{w}%')"
            for w in words
        )
        multi_officer = f"WHEN ({checks}) THEN 78"
    multi_name = ""
    if len(words) > 1:
        checks = " AND ".join(
            f"(UPPER(c.name) LIKE '%{w}%' OR UPPER(coalesce(c.dba,'')) LIKE '%{w}%')"
            for w in words
        )
        multi_name = f"WHEN ({checks}) THEN 75"
    return f"""ORDER BY (
        CASE
          {num_check}
          WHEN UPPER(c.name) = '{escaped}' THEN 1000
          WHEN UPPER(coalesce(c.dba, '')) = '{escaped}' THEN 980
          WHEN UPPER(c.name) LIKE '{escaped} %' OR UPPER(c.name) LIKE '{escaped},%' OR UPPER(c.name) LIKE '{escaped}.%' THEN 900
          WHEN UPPER(coalesce(c.dba, '')) LIKE '{escaped} %' OR UPPER(coalesce(c.dba, '')) LIKE '{escaped},%' THEN 880
          WHEN UPPER(c.name) LIKE '{escaped}%' THEN 800
          WHEN UPPER(coalesce(c.dba, '')) LIKE '{escaped}%' THEN 780
          WHEN UPPER(coalesce(c.officer_1, '')) = '{escaped}' OR UPPER(coalesce(c.officer_2, '')) = '{escaped}' THEN 700
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '{escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '{escaped}%' THEN 650
          {multi_name}
          WHEN UPPER(c.name) LIKE '%{escaped}%' THEN 600
          WHEN UPPER(coalesce(c.dba, '')) LIKE '%{escaped}%' THEN 580
          {multi_officer}
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '%{escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%{escaped}%' THEN 400
          WHEN UPPER(coalesce(c.city, '')) = '{escaped}' THEN 150
          WHEN UPPER(coalesce(c.street, '')) LIKE '%{escaped}%' OR UPPER(coalesce(c.city, '')) LIKE '%{escaped}%' THEN 100
          WHEN UPPER(coalesce(c.email, '')) LIKE '%{escaped}%' THEN 50
          ELSE 10
        END
      ) DESC, c.power_units DESC, c.dot ASC"""


def _address_dots(con: duckdb.DuckDBPyConnection, address_phrase: str, details_source: str) -> list[int]:
    escaped = sql_literal(address_phrase)
    implicit_us = "" if re.search(r"\sUS$", address_phrase) else f", '{escaped} US'"

    def part(column: str) -> str:
        return f"upper(trim(regexp_replace(coalesce({column}, ''), '\\s+', ' ', 'g')))"

    typed = re.search(r"\b(\d{5})(-\d{4})? US$", address_phrase)
    base_only = ""
    if typed and not typed.group(2):
        base_only = (
            f"OR concat_ws(' ', {part('street')}, {part('city')}, {part('st')}, "
            f"case when regexp_matches({part('zip')}, '^\\d{{5}}-\\d{{4}}$') "
            f"then regexp_replace({part('zip')}, '-\\d{{4}}$', '') "
            f"else {part('zip')} end, {part('country')}) IN ('{escaped}'{implicit_us})"
        )
    rows = _rows(
        con,
        f"""
        SELECT DISTINCT dot FROM {details_source}
        WHERE status = 'A'
          AND length({part('street')}) > 3 AND length({part('city')}) > 1 AND length({part('st')}) >= 2
          AND {part('street')} NOT IN ('PO BOX', 'P.O. BOX', 'P O BOX', 'UNKNOWN', 'NONE', 'N/A', 'NA', 'SAME', 'SAME AS ABOVE', 'TBD', '.', 'NOT APPLICABLE', 'NULL')
          AND (concat_ws(' ', {part('street')}, {part('city')}, {part('st')}, {part('zip')}, {part('country')}) IN ('{escaped}'{implicit_us}) {base_only})
        """,
    )
    return [int(r["dot"]) for r in rows if r.get("dot") is not None and int(r["dot"]) > 0]


def _inspection_id_dot(d: Directory, inspection_id: str) -> int | None:
    if not re.fullmatch(r"\d{8}", inspection_id):
        return None
    history = d.file("inspections_history.parquet")
    if not history.is_file():
        return None
    con = duckdb.connect()
    try:
        cols = describe(con, history)
        if "inspection_id" not in cols:
            return None
        rows = _rows(
            con,
            f"SELECT inspection_id, dot FROM {source(history)} "
            f"WHERE inspection_id = '{sql_literal(inspection_id)}' LIMIT 2",
        )
    finally:
        con.close()
    if len(rows) != 1 or str(rows[0].get("inspection_id") or "") != inspection_id:
        return None
    dot = rows[0].get("dot")
    return int(dot) if dot is not None and int(dot) > 0 else None


def _report_number_dots(d: Directory, report_number: str) -> list[int]:
    key = sql_literal(report_number)
    for name, column in (
        ("inspections_history.parquet", "report_no"),
        ("roadside_units.parquet", "report_number"),
        ("vin_plate_index.parquet", "report_number"),
    ):
        path = d.file(name)
        if not path.is_file():
            continue
        con = duckdb.connect()
        try:
            if column not in describe(con, path):
                continue
            rows = _rows(
                con,
                f"SELECT DISTINCT dot FROM {source(path)} "
                f"WHERE upper(trim(CAST({column} AS VARCHAR))) = '{key}' AND dot IS NOT NULL",
            )
        finally:
            con.close()
        dots = [int(r["dot"]) for r in rows if r.get("dot") is not None and int(r["dot"]) > 0]
        if dots:
            return dots
    return []


def _inactive_registration(d: Directory, number: int, mc_only: bool) -> dict | None:
    path = d.file("inactive_census.parquet")
    if not path.is_file():
        return None
    con = duckdb.connect()
    try:
        where = f"mc = {number}" if mc_only else f"dot = {number}"
        rows = _rows(con, f"SELECT * FROM {source(path)} WHERE {where} LIMIT 2")
    finally:
        con.close()
    if len(rows) != 1:
        return None
    row = rows[0]
    dot = row.get("dot")
    if dot is None or int(dot) <= 0:
        return None
    if str(row.get("status") or "").strip().upper() != "I":
        return None
    return _clean_rows([map_inactive_row(row)])[0]
