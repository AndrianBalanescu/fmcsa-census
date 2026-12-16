#!/usr/bin/env python3
"""
TransparentDOT — Class-8 Tractor Intelligence (rbkj-cgst)
Aggregates FMCSA SMS Input - Inspection (rbkj-cgst) for Class-8 TRUCK TRACTOR units.
Decodes VIN (49 CFR Part 565) for Make (WMI), Model (VDS), Year (char 10).
Normalizes unit_make variants and calculates Vehicle OOS % and Driver OOS %.
Exports truck_analytics.json for web /stats.
Counts are source rows, not unique vehicles or an exposure-adjusted safety rate.
"""
import argparse
import json
import os
import time
import urllib.error
import urllib.request
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

# --- Configuration ---
WEB_PUBLIC_DATA_DIR = Path("web/public/data/processed")

# VIN WMI mapping for Class-8 Tractors
WMI_MAKE_MAP = {
    '1FU': 'Freightliner', '3AK': 'Freightliner', '1FV': 'Freightliner',
    '1XK': 'Kenworth', '2NK': 'Kenworth', '3WK': 'Kenworth',
    '1XP': 'Peterbilt', '2NP': 'Peterbilt',
    '4V4': 'Volvo', 'YV2': 'Volvo', '4V2': 'Volvo',
    '1HS': 'International', '2HS': 'International', '3HS': 'International',
    '1M1': 'Mack', '1M2': 'Mack',
    '5KJ': 'Western Star', '2WK': 'Western Star', '5KK': 'Western Star',
}

# unit_make normalization map
UNIT_MAKE_NORM_MAP = {
    'FRHT': 'Freightliner', 'FREIGHTLIN': 'Freightliner', 'FREIG': 'Freightliner', 'FRTL': 'Freightliner', 'FRTV': 'Freightliner',
    'KW': 'Kenworth', 'KENWORTH': 'Kenworth', 'KENWORTH M': 'Kenworth',
    'PTRB': 'Peterbilt', 'PETERBILT': 'Peterbilt', 'PETER': 'Peterbilt',
    'VOLVO': 'Volvo', 'VOLV': 'Volvo', 'VOLK': 'Volvo',
    'INTERNATIO': 'International', 'INTL': 'International', 'ITNL': 'International', 'INTE': 'International', 'NAVISTAR': 'International',
    'MACK': 'Mack', 'MCK': 'Mack',
    'WESTERN ST': 'Western Star', 'WSTR': 'Western Star', 'WEST': 'Western Star',
    'FORD': 'Ford', 'DODGE': 'Dodge / Ram', 'RAM': 'Dodge / Ram', 'DODG': 'Dodge / Ram',
}

# VIN VDS partial mapping for common Class-8 Models
MODEL_CATALOG = {
    '3AKJHHD': ('Freightliner', 'Cascadia 126 (DD15 / Gen 2)'),
    '1FUJHHD': ('Freightliner', 'Cascadia 126 (DD15 / Gen 2)'),
    '3AKJGLD': ('Freightliner', 'Cascadia 125 Evolution'),
    '1FUJGLD': ('Freightliner', 'Cascadia 125 Evolution'),
    '3AKJHLD': ('Freightliner', 'Cascadia Daycab / Mid-Roof'),
    '1FUJHLD': ('Freightliner', 'Cascadia Daycab / Mid-Roof'),
    '1FUJA6C': ('Freightliner', 'Columbia / Century Class'),
    '4V4NC9E': ('Volvo', 'VNL 760 / 860 (D13 Engine)'),
    '4V4WC9E': ('Volvo', 'VNL 300 / Daycab Series'),
    '4V4NC9T': ('Volvo', 'VNL Generation 1'),
    '1XKYD49': ('Kenworth', 'T680 Aero High-Roof Sleeper'),
    '1XKYDP9': ('Kenworth', 'T680 NextGen Digital'),
    '1XKYAD9': ('Kenworth', 'W900 Heavy Hauler (Iconic Long Hood)'),
    '1XPBD49': ('Peterbilt', 'Model 579 UltraLoft Sleeper'),
    '1XPBDP9': ('Peterbilt', 'Model 579 NextGen EPIQ'),
    '1XP5DB9': ('Peterbilt', 'Model 579 Daycab Fleet'),
    '1XPXD49': ('Peterbilt', 'Model 389 Extended Hood (Highway Legend)'),
    '3HSDZAP': ('International', 'LT625 Sleeper (A26 / Cummins X15)'),
    '3HSDJAP': ('International', 'ProStar / RH Regional Haul'),
    '1M1AN4G': ('Mack', 'Anthem 70" Stand-Up Sleeper (MP8)'),
}

# VIN Model Year (char 10) mapping
YEAR_MAP = {
    'S': 2025, 'R': 2024, 'P': 2023, 'N': 2022, 'M': 2021, 'L': 2020,
    'K': 2019, 'J': 2018, 'H': 2017, 'G': 2016, 'F': 2015, 'E': 2014,
    'D': 2013, 'C': 2012, 'B': 2011, 'A': 2010, '9': 2009, '8': 2008,
    '7': 2007, '6': 2006, '5': 2005, '4': 2004, '3': 2003, '2': 2002,
    '1': 2001, 'Y': 2000, 'X': 1999, 'V': 1997
}

_RETRYABLE_STATUS = {408, 409, 425, 429, 500, 502, 503, 504}


def fetch_socrata(url: str):
    """GET one analytics JSON body. Transient HTTP and connection failures retry the same URL."""
    last_error = None
    max_retries = 5
    for attempt in range(1, max_retries + 1):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'OhMyCarrier/1.0 (+https://ohmycarrier.com/about)'})
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as error:
            last_error = error
            if error.code not in _RETRYABLE_STATUS or attempt >= max_retries:
                raise
            delay = min(120, 5 * (2 ** (attempt - 1)))
            retry_after = error.headers.get('Retry-After') if error.headers else None
            if retry_after and str(retry_after).strip().isdigit():
                delay = min(300, int(str(retry_after).strip()))
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as error:
            last_error = error
            if attempt >= max_retries:
                raise
            delay = min(120, 5 * (2 ** (attempt - 1)))
        print(
            f'  [analytics] attempt {attempt}/{max_retries} failed '
            f'({type(last_error).__name__}: {str(last_error)[:120]}); retrying in {delay}s',
            flush=True,
        )
        time.sleep(delay)
    raise RuntimeError(
        f'Socrata analytics request exhausted retries: {type(last_error).__name__}: {str(last_error)[:200]}'
    ) from last_error


def _previous_aggregate(target: Path) -> bool:
    """True when the file already on disk is a finished tractor aggregate."""
    if not target.is_file() or target.stat().st_size < 64:
        return False
    try:
        payload = json.loads(target.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return False
    if not isinstance(payload, dict):
        return False
    receipt = payload.get('source_receipt')
    total = payload.get('total_tractor_inspections')
    return isinstance(total, int) and total > 0 and isinstance(receipt, dict) and bool(receipt.get('after'))


def _keep_previous(error: BaseException, target: Path) -> bool:
    """A transport failure leaves the previous file. A bad aggregate still fails the run."""
    if isinstance(error, urllib.error.HTTPError) and error.code not in _RETRYABLE_STATUS:
        return False
    if not isinstance(error, (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ConnectionError, OSError)):
        return False
    return _previous_aggregate(target)

SOURCE_URL = "https://data.transportation.gov/resource/rbkj-cgst.json"
METADATA_URL = "https://data.transportation.gov/api/views/rbkj-cgst.json"
POPULATION = "unit_type_desc='TRUCK TRACTOR'"
VIN_POPULATION = POPULATION + " and length(vin)=17"


def _source_receipt():
    metadata = fetch_socrata(METADATA_URL)
    version = metadata.get('rowsUpdatedAt') or metadata.get('dataUpdatedAt')
    if not version:
        raise RuntimeError('Federal source metadata has no data update timestamp')
    return {'dataset_id': metadata['id'], 'name': metadata.get('name'),
            'rows_updated_at': version,
            'view_last_modified': metadata.get('viewLastModified')}


def _aggregate(dimension=None, population=POPULATION):
    # One population and one query for both numerators and denominator. Never
    # independently truncate OOS groups and then silently fill absent groups as 0.
    # Verified live 2026-12-01: Socrata accepts count(*) FILTER on these text
    # columns; case()/cast conditional sums are rejected.
    select = (dimension + ',' if dimension else '') + (
        "count(*) as total,"
        "count(*) filter (where vehicle_oos_total <> '0') as vehicle_oos,"
        "count(*) filter (where driver_oos_total <> '0') as driver_oos")
    params = {'$select': select, '$where': population, '$limit': '50000'}
    if dimension:
        params['$group'] = dimension.split(' as ')[-1]
        params['$order'] = params['$group']
    url = SOURCE_URL + '?' + urllib.parse.urlencode(params)
    rows = fetch_socrata(url)
    if len(rows) >= 50000:
        raise RuntimeError('Grouped query reached response limit; refusing truncated analytics')
    print(f"Aggregated {dimension or 'total'}: {len(rows)} groups", flush=True)
    return rows, url


def _counts(row):
    total, vehicle, driver = (int(row[key]) for key in ('total', 'vehicle_oos', 'driver_oos'))
    if total <= 0 or not 0 <= vehicle <= total or not 0 <= driver <= total:
        raise RuntimeError(f'Invalid aggregate counts: {row}')
    return total, vehicle, driver


def _rates(total, vehicle, driver):
    return {'total_inspections': total, 'vehicle_oos_failures': vehicle,
            'driver_oos_failures': driver,
            'vehicle_oos_rate': round(vehicle / total * 100, 2),
            'driver_oos_rate': round(driver / total * 100, 2)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, default=WEB_PUBLIC_DATA_DIR,
                        help='Exact directory for truck_analytics.json')
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    target = args.output_dir / 'truck_analytics.json'
    try:
        _export(args, target)
    except Exception as error:
        if _keep_previous(error, target):
            print(
                f'Kept {target}: Socrata request failed ({type(error).__name__}: {str(error)[:160]}). '
                'The file on disk is the previous aggregate; generated_at and source_receipt were not rewritten.',
                flush=True,
            )
            return
        raise


def _export(args, target: Path):
    before = _source_receipt()
    queries = {}
    totals, queries['totals'] = _aggregate()
    total, vehicle, driver = _counts(totals[0])
    makes, queries['makes'] = _aggregate('unit_make')
    models, queries['models'] = _aggregate('substring(vin, 1, 7) as model_code', VIN_POPULATION)
    years, queries['years'] = _aggregate('substring(vin, 10, 1) as char10', VIN_POPULATION)
    states, queries['states'] = _aggregate('report_state')

    # Complete group scans must reconcile with the source-wide population.
    for name, rows in [('makes', makes), ('states', states)]:
        observed = tuple(sum(_counts(row)[i] for row in rows) for i in range(3))
        if observed != (total, vehicle, driver):
            raise RuntimeError(f'{name} groups do not reconcile with totals: {observed}')
    model_counts = tuple(sum(_counts(row)[i] for row in models) for i in range(3))
    year_counts = tuple(sum(_counts(row)[i] for row in years) for i in range(3))
    if model_counts != year_counts:
        raise RuntimeError('Model and year VIN populations do not reconcile')

    brands = {}
    for row in makes:
        raw_make = (row.get('unit_make') or '').strip().upper()
        brand = UNIT_MAKE_NORM_MAP.get(raw_make, 'Other / Specialty' if raw_make else 'Unspecified')
        counts = _counts(row)
        previous = brands.get(brand, (0, 0, 0))
        brands[brand] = tuple(previous[i] + counts[i] for i in range(3))
    make_analytics = [dict(final_make=brand, **_rates(*counts),
                           market_share=round(counts[0] / total * 100, 2))
                      for brand, counts in sorted(brands.items(), key=lambda item: (-item[1][0], item[0]))]

    grouped_models = {}
    for row in models:
        code = row['model_code']
        make, name = MODEL_CATALOG.get(code, ('Specialty', f'Chassis VDS {code}'))
        group = grouped_models.setdefault((make, name), {'counts': [0, 0, 0], 'codes': []})
        for i, count in enumerate(_counts(row)):
            group['counts'][i] += count
        group['codes'].append(code)
    model_analytics = [dict(final_make=make, final_model=name,
                            vds_codes=sorted(group['codes']), **_rates(*group['counts']))
                       for (make, name), group in sorted(grouped_models.items(),
                           key=lambda item: (-item[1]['counts'][0], item[0]))]
    year_analytics = [dict(final_year=YEAR_MAP[row['char10']], year_code=row['char10'],
                           **_rates(*_counts(row)))
                      for row in years if row.get('char10') in YEAR_MAP]
    year_analytics.sort(key=lambda row: row['final_year'], reverse=True)
    state_analytics = {}
    for row in states:
        state = (row.get('report_state') or '').strip()
        count, voos, doos = _counts(row)
        state_analytics[state or 'Unspecified'] = {
            'total': count, 'vehicle_oos': voos, 'driver_oos': doos,
            'vehicle_oos_rate': round(voos / count * 100, 2),
            'driver_oos_rate': round(doos / count * 100, 2)}

    after = _source_receipt()
    if before != after:
        raise RuntimeError(f'Federal source changed during analytics aggregation: {before} -> {after}')
    output = {
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'source_dataset': 'FMCSA SMS Input - Inspection (rbkj-cgst)',
        'source_receipt': {'before': before, 'after': after, 'queries': queries},
        'scope': "All rbkj-cgst rows where unit_type_desc='TRUCK TRACTOR'; not unique trucks, not proof of Class 8 weight",
        'rate_definition': 'Percent of selected source rows with reported OOS count > 0; not a fleet risk or exposure-adjusted rate',
        'dimension_scope': {
            'make_and_state': POPULATION,
            'model_and_year': VIN_POPULATION,
            'vin_population_rows': model_counts[0],
            'model_labels': 'Local partial VIN-prefix catalog, not federal model or engine verification',
            'year_labels': 'Local partial character-10 mapping; VIN year codes repeat every 30 years and do not establish a unique model year',
            'year_mapped_rows': sum(row['total_inspections'] for row in year_analytics)},
        'total_tractor_inspections': total,
        'total_vehicle_oos': vehicle,
        'national_vehicle_oos_rate': round(vehicle / total * 100, 2),
        'total_driver_oos': driver,
        'national_driver_oos_rate': round(driver / total * 100, 2),
        'make_analytics': make_analytics, 'model_analytics': model_analytics,
        'year_analytics': year_analytics, 'state_analytics': state_analytics,
        'vin_decoder_info': {'wmi_map': WMI_MAKE_MAP,
                             'vds_map': {k[3:]: v[1] for k, v in MODEL_CATALOG.items()},
                             'year_map': YEAR_MAP}}
    temporary = target.with_suffix('.json.part')
    try:
        with temporary.open('w', encoding='utf-8') as handle:
            json.dump(output, handle, indent=2, allow_nan=False)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    print(f'Exported {total:,} source rows to {target}', flush=True)


if __name__ == '__main__':
    main()
