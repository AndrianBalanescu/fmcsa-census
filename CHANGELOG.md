# Changelog

## 2026-12-12

- `roadside_units.parquet` and `vin_plate_index.parquet` are written with a total row order, and the roadside COPY runs on one thread. Measured on the unchanged roadside CSV: four threads wrote a different file on every run, one thread is byte-identical. 284 MB of every generation changed for no reason.
- Publication is gated to one FMCSA generation per six hours (`FMCSA_MIN_PUBLISH_INTERVAL_SECONDS`), and unchanged files are copied server-side in R2 instead of being uploaded again. The generation is still complete and immutable under its own prefix.
- Source CSVs are downloaded through paginated SODA. The resume state is pinned to the source version, every page's columns must match the first page, the written CSV is re-counted before it replaces the target, and the exhausted-retry error no longer includes the token-bearing URL.
- `carrier_signals.parquet` ranks share a place instead of inventing an order: 12,120 carriers tie at the top AVG. The AVG and run boards show one row per distinct value with a tie count, and join a deduplicated carrier name.
- `reported_miles` boards are compiled into the stats scope files, so the browser no longer scans `carriers_details.parquet` for them.
- `left_off` and `reported_miles` say whether the board is loading, absent from the generation, failed, or genuinely empty.
- An unreadable desk-signals source stops the build instead of publishing NULL signals, and the browser only trusts `carrier_signals.parquet` after a DESCRIBE.
- `data/generation.json` at the R2 root is the one constant pointer. Pages resolves it when dispatched without inputs; the repository variables are no longer written or read.
- The GitHub release asset list and the fallback restore check now name the same files, including the desk signals, `trailer_seen`, `inactive_contacts` and the market JSONs.

## 2026-12-10

- The harvest publishes all ten sources: `authority_history.parquet` and `violations.parquet` joined the generation. The authority bind was corrected from the phantom `mod_col_1` to the real `op_auth_type` column.
- A failed download reuses the source body it already wrote instead of restarting from zero.
- The OOS regression fixture carries the `mcs150_mileage`/`mcs150_mileage_year` columns the producer reads.
- An unrescinded order whose date the file cannot read is counted in `oos_unknown_date_orders` and shown as OUT OF SERVICE · DATE UNKNOWN, instead of being dropped as a shifted row. A rescind dated today is rescinded, and the boundary is the UTC date. The rules live in `ingest/oos_selection.py`, shared by the producer and `scripts/audit_health.py`.
- Inspection rates are NULL when there are no inspections of that kind. A missing bond or cargo required flag, and a missing MCS-150 date, stay NULL instead of `N`.
- The QCMobile sample counts every attempt before the next call, so a crash cannot reset the daily cap. The synthetic Benchmark and Demo Diff buttons are gone; the coffee button that was never wired is gone too.
- A data host that cannot be read is reported as unreadable, not as a snapshot without the file. Status and About describe the open order the same way the tooltips do.

## 2026-12-09

- `nuxt dev` proxies `/data` to the live generation, so the dev server reads the same snapshot as the site.
- Roadside stops and hit counts, inspection level cards, and the filter composer with category-gap chips.

## 2026-12-03

- The carrier row shows an out-of-service order when the snapshot has one. One result opens as a card. The List and Cards switch appears when the list has two or more rows.
- Status and About describe the published file. Out of service is an order with no rescind date.
- The harvest timer reads the ten source timestamps every 5 minutes. A full download runs when a source version changes, or when the fuel file is missing or older than 24 hours.
- Requests to `transportation.gov`, `dot.gov`, and `eia.gov` send `OhMyCarrier/1.0` and the About page URL.
- `scripts/query_api.py` serves GET JSON from the published Parquet directory. The static site does not run that process.
