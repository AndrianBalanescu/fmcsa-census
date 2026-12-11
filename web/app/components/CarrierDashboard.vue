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
import { fetchCarrierGroupMonths, fetchCarrierViolations, type CarrierViolationRecord, type MonthCountRow } from '~/composables/useCarrierViolations'
import InspectionDocket from '~/components/dash/InspectionDocket.vue'
import CategoryMonthChart from '~/components/CategoryMonthChart.vue'

const props = withDefaults(defineProps<{
  carrier: CarrierSearchResult
  inspections: InspectionRecord[]
  inspLoading?: boolean
  focusQuery?: string
  focusYmd?: number | null
  focusToken?: number
  windowStart?: number | null
  windowEnd?: number | null
}>(), {
  inspLoading: false,
  focusQuery: '',
  focusYmd: null,
  focusToken: 0,
  windowStart: null,
  windowEnd: null
})

interface DocketExtra {
  violations: CarrierViolationRecord[]
  tractors: RoadsideTractorRecord[]
  reports: DocketInspectionReport[]
}
const emit = defineEmits<{
  (e: 'select-window', range: { start: number; end: number } | null): void
}>()
const extraCache = new Map<number, DocketExtra>()
const violations = ref<CarrierViolationRecord[]>([])
const violationsError = ref('')
const docketTractors = ref<RoadsideTractorRecord[]>([])
const docketReports = ref<DocketInspectionReport[]>([])
const loadingViolations = ref(false)
const groupRows = ref<MonthCountRow[] | null>(null)
const groupsLoading = ref(false)
const groupsError = ref('')

async function loadGroups(dot: number) {
  groupsLoading.value = true
  groupsError.value = ''
  const rows = await fetchCarrierGroupMonths(dot)
  groupsLoading.value = false
  if (!rows) groupsError.value = 'This snapshot does not include the citation file.'
  else groupRows.value = rows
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
    // Citations first (docket chips). Roadside units share the connection pool with
    // inspections_history — do not open both large companions at once.
    const v = await fetchCarrierViolations(dot)
    violations.value = v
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
  // Docket chips before the group chart. Both read violations.parquet.
  if (props.inspections.length) {
    void loadExtras(props.carrier.dot).then(() => { void loadGroups(props.carrier.dot) })
  } else {
    void loadGroups(props.carrier.dot)
  }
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
    <CategoryMonthChart
      title="Violation groups"
      note="Citation rows for this USDOT, counted by the group written on the violation file and by the inspection month. A citation is not an inspection, and a group is not a safety rating."
      unit="citations"
      :loading="groupsLoading"
      :error="groupsError"
      :rows="groupRows"
    />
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
      @select-window="emit('select-window', $event)"
    />
  </div>
</template>
