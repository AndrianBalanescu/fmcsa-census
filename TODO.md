# Open work

## State read 2026-12-28

The live pointer names `20261228T075339Z-d6c935b7edf6`; the last successful harvest was 2026-12-28T13:50:29Z. The 20:37Z tick failed at `pipeline` with `failure_reason: upstream_unavailable` (Socrata HTTP 503); the published snapshot stays served.

The 2026-12-16 section below is kept as a historical receipt, not current state.

## Published 2026-12-16 (historical)

The first build of the day died in the MC audit before upload. Five USDOTs each have an MC docket equal to the published number and a second census row with an MX or blank prefix. The audit now requires the published number to match an MC or FF docket on that USDOT. The 22:13 UTC rebuild then logged `402,341 changes (filing steps kept; inspection and crash touches roll for 30 days)` and left the unchanged roadside, VIN, history, violation, and authority outputs in place. `truck_analytics.py` then got HTTP 503 from Socrata. The 23:01 UTC `run` found the source stamps unchanged, kept the analytics file already on disk, and uploaded.

`fmcsa-census-harvest.timer` is active. The 23:36 UTC tick logged `changed=false` and exited. An idle tick does not prove the new download.

## Open after the 2026-12-28 production QA run

- A single USDOT search downloads ~465 MB and takes ~24 s on a fresh session (`carriers_details.parquet` 249.6 MB, `inspections_history.parquet` 162.2 MB). Measured in iBrowse QA `job_6623e5fb-1bb`, recorded in `docs/MEASUREMENTS.md`. That is the `d0e00d2` full-buffer read path; the smaller range-read numbers are a different engine configuration. Not a regression in the data — an open cost item for the shared-key slimming and inspection_pulse rollout, which the published generation `20261228T075339Z` does not yet carry (its `meta.json` has no `inspection_pulse` sha).
- Mobile accessibility scan on the results view scored 66 with 24 violations; the 24 px touch-target and safe-area fixes shipped 2026-12-28. Confirmed at 21:56 UTC (`job_14b39c3f-bd5`; that run did not report chunk names — the fresh-shell identity comes from `job_03e0a6f5-155` at 22:03 UTC): 20 touch-target violations remain, 19 of them the weekly diesel `button.fuel-candle` marks (6.1×73) and one `a.obs-desk-src` — the row buttons, expand, SAFER/census links and 22×22 buttons are no longer flagged; viewport score 74. The stats-key viewport overflow was clamped in `d0ab2af`, and the contrast colours darkened (`#047857` 5.48:1, `#586e7c` 5.14:1) — computed, not re-measured. Next: the candles are now non-interactive marks (see CHANGELOG); re-measure.
- `/embed/53467` first load sat on "querying federal records…" for 45 s; a direct reload rendered the snapshot (`job_f9b2ab0d-9a2`, F3). `carriers_details.parquet` GET 54.9 s in that session. Not root-caused.
- Confirmed on the fresh `8a5d5c8` build at 22:03 UTC (`job_03e0a6f5-155`, chunk names in the log): 2 touch-target violations remain — `a` 41.3×18.2 (footer Status) and `button.net` 65.2×18.2 (network meter), both given 24 px in `014fcae`. The 19 diesel candles are gone as violations. Overflow measured at 22:03 UTC: `div.stats-key-host` 627 px and `button.desk-dex.desk-label-switch` 398 px at 390 px — row wrap + inset 0 on ≤720 px shipped (`014fcae`). **The 22:11 UTC post-deploy run (`job_f250ff4a-bd1`) could not verify it**: its DOM probe returned empty stylesheet/overflow arrays and zero bytes, and its viewport inspector emitted no touch_target_too_small_aa results; the only measured items were 454.7 MB/159 req, slow parquet GETs, safe-area flags (`#tdot-mobile-drawer`, `div.tdot-road--top`, `div.search-stack` — still flagged after `014fcae` added insets), and 2 unlabeled `a` spacing overlaps. So overflow, wrap, and the 24 px footer targets are **not browser-confirmed after deploy**. Compact pulse candles (`div.candle.has-oos`, 2.1×28, 20 flagged on `8a5d5c8` in `job_1e08d76a-3ac`) are now non-focusable image marks with a hidden per-slice list (`5c54740`); remeasure after deploy.
- `/testpulse?dot=53467` shows the "temporarily unavailable" line while the page renders the full history. Root cause: `/testpulse` sets `layout: false` but `app.vue` still wraps every non-embed route in `AppShell`, whose footer renders `<HarvestStatus compact />` — the line is the global harvest heartbeat (`data/harvest-status.json`, live value at 22:01 UTC: `outcome: failed`, `failure_reason: upstream_unavailable`), not a page error. Copy now says the published snapshot is unaffected (`89e90c3`); the page still reads the complete snapshot.
- The toolbar `More` summary on a 390 px touch session was reported to navigate to `/` and drop `?q=` (earlier a11y run); not root-caused or re-tested. The settled 22:29 run did not tap More.

## Watch next

- When inspections or crashes `rowsUpdatedAt` moves, the log must show `change_date >=` and `merged N rows`. Census, orders, insurance, authority, roadside, and violations stay whole-file downloads. A row that leaves the federal extract stays until a full download. This path has not run yet.
- On the VM, `python scripts/incremental_diff.py --old /opt/fmcsa-census/data/hold/inspections-20261211.csv --new /opt/fmcsa-census/data/raw/inspections.csv --kind inspections`. Keep the hold file. The previous crashes body was overwritten, so crashes have no pair to diff.
- A later ledger rebuild should not drop a filing step because it aged past 30 days. Inspection and crash touch-rows still drop after 30 days. Months the old filter already dropped are not reconstructed.
- `truck_analytics.py` retries a transient Socrata failure and, if a finished `truck_analytics.json` is already on disk, leaves that file and exits 0. A missing file still stops the run. This keep-path has not been seen in a harvest log yet.
- R2 still server-side copies an unchanged object into the new generation prefix. Point the receipt at the previous key only after `verify_public` and the browser can read that key. Until then a missing object under the new prefix is a 404.
- The carrier row shows the latest 10 filing steps; `SemanticCarrierRow.vue` now renders `latest {{ filingSteps.length }}` from the committed tree (the old "uncommitted on the Mac" note is stale). The national feed opens on 24 hours and can query 90 days and 6 months.
- Recheck DOT 4217905 after every `p2mt-9ige` `rowsUpdatedAt` change until SODA and QCMobile agree. The watch recipe is below.

## Watch: DOT 4217905 bulk OOS vs QCMobile

Keep this USDOT until the bulk file and the live API name the same order. The snapshot follows `p2mt-9ige`. QCMobile can show a newer `oosDate` while SODA still has only the rescinded row. That lag is the measurement. Do not treat OOS `STATUS` as the order status. Selection uses `RESCIND_DATE`.

Named case: USDOT `4217905`, legal name `TPI TRANSPORT`.

First recorded live sighting: harvest audit 2026-12-22T11:29:14Z logged `FN [rescinded_hidden] DOT 4217905: we show NO order but API oosDate=2026-12-22`. The 11:29 UTC harvest then failed. The 11:35 UTC harvest downloaded OOS after SODA `rowsUpdatedAt` 2026-12-22T11:33:51Z, sampled FN=0, and published. That later sample did not prove this DOT was rechecked.

Receipts read 2026-12-22T22:12Z:

| Surface | What it showed |
|---|---|
| SODA `p2mt-9ige` `rowsUpdatedAt` | `1797939231` = 2026-12-22T11:33:51Z |
| SODA rows for DOT 4217905 | 1 row: `oos_date=2025-07-11`, `status=ACTIVE`, `rescind_date=2025-09-17`, reason `New Entrant Revoked - Refusal of Audit/No Contact` |
| SODA `oos_date=2026-12-22` | 0 rows. `max(oos_date)=2026-12-21`. 129 rows dated 2026-12-21. 408,208 rows total |
| VM `data/raw/oos_orders.csv` | mtime 2026-12-22T11:35:56Z. Same 4217905 row. Same 0 / 129 / 408,208 counts |
| VM `carriers_details.parquet` | `oos_date` NULL, `oos_reason` NULL, `oos_rescinded_date=2025-09-17`, `allowed_to_operate` NULL |
| Published generation | `20261222T180846Z-9c457c6b4842`, `generated_at` 2026-12-22T18:06:34Z, OOS source stamp still `1797939231` |
| QCMobile `carriers/4217905` | HTTP 200. `oosDate=2026-12-22`, `allowedToOperate=N`, `statusCode=A` |

The producer hid the order because the only bulk row is rescinded. QCMobile still reports an order dated 2026-12-22. Bulk and live disagree.

On each later check, write the UTC time and these four answers:

1. SODA `https://data.transportation.gov/api/views/p2mt-9ige.json` `rowsUpdatedAt`.
2. SODA `https://data.transportation.gov/resource/p2mt-9ige.json?dot_number=4217905` every row: `oos_date`, `status`, `rescind_date`.
3. SODA count of `oos_date` equal to the QCMobile `oosDate`, and `max(oos_date)`.
4. QCMobile `oosDate` and `allowedToOperate` for DOT 4217905. The publisher key stays in `/etc/fmcsa-census.env`. Do not put the key in this file.

The time proof is the first UTC time when SODA contains an unrescinded row for DOT 4217905 whose `oos_date` equals the live `oosDate`, plus the harvest download time and the published generation that first shows that `oos_date`. Lag is that SODA time minus 2026-12-22T11:29:14Z, the first recorded QCMobile sighting. If SODA later adds a different order date, record that date. If QCMobile later returns a blank `oosDate` while SODA still has only the 2025 rescinded row, record that too.

A 250-DOT stratified sample with FN=0 does not close this watch. Close it only when this DOT has matching receipts on SODA, the VM CSV, the published profile, and QCMobile.

`safety.parquet` and `changes.parquet` are still rewritten on every rebuild. Inspection history and shippers are rewritten only when the inspections CSV changes, and that rewrite still scans the whole file. Leave the search files one row per USDOT. Do not fold the fact tables into them. Do not send a row patch to R2.

## Profile history in the browser

`profile_history.parquet` is written on the publisher VM (46 KB, 11,510 steps, after the 2026-12-03 rebuild). It is not in the browser file list. The carrier row reads filing steps from `changes.parquet`.

The ledger now compares the same company identity and contact columns, plus the remaining census company filing columns. A column that is new on the next snapshot is a baseline for that field. The published ledger does not contain those rows until that harvest finishes.

When the file is published, a number field shows the net and the step count. A text field shows a count that opens the existing Changes view for that DOT and field.

## QCMobile sample on the publisher

`scripts/qcmobile_sample.py` starts after a harvest, in its own job, only when a publisher QCMobile key is set. The key belongs in `/etc/fmcsa-census.env`, not in the site. On 2026-12-21 that file had no `FMCSA_WEBKEY`, so the live check was skipped and no ledger row was written. The public pages do not describe this sample.

## Query service

`scripts/query_api.py` is a separate process. The static site does not start it. A deployment has to choose a host, a data directory, and who may call it.

## GitHub ingest

The Actions ingest workflow stays manual. The VM timer is the publisher; do not enable a schedule while the VM owns publication.

The `data-latest` release is incomplete (14 assets, written 2026-11-30) and is the only documented recovery path if the VM is lost. The workflow lists and the fallback check were aligned on 2026-12-12, but nothing heals until one manual `ingest.yml` run succeeds. Pages no longer reads the release: an input-free dispatch resolves the constant R2 pointer `data/generation.json`.

## R2 retention

Generations are never deleted. The bucket held 29.56 GB across 48 generations on 2026-12-12 and grows with every publication. Decide a retention window before it becomes a cost.

## Old R2 prefix

`data.ohmycarrier.com/data/` still serves the 2026-10-28 `meta.json`. The site selector points at `generations/`. The old objects are still on R2.

## Parked: mail DNS notice

Experimental. Not scheduled. Private SPF/DMARC scan of company domains from filed emails, then one notice to the filed mailbox with the DNS readout and the fix. Validate scope, consumer-host skip list, shared mailboxes, bounce/opt-out, and false positives before any build. No public weak-domain list.

## Open follow-ups (2026-12-24)

- Fonts: the desk renders the system UI stack because `Inter` was declared but never loaded. Count cells in the compact score block now use `tabular-nums`. A different typeface (self-hosted Inter, Source Sans, IBM Plex) is still a user choice and needs a screenshot diff.
- Lab pages: `ScoreRanks.vue` shares `useCarrierScore`; `ScoreBoards.vue` keeps its own line copy on purpose as the lab's divergent experiment. Both stay `lab` in `docs/FEATURES.md`; retire them only if the lab is dropped.
- Generation change: `useDatasetSync` reloads the page when `meta.json` reports a new `dataset_version`, so every USDOT-keyed cache (`runLengthCache`, `runPlaceCache`, `cellMemo`, `useVinSeen`) starts from the new generation. Clearing caches without re-issuing the requests would leave mounted rows stuck on the loading state; a reload avoids that. A generation-pinned data base never changes the value.
- Exact half-boundary rounding (`x.x5`) differs between DuckDB builds (2.0.0 vs CI 1.4) on binary doubles; the parity vectors stay off exact halves. If a displayed gap lands on one, verify against the harvest artifact before trusting the last digit.
- Client↔ingest parity: `scripts/parity_vectors.py` + `web/scripts/parity-check.ts` run in `.github/workflows/parity.yml` for the file-points arithmetic. The category-gap constants (`FILE_POINTS_FLOOR`, `filingUnconfirmed`) are not yet in the vector set.
- `verify()` in the two scripts is renamed to `verify_local_manifest` (offline, manifest on disk) and `verify_live_publication` (network, site + R2 pointer) so a reader cannot confuse the contracts.

- 22:32 `/embed/53467` at 390×844 resolved on one clean load: card renders, both loading lines were observed, no horizontal overflow; navigation-start timings and before/after panel order remain unverified. First load was 265.9 MB (carriers_details.parquet 249.6 MB, 13,226 ms GET).