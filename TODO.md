# Open work

## Profile history in the browser

`profile_history.parquet` is written on the publisher VM (46 KB, 11,510 steps, after the 2026-12-03 rebuild). It is not in the browser file list. The carrier row still reads the 30-day `changes.parquet` filing chips.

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

`data.ohmycarrier.com/data/` still serves the 2026-10-28 `meta.json`. The site selector points at `generations/`. The status page says so. The old objects are still on R2.
