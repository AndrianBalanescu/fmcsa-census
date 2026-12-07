# Datasets and data path

## Application flow

`ingest/pipeline.py` checks source versions, downloads changed/missing CSVs, builds Parquets, enriches profiles through `carrier_insights.py`, and writes `meta.json`. Publication and recovery are documented in [OPERATIONS.md](OPERATIONS.md).

In the browser, `siteUrl` resolves the configured data base, `resolveDataSource` selects remote or eligible OPFS files, and the shared DuckDB worker queries them. `index.vue` owns search/filter/URL/list/export state; `CarrierRecordRow.vue` lazily loads inspection and fleet detail. `useStats.ts` reads `stats/index.json` and the selected jurisdiction file.

## Bulk sources

The links below identify Socrata datasets, not fixed daily snapshots. Rows and metadata can change. The VM timer `fmcsa-census-harvest.timer` reads the eight source timestamps every 5 minutes. `refresh_sources` downloads CSVs when the recorded `rowsUpdatedAt`/`dataUpdatedAt` version changes or a source file is missing. The same timer also runs the harvest when the fuel file is older than 24 hours. An unchanged publisher version does not cut a new census snapshot. That timestamp detects a publisher-version change; it does not identify changed rows. The pipeline performs full source downloads for changed inputs, not server-side row deltas.

| Key | Dataset | Use |
|---|---|---|
| `census` | [data.transportation.gov/d/az4n-8mr2](https://data.transportation.gov/d/az4n-8mr2) | Registration, contacts, fleet and profile fields |
| `crashes` | [data.transportation.gov/d/aayw-vxb3](https://data.transportation.gov/d/aayw-vxb3) | Crash summaries and change events |
| `inspections` | [data.transportation.gov/d/fx4q-ay7w](https://data.transportation.gov/d/fx4q-ay7w) | Safety summaries, history, shipper observations and analytics |
| `carrier_awh` | [data.transportation.gov/d/6eyk-hxee](https://data.transportation.gov/d/6eyk-hxee) | Selected authority/insurance fields and snapshot changes |
| `oos_orders` | [data.transportation.gov/d/p2mt-9ige](https://data.transportation.gov/d/p2mt-9ige) | OOS orders and rescind history |
| `revocations` | [data.transportation.gov/d/wb4f-neki](https://data.transportation.gov/d/wb4f-neki) | Motus suspension-history row counts |
| `roadside_units` | [data.transportation.gov/d/rbkj-cgst](https://data.transportation.gov/d/rbkj-cgst) | Recorded VIN/plate observations |
| `insurance` | [data.transportation.gov/d/c5y8-a4uz](https://data.transportation.gov/d/c5y8-a4uz) | Motus insurance form rows. The profile counts every form. `broker_bonds.parquet` keeps BMC-84/85. |
| `authority_history` | [data.transportation.gov/d/9mw4-x3tu](https://data.transportation.gov/d/9mw4-x3tu) | Live AuthHist read when a record opens. Not one of the seven browser files. |

## Seven Parquet outputs

| File | Producer | Contents |
|---|---|---|
| `carriers_details.parquet` | `build_carriers_details` + `generate_carrier_insights` | A/P census profiles, selected authority/insurance/OOS fields, normalized contact keys and counts |
| `safety.parquet` | `build_safety_24mo` | Per-DOT inspection/crash aggregates over a 731-day cutoff |
| `changes.parquet` | `build_change_ledger` | Rolling observed field changes and source events |
| `inspections_history.parquet` | `build_inspection_supplementary` | Selected inspection history fields |
| `carrier_shippers.parquet` | `build_inspection_supplementary` | Counts and latest dates of shipper-text observations |
| `broker_bonds.parquet` | `build_broker_bonds` | BMC-84/85 policy records and effective dates |
| `vin_plate_index.parquet` | `build_vin_plate_index` | Normalized VIN/plate, DOT and inspection references |

`inactive_contacts.parquet` is written beside those seven when `census_raw.csv` is present. It keeps status I identity rows whose phone, email, or address key also appears on an active registration. The Hostinger harvest copies it when the file is there. It is not one of the seven required downloads. A browser asks for it only after the local setting for inactive filings is on and a shared key is opened.

`meta.json` supplies version, generation time, file hashes, byte sizes and row counts. Read a release's actual schema for its columns/types; the manifest's `derived_fields` is only a subset. Other outputs include change-feed metadata, scoped stats, inspection analytics, the weekly outcome file `market_weeks.json` (history weeks plus optional `crash_weeks` and `tractor_weeks` when raw crash / roadside unit CSVs are present), the snapshot ledger `market_snapshots.json`, truck analytics and fuel/footer JSONs; see the publication inventory in OPERATIONS.

Inspect a generated schema from the repository root:

```sh
python - <<'PY'
import duckdb
print(duckdb.sql("DESCRIBE SELECT * FROM read_parquet('data/export/carriers_details.parquet')").fetchall())
PY
```

See [DATA-SEMANTICS.md](DATA-SEMANTICS.md) before interpreting or changing fields.
