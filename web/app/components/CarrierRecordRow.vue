<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import SemanticCarrierRow from '~/components/lab/SemanticCarrierRow.vue'
import { getCarrierInspectionHistory, getCarrierInspectionsBetween, getCarrierInspectionsOnDate, getCurrentCleanStreak, withFocusedInspection, type CarrierSearchResult, type InspectionRecord } from '~/composables/useDuckDB'
import { fetchCarrierFleetDNA, type CarrierFleetDNA } from '~/composables/useCarrierFleet'
const props = withDefaults(defineProps<{ carrier: CarrierSearchResult; vintage?: string | null; focusQuery?: string; headless?: boolean; panel?: boolean; jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null }>(), {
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
const cleanStreak = ref<number | null>(null)
const fleet = ref<CarrierFleetDNA | null>(null)
const fleetLoading = ref(false)
const fleetLoaded = ref(false)
const fleetError = ref<string | null>(null)
let observer: IntersectionObserver | undefined
let started = false
async function loadFleet() {
  if (fleetLoading.value || fleetLoaded.value) return
  fleetLoading.value = true; fleetError.value = null
  try { fleet.value = await fetchCarrierFleetDNA(props.carrier.dot); fleetLoaded.value = true }
  catch (error) { fleetError.value = error instanceof Error ? error.message : String(error) }
  finally { fleetLoading.value = false }
}
async function loadInspections(range: { start: number; end: number } | null) {
  inspectionLoading.value = true
  inspectionError.value = null
  try {
    const history = range
      ? await getCarrierInspectionsBetween(props.carrier.dot, range.start, range.end)
      : await getCarrierInspectionHistory(props.carrier.dot, 50)
    inspections.value = await withFocusedInspection(props.carrier.dot, history, props.focusQuery)
  } catch (error) {
    inspectionError.value = error instanceof Error ? error.message : String(error)
  } finally {
    inspectionLoading.value = false
  }
}
async function start() {
  if (started) return
  started = true
  try {
    const [, streak] = await Promise.all([
      loadInspections(null),
      getCurrentCleanStreak(props.carrier.dot)
    ])
    cleanStreak.value = streak
  }
  catch (error) { inspectionError.value = error instanceof Error ? error.message : String(error) }
  finally { inspectionLoading.value = false }
  void loadFleet()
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
onUnmounted(() => observer?.disconnect())
</script>
<template>
  <div ref="root" class="main-carrier-record">
    <SemanticCarrierRow :carrier="carrier" :fleet="fleet" :fleet-loading="fleetLoading" :fleet-loaded="fleetLoaded" :fleet-error="fleetError" :vintage="vintage || null" :inspections="inspections" :inspections-loading="inspectionLoading" :inspections-error="inspectionError" :clean-streak="cleanStreak" :focus-query="focusQuery" :headless="headless" :panel="panel" :jump="jump" @load-fleet="loadFleet" @select-window="loadInspections" @open-group="emit('open-group', $event)" @open-shipper="emit('open-shipper', $event)">
      <template #watch><slot name="watch" /></template>
      <template #tools><slot name="tools" /></template>
    </SemanticCarrierRow>
  </div>
</template>
