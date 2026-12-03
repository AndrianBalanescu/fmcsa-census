#!/usr/bin/env python3
"""
scripts/footer_stats.py — Compact footer pulse artifact generator.

Emits web/public/data/footer_stats.json (~2KB): the national inspection
figures the footer shows, taken from inspection_analytics.json so a page
does not download that file. ALL is the national scope the stats page
opens on. US is one reporting jurisdiction, not the country.

The artifact carries its own generation stamp and is registered in
audit_health.py's VOLATILE_JSONS cadence registry.
"""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANALYTICS_PATH = ROOT / "web" / "public" / "data" / "inspection_analytics.json"
FOOTER_PATH = ROOT / "web" / "public" / "data" / "footer_stats.json"
CHANGE_FEED_PATH = ROOT / "web" / "public" / "data" / "change-feed-meta.json"


def main() -> None:
    if not ANALYTICS_PATH.exists():
        sys.exit(f"❌ {ANALYTICS_PATH} missing — run ingest/carrier_insights.py first")
    analytics = json.loads(ANALYTICS_PATH.read_text(encoding="utf-8"))
    window = analytics.get("window") or {}
    national = (analytics.get("summary_by_scope") or {}).get("ALL") or {}
    if not isinstance(national.get("total"), int) or national["total"] <= 0:
        sys.exit("❌ inspection_analytics.json has no national ALL scope total")
    required = (
        "with_oos", "with_violations", "vehicle_oos", "driver_oos", "hazmat_oos",
        "median_duration_min", "avg_duration_min", "valid_duration_count",
        "fixed_scale_count", "fixed_scale_oos", "roadside_count", "roadside_oos",
        "post_accident_count", "post_accident_oos", "traffic_enf_count", "traffic_enf_oos",
        "size_weight_count", "size_weight_oos", "drug_search_count", "drug_arrests_total",
        "alcohol_sub_count", "hazmat_placard_count", "cargo_tank_count", "median_upload_lag_days",
    )
    bad = [key for key in required if isinstance(national.get(key), bool) or not isinstance(national.get(key), (int, float))]
    if bad:
        sys.exit(f"❌ national ALL scope is missing numeric fields: {', '.join(bad)}")

    change_count = None
    if CHANGE_FEED_PATH.exists():
        feed = json.loads(CHANGE_FEED_PATH.read_text(encoding="utf-8"))
        if isinstance(feed, dict) and feed.get("generated_at"):
            import os
            meta_path = ROOT / "web" / "public" / "data" / "meta.json"
            if meta_path.exists():
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                counts = (meta.get("row_counts") or {}).get("changes")
                if isinstance(counts, int):
                    change_count = counts

    footer = {
        "schema": "footer-stats-v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_artifact": "inspection_analytics.json",
        "inspections": {
            "scope": "ALL",
            "window_start": window.get("min_date"),
            "window_end": window.get("max_date"),
            "source_id": window.get("source_id"),
            **{
                key: national[key]
                for key in (
                    "total", "with_oos", "with_violations",
                    "vehicle_oos", "driver_oos", "hazmat_oos",
                    "median_duration_min", "avg_duration_min", "valid_duration_count",
                    "fixed_scale_count", "fixed_scale_oos", "roadside_count", "roadside_oos",
                    "post_accident_count", "post_accident_oos",
                    "traffic_enf_count", "traffic_enf_oos",
                    "size_weight_count", "size_weight_oos",
                    "drug_search_count", "drug_arrests_total",
                    "alcohol_sub_count", "hazmat_placard_count", "cargo_tank_count",
                    "median_upload_lag_days",
                )
            },
        },
        "changes": {"count": change_count},
        "privacy_note": window.get("privacy_note"),
    }
    FOOTER_PATH.write_text(json.dumps(footer, indent=2) + "\n", encoding="utf-8")
    size = FOOTER_PATH.stat().st_size
    print(f"Exported footer stats to {FOOTER_PATH} ({size:,} bytes)")
    if size > 8192:
        sys.exit(f"❌ footer_stats.json grew to {size} bytes — it must stay ≈2KB")


if __name__ == "__main__":
    main()
