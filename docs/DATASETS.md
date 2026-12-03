# Datasets and data path

## Application flow

`ingest/pipeline.py` checks source versions, downloads changed/missing CSVs, builds Parquets, enriches profiles through `carrier_insights.py`, and writes `meta.json`. Publication and recovery are documented in [OPERATIONS.md](OPERATIONS.md).

In the browser, `siteUrl` resolves the configured data base, `resolveDataSource` selects remote or eligible OPFS files, and the shared DuckDB worker queries them. `index.vue` owns search/filter/URL/list/export state; `CarrierRecordRow.vue` lazily loads inspection and fleet detail. `useStats.ts` reads `stats/index.json` and the selected jurisdiction file.

## Bulk sources

The links below identify Socrata datasets, not fixed daily snapshots. Rows and metadata can change; the workflow polls source metadata daily at 12:17 UTC, and `refresh_sources` downloads CSVs when the recorded `rowsUpdatedAt`/`dataUpdatedAt` version changes or a source file is missing. That timestamp detects a publisher-version change; it does not identify changed rows. The pipeline performs full source downloads for changed inputs, not server-side row deltas.

| Key | Socrata source page | CSV endpoint used by pipeline | Use |
|---|---|---|---|
| `census` | [FMCSA census](https://data.transportation.gov/d/az4n-8mr2) | [Download CSV](https://data.transportation.gov/api/views/az4n-8mr2/rows.csv?accessType=DOWNLOAD) | Registration, contacts, fleet and profile fields |
| `crashes` | [FMCSA crashes](https://data.transportation.gov/d/aayw-vxb3) | [Download CSV](https://data.transportation.gov/api/views/aayw-vxb3/rows.csv?accessType=DOWNLOAD) | Crash summaries and change events |
| `inspections` | [FMCSA inspections](https://data.transportation.gov/d/fx4q-ay7w) | [Download CSV](https://data.transportation.gov/api/views/fx4q-ay7w/rows.csv?accessType=DOWNLOAD) | Safety summaries, history, shipper observations and analytics |
| `carrier_awh` | [FMCSA carrier authority history](https://data.transportation.gov/d/6eyk-hxee) | [Download CSV](https://data.transportation.gov/api/views/6eyk-hxee/rows.csv?accessType=DOWNLOAD) | Selected authority/insurance fields and snapshot changes |
| `oos_orders` | [FMCSA OOS orders](https://data.transportation.gov/d/p2mt-9ige) | [Download CSV](https://data.transportation.gov/api/views/p2mt-9ige/rows.csv?accessType=DOWNLOAD) | OOS orders and rescind history |
| `revocations` | [FMCSA RevokeSuspend history](https://data.transportation.gov/d/wb4f-neki) | [Download CSV](https://data.transportation.gov/api/views/wb4f-neki/rows.csv?accessType=DOWNLOAD) | Motus suspension-history row counts |
| `roadside_units` | [FMCSA roadside units](https://data.transportation.gov/d/rbkj-cgst) | [Download CSV](https://data.transportation.gov/api/views/rbkj-cgst/rows.csv?accessType=DOWNLOAD) | Recorded VIN/plate observations |
| `insurance` | [FMCSA Motus insurance filings](https://data.transportation.gov/d/c5y8-a4uz) | [Download CSV](https://data.transportation.gov/api/views/c5y8-a4uz/rows.csv?accessType=DOWNLOAD) | Motus BMC-84/85 filings |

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

`meta.json` supplies version, generation time, file hashes, byte sizes and row counts. Read a release's actual schema for its columns/types; the manifest's `derived_fields` is only a subset. Other outputs include change-feed metadata, scoped stats, inspection analytics, truck analytics and fuel/footer JSONs; see the publication inventory in OPERATIONS.

Inspect a generated schema from the repository root:

```sh
python - <<'PY'
import duckdb
print(duckdb.sql("DESCRIBE SELECT * FROM read_parquet('data/export/carriers_details.parquet')").fetchall())
PY
```

See [DATA-SEMANTICS.md](DATA-SEMANTICS.md) before interpreting or changing fields.
