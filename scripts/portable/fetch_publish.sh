#!/usr/bin/env bash
# Run from a dedicated checkout: producers intentionally use repo-relative data/.
set -euo pipefail
umask 077
MODE="${1:-run}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${PROJECT_DIR:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
PROJECT_DIR="$(cd "$PROJECT_DIR" && pwd)"
ENV_FILE="${ENV_FILE:-$PROJECT_DIR/.env}"
if [[ -f "$ENV_FILE" ]]; then set -a; source "$ENV_FILE"; set +a; fi
STATE_DIR="${STATE_DIR:-$PROJECT_DIR/data}"
if [[ "$STATE_DIR" != "$PROJECT_DIR/data" ]]; then
    echo 'STATE_DIR must equal PROJECT_DIR/data; use an isolated checkout.' >&2; exit 64
fi
export STATE_DIR PROJECT_DIR
PYTHON="${PYTHON:-python3}"
STAGE="preflight"
log() { printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"; }
# Mutable heartbeat at data/harvest-status.json (beside data/generation.json).
# Best effort: a failed write or upload is logged and never fails the harvest.
write_harvest_status() {
    local outcome="$1" stage="${2:-${STAGE:-unknown}}" exit_code="${3:-0}" line="${4:-}" sources_file="${5:-}" changed="${6-__unset__}"
    local args=(--state-dir "$STATE_DIR" --outcome "$outcome" --mode "$MODE" --stage "$stage" --exit-code "$exit_code")
    [[ -n "$line" ]] && args+=(--line "$line")
    if [[ -z "${FAIL_REASON_FILE:-}" && -s "$STATE_DIR/export/harvest-failure-reason.json" ]]; then
        FAIL_REASON_FILE="$STATE_DIR/export/harvest-failure-reason.json"
    fi
    local fail_reason=""
    if [[ -n "${FAIL_REASON_FILE:-}" && -f "$FAIL_REASON_FILE" ]]; then
        fail_reason="$("$PYTHON" -c 'import json,sys; print(json.load(open(sys.argv[1])).get("code",""))' "$FAIL_REASON_FILE" 2>/dev/null || true)"
    fi
    [[ -n "$fail_reason" ]] && args+=(--reason "$fail_reason")
    [[ -n "$sources_file" && -s "$sources_file" ]] && args+=(--sources-file "$sources_file")
    [[ "$changed" != "__unset__" ]] && args+=(--changed-sources "$changed")
    if [[ "$MODE" != harvest && -n "${CLOUDFLARE_ACCOUNT_ID:-}" && -n "${CLOUDFLARE_R2_ACCESS_KEY_ID:-}" && -n "${CLOUDFLARE_R2_SECRET_ACCESS_KEY:-}" && -n "${R2_BUCKET:-}" ]]; then
        args+=(--upload)
    fi
    "$PYTHON" "$SCRIPT_DIR/harvest_status.py" "${args[@]}" || log "WARNING: harvest status write failed"
}
start_qcmobile_check() {
    if [[ -z "${FMCSA_WEBKEY:-}${FMCSA_WEBKEYS:-}${FMCSA_WEBKEY_2:-}" ]]; then
        log "QCMobile check skipped: no FMCSA web key in the publisher environment"
        "$PYTHON" "$PROJECT_DIR/scripts/qcmobile_sample.py" || true
        return 0
    fi
    if command -v systemctl >/dev/null && systemctl cat fmcsa-census-qcmobile.service >/dev/null 2>&1 \
        && systemctl start --no-block fmcsa-census-qcmobile.service; then
        log "QCMobile check started as fmcsa-census-qcmobile.service"
        return 0
    fi
    nohup "$PYTHON" "$PROJECT_DIR/scripts/qcmobile_sample.py" >>"$STATE_DIR/export/qcmobile-check.log" 2>&1 &
    log "QCMobile check started in background pid $!"
}

# The browser verifies the query server's publication identity against the page's
# generation. A new generation without this step would leave the server pinned to
# the old data and every server answer would be rejected as a mismatch.
sync_query_service() {
    local query_root="${QUERY_SERVICE_ROOT:-/opt/fmcsa-query}"
    local data_dir="$query_root/data"
    if [[ ! -d "$data_dir" || ! -f "$STATE_DIR/export/generation.json" || ! -f "$STATE_DIR/export/publication-manifest.json" ]]; then
        return 0
    fi
    local staging
    staging="$(mktemp -d "${data_dir}.next.XXXXXX")"
    local name
    for name in generation.json publication-manifest.json carriers_details.parquet meta.json safety.parquet \
        carrier_vehicles.parquet inspections_history.parquet \
        vin_plate_index.parquet inactive_census.parquet category_pool.json snapshot_stats.json changes.parquet \
        carrier_shippers.parquet broker_bonds.parquet; do
        if [[ ! -f "$STATE_DIR/export/$name" ]]; then
            rm -rf "$staging"
            log "WARNING: query service not repinned: missing export/$name"
            return 0
        fi
        cp "$STATE_DIR/export/$name" "$staging/$name"
    done
    for name in carrier_signals.parquet roadside_units.parquet carrier_fleet_summary.parquet inspection_violations.parquet inspection_pulse.parquet vin_decode.parquet trailer_seen.parquet violations.parquet; do
        if [[ -s "$STATE_DIR/export/$name" ]]; then cp "$STATE_DIR/export/$name" "$staging/$name"; fi
    done
    chmod 755 "$staging"
    chmod 644 "$staging"/*
    mv "$data_dir" "${data_dir}.previous"
    mv "$staging" "$data_dir"
    if command -v systemctl >/dev/null && systemctl cat fmcsa-query.service >/dev/null 2>&1; then
        if systemctl restart fmcsa-query.service; then
            log "Query service repinned to generation $GENERATION"
        else
            rm -rf "$data_dir"
            mv "${data_dir}.previous" "$data_dir"
            systemctl restart fmcsa-query.service || true
            log "WARNING: query service restart failed after repin; restored previous data"
            return 0
        fi
    fi
    rm -rf "${data_dir}.previous"
}
trap 'rc=$?; trap - ERR; log "FAILED mode=$MODE exit=$rc line=$LINENO" >&2; write_harvest_status failed "${STAGE:-unknown}" "$rc" "$LINENO" "${METADATA_FILE:-}" || true; exit "$rc"' ERR
case "$MODE" in run|harvest|rebuild|check|watch|verify) ;; *) echo 'Usage: fetch_publish.sh [run|harvest|rebuild|check|watch|verify]' >&2; exit 64;; esac
cd "$PROJECT_DIR"
export PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

# Metadata-only means no pipeline import, no source downloads and no writes.
metadata_check() {
    "$PYTHON" - <<'CHECK_PY'
import ast, json, pathlib, sys
sys.path.insert(0, 'scripts')
from monitor_publication import json_response
root = pathlib.Path('.')
tree = ast.parse((root / 'ingest/pipeline.py').read_text())
ids = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
           and any(isinstance(t, ast.Name) and t.id == 'SOURCE_IDS' for t in n.targets))
p = root / 'data/export/source_versions.json'
saved = json.loads(p.read_text()) if p.exists() else {}
previous = saved.get('sources', saved)
current = {}
for name, dataset in ids.items():
    metadata = json_response(f'https://data.transportation.gov/api/views/{dataset}.json')
    version = metadata.get('rowsUpdatedAt') or metadata.get('dataUpdatedAt')
    if not isinstance(version, (int, float)) or version <= 0:
        raise ValueError(f'Missing source timestamp: {name}')
    current[name] = version
changed_sources = sorted(key for key in set(previous) | set(current) if previous.get(key) != current.get(key))
print(json.dumps({'changed': previous != current, 'changed_sources': changed_sources, 'sources': current}))
CHECK_PY
}
if [[ "$MODE" == check || "$MODE" == watch ]]; then
    meta_json="$(metadata_check)"
    if [[ "$MODE" == check ]]; then
        printf '%s\n' "$meta_json"
        exit 0
    fi
    mkdir -p "$STATE_DIR/export"
    METADATA_FILE="$STATE_DIR/export/last-metadata-check.json"
    printf '%s\n' "$meta_json" > "$METADATA_FILE"
    STAGE="metadata_check"
    changed="$(printf '%s' "$meta_json" | "$PYTHON" -c 'import json,sys; print("true" if json.load(sys.stdin)["changed"] else "false")')"
    changed_sources="$(printf '%s' "$meta_json" | "$PYTHON" -c 'import json,sys; print(",".join(json.load(sys.stdin).get("changed_sources") or []))')"
    log "FMCSA metadata changed=$changed"
    # pipeline.py persists source_versions.json before publication. If a run dies
    # before the public pointer and a published receipt are written, the metadata
    # poll reports changed=false forever. Local source versions that differ from
    # the last published receipt are an unpublished change: continue as run.
    if [[ "$changed" != true && -f "$STATE_DIR/export/source_versions.json" && -f "$STATE_DIR/portable-published/source-versions.json" ]]; then
        if ! "$PYTHON" - "$STATE_DIR/export/source_versions.json" "$STATE_DIR/portable-published/source-versions.json" <<'PENDING_PY'
import json, sys
local = json.load(open(sys.argv[1])).get("sources", {})
published = json.load(open(sys.argv[2])).get("sources", {})
raise SystemExit(0 if local == published else 1)
PENDING_PY
        then
            log "Local source versions differ from the last published receipt; continuing as run"
            changed=true
        fi
    fi
    fuel_due=0
    STATE_DIR="${STATE_DIR:-$PROJECT_DIR/data}" "$PYTHON" - <<'PY' || fuel_due=1
import datetime, json, os, pathlib
path = pathlib.Path(os.environ["STATE_DIR"]) / "export" / "fuel_latest.json"
stamp = json.loads(path.read_text()).get("fetched_at") or ""
fetched = datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
if fetched.tzinfo is None:
    fetched = fetched.replace(tzinfo=datetime.timezone.utc)
age = datetime.datetime.now(datetime.timezone.utc) - fetched
if age >= datetime.timedelta(hours=24):
    raise SystemExit(1)
PY
    if [[ "$changed" != true && "$fuel_due" == 0 ]]; then
        write_harvest_status no_change metadata_check 0 "" "$METADATA_FILE" "$changed_sources"
        exit 0
    fi
    if [[ "$fuel_due" == 1 ]]; then log "Fuel snapshot missing or older than 24h"; fi
    # The eight sources move at different hours and none moves more than about once
    # an hour, so a five-minute poll rebuilt and re-uploaded a whole generation for
    # every single source change. Defer an FMCSA change until the minimum interval
    # has passed; the next tick picks it up and nothing is lost. A fuel-only trigger
    # is not deferred. FMCSA_MIN_PUBLISH_INTERVAL_SECONDS=0 disables the gate.
    if [[ "$changed" == true && "${FMCSA_MIN_PUBLISH_INTERVAL_SECONDS:-21600}" != 0 ]]; then
        if ! FMCSA_MIN_PUBLISH_INTERVAL_SECONDS="${FMCSA_MIN_PUBLISH_INTERVAL_SECONDS:-21600}" "$PYTHON" - <<'GATE_PY'
import datetime, json, os, pathlib
limit = int(os.environ["FMCSA_MIN_PUBLISH_INTERVAL_SECONDS"])
path = pathlib.Path(os.environ["STATE_DIR"]) / "portable-published" / "generation.json"
if not path.exists():
    raise SystemExit(0)
stamp = str(json.loads(path.read_text()).get("generation", "")).split("-")[0]
try:
    published = datetime.datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=datetime.timezone.utc)
except ValueError:
    raise SystemExit(0)
if (datetime.datetime.now(datetime.timezone.utc) - published).total_seconds() < limit:
    raise SystemExit(1)
GATE_PY
        then
            log "FMCSA changed=true but the last publication is inside the minimum interval; deferring to a later tick"
            write_harvest_status deferred publish_gate 0 "" "$METADATA_FILE" "$changed_sources"
            exit 0
        fi
    fi
    MODE=run
    log "Continuing as run"
fi

for v in R2_PUBLIC_BASE_URL; do
    if [[ "$MODE" != harvest && -z "${!v:-}" ]]; then log "Missing configuration: $v"; exit 1; fi
done
if [[ "$MODE" == run ]]; then
    for v in CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_R2_ACCESS_KEY_ID CLOUDFLARE_R2_SECRET_ACCESS_KEY R2_BUCKET; do
        if [[ -z "${!v:-}" ]]; then log "Missing configuration: $v"; exit 1; fi
    done
    if [[ -n "${GH_TOKEN:-}" ]]; then
        : "${GH_REPO:?GH_REPO required with GH_TOKEN}"
        : "${GH_REF:?GH_REF required with GH_TOKEN}"
    fi
fi
export R2_PUBLIC_BASE_URL="${R2_PUBLIC_BASE_URL:-}"
export R2_ARTIFACT_ORIGINS="${R2_ARTIFACT_ORIGINS:-}"
if [[ "$MODE" != harvest ]]; then
    "$PYTHON" - <<'PY'
import os
from urllib.parse import urlparse
u = urlparse(os.environ['R2_PUBLIC_BASE_URL'])
if u.scheme != 'https' or not u.netloc or u.username or u.password or u.query or u.fragment or u.path.rstrip('/').endswith('/data') or '/generations/' in u.path:
    raise SystemExit('R2_PUBLIC_BASE_URL must be a configured HTTPS root before generations/ and data/')
PY
fi

# Full verification is used by verify and unchanged-generation checks. A newly
# uploaded generation uses its local upload receipt to hash only new uploads;
# copied objects additionally require authenticated R2 metadata below.
verify_public() {
    export R2_PUBLIC_BASE_URL
    "$PYTHON" - <<'PY'
import hashlib, json, os, pathlib, sys, urllib.request
from urllib.parse import quote
sys.path.insert(0, 'scripts')
from monitor_publication import fetch, json_response
from verify_publication import REQUIRED_PARQUETS, REQUIRED_JSON
root = pathlib.Path(os.environ.get('STATE_DIR', 'data')) / 'export'
if os.environ.get('VERIFY_PUBLISHED_STATE'):
    root = pathlib.Path('data/portable-published')
generation = os.environ.get('GENERATION')
if not generation:
    root = pathlib.Path('data/portable-published')
    generation = json.loads((root / 'generation.json').read_text())['generation']
if not generation or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_' for c in generation):
    raise ValueError('Unsafe generation ID')
base = os.environ['R2_PUBLIC_BASE_URL'].rstrip('/') + '/generations/' + generation
selection = json_response(base + '/data/generation.json')
if selection.get('generation') != generation or selection.get('data_base_url') != base:
    raise ValueError('Generation selection mismatch')
raw = fetch(base + '/data/publication-manifest.json')[2]
if hashlib.sha256(raw).hexdigest() != selection.get('publication_manifest_sha256'):
    raise ValueError('Public receipt digest mismatch')
# Pin to local receipt when verifying a candidate, not merely a self-consistent remote.
if (root / 'generation.json').exists() and json.loads((root / 'generation.json').read_text()).get('generation') == generation:
    if selection != json.loads((root / 'generation.json').read_text()) or raw != (root / 'publication-manifest.json').read_bytes():
        raise ValueError('Public receipt/selector differs from local candidate')
entries = json.loads(raw)['files']
uploads = None
upload_receipt = root / 'r2-upload-receipt.json'
if upload_receipt.is_file():
    candidate = json.loads(upload_receipt.read_text())
    if candidate.get('generation') != generation:
        raise ValueError('R2 upload receipt is for a different generation')
    uploads = candidate.get('uploaded')
    copied = candidate.get('copied')
    if not isinstance(uploads, list) or not isinstance(copied, list) or set(uploads) & set(copied) or set(uploads) | set(copied) != set(entries):
        raise ValueError('R2 upload receipt does not account for every publication object exactly once')
    if any(not isinstance(name, str) or name not in entries for name in (*uploads, *copied)):
        raise ValueError('R2 upload receipt contains an invalid path')
origins = [origin.strip().rstrip('/') for origin in os.environ.get('R2_ARTIFACT_ORIGINS', '').split(',') if origin.strip()]
from urllib.parse import urlparse
for origin in origins:
    parsed = urlparse(origin)
    if parsed.scheme != 'https' or not parsed.netloc or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        raise ValueError('R2_ARTIFACT_ORIGINS must be a comma-separated allowlist of HTTPS origins')
    if origin == '*':
        raise ValueError('R2_ARTIFACT_ORIGINS does not accept a wildcard')
for name in (*[p + '.parquet' for p in REQUIRED_PARQUETS], *REQUIRED_JSON, 'stats/index.json'):
    if name not in entries: raise ValueError(f'Missing required receipt entry: {name}')
for name, expected in entries.items():
    rel = pathlib.PurePosixPath(name)
    if rel.is_absolute() or '..' in rel.parts or str(rel) != name:
        raise ValueError('Unsafe receipt path')
    if uploads is not None and name not in uploads:
        continue  # Authenticated copy checks below replace duplicate public downloads.
    digest = hashlib.sha256(); size = 0
    print(f'Public GET: {name}', flush=True)
    request = urllib.request.Request(base + '/data/' + quote(name), headers={'User-Agent': 'curl/8.5.0', 'Accept': 'application/json' if name.endswith('.json') else '*/*'})
    with urllib.request.urlopen(request, timeout=300) as response:
        if response.status != 200: raise ValueError(f'HTTP failure: {name}')
        if response.headers.get('Cache-Control') != 'public, max-age=31536000, immutable':
            raise ValueError(f'Generation object is not immutable-cacheable: {name}')
        if origins and response.headers.get('Timing-Allow-Origin') != ', '.join(origins):
            raise ValueError(f'Timing-Allow-Origin mismatch: {name}')
        for chunk in iter(lambda: response.read(1024 * 1024), b''):
            digest.update(chunk); size += len(chunk)
    if size != expected['bytes'] or digest.hexdigest() != expected['sha256']:
        raise ValueError(f'Public bytes/hash mismatch: {name}')
for name in REQUIRED_PARQUETS:
    status, headers, body = fetch(base + '/data/' + name + '.parquet', {'Range': 'bytes=0-3', **({'Origin': origins[0]} if origins else {})})
    if status != 206 or body != b'PAR1' or headers.get('Content-Range', '').lower() != f"bytes 0-3/{entries[name + '.parquet']['bytes']}":
        raise ValueError(f'Invalid range response: {name}')
    if origins:
        allow_origin = headers.get('Access-Control-Allow-Origin', '')
        if allow_origin not in ('*', origins[0]):
            raise ValueError(f'CORS does not allow configured app origin: {name}')
    if headers.get('Cache-Control') != 'public, max-age=31536000, immutable':
        raise ValueError(f'Range response is not immutable-cacheable: {name}')
    if origins and headers.get('Timing-Allow-Origin') != ', '.join(origins):
        raise ValueError(f'Range Timing-Allow-Origin mismatch: {name}')
if uploads is None:
    print(f'Public generation {generation}: all {len(entries)} full hashes/bytes and seven exact PAR1 ranges verified')
else:
    # Only objects actually copied by this publication can be checked at their
    # authenticated source. Metadata is not a hash of the destination bytes, so
    # scheduled full public audits remain mandatory.
    import boto3
    s3 = boto3.client('s3', endpoint_url='https://' + os.environ['CLOUDFLARE_ACCOUNT_ID'] + '.r2.cloudflarestorage.com', region_name='auto', aws_access_key_id=os.environ['CLOUDFLARE_R2_ACCESS_KEY_ID'], aws_secret_access_key=os.environ['CLOUDFLARE_R2_SECRET_ACCESS_KEY'], aws_session_token=os.environ.get('CLOUDFLARE_R2_SESSION_TOKEN') or None)
    for name in copied:
        expected = entries[name]
        head = s3.head_object(Bucket=os.environ['R2_BUCKET'], Key='generations/' + generation + '/data/' + name)
        if head.get('ContentLength') != expected['bytes'] or head.get('CacheControl') != 'public, max-age=31536000, immutable' or head.get('Metadata', {}).get('publication-sha256') != expected['sha256'] or str(head.get('Metadata', {}).get('publication-bytes')) != str(expected['bytes']):
            raise ValueError(f'Authenticated R2 copy metadata mismatch: {name}')
        # Timing-Allow-Origin is a response header set by the data host's edge
        # rules, not an R2 object attribute: S3 metadata cannot carry it.
    print(f'Public generation {generation}: fully hashed {len(uploads)} uploads; authenticated metadata checked {len(copied)} copies; seven exact PAR1 ranges verified')
PY
}
if [[ "$MODE" == verify ]]; then verify_public; exit 0; fi
mkdir -p "$STATE_DIR" "$STATE_DIR/export" "$STATE_DIR/raw" "$PROJECT_DIR/web/public/data"
# Kernel releases this lock on errors/signals; no stale mkdir lock after a crash.
command -v flock >/dev/null || { log 'flock is required'; exit 1; }
exec 9>"$STATE_DIR/portable-harvest.lock"
if ! flock -n 9; then log 'Another harvest owns the lock'; exit 75; fi
log "Starting mode=$MODE"
if [[ -s "$STATE_DIR/raw/roadside_units.csv" && ( ! -s "$STATE_DIR/export/trailer_seen.parquet" || "$STATE_DIR/raw/roadside_units.csv" -nt "$STATE_DIR/export/trailer_seen.parquet" ) ]]; then
    STAGE="trailer_seen"
    log "Building trailer_seen from the roadside CSV already on disk"
    "$PYTHON" "$PROJECT_DIR/ingest/build_trailer_seen.py" --csv "$STATE_DIR/raw/roadside_units.csv" --out "$STATE_DIR/export/trailer_seen.parquet"
fi
# category_pool.json is written only by this builder. A parquet newer than the
# CSV used to skip the builder forever, so the pool never appeared and the
# freshness check kept scheduling a full pipeline. An explicit rebuild also
# rewrites the file, because compression lives in this script, not in the CSV.
if [[ -s "$STATE_DIR/raw/roadside_units.csv" && ( "$MODE" == rebuild || ! -s "$STATE_DIR/export/roadside_units.parquet" || ! -s "$STATE_DIR/export/category_pool.json" || "$STATE_DIR/raw/roadside_units.csv" -nt "$STATE_DIR/export/roadside_units.parquet" ) ]]; then
    STAGE="roadside_units"
    log "Building roadside_units from the roadside CSV already on disk"
    "$PYTHON" "$PROJECT_DIR/ingest/build_roadside_units.py" --csv "$STATE_DIR/raw/roadside_units.csv" --out "$STATE_DIR/export/roadside_units.parquet"
fi
if [[ "$MODE" == "rebuild" ]]; then
    STAGE="pipeline"
    # Rebuild from the raw sources already on disk. Socrata is not read, so a
    # source whose export endpoint is down, sunset or refusing Range cannot
    # block a publication. The pipeline records the saved source versions,
    # which are the ones these CSVs were actually downloaded at.
    log "Rebuilding from the raw sources already on disk; Socrata is not read"
    "$PYTHON" "$PROJECT_DIR/ingest/pipeline.py"
    changed=true
    log "FMCSA changed=true (rebuild)"
else
    STAGE="pipeline"
    rm -f "$STATE_DIR/export/harvest-failure-reason.json"
    FRESHNESS_OUTPUT="$(mktemp "$STATE_DIR/freshness.XXXXXX")"
    trap 'rm -f "$FRESHNESS_OUTPUT"' EXIT
    GITHUB_OUTPUT="$FRESHNESS_OUTPUT" "$PYTHON" "$PROJECT_DIR/ingest/pipeline.py" --check-freshness
    changed="$(sed -n 's/^changed=//p' "$FRESHNESS_OUTPUT")"
    case "$changed" in true|false) ;; *) log 'Missing/invalid pipeline changed output'; exit 1;; esac
    log "FMCSA changed=$changed"
    rm -f "$STATE_DIR/export/harvest-failure-reason.json"
fi
vin_needs_decode=0
STAGE="vin_decode"
if [[ -s "$STATE_DIR/export/roadside_units.parquet" ]]; then
    if [[ ! -s "$STATE_DIR/export/vin_decode.parquet" || ! -s "$STATE_DIR/export/vin_undecoded.json" ]] \
        && [[ -n "${R2_PUBLIC_BASE_URL:-}" && -f "$STATE_DIR/portable-published/generation.json" && -f "$STATE_DIR/portable-published/publication-manifest.json" ]]; then
        # A missing decode cache is restored from the last verified generation
        # instead of calling NHTSA for all 242k keys again.
        R2_PUBLIC_BASE_URL="$R2_PUBLIC_BASE_URL" STATE_DIR="$STATE_DIR" "$PYTHON" - <<'RESTORE_PY' || log "VIN cache restore was unavailable; decoding instead"
import hashlib, json, os, pathlib, urllib.request
root = pathlib.Path(os.environ["STATE_DIR"])
published = root / "portable-published"
generation = json.loads((published / "generation.json").read_text())["generation"]
receipt = json.loads((published / "publication-manifest.json").read_text())["files"]
base = os.environ["R2_PUBLIC_BASE_URL"].rstrip("/") + "/generations/" + generation + "/data/"
for name in ("vin_decode.parquet", "vin_undecoded.json"):
    target = root / "export" / name
    if target.is_file() and target.stat().st_size > 0:
        continue
    entry = receipt[name]
    request = urllib.request.Request(base + name, headers={"User-Agent": "curl/8.5.0"})
    with urllib.request.urlopen(request, timeout=300) as response:
        body = response.read()
    if len(body) != entry["bytes"] or hashlib.sha256(body).hexdigest() != entry["sha256"]:
        raise ValueError(f"restored {name} does not match the published receipt")
    temporary = target.with_suffix(target.suffix + ".restore")
    temporary.write_bytes(body)
    os.replace(temporary, target)
    print(f"Restored {name} from generation {generation}")
RESTORE_PY
    fi
    if [[ ! -s "$STATE_DIR/export/vin_decode.parquet" || ! -s "$STATE_DIR/export/vin_undecoded.json" || "$STATE_DIR/export/roadside_units.parquet" -nt "$STATE_DIR/export/vin_decode.parquet" || "$STATE_DIR/export/vin_decode.parquet" -nt "$STATE_DIR/export/vin_undecoded.json" ]]; then
        vin_needs_decode=1
    fi
fi
if [[ "$vin_needs_decode" == 1 ]]; then
    log "Decoding roadside VINs with NHTSA vPIC"
    "$PYTHON" "$PROJECT_DIR/ingest/vin_decode.py" --source "$STATE_DIR/export/roadside_units.parquet" --output-dir "$STATE_DIR/export"
fi
if [[ "$changed" == true || ! -s "$STATE_DIR/export/processed/truck_analytics.json" || ( -s "$STATE_DIR/export/vin_decode.parquet" && "$STATE_DIR/export/vin_decode.parquet" -nt "$STATE_DIR/export/processed/truck_analytics.json" ) ]]; then
    STAGE="truck_analytics"
    "$PYTHON" "$PROJECT_DIR/ingest/truck_analytics.py" --output-dir "$STATE_DIR/export/processed" --roadside "$STATE_DIR/export/roadside_units.parquet" --decode "$STATE_DIR/export/vin_decode.parquet" --undecoded "$STATE_DIR/export/vin_undecoded.json"
fi
STAGE="fleet_summary_check"
fleet_summary_valid=0
if [[ -s "$STATE_DIR/export/carrier_fleet_summary.parquet" ]]; then
    if [[ -s "$STATE_DIR/export/roadside_units.parquet" && -s "$STATE_DIR/export/vin_decode.parquet" ]] \
        && "$PYTHON" "$PROJECT_DIR/ingest/build_carrier_vehicles.py" \
            "${fleet_args[@]}" --verify-summary >/dev/null 2>&1; then
        fleet_summary_valid=1
    else
        rm -f "$STATE_DIR/export/carrier_fleet_summary.parquet"
    fi
fi
if [[ -s "$STATE_DIR/export/roadside_units.parquet" && -s "$STATE_DIR/export/vin_decode.parquet" ]] && { [[ "$MODE" == rebuild || "$changed" == true || ! -s "$STATE_DIR/export/carrier_vehicles.parquet" || "$fleet_summary_valid" != 1 || "$PROJECT_DIR/ingest/build_carrier_vehicles.py" -nt "$STATE_DIR/export/carrier_fleet_summary.parquet" || "$STATE_DIR/export/vin_decode.parquet" -nt "$STATE_DIR/export/carrier_vehicles.parquet" || "$STATE_DIR/export/roadside_units.parquet" -nt "$STATE_DIR/export/carrier_vehicles.parquet" ]]; }; then
    STAGE="carrier_vehicles"
    log "Building carrier_vehicles and carrier_fleet_summary for the export snapshot"
    "$PYTHON" "$PROJECT_DIR/ingest/build_carrier_vehicles.py" "${fleet_args[@]}" --out "$STATE_DIR/export/carrier_vehicles.parquet"
fi
# Stage complete outputs even on unchanged runs: footer and auditor read here.
STAGE="staging"
for name in carriers_details safety changes inspections_history carrier_shippers broker_bonds vin_plate_index; do
    cp "$STATE_DIR/export/$name.parquet" "$PROJECT_DIR/web/public/data/"
fleet_args=(--roadside "$STATE_DIR/export/roadside_units.parquet"
            --decode "$STATE_DIR/export/vin_decode.parquet"
            --meta "$STATE_DIR/export/meta.json"
            --summary-out "$STATE_DIR/export/carrier_fleet_summary.parquet")
done
cp "$STATE_DIR/export/meta.json" "$STATE_DIR/export/change-feed-meta.json" "$STATE_DIR/export/inspection_analytics.json" "$PROJECT_DIR/web/public/data/"
for extra in market_weeks.json market_snapshots.json inactive_contacts.parquet violations.parquet inspection_violations.parquet authority_history.parquet roadside_units.parquet category_pool.json insurance_filings.parquet inactive_census.parquet violation_codes.json violation_code_tops.json trailer_seen.parquet carrier_signals.parquet inspection_pulse.parquet snapshot_stats.json oos_orders.parquet oos_recent.json vin_decode.parquet vin_undecoded.json carrier_vehicles.parquet carrier_fleet_summary.parquet; do
    if [[ -s "$STATE_DIR/export/$extra" ]]; then cp "$STATE_DIR/export/$extra" "$PROJECT_DIR/web/public/data/"; fi
done
mkdir -p "$PROJECT_DIR/web/public/data/stats"
cp -R "$STATE_DIR/export/stats/." "$PROJECT_DIR/web/public/data/stats/"
STAGE="footer_stats"
"$PYTHON" "$PROJECT_DIR/scripts/footer_stats.py"
cp "$PROJECT_DIR/web/public/data/footer_stats.json" "$STATE_DIR/export/"
STAGE="fuel_price"
"$PYTHON" "$PROJECT_DIR/scripts/fuel_price.py" --output-dir "$STATE_DIR/export"
cp "$STATE_DIR/export/fuel_latest.json" "$STATE_DIR/export/fuel_history.json" "$PROJECT_DIR/web/public/data/"
STAGE="verify_publication"
"$PYTHON" "$PROJECT_DIR/scripts/verify_publication.py" "$STATE_DIR/export"
STAGE="parity_gate"
"$PYTHON" "$PROJECT_DIR/scripts/parity_gate.py" "$STATE_DIR/export"
rc=0
# Live QCMobile lookups run after publication, paced, in a separate job.
export QCMOBILE_DEFER=1
STAGE="audit_health"
"$PYTHON" "$PROJECT_DIR/scripts/audit_health.py" || rc=$?
if [[ "$rc" == 2 ]]; then log 'WARNING: audit exit 2: live parity UNVERIFIED';
elif [[ "$rc" != 0 ]]; then exit "$rc"; fi
if [[ "$MODE" == harvest ]]; then
    log 'Harvest complete; no upload or Pages dispatch requested'
    write_harvest_status harvested done 0 "" "$STATE_DIR/export/source_versions.json"
    start_qcmobile_check
    exit 0
fi
# Compare source/content changes, not fetch/derived-footer clock stamps. The
# full receipt remains byte-exact; this signature is only a no-op decision key.
STAGE="signature"
"$PYTHON" - <<'SIGNATURE_PY'
import hashlib, json, pathlib
root = pathlib.Path('data/export')
files = json.loads((root / 'publication-manifest.json').read_text())['files']
semantic = dict(files)
for name, stamp in [('fuel_latest.json', 'fetched_at'), ('fuel_history.json', 'fetched_at'), ('footer_stats.json', 'generated_at')]:
    document = json.loads((root / name).read_text())
    document.pop(stamp, None)
    semantic[name] = hashlib.sha256(json.dumps(document, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
(root / 'portable-content-sha256').write_text(hashlib.sha256(json.dumps(semantic, sort_keys=True).encode()).hexdigest() + '\n')
SIGNATURE_PY
if [[ -f "$STATE_DIR/portable-published/portable-content-sha256" ]] && cmp -s data/export/portable-content-sha256 "$STATE_DIR/portable-published/portable-content-sha256"; then
    export GENERATION="$("$PYTHON" -c 'import json; print(json.load(open("data/portable-published/generation.json"))["generation"])')"
    export VERIFY_PUBLISHED_STATE=1
    STAGE="verify_public"
    verify_public
    unset VERIFY_PUBLISHED_STATE
    PUBLISH_OUTCOME="unchanged"
    log "Unchanged content: verified generation=$GENERATION; no upload"
    cp data/export/source_versions.json "$STATE_DIR/portable-published/source-versions.json.part"
    mv "$STATE_DIR/portable-published/source-versions.json.part" "$STATE_DIR/portable-published/source-versions.json"
    # Dispatch retry remains independent of successful publication state.
else
export GENERATION="$(date -u '+%Y%m%dT%H%M%SZ')-$("$PYTHON" -c 'import uuid; print(uuid.uuid4().hex[:12])')"
export CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_R2_ACCESS_KEY_ID CLOUDFLARE_R2_SECRET_ACCESS_KEY R2_BUCKET
export R2_PUBLIC_BASE_URL
PUBLISH_OUTCOME="published"
STAGE="upload"
"$PYTHON" - <<'PY'
import hashlib, json, mimetypes, os, pathlib
import boto3
from botocore.config import Config
root = pathlib.Path(os.environ.get('STATE_DIR', 'data')) / 'export'
root = root.resolve()
selection = {'generation': os.environ['GENERATION'], 'data_base_url': os.environ['R2_PUBLIC_BASE_URL'].rstrip('/') + '/generations/' + os.environ['GENERATION'], 'publication_manifest_sha256': hashlib.sha256((root / 'publication-manifest.json').read_bytes()).hexdigest()}
(root / 'generation.json').write_text(json.dumps(selection, indent=2) + '\n')
receipt = json.loads((root / 'publication-manifest.json').read_text())
s3 = boto3.client('s3', endpoint_url='https://' + os.environ['CLOUDFLARE_ACCOUNT_ID'] + '.r2.cloudflarestorage.com', region_name='auto', aws_access_key_id=os.environ['CLOUDFLARE_R2_ACCESS_KEY_ID'], aws_secret_access_key=os.environ['CLOUDFLARE_R2_SECRET_ACCESS_KEY'], aws_session_token=os.environ.get('CLOUDFLARE_R2_SESSION_TOKEN') or None, config=Config(connect_timeout=30, read_timeout=300, retries={'max_attempts': 3}))
prefix = 'generations/' + os.environ['GENERATION'] + '/data/'
# Most of a generation is byte-identical to the previous one. Re-uploading those
# objects costs the same bytes twice, so an unchanged file is copied server-side
# from the previous generation instead. The generation still holds every object
# under its own immutable prefix, and verify_public re-reads all of them from the
# public URL afterwards, so a copy that silently differed would fail the run.
previous_generation = None
previous_files = {}
try:
    published = root.parent / 'portable-published'
    previous_generation = json.loads((published / 'generation.json').read_text())['generation']
    previous_files = json.loads((published / 'publication-manifest.json').read_text())['files']
except (OSError, ValueError, KeyError):
    previous_generation = None
bucket = os.environ['R2_BUCKET']
uploaded = copied = 0
uploaded_names, copied_names = [], []
for name in [*receipt['files'], 'publication-manifest.json', 'generation.json']:
    rel = pathlib.PurePosixPath(name)
    src = root / rel
    if rel.is_absolute() or '..' in rel.parts or str(rel) != name or not src.resolve().is_relative_to(root) or not src.is_file():
        raise ValueError('Unsafe or missing publication path')
    content_type = mimetypes.guess_type(name)[0] or 'application/octet-stream'
    entry, prior = receipt['files'].get(name), previous_files.get(name)
    origins = [origin.strip().rstrip('/') for origin in os.environ.get('R2_ARTIFACT_ORIGINS', '').split(',') if origin.strip()]
    from urllib.parse import urlparse
    for origin in origins:
        parsed = urlparse(origin)
        if origin == '*' or parsed.scheme != 'https' or not parsed.netloc or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
            raise ValueError('R2_ARTIFACT_ORIGINS must be a comma-separated allowlist of exact HTTPS origins')
    if not entry:
        # The immutable selector and receipt are not receipt entries themselves.
        entry = {'sha256': hashlib.sha256(src.read_bytes()).hexdigest(), 'bytes': src.stat().st_size}
    common = {'ContentType': content_type, 'CacheControl': 'public, max-age=31536000, immutable', 'Metadata': {'publication-sha256': entry['sha256'], 'publication-bytes': str(entry['bytes'])}}
    # Timing-Allow-Origin is not a valid S3 upload/copy argument; the data host
    # must emit it via Cloudflare response-header rules (verify_public checks it).
    if previous_generation and prior and prior.get('sha256') == entry['sha256'] and prior.get('bytes') == entry['bytes']:
        try:
            s3.copy_object(Bucket=bucket, Key=prefix + name, CopySource={'Bucket': bucket, 'Key': 'generations/' + previous_generation + '/data/' + name}, MetadataDirective='REPLACE', **common)
            if name in receipt['files']:
                copied_names.append(name)
            copied += 1
            continue
        except Exception as error:
            print(f'Copy of unchanged {name} failed, uploading instead: {type(error).__name__}')
    s3.upload_file(str(src), bucket, prefix + name, ExtraArgs=common)
    if name in receipt['files']:
        uploaded_names.append(name)
    uploaded += 1
root.joinpath('r2-upload-receipt.json').write_text(json.dumps({'generation': os.environ['GENERATION'], 'uploaded': uploaded_names, 'copied': copied_names}, indent=2) + '\n')
print(f'Uploaded {uploaded} objects, server-side copied {copied} unchanged objects')
PY
STAGE="verify_public"
verify_public
# The one mutable object: a constant pointer that any consumer can read
# without knowing a generation id, a repository variable or a release asset.
# It is overwritten only after the new generation's public bytes verified, so a
# failed verification leaves the previous pointer in place.
STAGE="pointer"
"$PYTHON" - <<'POINTER_PY'
import json, os, pathlib
import boto3
from botocore.config import Config
root = pathlib.Path(os.environ.get('STATE_DIR', 'data')) / 'export'
s3 = boto3.client('s3', endpoint_url='https://' + os.environ['CLOUDFLARE_ACCOUNT_ID'] + '.r2.cloudflarestorage.com', region_name='auto', aws_access_key_id=os.environ['CLOUDFLARE_R2_ACCESS_KEY_ID'], aws_secret_access_key=os.environ['CLOUDFLARE_R2_SECRET_ACCESS_KEY'], aws_session_token=os.environ.get('CLOUDFLARE_R2_SESSION_TOKEN') or None, config=Config(connect_timeout=30, read_timeout=300, retries={'max_attempts': 3}))
s3.put_object(Bucket=os.environ['R2_BUCKET'], Key='data/generation.json', Body=(root / 'generation.json').read_bytes(), ContentType='application/json', CacheControl='no-cache')
print('Wrote the constant pointer data/generation.json')
POINTER_PY
mkdir -p "$STATE_DIR/portable-published"
cp data/export/publication-manifest.json "$STATE_DIR/portable-published/publication-manifest.json.part"
cp data/export/generation.json "$STATE_DIR/portable-published/generation.json.part"
mv "$STATE_DIR/portable-published/publication-manifest.json.part" "$STATE_DIR/portable-published/publication-manifest.json"
mv "$STATE_DIR/portable-published/generation.json.part" "$STATE_DIR/portable-published/generation.json"
cp data/export/portable-content-sha256 "$STATE_DIR/portable-published/portable-content-sha256.part"
mv "$STATE_DIR/portable-published/portable-content-sha256.part" "$STATE_DIR/portable-published/portable-content-sha256"
cp data/export/source_versions.json "$STATE_DIR/portable-published/source-versions.json.part"
mv "$STATE_DIR/portable-published/source-versions.json.part" "$STATE_DIR/portable-published/source-versions.json"
fi
if [[ -n "${GH_TOKEN:-}" ]]; then
    STAGE="pages_dispatch"
    export GH_TOKEN GH_REPO GH_REF
    dispatch_marker="$STATE_DIR/portable-published/pages-dispatched"
    dispatch_ok=0
    if [[ -f "$dispatch_marker" ]] && [[ "$(cat "$dispatch_marker")" == "$GENERATION" ]]; then dispatch_ok=1; fi
    # Pages choice and its dispatch are separate recoverable operations. Retry a
    # failed dispatch even when the public generation and variables already match.
    export DISPATCH_OK="$dispatch_ok"
    "$PYTHON" - <<'PY'
import json, os, urllib.error, urllib.request
repo = os.environ['GH_REPO']
if len(repo.split('/')) != 2 or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_./-' for c in repo):
    raise ValueError('GH_REPO must be configured as owner/repository')
payload = {'ref': os.environ['GH_REF'], 'inputs': {'generation': os.environ['GENERATION'], 'data_base_url': os.environ['R2_PUBLIC_BASE_URL'].rstrip('/') + '/generations/' + os.environ['GENERATION']}}
headers = {'Authorization': 'Bearer ' + os.environ['GH_TOKEN'], 'Accept': 'application/vnd.github+json', 'Content-Type': 'application/json'}
# No repository variable is written. The constant R2 pointer data/generation.json
# already names this generation, and it is written before this dispatch.
if os.environ['DISPATCH_OK'] != '1':
    request = urllib.request.Request(f'https://api.github.com/repos/{repo}/actions/workflows/deploy-pages.yml/dispatches', data=json.dumps(payload).encode(), headers=headers)
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.status != 204: raise ValueError('Pages dispatch failed')
    print('Pages dispatch accepted; deployment completion must be checked separately')
else:
    print('Pages dispatch already accepted for this generation')
PY
    printf '%s\n' "$GENERATION" > data/portable-published/pages-dispatched.part
    mv data/portable-published/pages-dispatched.part data/portable-published/pages-dispatched
fi
STAGE="done"
write_harvest_status "${PUBLISH_OUTCOME:-published}" done 0 "" "$STATE_DIR/export/source_versions.json"
log "DONE generation=$GENERATION"
sync_query_service
start_qcmobile_check
