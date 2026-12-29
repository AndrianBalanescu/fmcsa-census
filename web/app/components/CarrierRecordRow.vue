<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import type { SnapshotOosMarket } from '~/composables/useDuckDB'
import SemanticCarrierRow from '~/components/lab/SemanticCarrierRow.vue'
import { getCarrierInspectionsOnDate, getCurrentCleanStreak, withFocusedInspection, type CarrierSearchResult, type InspectionRecord } from '~/composables/useDuckDB'
import { fetchCarrierFleetDNA, fetchCarrierFleetSummary, noteFleetFullLoad, noteFleetFullLoadAfterUnavailable, type CarrierFleetDNA, type CarrierFleetSummary } from '~/composables/useCarrierFleet'
import { DOCKET_PAGE_SIZE, listCarrierInspectionStates, loadDocketPage, type DocketFilters } from '~/composables/useDocketInspections'
const props = withDefaults(defineProps<{ carrier: CarrierSearchResult; vintage?: string | null; market?: SnapshotOosMarket | null; focusQuery?: string; headless?: boolean; panel?: boolean; detailsEnabled?: boolean; jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null }>(), {
  focusQuery: '',
  headless: false,
  panel: false,
  detailsEnabled: false
})
const emit = defineEmits<{
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-shipper', name: string): void
  (e: 'load-details'): void
}>()
const root = ref<HTMLElement | null>(null)
const inspections = ref<InspectionRecord[]>([])
const inspectionLoading = ref(true)
const inspectionError = ref<string | null>(null)
const inspectionTotal = ref(0)
const inspectionPage = ref(1)
const inspectionQuery = ref('')
const inspectionFilters = ref<DocketFilters>({})
const inspectionStates = ref<string[]>([])
const inspectionStatesError = ref('')
const inspectionRange = ref<{ start: number; end: number } | null>(null)
const cleanStreak = ref<number | null>(null)
const cleanStreakError = ref('')
const fleet = ref<CarrierFleetSummary | CarrierFleetDNA | null>(null)
const fleetUnavailable = ref(false)
const fleetUnavailableReason = ref('')
const fleetLoading = ref(false)
const fleetLoaded = ref(false)
const fleetError = ref<string | null>(null)
const fleetDetailsLoading = ref(false)
const fleetDetailsLoaded = ref(false)
let observer: IntersectionObserver | undefined
let started = false
const secondaryStarted = ref(false)
let inspectionRequest = 0
let fleetRequest = 0
let carrierGeneration = 0
async function loadFleetSummary() {
  if (fleetLoading.value || fleetLoaded.value || fleetDetailsLoading.value || fleetDetailsLoaded.value) return
  const request = ++fleetRequest
  const dot = props.carrier.dot
  fleetLoading.value = true
  fleetError.value = null
  try {
    const result = await fetchCarrierFleetSummary(dot)
    if (request !== fleetRequest || props.carrier.dot !== dot) return
    if (result.kind === 'summary') {
      fleet.value = result.data
      fleetUnavailable.value = false
      fleetLoaded.value = true
    } else if (result.kind === 'empty') {
      fleet.value = null
      fleetUnavailable.value = false
      fleetLoaded.value = true
    } else {
      fleet.value = null
      fleetUnavailable.value = true
      fleetUnavailableReason.value = result.reason
      fleetLoaded.value = false
    }
  } catch (error) {
    if (request === fleetRequest && props.carrier.dot === dot) fleetError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (request === fleetRequest) fleetLoading.value = false
  }
}
async function loadFleet() {
  if (fleetDetailsLoading.value || fleetDetailsLoaded.value) return
  const request = ++fleetRequest
  const dot = props.carrier.dot
  fleetLoading.value = false
  fleetDetailsLoading.value = true
  fleetError.value = null
  noteFleetFullLoad()
  if (fleetUnavailable.value) noteFleetFullLoadAfterUnavailable()
  try {
    const result = await fetchCarrierFleetDNA(dot)
    if (request !== fleetRequest || props.carrier.dot !== dot) return
    const summary = fleet.value
    fleet.value = result && summary ? { ...result, roadsideTypes: summary.roadsideTypes, decodedVehicleTypes: summary.decodedVehicleTypes, decodedBodyClasses: summary.decodedBodyClasses } : result
    fleetUnavailable.value = false
    fleetLoaded.value = true
    fleetDetailsLoaded.value = true
  } catch (error) {
    if (request === fleetRequest && props.carrier.dot === dot) fleetError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (request === fleetRequest) fleetDetailsLoading.value = false
  }
}
async function loadInspections(range: { start: number; end: number } | null = inspectionRange.value, page = inspectionPage.value) {
  const request = ++inspectionRequest
  const dot = props.carrier.dot
  inspectionLoading.value = true
  inspectionError.value = null
  inspectionRange.value = range
  inspectionPage.value = Math.max(1, page)
  try {
    const result = await loadDocketPage({
      dot,
      page: inspectionPage.value,
      pageSize: DOCKET_PAGE_SIZE,
      start: range?.start ?? null,
      end: range?.end ?? null,
      query: inspectionQuery.value,
      focusQuery: props.focusQuery,
      filters: inspectionFilters.value
    })
    if (request !== inspectionRequest || props.carrier.dot !== dot) return
    inspections.value = result.rows
    inspectionTotal.value = result.total
    inspectionPage.value = result.page
  } catch (error) {
    if (request === inspectionRequest && props.carrier.dot === dot) {
      inspectionError.value = error instanceof Error ? error.message : String(error)
    }
  } finally {
    if (request === inspectionRequest) inspectionLoading.value = false
  }
}
function onSelectWindow(range: { start: number; end: number } | null) {
  inspectionPage.value = 1
  void loadInspections(range, 1)
}
function onDocketPage(page: number) {
  void loadInspections(inspectionRange.value, page)
}
function onDocketQuery(query: string) {
  inspectionQuery.value = query
  inspectionPage.value = 1
  void loadInspections(inspectionRange.value, 1)
}
function onDocketFilters(filters: DocketFilters) {
  inspectionFilters.value = filters
  inspectionPage.value = 1
  void loadInspections(inspectionRange.value, 1)
}
async function loadInspectionStates() {
  const generation = carrierGeneration
  const dot = props.carrier.dot
  inspectionStatesError.value = ''
  try {
    const states = await listCarrierInspectionStates(dot)
    if (generation === carrierGeneration) inspectionStates.value = states
  } catch (error) {
    if (generation !== carrierGeneration) return
    inspectionStates.value = []
    inspectionStatesError.value = error instanceof Error ? error.message : String(error)
  }
}
let summaryStarted = false
function startSummary() {
  if (summaryStarted) return
  summaryStarted = true
  // The fleet summary is one small per-USDOT range read; the docket, roadside
  // and history files stay behind the explicit details request below.
  void loadFleetSummary()
}
async function start() {
  startSummary()
  if (started) return
  // A server-served single match opens this row before the visitor asks for
  // details; reading the docket Parquet then would pull ~350 MB for a record
  // whose fields already arrived in the search answer.
  if (!props.detailsEnabled) return
  started = true
  const generation = carrierGeneration
  // Queue the summary first; DuckDB work remains serialized on the shared connection.
  try {
    await loadInspections(null, 1)
    if (generation !== carrierGeneration) return
    await startSecondary()
  }
  catch (error) { if (generation === carrierGeneration) inspectionError.value = error instanceof Error ? error.message : String(error) }
}
async function startSecondary() {
  if (!started || secondaryStarted.value || !props.detailsEnabled || inspectionLoading.value) return
  secondaryStarted.value = true
  const generation = carrierGeneration
  void loadInspectionStates()
  void getCurrentCleanStreak(props.carrier.dot).then(streak => { if (generation === carrierGeneration) cleanStreak.value = streak }).catch(error => {
    if (generation === carrierGeneration) cleanStreakError.value = error instanceof Error ? error.message : String(error)
  })
}
watch(() => [props.detailsEnabled, inspectionLoading.value] as const, () => { void startSecondary() })
watch(() => props.detailsEnabled, (enabled) => { if (enabled) void start() })
watch(() => props.focusQuery, async (query) => {
  if (!started || inspectionLoading.value) return
  const generation = carrierGeneration
  const request = inspectionRequest
  const rows = await withFocusedInspection(props.carrier.dot, inspections.value, query)
  if (generation === carrierGeneration && request === inspectionRequest && query === props.focusQuery) inspections.value = rows
})
watch(() => [props.jump?.token, inspectionLoading.value] as const, async () => {
  const jump = props.jump
  if (!jump || jump.kind !== 'inspection' || !started || inspectionLoading.value) return
  const ymd = Number(jump.date.replace(/\D/g, ''))
  if (!ymd || inspections.value.some(row => row.date === ymd)) return
  const generation = carrierGeneration
  const request = inspectionRequest
  const extra = await getCarrierInspectionsOnDate(props.carrier.dot, ymd)
  if (generation !== carrierGeneration || request !== inspectionRequest || props.jump?.token !== jump.token) return
  if (!extra.length) return
  inspections.value = [...inspections.value, ...extra].sort((a, b) => b.date - a.date)
})
watch(() => props.carrier.dot, () => {
  carrierGeneration++
  inspectionRequest++
  fleetRequest++
  inspections.value = []
  inspectionLoading.value = true
  inspectionError.value = null
  inspectionTotal.value = 0
  inspectionPage.value = 1
  inspectionQuery.value = ''
  inspectionFilters.value = {}
  inspectionRange.value = null
  inspectionStates.value = []
  inspectionStatesError.value = ''
  cleanStreak.value = null
  cleanStreakError.value = ''
  fleet.value = null
  fleetUnavailable.value = false
  fleetUnavailableReason.value = ''
  fleetLoaded.value = false
  fleetError.value = null
  fleetDetailsLoaded.value = false
  fleetLoading.value = false
  fleetDetailsLoading.value = false
  started = false
  summaryStarted = false
  secondaryStarted.value = false
  void start()
})

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') { void start(); return }
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); void start() }
  }, { rootMargin: '300px' })
  if (root.value) observer.observe(root.value)
})
onUnmounted(() => {
  carrierGeneration++
  inspectionRequest++
  fleetRequest++
  observer?.disconnect()
})
</script>
<template>
  <div ref="root" class="main-carrier-record">
    <button v-if="!detailsEnabled" type="button" @click="emit('load-details')">Load full record details</button>
    <p v-if="cleanStreakError" role="alert">Clean streak could not be read. {{ cleanStreakError }}</p>
    <SemanticCarrierRow :carrier="carrier" :fleet="fleet" :fleet-loading="fleetLoading || fleetDetailsLoading" :fleet-loaded="fleetLoaded" :fleet-error="fleetError" :fleet-summary-note="fleetUnavailableReason" :vintage="vintage || null" :market="market" :inspections="inspections" :inspections-loading="inspectionLoading" :inspections-error="inspectionError" :inspection-total="inspectionTotal" :inspection-page="inspectionPage" :inspection-page-size="DOCKET_PAGE_SIZE" :inspection-query="inspectionQuery" :inspection-filters="inspectionFilters" :inspection-states="inspectionStates" :inspection-states-error="inspectionStatesError" :clean-streak="cleanStreak" :focus-query="focusQuery" :headless="headless" :panel="panel" :jump="jump" :load-secondary="detailsEnabled && secondaryStarted" @load-fleet="emit('load-details'); loadFleet()" @select-window="onSelectWindow" @docket-page="onDocketPage" @docket-query="onDocketQuery" @docket-filters="onDocketFilters" @open-group="emit('open-group', $event)" @open-shipper="emit('open-shipper', $event)">
      <template #watch><slot name="watch" /></template>
      <template #tools><slot name="tools" /></template>
    </SemanticCarrierRow>
  </div>
</template>
