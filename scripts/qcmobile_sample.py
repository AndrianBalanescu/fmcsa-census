"""Ask QCMobile about a few DOTs and record whether its flag matches our order.

The web key stays in the environment. This file is a local ledger, not a
published dataset. FMCSA's developer pages do not state a daily quota
(checked 2026-12-03 against mobile.fmcsa.dot.gov/QCDevsite/docs/apiAccess
and docs/qcApi). Our ceiling is 40 carrier lookups per UTC day. HTTP 429
stops the run. One call per DOT, two seconds apart.
"""
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

DAILY_CAP = 40
PAUSE_SECONDS = 2
ENDPOINT = "https://mobile.fmcsa.dot.gov/qc/services/carriers/{dot}?webKey={key}"


def main():
    key = os.environ.get("FMCSA_WEBKEY", "").strip()
    root = os.environ.get("STATE_DIR", "data")
    export = os.path.join(root, "export")
    parquet = os.path.join(export, "carriers_details.parquet")
    ledger_path = os.path.join(export, "qcmobile-sample.jsonl")
    state_path = os.path.join(export, "qcmobile-sample-state.json")
    if not key:
        print("qcmobile sample skipped: FMCSA_WEBKEY is not set")
        return 0
    if not os.path.exists(parquet):
        print("qcmobile sample skipped: carriers_details.parquet is missing")
        return 0

    today = datetime.now(timezone.utc).date().isoformat()
    state = {"date": today, "calls": 0}
    if os.path.exists(state_path):
        try:
            state = json.loads(open(state_path, encoding="utf-8").read())
        except (OSError, ValueError):
            state = {"date": today, "calls": 0}
    if state.get("date") != today:
        state = {"date": today, "calls": 0}
    remaining = DAILY_CAP - int(state.get("calls") or 0)
    if remaining <= 0:
        print(f"qcmobile sample: daily cap {DAILY_CAP} already used")
        return 0

    seen = set()
    if os.path.exists(ledger_path):
        with open(ledger_path, encoding="utf-8") as handle:
            for line in handle:
                try:
                    seen.add(int(json.loads(line)["dot"]))
                except (ValueError, KeyError, TypeError):
                    continue

    import duckdb
    con = duckdb.connect()
    rows = con.execute(
        f"""SELECT dot, oos_date IS NOT NULL AS has_order
            FROM read_parquet('{parquet.replace("'", "''")}')
            USING SAMPLE 5000"""
    ).fetchall()
    random.shuffle(rows)
    picked = [(int(dot), bool(has_order)) for dot, has_order in rows if int(dot) not in seen][:remaining]
    if not picked:
        print("qcmobile sample: no new DOTs in this draw")
        return 0

    os.makedirs(export, exist_ok=True)

    def save_state():
        with open(state_path, "w", encoding="utf-8") as handle:
            json.dump(state, handle)

    written = 0
    with open(ledger_path, "a", encoding="utf-8") as ledger:
        for dot, has_order in picked:
            url = ENDPOINT.format(dot=dot, key=key)
            request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "OhMyCarrier/1.0 (+https://ohmycarrier.com/about)"})
            observed = datetime.now(timezone.utc).isoformat()
            # Every attempt counts against the cap, and the count is saved before the
            # next attempt. A crash after a call must not reset the day's count.
            state["calls"] = int(state.get("calls") or 0) + 1
            save_state()
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    payload = json.loads(response.read().decode())
            except urllib.error.HTTPError as exc:
                if exc.code == 429:
                    print("qcmobile sample stopped: HTTP 429")
                    break
                print(f"qcmobile sample DOT {dot}: HTTP {exc.code}")
                time.sleep(PAUSE_SECONDS)
                continue
            except (urllib.error.URLError, TimeoutError, ValueError) as exc:
                # Name the error class only. The message or URL may carry the webKey.
                print(f"qcmobile sample DOT {dot}: transport error {type(exc).__name__}")
                time.sleep(PAUSE_SECONDS)
                continue
            content = payload.get("content")
            carrier = None
            if isinstance(content, dict):
                carrier = content.get("carrier")
            elif isinstance(content, list) and content:
                carrier = content[0].get("carrier")
            official_dot = None if not carrier else carrier.get("dotNumber")
            flag = None if not carrier else carrier.get("allowedToOperate")
            flag = None if flag is None else str(flag).strip().upper()
            identity_ok = official_dot is not None and int(official_dot) == dot
            # Their flag tracked the order in the measured sample: N with an
            # effective order, Y without one. This row records agreement.
            expect = "N" if has_order else "Y"
            record = {
                "dot": dot,
                "observed_at": observed,
                "has_unrescinded_order": has_order,
                "allowed_to_operate": flag if identity_ok else None,
                "identity_ok": identity_ok,
                "match": identity_ok and flag == expect,
            }
            ledger.write(json.dumps(record, separators=(",", ":")) + "\n")
            written += 1
            time.sleep(PAUSE_SECONDS)
    save_state()
    print(f"qcmobile sample: wrote {written} rows, {state['calls']} calls on {today}, cap {DAILY_CAP}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
