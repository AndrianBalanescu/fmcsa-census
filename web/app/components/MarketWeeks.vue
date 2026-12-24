<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Chart } from 'chart.js'
import { siteUrl } from '~/composables/useSiteUrl'
import {
  CHART_COLORS,
  baseChartOptions,
  constantLinePlugin,
  destroyChart,
  fmtNum,
  fmtPct,
  mountChart,
} from '~/composables/useChartCanvas'

interface Levels { '1': number; '2': number; '3': number; '5': number; other: number }
interface Week {
  week: string
  days: number
  inspections: number
  driver_insp: number
  driver_oos: number
  vehicle_insp: number
  vehicle_oos: number
  viol_present: number
  viol_zero: number
  viol_blank: number
  clean: number
  levels: Levels
  driver_low: number | null
  driver_high: number | null
  driver_wick_days: number
  vehicle_low: number | null
  vehicle_high: number | null
  vehicle_wick_days: number
  hazmat_insp?: number
  hazmat_oos?: number
  hazmat_low?: number | null
  hazmat_high?: number | null
  upload_lag_median?: number | null
}
interface CrashWeek { week: string; crashes: number; fatal_crashes: number; injury_crashes: number; tow_away: number }
interface WeekFile {
  dataset_version: string
  row_count: number
  min_date: string
  max_date: string
  wick_floor: number
  constants: { driver: number; vehicle: number; hazmat: number; year: string }
  hazmat_from_source_csv: boolean
  crash_weeks: CrashWeek[] | null
  weeks: Week[]
}
interface SnapshotRow {
  dataset_version: string
  driver_oos: number
  driver_insp: number
  vehicle_oos: number
  vehicle_insp: number
  hazmat_oos: number
  hazmat_insp: number
  insp_total: number
  crash_total: number
  profile_rows: number | null
  live_orders: number | null
  past_rescind_rows: number | null
}
interface CrashMonth { month: string; total: number; fatal_crashes: number; injury_crashes: number; tow_away: number }

const props = defineProps<{ crashes: CrashMonth[] }>()

const file = ref<WeekFile | null>(null)
const snapshots = ref<SnapshotRow[]>([])
const loading = ref(true)
const error = ref('')
const kind = ref<'driver' | 'vehicle' | 'hazmat'>('driver')
const span = ref<26 | 52 | 0>(52)

const rateCanvas = ref<HTMLCanvasElement | null>(null)
const volCanvas = ref<HTMLCanvasElement | null>(null)
const levelCanvas = ref<HTMLCanvasElement | null>(null)
const outcomeCanvas = ref<HTMLCanvasElement | null>(null)
const crashCanvas = ref<HTMLCanvasElement | null>(null)

let rateChart: Chart | null = null
let volChart: Chart | null = null
let levelChart: Chart | null = null
let outcomeChart: Chart | null = null
let crashChart: Chart | null = null

onMounted(async () => {
  try {
    const [weeksRes, snapRes] = await Promise.all([
      fetch(siteUrl('data/market_weeks.json'), { cache: 'no-cache' }),
      fetch(siteUrl('data/market_snapshots.json'), { cache: 'no-cache' }),
    ])
    if (!weeksRes.ok) throw new Error(`Weekly file unavailable (HTTP ${weeksRes.status})`)
    const body = await weeksRes.json() as WeekFile
    if (!body.weeks?.length) throw new Error('Weekly file has no rows')
    file.value = body
    if (snapRes.ok) {
      const snap = await snapRes.json() as { rows?: SnapshotRow[] }
      snapshots.value = snap.rows || []
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
})

onUnmounted(() => {
  destroyChart(rateChart)
  destroyChart(volChart)
  destroyChart(levelChart)
  destroyChart(outcomeChart)
  destroyChart(crashChart)
  rateChart = volChart = levelChart = outcomeChart = crashChart = null
})

const shown = computed(() => {
  const weeks = file.value?.weeks || []
  if (!span.value || weeks.length <= span.value) return weeks
  return weeks.slice(-span.value)
})

function num(value: number | null | undefined, digits = 0): string {
  return fmtNum(value, digits)
}

function ymd(value: string): string {
  if (value.length === 8) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
  return value
}

function field(week: Week, name: 'insp' | 'oos' | 'low' | 'high' | 'wick'): number | null {
  if (kind.value === 'driver') {
    if (name === 'insp') return week.driver_insp
    if (name === 'oos') return week.driver_oos
    if (name === 'low') return week.driver_low
    if (name === 'high') return week.driver_high
    return week.driver_wick_days
  }
  if (kind.value === 'vehicle') {
    if (name === 'insp') return week.vehicle_insp
    if (name === 'oos') return week.vehicle_oos
    if (name === 'low') return week.vehicle_low
    if (name === 'high') return week.vehicle_high
    return week.vehicle_wick_days
  }
  if (name === 'insp') return week.hazmat_insp ?? null
  if (name === 'oos') return week.hazmat_oos ?? null
  if (name === 'low') return week.hazmat_low ?? null
  if (name === 'high') return week.hazmat_high ?? null
  return null
}

function pct(oos: number | null, insp: number | null): number | null {
  if (oos == null || !insp) return null
  return (100 * oos) / insp
}

const constant = computed(() => file.value?.constants[kind.value] ?? null)

const labels = computed(() => shown.value.map(w => w.week))

const reading = computed(() => {
  const weeks = (file.value?.weeks || []).filter(week => week.days === 7 && week.driver_insp > 0 && week.vehicle_insp > 0)
  if (weeks.length < 2) return ''
  const driver = [...weeks].sort((a, b) => (pct(a.driver_oos, a.driver_insp) ?? 0) - (pct(b.driver_oos, b.driver_insp) ?? 0))
  const vehicle = [...weeks].sort((a, b) => (pct(a.vehicle_oos, a.vehicle_insp) ?? 0) - (pct(b.vehicle_oos, b.vehicle_insp) ?? 0))
  const lowD = driver[0]
  const highD = driver[driver.length - 1]
  const lowV = vehicle[0]
  const highV = vehicle[vehicle.length - 1]
  const share = (week: Week) => (100 * week.levels['3']) / week.inspections
  const volumes = weeks.map(week => week.inspections).sort((a, b) => a - b)
  const median = volumes[Math.floor(volumes.length / 2)]
  const latest = weeks[weeks.length - 1]
  const last = file.value?.weeks[file.value.weeks.length - 1]
  return `Across ${weeks.length} full weeks, the driver out-of-service rate runs from ${num(pct(lowD.driver_oos, lowD.driver_insp), 1)}% in the week of ${lowD.week} (${num(share(lowD), 1)}% of those rows are level 3) to ${num(pct(highD.driver_oos, highD.driver_insp), 1)}% in the week of ${highD.week} (${num(share(highD), 1)}% level 3). The vehicle rate runs from ${num(pct(lowV.vehicle_oos, lowV.vehicle_insp), 1)}% in the week of ${lowV.week} (${num(lowV.inspections)} rows) to ${num(pct(highV.vehicle_oos, highV.vehicle_insp), 1)}% in the week of ${highV.week}. The latest full week, ${latest.week}, has ${num(latest.inspections)} rows. The median full week has ${num(median)}. The file ends ${ymd(file.value?.max_date || '')}, so the last week starts ${last?.week} and covers ${last?.days} days.`
})

const crashSeries = computed(() => {
  if (file.value?.crash_weeks?.length) {
    return {
      grain: 'week' as const,
      rows: file.value.crash_weeks.map(row => ({
        label: row.week,
        total: row.crashes,
        fatal: row.fatal_crashes,
        injury: row.injury_crashes,
        tow: row.tow_away,
      })),
    }
  }
  return {
    grain: 'month' as const,
    rows: props.crashes.map(row => ({
      label: row.month,
      total: row.total,
      fatal: row.fatal_crashes,
      injury: row.injury_crashes,
      tow: row.tow_away,
    })),
  }
})

function snapRate(oos: number, insp: number): string {
  if (!insp) return '—'
  return `${num((100 * oos) / insp, 2)}%`
}

function rebuildCharts() {
  if (!file.value || !shown.value.length) return
  const weeks = shown.value
  const floor = file.value.wick_floor
  const constVal = constant.value
  const constYear = file.value.constants.year

  const rates = weeks.map(w => pct(field(w, 'oos'), field(w, 'insp')))
  const ranges = weeks.map((w, i) => {
    const low = field(w, 'low')
    const high = field(w, 'high')
    const rate = rates[i]
    if (low == null || high == null || rate == null) return null
    return [low, high] as [number, number]
  })
  const finite = [...rates, ...ranges.flatMap(r => r ?? []), constVal].filter((v): v is number => v != null && Number.isFinite(v))
  const yMin = finite.length ? Math.min(...finite) - 0.6 : 0
  const yMax = finite.length ? Math.max(...finite) + 0.6 : 10

  if (rateCanvas.value) {
    destroyChart(rateChart)
    const rateOpts = baseChartOptions({
      xTitle: 'Week starting',
      yTitle: 'OOS %',
      yFmt: v => fmtPct(v, 1),
      yMin,
      yMax,
      legend: true,
      tooltipTitle: items => {
        const w = weeks[items[0]?.dataIndex ?? 0]
        return w ? `Week of ${w.week}` : ''
      },
      tooltipLines: item => {
        const w = weeks[item.dataIndex]
        if (!w) return ''
        const rate = rates[item.dataIndex]
        const insp = field(w, 'insp')
        const oos = field(w, 'oos')
        const low = field(w, 'low')
        const high = field(w, 'high')
        const wick = field(w, 'wick')
        if (item.datasetIndex === 0) {
          if (low == null || high == null) {
            return ` Daily range: no day ≥ ${num(floor)} ${kind.value} inspections`
          }
          return ` Daily range: ${fmtPct(low, 1)} – ${fmtPct(high, 1)} (${wick ?? 0} days ≥ floor)`
        }
        return [
          ` Weekly rate: ${fmtPct(rate, 1)}`,
          ` ${num(oos)} OOS of ${num(insp)} ${kind.value} inspections`,
          ` ${num(w.inspections)} history rows · ${w.days} day${w.days === 1 ? '' : 's'}`,
        ]
      },
    })
    rateChart = mountChart(rateCanvas.value, {
      type: 'bar',
      data: {
        labels: labels.value,
        datasets: [
          {
            type: 'bar',
            label: 'Daily range',
            data: ranges.map(r => (r == null ? null : r)),
            backgroundColor: 'rgba(154, 175, 186, 0.55)',
            borderColor: 'rgba(154, 175, 186, 0.9)',
            borderWidth: 1,
            borderRadius: 2,
            barPercentage: 0.55,
            categoryPercentage: 0.9,
            order: 2,
          },
          {
            type: 'line',
            label: 'Weekly OOS rate',
            data: rates.map(r => r ?? null),
            borderColor: CHART_COLORS.ink,
            backgroundColor: CHART_COLORS.ink,
            borderWidth: 2,
            pointRadius: weeks.length > 80 ? 0 : 2.5,
            pointHoverRadius: 5,
            pointBackgroundColor: CHART_COLORS.ink,
            tension: 0.15,
            order: 1,
            spanGaps: false,
          },
        ],
      },
      options: rateOpts,
      plugins: [constantLinePlugin(constVal, `${constYear} constant ${fmtPct(constVal, 2)}`)],
    })
  }

  if (volCanvas.value) {
    destroyChart(volChart)
    volChart = mountChart(volCanvas.value, {
      type: 'bar',
      data: {
        labels: labels.value,
        datasets: [{
          label: 'History rows',
          data: weeks.map(w => w.inspections),
          backgroundColor: weeks.map(w => w.days === 7 ? CHART_COLORS.slate : CHART_COLORS.pale),
          borderRadius: 2,
          barPercentage: 0.75,
          categoryPercentage: 0.92,
        }],
      },
      options: baseChartOptions({
        xTitle: 'Week starting',
        yTitle: 'History rows',
        beginAtZero: true,
        tooltipTitle: items => {
          const w = weeks[items[0]?.dataIndex ?? 0]
          return w ? `Week of ${w.week}` : ''
        },
        tooltipLines: item => {
          const w = weeks[item.dataIndex]
          if (!w) return ''
          return [
            ` Rows: ${num(w.inspections)}`,
            ` Days in week: ${w.days}${w.days < 7 ? ' (partial week)' : ''}`,
          ]
        },
      }),
    })
  }

  if (levelCanvas.value) {
    destroyChart(levelChart)
    const bands = [
      { key: '1' as const, color: CHART_COLORS.slate, label: 'Level 1' },
      { key: '2' as const, color: CHART_COLORS.blue, label: 'Level 2' },
      { key: '3' as const, color: CHART_COLORS.teal, label: 'Level 3' },
      { key: '5' as const, color: CHART_COLORS.rust, label: 'Level 5' },
      { key: 'other' as const, color: CHART_COLORS.sand, label: 'Other' },
    ]
    levelChart = mountChart(levelCanvas.value, {
      type: 'bar',
      data: {
        labels: labels.value,
        datasets: bands.map(band => ({
          label: band.label,
          data: weeks.map(w => (100 * w.levels[band.key]) / Math.max(w.inspections, 1)),
          backgroundColor: band.color,
          stack: 'levels',
          barPercentage: 0.9,
          categoryPercentage: 0.95,
        })),
      },
      options: baseChartOptions({
        xTitle: 'Week starting',
        yTitle: 'Share of rows %',
        stacked: true,
        beginAtZero: true,
        yMin: 0,
        yMax: 100,
        legend: true,
        yFmt: v => fmtPct(v, 0),
        tooltipTitle: items => {
          const w = weeks[items[0]?.dataIndex ?? 0]
          return w ? `Week of ${w.week} · ${num(w.inspections)} rows` : ''
        },
        tooltipLines: item => {
          const w = weeks[item.dataIndex]
          if (!w) return ''
          const band = bands[item.datasetIndex]
          const count = w.levels[band.key]
          const share = (100 * count) / Math.max(w.inspections, 1)
          return ` ${band.label}: ${num(count)} rows (${fmtPct(share, 1)})`
        },
      }),
    })
  }

  if (outcomeCanvas.value) {
    destroyChart(outcomeChart)
    outcomeChart = mountChart(outcomeCanvas.value, {
      type: 'line',
      data: {
        labels: labels.value,
        datasets: [
          {
            label: 'Violation total > 0',
            data: weeks.map(w => (100 * w.viol_present) / Math.max(w.inspections, 1)),
            borderColor: CHART_COLORS.rust,
            backgroundColor: CHART_COLORS.rust,
            borderWidth: 2,
            pointRadius: weeks.length > 80 ? 0 : 2,
            pointHoverRadius: 5,
            tension: 0.2,
          },
          {
            label: 'Clean (viol + OOS all zero)',
            data: weeks.map(w => (100 * w.clean) / Math.max(w.inspections, 1)),
            borderColor: CHART_COLORS.slate,
            backgroundColor: CHART_COLORS.slate,
            borderWidth: 2,
            pointRadius: weeks.length > 80 ? 0 : 2,
            pointHoverRadius: 5,
            tension: 0.2,
          },
        ],
      },
      options: baseChartOptions({
        xTitle: 'Week starting',
        yTitle: 'Share of rows %',
        beginAtZero: true,
        yMin: 0,
        yMax: 100,
        legend: true,
        yFmt: v => fmtPct(v, 0),
        tooltipTitle: items => {
          const w = weeks[items[0]?.dataIndex ?? 0]
          return w ? `Week of ${w.week}` : ''
        },
        tooltipLines: item => {
          const w = weeks[item.dataIndex]
          if (!w) return ''
          if (item.datasetIndex === 0) {
            return ` Violation present: ${num(w.viol_present)} rows (${fmtPct((100 * w.viol_present) / Math.max(w.inspections, 1), 1)})`
          }
          return ` Clean: ${num(w.clean)} rows (${fmtPct((100 * w.clean) / Math.max(w.inspections, 1), 1)})`
        },
      }),
    })
  }

  const crashLimit = span.value === 0 ? crashSeries.value.rows.length : span.value
  const crashRows = crashSeries.value.rows.slice(-crashLimit)
  if (crashCanvas.value && crashRows.length) {
    destroyChart(crashChart)
    crashChart = mountChart(crashCanvas.value, {
      type: 'bar',
      data: {
        labels: crashRows.map(r => r.label),
        datasets: [
          {
            label: 'Fatal',
            data: crashRows.map(r => r.fatal),
            backgroundColor: '#7a2e3a',
            stack: 'crash',
          },
          {
            label: 'Injury',
            data: crashRows.map(r => r.injury),
            backgroundColor: CHART_COLORS.rust,
            stack: 'crash',
          },
          {
            label: 'Tow-away',
            data: crashRows.map(r => r.tow),
            backgroundColor: '#c4843a',
            stack: 'crash',
          },
          {
            label: 'Other / overlap remainder',
            data: crashRows.map(r => Math.max(0, r.total - r.fatal - r.injury - r.tow)),
            backgroundColor: CHART_COLORS.pale,
            stack: 'crash',
          },
        ],
      },
      options: baseChartOptions({
        xTitle: crashSeries.value.grain === 'week' ? 'Week starting' : 'Month',
        yTitle: 'Crash IDs',
        stacked: true,
        beginAtZero: true,
        legend: true,
        tooltipTitle: items => {
          const row = crashRows[items[0]?.dataIndex ?? 0]
          return row ? `${crashSeries.value.grain === 'week' ? 'Week of' : 'Month'} ${row.label}` : ''
        },
        tooltipLines: item => {
          const row = crashRows[item.dataIndex]
          if (!row) return ''
          const labels = ['Fatal', 'Injury', 'Tow-away', 'Other']
          const values = [row.fatal, row.injury, row.tow, Math.max(0, row.total - row.fatal - row.injury - row.tow)]
          if (item.datasetIndex === 0) {
            return [
              ` Total distinct crash IDs: ${num(row.total)}`,
              ` ${labels[0]}: ${num(values[0])}`,
            ]
          }
          return ` ${labels[item.datasetIndex]}: ${num(values[item.datasetIndex])}`
        },
      }),
    })
  }
}

watch([shown, kind, file], async () => {
  await nextTick()
  rebuildCharts()
}, { flush: 'post' })

watch(loading, async (v) => {
  if (!v && file.value) {
    await nextTick()
    rebuildCharts()
  }
})
</script>

<template>
  <section class="mix" aria-label="Weekly outcome mix from the inspection history file">
    <header class="mix-head">
      <div class="mix-head-copy">
        <p v-if="file">History file · {{ ymd(file.min_date) }} → {{ ymd(file.max_date) }} · {{ num(file.row_count) }} rows · snapshot {{ file.dataset_version }}</p>
        <p v-else>History file</p>
        <h2>Weekly outcome mix</h2>
      </div>
      <div class="toggles" role="group" aria-label="Series and window">
        <button type="button" :class="{ on: kind === 'driver' }" @click="kind = 'driver'">Driver</button>
        <button type="button" :class="{ on: kind === 'vehicle' }" @click="kind = 'vehicle'">Vehicle</button>
        <button type="button" :class="{ on: kind === 'hazmat' }" :disabled="!file?.hazmat_from_source_csv" @click="kind = 'hazmat'">Hazmat</button>
        <span class="tog-gap" aria-hidden="true" />
        <button type="button" :class="{ on: span === 26 }" @click="span = 26">26w</button>
        <button type="button" :class="{ on: span === 52 }" @click="span = 52">52w</button>
        <button type="button" :class="{ on: span === 0 }" @click="span = 0">All</button>
      </div>
    </header>
    <p v-if="loading" role="status">Reading the weekly file…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <template v-else-if="file">
      <p class="note">
        Each mark is that week’s pooled out-of-service rate. The vertical bar is the lowest and highest daily rate among days with at least {{ num(file.wick_floor) }} inspections of that kind.
        The dashed line is the file’s {{ file.constants.year }} constant, {{ num(constant, 2) }}%.
        Counts are history rows. Driver levels are 1, 2, 3, and 6. Vehicle levels are 1, 2, 5, and 6.
        <template v-if="!file.hazmat_from_source_csv">This history file has no hazmat column and no upload date, so those series wait for the raw inspection file.</template>
      </p>
      <p class="reading">{{ reading }}</p>

      <h3>Weekly {{ kind }} OOS rate</h3>
      <div class="chart-frame tall" role="img" :aria-label="`Weekly ${kind} out-of-service rate with daily range and ${file.constants.year} constant`">
        <canvas ref="rateCanvas" />
      </div>

      <h3>Weekly volume</h3>
      <p class="axis">History rows that week. A pale bar is a week with fewer than 7 dates.</p>
      <div class="chart-frame mid" role="img" aria-label="Weekly inspection history row volume">
        <canvas ref="volCanvas" />
      </div>

      <h3>Level mix</h3>
      <div class="chart-frame mid" role="img" aria-label="Share of history rows by inspection level">
        <canvas ref="levelCanvas" />
      </div>

      <h3>Recorded outcome of the row</h3>
      <div class="chart-frame mid" role="img" aria-label="Share of rows with a recorded violation and share of clean rows">
        <canvas ref="outcomeCanvas" />
      </div>

      <h3>{{ crashSeries.grain === 'week' ? 'Crash reports by week' : 'Crash reports by month' }}</h3>
      <p class="axis">Distinct crash IDs from the compiled crash series. Fatal, injury, and tow-away counts can overlap; the pale stack is remainder after those three.</p>
      <div class="chart-frame mid" role="img" :aria-label="`Crash reports by ${crashSeries.grain}`">
        <canvas ref="crashCanvas" />
      </div>

      <h3>Published snapshots</h3>
      <p class="axis">Each row is one published safety file. The company-order columns are the profile, not the inspection rates.</p>
      <div v-if="snapshots.length" class="snap-scroll">
        <table>
          <thead>
            <tr>
              <th>Snapshot</th>
              <th>Driver</th>
              <th>Vehicle</th>
              <th>Hazmat</th>
              <th>Inspections</th>
              <th>Crashes</th>
              <th>Profile</th>
              <th>Open order</th>
              <th>Past rescind</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in snapshots" :key="row.dataset_version">
              <td>{{ row.dataset_version }}</td>
              <td>{{ snapRate(row.driver_oos, row.driver_insp) }}</td>
              <td>{{ snapRate(row.vehicle_oos, row.vehicle_insp) }}</td>
              <td>{{ snapRate(row.hazmat_oos, row.hazmat_insp) }}</td>
              <td>{{ num(row.insp_total) }}</td>
              <td>{{ num(row.crash_total) }}</td>
              <td>{{ num(row.profile_rows) }}</td>
              <td>{{ num(row.live_orders) }}</td>
              <td>{{ num(row.past_rescind_rows) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.mix { margin: 0 0 16px; padding: 12px 14px; border: 1px solid #d5e2ea; border-radius: 12px; background: var(--omc-surface); min-width: 0; max-width: 100%; }
.mix-head {
  position: sticky;
  top: var(--stats-nav-stack, 110px);
  z-index: 12;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: end;
  margin: -4px -6px 8px;
  padding: 8px 6px;
  background: var(--omc-surface);
  border-bottom: 1px solid #e8f0f4;
}
.mix-head-copy { flex: 1; min-width: 180px; }
.mix-head p { margin: 0; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-chart-muted); }
h2 { margin: 2px 0 0; font-size: 16px; color: var(--omc-ink); }
h3 { margin: 14px 0 4px; font-size: 13px; color: var(--omc-ink); }
.toggles { display: flex; flex-wrap: wrap; gap: 4px; margin-left: auto; align-items: center; }
.tog-gap { width: 6px; }
button { border: 1px solid #d5e2ea; background: var(--omc-surface); color: var(--omc-muted); border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 650; cursor: pointer; }
button.on { background: var(--omc-ink); color: var(--omc-surface); border-color: var(--omc-ink); }
button:disabled { opacity: 0.45; cursor: not-allowed; }
.note, .reading, .axis { margin: 6px 0 0; font-size: 12px; line-height: 1.45; color: var(--omc-muted); }
.reading { color: var(--omc-ink); }
.chart-frame { position: relative; width: 100%; margin-top: 6px; }
.chart-frame.tall { height: 200px; }
.chart-frame.mid { height: 150px; }
.snap-scroll {
  max-width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
}
table { width: max-content; min-width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--omc-chart-grid); white-space: nowrap; }
th:first-child, td:first-child { text-align: left; position: sticky; left: 0; background: var(--omc-surface); }
th { color: var(--omc-chart-muted); font-weight: 600; }
@media (max-width: 700px) {
  .chart-frame.tall { height: 180px; }
  .chart-frame.mid { height: 140px; }
  h2 { font-size: 14px; }
  h3 { font-size: 12px; }
}
</style>
