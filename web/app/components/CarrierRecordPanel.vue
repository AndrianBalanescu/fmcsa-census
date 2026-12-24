<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Maximize2, Minimize2, X } from 'lucide-vue-next'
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

const ORIGINAL = 30
const SHEET_KEY = 'omc-record-sheet-vh'
const dragged = ref(ORIGINAL)
const mode = ref<'original' | 'previous' | 'full'>('full')
const frame = ref({ left: 0, width: 0 })
const viewportWidth = ref(0)
const rowBox = ref({ left: 0, width: 0 })
const fit = ref(1)
const panelEl = ref<HTMLElement | null>(null)
const FIT_STEPS = [1.15, 1.12, 1.08, 1.04, 1]
const props = defineProps<{
  carrier: CarrierSearchResult
  vintage?: string | null
  focusQuery?: string
  market?: SnapshotOosMarket | null
  top?: MeanFilePointPlace | null
  split?: boolean
  jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null
}>()
const height = computed(() => props.split ? 50 : mode.value === 'full' ? 100 : mode.value === 'previous' ? dragged.value : ORIGINAL)
const boxStyle = computed(() => ({
  height: `${height.value}vh`,
  left: `${frame.value.left}px`,
  width: frame.value.width ? `${frame.value.width}px` : '100%',
}))
const fitStyle = computed(() => ({
  '--record-fit': String(fit.value),
  width: fitBox.value.width ? `${fitBox.value.width / fit.value}px` : undefined,
  height: fitBox.value.height ? `${fitBox.value.height / fit.value}px` : undefined,
}))
const fitBox = ref({ width: 0, height: 0 })
const rowStyle = computed(() => ({
  marginLeft: `${rowBox.value.left}px`,
  width: rowBox.value.width ? `${rowBox.value.width}px` : '100%',
}))
const railStyle = computed(() => {
  const inset = viewportWidth.value && frame.value.width
    ? Math.max(0, viewportWidth.value - frame.value.left - frame.value.width)
    : 0
  return { right: `${inset + 4}px` }
})
const sizeTitle = computed(() => mode.value === 'full'
  ? (dragged.value === ORIGINAL ? 'Original size' : 'Previous size')
  : 'Full page')
let listObserver: ResizeObserver | undefined
let fitObserver: ResizeObserver | undefined
let fitQueued = false
let fitting = false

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

function place() {
  const main = document.querySelector('.tdot-main-wrap')
  const list = document.querySelector('.omc-list-scroll:not(.record-panel-row)')
  const mainBox = main?.getBoundingClientRect()
  const listBox = list?.getBoundingClientRect()
  viewportWidth.value = window.innerWidth
  frame.value = {
    left: mainBox ? mainBox.left : 0,
    width: mainBox ? mainBox.width : 0,
  }
  rowBox.value = mainBox && listBox
    ? { left: listBox.left - mainBox.left, width: listBox.width }
    : { left: 0, width: 0 }
}

function cycleSize() {
  if (mode.value !== 'full') {
    mode.value = 'full'
    return
  }
  mode.value = dragged.value === ORIGINAL ? 'original' : 'previous'
}

function startResize(event: PointerEvent) {
  const handle = event.currentTarget
  if (!(handle instanceof HTMLElement)) return
  handle.setPointerCapture(event.pointerId)
  const startY = event.clientY
  const startH = height.value
  const move = (e: PointerEvent) => {
    const next = Math.min(85, Math.max(18, Math.round(startH + ((e.clientY - startY) / window.innerHeight) * 100)))
    dragged.value = next
    mode.value = next === ORIGINAL ? 'original' : 'previous'
  }
  const up = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    sessionStorage.setItem(SHEET_KEY, String(dragged.value))
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && !props.split) emit('close')
}

function onPointerDown(event: PointerEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest('.record-panel, .record-panel-rail, .change-modal, .filing-sheet, .omc-expand, .who-open, .inspection-pulse, .scr-ins-modal, .side-list-root')) return
  emit('close')
}

onMounted(() => {
  const saved = Number(sessionStorage.getItem(SHEET_KEY))
  // Remember a dragged height for minimize, but always open the card full page.
  if (saved >= 18 && saved <= 85 && saved !== ORIGINAL) {
    dragged.value = saved
  }
  place()
  listObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { place(); queueFit() }) : undefined
  const main = document.querySelector('.tdot-main-wrap')
  const list = document.querySelector('.omc-list-scroll:not(.record-panel-row)')
  if (main) listObserver?.observe(main)
  if (list) listObserver?.observe(list)
  fitObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => queueFit()) : undefined
  if (panelEl.value) fitObserver?.observe(panelEl.value)
  window.addEventListener('resize', place)
  window.addEventListener('resize', queueFit)
  void fitRecord()
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onPointerDown, true)
})
onBeforeUnmount(() => {
  listObserver?.disconnect()
  fitObserver?.disconnect()
  window.removeEventListener('resize', place)
  window.removeEventListener('resize', queueFit)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onPointerDown, true)
})

watch(() => [props.carrier.dot, height.value, mode.value] as const, () => { queueFit() })
</script>

<template>
  <Teleport to="body">
    <aside ref="panelEl" class="record-panel carrier-workspace" :style="boxStyle" role="dialog" aria-modal="false" :aria-label="carrier.name || `USDOT ${carrier.dot}`">
      <div class="record-panel-row omc-list-scroll" :style="rowStyle">
        <CompactCarrierRow
          :key="carrier.dot"
          open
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
          @open-group="emit('open-group', $event)"
          @open-shipper="emit('open-shipper', $event)"
        />
      </div>
      </div>
      </div>
      <span class="record-panel-edge record-panel-edge-left" aria-hidden="true" />
      <span class="record-panel-edge record-panel-edge-right" aria-hidden="true" />
      <span class="record-panel-edge record-panel-edge-bottom" aria-hidden="true" />
      <div class="record-panel-resize" role="separator" aria-orientation="horizontal" aria-label="Drag to resize the carrier sheet" @pointerdown="startResize">
        <span class="record-panel-grip" aria-hidden="true" />
        <button type="button" class="sheet-edge" :title="sizeTitle" :aria-pressed="mode === 'full'" @pointerdown.stop @click.stop="cycleSize">
          <Minimize2 v-if="mode === 'full'" class="w-3.5 h-3.5" />
          <Maximize2 v-else class="w-3.5 h-3.5" />
        </button>
        <button type="button" class="sheet-edge sheet-close" title="Close" aria-label="Close the carrier sheet" @pointerdown.stop @click.stop="emit('close')">
          <X class="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
    <div class="record-panel-rail" :style="railStyle">
      <button type="button" class="sheet-edge" :title="sizeTitle" :aria-pressed="mode === 'full'" @click.stop="cycleSize">
        <Minimize2 v-if="mode === 'full'" class="w-3.5 h-3.5" />
        <Maximize2 v-else class="w-3.5 h-3.5" />
      </button>
      <button type="button" class="sheet-edge sheet-close" title="Close" aria-label="Close the carrier sheet" @click.stop="emit('close')">
        <X class="w-3.5 h-3.5" />
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.record-panel {
  position: fixed;
  z-index: 60;
  top: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-top: 14px;
  background: #f7fafb;
  border-bottom: 1px solid var(--omc-line);
  box-shadow: 0 12px 32px rgba(16, 44, 54, 0.16);
}
.sheet-edge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  min-width: 0;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--omc-line);
  border-radius: 999px;
  background: var(--omc-surface);
  color: #3d5564;
  box-shadow: 0 1px 3px rgba(16, 44, 54, 0.16);
  cursor: pointer;
}
.sheet-edge:hover { background: #d7efe8; color: #126c61; }
.sheet-edge[aria-pressed="true"] { background: #d1fae5; color: #065f46; }
.sheet-edge.sheet-close {
  background: rgba(220, 68, 68, 0.06);
  border-color: rgba(185, 60, 60, 0.18);
  color: #6b3a3a;
  box-shadow:
    0 1px 3px rgba(16, 44, 54, 0.12),
    inset 0 1px 3px rgba(185, 45, 45, 0.14);
}
.sheet-edge.sheet-close:hover {
  background: rgba(220, 68, 68, 0.12);
  border-color: rgba(185, 60, 60, 0.28);
  color: #b91c1c;
  box-shadow:
    0 1px 3px rgba(16, 44, 54, 0.14),
    inset 0 1px 4px rgba(185, 45, 45, 0.2);
}
.record-fit-slot {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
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
.record-panel-body { flex: 1 1 auto; overflow: auto; min-height: 0; height: 100%; padding: 8px 12px 22px; }
.record-panel-edge {
  position: absolute;
  z-index: 4;
  pointer-events: none;
}
.record-panel-edge-left,
.record-panel-edge-right {
  top: 0;
  bottom: 0;
  width: 2px;
  background: repeating-linear-gradient(180deg, var(--omc-mark) 0 10px, #0e242c 10px 26px);
}
.record-panel-edge-left { left: 0; }
.record-panel-edge-right { right: 0; }
.record-panel-edge-bottom {
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: repeating-linear-gradient(90deg, var(--omc-mark) 0 10px, #0e242c 10px 26px);
}
.record-panel-rail {
  position: fixed;
  top: 50%;
  z-index: 61;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transform: translateY(-50%);
  pointer-events: none;
}
@media (max-width: 720px) {
  .record-panel {
    left: 0 !important;
    width: 100% !important;
  }
  .record-panel-row {
    width: 100% !important;
    margin-left: 0 !important;
    max-height: 42vh;
    overflow: auto;
  }
  .record-panel-rail { display: none; }
  .record-panel-body { padding: 8px 8px 28px; }
}
.record-panel-rail .sheet-edge,
.record-panel-resize .sheet-edge { pointer-events: auto; }
.record-panel-resize {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 22px;
  cursor: ns-resize;
  touch-action: none;
}
.record-panel-grip {
  width: 42px;
  height: 4px;
  border-radius: 999px;
  background: var(--omc-slate-400);
}
.record-panel-body :deep(ol.scr-fleet-note) {
  flex-direction: column;
  align-items: stretch;
}
.record-panel-body :deep(ol.scr-fleet-note li) { white-space: normal; }
</style>
