#!/usr/bin/env python3
"""JSON query service over the published Parquet files.

GitHub Pages serves the static site and the Parquet bytes. It does not run
this process. Start it beside a directory that already contains the artifacts:

    QUERY_DATA_DIR=web/public/data python scripts/query_api.py

GET /api/carriers?dot=1000206 returns JSON. Repeat `dot`, or pass `dots` with
commas or spaces, for several USDOTs. A published column is a query parameter.
GET /api/carrier-detail?dot=1000206 returns fleet, signal, the newest 25
inspections, their citations, the most cited section, the roadside units written on
those first-page reports, and the full inspection count for one USDOT.
GET /api/carrier-signals?dots=1,2 returns the harvest signal row and trailer counts
for those USDOTs, so a list of rows reads no national Parquet in the browser.
GET /api/carrier-detail?dot=1000206&changes=1 returns that USDOT's filing-ledger
rows with its legal name, so the record prints its filing changes without reading
the national ledger or the national profile file.
GET /api/search runs one browser desk search (q, st.in, power_units.gte, preset,
avg/gap/run, sort/order, search_field) and returns the same profile rows plus the
exact match total. GET /api/load and /api/health report the live load level
(low, medium, high) and admission counters; a request past the queue gets 503 and
the site falls back to its local DuckDB-WASM search.
Dotted operators use one dot: name.contains, st.in, power_units.gte, email.null.
A request with no predicate is refused. NULL, 0, N, Y, and X are not folded
together. This service does not score a carrier and does not call QCMobile.
"""

from __future__ import annotations

import json
import hashlib
import math
import os
import re
import shutil
import sys
import tempfile
import threading
import time
from datetime import date, datetime
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import duckdb

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ingest.census_company_fields import CENSUS_COMPANY_FIELDS
from scripts import desk_search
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
        "search": ["name", "dba", "officer_1", "officer_2", "street", "city", "email", "phone", "fax", "cell_phone", "mail_street", "mail_city"],
        "columns": {
            "dot": "int", "mc": "int", "name": "text", "dba": "text", "status": "text",
            "street": "text", "city": "text", "st": "text", "zip": "text", "country": "text",
            "phone": "text", "fax": "text", "cell_phone": "text", "email": "text",
            "officer_1": "text", "officer_2": "text",
            "mail_street": "text", "mail_city": "text", "mail_st": "text",
            "mail_zip": "text", "mail_country": "text",
            "power_units": "int", "truck_units": "int", "bus_units": "int",
            "drivers": "int", "total_cdl": "int", "intrastate_drivers": "int",
            "mcs150_date": "text", "add_date": "text",
            "mcs150_mileage": "int", "mcs150_mileage_year": "text", "op_type": "text",
            "safety_rating": "text", "safety_rating_date": "text", "review_date": "text",
            "review_type": "text", "hazmat_indicator": "text", "general_freight": "text",
            "carship": "text", "business_org_desc": "text",
            "common_authority_status": "text", "contract_authority_status": "text",
            "broker_authority_status": "text",
            "property_chk": "text", "passenger_chk": "text", "hhg_chk": "text",
            "private_auth_chk": "text", "enterprise_chk": "text",
            "bipd_insurance_on_file": "text", "bipd_insurance_required": "text",
            "bipd_required_amount": "int",
            "bond_insurance_on_file": "text", "bond_insurance_required": "text",
            "cargo_insurance_on_file": "text", "cargo_insurance_required": "text",
            "allowed_to_operate": "text", "mcs150_outdated": "text",
            "oos_date": "text", "oos_reason": "text", "oos_rescinded_date": "text",
            "auth_revocations": "int",
            "insurance_filings": "int",
            "phone_carrier_count": "int", "email_carrier_count": "int",
            "address_carrier_count": "int",
            "phone_inactive_count": "int", "email_inactive_count": "int",
            "address_inactive_count": "int",
            "insight_phone_key": "text", "insight_email_key": "text",
            "insight_address_key": "text",
            **{name: ("int" if kind in ("int", "bigint") else "text") for name, _source, kind, _category, _title in CENSUS_COMPANY_FIELDS},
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
            "crash_older": "int",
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
        "summary": "VIN and plate key. One row is one stop. Report number and date are on roadside_units.",
        "order": "vin_norm",
        "aliases": {"vin": "vin_norm", "plate": "plate_norm"},
        "columns": {
            "vin_norm": "text", "plate_norm": "text", "dot": "int", "lic_state": "text",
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

# Files /api/search and the other published-file routes can read. The server
# verifies these against the publication receipt, then copies them into a
# private process-lifetime directory. A missing optional file is a valid older
# generation only when the receipt also omits it.
CARRIER_DETAIL_FILES = (
    "carrier_fleet_summary.parquet",
    "carrier_signals.parquet",
    "inspections_history.parquet",
    "inspection_violations.parquet",
    "roadside_units.parquet",
    "vin_decode.parquet",
    "inspection_pulse.parquet",
    "trailer_seen.parquet",
    "violations.parquet",
)
PINNED_PUBLICATION_FILES = (
    "carriers_details.parquet",
    "meta.json",
    "safety.parquet",
    *CARRIER_DETAIL_FILES,
    "carrier_vehicles.parquet",
    "vin_plate_index.parquet",
    "inactive_census.parquet",
    "category_pool.json",
    "snapshot_stats.json",
    "changes.parquet",
    "carrier_shippers.parquet",
    "broker_bonds.parquet",
)
REQUIRED_PINNED_FILES = ("carriers_details.parquet", "meta.json")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
GENERATION_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_pinned_directory: Path | None = None
_pinned_identity: dict | None = None
_pinned_temp: tempfile.TemporaryDirectory | None = None

RESERVED = {"limit", "offset", "sort", "order", "fields", "format", "type", "q", "dots"}
OPS_ALL = {"eq", "ne", "in", "null"}
OPS_NUM = OPS_ALL | {"gt", "gte", "lt", "lte"}
OPS_TEXT = OPS_ALL | {"contains", "prefix", "ieq"}
_schema_lock = threading.Lock()
_schema_cache: dict[str, set[str]] = {}

# Admission control. A search holds one active slot; overflow waits in a short
# bounded queue and is refused with 503 once the queue is full. The load level
# the site shows is derived from the same counters, never from a guess.
def _env_number(name: str, default: float) -> float:
    """Read a number from the environment, keeping an explicit 0 distinct from unset."""
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


MAX_ACTIVE = max(1, int(_env_number("QUERY_MAX_ACTIVE", 4)))
MAX_QUEUE = max(0, int(_env_number("QUERY_MAX_QUEUE", 16)))
MAX_PER_IP = max(1, int(_env_number("QUERY_MAX_PER_IP", 2)))
WAIT_SECONDS = max(0.0, _env_number("QUERY_WAIT_MS", 2000) / 1000.0)
RATE_LIMIT_COUNT = max(0, int(_env_number("QUERY_RATE_LIMIT_COUNT", 120)))
RATE_LIMIT_WINDOW = max(1.0, _env_number("QUERY_RATE_LIMIT_WINDOW", 60))
CACHE_MAX_ENTRIES = max(0, int(_env_number("QUERY_CACHE_ENTRIES", 128)))
CACHE_MAX_BYTES = max(0, int(_env_number("QUERY_CACHE_BYTES", 16 * 1024 * 1024)))
_active = 0
_queued = 0
_active_by_ip: dict[str, int] = {}
_gate = threading.Condition()
_rate_windows: dict[str, tuple[float, int]] = {}


class Busy(RuntimeError):
    """The queue is full or the wait timed out. The caller should fall back."""


class RateLimited(Busy):
    """This client already holds the per-IP limit. Answered 429, not 503."""


def check_rate_limit(ip: str | None) -> None:
    """Refuse a client that exceeds the request budget for the sliding window."""
    if RATE_LIMIT_COUNT <= 0 or not ip:
        return
    now = time.monotonic()
    with _gate:
        started, count = _rate_windows.get(ip, (now, 0))
        if now - started >= RATE_LIMIT_WINDOW:
            started, count = now, 0
        count += 1
        _rate_windows[ip] = (started, count)
        if len(_rate_windows) > 4096:
            for key, (begin, _seen) in list(_rate_windows.items()):
                if now - begin >= RATE_LIMIT_WINDOW:
                    _rate_windows.pop(key, None)
    if count > RATE_LIMIT_COUNT:
        raise RateLimited("request rate exceeded for this address")


class SearchCache:
    """Small bounded LRU for identical search answers on this pinned generation."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: dict[tuple, tuple[int, dict, int]] = {}
        self._order: list[tuple] = []
        self._bytes = 0

    def get(self, key: tuple) -> tuple[int, dict] | None:
        if CACHE_MAX_ENTRIES <= 0 or CACHE_MAX_BYTES <= 0:
            return None
        with self._lock:
            item = self._items.get(key)
            if item is None:
                return None
            self._order.remove(key)
            self._order.append(key)
            status, payload, size = item
            return status, json.loads(json.dumps(payload))

    def put(self, key: tuple, status: int, payload: dict) -> None:
        if CACHE_MAX_ENTRIES <= 0 or CACHE_MAX_BYTES <= 0:
            return
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        size = len(raw)
        if size > CACHE_MAX_BYTES:
            return
        with self._lock:
            if key in self._items:
                self._bytes -= self._items[key][2]
                self._order.remove(key)
            self._items[key] = (status, payload, size)
            self._order.append(key)
            self._bytes += size
            while self._order and (len(self._order) > CACHE_MAX_ENTRIES or self._bytes > CACHE_MAX_BYTES):
                oldest = self._order.pop(0)
                self._bytes -= self._items.pop(oldest, (0, {}, 0))[2]


_search_cache = SearchCache()


def cache_key(query: dict[str, list[str]], limit: int, offset: int) -> tuple:
    identity = pinned_identity()
    return (
        identity["generation"], identity["manifest_sha256"], identity["data_base_url"],
        limit, offset,
        tuple(sorted((str(name), tuple(values)) for name, values in query.items())),
    )


def load_state() -> dict:
    with _gate:
        active, queued = _active, _queued
    ratio = active / MAX_ACTIVE if MAX_ACTIVE else 0.0
    if queued > 0 or ratio >= 0.8:
        level = "high"
    elif ratio >= 0.5:
        level = "medium"
    else:
        level = "low"
    return {
        "level": level,
        "active": active,
        "queued": queued,
        "max_active": MAX_ACTIVE,
        "max_queue": MAX_QUEUE,
        "max_per_ip": MAX_PER_IP,
        "accepting": active < MAX_ACTIVE or queued < MAX_QUEUE,
        "ratio": round(ratio, 3),
    }


class slot:
    """Reserve one active query slot, waiting up to WAIT_SECONDS in the queue.

    Pass the client address to also hold this process's per-IP share, so one
    caller cannot occupy every slot and starve everyone else.
    """

    def __init__(self, ip: str | None = None):
        self.ip = ip

    def _release_ip(self) -> None:
        if self.ip is None:
            return
        held = _active_by_ip.get(self.ip, 0) - 1
        if held <= 0:
            _active_by_ip.pop(self.ip, None)
        else:
            _active_by_ip[self.ip] = held

    def __enter__(self):
        global _active, _queued
        with _gate:
            if self.ip is not None:
                held = _active_by_ip.get(self.ip, 0)
                if held >= MAX_PER_IP:
                    raise RateLimited("too many concurrent searches from this address")
                _active_by_ip[self.ip] = held + 1
            try:
                if _active < MAX_ACTIVE:
                    _active += 1
                    return self
                if _queued >= MAX_QUEUE:
                    raise Busy("server is at capacity")
                _queued += 1
                deadline = time.monotonic() + WAIT_SECONDS
                while _active >= MAX_ACTIVE:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        _queued -= 1
                        _gate.notify()
                        raise Busy("queue wait timed out")
                    _gate.wait(remaining)
                _queued -= 1
                _active += 1
            except BaseException:
                self._release_ip()
                raise
        return self

    def __exit__(self, exc_type, exc, tb):
        global _active
        with _gate:
            _active -= 1
            self._release_ip()
            _gate.notify()
        return False


def source_data_dir() -> Path:
    raw = os.environ.get("QUERY_DATA_DIR", "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    for candidate in (ROOT / "web" / "public" / "data", ROOT / "data" / "export"):
        if candidate.is_dir():
            return candidate
    return ROOT / "web" / "public" / "data"


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def pin_data_dir(source: Path) -> None:
    """Verify one generation and pin its query dependencies for this process."""
    global _pinned_directory, _pinned_identity, _pinned_temp
    source = source.resolve()
    selector_path = source / "generation.json"
    if not selector_path.is_file():
        raise ValueError(f"generation.json is missing in {source}")
    selector = json.loads(selector_path.read_text(encoding="utf-8"))
    if not isinstance(selector, dict):
        raise ValueError("generation.json must contain a JSON object")
    generation = selector.get("generation")
    if not isinstance(generation, str) or not GENERATION_ID.fullmatch(generation):
        raise ValueError("generation.json has an invalid generation id")
    data_base_url = selector.get("data_base_url")
    if not isinstance(data_base_url, str):
        raise ValueError("generation.json is missing data_base_url")
    parsed_base = urlparse(data_base_url.rstrip("/"))
    if (
        parsed_base.scheme != "https" or not parsed_base.netloc
        or parsed_base.username or parsed_base.password
        or parsed_base.query or parsed_base.fragment
        or parsed_base.path.rstrip("/") != f"/generations/{generation}"
    ):
        raise ValueError("generation.json data_base_url is not the selected immutable generation")
    manifest_digest = selector.get("publication_manifest_sha256")
    if not isinstance(manifest_digest, str) or not HEX64.fullmatch(manifest_digest):
        raise ValueError("generation.json has an invalid publication_manifest_sha256")

    receipt_path = source / "publication-manifest.json"
    if not receipt_path.is_file():
        raise ValueError("publication-manifest.json is missing")
    raw_receipt = receipt_path.read_bytes()
    if hashlib.sha256(raw_receipt).hexdigest() != manifest_digest:
        raise ValueError("publication-manifest.json does not match generation.json")
    receipt = json.loads(raw_receipt)
    if not isinstance(receipt, dict) or receipt.get("schema") != "publication-files-v1":
        raise ValueError("publication-manifest.json has an unsupported schema")
    files = receipt.get("files")
    if not isinstance(files, dict):
        raise ValueError("publication-manifest.json has no files object")

    temp = tempfile.TemporaryDirectory(prefix="fmcsa-query-pin-")
    pinned = Path(temp.name)
    try:
        checked: list[tuple[str, Path, str, int]] = []
        for name in PINNED_PUBLICATION_FILES:
            source_file = source / name
            entry = files.get(name)
            present = source_file.is_file()
            if source_file.exists() and not present:
                raise ValueError(f"publication dependency is not a file: {name}")
            if entry is None:
                if present:
                    raise ValueError(f"publication dependency is present but absent from receipt: {name}")
                if name in REQUIRED_PINNED_FILES:
                    raise ValueError(f"required publication dependency is missing: {name}")
                continue
            if not isinstance(entry, dict):
                raise ValueError(f"publication receipt entry is malformed: {name}")
            expected_digest = entry.get("sha256")
            expected_bytes = entry.get("bytes")
            if not isinstance(expected_digest, str) or not HEX64.fullmatch(expected_digest):
                raise ValueError(f"publication receipt sha256 is malformed: {name}")
            if not isinstance(expected_bytes, int) or isinstance(expected_bytes, bool) or expected_bytes < 0:
                raise ValueError(f"publication receipt byte count is malformed: {name}")
            if not present:
                raise ValueError(f"publication dependency is missing but listed in receipt: {name}")
            if source_file.stat().st_size != expected_bytes:
                raise ValueError(f"publication dependency byte count mismatch: {name}")
            if _file_sha256(source_file) != expected_digest:
                raise ValueError(f"publication dependency sha256 mismatch: {name}")
            checked.append((name, source_file, expected_digest, expected_bytes))
        for name, source_file, expected_digest, expected_bytes in checked:
            target = pinned / name
            shutil.copyfile(source_file, target)
            if target.stat().st_size != expected_bytes or _file_sha256(target) != expected_digest:
                raise ValueError(f"pinned publication dependency verification failed: {name}")
            os.chmod(target, 0o400)
    except BaseException:
        temp.cleanup()
        raise

    _pinned_temp = temp
    _pinned_directory = pinned
    _pinned_identity = {
        "generation": generation,
        "manifest_sha256": manifest_digest,
        "data_base_url": data_base_url.rstrip("/"),
    }


def pinned_identity() -> dict:
    if _pinned_identity is None:
        raise RuntimeError("query data directory is not pinned")
    return dict(_pinned_identity)


def data_dir() -> Path:
    if _pinned_directory is None:
        raise RuntimeError("query data directory is not pinned")
    return _pinned_directory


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
    with _schema_lock:
        cached = _schema_cache.get(key)
    if cached is not None:
        return cached
    rows = con.execute("DESCRIBE SELECT * FROM read_parquet(?)", [str(path)]).fetchall()
    cols = {str(row[0]) for row in rows}
    with _schema_lock:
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
        stripped = raw.strip()
        # A 300-digit literal parses to inf; reject the wire form, not just the value.
        if len(stripped) > 64 or not re.fullmatch(r"-?\d+(?:\.\d+)?", stripped):
            raise ValueError(f"expected a number, got {raw!r}")
        number = float(stripped)
        if not math.isfinite(number):
            raise ValueError("number is out of range")
        return number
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
        if word.isascii() and word.isdigit() and len(word) <= 10:
            number = int(word)
            if number <= 4294967295:
                if "dot" in resource["columns"]:
                    ors.append(f"{quote_ident('dot')} = ?")
                    params.append(number)
                if "mc" in resource["columns"]:
                    ors.append(f"{quote_ident('mc')} = ?")
                    params.append(number)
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


def carrier_detail(directory: Path, dot: int) -> dict:
    """Read the page once so citations follow exactly the returned inspection IDs.

    Every section degrades on its own file. ``sections`` says which files were
    present, so a missing fleet summary is not read as a carrier with no fleet,
    and a missing citation file is not read as clean inspections.
    """
    with duckdb.connect() as con:
        def section(filename: str, sql: str, *params: object) -> list[dict] | None:
            if not (directory / filename).is_file():
                return None
            result = con.execute(sql, [str(directory / filename), dot, *params])
            names = [column[0] for column in result.description]
            return [dict(zip(names, map(json_ready, row))) for row in result.fetchall()]

        lookup = "SELECT * FROM read_parquet(?) WHERE dot = ? LIMIT 1"
        fleet = section("carrier_fleet_summary.parquet", lookup)
        # The whole signal row: the browser reads history mix, OOS-rate place and top shipper from it.
        signal = section("carrier_signals.parquet", "SELECT * FROM read_parquet(?) WHERE dot = ? LIMIT 1")
        states = section("inspections_history.parquet", """
            SELECT DISTINCT upper(trim(st)) AS state FROM read_parquet(?)
            WHERE dot = ? AND length(trim(st)) = 2 ORDER BY 1
        """)
        page = section("inspections_history.parquet", """
            SELECT *, count(*) OVER () AS page_total FROM read_parquet(?) WHERE dot = ?
            ORDER BY date DESC, st DESC, lvl DESC, fac DESC, loc DESC,
                     report_no DESC, inspection_id DESC, gcvw DESC, dur_min DESC
            LIMIT 25
        """) or []
        total = page[0]["page_total"] if page else 0
        for row in page:
            del row["page_total"]
        ids = [row["inspection_id"] for row in page if row["inspection_id"] is not None]
        violations = None
        if (directory / "inspection_violations.parquet").is_file():
            violations = section("inspection_violations.parquet", """
                SELECT inspection_id, violation_id, seq_no, viol_code, viol_desc, oos, unit, ymd
                FROM read_parquet(?) WHERE dot = ? AND inspection_id IN (SELECT unnest(?))
                ORDER BY ymd DESC NULLS LAST, inspection_id, seq_no, violation_id
            """, ids) if ids else []
        # The section with the most citation rows for this carrier. The browser used to
        # read the whole national citation file for this single line, so the card pulled
        # ~55MB to print one phrase. The section text is not on the citation-line file.
        cited_section = None
        cited_present = (directory / "violations.parquet").is_file()
        if cited_present and {"section_desc", "dot"} <= file_columns(con, directory / "violations.parquet"):
            result = con.execute('''
                SELECT section_desc, count(*)::INTEGER AS n
                FROM read_parquet(?)
                WHERE dot = ? AND section_desc IS NOT NULL AND section_desc <> ''
                GROUP BY section_desc ORDER BY n DESC, section_desc LIMIT 1
            ''', [str(directory / "violations.parquet"), dot])
            row = result.fetchone()
            if row and str(row[0]).strip() and int(row[1]) > 0:
                cited_section = {"section": str(row[0]).strip(), "cites": int(row[1])}
        elif cited_present:
            cited_present = False
        page_equipment = page_equipment_for(
            con, directory, dot, [(row.get("st"), row.get("report_no")) for row in page]
        ) if page else None
    return {"dot": dot, "fleet": fleet[0] if fleet else None, "signal": signal[0] if signal else None,
            "history": {"rows": page, "total": total, "states": [r['state'] for r in states]}, "violations": violations,
            "pageEquipment": page_equipment, "citedSection": cited_section,
            "sections": {"fleet": (directory / "carrier_fleet_summary.parquet").is_file(),
                         "signal": (directory / "carrier_signals.parquet").is_file(),
                         "violations": (directory / "inspection_violations.parquet").is_file(),
                         "citedSection": cited_present}}


def page_equipment_for(con, directory: Path, dot: int, page_reports: list[tuple]) -> dict | None:
    """Roadside units written on the reports of the returned first page.

    Joins on this USDOT plus the report number inside its report state, so it never
    returns units from another stop. The roadside file's own ``ymd`` can lag the
    history date for the same report, so the date is not part of the key. Null when
    the roadside or decode file is absent: that is unavailable, not "no units". An
    empty row list is a confirmed miss for those reports in the window.
    """
    roadside = directory / "roadside_units.parquet"
    decode = directory / "vin_decode.parquet"
    if not (roadside.is_file() and decode.is_file()):
        return None
    cutoff = (date.fromisoformat(snapshot_label(directory)).year - 2) * 10000 + 101
    # A report number inside its report state is the stop's key. The roadside
    # file's own ymd can lag the history file's date for the same report, so the
    # join does not use the date.
    keys = {((report or "").strip().upper(), (state or "").strip().upper())
            for state, report in page_reports if report and state}
    wanted = sorted({report for report, _state in keys})
    if not wanted:
        probe = con.execute('SELECT * FROM read_parquet(?) LIMIT 0', [str(roadside)])
        columns = [col[0] for col in probe.description]
        return {'dot': dot, 'cutoff': cutoff, 'columns': columns, 'rows': [], 'decoded': []}
    result = con.execute('''
        SELECT * FROM read_parquet(?)
        WHERE dot = ? AND ymd >= ? AND upper(trim(report_number)) IN (SELECT unnest(?))
        ORDER BY ymd DESC, report_state, report_number, vin, vin2
    ''', [str(roadside), dot, cutoff, wanted])
    columns = [col[0] for col in result.description]
    state_index, report_index = (columns.index(name) for name in ('report_state', 'report_number'))
    rows = [row for row in result.fetchall()
            if ((row[report_index] or '').strip().upper(), (row[state_index] or '').strip().upper()) in keys]
    slots = [columns.index(key) for key in ('vin', 'vin2')]
    patterns = {vin[:8] + vin[9] for row in rows for slot in slots
                if len(vin := (row[slot] or '').strip().upper()) == 17}
    decoded = []
    if patterns:
        result = con.execute('''
            SELECT pattern, make, model, model_year, engine_model, trailer_body,
                   trailer_type, vehicle_type, body_class FROM read_parquet(?)
            WHERE pattern IN (SELECT unnest(?)) ORDER BY pattern
        ''', [str(decode), sorted(patterns)])
        names = [col[0] for col in result.description]
        decoded = [dict(zip(names, row)) for row in result.fetchall()]
    return {'dot': dot, 'cutoff': cutoff, 'columns': columns, 'rows': rows, 'decoded': decoded}


def carrier_signal_rows(directory: Path, dots: list[int]) -> dict:
    """Per-DOT signal row and trailer counts for the listed USDOTs, in one narrow read.

    The list rows print gap cells, VIN counts and trailer counts from the harvest's
    signal columns. That used to mean every search pulled the whole national
    carrier_signals file; the same columns answered here are the ones the browser
    already reads. A generation without either file answers null for that section,
    so the browser keeps its local path instead of reading a missing file as zero.
    """
    out: dict = {"signals": None, "trailers": None, "runPlaces": None,
                 "sections": {"signals": False, "trailers": False, "runPlaces": False}}
    with duckdb.connect() as con:
        signals = directory / "carrier_signals.parquet"
        if signals.is_file():
            result = con.execute(
                "SELECT * FROM read_parquet(?) WHERE dot IN (SELECT unnest(?)) ORDER BY dot",
                [str(signals), dots],
            )
            names = [column[0] for column in result.description]
            rows = {}
            for row in result.fetchall():
                record = {name: json_ready(value) for name, value in zip(names, row)}
                rows[str(record["dot"])] = record
            out["signals"] = rows
            out["sections"]["signals"] = True
            # The rank of each requested USDOT's longest vehicle- and driver-clear run
            # among the carriers that have one. The browser used to read the whole
            # 18MB national signal file to compute this one rank. The pool is scanned
            # once here, so a card open costs one narrow response instead.
            placed = con.execute("""
                WITH v AS (
                  SELECT dot, rank() OVER (ORDER BY run_vclear DESC)::INTEGER AS place,
                    count(*) OVER ()::INTEGER AS carriers
                  FROM read_parquet(?) WHERE run_vclear IS NOT NULL
                ),
                d AS (
                  SELECT dot, rank() OVER (ORDER BY run_dclear DESC)::INTEGER AS place,
                    count(*) OVER ()::INTEGER AS carriers
                  FROM read_parquet(?) WHERE run_dclear IS NOT NULL
                )
                SELECT x.dot, v.place AS v_place, v.carriers AS v_carriers,
                  d.place AS d_place, d.carriers AS d_carriers
                FROM (SELECT unnest(?) AS dot) x
                LEFT JOIN v ON v.dot = x.dot
                LEFT JOIN d ON d.dot = x.dot
            """, [str(signals), str(signals), dots])
            place_names = [column[0] for column in placed.description]
            out["runPlaces"] = {
                str(record.pop("dot")): record
                for record in (dict(zip(place_names, map(json_ready, row))) for row in placed.fetchall())
            }
            out["sections"]["runPlaces"] = True
        trailers = directory / "trailer_seen.parquet"
        if trailers.is_file():
            result = con.execute(
                "SELECT dot, trailers, shared FROM read_parquet(?) WHERE dot IN (SELECT unnest(?)) ORDER BY dot",
                [str(trailers), dots],
            )
            out["trailers"] = {
                str(int(dot)): {"trailers": json_ready(count), "shared": json_ready(shared)}
                for dot, count, shared in result.fetchall()
            }
            out["sections"]["trailers"] = True
    return out


def carrier_pulse(directory: Path, dots: list[int]) -> dict:
    """Daily inspection pulse for many USDOTs in one read. Only the listed DOTs are returned."""
    if not (directory / "inspection_pulse.parquet").is_file():
        return {"pulse": None}
    with duckdb.connect() as con:
        result = con.execute("""
            SELECT dot::INTEGER AS dot, date::INTEGER AS date, count(*)::INTEGER AS inspections,
              sum(CASE WHEN coalesce(oos,0)>0 OR coalesce(v_oos,0)>0 OR coalesce(d_oos,0)>0
                       THEN 1 ELSE 0 END)::INTEGER AS "oosEvents"
            FROM read_parquet(?) WHERE dot IN (SELECT unnest(?)) GROUP BY dot, date ORDER BY dot, date
        """, [str(directory / "inspection_pulse.parquet"), dots])
        names = [column[0] for column in result.description]
        rows = [dict(zip(names, map(json_ready, row))) for row in result.fetchall()]
    by_dot: dict[str, list[dict]] = {str(dot): [] for dot in dots}
    for row in rows:
        by_dot[str(row.pop("dot"))].append(row)
    return {"pulse": by_dot}


RUN_LENGTH_BEST_SQL = """
WITH ordered AS (
  SELECT dot::INTEGER AS dot, date::INTEGER AS date,
    row_number() OVER (PARTITION BY dot ORDER BY ord) AS n,
    (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
      AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean,
    (viol IS NOT NULL AND viol > 0) AS marked,
    (coalesce(v_oos, 0) > 0) AS vehicle_oos,
    (coalesce(d_oos, 0) > 0) AS driver_oos
  FROM read_parquet(?) WHERE dot IN (SELECT unnest(?))
),
tagged AS (
  SELECT dot, date, n, 'clean' AS kind FROM ordered WHERE clean
  UNION ALL SELECT dot, date, n, 'viol' FROM ordered WHERE marked
  UNION ALL SELECT dot, date, n, 'vclear' FROM ordered WHERE NOT vehicle_oos
  UNION ALL SELECT dot, date, n, 'voos' FROM ordered WHERE vehicle_oos
  UNION ALL SELECT dot, date, n, 'dclear' FROM ordered WHERE NOT driver_oos
  UNION ALL SELECT dot, date, n, 'doos' FROM ordered WHERE driver_oos
),
best AS (
  SELECT dot, kind, cnt, start_date, end_date FROM (
    SELECT dot, kind, cnt, start_date, end_date,
      row_number() OVER (PARTITION BY dot, kind ORDER BY cnt DESC, end_date DESC, start_date DESC) AS rk
    FROM (
      SELECT dot, kind, count(*)::INTEGER AS cnt,
        min(date)::INTEGER AS start_date, max(date)::INTEGER AS end_date
      FROM (
        SELECT dot, date, kind, n - row_number() OVER (PARTITION BY dot, kind ORDER BY n) AS grp
        FROM tagged
      )
      GROUP BY dot, kind, grp
    )
  )
  WHERE rk = 1
)
SELECT dot,
  coalesce(max(CASE WHEN kind = 'clean' THEN cnt END), 0)::INTEGER AS clean,
  max(CASE WHEN kind = 'clean' THEN start_date END) AS clean_start,
  max(CASE WHEN kind = 'clean' THEN end_date END) AS clean_end,
  coalesce(max(CASE WHEN kind = 'viol' THEN cnt END), 0)::INTEGER AS violations,
  max(CASE WHEN kind = 'viol' THEN start_date END) AS viol_start,
  max(CASE WHEN kind = 'viol' THEN end_date END) AS viol_end,
  coalesce(max(CASE WHEN kind = 'vclear' THEN cnt END), 0)::INTEGER AS vclear,
  max(CASE WHEN kind = 'vclear' THEN start_date END) AS vclear_start,
  max(CASE WHEN kind = 'vclear' THEN end_date END) AS vclear_end,
  coalesce(max(CASE WHEN kind = 'voos' THEN cnt END), 0)::INTEGER AS voos,
  max(CASE WHEN kind = 'voos' THEN start_date END) AS voos_start,
  max(CASE WHEN kind = 'voos' THEN end_date END) AS voos_end,
  coalesce(max(CASE WHEN kind = 'dclear' THEN cnt END), 0)::INTEGER AS dclear,
  max(CASE WHEN kind = 'dclear' THEN start_date END) AS dclear_start,
  max(CASE WHEN kind = 'dclear' THEN end_date END) AS dclear_end,
  coalesce(max(CASE WHEN kind = 'doos' THEN cnt END), 0)::INTEGER AS doos,
  max(CASE WHEN kind = 'doos' THEN start_date END) AS doos_start,
  max(CASE WHEN kind = 'doos' THEN end_date END) AS doos_end
FROM best GROUP BY dot
"""

RUN_LENGTH_NOW_SQL = """
WITH ordered AS (
  SELECT dot::INTEGER AS dot,
    row_number() OVER (PARTITION BY dot ORDER BY newest) AS n,
    (coalesce(v_oos, 0) > 0) AS vehicle_oos,
    (coalesce(d_oos, 0) > 0) AS driver_oos
  FROM read_parquet(?) WHERE dot IN (SELECT unnest(?))
),
first_vehicle AS (SELECT dot, min(n) AS first_oos FROM ordered WHERE vehicle_oos GROUP BY dot),
first_driver AS (SELECT dot, min(n) AS first_oos FROM ordered WHERE driver_oos GROUP BY dot)
SELECT o.dot,
  sum(CASE WHEN NOT o.vehicle_oos AND o.n < coalesce(v.first_oos, 2147483647) THEN 1 ELSE 0 END)::INTEGER AS vclear_now,
  sum(CASE WHEN NOT o.driver_oos AND o.n < coalesce(d.first_oos, 2147483647) THEN 1 ELSE 0 END)::INTEGER AS dclear_now
FROM ordered o
LEFT JOIN first_vehicle v ON v.dot = o.dot
LEFT JOIN first_driver d ON d.dot = o.dot
GROUP BY o.dot
"""


def carrier_run_lengths(directory: Path, dots: list[int]) -> dict:
    """Longest inspection runs per USDOT, in one read. Rows are the same SQL the list used locally.

    Only the narrow pulse file is read: ord is the forward run order and newest the reverse one.
    A generation without the pulse file answers null, so the browser keeps its history-file read.
    """
    path = directory / "inspection_pulse.parquet"
    if not path.is_file():
        return {"runLengths": None, "sections": {"pulse": False}}
    with duckdb.connect() as con:
        best = con.execute(RUN_LENGTH_BEST_SQL, [str(path), dots])
        best_names = [column[0] for column in best.description]
        rows = {str(dot): {"dot": dot} for dot in dots}
        for row in best.fetchall():
            record = dict(zip(best_names, map(json_ready, row)))
            rows[str(record.pop("dot"))].update(record)
        now = con.execute(RUN_LENGTH_NOW_SQL, [str(path), dots])
        now_names = [column[0] for column in now.description]
        for row in now.fetchall():
            record = dict(zip(now_names, map(json_ready, row)))
            rows[str(record.pop("dot"))].update(record)
    for record in rows.values():
        record.setdefault("vclear_now", 0)
        record.setdefault("dclear_now", 0)
    return {"runLengths": rows, "sections": {"pulse": True}}
def carrier_equipment(directory: Path, dot: int) -> dict:
    """Equipment is requested separately; keep the same order and cap as the harvest."""
    cutoff = (date.fromisoformat(snapshot_label(directory)).year - 2) * 10000 + 101
    with duckdb.connect(config={'threads': 2}) as con:
        result = con.execute('''
            SELECT * FROM read_parquet(?) WHERE dot = ? AND ymd >= ?
            ORDER BY ymd DESC, report_state, report_number, vin, vin2 LIMIT 25000
        ''', [str(directory / 'roadside_units.parquet'), dot, cutoff])
        columns = [col[0] for col in result.description]
        rows = result.fetchall()
        slots = [columns.index(key) for key in ('vin', 'vin2')]
        patterns = {vin[:8] + vin[9] for row in rows for slot in slots
                    if len(vin := (row[slot] or '').strip().upper()) == 17}
        decoded = []
        if patterns:
            result = con.execute('''
                SELECT pattern, make, model, model_year, engine_model, trailer_body,
                       trailer_type, vehicle_type, body_class FROM read_parquet(?)
                WHERE pattern IN (SELECT unnest(?)) ORDER BY pattern
            ''', [str(directory / 'vin_decode.parquet'), sorted(patterns)])
            names = [col[0] for col in result.description]
            decoded = [dict(zip(names, row)) for row in result.fetchall()]
    return {'dot': dot, 'cutoff': cutoff, 'columns': columns, 'rows': rows, 'decoded': decoded}


# The filing categories the record's "Filing changes" block prints. The browser used to
# read the whole national ledger and then the whole national profile file for one name.
FILING_CHANGE_CATEGORIES = (
    "carrier_status", "authority", "insurance", "fleet", "safety_rating",
    "operations", "registration", "identity", "contact",
)


def carrier_names(directory: Path, dots: list[int]) -> dict:
    """Legal name for each requested USDOT from the profile file.

    The card used to read the whole 202MB profile file for the names of the other
    carriers sharing a VIN. One small response answers the same lookup, and a
    generation without the file answers ``names: null`` so the browser keeps its
    local read instead of reading a missing file as unnamed carriers.
    """
    path = directory / "carriers_details.parquet"
    if not path.is_file():
        return {"names": None, "sections": {"names": False}}
    with duckdb.connect() as con:
        present = file_columns(con, path)
        if not {"dot", "name"} <= present:
            return {"names": None, "sections": {"names": False}}
        result = con.execute(
            "SELECT dot, name FROM read_parquet(?) WHERE dot IN (SELECT unnest(?))",
            [str(path), list(dots)],
        )
        names = {int(d): str(n).strip() for d, n in result.fetchall()
                 if d is not None and n is not None and str(n).strip()}
    return {"names": names, "sections": {"names": True}}


def carrier_shippers(directory: Path, dot: int, limit: int) -> dict:
    """Shipper rows recorded on this USDOT's inspections, ranked like the browser read.

    ``limit`` is the raw row cap the browser fetches before it canonicalizes and
    re-ranks, so the browser can group the rows exactly as its local read does. A
    generation without the file answers ``rows: null``, never an empty list.
    """
    path = directory / "carrier_shippers.parquet"
    if not path.is_file():
        return {"dot": dot, "rows": None, "sections": {"shippers": False}}
    with duckdb.connect() as con:
        present = file_columns(con, path)
        if not {"dot", "shipper", "loads", "last_date"} <= present:
            return {"dot": dot, "rows": None, "sections": {"shippers": False}}
        result = con.execute("""
            SELECT dot, shipper, loads::INTEGER AS loads, last_date::INTEGER AS last_date
            FROM read_parquet(?)
            WHERE dot = ?
            ORDER BY loads DESC, last_date DESC
            LIMIT ?
        """, [str(path), dot, limit])
        names = [column[0] for column in result.description]
        rows = [dict(zip(names, map(json_ready, row))) for row in result.fetchall()]
    return {"dot": dot, "rows": rows, "sections": {"shippers": True}}


def carrier_changes(directory: Path, dot: int, limit: int) -> dict:
    """Filing-ledger rows for one USDOT, newest first, with the legal name attached.

    The timezone columns come back as epoch milliseconds: DuckDB's Python conversion of
    ``TIMESTAMP WITH TIME ZONE`` needs pytz, and this service runs without it. A
    generation whose ledger has no filing column answers null, so the browser keeps its
    local read instead of reading a missing file as an empty ledger. An empty row list
    is a confirmed miss for this USDOT.
    """
    path = directory / "changes.parquet"
    if not path.is_file():
        return {"dot": dot, "rows": None, "sections": {"changes": False}}
    with duckdb.connect() as con:
        present = file_columns(con, path)
        if not {"dot", "category", "change_id"} <= present:
            return {"dot": dot, "rows": None, "sections": {"changes": False}}
        result = con.execute("""
            SELECT change_id, dot, category, change_type, title, description, st,
              CAST(epoch_ms(source_updated_at) AS BIGINT) AS source_updated_at,
              CAST(epoch_ms(event_date) AS BIGINT) AS event_date,
              old_value, new_value,
              CAST(epoch_ms(first_observed_at) AS BIGINT) AS first_observed_at,
              source_dataset
            FROM read_parquet(?)
            WHERE dot = ? AND category IN (SELECT unnest(?))
            ORDER BY coalesce(source_updated_at, first_observed_at) DESC NULLS LAST,
              first_observed_at DESC NULLS LAST, change_id ASC
            LIMIT ?
        """, [str(path), dot, list(FILING_CHANGE_CATEGORIES), limit])
        names = [column[0] for column in result.description]
        rows = [dict(zip(names, map(json_ready, row))) for row in result.fetchall()]
        # One profile row per USDOT, so the name lookup cannot multiply the ledger.
        name = None
        state = None
        if (directory / "carriers_details.parquet").is_file():
            profile = con.execute(
                "SELECT name, st FROM read_parquet(?) WHERE dot = ? LIMIT 1",
                [str(directory / "carriers_details.parquet"), dot],
            ).fetchone()
            if profile:
                name, state = profile[0], profile[1]
    for row in rows:
        row["carrier_name"] = str(name).strip() if name and str(name).strip() else "(Carrier name unavailable)"
        # coalesce(ch.st, c.st): only a null ledger state falls back to the profile state.
        if row.get("st") is None and state is not None:
            row["st"] = str(state)
    return {"dot": dot, "rows": rows, "sections": {"changes": True}}


def _query_detail(query: dict[str, list[str]]) -> tuple[int, dict]:
    values = query.get("dot", [])
    if len(values) != 1 or not re.fullmatch(r"[0-9]{1,10}", values[0]):
        raise ValueError("expected one positive integer dot")
    dot = int(values[0])
    if not 0 < dot <= 0xFFFFFFFF:
        raise ValueError("dot outside unsigned 32-bit carrier range")
    directory = data_dir()
    if 'inspection_ids' in query:
        values = query['inspection_ids']
        if len(values) != 1:
            raise ValueError('inspection_ids must be one comma-separated value')
        ids = [part.strip() for part in values[0].split(',') if part.strip()]
        if not ids or len(ids) > 200 or any(not re.fullmatch(r'[0-9]{1,12}', item) for item in ids):
            raise ValueError('inspection_ids must contain 1 to 200 inspection IDs')
        path = directory / 'inspection_violations.parquet'
        if not path.is_file():
            return 503, {'error': 'inspection violations unavailable'}
        with duckdb.connect() as con:
            result = con.execute('''
                SELECT inspection_id, violation_id, seq_no, viol_code, viol_desc, oos, unit, ymd
                FROM read_parquet(?) WHERE dot = ? AND inspection_id IN (SELECT unnest(?))
                ORDER BY ymd DESC NULLS LAST, inspection_id, seq_no, violation_id
            ''', [str(path), dot, ids])
            names = [column[0] for column in result.description]
            violations = [dict(zip(names, map(json_ready, row))) for row in result.fetchall()]
        return 200, {'dot': dot, 'violations': violations, 'sections': {'violations': True}}
    if 'changes' in query:
        if query['changes'] != ['1']:
            raise ValueError('changes must be 1')
        limit = parse_int_param(query.get('limit', []), 'limit', 500, 500)
        return 200, carrier_changes(directory, dot, limit)
    if 'shippers' in query:
        if query['shippers'] != ['1']:
            raise ValueError('shippers must be 1')
        limit = parse_int_param(query.get('limit', []), 'limit', 40, 400)
        return 200, carrier_shippers(directory, dot, limit)
    if 'equipment' in query:
        if query['equipment'] != ['1']:
            raise ValueError('equipment must be 1')
        if not all((directory / name).is_file() for name in ('roadside_units.parquet', 'vin_decode.parquet')):
            return 503, {'error': 'equipment unavailable'}
        return 200, carrier_equipment(directory, dot)
    # Only the history file is required: fleet, signal and citations each degrade alone.
    if not (directory / "inspections_history.parquet").is_file():
        return 503, {"error": "carrier detail unavailable", "missing": ["inspections_history.parquet"]}
    return 200, carrier_detail(directory, dot)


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


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def cors_origin(self) -> str:
        configured = os.environ.get("QUERY_CORS", "*").strip()
        if configured == "*":
            return "*"
        allowed = [item.strip() for item in configured.split(",") if item.strip()]
        origin = (self.headers.get("Origin") or "").strip()
        if origin and origin in allowed:
            return origin
        return allowed[0] if allowed else "*"

    def origin_rejected(self, route: str) -> bool:
        """With an explicit allowlist, refuse callers that did not come from it.

        Browser fetches from the site send Origin; an unallowed one, or a
        tunnel call with no Origin (curl, another site, a preview origin), is
        refused before any query runs. Loopback publisher health checks have
        no CF-Connecting-IP and stay available.
        """
        configured = os.environ.get("QUERY_CORS", "*").strip()
        if configured == "*":
            return False
        allowed = [item.strip() for item in configured.split(",") if item.strip()]
        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            return origin not in allowed
        if route == "/api/health":
            return False
        return bool((self.headers.get("CF-Connecting-IP") or "").strip())

    def client_key(self) -> str:
        # Behind the cloudflared tunnel every request arrives from loopback, so the
        # socket peer is the tunnel itself. Trust CF-Connecting-IP only when the
        # peer is loopback (the server binds 127.0.0.1 in production).
        peer = self.client_address[0]
        if peer in ("127.0.0.1", "::1"):
            forwarded = (self.headers.get("CF-Connecting-IP") or "").strip()
            if forwarded:
                return forwarded
        return peer

    def _send(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", self.cors_origin())
        self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        if self.origin_rejected(self.path.split("?", 1)[0].rstrip("/") or "/"):
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.cors_origin())
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query, keep_blank_values=True)
        if self.origin_rejected(route):
            self._send(403, {"error": "origin not allowed"})
            return
        if route == "/api/health":
            directory = data_dir()
            files = {spec["file"]: (directory / spec["file"]).is_file() for spec in RESOURCES.values()}
            self._send(200, {
                "ok": True,
                "data_dir": str(directory),
                "snapshot": snapshot_label(directory),
                "publication": pinned_identity(),
                "files": files,
                "load": load_state(),
            })
            return
        if route in ("/api/pulse", "/api/run-lengths", "/api/carrier-signals", "/api/carrier-names"):
            try:
                check_rate_limit(self.client_key())
                values = query.get("dots", [])
                if len(values) != 1:
                    raise ValueError("dots must be one comma-separated value")
                parts = [part.strip() for part in values[0].split(",") if part.strip()]
                if not parts or len(parts) > 50 or any(not re.fullmatch(r"[0-9]{1,10}", part) for part in parts):
                    raise ValueError("dots must contain 1 to 50 positive integers")
                dots = sorted({int(part) for part in parts})
                if any(not 0 < dot <= 0xFFFFFFFF for dot in dots):
                    raise ValueError("dot outside unsigned 32-bit carrier range")
                with slot(self.client_key()):
                    status = 200
                    if route == "/api/pulse":
                        payload = carrier_pulse(data_dir(), dots)
                    elif route == "/api/carrier-signals":
                        payload = carrier_signal_rows(data_dir(), dots)
                    elif route == "/api/carrier-names":
                        payload = carrier_names(data_dir(), dots)
                    else:
                        payload = carrier_run_lengths(data_dir(), dots)
                    payload = {**payload, "publication": pinned_identity()}
            except RateLimited as exc:
                self._send(429, {"error": str(exc), "load": load_state()})
                return
            except Busy as exc:
                self._send(503, {"error": str(exc), "load": load_state()})
                return
            except ValueError as exc:
                self._send(400, {"error": str(exc)})
                return
            except Exception as exc:
                self._send(500, {"error": type(exc).__name__})
                return
            self._send(status, payload)
            return
        if route == "/api/load":
            self._send(200, load_state())
            return
        name = route.removeprefix("/api/")
        if name == "search":
            try:
                limit = parse_int_param(query.get("limit", []), "limit", 25, 1000)
                offset = parse_int_param(query.get("offset", []), "offset", 0, 50000)
                check_rate_limit(self.client_key())
                key = cache_key(query, limit, offset)
                cached = _search_cache.get(key)
                if cached is None:
                    with slot(self.client_key()):
                        status, payload = desk_search.search_carriers(data_dir(), query, limit, offset)
                        if status == 200:
                            _search_cache.put(key, status, payload)
                else:
                    status, payload = cached
                if status == 200:
                    payload = {**payload, "publication": pinned_identity()}
            except RateLimited as exc:
                self._send(429, {"error": str(exc), "load": load_state()})
                return
            except Busy as exc:
                self._send(503, {"error": str(exc), "load": load_state()})
                return
            except ValueError as exc:
                self._send(400, {"error": str(exc)})
                return
            except Exception as exc:
                self._send(500, {"error": type(exc).__name__})
                return
            self._send(status, payload)
            return
        if name not in RESOURCES and name != "carrier-detail":
            self._send(404, {"error": "unknown route", "routes": [f"/api/{item}" for item in RESOURCES] + ["/api/search", "/api/carrier-detail", "/api/carrier-signals", "/api/carrier-names", "/api/health", "/api/load"]})
            return
        try:
            check_rate_limit(self.client_key())
            with slot(self.client_key()):
                status, payload = _query_detail(query) if name == "carrier-detail" else run_query(name, query)
                if status == 200:
                    payload = {**payload, "publication": pinned_identity()}
        except RateLimited as exc:
            self._send(429, {"error": str(exc), "load": load_state()})
            return
        except Busy as exc:
            self._send(503, {"error": str(exc), "load": load_state()})
            return
        except ValueError as exc:
            self._send(400, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(500, {"error": type(exc).__name__})
            return
        self._send(status, payload)


def serve() -> None:
    pin_data_dir(source_data_dir())
    host = os.environ.get("QUERY_HOST", "127.0.0.1")
    port = int(os.environ.get("QUERY_PORT", "8787"))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"query api http://{host}:{port}  data {data_dir()}", flush=True)
    server.serve_forever()


def main() -> None:
    serve()


if __name__ == "__main__":
    main()
