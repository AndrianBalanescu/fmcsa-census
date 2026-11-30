<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { classifyDataset, datasetStatusLabel, type DatasetMeta } from '~/composables/useDatasetSync'
import {
  Activity,
  Database,
  CheckCircle,
  ExternalLink,
  ArrowLeft,
  RefreshCw,
  FileText,
  Copy,
  Check,
  Download,
  AlertTriangle,
  Layers,
  Terminal,
  Server
} from 'lucide-vue-next'
import FuelBenchmarkCard from '~/components/FuelBenchmarkCard.vue'

interface ExtendedDatasetMeta extends DatasetMeta {
  email_coverage?: {
    total_carriers?: number
    publishing_email?: number
    no_email?: number
    unique_addresses?: number
  }
}

interface UpstreamSourceDef {
  key: string
  id: string
  name: string
  description: string
  csvUrl: string
  jsonMetaUrl: string
  portalUrl: string
  dataCategory: string
  apiResource: string
}

const UPSTREAM_SOURCES: UpstreamSourceDef[] = [
  {
    key: 'census',
    id: 'az4n-8mr2',
    name: 'Carrier Census Register',
    description: 'Master federal registry: USDOT, legal names, DBA, physical & mailing addresses, contact emails/phones, fleet size & power units.',
    csvUrl: 'https://data.transportation.gov/api/views/az4n-8mr2/rows.csv?accessType=DOWNLOAD',
    jsonMetaUrl: 'https://data.transportation.gov/api/views/az4n-8mr2.json',
    portalUrl: 'https://data.transportation.gov/d/az4n-8mr2',
    dataCategory: 'Core Identity & Contact',
    apiResource: '/resource/az4n-8mr2.json'
  },
  {
    key: 'carrier_awh',
    id: '6eyk-hxee',
    name: 'Authority & Insurance (AWH)',
    description: 'Federal operating authority (Common, Contract, Broker) & required active insurance filings (BIPD, Cargo, Surety Bond / Trust).',
    csvUrl: 'https://data.transportation.gov/api/views/6eyk-hxee/rows.csv?accessType=DOWNLOAD',
    jsonMetaUrl: 'https://data.transportation.gov/api/views/6eyk-hxee.json',
    portalUrl: 'https://data.transportation.gov/d/6eyk-hxee',
    dataCategory: 'Operating Authority & Filings',
    apiResource: '/resource/6eyk-hxee.json'
  },
  {
    key: 'inspections',
    id: 'fx4q-ay7w',
    name: 'Safety Inspections',
    description: ' roadside safety inspection events (Levels 1–6), driver/vehicle Out-Of-Service orders, and specific violation records.',
    csvUrl: 'https://data.transportation.gov/api/views/fx4q-ay7w/rows.csv?accessType=DOWNLOAD',
    jsonMetaUrl: 'https://data.transportation.gov/api/views/fx4q-ay7w.json',
    portalUrl: 'https://data.transportation.gov/d/fx4q-ay7w',
    dataCategory: 'Safety Enforcement',
    apiResource: '/resource/fx4q-ay7w.json'
  },
  {
    key: 'crashes',
    id: 'aayw-vxb3',
    name: 'Reported Commercial Crashes',
    description: 'Commercial motor vehicle crash reports filed by state police: fatalities, injuries, and tow-aways.',
    csvUrl: 'https://data.transportation.gov/api/views/aayw-vxb3/rows.csv?accessType=DOWNLOAD',
    jsonMetaUrl: 'https://data.transportation.gov/api/views/aayw-vxb3.json',
    portalUrl: 'https://data.transportation.gov/d/aayw-vxb3',
    dataCategory: 'Crash History',
    apiResource: '/resource/aayw-vxb3.json'
  },
  {
    key: 'oos_orders',
    id: 'p2mt-9ige',
    name: 'Out-of-Service Orders',
    description: 'Federal out-of-service orders. STATUS reflects registration status; active/rescind state derives from rescind dates.',
    csvUrl: 'https://data.transportation.gov/api/views/p2mt-9ige/rows.csv?accessType=DOWNLOAD',
    jsonMetaUrl: 'https://data.transportation.gov/api/views/p2mt-9ige.json',
    portalUrl: 'https://data.transportation.gov/d/p2mt-9ige',
    dataCategory: 'Federal Sanctions',
    apiResource: '/resource/p2mt-9ige.json'
  },
  {
    key: 'revocations',
    id: 'wb4f-neki',
    name: 'Authority Suspensions (Motus)',
    description: 'Operating-authority suspension notices and involuntary/voluntary revocation proceedings joined by USDOT.',
    csvUrl: 'https://data.transportation.gov/api/views/wb4f-neki/rows.csv?accessType=DOWNLOAD',
    jsonMetaUrl: 'https://data.transportation.gov/api/views/wb4f-neki.json',
    portalUrl: 'https://data.transportation.gov/d/wb4f-neki',
    dataCategory: 'Authority Lifecycle',
    apiResource: '/resource/wb4f-neki.json'
  }
]

const meta = ref<ExtendedDatasetMeta | null>(null)
const upstreamUpdated = ref<Record<string, number>>({})
const freshnessLabel = computed(() => datasetStatusLabel(meta.value ? classifyDataset(meta.value) : 'unknown'))
const loading = ref(true)
const error = ref<string | null>(null)
const copiedKey = ref<string | null>(null)

const PARQUET_DESCRIPTIONS: Record<string, { label: string; desc: string }> = {
  carriers_details: {
    label: 'Master Federal Carrier Profiles',
    desc: '53-column core registry: census, legal names, DBA, contacts, physical addresses, fleet size, operating authorities, and suppression indicators.'
  },
  safety: {
    label: '24-Month Rolling Safety & Crash Metrics',
    desc: 'Roadside inspections (total, driver, vehicle, hazmat), violations, fatal/injury/tow crashes, and OOS rates.'
  },
  changes: {
    label: '30-Day Observed Change Ledger',
    desc: 'Granular delta events tracking additions, revocations, insurance changes, and status shifts across federal snapshots.'
  },
  inspections_history: {
    label: '8.28M MCMIS Roadside Inspection History',
    desc: 'Historical inspection events with Level 1-6 types, scale vs roadside facilities, durations, gross weights, and violation counts.'
  },
  carrier_shippers: {
    label: '2.85M Carrier-to-Shipper BOL Ledger',
    desc: 'Empirical freight connections extracted from physical bills of lading logged by state enforcement officers at weigh stations.'
  },
  broker_bonds: {
    label: 'Active Broker $75,000 BMC-84/BMC-85 Bonds & Trusts',
    desc: 'Full federal financial security registry: guarantor surety company, policy/bond number, and effective filing dates for freight claim recovery.'
  }
}
const PARQUET_KEYS = new Set(Object.keys(PARQUET_DESCRIPTIONS).concat(['carrier_snapshot']))
function manifestFileName(key: string): string {
  return PARQUET_KEYS.has(key) ? `${key}.parquet` : `${key}.json`
}

function fmtEpochUtc(epoch: number | undefined): string {
  if (!epoch) return 'Synchronized with snapshot'
  return new Date(epoch * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

async function copyText(text: string, key: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 2000)
  } catch (e) {
    console.error('Failed to copy', e)
  }
}

async function fetchStatus() {
  loading.value = true
  error.value = null
  try {
    const [metaRes, changeFeedRes] = await Promise.all([
      fetch(siteUrl('data/meta.json'), { cache: 'no-store' }),
      fetch(siteUrl('data/change-feed-meta.json'), { cache: 'no-store' }).catch(() => null)
    ])
    
    if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status}`)
    meta.value = await metaRes.json()

    if (changeFeedRes && changeFeedRes.ok) {
      const feedMeta = await changeFeedRes.json()
      if (feedMeta.sources) {
        upstreamUpdated.value = feedMeta.sources
      }
    }
  } catch (err: any) {
    error.value = err?.message || 'Could not load dataset manifest'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  fetchStatus()
})

useHead({
  title: 'Dataset Status & Integrity — TransparentDOT',
  meta: [{ name: 'description', content: 'Dataset version, upstream federal Socrata CSV/JSON links, SHA-256 checksums, and record counts for TransparentDOT.' }]
})
</script>

<template>
  <div class="bg-slate-50 text-slate-800 font-sans p-3 sm:p-6 max-w-5xl mx-auto space-y-6">
    <header class="flex items-center justify-between border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3">
        <a :href="siteUrl('')" aria-label="Back to carrier workspace" title="Back to carrier workspace" class="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 transition">
          <ArrowLeft class="w-4 h-4" />
        </a>
        <div>
          <h1 class="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Activity class="w-5 h-5 text-emerald-600" /> System &amp; Data Status
          </h1>
          <p class="text-xs text-slate-500">Live cryptographic verification of public FMCSA datasets, Socrata APIs, and parquet artifacts</p>
        </div>
      </div>
      <button
        @click="fetchStatus()"
        :disabled="loading"
        class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition shadow-2xs"
      >
        <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" /> Refresh
      </button>
    </header>

    <div v-if="loading && !meta" class="p-16 text-center text-slate-400 font-mono text-xs flex flex-col items-center gap-2">
      <RefreshCw class="w-5 h-5 animate-spin text-emerald-600" />
      <span>Loading official dataset manifest &amp; upstream endpoints...</span>
    </div>

    <div v-else-if="error" class="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
      {{ error }}
    </div>

    <div v-else class="space-y-6">
      <FuelBenchmarkCard />

      <!-- Operational Summary Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Dataset Version</div>
          <div class="text-lg font-bold text-slate-900 flex items-center gap-1.5 font-mono">
            <CheckCircle class="w-4 h-4 text-emerald-600 shrink-0" /> {{ meta?.dataset_version || 'Unknown' }}
          </div>
          <div class="text-[10px] text-slate-500 mt-1">Generated: {{ meta?.generated_at?.slice(0, 16).replace('T', ' ') }} UTC</div>
        </div>

        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Active Carriers</div>
          <div class="text-lg font-bold text-slate-900 font-mono">
            {{ meta?.row_counts?.carriers_details?.toLocaleString() || '—' }}
          </div>
          <div class="text-[10px] text-slate-500 mt-1">Full federal census baseline</div>
        </div>

        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Direct Correspondence</div>
          <div class="text-lg font-bold text-slate-900 font-mono">
            {{ meta?.email_coverage?.publishing_email?.toLocaleString() || '—' }}
          </div>
          <div class="text-[10px] text-slate-500 mt-1">Carriers with official email on file</div>
        </div>

        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Pipeline Freshness</div>
          <div class="text-lg font-bold text-slate-800 flex items-center gap-1.5">
            <Activity class="w-4 h-4 text-emerald-600 shrink-0" /> {{ freshnessLabel }}
          </div>
          <div class="text-[10px] text-slate-500 mt-1">Hourly refresh cadence (weekdays)</div>
        </div>
      </div>

      <!-- UPSTREAM GOVERNMENT SOURCES WITH DIRECT CSV/JSON RECEIPT LINKS -->
      <div class="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        <div class="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 class="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Server class="w-4 h-4 text-emerald-600" /> Upstream Government Datasets &amp; Direct Socrata Links
            </h2>
            <p class="text-slate-500 text-xs mt-0.5">
              FMCSA open data endpoints hosted on <code>data.transportation.gov</code>. Verify raw source files directly against government servers.
            </p>
          </div>
          <a
            href="https://github.com/AndrianBalanescu/fmcsa-census/actions/workflows/ingest.yml"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-medium transition self-start sm:self-auto"
          >
            <ExternalLink class="w-3.5 h-3.5" /> Ingest Pipeline Runs
          </a>
        </div>

        <div class="divide-y divide-slate-100">
          <div v-for="source in UPSTREAM_SOURCES" :key="source.id" class="p-4 hover:bg-slate-50/75 transition space-y-2">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-bold text-slate-900 text-xs sm:text-sm">{{ source.name }}</span>
                <span class="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px] font-mono text-slate-700 font-semibold">
                  {{ source.id }}
                </span>
                <span class="px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded text-[10px] font-medium">
                  {{ source.dataCategory }}
                </span>
              </div>
              <div class="text-[11px] font-mono text-slate-500">
                <span class="text-slate-400">Upstream timestamp:</span>
                <span class="font-semibold text-slate-700 ml-1">
                  {{ fmtEpochUtc(upstreamUpdated[source.key]) }}
                </span>
              </div>
            </div>

            <p class="text-xs text-slate-600 leading-relaxed">
              {{ source.description }}
            </p>

            <!-- Direct Verification Links -->
            <div class="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Direct Receipts:</span>
              <a
                :href="source.csvUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 font-mono text-[11px] transition"
                title="Download full raw CSV directly from data.transportation.gov"
              >
                <Download class="w-3 h-3 text-emerald-600" /> Official Raw CSV
              </a>
              <a
                :href="source.jsonMetaUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-slate-700 hover:text-blue-800 font-mono text-[11px] transition"
                title="Inspect Socrata JSON metadata containing rowsUpdatedAt and schema columns"
              >
                <FileText class="w-3 h-3 text-blue-600" /> Socrata JSON Metadata
              </a>
              <a
                :href="source.portalUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-100 text-slate-600 text-[11px] transition"
                title="Open official catalog landing page on data.transportation.gov"
              >
                <ExternalLink class="w-3 h-3 text-slate-400" /> Web Portal
              </a>
            </div>
          </div>
        </div>
      </div>

      <!-- Verified Artifacts & SHA-256 Checksums -->
      <div class="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        <div class="p-4 border-b border-slate-200 font-bold text-xs text-slate-800 flex items-center justify-between">
          <span class="flex items-center gap-2"><Database class="w-4 h-4 text-emerald-600" /> Public Parquet Partitions &amp; Content Hashes</span>
          <span class="text-[11px] text-slate-500 font-normal">HTTP Range addressable · Byte-level verifiable</span>
        </div>
        <div class="divide-y divide-slate-100 text-xs">
          <div v-for="(hash, file) in meta?.sha256" :key="file" class="p-3.5 space-y-2">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <div>
                <div class="flex items-center gap-2">
                  <span class="font-bold text-slate-900 font-mono text-sm">{{ manifestFileName(String(file)) }}</span>
                  <span v-if="PARQUET_DESCRIPTIONS[String(file)]" class="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded">
                    {{ PARQUET_DESCRIPTIONS[String(file)].label }}
                  </span>
                  <a
                    :href="siteUrl(`data/${manifestFileName(String(file))}`)"
                    download
                    class="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 text-[11px] transition cursor-pointer"
                  >
                    <Download class="w-3 h-3" /> Download
                  </a>
                </div>
                <p v-if="PARQUET_DESCRIPTIONS[String(file)]" class="text-[11px] text-slate-500 mt-0.5">
                  {{ PARQUET_DESCRIPTIONS[String(file)].desc }}
                </p>
              </div>
              <span class="text-slate-500 font-mono text-[11px] shrink-0">
                {{ meta?.bytes?.[file] ? (meta.bytes[file] / 1e6).toFixed(2) + ' MB' : '' }}
                · {{ meta?.row_counts?.[file]?.toLocaleString() || 0 }} rows
              </span>
            </div>
            <div class="flex items-center justify-between bg-slate-50 p-2 rounded-lg border border-slate-100 font-mono text-[11px] text-slate-600 gap-2">
              <span class="break-all select-all">SHA-256: {{ hash }}</span>
              <button
                @click="copyText(String(hash), String(file))"
                class="shrink-0 p-1 rounded hover:bg-slate-200 text-slate-500 transition"
                :title="copiedKey === file ? 'Copied' : 'Copy Checksum'"
              >
                <Check v-if="copiedKey === file" class="w-3.5 h-3.5 text-emerald-600" />
                <Copy v-else class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Data Integrity Guarantees & Verification Guide -->
      <div class="bg-white rounded-xl border border-slate-200 p-4 space-y-2 text-xs shadow-2xs">
        <h3 class="font-bold text-slate-900 flex items-center gap-2 text-sm">
          <Terminal class="w-4 h-4 text-blue-600" /> Machine Verification &amp; OpenAPI
        </h3>
        <p class="text-slate-600 leading-relaxed">
          Our pipeline produces reproducible parquet files directly queryable inside your browser using DuckDB-WASM with HTTP range requests. No backend database or proprietary black-box scoring sits between your device and federal data.
        </p>
        <div class="pt-1 flex gap-3">
          <NuxtLink to="/api-docs" class="text-blue-700 hover:underline font-medium inline-flex items-center gap-1">
            OpenAPI Specification <ExternalLink class="w-3 h-3" />
          </NuxtLink>
          <NuxtLink to="/sources" class="text-slate-600 hover:underline inline-flex items-center gap-1">
            Data Pipeline Specs
          </NuxtLink>
        </div>
      </div>
    </div>
  </div>
</template>
