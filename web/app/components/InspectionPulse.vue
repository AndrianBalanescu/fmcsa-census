<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
import { getCarrierInspectionPulse, type InspectionPulseDay } from '~/composables/useInspectionPulse'
import { getClearRunPlaces, getHistoryRunLengths, historyRunsReady, whenHistoryRunsReady, type HistoryOosRun, type HistoryRunSpan, type RunPlace } from '~/composables/useDuckDB'
import { formatDate } from '~/composables/useCarrierPresentation'
const props = defineProps<{ dot: number; compact?: boolean; tall?: boolean; lastInsp?: string | null; lastCrash?: string | null; places?: boolean }>()
const emit = defineEmits<{
  (e: 'select-window', range: { start: number; end: number } | null): void
  (e: 'open-event', kind: 'inspection' | 'crash'): void
  (e: 'activate'): void
}>()
const days = ref<InspectionPulseDay[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
type OosKind = 'vclear' | 'voos' | 'dclear' | 'doos'
const emptyRun = (): HistoryOosRun => ({ count: 0, span: null })
const vehicleClear = ref<HistoryOosRun>(emptyRun())
const vehicleOos = ref<HistoryOosRun>(emptyRun())
const driverClear = ref<HistoryOosRun>(emptyRun())
const driverOos = ref<HistoryOosRun>(emptyRun())
const vehicleNow = ref(0)
const driverNow = ref(0)
const vehiclePlace = ref<RunPlace | null>(null)
const driverPlace = ref<RunPlace | null>(null)
const placeState = ref<'idle' | 'loading' | 'ready'>('idle')
const picked = ref<number | OosKind | null>(null)
const activeDay = ref<{start:number;end:number;inspections:number;oosEvents:number;withoutOos:number} | null>(null)
const totals = computed(() => days.value.reduce((a,d) => ({ inspections:a.inspections+d.inspections, oos:a.oos+d.oosEvents }),{inspections:0,oos:0}))
const maxDay = computed(() => Math.max(1,...days.value.map(d=>d.inspections)))
// All view: 120 equal slices from the first inspection through today.
// Days view: one column per calendar day, 120 days wide. Arrows move 30 days.
const BUCKETS = 120
const DAY_MS = 86_400_000
const DAY_WINDOW = 120
const DAY_STEP = 30
const mode = ref<'all' | 'day'>('all')
const dayStart = ref(0)
function toDateNum(v:number){const s=String(v);return Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6,8))}
function todayUtc(){const n=new Date();return Date.UTC(n.getUTCFullYear(),n.getUTCMonth(),n.getUTCDate())}
const fullAxis = computed(() => {
  if (!days.value.length) return null
  const t0 = toDateNum(days.value[0]!.date)
  const last = toDateNum(days.value[days.value.length - 1]!.date)
  const t1 = Math.max(last, todayUtc())
  return { t0, last, t1, span: Math.max(1, t1 - t0) }
})
function clampDayStart(start: number) {
  const full = fullAxis.value
  if (!full) return start
  const maxStart = Math.max(full.t0, full.t1 - DAY_WINDOW * DAY_MS)
  return Math.min(maxStart, Math.max(full.t0, start))
}
const axis = computed(() => {
  const full = fullAxis.value
  if (!full || mode.value !== 'day') return full
  const t0 = clampDayStart(dayStart.value)
  const t1 = Math.min(full.t1, t0 + DAY_WINDOW * DAY_MS)
  return { t0, last: full.last, t1, span: Math.max(1, t1 - t0) }
})
const columnCount = computed(() => {
  if (!axis.value || mode.value !== 'day') return BUCKETS
  return Math.max(1, Math.round(axis.value.span / DAY_MS))
})
const canPanBack = computed(() => !!fullAxis.value && mode.value === 'day' && dayStart.value > fullAxis.value.t0 + DAY_MS)
const canPanForward = computed(() => {
  const full = fullAxis.value
  return !!full && mode.value === 'day' && dayStart.value + DAY_WINDOW * DAY_MS < full.t1 - DAY_MS
})
const buckets = computed(() => {
  if (!axis.value) return [] as {start:number;end:number;inspections:number;oosEvents:number;withoutOos:number}[]
  const { t0, t1, span } = axis.value
  const count = columnCount.value
  const step = mode.value === 'day' ? DAY_MS : span / count
  const out = Array.from({length:count}, (_,i)=>({start:t0+i*step,end:i===count-1?t1:t0+(i+1)*step,inspections:0,oosEvents:0,withoutOos:0}))
  for (const d of days.value) {
    const t = toDateNum(d.date)
    if (t < t0 || t > t1) continue
    const i = Math.min(count-1, Math.max(0, Math.floor((t - t0) / step)))
    out[i]!.inspections += d.inspections; out[i]!.oosEvents += d.oosEvents; out[i]!.withoutOos += d.withoutOos
  }
  return out
})
function showAll() {
  mode.value = 'all'
  picked.value = null
  activeDay.value = null
  emit('select-window', null)
}
function showDays(focusEnd?: number) {
  const full = fullAxis.value
  if (!full) return
  mode.value = 'day'
  picked.value = null
  activeDay.value = null
  const end = focusEnd ?? full.t1
  dayStart.value = clampDayStart(end - DAY_WINDOW * DAY_MS)
  emit('select-window', null)
}
function pan(dir: -1 | 1) {
  if (mode.value !== 'day') showDays()
  dayStart.value = clampDayStart(dayStart.value + dir * DAY_STEP * DAY_MS)
  picked.value = null
  activeDay.value = null
  emit('select-window', null)
}
function openDaysAt(endMs: number) {
  if (mode.value === 'day') showAll()
  else showDays(endMs)
}
const monthName = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const yearMarks = computed(() => {
  if (!axis.value) return [] as {label:string;pct:number}[]
  const { t0, t1, span } = axis.value
  const marks: {label:string;pct:number}[] = []
  if (mode.value === 'day') {
    let y = new Date(t0).getUTCFullYear()
    let m = new Date(t0).getUTCMonth()
    for (let guard = 0; guard < 8; guard++) {
      const t = Date.UTC(y, m, 1)
      if (t > t1) break
      if (t >= t0) marks.push({ label: monthName[m] || '', pct: ((t - t0) / span) * 100 })
      m += 1
      if (m === 12) { m = 0; y += 1 }
    }
    return marks
  }
  for (let y = new Date(t0).getUTCFullYear(); y <= new Date(t1).getUTCFullYear(); y++) {
    const t = Date.UTC(y, 0, 1)
    marks.push({ label: String(y).slice(2), pct: t <= t0 ? 0 : ((t - t0) / span) * 100 })
  }
  return marks
})
const maxBucket = computed(() => Math.max(1,...buckets.value.map(b=>b.inspections)))
function bucketLabel(b:{start:number;end:number}){const f=(t:number)=>new Date(t).toISOString().slice(0,10);return b.end - b.start <= DAY_MS + 1000 ? f(b.start) : `${f(b.start)} → ${f(b.end)}`}
function bucketDescription(b:{start:number;end:number;inspections:number;withoutOos:number;oosEvents:number}){return `${bucketLabel(b)}: ${b.inspections} inspections · ${b.withoutOos} without recorded OOS · ${b.oosEvents} with recorded OOS`}
const pulseImageLabel = computed(() => `Inspection history, ${totals.value.inspections.toLocaleString('en-US')} rows across ${buckets.value.length} equal time slices, oldest to newest.`)
// Compact rows show the chart as one image; the click target is the stage and the slot.
function bucketShort(b:{start:number;end:number;inspections:number;oosEvents:number}){return `${bucketLabel(b)} · ${b.inspections} insp · ${b.oosEvents} OOS`}
const inspLabel = computed(() => formatDate(props.lastInsp, 'none'))
const crashLabel = computed(() => formatDate(props.lastCrash, 'none'))
function shortYear(label: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(label) ? label.slice(2) : label
}
function dateLabel(value:number){const s=String(value);return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`}
function description(d:InspectionPulseDay){return `${dateLabel(d.date)}: ${d.inspections} inspections · ${d.withoutOos} without recorded OOS · ${d.oosEvents} with recorded OOS`}
const runTitle = 'Consecutive inspection rows in the history file. A day with no inspection is not a row: it does not add to the run and it does not break it. A blank OOS count counts as zero. Vehicle is the vehicle OOS total. Driver is the driver OOS total. A green bar is no recorded OOS of any kind, so a violation with no OOS stays green. The dates are the first and last row. When several runs share the length, this is the one that ends latest.'
function spanText(span: HistoryRunSpan) {
  const a = dateLabel(span.start)
  const b = dateLabel(span.end)
  return a === b ? a : `${a}–${b}`
}
function markBox(span: HistoryRunSpan | null): { left: string; width: string } | null {
  if (!span || !axis.value) return null
  const { t0, t1, span: width } = axis.value
  const a = toDateNum(span.start)
  const b = toDateNum(span.end) + DAY_MS
  if (b <= t0 || a >= t1) return null
  const lo = Math.max(a, t0)
  const hi = Math.min(b, t1)
  return { left: `${((lo - t0) / width) * 100}%`, width: `${Math.max(((hi - lo) / width) * 100, 0.6)}%` }
}
const runMeta: Record<OosKind, { label: string; rail: string }> = {
  vclear: { label: 'in a row without vehicle OOS', rail: 'vclear' },
  voos: { label: 'in a row with vehicle OOS', rail: 'voos' },
  dclear: { label: 'in a row without driver OOS', rail: 'dclear' },
  doos: { label: 'in a row with driver OOS', rail: 'doos' },
}
const shownRuns = computed(() => {
  const source: Record<OosKind, HistoryOosRun> = {
    vclear: vehicleClear.value,
    voos: vehicleOos.value,
    dclear: driverClear.value,
    doos: driverOos.value,
  }
  return (Object.keys(runMeta) as OosKind[]).flatMap((kind) => {
    const run = source[kind]
    if (run.count < 2 || !run.span) return []
    const box = markBox(run.span)
    if (!box) return []
    return [{ kind, count: run.count, span: run.span, box, ...runMeta[kind] }]
  })
})
function runAria(count: number, label: string, span: HistoryRunSpan) {
  return `${count} ${label}, ${spanText(span)}. Click to list those history rows.`
}
function nowCount(kind: OosKind): number | null {
  if (kind === 'vclear') return vehicleNow.value
  if (kind === 'dclear') return driverNow.value
  return null
}
function placeOf(kind: OosKind): RunPlace | null {
  if (kind === 'vclear') return vehiclePlace.value
  if (kind === 'dclear') return driverPlace.value
  return null
}
function runCaption(run: { kind: OosKind; count: number; label: string; span: HistoryRunSpan }): string {
  const now = nowCount(run.kind)
  const place = placeOf(run.kind)
  const newest = now == null ? '' : ` ${now.toLocaleString('en-US')} from the newest row.`
  const rank = place ? ` Place ${place.place.toLocaleString('en-US')} of ${place.carriers.toLocaleString('en-US')} carriers with a run in this history file.` : ''
  return `${run.count} ${run.label}, ${spanText(run.span)}.${newest}${rank} A blank out-of-service count counts as zero.`
}
const streakTitle = computed(() => shownRuns.value.map(run => runCaption(run)).join(' '))
function ymdFromMs(ms: number): number {
  const d = new Date(ms)
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()
}
const tip = ref<{ x: number; y: number } | null>(null)
const dragFrom = ref<number | null>(null)
const dragTo = ref<number | null>(null)
let dragged = false
function bucketRangeText(b: { start: number; end: number }) {
  const a = new Date(b.start).toISOString().slice(0, 10)
  const z = new Date(b.end - 1).toISOString().slice(0, 10)
  return a === z ? a : `${a} – ${z}`
}
function onPlotMove(e: MouseEvent) {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  tip.value = { x: e.clientX - box.left, y: e.clientY - box.top }
}
function onPlotLeave() {
  if (dragFrom.value != null) candleUp()
  activeDay.value = null
  tip.value = null
}
function candleDown(index: number, e: MouseEvent) {
  e.preventDefault()
  dragFrom.value = index
  dragTo.value = index
  dragged = false
}
function candleEnter(index: number, bucket: NonNullable<typeof activeDay.value>, e: MouseEvent) {
  activeDay.value = bucket
  if (dragFrom.value != null && (e.buttons & 1) && index !== dragFrom.value) {
    dragTo.value = index
    dragged = true
  }
}
function candleUp() {
  if (dragged && dragFrom.value != null && dragTo.value != null) {
    const lo = Math.min(dragFrom.value, dragTo.value)
    const hi = Math.max(dragFrom.value, dragTo.value)
    const a = buckets.value[lo]
    const b = buckets.value[hi]
    if (a && b) {
      picked.value = null
      emit('select-window', { start: ymdFromMs(a.start), end: ymdFromMs(b.end - 1) })
    }
  }
  const moved = dragged
  dragFrom.value = null
  dragTo.value = null
  if (moved) queueMicrotask(() => { dragged = false })
}
function inDrag(index: number) {
  if (dragFrom.value == null || dragTo.value == null) return false
  return index >= Math.min(dragFrom.value, dragTo.value) && index <= Math.max(dragFrom.value, dragTo.value)
}
function pickBucket(index: number, bucket: { start: number; end: number }) {
  if (props.compact) {
    emit('activate')
    return
  }
  if (dragged) { dragged = false; return }
  if (picked.value === index) {
    picked.value = null
    emit('select-window', null)
    return
  }
  picked.value = index
  const end = ymdFromMs(bucket.end - 1)
  emit('select-window', { start: ymdFromMs(bucket.start), end })
}
function pickSpan(kind: OosKind) {
  if (props.compact) {
    emit('activate')
    return
  }
  const run = shownRuns.value.find(item => item.kind === kind)
  if (!run) return
  if (picked.value === kind) {
    picked.value = null
    emit('select-window', null)
    return
  }
  picked.value = kind
  emit('select-window', { start: run.span.start, end: run.span.end })
}
function activateCompact() {
  if (props.compact) emit('activate')
}
// Only a compact pulse wired to a parent action (the carrier row) is a control.
const hasActivate = !!getCurrentInstance()?.vnode.props?.onActivate
function inRun(kind: OosKind, index: number) {
  if (picked.value !== kind) return false
  const run = shownRuns.value.find(item => item.kind === kind)
  const bucket = buckets.value[index]
  if (!run || !bucket) return false
  const a = toDateNum(run.span.start)
  const b = toDateNum(run.span.end) + DAY_MS
  return bucket.end > a && bucket.start < b
}
async function load() {
  loading.value = true
  error.value = null
  mode.value = 'all'
  picked.value = null
  activeDay.value = null
  // Candles first. Streak queries share the same history file and must not hold the chart.
  try {
    days.value = await getCarrierInspectionPulse(props.dot)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
  loading.value = false
  void getHistoryRunLengths(props.dot).then(v => {
    if (!v) return
    vehicleClear.value = v.vehicleClear
    vehicleOos.value = v.vehicleOos
    driverClear.value = v.driverClear
    driverOos.value = v.driverOos
    vehicleNow.value = v.vehicleClearNow
    driverNow.value = v.driverClearNow
  })
  // Clear-run places are only rendered by the expanded chart, and their lookup
  // reads the national carrier file. A compact row, and an opened record whose
  // secondary details were not requested, skip it: the run itself still comes
  // from the batched server request, and an absent place prints no rank.
  if (!props.compact && props.places !== false) void loadPlaces()
}
async function loadPlaces() {
  if (!historyRunsReady()) return
  placeState.value = 'loading'
  const places = await getClearRunPlaces(props.dot)
  vehiclePlace.value = places.vehicle
  driverPlace.value = places.driver
  placeState.value = 'ready'
}
// The ready probe starts the national carrier_signals file. Only a pulse that may
// print a rank asks for it, so a compact list row never pulls that file.
let stopRunWatch = props.compact ? undefined : whenHistoryRunsReady(() => {
  if (props.places !== false && placeState.value !== 'ready') void loadPlaces()
})
function stopRunProbe() {
  stopRunWatch?.()
  stopRunWatch = undefined
}
onBeforeUnmount(stopRunProbe)
watch(() => props.places, (allowed) => {
  if (allowed === false || props.compact || placeState.value === 'ready') return
  if (!stopRunWatch) stopRunWatch = whenHistoryRunsReady(() => { void loadPlaces() })
  void loadPlaces()
})
watch(() => props.dot, () => { void load() }, { immediate: true })
</script>
<template>
  <section class="inspection-pulse" :class="{ compact, tall: compact && tall }" aria-label="Inspection history rows">
    <p v-if="compact" class="pulse-last">Last:
      <button v-if="inspLabel !== 'none'" type="button" class="pulse-jump" :title="`Newest inspection in the 24-month safety file: ${inspLabel}. Opens this record and scrolls to that row.`" @click="emit('open-event', 'inspection')">Inspection: {{ shortYear(inspLabel) }}</button>
      <span v-else title="No inspection date in the 24-month safety file.">Inspection: none</span>
      <button v-if="crashLabel !== 'none'" type="button" class="pulse-jump" :title="`Newest crash involvement on the crash file: ${crashLabel}. Opens this record and scrolls to that crash.`" @click="emit('open-event', 'crash')">Crash: {{ shortYear(crashLabel) }}</button>
      <span v-else title="No crash date on the crash file.">Crash: none</span>
    </p>
    <template v-else>
    <div v-if="$slots.lead || shownRuns.length" class="pulse-lead">
      <slot name="lead" />
      <div v-if="shownRuns.length" class="pulse-runs">
        <p class="streak-kicker">in a row</p>
        <button v-for="run in shownRuns" :key="run.kind" type="button" class="run-row" :class="run.rail" :title="runTitle" :aria-pressed="picked === run.kind" @click="pickSpan(run.kind)">
          <span class="run-n">{{ run.count.toLocaleString('en-US') }}</span>
          <span class="run-what">{{ run.label }}<template v-if="nowCount(run.kind) != null"> · {{ nowCount(run.kind)!.toLocaleString('en-US') }} from the newest row</template><template v-if="placeOf(run.kind)"> · place {{ placeOf(run.kind)!.place.toLocaleString('en-US') }} of {{ placeOf(run.kind)!.carriers.toLocaleString('en-US') }}</template><template v-else-if="placeState === 'loading' && (run.kind === 'vclear' || run.kind === 'dclear')"> · counting place</template></span>
          <span class="run-when">{{ spanText(run.span) }}</span>
        </button>
      </div>
    </div>
    <header><span class="pulse-title" title="Every inspection row for this USDOT in the shipped history file. The Events boxes are the 24-month safety file, a shorter window.">History rows <b>{{ loading ? '…' : totals.inspections.toLocaleString() }}</b></span><span class="pulse-legend" title="A red row has an inspection, driver, or vehicle out-of-service total above zero. The count is those history rows."><i class="green"/>No recorded OOS <i class="red"/>Recorded OOS <b v-if="!loading">{{ totals.oos }}</b></span></header>
    <div v-if="!loading && days.length" class="pulse-nav">
      <button type="button" :aria-pressed="mode === 'all'" title="Whole history. Each column is an equal slice of time from the first inspection through today." @click="showAll">All</button>
      <button type="button" :aria-pressed="mode === 'day'" title="120 calendar days. Each column is one day, so a red out-of-service day stays its own candle." @click="mode === 'day' ? showAll() : showDays(activeDay?.end)">Days</button>
      <button type="button" :disabled="!canPanBack" title="30 days earlier" aria-label="Earlier days" @click="pan(-1)">‹</button>
      <button type="button" :disabled="!canPanForward" title="30 days later" aria-label="Later days" @click="pan(1)">›</button>
      <span v-if="mode === 'day' && axis" class="pulse-window">{{ new Date(axis.t0).toISOString().slice(0,10) }} → {{ new Date(axis.t1).toISOString().slice(0,10) }}</span>
    </div>
    </template>
    <div class="pulse-stage" @click="activateCompact">
      <p v-if="loading" role="status">Loading inspection history…</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <p v-else-if="!days.length">No inspection events in this snapshot.</p>
      <template v-else>
        <div class="pulse-band">
        <div class="pulse-chart">
        <div class="pulse-plot" @mousemove="onPlotMove" @mouseleave="onPlotLeave" @mouseup="candleUp">
          <div v-if="!compact && tip && activeDay" class="pulse-tip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">{{ bucketRangeText(activeDay) }}</div>
          <ul v-if="compact" class="sr-only" :aria-label="pulseImageLabel">
            <li v-for="(b,i) in buckets.filter(b => b.inspections)" :key="`sr-${mode}-${i}`">{{ bucketDescription(b) }}</li>
          </ul>
          <div class="pulse-candles" :role="compact ? 'img' : 'list'" :aria-label="compact ? pulseImageLabel : 'Inspections over calendar time, oldest to newest'">
            <div v-for="(b,i) in buckets" :key="`${mode}-${i}`" class="candle" :class="{ 'is-picked': picked === i, 'in-drag': inDrag(i), 'has-oos': b.oosEvents > 0, 'mark-vclear': inRun('vclear', i), 'mark-voos': inRun('voos', i), 'mark-dclear': inRun('dclear', i), 'mark-doos': inRun('doos', i) }" :role="compact ? undefined : 'listitem'" :tabindex="compact ? undefined : 0" :aria-label="compact ? undefined : bucketDescription(b)" :aria-pressed="compact ? undefined : picked === i" @mousedown="compact ? undefined : candleDown(i, $event)" @mouseenter="compact ? undefined : candleEnter(i, b, $event)" @focus="compact ? undefined : (activeDay = b)" @blur="compact ? undefined : (activeDay = null)" @click.stop="compact ? activateCompact() : pickBucket(i, b)" @keydown.enter.prevent="compact ? undefined : pickBucket(i, b)" @keydown.space.prevent="compact ? undefined : pickBucket(i, b)" @dblclick.stop="compact ? undefined : openDaysAt(b.end)">
              <span class="bar" :style="{height:`${b.inspections ? Math.max(3, b.inspections/maxBucket*(compact ? (tall ? 56 : 24) : 40)) : 0}px`}">
                <span v-if="b.oosEvents" class="red" :style="{flex:b.oosEvents}"/><span v-if="b.withoutOos" class="green" :style="{flex:b.withoutOos}"/>
              </span>
            </div>
          </div>
          <span v-for="run in shownRuns" :key="run.kind" class="run-span" :class="[run.rail, { on: picked === run.kind }]" :role="compact ? undefined : 'button'" :tabindex="compact ? undefined : 0" :aria-hidden="compact ? 'true' : undefined" :style="run.box" :title="compact ? undefined : runTitle" :aria-label="compact ? undefined : runAria(run.count, run.label, run.span)" :aria-pressed="compact ? undefined : picked === run.kind" @click.stop="compact ? undefined : pickSpan(run.kind)" @keydown.enter.prevent="compact ? undefined : pickSpan(run.kind)" @keydown.space.prevent="compact ? undefined : pickSpan(run.kind)" />
        </div>
        <div v-if="!compact" class="years" aria-hidden="true"><span v-for="y in yearMarks" :key="y.label" :style="{left:`${y.pct}%`}">{{ y.label }}</span></div>
        </div>
        </div>
        <footer v-if="!compact"><span>{{ mode === 'day' && axis ? new Date(axis.t0).toISOString().slice(0,10) : dateLabel(days[0]!.date) }}</span><span>{{ mode === 'day' && axis ? new Date(axis.t1).toISOString().slice(0,10) : 'today' }}</span></footer>
      </template>
    </div>
    <div v-if="compact" class="pulse-slot" :role="hasActivate ? 'button' : undefined" :tabindex="hasActivate ? 0 : undefined" aria-live="polite" :aria-label="hasActivate ? `Inspection pulse. ${streakTitle || 'Opens this carrier record.'} Press Enter to open this record.` : undefined" :title="streakTitle || 'Click the inspection pulse to open this record.'" @click="activateCompact" @keydown.enter.prevent="hasActivate && activateCompact()" @keydown.space.prevent="hasActivate && activateCompact()">
      <template v-if="shownRuns.length"><span class="streak-name">in a row</span><template v-for="(run, i) in shownRuns" :key="run.kind"><span v-if="i" class="streak-dot">·</span><span class="streak-run" :class="run.rail" :title="runCaption(run)"><span class="streak-glyphs"><StatGlyph :class="{ 'is-person': run.kind === 'dclear' || run.kind === 'doos' }" :kind="run.kind === 'dclear' || run.kind === 'doos' ? 'driver' : 'truck'" /><StatGlyph v-if="run.kind === 'voos' || run.kind === 'doos'" kind="viol" /></span><span class="streak-n">{{ run.count }}</span></span></template></template>
      <template v-else>Click to open this record.</template>
    </div>
  </section>
</template>
<style scoped>
.inspection-pulse{padding:8px 10px 6px;border-top:1px solid var(--omc-slate-200);background:linear-gradient(180deg,#f9fbfc,var(--omc-surface))}header{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.pulse-title{font-size:11px;color:#687a86}.pulse-title b{font-size:15px;color:#263c48;margin-left:5px;font-variant-numeric:tabular-nums}.pulse-legend{display:flex;gap:5px;align-items:center;font-size:10px;color:#71808a}.pulse-legend i{width:6px;height:6px;border-radius:2px}.green{background:#6fbf9d}.red{background:#d97885}.pulse-candles{display:flex;align-items:flex-end;gap:1px;height:44px;width:100%;padding:2px 0 3px}.candle{position:relative;display:flex;flex-direction:column;justify-content:flex-end;flex:1 1 0;min-width:0;height:100%;border-radius:2px;outline-offset:1px;cursor:pointer;user-select:none;transition:filter .12s, background-color .15s, outline-color .15s}.candle.is-picked{background:#e7f6f2;outline:1px solid #0f766e}.bar{display:flex;flex-direction:column;width:100%;border-radius:2px;overflow:hidden}.bar>span{min-height:2px}.candle:hover,.candle:focus-visible{filter:brightness(.9);outline:1px solid #456371}.pulse-tooltip{display:none}.pulse-readout{font-size:10px;color:#586e7c;min-height:14px;margin:2px 0 3px}.years{position:relative;height:12px;margin:0 0 2px}.years span{position:absolute;top:0;font-size:9px;color:#8b9aa3;transform:translateX(-50%)}.years span:first-child{transform:none}footer{display:flex;justify-content:space-between;gap:8px;color:#7a8793;font-size:10px}footer span:nth-child(2){text-align:center}p{font-size:11px;color:var(--omc-chart-muted);margin:8px 0}.inspection-pulse.compact{padding:0;background:transparent;border-top:0;cursor:pointer}.inspection-pulse.compact .pulse-last{margin:0 0 6px;font-size:10px;font-weight:500;line-height:1.2;color:var(--omc-slate-500);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}.inspection-pulse.compact .pulse-stage{position:relative;height:28px;overflow:hidden}.inspection-pulse.compact .pulse-stage>p{margin:0;height:28px;line-height:28px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.inspection-pulse.compact .pulse-candles{height:28px;padding:0}.inspection-pulse.compact.tall .pulse-stage,.inspection-pulse.compact.tall .pulse-candles,.inspection-pulse.compact.tall .pulse-stage>p{height:64px}.inspection-pulse.compact.tall .pulse-stage>p{line-height:64px}.inspection-pulse.compact .pulse-slot{display:flex;align-items:flex-end;height:28px;min-height:28px;margin-top:6px;line-height:14px;font-size:11px;color:#263c48;white-space:nowrap;overflow:hidden;font-variant-numeric:tabular-nums}.pulse-lead{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin:0 0 8px}.pulse-lead .pulse-runs{width:100%}.pulse-band{display:flex;flex-direction:column;align-items:stretch;gap:6px;width:100%}.pulse-chart{min-width:0;width:100%}.pulse-runs{display:grid;grid-template-columns:auto minmax(0,1fr) auto;width:100%;column-gap:8px;row-gap:1px;margin:0;font-size:11px;font-weight:400;line-height:15px;color:#1e333c}.vclear{color:#0c6b38}.dclear{color:#1a4f92}.voos{color:#9f1239}.doos{color:#9a3412}@media(max-width:900px){.pulse-runs{margin-top:0}}@media(max-width:600px){footer{flex-wrap:wrap}footer span:nth-child(2){order:3;flex-basis:100%}.pulse-legend{font-size:10px}}
.pulse-plot{position:relative}.pulse-tip{position:absolute;z-index:5;transform:translate(-50%,calc(-100% - 8px));pointer-events:none;padding:4px 8px;border-radius:6px;background:#142830;color:var(--omc-surface);font-size:13px;font-weight:650;line-height:1.2;font-variant-numeric:tabular-nums;white-space:nowrap}.candle.in-drag{background:#d7efe8}
.inspection-pulse .run-span{position:absolute;z-index:2;box-sizing:border-box;min-width:3px;min-height:0;width:auto;height:5px;margin:0;padding:0;border:0;border-radius:0;background-color:transparent;background-repeat:repeat-x;background-size:5px 1px;font-weight:400;line-height:0;cursor:pointer}
.inspection-pulse .run-span.vclear{top:0;background-image:repeating-linear-gradient(90deg,#8fbfa8 0 2px,transparent 2px 5px)}
.inspection-pulse .run-span.dclear{top:3px;background-image:repeating-linear-gradient(90deg,#9bb0cc 0 2px,transparent 2px 5px)}
.inspection-pulse .run-span.voos{bottom:0;background-position:bottom;background-image:repeating-linear-gradient(90deg,#d4a3ab 0 2px,transparent 2px 5px)}
.inspection-pulse .run-span.doos{bottom:3px;background-position:bottom;background-image:repeating-linear-gradient(90deg,#d7b89a 0 2px,transparent 2px 5px)}
.inspection-pulse .run-span::before,.inspection-pulse .run-span::after{content:'';position:absolute;width:1px;height:4px}
.inspection-pulse .run-span.vclear::before,.inspection-pulse .run-span.vclear::after{top:0;background:#8fbfa8}
.inspection-pulse .run-span.dclear::before,.inspection-pulse .run-span.dclear::after{top:0;background:#9bb0cc}
.inspection-pulse .run-span.voos::before,.inspection-pulse .run-span.voos::after{bottom:0;background:#d4a3ab}
.inspection-pulse .run-span.doos::before,.inspection-pulse .run-span.doos::after{bottom:0;background:#d7b89a}
.inspection-pulse .run-span::before{left:0}
.inspection-pulse .run-span::after{right:0}
.inspection-pulse .run-span.on{background-color:transparent}
.inspection-pulse .run-span:focus-visible{outline:1px solid #456371;outline-offset:1px}
.candle.mark-vclear,.candle.mark-dclear,.candle.mark-voos,.candle.mark-doos{background:rgba(70,90,100,.06)}
.streak-kicker{grid-column:1 / -1;margin:0 0 1px;font-size:9px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:#687a86;line-height:12px}
.streak-name{color:var(--omc-slate-500);margin-right:4px;line-height:14px}
.inspection-pulse.compact .pulse-stage,
.inspection-pulse.compact .pulse-slot{border-radius:0}
.inspection-pulse.compact .pulse-slot{padding-left:6px}
.streak-run{display:inline-flex;flex-direction:column;align-items:center;gap:0;line-height:1}
.streak-glyphs{display:inline-flex;align-items:center;justify-content:center;gap:1px;height:12px}
.streak-run :deep(.stat-glyph){width:12px;height:12px}
.streak-run :deep(.stat-glyph.is-person){color:var(--omc-num-drivers,var(--omc-num-drivers))}
.streak-n{font-size:13px;font-weight:700;line-height:14px}
.streak-n,.streak-place{font-variant-numeric:tabular-nums}
.streak-place{margin-left:2px;font-weight:650}
.pulse-slot .vclear{color:#0c6b38}
.pulse-slot .dclear{color:#1a4f92}
.pulse-slot .voos,.pulse-slot .doos{color:#9f1239}
.streak-dot{color:var(--omc-slate-400);line-height:14px;padding:0 4px}
.inspection-pulse .pulse-runs button{display:grid;grid-template-columns:subgrid;grid-column:1 / -1;align-items:baseline;min-width:0;min-height:0;height:auto;margin:0;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;font:inherit;font-weight:400;line-height:15px;cursor:pointer;text-align:left}
.inspection-pulse .pulse-runs .run-n{font-size:12px;font-weight:560;line-height:15px;color:#142830;font-variant-numeric:tabular-nums;text-align:right}
.inspection-pulse .pulse-runs .run-when{font-variant-numeric:tabular-nums;color:#3d5160}
.inspection-pulse .pulse-runs button[aria-pressed="true"] .run-what{text-decoration:underline}
.inspection-pulse.compact .run-span{height:4px;pointer-events:none}
.inspection-pulse.compact .run-span::before,.inspection-pulse.compact .run-span::after{height:3px}
.pulse-nav{display:flex;align-items:center;gap:4px;margin:0 0 4px}
.inspection-pulse .pulse-nav button{min-width:0;min-height:24px;height:24px;margin:0;padding:0 6px;border:1px solid #d6e2e6;border-radius:4px;background:var(--omc-surface);box-shadow:none;font-size:10px;font-weight:650;line-height:16px;color:#344f5c;cursor:pointer}
.inspection-pulse .pulse-nav button[aria-pressed="true"]{background:#e7f6f2;border-color:#0f766e;color:#0f766e}
.inspection-pulse .pulse-nav button:disabled{opacity:.35;cursor:default}
.pulse-window{font-size:10px;color:var(--omc-slate-500);font-variant-numeric:tabular-nums}
.candle.has-oos{box-shadow:inset 0 -2px 0 #d97885}
.inspection-pulse.compact .pulse-nav{margin:0 0 2px}
.inspection-pulse.compact .pulse-nav button{height:24px;min-height:24px;padding:0 5px}
.inspection-pulse.compact .candle{pointer-events:none}
.pulse-last{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}
.pulse-jump{display:inline-flex;align-items:center;min-height:24px;border:0;background:none;padding:0 2px;color:#1a4f92;font:inherit;font-weight:650;cursor:pointer;text-decoration:underline;text-underline-offset:2px}

</style>
