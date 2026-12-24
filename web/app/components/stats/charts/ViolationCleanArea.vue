<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { ShieldAlert } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, baseChartOptions, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type OutcomeWeek = {
  week: string
  inspections: number
  violPresent: number
  clean: number
}

const props = withDefaults(defineProps<{
  rows: OutcomeWeek[]
  compact?: boolean
  bare?: boolean
  fill?: boolean
  height?: number
  limit?: number
}>(), {
  compact: true,
  bare: false,
  fill: false,
  height: 180,
  limit: 52,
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
  const viol = rows.map(r => (100 * r.violPresent) / Math.max(r.inspections, 1))
  const clean = rows.map(r => (100 * r.clean) / Math.max(r.inspections, 1))
  return {
    type: 'line',
    data: {
      labels: rows.map(r => r.week),
      datasets: [
        {
          label: 'Violation',
          data: viol,
          borderColor: CHART_COLORS.rust,
          backgroundColor: 'rgba(138,83,68,0.22)',
          fill: true,
          tension: 0.28,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
        },
        {
          label: 'Clean',
          data: clean,
          borderColor: CHART_COLORS.slate,
          backgroundColor: 'rgba(77,100,114,0.18)',
          fill: true,
          tension: 0.28,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
        },
      ],
    },
    options: baseChartOptions({
      legend: true,
      beginAtZero: true,
      yMin: 0,
      yMax: 100,
      yFmt: v => fmtPct(v, 0),
      tooltipTitle: items => `Week of ${items[0]?.label}`,
      tooltipLines: item => {
        const r = rows[item.dataIndex]
        if (item.datasetIndex === 0) {
          return ` Violation present: ${fmtNum(r.violPresent)} (${fmtPct(viol[item.dataIndex], 1)})`
        }
        return ` Clean: ${fmtNum(r.clean)} (${fmtPct(clean[item.dataIndex], 1)})`
      },
    }),
  }
}, [toRef(props, 'rows'), toRef(props, 'limit')])
</script>

<template>
  <StatsChartShell title="Violations · clean" :compact="compact" :bare="bare" :fill="fill" :height="height">
    <template #mark><ShieldAlert class="ico" aria-hidden="true" /></template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico { color: var(--omc-num-crash); }
</style>
