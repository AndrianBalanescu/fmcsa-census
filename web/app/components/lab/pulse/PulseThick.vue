<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getHistoryRunLengths, type HistoryOosRun } from '~/composables/useDuckDB'
import { MONTHS } from './pulseDays'
import { getPulseDayCounts, type ThickDay } from './usePulseBreakdown'

const props = defineProps<{ dot: number }>()
const emit = defineEmits<{ (e: 'select-window', range: { start: number; end: number } | null): void }>()

const DAY = 86_400_000
type Grain = 'day' | 'week' | 'month' | 'auto'
// For each grain: three zoom presets (visible bucket count) and the step moved by ‹ ›.
const GRAINS: { id: Grain; label: string; presets: { label: string; vis: number; unit: number; zoomSlices?: number }[] }[] = [
  { id: 'day', label: 'Days', presets: [
    { label: '30d', vis: 30, unit: 1 }, { label: '60d', vis: 60, unit: 1 }, { label: '90d', vis: 90, unit: 1 },
  ] },
  { id: 'week', label: 'Weeks', presets: [
    { label: '12w', vis: 12, unit: 7 }, { label: '26w', vis: 26, unit: 7 }, { label: '52w', vis: 52, unit: 7 },
  ] },
  { id: 'month', label: 'Months', presets: [
    { label: '12m', vis: 12, unit: 30 }, { label: '24m', vis: 24, unit: 30 }, { label: '36m', vis: 36, unit: 30 },
  ] },
  { id: 'auto', label: 'Candles', presets: [
    { label: 'Wide', vis: 8, unit: 0, zoomSlices: 24 }, { label: 'Medium', vis: 15, unit: 0, zoomSlices: 60 }, { label: 'Fine', vis: 24, unit: 0, zoomSlices: 120 },
  ] },
]

const grain = ref<Grain>('auto')
const presetIdx = ref(1)
const fitAll = ref(false)
const offset = ref(0)
const days = ref<ThickDay[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const picked = ref<number | null>(null)
const hovered = ref<number | null>(null)
const runs = ref<{ v: HistoryOosRun; d: HistoryOosRun } | null>(null)
const isNarrow = ref(false)
let mediaQ: MediaQueryList | null = null
const onMedia = () => { isNarrow.value = !!mediaQ?.matches }
let req = 0

function startOfDate(ymd: number) {
  const s = String(ymd)
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8))
}
function ymdNum(ms: number) { const d = new Date(ms); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate() }
function iso(ms: number) { return new Date(ms).toISOString().slice(0, 10) }
function shortDate(ms: number) { const d = new Date(ms); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}` }

const axis = computed(() => {
  if (!days.value.length) return null
  const t0 = startOfDate(days.value[0]!.date)
  const last = days.value[days.value.length - 1]!.date
  const tLastEnd = startOfDate(last) + DAY
  const now = new Date()
  const todayEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY
  const span = Math.max(DAY, tLastEnd - t0)
  const spanDays = Math.max(1, Math.round(span / DAY))
  return { t0, tLastEnd, last, span, spanDays, inactiveDays: Math.max(0, Math.round((Math.max(tLastEnd, todayEnd) - tLastEnd) / DAY)) }
})

const grainMeta = computed(() => GRAINS.find(g => g.id === grain.value)!)
const preset = computed(() => grainMeta.value.presets[Math.min(presetIdx.value, grainMeta.value.presets.length - 1)]!)
const maxVisibleCount = computed(() => {
  if (fitAll.value) return Math.max(1, allBuckets.value.length)
  return Math.min(preset.value.vis, Math.max(1, allBuckets.value.length))
})

const allBuckets = computed(() => {
  const ax = axis.value
  if (!ax) return [] as { i: number; start: number; end: number; rows: number; clean: number; viol: number; oos: number; other: number; vOos: number; dOos: number }[]
  const g = grain.value
  const bounds: { start: number; end: number }[] = []
  if (g === 'day') {
    for (let t = ax.t0; t < ax.tLastEnd; t += DAY) bounds.push({ start: t, end: Math.min(t + DAY, ax.tLastEnd) })
  } else if (g === 'week') {
    const first = new Date(ax.t0)
    const mondayOffset = (first.getUTCDay() + 6) % 7
    const firstMonday = ax.t0 - mondayOffset * DAY
    for (let t = firstMonday; t < ax.tLastEnd; t += 7 * DAY) {
      bounds.push({ start: Math.max(ax.t0, t), end: Math.min(t + 7 * DAY, ax.tLastEnd) })
    }
  } else if (g === 'month') {
    const startDate = new Date(ax.t0)
    let y = startDate.getUTCFullYear(), m = startDate.getUTCMonth()
    for (let guard = 0; guard < 400; guard++) {
      const ms = Date.UTC(y, m, 1)
      if (ms >= ax.tLastEnd) break
      bounds.push({ start: Math.max(ax.t0, ms), end: Date.UTC(y, m + 1, 1) > ax.tLastEnd ? ax.tLastEnd : Date.UTC(y, m + 1, 1) })
      m += 1
      if (m === 12) { m = 0; y += 1 }
    }
  } else {
    const slices = preset.value.zoomSlices || 60
    const count = Math.max(1, Math.min(slices, ax.spanDays))
    const size = ax.span / count
    for (let i = 0; i < count; i++) bounds.push({ start: ax.t0 + i * size, end: i === count - 1 ? ax.tLastEnd : ax.t0 + (i + 1) * size })
  }
  const out = bounds.map((b, i) => ({ i, start: b.start, end: b.end, rows: 0, clean: 0, viol: 0, oos: 0, other: 0, vOos: 0, dOos: 0 }))
  // Each history date lands in exactly one bucket (binary search by date start), never double counted.
  for (const d of days.value) {
    const t = startOfDate(d.date)
    if (t < ax.t0 || t >= ax.tLastEnd) continue
    let lo = 0, hi = out.length - 1, hit = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (t < out[mid]!.start) hi = mid - 1
      else if (t >= out[mid]!.end) lo = mid + 1
      else { hit = mid; break }
    }
    if (hit < 0) continue
    const s = out[hit]!
    s.rows += d.rows; s.clean += d.clean; s.viol += d.violOnly; s.oos += d.oos; s.other += d.other; s.vOos += d.vOos; s.dOos += d.dOos
  }
  return out
})

const visible = computed(() => allBuckets.value.slice(offset.value, offset.value + maxVisibleCount.value))
const maxRows = computed(() => Math.max(1, ...visible.value.map(b => b.rows)))
const shownTotals = computed(() => visible.value.reduce((s, b) => ({
  rows: s.rows + b.rows, clean: s.clean + b.clean, viol: s.viol + b.viol, oos: s.oos + b.oos,
  other: s.other + b.other, vOos: s.vOos + b.vOos, dOos: s.dOos + b.dOos,
}), { rows: 0, clean: 0, viol: 0, oos: 0, other: 0, vOos: 0, dOos: 0 }))
const activeIndex = computed(() => hovered.value ?? picked.value)
const active = computed(() => activeIndex.value != null ? allBuckets.value[activeIndex.value] || null : null)
const canBack = computed(() => offset.value > 0)
const canFwd = computed(() => offset.value + maxVisibleCount.value < allBuckets.value.length)
const showInactive = computed(() => !!axis.value && axis.value.inactiveDays > 0 && offset.value + maxVisibleCount.value >= allBuckets.value.length)
const stackedNums = computed(() => maxVisibleCount.value > 12 || isNarrow.value)
const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${Math.max(1, visible.value.length)}, minmax(0, 1fr))${showInactive.value ? ' 40px' : ''}`,
}))
const step = computed(() => Math.max(1, Math.round(maxVisibleCount.value / 2)))
const maxOffset = computed(() => Math.max(0, allBuckets.value.length - maxVisibleCount.value))
const inactiveTitle = computed(() => {
  const ax = axis.value
  if (!ax) return ''
  return `${iso(startOfDate(ax.last))} is the newest history row. ${ax.inactiveDays.toLocaleString('en-US')} calendar days after it have no row in this snapshot.`
})

function jumpNewest() { offset.value = Math.max(0, allBuckets.value.length - maxVisibleCount.value) }
function pan(dir: -1 | 1) {
  offset.value = Math.max(0, Math.min(maxOffset.value, offset.value + dir * step.value))
  hovered.value = null
}
function setGrain(id: Grain) {
  grain.value = id
  presetIdx.value = 1
  fitAll.value = false
  picked.value = null
  hovered.value = null
  emit('select-window', null)
  jumpNewest()
}
function setPreset(i: number) {
  presetIdx.value = i
  fitAll.value = false
  picked.value = null
  hovered.value = null
  emit('select-window', null)
  jumpNewest()
}
function toggleAll() {
  fitAll.value = !fitAll.value
  offset.value = 0
  picked.value = null
  hovered.value = null
}
function onScrub(e: Event) {
  offset.value = Math.max(0, Math.min(maxOffset.value, Number((e.target as HTMLInputElement).value)))
  hovered.value = null
}
function clickBucket(b: { i: number; start: number; end: number }) {
  if (picked.value === b.i) { picked.value = null; emit('select-window', null); return }
  picked.value = b.i
  emit('select-window', { start: ymdNum(b.start), end: ymdNum(b.end - DAY) })
}
function rangeText(b: { start: number; end: number }) {
  const a = iso(b.start), z = iso(b.end - DAY)
  return a === z ? a : `${a} → ${z}`
}
function sliceText(b: { start: number; end: number; rows: number; clean: number; viol: number; oos: number; other: number }) {
  const other = b.other ? ` · ${b.other} other/blank` : ''
  return `${rangeText(b)}: ${b.rows} rows · ${b.clean} clean · ${b.viol} violation without OOS · ${b.oos} OOS${other}`
}
function shortNum(n: number) { return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n) }
function pct(n: number, total: number) { return total ? `${Math.round(n / total * 100)}%` : '0%' }
function barHeight(b: { rows: number }) { return b.rows ? Math.max(4, Math.round(b.rows / maxRows.value * 96)) : 0 }
function barWidth(b: { rows: number }) {
  const maxW = visible.value.length > 30 ? 16 : 24
  return b.rows ? Math.min(maxW, Math.round(6 + (maxW - 6) * Math.sqrt(b.rows / maxRows.value))) : 0
}
function sliceLabel(b: { start: number; end: number }, k: number) {
  const stride = Math.max(1, Math.ceil(visible.value.length / (isNarrow.value ? 5 : 12)))
  if (k % stride !== 0) return ''
  if (grain.value === 'month') {
    const d = new Date(b.start)
    return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`
  }
  return shortDate(b.start)
}

watch(() => props.dot, async () => {
  const mine = ++req
  loading.value = true; error.value = null; picked.value = null; hovered.value = null; runs.value = null; days.value = []
  try {
    const found = await getPulseDayCounts(props.dot)
    if (mine !== req) return
    days.value = found
    jumpNewest()
  } catch (e) {
    if (mine !== req) return
    error.value = e instanceof Error ? e.message : String(e)
  }
  if (mine !== req) return
  loading.value = false
  getHistoryRunLengths(props.dot).then(v => {
    if (mine !== req || !v) return
    runs.value = { v: v.vehicleClear, d: v.driverClear }
  }).catch(() => {})
}, { immediate: true })

onMounted(() => {
  mediaQ = window.matchMedia('(max-width: 640px)')
  onMedia()
  mediaQ.addEventListener('change', onMedia)
  if (isNarrow.value) presetIdx.value = 0
})
onBeforeUnmount(() => mediaQ?.removeEventListener('change', onMedia))
</script>

<template>
  <div class="pt">
    <div v-if="runs" class="pt-runs" title="Consecutive history rows with no vehicle OOS / no driver OOS. Computed from rows, not calendar days.">
      <span><b>{{ runs.v.count }}</b> without vehicle OOS</span>
      <span><b>{{ runs.d.count }}</b> without driver OOS</span>
    </div>

    <div class="pt-controls">
      <div class="pt-group" role="group" aria-label="Grouping">
        <button v-for="g in GRAINS" :key="g.id" type="button" :aria-pressed="grain === g.id" @click="setGrain(g.id)">{{ g.label }}</button>
      </div>
      <div class="pt-group" role="group" aria-label="Window size">
        <button v-for="(p, i) in grainMeta.presets" :key="p.label" type="button" :aria-pressed="!fitAll && presetIdx === i" @click="setPreset(i)">{{ p.label }}</button>
        <button type="button" :aria-pressed="fitAll" title="Fit the whole span on screen" @click="toggleAll">All</button>
      </div>
      <div class="pt-group pt-pan">
        <button type="button" :disabled="!canBack || fitAll" aria-label="Earlier" @click="pan(-1)">‹</button>
        <span v-if="axis && visible.length" class="pt-window">{{ iso(visible[0]!.start) }} → {{ iso(visible[visible.length - 1]!.end - DAY) }}</span>
        <button type="button" :disabled="!canFwd || fitAll" aria-label="Later" @click="pan(1)">›</button>
        <button type="button" class="pt-latest" title="Jump to the newest inspection rows" @click="fitAll = false; jumpNewest()">Newest</button>
        <span v-if="axis && axis.inactiveDays > 0" class="pt-inactive" :title="inactiveTitle">{{ axis.inactiveDays.toLocaleString('en-US') }}d inactive</span>
      </div>
    </div>
    <input
      v-if="maxOffset > 0 && !fitAll" type="range" class="pt-scrub" aria-label="Move along history"
      :min="0" :max="maxOffset" :value="Math.min(offset, maxOffset)" @input="onScrub"
    >

    <p v-if="loading" role="status">Loading…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!axis" role="status">No inspection events in this snapshot.</p>
    <template v-else>
      <div class="pt-detail" aria-live="polite">
        <template v-if="active">
          <div class="ptd-head"><b>{{ rangeText(active) }}</b><span>{{ active.rows.toLocaleString('en-US') }} rows</span></div>
          <div class="ptd-row">
            <span class="c">Clean <b>{{ active.clean.toLocaleString('en-US') }}</b><small>{{ pct(active.clean, active.rows) }}</small></span>
            <span class="v">Viol, no OOS <b>{{ active.viol.toLocaleString('en-US') }}</b><small>{{ pct(active.viol, active.rows) }}</small></span>
            <span class="o">Any OOS <b>{{ active.oos.toLocaleString('en-US') }}</b><small>{{ pct(active.oos, active.rows) }}</small></span>
            <span v-if="active.other" class="x">Other / blank <b>{{ active.other.toLocaleString('en-US') }}</b><small>{{ pct(active.other, active.rows) }}</small></span>
          </div>
          <p class="ptd-sub">Truck OOS {{ active.vOos.toLocaleString('en-US') }} · Driver OOS {{ active.dOos.toLocaleString('en-US') }} · Click to {{ picked === active.i ? 'clear this filter' : 'filter the history rows below' }}.</p>
        </template>
        <template v-else>
          <div class="ptd-head"><b>Drawn window</b><span>{{ shownTotals.rows.toLocaleString('en-US') }} rows across {{ visible.length }} {{ grain === 'auto' ? 'columns' : grainMeta.label.toLowerCase() }}</span></div>
          <div class="ptd-row">
            <span class="c">Clean <b>{{ shownTotals.clean.toLocaleString('en-US') }}</b></span>
            <span class="v">Viol, no OOS <b>{{ shownTotals.viol.toLocaleString('en-US') }}</b></span>
            <span class="o">Any OOS <b>{{ shownTotals.oos.toLocaleString('en-US') }}</b></span>
            <span v-if="shownTotals.other" class="x">Other / blank <b>{{ shownTotals.other.toLocaleString('en-US') }}</b></span>
          </div>
          <p class="ptd-sub">
            <template v-if="axis.inactiveDays > 0">No history rows after {{ iso(startOfDate(axis.last)) }} · {{ axis.inactiveDays.toLocaleString('en-US') }} inactive days in gray. </template>
            Point at or tap a candle for its counts.
          </p>
        </template>
      </div>

      <div class="pt-scroll">
        <div class="pt-track" :style="{ minWidth: `${Math.max(visible.length * (fitAll ? 4 : 22), 280)}px` }">
          <div v-if="maxVisibleCount <= 60" class="pt-nums" :style="gridStyle">
            <span v-for="b in visible" :key="b.i" class="pt-numcol" :class="{ stack: stackedNums }" :title="sliceText(b)">
              <template v-if="stackedNums"><i class="o">{{ b.oos ? shortNum(b.oos) : '·' }}</i><i class="v">{{ b.viol ? shortNum(b.viol) : '·' }}</i><i class="c">{{ b.clean ? shortNum(b.clean) : '·' }}</i></template>
              <template v-else><i class="c">{{ shortNum(b.clean) }}</i></template>
            </span>
            <span v-if="showInactive" class="pt-numcol pt-numgap" aria-hidden="true">·</span>
          </div>
          <div class="pt-bars" :style="gridStyle" role="group" aria-label="Inspections over time, oldest to newest">
            <button
              v-for="b in visible" :key="b.i" type="button" class="pt-barbtn"
              :class="{ on: active?.i === b.i, pinned: picked === b.i }"
              :title="sliceText(b)" :aria-label="sliceText(b)" :aria-pressed="picked === b.i"
              @mouseenter="hovered = b.i" @mouseleave="hovered = null"
              @focus="hovered = b.i" @blur="hovered = null"
              @click="clickBucket(b)"
            >
              <span class="pt-stack" :style="{ height: `${barHeight(b)}px`, width: `${barWidth(b)}px` }">
                <i v-if="b.oos" class="o" :style="{ flex: b.oos }" />
                <i v-if="b.viol" class="v" :style="{ flex: b.viol }" />
                <i v-if="b.clean" class="c" :style="{ flex: b.clean }" />
                <i v-if="b.other" class="x" :style="{ flex: b.other }" />
              </span>
            </button>
            <span v-if="showInactive" class="pt-gap" :title="inactiveTitle" :aria-label="inactiveTitle">
              <span>inactive {{ axis.inactiveDays.toLocaleString('en-US') }}d</span>
            </span>
          </div>
          <div class="pt-dates" :style="gridStyle" aria-hidden="true">
            <span v-for="(b, k) in visible" :key="b.i">{{ sliceLabel(b, k) }}</span>
            <span v-if="showInactive" class="pt-dategap">today</span>
          </div>
        </div>
      </div>
      <p class="pt-legend">
        <span class="c">Clean</span> · <span class="v">Violation, no OOS</span> · <span class="o">Any OOS</span><template v-if="shownTotals.other"> · <span class="x">Other / blank</span></template>
        · {{ maxVisibleCount <= 60 ? (stackedNums ? 'numbers top-to-bottom match the bar (OOS, viol, clean).' : 'numbers above bars are clean rows.') : 'labels hidden for All; point at any candle to read it.' }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.pt { padding: 8px 10px; border-top: 1px solid #e3eaed; }
.pt-runs { display: flex; flex-wrap: wrap; gap: 14px; font-size: 11px; color: #1e333c; margin-bottom: 6px; }
.pt-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-bottom: 4px; }
.pt-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.pt button { min-height: 24px; padding: 0 8px; border: 1px solid #d6e2e6; border-radius: 5px; background: #fff; font-size: 11px; font-weight: 650; color: #344f5c; cursor: pointer; }
.pt-group button[aria-pressed="true"] { background: #142830; border-color: #142830; color: #fff; }
.pt-pan { margin-left: auto; }
.pt-pan button:disabled { opacity: .35; cursor: default; }
.pt-window { font-size: 11px; color: #4b5f6b; font-variant-numeric: tabular-nums; }
.pt-latest { font-weight: 600; }
.pt-inactive { padding: 2px 6px; border-radius: 4px; background: #e9ecee; color: #5c6b73; font-size: 10px; font-weight: 650; font-variant-numeric: tabular-nums; }
.pt-scrub { width: 100%; height: 18px; margin: 0 0 4px; accent-color: #0f766e; cursor: pointer; }
.pt-detail { background: #f6f9fa; border: 1px solid #e3eaed; border-radius: 6px; padding: 6px 10px; margin-bottom: 6px; }
.ptd-head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px; font-size: 12px; color: #142830; font-variant-numeric: tabular-nums; }
.ptd-row { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 4px; font-size: 11px; font-variant-numeric: tabular-nums; }
.ptd-row span { font-weight: 600; }
.ptd-row b { font-size: 16px; margin: 0 3px 0 4px; color: inherit; }
.ptd-row small { font-weight: 500; opacity: .75; }
.c { color: #1f7a5a; } .v { color: #b8860b; } .o { color: #c94b5d; } .x { color: #6b7a83; }
.ptd-sub { margin: 4px 0 0; font-size: 10px; color: #687a86; }
.pt-scroll { overflow-x: auto; touch-action: pan-x; -webkit-overflow-scrolling: touch; }
.pt-track { width: 100%; }
.pt-nums { display: grid; align-items: end; }
.pt-numcol { display: flex; flex-direction: row; justify-content: center; gap: 2px; font-style: normal; font-size: 9px; line-height: 12px; font-variant-numeric: tabular-nums; }
.pt-numcol.stack { flex-direction: column; align-items: center; gap: 0; }
.pt-numcol i { font-style: normal; }
.pt-bars { display: grid; align-items: end; height: 104px; border-bottom: 1px solid #d6e2e6; }
.pt-barbtn { display: flex; align-items: flex-end; justify-content: center; min-width: 0; min-height: 0; height: 100%; padding: 0; border: 0; border-radius: 3px 3px 0 0; background: transparent; box-shadow: none; cursor: pointer; }
.pt-stack { display: flex; flex-direction: column; border-radius: 2px 2px 0 0; overflow: hidden; }
.pt-stack i { display: block; min-height: 1px; }
.pt-stack i.c { background: #6fbf9d; } .pt-stack i.v { background: #e5b53d; }
.pt-stack i.o { background: #d97885; } .pt-stack i.x { background: #b9c3c8; }
.pt-barbtn.on { background: rgba(15, 118, 110, .08); }
.pt-barbtn.pinned { background: #e7f6f2; outline: 1px solid #0f766e; }
.pt-gap { display: flex; align-items: center; justify-content: center; height: 96px; align-self: end; border-radius: 4px; background: repeating-linear-gradient(135deg, #eceff1 0 4px, #dfe4e7 4px 8px); color: #5c6b73; cursor: help; }
.pt-gap span { writing-mode: vertical-rl; font-size: 9px; font-weight: 700; letter-spacing: .02em; white-space: nowrap; }
.pt-numgap { color: #9aa8b0; }
.pt-dates { display: grid; margin-top: 3px; font-size: 9px; color: #8b9aa3; }
.pt-dates span { text-align: center; white-space: nowrap; overflow: visible; }
.pt-dategap { font-weight: 700; color: #6b7a83; }
.pt-legend { margin: 6px 0 0; font-size: 10px; color: #687a86; }
</style>
