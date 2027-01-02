<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { topLayerOwnsEscape } from '~/composables/useEscapeLayer'
import CarrierRecordRow from '~/components/CarrierRecordRow.vue'
import CompactCarrierRow from '~/components/CompactCarrierRow.vue'
import type { CarrierSearchResult, MeanFilePointPlace, SnapshotOosMarket } from '~/composables/useDuckDB'

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-shipper', name: string): void
  (e: 'open-top'): void
  (e: 'open-event', payload: { kind: 'inspection' | 'crash'; date: string }): void
}>()

const panelEl = ref<HTMLElement | null>(null)
const fit = ref(1)
const fitBox = ref({ width: 0, height: 0 })
const FIT_STEPS = [1.15, 1.12, 1.08, 1.04, 1]

const props = defineProps<{
  carrier: CarrierSearchResult
  vintage?: string | null
  focusQuery?: string
  market?: SnapshotOosMarket | null
  top?: MeanFilePointPlace | null
  split?: boolean
  jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null
  userOpened?: boolean
}>()

const detailsRequested = ref(false)
watch(() => props.carrier.dot, () => { detailsRequested.value = false })
const detailsEnabled = computed(() => !!props.userOpened || detailsRequested.value)
function requestDetails() { detailsRequested.value = true }

const boxStyle = computed(() => ({
  height: props.split ? '50dvh' : '100dvh',
}))

const fitStyle = computed(() => ({
  '--record-fit': String(fit.value),
  width: fitBox.value.width ? `${fitBox.value.width / fit.value}px` : undefined,
}))

let fitObserver: ResizeObserver | undefined
let fitQueued = false
let fitting = false
let prevBodyOverflow = ''

function columnCount(el: Element | null): number {
  if (!el) return 0
  const cols = getComputedStyle(el).gridTemplateColumns
  if (!cols || cols === 'none') return 0
  return cols.split(' ').filter(Boolean).length
}

function measureFitBox(panel: HTMLElement) {
  const slot = panel.querySelector('.record-fit-slot')
  if (!(slot instanceof HTMLElement)) return
  fitBox.value = { width: slot.clientWidth, height: slot.clientHeight }
}

function overflows(panel: HTMLElement): boolean {
  const fitHost = panel.querySelector('.record-fit')
  const body = panel.querySelector('.record-panel-body')
  const nodes = [fitHost, body]
  return nodes.some(node => node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 2)
}

async function fitRecord() {
  const panel = panelEl.value
  if (!panel || fitting) return
  fitting = true
  try {
    fit.value = 1
    await nextTick()
    measureFitBox(panel)
    await nextTick()
    const base = columnCount(panel.querySelector('.scr-body'))
    const slot = panel.querySelector('.record-fit-slot')
    const narrow = slot instanceof HTMLElement && slot.clientWidth < 720
    const steps = narrow ? [1] : FIT_STEPS
    for (const step of steps) {
      fit.value = step
      await nextTick()
      measureFitBox(panel)
      await nextTick()
      const cols = columnCount(panel.querySelector('.scr-body'))
      if (!overflows(panel) && (base === 0 || cols === base)) return
    }
    fit.value = 1
    await nextTick()
    measureFitBox(panel)
  } finally {
    fitting = false
  }
}

function queueFit() {
  if (fitQueued || fitting) return
  fitQueued = true
  requestAnimationFrame(() => {
    fitQueued = false
    void fitRecord()
  })
}

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || props.split) return
  // A dialog, side drawer or sheet above the record closes first; the record stays open.
  if (topLayerOwnsEscape()) return
  emit('close')
}

onMounted(() => {
  prevBodyOverflow = document.body.style.overflow
  if (!props.split) document.body.style.overflow = 'hidden'
  fitObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => queueFit()) : undefined
  if (panelEl.value) fitObserver?.observe(panelEl.value)
  window.addEventListener('resize', queueFit)
  void fitRecord()
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  document.body.style.overflow = prevBodyOverflow
  fitObserver?.disconnect()
  window.removeEventListener('resize', queueFit)
  window.removeEventListener('keydown', onKey)
})

watch(() => [props.carrier.dot, props.split] as const, () => {
  if (typeof document !== 'undefined') {
    document.body.style.overflow = props.split ? prevBodyOverflow : 'hidden'
  }
  queueFit()
})
</script>

<template>
  <Teleport to="body">
    <aside
      ref="panelEl"
      class="record-panel carrier-workspace"
      :class="{ 'record-panel--split': split }"
      :style="boxStyle"
      role="dialog"
      aria-modal="true"
      :aria-label="carrier.name || `USDOT ${carrier.dot}`"
    >
      <div class="record-panel-bar">
        <span class="record-panel-bar-title">{{ carrier.name || `USDOT ${carrier.dot}` }}</span>
        <button
          type="button"
          class="sheet-close"
          title="Close"
          aria-label="Close carrier record"
          @click.stop="emit('close')"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="record-panel-shell">
        <div class="record-panel-row omc-list-scroll">
          <CompactCarrierRow
            :key="carrier.dot"
            open
            :details-enabled="detailsEnabled"
            :carrier="carrier"
            :vintage="vintage"
            :market="market"
            :top="top"
            :query="focusQuery"
            @toggle="emit('close')"
            @open-group="emit('open-group', $event)"
            @open-top="emit('open-top')"
            @open-event="emit('open-event', $event)"
          >
            <template #watch><slot name="watch" /></template>
            <template #tools><slot name="tools" /></template>
          </CompactCarrierRow>
        </div>
        <div class="record-fit-slot">
          <div class="record-fit" :style="fitStyle">
            <div class="record-panel-body">
              <CarrierRecordRow
                :key="carrier.dot"
                headless
                :carrier="carrier"
                :vintage="vintage"
                :market="market"
                :focus-query="focusQuery"
                :jump="jump"
                :details-enabled="detailsEnabled"
                @load-details="requestDetails"
                @open-group="emit('open-group', $event)"
                @open-shipper="emit('open-shipper', $event)"
              />
            </div>
          </div>
        </div>
      </div>
    </aside>
  </Teleport>
</template>

<style scoped>
.record-panel {
  position: fixed;
  z-index: 60;
  inset: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #f7fafb;
}
.record-panel--split {
  bottom: auto;
  border-bottom: 1px solid var(--omc-line);
}
.record-panel-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  min-height: 44px;
  background: var(--omc-surface);
  border-bottom: 1px solid var(--omc-line);
}
.record-panel-bar-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--omc-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sheet-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  min-width: 32px;
  min-height: 32px;
  padding: 0;
  border: 1px solid rgba(185, 60, 60, 0.22);
  border-radius: 999px;
  background: rgba(220, 68, 68, 0.06);
  color: #6b3a3a;
  cursor: pointer;
  flex: none;
}
.sheet-close:hover {
  background: rgba(220, 68, 68, 0.12);
  border-color: rgba(185, 60, 60, 0.32);
  color: #b91c1c;
}
.record-panel-shell {
  width: 100%;
  max-width: min(100%, 1440px);
  margin-inline: auto;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
}
.record-fit-slot {
  flex: none;
  min-height: 0;
  overflow: visible;
}
.record-fit {
  display: flex;
  flex-direction: column;
  zoom: var(--record-fit);
}
.record-panel-row {
  flex: none;
  max-width: 100%;
  background: var(--omc-surface);
  border-bottom: 1px solid var(--omc-line);
}
.record-panel-row :deep(.crow) { border-bottom: 0; width: 100%; }
.record-panel-body { flex: none; overflow: visible; padding: 10px 12px 40px; }
@media (max-width: 720px) {
  .record-panel-bar { padding: 6px 10px; }
  .record-panel-body { padding: 8px 8px 36px; }
}
.record-panel-body :deep(ol.scr-fleet-note) {
  flex-direction: column;
  align-items: stretch;
}
.record-panel-body :deep(ol.scr-fleet-note li) { white-space: normal; }
</style>
