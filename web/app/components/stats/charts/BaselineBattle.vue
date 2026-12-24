<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { Gauge } from 'lucide-vue-next'
import StatsChartShell from '~/components/stats/charts/StatsChartShell.vue'
import { CHART_COLORS, baseChartOptions, fmtPct } from '~/composables/useChartCanvas'
import { useLiveChart } from '~/composables/useLiveChart'

/** File literals from build_safety_24mo — tagged 2009–2010, not a current national benchmark. */
const BASELINE_CONSTANTS = [
  { key: 'driver' as const, label: 'Driver', then: 5.51 },
  { key: 'vehicle' as const, label: 'Vehicle', then: 20.72 },
  { key: 'hazmat' as const, label: 'Hazmat', then: 4.5 },
] as const

const props = withDefaults(defineProps<{
  driverRate: number | null
  vehicleRate: number | null
  hazmatRate: number | null
  /** Snapshot / generation stamp shown on the “now” side. */
  nowLabel?: string
  thenYear?: string
  compact?: boolean
  bare?: boolean
  fill?: boolean
  height?: number
  inspTotal?: number | null
  crashTotal?: number | null
}>(), {
  nowLabel: 'This snapshot',
  thenYear: '2009–2010',
  compact: false,
  bare: false,
  fill: false,
  height: 200,
})

const canvas = ref<HTMLCanvasElement | null>(null)

const rows = computed(() => BASELINE_CONSTANTS.map(item => {
  const now = item.key === 'driver' ? props.driverRate
    : item.key === 'vehicle' ? props.vehicleRate
      : props.hazmatRate
  const delta = now == null ? null : Math.round((now - item.then) * 10) / 10
  return { ...item, now, delta }
}))

function deltaText(delta: number | null): string {
  if (delta == null) return '—'
  if (delta === 0) return '0.0 pt'
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)} pt`
}

useLiveChart(canvas, () => {
  const list = rows.value
  if (!list.some(r => r.now != null)) return null
  return {
    type: 'bar',
    data: {
      labels: list.map(r => r.label),
      datasets: [
        {
          label: `${props.thenYear} constant`,
          data: list.map(r => r.then),
          backgroundColor: 'rgba(107,126,137,0.42)',
          borderColor: CHART_COLORS.muted,
          borderWidth: 1,
          borderRadius: 6,
          barPercentage: 0.72,
          categoryPercentage: 0.7,
        },
        {
          label: props.nowLabel,
          data: list.map(r => r.now ?? 0),
          backgroundColor: CHART_COLORS.green,
          borderRadius: 6,
          barPercentage: 0.72,
          categoryPercentage: 0.7,
        },
      ],
    },
    options: (() => {
      const options = baseChartOptions({
        legend: !props.compact,
        beginAtZero: true,
        yFmt: v => fmtPct(v, 1),
        tooltipTitle: items => items[0]?.label ?? '',
        tooltipLines: item => {
          const r = list[item.dataIndex]
          if (item.datasetIndex === 0) {
            return ` ${props.thenYear} file constant: ${fmtPct(r.then, 2)}`
          }
          return [
            ` ${props.nowLabel}: ${fmtPct(r.now, 2)}`,
            ` Delta vs constant: ${deltaText(r.delta)}`,
          ]
        },
      })
      options.layout = { padding: { top: props.compact ? 26 : 8, left: 0, right: 0, bottom: 0 } }
      return options
    })(),
  }
}, [toRef(props, 'driverRate'), toRef(props, 'vehicleRate'), toRef(props, 'hazmatRate'), toRef(props, 'nowLabel')])
</script>

<template>
  <StatsChartShell
    title="vs 2009–2010"
    :compact="compact"
    :bare="bare"
    :fill="fill"
    :height="height"
  >
    <template #mark><Gauge class="ico" aria-hidden="true" /></template>
    <div class="on-plot" title="5.51 / 20.72 / 4.5 are 2009–2010 file literals, not a current national benchmark.">
      <span v-for="row in rows" :key="row.key" class="stat">
        <i>{{ row.label }}</i>
        <b>{{ row.now == null ? '—' : fmtPct(row.now, 1) }}</b>
        <em :class="{ up: row.delta != null && row.delta > 0, down: row.delta != null && row.delta < 0 }">{{ deltaText(row.delta) }}</em>
      </span>
    </div>
    <canvas ref="canvas" />
  </StatsChartShell>
</template>

<style scoped>
.on-plot {
  position: absolute;
  z-index: 2;
  top: 2px;
  left: 4px;
  right: 4px;
  display: flex;
  gap: 4px;
  pointer-events: none;
}
.stat {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.9);
  color: var(--omc-ink);
  line-height: 1.3;
}
.stat i {
  font-style: normal;
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--omc-muted);
}
.stat b {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}
.stat em {
  font-style: normal;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--omc-muted);
}
.stat em.up { color: var(--omc-num-crash); }
.stat em.down { color: var(--omc-accent); }
.ico { color: var(--omc-ink); }
</style>
