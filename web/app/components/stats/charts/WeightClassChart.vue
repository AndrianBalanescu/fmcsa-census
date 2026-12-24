<script setup lang="ts">
import { ref, toRef } from 'vue'
import { Scale } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type WeightRow = {
  id: string
  label: string
  total: number
  withOos: number
  avgDurationMin: number
}

const props = withDefaults(defineProps<{
  rows: WeightRow[]
  height?: number
  compact?: boolean
  bare?: boolean
  fill?: boolean
}>(), { height: 220, compact: true, bare: false, fill: false })

const canvas = ref<HTMLCanvasElement | null>(null)

function oosPct(r: WeightRow) {
  return r.total > 0 ? (100 * r.withOos) / r.total : 0
}

useLiveChart(canvas, () => {
  const rows = props.rows
  if (!rows.length) return null
  const labels = rows.map(r => r.label.replace(/ \(.*/, ''))
  return {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { type: 'bar', label: 'Inspections', data: rows.map(r => r.total), backgroundColor: CHART_COLORS.blue, borderRadius: 4, xAxisID: 'x', order: 2 },
        { type: 'line', label: 'Avg minutes', data: rows.map(r => r.avgDurationMin), borderColor: '#c2410c', backgroundColor: '#c2410c', tension: 0.2, pointRadius: 3, xAxisID: 'x1', order: 1 },
      ],
    },
    options: {
      indexAxis: 'y' as const,
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: true, position: 'bottom', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10, weight: 600 }, color: CHART_COLORS.ink } },
        tooltip: {
          callbacks: {
            label: (item: { dataIndex: number, datasetIndex?: number }) => {
              const r = rows[item.dataIndex]
              if (item.datasetIndex === 1) return ` Avg minutes: ${fmtNum(r.avgDurationMin, 1)}`
              return ` Inspections: ${fmtNum(r.total)} · OOS ${fmtPct(oosPct(r), 1)}`
            },
          },
        },
      },
      scales: {
        x: {
          beginAtZero: true,
          title: { display: true, text: 'Inspections', color: CHART_COLORS.muted, font: { size: 10, weight: 600 } },
          ticks: { callback: (v: string | number) => fmtNum(Number(v)), maxTicksLimit: 4, color: CHART_COLORS.muted, font: { size: 10 } },
          grid: { color: CHART_COLORS.grid },
        },
        x1: {
          position: 'top',
          beginAtZero: true,
          title: { display: true, text: 'Minutes', color: CHART_COLORS.muted, font: { size: 10, weight: 600 } },
          ticks: { callback: (v: string | number) => `${fmtNum(Number(v), 0)}m`, color: '#c2410c', font: { size: 10 } },
          grid: { drawOnChartArea: false },
        },
        y: {
          title: { display: true, text: 'GVWR class', color: CHART_COLORS.muted, font: { size: 10, weight: 600 } },
          ticks: { autoSkip: false, font: { size: 9 }, color: CHART_COLORS.ink },
          grid: { display: false },
        },
      },
    },
  }
}, [toRef(props, 'rows')])
</script>

<template>
  <StatsChartShell :compact="compact" title="Weight class" :bare="bare" :fill="fill" :height="height">
    <template #mark><Scale class="ico" aria-hidden="true" /></template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico { color: var(--omc-ink); }
</style>
