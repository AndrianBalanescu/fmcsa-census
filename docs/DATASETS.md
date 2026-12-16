# Datasets and data path

## Application flow

`ingest/pipeline.py` checks source versions, downloads changed/missing CSVs, builds Parquets, enriches profiles through `carrier_insights.py`, and writes `meta.json`. Publication and recovery are documented in [OPERATIONS.md](OPERATIONS.md).

Source CSVs are downloaded through the paginated SODA resource endpoint (`$order=:id`, 100,000 rows per page) rather than `api/views/<id>/rows.csv?accessType=DOWNLOAD`: that export endpoint is deprecated with a 22 Dec 2026 sunset and ignores `Range`, so a multi-gigabyte source could not be resumed after a dropped connection. A page counts only after its records parse and match the baseline count fetched first; the download resumes at the last complete page and replaces the existing CSV only when every expected record is on disk. Column names are uppercased from the SODA field names, and `authority_history` field `mod_col_1` is mapped to `OP_AUTH_TYPE` by an explicit literal. The metadata loop that was meant to supply the rest does not run: Socrata column objects carry no `fieldType`, so a display-name lookup would be dead code. Every other source differs from the old export only in letter case, which DuckDB identifiers ignore.

In the browser, `siteUrl` resolves the configured data base, `resolveDataSource` selects remote or eligible OPFS files, and the shared DuckDB worker queries them. `index.vue` owns search/filter/URL/list/export state; `CarrierRecordRow.vue` lazily loads inspection and fleet detail. `useStats.ts` reads `stats/index.json` and the selected jurisdiction file.

## Bulk sources

The links below identify Socrata datasets, not fixed daily snapshots. Rows and metadata can change. The VM timer `fmcsa-census-harvest.timer` reads the source timestamps for the ten keys in the table below every 5 minutes. `refresh_sources` downloads CSVs when the recorded `rowsUpdatedAt`/`dataUpdatedAt` version changes or a source file is missing. The same timer also runs the harvest when the fuel file is older than 24 hours. An unchanged publisher version does not cut a new census snapshot. That timestamp detects a publisher-version change; it does not identify changed rows. The pipeline performs full source downloads for changed inputs, not server-side row deltas. Inspections (`fx4q-ay7w`) and crashes (`aayw-vxb3`) are the exception once a CSV is already on disk: the next run asks SODA for `change_date` at or after the newest `CHANGE_DATE` in that file and merges those rows by `INSPECTION_ID` or `CRASH_ID`. A row that leaves the federal extract is not in that answer. Census, orders, insurance, authority, roadside, and violations stay whole-file downloads. The change-date path was checked against the live SODA API on 2026-12-16: `change_date >= '20261209'` on inspections returned 122,697 rows, and the same field on crashes returned rows. On the inspections CSV saved that day from the 11 December file, 1,150,415 of 8,304,555 rows had `CHANGE_DATE` later than `MCMIS_ADD_DATE`.

| Key | Dataset | Use |
|---|---|---|
| `census` | [data.transportation.gov/d/az4n-8mr2](https://data.transportation.gov/d/az4n-8mr2) | Registration, contacts, fleet and profile fields |
| `crashes` | [data.transportation.gov/d/aayw-vxb3](https://data.transportation.gov/d/aayw-vxb3) | Crash summaries and change events |
| `inspections` | [data.transportation.gov/d/fx4q-ay7w](https://data.transportation.gov/d/fx4q-ay7w) | Safety summaries, history, shipper observations and analytics |
| `carrier_awh` | [data.transportation.gov/d/6eyk-hxee](https://data.transportation.gov/d/6eyk-hxee) | Selected authority/insurance fields and snapshot changes |
| `oos_orders` | [data.transportation.gov/d/p2mt-9ige](https://data.transportation.gov/d/p2mt-9ige) | OOS orders and rescind history |
| `revocations` | [data.transportation.gov/d/wb4f-neki](https://data.transportation.gov/d/wb4f-neki) | Motus suspension-history row counts |
| `roadside_units` | [data.transportation.gov/d/rbkj-cgst](https://data.transportation.gov/d/rbkj-cgst) | Recorded VIN/plate observations |
| `insurance` | [data.transportation.gov/d/c5y8-a4uz](https://data.transportation.gov/d/c5y8-a4uz) | Motus insurance form rows. The profile counts every form. `broker_bonds.parquet` keeps BMC-84/85. `insurance_filings.parquet` keeps every form. |
| `violations` | [data.transportation.gov/d/8mt8-2mdr](https://data.transportation.gov/d/8mt8-2mdr) | Citation text. `violations.parquet` is one row per citation, sorted by USDOT. `violation_codes.json` is the code census for that file. |
| `authority_history` | [data.transportation.gov/d/9mw4-x3tu](https://data.transportation.gov/d/9mw4-x3tu) | AuthHist. `authority_history.parquet` is sorted by USDOT. The opened record reads the newest 40 served dates. |

## Seven Parquet outputs

| File | Producer | Contents |
|---|---|---|
| `carriers_details.parquet` | `build_carriers_details` + `generate_carrier_insights` | A/P census profiles, selected authority/insurance/OOS fields, normalized contact keys and counts |
| `safety.parquet` | `build_safety_24mo` | Per-DOT inspection/crash aggregates over a 731-day cutoff |
| `changes.parquet` | `build_change_ledger` | Rolling observed field changes and source events |
| `inspections_history.parquet` | `build_inspection_supplementary` | Selected inspection history fields |
| `carrier_shippers.parquet` | `build_inspection_supplementary` | Counts and latest dates of shipper-text observations |
| `broker_bonds.parquet` | `build_broker_bonds` | BMC-84/85 policy records and effective dates |
| `vin_plate_index.parquet` | `build_vin_plate_index` | Normalized VIN, plate, DOT, and plate state. One row per source stop. Report number and date are on `roadside_units.parquet`. |

`inactive_contacts.parquet` is written beside those seven when `census_raw.csv` is present. It keeps status I identity rows whose phone, email, or address key also appears on an active registration. The harvest copies it when the file is there, and `write_dataset_meta` records its sha256 and byte size. It is not one of the seven required downloads. A browser asks for it only after the local setting for inactive filings is on and a shared key is opened.

Companion Parquets are written in the same harvest and copied to R2 when the file is there. A browser range-reads one USDOT. They are not part of the seven-file offline download.

| File | Source CSV already on the VM, or a new download | What a card reads |
|---|---|---|
| `violations.parquet` | New download, `8mt8-2mdr` | Citation rows for one USDOT, newest 5,000 |
| `violation_codes.json` | Built with that file | Code, citation count, and carrier count for this generation |
| `authority_history.parquet` | New download, `9mw4-x3tu` | Newest 40 served dates for one USDOT |
| `roadside_units.parquet` | The roadside CSV already downloaded for the VIN index | Make, VIN, plate, trailer, and stop counts, newest 5,000 in the last three calendar years |

Both `vin_plate_index.parquet` and `roadside_units.parquet` are written with a total row order, so the same source CSV produces the same bytes and the published SHA-256 can be reproduced. `vin_plate_index` writes `vin_norm`, `plate_norm`, `dot`, and `lic_state`, and orders by those plus the source report number, report state, and inspection date, on one thread. `roadside_units` keeps `dot, ymd DESC, report_number, vin` first because a browser range-reads those, then adds the remaining selected columns, and writes on one thread: measured 2026-12-12 on the unchanged roadside CSV, the parallel Parquet writer reordered rows that were already sorted, so four threads produced a different file on every run. One thread costs about 19 s on 5.8M rows.
| `category_pool.json` | Built with that file | National stop counts for the six category-gap cells. The harvest copies it when the file is there, and `meta.json` hashes it. The desk reads this instead of scanning the roadside parquet for the pool. Generation `20261213T045154Z-dfc8858f1460` does not have it (HTTP 404); the desk on that generation still scans. Generation `20261216T230154Z-d9355bffd028` includes it. |
| `insurance_filings.parquet` | The insurance CSV already downloaded | Every form row for one USDOT, newest 200 |
| `inactive_census.parquet` | The census CSV already downloaded | One status I row when an exact DOT or MC is absent from the active and pending file |
| `trailer_seen.parquet` | The roadside CSV already downloaded for the VIN index | One row per USDOT: distinct 17-character trailer VINs, and how many of those VINs also appear on another USDOT |
| `carrier_signals.parquet` | `ingest/build_desk_signals.py`, from the Parquets this harvest already wrote | One row per USDOT: file points, AVG place, the seven roadside category-stop counts, distinct 17-character VINs, and the four longest inspection runs |
| `snapshot_stats.json` | Built with that file | Snapshot scalars: pooled out-of-service rates, heavy-count greens, the AVG top-1000 and top-100 board, the four run boards, and the roadside date window |

`carrier_signals.parquet` and `snapshot_stats.json` exist so a browser does not recompute snapshot-invariant figures. They are written after the main build, they read no raw CSV, and a generation without them still renders through the older scans.

`meta.json` supplies version, generation time, file hashes, byte sizes and row counts. Read a release's actual schema for its columns/types; the manifest's `derived_fields` is only a subset. Other outputs include change-feed metadata, scoped stats, inspection analytics, the weekly outcome file `market_weeks.json` (history weeks plus optional `crash_weeks` and `tractor_weeks` when raw crash / roadside unit CSVs are present), the snapshot ledger `market_snapshots.json`, truck analytics and fuel/footer JSONs; see the publication inventory in OPERATIONS.

Inspect a generated schema from the repository root:

```sh
python - <<'PY'
import duckdb
print(duckdb.sql("DESCRIBE SELECT * FROM read_parquet('data/export/carriers_details.parquet')").fetchall())
PY
```

See [DATA-SEMANTICS.md](DATA-SEMANTICS.md) before interpreting or changing fields.
