# Datasets and data path

## Application flow

`ingest/pipeline.py` checks source versions, downloads changed/missing CSVs, builds Parquets, enriches profiles through `carrier_insights.py`, and writes `meta.json`. Publication and recovery are documented in [OPERATIONS.md](OPERATIONS.md).

Source CSVs are downloaded through the paginated SODA resource endpoint (`$order=:id`, adaptive page size: starts at 100,000 rows, doubles after 8 clean pages up to a 200,000 ceiling, and adopts a smaller page when the server returns fewer rows than requested; the size the run settled on and any server cap are stored in the checkpoint and reused on resume) rather than `api/views/<id>/rows.csv?accessType=DOWNLOAD`: that export endpoint is deprecated with a 22 Dec 2026 sunset and ignores `Range`, so a multi-gigabyte source could not be resumed after a dropped connection. A page counts only after its records parse and match the baseline count fetched first; a change of page size does not invalidate an in-progress file (resume continues at the last complete row offset); the download resumes at the last complete page and replaces the existing CSV only when every expected record is on disk. Column names are uppercased from the SODA field names, and `authority_history` field `mod_col_1` is mapped to `OP_AUTH_TYPE` by an explicit literal. The metadata loop that was meant to supply the rest does not run: Socrata column objects carry no `fieldType`, so a display-name lookup would be dead code. Every other source differs from the old export only in letter case, which DuckDB identifiers ignore.

In the browser, `siteUrl` resolves the configured data base, `resolveDataSource` selects remote or eligible OPFS files, and the shared DuckDB worker queries them. If the local copy cannot be opened, that tab reads the published file instead of stopping the search. `index.vue` owns search/filter/URL/list/export state; `CarrierRecordRow.vue` lazily loads inspection and fleet detail. `useStats.ts` reads `stats/index.json` and the selected jurisdiction file.

## Bulk sources

The links below identify Socrata datasets, not fixed daily snapshots. Rows and metadata can change. The VM timer `fmcsa-census-harvest.timer` reads the source timestamps for the eleven keys in the table below every 5 minutes. `refresh_sources` downloads CSVs when the recorded `rowsUpdatedAt`/`dataUpdatedAt` version changes or a source file is missing. The same timer also runs the harvest when the fuel file is older than 24 hours. An unchanged publisher version does not cut a new census snapshot. That timestamp detects a publisher-version change; it does not identify changed rows. The pipeline performs full source downloads for changed inputs, not server-side row deltas. Inspections (`fx4q-ay7w`) and crashes (`aayw-vxb3`) are the exception once a CSV is already on disk: the next run asks SODA for `change_date` at or after the newest `CHANGE_DATE` in that file and merges those rows by `INSPECTION_ID` or `CRASH_ID`. A row that leaves the federal extract is not in that answer. Census, orders, insurance, authority, roadside, and the monthly SMS violation extract stay whole-file downloads. Every paginated SODA download is pinned to the dataset's `rowsUpdatedAt` version: it refuses to start or resume without a known version (or against a `.part` saved for a different version), checks the version again after every 8 pages and after the last row, verifies the exact row count on disk, and never replaces the published CSV or writes its `.source` stamp if the version moved. A source edit mid-download therefore causes a clean restart at the new version on the next run, never a spliced CSV. MCMIS violation lines (`876r-jsdb`) use the same `change_date` delta, then replace every stored line for an `inspection_id` that appears in that delta. Matching only `INSP_VIOLATION_ID` kept retired ids after FMCSA republished an inspection: on generation `2026-12-21`, `inspection_violations.parquet` had 2,979 inspections in the 731-day window with the same `seq_no` twice. On `876r-jsdb` checked 2026-12-21, no inspection had more than one `CHANGE_DATE`. The parquet build also keeps one row per `inspection_id` and `seq_no`, the later `CHANGE_DATE`, then the higher `INSP_VIOLATION_ID`. That download asks SODA only for `change_date`, `inspection_id`, `insp_violation_id`, `seq_no`, `insp_viol_unit`, `out_of_service_indicator`, `viol_code` and `viol_desc`. The change-date path was checked against the live SODA API on 2026-12-16: `change_date >= '20261209'` on inspections returned 122,697 rows, and the same field on crashes returned rows. On the inspections CSV saved that day from the 11 December file, 1,150,415 of 8,304,555 rows had `CHANGE_DATE` later than `MCMIS_ADD_DATE`.

| Key | Dataset | Use |
|---|---|---|
| `census` | [data.transportation.gov/d/az4n-8mr2](https://data.transportation.gov/d/az4n-8mr2) | Registration, contacts, fleet and profile fields |
| `crashes` | [data.transportation.gov/d/aayw-vxb3](https://data.transportation.gov/d/aayw-vxb3) | Crash summaries and change events |
| `inspections` | [data.transportation.gov/d/fx4q-ay7w](https://data.transportation.gov/d/fx4q-ay7w) | Safety summaries, history, shipper observations and analytics |
| `carrier_awh` | [data.transportation.gov/d/6eyk-hxee](https://data.transportation.gov/d/6eyk-hxee) | Selected authority/insurance fields and snapshot changes |
| `oos_orders` | [data.transportation.gov/d/p2mt-9ige](https://data.transportation.gov/d/p2mt-9ige) | OOS orders and rescind history. Harvest writes `oos_orders.parquet` and `oos_recent.json`. |
| `revocations` | [data.transportation.gov/d/wb4f-neki](https://data.transportation.gov/d/wb4f-neki) | Motus suspension-history row counts |
| `roadside_units` | [data.transportation.gov/d/rbkj-cgst](https://data.transportation.gov/d/rbkj-cgst) | Recorded VIN/plate observations |
| `insurance` | [data.transportation.gov/d/c5y8-a4uz](https://data.transportation.gov/d/c5y8-a4uz) | Motus insurance form rows. The profile counts every form. `broker_bonds.parquet` keeps BMC-84/85. `insurance_filings.parquet` keeps every form. |
| `violations` | [data.transportation.gov/d/8mt8-2mdr](https://data.transportation.gov/d/8mt8-2mdr) | Experimental monthly SMS input. Not the inspection violation list. `violation_codes.json` and `violation_code_tops.json` feed `/violations`. The SMS groups modal still reads one USDOT from `violations.parquet`. |
| `inspection_violations` | [data.transportation.gov/d/876r-jsdb](https://data.transportation.gov/d/876r-jsdb) | MCMIS violation lines: code, text, OOS flag, unit, `inspection_id`. The file has no USDOT. The harvest joins `fx4q-ay7w` and writes `inspection_violations.parquet`. |
| `authority_history` | [data.transportation.gov/d/9mw4-x3tu](https://data.transportation.gov/d/9mw4-x3tu) | AuthHist. `authority_history.parquet` is sorted by USDOT. The opened record reads the newest 40 served dates. |

## Seven Parquet outputs

| File | Producer | Contents |
|---|---|---|
| `carriers_details.parquet` | `build_carriers_details` + `generate_carrier_insights` | A/P census profiles, selected authority/insurance/OOS fields, mailing address, fax, cell, remaining census company filing columns, normalized contact keys and counts |
| `safety.parquet` | `build_safety_24mo` | Per-DOT inspection/crash aggregates over a 731-day cutoff |
| `changes.parquet` | `build_change_ledger` | Observed census and authority field steps, including company identity, contact, cargo types, and owned/leased equipment, plus 30-day inspection and crash touches |
| `inspections_history.parquet` | `build_inspection_supplementary` | Selected inspection history fields |
| `carrier_shippers.parquet` | `build_inspection_supplementary` | Counts and latest dates of shipper-text observations |
| `broker_bonds.parquet` | `build_broker_bonds` | BMC-84/85 policy records and effective dates |
| `vin_plate_index.parquet` | `build_vin_plate_index` | Normalized VIN, plate, DOT, and plate state. One row per source stop. Report number and date are on `roadside_units.parquet`. |

`inactive_contacts.parquet` is written beside those seven when `census_raw.csv` is present. It keeps status I identity rows whose phone, email, or address key also appears on an active registration. The harvest copies it when the file is there, and `write_dataset_meta` records its sha256 and byte size. It is not one of the seven required downloads. A browser asks for it only after the local setting for inactive filings is on and a shared key is opened.

Companion Parquets are written in the same harvest and copied to R2 when the file is there. A browser range-reads one USDOT. They are not part of the seven-file offline download.

| File | Source CSV already on the VM, or a new download | What a card reads |
|---|---|---|
| `inspection_pulse.parquet` | `inspections_history.parquet` from the same harvest | Date, outcome counts and run order for list-row candles and in-a-row counts |
| `violations.parquet` | New download, `8mt8-2mdr` | Experimental SMS citation rows for one USDOT, newest 5,000. The docket does not read this file. |
| `inspection_violations.parquet` | New download, `876r-jsdb`, joined to `fx4q-ay7w` | MCMIS violation lines for the inspection ids on the open card |
| `violation_codes.json` | Built with that file | Code, BASIC, group, majority section text, citation rows, carriers, out-of-service rows, highest severity, newest inspection date, and the 7, 30, and 365 day counts. A code with more than one section text or severity weight also carries those values and their row counts. `/violations` reads this file. A generation built before those fields still has code, BASIC, cites, and carriers, and the page then reads the citation parquet. |
| `violation_code_tops.json` | Built with that file | Up to 100 USDOTs per code for the whole file and for the 7, 30, and 365 day windows, with the legal name when that DOT is in the active and pending profile. `/violations` and the docket company list read this when a code is opened. |
| `authority_history.parquet` | New download, `9mw4-x3tu` | Newest 40 served dates for one USDOT |
| `roadside_units.parquet` | The roadside CSV already downloaded for the VIN index | Make, recorded unit type, VIN, plate, second unit, and stop counts, newest 5,000 in the last three calendar years |

Both `vin_plate_index.parquet` and `roadside_units.parquet` are written with a total row order, so the same source CSV produces the same bytes and the published SHA-256 can be reproduced. `vin_plate_index` writes `vin_norm`, `plate_norm`, `dot`, and `lic_state`, and orders by those plus the source report number, report state, and inspection date, on one thread. `roadside_units` keeps `dot, ymd DESC, report_number, vin` first because a browser range-reads those, then adds the remaining selected columns, including `unit_type_desc` and `unit_type_desc2`, and writes on one thread: measured 2026-12-12 on the unchanged roadside CSV, the parallel Parquet writer reordered rows that were already sorted, so four threads produced a different file on every run. One thread costs about 19 s on 5.8M rows. A generation written before those type columns still answers make and VIN queries; `/stats` then leaves the type rows off.
| `category_pool.json` | Built with that file | National stop counts for the six category-gap cells. The harvest copies it when the file is there, and `meta.json` hashes it. The desk reads this instead of scanning the roadside parquet for the pool. |
| `insurance_filings.parquet` | The insurance CSV already downloaded | Every form row for one USDOT, newest 200 |
| `inactive_census.parquet` | The census CSV already downloaded | One status I row when an exact DOT or MC is absent from the active and pending file |
| `trailer_seen.parquet` | The roadside CSV already downloaded for the VIN index | One row per USDOT: distinct 17-character trailer VINs, and how many of those VINs also appear on another USDOT |
| `carrier_signals.parquet` | `ingest/build_desk_signals.py`, from the Parquets this harvest already wrote | One row per USDOT: file points, AVG place, roadside category-stop counts, distinct 17-character VINs, four longest inspection runs, history total/states/facility split/current clean streak, OOS-rate places and denominators, and top-shipper headline/load share. Absent source facts stay NULL. |
| `snapshot_stats.json` | Built with that file | Snapshot scalars: pooled out-of-service rates, heavy-count greens, the AVG top-1000 and top-100 board, the four run boards, the roadside date window, the national census coverage counts, the roadside fleet counts, the seven category-gap top-100 boards, the shipper head of 60 names with at least 5 loads, the 180-day fleet-step top 100, and inspection rows by level and month |
| `oos_orders.parquet` | The OOS CSV already downloaded | Every kept `p2mt-9ige` row, sorted by USDOT. `/stats` does not scan this file. |
| `oos_recent.json` | Built with that file | 30 UTC days of order and rescind counts, the named rows for the last 7 UTC days, and `rescind_pace` for orders old enough to observe. `/stats?tab=oos` reads this file. |
| `vin_decode.parquet` | `ingest/vin_decode.py`, from roadside VINs and NHTSA vPIC | One row per decode key: VIN positions 1–8 plus position 10. Make, model, year, engine, GVWR, and trailer fields. Fleet cards and the `/stats` VIN inspector read it. |
| `carrier_vehicles.parquet` | `ingest/build_carrier_vehicles.py`, from `roadside_units.parquet` and `vin_decode.parquet` | One row per USDOT with list columns: makes, models (`make model`), years, trailer bodies, trailer lengths (feet, 8–60), and body classes decoded from the roadside VINs. The desk vehicle filters read it. |
| `carrier_fleet_summary.parquet` | `ingest/build_carrier_vehicles.py`, using roadside rows and VIN decode | One row per USDOT: cutoff, total selected rows, distinct 17-character power-unit VINs, JSON make, model, and year counts, separate roadside recorded types and NHTSA vehicle-type and body-class sighting counts across both unit slots, plus SHA-256 and byte receipts for both input files. |
| `vin_undecoded.json` | Built with that file | Decode keys with no NHTSA make, keys with make and no model, VINs with invalid characters, and VINs whose length is not 17. `/stats` lists them. |

The fleet summary selects roadside rows from January 1 of the harvest year minus two through the available data, at most the newest 25,000 per USDOT. Its cutoff and source receipts are stored in each row. Publication checks that the summary receipt matches the actual roadside and decode Parquets, and both publisher paths discard an absent, legacy or mismatched receipt before staging. The browser requires the receipt to match the generation's `publication-manifest.json` and reports the summary as unavailable when it does not; a manifest read error remains an error. Full drilldown remains a separate fetch of roadside records and decoded units. Measured receipts and the sampled parity scope are in `MEASUREMENTS.md` (Fleet summary precompute); parity excludes capped carriers and browser formatting.

`carrier_signals.parquet` and `snapshot_stats.json` exist so a browser does not recompute snapshot-invariant figures. They are written after the main build, they read no raw CSV, and a generation without them still renders through the older scans.

`meta.json` supplies version, generation time, file hashes, byte sizes and row counts. Read a release's actual schema for its columns/types; the manifest's `derived_fields` is only a subset. `carriers_details.parquet` and `safety.parquet` are written in USDOT order with 32,768-row groups; unchanged-harvest freshness checks reject older non-monotonic key layouts and rebuild them. `carrier_signals` is also DOT-sorted. Search remains on `carriers_details`: all searchable fields and the count use the same artifact, so no partial search index can undercount officer, street, email or mailing matches. Other outputs include change-feed metadata, scoped stats, inspection analytics, the weekly outcome file `market_weeks.json` (history weeks plus optional `crash_weeks` and `tractor_weeks` when raw crash / roadside unit CSVs are present), the snapshot ledger `market_snapshots.json`, truck analytics and fuel/footer JSONs; see the publication inventory in OPERATIONS.

Inspect a generated schema from the repository root:

```sh
python - <<'PY'
import duckdb
print(duckdb.sql("DESCRIBE SELECT * FROM read_parquet('data/export/carriers_details.parquet')").fetchall())
PY
```

See [DATA-SEMANTICS.md](DATA-SEMANTICS.md) before interpreting or changing fields.
