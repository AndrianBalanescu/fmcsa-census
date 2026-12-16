# Open work

## Published 2026-12-16

Generation `20261216T230154Z-d9355bffd028` finished at 2026-12-16T23:03:54Z. `https://data.ohmycarrier.com/data/generation.json` and `https://ohmycarrier.com/data/generation.json` both name it. The public re-read checked 138 files and the seven PAR1 ranges. `category_pool.json` is in that receipt. The 20261213 generation still 404s the pool.

The first build of the day died in the MC audit before upload. Five USDOTs each have an MC docket equal to the published number and a second census row with an MX or blank prefix. The audit now requires the published number to match an MC or FF docket on that USDOT. The 22:13 UTC rebuild then logged `402,341 changes (filing steps kept; inspection and crash touches roll for 30 days)` and left the unchanged roadside, VIN, history, violation, and authority outputs in place. `truck_analytics.py` then got HTTP 503 from Socrata. The 23:01 UTC `run` found the source stamps unchanged, kept the analytics file already on disk, and uploaded.

`fmcsa-census-harvest.timer` is active. The 23:36 UTC tick logged `changed=false` and exited. An idle tick does not prove the new download.

## Watch next

- When inspections or crashes `rowsUpdatedAt` moves, the log must show `change_date >=` and `merged N rows`. Census, orders, insurance, authority, roadside, and violations stay whole-file downloads. A row that leaves the federal extract stays until a full download. This path has not run yet.
- On the VM, `python scripts/incremental_diff.py --old /opt/fmcsa-census/data/hold/inspections-20261211.csv --new /opt/fmcsa-census/data/raw/inspections.csv --kind inspections`. Keep the hold file. The previous crashes body was overwritten, so crashes have no pair to diff.
- A later ledger rebuild should not drop a filing step because it aged past 30 days. Inspection and crash touch-rows still drop after 30 days. Months the old filter already dropped are not reconstructed.
- `truck_analytics.py` still calls Socrata for the roadside aggregates. A 503 there stops publication even when the Parquets are already built. The file from 20:46 UTC was reused once. The next `changed=true` run calls Socrata again.
- R2 still server-side copies an unchanged object into the new generation prefix. Point the receipt at the previous key only after `verify_public` and the browser can read that key. Until then a missing object under the new prefix is a 404.
- The carrier row shows the latest 10 filing steps. The national feed opens on 24 hours and can query 90 days and 6 months. The lab row's "latest 10" caption is still an uncommitted edit on the Mac.

`safety.parquet` and `changes.parquet` are still rewritten on every rebuild. Inspection history and shippers are rewritten only when the inspections CSV changes, and that rewrite still scans the whole file. Leave the search files one row per USDOT. Do not fold the fact tables into them. Do not send a row patch to R2.

## Profile history in the browser

`profile_history.parquet` is written on the publisher VM (46 KB, 11,510 steps, after the 2026-12-03 rebuild). It is not in the browser file list. The carrier row reads filing steps from `changes.parquet`.

When the file is published, a number field shows the net and the step count. A text field shows a count that opens the existing Changes view for that DOT and field.

Contact columns (name, DBA, street, city, state, ZIP, phone, email, officers) were absent on the Nov 26 snapshot used as the baseline. They are compared on the next harvest, not invented for the first wide snapshot.

## QCMobile sample on the publisher

`scripts/qcmobile_sample.py` runs at the end of a full harvest only when `FMCSA_WEBKEY` is set. The key belongs in the publisher environment file, not in the site. The public pages do not describe this sample. There is no ledger row yet.

## Query service

`scripts/query_api.py` is a separate process. The static site does not start it. A deployment has to choose a host, a data directory, and who may call it.

## GitHub ingest

The Actions ingest workflow stays manual. The VM timer is the publisher; do not enable a schedule while the VM owns publication.

The `data-latest` release is incomplete (14 assets, written 2026-11-30) and is the only documented recovery path if the VM is lost. The workflow lists and the fallback check were aligned on 2026-12-12, but nothing heals until one manual `ingest.yml` run succeeds. Pages no longer reads the release: an input-free dispatch resolves the constant R2 pointer `data/generation.json`.

## R2 retention

Generations are never deleted. The bucket held 29.56 GB across 48 generations on 2026-12-12 and grows with every publication. Decide a retention window before it becomes a cost.

## Old R2 prefix

`data.ohmycarrier.com/data/` still serves the 2026-10-28 `meta.json`. The site selector points at `generations/`. The old objects are still on R2.

## Status page

`web/app/pages/status.vue` hardcodes that `data.ohmycarrier.com/data/` is dataset_version 2026-10-28. Read both generation pointers instead. `rowsUpdatedAt` from `meta.json` is commented out, and the feed stamp renders only when it differs from the meta stamp, so a matching stamp shows nothing. The VIN index blurb still says the file carries the inspection reference. `carrier_signals`, `category_pool`, and `snapshot_stats` have no label in the output list. The page should say which inputs are a whole file and which are `change_date`.
