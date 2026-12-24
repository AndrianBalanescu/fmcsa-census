<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { Truck } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, baseChartOptions, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type ModelYearOosRow = {
  year: number
  inspections: number
  vehicleOosRate: number
  driverOosRate: number
}

const props = withDefaults(defineProps<{
  rows: ModelYearOosRow[]
  compact?: boolean
  bare?: boolean
  fill?: boolean
  height?: number
  title?: string
}>(), {
  compact: true,
  bare: false,
  fill: false,
  height: 168,
  title: 'Model year OOS',
})

const canvas = ref<HTMLCanvasElement | null>(null)
const sorted = computed(() => [...props.rows].sort((a, b) => a.year - b.year))

useLiveChart(canvas, () => {
  const rows = sorted.value
  if (!rows.length) return null
  return {
    type: 'line',
    data: {
      labels: rows.map(r => String(r.year)),
      datasets: [
        {
          label: 'Vehicle',
          data: rows.map(r => r.vehicleOosRate),
          borderColor: CHART_COLORS.ink,
          backgroundColor: CHART_COLORS.ink,
          borderWidth: 2,
          tension: 0.22,
          pointRadius: rows.length > 20 ? 0 : 2.5,
          pointHoverRadius: 5,
        },
        {
          label: 'Driver',
          data: rows.map(r => r.driverOosRate),
          borderColor: CHART_COLORS.blue,
          backgroundColor: CHART_COLORS.blue,
          borderWidth: 2,
          tension: 0.22,
          pointRadius: rows.length > 20 ? 0 : 2.5,
          pointHoverRadius: 5,
        },
      ],
    },
    options: baseChartOptions({
      legend: true,
      beginAtZero: true,
      yFmt: v => fmtPct(v, 1),
      tooltipTitle: items => `Model year ${items[0]?.label}`,
      tooltipLines: item => {
        const r = rows[item.dataIndex]
        return [
          ` ${item.dataset.label}: ${fmtPct(Number(item.raw), 2)}`,
          ` ${fmtNum(r.inspections)} tractor inspections`,
        ]
      },
    }),
  }
}, [toRef(props, 'rows')])
</script>

<template>
  <StatsChartShell :title="title" :compact="compact" :bare="bare" :fill="fill" :height="height">
    <template #mark><Truck class="ico" aria-hidden="true" /></template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico { color: var(--omc-ink); }
</style>
