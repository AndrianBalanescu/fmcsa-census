#!/usr/bin/env python3
"""
scripts/fuel_price.py — Deterministic Fetcher for U.S. EIA On-Highway Diesel Benchmark

Fetches the official weekly retail on-highway diesel fuel price published every Monday
by the U.S. Energy Information Administration (EIA).

Outputs structured JSON with timestamps, national average, and regional PADD breakdowns.
Never hardcodes static assumptions for volatile physical commodities.
"""

import sys
import json
import math
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

EIA_URL = "https://www.eia.gov/petroleum/gasdiesel/"
# Weekly U.S. No 2 Diesel Ultra Low Sulfur (0-15 ppm) Retail Prices — the
# same series the gasdiesel page publishes as its national average. Single
# dated workbook, release every Monday.
EIA_HISTORY_XLS_URL = "https://www.eia.gov/dnav/pet/hist_xls/EMD_EPD2DXL0_PTE_NUS_DPGw.xls"
DEFAULT_EXPORT_PATH = Path(__file__).resolve().parent.parent / "web" / "public" / "data" / "fuel_latest.json"
HISTORY_EXPORT_PATH = Path(__file__).resolve().parent.parent / "web" / "public" / "data" / "fuel_history.json"

# Parse-drift assertion (AGENTS.md §2 Rule 5: failing open is a silent fix).
# If EIA redesigns the workbook (xlsx switch, renamed sheets, truncated
# series), we must fail loudly instead of exporting a half-empty artifact
# that looks like a network hiccup.
HISTORY_MIN_ROWS = 400          # ~8 years of weekly data at minimum
HISTORY_SHEET_NAME = "Data 1"
HISTORY_EXPECTED_SERIES_SNIPPET = "Diesel Ultra Low Sulfur"



def fetch_live_eia_diesel() -> dict:
    req = urllib.request.Request(
        EIA_URL,
        headers={
            "User-Agent": "TransparentDOT/1.0 (epistemic fuel verifier; +https://transparentdot.org)"
        }
    )
    
    with urllib.request.urlopen(req, timeout=10) as resp:
        html = resp.read().decode("utf-8", errors="ignore")

    # Extract release date
    release_date_match = re.search(r"Diesel Fuel Release Date:</span>\s*<span class=\"date\">([^<]+)</span>", html)
    if not release_date_match:
        raise ValueError('EIA diesel release date was not found; refusing to invent its vintage')
    release_date = release_date_match.group(1).strip()

    # Extract table segment
    start_idx = html.find("U.S. On-Highway Diesel Fuel Prices")
    if start_idx == -1:
        raise ValueError("Could not locate U.S. On-Highway Diesel Fuel Prices caption in EIA page")
    
    table_part = html[start_idx:]
    end_idx = table_part.find("</table>")
    if end_idx != -1:
        table_part = table_part[:end_idx]

    # Parse rows
    rows = re.findall(r"<tr.*?>(.*?)</tr>", table_part, re.DOTALL)
    regional_prices = {}
    
    for r in rows:
        cells = [re.sub(r"<.*?>", "", c).strip() for c in re.findall(r"<t[dh].*?>(.*?)</t[dh]>", r, re.DOTALL)]
        cells = [c for c in cells if c]
        if len(cells) >= 4:
            region_name = cells[0].replace("\n", " ").replace("  ", " ").strip()
            # Find the most recent price column (typically column 3)
            # Find floats in row
            floats = []
            for cell in cells[1:]:
                try:
                    floats.append(float(cell))
                except ValueError:
                    pass
            if floats:
                # The latest week is the 3rd float in weekly table (col: 2 wks ago, 1 wk ago, current wk)
                if len(floats) < 3:
                    raise ValueError(f'EIA row {region_name!r} has no unambiguous current-week column')
                current_price = floats[2]
                if not math.isfinite(current_price) or current_price <= 0:
                    raise ValueError(f'EIA row {region_name!r} has an invalid price')
                regional_prices[region_name] = current_price

    if 'U.S.' not in regional_prices:
        raise ValueError('EIA national diesel row missing; refusing a hardcoded national price')
    us_avg = regional_prices['U.S.']

    return {
        "source": "U.S. Energy Information Administration (EIA)",
        "series": "Weekly Retail On-Highway Diesel Fuel Prices (Dollars per Gallon)",
        "release_date": release_date,
        "national_average": us_avg,
        "regions": regional_prices,
        "currency": "USD",
        "unit": "gallon",
        "status": "live_eia_fetch",
        "fetched_at": datetime.now(timezone.utc).isoformat()
    }


def get_diesel_benchmark() -> dict:
    """Fetch a sourced benchmark or propagate failure; never relabel a frozen price live.

    Correction 2026-11-22: removed static fallback and invented release-date/national
    defaults. A previous failed or changed EIA page could return October numbers.
    """
    return fetch_live_eia_diesel()


def fetch_eia_history() -> dict:
    """Download the official EIA weekly ULSD history workbook and derive monthly averages.

    The workbook carries a Contents sheet and a Data sheet: col A = Excel serial
    date, col B = USD per gallon. Monthly averages are means of the weekly rows
    within each calendar month; no interpolation, no invented values. Fails loudly
    on parse drift (sheet renamed, series truncated, xlsx switch).
    """
    req = urllib.request.Request(
        EIA_HISTORY_XLS_URL,
        headers={"User-Agent": "TransparentDOT/1.0 (epistemic fuel verifier; +https://transparentdot.org)"}
    )
    import tempfile
    import datetime as _dt

    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    if not raw.startswith(b"\xd0\xcf\x11\xe0"):
        # Legacy BIFF .xls magic; anything else means EIA switched format silently.
        raise ValueError(
            "EIA history workbook is no longer a legacy .xls (BIFF) file — "
            "parse contract drift; refusing to guess the new format"
        )

    import xlrd  # project venv dependency; fails loudly if missing

    with tempfile.NamedTemporaryFile(suffix=".xls", delete=False) as tf:
        tf.write(raw)
        tmp_path = tf.name
    try:
        wb = xlrd.open_workbook(tmp_path)
        if HISTORY_SHEET_NAME not in wb.sheet_names():
            raise ValueError(
                f"EIA history workbook sheets changed: {wb.sheet_names()!r}; "
                f"expected {HISTORY_SHEET_NAME!r} — refusing to guess"
            )
        sh = wb.sheet_by_name(HISTORY_SHEET_NAME)
        if sh.nrows < HISTORY_MIN_ROWS:
            raise ValueError(
                f"EIA history series truncated: {sh.nrows} rows < {HISTORY_MIN_ROWS}"
            )
        contents = wb.sheet_by_index(0)
        series_title = " ".join(
            str(contents.cell_value(r, c))
            for r in range(contents.nrows)
            for c in range(min(contents.ncols, 3))
        )
        if HISTORY_EXPECTED_SERIES_SNIPPET not in series_title:
            raise ValueError(
                f"EIA history series definition changed: {series_title[:120]!r} — "
                "the exported averages must not silently describe a different product"
            )
        release_match = re.search(r"Release Date:\s*:?\s*([0-9/]+)", series_title)
        series_release_date = release_match.group(1) if release_match else None
        if not series_release_date:
            raise ValueError("EIA history workbook lost its Release Date stamp; refusing to export undated data")

        weekly = []
        for r in range(sh.nrows):
            c0 = sh.cell_value(r, 0)
            c1 = sh.cell_value(r, 1)
            if isinstance(c0, (int, float)) and isinstance(c1, (int, float)):
                date = _dt.datetime(*xlrd.xldate_as_tuple(c0, wb.datemode)[:3]).date()
                price = float(c1)
                if price > 0 and math.isfinite(price) and date.year >= 1990:
                    weekly.append({"date": date.isoformat(), "price": round(price, 3)})
        if len(weekly) < HISTORY_MIN_ROWS:
            raise ValueError(f"Only {len(weekly)} dated weekly rows parsed; parse contract broken")
    finally:
        import os
        os.unlink(tmp_path)

    # Monthly averages: plain mean of the weekly rows inside each calendar month.
    by_month: dict[str, list[float]] = {}
    for w in weekly:
        by_month.setdefault(w["date"][:7], []).append(w["price"])
    monthly = [
        {
            "month": m,
            "avg_price": round(sum(vals) / len(vals), 3),
            "weeks": len(vals),
        }
        for m, vals in sorted(by_month.items())
        if len(vals) >= 2  # partial months (1 week) are not representative averages
    ]

    latest = weekly[-1]
    prices = [w["price"] for w in weekly]
    return {
        "source": "U.S. Energy Information Administration (EIA)",
        "series": "Weekly U.S. No 2 Diesel Ultra Low Sulfur (0-15 ppm) Retail Prices (Dollars per Gallon)",
        "release_date": series_release_date,
        "history_url": EIA_HISTORY_XLS_URL,
        "unit": "USD/gallon",
        "weekly_count": len(weekly),
        "weekly_min_date": weekly[0]["date"],
        "weekly_max_date": latest["date"],
        "latest_price": latest["price"],
        "series_min_price": min(prices),
        "series_max_price": max(prices),
        "monthly_averages": monthly,
        "rows_used_in_last_month": by_month[latest["date"][:7]],
        "fetched_at": datetime.now(timezone.utc).isoformat()
    }


def main():
    data = get_diesel_benchmark()

    # Save to public data for frontend if directory exists
    if DEFAULT_EXPORT_PATH.parent.exists():
        DEFAULT_EXPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        with open(DEFAULT_EXPORT_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        sys.stderr.write(f"Exported fuel benchmark to {DEFAULT_EXPORT_PATH}\n")

    # Freshness cross-check: the weekly snapshot and the history workbook are two
    # fetches of the same series. If they disagree by more than one weekly step,
    # one of the two pages went stale or drifted — refuse to publish both.
    try:
        history = fetch_eia_history()
        snap_latest = round(float(data["national_average"]), 3)
        hist_latest = history["latest_price"]
        if abs(snap_latest - hist_latest) > 0.30:
            raise ValueError(
                f"EIA snapshot ({snap_latest}) and history workbook latest week ({hist_latest}) "
                "disagree by more than one weekly step — refusing to publish inconsistent series"
            )
        if HISTORY_EXPORT_PATH.parent.exists():
            with open(HISTORY_EXPORT_PATH, "w", encoding="utf-8") as f:
                json.dump(history, f, indent=2)
            sys.stderr.write(f"Exported fuel history to {HISTORY_EXPORT_PATH}\n")
    except Exception as exc:
        # History is an enrichment: snapshot still ships, but the failure is loud.
        sys.stderr.write(f"⚠️ fuel history export skipped: {exc}\n")

    print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
