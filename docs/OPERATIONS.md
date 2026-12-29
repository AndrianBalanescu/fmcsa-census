# Operations: daily datasets and Cloudflare Pages

## Publication state

Read the live pointer instead of a generation id written here; it changes daily:

- `https://data.ohmycarrier.com/data/generation.json` is the constant pointer the publisher overwrites at every publication. The app on `ohmycarrier.com` and `www.ohmycarrier.com` is served by Cloudflare Pages (project `ohmycarrier`); it is built from the same generation the pointer names. Both must name the same generation as `data/portable-published/generation.json` on the VM. The VM logs `DONE` for a generation only after every public file was re-read and hashed and the seven PAR1 range probes passed.
- `https://data.ohmycarrier.com/data/harvest-status.json` is the second mutable pointer, written by `scripts/portable/harvest_status.py` on every timer tick, changed or not: `last_check_at`, `outcome` (`no_change`, `deferred`, `published`, `unchanged`, `harvested`, `failed`), `stage`, `exit_code`, `changed_sources`, `sources_seen`, `last_published`, `last_success_at`, `last_failure`, and `failure_reason` when the pipeline reports why it stopped. It is not part of any generation receipt or `publication-manifest.json`, and an upload failure is logged without failing the harvest. The site shows it as the harvest heartbeat and marks it stale after 15 minutes without a check (three missed five-minute ticks). A frozen heartbeat means the timer is not checking; it does not mean nothing changed. Full-file SODA downloads use an adaptive page size: 100,000 rows by default, doubling after 8 clean pages up to 200,000 (Socrata documents no `$limit` cap on v2.1/3.0 endpoints; v2.0 caps at 50,000), back off at least 20 s on 429 and retry the same offset at the same size — measured 2026-12-28, Socrata returned HTTP 503 even to `$limit=1` while metadata returned 200, so throttle/outage responses are not a page-size problem and shrinking does not avoid them. A response with fewer rows than requested is accepted as consecutive rows from the same offset and that smaller size is adopted and remembered as the server cap. Downloads resume at the last complete row offset even when the page size changes.
- Publication is the VM timer `fmcsa-census-harvest` (`OnCalendar=*-*-* *:0/5:00 UTC`). Each firing reads source timestamps. The full harvest runs when one changes, or when the fuel file is older than 24 hours. `ingest.yml` is manual dispatch only.
- `https://data.ohmycarrier.com/data/meta.json` is an older prefix (`dataset_version` 2026-10-28). The live files are under `generations/<id>/`.
- `/opt/ohmycarrier` on the same VM is a different app. Do not replace its timer.

Open items are in [TODO.md](../TODO.md).

## Automation contract

Source of truth: [ingest.yml](../.github/workflows/ingest.yml),
[deploy-pages.yml](../.github/workflows/deploy-pages.yml), and
[verify_publication.py](../scripts/verify_publication.py).

`ingest.yml` accepts manual dispatch. The VM timer reads source timestamps every 5 minutes. This workflow does not.

1. The FMCSA producer restores the complete `data-latest` release, extracts scoped
   statistics, checks upstream freshness, and rebuilds only when necessary.
   Unchanged FMCSA data is restored into browser staging rather than omitted.
   Footer statistics are generated after staging the complete FMCSA candidate.
2. An independent EIA fuel producer refreshes `fuel_latest.json` and
   `fuel_history.json` daily, even if FMCSA has not changed. Producer artifacts
   have two-day retention; they are not the long-term recovery record.
3. Publication can proceed if either producer succeeds, using the previous
   release for the failed producer's data. With no previous complete release,
   that fallback cannot bootstrap missing data. If both producers fail, no new
   generation is published. A partial producer failure remains an alert even
   when fallback publication succeeds; carried-forward data is not newly fresh.
4. The combined candidate is checked for completeness, JSON validity, file sizes
   and SHA-256 receipts, then audited for integrity and optional live parity.
   Before publication, `scripts/parity_gate.py` recomputes the browser fallback
   formulas (`vehicle_place`, `driver_place`, `current_clean_streak`) and the
   DOT row-group order of `carriers_details`, `safety`, and `carrier_signals`
   from the source files. Any mismatch exits non-zero and stops the publication
   (`fetch_publish.sh` under `set -euo pipefail`, and `ingest.yml`).
5. A generation ID is `${github.run_id}-${github.run_attempt}`. Objects are
   published under `generations/<id>/data/` in R2. The public files are read back
   and matched against the receipt; every required Parquet gets a range probe.
6. Only after verification does the workflow update the rolling `data-latest`
   GitHub release and dispatch Pages with that generation and URL explicitly
   selected. Preserve old R2 generations: immutable here means run-specific
   publication paths, not a bucket-level overwrite/delete prohibition.

The seven required browser Parquets are:

- `carriers_details.parquet`
- `safety.parquet`
- `changes.parquet`
- `inspections_history.parquet`
- `carrier_shippers.parquet`
- `broker_bonds.parquet`
- `vin_plate_index.parquet`

Companion files are published when the harvest wrote them. They are not in the seven range probes and they are not in the offline download. A browser range-reads one USDOT:

- `violations.parquet`, `violation_codes.json`, and `violation_code_tops.json` from `8mt8-2mdr` (experimental monthly SMS input)
- `inspection_violations.parquet` from `876r-jsdb`, joined to the inspection file on `inspection_id`
- `authority_history.parquet` from `9mw4-x3tu`
- `roadside_units.parquet` from the roadside CSV already on disk. `fetch_publish.sh` builds it when the parquet is missing or older than that CSV, including on a run whose census sources did not change
- `vin_decode.parquet` and `vin_undecoded.json` from those roadside VINs through NHTSA vPIC. `fetch_publish.sh` rebuilds them when the decode cache is missing or older than the roadside parquet
- `carrier_vehicles.parquet` from the roadside parquet and that decode. `fetch_publish.sh` and `ingest.yml` rebuild it when it is missing or older than either input
- `insurance_filings.parquet` from the insurance CSV
- `inactive_census.parquet` from status I rows of the census CSV
- `oos_orders.parquet` and `oos_recent.json` from the OOS CSV already on disk. `/stats?tab=oos` reads the JSON.

`meta.json` must give matching `sha256` and `bytes` entries for all seven.
Companions are `change-feed-meta.json`, `inspection_analytics.json`,
`market_weeks.json`, `market_snapshots.json` (written when the history and safety files are present; an older release may omit them),
`fuel_latest.json`, `fuel_history.json`, `footer_stats.json`, `stats/index.json`,
and all scope files referenced by that index. `publication-manifest.json`
records required file hashes and sizes; `generation.json` identifies the
selected generation, its public base URL and the receipt's SHA-256. The rolling
release also retains pipeline recovery inputs such as source versions,
snapshots, and `stats-scopes.tar.gz`; preserve that complete release for fallback.

### App pinning and HTTP requirements

For the reported infrastructure, a selected app data base is
`https://data.ohmycarrier.com/generations/<id>` — **without** trailing `/data`.
The helper appends `data/<artifact>`; R2 objects therefore live at
`https://data.ohmycarrier.com/generations/<id>/data/<artifact>`.

Pages resolves an explicit manual selection, or reads `generation.json` from
`data-latest` for pushes and dispatches without a complete explicit selection.
Supply both manual inputs together. It checks the selected public generation
metadata and receipt, typechecks, and builds with
`NUXT_PUBLIC_DATA_BASE_URL` set to that immutable generation. Local datasets are
not bundled into the Pages artifact. Changes to the selected data URL require a
new static build; changing an Actions variable does not change an existing app.
Without an explicit data URL, the built client stays same-origin: it never
implicitly selects an external bucket. `nuxt dev` is the exception. It proxies
`/data` to the generation named by the live site's `generation.json`, because
the data host does not send `Access-Control-Allow-Origin` for localhost.
`NUXT_DEV_DATA=local` keeps the dev server on `web/public/data`.

After deployment, Pages verifies the selected `meta.json` against its receipt
and checks **all seven** Parquets for HTTP `206`, exact four-byte `PAR1` body,
and a matching `Content-Range` total. These probes do not replace checking the
actual deployed browser app and browser CORS behavior.

Generation objects carry `Cache-Control: public, max-age=31536000, immutable`. UPDATE (2026-12-28 ~05:59 UTC): a zone Cache Rule scoped to
`data.ohmycarrier.com` `.parquet` paths with Edge TTL and Origin Range Requests on
was deployed and verified with `curl -H "Range: bytes=..."`: the first range GET
returned `206` + `cf-cache-status: MISS` (1024 bytes body, unchanged
`Content-Range`), and the second returned `cf-cache-status: HIT`. An adjacent
range requested for the first time also returned `HIT` (Cloudflare caches larger
blocks from origin, so nearby reads hit edge). `data/generation.json` remains
`cache-control: no-cache` and `cf-cache-status: DYNAMIC`, and JSON files under
`/generations/` currently also return `DYNAMIC` (small files, low traffic).
The pre-rule `DYNAMIC` notes below are kept for historical context.

Before the rule, the data host answered `cf-cache-status: DYNAMIC` — measured on 2026-12-28 for both a
plain GET of a `.json` object and a `Range: bytes=0-100` GET of a `.parquet`
object. Cause, per Cloudflare's default cache behavior: Cloudflare only caches by
file extension, and neither `.parquet` nor `.json` is on the default cached
extension list, so a plain `.json` GET returning `DYNAMIC` is expected, not
evidence against the extension explanation. Ruled out by direct measurement on the
same day: zone `development_mode` is `off`, `cache_level` is `aggressive`, there
are no Worker routes on the zone, and DNS for `data.ohmycarrier.com` is a proxied
`CNAME → public.r2.dev` (an R2 custom domain, which Cloudflare documents as going
through its cache once a Cache Rule makes the object eligible).
Every browser range read therefore reaches R2 origin, and
concurrent browsers slow each other down. Enabling edge caching is a Cloudflare
Cache Rule on the data hostname for `/generations/*`. The Cache Rule was applied
and measured on 2026-12-28 (see the UPDATE above); Origin Range Requests are on.
Client Resource Timing also reads zero unless the response carries
`Timing-Allow-Origin`; that header must come from a Cloudflare response-header rule
on the data host — S3/R2 object metadata cannot set it.

The two zone rules (a zone token with only read access answers
`403 request is not authorized` to a ruleset write, so these need a dashboard
session or an account token with Zone:Rulesets edit). The cache rule is deployed;
the response-header rule remains to be applied and verified:

- Cache rule. Rule → Cache Rules → Create, hostname `data.ohmycarrier.com`:
  `(http.host eq "data.ohmycarrier.com" and starts_with(http.request.uri.path, "/generations/"))`
  → Cache eligibility: Eligible for cache; Edge TTL and Browser TTL: respect origin
  (objects already send `public, max-age=31536000, immutable`); Origin Range
  Requests: On (otherwise a cache miss removes the browser's `Range` header and
  Cloudflare fetches the whole 250 MB `carriers_details.parquet`).
  Cacheable size limit is 512 MB per file on Free/Pro/Business; the largest
  generation file (249,559,469 bytes) is inside it, so no size workaround is needed.
- Response-header rule. Rules → Transform Rules → Modify Response Header, same
  expression, Set static `Timing-Allow-Origin` to the exact comma-separated
  `R2_ARTIFACT_ORIGINS` value used for publishing (for example
  `https://ohmycarrier.com`); the publisher's public probes compare against that
  exact string.

After applying either rule, confirm the effect with a real range GET
(`curl -D - -H "Range: bytes=0-1023"`): HEAD can still report `DYNAMIC`, so only a
range GET decides it. A second request must be `HIT`. The cache rule now measures
`HIT` on a range GET; `Timing-Allow-Origin` is still absent, so the response-header
rule is open.
Known caveat: there are community reports (2025-2026) of Cache Rules having no
effect on R2 custom domains, with every response staying `DYNAMIC`. Treat the
`curl` probe as the deciding measurement, not the rule's presence — if a matching
rule still yields `DYNAMIC`, the fallback is a Worker with the Cache API in front
of the bucket.

The artifact host must allow the actual app origins through CORS, permit GET and
range access/preflight, and expose headers needed by browser range consumers
(such as `Content-Range` and `Accept-Ranges`). Review allowed origins when adding
preview hosts or moving domains; do not assume a successful server-side curl
probe proves browser CORS. Keep TLS working on both the app and data host.

### Publish guard: token permissions and bypass

The guard step calls `gh run view` with the workflow's default `github.token`, which
already has the `actions: read` permission declared in `deploy-pages.yml`; no
additional secret is required.

**Bypass procedure (explicit, manual, and only for a known-good generation):**
1. Confirm the generation's `generation.json`, `publication-manifest.json`, full
   SHA-256 receipts and range probes are valid (these checks run before the guard).
2. Confirm the originating ingest run's failure is understood and its outputs were
   either repaired or replaced — never on a partial unselected prefix.
3. Dispatch `deploy-pages.yml` manually with both generation inputs **and**
   `force_publish=true` plus a non-empty `force_publish_reason`. The guard then
   logs a `::warning::FORCED PUBLISH` line naming the actor, reason, failing
   ingest run and conclusion, and proceeds; it refuses when the reason is empty
   or the input is absent/false. Do not weaken the guard itself.

The guard classifies three generation formats before touching `gh`:

- `YYYYMMDDTHHMMSSZ-<hex12>` — a VM publication from `scripts/portable/fetch_publish.sh`, which already verified full hashes, bytes and seven PAR1 ranges; no GitHub ingest run applies, so it passes with an explanatory line.
- `<github-run-id>-<attempt>` — an ingest-run generation; the run is resolved and must be `success` unless the auditable bypass above is used.
- anything else — refused with a distinct error, so a malformed id can never reach `gh` and kill the step via `set -euo pipefail`.

This guard hard-fails when the selected generation traces to an unsuccessful
ingest run. A VM generation id (`YYYYMMDDTHHMMSSZ-<hex12>`) is not an ingest
run id and passes that check.

Set these at repository level (or otherwise make them available to both
workflows). Values below describe the reported target, not installed settings.

| Kind | Name | Value / purpose |
| --- | --- | --- |
| Variable | `R2_BUCKET` | `transparentdot` |
| Variable | `R2_PUBLIC_BASE_URL` | `https://data.ohmycarrier.com`, root before `generations/` and `data/` |
| Variable | `NUXT_PUBLIC_DATA_BASE_URL` | Explicit HTTPS data base; initially `https://data.ohmycarrier.com`. Required by ingest's configuration gate; Pages overrides it with the verified generation URL for its build. |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Account ID owning this R2 bucket |
| Secret | `CLOUDFLARE_R2_ACCESS_KEY_ID` | Dedicated bucket-scoped R2 S3 access key ID |
| Secret | `CLOUDFLARE_R2_SECRET_ACCESS_KEY` | Matching dedicated R2 S3 secret access key |
| Optional secret | `FMCSA_WEBKEY` | FMCSA QCMobile key for the async live check after harvest |
| Optional secret | `FMCSA_WEBKEY_2` … / `FMCSA_WEBKEYS` | Extra QCMobile keys. The check rotates them and drops a key after HTTP 429. |
| Optional secret | `SOCRATA_APP_TOKEN` | Socrata app token for the paginated source downloads (`$$app_token`); the same name is read from `/etc/fmcsa-census.env` on the VM |

The workflows map the dedicated R2 secrets to AWS SDK/CLI environment names and
use `https://<account-id>.r2.cloudflarestorage.com` with region `auto`. Do not
substitute unrelated AWS credentials. Public bucket URLs are not S3 endpoints.
Without `FMCSA_WEBKEY`, audit exit code 2 is explicitly reported as **live parity
unverified** while offline invariants may pass; it is not a live parity success.
The harvest audit does not call QCMobile. After `DONE`, `fmcsa-census-qcmobile.service`
runs the paced live check and writes `data/export/qcmobile-daily.json`.
The CI key is separate from a user's browser-local QCMobile key and must never
be embedded in public Nuxt config or the static app.

Use Actions-based Pages deployment and permit the workflows' declared token
permissions: ingest needs release writes, workflow dispatch and issue writes;
Pages needs Pages deployment/OIDC, repository/action reads and issue writes.
Check environment protection rules for `github-pages`. No personal access token
is required by the checked-in workflows; they use `github.token`.

### Create the least-privilege R2 publisher

1. Sign in to the Cloudflare dashboard for the account owning `transparentdot`.
   Open **R2 Object Storage → Manage R2 API Tokens** and create an R2 API token
   (use an account-owned publisher where available, according to account policy).
2. Choose **Object Read & Write**, not Admin Read & Write. Apply it only to the
   specific bucket `transparentdot`, not all buckets. Choose an appropriate
   lifetime and record a rotation owner. Restrictions must allow GitHub-hosted
   runners; do not restrict it to a local workstation's address.
3. Securely capture the resulting **Access Key ID** and **Secret Access Key**
   when shown. These are the S3 credentials, not the admin API bearer token.
   Keep the secret in a password manager; do not paste it into chat, a commit,
   shell history, command arguments or Actions logs. If creation is unavailable,
   an account administrator must create this scoped credential or grant the
   necessary token-management permission; do not broaden the CI credential.
4. Store each value with `gh secret set` on stdin. Run this in a local shell with tracing off (`set +x`). Replace `OWNER/REPOSITORY`. Authenticate `gh` first. Do not print the values.

```bash
set +x
REPO='OWNER/REPOSITORY'
python3 -c 'import getpass,sys; sys.stdout.write(getpass.getpass("Cloudflare account ID: "))' \
  | gh secret set CLOUDFLARE_ACCOUNT_ID --repo "$REPO"
python3 -c 'import getpass,sys; sys.stdout.write(getpass.getpass("R2 access key ID: "))' \
  | gh secret set CLOUDFLARE_R2_ACCESS_KEY_ID --repo "$REPO"
python3 -c 'import getpass,sys; sys.stdout.write(getpass.getpass("R2 secret access key: "))' \
  | gh secret set CLOUDFLARE_R2_SECRET_ACCESS_KEY --repo "$REPO"
# Optional, only if live parity is wanted:
python3 -c 'import getpass,sys; sys.stdout.write(getpass.getpass("FMCSA QCMobile key: "))' \
  | gh secret set FMCSA_WEBKEY --repo "$REPO"
```

Check command exit statuses. `gh secret list --repo "$REPO"` shows names, not
secret contents; use that to confirm installation, never print secret values.
Configure the three non-secret variables in Settings → Secrets and variables →
Actions → Variables. Rotate exposed credentials immediately; removing a log is
not a substitute for revocation.

## First bootstrap

Use these steps for a new installation or recovery. The observed deployment is in Publication state above. A successful Pages run does not prove an ingest run succeeded.

1. Put the workflows on the default branch.
2. Install the scoped publisher secrets and required variables above. Confirm
   Actions permissions, Pages source/environment, app-domain certificate and
   R2 TLS/CORS. Do not call the app live while Pages TLS remains unprovisioned.
3. Manually run **Daily FMCSA, Fuel and Dataset Publication** (`ingest.yml`) on
   the intended default branch. Allow the initial full rebuild; no complete
   prior release means both producers must provide the first complete baseline.
4. Inspect producer outcomes, completeness/audit output, public receipt hashes
   and all seven range probes. Record the run URL, generation ID, receipt and
   timestamps. A missing QCMobile key means live parity remains unverified.
5. Follow the dispatched Pages run separately. Confirm generation resolution,
   build, deployment and post-deploy checks. Publication success does not prove
   the dispatched deployment succeeded. A Pages push before the first verified
   release has no `generation.json` to resolve and cannot bootstrap the data.
6. With a browser, confirm the custom app URL/TLS, generation displayed/served,
   carrier lookup, inspections, changes, scoped stats, footer and fuel data;
   inspect failed network/CORS requests and confirm data URLs use the selected
   generation. Confirm the next scheduled run and subscribe to failure alerts.
   Only then record automation as deployed and operational.

## Portable VM harvest

For the isolated VM systemd harvester, configuration, receipt checks, and limits, see [portable runbook](../scripts/portable/README.md).
Do not change `/opt/ohmycarrier` or its refresh timer. That directory is a different app.

## Shared query server (optional)

`scripts/query_api.py` can answer desk searches so a first visit does not wait
for the browser to fetch the Parquet files. It is optional: with
`NUXT_PUBLIC_SERVER_SEARCH_URL` unset the site searches in the browser only.

- Run it beside the published generation:
  `QUERY_DATA_DIR=/data/generations/<id> QUERY_PORT=18788 python3 scripts/query_api.py`.
  That directory must contain `generation.json`, `publication-manifest.json`,
  and the receipt-listed files. Startup fails unless the selector's receipt digest
  verifies, every search dependency matches its SHA-256 and byte count, and any
  optional dependency absent from the selector receipt is also absent on disk.
  The service copies that verified dependency set into a private read-only
  process directory and keeps using it for the process lifetime; it never follows
  a later selector or changed source file. Every successful search carries the
  pinned `publication` identity, and the browser rejects rows whose generation,
  receipt digest, or data base differs from its own selected generation.
- Set `NUXT_PUBLIC_SERVER_SEARCH_URL` to its public origin at build time. The
  desk calls `GET /api/search` and `GET /api/load`; any other origin is a
  cross-origin request, so set `QUERY_CORS` to the site origin (default `*`).
- Admission limits: `QUERY_MAX_ACTIVE` (default 4), `QUERY_MAX_QUEUE`
  (default 16), `QUERY_MAX_PER_IP` (default 2), `QUERY_WAIT_MS`
  (default 2000). A request past the queue, or that waits longer than
  `QUERY_WAIT_MS`, gets HTTP 503 with the current `load` object. A client that
  already holds `QUERY_MAX_PER_IP` slots is refused immediately with HTTP 429 —
  that is per-caller fairness, not server capacity, and one abusive caller can no
  longer occupy every slot. An explicit `0` queue is honoured as zero.
- The desk falls back to DuckDB-WASM on 503, 429, a 4 s timeout, or any network
  error, and says so under the search bar. It also *skips* the server outright
  when the last `/api/load` reported `high` or `accepting: false`, and for 30 s
  after any 503/429/timeout, so a busy server never costs a visitor the timeout
  before falling back. Measure a change with
  `python3 scripts/load_probe.py --base http://127.0.0.1:18788`.
- Size the slot count on the actual host: throughput on the 2026-12-28 snapshot
  flattened at about 3 req/s on a 10-CPU host with the files in page cache. That
  figure is a host and snapshot measurement, not a capacity guarantee. Do not
  raise it without a fresh probe.

## Monitoring and recovery

- Ingest creates or comments on an issue labeled
  `daily-data-automation-failure`, linking the failed run. That includes producer
  failure even if fallback allows publication. A successful publication with
  **both** producers successful closes existing daily alerts.
- A refused OOS shape stops the harvest before any file is written:
  `OOS source shape moved: ... structurally shifted rows are ACTIVE` or
  `... rows carry a non-empty rescind date the file cannot read`. Both mean the
  source grammar moved. Extend `PARSED_RESCIND_DATE` (or the shift predicate) in
  `ingest/oos_selection.py`, add the case to `docs/OOS-REGRESSION.md` and
  `scripts/oos_regression.py`, then rerun. Do not bypass the guard or hand-edit
  the CSV: the order is neither in effect nor rescinded, so dropping it could
  hide a live order.
- Pages creates/comments on `pages-deployment-failure` for build, deployment or
  verification failures; a successful verified Pages run closes those alerts.
- Re-running a failed Pages **job** inside the same run uploads a second artifact
  named `github-pages`, and `actions/deploy-pages` then refuses with "Multiple
  artifacts named github-pages". Start a new run instead: dispatch `deploy-pages.yml`
  on the reviewed ref with no inputs, so it resolves the latest verified generation
  the same way a push does. Observed 2026-12-10.
- Subscribe to Actions and these issues; issue creation is not an external pager
  or a dead-man monitor for workflows that never start. Check run history for
  missing schedules, cancellation, disabled Actions and issue-permission errors.
- Start with the failed step and configuration. Distinguish upstream fetch,
  incomplete restore, hash/size mismatch, audit, S3 authorization, public TLS,
  range/CORS and Pages failures. Never suppress a receipt mismatch or replace a
  missing Parquet with a placeholder to get a green run.
- Fix the cause and rerun. A new run attempt gets a new generation ID. Do not
  overwrite an old generation. A failed publication may leave an incomplete
  unselected R2 prefix; do not manually promote it. A failure after release update
  but before Pages completion may leave app and rolling release on different
  generations; inspect both run histories rather than assuming atomic cutover.

### Generation retention and recovery safeguards

Published artifacts under `generations/<id>/data/` carry `Cache-Control: public, max-age=31536000, immutable`. The mutable pointer `data/generation.json` carries `Cache-Control: no-cache, no-transform`.

To inspect or prune old generations without endangering active deployments or rollback options, use `scripts/retain_generations.py`. It is dry-run by default, checks receipts against Cloudflare R2 before proposing deletions, and protects:
1. The currently active generation pointed to by `data/generation.json`;
2. The immediate prior receipt-authenticated generation for rollback;
3. Any generation explicitly protected via `--protect-generation <id>` or `R2_ROLLBACK_GENERATION`.

```bash
# Dry run inspection (requires boto3, R2 credentials in environment)
python3 scripts/retain_generations.py --bucket transparentdot --keep 14 --older-than-days 30

# Apply with live verification
python3 scripts/retain_generations.py --bucket transparentdot --keep 14 --older-than-days 30 --apply
```

### Roll back the app's dataset selection

Retain the previous verified generation ID and full public base URL from its
successful run/`generation.json`, along with its receipt. Do not select an
unverified or partially uploaded prefix, and do not delete generations still
used by deployed apps or rollback records.

In Actions, manually dispatch `deploy-pages.yml` on the desired reviewed code
ref, supplying **both** inputs:

- `generation`: the prior verified `<run-id>-<attempt>`;
- `data_base_url`: `https://data.ohmycarrier.com/generations/<that-id>`.

Pages re-verifies that generation, rebuilds the app pinned to it and runs its
post-deploy checks. Inspect the resulting browser app too. This is a dataset
selection rollback using the dispatched code ref, not an automatic code rollback.
Changing the variable alone does not repin an existing static app. This dispatch
does not rewind `data-latest`: a later push/default dispatch or daily publication
can select the newer generation again. Coordinate the next scheduled run while you investigate.

## Moving the app origin: browser-local data

Browser storage is origin-scoped (scheme, host and port). Moving from a GitHub Pages
hostname to `ohmycarrier.com` (done 2026-12-24), between apex and `www`, or between HTTP and HTTPS
means the new origin **does not inherit** the old origin's carrier lists,
settings, saved QCMobile keys, or OPFS offline dataset caches. They are not
necessarily erased at the old origin, but will appear lost at the new one.
Changing only the external data URL is not itself an app-origin migration.

Before cutover, export carrier lists/watchlists as JSON using the old app's
supported save/export control. Keep that file, import it explicitly at the new
origin using the supported load/import control, and verify the lists. Reapply
settings manually, re-enter the QCMobile key only if the user wants it on the new
origin, and re-download offline datasets there. There is **no automatic key
upload, cross-origin key transfer, or general settings/cache migration**. List
exports carry list definitions/USDOT numbers, not a frozen copy of census rows
or a backup of keys/settings. Preserve access to the old origin until users have
exported what they need; DNS changes and redirects cannot transfer browser
storage on their own.
