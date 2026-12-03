#!/usr/bin/env python3
"""
scripts/fuel_price.py — Deterministic Fetcher for U.S. EIA On-Highway Diesel Benchmark

Fetches the official weekly retail on-highway diesel fuel price published every Monday
by the U.S. Energy Information Administration (EIA).

Outputs structured JSON with timestamps, national average, and regional PADD breakdowns.
Never hardcodes static assumptions for volatile physical commodities.
"""

import sys
import argparse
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

    # Bind values to explicit observation dates; the release stamp is a
    # publication vintage and may be later than the latest weekly observation.
    rows = re.findall(r"<tr.*?>(.*?)</tr>", table_part, re.DOTALL)
    date_header = next(
        (r for r in rows if re.search(r"<th", r, re.IGNORECASE) and re.search(r"\d{1,2}/\d{1,2}/\d{2,4}", r)),
        None,
    )
    if date_header is None:
        raise ValueError("EIA diesel observation dates were not found")
    date_cells = [re.sub(r"<.*?>", "", c).strip() for c in re.findall(r"<t[hd].*?>(.*?)</t[hd]>", date_header, re.DOTALL)]
    observations = []
    for column, cell in enumerate(date_cells):
        match = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{2,4})", cell)
        if match:
            month, day, year = map(int, match.groups())
            if year < 100:
                year += 2000
            observations.append((datetime(year, month, day).date().isoformat(), column))
    if not observations:
        raise ValueError("EIA diesel observation dates were not parseable")

    observation_date, price_column = max(observations)
    if len({date for date, _ in observations}) != len(observations):
        raise ValueError("EIA diesel observation dates are duplicated")

    regional_prices = {}
    
    for r in rows:
        if not re.search(r"<td", r, re.IGNORECASE):
            continue
        cells = [re.sub(r"<.*?>", "", c).strip() for c in re.findall(r"<td.*?>(.*?)</td>", r, re.DOTALL)]
        if not cells:
            continue
        region_name = cells[0].replace("\n", " ").replace("  ", " ").strip()
        if price_column >= len(cells):
            raise ValueError(f'EIA row {region_name!r} is missing its latest dated price column')
        current_price = float(cells[price_column])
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
        "observation_date": observation_date,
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

    wb = xlrd.open_workbook(file_contents=raw)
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

    weekly.sort(key=lambda row: row["date"])
    if len({row["date"] for row in weekly}) != len(weekly):
        raise ValueError("EIA history workbook contains duplicate weekly dates")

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
        "recent_weeks": weekly[-52:],
        "rows_used_in_last_month": by_month[latest["date"][:7]],
        "fetched_at": datetime.now(timezone.utc).isoformat()
    }


def main():
    parser = argparse.ArgumentParser(description="Fetch and export EIA diesel price data")
    parser.add_argument("--output-dir", type=Path, help="stage both JSON artifacts in this directory")
    args = parser.parse_args()

    data = get_diesel_benchmark()
    history = fetch_eia_history()
    # Publication stamps must agree too, but are not observation dates.
    snap_release = datetime.strptime(data["release_date"], "%B %d, %Y").date()
    history_release = datetime.strptime(history["release_date"], "%m/%d/%Y").date()
    if snap_release != history_release:
        raise ValueError(
            f"EIA publication vintages disagree: snapshot {snap_release}, history {history_release}"
        )
    snap_date = data["observation_date"]
    history_date = history["weekly_max_date"]
    snap_latest = round(float(data["national_average"]), 3)
    hist_latest = round(float(history["latest_price"]), 3)
    if snap_date != history_date or snap_latest != hist_latest:
        raise ValueError(
            f"EIA snapshot latest observation ({snap_date}, {snap_latest}) and "
            f"history workbook latest observation ({history_date}, {hist_latest}) disagree"
        )

    output_dir = args.output_dir
    snapshot_path = output_dir / DEFAULT_EXPORT_PATH.name if output_dir else DEFAULT_EXPORT_PATH
    history_path = output_dir / HISTORY_EXPORT_PATH.name if output_dir else HISTORY_EXPORT_PATH
    snapshot_path.parent.mkdir(parents=True, exist_ok=True)
    history_path.parent.mkdir(parents=True, exist_ok=True)
    with open(snapshot_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    sys.stderr.write(f"Exported fuel benchmark to {snapshot_path}\n")
    with open(history_path, "w", encoding="utf-8") as f:
        json.dump(history, f, indent=2)
    sys.stderr.write(f"Exported fuel history to {history_path}\n")

    print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
