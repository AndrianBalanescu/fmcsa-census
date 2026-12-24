<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { MapPin } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type StationRow = {
  state: string
  name: string
  facility: string
  total: number
  withOos: number
  driverOos: number
  vehicleOos: number
  avgDurationMin: number
}

const props = withDefaults(defineProps<{
  rows: StationRow[]
  height?: number
  limit?: number
  bare?: boolean
  fill?: boolean
}>(), { height: 168, limit: 8, bare: false, fill: false })

const canvas = ref<HTMLCanvasElement | null>(null)
const shown = computed(() => props.rows.slice(0, props.limit))

function oosPct(r: StationRow) {
  return r.total > 0 ? (100 * r.withOos) / r.total : 0
}

useLiveChart(canvas, () => {
  const rows = shown.value
  if (!rows.length) return null
  const labels = rows.map(r => `${r.state} · ${r.name.slice(0, 18)}`)
  const peak = Math.max(...rows.map(r => r.total))
  return {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Inspections',
        data: rows.map(r => r.total),
        backgroundColor: CHART_COLORS.ink,
        borderRadius: 2,
        barThickness: 8,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: 'y',
      layout: { padding: { left: 0, right: 4, top: 0, bottom: 0 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => {
              const r = rows[ctx.dataIndex]
              return ` ${fmtNum(r.total)} · OOS ${fmtPct(oosPct(r), 1)} · avg ${fmtNum(r.avgDurationMin, 1)}m`
            },
          },
        },
      },
      scales: {
        x: {
          beginAtZero: true,
          max: peak,
          title: { display: false },
          ticks: { maxTicksLimit: 4, font: { size: 9 }, callback: v => fmtNum(Number(v)) },
          grid: { color: CHART_COLORS.grid, drawTicks: false },
          border: { display: false },
        },
        y: {
          ticks: { font: { size: 9 }, padding: 2 },
          grid: { display: false },
          border: { display: false },
        },
      },
    },
  }
}, [toRef(props, 'rows'), toRef(props, 'limit')])
</script>

<template>
  <StatsChartShell compact title="Top stations" :bare="bare" :fill="fill" :height="height">
    <template #mark><MapPin class="ico" aria-hidden="true" /></template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico { color: var(--omc-ink); }
</style>
