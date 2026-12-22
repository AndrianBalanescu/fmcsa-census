"""Ask QCMobile about a diverse set of DOTs after a harvest.

The web key stays in the environment. This ledger is local, not a published
dataset. FMCSA's developer pages do not state a daily quota (checked 2026-12-03
against mobile.fmcsa.dot.gov/QCDevsite/docs/apiAccess and docs/qcApi). The run
paces one carrier lookup every 5 to 10 seconds and stops when every configured
key returns HTTP 429, when a key is rejected, or when the day's queue is empty.

Keys: FMCSA_WEBKEY, then FMCSA_WEBKEY_2, FMCSA_WEBKEY_3, ... and any comma
list in FMCSA_WEBKEYS. Extra keys raise the day's lookup count. They are never
written to the ledger or the daily summary.
"""
from __future__ import annotations

import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

PAUSE_MIN = 5
PAUSE_MAX = 10
# Pool per list. The run still stops on HTTP 429, a rejected key, or an empty
# queue. 250 keeps a 12-hour paced job from exhausting the diverse lists first.
STRATUM_POOL = 250
ENDPOINT = "https://mobile.fmcsa.dot.gov/qc/services/carriers/{dot}?webKey={key}"
USER_AGENT = "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)"
FILING_CHANGE_CATEGORIES = (
    "carrier_status", "authority", "insurance", "fleet", "safety_rating",
    "operations", "registration", "identity", "contact",
)
CHANGE_LISTS = (
    ("fleet_count_changes", ("power_units_changed", "truck_units_changed", "bus_units_changed")),
    ("driver_count_changes", (
        "drivers_changed", "cdl_drivers_changed", "intrastate_drivers_changed",
        "interstate_beyond_100_changed", "interstate_within_100_changed",
        "intrastate_beyond_100_changed", "intrastate_within_100_changed",
        "avg_drivers_leased_changed", "driver_inter_total_changed",
    )),
    ("mileage_changes", ("mcs150_mileage_changed", "mcs150_mileage_year_changed")),
    ("mcs150_date_changes", ("mcs150_date_changed",)),
    ("operation_changes", ("op_type_changed", "hazmat_indicator_changed", "general_freight_changed")),
    ("rating_changes", ("safety_rating_changed",)),
    ("authority_check_changes", (
        "property_chk_changed", "passenger_chk_changed", "hhg_chk_changed",
        "private_auth_chk_changed", "enterprise_chk_changed",
    )),
    ("registration_status_changes", ("status_changed", "carrier_reactivated")),
    ("company_identity_changes", (
        "name_changed", "dba_changed", "officer_1_changed", "officer_2_changed",
        "mc_changed", "business_org_desc_changed", "carship_changed",
        "duns_changed", "business_org_id_changed", "classdef_changed",
        "docket1_prefix_changed", "docket1_changed", "docket1_status_changed",
        "docket2_prefix_changed", "docket2_changed", "docket2_status_changed",
        "docket3_prefix_changed", "docket3_changed", "docket3_status_changed",
        "prior_revoke_flag_changed", "prior_revoke_dot_changed",
    )),
    ("contact_changes", (
        "street_changed", "city_changed", "st_changed", "zip_changed", "country_changed",
        "phone_changed", "fax_changed", "cell_phone_changed", "email_changed",
        "mail_street_changed", "mail_city_changed", "mail_st_changed",
        "mail_zip_changed", "mail_country_changed",
        "phy_cnty_changed", "mail_cnty_changed", "phy_barrio_changed", "mail_barrio_changed",
        "undeliv_phy_changed", "mail_und_date_changed",
        "phy_nationality_changed", "mail_nationality_changed",
    )),
    ("cargo_type_changes", (
        "crgo_household_changed", "crgo_metalsheet_changed", "crgo_motoveh_changed",
        "crgo_drivetow_changed", "crgo_logpole_changed", "crgo_bldgmat_changed",
        "crgo_mobilehome_changed", "crgo_machlrg_changed", "crgo_produce_changed",
        "crgo_liqgas_changed", "crgo_intermodal_changed", "crgo_passengers_changed",
        "crgo_oilfield_changed", "crgo_livestock_changed", "crgo_grainfeed_changed",
        "crgo_coalcoke_changed", "crgo_meat_changed", "crgo_garbage_changed",
        "crgo_usmail_changed", "crgo_chem_changed", "crgo_drybulk_changed",
        "crgo_coldfood_changed", "crgo_beverages_changed", "crgo_paperprod_changed",
        "crgo_utility_changed", "crgo_farmsupp_changed", "crgo_construct_changed",
        "crgo_waterwell_changed", "crgo_cargoothr_changed", "crgo_cargoothr_desc_changed",
    )),
    ("equipment_count_changes", (
        "owntruck_changed", "owntract_changed", "owntrail_changed", "owncoach_changed",
        "ownschool_1_8_changed", "ownschool_9_15_changed", "ownschool_16_changed",
        "ownbus_16_changed", "ownvan_1_8_changed", "ownvan_9_15_changed",
        "ownlimo_1_8_changed", "ownlimo_9_15_changed", "ownlimo_16_changed",
        "trmtruck_changed", "trmtract_changed", "trmtrail_changed", "trmcoach_changed",
        "trmschool_1_8_changed", "trmschool_9_15_changed", "trmschool_16_changed",
        "trmbus_16_changed", "trmvan_1_8_changed", "trmvan_9_15_changed",
        "trmlimo_1_8_changed", "trmlimo_9_15_changed", "trmlimo_16_changed",
        "trptruck_changed", "trptract_changed", "trptrail_changed", "trpcoach_changed",
        "trpschool_1_8_changed", "trpschool_9_15_changed", "trpschool_16_changed",
        "trpbus_16_changed", "trpvan_1_8_changed", "trpvan_9_15_changed",
        "trplimo_1_8_changed", "trplimo_9_15_changed", "trplimo_16_changed",
    )),
)

# Each stratum is a filing shape the others are not. The picker takes one
# unused DOT from each list in turn, the same idea as the published guide lists.
STRATA = (
    ("werner", "dot = 53467"),
    ("oos_open", "oos_date IS NOT NULL"),
    ("oos_rescinded", "oos_date IS NULL AND oos_rescinded_date IS NOT NULL"),
    ("oos_unknown_date", "coalesce(oos_unknown_date_orders, 0) > 0"),
    ("pending", "status = 'P'"),
    ("hazmat", "hazmat_indicator IN ('Y', 'X')"),
    ("hazmat_no", "hazmat_indicator = 'N'"),
    ("interstate", "op_type = 'A'"),
    ("intrastate", "op_type IN ('B', 'C')"),
    ("blank_operation", "op_type IS NULL OR trim(op_type) = ''"),
    ("unrated", "safety_rating IS NULL"),
    ("satisfactory", "safety_rating = 'S'"),
    ("conditional", "safety_rating = 'C'"),
    ("unsatisfactory", "safety_rating = 'U'"),
    ("common_contract", "common_authority_status = 'A' AND contract_authority_status = 'A'"),
    ("broker_only", "broker_authority_status = 'A' AND coalesce(common_authority_status, '') <> 'A' AND coalesce(contract_authority_status, '') <> 'A'"),
    ("contract_only", "contract_authority_status = 'A' AND coalesce(common_authority_status, '') <> 'A' AND coalesce(broker_authority_status, '') <> 'A'"),
    ("no_authority_row", "common_authority_status IS NULL AND contract_authority_status IS NULL AND broker_authority_status IS NULL"),
    ("inactive_common", "common_authority_status = 'I'"),
    ("passenger", "passenger_chk IN ('Y', 'X')"),
    ("household_goods", "hhg_chk IN ('Y', 'X')"),
    ("property", "property_chk IN ('Y', 'X')"),
    ("bus_fleet", "coalesce(bus_units, 0) > 0"),
    ("large_fleet", "coalesce(power_units, 0) >= 100"),
    ("small_fleet", "power_units BETWEEN 1 AND 5"),
    ("zero_fleet", "power_units = 0"),
    ("blank_fleet", "power_units IS NULL"),
    ("mcs150_outdated", "mcs150_outdated = 'Y'"),
    ("mcs150_unknown", "mcs150_outdated IS NULL"),
    ("shared_phone", "coalesce(phone_carrier_count, 0) > 1"),
    ("shared_email", "coalesce(email_carrier_count, 0) > 1"),
    ("shared_address", "coalesce(address_carrier_count, 0) > 1"),
    ("general_freight", "general_freight IN ('Y', 'X')"),
    ("general_freight_blank", "general_freight IS NULL"),
    ("bipd_on_file", "bipd_insurance_on_file IS NOT NULL AND bipd_insurance_on_file <> ''"),
    ("no_insurance_forms", "insurance_filings = 0"),
    ("revocation_rows", "coalesce(auth_revocations, 0) > 0"),
)


def utc_now():
    return datetime.now(timezone.utc)


def load_keys():
    keys = []
    primary = os.environ.get("FMCSA_WEBKEY", "").strip()
    if primary:
        keys.append(primary)
    for part in os.environ.get("FMCSA_WEBKEYS", "").split(","):
        key = part.strip()
        if key and key not in keys:
            keys.append(key)
    index = 2
    while True:
        key = os.environ.get(f"FMCSA_WEBKEY_{index}", "").strip()
        if not key:
            break
        if key not in keys:
            keys.append(key)
        index += 1
    return keys


def read_json(path, fallback):
    if not os.path.exists(path):
        return fallback
    try:
        with open(path, encoding="utf-8") as handle:
            return json.loads(handle.read())
    except (OSError, ValueError):
        return fallback


def write_json(path, payload):
    tmp = path + ".part"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"), sort_keys=True)
        handle.write("\n")
    os.replace(tmp, path)


def generation_id(export):
    for path in (
        os.path.join(export, "generation.json"),
        os.path.join(os.path.dirname(export), "portable-published", "generation.json"),
        os.path.join(export, "meta.json"),
    ):
        payload = read_json(path, {})
        if payload.get("generation"):
            return str(payload["generation"])
        if payload.get("generated_at"):
            return str(payload["generated_at"])
    return None


def checked_today(ledger_path, today):
    seen = set()
    if not os.path.exists(ledger_path):
        return seen
    with open(ledger_path, encoding="utf-8") as handle:
        for line in handle:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            observed = str(row.get("observed_at") or "")
            if observed.startswith(today):
                try:
                    seen.add(int(row["dot"]))
                except (KeyError, TypeError, ValueError):
                    continue
    return seen


def sql_path(path):
    return path.replace("'", "''")


def add_rows(queues, seen, name, fetched):
    rows = []
    for dot, has_order in fetched:
        try:
            dot = int(dot)
        except (TypeError, ValueError):
            continue
        if dot not in seen:
            rows.append((dot, bool(has_order), name))
    if rows:
        queues.append(rows)


def pick_queue(con, export, seen, columns):
    parquet = sql_path(os.path.join(export, "carriers_details.parquet"))
    queues = []
    for name, predicate in STRATA:
        needed = [token for token in (
            "oos_unknown_date_orders", "bus_units", "mcs150_outdated",
            "phone_carrier_count", "email_carrier_count", "address_carrier_count",
            "insurance_filings", "auth_revocations", "passenger_chk", "hhg_chk",
            "property_chk", "general_freight", "bipd_insurance_on_file",
        ) if token in predicate]
        if any(token not in columns for token in needed):
            continue
        sql = f"""
            SELECT dot, oos_date IS NOT NULL AS has_order
            FROM read_parquet('{parquet}')
            WHERE {predicate}
            ORDER BY hash(dot)
            LIMIT {STRATUM_POOL}
        """
        try:
            add_rows(queues, seen, name, con.execute(sql).fetchall())
        except Exception as exc:
            print(f"qcmobile check: list {name} skipped ({type(exc).__name__})")
    ranked_profile = (
        ("largest_fleets", "power_units"),
        ("largest_drivers", "drivers"),
        ("largest_trucks", "truck_units"),
        ("largest_cdl", "total_cdl"),
    )
    for name, column in ranked_profile:
        if column not in columns:
            continue
        sql = f"""
            SELECT dot, oos_date IS NOT NULL AS has_order
            FROM read_parquet('{parquet}')
            WHERE {column} IS NOT NULL
            ORDER BY {column} DESC, dot ASC
            LIMIT {STRATUM_POOL}
        """
        try:
            add_rows(queues, seen, name, con.execute(sql).fetchall())
        except Exception as exc:
            print(f"qcmobile check: list {name} skipped ({type(exc).__name__})")
    safety = os.path.join(export, "safety.parquet")
    if os.path.exists(safety):
        safety_sql = sql_path(safety)
        for name, column in (
            ("most_inspections", "insp_total"),
            ("most_violations", "viol_total"),
            ("most_crashes", "crash_total"),
            ("most_hazmat", "hazmat_insp"),
        ):
            sql = f"""
                SELECT c.dot, c.oos_date IS NOT NULL AS has_order
                FROM read_parquet('{parquet}') c
                JOIN read_parquet('{safety_sql}') s ON c.dot = s.dot_number
                ORDER BY s.{column} DESC, c.dot ASC
                LIMIT {STRATUM_POOL}
            """
            try:
                add_rows(queues, seen, name, con.execute(sql).fetchall())
            except Exception as exc:
                print(f"qcmobile check: list {name} skipped ({type(exc).__name__})")
    shared = (
        ("shared_contact_phone_values", "insight_phone_key"),
        ("shared_registered_address_values", "insight_address_key"),
        ("shared_contact_email_values", "insight_email_key"),
    )
    for name, key in shared:
        if key not in columns:
            continue
        sql = f"""
            WITH top_keys AS (
                SELECT {key} AS shared_key
                FROM read_parquet('{parquet}')
                WHERE {key} IS NOT NULL AND trim({key}) <> ''
                GROUP BY 1
                HAVING count(*) > 1
                ORDER BY count(*) DESC, {key}
                LIMIT 100
            )
            SELECT c.dot, c.oos_date IS NOT NULL AS has_order
            FROM read_parquet('{parquet}') c
            JOIN top_keys k ON c.{key} = k.shared_key
            ORDER BY hash(c.dot)
            LIMIT {STRATUM_POOL}
        """
        try:
            add_rows(queues, seen, name, con.execute(sql).fetchall())
        except Exception as exc:
            print(f"qcmobile check: list {name} skipped ({type(exc).__name__})")
    changes = os.path.join(export, "changes.parquet")
    if os.path.exists(changes):
        changes_sql = sql_path(changes)
        cats = ", ".join(f"'{item}'" for item in FILING_CHANGE_CATEGORIES)
        sql = f"""
            SELECT c.dot, c.oos_date IS NOT NULL AS has_order
            FROM read_parquet('{changes_sql}') ch
            JOIN read_parquet('{parquet}') c ON c.dot = ch.dot
            WHERE ch.category IN ({cats})
              AND epoch(coalesce(ch.source_updated_at, ch.first_observed_at)) >= (
                    SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - 86400
                    FROM read_parquet('{changes_sql}')
              )
            GROUP BY c.dot, c.oos_date
            ORDER BY max(epoch(coalesce(ch.source_updated_at, ch.first_observed_at))) DESC, c.dot ASC
            LIMIT {STRATUM_POOL}
        """
        try:
            add_rows(queues, seen, "fill_changes", con.execute(sql).fetchall())
        except Exception as exc:
            print(f"qcmobile check: list fill_changes skipped ({type(exc).__name__})")
        for name, types in CHANGE_LISTS:
            type_sql = ", ".join(f"'{item}'" for item in types)
            sql = f"""
                SELECT c.dot, c.oos_date IS NOT NULL AS has_order
                FROM read_parquet('{changes_sql}') ch
                JOIN read_parquet('{parquet}') c ON c.dot = ch.dot
                WHERE ch.change_type IN ({type_sql})
                GROUP BY c.dot, c.oos_date
                ORDER BY max(epoch(coalesce(ch.source_updated_at, ch.first_observed_at))) DESC, c.dot ASC
                LIMIT {STRATUM_POOL}
            """
            try:
                add_rows(queues, seen, name, con.execute(sql).fetchall())
            except Exception as exc:
                print(f"qcmobile check: list {name} skipped ({type(exc).__name__})")
    signals = os.path.join(export, "carrier_signals.parquet")
    if os.path.exists(signals):
        signals_sql = sql_path(signals)
        signal_cols = {row[0] for row in con.execute(
            f"DESCRIBE SELECT * FROM read_parquet('{signals_sql}')"
        ).fetchall()}
        for name, column in (
            ("largest_clean_run", "run_clean"),
            ("longest_viol_run", "run_violation"),
        ):
            if column not in signal_cols:
                continue
            sql = f"""
                SELECT c.dot, c.oos_date IS NOT NULL AS has_order
                FROM read_parquet('{signals_sql}') s
                JOIN read_parquet('{parquet}') c ON c.dot = s.dot
                WHERE s.{column} IS NOT NULL
                ORDER BY s.{column} DESC, c.dot ASC
                LIMIT {STRATUM_POOL}
            """
            try:
                add_rows(queues, seen, name, con.execute(sql).fetchall())
            except Exception as exc:
                print(f"qcmobile check: list {name} skipped ({type(exc).__name__})")
    picked = []
    used = set(seen)
    while queues:
        next_queues = []
        for rows in queues:
            while rows and rows[0][0] in used:
                rows.pop(0)
            if not rows:
                continue
            dot, has_order, name = rows.pop(0)
            used.add(dot)
            picked.append((dot, has_order, name))
            if rows:
                next_queues.append(rows)
        queues = next_queues
    return picked


def parse_carrier(payload):
    content = payload.get("content") if isinstance(payload, dict) else None
    carrier = None
    if isinstance(content, dict):
        carrier = content.get("carrier")
    elif isinstance(content, list) and content:
        first = content[0]
        carrier = first.get("carrier") if isinstance(first, dict) else None
    return carrier if isinstance(carrier, dict) else None


def pause():
    time.sleep(random.uniform(PAUSE_MIN, PAUSE_MAX))


def append_daily(path, summary):
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(json.dumps(summary, separators=(",", ":"), sort_keys=True) + "\n")


def main():
    keys = load_keys()
    root = os.environ.get("STATE_DIR", "data")
    export = os.path.join(root, "export")
    parquet = os.path.join(export, "carriers_details.parquet")
    ledger_path = os.path.join(export, "qcmobile-sample.jsonl")
    daily_path = os.path.join(export, "qcmobile-daily.json")
    history_path = os.path.join(export, "qcmobile-daily.jsonl")
    lock_path = os.path.join(export, "qcmobile-check.lock")
    started = utc_now()
    today = started.date().isoformat()
    summary = {
        "date": today,
        "started_at": started.isoformat(),
        "generation": generation_id(export),
        "keys_configured": len(keys),
        "attempted": 0,
        "wrote": 0,
        "identity_ok": 0,
        "match": 0,
        "mismatch": 0,
        "http_429": 0,
        "http_other": 0,
        "transport_error": 0,
        "strata": {},
        "stop_reason": None,
        "pause_seconds": [PAUSE_MIN, PAUSE_MAX],
    }

    if not keys:
        summary["stop_reason"] = "no_key"
        summary["finished_at"] = utc_now().isoformat()
        os.makedirs(export, exist_ok=True)
        write_json(daily_path, summary)
        append_daily(history_path, summary)
        print("qcmobile check skipped: FMCSA_WEBKEY is not set")
        return 0
    if not os.path.exists(parquet):
        summary["stop_reason"] = "missing_profile"
        summary["finished_at"] = utc_now().isoformat()
        os.makedirs(export, exist_ok=True)
        write_json(daily_path, summary)
        append_daily(history_path, summary)
        print("qcmobile check skipped: carriers_details.parquet is missing")
        return 0

    os.makedirs(export, exist_ok=True)
    lock_handle = open(lock_path, "w", encoding="utf-8")
    try:
        import fcntl
        fcntl.flock(lock_handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        print("qcmobile check skipped: another run holds the lock")
        lock_handle.close()
        return 0

    import duckdb
    con = duckdb.connect()
    parquet_sql = parquet.replace("'", "''")
    columns = {row[0] for row in con.execute(
        f"DESCRIBE SELECT * FROM read_parquet('{parquet_sql}')"
    ).fetchall()}
    seen = checked_today(ledger_path, today)
    queue = pick_queue(con, export, seen, columns)
    if not queue:
        summary["stop_reason"] = "queue_empty"
        summary["finished_at"] = utc_now().isoformat()
        write_json(daily_path, summary)
        append_daily(history_path, summary)
        print("qcmobile check: no new DOTs in today's diverse lists")
        return 0

    live_keys = list(keys)
    key_index = 0
    print(f"qcmobile check: {len(queue)} DOTs queued, {len(live_keys)} key(s), pause {PAUSE_MIN}-{PAUSE_MAX}s")

    with open(ledger_path, "a", encoding="utf-8") as ledger:
        for dot, has_order, stratum in queue:
            payload = None
            observed = utc_now().isoformat()
            while live_keys and payload is None:
                key = live_keys[key_index % len(live_keys)]
                url = ENDPOINT.format(dot=dot, key=key)
                request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": USER_AGENT})
                observed = utc_now().isoformat()
                summary["attempted"] += 1
                try:
                    with urllib.request.urlopen(request, timeout=30) as response:
                        payload = json.loads(response.read().decode())
                except urllib.error.HTTPError as exc:
                    if exc.code == 429:
                        summary["http_429"] += 1
                        live_keys.pop(key_index % len(live_keys))
                        print(f"qcmobile check: HTTP 429 on key slot, {len(live_keys)} key(s) remain")
                        if not live_keys:
                            summary["stop_reason"] = "rate_limited"
                            break
                        key_index = 0
                        pause()
                        continue
                    if exc.code in (401, 403):
                        live_keys.pop(key_index % len(live_keys))
                        print(f"qcmobile check: HTTP {exc.code} on key slot, {len(live_keys)} key(s) remain")
                        summary["http_other"] += 1
                        if not live_keys:
                            summary["stop_reason"] = "key_rejected"
                            break
                        key_index = 0
                        pause()
                        continue
                    summary["http_other"] += 1
                    print(f"qcmobile check DOT {dot}: HTTP {exc.code}")
                    pause()
                    break
                except (urllib.error.URLError, TimeoutError, ValueError) as exc:
                    summary["transport_error"] += 1
                    print(f"qcmobile check DOT {dot}: transport error {type(exc).__name__}")
                    pause()
                    break
            if payload is None:
                if not live_keys:
                    break
                continue

            carrier = parse_carrier(payload)
            official_dot = None if not carrier else carrier.get("dotNumber")
            flag = None if not carrier else carrier.get("allowedToOperate")
            flag = None if flag is None else str(flag).strip().upper()
            identity_ok = official_dot is not None and int(official_dot) == dot
            expect = "N" if has_order else "Y"
            matched = identity_ok and flag == expect
            record = {
                "dot": dot,
                "stratum": stratum,
                "observed_at": observed,
                "generation": summary["generation"],
                "has_unrescinded_order": has_order,
                "allowed_to_operate": flag if identity_ok else None,
                "identity_ok": identity_ok,
                "match": matched,
            }
            ledger.write(json.dumps(record, separators=(",", ":")) + "\n")
            ledger.flush()
            summary["wrote"] += 1
            summary["strata"][stratum] = int(summary["strata"].get(stratum) or 0) + 1
            if identity_ok:
                summary["identity_ok"] += 1
            if matched:
                summary["match"] += 1
            elif identity_ok:
                summary["mismatch"] += 1
            key_index += 1
            pause()
        else:
            summary["stop_reason"] = "queue_empty"

    summary["finished_at"] = utc_now().isoformat()
    write_json(daily_path, summary)
    append_daily(history_path, summary)
    print(
        "qcmobile check: wrote {wrote} rows, {attempted} attempts, "
        "match {match}, mismatch {mismatch}, stop {stop_reason}".format(**summary)
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
