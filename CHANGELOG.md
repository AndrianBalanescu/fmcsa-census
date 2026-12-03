# Changelog

## 2026-12-03

- The carrier row shows an out-of-service order when the snapshot has one. One result opens as a card. The List and Cards switch appears when the list has two or more rows.
- Status and About describe the published file. Out of service is an order with no rescind date.
- The harvest timer reads the eight source timestamps every 5 minutes. A full download runs when a source version changes, or when the fuel file is missing or older than 24 hours.
- Requests to `transportation.gov`, `dot.gov`, and `eia.gov` send `OhMyCarrier/1.0` and the About page URL.
- `scripts/query_api.py` serves GET JSON from the published Parquet directory. The static site does not run that process.
