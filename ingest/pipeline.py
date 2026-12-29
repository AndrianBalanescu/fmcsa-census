#!/usr/bin/env python3
"""
TransparentDOT Pipeline — FMCSA Carrier Profile & Safety Ingest Pipeline.

Generates seven browser Parquet artifacts (see DATASET_FILES below) plus JSON
manifests for the static app: carriers_details, safety, changes,
inspections_history, carrier_shippers, broker_bonds and vin_plate_index.
`meta.json` records per-file SHA-256, byte size and row count. Profile columns
cover census identity/contacts/fleet, selected authority and insurance fields,
OOS order fields and computed insight keys. Safety aggregates cover a rolling
731-day window; any `nat_*_oos_avg` values carried in safety.parquet are
hardcoded 2009-2010 literals, not current national benchmarks.
"""

import argparse
import csv
import gzip
import hashlib
import http.client
import io
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from datetime import datetime, timedelta, timezone
import duckdb

try:
    from ingest.carrier_insights import generate_carrier_insights
except ImportError:
    from carrier_insights import generate_carrier_insights
try:
    from ingest.federal_dates import get_24_month_cutoff
except ImportError:
    from federal_dates import get_24_month_cutoff
try:
    from ingest.oos_selection import oos_joins
except ImportError:
    from oos_selection import oos_joins
try:
    from ingest.census_company_fields import (
        CENSUS_COMPANY_FIELD_NAMES,
        census_company_ledger_fields,
        census_company_select,
    )
except ImportError:
    from census_company_fields import (
        CENSUS_COMPANY_FIELD_NAMES,
        census_company_ledger_fields,
        census_company_select,
    )

DATA_DIR = "data"
RAW_DIR = os.path.join(DATA_DIR, "raw")
OUT_DIR = os.path.join(DATA_DIR, "export")

SOURCE_IDS = {
    "census": "az4n-8mr2",
    "crashes": "aayw-vxb3",
    "inspections": "fx4q-ay7w",
    "carrier_awh": "6eyk-hxee",
    "oos_orders": "p2mt-9ige",
    "revocations": "wb4f-neki",
    "roadside_units": "rbkj-cgst",
    "insurance": "c5y8-a4uz",
    "violations": "8mt8-2mdr",
    "inspection_violations": "876r-jsdb",
    "authority_history": "9mw4-x3tu",
}

SOURCE_PATHS = {
    "census": os.path.join(DATA_DIR, "census_raw.csv"),
    "crashes": os.path.join(RAW_DIR, "crashes.csv"),
    "inspections": os.path.join(RAW_DIR, "inspections.csv"),
    "carrier_awh": os.path.join(RAW_DIR, "carrier_awh.csv"),
    "oos_orders": os.path.join(RAW_DIR, "oos_orders.csv"),
    "revocations": os.path.join(RAW_DIR, "revocations.csv"),
    "roadside_units": os.path.join(RAW_DIR, "roadside_units.csv"),
    "insurance": os.path.join(RAW_DIR, "insurance.csv"),
    "violations": os.path.join(RAW_DIR, "violations.csv"),
    "inspection_violations": os.path.join(RAW_DIR, "inspection_violations.csv"),
    "authority_history": os.path.join(RAW_DIR, "authority_history.csv"),
}

# Producer-owned source catalogue. meta.json carries this list so /status and
# other readers render whatever the harvest actually covers instead of keeping
# a second hand-maintained list. Order is the display order.
SOURCE_CATALOG = {
    "census": {
        "name": "Carrier census",
        "use": "Registration, contacts, fleet, and profile fields. Status I rows are a separate file.",
    },
    "carrier_awh": {
        "name": "Authority and insurance snapshot",
        "use": "Selected authority and insurance fields, joined by USDOT.",
    },
    "insurance": {
        "name": "Motus insurance filings",
        "use": "Every form row. broker_bonds.parquet keeps BMC-84/85.",
    },
    "inspections": {
        "name": "Safety inspections",
        "use": "Roadside inspection events used for history, shipper text, and safety counts.",
    },
    "crashes": {
        "name": "Reported crashes",
        "use": "Crash summaries and change events.",
    },
    "oos_orders": {
        "name": "Out-of-service orders",
        "use": "OOS orders. The open order is the row with no rescind date on this snapshot. STATUS is not the order status.",
    },
    "revocations": {
        "name": "Authority suspensions",
        "use": "Motus RevokeSuspend history. This is not the separate revocation dataset sa6p-acbp.",
    },
    "roadside_units": {
        "name": "Roadside units",
        "use": "VIN and plate readings recorded on an inspection. A plate here is one reading, not a fixed identity.",
    },
    "violations": {
        "name": "SMS violation input",
        "use": "Experimental. Monthly SMS calculation input. Not the inspection violation list.",
    },
    "inspection_violations": {
        "name": "Inspection violations",
        "use": "MCMIS violation lines. Code, text, and OOS flag, joined to the inspection by inspection id.",
    },
    "authority_history": {
        "name": "Authority history",
        "use": "Served date, action, and disposition for one USDOT. The card shows the newest 40.",
    },
}

_WHOLE_FILE_NOTE = "SODA: the whole dataset, paged, saved here as one local file."
_CHANGE_DATE_NOTE = "SODA: once that local file is on disk, rows with change_date at or after the newest stored value, merged by id. A row that leaves the federal extract stays until a full download."
_CHANGE_DATE_VIOLATIONS_NOTE = "SODA: once that local file is on disk, rows with change_date at or after the newest stored value. Every stored line for an inspection_id in the delta is replaced. A row that leaves the federal extract stays until a full download."

DATASET_FILES = (
    "carriers_details.parquet", "safety.parquet", "changes.parquet",
    "inspections_history.parquet", "carrier_shippers.parquet",
    "broker_bonds.parquet", "vin_plate_index.parquet",
)
# On-demand companions. A browser range-reads one USDOT. They are not in the
# seven-file offline download and they are not required for an older generation.
COMPANION_FILES = (
    "violations.parquet",
    "inspection_violations.parquet",
    "authority_history.parquet",
    "roadside_units.parquet",
    "category_pool.json",
    "insurance_filings.parquet",
    "inactive_census.parquet",
    "inactive_contacts.parquet",
    "violation_codes.json",
    "violation_code_tops.json",
    "trailer_seen.parquet",
    # Snapshot-invariant desk signals: one row per USDOT plus the snapshot
    # scalars. The browser reads these instead of rescanning the history,
    # roadside and VIN files on every page.
    "carrier_signals.parquet",
    "inspection_pulse.parquet",
    "snapshot_stats.json",
    "oos_orders.parquet",
    "oos_recent.json",
    # carrier_fleet_summary.parquet is built by the publish step after
    # vin_decode.parquet exists, not by this pipeline; verify_publication.py
    # checks its input receipts and hashes it into publication-manifest.json.
)


_SODA_BASE_URL = "https://data.transportation.gov/resource"
# Measured 2026-12-28 on the VM: Socrata answers HTTP 503 even to $limit=1 while
# the metadata endpoint returns 200, so throttle/outage responses are not about
# page size. Fewer, larger requests are therefore strictly better: start at
# 100,000 rows (proven to work), grow toward 200,000 after a clean streak, and
# remember the size in the checkpoint. A server that caps $limit lower simply
# returns fewer rows, which the loop accepts and adopts as the new size.
_SODA_PAGE_FLOOR = 25_000
_SODA_PAGE_CEILING = 200_000
_SODA_PAGE_SIZE = 100_000
_SODA_PAGE_GROW_AFTER = 8
_SODA_USER_AGENT = "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)"
_SODA_RETRYABLE_STATUS = {408, 409, 425, 429, 500, 502, 503, 504}
# 876r-jsdb also publishes part numbers, unit ids, citation numbers and defect
# verification. The card and the CHANGE_DATE merge do not read those columns.
# A 5,000-row page on 2026-12-19 was 756,209 bytes for the whole row and
# 583,707 bytes for this list.
_SODA_SELECT = {
    "inspection_violations": (
        "change_date,inspection_id,insp_violation_id,seq_no,"
        "insp_viol_unit,out_of_service_indicator,viol_code,viol_desc"
    ),
}


def _soda_select(name):
    return _SODA_SELECT.get(name) or ""


def _soda_url(path, params=None):
    query = dict(params or {})
    token = os.environ.get("SOCRATA_APP_TOKEN", "").strip()
    if token:
        query["$$app_token"] = token
    suffix = f"?{urllib.parse.urlencode(query, quote_via=urllib.parse.quote)}" if query else ""
    return f"{_SODA_BASE_URL}/{path}{suffix}"


def _soda_request(url, timeout=300, max_retries=5):
    """GET a SODA resource body, retrying transient failures for the same URL."""
    last_error = None
    for attempt in range(1, max_retries + 1):
        try:
            request = urllib.request.Request(
                url,
                headers={"User-Agent": _SODA_USER_AGENT, "Accept-Encoding": "identity"},
            )
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            last_error = error
            if error.code not in _SODA_RETRYABLE_STATUS or attempt >= max_retries:
                raise
            # A 429 means our own read rate is too high; waiting longer than the
            # generic 5 s step is what lets the next page through.
            base = 20 if error.code == 429 else 5
            delay = min(180, base * (2 ** (attempt - 1)))
            retry_after = error.headers.get("Retry-After") if error.headers else None
            if retry_after and str(retry_after).strip().isdigit():
                delay = min(300, int(str(retry_after).strip()))
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException, OSError) as error:
            last_error = error
            if attempt >= max_retries:
                raise
            delay = min(120, 5 * (2 ** (attempt - 1)))
        print(f"    [soda] attempt {attempt}/{max_retries} failed ({type(last_error).__name__}: {str(last_error)[:120]}); retrying in {delay}s")
        time.sleep(delay)
    # Not the URL: it carries $$app_token, and this message reaches the journal
    # and the GitHub Actions log.
    raise RuntimeError(f"SODA request exhausted retries: {type(last_error).__name__}: {str(last_error)[:200]}") from last_error


def _soda_source_version(dataset_id):
    """rowsUpdatedAt for a dataset, or None when the metadata cannot be read.

    The resume state is pinned to this. A source that is edited without changing
    its row count would otherwise splice two vintages into one CSV.
    """
    try:
        metadata = json.loads(_soda_request(
            f"https://data.transportation.gov/api/views/{dataset_id}.json", timeout=60).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(metadata, dict):
        return None
    version = metadata.get("rowsUpdatedAt") or metadata.get("dataUpdatedAt")
    return version if isinstance(version, int) and version > 0 else None


def _soql_literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def _soda_total_rows(dataset_id, where=None):
    params = {"$select": "count(*)"}
    if where:
        params["$where"] = where
    body = _soda_request(_soda_url(f"{dataset_id}.json", params), timeout=120)
    try:
        payload = json.loads(body.decode("utf-8"))
        total = int(payload[0]["count"])
    except (ValueError, TypeError, KeyError, IndexError, UnicodeDecodeError) as error:
        raise RuntimeError(f"Socrata count for {dataset_id} is unreadable: {error}") from error
    if total < 0:
        raise RuntimeError(f"Socrata count for {dataset_id} is negative: {total}")
    return total


def _soda_export_names(dataset_id, api_names):
    """Map SODA field names back to the column names the export endpoint used.

    The builders read the CSV headers the export endpoint wrote. SODA JSON CSV
    uses field names (lowercase), and one dataset renames a field for display:
    authority_history fieldName ``mod_col_1`` is exported as OP_AUTH_TYPE.
    Metadata ``name`` is that display name, so it is the correct mapping source.
    """
    mapping = {"mod_col_1": "OP_AUTH_TYPE"}
    try:
        metadata_url = f"https://data.transportation.gov/api/views/{dataset_id}.json"
        metadata = json.loads(_soda_request(metadata_url, timeout=60).decode("utf-8"))
    except Exception:
        metadata = {}
    columns = metadata.get("columns") if isinstance(metadata, dict) else None
    if isinstance(columns, list):
        for column in columns:
            if not isinstance(column, dict) or column.get("fieldType") != "data":
                continue
            field = str(column.get("fieldName") or "").strip()
            name = str(column.get("name") or "").strip()
            if field and name:
                mapping[field.lower()] = name
    return [mapping.get(str(name).strip().lower(), str(name).strip().upper()) for name in api_names]


def _split_csv_header(body):
    separator = body.find(b"\n")
    if separator < 0:
        raise ValueError("SODA CSV page has no header line")
    header = body[:separator].rstrip(b"\r").decode("utf-8-sig")
    names = next(csv.reader(io.StringIO(header)), [])
    if not names:
        raise ValueError("SODA CSV page has an empty header")
    return names, body[separator + 1:]


def _count_csv_rows(reader):
    """Record count for a CSV reader. Parsing matters: fields can contain newlines."""
    records = 0
    width = None
    for row in reader:
        if width is None:
            width = len(row)
        elif len(row) != width:
            raise ValueError(f"SODA CSV row has {len(row)} fields; header has {width}")
        records += 1
    if width is None:
        return 0, 0
    return records - 1, width


def _count_csv_page(body):
    """Record count for one page already held in memory."""
    return _count_csv_rows(csv.reader(io.StringIO(body.decode("utf-8"))))


def _count_csv_file(handle):
    """Record count for a finished file. The file is read through, not slurped.
    The census CSV is multiple GB; one `read()` crossed the harvest unit's 8GB cap.
    """
    text = io.TextIOWrapper(handle, encoding="utf-8", newline="")
    try:
        return _count_csv_rows(csv.reader(text))
    finally:
        text.detach()


def _fetch_soda_page(name, dataset_id, offset, remaining, limit, where=None, select=None):
    """Fetch one complete page and report how many rows the server returned.

    Returns ``(names, payload, rows_returned)``. An error at this size is
    retried at the same size: measured 2026-12-28, Socrata returned 503 even
    for a one-row request, so shrinking the page does not avoid it. If a
    complete response carries fewer rows than requested, the server capped
    ``$limit``; the rows are still valid consecutive rows from ``offset``, so
    they are accepted and the caller adopts the smaller size.
    """
    last_error = None
    for attempt in range(1, 6):
        params = {"$limit": str(limit), "$offset": str(offset), "$order": ":id"}
        if where:
            params["$where"] = where
        if select:
            params["$select"] = select
        url = _soda_url(f"{dataset_id}.csv", params)
        expected = min(limit, remaining)
        try:
            body = _soda_request(url, timeout=300, max_retries=1)
            names, payload = _split_csv_header(body)
            records, _width = _count_csv_page(body)
            if records > expected:
                raise ValueError(
                    f"SODA page at offset {offset} returned {records} records; expected at most {expected}"
                )
            if records == 0 and expected > 0:
                raise ValueError(
                    f"SODA page at offset {offset} returned no records; expected up to {expected}"
                )
            if records < expected:
                print(f"    [soda] {name}: server returned {records:,} rows for a {limit:,}-row request; adopting that page size")
            return names, payload, records
        except urllib.error.HTTPError as error:
            last_error = error
            if attempt >= 5:
                break
            print(f"    [soda] incomplete page for {name} at offset {offset} (attempt {attempt}/5): {error}")
            delay = 15 * attempt
            if error.code == 429:
                delay = min(180, 20 * (2 ** (attempt - 1)))
                retry_after = error.headers.get("Retry-After") if error.headers else None
                if retry_after and str(retry_after).strip().isdigit():
                    delay = max(delay, min(300, int(str(retry_after).strip())))
            time.sleep(delay)
        except Exception as error:
            last_error = error
            if attempt >= 5:
                break
            print(f"    [soda] incomplete page for {name} at offset {offset} (attempt {attempt}/5): {error}")
            time.sleep(15 * attempt)
    raise RuntimeError(
        f"could not download a complete SODA page for {name} at offset {offset}: {last_error}"
    ) from last_error


def _read_soda_state(path):
    try:
        with open(path, encoding="utf-8") as handle:
            state = json.load(handle)
    except (OSError, ValueError):
        return None
    return state if isinstance(state, dict) else None


def _write_soda_state(path, state):
    temporary = path + ".tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(state, handle)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def _download_soda(name, dataset_id, target_path, page_size=_SODA_PAGE_SIZE, where=None, expected_version=None):
    """Download a Socrata dataset through the paginated SODA API.

    The old export endpoint is deprecated with a 22 Dec 2026 sunset and answers
    Range requests with a full 200 chunked body, so byte resume is impossible.
    SODA pagination is therefore explicit: stable ``:id`` order, a baseline row
    count, one complete page at a time, and a fsynced state file after each
    page. A failed source keeps its pages and resumes at the next whole page;
    the existing target is replaced only after every expected record is on disk.
    ``where`` is a SoQL predicate. A full-file download leaves it empty. A
    resume only continues a part written for the same predicate.
    """
    if page_size < 1:
        raise ValueError("SODA page size must be positive")
    os.makedirs(os.path.dirname(target_path) or ".", exist_ok=True)
    temporary = target_path + ".part"
    state_path = temporary + ".soda.json"
    version = _soda_source_version(dataset_id) if expected_version is None else expected_version
    if version is None:
        # A blind download during a 429 on metadata is never allowed: without a
        # version we cannot tell two vintages apart on resume or at completion.
        raise RuntimeError(f"SODA source version for {name} is unreadable; refusing to download without a pinned version")
    if expected_version is not None:
        live_version = _soda_source_version(dataset_id)
        if live_version is not None and live_version != expected_version:
            print(f"    [soda] {name}: public version moved {expected_version} -> {live_version} before download; using the live version")
            version = live_version
    total = _soda_total_rows(dataset_id, where)
    where_key = where or ""
    select = _soda_select(name)

    records = 0
    header_names = None
    state_names = None
    bytes_written = 0
    state = _read_soda_state(state_path)
    resumable = (
        isinstance(state, dict)
        and state.get("dataset_id") == dataset_id
        and state.get("total") == total
        # A resume across a source edit would append pages of a different vintage
        # to the ones already on disk, under one stamped version. Version is never
        # None here, so an unread checkpoint without a version never matches.
        and state.get("source_version") is not None
        and state.get("source_version") == version
        # Page boundaries carry no meaning: rows are fetched in a stable :id
        # order for one source version, so a part written with a larger page
        # size resumes cleanly at the recorded row offset with the current size.
        and (state.get("where") or "") == where_key
        and (state.get("select") or "") == select
        and isinstance(state.get("records"), int)
        and 0 <= state["records"] <= total
        and isinstance(state.get("bytes"), int)
        and state["bytes"] >= 0
        and isinstance(state.get("header_names"), list)
        and bool(state["header_names"])
        and os.path.isfile(temporary)
        and os.path.getsize(temporary) >= state["bytes"]
    )
    if resumable:
        # A crash can tear the final write; pages only count once fsynced+stated.
        with open(temporary, "r+b") as handle:
            handle.truncate(state["bytes"])
        records = state["records"]
        header_names = [str(value) for value in state["header_names"]]
        state_names = [str(value) for value in state.get("api_names") or []]
        bytes_written = state["bytes"]
        print(f"    [soda] resuming {name} at record {records:,}/{total:,}")
    else:
        for path in (temporary, state_path, state_path + ".tmp"):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass

    limit = page_size
    if resumable and isinstance(state.get("page_size"), int) and _SODA_PAGE_FLOOR <= state["page_size"] <= _SODA_PAGE_CEILING:
        # Keep the size the previous run settled on instead of probing upward again.
        limit = state["page_size"]
    clean_streak = 0
    # Set when the server returns fewer rows than requested for a full-size
    # request: that is its effective $limit, so growth stops there instead of
    # probing the same cap every 8 pages. Persisted across a resume.
    server_cap = state.get("server_cap") if resumable and isinstance(state, dict) else None
    if not isinstance(server_cap, int) or server_cap < _SODA_PAGE_FLOOR:
        server_cap = None
    if server_cap is not None:
        limit = min(limit, server_cap)

    with open(temporary, "ab") as output:
        if total == 0 and header_names is None:
            names, _payload, _used = _fetch_soda_page(name, dataset_id, 0, 0, 1, where, select)
            header_names = _soda_export_names(dataset_id, names)
            state_names = names
            output.write((",".join(header_names) + "\n").encode("utf-8"))
            output.flush()
            os.fsync(output.fileno())
            bytes_written = output.tell()
            _write_soda_state(state_path, {
                "dataset_id": dataset_id, "total": total, "page_size": limit,
                "server_cap": server_cap,
                "source_version": version, "api_names": names, "where": where_key,
                "select": select,
                "records": 0, "bytes": bytes_written, "header_names": header_names,
            })

        pages_since_version_check = 0
        while records < total:
            # Fail fast the moment Socrata swaps the dataset mid-download. Otherwise
            # we only notice at the end (or never, if total stayed the same), and a
            # mutated edit that keeps the same row count shifts :id offsets so
            # whole pages would repeat or skip rows before the version check runs.
            pages_since_version_check += 1
            if pages_since_version_check >= 8:
                pages_since_version_check = 0
                mid_version = _soda_source_version(dataset_id)
                if mid_version is not None and mid_version != version:
                    raise RuntimeError(
                        f"SODA source {name} changed mid-download ({version} -> {mid_version}) at {records:,}/{total:,} rows; restarting cleanly on next run"
                    )
            remaining = total - records
            names, payload, rows_got = _fetch_soda_page(name, dataset_id, records, remaining, limit, where, select)
            used = rows_got
            if header_names is None:
                header_names = _soda_export_names(dataset_id, names)
                state_names = names
                output.write((",".join(header_names) + "\n").encode("utf-8"))
            elif names != state_names:
                # A page is only a continuation of the file if its columns are the
                # same. A mid-download schema change would otherwise be appended and
                # later read by the builders with ignore_errors, dropping rows.
                raise RuntimeError(f"SODA columns changed mid-download for {name} at offset {records}: {names} != {state_names}")
            if payload:
                output.write(payload)
                if not payload.endswith(b"\n"):
                    output.write(b"\n")
            output.flush()
            os.fsync(output.fileno())
            records += used
            bytes_written = output.tell()
            if rows_got < min(limit, remaining):
                # The server capped $limit below what we asked for. Its rows are
                # still consecutive from this offset, so the file stays correct.
                limit = rows_got
                server_cap = rows_got
                clean_streak = 0
            else:
                clean_streak += 1
                grow_to = limit * 2 if server_cap is None else min(server_cap, limit * 2)
                grow_to = min(_SODA_PAGE_CEILING, grow_to)
                if clean_streak >= _SODA_PAGE_GROW_AFTER and grow_to > limit:
                    limit = grow_to
                    clean_streak = 0
                    print(f"    [soda] {name}: {_SODA_PAGE_GROW_AFTER} clean pages in a row; growing page to {limit:,} rows")
            _write_soda_state(state_path, {
                "dataset_id": dataset_id, "total": total, "page_size": limit,
                "server_cap": server_cap,
                "source_version": version, "api_names": names, "where": where_key,
                "select": select,
                "records": records, "bytes": bytes_written, "header_names": header_names,
            })
            print(f"    [soda] {name}: {records:,}/{total:,} records (page {limit:,})")

    # The loop counter cannot fail: it advances by `expected`. This re-reads what
    # is actually on disk, so a short file is caught before it replaces the target.
    with open(temporary, "rb") as written:
        on_disk = _count_csv_file(written)[0]
    if on_disk != total:
        raise RuntimeError(f"SODA download for {name} has {on_disk} records on disk, expected {total}")
    later_version = _soda_source_version(dataset_id)
    if version is not None and later_version != version:
        raise RuntimeError(f"SODA source {name} changed during the download ({version} -> {later_version}); the file is not one vintage")
    os.replace(temporary, target_path)
    for path in (state_path, state_path + ".tmp"):
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
    return True


# Inspections, crashes, and the MCMIS violation lines carry a federal
# CHANGE_DATE. A file already on disk is updated from rows whose change_date
# is at or after the newest value stored. Inspections and crashes match by
# INSPECTION_ID or CRASH_ID. MCMIS citation lines cannot match only on
# INSP_VIOLATION_ID: a republished inspection gets new violation ids, and the
# retired ids stay in the stored CSV. That merge replaces every stored line
# for an inspection_id that appears in the delta. Census, orders, insurance,
# the roadside file, and the monthly SMS violation extract do not use this
# path. A row that leaves the federal extract is not in the delta; the next
# full download is what removes it.
# A change_date delta cannot see a row the federal extract stopped publishing,
# so a run of deltas would keep a withdrawn inspection or crash forever. Force
# a full download after this many consecutive deltas to reconcile deletions.
MAX_DELTA_MERGES = 7
_CHANGE_DATE_SOURCES = {
    "inspections": ("INSPECTION_ID", "CHANGE_DATE", "change_date"),
    "crashes": ("CRASH_ID", "CHANGE_DATE", "change_date"),
    "inspection_violations": ("INSP_VIOLATION_ID", "CHANGE_DATE", "change_date"),
}


def _csv_header(path):
    with open(path, newline="", encoding="utf-8") as handle:
        return next(csv.reader(handle))


def source_catalog():
    """The source list this harvest covers, written into meta.json."""
    missing = [key for key in SOURCE_IDS if key not in SOURCE_CATALOG]
    if missing:
        print(f"  [source] catalog metadata missing for {', '.join(missing)}; using the key as the name", file=sys.stderr)
    extra = [key for key in SOURCE_CATALOG if key not in SOURCE_IDS]
    if extra:
        print(f"  [source] catalog entries not in SOURCE_IDS: {', '.join(extra)}; ignored", file=sys.stderr)
    ordered = [key for key in SOURCE_CATALOG if key in SOURCE_IDS] + [key for key in SOURCE_IDS if key not in SOURCE_CATALOG]
    rows = []
    for key in ordered:
        info = SOURCE_CATALOG.get(key, {})
        name = info.get("name") or key
        use = info.get("use") or "Source present in this generation; the status page has no description yet."
        mode = "changes" if key in _CHANGE_DATE_SOURCES else "whole"
        if mode == "whole":
            download = _WHOLE_FILE_NOTE
        elif key == "inspection_violations":
            download = _CHANGE_DATE_VIOLATIONS_NOTE
        else:
            download = _CHANGE_DATE_NOTE
        rows.append({
            "key": key,
            "id": SOURCE_IDS[key],
            "name": name,
            "use": use,
            "mode": mode,
            "download": download,
        })
    return rows


def _max_change_date(path, column):
    con = duckdb.connect()
    try:
        con.execute("SET memory_limit='1500MB'")
        con.execute("SET threads=1")
        quoted = '"' + column.replace('"', '""') + '"'
        row = con.execute(
            f"SELECT max({quoted}) FROM read_csv(?, header=true, all_varchar=true)",
            [path],
        ).fetchone()
    finally:
        con.close()
    if not row or row[0] is None:
        return None
    text = str(row[0]).strip()
    return text or None


def _merge_change_delta(base_path, delta_path, id_column):
    """Replace stored rows that appear in the delta, and append the new ids."""
    header = _csv_header(base_path)
    if _csv_header(delta_path) != header:
        raise RuntimeError(f"delta columns do not match {os.path.basename(base_path)}")
    if id_column not in header:
        raise RuntimeError(f"{os.path.basename(base_path)} has no {id_column}")
    quoted_id = '"' + id_column.replace('"', '""') + '"'
    select_list = ", ".join('"' + name.replace('"', '""') + '"' for name in header)
    temporary = base_path + ".merge.csv"
    base_sql = base_path.replace("'", "''")
    delta_sql = delta_path.replace("'", "''")
    out_sql = temporary.replace("'", "''")
    con = duckdb.connect()
    try:
        con.execute("SET memory_limit='2GB'")
        con.execute("SET threads=1")
        con.execute(
            f"""
            COPY (
                SELECT {select_list} FROM read_csv('{base_sql}', header=true, all_varchar=true) base
                ANTI JOIN read_csv('{delta_sql}', header=true, all_varchar=true) delta
                  ON base.{quoted_id} = delta.{quoted_id}
                UNION ALL
                SELECT {select_list} FROM read_csv('{delta_sql}', header=true, all_varchar=true)
            ) TO '{out_sql}' (FORMAT CSV, HEADER)
            """
        )
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        con.close()
    os.replace(temporary, base_path)


def _csv_column(header, wanted):
    wanted = wanted.upper()
    for name in header:
        if name.upper() == wanted:
            return name
    raise RuntimeError(f"CSV has no {wanted} column")


def _merge_inspection_violation_delta(base_path, delta_path):
    """Replace every stored citation line for an inspection named in the delta.

    Matching only INSP_VIOLATION_ID keeps retired ids after FMCSA republishes
    an inspection. On 876r-jsdb checked 2026-12-21, no inspection had more
    than one CHANGE_DATE, and the current rows for inspection 89760030 all
    carried that inspection's CHANGE_DATE. A change_date delta therefore
    contains the complete current line set for each touched inspection.
    """
    header = _csv_header(base_path)
    if _csv_header(delta_path) != header:
        raise RuntimeError(f"delta columns do not match {os.path.basename(base_path)}")
    inspection_column = _csv_column(header, "INSPECTION_ID")
    quoted_inspection = '"' + inspection_column.replace('"', '""') + '"'
    select_list = ", ".join('"' + name.replace('"', '""') + '"' for name in header)
    temporary = base_path + ".merge.csv"
    base_sql = base_path.replace("'", "''")
    delta_sql = delta_path.replace("'", "''")
    out_sql = temporary.replace("'", "''")
    con = duckdb.connect()
    try:
        con.execute("SET memory_limit='2GB'")
        con.execute("SET threads=1")
        con.execute(
            f"""
            COPY (
                SELECT {select_list}
                FROM read_csv('{base_sql}', header=true, all_varchar=true) base
                WHERE nullif(trim(base.{quoted_inspection}), '') IS NULL
                   OR nullif(trim(base.{quoted_inspection}), '') NOT IN (
                        SELECT DISTINCT nullif(trim({quoted_inspection}), '')
                        FROM read_csv('{delta_sql}', header=true, all_varchar=true)
                        WHERE nullif(trim({quoted_inspection}), '') IS NOT NULL
                   )
                UNION ALL
                SELECT {select_list} FROM read_csv('{delta_sql}', header=true, all_varchar=true)
            ) TO '{out_sql}' (FORMAT CSV, HEADER)
            """
        )
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        con.close()
    os.replace(temporary, base_path)


def _refresh_change_date(name, dataset_id, target, spec, version):
    """True when the file on disk was brought forward by CHANGE_DATE.

    False means the caller downloads the whole CSV, which is also the path
    that removes rows the federal extract no longer publishes. A full download
    runs after MAX_DELTA_MERGES consecutive deltas for the same reason.
    """
    id_column, csv_column, soda_field = spec
    previous = _source_stamp(target) or {}
    try:
        merges = int(previous.get("delta_merges") or 0)
    except (TypeError, ValueError):
        merges = 0
    if merges >= MAX_DELTA_MERGES:
        print(f"  [source] {name}: {merges} deltas since the last full download; downloading the whole file to drop withdrawn rows")
        return False
    watermark = _max_change_date(target, csv_column)
    if not watermark:
        print(f"  [source] {name} has no {csv_column}; downloading the whole file")
        return False
    where = f"{soda_field} >= {_soql_literal(watermark)}"
    delta_path = target + ".delta.csv"
    print(f"  [source] {name} change_date >= {watermark}")
    try:
        _download_soda(name, dataset_id, delta_path, where=where)
        with open(delta_path, "rb") as handle:
            delta_rows = _count_csv_file(handle)[0]
        if delta_rows == 0:
            os.remove(delta_path)
            _write_source_stamp(target, name, version, delta_merges=merges + 1)
            print(f"  [source] {name}: no rows at or after {watermark}")
            return True
        if name == "inspection_violations":
            _merge_inspection_violation_delta(target, delta_path)
        else:
            _merge_change_delta(target, delta_path, id_column)
        os.remove(delta_path)
        _write_source_stamp(target, name, version, delta_merges=merges + 1)
        print(f"  [source] {name}: merged {delta_rows:,} rows touched since {watermark}")
        return True
    except Exception as error:
        print(f"  [source] {name} change_date merge failed ({error}); downloading the whole file")
        for path in (delta_path, delta_path + ".part", delta_path + ".part.soda.json", delta_path + ".part.soda.json.tmp"):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass
        return False


def refresh_sources(force=False):
    """Download FMCSA source files whose public rowsUpdatedAt changed.

    Inspections, crashes, and MCMIS violation lines, when a CSV is already on
    disk, download the rows with change_date at or after the newest stored
    value. Inspections and crashes merge by id. MCMIS citation lines replace
    every stored line for an inspection_id that appears in the delta. Every
    other source is still the whole file.
    """
    state_file = os.path.join(OUT_DIR, "source_versions.json")
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
    except (OSError, ValueError):
        saved_state = {}
    # A hand-edited or truncated checkpoint must degrade to "no prior versions",
    # not crash the hourly job with AttributeError outside the except tuple.
    previous = saved_state.get("sources", saved_state) if isinstance(saved_state, dict) else {}
    if not isinstance(previous, dict):
        previous = {}

    current = {}
    for name, dataset_id in SOURCE_IDS.items():
        metadata = None
        last_err = None
        for attempt in range(1, 4):
            try:
                req = urllib.request.Request(
                    f"https://data.transportation.gov/api/views/{dataset_id}.json",
                    headers={"Accept": "application/json", "User-Agent": "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)"},
                )
                with urllib.request.urlopen(req, timeout=30) as response:
                    metadata = json.load(response)
                break
            except urllib.error.HTTPError as e:
                # Socrata returns transient 410/429/5xx during maintenance and
                # rate-limit windows; the hourly cron retries at the next slot,
                # but killing the run on a single poll failure leaves the data
                # stale with no signal difference from a genuine outage.
                last_err = e
                if e.code in (410, 429, 500, 502, 503, 504) and attempt < 3:
                    import time as _time
                    _time.sleep(15 * attempt)
                    continue
                raise
        if metadata is None:
            raise RuntimeError(f"Socrata metadata for {name} unreachable after retries: {last_err}")
        version = metadata.get("rowsUpdatedAt") or metadata.get("dataUpdatedAt")
        if isinstance(version, str) and version.strip().isdigit():
            version = int(version.strip())
        # A dict/list/empty version must not be stored: it would compare unequal to
        # every future epoch and force a multi-gigabyte download on every run.
        if isinstance(version, bool) or not isinstance(version, (int, float)) or version <= 0:
            raise RuntimeError(
                f"FMCSA metadata for {name} did not contain a usable update timestamp: {version!r}"
            )
        current[name] = version

    # A raw file that disappeared must be fetched again even when the public
    # version has not moved. Otherwise the caller sees "unchanged", exits before
    # the download loop, and the build dies on the missing CSV.
    missing = [name for name in SOURCE_IDS if not os.path.exists(SOURCE_PATHS[name])]
    changed = force or bool(missing) or any(
        previous.get(name) != version for name, version in current.items())
    if not changed:
        # A fresh runner restores outputs, not raw CSVs. Let main decide whether
        # any rebuild is needed before paying for multi-gigabyte downloads.
        print("  [freshness] FMCSA source versions unchanged; checking output artifacts.")
        return False, current

    # A changed source requires a coherent rebuild of the coupled Parquet outputs.
    # Reuse a source file by its own stamp, not by the last successful build:
    # a run that downloads a 1.8 GB CSV and then fails later must not pay for
    # the same body again on the next timer tick.
    if missing:
        print(f"  [source] Missing cached sources: {', '.join(missing)}")
    for name, dataset_id in SOURCE_IDS.items():
        target = SOURCE_PATHS[name]
        if not force and os.path.exists(target) and _source_is_current(target, name, current[name]):
            continue
        os.makedirs(os.path.dirname(target) or ".", exist_ok=True)
        spec = None if force else _CHANGE_DATE_SOURCES.get(name)
        # _refresh_change_date writes its own stamp, including the delta count.
        if spec and os.path.exists(target) and _refresh_change_date(name, dataset_id, target, spec, current[name]):
            continue
        print(f"  [source] Downloading {name} ({current[name]}) ...")
        _download_soda(name, dataset_id, target, expected_version=current[name])
        # Stamp the version the file was actually verified against (which can be
        # newer than `current[name]` if Socrata updated during our fetch).
        actual_version = _soda_source_version(dataset_id)
        if actual_version is None:
            raise RuntimeError(f"SODA version for {name} unreadable after download; refusing to stamp an unverified version")
        _write_source_stamp(target, name, actual_version)

    return True, current


def _source_stamp(target_path):
    """Version of the body on disk, written only after a completed download."""
    try:
        with open(target_path + ".source", "r", encoding="utf-8") as f:
            stamp = json.load(f)
    except (OSError, ValueError):
        return None
    return stamp if isinstance(stamp, dict) else None


def _source_is_current(target_path, name, version):
    """True when the body on disk is already at the public version.

    The stamp is exact. Without one, a body written after the source's update
    epoch is at least that version: a download that finished before a later
    failure is still the current body, so the next run must not fetch it again.
    """
    stamp = _source_stamp(target_path)
    if stamp and stamp.get("dataset") == name and stamp.get("version") == version:
        return True
    try:
        return os.path.getmtime(target_path) >= float(version)
    except (OSError, TypeError, ValueError):
        return False


def _write_source_stamp(target_path, name, version, delta_merges=0):
    temporary = target_path + ".source.tmp"
    with open(temporary, "w", encoding="utf-8") as f:
        json.dump({"dataset": name, "version": version, "delta_merges": delta_merges}, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temporary, target_path + ".source")


def save_source_versions(versions):
    state_file = os.path.join(OUT_DIR, "source_versions.json")
    os.makedirs(DATA_DIR, exist_ok=True)
    temporary_state = state_file + ".part"
    with open(temporary_state, "w", encoding="utf-8") as f:
        json.dump({"sources": versions, "checked_at": datetime.now(timezone.utc).isoformat()}, f, indent=2)
    os.replace(temporary_state, state_file)


def _sql_string(value):
    return value.replace("'", "''")


def _bound_duckdb(con):
    """Stay inside the harvest unit. MemoryMax is 8GB and the host has no swap.
    DuckDB spills to data/duckdb-tmp instead of being killed at the cap.
    """
    temporary = os.path.join(DATA_DIR, "duckdb-tmp")
    os.makedirs(temporary, exist_ok=True)
    con.execute(f"SET temp_directory='{_sql_string(os.path.abspath(temporary))}'")
    con.execute("SET memory_limit='6GB'")


def _restore_missing_sources(names):
    for name in names:
        target = SOURCE_PATHS[name]
        if not os.path.exists(target):
            os.makedirs(os.path.dirname(target), exist_ok=True)
            print(f"  [source] Restoring {name} ({SOURCE_IDS[name]}) ...")
            _download_soda(name, SOURCE_IDS[name], target)


def _copy_supplementary(con, query, path, compression_level=None):
    """Never replace a previously usable artifact with a partially written file.

    compression_level is set only where a rewrite of generation
    20261213T045154Z-dfc8858f1460 showed the smaller file was worth the
    extra seconds. The row group stays 32768 so a USDOT range-read stays small.
    """
    temporary = path + ".part"
    level = f", COMPRESSION_LEVEL {int(compression_level)}" if compression_level else ""
    try:
        con.execute(f"COPY ({query}) TO '{_sql_string(temporary)}' "
                    f"(FORMAT PARQUET, COMPRESSION ZSTD{level}, ROW_GROUP_SIZE 32768)")
        rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(temporary)}')").fetchone()[0]
        os.replace(temporary, path)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    print(f"  wrote {rows:,} rows: {os.path.basename(path)}")


def build_inspection_supplementary(con, insp_csv, out_dir):
    """Project fx4q-ay7w once for history and observed shipper associations.

    `loads` is the number of inspection observations carrying that shipper name,
    not a count of unique waybills or an estimate of total freight volume.
    Keep recorded names (uppercase/whitespace normalization only), never aliases.
    """
    t0 = time.time()
    # Strict CSV reading: a shifted row must not turn another field into a shipper.
    # Only selected fields are materialized; do not retain the 60-column raw file.
    con.execute(f"""CREATE OR REPLACE TEMP TABLE supplementary_inspections AS
        SELECT try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
            nullif(trim(report_state), '') st,
            strftime(strptime(nullif(trim(insp_date), ''), '%Y%m%d'), '%Y%m%d')::INTEGER date,
            try_cast(nullif(trim(insp_level_id), '') AS INTEGER) lvl,
            nullif(trim(insp_facility), '') fac, nullif(trim(location_desc), '') loc,
            try_cast(nullif(trim(viol_total), '') AS INTEGER) viol,
            try_cast(nullif(trim(oos_total), '') AS INTEGER) oos,
            try_cast(nullif(trim(driver_oos_total), '') AS INTEGER) d_oos,
            try_cast(nullif(trim(vehicle_oos_total), '') AS INTEGER) v_oos,
            try_strptime(nullif(trim(insp_start_time), ''), '%H%M')::TIME start_time,
            try_strptime(nullif(trim(insp_end_time), ''), '%H%M')::TIME end_time,
            try_cast(nullif(trim(gross_comb_veh_wt), '') AS INTEGER) gcvw,
            nullif(trim(report_number), '') report_no,
            nullif(trim(inspection_id), '') inspection_id,
            nullif(upper(regexp_replace(trim(shipper_name), '\\s+', ' ', 'g')), '') shipper
        FROM read_csv('{_sql_string(insp_csv)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
    """)
    try:
        _copy_supplementary(con, """SELECT dot, st, date, lvl, fac, loc,
            viol, oos, d_oos, v_oos,
            CASE WHEN start_time IS NOT NULL AND end_time IS NOT NULL
                       AND end_time >= start_time
                 THEN date_diff('minute', start_time, end_time)
                 ELSE NULL END::INTEGER dur_min, gcvw, report_no, inspection_id, shipper
            FROM supplementary_inspections
            ORDER BY dot, date DESC, st, lvl, fac, loc, viol, oos, d_oos, v_oos, dur_min, gcvw, report_no, inspection_id, shipper
        """, os.path.join(out_dir, 'inspections_history.parquet'), compression_level=19)
        # What a list row draws: candles and in-a-row counts. `ord` and `newest`
        # carry the run order (inspectionHistory.ts runOrder, both directions) so
        # the browser does not download the text keys that only break ties.
        keys = ('date', 'st', 'lvl', 'fac', 'loc', 'report_no', 'inspection_id', 'gcvw', 'dur_min')
        history = _sql_string(os.path.join(out_dir, 'inspections_history.parquet'))
        _copy_supplementary(con, f"""SELECT dot, date, viol, oos, d_oos, v_oos,
            row_number() OVER (PARTITION BY dot ORDER BY {', '.join(keys)})::UINTEGER ord,
            row_number() OVER (PARTITION BY dot ORDER BY {', '.join(k + ' DESC' for k in keys)})::UINTEGER newest
            FROM read_parquet('{history}')
            ORDER BY dot, ord
        """, os.path.join(out_dir, 'inspection_pulse.parquet'), compression_level=19)
        # Explicit missing-value tokens observed in the federal shipper field;
        # no fuzzy corporate-name merging or guessed entity resolution.
        _copy_supplementary(con, """SELECT dot, shipper, count(*)::INTEGER loads,
            max(date)::INTEGER last_date FROM supplementary_inspections
            WHERE shipper IS NOT NULL AND shipper NOT IN
                ('N/A', 'NA', 'NONE', 'UNKNOWN', 'NOT APPLICABLE')
            GROUP BY dot, shipper ORDER BY dot, shipper
        """, os.path.join(out_dir, 'carrier_shippers.parquet'))
    finally:
        con.execute("DROP TABLE supplementary_inspections")
    print(f"  inspection supplementary outputs in {time.time() - t0:.1f}s")


def build_broker_bonds(con, insurance_csv, out_parquet):
    """Current/pending BMC-84/85 filings from Motus c5y8-a4uz.

    Federal schema inspected 2026-12-01: USDOT_NUMBER is directly supplied,
    INS_FORM_CODE values are BMC-84/BMC-85; EFFECTIVE_DATE is YYYYMMDD.
    This source has no cancellation date. Preserve unknown as native DATE NULL,
    rather than reusing the retired qh9u-swkp file or inventing a cancellation.
    These filings are not a guarantee that a broker has operating permission.
    """
    _copy_supplementary(con, f"""SELECT DISTINCT
        try_cast(nullif(trim(usdot_number), '') AS UINTEGER) dot,
        nullif(trim(docket_number), '') docket,
        trim(ins_form_code) form_code,
        nullif(trim(insurance_company_name), '') surety_company,
        nullif(trim(policy_no), '') policy_no,
        strptime(nullif(trim(effective_date), ''), '%Y%m%d')::DATE effective_date,
        cast(NULL AS DATE) cancel_date
        FROM read_csv('{_sql_string(insurance_csv)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(usdot_number), '') AS UINTEGER) > 0
            AND trim(ins_form_code) IN ('BMC-84', 'BMC-85')
        ORDER BY dot, effective_date DESC, docket, form_code, surety_company, policy_no
    """, out_parquet)


def _federal_ymd(column):
    """DD-MON-YY text to YYYYMMDD. The year is 20xx. See ingest/federal_dates.py."""
    try:
        from ingest.federal_dates import federal_ymd_sql
    except ImportError:
        from federal_dates import federal_ymd_sql
    return federal_ymd_sql(column)


def _clean_basic_label(value):
    text = (value or "").replace("&#8203;", "").replace("\u200b", "").strip()
    return text


def _write_json(path, payload):
    temporary = path + ".part"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"))
    os.replace(temporary, path)


def build_violations(con, csv_path, out_parquet):
    """Citation rows for one USDOT. The page bites are written after the profile exists."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"violations CSV missing: {csv_path}")
    print("\n--- Building violations.parquet ---")
    t0 = time.time()
    ymd = _federal_ymd("insp_date")
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
        nullif(trim(unique_id), '') unique_id,
        nullif(trim(insp_date), '') insp_date,
        {ymd} ymd,
        nullif(upper(trim(viol_code)), '') viol_code,
        nullif(trim(basic_desc), '') basic_desc,
        nullif(trim(group_desc), '') group_desc,
        nullif(trim(section_desc), '') section_desc,
        lower(trim(coalesce(oos_indicator, ''))) = 'true' oos,
        try_cast(nullif(trim(severity_weight), '') AS DOUBLE) severity_weight
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
        ORDER BY dot, ymd DESC, viol_code, unique_id
    """, out_parquet, compression_level=19)
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  wrote {int(rows):,} citation rows in {time.time() - t0:.1f}s")


def _violation_label_counts(con, source, column):
    """Citation-row counts for one label column, keyed by violation code.

    The first pair is the text with the most rows. A later monthly file can
    write two texts on one code; the bite keeps every text and its count.
    """
    rows = con.execute(f"""
        SELECT viol_code, {column}, count(*)::BIGINT
        FROM read_parquet('{source}')
        WHERE viol_code IS NOT NULL AND viol_code <> ''
          AND {column} IS NOT NULL AND CAST({column} AS VARCHAR) <> ''
        GROUP BY 1, 2
    """).fetchall()
    by_code = {}
    for code, text, n in rows:
        by_code.setdefault(code, []).append((str(text), int(n)))
    for code in by_code:
        by_code[code].sort(key=lambda item: (-item[1], item[0]))
    return by_code


def write_violation_bites(con, parquet_path, out_json, out_tops, details_parquet, updated):
    """Code census and top-100 company lists. The browser reads these instead of the citation parquet."""
    if not (parquet_path and os.path.isfile(parquet_path)):
        raise FileNotFoundError(f"violations parquet missing: {parquet_path}")
    print("\n--- Building violation code bites ---")
    t0 = time.time()
    source = _sql_string(parquet_path)
    bounds = con.execute(f"""
        SELECT
            max(ymd)::INTEGER,
            cast(strftime(try_strptime(cast(max(ymd) AS VARCHAR), '%Y%m%d') - INTERVAL 7 DAY, '%Y%m%d') AS INTEGER),
            cast(strftime(try_strptime(cast(max(ymd) AS VARCHAR), '%Y%m%d') - INTERVAL 30 DAY, '%Y%m%d') AS INTEGER),
            cast(strftime(try_strptime(cast(max(ymd) AS VARCHAR), '%Y%m%d') - INTERVAL 365 DAY, '%Y%m%d') AS INTEGER)
        FROM read_parquet('{source}')
        WHERE ymd BETWEEN 19900101 AND 21001231
    """).fetchone()
    latest, week_from, month_from, year_from = (int(bounds[0] or 0), int(bounds[1] or 0), int(bounds[2] or 0), int(bounds[3] or 0))
    if latest < 19900101 or week_from < 19900101 or month_from < 19900101 or year_from < 19900101:
        raise RuntimeError("violation citation file has no usable inspection date")
    codes = con.execute(f"""
        SELECT viol_code,
            count(*)::BIGINT, count(DISTINCT dot)::BIGINT,
            sum(CASE WHEN oos THEN 1 ELSE 0 END)::BIGINT,
            sum(CASE WHEN ymd >= {week_from} THEN 1 ELSE 0 END)::BIGINT,
            sum(CASE WHEN ymd >= {month_from} THEN 1 ELSE 0 END)::BIGINT,
            sum(CASE WHEN ymd >= {year_from} THEN 1 ELSE 0 END)::BIGINT,
            max(ymd)::INTEGER,
            min(severity_weight),
            max(severity_weight)
        FROM read_parquet('{source}')
        WHERE viol_code IS NOT NULL AND viol_code <> ''
        GROUP BY viol_code
        ORDER BY count(*) DESC, viol_code
    """).fetchall()
    basics = _violation_label_counts(con, source, "basic_desc")
    groups = _violation_label_counts(con, source, "group_desc")
    sections = _violation_label_counts(con, source, "section_desc")
    severity_rows = con.execute(f"""
        SELECT viol_code, severity_weight, count(*)::BIGINT
        FROM read_parquet('{source}')
        WHERE viol_code IS NOT NULL AND viol_code <> ''
          AND severity_weight IS NOT NULL
        GROUP BY 1, 2
    """).fetchall()
    severities = {}
    for code, weight, n in severity_rows:
        severities.setdefault(code, []).append((float(weight), int(n)))
    for code in severities:
        severities[code].sort(key=lambda item: (item[0], -item[1]))
    census = con.execute(f"""
        SELECT count(*)::BIGINT, count(DISTINCT dot)::BIGINT, count(DISTINCT viol_code)::BIGINT
        FROM read_parquet('{source}')
    """).fetchone()
    items = []
    for code, cites, carriers, oos, week, month, year, last_ymd, severity_min, severity in codes:
        if not code:
            continue
        basic_rows = basics.get(code) or []
        group_rows = groups.get(code) or []
        section_rows = sections.get(code) or []
        weight_rows = severities.get(code) or []
        item = {
            "violCode": code,
            "basicDesc": _clean_basic_label(basic_rows[0][0] if basic_rows else ""),
            "groupDesc": group_rows[0][0] if group_rows else "",
            "sectionDesc": section_rows[0][0] if section_rows else "",
            "cites": int(cites),
            "carriers": int(carriers),
            "oos": int(oos or 0),
            "week": int(week or 0),
            "month": int(month or 0),
            "year": int(year or 0),
            "lastYmd": int(last_ymd or 0),
            "severity": None if severity is None else float(severity),
        }
        if len(basic_rows) > 1:
            item["basicTexts"] = [
                {"text": _clean_basic_label(text), "cites": n} for text, n in basic_rows
            ]
        if len(group_rows) > 1:
            item["groupTexts"] = [{"text": text, "cites": n} for text, n in group_rows]
        if len(section_rows) > 1:
            item["sectionTexts"] = [{"text": text, "cites": n} for text, n in section_rows]
        if severity_min is not None and severity is not None and float(severity_min) != float(severity):
            item["severityMin"] = float(severity_min)
            item["severityWeights"] = [
                {"weight": weight, "cites": n} for weight, n in weight_rows
            ]
        items.append(item)
    payload = {
        "rows": int(census[0]),
        "carriers": int(census[1]),
        "codes": int(census[2]),
        "updated": updated,
        "latest": latest,
        "weekFrom": week_from,
        "monthFrom": month_from,
        "yearFrom": year_from,
        "items": items,
    }
    _write_json(out_json, payload)

    tops = {}
    wanted = set()
    windows = (("all", "TRUE"), ("7", f"ymd >= {week_from}"), ("30", f"ymd >= {month_from}"), ("365", f"ymd >= {year_from}"))
    for window, predicate in windows:
        rows = con.execute(f"""
            SELECT viol_code, dot, cites, oos_n, last_ymd FROM (
                SELECT viol_code, dot,
                    count(*)::INTEGER AS cites,
                    sum(CASE WHEN oos THEN 1 ELSE 0 END)::INTEGER AS oos_n,
                    max(ymd)::INTEGER AS last_ymd,
                    row_number() OVER (PARTITION BY viol_code ORDER BY count(*) DESC, dot) AS rn
                FROM read_parquet('{source}')
                WHERE viol_code IS NOT NULL AND viol_code <> '' AND {predicate}
                GROUP BY viol_code, dot
            )
            WHERE rn <= 100
            ORDER BY viol_code, cites DESC, dot
        """).fetchall()
        for code, dot, cites, oos_n, last_ymd in rows:
            if not code or not dot:
                continue
            tops.setdefault(code, {}).setdefault(window, []).append(
                [int(dot), int(cites), int(oos_n or 0), int(last_ymd or 0)]
            )
            wanted.add(int(dot))

    names = {}
    if details_parquet and os.path.isfile(details_parquet) and wanted:
        con.execute("CREATE OR REPLACE TEMP TABLE violation_top_dots (dot UINTEGER)")
        con.executemany("INSERT INTO violation_top_dots VALUES (?)", [(dot,) for dot in sorted(wanted)])
        for dot, name in con.execute(f"""
            SELECT d.dot, d.name
            FROM read_parquet('{_sql_string(details_parquet)}') d
            JOIN violation_top_dots w ON w.dot = d.dot
        """).fetchall():
            text = str(name or "").strip()
            if dot and text:
                names[str(int(dot))] = text
    _write_json(out_tops, {
        "latest": latest,
        "weekFrom": week_from,
        "monthFrom": month_from,
        "yearFrom": year_from,
        "names": names,
        "codes": tops,
    })
    print(
        f"  wrote {payload['codes']:,} codes and top lists for {len(tops):,} codes"
        f" in {time.time() - t0:.1f}s"
    )


def build_inspection_violations(con, viol_csv, insp_csv, out_parquet):
    """MCMIS citation lines, one row per cited violation, joined to its inspection.

    876r-jsdb has the code and the text and no USDOT. The inspection file
    supplies the DOT, the date, and the report number on inspection_id.
    A citation whose inspection is absent from that file keeps a null DOT.
    The browser reads one DOT, so that row stays out of a company card.
    One inspection keeps one line per seq_no. A leftover republish copy is
    the row with the older CHANGE_DATE, then the lower INSP_VIOLATION_ID.
    """
    if not (viol_csv and os.path.exists(viol_csv)):
        raise FileNotFoundError(f"inspection violations CSV missing: {viol_csv}")
    if not (insp_csv and os.path.exists(insp_csv)):
        raise FileNotFoundError(f"inspections CSV missing: {insp_csv}")
    print("\n--- Building inspection_violations.parquet ---")
    t0 = time.time()
    viol_sql = _sql_string(viol_csv)
    header = _csv_header(viol_csv)
    _csv_column(header, "CHANGE_DATE")
    _csv_column(header, "INSPECTION_ID")
    _csv_column(header, "SEQ_NO")
    _csv_column(header, "INSP_VIOLATION_ID")
    source_rows = con.execute(f"""
        SELECT
            count(*)::BIGINT AS raw_rows,
            count(*) FILTER (WHERE nullif(trim(inspection_id), '') IS NOT NULL)::BIGINT AS with_inspection
        FROM read_csv('{viol_sql}', header=true, all_varchar=true)
    """).fetchone()
    _copy_supplementary(con, f"""
        WITH src AS (
            SELECT
                nullif(trim(inspection_id), '') inspection_id,
                nullif(trim(insp_violation_id), '') violation_id,
                try_cast(nullif(trim(seq_no), '') AS INTEGER) seq_no,
                nullif(upper(trim(viol_code)), '') viol_code,
                nullif(trim(viol_desc), '') viol_desc,
                upper(trim(coalesce(out_of_service_indicator, ''))) = 'Y' oos,
                nullif(trim(insp_viol_unit), '') unit,
                nullif(trim(change_date), '') change_date
            FROM read_csv('{viol_sql}', header=true, all_varchar=true)
            WHERE nullif(trim(inspection_id), '') IS NOT NULL
        ),
        ranked AS (
            SELECT *,
                row_number() OVER (
                    PARTITION BY inspection_id, seq_no
                    ORDER BY change_date DESC NULLS LAST, violation_id DESC NULLS LAST
                ) AS keep
            FROM src
        )
        SELECT
            try_cast(nullif(trim(i.dot_number), '') AS UINTEGER) dot,
            v.inspection_id,
            v.violation_id,
            v.seq_no,
            v.viol_code,
            v.viol_desc,
            v.oos,
            v.unit,
            nullif(trim(i.report_number), '') report_no,
            try_cast(strftime(try_strptime(nullif(trim(i.insp_date), ''), '%Y%m%d'), '%Y%m%d') AS INTEGER) ymd
        FROM ranked v
        LEFT JOIN read_csv('{_sql_string(insp_csv)}', header=true, all_varchar=true) i
            ON v.inspection_id = nullif(trim(i.inspection_id), '')
        WHERE v.keep = 1
        ORDER BY dot NULLS LAST, ymd DESC NULLS LAST, inspection_id, seq_no, violation_id
    """, out_parquet, compression_level=19)
    unmatched = con.execute(f"""
        SELECT count(*)::BIGINT FROM read_parquet('{_sql_string(out_parquet)}') WHERE dot IS NULL
    """).fetchone()[0]
    kept = con.execute(
        f"SELECT count(*)::BIGINT FROM read_parquet('{_sql_string(out_parquet)}')"
    ).fetchone()[0]
    duplicate_seq = con.execute(f"""
        SELECT count(*)::BIGINT FROM (
            SELECT inspection_id, seq_no
            FROM read_parquet('{_sql_string(out_parquet)}')
            GROUP BY 1, 2
            HAVING count(*) > 1
        )
    """).fetchone()[0]
    if duplicate_seq:
        raise RuntimeError(
            f"inspection_violations.parquet still has {int(duplicate_seq):,} duplicate inspection_id+seq_no groups"
        )
    dropped = int(source_rows[1]) - int(kept)
    print(
        f"  inspection violations in {time.time() - t0:.1f}s; "
        f"{int(unmatched):,} rows with no inspection DOT; "
        f"{dropped:,} superseded citation rows dropped"
    )


def build_authority_history(con, csv_path, out_parquet):
    """AuthHist rows, one file, ordered so a USDOT read takes the newest served dates."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"authority history CSV missing: {csv_path}")
    print("\n--- Building authority_history.parquet ---")
    t0 = time.time()
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
        nullif(trim(docket_number), '') docket,
        nullif(trim(op_auth_type), '') authority,
        nullif(trim(original_action_desc), '') action,
        nullif(trim(orig_served_date), '') served,
        coalesce(
            try_strptime(nullif(trim(orig_served_date), ''), '%Y%m%d'),
            try_strptime(nullif(trim(orig_served_date), ''), '%m/%d/%Y'),
            try_strptime(nullif(trim(orig_served_date), ''), '%Y-%m-%d')
        )::DATE served_on,
        nullif(trim(disp_action_desc), '') disposition,
        nullif(trim(disp_served_date), '') disposition_served
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
        ORDER BY dot, served_on DESC NULLS LAST, docket, action
    """, out_parquet)
    print(f"  authority history in {time.time() - t0:.1f}s")


def build_roadside_units(con, csv_path, out_parquet):
    """Unit rows the VIN index does not keep: make, trailer, and the OOS counts on that stop."""
    try:
        from ingest.build_roadside_units import build
    except ImportError:
        from build_roadside_units import build
    print("\n--- Building roadside_units.parquet ---")
    build(csv_path, out_parquet, con=con)


def build_insurance_filings(con, csv_path, out_parquet):
    """Every Motus form row. broker_bonds.parquet still keeps only BMC-84 and BMC-85."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"insurance CSV missing: {csv_path}")
    print("\n--- Building insurance_filings.parquet ---")
    t0 = time.time()
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(usdot_number), '') AS UINTEGER) dot,
        nullif(trim(docket_number), '') docket,
        nullif(trim(ins_form_code), '') form_code,
        nullif(trim(ins_type_code), '') type_code,
        nullif(trim(ins_class_code), '') class_code,
        nullif(trim(insurance_company_name), '') company,
        nullif(trim(policy_no), '') policy_no,
        nullif(trim(effective_date), '') effective_date,
        nullif(trim(max_cov_amount), '') max_cov_amount,
        nullif(trim(underl_lim_amount), '') underl_lim_amount,
        nullif(trim(trans_date), '') trans_date
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE try_cast(nullif(trim(usdot_number), '') AS UINTEGER) > 0
        ORDER BY dot, effective_date DESC, docket, form_code, policy_no
    """, out_parquet)
    print(f"  insurance filings in {time.time() - t0:.1f}s")


def build_inactive_census(con, csv_path, out_parquet):
    """Status I identity rows. Name search stays on active and pending."""
    if not (csv_path and os.path.exists(csv_path)):
        raise FileNotFoundError(f"census CSV missing: {csv_path}")
    print("\n--- Building inactive_census.parquet ---")
    t0 = time.time()
    _copy_supplementary(con, f"""SELECT
        try_cast(nullif(trim(dot_number), '') AS UINTEGER) dot,
        CASE WHEN nullif(trim(docket1prefix), '') = 'MC'
            THEN try_cast(nullif(trim(docket1), '') AS UINTEGER) ELSE NULL END mc,
        nullif(trim(status_code), '') status,
        nullif(trim(legal_name), '') legal_name,
        nullif(trim(dba_name), '') dba_name,
        nullif(trim(phy_street), '') phy_street,
        nullif(trim(phy_city), '') phy_city,
        nullif(trim(phy_state), '') phy_state,
        nullif(trim(phy_zip), '') phy_zip,
        nullif(trim(phy_country), '') phy_country,
        nullif(trim(phone), '') phone,
        nullif(trim(email_address), '') email_address,
        nullif(trim(company_officer_1), '') company_officer_1,
        nullif(trim(company_officer_2), '') company_officer_2,
        nullif(regexp_replace(coalesce(fax, ''), '[^0-9]', '', 'g'), '') fax,
        nullif(regexp_replace(coalesce(cell_phone, ''), '[^0-9]', '', 'g'), '') cell_phone,
        nullif(trim(carrier_mailing_street), '') carrier_mailing_street,
        nullif(trim(carrier_mailing_city), '') carrier_mailing_city,
        nullif(trim(carrier_mailing_state), '') carrier_mailing_state,
        nullif(trim(carrier_mailing_zip), '') carrier_mailing_zip,
        nullif(trim(carrier_mailing_country), '') carrier_mailing_country,
        nullif(trim(power_units), '') power_units,
        nullif(trim(truck_units), '') truck_units,
        nullif(trim(bus_units), '') bus_units,
        nullif(trim(carship), '') carship,
        nullif(trim(business_org_desc), '') business_org_desc,
        nullif(trim(total_drivers), '') total_drivers,
        nullif(trim(total_cdl), '') total_cdl,
        nullif(trim(total_intrastate_drivers), '') total_intrastate_drivers,
        nullif(trim(mcs150_date), '') mcs150_date,
        nullif(trim(add_date), '') add_date,
        nullif(trim(mcs150_mileage), '') mcs150_mileage,
        nullif(trim(mcs150_mileage_year), '') mcs150_mileage_year,
        nullif(trim(carrier_operation), '') carrier_operation,
        nullif(trim(safety_rating), '') safety_rating,
        nullif(trim(safety_rating_date), '') safety_rating_date,
        nullif(trim(review_date), '') review_date,
        nullif(trim(review_type), '') review_type,
        nullif(trim(hm_ind), '') hm_ind,
        nullif(trim(crgo_genfreight), '') crgo_genfreight
        FROM read_csv('{_sql_string(csv_path)}', header=true, all_varchar=true)
        WHERE nullif(trim(status_code), '') = 'I'
            AND try_cast(nullif(trim(dot_number), '') AS UINTEGER) > 0
        ORDER BY dot
    """, out_parquet, compression_level=19)
    print(f"  inactive census in {time.time() - t0:.1f}s")


def _key_layout_stale(con, out_dir):
    """Row groups must be ordered by the key used for browser range reads."""
    for name, key in (("carriers_details", "dot"), ("safety", "dot_number")):
        path = os.path.join(out_dir, name + ".parquet")
        if not os.path.isfile(path):
            continue
        try:
            groups = con.execute(f"""
                SELECT row_group_id, stats_min_value, stats_max_value
                FROM parquet_metadata('{_sql_string(path)}')
                WHERE path_in_schema = '{key}'
                ORDER BY row_group_id
            """).fetchall()
            previous_max = None
            for _, minimum, maximum in groups:
                if minimum is None or maximum is None:
                    return True
                lower, upper = int(minimum), int(maximum)
                if lower > upper or (previous_max is not None and lower < previous_max):
                    return True
                previous_max = upper
        except (duckdb.Error, TypeError, ValueError):
            return True
    return False


def _supplementary_schema_stale(con, out_dir):
    required = {
        'inspections_history': {'dot', 'st', 'date', 'lvl', 'fac', 'loc', 'viol', 'oos', 'd_oos', 'v_oos', 'dur_min', 'gcvw', 'report_no', 'inspection_id', 'shipper'},
        'carrier_shippers': {'dot', 'shipper', 'loads', 'last_date'},
        'broker_bonds': {'dot', 'docket', 'form_code', 'surety_company', 'policy_no', 'effective_date', 'cancel_date'},
    }
    for name, columns in required.items():
        path = _sql_string(os.path.join(out_dir, name + '.parquet'))
        try:
            schema = dict((row[0], row[1]) for row in con.execute(
                f"DESCRIBE SELECT * FROM read_parquet('{path}')").fetchall())
            if not columns.issubset(schema):
                return True
            if name == 'broker_bonds' and any(
                not schema[key].startswith(('DATE', 'TIMESTAMP'))
                for key in ('effective_date', 'cancel_date')
            ):
                return True
        except duckdb.Error:
            return True
    # Companion files are only written when their source CSV is present, so an
    # absent file is not stale. A present file written before a column was added
    # is stale: the browser would otherwise range-read an old shape forever.
    companions = {
        'roadside_units': {'dot', 'insp_date', 'ymd', 'vin', 'unit_make',
                           'unit_type_desc', 'unit_type_desc2',
                           'vehicle_oos_total', 'driver_oos_total'},
        'trailer_seen': {'dot', 'trailers', 'shared'},
        'insurance_filings': {'dot', 'form_code', 'effective_date'},
        'inactive_census': {'dot', 'fax', 'cell_phone', 'carrier_mailing_street'},
        'oos_orders': {'dot', 'oos_date', 'oos_on', 'rescind_date', 'rescind_on', 'status'},
    }
    for name, columns in companions.items():
        path = os.path.join(out_dir, name + '.parquet')
        if not os.path.exists(path):
            continue
        try:
            schema = {row[0] for row in con.execute(
                f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(path)}')").fetchall()}
        except duckdb.Error:
            return True
        if not columns.issubset(schema):
            return True
    return False




def build_change_ledger(con, census_csv, awh_csv, crash_csv, insp_csv, previous_snapshot, snapshot_path, out_parquet, previous_versions=None):
    """Build the change ledger.

    Filing rows are the diff of two census and authority snapshots. They stay
    in the file with no age cap. Inspection and crash rows are source records
    whose CHANGE_DATE falls in the last 30 days, with no previous value, and
    those rows still leave the file after 30 days.
    """
    observed = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S+00")
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y%m%d")
    parts = []

    # These event rows are keyed by FMCSA stable IDs; event date is separate from source change time.
    if os.path.exists(crash_csv):
        parts.append(f"""SELECT 'crash:'||CAST(crash_id AS VARCHAR) change_id,
          try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,CAST(NULL AS VARCHAR) st,
          'crash' category,'crash_record_changed' change_type,'Crash record changed in FMCSA source' title,
          'Source update date and crash report date are distinct.' description,
          try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC' source_updated_at,
          try_strptime(nullif(trim(report_date),''),'%Y%m%d') event_date,CAST(NULL AS VARCHAR) old_value,
          concat('Fatalities: ',coalesce(nullif(trim(fatalities),''),'Not reported'),'; injuries: ',coalesce(nullif(trim(injuries),''),'Not reported'),'; tow-away: ',coalesce(nullif(trim(tow_away),''),'Not reported')) new_value,
          '{observed}'::TIMESTAMPTZ first_observed_at,'aayw-vxb3' source_dataset
          FROM read_csv('{_sql_string(crash_csv)}',header=true,all_varchar=true,ignore_errors=true)
          WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            AND (try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC') >= (try_strptime('{cutoff}','%Y%m%d') AT TIME ZONE 'UTC')""")
    if os.path.exists(insp_csv):
        parts.append(f"""SELECT 'inspection:'||CAST(inspection_id AS VARCHAR) change_id,
          try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,CAST(NULL AS VARCHAR) st,
          'inspection' category,'inspection_record_changed' change_type,'Inspection record changed in FMCSA source' title,
          concat('Level: ',coalesce(nullif(trim(insp_level_id),''),'Not reported'),'; driver OOS: ',coalesce(nullif(trim(driver_oos_total),''),'Not reported'),'; vehicle OOS: ',coalesce(nullif(trim(vehicle_oos_total),''),'Not reported')) description,
          try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC' source_updated_at,
          try_strptime(nullif(trim(insp_date),''),'%Y%m%d') event_date,CAST(NULL AS VARCHAR) old_value,
          concat('Level ',coalesce(nullif(trim(insp_level_id),''),'Not reported'),'; violations ',coalesce(nullif(trim(viol_total),''),'Not reported')) new_value,
          '{observed}'::TIMESTAMPTZ first_observed_at,'fx4q-ay7w' source_dataset
          FROM read_csv('{_sql_string(insp_csv)}',header=true,all_varchar=true,ignore_errors=true)
          WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            AND (try_strptime(nullif(trim(change_date),''),'%Y%m%d %H%M') AT TIME ZONE 'UTC') >= (try_strptime('{cutoff}','%Y%m%d') AT TIME ZONE 'UTC')""")

    # One current row per DOT. The year log stores a row only when a value changes.
    # Company identity and contact columns use the same cleaning as carriers_details,
    # so a later ledger step can be matched to the published filing.
    snapshot_sql=f"""SELECT try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,
      nullif(trim(c.phy_state),'') st,nullif(trim(c.status_code),'') status,
      coalesce(nullif(trim(c.legal_name), ''), '(NAME NOT ON FILE)') name, nullif(trim(c.dba_name),'') dba,
      try_cast(CASE WHEN c.docket1prefix IN ('MC', 'FF')
                    THEN regexp_replace(coalesce(c.docket1,''), '[^0-9]', '', 'g')
                    ELSE NULL END AS UINTEGER) mc,
      nullif(trim(c.phy_street),'') street, nullif(trim(c.phy_city),'') city, nullif(trim(c.phy_zip),'') zip,
      coalesce(nullif(trim(c.phy_country), ''), 'US') country,
      nullif(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),'') phone,
      nullif(regexp_replace(coalesce(c.fax,''),'[^0-9]','','g'),'') fax,
      nullif(regexp_replace(coalesce(c.cell_phone,''),'[^0-9]','','g'),'') cell_phone,
      nullif(trim(c.email_address),'') email,
      nullif(trim(c.company_officer_1),'') officer_1, nullif(trim(c.company_officer_2),'') officer_2,
      nullif(trim(c.carrier_mailing_street),'') mail_street, nullif(trim(c.carrier_mailing_city),'') mail_city,
      nullif(trim(c.carrier_mailing_state),'') mail_st, nullif(trim(c.carrier_mailing_zip),'') mail_zip,
      nullif(trim(c.carrier_mailing_country),'') mail_country,
      nullif(trim(c.business_org_desc),'') business_org_desc, nullif(trim(c.carship),'') carship,
      nullif(trim(c.carrier_operation),'') op_type,nullif(trim(c.mcs150_date),'') mcs150_date,
      nullif(trim(c.add_date),'') add_date,nullif(trim(c.hm_ind),'') hazmat_indicator,nullif(trim(c.crgo_genfreight),'') general_freight,
      try_cast(nullif(trim(c.mcs150_mileage),'') AS BIGINT) mcs150_mileage,nullif(trim(c.mcs150_mileage_year),'') mcs150_mileage_year,
      nullif(trim(a.common_stat),'') common_auth,nullif(trim(a.contract_stat),'') contract_auth,nullif(trim(a.broker_stat),'') broker_auth,
      nullif(trim(a.property_chk),'') property_chk,nullif(trim(a.passenger_chk),'') passenger_chk,nullif(trim(a.hhg_chk),'') hhg_chk,
      nullif(trim(a.private_auth_chk),'') private_auth_chk,nullif(trim(a.enterprise_chk),'') enterprise_chk,
      nullif(trim(a.bipd_file),'') bipd_on_file,nullif(trim(a.bond_file),'') bond_on_file,nullif(trim(a.cargo_file),'') cargo_file,
      nullif(trim(a.bond_req),'') bond_required,nullif(trim(a.cargo_req),'') cargo_required,
      try_cast(nullif(trim(a.min_cov_amount),'') AS INTEGER) bipd_required_amount,try_cast(nullif(trim(c.power_units),'') AS INTEGER) power_units,
      try_cast(nullif(trim(c.truck_units),'') AS INTEGER) truck_units,try_cast(nullif(trim(c.bus_units),'') AS INTEGER) bus_units,
      try_cast(nullif(trim(c.total_drivers),'') AS INTEGER) drivers,
      try_cast(nullif(trim(c.total_cdl),'') AS INTEGER) cdl_drivers,
      try_cast(nullif(trim(c.total_intrastate_drivers),'') AS INTEGER) intrastate_drivers,
      nullif(trim(c.safety_rating),'') safety_rating,nullif(trim(c.safety_rating_date),'') safety_rating_date,
      nullif(trim(c.review_date),'') review_date,nullif(trim(c.review_type),'') review_type,
      {census_company_select('c')}
      FROM read_csv('{_sql_string(census_csv)}',header=true,all_varchar=true,ignore_errors=true) c
      LEFT JOIN (SELECT * EXCLUDE(rn) FROM (SELECT *,row_number() OVER(
        PARTITION BY try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)
        ORDER BY common_stat,contract_stat,broker_stat,bipd_file,min_cov_amount,bond_file,cargo_file) rn
        FROM read_csv('{_sql_string(awh_csv)}',header=true,all_varchar=true,ignore_errors=true) WHERE true) WHERE rn=1) a
        ON try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER)=try_cast(regexp_replace(coalesce(a.dot_number,''),'[^0-9]','','g') AS UINTEGER)
      WHERE try_cast(regexp_replace(coalesce(c.dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL AND c.status_code IN ('A','P')"""
    con.execute(f"COPY ({snapshot_sql}) TO '{_sql_string(snapshot_path)}' (FORMAT PARQUET,COMPRESSION ZSTD)")

    all_status_path=snapshot_path+'.all-status'
    status_sql=f"""SELECT try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) dot,nullif(trim(status_code),'') status
      FROM read_csv('{_sql_string(census_csv)}',header=true,all_varchar=true,ignore_errors=true)
      WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL AND status_code IN ('A','P','I')"""
    con.execute(f"COPY ({status_sql}) TO '{_sql_string(all_status_path)}' (FORMAT PARQUET,COMPRESSION ZSTD)")

    # A first run establishes a baseline, rather than pretending all 2.2M existing carriers are new.
    if previous_snapshot and os.path.exists(previous_snapshot):
        previous_cols = {row[0] for row in con.execute(
            f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(previous_snapshot)}')").fetchall()}
        fields=[('status','carrier_status','Operating status changed'),('op_type','operations','Carrier operation changed'),('mcs150_date','registration','MCS-150 date changed'),('hazmat_indicator','operations','Hazmat indicator changed'),
          ('general_freight','operations','General freight indicator changed'),('common_auth','authority','Common authority changed'),('contract_auth','authority','Contract authority changed'),
          ('broker_auth','authority','Broker authority changed'),
          ('property_chk','authority','Property check changed'),('passenger_chk','authority','Passenger check changed'),
          ('hhg_chk','authority','Household goods check changed'),('private_auth_chk','authority','Private authority check changed'),
          ('enterprise_chk','authority','Enterprise check changed'),
          ('bipd_on_file','insurance','BIPD filing changed'),('bond_on_file','insurance','Bond filing changed'),
          ('cargo_file','insurance','Cargo filing changed'),('bipd_required_amount','insurance','Required BIPD amount changed'),
          ('bond_required','insurance','Bond required flag changed'),('cargo_required','insurance','Cargo required flag changed'),
          ('power_units','fleet','Power units changed'),
          ('truck_units','fleet','Straight trucks changed'),('bus_units','fleet','Bus units changed'),
          ('drivers','fleet','Driver count changed'),('cdl_drivers','fleet','CDL driver count changed'),
          ('intrastate_drivers','fleet','Intrastate driver count changed'),
          ('mcs150_mileage','fleet','Reported mileage changed'),('mcs150_mileage_year','fleet','Reported mileage year changed'),
          ('safety_rating','safety_rating','Safety rating changed'),
          ('safety_rating_date','safety_rating','Safety rating date changed'),
          ('review_date','safety_rating','Review date changed'),('review_type','safety_rating','Review type changed'),
          ('add_date','registration','Census add date changed'),
          ('name','identity','Legal name changed'),('dba','identity','DBA changed'),
          ('officer_1','identity','Officer 1 changed'),('officer_2','identity','Officer 2 changed'),
          ('mc','identity','MC docket changed'),('business_org_desc','identity','Business organization changed'),
          ('carship','identity','Carrier/shipper flag changed'),
          ('street','contact','Physical street changed'),('city','contact','Physical city changed'),
          ('st','contact','Physical state changed'),('zip','contact','Physical ZIP changed'),
          ('country','contact','Physical country changed'),
          ('phone','contact','Phone changed'),('fax','contact','Fax changed'),
          ('cell_phone','contact','Cell phone changed'),('email','contact','Email changed'),
          ('mail_street','contact','Mailing street changed'),('mail_city','contact','Mailing city changed'),
          ('mail_st','contact','Mailing state changed'),('mail_zip','contact','Mailing ZIP changed'),
          ('mail_country','contact','Mailing country changed')]
        fields.extend(census_company_ledger_fields())
        for field,category,title in fields:
            if field not in previous_cols:
                continue
            parts.append(f"""SELECT 'profile:'||CAST(c.dot AS VARCHAR)||':{field}:'||hash(coalesce(CAST(p.{field} AS VARCHAR),'∅')||'→'||coalesce(CAST(c.{field} AS VARCHAR),'∅')) change_id,
              c.dot,c.st,'{category}' category,'{field}_changed' change_type,'{title}' title,
              'Observed by comparing successive FMCSA snapshots; effective date not supplied.' description,
              CAST(NULL AS TIMESTAMPTZ) source_updated_at,CAST(NULL AS TIMESTAMP) event_date,CAST(p.{field} AS VARCHAR) old_value,CAST(c.{field} AS VARCHAR) new_value,
              '{observed}'::TIMESTAMPTZ first_observed_at,'az4n-8mr2+6eyk-hxee' source_dataset
              FROM read_parquet('{_sql_string(snapshot_path)}') c JOIN read_parquet('{_sql_string(previous_snapshot)}') p USING(dot)
              WHERE p.{field} IS DISTINCT FROM c.{field}""")
        if os.path.exists(previous_snapshot+'.all-status'):
            parts.append(f"""SELECT 'profile:status:'||CAST(p.dot AS VARCHAR)||':'||p.status||'→'||c.status change_id,
              p.dot,CAST(NULL AS VARCHAR) st,'carrier_status' category,
              CASE WHEN p.status IN ('A','P') AND c.status='I' THEN 'carrier_deactivated' ELSE 'carrier_reactivated' END change_type,
              CASE WHEN p.status IN ('A','P') AND c.status='I' THEN 'Carrier status changed to inactive' ELSE 'Carrier returned to active/pending' END title,
              'Inferred by comparing successive census status snapshots; effective date not supplied.' description,
              CAST(NULL AS TIMESTAMPTZ) source_updated_at,CAST(NULL AS TIMESTAMP) event_date,p.status old_value,c.status new_value,
              '{observed}'::TIMESTAMPTZ first_observed_at,'az4n-8mr2' source_dataset
              FROM read_parquet('{_sql_string(previous_snapshot+'.all-status')}') p JOIN read_parquet('{_sql_string(all_status_path)}') c USING(dot)
              WHERE p.status IS DISTINCT FROM c.status AND ((p.status IN ('A','P') AND c.status='I') OR (p.status='I' AND c.status IN ('A','P')))""")
    if not parts:
        # Legitimate state on a first run: no prior snapshot to diff against and
        # no crash/inspection rows inside the 30-day window. That is a baseline,
        # not an error — write an empty ledger so downstream consumers still get
        # a well-formed artifact, and say plainly why it is empty.
        print("  [change-feed] No events in the current window and no prior snapshot:")
        print("  [change-feed] writing an EMPTY ledger (baseline run, not an error).")
        con.execute(f"""COPY (SELECT CAST(NULL AS VARCHAR) change_id,
          CAST(NULL AS UINTEGER) dot, CAST(NULL AS VARCHAR) st,
          CAST(NULL AS VARCHAR) category, CAST(NULL AS VARCHAR) change_type,
          CAST(NULL AS VARCHAR) title, CAST(NULL AS VARCHAR) description,
          CAST(NULL AS TIMESTAMPTZ) source_updated_at, CAST(NULL AS TIMESTAMP) event_date,
          CAST(NULL AS VARCHAR) old_value, CAST(NULL AS VARCHAR) new_value,
          CAST(NULL AS TIMESTAMPTZ) first_observed_at, CAST(NULL AS VARCHAR) source_dataset
          WHERE false) TO '{_sql_string(out_parquet)}' (FORMAT PARQUET,COMPRESSION ZSTD)""")
        print("  done: 0 changes (baseline ledger established)")
        return
    existing=f"UNION ALL SELECT * FROM read_parquet('{_sql_string(out_parquet)}')" if os.path.exists(out_parquet) else ''
    # ORDER BY is load-bearing, not cosmetic. Without it DuckDB writes rows in
    # whatever order the window functions produced, so two runs over identical
    # input produce two different files and therefore two different SHA-256
    # values in meta.json (measured: same 271,875 rows, different bytes; adding
    # this ORDER BY made two consecutive builds byte-identical). Every offline
    # client keys its cache on that hash, so an unstable hash invalidates a
    # complete 190 MB download after a refresh that changed nothing.
    con.execute(f"""COPY (WITH combined AS ({' UNION ALL '.join(parts)} {existing}),ranked AS (
      SELECT *,min(first_observed_at) OVER(PARTITION BY change_id) first_seen,
        row_number() OVER(PARTITION BY change_id ORDER BY source_updated_at DESC NULLS LAST,first_observed_at ASC) rn
      FROM combined
      WHERE source_updated_at IS NULL
         OR coalesce(source_updated_at, first_observed_at) >= current_timestamp - INTERVAL 30 DAY)
      SELECT change_id,dot,st,category,change_type,title,description,source_updated_at,event_date,old_value,new_value,first_seen first_observed_at,source_dataset
      FROM ranked WHERE rn=1
      ORDER BY change_id, source_dataset) TO '{_sql_string(out_parquet+'.part')}' (FORMAT PARQUET,COMPRESSION ZSTD)""")
    os.replace(out_parquet+'.part',out_parquet)
    count=con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  done: {count:,} changes (filing steps kept; inspection and crash touches roll for 30 days)")

# Compared when both snapshots have the column. Contact fields start on the
# second run after the snapshot gains them, so the first new snapshot is a
# baseline rather than a change for every DOT.
PROFILE_HISTORY_FIELDS = (
    'st', 'status', 'name', 'dba', 'mc', 'street', 'city', 'zip', 'country',
    'phone', 'fax', 'cell_phone', 'email', 'officer_1', 'officer_2',
    'mail_street', 'mail_city', 'mail_st', 'mail_zip', 'mail_country',
    'business_org_desc', 'carship',
    'op_type', 'mcs150_date', 'add_date', 'hazmat_indicator', 'general_freight',
    'common_auth', 'contract_auth', 'broker_auth',
    'property_chk', 'passenger_chk', 'hhg_chk', 'private_auth_chk', 'enterprise_chk',
    'bipd_on_file', 'bond_on_file', 'cargo_file', 'bond_required', 'cargo_required',
    'bipd_required_amount', 'power_units', 'truck_units', 'bus_units', 'drivers', 'cdl_drivers',
    'intrastate_drivers',
    'mcs150_mileage', 'mcs150_mileage_year', 'safety_rating', 'safety_rating_date',
    'review_date', 'review_type',
) + CENSUS_COMPANY_FIELD_NAMES
PROFILE_HISTORY_DAYS = 366 * 3

def append_profile_history(con, previous_snapshot, next_snapshot, history_path):
    """Append field steps for three years. Rows are observed differences, not filing times."""
    observed = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S+00")
    empty = f"""SELECT CAST(NULL AS UINTEGER) dot, CAST(NULL AS VARCHAR) field,
      CAST(NULL AS VARCHAR) old_value, CAST(NULL AS VARCHAR) new_value,
      CAST(NULL AS TIMESTAMPTZ) observed_at WHERE false"""
    if not (previous_snapshot and next_snapshot and os.path.exists(previous_snapshot) and os.path.exists(next_snapshot)):
        if not os.path.exists(history_path):
            con.execute(f"COPY ({empty}) TO '{_sql_string(history_path)}' (FORMAT PARQUET, COMPRESSION ZSTD)")
        print("  [profile-history] baseline only; no previous snapshot to compare")
        return 0
    previous_cols = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(previous_snapshot)}')").fetchall()}
    next_cols = {row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{_sql_string(next_snapshot)}')").fetchall()}
    comparable = [field for field in PROFILE_HISTORY_FIELDS if field in previous_cols and field in next_cols]
    parts = []
    for field in comparable:
        parts.append(f"""SELECT c.dot, '{field}' field, CAST(p.{field} AS VARCHAR) old_value, CAST(c.{field} AS VARCHAR) new_value,
          '{observed}'::TIMESTAMPTZ observed_at
          FROM read_parquet('{_sql_string(next_snapshot)}') c
          JOIN read_parquet('{_sql_string(previous_snapshot)}') p USING (dot)
          WHERE p.{field} IS DISTINCT FROM c.{field}""")
    fresh = ' UNION ALL '.join(parts) if parts else empty
    prior = f"UNION ALL SELECT dot, field, old_value, new_value, observed_at FROM read_parquet('{_sql_string(history_path)}')" if os.path.exists(history_path) else ''
    con.execute(f"""COPY (
      SELECT dot, field, old_value, new_value, min(observed_at) observed_at FROM (
        SELECT * FROM ({fresh}) steps {prior}
      ) WHERE observed_at >= current_timestamp - INTERVAL {PROFILE_HISTORY_DAYS} DAY
      GROUP BY dot, field, old_value, new_value
      ORDER BY observed_at, dot, field
    ) TO '{_sql_string(history_path + '.part')}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    os.replace(history_path + '.part', history_path)
    count = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(history_path)}')").fetchone()[0]
    print(f"  [profile-history] {count:,} steps retained, {len(comparable)} fields compared")
    return count

def build_carriers_details(con, census_csv, awh_csv, oos_csv, rev_csv, out_parquet, insurance_csv=None):
    print("\n--- 1. Building carriers_details.parquet (Full Profile) ---")
    t0 = time.time()
    
    awh_join = ""
    awh_select = """
        NULL AS common_authority_status,
        NULL AS contract_authority_status,
        NULL AS broker_authority_status,
        NULL AS bipd_insurance_on_file,
        NULL AS bipd_insurance_required,
        NULL AS bipd_required_amount,
        NULL AS bond_insurance_on_file,
        NULL AS bond_insurance_required,
        NULL AS cargo_insurance_on_file,
        NULL AS cargo_insurance_required,
        NULL AS property_chk,
        NULL AS passenger_chk,
        NULL AS hhg_chk,
        NULL AS private_auth_chk,
        NULL AS enterprise_chk,
    """
    if awh_csv and os.path.exists(awh_csv):
        # The All-With-History source carries one row per authority record; ~10.4k
        # carriers have several (multiple dockets/history), which duplicated whole
        # profile rows. Keep a deterministic pick — same ordering the change-ledger
        # snapshot uses (alphabetical status order puts 'A'ctive first).
        awh_join = f"""
        LEFT JOIN (
            SELECT
                try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                nullif(trim(common_stat), '') AS common_authority_status,
                nullif(trim(contract_stat), '') AS contract_authority_status,
                nullif(trim(broker_stat), '') AS broker_authority_status,
                nullif(trim(bipd_file), '') AS bipd_insurance_on_file,
                -- 6eyk-hxee column list read 2026-12-03 has no BIPD required
                -- yes/no field. cargo_req is the cargo flag. The BIPD figure
                -- in this file is min_cov_amount.
                NULL AS bipd_insurance_required,
                try_cast(nullif(trim(min_cov_amount), '') AS INTEGER) AS bipd_required_amount,
                nullif(trim(bond_file), '') AS bond_insurance_on_file,
                nullif(trim(bond_req), '') AS bond_insurance_required,
                nullif(trim(cargo_file), '') AS cargo_insurance_on_file,
                nullif(trim(cargo_req), '') AS cargo_insurance_required,
                nullif(trim(property_chk), '') AS property_chk,
                nullif(trim(passenger_chk), '') AS passenger_chk,
                nullif(trim(hhg_chk), '') AS hhg_chk,
                nullif(trim(private_auth_chk), '') AS private_auth_chk,
                nullif(trim(enterprise_chk), '') AS enterprise_chk
            FROM (
                SELECT * EXCLUDE(rn) FROM (
                    SELECT *, row_number() OVER (
                        PARTITION BY try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)
                        ORDER BY common_stat, contract_stat, broker_stat, bipd_file, min_cov_amount, bond_file, cargo_file) rn
                    FROM read_csv('{awh_csv}', header=true, all_varchar=true, ignore_errors=true)
                    WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL)
                WHERE rn = 1)
        ) awh ON c.dot = awh.dot_num
        """
        awh_select = """
            awh.common_authority_status,
            awh.contract_authority_status,
            awh.broker_authority_status,
            awh.bipd_insurance_on_file,
            awh.bipd_insurance_required,
            awh.bipd_required_amount,
            awh.bond_insurance_on_file,
            awh.bond_insurance_required,
            awh.cargo_insurance_on_file,
            awh.cargo_insurance_required,
            awh.property_chk,
            awh.passenger_chk,
            awh.hhg_chk,
            awh.private_auth_chk,
            awh.enterprise_chk,
        """

    # Out-of-service orders (Socrata p2mt-9ige). The rules live in
    # ingest/oos_selection.py so this producer and scripts/audit_health.py share
    # one shift predicate, one rescind boundary (UTC) and one unknown-date count.
    oos = oos_joins(con, oos_csv)
    oos_join = oos["oos_join"]
    oos_unknown_join = oos["oos_unknown_join"]
    oos_hist_join = oos["oos_hist_join"]
    oos_select = oos["oos_select"]

    # Authority suspension/revocation history (Socrata wb4f-neki, all-with-history).
    rev_join = ""
    rev_select = "0 AS auth_revocations,"
    if rev_csv and os.path.exists(rev_csv):
        rev_join = f"""
        LEFT JOIN (
            SELECT try_cast(regexp_replace(coalesce(usdot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_num,
                   count(*)::UINTEGER AS auth_revocations
            FROM read_csv('{rev_csv}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(regexp_replace(coalesce(usdot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
            GROUP BY 1
        ) rv ON c.dot = rv.dot_num
        """
        rev_select = "coalesce(rv.auth_revocations, 0) AS auth_revocations,"

    # Motus c5y8-a4uz is one row per insurance form (BMC-91X, BMC-91, BMC-84, BMC-85).
    # The broker-bond file keeps only BMC-84/85. This count is every form row for the DOT.
    # Zero means the file was read and this DOT has no row. A missing file stays NULL.
    ins_join = ""
    ins_select = "NULL AS insurance_filings,"
    if insurance_csv and os.path.exists(insurance_csv):
        ins_join = f"""
        LEFT JOIN (
            SELECT try_cast(nullif(trim(usdot_number), '') AS UINTEGER) AS dot_num,
                   count(*)::UINTEGER AS insurance_filings
            FROM read_csv('{_sql_string(insurance_csv)}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(nullif(trim(usdot_number), '') AS UINTEGER) IS NOT NULL
            GROUP BY 1
        ) ins ON c.dot = ins.dot_num
        """
        ins_select = "coalesce(ins.insurance_filings, 0) AS insurance_filings,"

    query = f"""
    COPY (
        WITH c AS (
            SELECT 
                try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                try_cast(CASE WHEN docket1prefix IN ('MC', 'FF') 
                              THEN regexp_replace(coalesce(docket1,''), '[^0-9]', '', 'g') 
                              ELSE NULL END AS UINTEGER) AS mc,
                coalesce(nullif(trim(legal_name), ''), '(NAME NOT ON FILE)') AS name,
                nullif(trim(dba_name), '') AS dba,
                nullif(trim(status_code), '') AS status,
                nullif(trim(phy_street), '') AS street,
                nullif(trim(phy_city), '') AS city,
                nullif(trim(phy_state), '') AS st,
                nullif(trim(phy_zip), '') AS zip,
                coalesce(nullif(trim(phy_country), ''), 'US') AS country,
                regexp_replace(coalesce(phone,''), '[^0-9]', '', 'g') AS phone,
                nullif(trim(email_address), '') AS email,
                nullif(trim(company_officer_1), '') AS officer_1,
                nullif(trim(company_officer_2), '') AS officer_2,
                nullif(regexp_replace(coalesce(fax,''), '[^0-9]', '', 'g'), '') AS fax,
                nullif(regexp_replace(coalesce(cell_phone,''), '[^0-9]', '', 'g'), '') AS cell_phone,
                nullif(trim(carrier_mailing_street), '') AS mail_street,
                nullif(trim(carrier_mailing_city), '') AS mail_city,
                nullif(trim(carrier_mailing_state), '') AS mail_st,
                nullif(trim(carrier_mailing_zip), '') AS mail_zip,
                nullif(trim(carrier_mailing_country), '') AS mail_country,
                try_cast(nullif(trim(power_units), '') AS UINTEGER) AS power_units,
                try_cast(nullif(trim(truck_units), '') AS UINTEGER) AS truck_units,
                try_cast(nullif(trim(total_drivers), '') AS UINTEGER) AS drivers,
                try_cast(nullif(trim(total_cdl), '') AS UINTEGER) AS total_cdl,
                try_cast(nullif(trim(total_intrastate_drivers), '') AS UINTEGER) AS intrastate_drivers,
                nullif(trim(mcs150_date), '') AS mcs150_date,
                nullif(trim(add_date), '') AS add_date,
                try_cast(nullif(trim(mcs150_mileage), '') AS BIGINT) AS mcs150_mileage,
                nullif(trim(mcs150_mileage_year), '') AS mcs150_mileage_year,
                nullif(trim(carrier_operation), '') AS op_type,
                nullif(trim(safety_rating), '') AS safety_rating,
                nullif(trim(safety_rating_date), '') AS safety_rating_date,
                nullif(trim(review_date), '') AS review_date,
                nullif(trim(review_type), '') AS review_type,
                nullif(trim(hm_ind), '') AS hazmat_indicator,
                nullif(trim(crgo_genfreight), '') AS general_freight,
                try_cast(nullif(trim(bus_units),'') AS UINTEGER) AS bus_units,
                nullif(trim(carship), '') AS carship,
                nullif(trim(business_org_desc), '') AS business_org_desc,
                {census_company_select()}
            FROM read_csv('{census_csv}', header=true, all_varchar=true, ignore_errors=true)
            WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
              AND status_code IN ('A', 'P')
            )
        SELECT 
            c.*,
            {awh_select}
            {oos_select}
            {rev_select}
            {ins_select}
            -- Bulk FMCSA datasets do not provide official operating permission (allowedToOperate).
            -- We export NULL (unknown) to preserve schema compatibility without inventing permission;
            -- official Y/N is only displayed upon live identity-matched QCMobile verification.
            CAST(NULL AS VARCHAR) AS allowed_to_operate,
            -- A missing MCS-150 date is unknown, not 'N' (not outdated).
            CASE WHEN c.mcs150_date IS NULL THEN NULL
                 WHEN c.mcs150_date < '{get_24_month_cutoff()}' THEN 'Y' ELSE 'N' END AS mcs150_outdated
        FROM c
        {awh_join}
        {oos_join}
        {oos_hist_join}
        {oos_unknown_join}
        {rev_join}
        {ins_join}
        -- Range reads and hash joins key on USDOT, not geography. Keep the
        -- profile's existing canonical order stable inside each DOT.
        ORDER BY c.dot, c.mcs150_date DESC NULLS LAST, c.add_date DESC NULLS LAST, c.name
    ) TO '{out_parquet}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 19, ROW_GROUP_SIZE 32768)
    """
    con.execute(query)
    count = con.execute(f"SELECT count(*) FROM read_parquet('{out_parquet}')").fetchone()[0]
    mb = os.path.getsize(out_parquet) / 1e6
    print(f"  done: {count:,} full details in {time.time()-t0:.1f}s ({mb:.2f} MB)")

def build_safety_24mo(con, crash_csv, insp_csv, out_parquet):
    print("\n--- 2. Building safety.parquet (Rolling 24-Month Activity) ---")
    t0 = time.time()
    cutoff = get_24_month_cutoff()
    print(f"  filtering 24-month activity window >= {cutoff} ...")

    parts = []
    if insp_csv and os.path.exists(insp_csv):
        parts.append(f"""
        SELECT 
            try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_number,
            count(*) AS insp_total,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','3','6')) AS driver_insp,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','5','6')) AS vehicle_insp,
            count(*) FILTER (WHERE nullif(trim(hazmat_placard_req),'') IS NOT NULL
                                OR try_cast(nullif(trim(hazmat_oos_total),'') AS INTEGER) > 0
                                OR try_cast(nullif(trim(hazmat_viol_total),'') AS INTEGER) > 0) AS hazmat_insp,
            sum(try_cast(nullif(trim(driver_viol_total),'') AS INTEGER)) AS driver_viol_total,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','3','6') AND try_cast(nullif(trim(driver_oos_total),'') AS INTEGER) > 0) AS driver_oos,
            sum(try_cast(nullif(trim(vehicle_viol_total),'') AS INTEGER)) AS vehicle_viol_total,
            count(*) FILTER (WHERE nullif(trim(insp_level_id),'') IN ('1','2','5','6') AND try_cast(nullif(trim(vehicle_oos_total),'') AS INTEGER) > 0) AS vehicle_oos,
            sum(try_cast(nullif(trim(hazmat_viol_total),'') AS INTEGER)) AS hazmat_viol_total,
            count(*) FILTER (WHERE try_cast(nullif(trim(hazmat_oos_total),'') AS INTEGER) > 0) AS hazmat_oos,
            sum(try_cast(nullif(trim(viol_total),'') AS INTEGER)) AS viol_total,
            max(nullif(trim(insp_date),'')) AS last_insp_date,
            0 AS crash_total, 0 AS crash_fatal, 0 AS crash_injury, 0 AS crash_tow,
            NULL AS last_crash_date,
            0 AS crash_older
        FROM read_csv('{insp_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND try_strptime(nullif(trim(insp_date),''),'%Y%m%d') IS NOT NULL
          AND nullif(trim(insp_date),'') >= '{cutoff}'
        GROUP BY 1
        """)

    if crash_csv and os.path.exists(crash_csv):
        parts.append(f"""
        SELECT 
            try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_number,
            0 AS insp_total, 0 AS driver_insp, 0 AS vehicle_insp, 0 AS hazmat_insp,
            0 AS driver_viol_total, 0 AS driver_oos, 0 AS vehicle_viol_total, 0 AS vehicle_oos, 
            0 AS hazmat_viol_total, 0 AS hazmat_oos, 0 AS viol_total, NULL AS last_insp_date,
            count(*) AS crash_total,
            sum(CASE WHEN try_cast(nullif(trim(fatalities),'') AS INTEGER) > 0 THEN 1 ELSE 0 END) AS crash_fatal,
            sum(CASE WHEN try_cast(nullif(trim(injuries),'') AS INTEGER) > 0 THEN 1 ELSE 0 END) AS crash_injury,
            sum(CASE WHEN upper(trim(coalesce(tow_away,''))) = 'Y' THEN 1 ELSE 0 END) AS crash_tow,
            max(nullif(trim(report_date),'')) AS last_crash_date,
            0 AS crash_older
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND try_strptime(nullif(trim(report_date),''),'%Y%m%d') IS NOT NULL
          AND nullif(trim(report_date),'') >= '{cutoff}'
        GROUP BY 1
        """)
        parts.append(f"""
        SELECT
            try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot_number,
            0 AS insp_total, 0 AS driver_insp, 0 AS vehicle_insp, 0 AS hazmat_insp,
            0 AS driver_viol_total, 0 AS driver_oos, 0 AS vehicle_viol_total, 0 AS vehicle_oos,
            0 AS hazmat_viol_total, 0 AS hazmat_oos, 0 AS viol_total, NULL AS last_insp_date,
            0 AS crash_total, 0 AS crash_fatal, 0 AS crash_injury, 0 AS crash_tow,
            NULL AS last_crash_date,
            count(*) AS crash_older
        FROM read_csv('{crash_csv}', header=true, all_varchar=true, ignore_errors=true)
        WHERE try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) IS NOT NULL
          AND try_strptime(nullif(trim(report_date),''),'%Y%m%d') IS NOT NULL
          AND nullif(trim(report_date),'') < '{cutoff}'
        GROUP BY 1
        """)

    if not parts:
        print("  no safety inputs found; skipping")
        return

    union_sql = " UNION ALL ".join(parts)
    query = f"""
    COPY (
        SELECT 
            dot_number,
            sum(insp_total)::UINTEGER AS insp_total,
            sum(driver_insp)::UINTEGER AS driver_insp,
            sum(vehicle_insp)::UINTEGER AS vehicle_insp,
            sum(hazmat_insp)::UINTEGER AS hazmat_insp,
            sum(driver_oos)::UINTEGER AS driver_oos,
            sum(vehicle_oos)::UINTEGER AS vehicle_oos,
            sum(hazmat_oos)::UINTEGER AS hazmat_oos,
            sum(driver_viol_total)::UINTEGER AS driver_viol_total,
            sum(vehicle_viol_total)::UINTEGER AS vehicle_viol_total,
            sum(hazmat_viol_total)::UINTEGER AS hazmat_viol_total,
            sum(viol_total)::UINTEGER AS viol_total,
            max(last_insp_date) AS last_insp_date,
            -- Inspection-event rates: SAFER Help defines OOS as one or more
            -- violations in a single inspection, with category-specific levels.
            -- No inspections of that kind means no rate: NULL, not 0.
            CASE WHEN sum(driver_insp) > 0
                 THEN least(100.0, round(sum(driver_oos)::FLOAT / sum(driver_insp) * 100, 2))
                 ELSE NULL END AS driver_oos_rate,
            5.51::FLOAT AS nat_driver_oos_avg,
            CASE WHEN sum(vehicle_insp) > 0
                 THEN least(100.0, round(sum(vehicle_oos)::FLOAT / sum(vehicle_insp) * 100, 2))
                 ELSE NULL END AS vehicle_oos_rate,
            20.72::FLOAT AS nat_vehicle_oos_avg,
            CASE WHEN sum(hazmat_insp) > 0 
                 THEN least(100.0, round(sum(hazmat_oos)::FLOAT / sum(hazmat_insp) * 100, 2))
                 ELSE NULL END AS hazmat_oos_rate,
            4.5::FLOAT AS nat_hazmat_oos_avg,
            '2009-2010'::VARCHAR AS nat_avg_year,
            -- Crash breakdown
            sum(crash_total)::UINTEGER AS crash_total,
            sum(crash_fatal)::UINTEGER AS crash_fatal,
            sum(crash_injury)::UINTEGER AS crash_injury,
            sum(crash_tow)::UINTEGER AS crash_tow,
            max(last_crash_date) AS last_crash_date,
            sum(crash_older)::UINTEGER AS crash_older
        FROM ({union_sql})
        GROUP BY dot_number
        ORDER BY dot_number
    ) TO '{out_parquet}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 19, ROW_GROUP_SIZE 32768)
    """
    con.execute(query)
    count = con.execute(f"SELECT count(*) FROM read_parquet('{out_parquet}')").fetchone()[0]
    mb = os.path.getsize(out_parquet) / 1e6
    print(f"  done: {count:,} carriers with 24-month safety stats in {time.time()-t0:.1f}s ({mb:.2f} MB)")

def build_vin_plate_index(con, rbkj_csv, out_parquet):
    """One row per roadside unit: VIN and plate as recorded, keyed to carrier DOT.

    Keys are normalized (uppercase, whitespace stripped) so a typed search matches the
    stored value. Malformed federal values are kept as recorded; the check digit is
    not a filter here, because a search must find the record exactly as it was filed.
    A VIN or plate can appear under more than one DOT; the index keeps every pairing.
    """
    print("\n--- 3. Building vin_plate_index.parquet (roadside unit VIN/plate -> DOT) ---")
    t0 = time.time()
    if not (rbkj_csv and os.path.exists(rbkj_csv)):
        print("  roadside units CSV missing; skipping index.")
        return
    # Report number and the inspection date stay on roadside_units, which a
    # browser range-reads by DOT. This index is the VIN and plate key. One row
    # is still one stop: the same VIN on two stops is two rows, so a series
    # count does not collapse. The write orders by the stored columns plus
    # those source keys, on one thread, for the same reason as roadside_units.
    previous_threads = con.execute("SELECT current_setting('threads')").fetchone()[0]
    con.execute("SET threads=1")
    try:
        con.execute(f"""
            COPY (
                SELECT vin_norm, plate_norm, dot, lic_state
                FROM (
                    SELECT
                        upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g'))            AS vin_norm,
                        upper(regexp_replace(coalesce(unit_license, ''), '\\s', '', 'g'))   AS plate_norm,
                        try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                        upper(trim(coalesce(unit_license_state, '')))                        AS lic_state,
                        trim(coalesce(report_number, ''))                                    AS report_number,
                        trim(coalesce(report_state, ''))                                     AS report_state,
                        trim(coalesce(insp_date, ''))                                        AS insp_date
                    FROM read_csv('{_sql_string(rbkj_csv)}', all_varchar=true, header=true)
                    WHERE nullif(upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g')), '') IS NOT NULL
                       OR nullif(upper(regexp_replace(coalesce(unit_license, ''), '\\s', '', 'g')), '') IS NOT NULL
                )
                ORDER BY vin_norm, plate_norm, dot, lic_state, report_number, report_state, insp_date
            ) TO '{_sql_string(out_parquet)}' (FORMAT PARQUET, COMPRESSION ZSTD, COMPRESSION_LEVEL 19)
        """)
    finally:
        con.execute(f"SET threads={previous_threads}")
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  wrote {rows:,} VIN/plate rows in {time.time() - t0:.1f}s")


def build_oos_orders(con, csv_path, out_dir, source_updated_at=None):
    """Full OOS order file plus the 7-day /stats lists. See ingest/build_oos_orders.py."""
    try:
        from ingest.build_oos_orders import build
    except ImportError:
        from build_oos_orders import build
    if not (csv_path and os.path.exists(csv_path)):
        print("  OOS CSV missing; skipping oos_orders.parquet and oos_recent.json.")
        return
    # The 7-day window is the UTC harvest date, so the JSON is rewritten even
    # when the CSV stamp did not move.
    build(
        con,
        csv_path,
        os.path.join(out_dir, "oos_orders.parquet"),
        os.path.join(out_dir, "oos_recent.json"),
        source_updated_at=source_updated_at,
    )


def build_desk_signals(out_dir):
    """Snapshot-invariant desk signals, computed once here instead of per browser.

    Reads the artifacts this run already wrote; no raw CSV, so it can also run
    after a derived-artifact rebuild. See ingest/build_desk_signals.py.
    """
    print("\n--- Building carrier_signals.parquet + snapshot_stats.json ---")
    try:
        from ingest.build_desk_signals import build
    except ImportError:
        from build_desk_signals import build
    build(
        out_dir,
        os.path.join(out_dir, "carrier_signals.parquet"),
        os.path.join(out_dir, "snapshot_stats.json"),
    )


def build_trailer_seen(con, rbkj_csv, out_parquet):
    """Distinct trailer VINs seen on a USDOT, and how many of those VINs also appear on another USDOT.

    A trailer is a 17-character VIN whose recorded unit type says trailer or chassis.
    Unit 2 is the usual hitch. Unit 1 counts only when the officer recorded that type there.
    A second power unit in vin2 does not count. There is no filed trailer count to subtract.
    """
    print("\n--- Building trailer_seen.parquet (distinct trailer VINs by DOT) ---")
    t0 = time.time()
    if not (rbkj_csv and os.path.exists(rbkj_csv)):
        print("  roadside units CSV missing; skipping trailer counts.")
        return
    con.execute(f"""
        COPY (
            WITH units AS (
                SELECT
                    try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER) AS dot,
                    upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g')) AS vin1,
                    upper(trim(coalesce(unit_type_desc, ''))) AS type1,
                    upper(regexp_replace(coalesce(vin2, ''), '\\s', '', 'g')) AS vin2,
                    upper(trim(coalesce(unit_type_desc2, ''))) AS type2
                FROM read_csv('{_sql_string(rbkj_csv)}', all_varchar=true, header=true)
            ),
            pairs AS (
                SELECT DISTINCT dot, vin1 AS vin_norm
                FROM units
                WHERE dot > 0 AND length(vin1) = 17
                  AND (type1 LIKE '%TRAILER%' OR type1 = 'INTERMODAL CHASSIS')
                UNION
                SELECT DISTINCT dot, vin2 AS vin_norm
                FROM units
                WHERE dot > 0 AND length(vin2) = 17
                  AND (type2 LIKE '%TRAILER%' OR type2 = 'INTERMODAL CHASSIS')
            ),
            multi AS (
                SELECT vin_norm
                FROM pairs
                GROUP BY vin_norm
                HAVING count(DISTINCT dot) > 1
            )
            SELECT
                p.dot,
                count(*)::UINTEGER AS trailers,
                count(m.vin_norm)::UINTEGER AS shared
            FROM pairs p
            LEFT JOIN multi m USING (vin_norm)
            GROUP BY p.dot
            ORDER BY p.dot
        ) TO '{_sql_string(out_parquet)}' (FORMAT PARQUET, COMPRESSION ZSTD)
    """)
    rows = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(out_parquet)}')").fetchone()[0]
    print(f"  wrote {rows:,} trailer-count rows in {time.time() - t0:.1f}s")


def publish_market_pulse(out_dir):
    """Write the weekly outcome file and append this snapshot's pooled row."""
    try:
        from ingest.market_pulse import write_market_pulse
    except ImportError:
        from market_pulse import write_market_pulse
    write_market_pulse(out_dir, RAW_DIR)


def write_dataset_meta(out_dir, source_versions=None):
    """Write the manifest clients use to verify dataset freshness and integrity.

    source_versions maps each source key to its Socrata rowsUpdatedAt epoch.
    It lands in meta.json as "sources" so a client can tie the output parquet
    hashes to the exact federal input versions — the chain is input version →
    input CSV sha256 (published in change-feed-meta.json) → output sha256.
    """
    t0 = time.time()
    now = datetime.now(timezone.utc)
    files = DATASET_FILES
    sha256, row_counts, sizes = {}, {}, {}
    con = duckdb.connect()
    missing = [filename for filename in files if not os.path.isfile(os.path.join(out_dir, filename))]
    if missing:
        con.close()
        raise FileNotFoundError(
            f"Cannot write dataset manifest; required dataset artifact(s) missing: {', '.join(missing)}"
        )
    for filename in files:
        key = filename[:-len(".parquet")]
        path = os.path.join(out_dir, filename)
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                digest.update(chunk)
        sha256[key] = digest.hexdigest()
        sizes[key] = os.path.getsize(path)
        row_counts[key] = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(path)}')").fetchone()[0]

    for filename in COMPANION_FILES:
        path = os.path.join(out_dir, filename)
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            continue
        key = filename[:-len(".parquet")] if filename.endswith(".parquet") else filename[:-len(".json")]
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                digest.update(chunk)
        sha256[key] = digest.hexdigest()
        sizes[key] = os.path.getsize(path)
        if filename.endswith(".parquet"):
            row_counts[key] = con.execute(f"SELECT count(*) FROM read_parquet('{_sql_string(path)}')").fetchone()[0]
        elif filename == "violation_codes.json":
            with open(path, encoding="utf-8") as handle:
                book = json.load(handle)
            codes = book.get("codes")
            if isinstance(codes, int) and codes >= 0:
                row_counts[key] = codes
        elif filename == "violation_code_tops.json":
            with open(path, encoding="utf-8") as handle:
                book = json.load(handle)
            codes = book.get("codes")
            if isinstance(codes, dict):
                row_counts[key] = len(codes)

    # Coverage figures the UI must not hardcode. RateConGate carried
    # "1,706,307 of 2,244,301" and "537,994" as literals; both stopped
    # reproducing the moment the pipeline refreshed, which is exactly the
    # failure AGENTS.md §3.9 forbids ("re-derive any number you are about to
    # publish"). Publishing the counts here means the rendered sentence is
    # derived from the artifact it describes instead of from a note.
    email_coverage = None
    details_path = os.path.join(out_dir, "carriers_details.parquet")
    if os.path.exists(details_path):
        total, with_email, unique_addresses = con.execute(f"""
            WITH base AS (
                SELECT dot, nullif(trim(email), '') AS email
                FROM read_parquet('{details_path}')
            ), addr AS (
                SELECT lower(email) AS e, count(DISTINCT dot) AS n
                FROM base WHERE email IS NOT NULL GROUP BY 1
            )
            SELECT
                (SELECT count(*) FROM base),
                (SELECT count(*) FROM base WHERE email IS NOT NULL),
                (SELECT count(*) FROM addr WHERE n = 1)
        """).fetchone()
        email_coverage = {
            "total_carriers": total,
            "publishing_email": with_email,
            "no_email": total - with_email,
            "unique_addresses": unique_addresses,
        }
    census_status = None
    census_csv = SOURCE_PATHS["census"]
    if os.path.isfile(census_csv):
        counted = con.execute(f"""
            SELECT nullif(trim(status_code), '') status, count(*)::BIGINT n
            FROM read_csv('{_sql_string(census_csv)}', header=true, all_varchar=true)
            WHERE nullif(trim(status_code), '') IN ('A', 'P', 'I')
            GROUP BY 1
        """).fetchall()
        counts = {status: int(n) for status, n in counted if status in ("A", "P", "I")}
        if all(code in counts for code in ("A", "P", "I")):
            census_status = {"A": counts["A"], "P": counts["P"], "I": counts["I"]}
    con.close()

    # The combined stats.json was dropped 2026-10-27 (13.4 MB duplicating the
    # per-scope files the app actually fetches). The per-scope stats/ tree is
    # published as stats-scopes.tar.gz and is not hashed into this manifest.

    derived_schema = {
        "insight_phone_key": "VARCHAR",
        "insight_email_key": "VARCHAR",
        "insight_address_key": "VARCHAR",
        "phone_carrier_count": "UINTEGER",
        "email_carrier_count": "UINTEGER",
        "address_carrier_count": "UINTEGER"
        # rank_* dropped 2026-10-27: 100 of 2,244,301 rows populated, and a rank we
        # compute is a verdict, not a federal fact. Leaderboards live in stats/.
    }

    meta = {
        "dataset_version": now.strftime("%Y-%m-%d"),
        "generated_at": now.isoformat(timespec="seconds"),
        "sha256": sha256,
        "row_counts": row_counts,
        "bytes": sizes,
        "derived_fields": derived_schema,
        "email_coverage": email_coverage,
        "census_status": census_status,
        "source_catalog": source_catalog(),
    }
    if source_versions:
        meta["sources"] = {}
        for key, version in sorted(source_versions.items()):
            entry = {"socrata_rows_updated_at": version}
            # When the raw body used by this build was last written. A rebuild
            # from disk keeps the old time; it is not a new download.
            raw = SOURCE_PATHS.get(key)
            if raw and os.path.exists(raw):
                entry["raw_file_written_at"] = datetime.fromtimestamp(
                    os.path.getmtime(raw), timezone.utc).isoformat()
            meta["sources"][key] = entry
    # Atomic replace: a crash mid-write must not leave a truncated meta.json that
    # clients and verify_publication.py then reject as a corrupt publication.
    meta_path = os.path.join(out_dir, "meta.json")
    temporary_meta = meta_path + ".part"
    with open(temporary_meta, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    os.replace(temporary_meta, meta_path)
    total_rows = sum(row_counts.values())
    print(f"  meta.json: version {meta['dataset_version']}, {total_rows:,} rows across {len(sha256)} files ({time.time()-t0:.1f}s)")
    return meta


def _input_stamp(path):
    if not os.path.isfile(path):
        return None
    stat = os.stat(path)
    return {"bytes": stat.st_size, "mtime_ns": stat.st_mtime_ns}


def _load_build_inputs():
    path = os.path.join(OUT_DIR, "build-inputs.json")
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _save_build_inputs(data):
    path = os.path.join(OUT_DIR, "build-inputs.json")
    temporary = path + ".part"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, sort_keys=True)
        handle.write("\n")
    os.replace(temporary, path)


def _reuse_outputs(key, inputs, outputs):
    """Keep outputs whose input files still have the recorded size and mtime.

    Safety and the change ledger are not in this set. Their cutoff and the
    pipeline clock move when the CSV does not.
    """
    stamps = [_input_stamp(path) for path in inputs]
    if any(stamp is None for stamp in stamps):
        return False
    for name in outputs:
        path = os.path.join(OUT_DIR, name)
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            return False
    saved = _load_build_inputs().get(key)
    if isinstance(saved, list) and saved == stamps:
        print(f"  [build] {key}: inputs unchanged; keeping {', '.join(outputs)}")
        return True
    newest_input = max(stamp["mtime_ns"] for stamp in stamps)
    for name in outputs:
        if os.stat(os.path.join(OUT_DIR, name)).st_mtime_ns < newest_input:
            return False
    print(f"  [build] {key}: outputs are newer than the inputs; keeping {', '.join(outputs)}")
    _mark_outputs(key, inputs)
    return True


def _mark_outputs(key, inputs):
    data = _load_build_inputs()
    data[key] = [_input_stamp(path) for path in inputs]
    _save_build_inputs(data)


def main():
    parser = argparse.ArgumentParser(description="FMCSA static datasets and change-feed ingest pipeline")
    parser.add_argument("--skip-safety", action="store_true",
                        help="Reuse existing safety.parquet; fail if it is missing")
    parser.add_argument("--check-freshness", action="store_true", help="Skip if FMCSA metadata has not changed")
    parser.add_argument("--force-download", action="store_true")
    args = parser.parse_args()

    if args.skip_safety and not os.path.isfile(os.path.join(OUT_DIR, "safety.parquet")):
        parser.error("--skip-safety requires an existing safety.parquet; omit the flag to build it")

    state_file = os.path.join(OUT_DIR, "source_versions.json")
    try:
        with open(state_file, "r", encoding="utf-8") as f:
            saved_state = json.load(f)
        previous_versions = saved_state.get("sources", saved_state)
    except (OSError, ValueError):
        previous_versions = {}
    if not isinstance(previous_versions, dict):
        previous_versions = {}
    os.makedirs(OUT_DIR, exist_ok=True)
    reuse_inputs = True
    if args.check_freshness:
        changed, source_versions = refresh_sources(args.force_download)
        if not changed:
            # Check if derived carrier insights/stats or schema in meta.json are missing
            details_path = os.path.join(OUT_DIR, "carriers_details.parquet")
            meta_path = os.path.join(OUT_DIR, "meta.json")
            needs_insights_rebuild = False
            if not os.path.exists(details_path) or not os.path.exists(os.path.join(OUT_DIR, "stats", "index.json")) or not os.path.exists(os.path.join(OUT_DIR, "stats-scopes.tar.gz")):
                needs_insights_rebuild = True
            elif not os.path.exists(os.path.join(OUT_DIR, "carrier_signals.parquet")) or not os.path.exists(os.path.join(OUT_DIR, "snapshot_stats.json")):
                # A snapshot published before the desk signals existed. Rebuild
                # the derived artifacts so the browser is not left reading a
                # generation whose card figures come from the old scans.
                needs_insights_rebuild = True
            else:
                try:
                    with duckdb.connect() as signals_con:
                        signals_path = _sql_string(os.path.join(OUT_DIR, "carrier_signals.parquet"))
                        signals_columns = {row[0] for row in signals_con.execute(
                            f"DESCRIBE SELECT * FROM read_parquet('{signals_path}')").fetchall()}
                    if not {'history_total', 'history_scale_rows', 'history_road_rows', 'history_states',
                            'current_clean_streak', 'states', 'vehicle_place', 'vehicle_of',
                            'driver_place', 'driver_of', 'shipper_top', 'shipper_top_loads',
                            'shipper_named_loads'}.issubset(signals_columns):
                        needs_insights_rebuild = True
                except (OSError, duckdb.Error):
                    needs_insights_rebuild = True
                try:
                    with open(os.path.join(OUT_DIR, "snapshot_stats.json"), encoding="utf-8") as snap_file:
                        snap = json.load(snap_file)
                    # Presence of the key is the stamp. A null value is a real
                    # absence of that source, not a reason to rebuild forever.
                    if any(key not in snap for key in ("census", "vehicles", "gaps", "shippers", "fleet_steps", "level_months")):
                        needs_insights_rebuild = True
                except Exception:
                    needs_insights_rebuild = True
            if os.path.exists(details_path):
                try:
                    chk_con = duckdb.connect()
                    chk_cols = [c[0] for c in chk_con.execute(f"DESCRIBE SELECT * FROM read_parquet('{details_path}')").fetchall()]
                    chk_con.close()
                    if "insight_phone_key" not in chk_cols or "rank_clean" in chk_cols:
                        needs_insights_rebuild = True
                except Exception:
                    needs_insights_rebuild = True
            if os.path.exists(meta_path):
                try:
                    with open(meta_path, "r", encoding="utf-8") as mf:
                        m_data = json.load(mf)
                    if "derived_fields" not in m_data:
                        needs_insights_rebuild = True
                except Exception:
                    needs_insights_rebuild = True
            else:
                needs_insights_rebuild = True

            # A carriers_details.parquet lacking the rescind guardrail columns or containing
            # legacy derived/guessed allowed_to_operate values ('Y'/'N') is stale and must
            # be rebuilt from cached sources so bulk output faithfully exports NULL/unknown.
            schema_stale = True
            if os.path.exists(details_path):
                try:
                    chk_con = duckdb.connect()
                    chk_cols = [c[0] for c in chk_con.execute(f"DESCRIBE SELECT * FROM read_parquet('{details_path}')").fetchall()]
                    # Schema marker: oos_rescinded_date must exist, and the ghost
                    # column rescind_date must NOT (it was structurally NULL: the
                    # active-orders subquery keeps only orders whose rescind is NULL
                    # or future-dated, and the source has zero future-dated rescinds).
                    # Testing for its absence is what makes this a forward stamp;
                    # testing for its presence would loop a full rebuild forever.
                    has_rescind_cols = (
                        "oos_rescinded_date" in chk_cols and "rescind_date" not in chk_cols
                        and "oos_unknown_date_orders" in chk_cols
                    )
                    has_guessed_allowed = chk_con.execute(
                        f"SELECT 1 FROM read_parquet('{details_path}') WHERE allowed_to_operate IS NOT NULL LIMIT 1"
                    ).fetchone() is not None
                    chk_con.close()
                    schema_stale = (not has_rescind_cols) or has_guessed_allowed
                except Exception:
                    schema_stale = True

            # Restored releases must contain every browser dataset. In particular,
            # insights-only repair must not exit with supplementary files absent.
            missing_outputs = [name for name in DATASET_FILES
                               if not os.path.exists(os.path.join(OUT_DIR, name))]
            missing_companions = [name for name in COMPANION_FILES
                                  if not os.path.isfile(os.path.join(OUT_DIR, name))]
            with duckdb.connect() as chk_con:
                supplementary_stale = _supplementary_schema_stale(chk_con, OUT_DIR)
                key_layout_stale = _key_layout_stale(chk_con, OUT_DIR)
            if missing_outputs or missing_companions or supplementary_stale or key_layout_stale:
                print(f"  [freshness] Missing outputs {missing_outputs} companions {missing_companions} or stale supplementary schema; rebuilding.")
                schema_stale = True

            if schema_stale:
                reuse_inputs = False
                print("  [freshness] Core schema or required dataset outputs are stale; running full rebuild.")
                # Fall through: skip the unchanged-exit below so the full rebuild runs.
            elif needs_insights_rebuild:
                print("  [freshness] FMCSA source metadata unchanged, but derived carrier insights/stats/schema missing; rebuilding derived artifacts...")
                _restore_missing_sources(('inspections', 'crashes'))
                generate_carrier_insights(out_dir=OUT_DIR, raw_dir=RAW_DIR)
                build_desk_signals(OUT_DIR)
                write_dataset_meta(OUT_DIR, source_versions)
                publish_market_pulse(OUT_DIR)
                github_output = os.environ.get("GITHUB_OUTPUT")
                if github_output:
                    with open(github_output, "a", encoding="utf-8") as output:
                        output.write("changed=true\n")
                print("✨ Derived insights rebuild complete.")
                sys.exit(0)
            else:
                publish_market_pulse(OUT_DIR)
                github_output = os.environ.get("GITHUB_OUTPUT")
                if github_output:
                    with open(github_output, "a", encoding="utf-8") as output:
                        output.write("changed=false\n")
                sys.exit(0)

        github_output = os.environ.get("GITHUB_OUTPUT")
        if github_output:
            with open(github_output, "a", encoding="utf-8") as output:
                output.write("changed=true\n")
    else:
        source_versions = previous_versions

    if args.check_freshness:
        _restore_missing_sources(SOURCE_PATHS)

    census_csv = SOURCE_PATHS["census"]
    awh_csv = SOURCE_PATHS["carrier_awh"]
    crash_csv = SOURCE_PATHS["crashes"]
    insp_csv = SOURCE_PATHS["inspections"]
    oos_csv = SOURCE_PATHS["oos_orders"]
    rev_csv = SOURCE_PATHS["revocations"]
    snapshot_path = os.path.join(OUT_DIR, "carrier_snapshot.parquet")
    next_snapshot = os.path.join(OUT_DIR, "carrier_snapshot.next.parquet")
    changes_path = os.path.join(OUT_DIR, "changes.parquet")

    # Preserve the previous successful snapshot until diff generation completes.
    previous_snapshot = snapshot_path if os.path.exists(snapshot_path) else None
    con = duckdb.connect()
    _bound_duckdb(con)
    build_carriers_details(con, census_csv, awh_csv, oos_csv, rev_csv, os.path.join(OUT_DIR, "carriers_details.parquet"), SOURCE_PATHS["insurance"])

    if not args.skip_safety:
        build_safety_24mo(con, crash_csv, insp_csv, os.path.join(OUT_DIR, "safety.parquet"))

    roadside_csv = SOURCE_PATHS["roadside_units"]
    roadside_outputs = ("vin_plate_index.parquet", "trailer_seen.parquet", "roadside_units.parquet", "category_pool.json")
    if not (reuse_inputs and _reuse_outputs("roadside", [roadside_csv], roadside_outputs)):
        build_vin_plate_index(con, roadside_csv, os.path.join(OUT_DIR, "vin_plate_index.parquet"))
        build_trailer_seen(con, roadside_csv, os.path.join(OUT_DIR, "trailer_seen.parquet"))
        build_roadside_units(con, roadside_csv, os.path.join(OUT_DIR, "roadside_units.parquet"))
        _mark_outputs("roadside", [roadside_csv])

    inspection_outputs = ("inspections_history.parquet", "carrier_shippers.parquet", "inspection_pulse.parquet")
    if not (reuse_inputs and _reuse_outputs("inspections", [insp_csv], inspection_outputs)):
        build_inspection_supplementary(con, insp_csv, OUT_DIR)
        _mark_outputs("inspections", [insp_csv])
    insurance_csv = SOURCE_PATHS["insurance"]
    insurance_outputs = ("broker_bonds.parquet", "insurance_filings.parquet")
    if not (reuse_inputs and _reuse_outputs("insurance", [insurance_csv], insurance_outputs)):
        build_broker_bonds(con, insurance_csv, os.path.join(OUT_DIR, "broker_bonds.parquet"))
        build_insurance_filings(con, insurance_csv, os.path.join(OUT_DIR, "insurance_filings.parquet"))
        _mark_outputs("insurance", [insurance_csv])
    if not (reuse_inputs and _reuse_outputs("inactive_census", [census_csv], ("inactive_census.parquet",))):
        build_inactive_census(con, census_csv, os.path.join(OUT_DIR, "inactive_census.parquet"))
        _mark_outputs("inactive_census", [census_csv])
    violation_updated = ""
    violation_version = source_versions.get("violations") if isinstance(source_versions, dict) else None
    if isinstance(violation_version, (int, float)) and violation_version > 0:
        violation_updated = datetime.fromtimestamp(violation_version, timezone.utc).strftime("%Y-%m-%d")
    violation_csv = SOURCE_PATHS["violations"]
    violation_parquet = os.path.join(OUT_DIR, "violations.parquet")
    if not (reuse_inputs and _reuse_outputs("violations", [violation_csv], ("violations.parquet",))):
        build_violations(con, violation_csv, violation_parquet)
        _mark_outputs("violations", [violation_csv])
    if os.path.isfile(violation_parquet):
        write_violation_bites(
            con,
            violation_parquet,
            os.path.join(OUT_DIR, "violation_codes.json"),
            os.path.join(OUT_DIR, "violation_code_tops.json"),
            os.path.join(OUT_DIR, "carriers_details.parquet"),
            violation_updated,
        )
    insp_viol_csv = SOURCE_PATHS["inspection_violations"]
    insp_viol_outputs = ("inspection_violations.parquet",)
    if not (reuse_inputs and _reuse_outputs(
        "inspection_violations", [insp_viol_csv, insp_csv], insp_viol_outputs
    )):
        build_inspection_violations(
            con, insp_viol_csv, insp_csv, os.path.join(OUT_DIR, "inspection_violations.parquet")
        )
        _mark_outputs("inspection_violations", [insp_viol_csv, insp_csv])
    authority_csv = SOURCE_PATHS["authority_history"]
    if not (reuse_inputs and _reuse_outputs("authority_history", [authority_csv], ("authority_history.parquet",))):
        build_authority_history(con, authority_csv, os.path.join(OUT_DIR, "authority_history.parquet"))
        _mark_outputs("authority_history", [authority_csv])
    oos_updated = source_versions.get("oos_orders") if isinstance(source_versions, dict) else None
    build_oos_orders(con, oos_csv, OUT_DIR, source_updated_at=oos_updated)

    generate_carrier_insights(out_dir=OUT_DIR, raw_dir=RAW_DIR, con=con)

    try:
        build_change_ledger(
            con, census_csv, awh_csv, crash_csv, insp_csv,
            previous_snapshot, next_snapshot, changes_path,
            previous_versions=previous_versions if previous_snapshot else {},
        )
        append_profile_history(con, previous_snapshot, next_snapshot, os.path.join(OUT_DIR, "profile_history.parquet"))
        os.replace(next_snapshot, snapshot_path)
        os.replace(next_snapshot + '.all-status', snapshot_path + '.all-status')
    except Exception:
        if os.path.exists(next_snapshot):
            os.remove(next_snapshot)
        if os.path.exists(next_snapshot + '.all-status'):
            os.remove(next_snapshot + '.all-status')
        history_part = os.path.join(OUT_DIR, "profile_history.parquet.part")
        if os.path.exists(history_part):
            os.remove(history_part)
        raise

    # Desk signals read changes.parquet for the fleet-step boards, so they run
    # after the ledger has written this generation's file.
    build_desk_signals(OUT_DIR)

    # Input provenance: sha256 of each downloaded source CSV, so anyone can
    # re-download from Socrata and verify our inputs byte-for-byte before the
    # transform. Paired with the output parquet hashes in meta.json, this is
    # the full chain: Socrata version → input hash → output hash.
    input_hashes = {}
    for key, path in SOURCE_PATHS.items():
        if os.path.exists(path):
            digest = hashlib.sha256()
            with open(path, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    digest.update(chunk)
            input_hashes[key] = {
                "csv_sha256": digest.hexdigest(),
                "csv_bytes": os.path.getsize(path),
                "socrata_rows_updated_at": source_versions.get(key),
            }

    source_versions_payload = {
        "sources": source_versions,
        "input_files": input_hashes,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "change_feed_window_days": 30,
    }
    feed_meta_path = os.path.join(OUT_DIR, "change-feed-meta.json")
    temporary_feed = feed_meta_path + ".part"
    with open(temporary_feed, "w", encoding="utf-8") as f:
        json.dump(source_versions_payload, f, indent=2)
    os.replace(temporary_feed, feed_meta_path)
    if args.check_freshness:
        save_source_versions(source_versions)

    write_dataset_meta(OUT_DIR, source_versions)
    publish_market_pulse(OUT_DIR)

    print("\n✨ FMCSA datasets and 30-day change ledger generated.")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Record a short, non-secret reason code so harvest_status.py can publish
        # a calm, accurate explanation instead of a bare "failed at pipeline".
        msg = str(exc)
        code = "other"
        if " 429" in msg or "HTTP Error 429" in msg:
            code = "rate_limit"
        elif "503" in msg or "Service Unavailable" in msg:
            code = "upstream_unavailable"
        try:
            os.makedirs(OUT_DIR, exist_ok=True)
            _reason_path = os.path.join(OUT_DIR, "harvest-failure-reason.json")
            with open(_reason_path + ".tmp", "w", encoding="utf-8") as _f:
                json.dump({"code": code, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}, _f)
            os.replace(_reason_path + ".tmp", _reason_path)
        except Exception:
            pass
        raise
