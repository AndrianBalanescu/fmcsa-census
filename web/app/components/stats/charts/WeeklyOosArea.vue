<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { User, Truck } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, baseChartOptions, fmtNum, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

export type WeeklyOosRow = {
  week: string
  driverInsp: number
  driverOos: number
  vehicleInsp: number
  vehicleOos: number
  inspections?: number
  days?: number
}

const props = withDefaults(defineProps<{
  rows: WeeklyOosRow[]
  compact?: boolean
  bare?: boolean
  fill?: boolean
  height?: number
  title?: string
  limit?: number
}>(), {
  compact: true,
  bare: false,
  fill: false,
  height: 180,
  title: 'Weekly OOS',
  limit: 52,
})

const canvas = ref<HTMLCanvasElement | null>(null)
const shown = computed(() => {
  const rows = props.rows
  if (!props.limit || rows.length <= props.limit) return rows
  return rows.slice(-props.limit)
})

function rate(oos: number, insp: number) {
  return insp > 0 ? (100 * oos) / insp : null
}

useLiveChart(canvas, () => {
  const rows = shown.value
  if (!rows.length) return null
  const driver = rows.map(r => rate(r.driverOos, r.driverInsp))
  const vehicle = rows.map(r => rate(r.vehicleOos, r.vehicleInsp))
  return {
    type: 'line',
    data: {
      labels: rows.map(r => r.week),
      datasets: [
        {
          label: 'Driver',
          data: driver,
          borderColor: CHART_COLORS.blue,
          backgroundColor: 'rgba(26,86,196,0.18)',
          fill: true,
          tension: 0.28,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
        },
        {
          label: 'Vehicle',
          data: vehicle,
          borderColor: CHART_COLORS.rust,
          backgroundColor: 'rgba(138,83,68,0.16)',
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
      yFmt: v => fmtPct(v, 1),
      tooltipTitle: items => `Week of ${items[0]?.label}`,
      tooltipLines: item => {
        const r = rows[item.dataIndex]
        if (item.datasetIndex === 0) {
          return [
            ` Driver: ${fmtPct(driver[item.dataIndex], 2)}`,
            ` ${fmtNum(r.driverOos)} OOS of ${fmtNum(r.driverInsp)} driver inspections`,
          ]
        }
        return [
          ` Vehicle: ${fmtPct(vehicle[item.dataIndex], 2)}`,
          ` ${fmtNum(r.vehicleOos)} OOS of ${fmtNum(r.vehicleInsp)} vehicle inspections`,
        ]
      },
    }),
  }
}, [toRef(props, 'rows'), toRef(props, 'limit')])
</script>

<template>
  <StatsChartShell :title="title" :compact="compact" :bare="bare" :fill="fill" :height="height">
    <template #mark>
      <User class="ico driver" aria-hidden="true" />
      <Truck class="ico vehicle" aria-hidden="true" />
    </template>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.ico.driver { color: var(--omc-num-drivers); }
.ico.vehicle { color: var(--omc-num-crash); }
</style>
