<script setup lang="ts">
import { ref, toRef } from 'vue'
import { Layers } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, baseChartOptions, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type LevelRow = {
  level: string
  description: string
  total: number
  withOos: number
  driverOos: number
  vehicleOos: number
  avgDurationMin: number
  medianDurationMin?: number
}

const props = withDefaults(defineProps<{
  rows: LevelRow[]
  height?: number
  bare?: boolean
  fill?: boolean
}>(), { height: 220, bare: false, fill: false })

const canvas = ref<HTMLCanvasElement | null>(null)

function pct(n: number, d: number) {
  return d > 0 ? (100 * n) / d : 0
}

useLiveChart(canvas, () => {
  const rows = props.rows
  if (!rows.length) return null
  const options = baseChartOptions({
    legend: true,
    beginAtZero: true,
    xTitle: 'Inspection level',
    yTitle: 'OOS %',
    yFmt: v => fmtPct(v, 0),
    tooltipTitle: items => {
      const r = rows[items[0]?.dataIndex ?? 0]
      return r ? `Level ${r.level} · ${r.description}` : ''
    },
    tooltipLines: item => {
      const r = rows[item.dataIndex]
      if (item.datasetIndex === 2) return ` Avg minutes: ${fmtNum(r.avgDurationMin, 1)}`
      const median = r.medianDurationMin != null ? ` · median ${fmtNum(r.medianDurationMin, 1)}m` : ''
      return [
        ` ${item.dataset.label}: ${fmtPct(Number(item.raw), 1)}`,
        ` Inspections: ${fmtNum(r.total)}${median}`,
      ]
    },
  })
  options.scales = {
    ...options.scales,
    y1: {
      position: 'right',
      beginAtZero: true,
      title: { display: true, text: 'Minutes', color: CHART_COLORS.muted, font: { size: 10, weight: 600 } },
      ticks: {
        color: CHART_COLORS.muted,
        font: { size: 10 },
        callback: v => `${fmtNum(Number(v), 0)}m`,
      },
      grid: { drawOnChartArea: false },
    },
  }
  return {
    type: 'bar',
    data: {
      labels: rows.map(r => `L${r.level}`),
      datasets: [
        { type: 'bar', label: 'Driver OOS', data: rows.map(r => pct(r.driverOos, r.total)), backgroundColor: CHART_COLORS.blue, borderRadius: 4, yAxisID: 'y', order: 2 },
        { type: 'bar', label: 'Vehicle OOS', data: rows.map(r => pct(r.vehicleOos, r.total)), backgroundColor: CHART_COLORS.ink, borderRadius: 4, yAxisID: 'y', order: 2 },
        { type: 'line', label: 'Avg minutes', data: rows.map(r => r.avgDurationMin), borderColor: '#c2410c', backgroundColor: '#c2410c', tension: 0.2, pointRadius: 3, yAxisID: 'y1', order: 1 },
      ],
    },
    options,
  }
}, [toRef(props, 'rows')])
</script>

<template>
  <StatsChartShell compact title="Level OOS" :bare="bare" :fill="fill" :height="height">
    <template #mark><Layers class="ico" aria-hidden="true" /></template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico { color: var(--omc-chart-teal); }
</style>
