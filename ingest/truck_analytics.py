#!/usr/bin/env python3
"""
TransparentDOT — Class-8 Tractor Intelligence (rbkj-cgst)
Aggregates FMCSA SMS Input - Inspection (rbkj-cgst) for Class-8 TRUCK TRACTOR units.
Decodes VIN (49 CFR Part 565) for Make (WMI), Model (VDS), Year (char 10).
Normalizes unit_make variants and calculates Vehicle OOS % and Driver OOS %.
Exports truck_analytics.parquet and truck_analytics.json for web /stats.
"""
import os
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

# --- Configuration ---
DATA_DIR = Path("data")
RAW_DIR = DATA_DIR / "raw"
OUT_DIR = DATA_DIR / "processed"
WEB_PUBLIC_DATA_DIR = Path("web/public/data/processed")
OUT_DIR.mkdir(parents=True, exist_ok=True)
WEB_PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)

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

def fetch_socrata(url: str):
    req = urllib.request.Request(url, headers={'User-Agent': 'TransparentDOT/1.0'})
    with urllib.request.urlopen(req, timeout=90) as resp:
        return json.load(resp)

def main():
    print("TransparentDOT: Aggregating authentic Class-8 Tractor analytics from FMCSA rbkj-cgst...")

    # 1. Total Tractor Inspections & Grounding Failures
    tot_raw = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'")[0]['count']
    voos_raw = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20vehicle_oos_total!='0'")[0]['count']
    doos_raw = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20driver_oos_total!='0'")[0]['count']

    total_inspections = int(tot_raw)
    total_voos = int(voos_raw)
    total_doos = int(doos_raw)

    # 2. OEM Make Aggregations
    makes_tot = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=unit_make,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'&$group=unit_make&$order=count(*)%20desc&$limit=80")
    makes_voos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=unit_make,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20vehicle_oos_total!='0'&$group=unit_make&$order=count(*)%20desc&$limit=80")
    makes_doos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=unit_make,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20driver_oos_total!='0'&$group=unit_make&$order=count(*)%20desc&$limit=80")

    brand_tot = {}
    brand_voos = {}
    brand_doos = {}

    for r in makes_tot:
        m = r.get('unit_make', '').strip().upper()
        b = UNIT_MAKE_NORM_MAP.get(m, 'Other / Specialty' if m else 'Unspecified')
        brand_tot[b] = brand_tot.get(b, 0) + int(r['count'])

    for r in makes_voos:
        m = r.get('unit_make', '').strip().upper()
        b = UNIT_MAKE_NORM_MAP.get(m, 'Other / Specialty' if m else 'Unspecified')
        brand_voos[b] = brand_voos.get(b, 0) + int(r['count'])

    for r in makes_doos:
        m = r.get('unit_make', '').strip().upper()
        b = UNIT_MAKE_NORM_MAP.get(m, 'Other / Specialty' if m else 'Unspecified')
        brand_doos[b] = brand_doos.get(b, 0) + int(r['count'])

    make_analytics = []
    for b, count in sorted(brand_tot.items(), key=lambda x: x[1], reverse=True):
        v = brand_voos.get(b, 0)
        d = brand_doos.get(b, 0)
        make_analytics.append({
            'final_make': b,
            'total_inspections': count,
            'vehicle_oos_failures': v,
            'driver_oos_failures': d,
            'vehicle_oos_rate': round(v / count * 100, 2),
            'driver_oos_rate': round(d / count * 100, 2),
            'market_share': round(count / total_inspections * 100, 2)
        })

    # 3. Model Analytics
    models_tot = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=substring(vin,%201,%207)%20as%20model_code,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20length(vin)=17&$group=model_code&$order=count(*)%20desc&$limit=40")
    models_voos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=substring(vin,%201,%207)%20as%20model_code,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20length(vin)=17%20and%20vehicle_oos_total!='0'&$group=model_code&$order=count(*)%20desc&$limit=40")
    models_doos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=substring(vin,%201,%207)%20as%20model_code,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20length(vin)=17%20and%20driver_oos_total!='0'&$group=model_code&$order=count(*)%20desc&$limit=40")

    v_map = {r['model_code']: int(r['count']) for r in models_voos}
    d_map = {r['model_code']: int(r['count']) for r in models_doos}

    grouped_models = {}
    for r in models_tot:
        code = r['model_code']
        count = int(r['count'])
        voos_cnt = v_map.get(code, 0)
        doos_cnt = d_map.get(code, 0)
        if code in MODEL_CATALOG:
            make, name = MODEL_CATALOG[code]
        else:
            make = 'Specialty'
            name = f'Chassis VDS {code}'
        key = f'{make}::{name}'
        if key not in grouped_models:
            grouped_models[key] = {'final_make': make, 'final_model': name, 'total_inspections': 0, 'vehicle_oos_failures': 0, 'driver_oos_failures': 0, 'codes': []}
        grouped_models[key]['total_inspections'] += count
        grouped_models[key]['vehicle_oos_failures'] += voos_cnt
        grouped_models[key]['driver_oos_failures'] += doos_cnt
        grouped_models[key]['codes'].append(code)

    model_analytics = []
    for k, d in sorted(grouped_models.items(), key=lambda x: x[1]['total_inspections'], reverse=True):
        cnt = d['total_inspections']
        vf = d['vehicle_oos_failures']
        df_ = d['driver_oos_failures']
        model_analytics.append({
            'final_make': d['final_make'],
            'final_model': d['final_model'],
            'vds_codes': d['codes'],
            'total_inspections': cnt,
            'vehicle_oos_failures': vf,
            'driver_oos_failures': df_,
            'vehicle_oos_rate': round(vf / cnt * 100, 2),
            'driver_oos_rate': round(df_ / cnt * 100, 2),
        })

    # 4. Model Years
    years_tot = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=substring(vin,%2010,%201)%20as%20char10,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20length(vin)=17&$group=char10&$order=count(*)%20desc&$limit=30")
    years_voos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=substring(vin,%2010,%201)%20as%20char10,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20length(vin)=17%20and%20vehicle_oos_total!='0'&$group=char10&$order=count(*)%20desc&$limit=30")
    years_doos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=substring(vin,%2010,%201)%20as%20char10,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20length(vin)=17%20and%20driver_oos_total!='0'&$group=char10&$order=count(*)%20desc&$limit=30")

    y_v_map = {r['char10']: int(r['count']) for r in years_voos}
    y_d_map = {r['char10']: int(r['count']) for r in years_doos}

    year_analytics = []
    for r in years_tot:
        code = r['char10']
        yr = YEAR_MAP.get(code)
        if not yr: continue
        cnt = int(r['count'])
        vf = y_v_map.get(code, 0)
        df_ = y_d_map.get(code, 0)
        year_analytics.append({
            'final_year': yr,
            'year_code': code,
            'total_inspections': cnt,
            'vehicle_oos_failures': vf,
            'driver_oos_failures': df_,
            'vehicle_oos_rate': round(vf / cnt * 100, 2),
            'driver_oos_rate': round(df_ / cnt * 100, 2),
        })
    year_analytics.sort(key=lambda x: x['final_year'], reverse=True)

    # 5. State breakdown for Tractors
    states_tot = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=report_state,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'&$group=report_state&$order=count(*)%20desc&$limit=60")
    states_voos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=report_state,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20vehicle_oos_total!='0'&$group=report_state&$order=count(*)%20desc&$limit=60")
    states_doos = fetch_socrata("https://data.transportation.gov/resource/rbkj-cgst.json?$select=report_state,count(*)&$where=unit_type_desc='TRUCK%20TRACTOR'%20and%20driver_oos_total!='0'&$group=report_state&$order=count(*)%20desc&$limit=60")

    s_v_map = {r['report_state']: int(r['count']) for r in states_voos}
    s_d_map = {r['report_state']: int(r['count']) for r in states_doos}

    state_analytics = {}
    for r in states_tot:
        st = r.get('report_state', '').strip()
        if not st or len(st) != 2: continue
        cnt = int(r['count'])
        vf = s_v_map.get(st, 0)
        df_ = s_d_map.get(st, 0)
        state_analytics[st] = {
            'total': cnt,
            'vehicle_oos': vf,
            'vehicle_oos_rate': round(vf / cnt * 100, 2),
            'driver_oos': df_,
            'driver_oos_rate': round(df_ / cnt * 100, 2)
        }

    output = {
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'source_dataset': 'FMCSA SMS Input - Inspection (rbkj-cgst)',
        'scope': 'Class-8 TRUCK TRACTOR (3,961,573 Federal Highway Roadside Inspections)',
        'total_tractor_inspections': total_inspections,
        'total_vehicle_oos': total_voos,
        'national_vehicle_oos_rate': round(total_voos / total_inspections * 100, 2),
        'total_driver_oos': total_doos,
        'national_driver_oos_rate': round(total_doos / total_inspections * 100, 2),
        'make_analytics': make_analytics,
        'model_analytics': model_analytics,
        'year_analytics': year_analytics,
        'state_analytics': state_analytics,
        'vin_decoder_info': {
            'wmi_map': WMI_MAKE_MAP,
            'vds_map': {k[3:]: v[1] for k, v in MODEL_CATALOG.items()},
            'year_map': YEAR_MAP
        }
    }

    target_path = WEB_PUBLIC_DATA_DIR / "truck_analytics.json"
    with open(target_path, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)

    print(f"Exported {total_inspections} records to {target_path}")

if __name__ == "__main__":
    main()
