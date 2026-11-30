#!/usr/bin/env python3
"""
scripts/footer_stats.py — Compact footer pulse artifact generator.

Emits web/public/data/footer_stats.json (~2KB): the handful of numbers the
footer strip needs, extracted from inspection_analytics.json (987KB) so a
page visitor pays ~2KB, not ~1MB, for two pills. Written by the same tool
that produces the analytics artifact; consumed by FooterStatsStrip.vue.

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
    national = (analytics.get("summary_by_scope") or {}).get("US") or {}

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
            "total_12mo": national.get("total"),
            "with_oos": national.get("with_oos"),
            "window_end": window.get("max_date"),
            "source_id": window.get("source_id"),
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
