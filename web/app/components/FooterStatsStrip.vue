<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useFuelPrice } from '~/composables/useFuelPrice'

// EIA weekly diesel on a price/time grid. Inspection cards live on the empty desk.

const { nationalAverage, monthlyAverages, recentWeeks, regions, releaseDate } = useFuelPrice()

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

const axis = computed(() => {
  const prices = candles.value.map(c => c.price)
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
    <NuxtLink v-if="price != null" to="/status" class="fuel-now">
      <span>Diesel</span>
      <b>{{ money(price) }}</b>
      <small>/gal</small>
      <em v-if="shown">{{ shown.label }}</em>
    </NuxtLink>

    <div v-if="regionRows.length" class="fuel-regions" aria-label="EIA diesel regions">
      <span>EIA diesel regions</span>
      <ul>
        <li v-for="row in regionRows" :key="row.name">
          <em>{{ row.name }}</em>
          <b>{{ money(row.price) }}</b>
        </li>
      </ul>
      <small v-if="releaseDate">{{ releaseDate }}</small>
    </div>

    <div v-if="candles.length" class="fuel-field">
      <div class="fuel-y" aria-hidden="true">
        <span v-for="tick in axis.ticks" :key="tick" :style="{ bottom: yBottom(tick) }">{{ axisMoney(tick) }}</span>
      </div>
      <div class="fuel-stage">
        <div class="fuel-grid" aria-hidden="true">
          <i v-for="tick in axis.ticks" :key="`h-${tick}`" class="h" :style="{ bottom: yBottom(tick) }" />
          <i v-for="tick in xTicks" :key="`v-${tick.key}`" class="v" :class="tick.place" :style="{ left: tick.left }" />
        </div>
        <div class="fuel-candles" role="list" aria-label="EIA diesel prices by week">
          <button
            v-for="c in candles"
            :key="c.key"
            type="button"
            class="fuel-candle"
            :class="{ up: (c.delta ?? 0) > 0, down: (c.delta ?? 0) < 0, on: hovered?.key === c.key }"
            role="listitem"
            :title="tip(c)"
            :aria-label="tip(c)"
            @mouseenter="place(c, $event)"
            @focus="place(c, $event)"
          >
            <i :style="{ height: yBottom(c.price) }" />
          </button>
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
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto auto;
  column-gap: 16px;
  row-gap: 8px;
  align-items: end;
  padding: 12px 0 2px;
}
.fuel-now { grid-row: 1 / span 2; align-self: end; }
.fuel-regions { grid-column: 2; grid-row: 1; min-width: 0; }
.fuel-regions > span { display: block; margin-bottom: 4px; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--omc-faint, #7b909b); }
.fuel-regions ul { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 0; padding: 0; list-style: none; }
.fuel-regions li { display: flex; flex-direction: column; min-width: 0; }
.fuel-regions em { font-style: normal; font-size: 10px; color: var(--omc-muted, #526777); }
.fuel-regions b { font-size: 12px; font-weight: 720; font-variant-numeric: tabular-nums; color: var(--omc-ink, #172b3a); }
.fuel-regions small { display: block; margin-top: 2px; font-size: 10px; color: var(--omc-faint, #7b909b); }
.fuel-field { grid-column: 2; grid-row: 2; }
.fuel-now {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  color: var(--omc-ink, #172b3a);
  text-decoration: none;
  white-space: nowrap;
}
.fuel-now span { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--omc-accent, #087f73); }
.fuel-now b { font-size: 22px; font-weight: 720; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; line-height: 1.1; }
.fuel-now small, .fuel-now em { font-style: normal; font-size: 11px; color: var(--omc-muted, #526777); font-variant-numeric: tabular-nums; }
.fuel-field {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  grid-template-rows: 92px 16px;
  min-width: 0;
}
.fuel-y { position: relative; grid-column: 1; grid-row: 1; }
.fuel-y span {
  position: absolute;
  right: 6px;
  transform: translateY(50%);
  font-size: 10px;
  line-height: 1;
  color: var(--omc-faint, #7b909b);
  font-variant-numeric: tabular-nums;
}
.fuel-stage {
  position: relative;
  grid-column: 2;
  grid-row: 1;
  border-left: 1px solid #d5e0e6;
  border-bottom: 1px solid #d5e0e6;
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
.fuel-candle.down i { background: #087f73; }
.fuel-candle.on i,
.fuel-candle:hover i,
.fuel-candle:focus-visible i { background: #102c36; }
.fuel-candle:focus-visible { outline: 2px solid #168c7f; outline-offset: 1px; }
.fuel-x { position: relative; grid-column: 2; grid-row: 2; }
.fuel-x span {
  position: absolute;
  top: 3px;
  transform: translateX(-50%);
  font-size: 10px;
  line-height: 1;
  color: var(--omc-faint, #7b909b);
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
  border: 1px solid var(--omc-line, #dce5eb);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 20px rgba(16, 44, 54, 0.12);
  display: flex;
  flex-direction: column;
  gap: 1px;
  pointer-events: none;
  font-size: 11px;
  color: var(--omc-muted, #526777);
  font-variant-numeric: tabular-nums;
}
.fuel-tip b { color: var(--omc-ink, #172b3a); font-size: 14px; font-weight: 720; }
.fuel-tip small { margin-left: 2px; font-size: 10px; font-weight: 600; color: var(--omc-muted, #526777); }
@media (max-width: 720px) {
  .fuel-strip { grid-template-columns: 1fr; }
  .fuel-now, .fuel-regions, .fuel-field { grid-column: 1; grid-row: auto; }
  .fuel-x span.mid, .fuel-grid .v.mid { display: none; }
}
</style>
