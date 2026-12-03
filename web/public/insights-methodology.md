# Dataset insight artifact

`ingest/carrier_insights.py` writes `stats/index.json` and one file per jurisdiction, `stats/[SCOPE]-[sha256].json`. `useStats.ts` loads the index, then the scope file named by `file`, `sha256`, and `bytes`. There is no combined `stats.json`.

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
