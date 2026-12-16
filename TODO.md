# Open work

## Plan

1. Let the harvest that started 2026-12-16T17:09:11Z finish. Do not restart it and do not pull onto the VM while `fetch_publish.sh` is running. When it publishes, verify both generation pointers, the seven PAR1 reads, `category_pool.json` on that generation URL, and Pages. Start `fmcsa-census-harvest.timer`. Diff `data/hold/inspections-20261211.csv` against the new inspections CSV. Keep the hold file.
2. The next pipeline process is the `CHANGE_DATE` test and the filing-ledger test. It runs when a source stamp moves, or when the ledger is rebuilt. An idle watch proves nothing.
3. Cook skip for unchanged inputs is in `pipeline.py` as of this file's commit. It is not on the running process. R2 still server-side copies an unchanged object into the new generation prefix. Stop storing that second copy only after `verify_public` and the browser can read the previous generation's key for that hash. Until then a missing object under the new prefix is a 404.

## This harvest, then the next process

The harvest that started 2026-12-16T17:09:11Z loaded the code from before the `CHANGE_DATE` merge and the filing-ledger change. It is still a full SODA download. GitHub and the VM checkout are later (`c94a4c6` on 2026-12-16). The five-minute timer is stopped. When this service exits, start `fmcsa-census-harvest.timer`. Nothing else schedules the next watch.

When this run publishes, check that before treating the new download path as done:

- `https://data.ohmycarrier.com/data/generation.json` and `https://ohmycarrier.com/data/generation.json` name the same new generation. The site was still on `20261213T045154Z-dfc8858f1460`.
- The seven required Parquets answer a PAR1 range read. Hashes match `meta.json`. `category_pool.json` is on that generation URL. The 20261213 generation returns 404 for it, and the desk on that generation still scans `roadside_units.parquet`.
- Pages built from that pointer.
- On the VM, `python scripts/incremental_diff.py --old /opt/fmcsa-census/data/hold/inspections-20261211.csv --new /opt/fmcsa-census/data/raw/inspections.csv --kind inspections`. Keep the hold file. The previous crashes body was overwritten, so crashes have no pair to diff.

The next pipeline process is the first one that can show the new path. A watch whose source stamps did not move does not download and does not rebuild the ledger.

- Inspections and crashes, when the CSV is already on disk, log `change_date >=` and `merged N rows`. That is the test. Census, orders, insurance, authority, roadside, and violations stay whole-file downloads. A row that leaves the federal extract stays in the local file until a full download.
- Filing steps in `changes.parquet` stay, with no age cap. Inspection and crash touch-rows in that file still drop after 30 days. Months the old filter already dropped are not reconstructed. The proof is a rebuild, not an idle watch: the filing-row count does not shrink because a step aged out.
- The carrier row shows the latest 10 filing steps. The national feed opens on 24 hours and can query 90 days and 6 months. The lab row's "latest 10" caption is still an uncommitted edit on the Mac.

`CHANGE_DATE` cuts the inspection and crash download. `safety.parquet` and `changes.parquet` are still rewritten on every rebuild. Inspection history and shippers are rewritten only when the inspections CSV changes, and that rewrite still scans the whole file. Leave the search files one row per USDOT. Do not fold the fact tables into them. Do not send a row patch to R2.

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
