# Changelog

- A text search now re-reads only the matching DOTs when fetching the wide carrier profile: the page's row order is taken from the ranked page itself instead of re-ranking the profile columns. Rows, their order, counts, and data semantics are unchanged; the network reads for the wide profile are no longer repeated for the rank expression. The lingering network activity on a word such as radio is one continuous scan of carriers_details.parquet (one range read at a time in the browser engine), not a UI loop, and the Cloudflare cache rule now serves repeated reads from edge cache.
- Idle database warm-up now boots only the DuckDB worker, WASM and connection — never a Parquet query. An earlier version (8417e03) also read a Parquet footer during idle prewarm, which took ~24s of serial range requests on the single query connection and made a search typed right after page load slower (26.79s for USDOT 53467 instead of 18.67s). With only engine boot in prewarm, a USDOT 53467 search submitted 2s after page load measures 18.87s on production. Repeat lookups of the same term can return in ~0.5s from the in-memory result cache. Starting a new search abandons the earlier search's queued steps and ignores its late result; the engine cannot interrupt an already-running statement. Name searches over common words such as WERNER or radio still issue thousands of sequential HTTP range requests (~80-90s) and their results, order, and data semantics are unchanged.

- Search no longer downloads whole Parquet files: the DuckDB-WASM engine was told to skip range probing unless an option that defaults to "force full HTTP reads" was set explicitly, so each opened data file came back as a full 200 response (carriers_details 249 MB in 9.9 s, inspections_history 7.5 s, roadside_units 6.4 s in one measured session). The engine now states that option as false, so it keeps to HTTP Range reads. Results, their order, and data semantics are unchanged.


- **Temporary FMCSA download outage copy:** when the last harvest stopped because the federal data server answered HTTP 503, the footer and `/status` now say that Socrata is temporarily unavailable and that the server resumes from its last saved checkpoint when it is back. The page keeps serving the complete last published snapshot; nothing half-downloaded is published. The raw reason stays in the technical detail line and `data/harvest-status.json`. No search result, carrier record, or count changes.

- **Loading widget now shows the real search phase and download progress:** while a search runs, the old fixed sweep animation and the one-line "Reading the census file…" text are replaced by the current stage (starting the engine, reading the named dataset file, or scanning locally), a live elapsed timer, and actual bytes received against the file total when the browser knows it — plus the download rate. Completed search statistics now also show the first search of the tab, the average split into setup, files, and query time, and the last search's breakdown. The Load budget sheet lists the live downloads for the tab. Failed or superseded searches stay out of the averages, and results, order, and counts are unchanged.

- **Footer statistics take less width:** Heap, CPU and Net stack in one small block and the search meters sit below them as a compact three-column grid (Searches, First, Last, Avg, Setup · Files · Query, Total; the phase split spans two columns). The footer menu keeps its full width. Numbers and wording are unchanged.

- **Address search accepts the 5-digit ZIP for a filing stored with ZIP+4:** typing `... CAMPBELL CA 95008` finds the carrier filed as 95008-6907. A typed ZIP+4 still matches only that exact +4.

- A US street address works with or without the final US. Typing US no longer selects a foreign filing on the exact address path. For addresses, VINs and inspection reports, the results total now reflects the carriers left after filtering, not the original list of possible matches.

- `/testpulse` opens on a thick-candle pulse variant where each column's width follows its row count and the column is split into clean (green), violation without OOS (amber), and OOS (red), with the count on the column. It now lives only in a lab component (`PulseThick.vue`) with zoom, sideways scroll, stacked counts, and a fixed detail card on hover or tap; the live `InspectionPulse.vue` was left untouched. The compact month calendar remains as another tab: fixed (1, 3, or 6 months) where each day tile shows clean, violation-without-OOS, and any-OOS counts in green, amber, and red, with month totals and a summary strip. Lab-only; no published file or live view changed.
- **Calmer, clearer update status messages:** the footer and `/status` no longer show alarming lines like „harvest check: failed at pipeline”. A paused source download now says „source download paused — retrying automatically” (or that the FMCSA data server is busy with a rate limit), explains in plain words that every search result and carrier record comes from the last complete snapshot and that half-downloaded data is never published, and keeps exit codes and line numbers as small secondary technical detail. Publication or verification errors still show as errors.
- **Smaller Socrata download batches to avoid HTTP 429:** full-source downloads now fetch 25,000 rows per request instead of 100,000 (about 11.6 MB vs ~46 MB for census), back off starting at 20 seconds when Socrata returns 429, and keep resuming an in-progress download even when the page size changes. Downloaded files, their order, and all data semantics are unchanged.

- **Smaller downloads for search and list rows (takes effect with the next data publication):** the list's inspection candles and in-a-row counts read a small `inspection_pulse.parquet` (29 MB measured on the 2026-11 inspections file) instead of the whole inspection history (161 MB). The main search file now stores shared-phone, email and address keys only where another filing actually shares them. Candles, counts, shared chips, groups and search results stay the same; a `?group=` link to a value only one carrier uses now shows an empty group, and a Query API filter on such a key matches nothing (filter on `phone`, `email` or the address columns instead). Address-line search now finds the carrier with or without a trailing country (`US`); before it needed the country written out.

- **Fixed the Results tab count spilling over the toolbar icons:** when a search returned a count (for example `100`) the Results tab button was compressed to a 32px square while its number stayed outside it, printing the count on top of the neighbouring icons and of the Watchlist tab. The tab strip no longer shrinks the tab buttons and the count stays inside its own button.

- **Type-ahead download of the main search file:** as soon as you start typing in the search box (or click into it), the browser fetches `carriers_details.parquet` once in the background and hands it straight to the database engine, so pressing Enter no longer waits for the 249 MB download to start. A search entered mid-download waits on that same single download instead of starting a second one. Visitors who never touch the search box download nothing. Results, rows, order, and data semantics are unchanged.

- **Hotfix for the slow production searches (62–70 s average, >200 MB per search):** turned off the range-read override that prevented DuckDB-WASM from loading a Parquet file into browser memory once. The engine now goes back to reading each file whole on first touch and running every later query locally (no repeated per-query network downloads). Query results, row order, counts and data semantics are unchanged. Also: the NET byte counter in the tab header now includes the database worker's downloads (previously it showed ~579 KB while Chrome's Network tab showed 712 MB, because worker XHR requests do not show up in Resource Timing), and list sparkline/run-length/place-rank queries now run in the background lane so a new search always runs ahead of them.

- Search by USDOT or MC downloads far less before showing a carrier: matching numbers are found first, then only those carriers' records are read (measured natively over HTTP: 224 MiB before, under 10 MiB after). Name and all-field searches read somewhat less. The browser is also told to ask the data host for parts of a file instead of the whole file. Results and their order do not change. A publication now stops if the precomputed out-of-service places or clean-inspection streaks disagree with the source files.

- New lab page `/testpulse` to compare three ways of reading a carrier's inspection history: calendar squares, numbered dots, and a year-by-month table, next to the current candles. It is not on the menu, and the carrier list and opened record look the same as before.

- Fixed the intermittent `_nuxt/*.js` 404s and broken sessions after a Cloudflare Pages deploy: the service worker no longer falls back to the prerendered shell cached at install (which referenced chunk hashes already removed from the deployment), it only caches successful navigation responses, and a one-time client reload recovers a tab that fails to import a superseded chunk. The carrier-count nav badge stays blank until the count is known, ending the „Searchn/a” label. The inspection-row pulse link now meets a 24px touch height.
- Measured on the published data host: generation objects come back `cf-cache-status: DYNAMIC` for both a plain `.json` GET and a `Range` `.parquet` GET, so every browser range read reaches R2 origin; isolated 1 MB range reads take ~0.65 s, while concurrent sessions were measured at up to 116 s for `carriers_details.parquet`. Cloudflare's default cache behavior only caches by file extension, and neither `.parquet` nor `.json` is on the default cached list — which is why no edge copy exists yet. Objects already carry `Cache-Control: public, max-age=31536000, immutable`; edge caching needs a Cloudflare Cache Rule on the data host for `/generations/*` (with `Origin Range Requests` on so large Parquets are fetched in cache-aligned ranges), which has not been applied or measured. `Timing-Allow-Origin` likewise requires a Cloudflare response-header rule — the publisher previously tried to send it as an S3 upload argument, which boto3 rejects, and that invalid path has been removed.

- Fixed the remaining home-page hydration mismatch by addressing its two measured causes: internal `<a>` links from `EntityChip`, `FleetStepBoard`, and `TopFilePoints` now use a deterministic base-relative href (`siteHref`) instead of `siteUrl()` (which returned a relative path on the server and an absolute `http://…` URL on the client), and the footer network-bytes indicator stays at `0 B` during the first client render, updating to live Resource Timing totals after mount. A local Vue hydration-details build went from seven mismatch warnings to zero. Also darkened the hazmat chip text from 2.8:1 (`#c98400`) to `#8a5a10` and enlarged the map/copy chip buttons from 16×16px to 24×24px.
- The earlier change that deferred persisted desk settings until after mount prevents preference-related divergence for visitors with saved settings; it did not by itself eliminate the hydration error reported on fresh profiles, which came from the links and network meter above.
- Muted labels across the desk („EIA diesel regions”, receipt captions, source timestamps) now use a darker muted ink measured at 5.27:1 on the page background instead of 2.98:1, and receipt/source links on `/status` carry a 24px minimum touch size.

- Queries carrying an `AbortSignal` now go through the single serialized DuckDB foreground queue instead of pushing into a second queue that nothing drained. Typing quickly or closing a carrier while a query runs no longer leaves later foreground queries stuck behind an unwoken queue; cancelled queries queued behind another one are skipped. The shared connection still runs one query at a time, so results and data semantics are unchanged.
- Shared-email chips on the prerendered home page now render their email text only on the client, keeping Cloudflare's email-obfuscation rewrite from causing a hydration mismatch on load. Visitors still see the full clickable email and the copy button.
- `/verify` and `/verify/` now issue a 301 to `/settings/` on Cloudflare Pages, alongside the existing canonical `/verify/` trailing-slash rule.
- Raised readability and touch size on reported spots: the `/faq` kicker uses the darker accent ink on the tinted page (measured 4.77:1), the shipper caption on `/stats` uses slate-500 (4.76:1), and the mobile navigation button is 44×44px.

- Opened carrier records now put the first inspection page ahead of filing diffs, roadside facts, shipper analytics and other secondary queries on the shared DuckDB connection. Closing a row or changing a request aborts queued secondary work where possible, and late inspection responses cannot overwrite a newer page. Inspection pages use the harvest's complete newest-first tie-break order instead of date alone.
- Harvest now writes carrier profiles and safety in USDOT order with 32,768-row groups and regenerates older non-monotonic layouts during unchanged-source checks. On the real 20261227T071128Z-314f6e6a9b2d source, a native full-profile Werner lookup took 2.85 s before and 0.038 s after this physical-layout rewrite; the all-fields Werner filter took 2.92 s before and 0.25 s after. These are DuckDB measurements, not a deployed browser speed claim. Search and its count still read the same authoritative profile; no partial search index was introduced.
- `carrier_signals.parquet` now carries history total/states/facility split/current streak, OOS places and top-shipper share alongside existing run/category facts. Older signal schemas trigger a derived rebuild. The browser reads those bounded columns when the generation supplies them and keeps its older SQL fallback otherwise.
- Queue diagnostics now expose source/operation, queued milliseconds and execution milliseconds without retaining user search text or SQL parameters.

- Carrier search shows results again: every profile query was failing with a DuckDB binder error and the screen reported it as "No Carriers Found". The query builder added zero to `bipd_insurance_required` to work around a DuckDB-WASM bug, but the published census stores that column as text, so the sum had no matching function and the whole query was rejected. The workaround now runs only when the column is an integer, which is what the old generations stored. A USDOT lookup, a name search, and every filter that reads the census come back; the NULL, `N`, `Y`, and blank values of that column are unchanged.
- Opening the desk's Make filter now loads the vehicle list on that click: the dropdown shows the real makes (FREIGHTLINER, PETERBILT, KENWORTH, and the rest) instead of opening empty and reading "No match". The click that opened the dropdown never reached the loader, so the list had no vocabulary no matter what was clicked; opening the rest of the vehicle filters through More, the counts, the chips, and shared links are unchanged. Typing something no make matches still says "No match" — that is a search with no hits, not a missing list.
- The inspection docket now shows weigh-station details on a scale stop when the published station file has that station: the station code, how many scale inspections it has recorded, its out-of-service rate, median duration, and the most-inspected company there, by name. The place name still links to that station's stats. A scale stop whose location was recorded as the state only now says so instead of reading like a station name, and a border stop no longer appends "US" to the place ("LAREDO TX" stays "LAREDO TX"). A station not listed in that lookup, a road stop, or a generation published before this file shows no detail rather than an error. An opened record no longer shows a DuckDB error banner over report numbers when the published inspection file does not carry report numbers; those report and shipper fields stay blank as before.
- On `/stats` → Weigh stations, the Top inspected carrier cell now prints the company name only; the DOT and MC chips are gone. The name still opens that carrier, and the ×N count of its inspections at the station stays.
- A shared link that carries both a search term and a desk filter no longer loses the filter while the page loads. The address keeps `?q=…&f=1&vehicle_make.in=…`, the filter chip stays on screen, and the same carriers come back instead of the term being searched unfiltered. Links with no filter keep the same address they had before.
- The sidebar now lists the `/stats` tabs under Analytics & Stats: Charts, Weigh stations, Tractors, Leaderboards, and Recent. The same five entries appear in the phone drawer. Each link carries `?tab=`, and the page now honours `?tab=tractors` and `?tab=leaderboards` too, so a link opens the tab it names instead of the default. The parent row marks active only when no tab is selected.
- The two coverage boards at the top of `/stats` (This snapshot and Roadside fleet) start clamped to 350px with a fade and a "Show all counts" arrow; the arrow opens both boards fully and "Collapse counts" clamps them again. Nothing in the counts changed.
- On `/stats` → Tractors the tractor-model table and the trailer table each use the full content width, stacked one below the other, instead of sharing two columns.
- On `/stats` → Tractors, the tractor-model, trailer, and undecoded-VIN boards are now paged, sortable on every column, and searchable by any field in the table (make, model, year, engine, decode key, rates, tier). The tractor board no longer repeats the model year ("2020 2020 VNL D13" is now "2020 VNL D13"). Phones get the same search and page controls over compact cards, plus a sort field and a direction button. Sorting stays unchanged in meaning: counts and rates sort by value, text sorts alphabetically.

- The desk search now filters by what the roadside VINs decode to: make, model, trailer body (dry van, flatbed, tank, and 26 other NHTSA trailer body classes), model year span, and trailer length span in feet. A new Make select sits in the desk row, and the rest are in More. Counts are sightings on inspection rows, not a filed fleet. A Conestoga is not a vehicle class in the NHTSA decode, so it cannot be filtered. Share links carry the filter (`vehicle_make.in=KENWORTH|TIMPTE, INC`). A generation without the new file says the filter cannot run instead of matching every carrier.

## 2026-12-26

- There is now a Privacy and browser-storage page and a Report & corrections page, both linked in the footer. The privacy page lists what this browser keeps and what a page address can send to the host; the report page separates a site error, a dispute about federal data (DataQs), and a private concern. The mail address is listed, but actual inbound delivery still has to be checked by the operator. Nothing on screen changes for a normal search.
- The FAQ now says precisely what leaves the browser: the search runs here, but opening or reloading a link that carries a search sends that address to the host and CDN. A dataset file request does not include the terms.
- A CSV or copied JSON result now carries its snapshot: dataset generation, snapshot time, export time and a source label. Unknown values stay blank instead of becoming 0 or “None”, a leading formula character is neutralized, and the file name uses the snapshot date. The row ceiling is unchanged.
- Clearing search history and forgetting the QCMobile key now report whether the removal actually happened, and “Keep the key…” starts unchecked so a credential is not persisted by default. A blocked storage write is described instead of being reported as success.
- The embedded carrier card no longer shows “No federal census record” when a request failed: it shows a read error with a link to the full record. Its footer now prints the real snapshot date and labels the stored national averages with their 2009-2010 vintage.
- The harvest forces a full source download after seven consecutive change-date deltas, so an inspection or crash that FMCSA withdraws is eventually removed instead of persisting forever. The source stamp keeps its delta count without breaking the unchanged-source check.
- The Inspection Observatory tooltip no longer cites “federal privacy law”; it describes what that file actually contains.

- Main search now shares a completed-search count, last duration, average, and summed time between the CensusWindshield loading component and the global footer below Heap/CPU/Net. Successful current searches count even with zero results, including automatic URL, filter, and sort searches; a scoped retry counts once with its full elapsed time. These are end-to-end search timings, not pure SQL timings. The meters stay in tab memory across route navigation, reset on reload, and send no telemetry or stored history; published carrier data is unchanged.
- Main search no longer offers an offline download after nine seconds. Settings downloads remain available.
- The footer and `/status` now show when the last harvest cut this snapshot, when the VM timer last checked FMCSA's sources, and for each of the 11 sources when FMCSA last replaced the file (age at the cut and age now). If the timer stops checking, the page says stale after 15 minutes instead of looking quiet, and a failed tick names the stage where it stopped. The search, the files, and the publication receipt are unchanged; the new heartbeat is a small mutable file beside the generation pointer, not part of the dataset.
- A shared link with a very large last-inspection or last-crash day count no longer breaks the search with a date-range error. The count is capped at 100 years and the filter still runs.
- The harvest now refuses to build when an out-of-service row carries a rescind date it cannot read, instead of silently dropping an order that is neither in effect nor rescinded. The current snapshot has none.
- Violation and roadside dates with an impossible calendar day (00, beyond 31, 30-FEB, or 29-FEB outside a leap year) now stay blank instead of being published as a made-up YYYYMMDD integer.
- The JSON query API no longer returns a server error for a search word with more digits than a USDOT or MC number can hold; the word still matches text columns.
- Under the hood: filter letters are escaped where the SQL is built, not only where the shared link is decoded, and the unreadable-rescind guard runs in both the profile build and the order-file build.
- Docs: measured receipts moved out of the field-rule register into `docs/MEASUREMENTS.md`, and a docs check keeps layout prose and receipt blocks out of `DATA-SEMANTICS.md`. The carrier filter guards have a named check: `bun run check:filters`.

- The expanded carrier record now opens as a clean fullscreen modal with a single `X` close button, removing the edge stripes, floating side rail, minimize/maximize controls, and bottom resize handle. Pressing Escape or clicking `X` closes it; all carrier data and tools stay the same.
- Embedded carrier cards (`/embed/<USDOT>`) now load directly instead of returning a 404 on Cloudflare Pages, allow third-party iframe embedding, read the published snapshot metadata through the shared artifact reader, ignore non-positive USDOTs cleanly, and stay within 320–390px frames.
- The 404 and error recovery screen no longer overflows horizontally on 320–390px viewports, marks error pages `noindex`, and uses base-path-aware links back to search and dataset status.
- On the stats page, clicking outside the jurisdiction picker closes the dropdown just like pressing Escape. All published carrier data and field rules stay the same.

## 2026-12-25

- Importing saved desk settings from a JSON file no longer fails with an internal error; the settings import and export actions now stay bound to the shared store.
- Switching to a newer data snapshot cleanly clears in-flight carrier detail promises, compiled stats, and cached manifest entries so a slow response from an older snapshot cannot overwrite the new snapshot's cache.
- Added a dedicated error and missing-page screen so broken links or page load failures show an explicit recovery screen with links back to carrier search and dataset status, rather than a blank default error page.
- Page scrolling over tables and side panels no longer intercepts native wheel or trackpad movement or blocks pinch-zoom; reaching the top or bottom of an armed inner table hands control back to normal page scrolling.
- Under the hood: shared published JSON artifacts (`meta.json`, `snapshot_stats.json`, stats index) now load through one deduplicated, snapshot-aware reader that distinguishes missing files (404) from network, parse, or host-fallback HTML errors instead of swallowing failures as empty results, and DuckDB-WASM queries now run on a typed foreground-first queue with abort support. Initial search and stats pages also lazy-load heavy modals, tab panels, and Chart.js bundles so non-chart screens do not download chart libraries. All published carrier data and field rules stay the same.

- Under the hood: shared national desk state and base-URL resolution are now isolated safely during server rendering, duplicate global CSS and unused icon/dead-code setup were removed, and all published data rules remain unchanged.

- Opening a carrier record is noticeably faster: Fleet observations start loading immediately alongside the inspection history, instead of waiting in line behind docket counts, states, and streaks.
- Background checks and run-board calculations no longer delay the carrier details on screen. User-requested inspections and searches run in a foreground lane, while background queries yield until the foreground is clear.
- Inspection states, clean streaks, and total event counts for opened carriers now load straight from precalculated summary signals in `carrier_signals.parquet`, falling back to full-table history scans only when an older dataset snapshot is loaded.
- Vehicle and roadside tractor records are cached in memory per snapshot generation. Scrolling through carriers or filtering inspections by tractor VIN no longer repeats duplicate DESCRIBE or table scans.
- Search placeholder text on narrow screens was shortened to prevent text clipping at 320px width. Mobile filter chips and touch targets meet minimum accessible contrast and sizing.
- Publication automation now enforces immutable caching (`max-age=31536000, immutable`) on generation-prefixed artifacts and no-cache on the mutable pointer (`generation.json`), with automated dry-run generation retention auditing.


## 2026-12-24 (site hosting)

- The site moved from GitHub Pages to Cloudflare Pages. The address is the same: `ohmycarrier.com`, and `www.ohmycarrier.com` now redirects to it from Cloudflare. Carrier data still comes from the same files, so nothing on screen changes.
- Security headers are now sent with every page: HSTS, no framing, no MIME sniffing, a stricter referrer, and limits on camera, microphone, location and payments. A `security.txt` lists `hi@ohmycarrier.com` for reports.
- Shared links now show a preview image (1200×630) when pasted into chat or social apps.
- Mail: the domain publishes SPF and DMARC records that say it sends no mail, so mail that pretends to come from `@ohmycarrier.com` is rejected. Certificates can only come from the listed authorities.
- Known gaps still open: no Content-Security-Policy yet (needs browser testing), no DKIM (no sending service), DNSSEC off, and the mail routing for `hi@` not yet set up.

## 2026-12-24

- The Explain button is gone. A tap on a count or a category chip opens a sheet with that figure, the file, the window, and the formula. An Info button on the list header and on the row opens the same sheet, so a phone can read the receipt a hover title used to show.
- The opened carrier record now prints the actual count on each of the seven category chips, next to the signed gap. Those larger chips and the compact chips on the list row are the same component, so both places show the same numbers.
- The list works out each carrier's numbers once and draws all rows from that one copy. The small inspection-history bars on the visible rows ask the file once for the whole page instead of once per row. What you see on screen did not change; the page just does less work behind it.
- The number columns in the compact row line their digits up, so a count does not shove its neighbours sideways when it changes.
- If a new day's snapshot is published while the page is open, the page reloads itself onto the new snapshot instead of mixing old and new numbers.
- Bug: a carrier with 5 or more inspections and no recorded out-of-service rate showed a file-point gap made up from a missing rate. The gap now stays blank, the same as the harvest file prints it.
- The harvest has one 24-month cut-off helper instead of two copies, so two output files cannot disagree by a day.
- Under the hood: a client/ingest parity check runs on every change (it caught the missing-rate bug above), the old out-of-service regression fixture now carries every column the producer reads, and eleven unused screens and two unused audit helpers were removed. Chart colours and the page font now come from the same desk tokens; the page uses your device's normal reading font (the old Inter name was never downloaded, so nothing changed on screen).

- The opened carrier record shows the latest 10 filing steps as a compact full-width list. Each row keeps the field, old value, new value, signed fleet-count delta, and observed date. On a phone the row stacks the field with the delta and the old-to-new pair with the date.
- The list row keeps the name, address, USDOT, phone, and email readable at mid widths: below 1000px those lines wrap, and the counts stay at their compact width beside the pulse when both fit. The opened record keeps Fleet, Drivers, and Events on one row until the card is narrower than 700px, and the open card keeps about 6–8px between those blocks.
- The seven category chips on the opened record put the category name on its own left-aligned line, so Unsafe Driving, Hours-of-Service, and Vehicle Maintenance stay fully visible. The count and signed gap stay on the line below.
- The opened carrier card scrolls as one page. The name, counts, and pulse no longer stay pinned while only the lower half of the record moves.

## 2026-12-23

- The GitHub release asset list is now generated from `publication-manifest.json` plus the internal restore assets instead of a hand-maintained list. A missing `SOURCE_CATALOG` entry derives a source name and warns instead of aborting the harvest. `/status` hides download links when the manifest is absent rather than guessing `.parquet`. The compact category chips carry per-chip names and the Labels switch has a focus ring.

- `meta.json` now carries `source_catalog`, emitted by the pipeline from `SOURCE_IDS` and the change-date registry; `/status` renders it when present so a new or changed source needs no manual status edit, and `verify_publication.py` rejects a catalog whose keys drift from `sources`.

- `/status` source counts follow `meta.json` when present, with the local input list as fallback. `verify_publication.py` now verifies every key in the generation's `meta.json` against its actual top-level file, not only the static required/optional lists.

- `/status` now derives the source count, the six search-file keys, and download filenames from `INPUTS`, `useDatasetCache.DATASET_FILES`, and `publication-manifest.json` instead of literals; a drift note names `meta.json` source keys the page does not describe. The load-budget sheet resolves any `/data/` resource path instead of a fixed suffix list and no longer guesses `.parquet` for meta keys.

- The `/status` page drops the diesel benchmark card. The source count now follows the eleven federal inputs, the change-date note includes inspection violation lines, the OOS files are labelled and linked as `oos_orders.parquet` / `oos_recent.json`, and small JSON downloads use their real `.json` names instead of `.parquet`.

- The search box no longer searches on every keystroke. A query runs on Enter or the Search button, so a stray key cannot replace the results or the URL while typing. The field reset for a numeric scope still runs on submit.

- The compact list row header adds a saved Labels switch. When it is on, the seven category-gap chips print short category names (Driving, Crash, Hours, Maint, Drugs, Hazmat, Fitness) in place of the icons while the count and signed gap stay visible.

- `/stats` tractor and trailer lists show NHTSA make, model, year, engine, and trailer body. Harvest writes `vin_decode.parquet` and `vin_undecoded.json`. The trucks tab lists VINs NHTSA did not decode.

- The compact list row keeps the seven category chips on one row. Expand sits in the middle of the footer, with an arrow on its left.
- `/stats` Top 100 lists share one board modal with Full Search in Main. Rank rows keep the two-letter state visible. Wide tables scroll sideways. The Trucks tab uses make and model cards on a phone so every rate stays on screen.
- `/faq` groups questions as this site, the record, and desk checks. The page searches that list, opens a question from the hash, and keeps the desk answers that were already published.
- `/faq` drops the playbook essays: driver versus office, who pays, who holds what, 99% accurate, stolen-load dispute, and what the census proves. The remaining desk answers stay short.
- The menu keeps Search, Stats, and Settings. `/about`, `/practice`, and `/verify` redirect. FAQ keeps the snapshot questions and drops the desk checks. `/violations` stays reachable from the docket and Status.

## 2026-12-22

- Harvest writes `oos_orders.parquet` and `oos_recent.json` from `p2mt-9ige`. `/stats?tab=oos` lists company orders and rescinds for the last 2 or 7 UTC days. The same file now carries rescind share and days-to-rescind for orders old enough to observe. The profile `oos_date` remains the earliest unrescinded order. Inspection OOS rates stay on Charts.
- `/stats` keeps five main tabs. Filing changes and company OOS orders sit under Recent as sub-tabs. `?tab=changes` and `?tab=oos` still open those lists. Tab labels stay short so the bar fits a narrow window.
- `/stats` coverage rows and the company OOS board put the label first and keep the count on the same line. A date no longer takes a full card on a narrow screen.

## 2026-12-21

- The QCMobile live check is a separate job after harvest. It walks the published guide lists and filing-shape lists, waits 5 to 10 seconds between lookups, and stops on HTTP 429. Extra keys can be added as `FMCSA_WEBKEY_2` or `FMCSA_WEBKEYS`. Each run writes `qcmobile-daily.json`. The publisher environment on 2026-12-21 had no `FMCSA_WEBKEY`, so the live check stayed skipped.
- The opened-carrier inspection list is a labeled docket: report number and MCMIS inspection id, Clean/OOS stamp, full citation text, SMS severity when the catalog has it, and a search mark on each citation. Docket search reads make, VIN, plate, report, inspection id, place, and citation text, including a code typed without punctuation. Harvest still stores the published MCMIS code. The list pages the history file 25 rows at a time and prints the dates of the rows in view. A filters control beside the calendar keeps OOS rows, violation rows, one inspection level, or one report state from that USDOT’s history file.
- The change ledger now compares the remaining census company filing columns that were on `az4n-8mr2` and not on the snapshot: cargo-type flags besides general freight, owned/term/trip equipment counts, classification, extra dockets, prior-revoke, driver-radius counts, fleet size, DUNS, counties, undeliverable flags, and the other unused census profile columns. A column missing on the previous snapshot is a baseline. The filing sheet shows those values when the published profile has the columns. `#cargo_type_changes` and `#equipment_count_changes` list carriers with those steps. Generation `20261221T154412Z-7bf6e90ce65d` still has none of those rows.

## 2026-12-20

- The change ledger now compares company filing fields that the snapshot already stored and did not diff: legal name, DBA, officers, MC, organization, carrier/shipper, physical and mailing address, phone, fax, cell, and email. Bus units, intrastate drivers, rating and review dates, census add date, and bond/cargo required flags are in the same comparison. A column missing on the previous snapshot is a baseline, not a change for every DOT. The opened record and the filing sheet show the step when the new value still matches the filing. `#company_identity_changes` and `#contact_changes` list carriers with those steps. The current published ledger has none of those rows until the next harvest writes them.

## 2026-12-19

- Filing DIFF marks on the opened record are small, unbold, and sit above the baseline. A mark appears only when the latest ledger step still matches the current filing. The filing mix and the snapshot lists now include carriers with those recent steps.
- `/violations` reads the compiled SMS code census. Opening a code reads `violation_code_tops.json` when that file is in the generation, and otherwise the citation parquet. A selected inspection chip links to that SMS code when the catalog has it. Inspection lines keep the section punctuation; the catalog writes the code without it.
- Visible search rows share one inspection-history read for the pulse candles and one for the in-a-row counts.

## 2026-12-17

- A tied step on the AVG, category-gap, and inspection-run boards names an active or pending carrier with a legal name, then the latest inspection in the safety file, then the longest driver-clear run, then the lowest USDOT. The shared place on the AVG chip still breaks on USDOT.

## 2026-12-16

- `/stats` lists a top 100 for each of the seven category gaps, highest gap first. The minimum, maximum, and mean on the card are those 100 values. A filing the row leaves blank is left off the board.

- `truck_analytics.py` retries a transient Socrata failure five times. If the retries fail and `truck_analytics.json` is already a finished aggregate, that file stays and publication continues. A missing file, or a group total that does not reconcile, still stops the run.
- `/status` reads `rowsUpdatedAt` from `meta.json` on every input. Inspections and crashes are labeled as a `change_date` merge; the other eight inputs are the whole file. The VIN index no longer says it carries the inspection reference. `carrier_signals`, `category_pool`, `snapshot_stats`, and `inactive_contacts` have labels. The page no longer states a hardcoded dataset date.

- The MC audit no longer treats a second census row with an MX or blank prefix as a leaked MC number. The published number has to match an MC or FF docket on that USDOT. On 2026-12-16 that check stopped the upload after the files were built. The five flagged USDOTs each have an MC docket equal to the published number.
- Generation `20261216T230154Z-d9355bffd028` was published at 2026-12-16T23:03:54Z. Both public generation pointers name it. The re-read checked 138 files and the seven PAR1 ranges. The five-minute timer is active again. The 23:36 UTC tick found no source change.
- A rebuild leaves roadside, the VIN index, trailers, the category pool, inspection history, shippers, insurance, inactive census, violations, and authority history in place when that input file did not change. `carriers_details`, `safety.parquet`, and `changes.parquet` are still rewritten. The 22:13 UTC rebuild did that, then `truck_analytics.py` stopped the run with HTTP 503. The upload used the analytics file already on disk.
- Filing steps in `changes.parquet` are no longer deleted after 30 days. Each harvest still appends the fields that differed from the previous census and authority snapshot, and those rows stay. Inspection and crash touch-rows stay on a 30-day window. The carrier row shows the latest 10 filing steps. Steps the old filter already dropped are not reconstructed.
- Inspections and crashes, once the CSV is on disk, download `change_date` at or after the newest stored value and merge by id. Measured on the live SODA API the same day: inspections `change_date >= '20261209'` is 122,697 rows. On the 11 December inspections file, 1,150,415 of 8,304,555 rows were edited after they were added. Census and the other sources stay whole-file downloads. A row that leaves the extract is not removed by the delta.

- The finished census CSV is counted by streaming it. The previous count loaded the whole file, and the harvest unit (`MemoryMax` 8GB, no swap) was OOM-killed at the last page. The build connection uses DuckDB `memory_limit` 6GB and spills to `data/duckdb-tmp`.
- A missing `category_pool.json` rebuilds `roadside_units` even when the parquet is newer than the CSV. An explicit rebuild always rewrites that file.

- ZSTD level 19 is now the writer for `inspections_history`, `roadside_units`, `inactive_census`, `violations`, and `vin_plate_index`. Rewrites of generation `20261213T045154Z-dfc8858f1460`, one thread, same row-group size as the writer (`32768`, VIN index left at the DuckDB default): history 193,595,811 → 161,035,463 bytes in 118 s; roadside 144,896,135 → 118,679,440 in 94 s; inactive census 136,963,880 → 116,108,575 in 84 s; violations 63,951,650 → 54,779,805 in 29 s; VIN index 84,702,702 → 68,468,317 in 63 s. Level 9 saved about half of that and was not kept. `carrier_shippers`, `authority_history`, and `insurance_filings` stay at the default level; they were not in this measurement.
- `vin_plate_index` keeps `vin_norm`, `plate_norm`, `dot`, and `lic_state`. One source row is still one row. Report number and the inspection date are read from `roadside_units` (an older index that still has those columns still answers). The VIN date window in the tip comes from the published stats, or from `insp_date` on an older index.
- Search reads the list columns by name. On that same generation the profile file is exactly those 65 columns, so the projection does not drop a column and does not shrink the transfer.
- `category_pool.json` is copied with the harvest and hashed in `meta.json` when the roadside build wrote it. Generation `20261213T045154Z-dfc8858f1460` does not contain it, so that generation still scans `roadside_units.parquet` for the national pool.
- `inactive_contacts.parquet` is in the manifest companion list, so the next meta write records its sha256. The file was already published.
- `audit_health.py` checks all seven required Parquets, including `vin_plate_index`, and fails when a required file or a manifest-named file is missing. The summary no longer says it checked density.
- A `DD-MON-YY` year is 20xx in the producer, the VIN window, the tractor weeks, and the inspection-id date parser. DuckDB `%y` is not that rule.

## 2026-12-12

- `roadside_units.parquet` and `vin_plate_index.parquet` are written with a total row order, and the roadside COPY runs on one thread. Measured on the unchanged roadside CSV: four threads wrote a different file on every run, one thread is byte-identical. 284 MB of every generation changed for no reason.
- Publication is gated to one FMCSA generation per six hours (`FMCSA_MIN_PUBLISH_INTERVAL_SECONDS`), and unchanged files are copied server-side in R2 instead of being uploaded again. The generation is still complete and immutable under its own prefix.
- Source CSVs are downloaded through paginated SODA. The resume state is pinned to the source version, every page's columns must match the first page, the written CSV is re-counted before it replaces the target, and the exhausted-retry error no longer includes the token-bearing URL.
- `carrier_signals.parquet` ranks share a place instead of inventing an order: 12,120 carriers tie at the top AVG. The AVG and run boards show one row per distinct value with a tie count, and join a deduplicated carrier name.
- `reported_miles` boards are compiled into the stats scope files, so the browser no longer scans `carriers_details.parquet` for them.
- `left_off` and `reported_miles` say whether the board is loading, absent from the generation, failed, or genuinely empty.
- An unreadable desk-signals source stops the build instead of publishing NULL signals, and the browser only trusts `carrier_signals.parquet` after a DESCRIBE.
- `data/generation.json` at the R2 root is the one constant pointer. Pages resolves it when dispatched without inputs; the repository variables are no longer written or read.
- The GitHub release asset list and the fallback restore check now name the same files, including the desk signals, `trailer_seen`, `inactive_contacts` and the market JSONs.

## 2026-12-10

- The harvest publishes all ten sources: `authority_history.parquet` and `violations.parquet` joined the generation. The authority bind was corrected from the phantom `mod_col_1` to the real `op_auth_type` column.
- A failed download reuses the source body it already wrote instead of restarting from zero.
- The OOS regression fixture carries the `mcs150_mileage`/`mcs150_mileage_year` columns the producer reads.
- An unrescinded order whose date the file cannot read is counted in `oos_unknown_date_orders` and shown as OUT OF SERVICE · DATE UNKNOWN, instead of being dropped as a shifted row. A rescind dated today is rescinded, and the boundary is the UTC date. The rules live in `ingest/oos_selection.py`, shared by the producer and `scripts/audit_health.py`.
- Inspection rates are NULL when there are no inspections of that kind. A missing bond or cargo required flag, and a missing MCS-150 date, stay NULL instead of `N`.
- The QCMobile sample counts every attempt before the next call, so a crash cannot reset the daily cap. The synthetic Benchmark and Demo Diff buttons are gone; the coffee button that was never wired is gone too.
- A data host that cannot be read is reported as unreadable, not as a snapshot without the file. Status and About describe the open order the same way the tooltips do.

## 2026-12-09

- `nuxt dev` proxies `/data` to the live generation, so the dev server reads the same snapshot as the site.
- Roadside stops and hit counts, inspection level cards, and the filter composer with category-gap chips.

## 2026-12-03

- The carrier row shows an out-of-service order when the snapshot has one. One result opens as a card. The List and Cards switch appears when the list has two or more rows.
- Status and About describe the published file. Out of service is an order with no rescind date.
- The harvest timer reads the ten source timestamps every 5 minutes. A full download runs when a source version changes, or when the fuel file is missing or older than 24 hours.
- Requests to `transportation.gov`, `dot.gov`, and `eia.gov` send `OhMyCarrier/1.0` and the About page URL.
- `scripts/query_api.py` serves GET JSON from the published Parquet directory. The static site does not run that process.
