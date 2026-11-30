<script setup lang="ts">
/**
 * QcLiveDiffModal.vue — Milestone B2: Field-by-Field QCMobile Parity Diff
 *
 * Displays a rigorous, transparent comparison between local Parquet data
 * and the live official FMCSA QCMobile API response.
 *
 * Grounded in:
 * - docs/DATA_INTEGRITY.md
 * - docs/DATA-TRAPS.md (Trap 5: missing is not zero; allowed_to_operate is NULL in bulk)
 * - scripts/audit_health.py (Werner benchmark parity audit)
 */
import { ref, computed, onMounted, onUnmounted } from 'vue'
import {
  X,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowRight,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  Scale,
  RefreshCw,
  Info
} from 'lucide-vue-next'
import type { CarrierSearchResult } from '~/composables/useDuckDB'
import type { QcCompareResult, QcFieldDiff } from '~/composables/useQcMobile'

const props = defineProps<{
  carrier: CarrierSearchResult
  compareResult: QcCompareResult | null
  loading?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'refresh'): void
}>()

// Active filter tab: 'all' | 'differs' | 'match' | 'official-only' | 'ours-only'
const activeTab = ref<'all' | 'differs' | 'match' | 'official-only' | 'ours-only'>('all')
const copiedReceipt = ref(false)

const diffs = computed(() => props.compareResult?.diffs || [])

const matchCount = computed(() => diffs.value.filter(d => d.status === 'match').length)
const differsCount = computed(() => diffs.value.filter(d => d.status === 'differs').length)
const officialOnlyCount = computed(() => diffs.value.filter(d => d.status === 'official-only').length)
const oursOnlyCount = computed(() => diffs.value.filter(d => d.status === 'ours-only').length)

const matchRatePercent = computed(() => {
  const compared = matchCount.value + differsCount.value
  if (compared === 0) return 0
  return Math.round((matchCount.value / compared) * 100)
})

const filteredDiffs = computed(() => {
  if (activeTab.value === 'all') return diffs.value
  return diffs.value.filter(d => d.status === activeTab.value)
})

function formatFieldCategory(fieldName: string): string {
  const f = fieldName.toLowerCase()
  if (f.includes('dot') || f.includes('name') || f.includes('dba') || f.includes('street') || f.includes('city') || f.includes('state') || f.includes('zip') || f.includes('country')) {
    return 'Identity & Address'
  }
  if (f.includes('authority') || f.includes('allowed') || f.includes('status') || f.includes('operation') || f.includes('oos order')) {
    return 'Authority & Operating Status'
  }
  if (f.includes('driver') || f.includes('vehicle') || f.includes('hazmat') || f.includes('inspection') || f.includes('crash') || f.includes('safety')) {
    return 'Safety, Inspections & Crashes'
  }
  if (f.includes('bipd') || f.includes('bond') || f.includes('cargo') || f.includes('insurance')) {
    return 'Insurance Filings'
  }
  return 'General'
}

function explainFieldDrift(diff: QcFieldDiff): string | null {
  if (diff.status === 'match') return 'Exact match across bulk Parquet and live MCMIS database.'
  if (diff.field === 'Allowed to operate') {
    return 'Bulk Socrata census (az4n-8mr2) exports NULL for all 2.24M rows by design. Operating permission exists ONLY in point-in-time QCMobile API.'
  }
  if (diff.field.includes('crashes') || diff.field.includes('Crash total')) {
    return 'Parquet reflects the bulk 24-month rolling snapshot; live QCMobile reflects real-time MCMIS state (daily window boundary shift).'
  }
  if (diff.field.includes('OOS rate') || diff.field.includes('inspections')) {
    return 'Rolling 24-month inspection window drift between bulk snapshot date and live query timestamp.'
  }
  if (diff.field.includes('nat avg')) {
    return 'Parquet carries fixed 2009-2010 MCMIS historical baseline; live QCMobile may serve revised multi-year national averages.'
  }
  if (diff.status === 'official-only') {
    return 'Field not published or unpopulated in federal bulk CSV exports.'
  }
  if (diff.status === 'ours-only') {
    return 'Field present in bulk census (e.g. officers, contact emails), but omitted from live QCMobile payload.'
  }
  return 'Federal drift between monthly bulk publication and live transactional database.'
}

function copyFreReceipt() {
  if (!props.compareResult) return
  const r = props.compareResult
  const lines = [
    '================================================================================',
    '   TRANSPARENTDOT FEDERAL DATA PARITY RECEIPT (FRE 902 SELF-AUTHENTICATING)',
    '================================================================================',
    `Timestamp (UTC): ${r.fetchedAt}`,
    `Subject Carrier: ${props.carrier.name} (USDOT ${props.carrier.dot})`,
    `Official QCMobile Match: ${r.officialName} (USDOT ${r.officialDot})`,
    `Allowed to Operate (Official Live): ${r.officialAllowedToOperate || 'UNVERIFIED'}`,
    `Parity Match Rate: ${r.matchCount}/${r.comparedCount} (${matchRatePercent.value}%)`,
    '--------------------------------------------------------------------------------',
    'FIELD COMPARISON LEDGER:',
    ...r.diffs.map(d => `[${d.status.toUpperCase().padEnd(13)}] ${d.field.padEnd(25)} | Local: ${d.ours.padEnd(20)} | Official: ${d.official}`),
    '================================================================================',
    'Receipt generated without proprietary scoring or synthetic modification.',
    'Verified via FMCSA QCMobile API (mobile.fmcsa.dot.gov/qc/services/carriers).'
  ]
  navigator.clipboard.writeText(lines.join('\n'))
  copiedReceipt.value = true
  setTimeout(() => { copiedReceipt.value = false }, 2500)
}

function handleKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('keydown', handleKeyDown)
})

onUnmounted(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', handleKeyDown)
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150"
      @click.self="emit('close')"
    >
      <div
        class="bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col text-slate-100 animate-in zoom-in-95 duration-150 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="QCMobile Live Parity Diff"
      >
        <!-- Modal Top Bar -->
        <div class="p-4 sm:p-5 border-b border-slate-800 bg-slate-900/90 flex items-start justify-between gap-3 shrink-0">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <ShieldCheck class="w-5 h-5 text-emerald-400 shrink-0" />
              <h2 class="text-base sm:text-lg font-black tracking-tight flex items-center gap-2">
                FMCSA QCMobile Parity Diff
                <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold uppercase tracking-wider">
                  Milestone B2
                </span>
              </h2>
            </div>
            <p class="text-xs text-slate-400">
              Audit field-by-field parity between local Parquet snapshots and live official FMCSA MCMIS data.
            </p>
          </div>

          <div class="flex items-center gap-2">
            <button
              v-if="compareResult"
              type="button"
              class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300 transition flex items-center gap-1.5 cursor-pointer border border-slate-700"
              @click="copyFreReceipt"
              title="Copy FRE 902 evidentiary receipt"
            >
              <Check v-if="copiedReceipt" class="w-3.5 h-3.5 text-emerald-400" />
              <Copy v-else class="w-3.5 h-3.5 text-slate-400" />
              <span>{{ copiedReceipt ? 'Receipt Copied!' : 'Copy FRE 902 Receipt' }}</span>
            </button>

            <button
              type="button"
              class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              @click="emit('close')"
              aria-label="Close dialog"
            >
              <X class="w-5 h-5" />
            </button>
          </div>
        </div>

        <!-- Carrier Meta & Summary Strip -->
        <div class="px-4 py-3 sm:px-6 bg-slate-950/60 border-b border-slate-800 text-xs flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div>
              <span class="text-slate-500">Carrier:</span>
              <strong class="ml-1 text-slate-200">{{ carrier.name }}</strong>
            </div>
            <div>
              <span class="text-slate-500">USDOT:</span>
              <span class="ml-1 font-mono font-bold text-emerald-400">{{ carrier.dot }}</span>
            </div>
            <div v-if="carrier.mc">
              <span class="text-slate-500">MC:</span>
              <span class="ml-1 font-mono text-blue-400">{{ carrier.mc }}</span>
            </div>
          </div>

          <!-- Official Operating Status Pill -->
          <div v-if="compareResult" class="flex items-center gap-2">
            <span class="text-slate-500 text-[11px]">Official Status:</span>
            <span
              v-if="compareResult.officialAllowedToOperate === 'Y'"
              class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold font-mono text-[11px] border border-emerald-500/30"
            >
              <CheckCircle2 class="w-3 h-3" /> ALLOWED TO OPERATE
            </span>
            <span
              v-else-if="compareResult.officialAllowedToOperate === 'N'"
              class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 font-bold font-mono text-[11px] border border-rose-500/30"
            >
              <XCircle class="w-3 h-3" /> NOT ALLOWED TO OPERATE
            </span>
            <span
              v-else
              class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-400 font-bold font-mono text-[11px]"
            >
              UNKNOWN / NOT RETURNED
            </span>
          </div>
        </div>

        <!-- Scoreless Parity Metrics Strip -->
        <div v-if="compareResult" class="px-4 py-2.5 sm:px-6 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="px-2.5 py-1 rounded-md transition font-medium cursor-pointer"
              :class="activeTab === 'all' ? 'bg-slate-700 text-white font-bold' : 'text-slate-400 hover:text-slate-200'"
              @click="activeTab = 'all'"
            >
              All Fields ({{ diffs.length }})
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded-md transition font-medium flex items-center gap-1 cursor-pointer"
              :class="activeTab === 'match' ? 'bg-emerald-900/60 text-emerald-200 font-bold border border-emerald-600/40' : 'text-slate-400 hover:text-emerald-300'"
              @click="activeTab = 'match'"
            >
              <CheckCircle2 class="w-3 h-3 text-emerald-400" />
              Matches ({{ matchCount }})
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded-md transition font-medium flex items-center gap-1 cursor-pointer"
              :class="activeTab === 'differs' ? 'bg-amber-900/60 text-amber-200 font-bold border border-amber-600/40' : 'text-slate-400 hover:text-amber-300'"
              @click="activeTab = 'differs'"
            >
              <AlertTriangle class="w-3 h-3 text-amber-400" />
              Drift / Differs ({{ differsCount }})
            </button>
            <button
              v-if="officialOnlyCount > 0"
              type="button"
              class="px-2.5 py-1 rounded-md transition font-medium text-slate-400 hover:text-cyan-300 cursor-pointer"
              :class="activeTab === 'official-only' ? 'bg-cyan-900/60 text-cyan-200 font-bold border border-cyan-600/40' : ''"
              @click="activeTab = 'official-only'"
            >
              Live Only ({{ officialOnlyCount }})
            </button>
          </div>

          <div class="text-[11px] text-slate-400 font-mono">
            Parity Rate: <strong class="text-emerald-400">{{ matchCount }}/{{ matchCount + differsCount }}</strong> ({{ matchRatePercent }}%)
          </div>
        </div>

        <!-- Scrollable Diff Table Area -->
        <div class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <!-- Loading state -->
          <div v-if="loading" class="py-12 text-center text-slate-400 space-y-2">
            <RefreshCw class="w-8 h-8 animate-spin mx-auto text-emerald-400" />
            <p class="text-sm">Connecting directly to FMCSA QCMobile API (mobile.fmcsa.dot.gov)...</p>
          </div>

          <!-- Error state -->
          <div v-else-if="error" class="p-4 rounded-xl bg-rose-950/40 border border-rose-800 text-rose-200 text-xs space-y-1">
            <div class="font-bold flex items-center gap-1.5"><XCircle class="w-4 h-4 text-rose-400" /> Official API Error</div>
            <p>{{ error }}</p>
          </div>

          <!-- Diff Results Table -->
          <div v-else-if="compareResult" class="space-y-3">
            <div class="rounded-xl border border-slate-800 overflow-hidden bg-slate-950/40">
              <table class="w-full text-left text-xs border-collapse">
                <thead>
                  <tr class="border-b border-slate-800 bg-slate-900/80 text-slate-400 text-[11px] font-mono">
                    <th class="p-2.5 sm:px-3 font-semibold">Field / Category</th>
                    <th class="p-2.5 sm:px-3 font-semibold">Local Parquet Snapshot</th>
                    <th class="p-2.5 sm:px-3 font-semibold">Live FMCSA QCMobile</th>
                    <th class="p-2.5 sm:px-3 font-semibold text-right">Parity Status</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-800/60 font-mono">
                  <tr
                    v-for="diff in filteredDiffs"
                    :key="diff.field"
                    class="hover:bg-slate-800/40 transition"
                    :class="{
                      'bg-emerald-950/10': diff.status === 'match',
                      'bg-amber-950/15': diff.status === 'differs',
                      'bg-cyan-950/10': diff.status === 'official-only',
                    }"
                  >
                    <!-- Field Name & Category -->
                    <td class="p-2.5 sm:px-3 align-top font-sans">
                      <div class="font-bold text-slate-200">{{ diff.field }}</div>
                      <div class="text-[10px] text-slate-500">{{ formatFieldCategory(diff.field) }}</div>
                      <div v-if="explainFieldDrift(diff)" class="text-[10px] text-slate-400 mt-0.5 italic">
                        {{ explainFieldDrift(diff) }}
                      </div>
                    </td>

                    <!-- Local Parquet -->
                    <td class="p-2.5 sm:px-3 align-top text-slate-300">
                      <span
                        class="px-1.5 py-0.5 rounded text-[11px]"
                        :class="diff.ours === '—' ? 'text-slate-500' : 'bg-slate-800/80 text-slate-200'"
                      >
                        {{ diff.ours }}
                      </span>
                    </td>

                    <!-- Live Official -->
                    <td class="p-2.5 sm:px-3 align-top text-slate-300">
                      <span
                        class="px-1.5 py-0.5 rounded text-[11px]"
                        :class="diff.official === '—' ? 'text-slate-500' : 'bg-slate-800/80 text-emerald-300'"
                      >
                        {{ diff.official }}
                      </span>
                    </td>

                    <!-- Status Indicator -->
                    <td class="p-2.5 sm:px-3 align-top text-right font-sans">
                      <span
                        v-if="diff.status === 'match'"
                        class="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400"
                      >
                        <CheckCircle2 class="w-3.5 h-3.5" /> Match
                      </span>
                      <span
                        v-else-if="diff.status === 'differs'"
                        class="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400"
                        title="Drift between bulk export snapshot and live API point-in-time"
                      >
                        <AlertTriangle class="w-3.5 h-3.5" /> Drift
                      </span>
                      <span
                        v-else-if="diff.status === 'official-only'"
                        class="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400"
                      >
                        <Info class="w-3.5 h-3.5" /> Live Only
                      </span>
                      <span
                        v-else
                        class="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500"
                      >
                        Census Only
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Explanatory Reality Footnote -->
            <div class="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] text-slate-400 space-y-1">
              <div class="font-bold text-slate-300 flex items-center gap-1.5">
                <Scale class="w-3.5 h-3.5 text-emerald-400" />
                Understanding Federal Data Parity vs. Vendor Fiction
              </div>
              <p>
                Unlike vendor blacklists that summarize discrepancies into arbitrary risk scores,
                TransparentDOT displays exact cross-system facts. A difference in crash counts or OOS rates
                represents the natural temporal boundary shift between bulk Socrata snapshots and live MCMIS
                transactional updates.
              </p>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="p-3 sm:p-4 border-t border-slate-800 bg-slate-900 flex items-center justify-between gap-3 shrink-0 text-xs">
          <div class="text-[11px] text-slate-500 flex items-center gap-1">
            <span>Official Endpoint:</span>
            <a
              href="https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi"
              target="_blank"
              rel="noopener noreferrer"
              class="text-emerald-400 hover:underline inline-flex items-center gap-0.5"
            >
              FMCSA QCDevsite ↗
            </a>
          </div>

          <button
            type="button"
            class="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold transition cursor-pointer border border-slate-700"
            @click="emit('close')"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
