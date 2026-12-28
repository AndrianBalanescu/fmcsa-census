<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MONTHS, isoDate } from './pulseDays'
import { getPulseDayCounts, type PulseDayCounts } from './usePulseBreakdown'

const props = defineProps<{ dot: number }>()
const emit = defineEmits<{ (e: 'select-window', range: { start: number; end: number } | null): void }>()

const DAY = 86_400_000
type Grain = 'day' | 'week' | 'month'
const GRAINS: { id: Grain; label: string; presets: { label: string; vis: number; presets: number[] } }[] = [
  { id: 'day', label: 'Days', presets: { label: 'Days', vis: 60, presets: [30, 60, 90] } },
  { id: 'week', label: 'Weeks', presets: { label: 'Weeks', vis: 26, presets: [12, 26, 52] } },
  { id: 'month', label: 'Months', presets: { label: 'Months', vis: 24, presets: [12, 24, 36] } },
]
const COLORS = { clean: '#1f7a5a', viol: '#c98a04', oos: '#c94b5d' }

const grain = ref<Grain>('day')
const visCount = ref(60)
const offset = ref(0) // first visible bucket index (newest window is offset = length - vis)
const picked = ref<number | null>(null)
const data = ref<PulseDayCounts[]>([])
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')
let req = 0

function startOfDate(ymd: number) {
  const s = String(ymd)
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8))
}
function ymdNum(ms: number) { const d = new Date(ms); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate() }
function iso(ms: number) { return new Date(ms).toISOString().slice(0, 10) }

const axis = computed(() => {
  if (!data.value.length) return null
  const t0 = startOfDate(data.value[0]!.date)
  const tLastEnd = startOfDate(data.value[data.value.length - 1]!.date) + DAY
  return { t0, tLastEnd, span: Math.max(DAY, tLastEnd - t0), spanDays: Math.max(1, Math.round((tLastEnd - t0) / DAY)) }
})

interface Bucket { i: number; start: number; end: number; rows: number; clean: number; viol: number; oos: number; other: number; vOos: number; dOos: number }
const allBuckets = computed<Bucket[]>(() => {
  const ax = axis.value
  if (!ax) return []
  const bounds: { start: number; end: number }[] = []
  if (grain.value === 'day') {
    for (let t = ax.t0; t < ax.tLastEnd; t += DAY) bounds.push({ start: t, end: Math.min(t + DAY, ax.tLastEnd) })
  } else if (grain.value === 'week') {
    const lead = (new Date(ax.t0).getUTCDay() + 6) % 7
    for (let t = ax.t0 - lead * DAY; t < ax.tLastEnd; t += 7 * DAY) bounds.push({ start: Math.max(ax.t0, t), end: Math.min(t + 7 * DAY, ax.tLastEnd) })
  } else {
    const s = new Date(ax.t0)
    let y = s.getUTCFullYear(), m = s.getUTCMonth()
    for (let guard = 0; guard < 500; guard++) {
      const ms = Date.UTC(y, m, 1)
      if (ms >= ax.tLastEnd) break
      bounds.push({ start: Math.max(ax.t0, ms), end: Math.min(Date.UTC(y, m + 1, 1), ax.tLastEnd) })
      m += 1
      if (m === 12) { m = 0; y += 1 }
    }
  }
  const out = bounds.map((b, i) => ({ i, start: b.start, end: b.end, rows: 0, clean: 0, viol: 0, oos: 0, other: 0, vOos: 0, dOos: 0 }))
  for (const d of data.value) {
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
    const b = out[hit]!
    b.rows += d.rows; b.clean += d.clean; b.viol += d.violOnly; b.oos += d.oos; b.other += d.other; b.vOos += d.vOos; b.dOos += d.dOos
  }
  return out
})

const maxOffset = computed(() => Math.max(0, allBuckets.value.length - visCount.value))
const visible = computed(() => allBuckets.value.slice(offset.value, offset.value + visCount.value))
const maxRows = computed(() => Math.max(1, ...visible.value.map(b => b.rows)))
const totals = computed(() => visible.value.reduce((s, b) => ({
  rows: s.rows + b.rows, clean: s.clean + b.clean, viol: s.viol + b.viol, oos: s.oos + b.oos,
  other: s.other + b.other, vOos: s.vOos + b.vOos, dOos: s.dOos + b.dOos,
}), { rows: 0, clean: 0, viol: 0, oos: 0, other: 0, vOos: 0, dOos: 0 }))
const pickedBucket = computed(() => picked.value == null ? null : allBuckets.value[picked.value] || null)
const canBack = computed(() => offset.value > 0)
const canFwd = computed(() => offset.value < maxOffset.value)
const step = computed(() => Math.max(1, Math.round(visCount.value / 2)))

function jumpNewest() { offset.value = maxOffset.value }
function pan(dir: -1 | 1) {
  offset.value = Math.max(0, Math.min(maxOffset.value, offset.value + dir * step.value))
}
function setGrain(g: Grain) {
  grain.value = g
  visCount.value = g === 'day' ? 60 : g === 'week' ? 26 : 24
  picked.value = null
  emit('select-window', null)
  jumpNewest()
}
function setPreset(n: number) {
  visCount.value = n
  picked.value = null
  emit('select-window', null)
  jumpNewest()
}
function pickBucket(b: Bucket) {
  if (picked.value === b.i) { picked.value = null; emit('select-window', null); return }
  picked.value = b.i
  emit('select-window', { start: ymdNum(b.start), end: ymdNum(b.end - DAY) })
}
function bucketLabel(b: Bucket) {
  const a = new Date(b.start), z = new Date(Math.max(b.start, b.end - DAY))
  if (grain.value === 'month') return `${MONTHS[a.getUTCMonth()]} ${a.getUTCFullYear()}`
  if (grain.value === 'week') {
    const sameMonth = a.getUTCMonth() === z.getUTCMonth()
    return sameMonth
      ? `${MONTHS[a.getUTCMonth()]} ${a.getUTCDate()}–${z.getUTCDate()}`
      : `${MONTHS[a.getUTCMonth()]} ${a.getUTCDate()} – ${MONTHS[z.getUTCMonth()]} ${z.getUTCDate()}`
  }
  return `${MONTHS[a.getUTCMonth()]} ${a.getUTCDate()}`
}
function bucketRange(b: Bucket) {
  const a = iso(b.start), z = iso(b.end - DAY)
  return a === z ? a : `${a} → ${z}`
}
function share(n: number, total: number) { return total ? Math.round(n / total * 100) : 0 }
function widthPct(n: number) { return Math.max(2, Math.round(n / maxRows.value * 100)) }
// Thickness also follows volume: a busy period is a thick line, a quiet one a thin dash.
function heightPx(n: number) { return n ? Math.max(3, Math.round(3 + 9 * Math.sqrt(n / maxRows.value))) : 0 }
function rowText(b: Bucket) {
  const other = b.other ? ` · ${b.other} other/blank` : ''
  return `${bucketRange(b)}: ${b.rows} rows · ${b.clean} clean · ${b.viol} violation without OOS · ${b.oos} OOS${other}`
}

watch(() => props.dot, async () => {
  const mine = ++req
  state.value = 'loading'; error.value = ''; picked.value = null; data.value = []
  try {
    const found = await getPulseDayCounts(props.dot)
    if (mine !== req) return
    data.value = found
    jumpNewest()
    state.value = 'ready'
  } catch (err) {
    if (mine !== req) return
    state.value = 'error'
    error.value = err instanceof Error ? err.message : String(err)
  }
}, { immediate: true })
</script>

<template>
  <div class="pr-wrap">
    <div class="pr-bar">
      <div class="pr-grains" role="group" aria-label="Grouping">
        <button v-for="g in GRAINS" :key="g.id" type="button" :aria-pressed="grain === g.id" @click="setGrain(g.id)">{{ g.label }}</button>
      </div>
      <div class="pr-presets" role="group" aria-label="Window size">
        <button v-for="n in GRAINS.find(g => g.id === grain)!.presets.presets" :key="n" type="button" :aria-pressed="visCount === n" @click="setPreset(n)">{{ n }}{{ grain === 'day' ? 'd' : grain === 'week' ? 'w' : 'm' }}</button>
      </div>
      <div class="pr-nav">
        <button type="button" :disabled="!canBack" aria-label="Earlier" @click="pan(-1)">‹</button>
        <button type="button" :disabled="!canFwd" aria-label="Later" @click="pan(1)">›</button>
        <button type="button" :disabled="!canFwd" @click="jumpNewest">Newest</button>
      </div>
    </div>

    <p v-if="state === 'loading'" class="pr-msg" role="status">Loading per-day rows…</p>
    <p v-else-if="state === 'error'" class="pr-msg" role="alert">{{ error }}</p>
    <template v-else>
      <dl class="pr-stats">
        <div><dt>Rows</dt><dd>{{ totals.rows.toLocaleString('en-US') }}</dd></div>
        <div><dt>Clean</dt><dd :style="{ color: COLORS.clean }">{{ totals.clean.toLocaleString('en-US') }}</dd><small>{{ share(totals.clean, totals.rows) }}%</small></div>
        <div><dt>Viol, no OOS</dt><dd :style="{ color: COLORS.viol }">{{ totals.viol.toLocaleString('en-US') }}</dd><small>{{ share(totals.viol, totals.rows) }}%</small></div>
        <div><dt>Any OOS</dt><dd :style="{ color: COLORS.oos }">{{ totals.oos.toLocaleString('en-US') }}</dd><small>{{ share(totals.oos, totals.rows) }}%</small></div>
        <div><dt>Truck OOS</dt><dd>{{ totals.vOos.toLocaleString('en-US') }}</dd></div>
        <div><dt>Driver OOS</dt><dd>{{ totals.dOos.toLocaleString('en-US') }}</dd></div>
        <div v-if="totals.other"><dt>Other / blank</dt><dd>{{ totals.other.toLocaleString('en-US') }}</dd></div>
      </dl>

      <div class="pr-list" role="list" aria-label="Inspection counts by period">
        <button
          v-for="b in visible" :key="b.i" type="button" role="listitem" class="pr-row"
          :class="{ on: picked === b.i, zero: !b.rows }"
          :title="rowText(b)" :aria-label="rowText(b)" :aria-pressed="picked === b.i"
          @click="pickBucket(b)"
        >
          <span class="pr-date">{{ bucketLabel(b) }}</span>
          <span class="pr-bar3" aria-hidden="true">
            <span class="pr-track" :style="{ width: `${widthPct(b.rows)}%`, height: `${heightPx(b.rows)}px` }">
              <i v-if="b.oos" :style="{ flex: b.oos, background: COLORS.oos }" />
              <i v-if="b.viol" :style="{ flex: b.viol, background: COLORS.viol }" />
              <i v-if="b.clean" :style="{ flex: b.clean, background: COLORS.clean }" />
            </span>
          </span>
          <span class="pr-nums">
            <b :style="{ color: COLORS.clean }">{{ b.clean || 0 }}</b>
            <b :style="{ color: COLORS.viol }">{{ b.viol || 0 }}</b>
            <b :style="{ color: COLORS.oos }">{{ b.oos || 0 }}</b>
          </span>
          <span class="pr-total">{{ b.rows || '·' }}</span>
        </button>
      </div>

      <p class="pr-read" aria-live="polite">
        <template v-if="pickedBucket">
          <b>{{ bucketRange(pickedBucket) }}</b> · {{ pickedBucket.rows.toLocaleString('en-US') }} rows ·
          <span :style="{ color: COLORS.clean }">{{ pickedBucket.clean }} clean ({{ share(pickedBucket.clean, pickedBucket.rows) }}%)</span> ·
          <span :style="{ color: COLORS.viol }">{{ pickedBucket.viol }} viol, no OOS</span> ·
          <span :style="{ color: COLORS.oos }">{{ pickedBucket.oos }} OOS ({{ share(pickedBucket.oos, pickedBucket.rows) }}%)</span> ·
          truck {{ pickedBucket.vOos }} · driver {{ pickedBucket.dOos }}
        </template>
        <template v-else>
          One row per {{ grain === 'day' ? 'day' : grain === 'week' ? 'week' : 'month' }}: bar length = rows, split clean / violation / OOS; click a row to filter the history rows below.
        </template>
      </p>
    </template>
  </div>
</template>

<style scoped>
.pr-wrap { padding: 4px 0; }
.pr-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-bottom: 6px; }
.pr-grains, .pr-presets, .pr-nav { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.pr-nav { margin-left: auto; }
.pr-bar button { min-height: 24px; padding: 0 8px; border: 1px solid #d6e2e6; border-radius: 5px; background: #fff; font-size: 11px; font-weight: 650; color: #344f5c; cursor: pointer; }
.pr-bar button[aria-pressed="true"] { background: #142830; border-color: #142830; color: #fff; }
.pr-bar button:disabled { opacity: .35; cursor: default; }
.pr-stats { display: flex; flex-wrap: wrap; margin: 0 0 6px; padding: 4px 0; border-top: 1px solid #e3eaed; border-bottom: 1px solid #e3eaed; }
.pr-stats div { padding: 0 10px; border-left: 1px solid #e3eaed; }
.pr-stats div:first-child { border-left: 0; padding-left: 0; }
.pr-stats dt { font-size: 8px; text-transform: uppercase; letter-spacing: .05em; color: #7a8b95; }
.pr-stats dd { margin: 0; display: inline; font-size: 15px; font-weight: 700; color: #142830; font-variant-numeric: tabular-nums; }
.pr-stats small { margin-left: 3px; font-size: 9px; color: #7a8b95; font-variant-numeric: tabular-nums; }
.pr-list { display: flex; flex-direction: column; gap: 0; max-height: 360px; overflow-y: auto; border-top: 1px solid #eef2f4; }
.pr-row { display: grid; grid-template-columns: 104px minmax(0, 1fr) 108px 40px; align-items: center; gap: 6px; width: 100%; min-height: 15px; height: 15px; margin: 0; padding: 0 4px; border: 0; border-radius: 2px; background: transparent; color: #142830; font-size: 11px; text-align: left; cursor: pointer; font-variant-numeric: tabular-nums; }
.pr-row:hover { background: #f1f5f7; }
.pr-row.on { background: #e7f6f2; outline: 1px solid #0f766e; }
.pr-row.zero .pr-date { color: #aab5bc; }
.pr-date { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #4b5f6b; }
.pr-bar3 { display: flex; align-items: center; height: 100%; min-width: 0; }
.pr-track { display: flex; flex-direction: row-reverse; border-radius: 2px; overflow: hidden; min-width: 2px; }
.pr-track i { display: block; min-width: 1px; }
.pr-nums { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; text-align: right; }
.pr-nums b { font-weight: 700; font-size: 11.5px; line-height: 15px; }
.pr-total { text-align: right; color: #263c48; font-size: 11px; font-weight: 700; }
.pr-msg, .pr-read { margin: 6px 0 2px; font-size: 11px; color: #5a6d78; }
@media (max-width: 640px) {
  .pr-row { grid-template-columns: 78px minmax(0, 1fr) 88px 30px; }
  .pr-stats div { padding: 0 6px; }
}
</style>
