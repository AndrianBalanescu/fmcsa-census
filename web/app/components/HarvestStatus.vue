<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { readPublishedJson } from '~/composables/usePublishedArtifact'

// Harvest observability: when the snapshot was cut, when FMCSA last moved each
// source, and the VM timer heartbeat. Sources: meta.json, change-feed-meta.json,
// generation.json (immutable) and the mutable data/harvest-status.json pointer.

withDefaults(defineProps<{
  /** One-line summary for the footer. The panel shows the source table. */
  compact?: boolean
}>(), {
  compact: false
})

interface MetaSourceEntry { socrata_rows_updated_at?: number | string }
interface StatusMeta {
  dataset_version?: string
  generated_at?: string
  sources?: Record<string, number | string | MetaSourceEntry>
  source_catalog?: Array<{ key: string; name?: string; mode?: string }>
}
interface ChangeFeedMeta { generated_at?: string }
interface GenerationInfo { generation?: string; data_base_url?: string }
interface HarvestFailure {
  at?: string
  mode?: string
  stage?: string | null
  exit_code?: number
  line?: number
}
interface HarvestHeartbeat {
  schema?: string
  updated_at?: string
  last_check_at?: string
  mode?: string
  outcome?: string
  stage?: string | null
  exit_code?: number
  changed_sources?: string[]
  sources_seen?: Record<string, number>
  last_published?: { generation?: string; published_at?: string } | null
  last_success_at?: string
  last_failure?: HarvestFailure | null
}

const STALE_AFTER_MS = 15 * 60_000 // three missed five-minute timer ticks

const meta = ref<StatusMeta | null>(null)
const feed = ref<ChangeFeedMeta | null>(null)
const generation = ref<GenerationInfo | null>(null)
const heartbeat = ref<HarvestHeartbeat | null>(null)
const heartbeatState = ref<'idle' | 'loading' | 'ok' | 'absent' | 'error'>('idle')
const heartbeatError = ref('')
const error = ref('')
const loading = ref(true)
const now = ref(Date.now())
let ageTimer: ReturnType<typeof setInterval> | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function stampMs(value: unknown): number | null {
  if (value == null || value === '') return null
  const numeric = typeof value === 'number' || /^\d+$/.test(String(value))
  const ms = numeric ? (Number(value) > 1e12 ? Number(value) : Number(value) * 1000) : Date.parse(String(value))
  return Number.isFinite(ms) ? ms : null
}

function fmtUtc(ms: number, withYear = true): string {
  const d = new Date(ms)
  const day = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
  const clock = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
  return withYear ? `${day}, ${d.getUTCFullYear()} ${clock}` : `${day} ${clock}`
}

function fmtAge(deltaMs: number | null): string {
  if (deltaMs == null || !Number.isFinite(deltaMs)) return ''
  if (deltaMs < 0) return 'in the future'
  const minutes = Math.floor(deltaMs / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = deltaMs / 3_600_000
  if (hours < 48) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h ago`
  return `${(deltaMs / 86_400_000).toFixed(1)} d ago`
}

function fmtSpan(deltaMs: number): string {
  if (deltaMs < 60_000) return 'under 1 min'
  const minutes = deltaMs / 60_000
  if (minutes < 60) return `${Math.round(minutes)} min`
  const hours = deltaMs / 3_600_000
  if (hours < 48) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`
  return `${(deltaMs / 86_400_000).toFixed(1)} d`
}

function isHeartbeat(value: unknown): value is HarvestHeartbeat {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const h = value as Record<string, unknown>
  if (typeof h.updated_at !== 'string' || !Number.isFinite(Date.parse(h.updated_at))) return false
  return typeof h.outcome === 'string' && h.outcome.length > 0
}

// The heartbeat is a mutable pointer at the data host root (data/harvest-status.json),
// beside data/generation.json. The app's pinned data base points at
// .../generations/<id>, so strip that segment for this one file.
function heartbeatUrl(): string {
  const pinned = siteUrl('data/harvest-status.json')
  if (typeof window === 'undefined') return pinned
  const url = new URL(pinned, window.location.href)
  const match = url.pathname.match(/^(.*)\/generations\/[^/]+\/data\/([^/]+)$/)
  if (match && match[2] === 'harvest-status.json') {
    url.pathname = `${match[1]}/data/harvest-status.json`
  }
  return url.href
}

async function fetchHeartbeat(): Promise<void> {
  heartbeatState.value = heartbeatState.value === 'ok' ? 'ok' : 'loading'
  try {
    const res = await fetch(heartbeatUrl(), { cache: 'no-store' })
    if (res.status === 404) {
      heartbeat.value = null
      heartbeatState.value = 'absent'
      heartbeatError.value = ''
      return
    }
    if (!res.ok) {
      heartbeatState.value = 'error'
      heartbeatError.value = `HTTP ${res.status}`
      return
    }
    const body = await res.json() as unknown
    if (!isHeartbeat(body)) {
      heartbeat.value = null
      heartbeatState.value = 'error'
      heartbeatError.value = 'unexpected JSON shape'
      return
    }
    heartbeat.value = body
    heartbeatState.value = 'ok'
    heartbeatError.value = ''
  } catch (err) {
    heartbeatState.value = 'error'
    heartbeatError.value = err instanceof Error ? err.message : String(err)
  }
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  now.value = Date.now()
  const [metaResult, feedResult, generationResult] = await Promise.all([
    readPublishedJson<StatusMeta>('meta.json', { cacheMode: 'revalidate' }),
    readPublishedJson<ChangeFeedMeta>('change-feed-meta.json', { cacheMode: 'revalidate' }),
    readPublishedJson<GenerationInfo>('generation.json', { cacheMode: 'immutable' }),
    fetchHeartbeat()
  ])
  if (metaResult.status === 'ok' || metaResult.status === 'empty') meta.value = metaResult.data
  else { meta.value = null; error.value = metaResult.message }
  feed.value = feedResult.status === 'ok' || feedResult.status === 'empty' ? feedResult.data : null
  generation.value = generationResult.status === 'ok' || generationResult.status === 'empty' ? generationResult.data : null
  loading.value = false
}

onMounted(() => {
  void load()
  ageTimer = setInterval(() => { now.value = Date.now() }, 30_000)
  heartbeatTimer = setInterval(() => { void fetchHeartbeat() }, 5 * 60_000)
})

onBeforeUnmount(() => {
  if (ageTimer) clearInterval(ageTimer)
  if (heartbeatTimer) clearInterval(heartbeatTimer)
})

const cutMs = computed(() => stampMs(meta.value?.generated_at))
const feedMs = computed(() => stampMs(feed.value?.generated_at))
const heartbeatMs = computed(() => stampMs(heartbeat.value?.last_check_at ?? heartbeat.value?.updated_at))
const generationMs = computed(() => {
  const id = generation.value?.generation ?? ''
  const match = id.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-/)
  if (!match) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]))
})

const stale = computed(() => heartbeatState.value === 'ok' && heartbeatMs.value != null && (now.value - heartbeatMs.value) > STALE_AFTER_MS)
const tone = computed<'ok' | 'warn' | 'bad' | 'muted'>(() => {
  if (heartbeatState.value !== 'ok') return 'muted'
  if (stale.value) return 'warn'
  if (heartbeat.value?.outcome === 'failed') return 'bad'
  return 'ok'
})

const cutAge = computed(() => cutMs.value == null ? '' : fmtAge(now.value - cutMs.value))
const feedAge = computed(() => feedMs.value == null ? '' : fmtAge(now.value - feedMs.value))
const genAge = computed(() => generationMs.value == null ? '' : fmtAge(now.value - generationMs.value))
const heartbeatAge = computed(() => heartbeatMs.value == null ? '' : fmtAge(now.value - heartbeatMs.value))

function outcomeText(hb: HarvestHeartbeat): string {
  const stage = hb.stage ? ` at ${hb.stage}` : ''
  switch (hb.outcome) {
    case 'no_change': return `no change; last published ${hb.last_published?.generation ?? 'generation unknown'}`
    case 'deferred': return `change deferred to a later tick; last published ${hb.last_published?.generation ?? 'generation unknown'}`
    case 'published': return `published ${hb.last_published?.generation ?? 'a new generation'}`
    case 'unchanged': return `content unchanged; last published ${hb.last_published?.generation ?? 'generation unknown'}`
    case 'harvested': return 'harvest complete'
    case 'failed': return `failed${stage}`
    default: return hb.outcome || 'unknown'
  }
}

const heartbeatText = computed(() => {
  const hb = heartbeat.value
  if (!hb) return ''
  const stalePrefix = stale.value ? 'stale — ' : ''
  return `${stalePrefix}${outcomeText(hb)}`
})

const failure = computed<HarvestFailure | null>(() => {
  const hb = heartbeat.value
  if (!hb?.last_failure?.at) return null
  if (hb.outcome === 'failed') return hb.last_failure
  const okAt = Date.parse(hb.last_success_at ?? '')
  const failAt = Date.parse(hb.last_failure.at)
  return Number.isFinite(okAt) && Number.isFinite(failAt) && failAt > okAt ? hb.last_failure : null
})

interface SourceRow {
  key: string
  name: string
  mode: string
  stampMs: number | null
  beforeCutMs: number | null
  ageNowMs: number | null
}

const sourceRows = computed<SourceRow[]>(() => {
  const m = meta.value
  if (!m?.sources) return []
  const catalog = new Map((m.source_catalog ?? []).map(item => [item.key, item]))
  const cut = cutMs.value
  const rows = Object.entries(m.sources).map(([key, raw]) => {
    const value = raw && typeof raw === 'object' ? raw.socrata_rows_updated_at : raw
    const stamp = stampMs(value)
    const beforeCut = stamp != null && cut != null && cut >= stamp ? cut - stamp : null
    const ageNow = stamp != null ? Math.max(0, now.value - stamp) : null
    const entry = catalog.get(key)
    return {
      key,
      name: entry?.name ?? key,
      mode: entry?.mode ?? '',
      stampMs: stamp,
      beforeCutMs: beforeCut,
      ageNowMs: ageNow
    }
  })
  return rows.sort((a, b) => (b.beforeCutMs ?? -1) - (a.beforeCutMs ?? -1))
})

const cutTitle = 'meta.json generated_at: when the VM harvest cut this snapshot. UTC.'
const sourceTitle = 'rowsUpdatedAt from the FMCSA Socrata metadata: when the publisher replaced the dataset file. It is not a list of edited rows and not the date of the data inside.'
const heartbeatTitle = 'data/harvest-status.json: mutable heartbeat written by the VM harvest timer on every tick. Stale means no timer check for more than 15 minutes (three missed five-minute ticks).'

const heartbeatStateLabel = computed(() => {
  if (heartbeatState.value === 'ok' && heartbeat.value) return outcomeText(heartbeat.value)
  if (heartbeatState.value === 'absent') return 'not published for this deployment'
  if (heartbeatState.value === 'error') return `unreadable (${heartbeatError.value})`
  return ''
})

const compactReady = computed(() =>
  Boolean(meta.value) || heartbeatState.value === 'ok' || heartbeatState.value === 'absent' || heartbeatState.value === 'error'
)
</script>

<template>
  <p v-if="compact && compactReady" class="harvest-compact">
    <span v-if="meta" :title="cutTitle">
      Snapshot {{ meta.dataset_version }} · cut {{ cutMs != null ? fmtUtc(cutMs, false) : '—' }}<template v-if="cutAge"> ({{ cutAge }})</template>
    </span>
    <span v-if="heartbeatState === 'ok'" class="hb" :class="`tone-${tone}`" :title="heartbeatTitle">
      harvest check {{ heartbeatAge }}: {{ heartbeatText }}
    </span>
    <span v-else-if="heartbeatState === 'absent'" class="hb" :title="heartbeatTitle">harvest heartbeat not published</span>
    <span v-else-if="heartbeatState === 'error'" class="hb tone-bad" :title="`${heartbeatTitle} ${heartbeatError}`">harvest heartbeat unreadable</span>
    <NuxtLink to="/status">Status</NuxtLink>
  </p>

  <section v-else class="harvest-panel" aria-label="Harvest heartbeat">
    <header>
      <p class="kicker">Harvest observability</p>
      <h2>Last harvest and FMCSA source updates</h2>
      <p>
        Read from <code>meta.json</code>, <code>change-feed-meta.json</code>, <code>generation.json</code>, and the mutable <code>data/harvest-status.json</code> heartbeat. Times are UTC.
      </p>
    </header>

    <p v-if="loading && !meta" class="note">Reading harvest status…</p>
    <p v-else-if="error" class="note bad">Could not read meta.json: {{ error }}</p>

    <div v-if="meta" class="facts">
      <div>
        <dt>Snapshot cut</dt>
        <dd>{{ cutMs != null ? fmtUtc(cutMs) : '—' }}</dd>
        <small>{{ cutAge }} · meta.json generated_at</small>
      </div>
      <div>
        <dt>Generation</dt>
        <dd><code>{{ generation?.generation ?? '—' }}</code></dd>
        <small v-if="genAge">{{ genAge }} · generation id time</small>
      </div>
      <div>
        <dt>Change feed</dt>
        <dd>{{ feedMs != null ? fmtUtc(feedMs) : '—' }}</dd>
        <small v-if="feedAge">{{ feedAge }} · change-feed-meta.json</small>
      </div>
      <div>
        <dt>Timer last check</dt>
        <dd :class="`tone-${tone}`">{{ heartbeatMs != null ? fmtUtc(heartbeatMs) : '—' }}</dd>
        <small v-if="heartbeatStateLabel" :title="heartbeatTitle">
          {{ heartbeatAge }} · {{ heartbeatStateLabel }}
        </small>
      </div>
    </div>

    <p v-if="heartbeatState === 'absent'" class="note">
      No <code>data/harvest-status.json</code> heartbeat is published for this deployment, so the timer's live state is not shown. The cut above is the last published snapshot.
    </p>
    <p v-else-if="heartbeatState === 'error'" class="note bad">
      The harvest heartbeat could not be read ({{ heartbeatError }}). The cut above is the last published snapshot; a failed read is not "no changes".
    </p>
    <p v-else-if="stale" class="note warn">
      The VM timer has not checked sources for {{ heartbeatAge }} (more than 15 minutes, three missed five-minute ticks). The published snapshot may be behind FMCSA.
    </p>
    <p v-else-if="heartbeat?.outcome === 'failed'" class="note bad">
      The last timer tick failed{{ heartbeat.stage ? ` at ${heartbeat.stage}` : '' }} (exit {{ heartbeat.exit_code ?? '?' }}).{{ failure?.line ? ` Line ${failure.line}.` : '' }}
    </p>

    <div v-if="meta && sourceRows.length" class="sources">
      <h3>FMCSA source updates at this cut <span class="count">{{ sourceRows.length }} sources</span></h3>
      <p class="source-note" :title="sourceTitle">
        <code>rowsUpdatedAt</code> is when FMCSA replaced the source file, not a list of edited rows and not the data date. Sorted oldest first. Change-date sources merge rows after the cut; the others are whole-file downloads.
      </p>
      <div class="source-table" role="table" aria-label="FMCSA source update times">
        <div class="source-row head" role="row">
          <span role="columnheader">Source</span>
          <span role="columnheader">FMCSA rowsUpdatedAt</span>
          <span role="columnheader">Before cut</span>
          <span role="columnheader">Age now</span>
        </div>
        <div v-for="row in sourceRows" :key="row.key" class="source-row" role="row">
          <span class="src-name" role="cell">{{ row.name }} <code>{{ row.key }}</code></span>
          <span role="cell" :title="sourceTitle">{{ row.stampMs != null ? fmtUtc(row.stampMs) : 'not in meta.json' }}</span>
          <span role="cell">{{ row.beforeCutMs != null ? fmtSpan(row.beforeCutMs) : '—' }}</span>
          <span role="cell">
            {{ row.ageNowMs != null ? fmtAge(row.ageNowMs) : '—' }}
            <em v-if="row.mode" class="mode" :class="row.mode">{{ row.mode === 'changes' ? 'change date' : 'whole file' }}</em>
          </span>
        </div>
      </div>
    </div>

    <p v-if="heartbeat?.last_failure && heartbeat.outcome !== 'failed'" class="note">
      Earlier timer failure: {{ heartbeat.last_failure.stage ?? 'unknown stage' }} (exit {{ heartbeat.last_failure.exit_code ?? '?' }}) at {{ heartbeat.last_failure.at ? fmtUtc(stampMs(heartbeat.last_failure.at) ?? 0) : '—' }}; recovery confirmed at {{ heartbeat.last_success_at ? fmtUtc(stampMs(heartbeat.last_success_at) ?? 0) : '—' }}.
    </p>
  </section>
</template>

<style scoped>
.harvest-compact {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 12px;
  margin: 6px 0 0;
  padding-top: 8px;
  border-top: 1px solid #e2ebf0;
  color: var(--omc-muted);
  font-size: 13.5px;
  line-height: 1.35;
}
.harvest-compact a { color: var(--omc-ink); font-weight: 700; text-decoration: none; }
.harvest-compact a:hover { text-decoration: underline; }
.harvest-compact .hb { cursor: help; }
.harvest-compact .tone-ok { color: var(--omc-muted); }
.harvest-compact .tone-warn { color: var(--omc-warn); font-weight: 700; }
.harvest-compact .tone-bad { color: #8d2434; font-weight: 700; }

.harvest-panel {
  background: var(--omc-surface);
  border: 1px solid var(--omc-line);
  border-radius: 18px;
  padding: 18px;
}
.harvest-panel header p { margin: 8px 0 0; font-size: 13.5px; line-height: 1.5; color: var(--omc-muted); }
.harvest-panel h2 { margin: 0; font-size: 22px; letter-spacing: -0.03em; line-height: 1.15; }
.kicker { margin: 0 0 8px !important; font-size: 11px !important; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #087365; }
.facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
.facts > div { min-width: 0; padding: 12px; border-radius: 12px; background: #f7faf8; border: 1px solid #e3eeea; }
.facts dt { font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.facts dd { margin: 4px 0 0; font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.facts small { display: block; margin-top: 3px; font-size: 11.5px; line-height: 1.35; color: var(--omc-muted); }
.tone-ok { color: #087365; }
.tone-warn { color: var(--omc-warn); }
.tone-bad { color: #8d2434; }
.tone-muted { color: var(--omc-muted); }
.note { margin: 12px 0 0; padding: 10px 12px; border-radius: 12px; font-size: 13px; line-height: 1.45; background: #f4f8f6; color: var(--omc-muted); }
.note.warn { background: #fff4d6; color: #7a5200; }
.note.bad { background: #fff1f3; border: 1px solid #f0c2c8; color: #8d2434; }
.sources { margin-top: 16px; }
.sources h3 { margin: 0; font-size: 15px; letter-spacing: -0.02em; }
.sources .count { margin-left: 8px; font-size: 11px; font-weight: 700; color: var(--omc-muted); }
.source-note { margin: 6px 0 0; font-size: 12.5px; line-height: 1.45; color: #3d5562; }
.source-table { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
.source-row { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.1fr) 0.7fr 1.1fr; gap: 8px; align-items: baseline; padding: 7px 10px; border-radius: 10px; background: #f8fbfb; border: 1px solid #e4ecef; font-size: 12px; font-variant-numeric: tabular-nums; }
.source-row.head { background: transparent; border: 0; padding-top: 0; padding-bottom: 0; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.src-name { font-weight: 650; overflow-wrap: anywhere; }
.src-name code { font-size: 10.5px; font-weight: 500; color: var(--omc-muted); }
.mode { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 999px; font-style: normal; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
.mode.whole { color: #0b5f55; background: #e7f6f2; }
.mode.changes { color: var(--omc-warn); background: #fff4d6; }
@media (max-width: 860px) {
  .facts { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 640px) {
  .facts { grid-template-columns: 1fr; }
  .source-row { grid-template-columns: 1fr 1fr; }
  .source-row.head { display: none; }
}
</style>
