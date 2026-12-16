<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { type DatasetMeta } from '~/composables/useDatasetSync'
import {
  Database,
  CheckCircle,
  ExternalLink,
  RefreshCw,
  Copy,
  Check,
  Download
} from 'lucide-vue-next'
import FuelBenchmarkCard from '~/components/FuelBenchmarkCard.vue'

interface InputFileReceipt {
  csv_sha256?: string
  csv_bytes?: number
  socrata_rows_updated_at?: number | string
}

interface ChangeFeedMeta {
  generated_at?: string
  sources?: Record<string, number | string>
  input_files?: Record<string, InputFileReceipt>
}

interface SourceInput {
  key: string
  id: string
  name: string
  use: string
  download: string
}

// The CSVs ingest/pipeline.py downloads. URLs match SOURCE_IDS and the CSV map there.
const WHOLE_FILE = 'Download: the whole file.'
const CHANGE_DATE = 'Download: once a CSV is on disk, rows with change_date at or after the newest stored value, merged by id. A row that leaves the federal extract stays until a full download.'

const INPUTS: SourceInput[] = [
  { key: 'census', id: 'az4n-8mr2', name: 'Carrier census', use: 'Registration, contacts, fleet, and profile fields. Status I rows are a separate file.', download: WHOLE_FILE },
  { key: 'carrier_awh', id: '6eyk-hxee', name: 'Authority and insurance snapshot', use: 'Selected authority and insurance fields, joined by USDOT.', download: WHOLE_FILE },
  { key: 'insurance', id: 'c5y8-a4uz', name: 'Motus insurance filings', use: 'Every form row. broker_bonds.parquet keeps BMC-84/85.', download: WHOLE_FILE },
  { key: 'inspections', id: 'fx4q-ay7w', name: 'Safety inspections', use: 'Roadside inspection events used for history, shipper text, and safety counts.', download: CHANGE_DATE },
  { key: 'crashes', id: 'aayw-vxb3', name: 'Reported crashes', use: 'Crash summaries and change events.', download: CHANGE_DATE },
  { key: 'oos_orders', id: 'p2mt-9ige', name: 'Out-of-service orders', use: 'OOS orders. The open order is the row with no rescind date on this snapshot. STATUS is not the order status.', download: WHOLE_FILE },
  { key: 'revocations', id: 'wb4f-neki', name: 'Authority suspensions', use: 'Motus RevokeSuspend history. This is not the separate revocation dataset sa6p-acbp.', download: WHOLE_FILE },
  { key: 'roadside_units', id: 'rbkj-cgst', name: 'Roadside units', use: 'VIN and plate readings recorded on an inspection. A plate here is one reading, not a fixed identity.', download: WHOLE_FILE },
  { key: 'violations', id: '8mt8-2mdr', name: 'FMCSR citations', use: 'One row per citation: code, section text, date, and out-of-service flag.', download: WHOLE_FILE },
  { key: 'authority_history', id: '9mw4-x3tu', name: 'Authority history', use: 'Served date, action, and disposition for one USDOT. The card shows the newest 40.', download: WHOLE_FILE }
]

const OUTPUTS: Record<string, { label: string; desc: string }> = {
  carriers_details: {
    label: 'Carrier profiles',
    desc: 'Census identity, selected authority, insurance, and OOS fields, plus contact keys.'
  },
  safety: {
    label: '731-day safety counts',
    desc: 'Inspection, violation, crash, and out-of-service counts over the rolling window. Not a grade.'
  },
  changes: {
    label: 'Change ledger',
    desc: 'Observed field steps between snapshots. A version change is not a list of edited rows.'
  },
  inspections_history: {
    label: 'Inspection history',
    desc: 'Selected inspection rows: level, time, place, and violation counts.'
  },
  carrier_shippers: {
    label: 'Shipper text',
    desc: 'Names written on inspection rows in this file. Not a customer list and not a bill of lading.'
  },
  broker_bonds: {
    label: 'Broker filings',
    desc: 'BMC-84/85 policy rows and effective dates from the Motus insurance file.'
  },
  vin_plate_index: {
    label: 'VIN and plate index',
    desc: 'Normalized VIN, plate, USDOT, and plate state. Report number and the inspection date are on the roadside unit file.'
  },
  violations: {
    label: 'Citation rows',
    desc: 'FMCSR citation text for one USDOT. A missing section title stays missing.'
  },
  authority_history: {
    label: 'Authority history',
    desc: 'AuthHist rows. The opened record reads the newest 40 served dates for that USDOT.'
  },
  roadside_units: {
    label: 'Roadside unit rows',
    desc: 'Make, VIN, plate, trailer, and the out-of-service counts on that stop.'
  },
  trailer_seen: {
    label: 'Trailers seen',
    desc: 'Distinct trailer VINs on a USDOT, and how many of those VINs also appear on another USDOT.'
  },
  insurance_filings: {
    label: 'Insurance form rows',
    desc: 'Every Motus form for one USDOT. This file has no cancellation date.'
  },
  inactive_census: {
    label: 'Inactive registrations',
    desc: 'Status I identity rows. An exact DOT or MC that is absent from the active and pending file reads this.'
  },
  violation_codes: {
    label: 'Citation code census',
    desc: 'How many citation rows and carriers each violation code has in this generation.'
  },
  inactive_contacts: {
    label: 'Inactive contacts',
    desc: 'Status I identity rows whose phone, email, or address key also appears on an active registration.'
  },
  carrier_signals: {
    label: 'Desk signals',
    desc: 'One row per USDOT: file points, place, roadside category-stop counts, distinct 17-character VINs, and the four longest inspection runs.'
  },
  category_pool: {
    label: 'Category pool',
    desc: 'National stop counts for the six category-gap cells. The desk reads this instead of scanning every roadside row.'
  },
  snapshot_stats: {
    label: 'Snapshot scalars',
    desc: 'Pooled out-of-service rates, the AVG boards, the four run boards, and the roadside date window for this generation.'
  }
}

const meta = ref<DatasetMeta | null>(null)
const feed = ref<ChangeFeedMeta | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const copiedKey = ref<string | null>(null)

function catalogUrl(id: string) {
  return `https://data.transportation.gov/d/${id}`
}

function fmtStamp(value: unknown): string {
  if (value == null || value === '') return ''
  const numeric = typeof value === 'number' || /^\d+$/.test(String(value))
  const ms = numeric ? (Number(value) > 1e12 ? Number(value) : Number(value) * 1000) : Date.parse(String(value))
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

function fmtWhen(iso: string | undefined): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

function fmtBytes(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return ''
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`
  return `${n.toLocaleString()} B`
}

function metaStamp(key: string): string {
  const entry = meta.value?.sources?.[key]
  if (entry && typeof entry === 'object') return fmtStamp(entry.socrata_rows_updated_at)
  return fmtStamp(entry)
}

function feedStamp(key: string): string {
  return fmtStamp(feed.value?.input_files?.[key]?.socrata_rows_updated_at ?? feed.value?.sources?.[key])
}

function inputFile(key: string): InputFileReceipt | undefined {
  return feed.value?.input_files?.[key]
}

function manifestFileName(key: string): string {
  if (key === 'violation_codes') return 'violation_codes.json'
  return key in OUTPUTS || key === 'carrier_snapshot' ? `${key}.parquet` : `${key}.json`
}

async function copyText(text: string, key: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 2000)
  } catch {
    copiedKey.value = null
  }
}

async function fetchStatus() {
  loading.value = true
  error.value = null
  try {
    const [metaRes, feedRes] = await Promise.all([
      fetch(siteUrl('data/meta.json'), { cache: 'no-store' }),
      fetch(siteUrl('data/change-feed-meta.json'), { cache: 'no-store' })
    ])
    if (!metaRes.ok) throw new Error(`meta.json HTTP ${metaRes.status}`)
    meta.value = await metaRes.json()
    feed.value = feedRes.ok ? await feedRes.json() : null
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Could not load the snapshot manifest'
  } finally {
    loading.value = false
  }
}

onMounted(fetchStatus)

useHead({
  title: 'Status & Sources — OhMyCarrier',
  meta: [{ name: 'description', content: 'The published FMCSA snapshot: ten source URLs, Socrata rowsUpdatedAt, input and output SHA-256, and row counts.' }]
})
</script>

<template>
  <div class="status-page">
    <header class="status-head">
      <div>
        <p class="status-kicker"><Database class="w-3.5 h-3.5" /> Status &amp; sources</p>
        <h1>This copy, and the federal files it was cut from.</h1>
        <p>
          Counts and hashes below are read from this publication’s <code>meta.json</code> and <code>change-feed-meta.json</code>.
          The page does not call FMCSA. A <code>rowsUpdatedAt</code> change means the publisher replaced the file; it is not a list of edited rows.
          This page reads the generation named in <code>generation.json</code>.
        </p>
      </div>
      <button type="button" :disabled="loading" @click="fetchStatus()">
        <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" /> Reload manifest
      </button>
    </header>

    <p v-if="loading && !meta" class="status-wait"><RefreshCw class="w-4 h-4 animate-spin" /> Reading the snapshot manifest…</p>
    <p v-else-if="error" class="status-error">{{ error }}</p>

    <section v-if="meta" class="status-facts" aria-label="This snapshot">
      <div>
        <span>Snapshot date</span>
        <strong><CheckCircle class="w-4 h-4" /> {{ meta.dataset_version }}</strong>
        <em v-if="fmtWhen(meta.generated_at)">Cut {{ fmtWhen(meta.generated_at) }}</em>
      </div>
      <div>
        <span>Census rows</span>
        <strong>{{ meta.row_counts?.carriers_details?.toLocaleString() || '—' }}</strong>
        <em>carriers_details.parquet</em>
      </div>
      <div>
        <span>Rows with an email</span>
        <strong>{{ meta.email_coverage?.publishing_email?.toLocaleString() || '—' }}</strong>
        <em v-if="meta.email_coverage?.total_carriers">of {{ meta.email_coverage.total_carriers.toLocaleString() }} census rows</em>
      </div>
    </section>

    <section class="status-block">
      <header>
        <h2>Federal inputs</h2>
        <p>Ten public datasets. The link is the dataset page. The five-minute check reads that dataset’s current metadata and, when <code>rowsUpdatedAt</code> changes, downloads the current source through the paginated SODA API. Inspections and crashes then merge by <code>change_date</code>. The other eight downloads are the whole file. The source is not a file we pin.</p>
      </header>
      <div class="source-grid">
        <article v-for="source in INPUTS" :key="source.key">
          <div class="source-title">
            <h3>{{ source.name }}</h3>
            <code>{{ source.id }}</code>
          </div>
          <p>{{ source.use }}</p>
          <p class="source-mode">{{ source.download }}</p>
          <dl>
            <div v-if="metaStamp(source.key)">
              <dt>rowsUpdatedAt</dt>
              <dd>{{ metaStamp(source.key) }}</dd>
            </div>
            <div v-if="feedStamp(source.key) && feedStamp(source.key) !== metaStamp(source.key)">
              <dt>rowsUpdatedAt when the CSV was saved</dt>
              <dd>{{ feedStamp(source.key) }}</dd>
            </div>
            <div v-if="!metaStamp(source.key) && !feedStamp(source.key)">
              <dt>rowsUpdatedAt</dt>
              <dd>Not in this manifest</dd>
            </div>
            <div v-if="inputFile(source.key)?.csv_bytes">
              <dt>Downloaded CSV</dt>
              <dd>{{ fmtBytes(inputFile(source.key)?.csv_bytes) }}</dd>
            </div>
          </dl>
          <p v-if="inputFile(source.key)?.csv_sha256" class="source-hash">
            <span>CSV SHA-256</span>
            <code>{{ inputFile(source.key)?.csv_sha256 }}</code>
            <button type="button" :title="copiedKey === source.key ? 'Copied' : 'Copy CSV hash'" @click="copyText(String(inputFile(source.key)?.csv_sha256), source.key)">
              <Check v-if="copiedKey === source.key" class="w-3.5 h-3.5" />
              <Copy v-else class="w-3.5 h-3.5" />
            </button>
          </p>
          <a class="source-page" :href="catalogUrl(source.id)" target="_blank" rel="noopener noreferrer">{{ catalogUrl(source.id) }} <ExternalLink class="w-3 h-3" /></a>
        </article>
      </div>
      <p v-if="feed?.generated_at" class="status-note">change-feed-meta.json generated {{ fmtWhen(feed.generated_at) }}.</p>
    </section>

    <section v-if="meta?.sha256" class="status-block">
      <header>
        <h2>Files this snapshot publishes</h2>
        <p>SHA-256 of the file at this URL. The row count is that file, not a national total.</p>
      </header>
      <div class="output-list">
        <article v-for="(hash, file) in meta.sha256" :key="file">
          <div class="output-title">
            <div>
              <strong>{{ manifestFileName(String(file)) }}</strong>
              <em v-if="OUTPUTS[String(file)]">{{ OUTPUTS[String(file)].label }}</em>
              <p v-if="OUTPUTS[String(file)]">{{ OUTPUTS[String(file)].desc }}</p>
            </div>
            <span>
              {{ fmtBytes(meta.bytes?.[file]) }}
              <template v-if="meta.row_counts?.[file] != null"> · {{ meta.row_counts[file].toLocaleString() }} rows</template>
            </span>
          </div>
          <p class="source-hash">
            <span>SHA-256</span>
            <code>{{ hash }}</code>
            <a :href="siteUrl(`data/${manifestFileName(String(file))}`)" download title="Download this file"><Download class="w-3.5 h-3.5" /></a>
            <button type="button" :title="copiedKey === file ? 'Copied' : 'Copy hash'" @click="copyText(String(hash), String(file))">
              <Check v-if="copiedKey === file" class="w-3.5 h-3.5" />
              <Copy v-else class="w-3.5 h-3.5" />
            </button>
          </p>
        </article>
      </div>
    </section>

    <FuelBenchmarkCard />

    <section class="status-block method">
      <header>
        <h2>What a number on a dossier is</h2>
      </header>
      <ul>
        <li><b>Profile.</b> Census identity and contact fields, selected authority and insurance columns, the MCS-150 date, and the out-of-service order. An open order is a row with no rescind date on this snapshot. A past rescind is a different field.</li>
        <li><b>Shipper names.</b> Text on inspection rows in this snapshot. The count is those rows. It is not a current customer and not a bill of lading.</li>
        <li><b>Broker filing.</b> The BMC-84/85 row: surety or trust, policy number, effective date. The page shows the filing.</li>
        <li><b>Safety.</b> Inspection, violation, out-of-service, and crash counts inside a 731-day window. Raw counts. No rate is shown as a grade.</li>
      </ul>
      <p class="status-limit">Matching an officer, address, or phone can support research. It does not prove fraud, common ownership, or identity.</p>
      <p class="status-links">
        <NuxtLink to="/sources">Sources</NuxtLink>
        <NuxtLink to="/">Carrier search</NuxtLink>
      </p>
    </section>
  </div>
</template>

<style scoped>
.status-page { max-width: 1080px; margin: 0 auto; padding: 16px 14px 28px; display: flex; flex-direction: column; gap: 14px; color: #172b3a; }
.status-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
.status-kicker { display: inline-flex; align-items: center; gap: 6px; margin: 0 0 4px; font-size: 11px; font-weight: 750; letter-spacing: 0.08em; text-transform: uppercase; color: #087365; }
.status-head h1 { margin: 0; font-size: 26px; letter-spacing: -0.04em; line-height: 1.1; }
.status-head p { margin: 8px 0 0; max-width: 680px; font-size: 13px; line-height: 1.45; color: #526777; }
.status-head button { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border: 1px solid #d6e2e6; border-radius: 8px; background: #fff; color: #243b46; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.status-wait, .status-error { margin: 0; padding: 12px 14px; border-radius: 10px; font-size: 13px; }
.status-wait { display: flex; align-items: center; gap: 8px; background: #fff; border: 1px solid #dce5eb; color: #526777; }
.status-error { background: #fff1f3; border: 1px solid #f0c2c8; color: #8d2434; }
.status-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.status-facts div { background: #fff; border: 1px solid #dce5eb; border-radius: 12px; padding: 10px 12px; }
.status-facts span, .status-facts em { display: block; font-style: normal; font-size: 11px; color: #526777; }
.status-facts strong { display: flex; align-items: center; gap: 6px; margin: 3px 0; font-size: 18px; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.status-facts svg { color: #008938; }
.status-block { background: #fff; border: 1px solid #dce5eb; border-radius: 14px; padding: 14px; }
.status-block header h2 { margin: 0; font-size: 16px; letter-spacing: -0.02em; }
.status-block header p, .status-note, .status-limit { margin: 4px 0 0; font-size: 12.5px; line-height: 1.45; color: #526777; }
.source-grid, .output-list { display: grid; gap: 8px; margin-top: 12px; }
.source-grid { grid-template-columns: 1fr 1fr; }
.source-grid article, .live-source, .output-list article { border: 1px solid #e4ecef; border-radius: 10px; padding: 10px 12px; background: #f8fbfb; }
.live-source { margin-top: 12px; }
.source-title { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.source-title h3, .output-title strong { margin: 0; font-size: 14px; }
.source-title code { font-size: 11px; font-weight: 700; color: #007c38; background: #e7f6f2; border-radius: 999px; padding: 1px 7px; }
.source-grid p, .live-source p, .output-title p { margin: 4px 0 0; font-size: 12px; line-height: 1.4; color: #3d5562; }
.source-mode { color: #526777; }
.source-grid dl { display: flex; flex-wrap: wrap; gap: 8px 14px; margin: 8px 0 0; }
.source-grid dt { font-size: 10px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: #7b909b; }
.source-grid dd { margin: 1px 0 0; font-size: 12px; font-variant-numeric: tabular-nums; font-weight: 650; }
.source-hash { display: flex; align-items: center; gap: 6px; margin: 8px 0 0; font-size: 11px; }
.source-hash span { flex-shrink: 0; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: #7b909b; font-size: 10px; }
.source-hash code { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 11px; color: #243b46; }
.source-hash button, .source-hash a { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: #fff; color: #526777; cursor: pointer; }
.source-page { display: inline-flex; align-items: center; gap: 4px; margin-top: 8px; color: #0b5f55; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; text-decoration: none; }
.source-page:hover { text-decoration: underline; }
.output-title { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.output-title em { display: inline-block; margin-left: 6px; font-style: normal; font-size: 11px; font-weight: 700; color: #007c38; }
.output-title span { flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; color: #526777; }
.method ul { margin: 10px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 1.45; }
.status-links { display: flex; gap: 14px; margin: 10px 0 0; font-size: 13px; font-weight: 700; }
.status-links a { color: #087365; text-decoration: none; }
.status-links a:hover { text-decoration: underline; }
code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.92em; }
@media (max-width: 860px) {
  .status-facts, .source-grid { grid-template-columns: 1fr; }
  .status-head { flex-direction: column; }
  .output-title { flex-direction: column; }
}
</style>
