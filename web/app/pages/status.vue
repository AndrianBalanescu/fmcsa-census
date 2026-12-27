<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { type DatasetMeta } from '~/composables/useDatasetSync'
import { QC_COMPARE_FIELD_COUNT } from '~/composables/useQcMobile'
import { DATASET_FILES } from '~/composables/useDatasetCache'
import {
  CheckCircle,
  ExternalLink,
  RefreshCw,
  Copy,
  Check,
  Download,
  Search,
  ScrollText,
  History,
  Truck,
  Phone,
  ShieldCheck,
  ArrowRight
} from 'lucide-vue-next'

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

interface PublicationManifest {
  files?: Record<string, { sha256?: string; bytes?: number }>
}

interface SourceInput {
  key: string
  id: string
  name: string
  use: string
  download: string
  mode: 'whole' | 'changes'
}

// The CSVs ingest/pipeline.py downloads. URLs match SOURCE_IDS and the CSV map there.
const WHOLE_FILE = 'SODA: the whole dataset, paged, saved here as one local file.'
const CHANGE_DATE = 'SODA: once that local file is on disk, rows with change_date at or after the newest stored value, merged by id. A row that leaves the federal extract stays until a full download.'
const CHANGE_DATE_VIOLATIONS = 'SODA: once that local file is on disk, rows with change_date at or after the newest stored value. Every stored line for an inspection_id in the delta is replaced. A row that leaves the federal extract stays until a full download.'

const INPUTS: SourceInput[] = [
  { key: 'census', id: 'az4n-8mr2', name: 'Carrier census', use: 'Registration, contacts, fleet, and profile fields. Status I rows are a separate file.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'carrier_awh', id: '6eyk-hxee', name: 'Authority and insurance snapshot', use: 'Selected authority and insurance fields, joined by USDOT.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'insurance', id: 'c5y8-a4uz', name: 'Motus insurance filings', use: 'Every form row. broker_bonds.parquet keeps BMC-84/85.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'inspections', id: 'fx4q-ay7w', name: 'Safety inspections', use: 'Roadside inspection events used for history, shipper text, and safety counts.', download: CHANGE_DATE, mode: 'changes' },
  { key: 'crashes', id: 'aayw-vxb3', name: 'Reported crashes', use: 'Crash summaries and change events.', download: CHANGE_DATE, mode: 'changes' },
  { key: 'oos_orders', id: 'p2mt-9ige', name: 'Out-of-service orders', use: 'OOS orders. The open order is the row with no rescind date on this snapshot. STATUS is not the order status.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'revocations', id: 'wb4f-neki', name: 'Authority suspensions', use: 'Motus RevokeSuspend history. This is not the separate revocation dataset sa6p-acbp.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'roadside_units', id: 'rbkj-cgst', name: 'Roadside units', use: 'VIN and plate readings recorded on an inspection. A plate here is one reading, not a fixed identity.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'violations', id: '8mt8-2mdr', name: 'SMS violation input', use: 'Experimental. Monthly SMS calculation input. Not the inspection violation list.', download: WHOLE_FILE, mode: 'whole' },
  { key: 'inspection_violations', id: '876r-jsdb', name: 'Inspection violations', use: 'MCMIS violation lines. Code, text, and OOS flag, joined to the inspection by inspection id.', download: CHANGE_DATE_VIOLATIONS, mode: 'changes' },
  { key: 'authority_history', id: '9mw4-x3tu', name: 'Authority history', use: 'Served date, action, and disposition for one USDOT. The card shows the newest 40.', download: WHOLE_FILE, mode: 'whole' }
]

const SEARCH_FILE_KEYS = DATASET_FILES.map(name => name.replace(/\.parquet$/, ''))

const PUBLISHED_GROUPS: { id: string; title: string; note: string; keys: string[] }[] = [
  {
    id: 'search',
    title: 'Kept for search',
    note: `These ${DATASET_FILES.length} can be stored in this browser. Later searches on this browser read that copy.`,
    keys: SEARCH_FILE_KEYS
  },
  {
    id: 'open',
    title: 'Read on demand',
    note: `Not part of the ${DATASET_FILES.length}-file download. Most read one USDOT when a company is opened; the VIN and plate index answers a VIN or plate query, and desk signals cover the list.`,
    keys: ['inspection_violations', 'violations', 'authority_history', 'roadside_units', 'vin_plate_index', 'insurance_filings', 'inactive_census', 'inactive_contacts', 'trailer_seen', 'carrier_signals']
  },
  {
    id: 'desk',
    title: 'Small files the desk reads',
    note: 'Counts, boards, and national OOS lists. The desk reads these instead of scanning every roadside row. The company lists for one violation code are a separate file, read when that code is opened.',
    keys: ['snapshot_stats', 'violation_codes', 'violation_code_tops', 'category_pool', 'oos_orders', 'oos_recent', 'vin_decode', 'vin_undecoded', 'carrier_vehicles']
  }
]

const SHOWCASE = [
  {
    icon: Search,
    title: 'Look someone up',
    text: 'DOT, MC, name, officer, phone, email, a 17-character VIN, a plate, or a report number.',
    to: '/',
    link: 'Open search'
  },
  {
    icon: ScrollText,
    title: 'Read the filing',
    text: 'Authority, insurance, the bond, the fleet, and the out-of-service order. A blank safety rating stays Unrated.',
    to: '/',
    link: 'Open a company'
  },
  {
    icon: History,
    title: 'See what changed',
    text: 'Field steps between snapshots. A QCMobile call is one carrier. The ledger is what changed since the previous cut.',
    to: '/',
    link: 'On the opened record'
  },
  {
    icon: Truck,
    title: 'Roadside sightings',
    text: 'VIN and plate readings, shipper text written on the inspection, and the citation rows for that USDOT.',
    to: '/',
    link: 'On the opened record'
  },
  {
    icon: Phone,
    title: 'The same match elsewhere',
    text: 'Other active DOTs on the same phone, email, or address. An exact DOT missing from the active file can still be the inactive registration.',
    to: '/settings',
    link: 'Inactive filings'
  },
  {
    icon: ShieldCheck,
    title: 'Line it up with QCMobile',
    text: 'Your own web key, in this browser. The compare is on the opened record. The key goes to FMCSA, not to us.',
    to: '/settings',
    link: 'Where the key is kept'
  }
] as const

const OUTPUTS: Record<string, { label: string; desc: string }> = {
  carriers_details: {
    label: 'Carrier profiles',
    desc: 'Census identity, selected authority, insurance, and OOS fields, plus contact keys.'
  },
  safety: {
    label: '731-day safety counts',
    desc: 'Inspection, violation, crash, and out-of-service counts over the rolling window.'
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
  inspection_violations: {
    label: 'Inspection violation lines',
    desc: 'MCMIS code, text, and out-of-service flag for one inspection id. This is the list on the inspection row.'
  },
  violations: {
    label: 'SMS violation input',
    desc: 'Experimental. Monthly SMS calculation input. The inspection row does not read this file.'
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
  vin_decode: {
    label: 'NHTSA VIN decode cache',
    desc: 'Make, model, year, engine, and trailer fields for each roadside VIN key.'
  },
  carrier_vehicles: {
    label: 'Vehicle attributes by USDOT',
    desc: 'Make, model, year, trailer body, trailer length, and body class seen on a USDOT. One row per USDOT, list columns. Decoded from the VIN, not a filed fleet.'
  },
  vin_undecoded: {
    label: 'Undecoded VINs',
    desc: 'Roadside VINs with the wrong length, invalid characters, or no NHTSA make.'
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
    desc: 'How many citation rows and carriers each violation code has in this generation, with the date windows and severity when the harvest compiled them.'
  },
  violation_code_tops: {
    label: 'Citation code companies',
    desc: 'Up to 100 USDOTs per violation code. The code page reads this when a code is opened.'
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
  oos_orders: {
    label: 'OOS order rows',
    desc: 'Every kept p2mt-9ige row sorted by USDOT, with order and rescind dates. STATUS is the registration letter, not the order status.'
  },
  oos_recent: {
    label: 'Recent OOS lists and rescind pace',
    desc: 'Company OOS orders and rescinds in the last 2 or 7 UTC days, with rescind pace. /stats reads this file.'
  },
  snapshot_stats: {
    label: 'Snapshot scalars',
    desc: 'Pooled out-of-service rates, AVG and run boards, category-gap boards, census and roadside coverage, and the roadside date window for this generation.'
  }
}

const meta = ref<DatasetMeta | null>(null)
const feed = ref<ChangeFeedMeta | null>(null)
const publication = ref<PublicationManifest | null>(null)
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

const manifestNames = computed(() => {
  const names = new Map<string, string>()
  for (const path of Object.keys(publication.value?.files ?? {})) {
    if (path.includes('/')) continue
    const dot = path.lastIndexOf('.')
    if (dot > 0) names.set(path.slice(0, dot), path)
  }
  return names
})

function manifestFileName(key: string): string {
  return manifestNames.value.get(key) ?? key
}

function sumBytes(values: Array<number | undefined>): { bytes: number; n: number } | null {
  let bytes = 0
  let n = 0
  for (const size of values) {
    if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
      bytes += size
      n += 1
    }
  }
  return n ? { bytes, n } : null
}

const sourceBytes = computed(() => sumBytes(Object.values(feed.value?.input_files ?? {}).map(row => row.csv_bytes)))
const publishedBytes = computed(() => sumBytes(Object.values(meta.value?.bytes ?? {})))
const shrink = computed(() => {
  const src = sourceBytes.value
  const pub = publishedBytes.value
  if (!src || !pub) return null
  return src.bytes / pub.bytes
})

function fmtRatio(n: number): string {
  const text = n.toFixed(1)
  return text.endsWith('.0') ? text.slice(0, -2) : text
}

const censusBits = computed(() => {
  const status = meta.value?.census_status
  if (!status) return ''
  const parts: string[] = []
  if (typeof status.A === 'number') parts.push(`${status.A.toLocaleString()} active`)
  if (typeof status.P === 'number') parts.push(`${status.P.toLocaleString()} pending`)
  if (typeof status.I === 'number') parts.push(`${status.I.toLocaleString()} inactive, not in search`)
  return parts.join(' · ')
})

const inputs = computed<SourceInput[]>(() => {
  const catalog = meta.value?.source_catalog
  if (Array.isArray(catalog) && catalog.length) {
    return catalog
      .filter(item => item && typeof item.key === 'string')
      .map(item => ({
        key: item.key,
        id: String(item.id ?? ''),
        name: String(item.name ?? item.key),
        use: String(item.use ?? ''),
        download: String(item.download ?? ''),
        mode: item.mode === 'changes' ? 'changes' : 'whole'
      }))
  }
  return INPUTS
})
const sourceKeys = computed(() => Object.keys(meta.value?.sources ?? {}))
const sourceCount = computed(() => sourceKeys.value.length || inputs.value.length)
const unknownSourceKeys = computed(() => sourceKeys.value.filter(key => !inputs.value.some(item => item.key === key)))
const missingSourceKeys = computed(() => {
  if (!sourceKeys.value.length) return []
  return inputs.value.map(item => item.key).filter(key => !sourceKeys.value.includes(key))
})

const publishedGroups = computed(() => {
  const hashes = meta.value?.sha256
  if (!hashes) return []
  const used = new Set<string>()
  const groups = PUBLISHED_GROUPS.map(group => {
    const keys = group.keys.filter(key => key in hashes)
    keys.forEach(key => used.add(key))
    return { ...group, keys }
  }).filter(group => group.keys.length > 0)
  const rest = Object.keys(hashes).filter(key => !used.has(key))
  if (rest.length) {
    groups.push({
      id: 'other',
      title: 'Also in this publication',
      note: 'Hashed in meta.json and outside the three groups above.',
      keys: rest
    })
  }
  return groups
})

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
    const [metaRes, feedRes, manifestRes] = await Promise.all([
      fetch(siteUrl('data/meta.json'), { cache: 'no-store' }),
      fetch(siteUrl('data/change-feed-meta.json'), { cache: 'no-store' }),
      fetch(siteUrl('data/publication-manifest.json'), { cache: 'no-store' })
    ])
    if (!metaRes.ok) throw new Error(`meta.json HTTP ${metaRes.status}`)
    meta.value = await metaRes.json()
    feed.value = feedRes.ok ? await feedRes.json() : null
    publication.value = manifestRes.ok ? await manifestRes.json() : null
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Could not load the snapshot manifest'
  } finally {
    loading.value = false
  }
}

onMounted(fetchStatus)

useHead({
  title: 'Status & Sources — OhMyCarrier',
  meta: [{ name: 'description', content: `Oh! MyCarrier publishes one dated FMCSA snapshot. ${INPUTS.length} federal extracts are cut into Parquet the browser can search. This page is the receipt: sizes, row counts, and SHA-256.` }]
})
</script>

<template>
  <div class="status-page">
    <header class="hero">
      <div class="hero-copy">
        <p class="kicker">Oh! MyCarrier · a public snapshot</p>
        <h1>{{ sourceCount }} federal files, cut so this browser can search them.</h1>
        <p>
          This is one dated copy of public FMCSA extracts. Search runs in the tab.
          There is no account, and the query does not go to a server we run.
          The numbers on this page are read from this publication’s <code>meta.json</code> and <code>change-feed-meta.json</code>.
        </p>
        <div class="hero-actions">
          <NuxtLink to="/" class="btn-go">Search a carrier <ArrowRight class="w-3.5 h-3.5" /></NuxtLink>
          <NuxtLink to="/faq" class="btn-quiet">How to read the snapshot</NuxtLink>
          <button type="button" class="btn-quiet" :disabled="loading" @click="fetchStatus()">
            <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" /> Reload
          </button>
        </div>
      </div>
      <dl v-if="meta" class="hero-facts">
        <div>
          <dt>Snapshot</dt>
          <dd><CheckCircle class="w-4 h-4" /> {{ meta.dataset_version }}</dd>
          <small v-if="fmtWhen(meta.generated_at)">Cut {{ fmtWhen(meta.generated_at) }}</small>
        </div>
        <div>
          <dt>Census rows in search</dt>
          <dd>{{ meta.row_counts?.carriers_details?.toLocaleString() || '—' }}</dd>
          <small v-if="censusBits">{{ censusBits }}</small>
        </div>
        <div>
          <dt>Rows with an email</dt>
          <dd>{{ meta.email_coverage?.publishing_email?.toLocaleString() || '—' }}</dd>
          <small v-if="meta.email_coverage?.total_carriers">of {{ meta.email_coverage.total_carriers.toLocaleString() }} census rows</small>
        </div>
      </dl>
    </header>

    <p v-if="loading && !meta" class="status-wait"><RefreshCw class="w-4 h-4 animate-spin" /> Reading the snapshot manifest…</p>
    <p v-else-if="error" class="status-error">{{ error }}</p>

    <HarvestStatus />

    <section id="cut" class="cut">
      <div class="cut-copy">
        <p class="kicker on-light">How the search stays in the tab</p>
        <h2>The extracts are large. The search file is a slice.</h2>
        <p>
          {{ sourceCount }} public datasets. Their timestamps are read every five minutes, and this cut follows the publisher.
          Inspections, crashes, and inspection violation lines keep new <code>change_date</code> rows. The other eight are the whole file.
          Those files are cut into Parquet so opening one company reads that USDOT.
          A QCMobile call returns one carrier. This search is the whole file, and the same fields line up when you paste your own key.
        </p>
      </div>
      <div v-if="sourceBytes && publishedBytes && shrink" class="cut-meter" aria-label="Local SODA bytes compared with published bytes">
        <div>
          <strong>{{ fmtBytes(sourceBytes.bytes) }}</strong>
          <span>{{ sourceBytes.n }} local SODA files</span>
        </div>
        <b>{{ fmtRatio(shrink) }}×</b>
        <div>
          <strong>{{ fmtBytes(publishedBytes.bytes) }}</strong>
          <span>{{ publishedBytes.n }} files this snapshot publishes</span>
        </div>
      </div>
      <p v-else-if="loading && !meta" class="cut-wait">Sizes appear when the manifest loads.</p>
      <p class="cut-note">
        The {{ DATASET_FILES.length }} files a search can keep on this computer are on
        <NuxtLink to="/settings#browser-files">Settings</NuxtLink>.
        Citations, roadside units, and authority history stay on the publication and are read for the company you open.
      </p>
    </section>

    <section id="desk" class="status-block">
      <header>
        <h2>What you can do with this cut</h2>
        <p>The same record a dispatcher opens with a phone number. The filing, the fleet, the inspections, and the snapshot date.</p>
      </header>
      <div class="feature-grid">
        <article v-for="item in SHOWCASE" :key="item.title">
          <component :is="item.icon" class="feature-icon" />
          <h3>{{ item.title }}</h3>
          <p>{{ item.text }}</p>
          <NuxtLink :to="item.to">{{ item.link }} <ArrowRight class="w-3 h-3" /></NuxtLink>
        </article>
      </div>
      <p class="status-links">
        <NuxtLink to="/violations">Violation codes</NuxtLink>
        <NuxtLink to="/stats">Analytics</NuxtLink>
        <NuxtLink to="/faq">Common questions</NuxtLink>
        <a href="https://github.com/AndrianBalanescu/fmcsa-census" target="_blank" rel="noopener noreferrer">The code <ExternalLink class="w-3 h-3" /></a>
      </p>
    </section>

    <section id="qcmobile" class="qc">
      <div>
        <p class="kicker on-light">The same carrier, your own key</p>
        <h2>Paste a QCMobile web key. {{ QC_COMPARE_FIELD_COUNT }} fields line up with the live response.</h2>
        <p>
          The registration and the out-of-service order are already on the record. Paste your key and those fields, plus name, address, fleet, authority, insurance, and the 24-month counts, line up against the live response.
          The compare also shows the live flag from that call. The key goes to <code>mobile.fmcsa.dot.gov</code> from this browser.
        </p>
        <ul>
          <li><b>Three national averages</b> on the file are the 2009–2010 figures in the bulk extract. The compare shows them beside the figure FMCSA serves today.</li>
        </ul>
      </div>
      <div class="qc-extra">
        <h3>Already on this cut</h3>
        <ul>
          <li>The change ledger: field steps between cuts.</li>
          <li>Inspection rows, VIN and plate sightings, shipper text, citation text.</li>
          <li>Authority history, the newest 40 served dates.</li>
          <li>Other DOTs on the same phone, email, or address.</li>
          <li>An inactive registration when the exact DOT or MC is missing from the active file.</li>
        </ul>
      </div>
    </section>

    <section id="sources" class="status-block">
      <header>
        <h2>The {{ sourceCount }} federal inputs</h2>
        <p>The link is the dataset page, not a file download. A <code>rowsUpdatedAt</code> change means the publisher replaced the file. It is not a list of edited rows. The hash under each card is the local SODA file, not the retired <code>rows.csv</code> export.</p>
      </header>
      <p v-if="unknownSourceKeys.length" class="status-note">meta.json lists source keys this page does not describe yet: {{ unknownSourceKeys.join(', ') }}.</p>
      <p v-if="missingSourceKeys.length" class="status-note">The page lists source keys that are not in meta.json: {{ missingSourceKeys.join(', ') }}.</p>
      <div class="source-grid">
        <article v-for="source in inputs" :key="source.key">
          <div class="source-title">
            <h3>{{ source.name }}</h3>
            <code>{{ source.id }}</code>
          </div>
          <p>{{ source.use }}</p>
          <p class="mode-chip" :class="source.mode" :title="source.download">{{ source.mode === 'changes' ? 'Merged by change date' : 'Whole file' }}</p>
          <dl>
            <div v-if="metaStamp(source.key)">
              <dt>rowsUpdatedAt</dt>
              <dd>{{ metaStamp(source.key) }}</dd>
            </div>
            <div v-if="feedStamp(source.key) && feedStamp(source.key) !== metaStamp(source.key)">
              <dt>rowsUpdatedAt when the local file was saved</dt>
              <dd>{{ feedStamp(source.key) }}</dd>
            </div>
            <div v-if="!metaStamp(source.key) && !feedStamp(source.key)">
              <dt>rowsUpdatedAt</dt>
              <dd>Not in this manifest</dd>
            </div>
            <div v-if="inputFile(source.key)?.csv_bytes">
              <dt>Local SODA file</dt>
              <dd>{{ fmtBytes(inputFile(source.key)?.csv_bytes) }}</dd>
            </div>
          </dl>
          <details v-if="inputFile(source.key)?.csv_sha256" class="receipt">
            <summary>SHA-256 of the local file</summary>
            <p class="source-hash">
              <code>{{ inputFile(source.key)?.csv_sha256 }}</code>
              <button type="button" :title="copiedKey === source.key ? 'Copied' : 'Copy local file hash'" @click.stop="copyText(String(inputFile(source.key)?.csv_sha256), source.key)">
                <Check v-if="copiedKey === source.key" class="w-3.5 h-3.5" />
                <Copy v-else class="w-3.5 h-3.5" />
              </button>
            </p>
          </details>
          <a class="source-page" :href="catalogUrl(source.id)" target="_blank" rel="noopener noreferrer">Catalog {{ source.id }} <ExternalLink class="w-3 h-3" /></a>
        </article>
      </div>
      <p v-if="feed?.generated_at" class="status-note">change-feed-meta.json generated {{ fmtWhen(feed.generated_at) }}.</p>
    </section>

    <section v-if="meta?.sha256" id="files" class="status-block">
      <header>
        <h2>Files this snapshot publishes</h2>
        <p>Grouped by how the browser uses them. The row count is that file, not a national total. Download saves that one file to the downloads folder, which is a different place from the {{ DATASET_FILES.length }} files <NuxtLink to="/settings#browser-files">Settings</NuxtLink> can keep in this browser. This list covers files hashed in <code>meta.json</code>; other published files, such as stats pages, fuel JSON, and the VIN decode cache, are recorded in <a :href="siteUrl('data/publication-manifest.json')" download>publication-manifest.json</a>.</p>
        <p v-if="meta?.sha256 && !publication" class="status-note">publication-manifest.json is not in this generation, so download filenames are hidden.</p>
      </header>
      <div v-for="group in publishedGroups" :key="group.id" class="file-group">
        <h3>{{ group.title }}</h3>
        <p>{{ group.note }}</p>
        <div class="output-list">
          <article v-for="file in group.keys" :key="file">
            <div class="output-title">
              <div>
                <strong>{{ manifestFileName(file) }}</strong>
                <em v-if="OUTPUTS[file]">{{ OUTPUTS[file].label }}</em>
                <p v-if="OUTPUTS[file]">{{ OUTPUTS[file].desc }}</p>
              </div>
              <span class="file-size">
                {{ fmtBytes(meta.bytes?.[file]) }}
                <template v-if="meta.row_counts?.[file] != null"> · {{ meta.row_counts[file].toLocaleString() }} rows</template>
                <a v-if="manifestNames.has(file)" :href="siteUrl(`data/${manifestFileName(file)}`)" download title="Download this file"><Download class="w-3.5 h-3.5" /></a>
              </span>
            </div>
            <details v-if="meta.sha256[file]" class="receipt">
              <summary>SHA-256</summary>
              <p class="source-hash">
                <code>{{ meta.sha256[file] }}</code>
                <button type="button" :title="copiedKey === file ? 'Copied' : 'Copy hash'" @click.stop="copyText(String(meta.sha256?.[file]), file)">
                  <Check v-if="copiedKey === file" class="w-3.5 h-3.5" />
                  <Copy v-else class="w-3.5 h-3.5" />
                </button>
              </p>
            </details>
          </article>
        </div>
      </div>
    </section>

    <section class="status-block method">
      <header>
        <h2>What a number on a dossier is</h2>
      </header>
      <ul>
        <li><b>Profile.</b> Census identity and contact fields, selected authority and insurance columns, the MCS-150 date, and the out-of-service order. An open order is a row with no rescind date on this snapshot. A past rescind is a different field.</li>
        <li><b>Shipper names.</b> Text on inspection rows in this snapshot. The count is those rows. It is not a current customer and not a bill of lading.</li>
        <li><b>Broker filing.</b> The BMC-84/85 row: surety or trust, policy number, effective date. The page shows the filing.</li>
        <li><b>Safety.</b> Inspection, violation, out-of-service, and crash counts inside a 731-day window.</li>
      </ul>
      <p class="status-limit">A matching officer, address, or phone is a contact match on the census filing.</p>
      <p class="status-links">
        <NuxtLink to="/sources">Sources</NuxtLink>
        <NuxtLink to="/">Carrier search</NuxtLink>
      </p>
    </section>
  </div>
</template>

<style scoped>
.status-page { max-width: 1080px; margin: 0 auto; padding: 18px 16px 40px; display: flex; flex-direction: column; gap: 16px; color: var(--omc-ink); }
.kicker { margin: 0 0 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--omc-mark); }
.kicker.on-light { color: #087365; }
.hero { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(240px, 0.8fr); gap: 22px; padding: 26px 26px 22px; border-radius: 22px; background: radial-gradient(1200px 280px at 0% 0%, #1a4c4a 0%, var(--omc-sidebar) 46%, #0c242c 100%); color: #f4f7f8; box-shadow: 0 18px 40px rgba(16, 44, 54, 0.18); }
.hero h1 { margin: 0; max-width: 16ch; font-size: clamp(30px, 4vw, 42px); line-height: 0.98; letter-spacing: -0.045em; }
.hero-copy p { margin: 12px 0 0; max-width: 58ch; font-size: 14.5px; line-height: 1.5; color: #d5e2e8; }
.hero-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.btn-go, .btn-quiet { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 999px; font-size: 13px; font-weight: 700; text-decoration: none; cursor: pointer; }
.btn-go { background: var(--omc-accent); color: var(--omc-surface); border: 0; }
.btn-go:hover { background: #007a32; }
.btn-quiet { background: transparent; color: #f4f7f8; border: 1px solid rgba(255, 255, 255, 0.28); }
.btn-quiet:hover { background: rgba(255, 255, 255, 0.08); }
.btn-quiet:disabled { opacity: 0.6; cursor: wait; }
.hero-facts { display: flex; flex-direction: column; justify-content: center; gap: 12px; margin: 0; padding: 4px 0 4px 18px; border-left: 1px solid rgba(242, 183, 1, 0.45); }
.hero-facts div { min-width: 0; }
.hero-facts dt, .hero-facts small { display: block; font-size: 11px; color: #b7c9d1; }
.hero-facts small { margin-top: 2px; line-height: 1.35; }
.hero-facts dd { display: flex; align-items: center; gap: 6px; margin: 2px 0 0; font-size: 22px; font-weight: 720; letter-spacing: -0.04em; font-variant-numeric: tabular-nums; }
.hero-facts svg { color: #3dce73; }
.cut { display: flex; flex-direction: column; gap: 14px; padding: 18px 18px 16px; border-radius: 18px; background: var(--omc-surface); border: 1px solid var(--omc-line); }
.cut h2, .status-block h2, .qc h2 { margin: 0; font-size: 22px; letter-spacing: -0.03em; line-height: 1.15; }
.cut-copy p, .cut-note, .status-block header p, .status-note, .status-limit, .qc p { margin: 8px 0 0; font-size: 13.5px; line-height: 1.5; color: var(--omc-muted); }
.cut-meter { display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 14px; background: #f4f8f6; }
.cut-meter strong { display: block; font-size: 28px; letter-spacing: -0.04em; font-variant-numeric: tabular-nums; }
.cut-meter span, .cut-wait { font-size: 12px; color: var(--omc-muted); }
.cut-meter b { font-size: 34px; letter-spacing: -0.05em; color: #087365; font-variant-numeric: tabular-nums; }
.cut-meter div:last-child { text-align: right; }
.cut-note a, .status-block header p a, .status-links a, .feature-grid a, .source-page { color: #087365; font-weight: 700; text-decoration: none; }
.cut-note a:hover, .status-links a:hover, .feature-grid a:hover, .source-page:hover { text-decoration: underline; }
.status-wait, .status-error { margin: 0; padding: 12px 14px; border-radius: 12px; font-size: 13px; }
.status-wait { display: flex; align-items: center; gap: 8px; background: var(--omc-surface); border: 1px solid var(--omc-line); color: var(--omc-muted); }
.status-error { background: #fff1f3; border: 1px solid #f0c2c8; color: #8d2434; }
.status-block { background: var(--omc-surface); border: 1px solid var(--omc-line); border-radius: 18px; padding: 18px; }
.feature-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
.feature-grid article { display: flex; flex-direction: column; gap: 4px; min-height: 148px; padding: 12px 12px 10px; border-radius: 14px; background: #f7faf8; border: 1px solid #e3eeea; }
.feature-icon { width: 16px; height: 16px; color: #087365; }
.feature-grid h3 { margin: 2px 0 0; font-size: 14.5px; letter-spacing: -0.02em; }
.feature-grid p { margin: 0; flex: 1; font-size: 12.5px; line-height: 1.4; color: #3d5562; }
.feature-grid a { display: inline-flex; align-items: center; gap: 4px; margin-top: 6px; font-size: 12px; }
.qc { display: grid; grid-template-columns: 1.3fr 0.9fr; gap: 18px; padding: 18px; border-radius: 18px; background: var(--omc-surface); border: 1px solid var(--omc-line); }
.qc ul, .method ul { margin: 10px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; font-size: 13px; line-height: 1.45; }
.qc-extra { padding: 14px; border-radius: 14px; background: var(--omc-sidebar); color: #f4f7f8; }
.qc-extra h3 { margin: 0 0 8px; font-size: 15px; letter-spacing: -0.02em; }
.qc-extra ul { margin: 0; }
.qc-extra li { color: #d5e2e8; }
.source-grid, .output-list { display: grid; gap: 8px; margin-top: 12px; }
.source-grid { grid-template-columns: 1fr 1fr; }
.source-grid article, .output-list article { border: 1px solid #e4ecef; border-radius: 12px; padding: 12px; background: #f8fbfb; }
.source-title, .output-title { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.source-title h3, .output-title strong, .file-group h3 { margin: 0; font-size: 14px; }
.source-title code { flex-shrink: 0; font-size: 11px; font-weight: 700; color: var(--omc-accent-ink); background: #e7f6f2; border-radius: 999px; padding: 2px 7px; }
.source-grid p, .output-title p, .file-group > p { margin: 4px 0 0; font-size: 12.5px; line-height: 1.4; color: #3d5562; }
.mode-chip { display: inline-flex; margin-top: 8px; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; }
.mode-chip.whole { color: #0b5f55; background: #e7f6f2; }
.mode-chip.changes { color: var(--omc-warn); background: #fff4d6; }
.source-grid dl { display: flex; flex-wrap: wrap; gap: 8px 14px; margin: 8px 0 0; }
.source-grid dt { font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.source-grid dd { margin: 1px 0 0; font-size: 12px; font-variant-numeric: tabular-nums; font-weight: 650; }
.receipt { margin-top: 8px; }
.receipt summary { display: inline-flex; align-items: center; min-height: 24px; cursor: pointer; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.source-hash { display: flex; align-items: center; gap: 6px; margin: 6px 0 0; }
.source-hash code { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 11px; color: #243b46; }
.source-hash button, .file-size a { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: var(--omc-surface); color: var(--omc-muted); cursor: pointer; }
.source-page { display: inline-flex; align-items: center; gap: 4px; margin-top: 8px; min-height: 24px; padding-block: 4px; font-size: 12px; }
.file-group { margin-top: 16px; }
.file-group h3 { font-size: 15px; letter-spacing: -0.02em; }
.output-title em { display: inline-block; margin-left: 6px; font-style: normal; font-size: 11px; font-weight: 700; color: var(--omc-accent-ink); }
.file-size { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--omc-muted); }
.status-links { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; margin: 14px 0 0; font-size: 13px; font-weight: 700; }
.status-links a { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; }
code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.92em; }
.hero code, .cut code, .qc code, .status-block header code { white-space: nowrap; }
@media (max-width: 860px) {
  .hero, .qc, .cut-meter, .feature-grid, .source-grid { grid-template-columns: 1fr; }
  .hero-facts { padding: 12px 0 0; border-left: 0; border-top: 1px solid rgba(242, 183, 1, 0.45); }
  .cut-meter div:last-child { text-align: left; }
  .hero h1 { max-width: none; }
  .output-title { flex-direction: column; }
}
</style>
