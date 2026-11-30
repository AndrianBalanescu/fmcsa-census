# Dataset insight artifact

`stats/index.json` is generated with the dataset refresh, staged at `/data/stats/index.json` alongside content-addressed jurisdiction files (`/data/stats/[SCOPE]-[sha256].json`). `/stats` loads the index and the selected jurisdiction scope on demand. Transfer savings depend on the artifact and query; no fixed reduction percentage is claimed.

Correction — 2026-11-22: this page previously promised a combined `/data/stats.json` for external consumers. The current producer (`ingest/carrier_insights.py`) documents its removal and the client (`useStats.ts`) loads `data/stats/index.json` plus scope pointers. Use that index rather than assuming a legacy combined artifact exists.

## Semantics

- Carrier rankings use the published snapshot's active USDOT population and rank **reported** values. Fleet, truck, driver and CDL totals are MCS-150 filing values; they are not independently verified size or staffing measures.
- Safety rankings use the rolling 24-month event window. They measure recorded activity/exposure, not fault, safety fitness, or a booking decision.
- **Zero recorded driver / vehicle OOS** means the snapshot has zero recorded driver and vehicle OOS event counts with at least 30 inspections. It is not an inspection pass rate and does not mean zero violations.
- Shared phone, email, and address counts are counts of distinct active USDOT registrations with an exactly normalized published contact value. They do not establish ownership, affiliation, a dispatch relationship, or wrongdoing.
- Inspection trends use distinct `INSPECTION_ID`, report the inspection event state, and are separate from carrier domicile state. `CI_STATUS_CODE` is published as a source status category; it is not displayed as a pass/fail verdict.
- Crash trends use distinct `CRASH_ID`, report event state, and show reported fatalities, injuries, and tow-away flags. The current calendar month may be incomplete and source reporting can lag.

## Querying

- `/stats` displays the Top 10 per category and opens a focused Top 100 dialog without moving the background page.
- Shared-contact/address entries link to exact-key drilldowns when the artifact includes a key.
- Refresh timestamps and methodology are included in the index. Inspect `/data/stats/index.json` and follow the requested jurisdiction's `file`, `sha256` and `bytes` pointer. These indicate artifact provenance/integrity, not mailbox control or a carrier's character.
