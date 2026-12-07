<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { ChartConfiguration } from 'chart.js'
import { siteUrl } from '~/composables/useSiteUrl'
import {
  CHART_COLORS,
  baseChartOptions,
  fmtNum,
  fmtPct,
} from '~/composables/useChartCanvas'
import {
  loadCompiledStatsIndex,
  loadInspectionAnalytics,
  type CompiledStatsIndex,
  type InspectionAnalytics,
  type MonthlyCrashPoint,
  type MonthlyInspectionPoint,
} from '~/composables/useStats'
import { getSnapshotOosMarket, type SnapshotOosMarket } from '~/composables/useDuckDB'
import { useFuelPrice } from '~/composables/useFuelPrice'

import { AlertTriangle, Building2, CalendarDays, Clock } from 'lucide-vue-next'
import ChartLabCard from '~/components/ChartLabCard.vue'
import WeeklyOosArea from '~/components/stats/charts/WeeklyOosArea.vue'
import LevelMixStack from '~/components/stats/charts/LevelMixStack.vue'
import ViolationCleanArea from '~/components/stats/charts/ViolationCleanArea.vue'
import ModelYearOosLines from '~/components/stats/charts/ModelYearOosLines.vue'
import WeightClassChart from '~/components/stats/charts/WeightClassChart.vue'
import StationGalaxyChart from '~/components/stats/charts/StationGalaxyChart.vue'
import LevelDepthChart from '~/components/stats/charts/LevelDepthChart.vue'
import MegaFlexChart from '~/components/stats/charts/MegaFlexChart.vue'

useHead({
  title: 'Chart lab — /teststats',
  meta: [{ name: 'robots', content: 'noindex,nofollow' }],
})

const cockpitPreset = ref('timeline')

interface WeekFile {
  dataset_version: string
  wick_floor: number
  constants: { driver: number; vehicle: number; hazmat: number; year: string }
  tractor_from_roadside_csv?: boolean
  crash_weeks?: Array<{
    week: string
    crashes: number
    fatal_crashes: number
    injury_crashes: number
    tow_away: number
  }> | null
  tractor_weeks?: Array<{
    week: string
    units: number
    driver_oos: number
    vehicle_oos: number
    all_units: number
  }> | null
  weeks: Array<{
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
    levels: { '1': number; '2': number; '3': number; '5': number; other: number }
    driver_low: number | null
    driver_high: number | null
    driver_wick_days?: number
    vehicle_low: number | null
    vehicle_high: number | null
    vehicle_wick_days?: number
  }>
}
interface TruckFile {
  total_tractor_inspections: number
  make_analytics: Array<{
    final_make: string
    total_inspections: number
    vehicle_oos_rate: number
    driver_oos_rate: number
    market_share: number
  }>
  year_analytics: Array<{
    final_year: number
    total_inspections: number
    vehicle_oos_rate: number
    driver_oos_rate: number
  }>
}

const loading = ref(true)
const error = ref('')
const nonce = ref(0)
const market = ref<SnapshotOosMarket | null>(null)
const weeks = ref<WeekFile | null>(null)
const insp = ref<InspectionAnalytics | null>(null)
const stats = ref<CompiledStatsIndex | null>(null)
const trucks = ref<TruckFile | null>(null)

onMounted(async () => {
  try {
    const [oos, weeksRes, analytics, index, truckRes] = await Promise.all([
      getSnapshotOosMarket(),
      fetch(siteUrl('data/market_weeks.json'), { cache: 'no-cache' }),
      loadInspectionAnalytics(true),
      loadCompiledStatsIndex(true),
      fetch(siteUrl('data/processed/truck_analytics.json'), { cache: 'no-cache' }),
    ])
    market.value = oos
    if (weeksRes.ok) weeks.value = await weeksRes.json() as WeekFile
    insp.value = analytics
    stats.value = index
    if (truckRes.ok) trucks.value = await truckRes.json() as TruckFile
    if (!weeks.value && !insp.value && !market.value) throw new Error('No chart lab artifacts loaded')
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
    nonce.value += 1
  }
})

function pct(n: number, d: number) {
  return d > 0 ? (100 * n) / d : 0
}

const weeklyRows = computed(() => (weeks.value?.weeks ?? []).map(w => ({
  week: w.week,
  driverInsp: w.driver_insp,
  driverOos: w.driver_oos,
  vehicleInsp: w.vehicle_insp,
  vehicleOos: w.vehicle_oos,
  inspections: w.inspections,
  days: w.days,
})))

const levelWeeks = computed(() => (weeks.value?.weeks ?? []).map(w => ({
  week: w.week,
  inspections: w.inspections,
  levels: w.levels,
})))

const outcomeWeeks = computed(() => (weeks.value?.weeks ?? []).map(w => ({
  week: w.week,
  inspections: w.inspections,
  violPresent: w.viol_present,
  clean: w.clean,
})))

const modelYears = computed(() =>
  (trucks.value?.year_analytics ?? [])
    .filter(r => r.final_year >= 2010)
    .map(r => ({
      year: r.final_year,
      inspections: r.total_inspections,
      vehicleOosRate: r.vehicle_oos_rate,
      driverOosRate: r.driver_oos_rate,
    })),
)

const weightRows = computed(() => (insp.value?.weights_by_scope?.ALL ?? []).map(r => ({
  id: r.id,
  label: r.label,
  total: r.total,
  withOos: r.with_oos,
  avgDurationMin: r.avg_duration_min,
})))

const stationRows = computed(() =>
  [...(insp.value?.locations_by_scope?.ALL ?? [])]
    .sort((a, b) => b.total - a.total)
    .slice(0, 16)
    .map(r => ({
      state: r.state,
      name: r.location_desc,
      facility: r.facility,
      total: r.total,
      withOos: r.with_oos,
      driverOos: r.driver_oos,
      vehicleOos: r.vehicle_oos,
      avgDurationMin: r.avg_duration_min,
    })),
)

const levelRows = computed(() => (insp.value?.levels_by_scope?.ALL ?? []).map(r => ({
  level: r.level,
  description: r.description,
  total: r.total,
  withOos: r.with_oos,
  driverOos: r.driver_oos,
  vehicleOos: r.vehicle_oos,
  avgDurationMin: r.avg_duration_min,
  medianDurationMin: r.median_duration_min,
})))

const megaWeeks = computed(() => (weeks.value?.weeks ?? []).map(w => ({
  week: w.week,
  days: w.days,
  inspections: w.inspections,
  driverInsp: w.driver_insp,
  driverOos: w.driver_oos,
  vehicleInsp: w.vehicle_insp,
  vehicleOos: w.vehicle_oos,
  violPresent: w.viol_present,
  violZero: w.viol_zero,
  violBlank: w.viol_blank,
  clean: w.clean,
  levels: w.levels,
  driverLow: w.driver_low,
  driverHigh: w.driver_high,
  driverWickDays: w.driver_wick_days ?? null,
  vehicleLow: w.vehicle_low,
  vehicleHigh: w.vehicle_high,
  vehicleWickDays: w.vehicle_wick_days ?? null,
})))

const inspMonths = computed(() =>
  ((stats.value?.time_series?.inspections ?? []) as MonthlyInspectionPoint[])
    .filter(r => r.state === 'ALL')
    .map(r => ({ month: r.month, total: r.total, withOos: r.with_oos, withViolations: r.with_violations })),
)

/** National monthly crash rollup (compiled stats are per report state; sum like /stats). */
const crashMonths = computed(() => {
  const grouped = new Map<string, { month: string; total: number; fatal: number; injury: number; tow: number }>()
  for (const row of (stats.value?.time_series?.crashes ?? []) as MonthlyCrashPoint[]) {
    const prev = grouped.get(row.month)
    if (!prev) {
      grouped.set(row.month, {
        month: row.month,
        total: row.total,
        fatal: row.fatal_crashes,
        injury: row.injury_crashes,
        tow: row.tow_away,
      })
    }
    else {
      prev.total += row.total
      prev.fatal += row.fatal_crashes
      prev.injury += row.injury_crashes
      prev.tow += row.tow_away
    }
  }
  return [...grouped.values()].sort((a, b) => a.month.localeCompare(b.month))
})

const megaCrashWeeks = computed(() =>
  (weeks.value?.crash_weeks ?? null)?.map(r => ({
    week: r.week,
    crashes: r.crashes,
    fatal: r.fatal_crashes,
    injury: r.injury_crashes,
    tow: r.tow_away,
  })) ?? null,
)

const megaTractorWeeks = computed(() =>
  (weeks.value?.tractor_weeks ?? null)?.map(r => ({
    week: r.week,
    units: r.units,
    driverOos: r.driver_oos,
    vehicleOos: r.vehicle_oos,
    allUnits: r.all_units,
  })) ?? null,
)

const hours = computed(() => (insp.value?.hourly_by_scope?.ALL ?? []).map(h => ({
  hour: h.hour,
  total: h.total,
  withOos: h.with_oos,
  avgDurationMin: h.avg_duration_min,
})))

const dow = computed(() => (insp.value?.dow_by_scope?.ALL ?? []).map(d => ({
  day: d.day,
  total: d.total,
  withOos: d.with_oos,
  avgDurationMin: d.avg_duration_min,
})))

const summary = computed(() => insp.value?.summary_by_scope?.ALL ?? null)

const { fuelHistory, monthlyAverages } = useFuelPrice()

/** Gray bars on the baseline chart. Producer literals, tagged 2009–2010 — not a live national benchmark. */
const GRAY_BARS = { driver: 5.51, vehicle: 20.72, hazmat: 4.5, year: '2009-2010' }

const fileConstants = computed(() => weeks.value?.constants ?? GRAY_BARS)

const calendarGap = computed(() => {
  const start = Number(String(fileConstants.value.year).slice(0, 4))
  const endRaw = insp.value?.window.max_date
  const end = endRaw ? Number(String(endRaw).slice(0, 4)) : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return { years: end - start, from: start, through: endRaw as string }
})

function weekWeightedYear(year: string): number | null {
  const months = monthlyAverages.value.filter(m => m.month.startsWith(`${year}-`))
  const weeks = months.reduce((sum, m) => sum + m.weeks, 0)
  if (!weeks) return null
  return months.reduce((sum, m) => sum + m.avg_price * m.weeks, 0) / weeks
}

function money(n: number): string {
  return `$${n.toFixed(2)}`
}

function pointDelta(now: number | null, then: number): number | null {
  if (now == null || Number.isNaN(now)) return null
  return Math.round((now - then) * 10) / 10
}

const oosDeltas = computed(() => {
  const c = fileConstants.value
  const m = market.value
  if (!m) return null
  return {
    driver: pointDelta(m.driverRate, c.driver),
    vehicle: pointDelta(m.vehicleRate, c.vehicle),
    hazmat: pointDelta(m.hazmatRate, c.hazmat),
  }
})

const oosSameNeighborhood = computed(() => {
  const d = oosDeltas.value
  if (!d || d.driver == null || d.vehicle == null || d.hazmat == null) return null
  return Math.abs(d.driver) < 3 && Math.abs(d.vehicle) < 3 && Math.abs(d.hazmat) < 3
})

const dieselFacts = computed(() => {
  const history = fuelHistory.value
  const y2009 = weekWeightedYear('2009')
  const y2010 = weekWeightedYear('2010')
  if (!history || y2009 == null || y2010 == null || !Number.isFinite(history.latest_price)) return null
  return {
    y2009,
    y2010,
    latest: history.latest_price,
    week: history.weekly_max_date,
    series: history.series,
    source: history.source,
  }
})

const dieselTitle = computed(() => {
  const d = dieselFacts.value
  if (!d) return undefined
  return `${d.source}. ${d.series}. Week-weighted monthly averages for 2009 and 2010; latest week ${d.week}.`
})

const PUNCH_KEYS = [
  'hero', 'timeline', 'oos', 'levels', 'clean', 'years', 'weight', 'depth',
  'weekday', 'hour', 'stops', 'crashes', 'stations',
] as const
type PunchKey = typeof PUNCH_KEYS[number]

function takeLines(lines: Array<string | null | false>): string[] {
  return lines.filter((line): line is string => Boolean(line)).slice(0, 3)
}

/** One to three lines per chart. Numbers come from the loaded file. The box holds two or three rows. */
const punchLines = computed(() => {
  const gap = calendarGap.value
  const years = gap?.years
  const neighborhood = oosSameNeighborhood.value === true
  const diesel = dieselFacts.value
  const fromYear = gap?.from
  const dieselArrow = diesel && diesel.latest > diesel.y2009 * 1.25
    ? `Diesel ${money(diesel.y2009)} → ${money(diesel.latest)}.`
    : null
  const dieselLine = diesel && diesel.latest > diesel.y2009 * 1.25
    ? `⛽ On-highway diesel: ${money(diesel.y2009)} in 2009. Latest week ${money(diesel.latest)} on ${diesel.week}.`
    : null
  const doubledLine = diesel && neighborhood && diesel.latest >= diesel.y2009 * 2
    ? `⛽ The only thing that doubled is the diesel, ${money(diesel.y2009)} → ${money(diesel.latest)}. The fake-news scare is not in this file.`
    : null
  return {
    hero: takeLines([
      [
        '🩺 Not a doctor. Vitals look fine.',
        years != null && neighborhood ? `${years} years, percents barely moved.` : years != null ? `${years} years on the calendar.` : null,
        dieselArrow,
      ].filter(Boolean).join(' '),
      years != null && fromYear != null && neighborhood
        ? `🩺 Official results barely moved since ${fromYear}. The market and the workers look stable.`
        : null,
      doubledLine,
    ]),
    timeline: takeLines([
      '🩺 Not a doctor. These vitals look boringly fine. Old week on the left, new week on the right.',
      dieselLine,
      years != null && neighborhood
        ? `🩺 ${years} years on the calendar. Out-of-service percents stayed in the same neighborhood.`
        : years != null
          ? `🩺 ${years} years on the calendar. The week axis still runs old on the left.`
          : null,
    ]),
    oos: takeLines([
      '👮 Fix it, then roll. The line is the share of inspections put out of service that week.',
      '👮 A quiet week is still a crew at the scale. The percent is the file, not a mood.',
      '👮 Driver and vehicle use different denominators. Read the line that is switched on.',
    ]),
    levels: takeLines([
      '1 and 2 look at driver and truck. 3 is the driver only. 5 is the truck, no driver there.',
      '4 and 6 share the last band. Each color is that week\'s share of inspection rows.',
      'The stack is who got looked at. It is not an out-of-service grade for the level.',
    ]),
    clean: takeLines([
      '✨ Zero paper. Driver goes home. Clean means no violation and no out-of-service mark.',
      '✨ A clean row has violation, OOS, driver OOS, and vehicle OOS all present and zero.',
      '✨ The area is the share of stops that ended with a blank ticket that week.',
    ]),
    years: takeLines([
      '🔧 Model year runs old on the left. The line is out-of-service percent, not the calendar.',
      '🔧 Newer trucks sit on the right. The human who keeps one alive is not on this axis.',
      '🔧 Vehicle and driver are separate lines. A young truck can still carry an old habit.',
    ]),
    weight: takeLines([
      '⚖️ Bars are inspection counts. The orange line is average minutes on that stop.',
      '⚖️ The big numbers are inspections, not pounds. The names are the GVWR buckets.',
      '⚖️ Minutes count when start and end were written, and the stop was 1 to 360 minutes.',
    ]),
    depth: takeLines([
      '⏱️ Bars are out-of-service percent. The orange line is average minutes at that level.',
      '⏱️ A longer look is more of the clock. The percent is who was put out of service.',
      '⏱️ Same clock rule here: a reported start and end, between 1 and 360 minutes.',
    ]),
    weekday: takeLines([
      '📅 Shifts. A quiet day is people who went home. The bar is inspections that weekday.',
      '📅 The week they worked, not a score. The count is stops that landed on that day.',
      '📅 Sunday still has a crew. A short bar is a quieter shift, not a closed road.',
    ]),
    hour: takeLines([
      '🌙 Somebody drew the night shift. Bars are inspections. The line is out-of-service percent.',
      '🌙 Each mark is an hour of the day. Midnight is still a person with a flashlight.',
      '🌙 A tall bar is a busy hour. It is not a verdict that the hour was worse.',
    ]),
    stops: takeLines([
      '🫡 Hats off. The inspector, and the driver who stopped. Bars are how the stop happened.',
      '🫡 Scale, roadside, crash scene, traffic stop, size and weight. The line is OOS %.',
      '🫡 A scale is still a person. The count is stops in this file, not a ranking of doors.',
    ]),
    crashes: takeLines([
      '🚨 Fatal, injury, tow. One crash can count in more than one of those marks.',
      '🚨 The stack is marks on the report. Adding the colors does not count separate wrecks.',
      '🚨 Months run old on the left. Rose is fatal, blue is injury, gold is a tow.',
    ]),
    stations: takeLines([
      '📍 A crew that worked a lot of trucks. Bar length is inspections at that station.',
      '📍 Busiest desks in this file. A long bar is volume, not a grade of the town.',
      '📍 These are people who stood there. The chart is the work, not a naughty list.',
    ]),
  }
})

const punchIndex = ref<Record<PunchKey, number>>(
  Object.fromEntries(PUNCH_KEYS.map(key => [key, 0])) as Record<PunchKey, number>,
)

const punches = computed(() => {
  const shown = {} as Record<PunchKey, string>
  for (const key of PUNCH_KEYS) {
    const lines = punchLines.value[key]
    shown[key] = lines.length ? (lines[punchIndex.value[key] % lines.length] ?? '') : ''
  }
  return shown
})

const activePunch = computed(() => punches.value[cockpitPreset.value as PunchKey] ?? punches.value.timeline)

let punchAlive = true
let punchTimer = 0

function armPunches() {
  punchTimer = window.setTimeout(() => {
    if (!punchAlive) return
    const next = { ...punchIndex.value }
    for (const key of PUNCH_KEYS) {
      const count = punchLines.value[key].length
      if (count > 1) next[key] = (next[key] + 1) % count
    }
    punchIndex.value = next
    armPunches()
  }, 8000)
}

onMounted(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  armPunches()
})

onUnmounted(() => {
  punchAlive = false
  window.clearTimeout(punchTimer)
})

function buildHourExp(_view: string): ChartConfiguration | null {
  void nonce.value
  const rows = hours.value
  if (!rows.length) return null
  const labels = rows.map(h => `${String(h.hour).padStart(2, '0')}:00`)
  return {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Inspections', data: rows.map(h => h.total), backgroundColor: CHART_COLORS.slate, yAxisID: 'y' },
        { type: 'line', label: 'OOS %', data: rows.map(h => pct(h.withOos, h.total)), borderColor: CHART_COLORS.rust, yAxisID: 'y1', tension: 0.2, pointRadius: 2 },
      ],
    },
    options: {
      plugins: { legend: { position: 'bottom' } },
      scales: {
        x: { ticks: { maxTicksLimit: 8, maxRotation: 0 }, grid: { color: CHART_COLORS.grid } },
        y: { beginAtZero: true, ticks: { maxTicksLimit: 4, callback: v => fmtNum(Number(v)) }, grid: { color: CHART_COLORS.grid } },
        y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { maxTicksLimit: 4, callback: v => fmtPct(Number(v), 0) } },
      },
      responsive: true,
      maintainAspectRatio: false,
    },
  }
}

function buildDowExp(_view: string): ChartConfiguration | null {
  void nonce.value
  const rows = dow.value
  if (!rows.length) return null
  const labels = rows.map(d => d.day.slice(0, 3))
  return {
    type: 'bar',
    data: { labels, datasets: [{ label: 'Inspections', data: rows.map(d => d.total), backgroundColor: CHART_COLORS.ink }] },
    options: baseChartOptions({
      beginAtZero: true,
      tooltipLines: item => {
        const d = rows[item.dataIndex]
        return [` ${fmtNum(d.total)}`, ` OOS ${fmtPct(pct(d.withOos, d.total), 1)}`, ` Avg ${fmtNum(d.avgDurationMin, 1)}m`]
      },
    }),
  }
}

function buildFacilityExp(_view: string): ChartConfiguration | null {
  void nonce.value
  const s = summary.value
  if (!s) return null
  const labels = ['Fixed scale', 'Roadside', 'Post-accident', 'Traffic enf.', 'Size/weight']
  const counts = [s.fixed_scale_count, s.roadside_count, s.post_accident_count, s.traffic_enf_count, s.size_weight_count]
  const oosRates = [
    pct(s.fixed_scale_oos, s.fixed_scale_count),
    pct(s.roadside_oos, s.roadside_count),
    pct(s.post_accident_oos, s.post_accident_count),
    pct(s.traffic_enf_oos, s.traffic_enf_count),
    pct(s.size_weight_oos, s.size_weight_count),
  ]
  return {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Count', data: counts, backgroundColor: CHART_COLORS.slate, yAxisID: 'y' },
        { type: 'line', label: 'OOS %', data: oosRates, borderColor: CHART_COLORS.rust, yAxisID: 'y1', tension: 0.2 },
      ],
    },
    options: {
      plugins: { legend: { position: 'bottom' } },
      scales: {
        y: { beginAtZero: true, ticks: { maxTicksLimit: 4, callback: v => fmtNum(Number(v)) }, grid: { color: CHART_COLORS.grid } },
        y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { maxTicksLimit: 4, callback: v => fmtPct(Number(v), 0) } },
      },
      responsive: true,
      maintainAspectRatio: false,
    },
  }
}

function buildCrashExp(view: string): ChartConfiguration | null {
  void nonce.value
  const rows = crashMonths.value.slice(-24)
  if (!rows.length) return null
  if (view === 'stacked') {
    return {
      type: 'bar',
      data: {
        labels: rows.map(r => r.month),
        datasets: [
          { label: 'Fatal', data: rows.map(r => r.fatal), backgroundColor: '#9d174d', stack: 'c' },
          { label: 'Injury', data: rows.map(r => r.injury), backgroundColor: '#1d4ed8', stack: 'c' },
          { label: 'Tow-away', data: rows.map(r => r.tow), backgroundColor: '#e8a317', stack: 'c' },
        ],
      },
      options: baseChartOptions({ stacked: true, legend: true, beginAtZero: true, xTitle: 'Month', yTitle: 'Crash IDs' }),
    }
  }
  if (view === 'doughnut') {
    const fatal = rows.reduce((a, r) => a + r.fatal, 0)
    const injury = rows.reduce((a, r) => a + r.injury, 0)
    const tow = rows.reduce((a, r) => a + r.tow, 0)
    return {
      type: 'doughnut',
      data: {
        labels: ['Fatal', 'Injury', 'Tow-away'],
        datasets: [{ data: [fatal, injury, tow], backgroundColor: ['#9d174d', '#1d4ed8', '#e8a317'], borderColor: '#fff', borderWidth: 2 }],
      },
      options: {
        cutout: '50%',
        plugins: {
          legend: { position: 'bottom' },
          tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${fmtNum(Number(ctx.raw))} (severities can overlap)` } },
        },
      },
    }
  }
  return {
    type: 'line',
    data: {
      labels: rows.map(r => r.month),
      datasets: [{ label: 'Crash IDs', data: rows.map(r => r.total), borderColor: CHART_COLORS.ink, tension: 0.25, fill: false, pointRadius: 2 }],
    },
    options: baseChartOptions({ legend: true, xTitle: 'Month', yTitle: 'Crash IDs' }),
  }
}

</script>

<template>
  <div class="lab">
    <header class="lab-hero">
      <p class="lab-kicker">noindex · people's weeks</p>
      <h1>Chart lab</h1>
      <p v-if="!loading && !error" class="lab-lede" :title="dieselTitle"><PunchLine :text="punches.hero" /></p>

      <p v-if="loading" class="lab-status" role="status">Loading compiled artifacts…</p>
      <p v-else-if="error" class="lab-status bad" role="alert">{{ error }}</p>
      <p v-else class="lab-status">
        <template v-if="insp">fx4q {{ insp.window.min_date }}→{{ insp.window.max_date }} · {{ fmtNum(insp.window.total_records) }} insp</template>
        <template v-if="weeks"> · weeks {{ weeks.dataset_version }}</template>
        <template v-if="trucks"> · tractors {{ fmtNum(trucks.total_tractor_inspections) }}</template>
      </p>
    </header>

    <template v-if="!loading && !error">
      <!-- COCKPIT HERO — full bleed -->
      <section class="lab-section mega-breakout">
        <MegaFlexChart
          :preset="cockpitPreset"
          :weeks="megaWeeks"
          :constants="weeks?.constants ?? null"
          :wick-floor="weeks?.wick_floor"
          :crash-weeks="megaCrashWeeks"
          :crash-months="crashMonths"
          :tractor-weeks="megaTractorWeeks"
          @update:preset="cockpitPreset = $event"
        >
          <template #punch><PunchLine :text="activePunch" /></template>
          <template #focus>
            <WeeklyOosArea v-if="cockpitPreset === 'oos'" fill bare :rows="weeklyRows" :limit="52" />
            <LevelMixStack v-else-if="cockpitPreset === 'levels'" fill bare :rows="levelWeeks" :limit="52" />
            <ViolationCleanArea v-else-if="cockpitPreset === 'clean'" fill bare :rows="outcomeWeeks" :limit="52" />
            <ModelYearOosLines v-else-if="cockpitPreset === 'years'" fill bare :rows="modelYears" />
            <WeightClassChart v-else-if="cockpitPreset === 'weight'" fill bare :rows="weightRows" />
            <LevelDepthChart v-else-if="cockpitPreset === 'depth'" fill bare :rows="levelRows" />
            <ChartLabCard
              v-else-if="cockpitPreset === 'weekday'"
              fill
              bare
              title="Weekday shape"
              initial="bar"
              :views="[{ id: 'bar', label: 'Bars' }]"
              :build="buildDowExp"
            />
            <ChartLabCard
              v-else-if="cockpitPreset === 'hour'"
              fill
              bare
              title="24h pulse"
              initial="combo"
              :views="[{ id: 'combo', label: 'Vol+OOS' }]"
              :build="buildHourExp"
            />
            <ChartLabCard
              v-else-if="cockpitPreset === 'stops'"
              fill
              bare
              title="How the stop happened"
              initial="combo"
              :views="[{ id: 'combo', label: 'Combo' }]"
              :build="buildFacilityExp"
            />
            <ChartLabCard
              v-else-if="cockpitPreset === 'crashes'"
              fill
              bare
              title="Monthly severity"
              initial="stacked"
              :views="[{ id: 'stacked', label: 'Stack' }]"
              :build="buildCrashExp"
            />
            <StationGalaxyChart v-else-if="cockpitPreset === 'stations'" fill bare :rows="stationRows" :limit="12" />
          </template>
        </MegaFlexChart>
      </section>

      <!-- PICKED -->
      <section class="lab-section picked">
        <div class="picked-board">
          <div class="picked-row">
            <figure class="said">
              <WeeklyOosArea :rows="weeklyRows" :limit="52" />
              <figcaption><PunchLine :text="punches.oos" /></figcaption>
            </figure>
            <figure class="said">
              <ViolationCleanArea :rows="outcomeWeeks" :limit="52" />
              <figcaption><PunchLine :text="punches.clean" /></figcaption>
            </figure>
            <figure class="said">
              <ModelYearOosLines :rows="modelYears" />
              <figcaption><PunchLine :text="punches.years" /></figcaption>
            </figure>
            <figure class="said">
              <LevelMixStack :rows="levelWeeks" :limit="52" />
              <figcaption><PunchLine :text="punches.levels" /></figcaption>
            </figure>
          </div>
          <div class="picked-row">
            <figure class="said">
              <LevelDepthChart :rows="levelRows" />
              <figcaption><PunchLine :text="punches.depth" /></figcaption>
            </figure>
            <figure class="said">
              <WeightClassChart :rows="weightRows" />
              <figcaption><PunchLine :text="punches.weight" /></figcaption>
            </figure>
          </div>
          <div class="picked-band">
            <figure class="said">
              <ChartLabCard
                title="Weekday shape"
                initial="bar"
                :height="168"
                :views="[{ id: 'bar', label: 'Bars' }]"
                :build="buildDowExp"
              >
                <template #mark><CalendarDays class="mk" aria-hidden="true" /></template>
              </ChartLabCard>
              <figcaption><PunchLine :text="punches.weekday" /></figcaption>
            </figure>
            <figure class="said">
              <ChartLabCard
                title="24h pulse"
                initial="combo"
                :height="168"
                :views="[{ id: 'combo', label: 'Vol+OOS' }]"
                :build="buildHourExp"
              >
                <template #mark><Clock class="mk" aria-hidden="true" /></template>
              </ChartLabCard>
              <figcaption><PunchLine :text="punches.hour" /></figcaption>
            </figure>
            <figure class="said">
              <ChartLabCard
                title="How the stop happened"
                initial="combo"
                :height="168"
                :views="[{ id: 'combo', label: 'Combo' }]"
                :build="buildFacilityExp"
              >
                <template #mark><Building2 class="mk" aria-hidden="true" /></template>
              </ChartLabCard>
              <figcaption><PunchLine :text="punches.stops" /></figcaption>
            </figure>
          </div>
          <figure class="said">
            <ChartLabCard
              title="Monthly severity"
              initial="stacked"
              :views="[{ id: 'stacked', label: 'Stack' }, { id: 'line', label: 'Line' }, { id: 'doughnut', label: 'Window' }]"
              :build="buildCrashExp"
            >
              <template #mark><AlertTriangle class="mk" aria-hidden="true" /></template>
            </ChartLabCard>
            <figcaption><PunchLine :text="punches.crashes" /></figcaption>
          </figure>
          <figure class="said">
            <StationGalaxyChart :rows="stationRows" :limit="8" />
            <figcaption><PunchLine :text="punches.stations" /></figcaption>
          </figure>
        </div>
      </section>

    </template>
  </div>
</template>

<style scoped>
.lab {
  min-height: 100%;
  background:
    radial-gradient(1100px 420px at 8% -8%, #d7efe4 0%, transparent 55%),
    radial-gradient(800px 380px at 100% 0%, #d5e4f4 0%, transparent 48%),
    #e8f0f4;
  color: #172b3a;
  font: 14px/1.45 Inter, ui-sans-serif, system-ui, sans-serif;
  padding: 4px 0 24px;
}
.lab-hero {
  max-width: none;
  margin: 0 0 4px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.88);
  border: 1px solid #d5e2ea;
}
.lab-kicker {
  margin: 0 0 6px;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: #0c5d56;
}
h1 { margin: 0 0 4px; font-size: 20px; letter-spacing: -0.04em; }
.lab-lede { margin: 6px 0 0; max-width: 98ch; color: #1c3a32; font-size: 13.5px; line-height: 1.45; min-height: calc(1.45em * 2); }
.said {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  margin: 0;
}
.said figcaption {
  margin: 0;
  padding: 6px 8px 7px;
  border-radius: 8px;
  background: #f3faf6;
  border: 1px solid #d5e8df;
  color: #17342c;
  font-size: 12.5px;
  line-height: 1.4;
  min-height: calc(1.4em * 3);
}
.lab-status { margin: 6px 0 0; font-size: 11px; color: #526777; font-variant-numeric: tabular-nums; }
.lab-status.bad { color: #8a5344; font-weight: 650; }
.lab-section { max-width: none; width: 100%; margin: 0 0 8px; }
.lab-section.mega-breakout {
  max-width: none;
  width: 100%;
  margin: 0 0 8px;
}
.lab-sec-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 10px;
}
.lab-sec {
  margin: 0;
  font-size: 12px;
  font-weight: 750;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #3d5562;
}
.picked .lab-sec { color: #086b5f; }
.experiments .lab-sec { color: #6b4a2e; }
.lab-sec-hint { margin: 0; font-size: 12px; color: #6b7e89; }
.lab-sec-hint code {
  font: 650 11px ui-monospace, SFMono-Regular, Menlo, monospace;
  background: #eef4f7;
  padding: 1px 5px;
  border-radius: 4px;
}
.picked-board {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: stretch;
}
.picked-board > * { flex: 1 1 320px; min-width: 0; }
.picked-board > .picked-row,
.picked-board > .picked-band { flex: 1 1 100%; }
.picked-row,
.picked-band {
  display: grid;
  gap: 6px;
  align-items: stretch;
  min-width: 0;
  /* 32% keeps a fourth chart off the row. 240px is the floor before a card wraps. */
  grid-template-columns: repeat(auto-fit, minmax(min(100%, max(240px, 32%)), 1fr));
}
.picked-row > *,
.picked-band > * { min-width: 0; }
.mk { width: 14px; height: 14px; color: #0c5d56; }
@media (max-width: 980px) {
  h1 { font-size: 22px; }
}
</style>
