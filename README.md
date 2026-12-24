# OhMyCarrier

OhMyCarrier opens one dated public FMCSA snapshot in the browser. Search on the page runs in DuckDB-WASM over the published Parquet files. The ETL writes those files. `python scripts/query_api.py` answers GET JSON from that same directory. The static site does not run it.

A search takes a USDOT, an MC number, a name, an officer, a phone, an email, a VIN, a plate, or a report number.

The carrier row shows the published company record: legal name and DBA, address, phone, email, officers, common and contract and broker authority, BIPD, cargo and bond filings, safety rating, and the out-of-service order selected by rescind date. Fleet and driver counts are the MCS-150 filing. The 24-month block counts inspections, crashes, and out-of-service inspections from the snapshot.

Opening the row loads that DOT's inspection history, roadside unit and VIN sightings, and shipper names recorded on inspections. Shared phone, email, and address keys open the other DOTs that carry the same normalized contact. Lists stay in the browser. A DOT list can be opened from the URL. `/embed/[dot]` is the same record for one DOT. `/stats` reads the compiled jurisdiction files, the roadside unit file, and the change ledger. Filing steps in that ledger stay. The feed opens on the last 24 hours.

A row is that published filing on the snapshot date, plus the 24-month inspection and crash counts and the gaps versus the pool. A blank safety rating is Unrated. Out of service is the order on the record. Authority is the common, contract, and broker filing, shown separately. A shared phone, email, or address is a contact match on the census.

## Run the app

```sh
cd web
bun install
bun run dev
```

`bun run dev` reads the generation named by `https://ohmycarrier.com/data/generation.json` and serves the app at `http://127.0.0.1:3000`. Set `NUXT_DEV_DATA=local` to read `web/public/data/` instead. Set `NUXT_PUBLIC_DATA_BASE_URL` to pin another `https://…/generations/<id>` base. See [web/README.md](web/README.md).

## Refresh the files

```sh
python -m pip install duckdb
python ingest/pipeline.py
```

`python ingest/pipeline.py` writes the Parquet and JSON files. Publication is [docs/OPERATIONS.md](docs/OPERATIONS.md). `scripts/fuel_price.py` writes the EIA diesel snapshot. `scripts/footer_stats.py` writes the footer counts. Both expect artifacts already under `web/public/data/`.

Features: [docs/FEATURES.md](docs/FEATURES.md). Field rules: [docs/DATA-SEMANTICS.md](docs/DATA-SEMANTICS.md). Source IDs and outputs: [docs/DATASETS.md](docs/DATASETS.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE). FMCSA records are public domain.
