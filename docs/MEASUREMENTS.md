# Measured receipts

## Production USDOT 53467 check — iBrowse `job_bf9b09d1-79b`, 2026-12-28

**Partial, not an acceptance pass.** A desktop browser submitted `53467`, then opened a record titled WERNER ENTERPRISES INC · USDOT 53467. The browser reported inspection history still loading and did not confirm a completed docket or a search duration before the 300-second job budget was exhausted. Its last console check was clean; the run reported seven cancelled requests and six distinct aborted-request anomalies. The available data generation was `20261228T075339Z-d6c935b7edf6`; this identifies the data, not the deployed app commit. The run did not establish whether app commit `8417e03` was deployed, and does not supersede the earlier timed search receipts.

## Local generated build browser check — iBrowse `job_14a433b2-9d5`, 2026-12-28

**Partial run — not a completed acceptance.** The iBrowse job never reached a
terminal pass state (`execution: running`, `QA: unverified`, report unavailable)
and was cancelled after the local preview server was stopped. The observations
below are the story data collected before that; export CSV, embed flows, and the
full P1 sweep were not exercised.

Served `web/.output/public` locally on port 3100 (its bundled `data/` is the
2026-11-24 local fixture, not the published generation). Desktop 1440x900 and
mobile 390x844:

- USDOT `53467` search: `1 carrier · 5.82s` on desktop, WERNER ENTERPRISES INC;
  mobile footer meters showed `Searches 1 · First 4.32s · Last 4.32s · Avg 4.32s`
  and a loading-widget phase/elapsed state was captured.
- `/testpulse`: rendered the lab pulse with 133 history rows, 5 OOS, candle chart,
  2010 vs 2026 table, EIA diesel block and footer; mobile accessibility scan 65
  (39 items, mostly small touch targets and muted contrast in the lab chart).
- Console/network: the run summary reported 1 console error, 13 console warnings,
  58 network failures, and 10 cancelled requests. The failing URLs seen were HTTP
  404 for files absent from the older local fixture (`snapshot_stats.json`,
  `generation.json`, `harvest-status.json`, `carrier_signals.parquet`,
  `category_pool.json`, `roadside_units.parquet`). That explanation is consistent
  with the fixture but was not proven against the production data path; the local
  run did not exercise the published generation's files.
- The transient loading-widget capture on desktop was not completed before the
  run budget ended; mobile captured it.

## Cache multi-sample probe and Socrata 429 vs 503 — 2026-12-28 21:24 UTC

- Generation `20261228T075339Z-d6c935b7edf6`. Three consecutive `GET Range:
  bytes=0-1023` on `carriers_details.parquet` all returned `206`, `cf-cache-status:
  HIT`, `age: 48572`. An adjacent first-read range on `safety.parquet`
  (`bytes=2097152-2098175`, `content-range: bytes 2097152-2098175/7747973`)
  returned `206`, `HIT`, `age: 48560`. No `Timing-Allow-Origin` header on any.
  A fresh generation path still returned `HIT` on its first requested range.
- Socrata, same minute, `$limit=1` on four resources: `az4n-8mr2` (census)
  returned HTTP 429 with body `{"message":"Too many requests","errorCode":"too-many-requests"}`;
  `p2mt-9ige` returned HTTP 503 `{"message":"Service unavailable","errorCode":"service-unavailable"}`;
  `fx4q-ay7w` returned 200; `aayw-vxb3` returned 500. A repeat probe of `p2mt-9ige`
  minutes later returned 200 — the 503 is transient, not a permanent outage.
  The classifier in `pipeline.py` checks `" 429"` before `"503"`: the live
  heartbeat at 21:20:30Z recorded `failure_reason: rate_limit`, so the two codes
  reach different branches and the status copy separates busy from unavailable.

## Edge cache and harvest heartbeat rechecked — 2026-12-28 19:34 UTC

- Generation `20261228T075339Z-d6c935b7edf6`. A `GET Range: bytes=0-1023` on
  `carriers_details.parquet` returned `206`, `content-range: bytes 0-1023/249559485`,
  `cache-control: public, max-age=31536000, immutable`, `age: 41997`,
  `cf-cache-status: HIT` on three consecutive requests. An earlier `HEAD` probe
  on the same range returned `cf-cache-status: DYNAMIC`; only the real range GET
  hit edge. No `Timing-Allow-Origin` header was present on the response.
- `harvest-status.json` at 19:28:38Z: `outcome: failed`, `stage: pipeline`,
  `exit_code: 1`, `line: 322`, `failure_reason: upstream_unavailable`; last
  published generation and `last_success_at` (`13:50:29Z`) unchanged from
  `20261228T075339Z-d6c935b7edf6`. A direct Socrata probe at 19:33Z returned
  HTTP 200 for the view metadata and HTTP 503 for a one-row resource query, so the
  outage is a real upstream response, not a local failure.
- `web` checks at 19:32-19:33Z: `bun run typecheck` exit 0, `bun run check:filters`
  exit 0 ("filter guards hold"), `bun run generate` exit 0 (15 routes); `python3
  scripts/doc_lint.py` exit 0.

## Address exact-path ZIP and formatting differential — 2026-12-28

- 20,000 shared-address keys against normally concatenated `street city st zip country`:
  all 20,000 match; zero lost keys. Includes stored ZIP+4 values.
- ZIP+4 gap measured: 29,573 active rows carry a ZIP+4; after adding the typed
  5-digit base rule, client SQL matched 4782670 (`481 VANDELL WAY CAMPBELL CA
  95008`, filed 95008-6907), kept exact ZIP+4, rejected ZIP 95009, kept
  SMARTLOG without US, and rejected the Mexican address typed with US.
- Confirmed in the built client: `481+VANDELL+WAY+CAMPBELL+CA+95008+US`
  (iBrowse `job_575b53c6-941`) showed `1 carrier`, MANRESA BREAD PROJECT, LP,
  DOT 4782670 (18.29 s and 16.39 s in two concurrent sessions). The typed exact
  ZIP+4 URL was not separately captured in that job.

## WERNER profile transfer A/B — 2026-12-28

- iBrowse `job_4eb053cd-370`: same generated client, `/?q=WERNER&f=0`, two
  concurrent LAN sessions on separate origins. Served the controlled profile
  pair below with the same safety, signals and locally derived pulse from
  `20261228T013056Z-c3b98d561b88`; updated local metadata for each variant.
  Partial staging: auxiliary resources returned 404, not a publication check.
- Server counted completed body writes, not Content-Length. First visit per
  origin: three profile HEADs (zero body) and one profile GET each. Original
  249,558,402 bytes vs shared-only 202,125,857: 47,432,545 fewer bytes.
  Server write durations 6.31 vs 5.04 s are not search times. Both fetched
  safety (7,747,973 bytes) and pulse (29,748,640 bytes), not history. Each
  also had a partial then a full signals GET; don't infer session savings
  from profile size alone. Concurrent runs share bandwidth and CPU.
- Native SQL: the nine-field substring predicate and client default rank
  produced identical ordered lists of 440 DOTs, starting 53467, 104467,
  113689. All 440 profiles matched outside the three changed key columns.
- Completed browser scorecards reported 20.11 s (original) and 17.09 s
  (shared-only); the latter displayed 50 of 440 results. These are concurrent
  observations, not a controlled latency result. Server body writes across the
  sessions were 307,665,160 vs 259,446,183 bytes, including the same safety
  and pulse files and two signals GETs per origin (a partial transfer then
  the full file). Both sessions had auxiliary 404s and aborted requests.
- One subsequent non-concurrent session on the shared-only variant and the
  same server (`job_5b95c3bc-7af`) settled at `50 shown of 440 · 14.60s`.
  Server completed body writes: one profile GET (202,125,857 B in 3.57 s),
  one safety GET and one pulse GET; zero full-history GETs through 150 s after
  start. Auxiliary JSON/Parquet URLs returned 404. One cold session with this
  profile is an observation, not a cold/warm pair against the keyed variant.

## Filtered address and legacy generation checks — 2026-12-28

- Generated Nuxt site, real local snapshot `2026-11-24T18:43:54+00:00`, iBrowse
  `job_2e972065-6b0`. `/?q=16+FOREST+PARKWAY+FOREST+PARK+GA+30297&f=0&power_units.gte=5`
  showed **2 carriers**, USDOT 858799 and 1789336. DuckDB on the served
  `carriers_details.parquet` found eight active filings at this address, only
  those two with `power_units >= 5`. Removing the filter showed eight in the UI.
  Header timings were 19.03 s filtered and 21.22 s unfiltered (different queries,
  not before/after). `15 DE MAYO CARRANZA Y VICTORIA SN ALLENDE NL 67350 US`
  returned zero; changing US to MX showed USDOT 1000077 (17.29 s). The automated
  scorecard called this a false negative, but the filing country is MX, not US.
  Missing auxiliary files including `carrier_signals.parquet` caused 404s;
  not an overall QA pass or a latency comparison.
- Same generated site, iBrowse `job_bc208f49-d4b`, `f=0&power_units.gte=5`.
  Joining `vin_plate_index` to profiles by DOT for VIN `4V4BC9EH0SN691558`
  gives 4311485 (2 units) and 1460045 (85); the UI showed one carrier,
  ARCH TRANSPORT LLC, DOT 1460045 (16.69 s). Report `1480000230` has only
  the latter DOT in the served index; UI showed one ARCH TRANSPORT LLC
  (19.48 s). This checks the legacy report fallback, not a multi-DOT report.
- `python3 scripts/parity_gate.py https://data.ohmycarrier.com/generations/20261228T013056Z-c3b98d561b88/data`
  initially failed with HTTP 403 on the optional file probe. With an explicit
  parity client identifier, HEAD returned 404 and the manifest GET returned 200.
  Zero differences for vehicle ranks (126,385), driver ranks (180,881) and
  clean streaks (661,159). This generation has no pulse companion, so this
  proves backward compatibility, not acceptance of a new pulse publication.
- Local CLI rerun: verified manifest sizes and SHA-256 for profiles, safety,
  signals and history from that generation. Applied the producer pulse SQL to
  this 162,231,206-byte history: 29,748,640 bytes, 8,370,931 rows on each side,
  zero parity mismatches. This is not a complete staged publication.
- Independent key checks on the controlled pair below: grouping distinct active
  DOTs by non-null phone/email/address key found 98,802 / 46,182 / 66,251
  groups with multiple active members; no shared keys lost. Grouping published
  `inactive_contacts.parquet` by the same keys, counting distinct status I DOTs
  and left joining each group to the 2,253,544 active filings (absent = zero)
  found zero discrepancies against inactive counts and no lost keys with an
  inactive member. This checks published membership, not raw CSV normalization.

## Search scope and USDOT-bucket sharding — measured 2026-12-28

- DuckDB over the controlled profile pair below. `WERNER` as a case-insensitive
  substring: legal name 145, legal name or DBA 150, nine text fields (`name`,
  `dba`, `officer_1`, `officer_2`, `street`, `city`, `email`, `mail_street`,
  `mail_city`) 440 rows. A name-only index would undercount, so search stays over
  every searchable column.
- Generation `20261228T075339Z-d6c935b7edf6`: compressed column chunks for those
  fields plus dot, mc, phone, fax, cell_phone, st, zip, mail_st and mail_zip
  sum to 142.5 MB of 244.5 MB. Not a built index or a transfer estimate.
- Scratch only: bucket 32 of `ntile(64) over (order by dot)`, USDOT 2807076–2869529,
  had 35,235 profiles (3.20 MB); history for that interval was 2.72 MB. One
  sample, not a median or a browser measurement. The 25.07 MB dot/name/DBA
  export had 75 `upper(name) LIKE 'WERNER%'` rows; prefix is not substring.
- Using the client's default all-field rank for WERNER, the first 50 rows span
  27 buckets. Self-joining the profile on a.mc = b.dot yields 225,128 pairs,
  223,565 across buckets. Routing MC needs more than USDOT boundaries.

## Shared keys and inspection pulse size — measured 2026-12-28

- Published `carriers_details.parquet` of generation `20261228T013056Z-c3b98d561b88`
  (2,255,008 rows), re-enriched locally with `generate_carrier_insights` and
  `data/census_raw.csv` (2026-11-26): 249.56 MB → 202.21 MB, same row count.
  Keys kept: phone 358,348, email 175,489, address 228,182; no shared key is
  NULL and no unshared key is kept.
- Controlled re-encode of the same input (ZSTD 19, row group 32768): 249,558,402
  vs 202,125,857 bytes. Joining on DOT and checking each retained key against
  `CASE WHEN active_count > 1 OR inactive_count > 0 THEN original_key END`
  with `IS DISTINCT FROM` found zero differences across 2,255,008 profiles.
- `build_inspection_supplementary` on `data/raw/inspections.csv` (8,307,386
  rows): `inspections_history.parquet` 161.3 MB, `inspection_pulse.parquet`
  29.3 MB; longest runs, newest-first order and per-day counts showed no
  differences in a 500-carrier comparison. Opening history after list pulses
  can cost both files, not just the smaller one.
- Ran the client address SQL in native DuckDB against the reduced profile:
  SMARTLOG 3235293 matched with and without US; 1000077 matched MX, not US.
  These checks do not measure browser latency or validate a full publication.
- Rule: `DATA-SEMANTICS.md` → Shared contacts.

## Search range-read regression and full-buffer restore — 2026-12-28

- Production build with `filesystem.forceFullHTTPReads: false` (no block cache
  between queries): 3 searches reported 712,291 KB transferred over 2,375
  requests in Chrome's Network tab, while the in-page NET meter showed 579 KB
  and the search meter showed Last 51.56s, Avg 64.20s (searches were typed on
  separate runs; the meter's 62–70s average also included waiting behind an
  uninterruptible prior query).
- Cause 1 (bytes & time): without full-buffer caching, every query re-read
  Parquet columns over serial synchronous XHR range requests, including the
  list's per-row pulse (`inspections_history`) batches. Cause 2 (meter): the
  page's Resource Timing does not observe the WASM worker's sync XHRs (and the
  data host sends no `Timing-Allow-Origin`).
- Hotfix (`d0e00d2`): removed `engine.open({ filesystem })` so DuckDB-WASM uses
  its default full-buffer file read; added a worker prelude that broadcasts
  completed XHR byte counts on a separate `BroadcastChannel` into `netBytes`;
  moved list pulse / run-length / place-rank reads to the background queue lane
  and removed the 4s background starvation jump ahead of foreground queries.
- Post-fix live check on `https://ohmycarrier.com/` (headless Chrome, cold
  profile, generation `20261228T013056Z-c3b98d561b88`, three sequential
  all-field searches):
  - `WERNER`: 18.6 s (meter 18.41 s), cumulative NET 249 MB (one whole
    `carriers_details.parquet` download).
  - `RADIO`: 14.2 s (meter 14.02 s), cumulative NET 421 MB (background
    `inspections_history` read once; search meter 14.02 s).
  - `SCHNEIDER`: 6.6 s (meter 6.20 s), cumulative NET 422 MB (~1 MB added).

A number here is a receipt for one generation, not a rule. The rule lives in the
linked `DATA-SEMANTICS.md` row; this file keeps the measurement that justified it.
Add a section when a rule is written or checked against real artifacts, and leave
the rule row pointing here instead of carrying the counts.

## Desk signals size — generation `20261211T114337Z-5348b3f70729`

- 1,136,752 rows, 11.26 MB, plus 129 KB of JSON.
- Replaces per-browser scans: 17.4 s + 64.45 MB (run table), 9.8 s + 72.4 MB (VIN
  counts and date window), 8.0 s + 48.6 MB (category stops).
- Rule: `DATA-SEMANTICS.md` → Desk signals (harvest-computed).

## Violation-code catalog match — generation `20261219T102107Z-3f5509caf860`, measured 2026-12-19

- `inspection_violations.parquet`: 13,696,335 rows with a code, 2,369 distinct
  punctuated codes; none of those strings equal an SMS catalog code.
- After the punctuation is stripped: 1,906 normalized codes, 1,909 punctuated codes,
  and 11,212,352 rows match a catalog code; 459 normalized codes, 460 punctuated
  codes, and 2,483,983 rows do not.
- Four stripped forms are written two ways on the inspection file.
- The same day's SMS file: 6,642,314 rows and 1,923 codes; every code has one BASIC
  and one group; 4 codes have two section texts; 197 codes have two severity weights.
- Rule: `DATA-SEMANTICS.md` → Violation code page.

## Reported mileage — generation `20261209T034446Z-e186067ea2f8`, measured 2026-12-08

- Profile rows (active and pending): 2,251,109.
- Mileage year 0 on 968,053 (967,064 of those have 0 miles; 989 have miles above 0);
  year 2009 on 14,653; year 2024 on 319,534; 2025 on 300,465; 2026 on 82,867.
- Among 8-digit MCS-150 dates in 2024 or later: 608,702 mileage years are one year
  behind the filing year, and 3,226 are 11 or more years behind.
- USDOT 578307: MCS-150 date 20260508, mileage year 2009, 1,883,000 miles.
- Rule: `DATA-SEMANTICS.md` → Reported mileage.

## Filing DIFF ledger — generation `20261219T102107Z-3f5509caf860`, measured 2026-12-19

- `changes.parquet`: 461,002 rows. Filing types with rows: MCS-150 date 33,736;
  power units 16,428; drivers 14,191; straight trucks 13,012; CDL 12,168;
  deactivation 9,315; mileage year 8,025; miles 7,842; reactivation 3,857;
  hazmat 3,709; operation 2,726; general freight 383; safety rating 210;
  status 128; household goods 114; property 108; private 106; passenger 8;
  enterprise 6.
- Common, contract, broker, BIPD, bond, cargo, and required BIPD have no rows on
  that file. That generation's ledger has no identity or contact rows: those fields
  were stored on the snapshot and not compared.
- Latest fleet new-value versus the current filing: power units 173 of 15,496
  mismatched, straight trucks 134 of 12,254, drivers 150 of 13,390, CDL 129 of
  11,494, miles 101 of 7,670.
- USDOT 2365562 currently files 4,500 drivers; the latest driver step is 4,500→450
  observed 2026-12-03.
- Profile-to-profile diff `20261216T230154Z-d9355bffd028` (2,273,326 rows) against
  `20261219T164343Z-0a6c770ebfac` (2,254,604 rows), measured 2026-12-20 by joining
  2,271,779 USDOTs present in both files: officer 1 differed on 3,444 rows,
  officer 2 on 2,674, email 2,433, street 1,182, ZIP 1,128, phone 1,089, MC 6,714,
  city 670, DBA 354, legal name 363, state 166, bus units 153, intrastate drivers
  1,655, bond required 455, cargo required 92, rating date 70, review date 68,
  review type 45, carship 37. Country, organization, and census add date differed
  on 0 of those joined rows. Those profile diffs are not ledger rows.
- Rule: `DATA-SEMANTICS.md` → Filing DIFF marks.

## Vehicle attributes — generation `20261226T071125Z-b8cbee84a6ca`, measured 2026-12-26

Measured 2026-12-26 on published generation `20261226T071125Z-b8cbee84a6ca` (`https://data.ohmycarrier.com/generations/20261226T071125Z-b8cbee84a6ca/data`) and on the local export of 2026-12-24.

- `ingest/build_carrier_vehicles.py` against the published `roadside_units.parquet` and `vin_decode.parquet`: 570,861 rows, 7,057,201 bytes, 2.8 s. Schema: `dot BIGINT, makes VARCHAR[], models VARCHAR[], years INTEGER[], trailer_bodies VARCHAR[], trailer_lengths INTEGER[], body_classes VARCHAR[]`.
- Predicate scans on that file: `list_contains(makes,'KENWORTH')` 113,067 rows in 0.012 s; `list_has_any(years, range(2020,2023))` 223,630 in 0.029 s; `list_contains(trailer_bodies,'BOX OR VAN ENCLOSED TRAILER')` 144,487 in 0.008 s; `list_has_any(trailer_lengths, range(50,54))` 162,579; a two-make `IN`-subquery filter 118,187.
- Artifact count vs browser count, measured 2026-12-26 on the same generation: artifact rows with a `KENWORTH` sighting **113,067**; joined to the A/P profile (`carriers_details`, `upper(trim(status)) IN ('A','P')`) **112,117** — the browser figure; **950** USDOTs have a KENWORTH sighting and no active/pending filing. The search never counts artifact rows directly: `vehicleClauses` emits `dot IN (SELECT dot FROM carrier_vehicles WHERE …)` (`carrierSql.ts`), so a vehicle filter counts profile carriers that have a matching sighting, and the delta is the join, not a lost row.
- Vocabulary from the produced file: 3,506 makes, 2,948 models, 29 trailer body classes. Top makes cover 96.3% of USDOTs at 20, 98.8% at 50, 99.3% at 100, 99.8% at 400. Models cover 82.0% at 50, 91.4% at 100, 96.5% at 200.
- Values contain commas (51,278 make occurrences, e.g. `TIMPTE, INC`), apostrophes, `&`, `+`, and `"`. No `|`. No lowercase. The URL list separator is `|`.
- `years` span 1980–2028; `trailer_lengths` span 8–60. 622 USDOTs have no years, 790 no makes, 256,990 no trailer_lengths.
- `vin_decode.parquet` (242,892 rows): make 207,154, model 178,720, model_year 209,437, trim 12,860, series 41,398, vehicle_type 210,205, body_class 179,752, gvwr 75,438, engine_model 52,107, fuel 66,188, drive_type 59,416, trailer_type 66,647, trailer_body 105,723, trailer_length 110,336, axles 122,968, plant_city 182,244, plant_country 186,938. `error_code` is blank on 0 rows. `error_text` top values: `'0'` decoded clean 149,148; `'7'` manufacturer not registered with NHTSA 22,451; `'8'` no detailed data 9,940; `'5,14'` 9,832; `'1,7'` check digit does not calculate 8,102; `'4,14'` 7,065; `'1'` 6,601; `'2,14'` 5,223.
- Recorded make vs decoded make, 17-character VINs with a recorded make (9,325,813 rows): exact 1,461,201, same-prefix family 5,586,274, different string 3,565,337, no decode 174,202. The large differences are abbreviation expansions, not competing manufacturers: FRHT 912,998, KW 350,721, PTRB 327,384, INTL 243,917, GDAN 174,894, HYTR 174,870, WANC 128,723, DODGE→RAM 63,015 (a real rename), VAN GUARD 52,940, WSTR 34,182, FONA 27,848. The abbreviation list was read from the top pairs, not exhaustively tested, and DODGE→RAM is not an abbreviation.
- Distinct 17-character roadside VINs 4,571,055; distinct VIN patterns 245,185; decode rows 242,892.
- Recorded unit type vs decoded `body_class`: recorded trailer and decoded non-trailer 3,426,519, recorded trailer and no body class 314,580. `body_class` is not a trailer indicator.
- Trailer body classes in the published file: BOX OR VAN ENCLOSED TRAILER 144,487; FLATBED OR PLATFORM TRAILER 99,501; DUMP TRAILER 33,281; GRAIN, CHIP, OR GRAVEL TRAILER 26,453; UTILITY TRAILER 17,596; TANK TRAILER 15,539; INTERMODAL CONTAINER CHASSIS OR TRAILER 11,794; OTHER TRAILER 9,162; CAR HAULER TRAILER 6,991; EQUIPMENT TRAILER 6,487; LIVE ANIMAL TRAILER 5,378; AUTO TRANSPORTER 4,653; INCOMPLETE TRAILER CHASSIS 3,964; LOGGING TRAILER 2,644; DOLLY 2,013; SPECIALTY TRAILER 1,650; SPECIAL PURPOSE TRAILER 1,619; CAMPING OR TRAVEL TRAILER 1,417; CONSTRUCTION TRAILER 788; BOAT TRAILER 778; POLE TRAILER 769; ROLL-OFF TRAILER 533; AGRICULTURAL TRAILER 373; LANDSCAPE TRAILER 315; MOBILE FACILITY TRAILER 162; CONCESSION TRAILER 105; SNOWMOBILE TRAILER 29; MIXER TRAILER 21; HOUSE TRAILER 9. No conestoga.
- duckdb-wasm 1.33.1-dev57.0: `list_has_any`, `list_contains`, `list_intersect`, `list_max`, `list_min` are present in `duckdb-eh.wasm`; the browser path was not exercised. *(superseded by the frozen-build run below — `list_has_any` executes in the browser build.)*
- Frozen-build verification, 2026-12-26, local Chrome against a static server serving `web/.output/public` from `bun run generate` (exit 0, 11.3 s) with a full mirror of generation `20261226T071125Z-b8cbee84a6ca` (all 145 `publication-manifest.json` files) plus the locally built `carrier_vehicles.parquet`:
  - `/?f=1&vehicle_make.in=KENWORTH` → chip `Make KENWORTH`, **112,117 matching carriers**, no query error.
  - `/?f=1&trailer_body.in=BOX OR VAN ENCLOSED TRAILER&vehicle_year.gte=2020&vehicle_year.lte=2022` → chips `Trailer body Dry van` and `Model year 2020–2022`, **101,964 matching carriers**.
  - Control `/?f=1&st.in=NE` → `State NE` chip; `/?q=Werner` alone → `438 matching carriers`.
  - `?q=…&f=1&<filter>` was dropped on load and `f` flipped back to `0` — reproduced identically on the live site (`ohmycarrier.com`), so pre-existing behavior, not a regression from the vehicle work. Bisected 2026-12-26 to the `q` branch of `applyUrlState` (`index.vue` L731–734). Instrumented rebuilt build showed the cause: Nuxt hydration transiently `replaceState`s the URL to `/`, `applyUrlState` read `f` from the empty `window.location.search`, while `queryParam('q')` fell back to `route.query`; `handleSearch` then encoded `f=0` from no predicates. Fixed in `1e80e85` with one `urlSearchParams()` helper that falls back to `route.query` only when the live search is empty. Verified on a rebuilt copy with the 2026-12-26 mirror: `/?q=Werner&f=1&st.in=NE` keeps `f=1` and the `State NE` chip, **20 matching carriers**.
  - iBrowse qa run `job_e6af95d2-4f0` (2026-12-26): the desk Make dropdown listed real makes (`FREIGHTLINER`, `PETERBILT`, `KENWORTH`, `INTERNATIONAL`, `FORD`, `UTILITY TRAILER MANUFACTURER`, `GREAT DANE TRAILERS`) and all five `Vehicles seen` composers (`Make`, `Model`, `Trailer body`, `Model year`, `Trailer length`) were present; that run's 404s were files absent from its partial mirror at the time.
  - Make dropdown vocabulary trigger, measured 2026-12-26 on the rebuilt build (pristine `web/.output/public`, 2026-12-26 mirror, fresh origin `127.0.0.1:4325`, temporary static server under scratch; `HEAD` answers without a body, ranged GET returns `206`): a beacon inside `getVehicleVocabulary` recorded **0 invocations** when the desk `Make` dropdown was clicked, and `vocab-start → vocab-url → vocab-ok n=3506` when `More` was clicked. HEAD wires `@click="loadVehicleVocab"` onto `<DeskSelect>` (`CarrierFilterBar.vue:613`) but `DeskSelect`'s trigger button is `@click.stop="toggle"` and `DeskSelect` has no `open` emit at HEAD, so the fallthrough click never reaches the root div. Workaround on HEAD: open `More` once, then the desk `Make` dropdown lists 60 capped options. Selecting `KENWORTH` there committed `?f=1&vehicle_make.in=KENWORTH`, chip `Make KENWORTH`, **50 shown of 112,117** — the same figure as the URL load.
  - Make dropdown vocabulary trigger, re-measured 2026-12-26 on the served probe build (static server under scratch with a timestamped request log; source edits 12:54:07 < served bundle 13:30, so the bundle carries the `@open` emit diff): a narrow iBrowse qa run `job_cc97e73a-9d7` on `/?q=kenworth&f=0` opened Filters, clicked the desk `Make` control once, and never opened `More` (verdict scope: no other control intentionally used). The log records exactly one cycle — `vocab-start` 20:32:24.761Z → `carrier_vehicles.parquet` HEAD/GET → `vocab-ok 3506` 20:32:25.409Z — inside the click step (20:32:21–20:32:30), with no request of any kind between the page load and that beacon; the post-click observation shows a `Find Make` input and make names (`FREIGHTLINER`, `PETERBILT`, `KENWORTH`, `INTERNATIONAL`, `FORD`, `UTILITY TRAILER MANUFACTURER`, `GREAT DANE TRAILERS`). HEAD measured 0 invocations for the same panel-open-plus-Make-click sequence, so on this bundle the vocabulary now loads from the `Make` control itself. A first, broader qa run (`job_371fddf2-7cb`) failed its Make click and recorded no beacon, which is why the check was re-run as a single-purpose job. Unverified in this run: `aria-expanded` before and after (capture reported unknown), the click's DOM timestamp, and the popup-scoped option count — 7 names were captured, the same seven as `job_e6af95d2-4f0`, against the 60 capped options measured earlier. The `@open` edits are still uncommitted in the working tree.
- Rule: `DATA-SEMANTICS.md` → Vehicle attributes.

## Weigh-station lookup parity — measured 2026-12-26

Measured 2026-12-26 against `/Users/flowmaster/Projects/ohmycarrier/data/raw/inspections.csv` (2.9 GB, file dated 2026-11-26) with DuckDB 2.0.0 and bun 1.3.14.

- Key parity: producer `regexp_replace(upper(trim(location_desc)), '\s+', ' ', 'g')` against `useStats.ts:normalizeStationText` (its source extracted byte-identically from the file and executed under bun), over every distinct raw `(report_state, LOCATION_DESC)` variant inside a group of at least 25 scale inspections: 4,868 variants → 4,769 producer keys = 4,769 client keys; 0 row mismatches, 0 client keys without a producer counterpart (a docket lookup would miss), 0 producer keys without a client counterpart. 9/9 edge probes pass (space/tab/newline/FF/CR edges, nbsp excluded from the collapse class, VT preserved).
- Why the client mirror is not `.trim().replace(/\s+/g, ' ')`: DuckDB `trim()` strips only space and nbsp and DuckDB's `\s` collapse class excludes VT and nbsp, while JS `.trim()` and JS `\s` strip and rewrite them — that variant would split one published station into two keys. 113,999 raw rows differ from trim alone, all whitespace-only.
- Regenerated 2026-12-26 with `python3 ingest/carrier_insights.py --only-inspection-analytics --raw-dir /Users/flowmaster/Projects/ohmycarrier/data/raw`: `inspection_analytics.json` 1,345.4 KB, `station_lookup` 4,769 keys, window 2023-11-26 → 2026-11-24 over 8,307,386 records; the same payload written to `web/public/data/inspection_analytics.json` and injected into both `stats/index.json` copies.
- Drift found before the regeneration: the standalone file was the 2026-12-01 payload (8,307,386 records) while the copy embedded in `stats/index.json` was from 2026-11-16 (window 2023-10-25 → 2026-10-23, 8,283,027 records); the app reads the embedded copy first, so the two files were serving different windows. The regeneration re-synced both to one payload.
- State-only locations in that file: 401,056 scale (`F`) rows record `LOCATION_DESC` equal to the report state (CA 210,004, TX 57,034, NM 35,190, NJ 25,931, NV 12,223); the producer excludes them from `station_lookup` and the docket labels them. Report state `US` covers 215,413 scale rows with normal place names (LAREDO TX 62,237, EL PASO TX 34,727, NOGALES AZ 26,033) that previously gained a `US` suffix in the place name.
- Checks run: `bun run typecheck` (tsc --build) passed, `bun run check:filters` passed, `bun run generate` passed (23 routes prerendered, exit 0). `bun run typecheck:vue` fails (exit 2, 224 errors). A detached worktree at parent commit `ee6d5ef` fails the same way (exit 2, 224 errors); the two error lists differ only by two line numbers in `CarrierDashboard.vue` and the `stats.vue` line shift, so every error predates commit `2ec0e0f` and none comes from this change.
- State-only code column: of the 401,056 state-only scale rows in that file, 349,081 carry a `LOCATION` code (e.g. CA `147` on 14,703 rows, `366` on 13,352). 290,295 of those rows have a `(state, code)` pair that names a station on non-state-only rows, so the station name is absent from the row, not unrecoverable; the docket tooltip now says the lookup keys on location text, not that no code exists.
- Rule: `DATA-SEMANTICS.md` → Weigh-station lookup.

### Browser DOM receipt — docket weigh-station lines

Measured 2026-12-26 in headless Google Chrome driven over DevTools Protocol (not a visual agent) against `web/.output/public` served with HTTP Range (`206`) from a temporary scratch server on `127.0.0.1:4361`, at the built bundle after the `useCarrierFleet.ts` `report_no` guard. Real `.docket` text read from the live DOM after `/?dot=…` loaded the record:

- DOT 4144225 — 6 rows, newest `2026-10-13 | OR | WOODBURN OR | Scale | Station 24-09 · 9,434 scale insp · 23.8% OOS · 34 min median | Top: MARKET EXPRESS LLC ×29`; other rows SC10 and SC72.
- DOT 2769112 — 5 rows, newest `2026-10-14 | CA | CA | Scale | State only — no station name`; tooltip reads `This history row records the location text as the state only. The published station lookup matches location text, so it cannot identify a station from this row.` A road row (`PINE GROVE CA`, `Road`) has no station line.
- DOT 3388136 — 14 rows, newest `2026-10-15 | US | BROWNSVILLE TX | Scale | Station USTX02 · 14,403 scale insp · 21.1% OOS · 41 min median | Top: AUTOTRANSPORTES ROMEDU SA DE CV ×1,039` (no `, US` suffix), other rows `VETERANS POE TX` station 3A401.
- Station tooltip in the DOM names `inspection_analytics.json · window 2023-11-26 → 2026-11-24` plus the per-station formula.
- Before the `useCarrierFleet.ts` guard the same DOM showed a `Binder Error: Referenced column "report_no" not found` banner in the docket header (the served `inspections_history.parquet` has only `dot,st,date,lvl,fac,loc,viol,oos,d_oos,v_oos,dur_min,gcvw`). After the guard the banner is gone in all three records.

### Generation alignment — state measured 2026-12-26

`web/public/data` is a symlink to `/Users/flowmaster/Projects/ohmycarrier/web/public/data`. The served `inspections_history.parquet` (sha256 `c2cc45a1…`, 79,745,593 bytes, 8,283,027 rows, `2023-10-25 → 2026-10-23`, measured directly with DuckDB on the symlink target) is byte-identical across `data/export/`, `data/processed/` and `web/public/data/` and matches `meta.json.sha256.inspections_history`. Two raw CSVs are present on disk in `ohmycarrier/data/raw/`: `inspections.csv` (2026-11-26, 2.9 GB; 8,307,386 rows, `2023-11-26 → 2026-11-24` — the generation the served `inspection_analytics.json` was regenerated from on 2026-12-26) and `inspections.csv.gz` (2026-10-22, 666 MB; 8,275,157 rows, `2023-10-22 → 2026-10-20`). Neither raw source matches the row count or date range of the served parquet — an earlier draft saying the source CSV was "no longer on disk" was wrong; what is missing is a raw file (or filtered slice of one) whose build reproduces `c2cc45a1…` byte-exact. Also note `meta.json` labels `dataset_version: "2026-11-24"` while the pinned parquet's max `date` is `2026-10-23`, and `inspection_analytics.json` is not listed under `meta.json.sha256`. Rebuilding `inspections_history.parquet` in place would overwrite the sibling project's live-served data and could not restore `c2cc45a1…` from either available CSV, so the lookup window (`2023-11-26 → 2026-11-24`) and the docket rows (`2023-10-25 → 2026-10-23`) remain from different source pulls. Key parity holds; the two figures are labeled with their own windows in the tooltip.

## Profile query Binder Error — measured 2026-12-26

Measured 2026-12-26 with the same engine the browser runs: `@duckdb/duckdb-wasm@1.33.1-dev57.0`, node-blocking entry `duckdb-node-blocking.cjs` with `duckdb-mvp.wasm` / `duckdb-node-mvp.worker.cjs`, against `web/.output/public/data/carriers_details.parquet` (153,276,045 bytes, 2,244,301 rows, 19 row groups) and `safety.parquet`.

- Symptom: in a static build served over HTTP (host `100.119.64.33:4361`, server log showing the browser GET of the full 153,276,045-byte file with status 200), every carrier search rendered "No Carriers Found" for USDOT 1419483, 2614459 and 820981. `handleSearch` catches the query error and writes `errorMessage`, and the results panel shows the empty state; no red banner appeared.
- Cause: `useDuckDB.ts:colExpr` wrapped `bipd_insurance_required` as `(c.bipd_insurance_required + 0)` on every profile query. `DESCRIBE` on the published artifact reports `bipd_insurance_required => VARCHAR` (the producer selects `NULL AS bipd_insurance_required` or `coalesce(nullif(trim(cargo_req), ''), 'N')`), so the expression is `+(VARCHAR, INTEGER_LITERAL)`.
- Reproduced in the WASM engine: the exact generated fast-path query (`matched` CTE over the 73 detail columns, `LEFT JOIN safety`, `LIMIT 50`) fails with `Binder Error: No function matches the given name and argument types '+(VARCHAR, INTEGER_LITERAL)'`; with the `+ 0` removed the same query returns 1 row in 165 ms (plain shape 422 ms): `{"dot":1419483,"name":"NEW LEGEND INC","bipd_required":"N"}`. The minimal probe `SELECT c.dot, c.name FROM carriers_details c WHERE c.dot = 1419483` also returns the row, so the file, the HTTP server and the WASM build were not the fault.
- Fix: `colExpr` now applies `+ 0` only when `DESCRIBE` reports an integer type for that column (`availableColumns` keeps a per-set type map in a `WeakMap`). A synthetic INTEGER column still takes the `+ 0` path (`SELECT (x + 0)` over `(5),(NULL)` returns `5, null`), so the PlainSkip workaround stays for older generations that stored `cargo_req` as INT32.
- Checks run after the fix: `bun run typecheck` (tsc --build) exit 0; `bun run check:filters` "filter guards hold" exit 0; `bun run generate` exit 0 (23 routes prerendered); the regenerated bundle contains `bipd_insurance_required\`&&ri(ni.get(t)?.get(n))?\`(${a}${n} + 0) AS ${i}\`:r?\`${a}${n}`.
- Rule: `DATA-SEMANTICS.md` → Insurance flags.

## Browser parquet reads over HTTP Range — generation `20261228T013056Z-c3b98d561b88`, measured 2026-12-28

Measured in one iBrowse session (`job_acf63eb3-8ff`, 1440×900 desktop, production
`https://ohmycarrier.com/`, 2026-12-28T04:48:59Z–04:49:52Z) at bundle deploy for
`62c3b93`, opened to `/?q=53467`. The network log is the run timeline
(`network.request` / `network.response` by `requestId`), not Resource Timing.

- Parquet requests with a URL on the data host: 523. `GET` 467 — **every one `206`**
  (462 DuckDB worker `xhr`, 5 app `fetch` probes). `HEAD` 56: 45 `200` (a HEAD has no
  body), 11 `206`. **No parquet `GET` returned `200`**; no full-file download.
- `GET 206` per file: `carrier_signals` 194, `carriers_details` 156, `changes` 25,
  `inspections_history` 22, `roadside_units` 14, `inspection_violations` 12,
  `carrier_shippers` 10, `violations` 10, `safety` 9, `vin_decode` 9, `trailer_seen` 6.
- The worker's first probe on each opened file is a `HEAD` (200 or 206), then range
  `GET`s. Before commit `62c3b93` the same site answered every opened file with a full
  `GET 200` (`carriers_details` 9.9 s, `inspections_history` 7.5 s,
  `roadside_units` 6.4 s in the 2026-12-27 session).
- Cause of the old full reads: `duckdb-wasm` reports `forceFullHTTPReads` as `true`
  when the option is unset (`WriteFileInfo`, `value_or(true)`). `connection.ts` now
  states `forceFullHTTPReads: false` beside `allowFullHTTPReads: true`.
- Not measured here: transferred bytes (timeline events carry no body size) and
  end-to-end search time. The run's own planner read 0 `.parquet` entries from
  Resource Timing, consistent with `Timing-Allow-Origin` being absent (owner action).
- Rule: `FEATURES.md` → DuckDB-WASM search in the browser; `CHANGELOG.md` top bullet.

## What the range reads transferred — iBrowse QA run `job_c14aedac-197`, 2026-12-28

Read from the run's `/story` telemetry (`stats.bytes`, `stats.hosts`, `stats.largest`,
`stats.slowest`) and the result-header text quoted by its planner. Bundle at run
start was `57c1c01`; deploy of `a577c0c` finished at 04:57:47Z, mid-run (neither
commit changes search SQL or `connection.ts`). Generation
`20261228T013056Z-c3b98d561b88`, `carriers_details.parquet` = 249,559,501 B, 180
columns, 69 row groups of 32,768 rows (~3.1–4.3 MB compressed per row group across
all columns), `dot` sorted ascending across row groups (row group 0 `1..377867`).
`cf-cache-status: DYNAMIC` on `data.ohmycarrier.com`.

| Sub-session | Session duration | Requests | Transferred bytes | Bytes from `data.ohmycarrier.com` | Reported on-screen result |
|---|---:|---:|---:|---:|---|
| sub-1 (`53467`, also visited `/report/` and reloaded) | 420.3 s | 3,393 | 332.6 MB | 283.6 MB (2,548 reqs) | `1 carrier · 17.26s` |
| sub-2 (`?q=WERNER`, submitted via search field) | 335.1 s | 2,467 | 917.6 MB | 900.0 MB (2,186 reqs) | `50 shown of 440 · 105.45s` |
| sub-3 (`?dot=53467`, record page) | 109.2 s | 961 | 112.1 MB | 100.3 MB (774 reqs) | — |

- In `sub-2` the `largest` responses are all `carriers_details.parquet` status `206`
  bodies of **16,777,216 B (16 MiB)**, with several slower responses of 4 MiB or 0 B.
- Largest DuckDB extension wasm fetches repeated: `parquet.duckdb_extension.wasm`
  (3,218,307 B) downloaded 5 times in sub-1 and 2 in sub-3 (extension cache not warm).
- Why so many bytes: `buildOptimizedProfileQuery` projects all 73 `DETAIL_COLUMNS`
  (`profileProjection` in `useDuckDB.ts`), so for a name `LIKE '%WERNER%'` across 69
  row groups DuckDB fetches those 73 column chunks. Sorting `dot` helps only the
  key lookup step, not the 73-column `matched` CTE scan. These are per-sub-session
  totals (including page opens and background panels), not a clean isolated-query
  baseline. Not independently recomputed from raw CDP logs (QA preset timeline
  endpoint returned 0 events).

## Controlled CDP baseline vs idle-prewarm build — 2026-12-28, generation `20261228T013056Z-c3b98d561b88`

Both sides measured in fresh headless Chrome profiles driven over DevTools Protocol
(`Input.insertText` + `Enter`, `Target.setAutoAttach` with `Network.enable` on
worker sessions) against `data.ohmycarrier.com` (`cf-cache-status: DYNAMIC` on
every range GET). Byte figures sum unique `(file, Content-Range)` spans from GET
`206` responses; HEAD requests carry 0 body bytes. The after run used a fixed
single-listener script and deduped `requestId` map; the earlier script attached a
second message listener and is only quoted after deduplication by `Content-Range`
(or from the app's own result-header text, which is unaffected). Local preview
served `.output/public` on `http://localhost:3000` (the origin whitelisted by the
data host's CORS policy) with `NUXT_PUBLIC_DATA_BASE_URL` pointing at the same
generation. One sample per scenario, not a 5-run distribution; network variance
to uncached R2 is large.

| Scenario | Before (prod `a577c0c` build) | After (idle prewarm + metadata cache) |
|---|---|---|
| Page idle before first search | engine not loaded (~0 Parquet GETs) | worker + 45 MB wasm + parquet extension + 6.9 MB Parquet range GETs finished during idle before any search |
| Cold DOT `53467` on-screen header | `1 carrier · 18.67s` | `1 carrier · 10.58s` |
| Cold DOT `53467` Parquet GET spans | 61.9 MB, 504 GETs, 12 files, plus 45 MB wasm + 6.4 MB extension inside the window | 59.75 MB, 476 GETs, 12 files; 0 wasm/extension bytes inside the window (loaded during idle prewarm) |
| Warm DOT `33418` header / Parquet MB | `1 carrier · 2.23s` / 16.8 MB | `1 carrier · 2.35s` / 16.85 MB (unchanged within noise) |
| Warm repeat `53467` header / Parquet GETs | not measured before | `1 carrier · 435ms` / 0 Parquet GETs (LRU result cache + metadata cache) |
| Cold `WERNER` on-screen header | `50 shown of 440 · 94.37s` | `50 shown of 440 · 82.97s` |
| Cold `WERNER` Parquet GET spans | 345.6 MB (`carriers_details` 331.2 MB, 692 spans) | 349.39 MB (`carriers_details` 335.1 MB) |

Receipts and limits of that comparison:
- What moved: `prewarmDuckDB()` (idle callback, max timeout 4 s) boots the shared
  DuckDB-WASM worker, loads its Parquet extension and reads one empty-result
  predicate (`WHERE dot = -1`) before the visitor submits a search. That removes
  the one-time WASM/extension fetch and compile (~2–8 s depending on network)
  from the measured search window, and `SET parquet_metadata_cache=true` +
  `SET enable_http_metadata_cache=true` avoids repeated footer reads.
- What did **not** move: `WERNER` still reads ~335 MB of `carriers_details` spans
  (all 11 searchable text columns plus `dot`/`mc` across 69 row groups, because
  `dot = X OR mc = X` / rank CASE defeat pruning and `mc` is unsorted). Parquet
  byte volume for cold DOT is unchanged: ~45 MB of that is the single-match
  record panel auto-expanding (`carrier_signals` 15 MB, `changes` 8.5 MB,
  `vin_plate_index` 7.3 MB, `inspections_history`, `inspection_violations`).
- Abort limitation verified in `duckdb-browser-eh.worker.js` 1.5.4: `cancelSent()`
  calls `duckdb_web_pending_query_cancel`, which cancels **pending** queries only;
  the wasm's `Connection::Interrupt()` is not exposed to JS. Passing an
  `AbortSignal` from `index.vue` therefore skips queued steps of a superseded
  search and discards a finished result (`AbortError` is not surfaced as a page
  error), but does **not** stop HTTP range reads already executing inside the
  running statement (measured: after replacing `WERNER` with `33418` at 2.5 s,
  `carriers_details` GETs continued for ~36 s before `33418` completed).


## Live production verification after deploy of `8417e03` — 2026-12-28

Same fixed CDP script, fresh headless Chrome profile against
`https://ohmycarrier.com/` (generation `20261228T013056Z-c3b98d561b88`), no pushes
during the run; one sample per scenario.

- Idle before first search: prewarm fetched the worker/wasm/extension and 144
  Parquet `206` GETs totaling 6.94 MB unique spans on `carriers_details.parquet`
  (0 full-file `200` GETs).
- Cold DOT `53467` after idle prewarm: header `1 carrier · 11.14s`; 59.75 MB of
  Parquet `206` spans (476 GETs, 12 files), zero WASM or extension bytes inside
  the search window — matching the local-preview result (`10.58s`, 59.75 MB).
- Warm DOT `33418`: header `1 carrier · 2.08s`, 16.85 MB Parquet spans.
- Warm repeat DOT `53467`: header `1 carrier · 506ms`, 0 Parquet GETs.
- Fresh navigation `?dot=53467` (record open, cold profile): header
  `1 carrier · 1.56s` (wall 9.25 s from navigation), 62.7 MB Parquet `206` spans
  across 12 files (record panel auto-expansion dominates the transferred bytes).


## Correction — idle prewarm Parquet query regressed real-world early searches (2026-12-28)

`8417e03` prewarmed with `SELECT dot FROM carriers_details.parquet WHERE dot = -1`.
That predicate is not true anywhere, so it still opens the Parquet footer and
scans column chunks: measured ~24 s (144 serial range GETs, 6.94 MB) on the single
serialized connection. A user pressing Enter during that window queued behind it:
reproduced on live Chrome with `53467` submitted 2 s after page load, header
`1 carrier · 26.79s` (worse than the 18.67 s pre-prewarm baseline). The CDP numbers
in the table above (10.58s / 11.14s) were measured *after* prewarm had already
finished, so they did not reflect a visitor searching immediately.

`0e21f49` removed the Parquet query from `prewarmDuckDB()`: prewarm now only boots
the worker/WASM/`engine.open()` connection, which never touches the query queue.
Re-verified on live production (`https://ohmycarrier.com/`) with the same 2 s delay:
header `1 carrier · 18.87s` (510 Parquet GETs, 63.2 MB, 0 full-file 200s).

Text searches like `radio` or `WERNER` in All fields are not in an infinite loop;
they issue ~1,200+ sequential HTTP Range reads (16 KB → 64 KB → 256 KB → 1 MB
column-chunk pairs per row group across 9 text columns and repeated passes for
WHERE + rank CASE + window count + 73-column profile fetch). Each round trip to
`data.ohmycarrier.com` (`cf-cache-status: DYNAMIC`) takes 80–400 ms, and duckdb-wasm
1.5.4 issues them one synchronous XHR at a time, producing 80–100 s totals.


## Production browser acceptance — iBrowse QA `job_6623e5fb-1bb`, 2026-12-28 21:25–21:29 UTC

Fixed prompt against `https://ohmycarrier.com/` (desktop 1440×900 and mobile 390×844),
read-only. Execution finished **blocked** (`TIMEOUT_PARTIAL`, 300 s budget): the run
did not reach `/embed/53467` or `/testpulse`, so this is a partial acceptance, not a
pass. Coverage: 11 of 14 steps verified (79 %). Console errors 0, warnings 0, network
failures 0, cancelled requests 13.

- **Check 1 — USDOT 53467 search: pass, with a latency finding.** Desktop submission
  from the home page did not render the result inside a 45 s wait; the shareable URL
  `/?q=53467&f=0` did render and showed `WERNER ENTERPRISES INC` with `1 carrier`
  (header read `1 carrier · 23.95s`). Mobile rendered the same result on the same
  search path. The loading widget read `Reading the carriers_details.parquet file ·
  21.01s · 18 MB/s · 238 MB of 238 MB · 100%`.
- **Check 2 — CSV export and snapshot receipt: partial.** The mobile toolbar `More`
  menu exposes `Export CSV (1)` and `Copy list link`; the page carries the receipt
  text `National counts from the published snapshot 2026-12-28` and the source range
  `fx4q-ay7w · 2023-12-15 – 2026-12-22`. The click on the export control could not
  be confirmed (the carrier record dialog was occluding it on the first attempt), and
  no downloaded CSV was inspected. Console showed no error.
- **Checks 3 and 4 — `/embed/53467`, `/testpulse?dot=53467`: not reached.** Both
  pages remain unvalidated in this run.
- **Finding F1 (major) — a single-carrier search downloads ~465 MB.** Each session
  transferred 464.6 MB desktop (278 requests) and 465.9 MB mobile (186 requests), led
  by `carriers_details.parquet` 249.6 MB (238 MiB) and `inspections_history.parquet`
  162.2 MB; the first requests took up to 15.8 s each and the first result appeared
  after ~24 s. This is the `d0e00d2` full-buffer read path (DuckDB-WASM
  `forceFullHTTPReads` left unset), and it is a per-session cost, not a warm-cache
  hit: the earlier range-read receipts (59.75 MB, 11.14 s cold; 63.2 MB, 18.87 s)
  measured a different engine configuration. Recorded as an open cost/latency item.
- **Finding F2 (minor) — mobile results page accessibility scan: 24 violations
  (13 high).** Viewport score 66. High severity per WCAG 2.5.8: `button.more` and
  `button.who-icon` at 22×32 px, `div.candle.has-oos` at 2.1×28 px, and
  `a.tdot-footer-file` at 89.8×17.5 px. Medium: skip link and search-filter/desk-tab
  buttons overlapping `button.pulse-jump`, buttons overlapping `div.candle.has-oos`,
  and `#tdot-mobile-drawer`, `div.tdot-road`, `div.search-stack` missing safe-area
  insets. Measured on the mobile results view after opening `More`.
- What the page itself displayed: `2.26M active + pending · Dec 28, 2026`, `2.29M
  inactive`, and the `2026-12-28` snapshot label on the national cards — consistent
  with the generation pointer `20261228T075339Z-d6c935b7edf6`.

## Phone tap-target re-measure — iBrowse QA `job_f9b2ab0d-9a2`, 2026-12-28 21:47–21:49 UTC

Second production QA pass after commits `d39db66`, `bc9f696` (24 px carrier-row
tools, `.omc-expand`, `a.row-link`, compact entity chip, address link). Executed
succeeded · QA `issues_found` · 6 findings · coverage 17/18 (94 %) · 0 console
errors, 0 warnings, 0 network failures, 7 cancelled requests. Screens: one
390×844 touch session for the results view, plus `/embed/53467` and
`/testpulse?dot=53467`.

- **The run measured the previous shell, not the new build.** The stylesheet the
  session loaded was `/_nuxt/pages.4LQx5aPp.css` (the `048ac38` build) and
  `CarrierIdentity.BSbkPsX1.css`, not the current `pages.DEkZbdUQ.css` /
  `CarrierIdentity.OQND8B-T.css` that `https://ohmycarrier.com/` serves with a
  cache-busting query. Both served files were verified by curl to carry the new
  rules (`.more{height:24px}` emitted **after** the 16 px base rule, `.row-link`
  `min-height:24px`, `.ec-chip.ec-compact` / `.ec-addr-main-link`
  `min-height:24px!important`, `.omc-expand` 24 px). The finding "tap-target fixes
  are not deployed" is therefore a stale-shell observation: the sizes it reported
  (button.more 22×32, omc-expand 85.8×22, row-link 13.2 tall, row-explain 22×22,
  fuel-candle 6.1×73, four 22×22 buttons, 27 warnings, viewport score 71) describe
  the 21:34 build. A follow-up fresh-load attempt (`job_9d4c7faf-653`, cache
  bypass) hit the time budget at 12 steps with the report unparsed — **the 24 px
  values for those elements are still unmeasured on a browser.**
- **F2 (major, still open) — horizontal overflow on the 390 px results view.**
  `div.stats-key-host.stats-key` right edge at 627 px, `button.desk-dex.desk-label-switch`
  at 398 px. `/embed/53467` also has an unintended horizontal scrollbar (elements at
  406 px and 398 px; needs-review C1).
- **F3 (major, new) — `/embed/53467` first load stays on "querying federal records…"
  for 45 s.** Direct re-navigation then rendered the snapshot; the
  `carriers_details.parquet` GET took 54,960 ms in that session. Console clean.
- **F4 (major, same as F1 in the first run) — bytes per session.** `carriers_details.parquet`
  249.6 MB fetched in all three sessions; per-session totals 454.7 MB (160 req),
  265.9 MB (60 req), 426.4 MB; largest response 55,430 ms.
- **F5 (minor) — contrast.** "Loading inspection history…" 4.22:1 (`--omc-chart-muted`
  `#6b7e89`), `a.row-link` "SAFER"/"census" 3.77:1 (`#059669`). Both colours changed
  this session to `#586e7c` (5.14:1 on `--omc-surface`) and `#047857` (5.48:1) —
  computed, not yet re-measured.
- **F6 (minor) — `/testpulse?dot=53467` renders the full WERNER history (18,169 rows,
  6 inactive days, 2025-12-20 → 2026-12-22) with 0 console errors and 0 network
  failures, while the data-check banner still says "FMCSA data server is temporarily
  unavailable — retrying automatically".** The banner mirrors
  `data.ohmycarrier.com/data/harvest-status.json` (last failure 21:20:30Z,
  `rate_limit`); the page data comes from the last complete snapshot.
- **Verified:** DOT 53467 row renders at 390×844 without tapping `More`; after
  reload `/embed/53467` shows `Dataset as of 2026-12-28T07:47:42+00:00.` and the
  `2009-2010` vintage label with no console error; `/testpulse` console and network
  clean. **Not verified:** `button.who-icon` size, row 3-dot buttons,
  `.workspace-tools-panel` scrollWidth (DOM measurement steps returned
  "unavailable"), and the `More` tap itself (forbidden in this run).

## Phone results view confirmed on the fresh build — iBrowse QA `job_14b39c3f-bd5`, 2026-12-28 21:56 UTC

Single-page run on `https://ohmycarrier.com/?q=53467&x=2&f=0` at 390×844 touch.
Executed succeeded · QA `issues_found` · 5 findings · coverage 4/4 (100 %) · 0
console errors, 0 warnings, 0 network failures.

- **20 `touch_target_too_small_aa` violations reported**, down from 27: **19 are
  `button.fuel-candle` (6.1×73 px, weekly diesel chart)** and one is
  `a.obs-desk-src` (167.9×14 px). `button.more`, `button.omc-expand.on-pulse`,
  `a.row-link`, `button.row-explain` and the 22×22 buttons are not reported, and
  the viewport score is 74 (was 66). **Chunk identity caveat:** this run did not
  report which `entry.*.css` / `pages.*.css` it loaded; assigning it to
  `pages.C6SvUYSO.css` was an inference, not an observation. The later
  `job_03e0a6f5-155` is the run that names `pages.C6SvUYSO.css` explicitly.
- **Still open on that page:** the fuel candles (no tap action — changed this
  session to non-focusable marks in a `role="img"` plot, with an `sr-only` list of
  every weekly value), `a.obs-desk-src` (min-height 24 px added), five
  `touch_targets_overlapping_spacing` on the candles and a footer link, three
  `safe_area_inset_missing` (`#tdot-mobile-drawer`, `.tdot-road--top`,
  `.search-stack`) — the drawer and search-stack rules already carry the insets in
  the inspected CSS and the top road bar got `env(safe-area-inset-top)` this
  session, so the inspector may be reading the shorthand; not resolved either way.
  One contrast finding: `li.note` 4.28:1 on `#627b8a` (changed to `#57707e`,
  5.22:1 on white — computed).
- **Bytes unchanged:** 454.7 MB in 159 requests; `carriers_details.parquet` 249.6 MB
  (11.5 s), `inspections_history.parquet` 162.2 MB (8.6 s).

## Fresh shell verified by chunk name — iBrowse QA `job_03e0a6f5-155`, 2026-12-28 22:03 UTC

`https://ohmycarrier.com/?q=53467&v=3&f=0`, 390×844 touch, service worker + Cache
Storage cleared before the first navigation. Executed succeeded · QA
`issues_found` · 4 findings · coverage 9/10 (90 %) · 0 console errors, 0 warnings,
0 network failures.

- **Chunks loaded:** `entry.PE9Felc8.css`, `pages.C6SvUYSO.css`,
  `CarrierIdentity.OQND8B-T.css`, `BxTqFagA.js` — the `8a5d5c8` build. No
  stale-shell ambiguity this time.
- **Touch targets:** 2 violations, `a` 41.3×18.2 and `button.net` 65.2×18.2 (the
  footer "Status" link and the network meter). The 19 `button.fuel-candle` marks
  are gone: the non-interactive `<span>` marks with the `sr-only` value list
  replaced them. No overlap findings.
- **Overflow still present:** `div.stats-key-host.stats-key` right edge 627 px and
  `button.desk-dex.desk-label-switch` 398 px at 390 px — the `d0ab2af` clamp
  (`statsKeyInset`) did not hold because the host is still laid out inside a
  non-wrapping `.view-row`; the row now wraps at ≤720 px and the inset is 0 on a
  phone (this commit).
- **Safe-area flags:** `#tdot-mobile-drawer` (bottom), `div.tdot-road--top` (top),
  `div.search-stack` (left). The drawer already sets `padding-bottom:
  env(safe-area-inset-bottom, 0px)`; top bar got `env(safe-area-inset-top)` and
  the search stack left/right insets in this commit; the drawer flag is
  unexplained (the detector may not accept the shorthand).
- **Bytes:** 454.7 MB in 160 requests; `carriers_details.parquet` 249.6 MB (22.4 s),
  `inspections_history.parquet` 162.2 MB (10.4 s), `roadside_units.parquet` 8.3 s.
  In this log `carriers_details.parquet` is fetched **once** (`GET` at t=4111 ms,
  22.4 s) plus HEADs for freshness; the next `GET`s are `safety.parquet` 676 ms and
  the history file once. The 454.7 MB is the size of the files themselves, not a
  duplicate download — the earlier double-fetch hypothesis is not supported by this
  session.

## Post-wrap run did not verify the overflow fix — iBrowse QA `job_f250ff4a-bd1`, 2026-12-28 22:11 UTC

`https://ohmycarrier.com/?q=53467&z=5&f=0`, 390×844 touch, service worker and
Cache Storage cleared, loaded after deploy `014fcae` (run `52395500217`).
Executed succeeded · QA `issues_found` · 4 findings · coverage 7/7 (100 %) · 0
console errors, 0 warnings, 0 network failures.

- **The stylesheet and overflow DOM probe returned empty arrays and zero
  bytes**; the viewport inspector emitted no `touch_target_too_small_aa` result.
  The report says so under "Not verified". So the row-wrap overflow fix and the
  24 px footer targets from `014fcae` are **not confirmed in the browser** on
  this run — missing evidence, not a pass.
- Measured: 454.7 MB in 159 requests; `carriers_details.parquet` 10,277 ms,
  `inspections_history.parquet` 7,829 ms, `roadside_units.parquet` 6,411 ms
  (`roadside_units.parquet` GET aborted, `carrier_signals.parquet` HEAD aborted,
  `vin_decode.parquet` HEAD aborted).
- `safe_area_inset_missing` again on `#tdot-mobile-drawer` (bottom),
  `div.tdot-road.tdot-road--top` (top), `div.search-stack` (left) even though
  the deployed `entry.B9gu3MqO.css` carries `padding-top: env(safe-area-inset-top,0)`
  on `.tdot-road--top` and `padding: 4px calc(12px + env(safe-area-inset-right,0px)) 2px
  calc(12px + env(safe-area-inset-left,0px))` on `.search-stack`, and the drawer
  has `padding-bottom: env(safe-area-inset-bottom,0px)`. Detector appears to
  ignore the shorthand; unresolved.
- 2 `touch_targets_overlapping_spacing` on unlabeled `a` elements (previously
  reported on the footer links); which anchors is not identified.

Earlier the same afternoon, `job_1e08d76a-3ac` (resumed after the server reload,
16/18 steps) inspected the `8a5d5c8` build and reported 20 compact
`div.candle.has-oos` marks at 2.1×28 px as `touch_target_too_small_aa`
(`5c54740` makes compact pulse candles non-focusable chart marks with a hidden
per-slice list; unmeasured after deploy).

## Compact-pulse mobile QA blocked — iBrowse `job_4bd5e6af-be6`, 2026-12-28 22:18 UTC

`https://ohmycarrier.com/testpulse?dot=53467`, 390×844 touch, fresh load. Execution
`blocked` (time budget), QA `inconclusive`, 0 findings parsed, 6/6 steps,
accessibility score 65, 0 console errors, 0 network failures, 105 requests.
Its network log shows `entry.B9gu3MqO.css`,
`pages.BM4Y1baE.css`, `InspectionPulse.xgPVT-Ai.css`, `testpulse.DwQZMx0T.css`
(the `014fcae` build) plus one `carriers_details.parquet` GET (12.7 s) and one
`inspections_history.parquet` GET (10.3 s). The run therefore predates the
`5c54740` compact-pulse change on the live host; it does not verify it.

## Compact-pulse QA crashed on missing Nuxt chunks — iBrowse `job_135e1326-caa`, 2026-12-28 22:24 UTC

`https://ohmycarrier.com/?q=53467&x=9&f=0`, 390×844 touch. Execution `blocked`,
QA `issues_found`, coverage 8/12 (67 %), 27 console errors, 22 network failures.

- The run started 22:19 UTC; Pages deployments for `50774ab` and `52327a1`
  finished 22:16 and 22:21:17 UTC. Its loaded HTML referenced
  `/_nuxt/BmP_BgpL.js`, got 404 on import, and the app showed its 500 page
  ("Failed to fetch dynamically imported module"). Checked 22:25 UTC: the
  current `index.html` still references `BmP_BgpL.js` and `GET /_nuxt/BmP_BgpL.js`
  now returns 200, so the 404 was transient, consistent with a page served
  mid-deploy. That timing is the likely explanation, **not a proven one**; a
  settled-build run is in progress.
- Still measured during the session: 287.4 MB in 1,289 requests,
  `carriers_details.parquet` 249.6 MB in 38.3 s.
- Nothing about the compact pulse (DOM, focus, Enter toggle, 390 px overflow)
  was verified: the results row never rendered.

## Settled-build compact-pulse mobile check — iBrowse `job_d2e3f97b-4f0`, 2026-12-28 22:29 UTC

`https://ohmycarrier.com/?q=53467&f=0`, mobile 390×844, one fresh results
session. Executed succeeded · QA `issues_found` · 15/15 steps · 0 console errors,
0 warnings, 0 failed requests (5 cancelled) · viewport score 76.

- **Keyboard/pointer behavior verified:** DOT 53467 row and `.row-pulse` became
  visible. Pressing Enter while `.pulse-slot` was focused expanded the row;
  URL remained `https://ohmycarrier.com/?q=53467&f=0`. Clicking `.pulse-stage`
  collapsed the row; URL stayed unchanged.
- **Not verified by this run:** the role/label, `.candle` count and attributes,
  hidden list, focusable descendant dimensions, CSS bundle names, overflow
  edges, and the `aria-expanded` value before Enter. The extraction returned
  empty fields while the pulse still showed "Loading inspection history…".
  Do not claim these checks passed.
- **Measured transfer:** 715.5 MB / 208 requests in the session. Largest files:
  `carriers_details.parquet` 249.6 MB (37.955 s), `inspections_history.parquet`
  162.2 MB (13.437 s), `inspection_violations.parquet` 134.9 MB (13.532 s),
  `violations.parquet` 54.5 MB (5.710 s), `vin_plate_index.parquet` 33.3 MB;
  `roadside_units.parquet` GET 33.001 s. Unlike the 22:24 run, all application
  assets loaded; the 22:25 network log identifies `entry.iMQoJQlI.css`,
  `pages.CFsQtsQt.css`, `InspectionPulse.wvpcIYNo.css` (these names are from the
  QA network log, not the failed DOM extraction).
- **Mobile findings remain:** 15 close/overlapping touch-target pairs, 3
  safe-area flags (`#tdot-mobile-drawer`, `.tdot-road--top`, `.search-stack`),
  and 9 occluded-control warnings; no `touch_target_too_small_aa` violations
  or contrast warnings. The automated inspector marked no accessibility
  violations, but those separate geometry findings are still open.

## Embed first-load mobile check — iBrowse `job_af1a92e8-4a6`, 2026-12-28 22:32 UTC

`https://ohmycarrier.com/embed/53467`, mobile 390×844, one page load after
clearing service worker and Cache Storage. Execution succeeded · QA
`issues_found` · 8/8 steps · 0 console errors, 0 warnings, 0 failed requests
(3 cancelled) · 1 major finding.

- **Rendered card:** WERNER ENTERPRISES INC as a bold heading, KPI cells
  (Power Units 9863, Drivers 9107, Inspections 24M 12238, Violations 24M 8119,
  Crashes 24M 685, Safety Rating Satisfactory), both Tractor Fleet and
  Observed Shippers resolved, no loading lines left.
- **Loading copy observed:** `Loading tractor records…` and `Loading shipper
  records…` before the panels resolved. No horizontal overflow at 390 px.
  The 406 px embed overflow inherited from an earlier 2026-12-28 run was not
  reproduced here.
- **Transfer/speed:** 265.9 MB in 59 requests; `carriers_details.parquet`
  249.6 MB, GET 13,226 ms (network log) / 13,696 ms (browser summary).
- **Not verified:** the elapsed time from navigation start to the carrier name
  becoming visible, whether the core card appeared before the optional panels,
  and the shipper GET duration. The run captured only post-load states; do not
  claim the `panelsLoading` gating was visible in action.

## Category-gap precompute — generation `20261228T075339Z-d6c935b7edf6`, measured 2026-12-29

- Inputs for that generation downloaded to scratch and verified against the
  manifest (`db68b215…`): `roadside_units.parquet` 120,027,827 B,
  `carriers_details.parquet` 249,559,485 B, `safety.parquet` 7,747,973 B,
  `vin_plate_index.parquet` 33,272,899 B, `category_pool.json` 108 B.
- `build_desk_signals.py` (source SHA-256 `33347dbcbbff…`) ran in 11.3 s,
  previous run 10.6 s. `carrier_signals.parquet` 24,022,495 B against the
  published 17,988,580 B — +6,033,915 B (+33.54%) — same 1,137,907 rows,
  21 added columns (7 `gap_*` values plus 14 pool/readiness/receipt columns).
- Independent recomputation from the raw Parquet files of the seven browser-
  semantics values (same stop key, floor-of-5 shrink, half-up rounding,
  suppression pair) checked 5,551,462 gap cells: 0 mismatches, 942 suppressed
  rows, 0 unexpected non-null gaps on ambiguous duplicate filings.
- Not covered: missing/invalid pool or VIN producer branches, duplicate-filing
  browser fallback in a live browser run, and production deployment.

## Fleet summary precompute — generation `20261228T075339Z-d6c935b7edf6`, measured 2026-12-29

- Same verified inputs: `roadside_units.parquet` 120,027,827 B SHA-256 `6b46e6f9…`
  and `vin_decode.parquet` 3,625,607 B SHA-256 `466d1c74…`.
- `build_fleet_summary` via `build_carrier_vehicles.py` (source SHA-256
  `19c4c175…`, before=after): 10.58 s, output
  `carrier_fleet_summary.parquet` 23,134,115 B SHA-256 `77bf531e…`,
  571,803 DOT rows, 5,685,811 selected sightings, 28 carriers at the 5,000-row
  cap, cutoff 20240101. Schema: dot, cutoff, total, distinct_vins,
  roadside_sha256, roadside_bytes, decode_sha256, decode_bytes, makes,
  models, years, roadside_types, decoded_vehicle_types, decoded_body_classes.
  `verify_fleet_summary` accepted the artifact against the two inputs; a
  legacy summary without receipt columns and a summary with an altered decode
  receipt were rejected.
- Independent comparison on 1,315 uncapped carriers (552,117 rows; sample
  hash(dot)%571=0 or total>=1000): zero differences in totals, distinct VINs
  and all six grouped fields.
- Capped carriers (28 with `total = 5000`, cutoff 20240101): every one has a
  boundary tie on its 5,000th row's `ymd` (7–38 rows share that date), so the
  row chosen by the 5,000th slot depends on the query plan. Independent
  recomputation of the same `row_number() OVER (PARTITION BY dot ORDER BY ymd
  DESC)` window agreed on totals for all 28 and on `distinct_vins` for 27;
  USDOT 354406 differed by 2 (3,986 vs 3,988) across a 31-row tie at
  20251103. That is why the browser treats `total >= 5000` as unavailable
  (`capped`) and leaves those carriers to the full roadside drilldown.
- Not covered: full browser execution, presentation ordering/percentages,
  publication/staging runs, and production deployment.

### Cold-lookup profile — summary vs roadside drilldown, measured 2026-12-29

Local DuckDB (native, CLI) against the scratch QA mirror
`fleet-qa-mirror-3/data` (under the Flomaster scratch dir) — the same verified
generation inputs as the fleet summary above. Warm OS page cache; **not** a
browser or duckdb-wasm measurement, and no network transfer is included.

- Summary lookup `WHERE dot = 4259916`: 1 row, 2.4 ms. `dot = 3706`: 1 row,
  1.1 ms; a repeat of the same query 15.5 ms (statement/plan noise, not a cache
  miss — both are sub-20 ms). A later re-run of the same single-dot lookup gave
  17.2 ms, so these are order-of-magnitude receipts (single-digit to tens of ms),
  not a stable benchmark.
- Roadside per-dot DNA drilldown (`roadside_units` filtered to one USDOT,
  4259916): 80 rows, 20 distinct VINs, 8 makes, **8.8 ms**.
- Full-file scans for contrast: `roadside_units.parquet` — 5,839,206 rows
  (5,838,364 with a non-null VIN), read in 29.6 ms; `carrier_fleet_summary.parquet`
  over all 571,803 rows 1.0 ms (a re-run read it in 0.46 ms; the roadside
  full scan re-ran at 3.6 ms). Both
  are page-cache reads of local files, so run-to-run spread is large.
- Capped carrier USDOT 3706: its summary row reads `total = 5000`,
  `distinct_vins = 3693` in 2.2 ms — the artifact stores the capped window, which
  is why the browser marks `total >= 5000` unavailable (`capped`) instead of
  presenting it as a fleet total.
- First probe attempt failed on a wrong column name (`usdot` → `dot`) and was
  corrected; only the corrected timings are receipts.

### Open-record path audit — no automatic roadside scan, 2026-12-29

Static caller audit (symbol blast plus grep over `web/app`) of every function
that can read `roadside_units.parquet`, so the record panel is checked for a
scan that is not a user drilldown:

- `fetchCarrierFleetDNA` — the full roadside read. Callers: `CarrierRecordRow`
  `loadFleet` (`web/app/components/CarrierRecordRow.vue:75`), reached only from
  the `@load-fleet` binding at line 247, which the Fleet block emits from the
  `Load historical equipment` button (`lab/SemanticCarrierRow.vue:750-756`) and
  from the `Equipment` button when the summary is absent
  (`lab/SemanticCarrierRow.vue:777`). Second caller `CarrierDetails.vue:115`
  `loadFleetDNA`, auto-called from `onMounted` — `CarrierDetails.vue` and
  `CarrierCard.vue` are imported by no page (only by each other and comments),
  so that automatic path is not on any rendered route.
- `fetchRoadsideUnitsForSearch` — from `useDocketInspections.searchWhere`
  (`app/composables/useDocketInspections.ts:206`), reached only under
  `if (query)` in `loadDocketPage` (line 234): the docket search box has text.
  An empty docket query never reads roadside.
- `fetchTractorsForDates` — one caller, `CarrierDashboard.loadDocketUnits`
  (line 131, `unitsState` starts `idle`), bound to `@load-units`
  (line 199): the explicit docket unit button.
- `fetchTopTractorModels` — one caller, `pages/embed/[dot].vue:68` `loadEmbed`:
  the embed route, not the search page's record panel.
- Summary-first order on the open path: `CarrierRecordRow.start()` queues
  `loadFleetSummary()` before the docket work (lines 162-167).

Browser corroboration, iBrowse `job_6d520de9-ed1` desktop sub-1 (196 requests,
record opened by the single-match auto-open): `carrier_fleet_summary.parquet`
HEAD + `GET 200` at t=16474/16482 ms (889 ms), and **zero**
`roadside_units.parquet` requests in the whole session. The same log does show
`trailer_seen.parquet` `GET 200` (164 ms) during the record open — a different
artifact, not `roadside_units`, and not audited here.

Probe receipt caveat: the fallback counters in
`web/app/composables/useCarrierFleet.ts` (`summaryMs`, `dnaMs`, `unavailable`
by reason, `fullLoads`, `fullLoadsAfterUnavailable`) had **no reader** — they
were incremented and never read by any module, so no browser session could
observe them. They are now published on the tab as `window.__fleetLookupProbe`
(same file, next to the state) so a session can read the counters; the object
holds timings and counts only. Until that build was served, "counted fallback
observability" was a claim about write-only state, and it is reported here as
such rather than as a working receipt.

Not established by this audit: a browser run that reads
`window.__fleetLookupProbe` after an explicit drilldown, and the four
fail-closed branches (missing / unverified / capped) on the mirror servers.

## Server desk search parity and concurrency — generation `20261228T075339Z-d6c935b7edf6`, measured 2026-12-29

- Pinned inputs in scratch: `carriers_details.parquet` 249,559,485 B,
  `safety.parquet` 7,747,973 B, `inspections_history.parquet` 162,231,206 B,
  `roadside_units.parquet` 120,027,827 B, `carrier_signals.parquet` 17,988,580 B,
  `inactive_census.parquet` 154,324,218 B. `vin_plate_index.parquet` was **not**
  downloaded, so the VIN/plate path was not exercised.
- Parity method: `scripts/query_api.py` and `scripts/desk_search.py` capture the
  final `SELECT` SQL for a desk URL, replay it in `@duckdb/duckdb-wasm`
  1.33.1-dev57.0 (`duckdb-node-blocking`, Node 22.22.3), and compare the returned
  `dot` sequence and `match_total` with the server's answer.
- 21 desk URLs: exact key (`q=53467`, `q=MC 653914`), text (`q=WERNER`,
  `q=WERNER&search_field=name`, `q=JOHN&search_field=officer`), 8 sorts
  (carrier/dot/fleet/crash/safety/last_insp/filepoints/mcs150), 3 presets
  (unrated, history_profile, gap_level_3), board steps (run=clean 5,
  gap=vehicle_oos_rate 5.0), and combined filters (`st.in=TX&power_units.gte=10`,
  `safety_rating.in=N`, `crash_total.gte=5`, `insp_total.gte=100`).
- 17 of 21 matched dot-for-dot and total-for-total in duckdb-wasm. 4 raised
  `Error: Not implemented Error: PlainSkip not implemented` **in the harness**
  when the server's SQL was replayed through duckdb-wasm in Node (repeatable,
  unchanged by LIMIT 5 vs 50, wrapping, or removing ORDER BY); three of those
  were `paged`-CTE plans and one an ordered text match. This is a cross-engine
  replay limitation, **not a product defect**: the server path runs native
  DuckDB, and the browser path runs the browser's own SQL. For those 4 an
  independent native DuckDB query reproduced the same dots and totals
  (53467 → [53467]; MC 653914 → [1797219]; TX name sort → [3849345, 3871536,
  2908482, 2944974, 1109584] total 41424; insp_total ≥ 100 → total 117,
  all 5 returned dots in the matching set).
- Server answer for the same four shapes, measured against the build's own
  `web/.output/public/data` (job `job_09ec6ba6-a3e` for the browser side):
  `q=MC 653914` → 1, NIKO KNEZEVIC; `q=TRUCK&st.in=TX&sort=carrier&order=asc` →
  41424, first rows 0-2 TRUCKING LLC / 07ANAYA TRUCKING LLC / 1 2 3 TRUCKING INC;
  `q=TRUCK&f=1&insp_total.gte=100&st.in=TX` → 117; `q=53467&sort=dot&order=asc`
  → 1, WERNER ENTERPRISES INC.
- Covered: a live browser page run against a configured server (job
  `job_3738ec4b-a2c`), the WASM fallback path (job `job_4a8c51da-157`), and the
  plate/VIN fast paths (plate 3/3 exact; VIN 8/10 exact — the 2 misses are DOTs
  present in neither `carriers_details` nor `inactive_census`, so `total 0` is
  correct). Still open: the 503 busy branch seen by a browser, the report-number
  fallback, and `/api/carriers` legacy parity beyond one lookup.
- Concurrency (`scripts/load_probe.py`, mixed 6-URL desk workload, 24 requests per
  round, server `QUERY_MAX_ACTIVE=10`, `QUERY_MAX_QUEUE=40`, `QUERY_WAIT_MS=5000`
  on a 10-CPU / 16 GB macOS host, loopback, files in page cache): c=4 p50 814 ms,
  p95 4167 ms, 2.64 req/s; c=10 p50 1713 ms, p95 7472 ms, 2.72 req/s; c=16 p50
  2609 ms, p95 6638 ms, 3.03 req/s; c=24 p50 2885 ms, p95 7373 ms, 3.03 req/s,
  all HTTP 200. Throughput flattens at about 3 req/s; latency grows with
  concurrency, so the wall is CPU on this snapshot, not the slot count.
- Admission at `QUERY_MAX_ACTIVE=4`, `QUERY_MAX_QUEUE=16`: c=16 with 32 requests
  produced 17×200 and 15×503, p95 3837 ms. With `QUERY_MAX_QUEUE=0`,
  `QUERY_MAX_ACTIVE=8`: c=10 produced 8×200 and 8×503, 503s returned in ~3.5 ms.
- `/api/load` sampled every 150 ms during the c=16 load traced
  `low(0,0) → high(10,6) → high(10,0) → medium(7,0) → low(4,0) → low(0,0)`,
  with the `high`-by-ratio and `medium` thresholds firing as configured.
- Not covered: a VM run (Hostinger or equivalent), cold page cache, sustained
  multi-minute load, and RAM headroom under higher slot counts.

## Server-first search in a real browser — static build, measured 2026-12-29

- Build: `NUXT_PUBLIC_SERVER_SEARCH_URL=... bun run generate`, served statically
  (iBrowse QA jobs `job_3738ec4b-a2c` server path, `job_4a8c51da-157` fallback
  path; desktop 1440×900). Query API on `0.0.0.0:18790` against the pinned
  2026-12-28 generation.
- **Server path** (`?q=53467`): search meter read `1 carrier · 245ms · server`,
  load pill read `Shared server ready`, and the row was WERNER ENTERPRISES INC
  USDOT 53467, "Showing 1". The API log shows the browser's own requests
  (`100.70.158.21`): `GET /api/search?q=53467&limit=50&offset=0` → 200,
  `GET /api/search?q=53467&search_field=dot&limit=50&offset=0` → 200,
  plus 20 `GET /api/load` polls. 7 searches, all HTTP 200.
- **Fallback path** (build pointed at `:18999`, connection refused): search meter
  read `1 carrier · 9.43s · in browser`, the line under the search bar read
  "Shared server is busy or unreachable — this search ran in your browser.", and
  the same WERNER row rendered with "Showing 1". No load pill, because the server
  never answered `/api/load` — correct: unknown load is not shown as a level.
- The `search_field=dot` request above shows the webapp sends the scoped field,
  closing the parity gap where the desk URL never carries it.
- Not covered: the `503`/busy branch (only connection-refused was exercised),
  and the first two dev-server attempts failed on a stale cached Vite module
  graph (`entry.js` served as `text/css`); the static build served
  `application/javascript` and is what these receipts describe.
## Identity-gate negative fixtures and browser staging attempt — 2026-12-29

- `scripts/query_api.py::pin_data_dir` refused malformed/missing `generation.json`,
  selector/receipt digest mismatch, missing required dependency, a dependency
  present on disk but absent from the receipt, a receipt-listed file missing from
  disk, and altered dependency bytes. A receipt that legitimately omits an
  optional dependency accepted and pinned; mutating the source directory after
  startup left the private pinned copy unchanged. These were fixture-directory
  calls, not a deployed-service test.
- Browser staging against a build whose query URL was reachable and whose
  selector/receipt were on an origin that blocked CORS: the page displayed
  "Shared server skipped: this page could not verify its selected dataset
  generation and receipt." and did not call `/api/search`. Local HTTPS staging
  reached the selector over TLS but the remote iBrowse browser rejected the
  self-signed certificate. This is a verified fail-closed UI response, not a
  matching-identity parity pass.

## Staging parity on matching identity and the mismatch gate — 2026-12-29

Staging only: static build served through `hybrid-parity/combined_server.py` on
loopback, `scripts/query_api.py` pinned to the 2026-12-28 generation
`20261228T075339Z-d6c935b7edf6` (receipt
`db68b215232ab269c43b8afda5d1e49200868f0f3805db1c1e355ddd7f7578d8`), reached by a
temporary Cloudflare tunnel. No VM service was restarted or deployed.

- **Client identity mapping fix.** `web/app/composables/useServerSearch.ts`
  required `manifest_sha256` while `generation.json` carries
  `publication_manifest_sha256`, so every search skipped the server. The
  selector now maps `generation`, `publication_manifest_sha256` and
  `data_base_url` into the receipt identity before validation.
- **Matching-identity browser path** (iBrowse QA `job_da931e6e-c9e`, desktop:
  `MC 653914`): `/api/search` → 200, `publication-manifest.json` → 200.
  Visible status `1 carrier · 1.18s · server · Shared server ready`, "Showing 1",
  row `NIKO CAR TRANSPORTATION / DOT 1797219 / MC 653914` (the search row and
  record panel both name USDOT 1797219). One search reached the server; the
  desktop session's later full-record readers still downloaded the browser
  parquet files, which is the existing staged-detail path, not a server search.
- **Server response parity** (loopback `GET /api/search`, same pinned
  generation and receipt). `MC 653914` → 200, total 1, row dot 1797219 / mc
  653914 / `NIKO KNEZEVIC`, matching a direct DuckDB read of
  `carriers_details.parquet` for `mc='653914'`. `NIKO` → total 1317 both pages;
  limit 5 offset 0 vs 5 returned 5 rows each, no overlap, and the wider
  limit-10 pages likewise overlapped in no dot. A non-matching term
  (`zzzz-no-such-carrier-999`) still returns rows (1114), because the desk
  treats the query as a token match, not an exact MC lookup.
- **Mismatched generation fails closed.** A second staging query API pinned to
  a modified `generation.json` (`20261227T000000Z-000000000000`, same receipt
  digest) while the page selected `20261228T075339Z-d6c935b7edf6` (iBrowse QA
  `job_ea73de73-ac8`): the browser called `/api/search` (200), then displayed
  `1 carrier · 92.34s · in browser · Shared server ready · Shared server dataset
  does not match this page's generation — this search ran in your browser.`
  The result row still matched (`NIKO KNEZEVIC`), and the engine label read
  `in browser`. No server rows were rendered on the mismatched identity.
- **Per-address admission.** Four concurrent loopback `GET /api/search` requests
  from one address at the default active limit of 2 produced 2×200 and 2×429
  (`{"error": "too many concurrent searches from this address", ...}`). Each
  refused search is designed to fall back to the browser; the 429 branch was
  measured at the API layer here, not re-measured through a browser.
- **Staged-data gaps, not identity defects.** The 404s seen in both browser jobs
  are `GET /data/harvest-status.json` and `HEAD`/`GET
  carrier_fleet_summary.parquet`. Neither file exists in the staged snapshot
  (`web/public/data` / `stage-data`) and neither is listed in the publication
  manifest, so they are optional artifacts missing from this staging copy.
- **Busy (503) fallback in the browser** (iBrowse QA `job_9e9a6707-dc0`,
  staging proxy pointed at a loopback stub that answers 503 with a `load`
  body `{"level":"high","active":2,"accepting":false}`). `GET /api/search`
  was called and returned 503 in 146 ms; `/api/load` returned 503 three times.
  Visible status: `Shared server is busy or unreachable — this search ran in
  your browser.` with `Shared server at capacity`, engine label `browser`. The
  fallback then read `carriers_details.parquet` (238 MB, 88 283 ms slow
  request) and `safety.parquet` in the browser.
- **4 s timeout fallback in the browser** (iBrowse QA `job_18b003f0-87d`,
  staging proxy pointed at a loopback stub whose `/api/load` answers `low`
  instantly and whose `/api/search` sleeps 20 s). `GET /api/search` was
  aborted at 4000 ms with `net::ERR_ABORTED` and no status; the proxy log
  later recorded the stub's slow 200. Visible status: `Shared server is busy or
  unreachable — this search ran in your browser.` while the load pill still
  read `Shared server ready` (the pill reflects the cached `/api/load`, so the
  two lines coexist). Engine label `in browser`; fallback read
  `carriers_details.parquet` (83 012 ms) and `searchMeter` showed `1 carrier ·
  86.26s · in browser`.
- **429 (per-caller limit) fallback in the browser** (iBrowse QA
  `job_bd917cbc-1d0`, staging proxy pointed at a loopback stub that answers
  `/api/load` 200 `low` and every other path 429 with
  `{"error": "too many concurrent searches from this address"}`). `GET
  /api/search?q=MC+653914...` returned 429 in 189 ms; the stub log recorded the
  429 and two `/api/load` 200s. Visible status: `Shared server is busy or
  unreachable — this search ran in your browser.` Engine label `in browser`;
  fallback read `carriers_details.parquet` (83 782 ms) and the row appeared as
  `1 carrier · 87.16s · in browser`. The load pill still read `Shared server
  ready` beside the fallback line: this stub's 429 body carried no `load`
  object, so the pill kept the earlier `low` answer. `query_api.py` sends
  `load` in every 429 body and the browser reads it; the stub omitted it. The
  pill reports slot level, and 429 is per-caller admission, not capacity, so a
  `ready` pill next to a 429 fallback is consistent with the documented
  meaning.
- **Upstream-down (502) fallback in the browser** (iBrowse QA
  `job_74b8284c-193`, deep link `/?mc=653914`, staging proxy on a cloudflared
  quick tunnel whose `QUERY_TARGET` is a closed loopback port so `/api/*`
  answers 502; the staged selector's `data_base_url` and the build's
  `serverSearchUrl` both point at that tunnel's generation). `GET
  /api/search?q=653914&search_field=mc&limit=50&offset=0` returned 502 in
  285 ms; `/api/load` returned 502 three times; the page did not treat the 502
  as a completed answer. Visible status: `Shared server is busy or unreachable
  — this search ran in your browser.` Result line: `Showing 1`; row `NIKO
  KNEZEVIC · interstate · Carrier · $750k · hazmat`, DOT 1797219 / MC 653914;
  meter `1 carrier · 95.42s · in browser`. Fallback read
  `carriers_details.parquet` (238 MB, 85 702 ms, 249.6 MB transferred),
  `inspections_history.parquet` (54 055 ms) and `carrier_signals.parquet`;
  total session transfer 288.1 MB in 146 requests. The staged copy again
  returned 404 for `carrier_fleet_summary.parquet` and
  `data/harvest-status.json` (both absent from the staged snapshot, neither in
  the publication manifest). Parquet progress read `0 B of 238 MB · 0%`
  through 47.00 s before jumping to `238 MB of 238 MB · 100%` at 90.75 s.
- **Connection-refused fallback in the browser** (iBrowse QA
  `job_87d29c4d-f27`, deep link `/?mc=653914`, staging proxy on a cloudflared
  quick tunnel, same staged generation and selector; the build's
  `serverSearchUrl` is `http://127.0.0.1:18999`, a closed high port with no
  listener). Browser network errors: `net::ERR_CONNECTION_REFUSED` for
  `GET http://127.0.0.1:18999/api/load` and `GET http://127.0.0.1:18999/api/search`
  (not mixed content, not a blocked port). Visible status: `Shared server is
  busy or unreachable — this search ran in your browser.` The search completed
  without resubmitting: `1 carrier · 124.09s · in browser`, MC 653914
  (NIKO KNEZEVIC). Progress line at 103.00 s:
  `Reading the carriers_details.parquet file · 103.00s · carriers_details.parquet
  · 0 B of 238 MB · 0%`; `carriers_details.parquet` 249.6 MB in 115 071 ms;
  session transfer 285.7 MB in 131 requests. The staged copy again returned 404
  for `carrier_fleet_summary.parquet` and `data/harvest-status.json`.
- **Malformed-receipt skip in the browser** (iBrowse QA `job_0ac9f29a-1db`, deep
  link `/?mc=653914`, staged generation whose `publication-manifest.json` has an
  invalid `carriers_details.parquet` sha256 while
  `generation.json.publication_manifest_sha256` matches the served manifest
  bytes, so the selector digest check passes and the per-file digest check
  fails). Visible sentence: `Shared server skipped: this page could not verify
  its selected dataset generation and receipt.` No `/api/search` request was
  made in the session. Three `GET /api/load` requests were still sent and each
  returned 502 (203 ms, 308 ms, 508 ms) even after the skip was announced —
  `fetchServerLoad` is called for the pill independent of the identity gate.
  Result: `1 carrier · 93.31s · in browser`, NIKO KNEZEVIC · USDOT 1797219 ·
  MC 653914, interstate, hazmat, last inspection 544 days ago;
  `carriers_details.parquet` 249.6 MB in 84 129 ms, session 286.7 MB in
  134 requests; progress `0 B of 238 MB · 0%` at 41.00 s. The staged copy again
  returned 404 for `carrier_fleet_summary.parquet` and
  `data/harvest-status.json`.
- **Widened-query fallback in the browser** (iBrowse QA `job_a3782825-f7c`, deep
  link `/?mc=653914`, staged stub answers the scoped
  `/api/search?q=653914&search_field=mc&limit=50&offset=0` with empty rows and a
  matching publication, and answers the widened `/api/search?q=653914&limit=50&offset=0`
  with 502; the staging proxy log recorded the 200 then 502 sequence). Visible
  widened notice: `No match in MC Number. Showing all-fields results. The
  selector is now All Fields.` Visible fallback: `Shared server is busy or
  unreachable — this search ran in your browser.` The pill read `Shared server
  ready` beside that fallback sentence in the same frame. Result:
  `1 carrier · 91.92s · in browser`, NIKO KNEZEVIC / NIKO CAR TRANSPORTATION,
  USDOT 1797219, MC 653914; `carriers_details.parquet` 249.6 MB in 83 381 ms,
  session 288.1 MB in 154 requests; progress `0 B of 238 MB · 0%` at 79.50 s.
  Staged copy again 404 for `carrier_fleet_summary.parquet` and
  `data/harvest-status.json`.
- **Ordering, NULL and pagination edges on matching identity** (loopback
  `desk_search.search_carriers` against the same pinned staged generation,
  capturing the final SQL and replaying it in `@duckdb/duckdb-wasm` 1.33.1-dev57.0
  via `duckdb-node-blocking`, Node 22.22.3). 11 cases on `q=NIKO` (total 1317):
  `last_insp` asc/desc, `carrier` asc, `fleet` asc/desc, `mcs150` asc,
  `crash` desc, offset 5/limit 5, offset 10/limit 5, offset 1300/limit 50 with
  `sort=dot`, and `carrier` desc at offset 10. All 11 returned the same dot
  sequence and the same total as the server. The ORDER BY tails are identical in
  both builders: `NULLS LAST` on `last_insp`/`mcs150`, `coalesce(power_units,0)`
  and `coalesce(crash_total,0)` for numeric sorts, and `, dot ASC` as the tie
  break (omitted only for `dot`). The sample contains real ties and NULLs: 15
  distinct `power_units` values across 229 matching rows, 43 null/blank
  `mcs150_date` values sorted last, and page 2 / page 3 (offset 5→10, no sort)
  shared no dot. The `sort=dot` offset-1300 page shared one dot (9315180) with
  the unsorted offset-10 page, which is expected because the two pages use
  different orderings.
- **VM capacity probe (Hostinger, 4 vCPU, 16 GB RAM, 72 days uptime, load
  0.15–0.50 before the probe).** Temporary loopback instance of the same
  `scripts/query_api.py` on `127.0.0.1:18792` reading `/opt/fmcsa-query/data`
  (1.1 GB), `QUERY_MAX_ACTIVE=4`, `QUERY_MAX_QUEUE=16`, `QUERY_MAX_PER_IP=100`,
  `QUERY_WAIT_MS=2000`, stopped and confirmed gone afterwards. Live
  `fmcsa-query.service` on 18788 was not restarted or reloaded and its
  `/api/load` stayed `level: low`, `active: 0`. Results
  (`scripts/load_probe.py`, 4×c requests each):
  c=1 — 4×200, throughput 0.71/s, p50 1206 ms, p95 2891 ms;
  c=2 — 8×200, 0.84/s, p50 1609 ms, p95 6621 ms;
  c=4 — 16×200, 1.11/s, p50 1840 ms, p95 8807 ms;
  c=8 — 14×200 + 18×503, 1.71/s, p50 2008 ms, p95 9844 ms;
  c=16 — 18×200 + 46×503, 4.09/s, p50 2008 ms, p95 5743 ms.
  VM load average rose to 3.16 (4 vCPU) right after c=16 and settled to 2.91.
  The 4-slot cap saturates CPU before queue admission helps; sustained
  throughput on this VM is roughly 1.1 req/s at c=4, not the 3/s seen on the
  local Mac loopback run. Not covered: cold page cache, probes through the
  Cloudflare proxy with real headers/shared NAT, and sustained multi-minute
  load.
- **One production-shaped pass through the live proxy** (no temp instance; live
  `fmcsa-query.service` behind `cloudflared` → `srv.ohmycarrier.com`, 4
  sequential requests with a browser User-Agent, 2026-12-29 07:56 UTC):
  `/api/search?q=MC 653914&limit=25` 200 in 732 ms, `q=TRUCK` 200 in 3735 ms
  (121 074 B), `q=53467` 200 in 422 ms, `q=TRUCK&sort=filepoints&order=desc`
  200 in 6221 ms (121 402 B); `/api/load` before and after stayed `level: low`,
  `active: 0`. The same four URLs sent with the default Python
  `urllib` User-Agent returned **403 from Cloudflare** (4/4, p50 102 ms), so
  non-browser clients are blocked at the edge before reaching query_api; the
  response header also carries `access-control-allow-origin: https://ohmycarrier.com`.
  This is one sequential pass, not a concurrent or sustained one, and still no
  cold-cache measurement.
- **Real-proxy timeout and per-IP admission pass** (live
  `https://srv.ohmycarrier.com`, browser User-Agent, 2026-12-29 07:57 UTC, no
  staged data). Concurrency 2, the 8 desk workload URLs from `load_probe.py`,
  one round: 8×200, p50 2779 ms, max 6287 ms, **1 of 8 over the browser's
  4000 ms timeout** (`q=TRUCK&sort=filepoints&order=desc&limit=25`, 6287 ms;
  `q=TRUCK` 3038 ms, `preset=unrated&q=TRUCK` 3138 ms). Concurrency 4, two
  rounds of the same 8 URLs: **2×200 + 14×429 in 3538 ms**, p50 220 ms, max
  3537 ms — every request past the live `max_per_ip: 2` was refused at once
  while two queries were still running. A 4 s client timeout therefore sits
  inside observed real-proxy latency for the slow sort, and `max_per_ip: 2`
  refuses a third concurrent request from one address before the queue is
  reached. Still no cold-cache or multi-minute sustained run.
- **Production hybrid enabled and verified on ohmycarrier.com** (2026-12-29
  08:03 UTC commit `b7c5aba`; Pages deploy run 52478083982 succeeded; VM
  `fmcsa-query.service` pinned to generation `20261229T032350Z-a264cb1b3855`
  with `QUERY_CORS` for apex + www and the publication-identity build).
  iBrowse QA `job_11ca6f22-c24`: deep link `/?mc=653914` auto-searched on the
  shared server — meter `1 carrier · 986ms · server`, pill `Shared server
  ready`, no fallback sentence, row DOT 1797219 / MC 653914; query service log
  records `GET /api/search?q=653914&search_field=mc&limit=50&offset=0` 200 at
  08:05:01Z. The session still pulled 228.7 MB of Parquet (191.2 MB
  `carriers_details.parquet`, 18.0 MB `carrier_signals.parquet`, 7.7 MB
  `safety.parquet`) over 153 requests for the record panels after the server
  row returned, and `carrier_fleet_summary.parquet` returned 404 (absent from
  the published generation; two console errors).
- **Paired production comparison on the live generation**
  (`20261229T032350Z-a264cb1b3855`): local `desk_search.search_carriers`
  against `/opt/fmcsa-census/data/export` copied from the VM (same files the
  pinned service reads) vs live `https://srv.ohmycarrier.com/api/search` with a
  browser User-Agent and `Origin: https://ohmycarrier.com`. 8 queries: `MC
  653914` (total 1), `53467` (1), `TRUCK & st.in=TX` (41 410), `TRUCK &
  preset=unrated` (300 620), `TRUCK sort=filepoints desc` (310 424),
  `WERNER` offset 25 (433), `NIKO sort=fleet asc` (1299), `st.in=TX &
  power_units.gte=10 & TRUCK` (982). All 8 returned the same `total` and the
  same dot sequence as the local engine (`dots_match: true`), and every server
  response carried `publication.generation = 20261229T032350Z-a264cb1b3855`.
  Server latency through Cloudflare: 324, 464, 1403, 3555, 7663, 2797, 3929,
  1549 ms. Two of the eight (`sort=filepoints` 7663 ms, `NIKO sort=fleet asc`
  3929 ms) sit at or over the client's 4000 ms timeout, so the browser would
  have fallen back on those two despite the server answering correctly.
- **Still open.** Cold-cache and multi-minute sustained throughput through the
  real proxy; trimming the post-search browser Parquet reads on a server-served
  row.

- **Security hardening (2026-12-29 08:22–08:24 UTC).** `scripts/query_api.py` now
  enforces `QUERY_CORS` as an allowlist: with an explicit list, a request whose
  `Origin` is not on it, or a tunnel request with no `Origin`, answers HTTP 403
  before any query runs; preflight from a disallowed origin answers 403;
  loopback `/api/health` without `CF-Connecting-IP` stays 200 for the publisher.
  Verified through the live tunnel: `Origin: https://ohmycarrier.com` 200,
  `https://www.ohmycarrier.com` 200, no Origin 403, `https://evil.example` 403,
  `OPTIONS` allowed 204 / disallowed 403, `/api/load` no Origin 403. A Cloudflare
  WAF custom rule on zone `ohmycarrier.com` now blocks `srv.ohmycarrier.com/api/*`
  unless `Origin` is one of the two site origins (edge returns 403 for no Origin
  and for `evil.example`, 200 for the site origin). VM SSH: password login and
  root password login are now disabled (`00-hardening.conf`:
  `PasswordAuthentication no`, `PermitRootLogin prohibit-password`), key login
  still works; before the change `sshd -T` reported
  `passwordauthentication yes` and `permitrootlogin yes`. `ufw` is inactive;
  `fail2ban` is inactive. Local leftover staging: none — no `cloudflared`,
  `combined_server`, stub or `query_api` process is running on the Mac, every
  recorded staging PID is dead, and the five temporary `trycloudflare.com`
  hostnames are NXDOMAIN. Cloudflare account tunnels: `pocketflare` healthy
  (the VM tunnel, ingress `srv.ohmycarrier.com`→18788, `loadeta.com`→8090, else
  404), `checkago-homelab` healthy (separate homelab), four others down/inactive.

- **Deep-link shape decides the 191 MB pull (2026-12-29 09:03–09:05 UTC).**
  iBrowse QA `job_78210e58-52f` on `https://ohmycarrier.com/?q=653914`: one
  `/api/search` 200 at t=1200 ms (363 ms), then only `carrier_signals.parquet`
  (206 partial), `trailer_seen.parquet`, `inspection_pulse.parquet`,
  `category_pool.json` and small JSON — **no `carriers_details.parquet` and no
  `safety.parquet` request in the session**. The earlier trace run
  `job_7c6db9b2-ebb` on `?mc=653914&dataTrace=1` (same build family) logged
  `[dataTrace] resolve carriers_details` with stack
  `searchCarriersInner` ← `searchCarriersWithTotal` ← `handleSearch`, and the
  session fetched `carriers_details.parquet` three times (191.2 MB each, 716.1 MB
  total in 420 requests) even though `/api/search` answered 200 at t=1195 ms.
  So the residual pull is on the `mc`/`dot` deep-link path only: `handleSearch`
  reaches the local branch (`serverAnswer` null) after the first server answer.
  The `?mc=` path rewrites the URL (`updateUrlParams` keeps `mc` and adds `q`),
  which re-fires the `route.query` watcher; the second `applyUrlState` →
  `handleSearch` is where the local branch runs. Which field makes that second
  `searchServerFirst` return null is not yet logged.

- **Abort guard closes the 191 MB pull on the `?mc=` deep link (2026-12-29
  09:08–09:12 UTC, commit `f26cb71`).** Trace `job_cb56cc58-83a` printed two
  `handleSearch` entries on `/?mc=653914`: seq 3 `{server:false, aborted:true}`
  and seq 4 `{server:true}`. Seq 3 was superseded mid-request; `searchServerFirst`
  returned null on abort and the code fell through to `searchCarriersWithTotal`,
  which resolved `carriers_details.parquet`. `handleSearch` now returns when the
  signal is aborted or the sequence is superseded. Post-fix QA
  `job_2094501c-5ef` on `/?mc=653914`: one `/api/search` 200 at t=1362 ms,
  session **29.8 MB in 137 requests**, largest `carrier_signals.parquet` 18.0 MB,
  `inspection_pulse.parquet` and `trailer_seen.parquet` present, **no
  `carriers_details.parquet` and no `safety.parquet` request**. Same 29.8 MB and
  same file set as the `?q=` deep link before the fix (`job_78210e58-52f`,
  meter `1 carrier · 589ms`). The QA also notes the footer NET meter reads 51 MB
  while the browser measured 29.8 MB (unexplained, not investigated).

- **External reachability audit of the Hostinger VM (2026-12-29 09:13–09:14 UTC).**
  From this machine, against the VM's public IPv4 `2.25.136.222`: ports **22,
  80, 443, 3000, 3001, 7880, 7881, 8081, 3333 OPEN**; **18788, 18791, 18792
  closed/filtered** and 8091 closed. So the query API's loopback bind holds —
  the tunnel is the only path to `query_api.py` — but Docker-published 3000/3001,
  the bun service on 8081/3333 and LiveKit 7880/7881 answer directly on the
  public IP with `ufw` inactive. Those predate this session and are not part of
  the hybrid path.
- **Second paired live comparison (same pinned generation
  `20261229T032350Z-a264cb1b3855`, local `desk_search` vs
  `https://srv.ohmycarrier.com`):** 7 queries — `MC 653914` (total 1),
  `1797219` dot (1), `NIKO` offset 25 (1299), `TRUCK sort=filepoints desc`
  (310 424), `NIKO sort=last_insp asc` (1299), `NIKO sort=mcs150 asc` (1299,
  NULLs last), `TRUCK preset=unrated` (300 620). All 7 `http: 200`,
  `dots_match: true`, totals equal. Server latency this pass: 460, 461, 3070,
  **14 276** (filepoints desc), 3974, 3602, 2921 ms — the 14.3 s answer is above
  the 12 s client timeout, so the browser would have fallen back on that sort
  even though the server answered correctly.
- **Diagnostic residue check:** grep of all 54 production `_nuxt/*.js` chunks for
  `dataTrace` / `hsTrace` found none; both temporary diagnostics are absent
  from the deployed build (source also clean).

- **Slow-sort repeat measurement and 20 s timeout (2026-12-29 09:15–09:17 UTC).**
  `GET /api/search?q=TRUCK&sort=filepoints&order=desc&limit=25&offset=0` with a
  browser User-Agent and site Origin, three back-to-back calls on the live
  proxy: 15 185 ms, 14 094 ms, 7 502 ms (all 200). Together with the earlier
  14 276 ms pass, that sort sits above the 12 s client budget most of the time,
  so the browser discarded correct server answers and ran the ~90 s fallback.
  `SEARCH_TIMEOUT_MS` is now 20 s (commit `617afba`, Pages run succeeded);
  `identityTimer` stays 4 s and the busy cooldown stays 30 s.

- **Daily harvest now actually runs (2026-12-29 13:59 UTC).** After
  `FAIL_REASON_FILE` was guarded under `set -u` and deployed to the VM, the
  11:50 UTC run is still `activating` at 3.6M of 4,548,058 census records, with
  repeated Socrata HTTP 429 retries at offsets 1800000 / 2600000 / 3600000.
  `generation.json` in `/opt/fmcsa-census/data/export` is still
  `20261229T032350Z-a264cb1b3855` (03:23 UTC), so the published generation has
  not advanced yet — expected until this run completes and publishes.

- **Harvest 14:46 UTC failed at verify_public with HTTP 404, then retried
  (2026-12-29 14:46–14:49 UTC).** The 11:50 run finished building
  (meta.json: 65,289,452 rows across 23 files), uploaded 113 objects and
  server-side copied 35, then `verify_public` fetched
  `generations/20261229T144634Z-927c1cbf3e43/data/publication-manifest.json`
  right after upload and got 404, exiting before the pointer write.
  That manifest now answers 200, and `generations/<new>/data/generation.json`,
  `meta.json`, `carriers_details.parquet` and `snapshot_stats.json` are all 200
  — the 404 was a read-after-write race on the new prefix, not a missing
  object. The public pointer stayed on `20261229T032350Z-a264cb1b3855` and the
  query service stayed on the same generation, so no mismatch occurred. The
  14:48:08 retry is running from the VM script that already contains
  `sync_query_service`, so its publish will repin `/opt/fmcsa-query/data`
  and restart `fmcsa-query.service` automatically.

- **Harvest published and the repin hook ran (2026-12-29 15:25 UTC).** Run
  14:48 finished at 15:25:11 with `DONE generation=20261229T152240Z-04894c80833b`
  (uploaded 114 objects, server-side copied 34), then logged
  `Query service repinned to generation 20261229T152240Z-04894c80833b`;
  `fmcsa-query.service` ActiveEnterTimestamp moved from 08:22:53 to 15:25:12
  UTC, and no `/opt/fmcsa-query/data.previous` or `.next.*` dir remains.
  Independent check right after: public `data/generation.json` generation
  `20261229T152240Z-04894c80833b` (receipt `79a1bc2c…`), `/api/health`
  publication generation the same, `/api/search?q=MC 653914&search_field=mc`
  returns total 1 / dot 1797219 with the same publication, and
  `ohmycarrier.com` still embeds `serverSearchUrl:"https://srv.ohmycarrier.com"`.
  The repin hook is now proven once end-to-end. The 15:25:15 timer tick saw
  `changed=true` inside the 6 h publish interval and deferred, as designed.

- **Footer NET meter vs browser-measured bytes, code evidence (2026-12-29 15:26
  UTC).** `useTabMeters` sums `PerformanceResourceTiming.transferSize` and the
  worker's BroadcastChannel XHR byte counts. The data host
  (`data.ohmycarrier.com`) sends no `Timing-Allow-Origin` header for the current
  generation (`carrier_signals`, `inspection_pulse`, `trailer_seen` all lack it),
  so cross-origin resource timing entries expose transferSize 0 and `take()`
  contributes nothing for data files; the meter's data bytes come from the
  worker XHR `done` broadcasts plus the explicit prefetch `addNetBytes`. Neither
  path de-duplicates repeated range reads: if DuckDB issues overlapping range
  reads of the same parquet, each counts. That is consistent with the observed
  51 MB meter over a 29.8 MB browser panel sum, but it has not been proven by a
  captured request list; it stays open.

- **Cloudflare zone setup audit and header fixes (2026-12-29 16:53–17:01 UTC).**
  Where `Timing-Allow-Origin` comes from: it is a Cloudflare **Transform Rule →
  Modify Response Header** on `data.ohmycarrier.com`; S3/R2 object metadata cannot
  set it, and the bucket (`transparentdot`) CORS policy only exposes
  `ETag, Content-Length, Content-Range, Accept-Ranges` for origins
  `ohmycarrier.com`, `www.ohmycarrier.com`, `transparentdot.pages.dev`,
  `andrianbalanescu.github.io`, `localhost:3000`. Applied via the Zone Rulesets
  API (`http_response_headers_transform`, PUT succeeded):
  `(http.host eq "data.ohmycarrier.com" and (starts_with(http.request.uri.path, "/generations/") or starts_with(http.request.uri.path, "/data/")))`
  set `Timing-Allow-Origin: https://ohmycarrier.com https://www.ohmycarrier.com`
  (space-separated per spec; a first comma-separated attempt was corrected).
  Verified: generation `meta.json` 200/HIT, parquet range GET 206/HIT and MISS,
  `/data/generation.json` 200/DYNAMIC all carry the header; CORS still echoes
  only the two site origins.
  Also applied: `always_use_https: on` (plain HTTP now 301 for apex, www, data,
  srv; checked after), `min_tls_version: 1.2`, HSTS via
  `security_header` (`max_age 15552000, includeSubdomains false, preload false,
  nosniff true`) — note the live apex already returns
  `strict-transport-security: max-age=31536000; includeSubDomains; preload`
  from the Pages app, so the zone value is only a floor. Not changed: `ssl` is
  already `full`, `tls_1_3 on`, `security_level medium`, `cache_level
  aggressive`, `brotli on`, `development_mode off`.
  Cache rules: one Cache Rule exists for `data.ohmycarrier.com/generations*`
  (`cache: true`, origin range requests on) and range GETs return HIT; no cache
  rule exists for `srv.ohmycarrier.com` and none should — `/api/*` answers
  `cache-control: no-store` and `cf-cache-status: DYNAMIC`, and caching live
  search/load responses would serve stale quota state. The query server itself
  has no result cache (only a per-process Parquet schema cache); there is no
  server-side response caching today.

- **Post-Timing-Allow-Origin meter check (2026-12-29 17:09 UTC).** iBrowse QA
  `job_d7675cc6-8c3` on `/?mc=653914` (new generation, includes the other
  session's fleet-summary read): browser measured **53.0 MB in 145 requests**,
  led by `carrier_fleet_summary.parquet` 23.1 MB and `carrier_signals.parquet`
  18.0 MB; footer NET meter showed **73 MB** — still above the measured total
  (was 51 vs 29.8 before). `Timing-Allow-Origin` is live on the data host, so
  Resource Timing now exposes `transferSize` for data fetches; the remaining gap
  is not yet explained (aborted/partial transfers and any page fetch also
  counted via `addNetBytes` are candidates). Open.

- **HSTS correction and QA-404 attribution (2026-12-29 17:10–17:12 UTC).** The
  zone-level `security_header` I set earlier (`max_age 15552000`,
  `include_subdomains false`, `preload false`) replaced the apex Pages header
  (`max-age=31536000; includeSubDomains; preload`) — verified emitted values:
  all four hosts served `max-age=15552000`. Corrected to the stronger value
  (`max_age 31536000`, `include_subdomains true`, `preload true`) and re-verified
  on `ohmycarrier.com`, `www`, `data`, `srv`: all four now serve
  `strict-transport-security: max-age=31536000; includeSubDomains; preload`.
  The 9 failed requests in blocked QA `job_62266d31-def` were nine `_nuxt/*.js`
  chunks fetched during a Pages deploy transition; all nine now answer 200 and
  the current HTML references them — a deploy-propagation window, not a broken
  build. The 53.0 MB baseline includes a new 23.1 MB
  `carrier_fleet_summary.parquet` read that starts when the record opens
  (`useCarrierFleet.ts:687`), introduced by the concurrent fleet-summary work
  now that the file exists in the new generation; not from this session's
  changes.

- **Fleet summary read is gated, and the byte gap source narrowed (2026-12-29
  17:12 UTC).** `CarrierRecordRow.vue` (commit `cddb9f3` by the concurrent
  session) calls `startSummary()` unconditionally when the row mounts, which
  is what pulls `carrier_fleet_summary.parquet` (23.1 MB) on an opened
  single-match record even before `detailsEnabled`; the docket/roadside/history
  reads stay behind `detailsEnabled`. Not changed by this session. For the
  remaining NET meter gap: the worker prelude broadcasts each XHR `done` size
  once per request (`start` carries no bytes, `done` carries the size), so the
  `!data.done` progress branch in `connection.ts` never fires in practice —
  that earlier double-count hypothesis is retracted. The data host sends no
  `content-encoding`, so compression is not the difference either. What remains
  is that the meter counts every completed XHR's `byteLength` including
  requests the QA network panel may not count (aborted/cancelled ones), which is
  not proven. Open.

- **Two-load meter check and duplicate parquet reads (2026-12-29 17:13–17:17
  UTC).** iBrowse QA `job_501bfd47-394` on `/?mc=653914`, two loads in one tab
  (second reload): footer NET read **72 MB** with counter `1 · 0` on both
  loads (does not reset or grow), while the browser measured **106.1 MB in
  289 requests** for the first load and 106.1 MB in 293 for the reload — i.e.
  the reload was mostly served from cache and the meter neither tracks the
  real transfer nor resets. The network log lists
  `carrier_fleet_summary.parquet` (23.1 MB) **twice** and
  `carrier_signals.parquet` (18.0 MB) **twice** at full size in one load.
  Recorded anomalies include aborted HEAD requests for both files. Cause of the
  duplicate full reads is not yet identified (both are non-prefetchable files
  read through DuckDB's HTTP filesystem; the `forceFullHTTPReads` comment in
  `connection.ts` predicted one read per file per worker). Footer also shows
  `SERVER - BROWSER -` with `1 · 0` after the reload (minor UI finding).
  Not fixed.

- **The "duplicate parquet" finding is a probe artifact, not a second download
  (2026-12-29 17:18 UTC).** In the raw request log of QA `job_501bfd47-394`, each
  of `carrier_fleet_summary.parquet` and `carrier_signals.parquet` appears exactly
  twice: once as `GET 206` from the page (`probeRemoteParquet`, `Range: bytes=0-3`)
  at t=3238 and once as `GET 200` from the DuckDB worker (`xhr`) at t=4553 / 3418.
  The 206 probe really transfers 4 bytes (`content-length: 4`,
  `content-range: bytes 0-3/23141702`, `size_download=4` verified by curl); the QA
  summary counted the probe at the full object size, which is where the "23.1 MB
  twice" and the 106.1 MB total come from (2 × the 53.0 MB measured before). So a
  single load is ~53 MB of real transfer: 23.1 MB fleet summary + 18.0 MB
  carrier signals + ~12 MB of inspection_pulse/trailer_seen/DuckDB extension —
  still large, but not duplicated. The 53 vs 106 discrepancy between QA runs and
  the footer NET meter reading 72 MB remain open.

- **QA F3 clarified (2026-12-29 17:19 UTC).** The `1 · 0` values in the footer are
  the labelled `Server · Browser` split (1 server-answered search, 0
  browser-answered); the label is in the deployed bundle (`_nuxt/BSnVPNMi.js`
  contains `Server · Browser`) and in `SearchMeters.vue`. `SERVER - BROWSER -`
  quoted after reload is the same block rendered with a placeholder dash when the
  value is null, not a lost figure — a display nit, not a broken counter. The
  NET meter reading 72 MB vs 53 MB measured stays open.

- **What else the NET meter counts: the DuckDB wasm engine (2026-12-29 17:20
  UTC).** `duckdb-eh.wasm` from jsDelivr measures **35.9 MB** (`size_download=
  35913747`); the parquet extension from `extensions.duckdb.org` is a second
  download. Both appear in Resource Timing (`fetch`/`xhr`), no explicit-URL
  exclusion, so the footer NET meter adds them on a cold load, while a
  data-only breakdown (23.1 MB fleet summary + 18.0 MB carrier signals + 12 MB
  small files) does not include them. That makes the 72 MB meter figure
  plausible as data + wasm + extension rather than a double count; it still does
  not explain the earlier 72 vs 53 pair cleanly, because 53 + 35.9 > 72. To
  close the meter question, sum `performance.getEntriesByType('resource')`
  transferSize per name in the browser and compare with the footer number; no
  more code reading will settle it.

- **Parity re-run on the live generation `20261229T152240Z-04894c80833b`
  (2026-12-29 17:31 UTC).** Local `desk_search.search_carriers` against the VM
  export of the same generation vs live `https://srv.ohmycarrier.com/api/search`
  with a browser User-Agent and site Origin, 10 queries: `MC 653914` (1),
  `1797219` dot (1), `NIKO` offset 0 and offset 10 (1316), `TRUCK & st.in=TX`
  (41 762), `TRUCK & preset=unrated` (296 865), `TRUCK sort=filepoints desc`
  (306 727), `NIKO sort=last_insp asc` (1316), `NIKO sort=mcs150 asc` (1316),
  `NIKO sort=fleet desc` (1316). **10/10 match** — same totals, same dot
  sequence, every response carries the live generation. Server latency
  534, 572, 3156, 2961, 2003, 3299, 9060, 4806, 4868, 4958 ms; the filepoints
  sort is 9.1 s this pass, inside the new 20 s client timeout.

- **End-user acceptance path on live production (2026-12-29 17:33–17:36 UTC).**
  Two iBrowse runs against ohmycarrier.com, no typing and no clicks:
  (1) `/?q=NIKO` (`job_24e9de4f-15d`): auto-started search finished, page read
  `50 shown of 1,316 · 4.68s`, no fallback sentence, no console errors; first
  rendered row NIKO LOGISTICS CORPORATION (DOT 3246954) matches the server's
  first row for the same query (total 1316, `publication.generation`
  `20261229T152240Z-04894c80833b`). Session transfer 59.2 MB in 132 requests
  (inspection_pulse 29.7 MB, carrier_signals 18.0 MB).
  (2) `/?q=ZZZZQQQXX` (`job_8f537b6c-823`): empty state text `No Carriers
  Found`, helper `Try a different term, or clear a state or fleet filter.`,
  meter `0 carriers · 2.78s`, no error UI, 0 console errors, 9.8 MB in
  119 requests (parquet wasm extension 3.2 MB, analytics JSONs).
  Minor accepted-path findings, both open: the `search-engine` span carries
  `role=status` + `aria-label` (`Answered by the shared server` / `Answered in
  this browser`) but the QA a11y extraction reported the icon element itself as
  having a null accessible name (it likely read the inner `aria-hidden` SVG);
  and the footer shows `2.25M Carrier Records` while the tab shows `2.26M`
  (pre-existing rounding, unrelated to hybrid).
