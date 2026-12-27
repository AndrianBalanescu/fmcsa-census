<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import type { SnapshotOosMarket } from '~/composables/useDuckDB'
import SemanticCarrierRow from '~/components/lab/SemanticCarrierRow.vue'
import { getCarrierInspectionsOnDate, getCurrentCleanStreak, withFocusedInspection, type CarrierSearchResult, type InspectionRecord } from '~/composables/useDuckDB'
import { fetchCarrierFleetDNA, type CarrierFleetDNA } from '~/composables/useCarrierFleet'
import { DOCKET_PAGE_SIZE, listCarrierInspectionStates, loadDocketPage, type DocketFilters } from '~/composables/useDocketInspections'
const props = withDefaults(defineProps<{ carrier: CarrierSearchResult; vintage?: string | null; market?: SnapshotOosMarket | null; focusQuery?: string; headless?: boolean; panel?: boolean; jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null }>(), {
  focusQuery: '',
  headless: false,
  panel: false
})
const emit = defineEmits<{
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-shipper', name: string): void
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
const fleet = ref<CarrierFleetDNA | null>(null)
const fleetLoading = ref(false)
const fleetLoaded = ref(false)
const fleetError = ref<string | null>(null)
let observer: IntersectionObserver | undefined
let started = false
let inspectionRequest = 0
async function loadFleet() {
  if (fleetLoading.value || fleetLoaded.value) return
  fleetLoading.value = true; fleetError.value = null
  try { fleet.value = await fetchCarrierFleetDNA(props.carrier.dot); fleetLoaded.value = true }
  catch (error) { fleetError.value = error instanceof Error ? error.message : String(error) }
  finally { fleetLoading.value = false }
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
  inspectionStatesError.value = ''
  try {
    inspectionStates.value = await listCarrierInspectionStates(props.carrier.dot)
  } catch (error) {
    inspectionStates.value = []
    inspectionStatesError.value = error instanceof Error ? error.message : String(error)
  }
}
async function start() {
  if (started) return
  started = true
  // The visible docket enters the serialized DuckDB queue before roadside,
  // states and streak queries. Promise.all does not parallelize this worker.
  try {
    await loadInspections(null, 1)
    const [, streak] = await Promise.all([loadFleet(), getCurrentCleanStreak(props.carrier.dot), loadInspectionStates()])
    cleanStreak.value = streak
  }
  catch (error) { inspectionError.value = error instanceof Error ? error.message : String(error) }
  finally { inspectionLoading.value = false }
}
watch(() => props.focusQuery, async (query) => {
  if (!started || inspectionLoading.value) return
  inspections.value = await withFocusedInspection(props.carrier.dot, inspections.value, query)
})
watch(() => [props.jump?.token, inspectionLoading.value] as const, async () => {
  const jump = props.jump
  if (!jump || jump.kind !== 'inspection' || !started || inspectionLoading.value) return
  const ymd = Number(jump.date.replace(/\D/g, ''))
  if (!ymd || inspections.value.some(row => row.date === ymd)) return
  const extra = await getCarrierInspectionsOnDate(props.carrier.dot, ymd)
  if (!extra.length) return
  inspections.value = [...inspections.value, ...extra].sort((a, b) => b.date - a.date)
})
onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') { void start(); return }
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); void start() }
  }, { rootMargin: '300px' })
  if (root.value) observer.observe(root.value)
})
onUnmounted(() => {
  inspectionRequest++
  observer?.disconnect()
})
</script>
<template>
  <div ref="root" class="main-carrier-record">
    <SemanticCarrierRow :carrier="carrier" :fleet="fleet" :fleet-loading="fleetLoading" :fleet-loaded="fleetLoaded" :fleet-error="fleetError" :vintage="vintage || null" :market="market" :inspections="inspections" :inspections-loading="inspectionLoading" :inspections-error="inspectionError" :inspection-total="inspectionTotal" :inspection-page="inspectionPage" :inspection-page-size="DOCKET_PAGE_SIZE" :inspection-query="inspectionQuery" :inspection-filters="inspectionFilters" :inspection-states="inspectionStates" :inspection-states-error="inspectionStatesError" :clean-streak="cleanStreak" :focus-query="focusQuery" :headless="headless" :panel="panel" :jump="jump" :load-secondary="started && !inspectionLoading" @load-fleet="loadFleet" @select-window="onSelectWindow" @docket-page="onDocketPage" @docket-query="onDocketQuery" @docket-filters="onDocketFilters" @open-group="emit('open-group', $event)" @open-shipper="emit('open-shipper', $event)">
      <template #watch><slot name="watch" /></template>
      <template #tools><slot name="tools" /></template>
    </SemanticCarrierRow>
  </div>
</template>
