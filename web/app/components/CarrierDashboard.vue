<script setup lang="ts">
/**
 * CarrierDashboard — the FULL roadside inspections list: the one true long list.
 *
 * Everything else (identity, key:values, KPI, pulse, fleet, shippers, last-5,
 * sources) lives instantly on CarrierCard. This component opens only to browse
 * the complete docket with violation drill-down and VIN/plate filter.
 *
 * The default first page arrives with the record itself: its citation lines and
 * its roadside units come from that same response, so no control is needed to see
 * them. A later page, a filtered window, or a search is a different read and keeps
 * its explicit control rather than scanning roadside_units.parquet on its own.
 */
import { ref, computed, watch } from 'vue'
import type { CarrierSearchResult, InspectionRecord } from '~/composables/useDuckDB'
import { docketFiltersActive } from '~/composables/useDocketInspections'
import { readCarrierDetail } from '~/composables/useCarrierDetail'
import { fetchInspectionReports, fetchPageTractors, fetchTractorsForDates, type DocketInspectionReport, type RoadsideTractorRecord } from '~/composables/useCarrierFleet'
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
  loadExtras?: boolean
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
  inspectionStatesError: '',
  loadExtras: true
})

interface DocketExtra {
  violations: InspectionViolationRecord[]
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
const violationsReady = ref(false)
/** Roadside unit rows are a separate, explicit read. */
const unitsState = ref<'idle' | 'loading' | 'ready' | 'missing' | 'error'>('idle')
const unitsError = ref('')
let unitsFromPage = false
let unitsKey = ''
let citationToken = 0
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
  if (isDefaultPage.value) {
    await loadDefaultCitations(dot)
    return
  }
  await loadLocalCitations(dot)
}

/** Local per-DOT reads. Used for a later page, a filtered view, and whenever
 *  the server answer was not available so the browser keeps its own path. */
async function loadLocalCitations(dot: number) {
  const hit = extraCache.get(dot)
  if (hit) {
    violations.value = hit.violations
    docketReports.value = hit.reports
    violationsReady.value = true
    return
  }
  if (loadingViolations.value) return
  const token = ++citationToken
  loadingViolations.value = true
  violationsError.value = ''
  violationsReady.value = false
  try {
    const ids = props.inspections.map(i => i.inspectionId || '').filter(Boolean)
    // MCMIS violation lines first. Roadside units share the connection pool with
    // inspections_history — do not open both large companions at once.
    const v = await fetchInspectionViolations(dot, ids)
    if (token !== citationToken || props.carrier.dot !== dot) return
    if (v == null) {
      violations.value = []
      violationsError.value = 'This generation has no inspection violation file.'
    } else {
      violations.value = v
    }
    violationsReady.value = true
    const reportsOnFile = props.inspections.some(i => i.report)
    const reports = reportsOnFile ? [] : await fetchInspectionReports(dot, dates())
    if (token !== citationToken || props.carrier.dot !== dot) return
    docketReports.value = reports
    extraCache.set(dot, { violations: v, reports })
  } catch (err) {
    if (token !== citationToken || props.carrier.dot !== dot) return
    violationsError.value = err instanceof Error ? err.message : String(err)
    violationsReady.value = true
  } finally {
    if (token === citationToken) loadingViolations.value = false
  }
}

function dates(): string[] {
  return props.inspections.map(i => String(i.date))
}

function pageKey(): string {
  return props.inspections.map(row => row.inspectionId || `${row.date}|${row.st}|${row.report ?? ''}`).join(',')
}

function mapDetailViolation(row: Record<string, unknown>): InspectionViolationRecord {
  return {
    uniqueId: String(row.violation_id || ''),
    inspDate: row.ymd == null ? '' : String(row.ymd),
    inspectionId: String(row.inspection_id || ''),
    violCode: String(row.viol_code || ''),
    violDesc: String(row.viol_desc || ''),
    unit: String(row.unit || ''),
    oos: row.oos === true || String(row.oos || '').toLowerCase() === 'true'
  }
}

function resetPageCitations() {
  citationToken++
  violations.value = []
  docketReports.value = []
  violationsError.value = ''
  loadingViolations.value = false
  violationsReady.value = false
}

/** Citations for the default first page come from the verified record response.
 *  No local violation read starts for this page. */
async function loadDefaultCitations(dot: number) {
  const key = pageKey()
  if (!key || loadingViolations.value) return
  const token = ++citationToken
  loadingViolations.value = true
  violationsError.value = ''
  violationsReady.value = false
  try {
    const detail = await readCarrierDetail(dot)
    if (token !== citationToken || props.carrier.dot !== dot || pageKey() !== key) return
    if (!detail) {
      // No verified server answer: this browser reads the same rows locally,
      // exactly as it did before the server existed.
      if (token === citationToken) loadingViolations.value = false
      await loadLocalCitations(dot)
      return
    }
    if (!detail.sections.violations) {
      violations.value = []
      violationsError.value = 'This generation has no inspection violation file.'
      violationsReady.value = true
      return
    }
    const ids = new Set(props.inspections.map(i => (i.inspectionId || '').trim()).filter(Boolean))
    violations.value = (detail.violations ?? [])
      .filter(row => {
        const id = String(row.inspection_id || '').trim()
        return !ids.size || ids.has(id)
      })
      .map(mapDetailViolation)
    violationsReady.value = true
  } catch (err) {
    if (token !== citationToken || props.carrier.dot !== dot) return
    violations.value = []
    violationsError.value = err instanceof Error ? err.message : String(err)
    violationsReady.value = true
  } finally {
    if (token === citationToken) loadingViolations.value = false
  }
}

/** Explicit docket unit load — used only after the visitor asks for units on a
 *  page or generation the verified response did not carry them for. */
async function loadDocketUnits(dot: number) {
  if (unitsState.value === 'loading' || unitsState.value === 'ready') return
  const key = pageKey()
  unitsState.value = 'loading'
  unitsError.value = ''
  try {
    const t = await fetchTractorsForDates(dot, dates())
    if (props.carrier.dot !== dot || pageKey() !== key) return
    if (t === null) {
      docketTractors.value = []
      unitsState.value = 'missing'
      unitsKey = key
      return
    }
    docketTractors.value = t
    unitsState.value = 'ready'
    unitsKey = key
  } catch (err) {
    if (props.carrier.dot !== dot || pageKey() !== key) return
    docketTractors.value = []
    unitsError.value = err instanceof Error ? err.message : String(err)
    unitsState.value = 'error'
  }
}

/** The default first page ships with the record, so its units come from that
 *  same response. Only an explicit request on another page reads the file. */
const isDefaultPage = computed(() =>
  props.inspectionPage === 1
  && props.inspectionPageSize === 25
  && !props.inspectionQuery
  && props.windowStart == null
  && props.windowEnd == null
  && !docketFiltersActive(props.inspectionFilters)
)

async function loadPageUnits(dot: number, key: string) {
  if (unitsState.value === 'loading' || unitsState.value === 'ready' || unitsState.value === 'missing') return
  unitsState.value = 'loading'
  unitsError.value = ''
  try {
    const result = await fetchPageTractors(dot)
    if (props.carrier.dot !== dot || pageKey() !== key) return
    // No verified server answer: keep the explicit control rather than
    // claiming this generation has no roadside units.
    if (result.state === 'unavailable') { unitsState.value = 'idle'; return }
    if (result.state === 'absent') { docketTractors.value = []; unitsState.value = 'missing'; unitsKey = key; return }
    docketTractors.value = result.rows
    unitsState.value = 'ready'
    unitsFromPage = true
    unitsKey = key
  } catch (err) {
    if (props.carrier.dot !== dot || pageKey() !== key) return
    docketTractors.value = []
    unitsError.value = err instanceof Error ? err.message : String(err)
    unitsState.value = 'error'
  }
}

watch(() => props.carrier.dot, () => {
  docketTractors.value = []
  unitsState.value = 'idle'
  unitsError.value = ''
  unitsFromPage = false
  unitsKey = ''
  resetPageCitations()
})

watch(
  () => [isDefaultPage.value, props.carrier.dot, pageKey()] as const,
  ([enabled, dot, key]) => {
    if (!enabled) {
      // A later page or a filtered view covers reports the first response did
      // not carry units for, so its explicit control comes back.
      if (unitsFromPage) {
        unitsFromPage = false
        if (unitsState.value === 'ready') { unitsState.value = 'idle'; docketTractors.value = [] }
      }
      resetPageCitations()
      return
    }
    if (!key) return
    resetPageCitations()
    if ((!unitsFromPage || unitsKey !== key) && (unitsState.value === 'ready' || unitsState.value === 'missing')) {
      unitsState.value = 'idle'
      docketTractors.value = []
      unitsError.value = ''
    }
    void loadPageUnits(dot, key)
    void loadDefaultCitations(dot)
  },
  { immediate: true }
)

watch(() => props.loadExtras, enabled => {
  if (!enabled) return
  if (props.inspections.length) void loadExtras(props.carrier.dot)
  void loadStationLookup()
}, { immediate: true })

// If the card expanded before its lazy inspections landed, fetch extras then.
watch(() => props.inspections.map(row => `${row.date}|${row.st}|${row.report ?? ''}`).join(','), (key, prev) => {
  if (!key || !props.loadExtras) return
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
      :loading-violations="loadingViolations || !violationsReady"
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
      :units-state="unitsState"
      :units-error="unitsError"
      @load-units="loadDocketUnits(carrier.dot)"
      @select-window="emit('select-window', $event)"
      @select-page="emit('docket-page', $event)"
      @search-query="emit('docket-query', $event)"
      @select-filters="emit('docket-filters', $event)"
    />
  </div>
</template>
