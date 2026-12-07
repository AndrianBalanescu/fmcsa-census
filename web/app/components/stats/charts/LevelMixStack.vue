<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { Layers } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, baseChartOptions, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type LevelMixWeek = {
  week: string
  inspections: number
  levels: { '1': number; '2': number; '3': number; '5': number; other: number }
}

const BANDS = [
  { key: '1' as const, label: '1 · driver + truck', color: CHART_COLORS.slate },
  { key: '2' as const, label: '2 · walk-around, both', color: CHART_COLORS.blue },
  { key: '3' as const, label: '3 · driver only', color: CHART_COLORS.teal },
  { key: '5' as const, label: '5 · truck only', color: CHART_COLORS.rust },
  { key: 'other' as const, label: '4 and 6', color: CHART_COLORS.sand },
]

const props = withDefaults(defineProps<{
  rows: LevelMixWeek[]
  compact?: boolean
  bare?: boolean
  fill?: boolean
  height?: number
  limit?: number
  title?: string
}>(), {
  compact: true,
  bare: false,
  fill: false,
  height: 180,
  limit: 52,
  title: 'Level mix',
})

const canvas = ref<HTMLCanvasElement | null>(null)
const shown = computed(() => {
  const rows = props.rows
  if (!props.limit || rows.length <= props.limit) return rows
  return rows.slice(-props.limit)
})

useLiveChart(canvas, () => {
  const rows = shown.value
  if (!rows.length) return null
  return {
    type: 'bar',
    data: {
      labels: rows.map(r => r.week),
      datasets: BANDS.map(band => ({
        label: band.label,
        data: rows.map(r => (100 * r.levels[band.key]) / Math.max(r.inspections, 1)),
        backgroundColor: band.color,
        stack: 'levels',
        barPercentage: 0.95,
        categoryPercentage: 0.98,
      })),
    },
    options: baseChartOptions({
      stacked: true,
      legend: true,
      beginAtZero: true,
      xTitle: 'Week',
      yTitle: 'Share of inspections',
      yMin: 0,
      yMax: 100,
      yFmt: v => fmtPct(v, 0),
      tooltipTitle: items => {
        const r = rows[items[0]?.dataIndex ?? 0]
        return r ? `Week of ${r.week} · ${fmtNum(r.inspections)} rows` : ''
      },
      tooltipLines: item => {
        const r = rows[item.dataIndex]
        const band = BANDS[item.datasetIndex]
        const count = r.levels[band.key]
        return ` ${band.label}: ${fmtNum(count)} (${fmtPct((100 * count) / Math.max(r.inspections, 1), 1)})`
      },
    }),
  }
}, [toRef(props, 'rows'), toRef(props, 'limit')])
</script>

<template>
  <StatsChartShell :title="title" :compact="compact" :bare="bare" :fill="fill" :height="height">
    <template #mark><Layers class="ico" aria-hidden="true" /></template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico { color: #1a56c4; }
</style>
