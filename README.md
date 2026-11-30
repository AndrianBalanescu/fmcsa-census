# OhMyCarrier

A browser for a dated snapshot of public FMCSA carrier files. Queries run in the visitor's browser with DuckDB-WASM. The app does not score a carrier, does not check who holds a mailbox, and does not decide a case.

This tree was extracted from the local archive at `ohmycarrier`. That archive still holds the essays, axioms, and audits. This repository is only the dataset application and the pipeline that builds its Parquet files.

## Run the app

```bash
cd web
bun install
bun run dev
```

Open `http://localhost:3000`. Point `NUXT_PUBLIC_DATA_BASE_URL` at a folder that serves `meta.json` and the Parquet artifacts if they are not under `web/public/data/`.

## Refresh the files

```bash
pip install duckdb
python ingest/pipeline.py
```

`scripts/fuel_price.py` writes the EIA diesel snapshot the status page reads. `scripts/footer_stats.py` writes the footer pills. Both expect artifacts already present under `web/public/data/`.

## What is on purpose

Search, stats, dataset status, sources, the Parquet/OpenAPI reference, the QCMobile verify page, and the AGPL license. Missing fields stay missing. A blank safety rating is not a bad rating.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE). FMCSA records are public domain.
