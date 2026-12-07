<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  AlertTriangle,
  ClipboardCheck,
  ShieldAlert,
  FileCheck,
  ShieldCheck,
  Truck,
  AlertOctagon,
  Activity,
  FileText,
  Calendar,
  Clock,
  Eye,
  Database,
  ArrowRight,
  Copy,
  Check,
  ExternalLink,
  Filter,
  Info
} from 'lucide-vue-next'
import type { CarrierChange } from '~/composables/useDuckDB'
import {
  getCategoryMeta,
  getDatasetMeta
} from '~/composables/useCarrierChanges'
import { formatInsurance } from '~/composables/useCarrierPresentation'
import {
  operationLabel,
  safetyRatingLabel,
  authorityLabel,
  flagLabel
} from '~/composables/useFieldLabels'
import CarrierIdentity from '~/components/CarrierIdentity.vue'
import EntityChip from '~/components/EntityChip.vue'

const props = withDefaults(defineProps<{
  change: CarrierChange
  compact?: boolean
  dense?: boolean
  showCarrierHeader?: boolean
  highlightQuery?: string
}>(), {
  compact: false,
  dense: false,
  showCarrierHeader: true,
  highlightQuery: ''
})

const emit = defineEmits<{
  (e: 'focus-carrier', carrier: { dot: number; name: string }): void
  (e: 'view-carrier', dot: number): void
}>()

const copiedId = ref(false)
const copyError = ref<string | null>(null)
const showDetails = ref(false)

const categoryMeta = computed(() => getCategoryMeta(props.change.category))
const datasetMeta = computed(() => getDatasetMeta(props.change.source_dataset))

const categoryIcon = computed(() => {
  switch (props.change.category) {
    case 'crash':
      return AlertTriangle
    case 'inspection':
      return ClipboardCheck
    case 'carrier_status':
      return ShieldAlert
    case 'authority':
      return FileCheck
    case 'insurance':
      return ShieldCheck
    case 'fleet':
      return Truck
    case 'safety_rating':
      return AlertOctagon
    case 'operations':
      return Activity
    case 'registration':
      return FileText
    default:
      return Info
  }
})

/**
 * Honest value decoder:
 * - BIPD filing and required amounts are formatted as currency amounts.
 * - Bond and Cargo filings are flags (Y/N/Not on filing).
 * - Preserves raw strings without inventing units or speculating on code definitions.
 */
function decodeValue(raw: string | null | undefined, changeType: string, category: string): { display: string; raw?: string } {
  if (raw === null || raw === undefined || raw === '') {
    return { display: 'Not reported' }
  }
  const str = String(raw).trim()

  // BIPD Insurance filing or required amount (bipd_on_file, bipd_required_amount) are amounts in thousands
  if (changeType.includes('bipd_on_file') || changeType.includes('bipd_required_amount')) {
    return { display: formatInsurance(str), raw: str }
  }

  // Bond & Cargo insurance filings are flags ('Y'/'N'/null)
  if (changeType.includes('bond_on_file') || changeType.includes('cargo_file')) {
    return { display: flagLabel(str), raw: str }
  }

  // Census status
  if (category === 'carrier_status') {
    if (str === 'A') return { display: 'Active', raw: str }
    if (str === 'I') return { display: 'Inactive', raw: str }
    if (str === 'P') return { display: 'Pending', raw: str }
    return { display: `Code ${str}`, raw: str }
  }

  // Authority status
  if (category === 'authority') {
    return { display: authorityLabel(str), raw: str }
  }

  // Safety rating
  if (category === 'safety_rating') {
    return { display: safetyRatingLabel(str), raw: str }
  }

  if (changeType === 'mcs150_date_changed' && /^\d{8}$/.test(str)) {
    const d = new Date(`${str.slice(0, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}T00:00:00Z`)
    if (!Number.isNaN(d.getTime())) {
      return {
        display: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
        raw: str
      }
    }
  }

  // Operations
  if (changeType === 'op_type_changed') {
    return { display: operationLabel(str), raw: str }
  }
  if (changeType === 'hazmat_indicator_changed' || changeType === 'general_freight_changed') {
    return { display: flagLabel(str), raw: str }
  }

  return { display: str }
}

const decodedOld = computed(() => decodeValue(props.change.old_value, props.change.change_type, props.change.category))
const decodedNew = computed(() => decodeValue(props.change.new_value, props.change.change_type, props.change.category))

const denseTip = computed(() => {
  const c = props.change
  return [
    c.description,
    `First observed: ${c.first_observed_at || 'not reported'}`,
    `Source updated: ${c.source_updated_at || 'not supplied'}`,
    `Event date: ${c.event_date || 'not reported'}`,
    datasetMeta.value.title,
    c.change_id
  ].join('\n')
})

const fleetDelta = computed<string | null>(() => {
  if (props.change.category !== 'fleet') return null
  const oldN = Number(props.change.old_value)
  const newN = Number(props.change.new_value)
  if (!Number.isFinite(oldN) || !Number.isFinite(newN)) return null
  const delta = newN - oldN
  if (delta === 0) return '0'
  return delta > 0 ? `+${delta}` : String(delta)
})

/**
 * Structured metrics parser for known pipeline.py producer grammar:
 * Crash new_value: "Fatalities: X; injuries: Y; tow-away: Z"
 * Inspection new_value: "Level X; violations Y"
 * Inspection description: "Level: X; driver OOS: Y; vehicle OOS: Z"
 */
interface ParsedMetric {
  label: string
  value: string
  isWarning?: boolean
}

const eventMetrics = computed<ParsedMetric[]>(() => {
  if (props.change.old_value !== null || !props.change.new_value) return []

  const metrics: ParsedMetric[] = []

  // 1. Crash Record producer format: "Fatalities: X; injuries: Y; tow-away: Z"
  if (props.change.category === 'crash') {
    const text = props.change.new_value
    const parts = text.split(';')
    for (const part of parts) {
      const colon = part.indexOf(':')
      if (colon > -1) {
        const key = part.slice(0, colon).trim()
        const val = part.slice(colon + 1).trim()
        const keyLower = key.toLowerCase()
        let isWarn = false
        if (keyLower.includes('fatal')) {
          const num = Number(val)
          isWarn = !isNaN(num) && num > 0
        } else if (keyLower.includes('injur')) {
          const num = Number(val)
          isWarn = !isNaN(num) && num > 0
        } else if (keyLower.includes('tow')) {
          isWarn = val.trim().toUpperCase() === 'Y'
        }
        metrics.push({ label: key, value: val, isWarning: isWarn })
      }
    }
    return metrics
  }

  // 2. Inspection Record producer format: "Level X; violations Y"
  if (props.change.category === 'inspection') {
    const newText = props.change.new_value
    const descText = props.change.description || ''

    // Parse "Level X; violations Y"
    const newParts = newText.split(';')
    for (const part of newParts) {
      const trimmed = part.trim()
      if (trimmed.toLowerCase().startsWith('level')) {
        const val = trimmed.replace(/^level\s*/i, '').trim()
        metrics.push({ label: 'Level', value: val })
      } else if (trimmed.toLowerCase().startsWith('violations')) {
        const val = trimmed.replace(/^violations\s*/i, '').trim()
        const num = Number(val)
        metrics.push({
          label: 'Violations',
          value: val,
          isWarning: !isNaN(num) && num > 0
        })
      }
    }

    // Extract driver OOS and vehicle OOS from description if available:
    // "Level: X; driver OOS: Y; vehicle OOS: Z"
    if (descText.includes('OOS:')) {
      const descParts = descText.split(';')
      for (const part of descParts) {
        const colon = part.indexOf(':')
        if (colon > -1) {
          const k = part.slice(0, colon).trim().toLowerCase()
          const v = part.slice(colon + 1).trim()
          if (k.includes('driver oos')) {
            const num = Number(v)
            metrics.push({ label: 'Driver OOS', value: v, isWarning: !isNaN(num) && num > 0 })
          } else if (k.includes('vehicle oos')) {
            const num = Number(v)
            metrics.push({ label: 'Vehicle OOS', value: v, isWarning: !isNaN(num) && num > 0 })
          }
        }
      }
    }

    return metrics
  }

  return []
})

async function copyChangeId() {
  copyError.value = null
  try {
    await navigator.clipboard.writeText(props.change.change_id)
    copiedId.value = true
    setTimeout(() => {
      copiedId.value = false
    }, 1500)
  } catch (err: any) {
    copyError.value = 'Failed to copy'
    setTimeout(() => {
      copyError.value = null
    }, 2500)
  }
}

function formatTimestamp(isoStr: string | null): string {
  if (!isoStr) return '—'
  try {
    const d = new Date(isoStr)
    if (Number.isNaN(d.getTime())) return isoStr
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC'
    }) + ' UTC'
  } catch {
    return isoStr
  }
}

function formatDateOnly(isoStr: string | null): string {
  if (!isoStr) return 'Not reported'
  try {
    const d = new Date(isoStr)
    if (Number.isNaN(d.getTime())) return isoStr
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  } catch {
    return isoStr
  }
}
</script>

<template>
  <article
    v-if="dense"
    class="dense-change"
    :title="denseTip"
  >
    <div v-if="showCarrierHeader" class="dense-id">
      <EntityChip kind="company" compact :value="change.carrier_name || `USDOT ${change.dot}`" :dot="change.dot" />
      <EntityChip kind="dot" compact :value="change.dot" />
      <EntityChip v-if="change.st" kind="state" compact :interactive="false" :value="change.st" />
    </div>
    <div class="dense-meta">
      <span class="dense-cat" :class="categoryMeta.badgeClass">{{ categoryMeta.shortLabel }}</span>
      <span class="dense-what">{{ change.title.replace(/ changed$/, '') }}</span>
      <time>{{ (change.first_observed_at || '').slice(0, 10) || '—' }}</time>
    </div>
    <div class="dense-foot">
      <span class="dense-diff">
        <s>{{ decodedOld.display }}</s>
        <span>→</span>
        <b>{{ decodedNew.display }}</b>
        <em v-if="fleetDelta" :class="{ up: fleetDelta.startsWith('+'), down: fleetDelta.startsWith('-') }">{{ fleetDelta }}</em>
      </span>
      <button
        v-if="showCarrierHeader"
        type="button"
        class="dense-focus"
        title="Show only this carrier"
        @click="emit('focus-carrier', { dot: change.dot, name: change.carrier_name })"
      >only</button>
    </div>
  </article>
  <article
    v-else
    class="carrier-change-card bg-white rounded-xl border border-slate-200/90 shadow-2xs hover:shadow-xs transition-all overflow-hidden flex flex-col border-l-4"
    :class="[
      categoryMeta.accentBorderClass,
      compact ? 'p-2.5 sm:p-3 text-xs' : 'p-3 sm:p-4 text-xs sm:text-[13px]'
    ]"
  >
    <!-- Carrier Identity Header -->
    <header
      v-if="showCarrierHeader"
      class="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-100"
    >
      <CarrierIdentity
        :name="change.carrier_name"
        :dot="change.dot"
        :st="change.st"
        :highlight-query="highlightQuery"
        compact
        @click-name="emit('view-carrier', change.dot)"
      />

      <!-- Quick Action Buttons -->
      <div class="flex items-center gap-1.5 shrink-0 text-[11px]">
        <button
          type="button"
          @click="emit('focus-carrier', { dot: change.dot, name: change.carrier_name })"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 transition cursor-pointer font-medium"
          :title="`Filter change feed to USDOT ${change.dot} (${change.carrier_name})`"
        >
          <Filter class="w-3 h-3 text-slate-400" />
          <span>Carrier feed</span>
        </button>
      </div>
    </header>

    <!-- Category, Change Title & Badges -->
    <div class="flex items-start justify-between gap-3 mb-2">
      <div class="space-y-1 min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          <span
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold"
            :class="categoryMeta.badgeClass"
          >
            <component :is="categoryIcon" class="w-3 h-3 shrink-0" />
            <span>{{ categoryMeta.label }}</span>
          </span>
          <span
            class="px-1.5 py-0.5 rounded font-mono text-[10.5px] bg-slate-100 text-slate-600 border border-slate-200/80 truncate max-w-[220px]"
            :title="`Change type: ${change.change_type}`"
          >
            {{ change.change_type }}
          </span>
        </div>
        <h4 class="font-bold text-slate-900 text-[13px] sm:text-[14px] leading-snug">
          {{ change.title }}
        </h4>
      </div>

      <!-- Source dataset badge -->
      <div class="shrink-0 flex items-center gap-1 text-[11px]">
        <span
          class="px-2 py-0.5 rounded-md font-mono text-[10.5px] bg-slate-50 text-slate-600 border border-slate-200 font-semibold"
          :title="datasetMeta.title"
        >
          {{ change.source_dataset }}
        </span>
      </div>
    </div>

    <!-- Before / After Diff Block (Neutral Styling — No color verdicts) -->
    <div class="my-2 p-2.5 rounded-lg bg-slate-50/80 border border-slate-200/80 space-y-2">
      <!-- 1. Value Transition Diff (old_value -> new_value) with Neutral Badges -->
      <div
        v-if="change.old_value !== null || (change.new_value !== null && eventMetrics.length === 0)"
        class="space-y-1.5"
      >
        <div class="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
          <span>Field Transition Diff</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs sm:text-[13px]">
          <!-- Old Value (Neutral Slate) -->
          <div
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 bg-slate-100 text-slate-700 font-mono text-[12px]"
            :title="decodedOld.raw"
          >
            <span class="text-[10px] uppercase font-bold text-slate-500 select-none">Was</span>
            <span class="line-through decoration-slate-400 font-medium">{{ decodedOld.display }}</span>
          </div>

          <ArrowRight class="w-4 h-4 text-slate-400 shrink-0" />

          <!-- New Value (Neutral Highlighted White/Slate) -->
          <div
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-900 font-mono font-bold text-[12px] shadow-2xs"
            :title="decodedNew.raw"
          >
            <span class="text-[10px] uppercase font-bold text-slate-700 select-none">Now</span>
            <span>{{ decodedNew.display }}</span>
          </div>
          <span
            v-if="fleetDelta"
            class="inline-flex items-center px-2 py-1 rounded border font-mono font-bold text-[12px]"
            :class="fleetDelta.startsWith('+')
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : fleetDelta.startsWith('-')
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-slate-100 text-slate-700 border-slate-200'"
            title="Difference of the two filed counts. MCS-150 self-report, observed between successive snapshots."
          >{{ fleetDelta }}</span>
        </div>
      </div>

      <!-- 2. Structured Event Metrics (Crashes / Inspections) -->
      <div v-else-if="eventMetrics.length > 0" class="space-y-1.5">
        <div class="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
          Event Record Metrics
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span
            v-for="metric in eventMetrics"
            :key="metric.label"
            class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11.5px] font-mono"
            :class="metric.isWarning
              ? 'bg-rose-50 text-rose-800 border-rose-200 font-bold'
              : 'bg-white text-slate-700 border-slate-200 font-medium'"
          >
            <span class="text-slate-500 font-sans text-[10.5px]">{{ metric.label }}:</span>
            <span>{{ metric.value }}</span>
          </span>
        </div>
      </div>

      <!-- Description / Context -->
      <p class="text-[11.5px] text-slate-600 leading-relaxed pt-0.5 border-t border-slate-200/60">
        {{ change.description }}
      </p>
    </div>

    <!-- Distinguished Timestamps Grid (Honesty Charter: 3 Timestamps Kept Distinct) -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 py-2 mt-auto text-[11px] border-t border-slate-100">
      <!-- 1. Physical Event Date -->
      <div
        class="flex items-start gap-1.5 p-1.5 rounded bg-slate-50/60 border border-slate-100"
        title="Physical event date (e.g. date of crash on highway or roadside inspection). For snapshot diffs, this is not reported."
      >
        <Calendar class="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
        <div class="min-w-0">
          <div class="text-slate-400 font-semibold text-[10px] uppercase tracking-wider">
            Event Date
          </div>
          <div class="font-mono font-medium text-slate-800 truncate">
            {{ formatDateOnly(change.event_date) }}
          </div>
        </div>
      </div>

      <!-- 2. Upstream FMCSA Source Update Date -->
      <div
        class="flex items-start gap-1.5 p-1.5 rounded bg-slate-50/60 border border-slate-100"
        title="When FMCSA source database updated this record (distinct from physical event date)."
      >
        <Clock class="w-3.5 h-3.5 text-blue-500 mt-0.5 shrink-0" />
        <div class="min-w-0">
          <div class="text-slate-400 font-semibold text-[10px] uppercase tracking-wider">
            Source Updated
          </div>
          <div class="font-mono font-medium text-slate-800 truncate">
            {{ formatTimestamp(change.source_updated_at) }}
          </div>
        </div>
      </div>

      <!-- 3. TransparentDOT Observation Timestamp -->
      <div
        class="flex items-start gap-1.5 p-1.5 rounded bg-slate-50/60 border border-slate-100"
        title="When TransparentDOT ingestion pipeline observed and recorded this change diff."
      >
        <Eye class="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
        <div class="min-w-0">
          <div class="text-slate-400 font-semibold text-[10px] uppercase tracking-wider">
            First Observed
          </div>
          <div class="font-mono font-medium text-slate-800 truncate">
            {{ formatTimestamp(change.first_observed_at) }}
          </div>
        </div>
      </div>
    </div>

    <!-- Provenance & Technical Ledger Footer -->
    <div class="pt-2 border-t border-slate-100 text-[11px] flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 text-slate-500 min-w-0">
        <Database class="w-3 h-3 text-slate-400 shrink-0" />
        <span class="truncate" :title="datasetMeta.provenance">
          {{ datasetMeta.title }}
        </span>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          @click="showDetails = !showDetails"
          class="text-emerald-700 hover:text-emerald-800 font-medium hover:underline cursor-pointer"
        >
          {{ showDetails ? 'Hide provenance' : 'Provenance' }}
        </button>
        <button
          type="button"
          @click="copyChangeId"
          class="inline-flex items-center gap-1 text-slate-400 hover:text-slate-600 cursor-pointer font-mono text-[10px]"
          :title="`Copy stable change ID: ${change.change_id}`"
        >
          <Check v-if="copiedId" class="w-3 h-3 text-emerald-600" />
          <Copy v-else class="w-3 h-3" />
          <span>{{ copiedId ? 'Copied' : (copyError || 'ID') }}</span>
        </button>
      </div>
    </div>

    <!-- Technical Provenance Drawer -->
    <div
      v-if="showDetails"
      class="mt-2 p-2.5 rounded-lg bg-slate-900 text-slate-200 text-[11px] font-mono space-y-1.5 select-text"
    >
      <div class="flex items-center justify-between text-slate-400 text-[10px] uppercase tracking-wider">
        <span>Technical Provenance</span>
        <span>Source: {{ change.source_dataset }}</span>
      </div>
      <div class="text-slate-300">
        <strong class="text-white">Change ID:</strong> {{ change.change_id }}
      </div>
      <div class="text-slate-300">
        <strong class="text-white">Provenance:</strong> {{ datasetMeta.provenance }}
      </div>
      <div class="pt-1 flex items-center gap-3 text-slate-400 text-[10px]">
        <a
          :href="`https://data.transportation.gov/d/${change.source_dataset.split('+')[0]}`"
          target="_blank"
          rel="noopener noreferrer"
          class="text-emerald-400 hover:underline inline-flex items-center gap-1"
        >
          <span>Federal source dataset</span>
          <ExternalLink class="w-2.5 h-2.5" />
        </a>
        <a
          :href="`https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${change.dot}`"
          target="_blank"
          rel="noopener noreferrer"
          class="text-emerald-400 hover:underline inline-flex items-center gap-1"
        >
          <span>Official SAFER record</span>
          <ExternalLink class="w-2.5 h-2.5" />
        </a>
      </div>
    </div>
  </article>
</template>

<style scoped>
.carrier-change-card {
  word-break: break-word;
}
.dense-change {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 8px 10px;
  background: var(--omc-surface);
  border: 1px solid var(--omc-line);
  border-radius: var(--omc-radius);
  color: var(--omc-ink);
  font-size: 12px;
  line-height: 1.25;
}
.dense-id {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.dense-id :deep(.ec-company) { max-width: 100%; min-width: 0; overflow: hidden; }
.dense-id :deep(.ec-company .ec-val) { min-width: 0; }
.dense-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--omc-muted);
}
.dense-cat {
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}
.dense-what {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--omc-ink);
}
.dense-change time { font-size: 11px; color: var(--omc-muted); font-variant-numeric: tabular-nums; }
.dense-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.dense-diff {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dense-diff s { color: var(--omc-faint); text-decoration-thickness: 1px; }
.dense-diff b { color: var(--omc-ink); }
.dense-diff em { font-style: normal; font-weight: 750; }
.dense-diff em.up { color: var(--omc-accent-ink); }
.dense-diff em.down { color: #be123c; }
.dense-focus {
  border: 0;
  background: none;
  color: var(--omc-accent);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  padding: 0;
  flex: none;
}
</style>
