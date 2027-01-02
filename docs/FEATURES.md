# Features

This is the register of what the site offers. Add a row when a visitor-facing feature ships, changes status, or is retired. Field rules stay in [DATA-SEMANTICS.md](DATA-SEMANTICS.md). Source files stay in [DATASETS.md](DATASETS.md). Day-by-day edits stay in [CHANGELOG.md](../CHANGELOG.md).

Status:

- **live** — on the public menu or the opened record
- **experimental** — shipped, labeled experimental in the UI
- **lab** — reachable by URL, `noindex`, not on the menu
- **planned** — discussed or written down, not in the harvest or the UI
- **retired** — removed from the menu and the page; the old URL redirects

A row names the surface, the artifact, and the status. It does not invent a count.

## Search engine

The search runs in DuckDB-WASM in the visitor's browser, over the published Parquet files. A search range-reads those files. It does not download the whole publication first. Settings can store six files in this browser's OPFS; later searches on that browser read the stored copy when the SHA-256 and byte size match `meta.json`.

On generation `20261222T180846Z-9c457c6b4842`, measured 2026-12-22 from that generation's `meta.json` `bytes`: 19 hashed files, 898,893,763 bytes together. The six OPFS search files (`carriers_details`, `safety`, `changes`, `inspections_history`, `carrier_shippers`, `broker_bonds`) are 366,491,893 bytes. `vin_plate_index` is a separate 33,272,899-byte file, read when the query is a VIN or plate. These are published Parquet sizes, not the raw FMCSA CSVs.

| Feature | Status | Where | Artifact |
|---|---|---|---|
| DuckDB-WASM search in the browser | live | `/` | published Parquet, HTTP range or OPFS |
| All-fields search: email, USDOT, MC, name, DBA, officer, phone, street, city | live | `/` | `carriers_details.parquet`. The `zip` column is not in this scan. |
| Bare ZIP in the search box | planned | `/` | Not shipped. A 5-digit ZIP is read as a USDOT/MC number. On generation `20261222T180846Z-9c457c6b4842`, ZIP `68138` is on 177 profile rows; the same digits are MC `68138`, SCIFFER LLC. |
| ZIP or city filter chip | planned | `/` | Catalog lines for city, ZIP, and country are commented out. SQL for `zip.prefix` and `city.contains` still exists if the URL carries those params. |
| Field lock: name, USDOT, MC, officer, phone, email | live | `/` | same profile |
| Multi-word search: every word must match somewhere on the filing | live | `/` | name, DBA, officer, street, city, email, mailing street/city |
| Address-line search when the query looks like a street plus ZIP (US suffix optional for US filings; typed 5-digit ZIP matches filed ZIP+4) | live | `/` | filed `street`, `city`, `st`, `zip`, `country` |
| Exact USDOT or MC, then prefix | live | `/` | profile `dot` / `mc` |
| 10-character report number | live | `/`, All fields | `inspections_history.report_no`, then `roadside_units.report_number` |
| 8-digit MCMIS inspection id | live | `/`, All fields | `inspections_history.inspection_id` |
| VIN (17 characters) or plate | experimental | `/` | `vin_plate_index.parquet` |
| Scoped field miss widens to All fields; filters stay | live | `/` | same query |
| Search runs on Enter or the Search button, not as you type | live | `/` | typing edits the box only; a stray key does not replace results or the URL until submit |
| Privacy & browser storage page | live | `/privacy`, footer | what stays in this browser, what the page address discloses, how to clear it; no advertising tracking claim taken beyond the source inventory |
| Report & corrections route | live | `/report`, footer | splits app errors, federal-source disputes (DataQs), and private concerns; names `hi@ohmycarrier.com`; delivery is an operational check, not proved by the link |
| Export snapshot receipt | live | `/` CSV, copied JSON | dataset generation, snapshot time, export time, source label; NULL stays blank; cell-formula guard |
| Shared tab-lifetime search meters and live loading widget | live | main search `CensusWindshield` loading component and global footer below Heap/CPU/Net | counts completed main searches (server and browser both counted, with the split shown), first search, last duration, average, summed elapsed time, and average setup/files/query phase split for browser searches; both surfaces share the same in-memory meters. Loading and download text names the friendly dataset (for example "carrier records"), not the raw Parquet filename; while the shared server is being asked the widget says "Asking the shared server…" and shows no file progress. Reload resets them; route navigation preserves them. No storage or network telemetry. |
| Delayed offline-download offer during main search | retired | removed from `/` | The nine-second offer is removed entirely; Settings downloads remain available. |
| Inactive registration lookup for an exact DOT or MC | live | `/`, Settings toggle | `inactive_census.parquet` |
| Paste two or more USDOTs in the search box, max 100 | live | `/` | `?dots=` |
| Bulk paste of USDOT or MC numbers, max 100 | live | bulk modal | `batchLookupCarriers` |
| Recent search history | live | `/` | this browser |
| Desk examples (officer, VIN, plate, report, inspection id) | live | `/` | typed into All fields |
| JSON view `?format=json` and copy JSON | live | `/` | current result rows |

## Filters and sort

A chip is one predicate. `0`, `N`, `Y`, `X`, and a blank stay distinct. The page writes the same predicates into the URL (`f=1` plus dotted operators). City, ZIP, and country chips exist in comments in `useCarrierFilters.ts` and are not on the desk. Typing a city name in All fields still matches the `city` column. Typing a bare ZIP does not match the `zip` column.

| Feature | Status | Where | Artifact |
|---|---|---|---|
| Filter composer, 48 chips | live | `/` | `FILTER_CATALOG` in `useCarrierFilters.ts` |
| Place: census state, several codes on one chip | live | `/` | `st` |
| Fleet ranges: power units, trucks, buses, drivers, CDL, intrastate drivers, reported miles and mileage year | live | `/` | MCS-150 columns |
| Operation A/B/C/blank; company type `carship` letters | live | `/` | census |
| Authority letters, any active authority, five commodity checks | live | `/` | authority columns |
| Insurance on file, BIPD required amount, insurance filing count | live | `/` | profile |
| Hazmat, general freight, safety rating, registration A/P, MCS-150 outdated, OOS order date, census add date, MCS-150 date, organization text | live | `/` | census |
| Vehicles seen: make, model, trailer body (dry van, flatbed, tank, and the rest of the NHTSA trailer body classes), model year span, trailer length span (feet) | live | `/` | `carrier_vehicles.parquet`, from the roadside VINs and the NHTSA vPIC decode |
| 24-month minima: inspections, driver inspections, vehicle inspections, crashes, violations | live | `/` | `safety.parquet`, joined only when a 24-month chip or safety sort is on |
| Last inspection / last crash: within, older, none | live | `/` | `safety.parquet` |
| Shared phone, email, address minima | live | `/` | contact counts on the profile |
| Snapshot presets from `/stats` coverage counts (`?preset=`) | live | `/` | `useSnapshotPresets.ts` |
| Board-step search from a tied `/stats` rank | live | `/` | `avg` / `gap` / `run` query |
| Sort: relevance, name, USDOT, MC, fleet, drivers, CDL, add date, MCS-150, inspections, crashes, file points, last inspection | live | `/` | SQL over the whole match |
| Filter-only browse with an empty search box | live | `/` | predicates without a text query |

## Lists, bookmarks, export

| Feature | Status | Where | Artifact |
|---|---|---|---|
| Watchlist and named lists, star a USDOT onto a list | live | `/` | `localStorage` `omc_lists` |
| Up to 100 lists, 10,000 USDOTs per list | live | `/` | `useCarrierLists.ts` |
| Backup JSON / import JSON for lists | live | `/` | this browser |
| Copy a list as a `?dots=` link, max 100 | live | `/` | URL |
| List and cards | live | `/` | same search result |
| Page size 50, load more | live | `/` | current query |
| Open tab follows a new published snapshot | live | `/` | `meta.json` `dataset_version` change reloads the page so USDOT-keyed caches start from the new generation. |
| CSV export of loaded rows, or of the match up to 50,000 | live | `/` | current query |
| Published hash lists (`#fill_changes`, size boards, shared contacts, …) | live | `/` | `usePublishedLists.ts` |
| `/embed/[dot]` | live | embed URL | same opened record |

## Carrier row and opened record

| Feature | Status | Where | Artifact |
|---|---|---|---|
| Fleet type summary | live when a verified summary is available | `/` opened record | The summary ships with the opened record's own response, so makes, models, vintage and the unit types appear without a control; a record opened with no verified server answer says so and offers the explicit historical-equipment read instead of scanning a national file on its own. The card prints one unit-type line when the recorded types and the NHTSA body decode read the same, and two named lines when they differ; NHTSA vehicle type stays in the Equipment drawer. Counts are distinct 17-character VINs, with the unit-slot sighting count shown beside them only when it differs; the make bars and models list use the same pair. The full roadside drilldown computes the same three lists, so an undecoded VIN with a readable NHTSA vehicle type or body class (make blank) still contributes its type, and only genuinely blank fields stay unavailable. Full roadside equipment remains a separate drilldown: "Equipment details" opens full fleet unit cards. |
| Filing: name, DBA, address, phone, email, officers | live | list row, opened record | `carriers_details.parquet` |
| Authority letters and commodity checks | live | opened record, filing sheet | `carriers_details.parquet` |
| Insurance filings and broker bonds | live | opened record | `insurance_filings.parquet`, `broker_bonds.parquet` |
| Authority history, newest 40 | live | opened record | `authority_history.parquet` |
| OOS badge from unrescinded order | live | list row, opened record | `oos_date` on the profile |
| Safety rating, blank = Unrated | live | list row, opened record | census |
| 24-month inspections, crashes, violations, OOS | live | list row | `safety.parquet` |
| Compact inspection subline: violation count and OOS count | live | list row | `driver_viol_total` / `vehicle_viol_total`; OOS is inspection count |
| Seven category-gap chips versus the pool | live | list row, opened record | the shared query server's `/api/carrier-signals` batch when configured, otherwise `carrier_signals.parquet` / `category_pool.json`. One chip component draws both sizes. The list row keeps the seven chips on one compact row and prints the count and the signed gap. The opened record prints those same counts on the larger labeled chips, with the category name on its own left-aligned line so the full name stays visible. A tap on a count or a chip opens the receipt sheet for that figure. An Info button on the list header and on the row opens the same sheet. A Labels switch in the list header replaces the seven icons with short category names and keeps the count and gap visible. Expand sits in the middle of the list-row footer, with an arrow on its left. |
| Gap blank when a required rate is missing | live | list row, opened record | 5 or more inspections with no recorded OOS rate leaves the gap blank, matching `ingest/build_desk_signals.py`. |
| AVG / file points and pool place | live | list row | the shared query server's `/api/carrier-signals` batch when configured, otherwise `carrier_signals.parquet` |
| Inspection pulse and last inspection / crash | live | list row, opened record | `inspection_pulse.parquet` for list rows (or the shared query server's `/api/pulse` and `/api/run-lengths` batches when configured), `inspections_history.parquet` for the record. The record's own pulse chart now mounts whenever the record is open — including a record opened automatically with no second click — and reads its daily counts from the `/api/pulse` server batch. |
| Clean / violation / vehicle-clear / driver-clear runs | live | pulse, opened record | history file. The run counts come from the same server batch; the run's place rank comes from the `runPlaces` block of `/api/carrier-signals` when the shared query server answers the selected publication, and `carrier_signals.parquet` is scanned locally only when that answer is unavailable. An absent rank prints no rank. |
| Pulse views: thick candles (opens by URL), big month squares with per-day metric filters, calendar squares, numbered dots, year by month | lab | `/testpulse` | `inspections_history.parquet` |
| Opened card scrolls as one page in a fullscreen modal | live | opened record | The name, counts, pulse, and docket share one scroll inside a fullscreen modal with a pinned top bar and `X` close button. The identity row is not pinned while the lower half moves. Escape closes the topmost open layer first — the counts receipt, the marks panel, a filing or shipper panel, the bulk or history panel, the side list — and the record behind it stays open. |
| Progressive record details for a single automatic match | live | opened record | The first docket page, its citation lines, its roadside units and the fleet summary start when the record opens. The heavier secondary reads (shippers, filing diffs, SMS categories, clean streak, report states) are still requested by the visitor, and a manually opened record requests those without the extra step. |
| Inspection docket: MCMIS lines, filters, search | live | opened record | The newest 25 history rows start when the record opens. The shared query server's `/api/carrier-detail` serves that page, its citation lines for exactly those rows, and `pageEquipment` — the roadside units written on those same reports — when configured and when the response matches the selected publication; otherwise the browser uses `inspections_history.parquet` and keeps its explicit unit control. A later page, a filtered window or a docket search is a different read and uses `inspections_history.parquet` and `inspection_violations.parquet`. |
| Docket weigh-station detail | live | opened record, inspection row place | `inspection_analytics.json` `station_lookup`. A scale stop whose report state and location match a published station shows the station code, the station's recorded scale-inspection count, its out-of-service rate, median duration, and the most-inspected company there by name. A scale stop whose location was recorded as the state alone says so instead of showing a bare state as a station. A named scale location with no lookup entry, a road stop, and a generation published before this file show no detail. |
| Roadside units, VIN, make, trailers seen | live | opened record | First page: `pageEquipment` on the record's own response. Elsewhere: `roadside_units.parquet`, `trailer_seen.parquet`, behind the docket's explicit control. |
| Shared VIN on another USDOT | live | opened record | `vin_plate_index.parquet`; other-USDOT names from `/api/carrier-names?dots=` when the shared query server answers the selected publication |
| Shipper text on inspections | live | opened record | `carrier_shippers.parquet`, or the USDOT's rows from `/api/carrier-detail?shippers=1` when the shared query server answers the selected publication |
| Shared phone, email, address | live | chips, lists | contact keys on the profile |
| Filing DIFF marks and latest 10 filing steps | live | opened record | `changes.parquet`. The latest 10 print as one full-width strip of small chips between the card regions and the seven category gaps, so the regions keep equal heights: field, old value, new value, and signed fleet-count delta. The observed date is in each line's tooltip. The opened record's strip is served by `/api/carrier-detail?changes=1` for that USDOT — the nine filing categories, newest first, with the legal name — and `changes.parquet` is read locally only for a window, a category filter, an offset, a limit above 500, a generation without the file, or a server that does not answer. |
| QCMobile compare with the visitor's own web key | live | opened record, Settings | live FMCSA, not the snapshot |
| SMS groups modal and most-cited SMS section | experimental | opened record | `violations.parquet` (`8mt8-2mdr`). The most-cited section line comes from the record's own `/api/carrier-detail` response when the shared query server is configured, so an opened record does not download that file for one line. |

## National pages

| Feature | Status | Where | Artifact |
|---|---|---|---|
| `/stats` census and roadside coverage boards | live | `/stats` | `snapshot_stats.json`. Clamped to 350px of content by default; the "Show all counts" arrow expands both boards and "Collapse counts" clamps them again. |
| `/stats` tabs as sidebar sub-items | live | sidebar under Analytics & Stats, and the mobile drawer | `AppShell.vue`. Charts, Weigh stations, Tractors, Leaderboards, and Recent link to `/stats?tab=`; the ?tab= value selects the same tab the in-page control selects, so a deep link to Tractors opens Tractors. The parent marks active only when no tab sub-item is. |
| `/stats` Charts | live | `/stats?tab=charts`, menu sub-item | compiled stats, fuel, safety |
| `/stats` Highway / weigh stations | live | `/stats?tab=observatory`, menu sub-item | inspection analytics. The Top inspected carrier cell prints the company name only, without DOT or MC chips; the count of that carrier's inspections at the station stays on the row. |
| `/stats` tractors, trailers, VIN decoder, and undecoded VINs | live | `/stats?tab=tractors`, menu sub-item | `truck_analytics.json`, `vin_decode.parquet`, `vin_undecoded.json`, roadside. Make, model, year, engine, and trailer body come from NHTSA vPIC. Each board is paged (10/25/50/100 rows) with a count line, search over every shown field, and column sorting; on a phone each row becomes a compact card with the same search, a sort field and direction button, and the same page controls. |
| `/stats` Top 100 boards | live | `/stats?tab=leaderboards`, menu sub-item | compiled insights, `snapshot_stats.json`. One board modal for every Top 100 list, with Full Search in Main. |
| `/stats` filing-change feed, opens on 24 hours | live | `/stats?tab=changes` under Recent, menu sub-item Recent | `changes.parquet` |
| `/stats` company OOS orders and rescinds, 2 or 7 UTC days | live | `/stats?tab=oos` under Recent | `oos_recent.json` from `p2mt-9ige`. Inspection OOS rates stay on Charts. |
| `/stats` company OOS rescind share and days to rescind | live | `/stats?tab=oos` under Recent | `oos_recent.json` `rescind_pace`. Horizons count only orders old enough to observe. |
| `/violations` SMS code census | experimental | `/violations`, off the main menu; docket and Status still link | `violation_codes.json`, `violation_code_tops.json` |
| `/status` sources, hashes, download | live | `/status` | `meta.json` |
| `/status` harvest heartbeat and source freshness (plain-language status; raw codes in details) | live | `/status` | `data/harvest-status.json`, `meta.json` |
| `/settings` OPFS copies, QC key, desk defaults | live | `/settings` | this browser |
| Footer diesel, pooled OOS, 2010 literals | live | footer | fuel JSON, `footer_stats.json` |
| Footer harvest freshness line | live | footer | `data/harvest-status.json`, `meta.json` |
| Load-budget sheet | live | footer | Resource Timing + `meta.json` sizes |

## Desk pages

| Feature | Status | Where | Artifact |
|---|---|---|---|
| About | retired 2026-12-23 | `/about` redirects to `/faq` | — |
| FAQ, search and groups: this site, the record | live | `/faq` | `commonFaq.ts` |
| Practice, five checks | retired 2026-12-23 | `/practice` redirects to `/faq` | — |
| License | live | `/license` | AGPL |
| `/verify` email / DNS / QCMobile checks | retired 2026-12-23 | `/verify` redirects to `/settings` | visitor key stays on Settings |
| `/sources` | live | redirects to `/status` | — |
| 404 and error recovery screen | live | unknown routes and page errors | `web/app/error.vue`, links to `/` and `/status` |

## Harvest and query, not a page

| Feature | Status | Where | Artifact |
|---|---|---|---|
| Snapshot harvest and publication | live | VM timer | [OPERATIONS.md](OPERATIONS.md) |
| Filing-change ledger, no age cap | live | harvest | `changes.parquet` |
| Inspection and crash touch rows, 30 days, no old value | live | harvest | `changes.parquet` |
| GET JSON query service | live | `scripts/query_api.py`, not the static site | published Parquet dir |
| Server-first carrier search | enhancement | `GET /api/search` on `scripts/query_api.py`; the desk asks it first when `NUXT_PUBLIC_SERVER_SEARCH_URL` is set, requires the server's pinned publication identity to match the page's selected generation and receipt, and falls back to DuckDB-WASM | receipt-verified pinned Parquet dir |
| Shared server load indicator and fallback | live | `GET /api/load`; a small state dot in the search input carries ready / busy / at capacity in its tooltip, and a server or laptop icon names the engine that answered | `scripts/query_api.py` |

## Lab

| Feature | Status | Where |
|---|---|---|
| Score lab | lab | `/testscore` |
| Chart lab | lab | `/teststats` |
| Pulse lab | lab | `/testpulse` |

## Planned, not shipped

| Feature | Status | Notes |
|---|---|---|
| MCMIS citation number and defect verification on the docket | planned | Published on `876r-jsdb`. Harvest currently drops both columns. `DEFECT_VERIFICATION_ID` is repair/OOS handling, not a court result. |
| Inspections and Citations (`qbt8-7vic`) | planned | Public citation result: Not Guilty/Dismissed, conviction, different charge. Not in the harvest. |
| Inspection content-change ledger with old and new citation set | planned | Current inspection rows in `changes.parquet` have no old value. A real diff needs our own harvest snapshots. ID republish is not a content change. |
| `/stats` boards for published citation results | planned | Dismissed counts, companies, codes, states. Label as published citation-result rows, not a rating. |
| Carrier-attested contacts and claimed profile | planned | [MONETIZATION-PLAN.md](MONETIZATION-PLAN.md), plan only. |

## How to update this file

1. New visitor-facing behavior: add a row, status `live` or `experimental`.
2. Status change: edit that row. Do not leave a shipped feature only in CHANGELOG.
3. Retired: keep the row, status `retired`, and the date.
4. A planned row moves to live only after the harvest or the page actually serves it.
