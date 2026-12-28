<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useFuelPrice } from '~/composables/useFuelPrice'
import { getSnapshotOosMarket, type SnapshotOosMarket } from '~/composables/useDuckDB'
import { useDatasetSync } from '~/composables/useDatasetSync'

// EIA weekly diesel on a price/time grid. Inspection cards live on the empty desk.

const { nationalAverage, monthlyAverages, recentWeeks, regions, releaseDate, fuelHistory } = useFuelPrice()

/** Same producer literals as the safety file. Not a current national benchmark. */
const OOS_THEN = [
  { key: 'driver' as const, label: 'Driver', then: 5.51 },
  { key: 'vehicle' as const, label: 'Vehicle', then: 20.72 },
  { key: 'hazmat' as const, label: 'Hazmat', then: 4.5 },
]

const oosMarket = ref<SnapshotOosMarket | null>(null)
const { meta, checkDataset } = useDatasetSync()

onMounted(() => {
  void checkDataset()
  void getSnapshotOosMarket().then(market => { oosMarket.value = market })
})

const snapshotYear = computed(() => {
  const version = meta.value?.dataset_version
  const year = version ? Number(version.slice(0, 4)) : NaN
  return Number.isFinite(year) ? String(year) : null
})

const oosRows = computed(() => OOS_THEN.map(item => {
  const now = item.key === 'driver' ? oosMarket.value?.driverRate
    : item.key === 'vehicle' ? oosMarket.value?.vehicleRate
      : oosMarket.value?.hazmatRate
  const delta = now == null || Number.isNaN(now) ? null : Math.round((now - item.then) * 10) / 10
  return { ...item, now: now ?? null, delta }
}))

const oosReady = computed(() => oosRows.value.some(row => row.now != null))

const oosTitle = '2009–2010 file literals versus this snapshot’s pooled out-of-service rates. The strip is titled 2010 vs the snapshot year. A plus on those three lines is a higher share put out of service. Hazmat is its own inspection kind, not the driver rate. The diesel line under hazmat is the 2010 week-weighted on-highway diesel price versus the price shown, in dollars per gallon. A plus there is a higher price. It is not an out-of-service rate. Crash counts have no 2009–2010 counterpart in this strip.'

function oosNow(value: number | null): string {
  return value == null || Number.isNaN(value) ? '—' : `${value.toFixed(1)}%`
}

function oosDelta(delta: number | null): string {
  if (delta == null) return '—'
  if (delta === 0) return '0.0'
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)}`
}

function moneyDelta(delta: number | null): string {
  if (delta == null) return '—'
  if (delta === 0) return '0.000'
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(3)}`
}

interface Candle {
  key: string
  label: string
  price: number
  delta: number | null
  exact: boolean
  detail: string
}

const hovered = ref<Candle | null>(null)
const tipBox = ref<{ left: number; top: number } | null>(null)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const candles = computed<Candle[]>(() => {
  const weeks = recentWeeks.value
  if (weeks.length >= 8) {
    return weeks.map((week, index) => {
      const prev = index > 0 ? weeks[index - 1].price : null
      const delta = prev == null ? null : round3(week.price - prev)
      return {
        key: week.date,
        label: week.date,
        price: week.price,
        delta,
        exact: true,
        detail: delta == null ? 'first week in this window' : `${delta > 0 ? '+' : ''}${delta.toFixed(3)} vs prior week`
      }
    })
  }
  const months = monthlyAverages.value.slice(-26)
  return months.map((month, index) => {
    const prev = index > 0 ? months[index - 1].avg_price : null
    const delta = prev == null ? null : round3(month.avg_price - prev)
    return {
      key: month.month,
      label: month.month,
      price: month.avg_price,
      delta,
      exact: false,
      detail: `mean of ${month.weeks} weekly readings`
    }
  })
})

/** Week-weighted mean of the EIA monthly averages for one calendar year. */
function weekWeighted(year: string): number | null {
  const months = monthlyAverages.value.filter(month => month.month.startsWith(`${year}-`))
  const weeks = months.reduce((sum, month) => sum + month.weeks, 0)
  if (!weeks) return null
  return months.reduce((sum, month) => sum + month.avg_price * month.weeks, 0) / weeks
}

/** Full calendar year before the latest candle. The chart draws this as a flat line. */
const priorYear = computed(() => {
  const last = candles.value.at(-1)
  if (!last) return null
  const yearNum = Number(last.label.slice(0, 4))
  if (!Number.isFinite(yearNum)) return null
  const year = String(yearNum - 1)
  const avg = weekWeighted(year)
  if (avg == null) return null
  return { year, price: avg }
})

/** 2010 starter, same weighting. Printed beside the price shown, not drawn on the recent scale. */
const dieselThen = computed(() => weekWeighted('2010'))

const axis = computed(() => {
  const prices = candles.value.map(c => c.price)
  if (priorYear.value) prices.push(priorYear.value.price)
  if (!prices.length) return { floor: 0, ceil: 1, ticks: [] as number[] }
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  let floor = Math.floor(low * 2) / 2
  let ceil = Math.ceil(high * 2) / 2
  if (low - floor < 0.08) floor = Math.max(0, round3(floor - 0.5))
  if (ceil - high < 0.08) ceil = round3(ceil + 0.5)
  if (ceil <= floor) ceil = round3(floor + 1)
  const step = ceil - floor > 2.5 ? 1 : 0.5
  const ticks: number[] = []
  for (let price = ceil; price >= floor - 0.001; price = round3(price - step)) ticks.push(round3(price))
  return { floor, ceil, ticks }
})

const regionRows = computed(() =>
  Object.entries(regions.value)
    .filter(([name, price]) => name !== 'U.S.' && Number.isFinite(price) && price > 0)
    .map(([name, price]) => ({ name, price }))
    .sort((a, b) => a.price - b.price || a.name.localeCompare(b.name))
)
const latest = computed(() => candles.value.at(-1) ?? null)
const shown = computed(() => hovered.value ?? latest.value)
const price = computed(() => shown.value?.price ?? nationalAverage.value)

/** Same list shape as the out-of-service rows: 2010 price, price shown, signed gap. */
const dieselDelta = computed(() => {
  const then = dieselThen.value
  const now = price.value
  if (then == null || now == null) return null
  return round3(now - then)
})

const xTicks = computed(() => {
  const rows = candles.value
  const count = rows.length
  if (count < 2) return []
  const picks = [0, Math.round((count - 1) / 3), Math.round((2 * (count - 1)) / 3), count - 1]
  return [...new Set(picks)].map((index, order, all) => ({
    key: rows[index].key,
    label: axisDate(rows[index].label),
    left: `${((index + 0.5) / count) * 100}%`,
    place: order === 0 ? 'start' : order === all.length - 1 ? 'end' : 'mid'
  }))
})

function regionLabel(name: string): string {
  return name.replace(/\s*\(PADD[^)]*\)/gi, '').trim()
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function money(n: number | null): string {
  return n != null && Number.isFinite(n) ? `$${n.toFixed(3)}` : '—'
}

function axisMoney(n: number): string {
  return Number.isInteger(n) ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`
}

function axisDate(iso: string): string {
  const [year, month] = iso.split('-')
  const name = MONTHS[Number(month) - 1]
  return name && year ? `${name} '${year.slice(2)}` : iso
}

function yBottom(value: number): string {
  const span = axis.value.ceil - axis.value.floor
  if (span <= 0) return '0%'
  const t = (value - axis.value.floor) / span
  return `${Math.max(0, Math.min(100, t * 100))}%`
}

function provenance(): string {
  const history = fuelHistory.value
  return history?.source && history.series ? `${history.source}. ${history.series}. ` : ''
}

const priorYearTitle = computed(() => {
  const line = priorYear.value
  if (!line) return undefined
  return `${provenance()}Dashed line: week-weighted average of monthly on-highway diesel readings for ${line.year}, ${money(line.price)} per gallon.`
})

const dieselThenTitle = computed(() => {
  const then = dieselThen.value
  if (then == null) return undefined
  return `${provenance()}Week-weighted average of monthly on-highway diesel readings for 2010 is ${money(then)}. The figure after the arrow is the price shown.`
})

const chartLabel = computed(() => {
  const base = candles.value.some(c => c.exact) ? 'EIA diesel prices by week' : 'EIA diesel prices by month'
  const line = priorYear.value
  if (!line) return base
  return `${base}. Dashed line is the ${line.year} week-weighted average, ${money(line.price)} per gallon.`
})

function tip(c: Candle): string {
  const kind = c.exact ? 'EIA weekly on-highway diesel' : 'EIA monthly mean of the weekly series'
  return `${c.label} · ${money(c.price)}/gal · ${kind}. ${c.detail}.`
}

async function place(c: Candle, event: Event) {
  hovered.value = c
  const el = event.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  const width = 176
  const height = 72
  const margin = 8
  let left = rect.left + rect.width / 2 - width / 2
  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin))
  const above = rect.top - height - 6
  const below = rect.bottom + 6
  let top = above >= margin ? above : below
  top = Math.max(margin, Math.min(top, window.innerHeight - height - margin))
  tipBox.value = { left, top }
  await nextTick()
  const bubble = document.querySelector('.fuel-tip')
  if (!bubble) return
  const box = bubble.getBoundingClientRect()
  let nextLeft = left
  let nextTop = top
  if (box.bottom > rect.top - 4 && box.top < rect.bottom) {
    const lift = box.bottom - (rect.top - 4)
    if (top - lift >= margin) nextTop = top - lift
  }
  if (box.left < margin) nextLeft += margin - box.left
  if (box.right > window.innerWidth - margin) nextLeft -= box.right - (window.innerWidth - margin)
  if (nextTop < margin) nextTop = margin
  if (nextTop + box.height > window.innerHeight - margin) nextTop = window.innerHeight - box.height - margin
  tipBox.value = { left: nextLeft, top: nextTop }
}

function clearTip() {
  hovered.value = null
  tipBox.value = null
}
</script>

<template>
  <div v-if="price != null" class="fuel-strip" @mouseleave="clearTip">
    <aside v-if="oosReady || dieselDelta != null" class="oos-then" :title="oosTitle">
      <span class="oos-title">2010 vs {{ snapshotYear ?? 'snapshot' }}</span>
      <ul>
        <li v-for="row in oosReady ? oosRows : []" :key="row.key">
          <em>{{ row.label }}</em>
          <b>{{ row.then }}% → {{ oosNow(row.now) }}</b>
          <small :class="{ up: row.delta != null && row.delta > 0, down: row.delta != null && row.delta < 0 }">{{ oosDelta(row.delta) }}</small>
        </li>
        <li v-if="dieselThen != null && price != null" :title="dieselThenTitle">
          <em>Diesel</em>
          <b>{{ money(dieselThen) }} → {{ money(price) }}</b>
          <small :class="{ up: dieselDelta != null && dieselDelta > 0, down: dieselDelta != null && dieselDelta < 0 }">{{ moneyDelta(dieselDelta) }}</small>
        </li>
      </ul>
    </aside>
    <NuxtLink v-if="price != null" to="/status" class="fuel-now">
      <span class="fuel-name"><FuelGlyph /> Diesel</span>
      <b>{{ money(price) }}</b>
      <small>/gal</small>
      <em v-if="shown">{{ shown.label }}</em>
    </NuxtLink>

    <div v-if="regionRows.length" class="fuel-regions" aria-label="EIA diesel regions">
      <span>EIA diesel regions</span>
      <ul>
        <li v-for="row in regionRows" :key="row.name">
          <em>{{ regionLabel(row.name) }}</em>
          <b>{{ money(row.price) }}</b>
        </li>
      </ul>
      <small v-if="releaseDate">{{ releaseDate }}</small>
    </div>

    <div v-if="candles.length" class="fuel-field" :title="priorYearTitle">
      <div class="fuel-y" aria-hidden="true">
        <span v-for="tick in axis.ticks" :key="tick" :style="{ bottom: yBottom(tick) }">{{ axisMoney(tick) }}</span>
      </div>
      <div class="fuel-stage">
        <div class="fuel-grid" aria-hidden="true">
          <i v-for="tick in axis.ticks" :key="`h-${tick}`" class="h" :style="{ bottom: yBottom(tick) }" />
          <i v-for="tick in xTicks" :key="`v-${tick.key}`" class="v" :class="tick.place" :style="{ left: tick.left }" />
        </div>
        <div
          v-if="priorYear"
          class="fuel-const"
          :style="{ bottom: yBottom(priorYear.price) }"
        >
          <span>{{ priorYear.year }} avg {{ money(priorYear.price) }}</span>
        </div>
        <!-- Each week is a readable mark, not a control: the candles carry no
             click action, so they stay non-focusable and the chart's summary
             text names the series and the prior-year line. -->
        <ul class="sr-only" :aria-label="chartLabel">
          <li v-for="c in candles" :key="`sr-${c.key}`">{{ tip(c) }}</li>
        </ul>
        <div class="fuel-candles" role="img" :aria-label="chartLabel">
          <span
            v-for="c in candles"
            :key="c.key"
            class="fuel-candle"
            :class="{ up: (c.delta ?? 0) > 0, down: (c.delta ?? 0) < 0, on: hovered?.key === c.key }"
            :title="tip(c)"
            @mouseenter="place(c, $event)"
          >
            <i :style="{ height: yBottom(c.price) }" />
          </span>
        </div>
      </div>
      <div class="fuel-x" aria-hidden="true">
        <span v-for="tick in xTicks" :key="tick.key" :class="tick.place" :style="{ left: tick.left }">{{ tick.label }}</span>
      </div>
    </div>

    <div
      v-if="hovered && tipBox"
      class="fuel-tip"
      :style="{ left: `${tipBox.left}px`, top: `${tipBox.top}px` }"
    >
      <b>{{ money(hovered.price) }}<small>/gal</small></b>
      <span>{{ hovered.label }}</span>
      <span>{{ hovered.detail }}</span>
    </div>
  </div>
</template>

<style scoped>
.fuel-strip {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  grid-template-rows: auto auto;
  column-gap: 14px;
  row-gap: 8px;
  align-items: end;
  padding: 12px 0 2px;
}
.oos-then { grid-column: 1; grid-row: 1 / span 2; align-self: end; min-width: 0; }
.oos-title {
  display: block;
  margin-bottom: 4px;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--omc-faint, var(--omc-faint));
}
.oos-then ul { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
.oos-then li { display: grid; grid-template-columns: 52px auto auto; gap: 6px; align-items: baseline; }
.oos-then em { font-style: normal; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-muted, var(--omc-muted)); }
.oos-then b { font-size: 12px; font-weight: 720; font-variant-numeric: tabular-nums; color: var(--omc-ink, var(--omc-ink)); }
.oos-then small { font-size: 11px; font-weight: 750; font-variant-numeric: tabular-nums; color: var(--omc-muted, var(--omc-muted)); }
.oos-then small.up { color: var(--omc-num-crash); }
.oos-then small.down { color: var(--omc-accent); }
.fuel-now { grid-column: 2; grid-row: 1 / span 2; align-self: end; }
.fuel-regions { grid-column: 3; grid-row: 1; min-width: 0; }
.fuel-regions > span { display: block; margin-bottom: 4px; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--omc-faint, var(--omc-faint)); }
.fuel-regions ul { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 0; padding: 0; list-style: none; }
.fuel-regions li { display: flex; flex-direction: column; min-width: 0; }
.fuel-regions em { font-style: normal; font-size: 10px; color: var(--omc-muted, var(--omc-muted)); }
.fuel-regions b { font-size: 12px; font-weight: 720; font-variant-numeric: tabular-nums; color: var(--omc-ink, var(--omc-ink)); }
.fuel-regions small { display: block; margin-top: 2px; font-size: 10px; color: var(--omc-faint, var(--omc-faint)); }
.fuel-field { grid-column: 3; grid-row: 2; }
.fuel-now {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  color: var(--omc-ink, var(--omc-ink));
  text-decoration: none;
  white-space: nowrap;
}
.fuel-now span { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--omc-accent, var(--omc-accent)); }
.fuel-now span :deep(.fuel-glyph) { width: 22px; height: 22px; }
.fuel-now b { font-size: 22px; font-weight: 720; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; line-height: 1.1; }
.fuel-now small, .fuel-now em { font-style: normal; font-size: 11px; color: var(--omc-muted, var(--omc-muted)); font-variant-numeric: tabular-nums; }
.fuel-field {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  grid-template-rows: 74px 16px;
  min-width: 0;
}
.fuel-y { position: relative; grid-column: 1; grid-row: 1; }
.fuel-y span {
  position: absolute;
  right: 6px;
  transform: translateY(50%);
  font-size: 10px;
  line-height: 1;
  color: var(--omc-faint, var(--omc-faint));
  font-variant-numeric: tabular-nums;
}
.fuel-stage {
  position: relative;
  grid-column: 2;
  grid-row: 1;
  border-left: 1px solid #d5e0e6;
  border-bottom: 1px solid #d5e0e6;
}
.fuel-const {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 2;
  border-top: 1.5px dashed #245864;
  pointer-events: none;
}
.fuel-const span {
  position: absolute;
  left: 4px;
  bottom: 3px;
  padding: 0 4px;
  background: rgba(255, 255, 255, 0.92);
  font-size: 10px;
  font-weight: 750;
  line-height: 1.3;
  color: #245864;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.fuel-grid { position: absolute; inset: 0; pointer-events: none; }
.fuel-grid .h, .fuel-grid .v { position: absolute; background: #e4edf1; }
.fuel-grid .h { left: 0; right: 0; height: 1px; }
.fuel-grid .v { top: 0; bottom: 0; width: 1px; }
.fuel-candles {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-end;
  height: 100%;
  min-width: 0;
}
.fuel-candle {
  flex: 1 1 0;
  min-width: 2px;
  height: 100%;
  padding: 0 1px;
  border: 0;
  background: transparent;
  display: flex;
  align-items: flex-end;
  cursor: crosshair;
}
.fuel-candle i {
  display: block;
  width: 100%;
  background: #9eb0b8;
}
.fuel-candle.up i { background: #c47b32; }
.fuel-candle.down i { background: var(--omc-accent); }
.fuel-candle.on i,
.fuel-candle:hover i,
.fuel-candle:focus-visible i { background: var(--omc-sidebar); }
.fuel-candle:focus-visible { outline: 2px solid #168c7f; outline-offset: 1px; }
.fuel-x { position: relative; grid-column: 2; grid-row: 2; }
.fuel-x span {
  position: absolute;
  top: 3px;
  transform: translateX(-50%);
  font-size: 10px;
  line-height: 1;
  color: var(--omc-faint, var(--omc-faint));
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.fuel-x span.start { transform: none; }
.fuel-x span.end { transform: translateX(-100%); }
.fuel-tip {
  position: fixed;
  z-index: 80;
  width: 176px;
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--omc-line, var(--omc-line));
  border-radius: 8px;
  background: var(--omc-surface);
  box-shadow: 0 8px 20px rgba(16, 44, 54, 0.12);
  display: flex;
  flex-direction: column;
  gap: 1px;
  pointer-events: none;
  font-size: 11px;
  color: var(--omc-muted, var(--omc-muted));
  font-variant-numeric: tabular-nums;
}
.fuel-tip b { color: var(--omc-ink, var(--omc-ink)); font-size: 14px; font-weight: 720; }
.fuel-tip small { margin-left: 2px; font-size: 10px; font-weight: 600; color: var(--omc-muted, var(--omc-muted)); }
@media (max-width: 720px) {
  .fuel-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    column-gap: 18px;
    row-gap: 12px;
  }
  .oos-then { flex: 0 1 auto; width: max-content; max-width: 100%; }
  .oos-then li { grid-template-columns: 52px max-content max-content; justify-content: start; }
  .fuel-now { flex: 0 0 auto; }
  .fuel-regions,
  .fuel-field { flex: 1 1 100%; min-width: 0; }
  .fuel-x span.mid, .fuel-grid .v.mid { display: none; }
}
</style>
