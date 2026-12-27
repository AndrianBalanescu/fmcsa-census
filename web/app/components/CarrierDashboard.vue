<script setup lang="ts">
/**
 * CarrierDashboard — the FULL roadside inspections list: the one true long list.
 *
 * Everything else (identity, key:values, KPI, pulse, fleet, shippers, last-5,
 * sources) lives instantly on CarrierCard. This component opens only to browse
 * the complete docket with violation drill-down and VIN/plate filter. It loads
 * its two companions (MCMIS citations + rbkj-cgst tractors for the docket's own
 * dates) once per carrier, cached.
 */
import { ref, watch, onMounted } from 'vue'
import type { CarrierSearchResult, InspectionRecord } from '~/composables/useDuckDB'
import { fetchInspectionReports, fetchTractorsForDates, type DocketInspectionReport, type RoadsideTractorRecord } from '~/composables/useCarrierFleet'
import { fetchInspectionViolations, type InspectionViolationRecord } from '~/composables/useCarrierViolations'
import { loadInspectionAnalytics, type StationLookupRow } from '~/composables/useStats'
import InspectionDocket from '~/components/dash/InspectionDocket.vue'

const props = withDefaults(defineProps<{
  carrier: CarrierSearchResult
  inspections: InspectionRecord[]
  inspLoading?: boolean
  focusQuery?: string
  focusYmd?: number | null
  focusToken?: number
  windowStart?: number | null
  windowEnd?: number | null
  inspectionTotal?: number
  inspectionPage?: number
  inspectionPageSize?: number
  inspectionQuery?: string
  inspectionFilters?: { oosOnly?: boolean; violationsOnly?: boolean; level?: number | null; state?: string }
  inspectionStates?: string[]
  inspectionStatesError?: string
}>(), {
  inspLoading: false,
  focusQuery: '',
  focusYmd: null,
  focusToken: 0,
  windowStart: null,
  windowEnd: null,
  inspectionTotal: 0,
  inspectionPage: 1,
  inspectionPageSize: 25,
  inspectionQuery: '',
  inspectionFilters: () => ({}),
  inspectionStates: () => [],
  inspectionStatesError: ''
})

interface DocketExtra {
  violations: InspectionViolationRecord[]
  tractors: RoadsideTractorRecord[]
  reports: DocketInspectionReport[]
}
const emit = defineEmits<{
  (e: 'select-window', range: { start: number; end: number } | null): void
  (e: 'docket-page', page: number): void
  (e: 'docket-query', query: string): void
  (e: 'docket-filters', filters: { oosOnly?: boolean; violationsOnly?: boolean; level?: number | null; state?: string }): void
}>()
const extraCache = new Map<number, DocketExtra>()
const violations = ref<InspectionViolationRecord[]>([])
const violationsError = ref('')
const docketTractors = ref<RoadsideTractorRecord[]>([])
const docketReports = ref<DocketInspectionReport[]>([])
const loadingViolations = ref(false)
// Published scale-station figures for the docket's place column. The loader is
// module-cached and generation-aware; null on an older generation that
// predates station_lookup — rows then show no station detail (not an error).
const stationLookup = ref<Record<string, StationLookupRow> | null>(null)
const stationLookupState = ref<'idle' | 'loading' | 'ready' | 'missing'>('idle')
const stationWindow = ref('')

async function loadStationLookup() {
  if (stationLookupState.value !== 'idle') return
  stationLookupState.value = 'loading'
  try {
    const analytics = await loadInspectionAnalytics()
    stationLookup.value = analytics?.station_lookup ?? null
    stationWindow.value = analytics?.window
      ? `${analytics.window.min_date} → ${analytics.window.max_date}`
      : ''
    stationLookupState.value = stationLookup.value ? 'ready' : 'missing'
  } catch {
    stationLookupState.value = 'missing'
  }
}

async function loadExtras(dot: number) {
  const hit = extraCache.get(dot)
  if (hit) {
    violations.value = hit.violations
    docketTractors.value = hit.tractors
    docketReports.value = hit.reports
    return
  }
  if (loadingViolations.value) return
  loadingViolations.value = true
  violationsError.value = ''
  try {
    const dates = props.inspections.map(i => String(i.date))
    const ids = props.inspections.map(i => i.inspectionId || '').filter(Boolean)
    // MCMIS violation lines first. Roadside units share the connection pool with
    // inspections_history — do not open both large companions at once.
    const v = await fetchInspectionViolations(dot, ids)
    if (v == null) {
      violations.value = []
      violationsError.value = 'This generation has no inspection violation file.'
    } else {
      violations.value = v
    }
    const reportsOnFile = props.inspections.some(i => i.report)
    const t = await fetchTractorsForDates(dot, dates)
    const reports = reportsOnFile ? [] : await fetchInspectionReports(dot, dates)
    docketTractors.value = t
    docketReports.value = reports
    extraCache.set(dot, { violations: v, tractors: t, reports })
  } catch (err) {
    violationsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loadingViolations.value = false
  }
}

onMounted(() => {
  if (props.inspections.length) void loadExtras(props.carrier.dot)
  void loadStationLookup()
})

// If the card expanded before its lazy inspections landed, fetch extras then.
watch(() => props.inspections.map(row => `${row.date}|${row.st}|${row.report ?? ''}`).join(','), (key, prev) => {
  if (!key) return
  if (prev != null) extraCache.delete(props.carrier.dot)
  if (!extraCache.has(props.carrier.dot) && !loadingViolations.value) void loadExtras(props.carrier.dot)
})
</script>

<template>
  <div class="text-xs">
    <InspectionDocket
      :inspections="inspections"
      :violations="violations"
      :tractors="docketTractors"
      :reports="docketReports"
      :loading="inspLoading"
      :loading-violations="loadingViolations"
      :violations-error="violationsError"
      :focus-query="focusQuery"
      :focus-ymd="focusYmd"
      :focus-token="focusToken"
      :window-start="windowStart"
      :window-end="windowEnd"
      :total="inspectionTotal"
      :page="inspectionPage"
      :page-size="inspectionPageSize"
      :query="inspectionQuery"
      :filters="inspectionFilters"
      :states="inspectionStates"
      :states-error="inspectionStatesError"
      :station-lookup="stationLookup"
      :station-lookup-state="stationLookupState"
      :station-window="stationWindow"
      @select-window="emit('select-window', $event)"
      @select-page="emit('docket-page', $event)"
      @search-query="emit('docket-query', $event)"
      @select-filters="emit('docket-filters', $event)"
    />
  </div>
</template>
