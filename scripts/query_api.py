#!/usr/bin/env python3
"""JSON query service over the published Parquet files.

GitHub Pages serves the static site and the Parquet bytes. It does not run
this process. Start it beside a directory that already contains the artifacts:

    QUERY_DATA_DIR=web/public/data python scripts/query_api.py

GET /api/carriers?dot=1000206 returns JSON. Repeat `dot`, or pass `dots` with
commas or spaces, for several USDOTs. A published column is a query parameter.
Dotted operators use one dot: name.contains, st.in, power_units.gte, email.null.
A request with no predicate is refused. NULL, 0, N, Y, and X are not folded
together. This service does not score a carrier and does not call QCMobile.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
from datetime import date, datetime
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import duckdb

ROOT = Path(__file__).resolve().parents[1]
OPENAPI_PATH = ROOT / "web" / "public" / "openapi.json"
MAX_LIMIT = 100
DEFAULT_LIMIT = 25
MAX_OFFSET = 1000
MAX_IN = 100
MAX_TEXT = 200
IDENT = re.compile(r"^[a-z][a-z0-9_]*$")

# kind: int | float | text. Names are the columns the producers write.
RESOURCES: dict[str, dict] = {
    "carriers": {
        "file": "carriers_details.parquet",
        "summary": "Census profile rows (status A and P)",
        "order": "dot",
        "search": ["name", "dba", "officer_1", "officer_2", "street", "city", "email", "phone"],
        "columns": {
            "dot": "int", "mc": "int", "name": "text", "dba": "text", "status": "text",
            "street": "text", "city": "text", "st": "text", "zip": "text", "country": "text",
            "phone": "text", "email": "text", "officer_1": "text", "officer_2": "text",
            "power_units": "int", "truck_units": "int", "bus_units": "int",
            "drivers": "int", "total_cdl": "int", "intrastate_drivers": "int",
            "mcs150_date": "text", "add_date": "text", "op_type": "text",
            "safety_rating": "text", "safety_rating_date": "text", "review_date": "text",
            "review_type": "text", "hazmat_indicator": "text", "general_freight": "text",
            "carship": "text", "business_org_desc": "text",
            "common_authority_status": "text", "contract_authority_status": "text",
            "broker_authority_status": "text",
            "bipd_insurance_on_file": "text", "bipd_insurance_required": "text",
            "bipd_required_amount": "int",
            "bond_insurance_on_file": "text", "bond_insurance_required": "text",
            "cargo_insurance_on_file": "text", "cargo_insurance_required": "text",
            "allowed_to_operate": "text", "mcs150_outdated": "text",
            "oos_date": "text", "oos_reason": "text", "oos_rescinded_date": "text",
            "auth_revocations": "int",
            "phone_carrier_count": "int", "email_carrier_count": "int",
            "address_carrier_count": "int",
            "insight_phone_key": "text", "insight_email_key": "text",
            "insight_address_key": "text",
        },
    },
    "safety": {
        "file": "safety.parquet",
        "summary": "24-month inspection and crash counts for one DOT",
        "order": "dot_number",
        "aliases": {"dot": "dot_number"},
        "columns": {
            "dot_number": "int",
            "insp_total": "int", "driver_insp": "int", "vehicle_insp": "int", "hazmat_insp": "int",
            "driver_oos": "int", "vehicle_oos": "int", "hazmat_oos": "int", "viol_total": "int",
            "last_insp_date": "text",
            "driver_oos_rate": "float", "vehicle_oos_rate": "float", "hazmat_oos_rate": "float",
            "nat_driver_oos_avg": "float", "nat_vehicle_oos_avg": "float", "nat_hazmat_oos_avg": "float",
            "nat_avg_year": "text",
            "crash_total": "int", "crash_fatal": "int", "crash_injury": "int", "crash_tow": "int",
            "last_crash_date": "text",
        },
    },
    "inspections": {
        "file": "inspections_history.parquet",
        "summary": "Roadside inspection rows in the snapshot",
        "order": "date",
        "order_dir": "desc",
        "columns": {
            "dot": "int", "st": "text", "date": "int", "lvl": "int", "fac": "text", "loc": "text",
            "viol": "int", "oos": "int", "d_oos": "int", "v_oos": "int", "dur_min": "int", "gcvw": "int",
        },
    },
    "shippers": {
        "file": "carrier_shippers.parquet",
        "summary": "Shipper text recorded on inspection rows",
        "order": "shipper",
        "columns": {"dot": "int", "shipper": "text", "loads": "int", "last_date": "int"},
    },
    "bonds": {
        "file": "broker_bonds.parquet",
        "summary": "BMC-84 and BMC-85 filings on the snapshot",
        "order": "dot",
        "columns": {
            "dot": "int", "docket": "text", "form_code": "text", "surety_company": "text",
            "policy_no": "text", "effective_date": "text", "cancel_date": "text",
        },
    },
    "vehicles": {
        "file": "vin_plate_index.parquet",
        "summary": "Roadside VIN and plate sightings",
        "order": "dot",
        "aliases": {"vin": "vin_norm", "plate": "plate_norm", "report": "report_number"},
        "columns": {
            "vin_norm": "text", "plate_norm": "text", "dot": "int", "lic_state": "text",
            "report_number": "text", "report_state": "text", "insp_date": "text",
        },
    },
    "changes": {
        "file": "changes.parquet",
        "summary": "Field changes kept in the rolling ledger",
        "order": "change_id",
        "columns": {
            "change_id": "text", "dot": "int", "st": "text", "category": "text",
            "change_type": "text", "title": "text", "description": "text",
            "source_updated_at": "text", "event_date": "text", "old_value": "text",
            "new_value": "text", "first_observed_at": "text", "source_dataset": "text",
        },
    },
}

RESERVED = {"limit", "offset", "sort", "order", "fields", "format", "type", "q", "dots"}
OPS_ALL = {"eq", "ne", "in", "null"}
OPS_NUM = OPS_ALL | {"gt", "gte", "lt", "lte"}
OPS_TEXT = OPS_ALL | {"contains", "prefix", "ieq"}
_lock = threading.Lock()
_schema_cache: dict[str, set[str]] = {}


def data_dir() -> Path:
    raw = os.environ.get("QUERY_DATA_DIR", "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    for candidate in (ROOT / "web" / "public" / "data", ROOT / "data" / "export"):
        if candidate.is_dir():
            return candidate
    return ROOT / "web" / "public" / "data"


def snapshot_label(directory: Path) -> str | None:
    meta_path = directory / "meta.json"
    if not meta_path.is_file():
        return None
    try:
        meta = json.loads(meta_path.read_text())
    except (OSError, json.JSONDecodeError):
        return None
    version = meta.get("dataset_version")
    return version if isinstance(version, str) and version else None


def quote_ident(name: str) -> str:
    if not IDENT.fullmatch(name):
        raise ValueError(f"column {name!r} is not queryable")
    return '"' + name + '"'


def file_columns(con: duckdb.DuckDBPyConnection, path: Path) -> set[str]:
    key = str(path)
    cached = _schema_cache.get(key)
    if cached is not None:
        return cached
    rows = con.execute("DESCRIBE SELECT * FROM read_parquet(?)", [str(path)]).fetchall()
    cols = {str(row[0]) for row in rows}
    _schema_cache[key] = cols
    return cols


def like_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def split_tokens(raw: str) -> list[str]:
    return [part.strip() for part in re.split(r"[\s,]+", raw) if part.strip()]


def coerce(kind: str, raw: str, op: str) -> object:
    if op == "null":
        token = raw.strip().lower()
        if token in {"1", "true", "yes"}:
            return True
        if token in {"0", "false", "no"}:
            return False
        raise ValueError("null expects true or false")
    if kind == "int":
        if not re.fullmatch(r"-?\d+", raw.strip()):
            raise ValueError(f"expected an integer, got {raw!r}")
        number = int(raw.strip())
        if number < 0 or number > 4294967295:
            raise ValueError("integer is outside the published range")
        return number
    if kind == "float":
        if not re.fullmatch(r"-?\d+(?:\.\d+)?", raw.strip()):
            raise ValueError(f"expected a number, got {raw!r}")
        return float(raw.strip())
    if len(raw) > MAX_TEXT:
        raise ValueError("text filter is longer than 200 characters")
    return raw


def predicate(column: str, kind: str, op: str, raw_values: list[str]) -> tuple[str, list]:
    allowed = OPS_NUM if kind in {"int", "float"} else OPS_TEXT
    if op not in allowed:
        raise ValueError(f"{column}.{op} is not valid for this column")
    ident = quote_ident(column)
    if op == "null":
        if len(raw_values) != 1:
            raise ValueError(f"{column}.null takes one value")
        flag = coerce(kind, raw_values[0], op)
        return (f"{ident} IS NULL" if flag else f"{ident} IS NOT NULL"), []
    if op == "in":
        values: list = []
        for raw in raw_values:
            for piece in split_tokens(raw):
                values.append(coerce(kind, piece, "eq"))
        if not values or len(values) > MAX_IN:
            raise ValueError(f"{column}.in needs 1 to {MAX_IN} values")
        marks = ", ".join(["?"] * len(values))
        return f"{ident} IN ({marks})", values
    if op == "eq" and len(raw_values) > 1:
        return predicate(column, kind, "in", raw_values)
    if len(raw_values) != 1:
        raise ValueError(f"{column}.{op} takes one value; repeat the parameter only for equality")
    value = coerce(kind, raw_values[0], "eq")
    if op in {"contains", "prefix"} and isinstance(value, str) and len(value.strip()) < 2:
        raise ValueError(f"{column}.{op} needs at least 2 characters")
    if op == "eq":
        return f"{ident} = ?", [value]
    if op == "ne":
        return f"{ident} <> ?", [value]
    if op == "gt":
        return f"{ident} > ?", [value]
    if op == "gte":
        return f"{ident} >= ?", [value]
    if op == "lt":
        return f"{ident} < ?", [value]
    if op == "lte":
        return f"{ident} <= ?", [value]
    if op == "ieq":
        return f"upper(CAST({ident} AS VARCHAR)) = upper(?)", [value]
    pattern = like_escape(str(value).upper())
    if op == "prefix":
        pattern = pattern + "%"
    else:
        pattern = "%" + pattern + "%"
    return f"upper(CAST({ident} AS VARCHAR)) LIKE ? ESCAPE '\\'", [pattern]


def search_clause(resource: dict, phrase: str) -> tuple[str, list]:
    words = [word for word in phrase.strip().split() if word][:6]
    if not words:
        raise ValueError("q is empty")
    columns = [name for name in resource.get("search", []) if name in resource["columns"]]
    if not columns:
        raise ValueError("q is not available on this resource")
    groups = []
    params: list = []
    for word in words:
        if len(word) < 2 and not word.isdigit():
            raise ValueError("each word in q needs at least 2 characters")
        ors = []
        for column in columns:
            ors.append(
                f"upper(CAST({quote_ident(column)} AS VARCHAR)) LIKE ? ESCAPE '\\'"
            )
            params.append("%" + like_escape(word.upper()) + "%")
        if word.isdigit() and "dot" in resource["columns"]:
            ors.append(f"{quote_ident('dot')} = ?")
            params.append(int(word))
        if word.isdigit() and "mc" in resource["columns"]:
            ors.append(f"{quote_ident('mc')} = ?")
            params.append(int(word))
        groups.append("(" + " OR ".join(ors) + ")")
    return " AND ".join(groups), params


def parse_int_param(values: list[str], name: str, default: int, upper: int) -> int:
    if not values or values[-1] == "":
        return default
    raw = values[-1].strip()
    if not re.fullmatch(r"\d+", raw):
        raise ValueError(f"{name} must be an integer")
    number = int(raw)
    if number > upper:
        raise ValueError(f"{name} cannot exceed {upper}")
    return number


def json_ready(value: object) -> object:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def run_query(resource_name: str, query: dict[str, list[str]]) -> tuple[int, dict]:
    resource = RESOURCES[resource_name]
    directory = data_dir()
    path = directory / resource["file"]
    if not path.is_file():
        return 503, {
            "error": f"{resource['file']} is not in the data directory",
            "data_dir": str(directory),
        }
    fmt = (query.get("format") or query.get("type") or ["json"])[-1].strip().lower()
    if fmt not in {"", "json"}:
        return 400, {"error": "this service returns JSON"}

    aliases: dict[str, str] = resource.get("aliases", {})
    columns: dict[str, str] = resource["columns"]
    limit = parse_int_param(query.get("limit", []), "limit", DEFAULT_LIMIT, MAX_LIMIT)
    if limit < 1:
        raise ValueError("limit must be at least 1")
    offset = parse_int_param(query.get("offset", []), "offset", 0, MAX_OFFSET)
    sort_name = (query.get("sort") or [resource["order"]])[-1].strip()
    sort_name = aliases.get(sort_name, sort_name)
    if sort_name not in columns:
        raise ValueError(f"sort column {sort_name!r} is not on this resource")
    direction = (query.get("order") or [resource.get("order_dir", "asc")])[-1].strip().lower()
    if direction not in {"asc", "desc"}:
        raise ValueError("order must be asc or desc")

    selected = list(columns)
    if query.get("fields"):
        requested = split_tokens(query["fields"][-1])
        if not requested:
            raise ValueError("fields is empty")
        mapped = []
        for name in requested:
            name = aliases.get(name, name)
            if name not in columns:
                raise ValueError(f"field {name!r} is not on this resource")
            mapped.append(name)
        selected = mapped

    clauses: list[str] = []
    params: list = []
    id_column = "dot_number" if "dot_number" in columns else "dot" if "dot" in columns else None
    if query.get("dots"):
        if id_column is None:
            raise ValueError("dots is not available on this resource")
        clause, extra = predicate(id_column, "int", "in", query["dots"])
        clauses.append(clause)
        params.extend(extra)
    if query.get("q"):
        clause, extra = search_clause(resource, query["q"][-1])
        clauses.append(clause)
        params.extend(extra)

    for key, values in query.items():
        if key in RESERVED or not values:
            continue
        if "." in key:
            raw_col, op = key.split(".", 1)
        else:
            raw_col, op = key, "eq"
        column = aliases.get(raw_col, raw_col)
        if column not in columns:
            raise ValueError(f"unknown parameter {key}")
        kind = columns[column]
        if op == "eq" and kind == "int" and len(values) == 1 and re.search(r"[\s,]", values[0]):
            op = "in"
        clause, extra = predicate(column, kind, op, values)
        clauses.append(clause)
        params.extend(extra)

    if not clauses:
        raise ValueError("add a column, dots, or q; an empty query is refused")

    with _lock:
        con = duckdb.connect()
        try:
            present = file_columns(con, path)
        finally:
            con.close()
    missing = [name for name in selected if name not in present]
    filtered = [name for name in selected if name in present]
    if not filtered:
        return 400, {"error": "none of the requested fields are in this snapshot", "missing": missing}
    for clause in clauses:
        # Column names inside predicates were taken from the allowlist. A filter
        # on a column this snapshot never wrote cannot match published rows.
        used = re.findall(r'"([a-z][a-z0-9_]*)"', clause)
        absent = [name for name in used if name not in present]
        if absent:
            return 400, {"error": "filter column is not in this snapshot", "missing": absent}
    if sort_name not in present:
        return 400, {"error": "sort column is not in this snapshot", "missing": [sort_name]}

    select_list = ", ".join(quote_ident(name) for name in filtered)
    where = " AND ".join(clauses)
    sql = (
        f"SELECT {select_list} FROM read_parquet(?) "
        f"WHERE {where} ORDER BY {quote_ident(sort_name)} {direction.upper()} "
        f"LIMIT ? OFFSET ?"
    )
    bind = [str(path), *params, limit, offset]
    with _lock:
        con = duckdb.connect()
        try:
            cursor = con.execute(sql, bind)
            names = [item[0] for item in cursor.description]
            rows = [
                {name: json_ready(value) for name, value in zip(names, row)}
                for row in cursor.fetchall()
            ]
        finally:
            con.close()
    body = {
        "resource": resource_name,
        "file": resource["file"],
        "snapshot": snapshot_label(directory),
        "limit": limit,
        "offset": offset,
        "returned": len(rows),
        "rows": rows,
    }
    if missing:
        body["missing"] = missing
    return 200, body


def op_blurb(name: str, kind: str) -> str:
    base = (
        f"Published column `{name}` ({kind}). A bare value is equality. "
        f"Repeat it to match any of the values. `{name}.ne`, `{name}.in`, and `{name}.null` are accepted."
    )
    if kind in {"int", "float"}:
        return base + f" Numbers also accept `{name}.gt`, `{name}.gte`, `{name}.lt`, `{name}.lte`."
    return base + f" Text also accepts `{name}.contains`, `{name}.prefix`, and `{name}.ieq`."


def query_parameters(resource: dict) -> list[dict]:
    params = [
        {"name": "limit", "in": "query", "required": False, "description": "Page size. Default 25, maximum 100.", "schema": {"type": "integer", "minimum": 1, "maximum": MAX_LIMIT, "default": DEFAULT_LIMIT}},
        {"name": "offset", "in": "query", "required": False, "description": "Rows to skip. Maximum 1000. `returned` is this page, not a census total.", "schema": {"type": "integer", "minimum": 0, "maximum": MAX_OFFSET, "default": 0}},
        {"name": "sort", "in": "query", "required": False, "description": "One published column name.", "schema": {"type": "string", "default": resource["order"]}},
        {"name": "order", "in": "query", "required": False, "schema": {"type": "string", "enum": ["asc", "desc"], "default": resource.get("order_dir", "asc")}},
        {"name": "fields", "in": "query", "required": False, "description": "Comma-separated subset of published columns.", "schema": {"type": "string"}},
        {"name": "format", "in": "query", "required": False, "description": "Optional. Only `json` is served.", "schema": {"type": "string", "enum": ["json"]}},
        {"name": "type", "in": "query", "required": False, "description": "Same as format. Only `json`.", "schema": {"type": "string", "enum": ["json"]}},
    ]
    if "dot" in resource["columns"] or "dot_number" in resource["columns"]:
        params.append({
            "name": "dots",
            "in": "query",
            "required": False,
            "description": "Several USDOTs, separated by commas or spaces. Same match as repeating the DOT column.",
            "schema": {"type": "string", "example": "1000206,325199"},
        })
    if resource.get("search"):
        params.append({
            "name": "q",
            "in": "query",
            "required": False,
            "description": "Case-insensitive contains across " + ", ".join(resource["search"]) + ". A word that is all digits also matches dot and mc exactly. Each word must match. This scans the file.",
            "schema": {"type": "string"},
        })
    schema_type = {"int": "integer", "float": "number", "text": "string"}
    aliases = resource.get("aliases", {})
    for alias, target in aliases.items():
        params.append({
            "name": alias,
            "in": "query",
            "required": False,
            "description": f"Alias of `{target}`. " + op_blurb(alias, resource["columns"][target]),
            "schema": {"type": schema_type[resource["columns"][target]]},
        })
    for name, kind in resource["columns"].items():
        params.append({
            "name": name,
            "in": "query",
            "required": False,
            "description": op_blurb(name, kind),
            "schema": {"type": schema_type[kind]},
        })
    return params


def query_paths() -> dict:
    response = {
        "200": {
            "description": "One page of published rows. `returned` counts this page. `snapshot` is dataset_version from meta.json when that file is present.",
            "content": {"application/json": {"schema": {"$ref": "#/components/schemas/QueryPage"}}},
        },
        "400": {"description": "Unknown column, empty predicate, or a value that does not match the column kind.", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/QueryError"}}}},
        "503": {"description": "The Parquet file is not in QUERY_DATA_DIR.", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/QueryError"}}}},
    }
    paths = {}
    for name, resource in RESOURCES.items():
        paths[f"/api/{name}"] = {
            "get": {
                "tags": ["Query"],
                "operationId": f"query{name.capitalize()}",
                "summary": resource["summary"],
                "description": (
                    f"Reads `{resource['file']}` through DuckDB. "
                    "GitHub Pages does not serve this route. "
                    "At least one column, `dots`, or `q` is required. "
                    "NULL stays null. `0`, `N`, `Y`, and `X` stay those published values. "
                    "nat_*_oos_avg on safety is the 2009-2010 literal stored in the file."
                ),
                "parameters": query_parameters(resource),
                "responses": response,
            }
        }
    paths["/api/health"] = {
        "get": {
            "tags": ["Query"],
            "operationId": "queryHealth",
            "summary": "Query service data directory",
            "description": "Reports the directory this process reads and which of the seven Parquet files are present. It does not count rows.",
            "responses": {
                "200": {
                    "description": "Process is up",
                    "content": {"application/json": {"schema": {"$ref": "#/components/schemas/QueryHealth"}}},
                }
            },
        }
    }
    return paths


INTRO = (
    "Query service: `python scripts/query_api.py` reads a local Parquet directory and answers "
    "GET `/api/carriers`, `/api/safety`, `/api/inspections`, `/api/shippers`, `/api/bonds`, "
    "`/api/vehicles`, and `/api/changes` as JSON. GitHub Pages does not execute these routes. "
    "A browser URL such as `/?format=json` is an HTML page.\n\n"
    "Each published column is a query parameter. Repeat `dot`, or pass `dots` with commas or spaces, "
    "for several USDOTs. Dotted operators use a single dot: `name.contains`, `name.prefix`, `name.ieq`, "
    "`st.in`, `power_units.gte`, `email.null`. A request with no predicate is refused. "
    "`limit` defaults to 25 and caps at 100. `returned` is the page size, not a census total. "
    "NULL, 0, N, Y, and X stay distinct. `nat_*_oos_avg` values are the 2009-2010 literals in the safety file.\n\n"
    "Static files below remain byte downloads. They are not this query service."
)


def write_openapi(path: Path) -> None:
    spec = json.loads(path.read_text())
    description = spec["info"].get("description", "")
    marker = "Static, machine-readable access"
    if marker in description:
        rest = description[description.index(marker):]
        spec["info"]["description"] = INTRO + "\n\n" + rest
    elif not description.startswith("Query service:"):
        spec["info"]["description"] = INTRO + "\n\n" + description
    spec["info"]["version"] = "1.1.0"
    servers = spec.setdefault("servers", [])
    if not any(item.get("url") == "http://127.0.0.1:8787" for item in servers):
        servers.insert(0, {
            "url": "http://127.0.0.1:8787",
            "description": "Query service from python scripts/query_api.py. The static site does not serve these routes.",
        })
    tags = spec.setdefault("tags", [])
    if not any(item.get("name") == "Query" for item in tags):
        tags.insert(0, {
            "name": "Query",
            "description": "JSON reads of the published Parquet files. One column parameter, several DOTs, or a dotted operator.",
        })
    paths = spec.setdefault("paths", {})
    for key in [key for key in paths if key.startswith("/api/")]:
        del paths[key]
    spec["paths"] = {**query_paths(), **paths}
    components = spec.setdefault("components", {}).setdefault("schemas", {})
    components["QueryPage"] = {
        "type": "object",
        "required": ["resource", "file", "limit", "offset", "returned", "rows"],
        "properties": {
            "resource": {"type": "string"},
            "file": {"type": "string"},
            "snapshot": {"type": ["string", "null"], "description": "dataset_version from meta.json, or null when that file is absent."},
            "limit": {"type": "integer"},
            "offset": {"type": "integer"},
            "returned": {"type": "integer", "description": "Rows in this response, not the number of matching rows in the file and not a census population."},
            "missing": {"type": "array", "items": {"type": "string"}, "description": "Requested columns absent from this snapshot."},
            "rows": {"type": "array", "items": {"type": "object", "additionalProperties": True}},
        },
    }
    components["QueryError"] = {
        "type": "object",
        "required": ["error"],
        "properties": {
            "error": {"type": "string"},
            "missing": {"type": "array", "items": {"type": "string"}},
            "data_dir": {"type": "string"},
        },
    }
    components["QueryHealth"] = {
        "type": "object",
        "properties": {
            "ok": {"type": "boolean"},
            "data_dir": {"type": "string"},
            "snapshot": {"type": ["string", "null"]},
            "files": {"type": "object", "additionalProperties": {"type": "boolean"}},
        },
    }
    path.write_text(json.dumps(spec, indent=2) + "\n")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        origin = os.environ.get("QUERY_CORS", "*")
        self.send_header("Access-Control-Allow-Origin", origin)
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", os.environ.get("QUERY_CORS", "*"))
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path.rstrip("/") or "/"
        if route == "/api/health":
            directory = data_dir()
            files = {spec["file"]: (directory / spec["file"]).is_file() for spec in RESOURCES.values()}
            self._send(200, {
                "ok": True,
                "data_dir": str(directory),
                "snapshot": snapshot_label(directory),
                "files": files,
            })
            return
        name = route.removeprefix("/api/")
        if name not in RESOURCES:
            self._send(404, {"error": "unknown route", "routes": [f"/api/{item}" for item in RESOURCES] + ["/api/health"]})
            return
        try:
            status, payload = run_query(name, parse_qs(parsed.query, keep_blank_values=True))
        except ValueError as exc:
            self._send(400, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(500, {"error": type(exc).__name__})
            return
        self._send(status, payload)


def serve() -> None:
    host = os.environ.get("QUERY_HOST", "127.0.0.1")
    port = int(os.environ.get("QUERY_PORT", "8787"))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"query api http://{host}:{port}  data {data_dir()}", flush=True)
    server.serve_forever()


def main() -> None:
    if "--write-openapi" in sys.argv:
        write_openapi(OPENAPI_PATH)
        print(OPENAPI_PATH)
        return
    serve()


if __name__ == "__main__":
    main()
