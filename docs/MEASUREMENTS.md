# Measured receipts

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
