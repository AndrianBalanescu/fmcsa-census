<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Chart, ChartConfiguration } from 'chart.js'
import { chartPalette, destroyChart, mountChart, replaceChartData } from '~/composables/useChartCanvas'

const palette = chartPalette()
import { VIOLATION_BASICS } from '~/composables/useCarrierViolations'

const props = defineProps<{
  title: string
  note: string
  unit: string
  loading: boolean
  error: string
  embedded?: boolean
  rows: { month: number; key: string; n: number; basic?: string }[] | null
}>()

function basicRank(name: string): number {
  const at = (VIOLATION_BASICS as readonly string[]).indexOf(name)
  return at === -1 ? VIOLATION_BASICS.length : at
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const windowMonths = ref<number | null>(null)
const hidden = ref(new Set<string>())
const canvas = ref<HTMLCanvasElement | null>(null)
let chart: Chart | null = null

function monthName(ym: number): string {
  const name = MONTHS[(ym % 100) - 1] || ''
  return `${name} ${Math.floor(ym / 100)}`
}

const view = computed(() => {
  const rows = props.rows || []
  const months = [...new Set(rows.map(row => row.month))].filter(month => month >= 190001).sort((a, b) => a - b)
  const sliced = windowMonths.value ? months.slice(-windowMonths.value) : months
  const keep = new Set(sliced)
  const totals = new Map<string, number>()
  const basicOf = new Map<string, Set<string>>()
  const basicTotals = new Map<string, number>()
  for (const row of rows) {
    if (!keep.has(row.month)) continue
    totals.set(row.key, (totals.get(row.key) || 0) + row.n)
    if (row.basic) {
      const names = basicOf.get(row.key) || new Set<string>()
      names.add(row.basic)
      basicOf.set(row.key, names)
      basicTotals.set(row.basic, (basicTotals.get(row.basic) || 0) + row.n)
    }
  }
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const head = ranked.slice(0, 12)
  const tail = new Set(ranked.slice(12).map(([key]) => key))
  const byKey = new Map<string, number[]>()
  for (const [key] of head) byKey.set(key, sliced.map(() => 0))
  if (tail.size) byKey.set('Other groups', sliced.map(() => 0))
  const index = new Map(sliced.map((month, i) => [month, i]))
  for (const row of rows) {
    const at = index.get(row.month)
    if (at == null) continue
    const key = tail.has(row.key) ? 'Other groups' : row.key
    const line = byKey.get(key)
    if (line) line[at] = (line[at] || 0) + row.n
  }
  const series = [...byKey.entries()].map(([key, points], i) => ({
    key,
    points,
    total: points.reduce((sum, n) => sum + n, 0),
    color: palette[i % palette.length] || '#4d6472',
    basic: key === 'Other groups' ? '' : [...(basicOf.get(key) || [])].sort().join(', ')
  }))
  const basics = [...basicTotals.entries()]
    .map(([name, n]) => ({ name, n }))
    .sort((a, b) => basicRank(a.name) - basicRank(b.name) || b.n - a.n || a.name.localeCompare(b.name))
  return { months: sliced, series, basics }
})

const shown = computed(() => view.value.series.filter(series => !hidden.value.has(series.key)))

function config(): ChartConfiguration<'line'> {
  const labels = view.value.months.map(monthName)
  return {
    type: 'line',
    data: {
      labels,
      datasets: shown.value.map((series, index) => ({
        label: series.key,
        data: series.points,
        borderColor: series.color,
        backgroundColor: index === 0 ? `${series.color}22` : 'transparent',
        fill: index === 0,
        borderWidth: 2,
        pointRadius: 0,
        pointHitRadius: 8,
        tension: 0.25,
        spanGaps: false
      }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 240 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#172b3a',
          titleColor: '#fff',
          bodyColor: '#d7e4ea',
          padding: 8,
          boxPadding: 3
        }
      },
      scales: {
        x: {
          ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8, color: '#6b7e89', font: { size: 10 } },
          grid: { color: '#e4eef2' }
        },
        y: {
          beginAtZero: true,
          ticks: { color: '#6b7e89', font: { size: 10 } },
          grid: { color: '#e4eef2' }
        }
      }
    }
  }
}

function draw() {
  const el = canvas.value
  if (!el || props.loading || props.error || !view.value.months.length) {
    destroyChart(chart)
    chart = null
    return
  }
  const next = config()
  if (!chart) chart = mountChart(el, next)
  else replaceChartData(chart, next)
}

watch([shown, () => view.value.months.join(','), () => props.loading, () => props.error], () => draw())
watch(canvas, () => draw())
onBeforeUnmount(() => destroyChart(chart))

function toggle(key: string) {
  const next = new Set(hidden.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  hidden.value = next
}

function showAll() {
  hidden.value = new Set()
}

function hideAll() {
  hidden.value = new Set(view.value.series.map(series => series.key))
}
</script>

<template>
  <section class="cat-chart" :class="{ embedded }" :aria-label="title">
    <header>
      <h3 v-if="!embedded">{{ title }}</h3>
      <p>{{ note }}</p>
    </header>
    <div class="cat-tools">
      <span>Period</span>
      <button type="button" :class="{ on: windowMonths === 6 }" @click="windowMonths = 6">6mo</button>
      <button type="button" :class="{ on: windowMonths === 12 }" @click="windowMonths = 12">1yr</button>
      <button type="button" :class="{ on: windowMonths === 24 }" @click="windowMonths = 24">2yr</button>
      <button type="button" :class="{ on: windowMonths === null }" @click="windowMonths = null">All</button>
    </div>
    <p v-if="loading" class="cat-state">Reading {{ unit }} by month…</p>
    <p v-else-if="error" class="cat-state" role="alert">{{ error }}</p>
    <p v-else-if="!view.months.length" class="cat-state">No dated {{ unit }} in this file.</p>
    <div v-if="!loading && !error && view.basics.length" class="cat-basics" aria-label="Citation rows by BASIC">
      <span>By BASIC</span>
      <span v-for="row in view.basics" :key="row.name" class="cat-basic-n">{{ row.name }} <b>{{ row.n.toLocaleString('en-US') }}</b></span>
    </div>
    <div v-if="!loading && !error && view.months.length" class="cat-plot"><canvas ref="canvas" /></div>
    <div v-if="view.series.length" class="cat-legend">
      <button type="button" @click="showAll">Select all</button>
      <button type="button" @click="hideAll">Clear all</button>
      <button
        v-for="series in view.series"
        :key="series.key"
        type="button"
        class="cat-key"
        :class="{ off: hidden.has(series.key) }"
        :title="`${series.total.toLocaleString('en-US')} ${unit}`"
        @click="toggle(series.key)"
      >
        <i :style="{ background: series.color }" />
        {{ series.key }}
        <em v-if="series.basic">{{ series.basic }}</em>
        <b>{{ series.total.toLocaleString('en-US') }}</b>
      </button>
    </div>
  </section>
</template>

<style scoped>
.cat-chart {
  margin: 8px 0 12px;
  padding: 12px 12px 8px;
  border: 1px solid var(--omc-chart-grid);
  border-radius: 12px;
  background: var(--omc-surface);
}
.cat-chart.embedded { margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; }
.cat-chart h3 { margin: 0; font-size: 14px; font-weight: 700; color: var(--omc-ink); }
.cat-chart header p { margin: 4px 0 0; max-width: 70ch; font-size: 11px; line-height: 1.4; color: var(--omc-chart-muted); }
.cat-tools { display: flex; align-items: center; gap: 4px; margin: 8px 0; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-chart-muted); }
.cat-tools button, .cat-legend > button {
  border: 0; border-radius: 999px; background: var(--omc-chart-soft); color: #3d5564;
  font-size: 11px; font-weight: 650; line-height: 1; padding: 4px 8px; cursor: pointer;
}
.cat-tools button.on { background: var(--omc-ink); color: var(--omc-surface); }
.cat-plot { height: 220px; }
.cat-state { margin: 8px 0; font-size: 12px; color: var(--omc-chart-muted); }
.cat-legend { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
.cat-key {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--omc-chart-grid); border-radius: 999px; background: var(--omc-surface);
  color: var(--omc-ink); font-size: 11px; line-height: 1; padding: 3px 8px 3px 6px; cursor: pointer;
}
.cat-key i { width: 8px; height: 8px; border-radius: 99px; }
.cat-key em { font-style: normal; color: var(--omc-chart-muted); font-weight: 500; }
.cat-key b { font-variant-numeric: tabular-nums; font-weight: 650; }
.cat-key.off { opacity: 0.4; }
.cat-basics { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 0 0 8px; }
.cat-basics > span:first-child { font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-chart-muted); }
.cat-basic-n {
  border: 1px solid var(--omc-chart-grid); border-radius: 999px; background: var(--omc-surface);
  color: var(--omc-ink); font-size: 11px; line-height: 1; padding: 3px 8px;
}
.cat-basic-n b { font-variant-numeric: tabular-nums; font-weight: 650; }
</style>
