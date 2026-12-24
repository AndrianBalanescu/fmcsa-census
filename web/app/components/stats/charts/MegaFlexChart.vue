<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Chart, ChartDataset } from 'chart.js'
import { CHART_COLORS, destroyChart, fmtNum, fmtPct, mountChart } from '~/composables/useChartCanvas'

export type MegaWeek = {
  week: string
  days: number
  inspections: number
  driverInsp: number
  driverOos: number
  vehicleInsp: number
  vehicleOos: number
  violPresent: number
  violZero: number
  violBlank: number
  clean: number
  levels: { '1': number; '2': number; '3': number; '5': number; other: number }
  driverLow: number | null
  driverHigh: number | null
  vehicleLow: number | null
  vehicleHigh: number | null
  driverWickDays?: number | null
  vehicleWickDays?: number | null
}
export type MegaConstant = { driver: number; vehicle: number; hazmat: number; year: string }
export type MegaCrashWeek = { week: string; crashes: number; fatal: number; injury: number; tow: number }
export type MegaCrashMonth = { month: string; total: number; fatal: number; injury: number; tow: number }
export type MegaTractorWeek = { week: string; units: number; driverOos: number; vehicleOos: number; allUnits: number }

const props = defineProps<{
  weeks: MegaWeek[]
  constants: MegaConstant | null
  wickFloor?: number
  crashWeeks?: MegaCrashWeek[] | null
  crashMonths?: MegaCrashMonth[] | null
  tractorWeeks?: MegaTractorWeek[] | null
  preset?: string
}>()

const emit = defineEmits<{ 'update:preset': [id: string] }>()

const FOCUS = [
  { id: 'timeline', label: 'History' },
  { id: 'oos', label: 'OOS' },
  { id: 'clean', label: 'Clean' },
  { id: 'years', label: 'Years' },
  { id: 'weight', label: 'Weight' },
  { id: 'depth', label: 'Depth' },
  { id: 'weekday', label: 'Weekday' },
  { id: 'hour', label: 'Hour' },
  { id: 'stops', label: 'Stops' },
  { id: 'crashes', label: 'Crashes' },
  { id: 'stations', label: 'Stations' },
] as const

const focusId = computed(() => props.preset || 'timeline')
const timelineOn = computed(() => focusId.value === 'timeline')

function pickFocus(id: string) {
  emit('update:preset', id)
}

const span = ref<26 | 52 | 0>(52)

const series = ref({
  driver: true,
  vehicle: true,
  driverLow: true,
  driverHigh: true,
  vehicleLow: true,
  vehicleHigh: true,
  viol: true,
  violZero: true,
  violBlank: true,
  clean: true,
  level1: true,
  level2: true,
  level3: true,
  level5: true,
  levelOther: true,
  volume: true,
  rowsPerDay: true,
  driverInspShare: true,
  vehicleInspShare: true,
  constDriver: true,
  constVehicle: true,
  constHazmat: true,
  tractorDriver: true,
  tractorVehicle: true,
  tractorUnits: true,
  tractorShare: true,
  crashTotal: true,
  crashFatal: true,
  crashInjury: true,
  crashTow: true,
})

type SeriesKey = keyof typeof series.value
type CockpitDS = ChartDataset & {
  id: SeriesKey
  baseBorderWidth?: number
  baseBorderColor?: string | string[]
  baseBackgroundColor?: string | string[]
  basePointRadius?: number | number[]
}

const ALL_KEYS = Object.keys(series.value) as SeriesKey[]
const INSP_CORE: SeriesKey[] = ['driver', 'vehicle', 'volume', 'constDriver']
const TRACTOR_KEYS: SeriesKey[] = ['tractorDriver', 'tractorVehicle', 'tractorUnits', 'tractorShare']
const CRASH_KEYS: SeriesKey[] = ['crashTotal', 'crashFatal', 'crashInjury', 'crashTow']

function setGroup(keys: SeriesKey[], on: boolean) {
  for (const key of keys) series.value[key] = on
}
function presetClear() {
  setGroup(ALL_KEYS, false)
}
function presetRates() {
  presetClear()
  setGroup(['driver', 'vehicle', 'constDriver', 'constVehicle', 'volume'], true)
}
function presetAllOnly() {
  presetClear()
  setGroup(INSP_CORE, true)
}
function presetTractorOnly() {
  presetClear()
  if (hasTractor.value) setGroup(['tractorDriver', 'tractorVehicle', 'tractorUnits'], true)
}
function presetCrashes() {
  presetClear()
  setGroup(['crashTotal', 'crashFatal', 'crashInjury', 'crashTow'], true)
}
function presetCompare() {
  presetClear()
  setGroup(['driver', 'vehicle', 'volume', 'crashTotal'], true)
  if (hasTractor.value) setGroup(['tractorDriver', 'tractorVehicle'], true)
}
function presetAllOn() {
  for (const key of ALL_KEYS) {
    if (TRACTOR_KEYS.includes(key) && !hasTractor.value) {
      series.value[key] = false
      continue
    }
    series.value[key] = true
  }
}

const hasTractor = computed(() => (props.tractorWeeks?.length ?? 0) > 0)
const crashGrain = computed<'week' | 'month'>(() =>
  (props.crashWeeks?.length ?? 0) > 0 ? 'week' : 'month',
)
const hasCrashes = computed(() =>
  crashGrain.value === 'week'
    ? (props.crashWeeks?.length ?? 0) > 0
    : (props.crashMonths?.length ?? 0) > 0,
)

const canvas = ref<HTMLCanvasElement | null>(null)
const sideOpen = ref(true)
const year = computed(() => props.constants?.year ?? '2009–2010')

const shownWeeks = computed(() => {
  const rows = props.weeks
  if (!span.value || rows.length <= span.value) return rows
  return rows.slice(-span.value)
})

function pct(oos: number, insp: number) {
  return insp > 0 ? (100 * oos) / insp : null
}
function share(n: number, d: number) {
  return d > 0 ? (100 * n) / d : null
}

function tractorByWeek() {
  const map = new Map<string, MegaTractorWeek>()
  for (const row of props.tractorWeeks ?? []) map.set(row.week, row)
  return map
}

/** Align crash points onto week labels. Weekly joins by week; monthly lands on first week in that YYYY-MM. */
function crashAligned(labels: string[]) {
  const empty = () => ({ total: null as number | null, fatal: null as number | null, injury: null as number | null, tow: null as number | null })
  if (props.crashWeeks?.length) {
    const map = new Map(props.crashWeeks.map(r => [r.week, r]))
    return labels.map((week) => {
      const row = map.get(week)
      return row
        ? { total: row.crashes, fatal: row.fatal, injury: row.injury, tow: row.tow }
        : empty()
    })
  }
  const months = props.crashMonths ?? []
  if (!months.length) return labels.map(() => empty())
  const byMonth = new Map(months.map(m => [m.month, m]))
  const used = new Set<string>()
  return labels.map((week) => {
    const ym = week.slice(0, 7)
    if (used.has(ym)) return empty()
    const row = byMonth.get(ym)
    if (!row) return empty()
    used.add(ym)
    return { total: row.total, fatal: row.fatal, injury: row.injury, tow: row.tow }
  })
}

function lineDS(
  id: SeriesKey,
  label: string,
  data: (number | null)[],
  color: string,
  opts: {
    dash?: number[]
    width?: number
    yAxisID?: string
    order?: number
    pointRadius?: number | number[]
  } = {},
): CockpitDS {
  const width = opts.width ?? 1.6
  return {
    id,
    type: 'line',
    label,
    data,
    borderColor: color,
    backgroundColor: color,
    fill: false,
    tension: 0.22,
    pointRadius: opts.pointRadius ?? 0,
    pointHoverRadius: 4,
    yAxisID: opts.yAxisID ?? 'y',
    borderWidth: width,
    borderDash: opts.dash,
    order: opts.order ?? 1,
    spanGaps: false,
    baseBorderWidth: width,
    baseBorderColor: color,
    baseBackgroundColor: color,
    basePointRadius: opts.pointRadius ?? 0,
  }
}

function buildDatasets(): CockpitDS[] {
  const rows = shownWeeks.value
  if (!rows.length) return []
  const s = series.value
  const y = props.constants?.year ?? '2009–2010'
  const out: CockpitDS[] = []
  const partialPoints = rows.map(r => (r.days < 7 ? 3 : 0))

  if (s.driver) out.push(lineDS('driver', 'Driver OOS %', rows.map(r => pct(r.driverOos, r.driverInsp)), CHART_COLORS.blue, { width: 2.2, pointRadius: partialPoints }))
  if (s.vehicle) out.push(lineDS('vehicle', 'Vehicle OOS %', rows.map(r => pct(r.vehicleOos, r.vehicleInsp)), CHART_COLORS.rust, { width: 2.2, pointRadius: partialPoints }))
  if (s.driverLow) out.push(lineDS('driverLow', 'Driver daily low %', rows.map(r => r.driverLow), '#7aa2ff', { dash: [3, 3], width: 1.2 }))
  if (s.driverHigh) out.push(lineDS('driverHigh', 'Driver daily high %', rows.map(r => r.driverHigh), '#1a3a8a', { dash: [3, 3], width: 1.2 }))
  if (s.vehicleLow) out.push(lineDS('vehicleLow', 'Vehicle daily low %', rows.map(r => r.vehicleLow), '#c4897a', { dash: [3, 3], width: 1.2 }))
  if (s.vehicleHigh) out.push(lineDS('vehicleHigh', 'Vehicle daily high %', rows.map(r => r.vehicleHigh), '#6b2e22', { dash: [3, 3], width: 1.2 }))

  if (s.viol) out.push(lineDS('viol', 'Violation present %', rows.map(r => share(r.violPresent, r.inspections)), '#c4843a', { dash: [5, 3] }))
  if (s.violZero) out.push(lineDS('violZero', 'Violation zero %', rows.map(r => share(r.violZero, r.inspections)), '#8a9a4a', { dash: [2, 2] }))
  if (s.violBlank) out.push(lineDS('violBlank', 'Violation blank %', rows.map(r => share(r.violBlank, r.inspections)), '#9a8ab0', { dash: [1, 2] }))
  if (s.clean) out.push(lineDS('clean', 'Clean %', rows.map(r => share(r.clean, r.inspections)), CHART_COLORS.slate, { dash: [2, 2] }))

  if (s.level1) out.push(lineDS('level1', 'Level 1 %', rows.map(r => share(r.levels['1'], r.inspections)), CHART_COLORS.slate))
  if (s.level2) out.push(lineDS('level2', 'Level 2 %', rows.map(r => share(r.levels['2'], r.inspections)), CHART_COLORS.blue))
  if (s.level3) out.push(lineDS('level3', 'Level 3 %', rows.map(r => share(r.levels['3'], r.inspections)), CHART_COLORS.teal))
  if (s.level5) out.push(lineDS('level5', 'Level 5 %', rows.map(r => share(r.levels['5'], r.inspections)), CHART_COLORS.rust))
  if (s.levelOther) out.push(lineDS('levelOther', 'Other level %', rows.map(r => share(r.levels.other, r.inspections)), CHART_COLORS.sand))

  if (s.driverInspShare) out.push(lineDS('driverInspShare', 'Driver-insp share %', rows.map(r => share(r.driverInsp, r.inspections)), '#4a90d9', { dash: [6, 2], width: 1.3 }))
  if (s.vehicleInspShare) out.push(lineDS('vehicleInspShare', 'Vehicle-insp share %', rows.map(r => share(r.vehicleInsp, r.inspections)), '#b5654a', { dash: [6, 2], width: 1.3 }))

  if (s.constDriver && props.constants) out.push(lineDS('constDriver', `${y} driver const`, rows.map(() => props.constants!.driver), '#6b8cae', { dash: [6, 4], width: 1.3 }))
  if (s.constVehicle && props.constants) out.push(lineDS('constVehicle', `${y} vehicle const`, rows.map(() => props.constants!.vehicle), '#a08070', { dash: [6, 4], width: 1.3 }))
  if (s.constHazmat && props.constants) out.push(lineDS('constHazmat', `${y} hazmat const`, rows.map(() => props.constants!.hazmat), '#8a6a9a', { dash: [6, 4], width: 1.3 }))

  if (s.volume) {
    const fills = rows.map(r => r.days === 7 ? 'rgba(77,100,114,0.16)' : 'rgba(183,198,206,0.35)')
    out.push({
      id: 'volume',
      type: 'bar',
      label: 'History rows',
      data: rows.map(r => r.inspections),
      backgroundColor: fills,
      yAxisID: 'y1',
      order: 20,
      barPercentage: 0.92,
      baseBackgroundColor: fills,
      baseBorderWidth: 0,
      baseBorderColor: 'transparent',
    })
  }
  if (s.rowsPerDay) {
    out.push(lineDS('rowsPerDay', 'Rows / day', rows.map(r => r.days > 0 ? r.inspections / r.days : null), '#0c5d56', { yAxisID: 'y1', width: 1.8, order: 2 }))
  }

  const labels = rows.map(r => r.week)
  if (hasTractor.value) {
    const tmap = tractorByWeek()
    const tRows = labels.map(w => tmap.get(w) ?? null)
    if (s.tractorDriver) {
      out.push(lineDS('tractorDriver', 'Tractor driver OOS %', tRows.map(t => t ? pct(t.driverOos, t.units) : null), '#0a7a6a', { width: 2, dash: [4, 2] }))
    }
    if (s.tractorVehicle) {
      out.push(lineDS('tractorVehicle', 'Tractor vehicle OOS %', tRows.map(t => t ? pct(t.vehicleOos, t.units) : null), '#c45c2a', { width: 2, dash: [4, 2] }))
    }
    if (s.tractorUnits) {
      out.push(lineDS('tractorUnits', 'Tractor unit rows', tRows.map(t => t?.units ?? null), '#1f6f5a', { yAxisID: 'y1', width: 1.6, order: 3 }))
    }
    if (s.tractorShare) {
      out.push(lineDS('tractorShare', 'Tractor share of units %', tRows.map(t => t ? share(t.units, t.allUnits) : null), '#5a8f7a', { dash: [2, 2], width: 1.4 }))
    }
  }

  if (hasCrashes.value) {
    const crash = crashAligned(labels)
    const grain = crashGrain.value === 'week' ? 'wk' : 'mo'
    if (s.crashTotal) {
      out.push(lineDS('crashTotal', `Crash IDs (${grain})`, crash.map(c => c.total), '#5c2a3a', { yAxisID: 'y1', width: 2, order: 4 }))
    }
    if (s.crashFatal) {
      out.push(lineDS('crashFatal', `Fatal crashes (${grain})`, crash.map(c => c.fatal), '#8b1e1e', { yAxisID: 'y1', width: 1.5, dash: [3, 2], order: 4 }))
    }
    if (s.crashInjury) {
      out.push(lineDS('crashInjury', `Injury crashes (${grain})`, crash.map(c => c.injury), '#b85c38', { yAxisID: 'y1', width: 1.5, dash: [3, 2], order: 4 }))
    }
    if (s.crashTow) {
      out.push(lineDS('crashTow', `Tow-away (${grain})`, crash.map(c => c.tow), '#8a6a4a', { yAxisID: 'y1', width: 1.5, dash: [2, 2], order: 4 }))
    }
  }

  return out
}

function chartOptions(rows: MegaWeek[]) {
  const tickLimit = span.value === 26 ? 13 : span.value === 52 ? 16 : 20
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false as const,
    transitions: {
      active: { animation: { duration: 0 } },
      resize: { animation: { duration: 0 } },
      show: { animations: { colors: { duration: 0 }, numbers: { duration: 0 } } },
      hide: { animations: { colors: { duration: 0 }, numbers: { duration: 0 } } },
    },
    interaction: { mode: 'index' as const, intersect: false },
    layout: { padding: { left: 0, right: 0, top: 10, bottom: 14 } },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          title: (items: { dataIndex?: number }[]) => {
            const i = items[0]?.dataIndex ?? 0
            const r = rows[i]
            return r ? `Week of ${r.week} · ${r.days}d${r.days < 7 ? ' partial' : ''}` : ''
          },
            label: (item: { dataset: { label?: string; yAxisID?: string }; raw: unknown }) => {
              const raw = item.raw
              if (typeof raw !== 'number' || Number.isNaN(raw)) return ` ${item.dataset.label}: —`
              const label = item.dataset.label ?? ''
              if (
                item.dataset.yAxisID === 'y1'
                || /rows|Crash|Tow|Fatal|Injury|unit rows/i.test(label)
              ) {
                return ` ${label}: ${fmtNum(raw)}`
              }
              return ` ${label}: ${fmtPct(raw, 2)}`
            },
        },
      },
    },
    scales: {
      x: {
        border: { display: false },
        title: { display: false },
        ticks: {
          mirror: true,
          padding: 4,
          maxTicksLimit: tickLimit,
          maxRotation: 0,
          autoSkip: true,
          font: { size: 9, weight: 650 as const },
          showLabelBackdrop: true,
          backdropColor: 'rgba(255,255,255,0.82)',
          backdropPadding: 1,
        },
        grid: { color: CHART_COLORS.grid, drawTicks: false, tickLength: 0 },
      },
      y: {
        border: { display: false },
        title: { display: false },
        ticks: {
          mirror: true,
          padding: 4,
          crossAlign: 'near' as const,
          callback: (v: string | number) => fmtPct(Number(v), 0),
          font: { size: 9, weight: 650 as const },
          showLabelBackdrop: true,
          backdropColor: 'rgba(255,255,255,0.82)',
          backdropPadding: 1,
        },
        grid: { color: CHART_COLORS.grid, drawTicks: false, tickLength: 0 },
      },
      y1: {
        position: 'right' as const,
        beginAtZero: true,
        border: { display: false },
        title: { display: false },
        ticks: {
          mirror: true,
          padding: 4,
          crossAlign: 'near' as const,
          callback: (v: string | number) => fmtNum(Number(v)),
          font: { size: 9, weight: 650 as const },
          showLabelBackdrop: true,
          backdropColor: 'rgba(255,255,255,0.82)',
          backdropPadding: 1,
        },
        grid: { drawOnChartArea: false, drawTicks: false, tickLength: 0 },
      },
    },
  }
}

let chart: Chart | null = null
const flashRafs = new Map<SeriesKey, number>()
const justOn = ref<Partial<Record<SeriesKey, boolean>>>({})
let justOnTimer: ReturnType<typeof setTimeout> | null = null

function stopFlash(id: SeriesKey) {
  const raf = flashRafs.get(id)
  if (raf != null) {
    cancelAnimationFrame(raf)
    flashRafs.delete(id)
  }
}

function restoreDataset(ds: CockpitDS) {
  if (ds.baseBorderWidth != null) ds.borderWidth = ds.baseBorderWidth
  if (ds.baseBorderColor != null) ds.borderColor = ds.baseBorderColor
  if (ds.baseBackgroundColor != null) ds.backgroundColor = ds.baseBackgroundColor
  if (ds.basePointRadius != null) ds.pointRadius = ds.basePointRadius
}

function flashAdded(ids: SeriesKey[]) {
  if (!chart || !ids.length) return
  const duration = 2600
  for (const id of ids) {
    stopFlash(id)
    const ds = (chart.data.datasets as CockpitDS[]).find(d => d.id === id)
    if (!ds) continue
    const start = performance.now()
    const tick = (now: number) => {
      if (!chart) return
      const live = (chart.data.datasets as CockpitDS[]).find(d => d.id === id)
      if (!live) {
        flashRafs.delete(id)
        return
      }
      const t = (now - start) / duration
      if (t >= 1) {
        restoreDataset(live)
        flashRafs.delete(id)
        chart.update('none')
        return
      }
      // ~3.5 bright pulses over 2.6s
      const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 7)
      const baseW = live.baseBorderWidth ?? 1.6
      live.borderWidth = baseW + 2.8 * pulse
      if (live.type === 'bar') {
        const base = live.baseBackgroundColor
        if (Array.isArray(base)) {
          live.backgroundColor = base.map(c =>
            typeof c === 'string' && c.startsWith('rgba')
              ? c.replace(/[\d.]+\)$/, `${(0.16 + 0.42 * pulse).toFixed(2)})`)
              : c,
          )
        }
      }
      else {
        live.pointRadius = Array.isArray(live.basePointRadius)
          ? live.basePointRadius.map(r => Math.max(r, 2) + 2.5 * pulse)
          : (typeof live.basePointRadius === 'number' ? Math.max(live.basePointRadius, 2) + 2.5 * pulse : 2 + 2.5 * pulse)
      }
      chart.update('none')
      flashRafs.set(id, requestAnimationFrame(tick))
    }
    flashRafs.set(id, requestAnimationFrame(tick))
  }
}

function remount() {
  for (const id of flashRafs.keys()) stopFlash(id)
  destroyChart(chart)
  chart = null
  const el = canvas.value
  const rows = shownWeeks.value
  if (!el || !rows.length) return
  const datasets = buildDatasets()
  chart = mountChart(el, {
    type: 'bar',
    data: { labels: rows.map(r => r.week), datasets },
    options: chartOptions(rows),
  })
}

/** In-place add/remove — keeps other lines stable (no canvas destroy). */
function syncSeries(flashNew: boolean) {
  if (!chart) {
    remount()
    return
  }
  const desired = buildDatasets()
  const want = new Map(desired.map(d => [d.id, d]))
  const current = chart.data.datasets as CockpitDS[]
  const had = new Set(current.map(d => d.id))

  for (let i = current.length - 1; i >= 0; i--) {
    const id = current[i]?.id
    if (id && !want.has(id)) {
      stopFlash(id)
      current.splice(i, 1)
    }
  }

  const added: SeriesKey[] = []
  for (const ds of desired) {
    const idx = current.findIndex(d => d.id === ds.id)
    if (idx < 0) {
      current.push(ds)
      if (!had.has(ds.id)) added.push(ds.id)
    }
    else {
      const live = current[idx]!
      const flashing = flashRafs.has(ds.id)
      live.label = ds.label
      live.data = ds.data
      live.type = ds.type
      live.yAxisID = ds.yAxisID
      live.order = ds.order
      live.borderDash = ds.borderDash
      live.fill = ds.fill
      live.tension = ds.tension
      live.pointHoverRadius = ds.pointHoverRadius
      live.spanGaps = ds.spanGaps
      live.barPercentage = ds.barPercentage
      live.baseBorderWidth = ds.baseBorderWidth
      live.baseBorderColor = ds.baseBorderColor
      live.baseBackgroundColor = ds.baseBackgroundColor
      live.basePointRadius = ds.basePointRadius
      if (!flashing) {
        live.borderColor = ds.borderColor
        live.backgroundColor = ds.backgroundColor
        live.borderWidth = ds.borderWidth
        live.pointRadius = ds.pointRadius
      }
    }
  }

  // Keep dataset order stable with toggle strip
  current.sort((a, b) => desired.findIndex(d => d.id === a.id) - desired.findIndex(d => d.id === b.id))

  chart.update('none')
  if (flashNew && added.length) {
    const hit: Partial<Record<SeriesKey, boolean>> = {}
    for (const id of added) hit[id] = true
    justOn.value = { ...justOn.value, ...hit }
    if (justOnTimer) clearTimeout(justOnTimer)
    justOnTimer = setTimeout(() => { justOn.value = {}; justOnTimer = null }, 2600)
    flashAdded(added)
  }
}

type ToggleItem = { key: SeriesKey; label: string; color: string; dashed?: boolean }
type ToggleGroup = { title: string; hint?: string; items: ToggleItem[] }
const toggleGroups = computed(() => {
  const c = props.constants
  const groups: ToggleGroup[] = [
    {
      title: 'Inspections',
      hint: 'History rows',
      items: [
        { key: 'driver', label: 'Driver OOS', color: CHART_COLORS.blue },
        { key: 'vehicle', label: 'Vehicle OOS', color: CHART_COLORS.rust },
        { key: 'driverLow', label: 'Drv low', color: '#7aa2ff', dashed: true },
        { key: 'driverHigh', label: 'Drv high', color: '#1a3a8a', dashed: true },
        { key: 'vehicleLow', label: 'Veh low', color: '#c4897a', dashed: true },
        { key: 'vehicleHigh', label: 'Veh high', color: '#6b2e22', dashed: true },
        { key: 'viol', label: 'Viol %', color: '#c4843a', dashed: true },
        { key: 'violZero', label: 'Viol 0', color: '#8a9a4a', dashed: true },
        { key: 'violBlank', label: 'Viol blank', color: '#9a8ab0', dashed: true },
        { key: 'clean', label: 'Clean %', color: CHART_COLORS.slate, dashed: true },
        { key: 'level1', label: 'L1', color: CHART_COLORS.slate },
        { key: 'level2', label: 'L2', color: CHART_COLORS.blue },
        { key: 'level3', label: 'L3', color: CHART_COLORS.teal },
        { key: 'level5', label: 'L5', color: CHART_COLORS.rust },
        { key: 'levelOther', label: 'Other', color: CHART_COLORS.sand },
        { key: 'volume', label: 'Rows', color: '#4d6472' },
        { key: 'rowsPerDay', label: 'Rows/day', color: '#0c5d56' },
        { key: 'driverInspShare', label: 'Drv insp %', color: '#4a90d9', dashed: true },
        { key: 'vehicleInspShare', label: 'Veh insp %', color: '#b5654a', dashed: true },
        { key: 'constDriver', label: c ? `Drv ${fmtPct(c.driver, 2)}` : 'Drv const', color: '#6b8cae', dashed: true },
        { key: 'constVehicle', label: c ? `Veh ${fmtPct(c.vehicle, 2)}` : 'Veh const', color: '#a08070', dashed: true },
        { key: 'constHazmat', label: c ? `Haz ${fmtPct(c.hazmat, 2)}` : 'Haz const', color: '#8a6a9a', dashed: true },
      ],
    },
  ]
  if (hasTractor.value) {
    groups.push({
      title: 'TRUCK TRACTOR',
      hint: 'rbkj unit rows',
      items: [
        { key: 'tractorDriver', label: 'Driver OOS', color: '#0a7a6a', dashed: true },
        { key: 'tractorVehicle', label: 'Vehicle OOS', color: '#c45c2a', dashed: true },
        { key: 'tractorUnits', label: 'Unit rows', color: '#1f6f5a' },
        { key: 'tractorShare', label: 'Share of units', color: '#5a8f7a', dashed: true },
      ],
    })
  }
  else {
    groups.push({
      title: 'TRUCK TRACTOR',
      hint: 'Needs roadside_units.csv republish',
      items: [],
    })
  }
  groups.push({
    title: `Crashes · ${crashGrain.value}`,
    hint: crashGrain.value === 'week' ? 'Distinct crash IDs' : 'Monthly national sum',
    items: hasCrashes.value
      ? [
          { key: 'crashTotal', label: 'Crash IDs', color: '#5c2a3a' },
          { key: 'crashFatal', label: 'Fatal', color: '#8b1e1e', dashed: true },
          { key: 'crashInjury', label: 'Injury', color: '#b85c38', dashed: true },
          { key: 'crashTow', label: 'Tow-away', color: '#8a6a4a', dashed: true },
        ]
      : [],
  })
  return groups
})

onMounted(async () => {
  await nextTick()
  remount()
})
onUnmounted(() => {
  if (justOnTimer) clearTimeout(justOnTimer)
  for (const id of [...flashRafs.keys()]) stopFlash(id)
  destroyChart(chart)
  chart = null
})

watch(
  [() => props.weeks, () => props.constants, () => props.crashWeeks, () => props.crashMonths, () => props.tractorWeeks, span],
  async () => {
    await nextTick()
    remount()
  },
)
watch(series, () => { syncSeries(true) }, { deep: true })
watch(sideOpen, async () => {
  await nextTick()
  chart?.resize()
})
watch(timelineOn, async (on) => {
  if (!on) return
  await nextTick()
  chart?.resize()
})
</script>

<template>
  <section class="cockpit" aria-label="Weekly cockpit chart">
    <header class="cockpit-bar">
      <div class="cockpit-title">
        <span class="kicker">Weekly cockpit</span>
        <strong>{{ timelineOn ? 'History' : FOCUS.find(item => item.id === focusId)?.label }}</strong>
      </div>
      <div v-show="timelineOn" class="cockpit-span" role="group" aria-label="Week window and series presets">
        <button type="button" :class="{ on: span === 26 }" @click="span = 26">26w</button>
        <button type="button" :class="{ on: span === 52 }" @click="span = 52">52w</button>
        <button type="button" :class="{ on: span === 0 }" title="Every week in the file" @click="span = 0">Full</button>
        <button type="button" class="ghost" title="Driver, vehicle, row counts, and the driver constant" @click="presetAllOnly">Inspections</button>
        <button type="button" class="ghost" :disabled="!hasTractor" @click="presetTractorOnly">Tractor</button>
        <button type="button" class="ghost" :disabled="!hasCrashes" @click="presetCrashes">Crashes</button>
        <button type="button" class="ghost" @click="presetCompare">Compare</button>
        <button type="button" class="ghost" @click="presetRates">Rates</button>
        <button type="button" class="ghost" title="Turn every series on" @click="presetAllOn">Every</button>
        <button type="button" class="ghost" @click="presetClear">Clear</button>
      </div>
      <div class="cockpit-focus-row" role="group" aria-label="Open one chart full size">
        <button
          v-for="item in FOCUS"
          :key="item.id"
          type="button"
          :class="{ on: focusId === item.id }"
          @click="pickFocus(item.id)"
        >{{ item.label }}</button>
      </div>
    </header>
    <p v-if="$slots.punch" class="cockpit-punch">
      <slot name="punch" />
    </p>

    <div v-show="timelineOn" class="cockpit-body" :class="{ 'is-shut': !sideOpen }">
      <div class="cockpit-main">
        <div class="cockpit-frame" role="img" aria-label="Weekly history cockpit">
          <span class="plot-key left">%</span>
          <span class="plot-key right">rows</span>
          <canvas ref="canvas" />
        </div>
        <p class="cockpit-note">
          Inspections = history rows. TRUCK TRACTOR = rbkj unit sightings (not CDL, not Class 8 proof).
          Crashes = distinct crash IDs ({{ crashGrain }} grain). Pale bars = partial weeks. Constants are {{ year }} literals.
        </p>
      </div>

      <aside class="cockpit-side" aria-label="Series toggles">
        <button
          type="button"
          class="side-pull"
          :aria-expanded="sideOpen"
          :aria-label="sideOpen ? 'Pull series sidebar in' : 'Pull series sidebar out'"
          @click="sideOpen = !sideOpen"
        >
          {{ sideOpen ? '»' : '«' }}
        </button>
        <div v-show="sideOpen" class="side-scroll">
        <div
          v-for="group in toggleGroups"
          :key="group.title"
          class="side-group"
          role="group"
          :aria-label="group.title"
        >
          <p class="side-head">{{ group.title }}</p>
          <p v-if="group.hint" class="side-hint">{{ group.hint }}</p>
          <p v-if="!group.items.length" class="side-empty">Not in this artifact</p>
          <label
            v-for="item in group.items"
            :key="item.key"
            class="chip"
            :class="{ on: series[item.key], flash: justOn[item.key], dashed: item.dashed }"
            :style="{ '--swatch': item.color }"
          >
            <input v-model="series[item.key]" type="checkbox">
            <span class="box" aria-hidden="true">
              <svg viewBox="0 0 12 12" fill="none">
                <path d="M2.5 6.2 5 8.6 9.5 3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
            <span class="swatch" aria-hidden="true" />
            <span class="txt">{{ item.label }}</span>
          </label>
        </div>
        </div>
      </aside>
    </div>
    <div v-if="!timelineOn" class="cockpit-stage">
      <slot name="focus" />
    </div>
  </section>
</template>

<style scoped>
.cockpit {
  --ink: var(--omc-ink);
  --muted: #5a7382;
  --line: #d7e4ea;
  --panel: #f2f7f9;
  background: var(--omc-surface);
  border: 1px solid var(--line);
  border-radius: 0;
  border-left: 0;
  border-right: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  box-sizing: border-box;
}
.cockpit-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  padding: 4px 6px 2px;
}
.cockpit-title {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.cockpit-title .kicker {
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #0c5d56;
}
.cockpit-title strong {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
}
.cockpit-punch {
  margin: 0;
  padding: 7px 10px 8px;
  font-size: 13.5px;
  line-height: 1.45;
  color: #17342c;
  background: #f3faf6;
  border-top: 1px solid #d7e8df;
  border-bottom: 1px solid #d7e8df;
  min-height: calc(1.45em * 2);
}
.cockpit-span {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}
.cockpit-span button {
  border: 1px solid var(--line);
  background: #f7fbfc;
  color: var(--muted);
  border-radius: 5px;
  padding: 3px 8px;
  font-size: 10px;
  font-weight: 650;
  cursor: pointer;
  line-height: 1.2;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
}
.cockpit-span button:hover { border-color: #b7ccd6; color: var(--ink); }
.cockpit-span button:active { transform: scale(0.97); }
.cockpit-span button.on {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--omc-surface);
}
.cockpit-span button.ghost {
  background: transparent;
  color: #0c5d56;
  border-color: #cfe3dd;
}
.cockpit-span button.ghost:hover { background: #e8f4f1; }
.cockpit-span button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
  transform: none;
}
.cockpit-focus-row {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  width: 100%;
}
.cockpit-focus-row button {
  border: 1px solid var(--line);
  background: var(--omc-surface);
  color: #0c5d56;
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
  line-height: 1.3;
}
.cockpit-focus-row button.on {
  background: #0c5d56;
  border-color: #0c5d56;
  color: var(--omc-surface);
}
.cockpit-stage {
  height: min(78vh, 720px);
  min-height: 360px;
  display: flex;
  min-width: 0;
}
.cockpit-stage > :deep(*) { flex: 1; min-width: 0; min-height: 0; }
@media (max-width: 700px) {
  .cockpit-stage { height: calc(100svh - 148px); min-height: 320px; }
}

.cockpit-body {
  display: grid;
  grid-template-columns: minmax(0, 85%) minmax(0, 15%);
  gap: 0;
  align-items: stretch;
  min-height: 0;
}
.cockpit-body.is-shut {
  grid-template-columns: minmax(0, 1fr) 26px;
}
.cockpit-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 0;
}
.cockpit-frame {
  position: relative;
  width: 100%;
  height: clamp(360px, 68vh, 560px);
  min-height: 320px;
}
.plot-key {
  position: absolute;
  z-index: 2;
  top: 2px;
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #5a7382;
  background: rgba(255, 255, 255, 0.82);
  border-radius: 3px;
  padding: 0 3px;
  pointer-events: none;
  line-height: 1.4;
}
.plot-key.left { left: 2px; }
.plot-key.right { right: 2px; }
.cockpit-note {
  margin: 0;
  padding: 0 2px;
  font-size: 10px;
  line-height: 1.3;
  color: var(--omc-chart-muted);
}

.cockpit-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 2px;
  background: var(--panel);
  border-left: 1px solid var(--line);
  min-width: 0;
  min-height: 0;
  max-height: clamp(360px, 68vh, 560px);
}
.side-pull {
  flex: none;
  align-self: stretch;
  height: 22px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--omc-surface);
  color: #0c5d56;
  font-size: 13px;
  font-weight: 750;
  line-height: 1;
  cursor: pointer;
}
.side-pull:hover { background: #e8f4f1; }
.side-scroll {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
}
.side-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.side-head {
  margin: 0;
  padding: 0 2px;
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: #0c5d56;
}
.side-hint {
  margin: -2px 0 2px;
  padding: 0 2px;
  font-size: 9px;
  color: var(--omc-chart-muted);
  line-height: 1.25;
}
.side-empty {
  margin: 0;
  padding: 4px 6px;
  font-size: 10px;
  color: var(--omc-num-crash);
  background: rgba(255, 255, 255, 0.55);
  border-radius: 5px;
  border: 1px dashed #e0c8c0;
}
.chip {
  --swatch: #0c5d56;
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 3px 4px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.55);
  color: var(--muted);
  cursor: pointer;
  user-select: none;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    box-shadow 0.2s ease,
    transform 0.12s ease;
}
.chip:hover {
  background: var(--omc-surface);
  border-color: #cfe0e8;
  color: var(--ink);
}
.chip:active { transform: scale(0.985); }
.chip.on {
  background: var(--omc-surface);
  border-color: color-mix(in srgb, var(--swatch) 35%, #d5e2ea);
  color: var(--ink);
  box-shadow: inset 2px 0 0 var(--swatch);
}
.chip.flash {
  animation: chip-flash 0.85s ease-in-out 3;
}
.chip input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.box {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1.5px solid #b7c9d2;
  background: var(--omc-surface);
  display: grid;
  place-items: center;
  color: transparent;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.box svg {
  width: 10px;
  height: 10px;
  opacity: 0;
  transform: scale(0.6);
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.chip.on .box {
  background: var(--swatch);
  border-color: var(--swatch);
  color: var(--omc-surface);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--swatch) 22%, transparent);
}
.chip.on .box svg {
  opacity: 1;
  transform: scale(1);
}
.swatch {
  flex: none;
  width: 12px;
  height: 3px;
  border-radius: 99px;
  background: var(--swatch);
  opacity: 0.45;
  transition: opacity 0.15s ease, height 0.15s ease;
}
.chip.dashed .swatch {
  background: repeating-linear-gradient(
    90deg,
    var(--swatch) 0 3px,
    transparent 3px 5px
  );
}
.chip.on .swatch {
  opacity: 1;
  height: 3.5px;
}
.txt {
  min-width: 0;
  font-size: 10px;
  font-weight: 650;
  letter-spacing: -0.01em;
  line-height: 1.15;
  white-space: normal;
}

@keyframes chip-flash {
  0%, 100% { box-shadow: inset 2px 0 0 var(--swatch); }
  50% {
    box-shadow:
      inset 2px 0 0 var(--swatch),
      0 0 0 2px color-mix(in srgb, var(--swatch) 35%, transparent),
      0 0 12px color-mix(in srgb, var(--swatch) 40%, transparent);
    background: color-mix(in srgb, var(--swatch) 12%, var(--omc-surface));
  }
}

</style>
