# Open work

## Profile history in the browser

`profile_history.parquet` is written on the publisher VM (46 KB, 11,510 steps, after the 2026-12-03 rebuild). It is not in the browser file list. The carrier row still reads the 30-day `changes.parquet` filing chips.

When the file is published, a number field shows the net and the step count. A text field shows a count that opens the existing Changes view for that DOT and field.

Contact columns (name, DBA, street, city, state, ZIP, phone, email, officers) were absent on the Nov 26 snapshot used as the baseline. They are compared on the next harvest, not invented for the first wide snapshot.

## Install the 5-minute timer

The checked-in unit reads source timestamps every 5 minutes and runs the full harvest only when a version changes or the fuel file is older than 24 hours. The unit currently running on the publisher is still the previous schedule. Install the checked-in unit and reload the daemon before expecting the new interval.

## QCMobile sample on the publisher

`scripts/qcmobile_sample.py` runs at the end of a full harvest only when `FMCSA_WEBKEY` is set. The key belongs in the publisher environment file, not in the site. The public pages do not describe this sample. There is no ledger row yet.

## Query service

`scripts/query_api.py` is a separate process. The static site does not start it. A deployment has to choose a host, a data directory, and who may call it.

## GitHub ingest

The Actions ingest workflow is manual. The last full run failed with HTTP 410 while downloading census and crashes, so `inspections_history.parquet` was never produced and nothing was uploaded. Leave the schedule off until a manual run finishes a generation.

## Old R2 prefix

`data.ohmycarrier.com/data/` still serves the 2026-10-28 `meta.json`. The site selector points at `generations/`. Do not treat the bare `data/` prefix as the live snapshot.
