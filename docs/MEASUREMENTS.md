# Measured receipts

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
