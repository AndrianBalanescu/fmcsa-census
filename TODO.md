# Open work

## Profile history in the browser

`profile_history.parquet` is written on the Hostinger disk (46 KB, 11,510 steps, after the 2026-12-03 rebuild). It is not in the browser file list. The carrier row still reads the 30-day `changes.parquet` filing chips.

When the file is published, a number field shows the net and the step count. A text field shows a count that opens the existing Changes view for that DOT and field.

Contact columns (name, DBA, street, city, state, ZIP, phone, email, officers) were absent on the Nov 26 snapshot used as the baseline. They are compared on the next harvest, not invented for the first wide snapshot.

## QCMobile sample on the publisher

`scripts/qcmobile_sample.py` runs at the end of `fetch_publish.sh` only when `FMCSA_WEBKEY` is set. Cap is 40 carrier lookups per UTC day. HTTP 429 stops the day. The ledger is `data/export/qcmobile-sample.jsonl` on the VM.

The Hostinger checkout does not have this script until it pulls. The key belongs in `/etc/fmcsa-census.env`, not in the site. About already describes the sample. That sentence is ahead of the first ledger row.

## GitHub ingest

The Actions ingest workflow is manual. The last full run failed with HTTP 410 while downloading census and crashes, so `inspections_history.parquet` was never produced and nothing was uploaded. Leave the schedule off until a manual run finishes a generation.

## Old R2 prefix

`data.ohmycarrier.com/data/` still serves the 2026-10-28 `meta.json`. The site selector points at `generations/`. Do not treat the bare `data/` prefix as the live snapshot.
