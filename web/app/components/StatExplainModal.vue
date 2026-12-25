<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { categoryCells } from '~/composables/useCategoryGaps'
import { useCarrierScore } from '~/composables/useCarrierScore'
import { closeStatExplain, statExplainFocus, statExplainOpen } from '~/composables/useStatExplain'
import type { CarrierSearchResult, SnapshotOosMarket } from '~/composables/useDuckDB'

const props = defineProps<{
  carrier?: CarrierSearchResult | null
  market?: SnapshotOosMarket | null
}>()

const dialog = ref<HTMLDialogElement | null>(null)
const emptyCarrier = { dot: 0 } as CarrierSearchResult
const scoreCarrier = computed(() => props.carrier ?? emptyCarrier)
const { shipped, fleetReceipts, driverReceipts, crashReceipt, trailerReceipt, violReceipt, avgReceipt } = useCarrierScore(
  () => scoreCarrier.value,
  () => props.market ?? null,
)
const cats = computed(() => props.carrier ? categoryCells(props.carrier, props.market) : [])

const generalRows = [
  { name: 'Drivers', text: 'Total drivers on the MCS-150 filing.' },
  { name: 'Driver inspections', text: 'Driver inspections in the 24-month file, levels 1, 2, 3, and 6. Under the count: driver violations, then driver out-of-service.' },
  { name: 'Driver vs file', text: 'This file\'s pooled driver out-of-service share minus this company\'s share. A plus is cleaner than the pool.' },
  { name: 'Fleet', text: 'Power units on the MCS-150 filing, including tractors, straight trucks, and buses.' },
  { name: 'Vehicle inspections', text: 'Vehicle inspections, levels 1, 2, 5, and 6. Under the count: vehicle violations, then vehicle out-of-service.' },
  { name: 'VINs seen', text: 'Distinct VINs seen on inspections, divided by filed power units. Not an out-of-service rate.' },
  { name: 'Trailers', text: 'Distinct trailer VINs seen on roadside rows. A count, not a filed number.' },
  { name: 'CDL', text: 'CDL drivers on the MCS-150 filing.' },
  { name: 'Vehicle vs file', text: 'This file\'s pooled vehicle out-of-service share minus this company\'s share. A plus is cleaner than the pool.' },
  { name: 'Crash', text: 'Reported crash involvements in the 24-month file.' },
  { name: 'Viol', text: 'Violation counts in the 24-month inspection file. One inspection can carry several.' },
  { name: 'AVG', text: 'The average of the vehicle row and the driver row. It exists only when both rows have an inspection.' },
  { name: 'Seven category chips', text: 'Crash rows, and roadside stops with that violation. The signed gap is this company versus the pool. A plus is fewer than the pool.' },
]

const carrierRows = computed(() => {
  if (!props.carrier) return []
  return [
    { name: 'Drivers', value: shipped.value.drivers, text: driverReceipts.value[0]?.title || '' },
    { name: 'Driver inspections', value: shipped.value.dinsp, text: shipped.value.dinspTitle },
    { name: 'Driver vs file', value: shipped.value.drvGap, text: driverReceipts.value[2]?.title || '' },
    { name: 'Fleet', value: shipped.value.fleet, text: fleetReceipts.value[0]?.title || '' },
    { name: 'Vehicle inspections', value: shipped.value.vinsp, text: shipped.value.vinspTitle },
    { name: 'VINs seen', value: `${shipped.value.seenText} · ${shipped.value.seenPct}`, text: shipped.value.seenTitle },
    { name: 'Trailers', value: shipped.value.trailers, text: shipped.value.trailerTitle },
    { name: 'CDL', value: shipped.value.cdl, text: driverReceipts.value[1]?.title || '' },
    { name: 'Vehicle vs file', value: shipped.value.vehGap, text: fleetReceipts.value[2]?.title || '' },
    { name: 'Crash', value: shipped.value.crash, text: crashReceipt.value.title },
    { name: 'Viol', value: shipped.value.viol, text: violReceipt.value.title },
    { name: 'AVG', value: shipped.value.avg, text: avgReceipt.value.title },
    ...cats.value.map(cell => ({
      name: cell.label,
      focus: `category:${cell.label}`,
      value: `${cell.countText} · ${cell.text}`,
      text: cell.title,
    })),
  ]
})

async function syncDialog(isOpen: boolean) {
  await nextTick()
  const el = dialog.value
  if (!el) return
  if (isOpen && !el.open) el.showModal()
  if (!isOpen && el.open) el.close()
  if (isOpen && statExplainFocus.value) {
    await nextTick()
    el.querySelector(`[data-focus="${CSS.escape(statExplainFocus.value)}"]`)?.scrollIntoView({ block: 'center' })
  }
}

function onBackdrop(event: MouseEvent) {
  if (event.target === dialog.value) closeStatExplain()
}

function onNativeClose() {
  if (statExplainOpen.value) closeStatExplain()
}

watch(statExplainOpen, isOpen => { void syncDialog(isOpen) })
onMounted(() => { void syncDialog(statExplainOpen.value) })
onUnmounted(() => { dialog.value?.close() })
</script>

<template>
  <dialog
    ref="dialog"
    class="stat-explain-modal"
    aria-label="What the counts mean"
    @close="onNativeClose"
    @click="onBackdrop"
  >
    <header class="stat-explain-head">
      <div>
        <p class="stat-explain-kicker">Counts and gaps</p>
        <h2>{{ carrier ? `${carrier.name || 'USDOT'} · ${carrier.dot}` : 'What the counts mean' }}</h2>
      </div>
      <button type="button" class="stat-explain-close" aria-label="Close" @click="closeStatExplain">
        <X :size="16" />
      </button>
    </header>
    <div class="stat-explain-body">
      <p class="stat-explain-lead">
        Each figure names the file, the window, and the formula. A blank field stays blank. A tap on a count opens this same receipt, including on a phone.
      </p>
      <dl v-if="carrier" class="stat-explain-list">
        <div
          v-for="row in carrierRows"
          :key="row.focus || row.name"
          class="stat-explain-row"
          :class="{ focus: statExplainFocus === (row.focus || row.name) }"
          :data-focus="row.focus || row.name"
        >
          <dt>{{ row.name }} <b>{{ row.value }}</b></dt>
          <dd>{{ row.text }}</dd>
        </div>
      </dl>
      <dl v-else class="stat-explain-list">
        <div
          v-for="row in generalRows"
          :key="row.name"
          class="stat-explain-row"
          :class="{ focus: statExplainFocus === row.name }"
          :data-focus="row.name"
        >
          <dt>{{ row.name }}</dt>
          <dd>{{ row.text }}</dd>
        </div>
      </dl>
    </div>
  </dialog>
</template>

<style scoped>
.stat-explain-modal {
  padding: 0;
  border: 1px solid var(--omc-line);
  border-radius: 16px;
  width: min(640px, 94vw);
  max-height: min(88dvh, 820px);
  background: var(--omc-surface);
  color: var(--omc-ink);
  box-shadow: 0 24px 80px #102c3644;
}
.stat-explain-modal[open] { display: flex; flex-direction: column; }
.stat-explain-modal::backdrop { background: #102c3688; backdrop-filter: blur(4px); }
.stat-explain-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--omc-line);
}
.stat-explain-kicker {
  margin: 0 0 2px;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--omc-muted);
}
.stat-explain-head h2 { margin: 0; font-size: 18px; letter-spacing: -0.03em; }
.stat-explain-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid #d6e2e6;
  border-radius: 8px;
  background: var(--omc-surface);
  color: #243b46;
  cursor: pointer;
}
.stat-explain-body { overflow: auto; padding: 12px 16px 16px; }
.stat-explain-lead { margin: 0 0 12px; font-size: 13px; line-height: 1.45; color: var(--omc-muted); }
.stat-explain-list { margin: 0; display: flex; flex-direction: column; gap: 10px; }
.stat-explain-row { margin: 0; padding: 6px 8px; border-radius: 8px; }
.stat-explain-row.focus { background: #e7f6f2; }
.stat-explain-row dt {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  font-weight: 750;
}
.stat-explain-row dt b { font-variant-numeric: tabular-nums; }
.stat-explain-row dd { margin: 2px 0 0; font-size: 12.5px; line-height: 1.45; color: #3d5564; }
</style>
