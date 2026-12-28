# Portable VM harvester

Use a **dedicated checkout**, not an existing serving application's directory.
The pipeline and footer/audit helpers intentionally read fixed `data/` and
`web/public/data/` paths. `STATE_DIR` cannot redirect them. The script resolves
its root two levels above `scripts/portable`, independent of caller cwd.

## Modes

- `check`: read all eleven Socrata metadata timestamps, print changed/source JSON;
  no raw downloads, rebuilds or filesystem writes. Network/metadata errors fail.
- `watch`: the same timestamp read. Exit immediately when nothing changed and the
  fuel file is under 24 hours old. Otherwise continue as `run`.
- `rebuild`: the pipeline without the Socrata freshness read, so the artifacts are rebuilt from the raw CSVs already on disk, then the same staging, receipt, audit and (in `run`) publication. Use it when a source export endpoint is down, sunset or refusing Range. The generation records the saved source versions, which are the ones those CSVs were downloaded at.
- `harvest`: freshness-aware pipeline once, truck analytics, all seven Parquets,
  plus `inactive_contacts.parquet` when the census CSV is present,
  scoped stats, footer, fresh EIA snapshot/history, complete receipt and integrity
  audit. No R2 credentials or publication required.
- `run` (default): harvest, upload receipt-scoped objects to a unique immutable
  R2 generation, read back **every full object SHA-256 and byte count**, and check
  all seven exact `206`/`PAR1`/`Content-Range` responses. Optional Pages dispatch
  happens only after those gates. Dispatch acceptance is not deployment success.
- `verify`: repeat full public checks for `GENERATION`, or the locally recorded
  `data/portable-published/generation.json`. A matching local selector also pins the remote
  receipt to local bytes. Independent verification without a local receipt is
  self-consistency verification, not an authenticated external root.

`--check-freshness` is a mutating pipeline invocation, NOT a dry run. Its exit
code means success/failure, not changed/unchanged. The wrapper captures the
pipeline's `GITHUB_OUTPUT` changed flag and never runs a redundant second build.
`watch` also continues as `run` when `data/export/source_versions.json` differs
from the source versions recorded at the last verified publication
(`data/portable-published/source-versions.json`), so a run that died after the
pipeline saved its versions is retried instead of stalling silently.
`vin_decode.parquet` and `vin_undecoded.json` are restored from the last
verified generation when missing, and decoded only when missing or older than
`roadside_units.parquet` (not on every changed harvest).
Fuel is refreshed even when FMCSA is unchanged. A content signature excludes only
volatile fetch/generated timestamps for the three regenerated JSON artifacts;
matching content triggers full prior-generation verification rather than upload.
Changes to any other content, including fuel values, publish a new immutable
object set. Old generations are not deleted. No automatic repository pulls,
runtime dependency installs or endpoint defaults.
A successful receipt is stored under `data/portable-published/` only after public
verification. On a later identical complete receipt, the prior generation is
re-verified and upload/dispatch is skipped; a mismatch never skips work.

## Installation

Requires Linux `flock`, Python 3.11+, git (if deploying by clone), and a venv:

```sh
# Use an explicitly selected checkout and revision; do not overwrite a legacy app.
cd /opt/fmcsa-census
python3 -m venv .venv
.venv/bin/python -m pip install duckdb xlrd==2.0.2 boto3
install -m 600 .env.example /etc/fmcsa-census.env
# Fill protected configuration through your credential manager/SSH stdin.
# Never put credentials in command arguments, transcripts or a public checkout.
ENV_FILE=/etc/fmcsa-census.env PYTHON=.venv/bin/python \
  bash scripts/portable/fetch_publish.sh check
```

Configure all five R2 fields; use bucket-scoped Object Read & Write credentials,
not unrelated AWS credentials or admin-token-derived credentials. Optional
`CLOUDFLARE_R2_SESSION_TOKEN` supports temporary credentials. `GH_TOKEN` requires
explicit `GH_REPO=owner/repository` and `GH_REF`; it must permit workflow dispatch
and Actions repository-variable writes. Without GH_TOKEN, R2 publication alone
is performed; neither Pages dispatch nor repository selection is advanced.
No repository/ref fallback is selected. `FMCSA_WEBKEY` is optional: audit exit 2
is reported as **live parity UNVERIFIED**, not a parity success. Any other audit
failure prevents publication. After publication the wrapper starts
`fmcsa-census-qcmobile.service` when that unit is installed. The check is paced
and writes `data/export/qcmobile-daily.json`. Configuration is trusted shell syntax, sourced
only from `ENV_FILE` (default checkout `.env`). Keep it mode 0600/root-owned.

Review the supplied systemd unit paths/resource limits, then install only if the
new unit names are unused:

```sh
install -m 644 scripts/portable/fmcsa-census-harvest.service /etc/systemd/system/
install -m 644 scripts/portable/fmcsa-census-harvest.timer /etc/systemd/system/
install -m 644 scripts/portable/fmcsa-census-qcmobile.service /etc/systemd/system/
systemctl daemon-reload
systemctl start --no-block fmcsa-census-harvest.service
journalctl -u fmcsa-census-harvest.service -f
# After checking first real run; never create a second cron for the same job:
systemctl enable --now fmcsa-census-harvest.timer
systemctl list-timers fmcsa-census-harvest.timer
```

Timer: every 5 minutes UTC, with up to 30 seconds of jitter and persistent catch-up.
Each firing is `watch`: eight metadata timestamps, no download. A full `run` starts
only when a timestamp changed, or when `fuel_latest.json` is missing or older than 24 hours.
Minute 17 was an offset from the hour, not a property of the files.
Kernel `flock` prevents simultaneous run/harvest invocations; contention exits 75.
A run may take hours on the first multi-GB fetch. Unit timeout is 12 hours and
memory cap 8 GiB to reduce impact on existing services. Inspect free disk and RAM
before starting; there is no automatic cache deletion. Failed downloads preserve
partial files according to the pipeline's resume contract. Journal failures stay
visible; no fictitious notification hook or suppressed exit code.

After complete public verification, the wrapper writes one constant pointer,
`data/generation.json` at the R2 public root, then dispatches Pages explicitly.
No repository variable and no release asset is consulted: Pages resolves the
pointer only when it is dispatched without inputs, pins that generation, and
re-checks it against the immutable receipt, so a publication racing a build
fails closed instead of mixing two generations. The pointer is the one mutable
object; the generation it names is immutable. The checked-in Actions schedule
remains unchanged;
avoid competing publishers operationally before claiming the VM has replaced
Actions/homelab scheduling. Verify browser CORS and Pages completion separately;
server-side checks do not prove browser health.

## Existing VM deployment

Inspection on 2026-12-01 found `/opt/ohmycarrier` is a different legacy application
serving port 8091. Its `ohmycarrier-refresh.timer` runs daily 09:15 UTC and its
wrapper restarts the serving service. Do not replace that wrapper, directory,
service or timer for this harvester. New files belong under `/opt/fmcsa-census`
and new units use `fmcsa-census-harvest.*` or `fmcsa-census-qcmobile.service`. Installation and command evidence
must be recorded separately from this runbook; this text is not a success receipt.
