<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { useDeskSettings } from '~/composables/useDeskSettings'
import CarrierIdentity from '~/components/CarrierIdentity.vue'
import CarrierChangesTimeline from '~/components/CarrierChangesTimeline.vue'
import TruckAnalytics from '~/components/TruckAnalytics.vue'
import MarketWeeks from '~/components/MarketWeeks.vue'
import ChartLabBoard from '~/components/ChartLabBoard.vue'
import {
  getTopShippersLeaderboard,
  getStreakBoards,
  getLeftOffBoard,
  getMeanFilePointsBoard,
  type StreakBoardRow,
  type TopShipperLeaderboardItem
} from '~/composables/useDuckDB'
import {
  INSIGHT_CATEGORIES,
  loadCompiledStatsIndex,
  loadInspectionAnalytics,
  loadStatsScope,
  type CompiledStatsIndex,
  type InspectionAnalytics,
  type InspectionDayHourCell,
  type InspectionDowPoint,
  type InspectionHourPoint,
  type InspectionLevelPoint,
  type InspectionLocationItem,
  type InspectionOfficeItem,
  type InspectionScopeSummary,
  type InspectionWeightBracket,
  type MonthlyCrashPoint,
  type MonthlyInspectionPoint,
  type StatLeaderItem
} from '~/composables/useStats'
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Download,
  History,
  RefreshCw,
  Scale,
  Search,
  Trophy,
  Truck,
  X
} from 'lucide-vue-next'

const report = ref<CompiledStatsIndex | null>(null)
const inspObs = ref<InspectionAnalytics | null>(null)
const tractorAnalytics = ref<any>(null)
const tractorAnalyticsError = ref('')
const selectedEntries = ref<Record<string, StatLeaderItem[]>>({})
let scopeRequest = 0
const error = ref('')
const loading = ref(true)
const selectedState = ref('ALL')
const showStateMenu = ref(false)
const stateQuery = ref('')
const timeWindow = ref<6 | 12 | 24>(12)
const activeCategory = ref('')
const primaryTab = ref<'charts' | 'observatory' | 'tractors' | 'leaderboards' | 'changes'>('observatory')
const route = useRoute()
const router = useRouter()
const modal = ref<HTMLDialogElement | null>(null)
let previousFocus: HTMLElement | null = null

// Inspection Observatory interactive controls
const obsTab = ref<'clock' | 'heatmap' | 'levels' | 'stations' | 'agencies' | 'shippers'>('stations')
const clockMetric = ref<'volume' | 'oos_rate' | 'duration'>('volume')
const heatmapMetric = ref<'volume' | 'oos_rate' | 'duration'>('volume')
const stationQuery = ref('')
const stationFacility = ref<'ALL' | 'F' | 'R'>('ALL')
const stationSortKey = ref<'total' | 'name' | 'state' | 'facility' | 'median_dur' | 'oos_rate' | 'top_carrier'>('total')
const stationSortDir = ref<'asc' | 'desc'>('desc')
const stationMinInsp = ref<number>(100)
const hoveredCell = ref<InspectionDayHourCell | null>(null)

// Shippers Network Tab State
const shipperQuery = ref('')
const topShippersList = ref<TopShipperLeaderboardItem[]>([])
const loadingTopShippers = ref(false)

async function loadTopShippers() {
  loadingTopShippers.value = true
  try {
    topShippersList.value = await getTopShippersLeaderboard(shipperQuery.value, 60)
  } catch (err) {
    console.warn('Could not load top shippers:', err)
  } finally {
    loadingTopShippers.value = false
  }
}

watch(obsTab, (newTab) => {
  if (newTab === 'shippers' && !topShippersList.value.length) {
    void loadTopShippers()
  }
})

function toggleStationSort(key: 'total' | 'name' | 'state' | 'facility' | 'median_dur' | 'oos_rate' | 'top_carrier') {
  if (stationSortKey.value === key) {
    stationSortDir.value = stationSortDir.value === 'asc' ? 'desc' : 'asc'
  } else {
    stationSortKey.value = key
    stationSortDir.value = (key === 'name' || key === 'state' || key === 'facility') ? 'asc' : 'desc'
  }
}

function sortArrow(key: string): string {
  if (stationSortKey.value !== key) return '↕'
  return stationSortDir.value === 'asc' ? '▲' : '▼'
}

const scopes = computed(() => Object.keys(report.value?.scopes || {}).filter(s => s !== 'ALL').sort())
const filteredScopes = computed(() => ['ALL', ...scopes.value].filter(s => s.includes(stateQuery.value.toUpperCase())))
const scoped = computed(() => selectedEntries.value)
const categoryGroup = ref('all')
const STREAK_CATEGORIES = [
  { id: 'file_points', title: 'Highest mean file points', label: 'mean file points', group: 'safety' },
  { id: 'clean_run', title: 'Longest clean inspection run', label: 'clean inspections in a row', group: 'safety' },
  { id: 'vclear_run', title: 'Longest run without vehicle OOS', label: 'history rows without vehicle OOS', group: 'safety' },
  { id: 'dclear_run', title: 'Longest run without driver OOS', label: 'history rows without driver OOS', group: 'safety' },
  { id: 'viol_run', title: 'Longest violation run', label: 'inspections with a violation in a row', group: 'safety' },
] as const
const streakBoards = ref<{ clean: StreakBoardRow[]; violation: StreakBoardRow[]; vehicleClear: StreakBoardRow[]; driverClear: StreakBoardRow[] } | null>(null)
const filePointsBoard = ref<StreakBoardRow[] | null>(null)
const filePointsLoading = ref(false)
const filePointsError = ref('')
let filePointsRequest: Promise<void> | null = null
function loadFilePointsBoard() {
  if (filePointsBoard.value || filePointsRequest) return filePointsRequest
  filePointsLoading.value = true
  filePointsError.value = ''
  filePointsRequest = getMeanFilePointsBoard().then(rows => {
    if (!rows) filePointsError.value = 'The mean file points count failed.'
    else filePointsBoard.value = rows
  }).catch((err: unknown) => {
    filePointsError.value = err instanceof Error ? err.message : String(err)
    filePointsRequest = null
  }).finally(() => { filePointsLoading.value = false })
  return filePointsRequest
}
const streakLoading = ref(false)
const streakError = ref('')
let streakRequest: Promise<void> | null = null
function loadStreakBoards() {
  if (streakBoards.value || streakRequest) return streakRequest
  streakLoading.value = true
  streakError.value = ''
  streakRequest = getStreakBoards().then(boards => {
    if (!boards) streakError.value = 'The inspection-history run count failed.'
    else streakBoards.value = boards
  }).catch((err: unknown) => {
    streakError.value = err instanceof Error ? err.message : String(err)
    streakRequest = null
  }).finally(() => { streakLoading.value = false })
  return streakRequest
}
const categories = computed(() => {
  const base = INSIGHT_CATEGORIES.filter(c => categoryGroup.value === 'all' || c.group === categoryGroup.value)
  if (selectedState.value !== 'ALL' || (categoryGroup.value !== 'all' && categoryGroup.value !== 'safety')) return base
  const next = [...base]
  const at = next.findIndex(c => c.id === 'hazmat')
  next.splice(at >= 0 ? at + 1 : next.length, 0, ...STREAK_CATEGORIES)
  return next
})
const active = computed(() => [...INSIGHT_CATEGORIES, ...STREAK_CATEGORIES].find(c => c.id === activeCategory.value))
const leftOff = ref<StreakBoardRow[] | null>(null)
const leftOffLoading = ref(false)
const leftOffError = ref('')
const leftOffState = ref('')
let leftOffInflight = ''
function loadLeftOff() {
  const state = selectedState.value
  if (leftOff.value && leftOffState.value === state) return
  if (leftOffInflight === state) return
  leftOffInflight = state
  if (leftOffState.value !== state) leftOff.value = null
  leftOffLoading.value = true
  leftOffError.value = ''
  void getLeftOffBoard(state === 'ALL' ? null : state).then(rows => {
    if (leftOffInflight !== state) return
    if (!rows) leftOffError.value = 'The filed-count query failed.'
    else {
      leftOff.value = rows
      leftOffState.value = state
    }
  }).catch((err: unknown) => {
    if (leftOffInflight !== state) return
    leftOffError.value = err instanceof Error ? err.message : String(err)
  }).finally(() => {
    if (leftOffInflight === state) {
      leftOffInflight = ''
      leftOffLoading.value = false
    }
  })
}
const entries = (id: string) => {
  if (id === 'file_points') return filePointsBoard.value || []
  if (id === 'left_off') return leftOff.value || []
  if (id === 'clean_run') return streakBoards.value?.clean || []
  if (id === 'viol_run') return streakBoards.value?.violation || []
  if (id === 'vclear_run') return streakBoards.value?.vehicleClear || []
  if (id === 'dclear_run') return streakBoards.value?.driverClear || []
  return scoped.value[id] || []
}
const METER_CATS = new Set(['phones', 'emails', 'cities', 'states'])
const meterCategory = (id: string) => METER_CATS.has(id)
function meterWidth(id: string, value: number | string) {
  const top = Number(entries(id)[0]?.value) || 1
  const n = Number(value) || 0
  return Math.max(3, Math.min(100, (n / top) * 100))
}
const STATE_COLORS = ['#008938', '#0e6e8a', '#c4843a', '#be5061', '#3d6f8a', '#6a8f4e', '#8aa0ab']
const stateRing = computed(() => {
  const rows = entries('states')
  const top = rows.slice(0, 6)
  const rest = rows.slice(6).reduce((sum, row) => sum + (Number(row.value) || 0), 0)
  return donutSlices([
    ...top.map((row, index) => ({ label: row.name, value: Number(row.value) || 0, color: STATE_COLORS[index] })),
    { label: 'Rest of this list', value: rest, color: STATE_COLORS[6] }
  ])
})
const LEVEL_NOTES: Record<string, string> = {
  '1': 'North American Standard. The officer checks the driver (license, medical card, hours) and the vehicle.',
  '2': 'Walk-around. Driver credentials plus a vehicle check that does not go under the truck.',
  '3': 'Driver only. License, medical certificate, and hours. The vehicle is not inspected.',
  '4': 'One-time special study. A focused look at one component, not a full inspection.',
  '5': 'Vehicle only. No driver present, so there is no driver out-of-service result.',
  '6': 'Enhanced inspection for radioactive hazardous materials. Small count, longer time on the scale.'
}
const number = (value: number | string | undefined | null) => typeof value === 'number' ? value.toLocaleString() : (value ?? '0')
const { showInactiveFilings } = useDeskSettings()
function inactiveNote(item: { inactiveCount?: number }) {
  if (!showInactiveFilings.value || item.inactiveCount == null) return ''
  return `${number(item.inactiveCount)} inactive`
}
const pct = (num: number, den: number) => den > 0 ? ((num / den) * 100).toFixed(1) : '0.0'

interface Slice { label: string; value: number; color: string; dash: string; offset: number }
function donutSlices(parts: { label: string; value: number; color: string }[]): Slice[] {
  const clean = parts.map(p => ({ ...p, value: Math.max(0, p.value || 0) }))
  const total = clean.reduce((sum, p) => sum + p.value, 0)
  const circ = 2 * Math.PI * 15.5
  let cursor = 0
  return clean.filter(p => p.value > 0).map(p => {
    const len = total > 0 ? (p.value / total) * circ : 0
    const slice = { ...p, dash: `${len} ${circ - len}`, offset: -cursor }
    cursor += len
    return slice
  })
}
const oosSlices = computed(() => {
  const s = obsSummary.value
  if (!s) return []
  return donutSlices([
    { label: 'Any OOS', value: s.with_oos, color: '#be5061' },
    { label: 'No OOS', value: Math.max(0, s.total - s.with_oos), color: '#d5e4ea' }
  ])
})
const facilitySlices = computed(() => {
  const s = obsSummary.value
  if (!s) return []
  const other = Math.max(0, s.total - s.fixed_scale_count - s.roadside_count)
  return donutSlices([
    { label: 'Fixed scale', value: s.fixed_scale_count, color: '#008938' },
    { label: 'Roadside', value: s.roadside_count, color: '#c4843a' },
    { label: 'Other site', value: other, color: '#8aa0ab' }
  ])
})
const triggerBars = computed(() => {
  const s = obsSummary.value
  if (!s) return []
  const rows = [
    { label: 'Post-crash', value: s.post_accident_count, oos: s.post_accident_oos, color: '#be5061' },
    { label: 'Traffic stop', value: s.traffic_enf_count, oos: s.traffic_enf_oos, color: '#3d6f8a' },
    { label: 'Size & weight', value: s.size_weight_count, oos: s.size_weight_oos, color: '#008938' }
  ]
  const max = Math.max(1, ...rows.map(r => r.value))
  return rows.map(r => ({ ...r, width: (r.value / max) * 100 }))
})
const stamp = computed(() => report.value?.generated_at ? new Date(report.value.generated_at).toLocaleString() : 'Not available')

function monthlyTotals<T extends { month: string; state: string; total: number }>(rows: T[]): T[] {
  const grouped = new Map<string, T>()
  for (const row of rows) {
    if (selectedState.value !== 'ALL' && row.state !== selectedState.value) continue
    const previous = grouped.get(row.month)
    if (!previous) grouped.set(row.month, { ...row })
    else for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'number') (previous as any)[key] = Number((previous as any)[key] || 0) + value
    }
  }
  return [...grouped.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-timeWindow.value)
}
const inspectionRows = computed(() => monthlyTotals<MonthlyInspectionPoint>(report.value?.time_series?.inspections || []))
const crashRows = computed(() => monthlyTotals<MonthlyCrashPoint>(report.value?.time_series?.crashes || []))
const nationalCrashMonths = computed(() => {
  const grouped = new Map<string, MonthlyCrashPoint>()
  for (const row of report.value?.time_series?.crashes || []) {
    const previous = grouped.get(row.month)
    if (!previous) grouped.set(row.month, { ...row, state: 'ALL' })
    else {
      previous.total += row.total
      previous.fatal_crashes += row.fatal_crashes
      previous.injury_crashes += row.injury_crashes
      previous.tow_away += row.tow_away
      previous.fatalities += row.fatalities
      previous.injuries += row.injuries
    }
  }
  return [...grouped.values()].sort((a, b) => a.month.localeCompare(b.month))
})
const inspectionTotal = computed(() => inspectionRows.value.reduce((sum, row) => sum + row.total, 0))
const inspectionWithViolations = computed(() => inspectionRows.value.reduce((sum, row) => sum + row.with_violations, 0))
const inspectionWithOos = computed(() => inspectionRows.value.reduce((sum, row) => sum + row.with_oos, 0))
const crashTotal = computed(() => crashRows.value.reduce((sum, row) => sum + row.total, 0))
const crashFatal = computed(() => crashRows.value.reduce((sum, row) => sum + row.fatal_crashes, 0))
const maxInspection = computed(() => Math.max(1, ...inspectionRows.value.map(row => row.total)))
const maxCrash = computed(() => Math.max(1, ...crashRows.value.map(row => row.total)))

// Scoped Inspection Observatory computeds (never silently substituting ALL when a state is selected)
const obsSummary = computed<InspectionScopeSummary | null>(() => {
  if (!inspObs.value) return null
  return inspObs.value.summary_by_scope[selectedState.value] || null
})

const obsHours = computed<InspectionHourPoint[]>(() => {
  if (!inspObs.value) return []
  const raw = inspObs.value.hourly_by_scope[selectedState.value] || []
  const byHr = new Map(raw.map(r => [r.hour, r]))
  const out: InspectionHourPoint[] = []
  for (let h = 0; h < 24; h++) {
    out.push(byHr.get(h) || { hour: h, total: 0, with_violations: 0, with_oos: 0, avg_duration_min: 0 })
  }
  return out
})

const peakHourPoint = computed(() => {
  const list = obsHours.value.filter(h => h.total > 0)
  if (!list.length) return null
  return [...list].sort((a, b) => b.total - a.total)[0]
})

const quietestHourPoint = computed(() => {
  const list = obsHours.value.filter(h => h.total > 0)
  if (!list.length) return null
  return [...list].sort((a, b) => a.total - b.total)[0]
})

function hourMetricValue(h: InspectionHourPoint): number {
  if (clockMetric.value === 'oos_rate') return h.total > 0 ? Number(((h.with_oos / h.total) * 100).toFixed(1)) : 0
  if (clockMetric.value === 'duration') return h.avg_duration_min
  return h.total
}
const maxHourMetric = computed(() => Math.max(1, ...obsHours.value.map(hourMetricValue)))

const obsDow = computed<InspectionDowPoint[]>(() => {
  if (!inspObs.value) return []
  return inspObs.value.dow_by_scope[selectedState.value] || []
})
const maxDowMetric = computed(() => {
  const vals = obsDow.value.map(d => {
    if (clockMetric.value === 'oos_rate') return d.total > 0 ? (d.with_oos / d.total) * 100 : 0
    if (clockMetric.value === 'duration') return d.avg_duration_min
    return d.total
  })
  return Math.max(1, ...vals)
})

const obsLevels = computed<InspectionLevelPoint[]>(() => {
  if (!inspObs.value) return []
  return inspObs.value.levels_by_scope[selectedState.value] || []
})
const maxLevelTotal = computed(() => Math.max(1, ...obsLevels.value.map(l => l.total)))

const obsLocations = computed<InspectionLocationItem[]>(() => {
  if (!inspObs.value) return []
  const base = inspObs.value.locations_by_scope[selectedState.value] || []
  const q = stationQuery.value.trim().toUpperCase()
  const filtered = base.filter(loc => {
    if (stationFacility.value !== 'ALL' && loc.facility !== stationFacility.value) return false
    if (loc.total < stationMinInsp.value) return false
    if (!q) return true
    return (
      loc.location_desc.toUpperCase().includes(q) ||
      loc.state.toUpperCase().includes(q) ||
      loc.location_code.toUpperCase().includes(q) ||
      (loc.top_carrier_name && loc.top_carrier_name.toUpperCase().includes(q)) ||
      (loc.top_dot && String(loc.top_dot).includes(q)) ||
      (loc.top_mc && String(loc.top_mc).includes(q))
    )
  })
  const dir = stationSortDir.value === 'asc' ? 1 : -1
  return [...filtered].sort((a, b) => {
    switch (stationSortKey.value) {
      case 'state':
        return a.state.localeCompare(b.state) * dir || (b.total - a.total)
      case 'name':
        return a.location_desc.localeCompare(b.location_desc) * dir || (b.total - a.total)
      case 'facility':
        return a.facility.localeCompare(b.facility) * dir || (b.total - a.total)
      case 'median_dur':
        return (a.median_duration_min - b.median_duration_min) * dir || (b.total - a.total)
      case 'oos_rate':
        return ((a.with_oos / Math.max(1, a.total)) - (b.with_oos / Math.max(1, b.total))) * dir || (b.total - a.total)
      case 'top_carrier':
        return ((a.top_carrier_count || 0) - (b.top_carrier_count || 0)) * dir || (b.total - a.total)
      default:
        return (a.total - b.total) * dir
    }
  })
})

const obsOffices = computed<InspectionOfficeItem[]>(() => {
  if (!inspObs.value) return []
  return inspObs.value.offices_by_scope[selectedState.value] || []
})

const obsWeights = computed<InspectionWeightBracket[]>(() => {
  if (!inspObs.value) return []
  return inspObs.value.weights_by_scope[selectedState.value] || []
})
const maxWeightTotal = computed(() => Math.max(1, ...obsWeights.value.map(w => w.total)))

// 7x24 Heatmap helpers
const heatmapRows = computed(() => {
  const days = [
    { dow: 1, day: 'Mon' },
    { dow: 2, day: 'Tue' },
    { dow: 3, day: 'Wed' },
    { dow: 4, day: 'Thu' },
    { dow: 5, day: 'Fri' },
    { dow: 6, day: 'Sat' },
    { dow: 7, day: 'Sun' }
  ]
  const matrix = inspObs.value?.day_hour_matrix || []
  const map = new Map<string, InspectionDayHourCell>()
  for (const c of matrix) map.set(`${c.dow}-${c.hour}`, c)
  return days.map(d => {
    const cells: InspectionDayHourCell[] = []
    for (let h = 0; h < 24; h++) {
      cells.push(map.get(`${d.dow}-${h}`) || { dow: d.dow, day: d.day, hour: h, total: 0, with_oos: 0, avg_duration_min: 0 })
    }
    return { ...d, cells }
  })
})

function cellVal(c: InspectionDayHourCell): number {
  if (heatmapMetric.value === 'oos_rate') return c.total > 0 ? Number(((c.with_oos / c.total) * 100).toFixed(1)) : 0
  if (heatmapMetric.value === 'duration') return c.avg_duration_min
  return c.total
}

const heatmapBounds = computed(() => {
  const cells = inspObs.value?.day_hour_matrix || []
  if (!cells.length) return { min: 0, max: 1 }
  const vals = cells.filter(c => c.total >= 50).map(cellVal)
  return {
    min: Math.min(...vals, 0),
    max: Math.max(...vals, 1)
  }
})

function cellStyle(c: InspectionDayHourCell) {
  if (c.total === 0) return { backgroundColor: '#f1f5f9', color: '#64748b' }
  const v = cellVal(c)
  const { min, max } = heatmapBounds.value
  const ratio = Math.max(0, Math.min(1, (v - min) / Math.max(0.001, max - min)))
  if (heatmapMetric.value === 'oos_rate') {
    const alpha = (0.12 + ratio * 0.78).toFixed(2)
    return {
      backgroundColor: `rgba(180, 83, 9, ${alpha})`,
      color: ratio > 0.58 ? '#ffffff' : '#1e293b'
    }
  }
  if (heatmapMetric.value === 'duration') {
    const alpha = (0.12 + ratio * 0.78).toFixed(2)
    return {
      backgroundColor: `rgba(30, 64, 175, ${alpha})`,
      color: ratio > 0.58 ? '#ffffff' : '#1e293b'
    }
  }
  const alpha = (0.10 + ratio * 0.82).toFixed(2)
  return {
    backgroundColor: `rgba(8, 117, 104, ${alpha})`,
    color: ratio > 0.55 ? '#ffffff' : '#172b3a'
  }
}

function formatHourLabel(h: number): string {
  return `${String(h).padStart(2, '0')}:00`
}

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    const [idx, obs] = await Promise.all([
      loadCompiledStatsIndex(true),
      loadInspectionAnalytics(true)
    ])
    report.value = idx
    inspObs.value = obs
    selectedEntries.value = await loadStatsScope(selectedState.value, true)
  } catch (err: any) { error.value = err.message || String(err) }
  finally { loading.value = false }
}
function selectState(value: string) {
  selectedState.value = value
  showStateMenu.value = false
  void loadSelectedScope(value)
  if (primaryTab.value === 'leaderboards') loadLeftOff()
}
async function loadSelectedScope(scope: string) {
  if (!report.value || !report.value.scopes[scope]) return
  const request = ++scopeRequest
  loading.value = true
  error.value = ''
  selectedEntries.value = {}
  try {
    const rows = await loadStatsScope(scope)
    if (request === scopeRequest) selectedEntries.value = rows
  } catch (err: any) { if (request === scopeRequest) error.value = err.message || String(err) }
  finally { if (request === scopeRequest) loading.value = false }
}
async function open(category: string) {
  previousFocus = document.activeElement as HTMLElement
  activeCategory.value = category
  await nextTick()
  modal.value?.showModal()
}
function close() { modal.value?.close() }
function onClose() { activeCategory.value = ''; previousFocus?.focus() }
const SEARCH_LIST: Record<string, string> = {
  fleets: 'largest_fleets',
  drivers: 'largest_drivers',
  trucks: 'largest_trucks',
  cdl: 'largest_cdl',
  inspections: 'most_inspections',
  violations: 'most_violations',
  crashes: 'most_crashes',
  hazmat: 'most_hazmat',
  addresses: 'shared_registered_address_values',
  phones: 'shared_contact_phone_values',
  emails: 'shared_contact_email_values',
  clean_run: 'largest_clean_run',
  viol_run: 'longest_viol_run',
}
const searchListTo = computed(() => {
  const category = activeCategory.value
  if (!category) return null
  const published = SEARCH_LIST[category]
  if (selectedState.value === 'ALL' && published) return { path: '/', hash: `#${published}` }
  const dots = entries(category)
    .map(row => row.dot)
    .filter((dot): dot is number => typeof dot === 'number' && Number.isSafeInteger(dot) && dot > 0)
    .slice(0, 100)
  if (!dots.length) return null
  return { path: '/', query: { dots: dots.join(',') } }
})
function itemUrl(item: StatLeaderItem, category: string) {
  if (item.dot) return siteUrl(`?dot=${item.dot}`)
  const group = ({ phones: 'phone', emails: 'email', addresses: 'address' } as Record<string, string>)[category]
  return group && item.key ? siteUrl(`?group=${group}&key=${encodeURIComponent(item.key)}`) : null
}
function itemMc(item: StatLeaderItem): number | null {
  if (!item.dot || !inspObs.value?.dot_mc_map) return null
  return inspObs.value.dot_mc_map[String(item.dot)] ?? null
}
function itemLocationText(item: StatLeaderItem): string {
  if (!item.subtext) return ''
  const parts = item.subtext.split(' · ')
  return parts.length > 1 ? parts.slice(1).join(' · ') : (item.dot ? '' : item.subtext)
}
function itemKind(item: StatLeaderItem, category: string): 'company' | 'phone' | 'email' | 'address' | 'state' {
  if (category === 'phones') return 'phone'
  if (category === 'emails') return 'email'
  if (category === 'addresses') return 'address'
  if (category === 'states') return 'state'
  return 'company'
}
function selectPerspective(tab: 'charts' | 'observatory' | 'tractors' | 'leaderboards' | 'changes') {
  primaryTab.value = tab
  if (tab === 'leaderboards') {
    void loadStreakBoards()
    void loadFilePointsBoard()
    loadLeftOff()
  }
  const query: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(route.query)) {
    if (typeof value === 'string' || Array.isArray(value)) query[name] = value
  }
  if (tab === 'changes' || tab === 'charts') query.tab = tab
  else delete query.tab
  void router.replace({ query })
}
function openChangedCarrier(dot: number) {
  void navigateTo({ path: '/', query: { dot: String(dot) } })
}
function downloadTable(category: string) {
  const payload = { category, jurisdiction: selectedState.value, generated_at: report.value?.generated_at, methodology: report.value?.methodology, records: entries(category) }
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `transparentdot-${category}-${selectedState.value}.json`; anchor.click(); URL.revokeObjectURL(url)
}
function jumpToCategory() {
  const params = new URLSearchParams(window.location.search)
  const category = params.get('category')
  if (params.get('state') && report.value?.scopes[params.get('state')!]) selectedState.value = params.get('state')!
  if (category && INSIGHT_CATEGORIES.some(c => c.id === category)) void open(category)
}
const workspaceEl = ref<HTMLElement | null>(null)
const masterNavEl = ref<HTMLElement | null>(null)
let stickyRo: ResizeObserver | null = null

function measureStickyOffsets() {
  const root = workspaceEl.value
  if (!root || typeof document === 'undefined') return
  const road = document.querySelector('.tdot-road--top') as HTMLElement | null
  const roadH = road ? Math.ceil(road.getBoundingClientRect().height) : 52
  root.style.setProperty('--stats-nav-top', `${roadH}px`)
  const navH = masterNavEl.value ? Math.ceil(masterNavEl.value.getBoundingClientRect().height) : 56
  root.style.setProperty('--stats-nav-stack', `${roadH + navH + 8}px`)
}

watch(activeCategory, value => { document.body.style.overflow = value ? 'hidden' : '' })
onMounted(async () => {
  const params = new URLSearchParams(window.location.search)
  const openedTab = params.get('tab')
  if (openedTab === 'changes' || openedTab === 'charts') primaryTab.value = openedTab
  await nextTick()
  measureStickyOffsets()
  stickyRo = new ResizeObserver(() => measureStickyOffsets())
  const road = document.querySelector('.tdot-road--top')
  if (road) stickyRo.observe(road)
  if (masterNavEl.value) stickyRo.observe(masterNavEl.value)
  window.addEventListener('resize', measureStickyOffsets)
  await refresh()
  try {
    const res = await fetch(siteUrl('data/processed/truck_analytics.json'))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    tractorAnalytics.value = await res.json()
  } catch (e) {
    tractorAnalyticsError.value = 'Truck analytics data is unavailable.'
    console.warn('Could not load tractor analytics:', e)
  }
  const state = params.get('state')
  if (state && report.value?.scopes[state]) {
    selectedState.value = state
    selectedEntries.value = await loadStatsScope(state)
  }
  const qParam = params.get('q') || params.get('station')
  if (qParam) {
    stationQuery.value = qParam
    obsTab.value = 'stations'
    primaryTab.value = 'observatory'
    // Also lower minimum threshold to 1 so small stations appear immediately
    stationMinInsp.value = 1
  }
  jumpToCategory()
  void loadTopShippers()
  await nextTick()
  measureStickyOffsets()
})
onUnmounted(() => {
  document.body.style.overflow = ''
  stickyRo?.disconnect()
  stickyRo = null
  window.removeEventListener('resize', measureStickyOffsets)
})
useHead({ title: 'Dataset Insights — TransparentDOT', meta: [{ name: 'description', content: 'Snapshot-based carrier rankings and shared-value counts, compiled with the FMCSA dataset. Explore Top 100 tables by jurisdiction.' }] })
</script>

<template>
  <div ref="workspaceEl" class="insights-workspace">
    <header class="insights-topbar">
      <div class="insights-brand"><BarChart3 :size="17" /> Carrier insights</div>
      <a :href="siteUrl('sources/')" class="insights-subtle-link">Sources &amp; methodology <ArrowUpRight :size="14" /></a>
    </header>
    <main class="insights-main">
      <section class="insights-hero">
        <div class="insights-hero-copy">
          <div class="insights-eyebrow">
            <BarChart3 :size="13" /> Compiled with the dataset · <span class="insights-dot" /> {{ stamp }}
            <InfoTooltip
              title="Snapshot Provenance & Honesty Guardrail"
              text="All statistics are compiled offline from FMCSA MCMIS bulk snapshots. Active, distinct USDOT registrations. Ranks reflect reported volume or exposure, never a safety score."
              meta="Sources: az4n-8mr2 · fx4q-ay7w · aayw-vxb3"
              align="left"
              position="bottom"
              label="Methodology"
            />
          </div>
          <h1>Carrier &amp; Inspection Intelligence</h1>
        </div>
        <div class="insights-controls">
          <div class="insights-picker" @keydown.esc="showStateMenu = false">
            <button class="insights-control" :aria-expanded="showStateMenu" aria-controls="insight-scopes" @click="showStateMenu = !showStateMenu">
              {{ selectedState === 'ALL' ? 'All jurisdictions (National)' : `Jurisdiction: ${selectedState}` }}<ChevronDown :size="14" />
            </button>
            <div v-if="showStateMenu" id="insight-scopes" class="insights-popover">
              <label class="insights-find"><Search :size="13" /><input v-model="stateQuery" placeholder="Filter state / code…" aria-label="Find jurisdiction" /></label>
              <div class="insights-state-grid"><button v-for="scope in filteredScopes" :key="scope" :class="{ selected: selectedState === scope }" @click="selectState(scope)">{{ scope }}</button></div>
            </div>
          </div>
          <button v-if="selectedState !== 'ALL'" class="insights-control" title="Reset to All Jurisdictions" @click="selectState('ALL')">Reset ALL</button>
          <button class="insights-control insights-refresh" aria-label="Reload compiled insights" :disabled="loading" @click="refresh"><RefreshCw :size="15" :class="{ spinning: loading }" /></button>
        </div>
      </section>
      <FleetStepBoard />
      <div v-if="error" class="insights-notice" role="alert">{{ error }} <button @click="refresh">Try again</button></div>
      <div v-else-if="loading && !report" class="insights-notice" role="status">Loading compiled insights…</div>
      <!-- UNIFIED PERSPECTIVE SELECTOR -->
      <nav ref="masterNavEl" class="stats-master-nav" role="tablist" aria-label="Dataset perspectives">
        <button
          role="tab"
          :aria-selected="primaryTab === 'charts'"
          :class="{ selected: primaryTab === 'charts' }"
          aria-label="Charts"
          @click="selectPerspective('charts')"
        >
          <BarChart3 :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Charts</span><span class="tab-short">Charts</span></span>
          <span class="tab-badge">Cockpit</span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'observatory'"
          :class="{ selected: primaryTab === 'observatory' }"
          aria-label="Highway enforcement and weigh stations"
          @click="selectPerspective('observatory')"
        >
          <Scale :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Highway Enforcement &amp; Weigh Stations</span><span class="tab-short">Weigh</span></span>
          <span class="tab-badge">MCMIS fx4q</span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'tractors'"
          :class="{ selected: primaryTab === 'tractors' }"
          aria-label="Class-8 tractors and VIN decoder"
          @click="selectPerspective('tractors')"
        >
          <Truck :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Class-8 Tractors &amp; VIN Decoder</span><span class="tab-short">Trucks</span></span>
          <span class="tab-badge">rbkj 3.96M</span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'leaderboards'"
          :class="{ selected: primaryTab === 'leaderboards' }"
          aria-label="Fleet and carrier leaderboards"
          @click="selectPerspective('leaderboards')"
        >
          <Trophy :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Fleet &amp; Carrier Leaderboards</span><span class="tab-short">Ranks</span></span>
          <span class="tab-badge">Top 100</span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'changes'"
          :class="{ selected: primaryTab === 'changes' }"
          aria-label="Filing changes"
          @click="selectPerspective('changes')"
        >
          <History :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Filing changes</span><span class="tab-short">Changes</span></span>
          <span class="tab-badge">30 days</span>
        </button>
      </nav>

      <div v-show="primaryTab === 'charts'">
        <ChartLabBoard />
      </div>

      <!-- PERSPECTIVE 1: HIGHWAY ENFORCEMENT & WEIGH STATIONS -->
      <div v-show="primaryTab === 'observatory'">
        <MarketWeeks :crashes="nationalCrashMonths" />
        <!-- Compact Monthly Trend Activity Strip -->
        <div v-if="report?.time_series" class="insights-trends">
          <div class="insights-section-head">
            <div class="insights-head-inline">
              <span class="insights-eyebrow-pill"><BarChart3 :size="12" /> Event Activity</span>
              <h2>Monthly Inspections &amp; Crashes</h2>
              <InfoTooltip
                title="Reporting Jurisdiction vs. Home State"
                text="Filtered by the state where the inspection or crash occurred (REPORT_STATE), not the carrier's home registration state. Current month is partial due to state upload lag."
                meta="Distinct INSPECTION_ID & CRASH_ID"
                align="left"
              />
            </div>
            <div class="insights-window"><button v-for="months in [6, 12, 24] as const" :key="months" :class="{ selected: timeWindow === months }" @click="timeWindow = months">{{ months }}M</button></div>
          </div>
          <div class="insights-trend-grid">
            <article class="insights-card"><header><div><p>Distinct inspection IDs</p><h2>Monthly inspection activity</h2></div><ClipboardCheck :size="16" /></header><div class="insights-bars"><div v-for="row in inspectionRows" :key="row.month" class="insights-bar-row" :title="`${row.month}: ${number(row.total)} inspections; ${number(row.with_violations)} with violations; ${number(row.with_oos)} with OOS; ${number(row.unknown_outcome)} unknown outcome`"><span>{{ row.month }}</span><div><i :style="{ width: `${row.total / maxInspection * 100}%` }" /></div><strong>{{ number(row.total) }}</strong></div><p v-if="!inspectionRows.length" class="insights-empty">No inspection time series for this jurisdiction.</p></div></article>
            <article class="insights-card"><header><div><p>Distinct crash IDs</p><h2>Monthly reported crash activity</h2></div><BarChart3 :size="16" /></header><div class="insights-bars"><div v-for="row in crashRows" :key="row.month" class="insights-bar-row" :title="`${row.month}: ${number(row.total)} crashes; ${number(row.fatal_crashes)} fatal crashes; ${number(row.injury_crashes)} injury crashes; ${number(row.tow_away)} tow-away`"><span>{{ row.month }}</span><div><i class="crash-bar" :style="{ width: `${row.total / maxCrash * 100}%` }" /></div><strong>{{ number(row.total) }}</strong></div><p v-if="!crashRows.length" class="insights-empty">No crash time series for this jurisdiction.</p></div></article>
          </div>
        </div>

        <!-- INSPECTION INTELLIGENCE & WEIGH STATION OBSERVATORY (fx4q-ay7w) -->
        <section v-if="inspObs && obsSummary" class="obs-section" aria-labelledby="obs-heading">
          <div class="insights-section-head obs-head">
            <div class="insights-head-inline">
              <span class="insights-eyebrow-pill"><Scale :size="12" /> {{ inspObs.window.source_id }} · {{ inspObs.window.min_date }}→{{ inspObs.window.max_date }}</span>
              <h2 id="obs-heading">Inspection &amp; Weigh Station Observatory</h2>
              <EntityChip :kind="'state'" :value="selectedState === 'ALL' ? 'ALL US' : selectedState" :interactive="selectedState !== 'ALL'" compact @select-state="selectState('ALL')" />
              <InfoTooltip
                title="Official MCMIS Inspection Dataset"
                text="36 months of real inspection records from weigh stations and highway patrol stops nationwide. Personal driver names and truck VINs are excluded by federal privacy law."
                :meta="`${number(inspObs.window.total_records)} total inspections in this snapshot`"
                align="left"
                position="bottom"
                label="Data Rules"
              />
            </div>
          </div>

          <div class="obs-quad">
            <article class="obs-pair">
              <div class="obs-pair-cell">
                <div class="obs-kpi-top">
                  <span class="obs-kpi-label">36M Inspections</span>
                  <InfoTooltip
                    title="All Recorded Inspections"
                    text="Total official inspections conducted across the entire 36-month federal window for this state or national scope."
                    position="bottom"
                    align="right"
                  />
                </div>
                <strong class="obs-kpi-val">{{ number(obsSummary.total) }}</strong>
                <small class="obs-kpi-foot">{{ pct(obsSummary.with_violations, obsSummary.total) }}% with violations ({{ number(obsSummary.with_violations) }})</small>
              </div>
              <div class="obs-pair-cell">
                <div class="obs-kpi-top">
                  <span class="obs-kpi-label">Out-of-service</span>
                  <InfoTooltip
                    title="Out-of-Service Breakdown"
                    text="The ring splits inspections with any out-of-service order from the rest. Vehicle, driver, and hazmat counts are orders. One inspection can carry more than one, so those three numbers are not slices of the ring."
                    position="bottom"
                    align="right"
                  />
                </div>
                <div class="obs-slice-body">
                  <div class="obs-donut-wrap">
                    <svg class="obs-donut" viewBox="0 0 42 42" aria-hidden="true">
                      <circle v-for="slice in oosSlices" :key="slice.label" cx="21" cy="21" r="15.5" fill="none" :stroke="slice.color" stroke-width="6" :stroke-dasharray="slice.dash" :stroke-dashoffset="slice.offset" transform="rotate(-90 21 21)" />
                    </svg>
                    <strong>{{ pct(obsSummary.with_oos, obsSummary.total) }}%</strong>
                  </div>
                  <ul class="obs-slice-legend">
                    <li><i style="background:#be5061" /> Any OOS <b>{{ number(obsSummary.with_oos) }}</b></li>
                    <li><i style="background:#d5e4ea" /> No OOS <b>{{ number(Math.max(0, obsSummary.total - obsSummary.with_oos)) }}</b></li>
                    <li class="obs-slice-note">Vehicle {{ number(obsSummary.vehicle_oos) }} · Driver {{ number(obsSummary.driver_oos) }} · Hazmat {{ number(obsSummary.hazmat_oos) }}</li>
                  </ul>
                </div>
              </div>
            </article>

            <article class="obs-pair">
              <div class="obs-pair-cell">
                <div class="obs-kpi-top">
                  <span class="obs-kpi-label">Scale Stopwatch</span>
                  <InfoTooltip
                    title="Time Spent on the Scale"
                    text="Median duration commercial drivers spend during inspections from initial check-in to final paperwork sign-off."
                    position="bottom"
                    align="right"
                  />
                </div>
                <strong class="obs-kpi-val">{{ obsSummary.median_duration_min }}m <span class="obs-kpi-subval">median</span></strong>
                <small class="obs-kpi-foot">Average: {{ obsSummary.avg_duration_min }}m · {{ number(obsSummary.valid_duration_count) }} timed</small>
              </div>
              <div class="obs-pair-cell">
                <div class="obs-kpi-top">
                  <span class="obs-kpi-label">Where it happened</span>
                  <InfoTooltip
                    title="Where Inspections Take Place"
                    text="Fixed scale means permanent highway weigh stations and ports of entry. Roadside means mobile highway patrol stops. Other is the remainder of this scope's inspections."
                    position="bottom"
                    align="right"
                  />
                </div>
                <div class="obs-slice-body">
                  <div class="obs-donut-wrap">
                    <svg class="obs-donut" viewBox="0 0 42 42" aria-hidden="true">
                      <circle v-for="slice in facilitySlices" :key="slice.label" cx="21" cy="21" r="15.5" fill="none" :stroke="slice.color" stroke-width="6" :stroke-dasharray="slice.dash" :stroke-dashoffset="slice.offset" transform="rotate(-90 21 21)" />
                    </svg>
                    <strong>{{ pct(obsSummary.fixed_scale_count, obsSummary.total) }}%</strong>
                  </div>
                  <ul class="obs-slice-legend">
                    <li><i style="background:#008938" /> Scale <b>{{ pct(obsSummary.fixed_scale_count, obsSummary.total) }}%</b> <small>{{ pct(obsSummary.fixed_scale_oos, obsSummary.fixed_scale_count) }}% OOS</small></li>
                    <li><i style="background:#c4843a" /> Road <b>{{ pct(obsSummary.roadside_count, obsSummary.total) }}%</b> <small>{{ pct(obsSummary.roadside_oos, obsSummary.roadside_count) }}% OOS</small></li>
                    <li v-if="obsSummary.total - obsSummary.fixed_scale_count - obsSummary.roadside_count > 0"><i style="background:#8aa0ab" /> Other <b>{{ number(obsSummary.total - obsSummary.fixed_scale_count - obsSummary.roadside_count) }}</b></li>
                  </ul>
                </div>
              </div>
            </article>

            <article class="obs-slice">
              <div class="obs-kpi-top">
                <span class="obs-kpi-label">How it started</span>
                <InfoTooltip
                  title="Why Inspections Were Initiated"
                  text="Post-crash, traffic-enforcement, and size-and-weight flags. An inspection can carry more than one flag, so the bars are counts, not shares of a pie."
                  position="bottom"
                  align="right"
                />
              </div>
              <ul class="obs-trigger-list">
                <li v-for="row in triggerBars" :key="row.label">
                  <span>{{ row.label }}</span>
                  <div><i :style="{ width: row.width + '%', background: row.color }" /></div>
                  <strong>{{ number(row.value) }}</strong>
                  <small>{{ pct(row.value, obsSummary.total) }}% · {{ pct(row.oos, row.value) }}% OOS</small>
                </li>
              </ul>
            </article>

            <article class="obs-slice">
              <div class="obs-kpi-top">
                <span class="obs-kpi-label">Searches &amp; lag</span>
                <InfoTooltip
                  title="Drug Interdiction & State Upload Lag"
                  text="Drug searches and arrests recorded on the inspection, alcohol-substance checks, hazmat placard and cargo-tank counts, plus the median days until the state file reaches the federal record."
                  position="bottom"
                  align="right"
                />
              </div>
              <ul class="obs-mini-stats">
                <li><span>Drug searches</span><b>{{ number(obsSummary.drug_search_count) }}</b></li>
                <li>
                  <span>Arrests</span>
                  <b>{{ number(obsSummary.drug_arrests_total) }}</b>
                  <small>{{ pct(obsSummary.drug_arrests_total, obsSummary.drug_search_count) }}% of searches</small>
                </li>
                <li><span>Alcohol checks</span><b>{{ number(obsSummary.alcohol_sub_count) }}</b></li>
                <li><span>Hazmat placard</span><b>{{ number(obsSummary.hazmat_placard_count) }}</b></li>
                <li><span>Cargo tank</span><b>{{ number(obsSummary.cargo_tank_count) }}</b></li>
                <li><span>Upload lag</span><b>{{ obsSummary.median_upload_lag_days }}d</b><small>median</small></li>
              </ul>
            </article>
          </div>

        <div class="obs-board">
        <!-- Stations span two columns; clock, days, levels, heatmap, offices, shippers sit beside them. -->
        <div class="obs-panel obs-span-2 obs-stations">
          <div class="obs-toolbar">
            <label class="obs-search">
              <Search :size="14" />
              <input v-model="stationQuery" type="search" placeholder="Search station, city/code, company name, or USDOT (e.g. Cordelia, Laredo, UPS, Swift, 63585)…" aria-label="Search inspection locations" />
            </label>
            <div class="obs-filter-group" role="group" aria-label="Facility filter">
              <button :class="{ selected: stationFacility === 'ALL' }" @click="stationFacility = 'ALL'">All Sites</button>
              <button :class="{ selected: stationFacility === 'F' }" @click="stationFacility = 'F'">Scales (F)</button>
              <button :class="{ selected: stationFacility === 'R' }" @click="stationFacility = 'R'">Roadside (R)</button>
            </div>
            <InfoTooltip
              title="Weigh Station Explorer Tips"
              text="Shows named commercial vehicle inspection facilities. Click any column header to sort. Click any state pill to filter the entire dashboard to that state."
              align="right"
              position="bottom"
              label="Explorer Help"
            />
          </div>

          <div class="obs-table-wrap obs-scroll-gate">
            <table class="obs-table">
              <thead>
                <tr>
                  <th class="col-rank">#</th>
                  <th class="col-state obs-th-sortable" @click="toggleStationSort('state')">
                    <span class="obs-th-content">State <span class="obs-sort-arrow">{{ sortArrow('state') }}</span></span>
                  </th>
                  <th class="col-station obs-th-sortable" @click="toggleStationSort('name')">
                    <span class="obs-th-content">Weigh Station / Inspection Site <span class="obs-sort-arrow">{{ sortArrow('name') }}</span></span>
                  </th>
                  <th class="col-facility obs-th-sortable" @click="toggleStationSort('facility')">
                    <span class="obs-th-content">Facility <span class="obs-sort-arrow">{{ sortArrow('facility') }}</span></span>
                  </th>
                  <th class="col-vol obs-th-sortable num" @click="toggleStationSort('total')">
                    <span class="obs-th-content num">Volume <span class="obs-sort-arrow">{{ sortArrow('total') }}</span></span>
                  </th>
                  <th class="col-time obs-th-sortable num" @click="toggleStationSort('median_dur')">
                    <span class="obs-th-content num">Time (Med/Avg) <span class="obs-sort-arrow">{{ sortArrow('median_dur') }}</span></span>
                  </th>
                  <th class="col-oos obs-th-sortable num" @click="toggleStationSort('oos_rate')">
                    <span class="obs-th-content num">
                      Violations &amp; OOS Rate
                      <span class="obs-sort-arrow">{{ sortArrow('oos_rate') }}</span>
                    </span>
                  </th>
                  <th class="col-carrier obs-th-sortable" @click="toggleStationSort('top_carrier')">
                    <span class="obs-th-content">
                      Top Inspected Carrier at Site
                      <span class="obs-sort-arrow">{{ sortArrow('top_carrier') }}</span>
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(loc, idx) in obsLocations" :key="`${loc.state}-${loc.location_desc}-${idx}`">
                  <td class="col-rank obs-rank">{{ idx + 1 }}</td>
                  <td class="col-state">
                    <EntityChip kind="state" :value="loc.state" compact @select-state="selectState" />
                  </td>
                  <td class="col-station">
                    <div class="obs-loc-cell">
                      <span class="obs-loc-name">{{ loc.location_desc }}</span>
                      <small v-if="loc.location_code && loc.location_code !== loc.location_desc" class="obs-code-tag">Code #{{ loc.location_code }}</small>
                    </div>
                  </td>
                  <td class="col-facility">
                    <EntityChip kind="facility" :value="loc.facility" compact />
                  </td>
                  <td class="col-vol num"><strong>{{ number(loc.total) }}</strong></td>
                  <td class="col-time num" :title="`Median: ${loc.median_duration_min} min · Mean: ${loc.avg_duration_min} min`">
                    <strong>{{ loc.median_duration_min }}m</strong>
                    <span class="obs-inline-muted">/{{ loc.avg_duration_min }}m</span>
                  </td>
                  <td class="col-oos num">
                    <div class="obs-unified-oos">
                      <div class="obs-rate-val">
                        <strong :class="{ 'high-oos': (loc.with_oos / Math.max(1, loc.total)) >= 0.25 }">{{ pct(loc.with_oos, loc.total) }}% OOS</strong>
                        <div class="obs-mini-bar"><i :style="{ width: `${Math.min(100, (loc.with_oos / Math.max(1, loc.total)) * 200)}%` }" /></div>
                      </div>
                      <div class="obs-sub-stats">
                        <span>{{ pct(loc.with_violations, loc.total) }}% viol</span>
                        <span class="obs-dot-sep">·</span>
                        <span>{{ number(loc.vehicle_oos) }}v / {{ number(loc.driver_oos) }}d</span>
                      </div>
                    </div>
                  </td>
                  <td class="col-carrier">
                    <CarrierIdentity
                      v-if="loc.top_dot"
                      :name="loc.top_carrier_name || `USDOT ${loc.top_dot}`"
                      :dot="loc.top_dot"
                      :mc="loc.top_mc"
                      :extra-count="number(loc.top_carrier_count)"
                      :show-location="false"
                      compact
                    />
                    <span v-else class="obs-inline-muted">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!obsLocations.length" class="insights-empty">No inspection locations match the current filter in this scope.</p>
          </div>
        </div>

        <div class="obs-panel obs-span-3 obs-clock">
          <div class="obs-toolbar">
            <div class="obs-clock-highlights">
              <span v-if="peakHourPoint" class="obs-chip">
                <strong>Peak Start Hour:</strong> {{ formatHourLabel(peakHourPoint.hour) }} ({{ number(peakHourPoint.total) }} inspections · {{ peakHourPoint.avg_duration_min }}m avg)
              </span>
              <span v-if="quietestHourPoint" class="obs-chip">
                <strong>Quietest Hour:</strong> {{ formatHourLabel(quietestHourPoint.hour) }} ({{ number(quietestHourPoint.total) }} inspections)
              </span>
            </div>
            <div class="obs-filter-group" role="group" aria-label="Clock metric selector">
              <button :class="{ selected: clockMetric === 'volume' }" @click="clockMetric = 'volume'">Inspection Volume</button>
              <button :class="{ selected: clockMetric === 'oos_rate' }" @click="clockMetric = 'oos_rate'">Recorded OOS %</button>
              <button :class="{ selected: clockMetric === 'duration' }" @click="clockMetric = 'duration'">Avg Duration (min)</button>
            </div>
          </div>

          <div class="obs-two-col">
            <article class="insights-card">
              <header>
                <div>
                  <p>Reported INSP_START_TIME (00:00–23:00 local)</p>
                  <h2>24-Hour Inspection Clock ({{ selectedState === 'ALL' ? 'National' : selectedState }})</h2>
                </div>
                <Clock :size="18" />
              </header>
              <div class="insights-bars obs-hour-bars obs-scroll-gate">
                <div
                  v-for="h in obsHours"
                  :key="h.hour"
                  class="insights-bar-row obs-hour-row"
                  :title="`${formatHourLabel(h.hour)} — ${number(h.total)} inspections · OOS: ${pct(h.with_oos, h.total)}% (${number(h.with_oos)}) · Violations: ${pct(h.with_violations, h.total)}% · Avg duration: ${h.avg_duration_min} min`"
                >
                  <span>{{ formatHourLabel(h.hour) }}</span>
                  <div>
                    <i
                      :class="{ 'oos-bar': clockMetric === 'oos_rate', 'dur-bar': clockMetric === 'duration' }"
                      :style="{ width: `${(hourMetricValue(h) / maxHourMetric) * 100}%` }"
                    />
                  </div>
                  <strong>
                    <template v-if="clockMetric === 'volume'">{{ number(h.total) }}</template>
                    <template v-else-if="clockMetric === 'oos_rate'">{{ pct(h.with_oos, h.total) }}%</template>
                    <template v-else>{{ h.avg_duration_min }}m</template>
                  </strong>
                </div>
              </div>
            </article>

            <article class="insights-card">
              <header>
                <div>
                  <p>ISO Day of Week (INSP_DATE)</p>
                  <h2>Weekday vs. Weekend Enforcement Rhythm</h2>
                </div>
                <Calendar :size="18" />
              </header>
              <div class="insights-bars">
                <div
                  v-for="d in obsDow"
                  :key="d.dow"
                  class="insights-bar-row obs-dow-row"
                  :title="`${d.day}: ${number(d.total)} inspections · OOS ${pct(d.with_oos, d.total)}% · Avg ${d.avg_duration_min} min`"
                >
                  <span>{{ d.day }}</span>
                  <div>
                    <i
                      :class="{ 'oos-bar': clockMetric === 'oos_rate', 'dur-bar': clockMetric === 'duration' }"
                      :style="{
                        width: `${((clockMetric === 'oos_rate' ? (d.total > 0 ? (d.with_oos / d.total) * 100 : 0) : clockMetric === 'duration' ? d.avg_duration_min : d.total) / maxDowMetric) * 100}%`
                      }"
                    />
                  </div>
                  <strong>
                    <template v-if="clockMetric === 'volume'">{{ number(d.total) }}</template>
                    <template v-else-if="clockMetric === 'oos_rate'">{{ pct(d.with_oos, d.total) }}%</template>
                    <template v-else>{{ d.avg_duration_min }}m</template>
                  </strong>
                </div>
              </div>
              <div class="obs-card-Callout">
                <strong>The Midweek Peak &amp; Weekend Drop-off:</strong>
                Tuesday and Wednesday record over 6× the inspection volume of Sunday. Reported OOS percentages also vary by day of week and hour because Level 1/2 scale staffing concentrates during weekday morning shifts.
              </div>
            </article>
          </div>
        </div>

        <div class="obs-panel obs-span-3 obs-heat">
          <div class="obs-toolbar">
            <div class="obs-clock-highlights">
              <span v-if="hoveredCell" class="obs-chip">
                <strong>{{ hoveredCell.day }} {{ formatHourLabel(hoveredCell.hour) }}:</strong>
                {{ number(hoveredCell.total) }} inspections · {{ pct(hoveredCell.with_oos, hoveredCell.total) }}% OOS ({{ number(hoveredCell.with_oos) }}) · Avg {{ hoveredCell.avg_duration_min }} min
              </span>
              <span v-else class="obs-chip">
                Hover or focus any cell in the 7×24 matrix (168 hour-of-week slots across {{ number(inspObs.window.total_records) }} national records) to inspect exact volume, OOS %, and average duration.
              </span>
            </div>
            <div class="obs-filter-group" role="group" aria-label="Heatmap metric selector">
              <button :class="{ selected: heatmapMetric === 'volume' }" @click="heatmapMetric = 'volume'">Color by Volume</button>
              <button :class="{ selected: heatmapMetric === 'oos_rate' }" @click="heatmapMetric = 'oos_rate'">Color by OOS %</button>
              <button :class="{ selected: heatmapMetric === 'duration' }" @click="heatmapMetric = 'duration'">Color by Duration (min)</button>
            </div>
          </div>

          <div class="obs-heatmap-scroll obs-scroll-gate">
            <table class="obs-heatmap-table" aria-label="7 by 24 Day and Hour Inspection Matrix">
              <thead>
                <tr>
                  <th>Day \ Hour</th>
                  <th v-for="h in 24" :key="h - 1">{{ String(h - 1).padStart(2, '0') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in heatmapRows" :key="row.dow">
                  <th scope="row">{{ row.day }}</th>
                  <td
                    v-for="cell in row.cells"
                    :key="`${row.dow}-${cell.hour}`"
                    :style="cellStyle(cell)"
                    tabindex="0"
                    :title="`${row.day} ${formatHourLabel(cell.hour)}: ${number(cell.total)} inspections · OOS ${pct(cell.with_oos, cell.total)}% · Avg ${cell.avg_duration_min}m`"
                    @mouseenter="hoveredCell = cell"
                    @focus="hoveredCell = cell"
                  >
                    <template v-if="heatmapMetric === 'volume'">{{ cell.total >= 1000 ? `${Math.round(cell.total / 1000)}k` : cell.total }}</template>
                    <template v-else-if="heatmapMetric === 'oos_rate'">{{ pct(cell.with_oos, cell.total) }}%</template>
                    <template v-else>{{ Math.round(cell.avg_duration_min) }}m</template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="obs-panel obs-span-3 obs-levels">
          <div class="obs-levels-grid">
            <article v-for="lvl in obsLevels" :key="lvl.level" class="obs-level-card">
              <div class="obs-level-top">
                <div class="obs-level-title">
                  <span class="obs-level-pill">Level {{ lvl.level }}</span>
                  <InfoTooltip
                    :title="`Level ${lvl.level}`"
                    :text="LEVEL_NOTES[String(lvl.level)] || lvl.description"
                    :meta="lvl.description"
                    align="left"
                    position="bottom"
                  />
                </div>
                <div class="obs-level-count-block">
                  <strong class="obs-level-count">{{ number(lvl.total) }}</strong>
                  <small>inspections</small>
                </div>
              </div>
              <h3>{{ lvl.description }}</h3>
              <div class="obs-level-share">
                <div class="obs-level-share-label">
                  <span>Share of inspections</span>
                  <strong>{{ pct(lvl.total, obsSummary.total) }}%</strong>
                </div>
                <div
                  class="obs-level-bar"
                  :title="`${number(lvl.total)} of ${number(obsSummary.total)} inspections in this scope were Level ${lvl.level}`"
                >
                  <i :style="{ width: `${Math.max(1.5, (lvl.total / Math.max(1, obsSummary.total)) * 100)}%` }" />
                </div>
              </div>
              <dl class="obs-level-facts">
                <div>
                  <dt>Median time</dt>
                  <dd>{{ lvl.median_duration_min }}m</dd>
                </div>
                <div>
                  <dt>Average time</dt>
                  <dd>{{ lvl.avg_duration_min }}m</dd>
                </div>
                <div :title="`${number(lvl.with_violations)} inspections recorded at least one violation`">
                  <dt>Violations</dt>
                  <dd>{{ pct(lvl.with_violations, lvl.total) }}%</dd>
                </div>
                <div :title="`${number(lvl.with_oos)} inspections put the vehicle, the driver, or both out of service`">
                  <dt>Out of service</dt>
                  <dd>{{ pct(lvl.with_oos, lvl.total) }}%</dd>
                </div>
                <div :title="`${number(lvl.vehicle_oos)} vehicle out-of-service orders`">
                  <dt>Vehicle OOS</dt>
                  <dd>{{ number(lvl.vehicle_oos) }}</dd>
                </div>
                <div :title="`${number(lvl.driver_oos)} driver out-of-service orders`">
                  <dt>Driver OOS</dt>
                  <dd>{{ number(lvl.driver_oos) }}</dd>
                </div>
              </dl>
            </article>
          </div>
        </div>

        <div class="obs-panel obs-weights">
            <article class="insights-card">
              <header>
                <div>
                  <p>Reported GROSS_COMB_VEH_WT ({{ selectedState === 'ALL' ? 'National' : selectedState }})</p>
                  <h2>Gross Combination Vehicle Weight Brackets</h2>
                </div>
                <Truck :size="18" />
              </header>
              <div class="insights-bars">
                <div
                  v-for="w in obsWeights"
                  :key="w.id"
                  class="insights-bar-row obs-weight-row"
                  :title="`${w.label}: ${number(w.total)} inspections · OOS ${pct(w.with_oos, w.total)}% · Avg ${w.avg_duration_min}m`"
                >
                  <span>{{ w.label }}</span>
                  <div><i :style="{ width: `${(w.total / maxWeightTotal) * 100}%` }" /></div>
                  <strong>{{ number(w.total) }} <small>({{ pct(w.with_oos, w.total) }}% OOS)</small></strong>
                </div>
              </div>
              <div class="obs-card-Callout">
                <strong>Why Officer Names &amp; VINs Are Not Listed Here:</strong>
                {{ inspObs.window.privacy_note }}
              </div>
            </article>
        </div>

        <div class="obs-panel obs-span-2 obs-agencies">
            <article class="insights-card">
              <header>
                <div>
                  <p>FMCSA MCMIS SOURCE_OFFICE ({{ selectedState === 'ALL' ? 'Top 50 National' : selectedState }})</p>
                  <h2>Reporting Enforcement Offices &amp; Upload Lag</h2>
                </div>
                <Building2 :size="18" />
              </header>
              <div class="obs-table-wrap obs-compact-table obs-scroll-gate">
                <table class="obs-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>State</th>
                      <th>Source Office</th>
                      <th>Center</th>
                      <th class="num">Inspections</th>
                      <th class="num">OOS %</th>
                      <th class="num">Avg Time</th>
                      <th class="num">Upload Lag</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(off, idx) in obsOffices" :key="`${off.state}-${off.office}-${idx}`">
                      <td class="obs-rank">{{ idx + 1 }}</td>
                      <td><button class="obs-state-pill" @click="selectState(off.state)">{{ off.state }}</button></td>
                      <td><strong class="font-mono">{{ off.office }}</strong></td>
                      <td>{{ off.service_center || '—' }}</td>
                      <td class="num"><strong>{{ number(off.total) }}</strong></td>
                      <td class="num">{{ pct(off.with_oos, off.total) }}%</td>
                      <td class="num">{{ off.avg_duration_min }}m</td>
                      <td class="num">{{ off.median_upload_lag_days }}d</td>
                    </tr>
                  </tbody>
                </table>
                <p v-if="!obsOffices.length" class="insights-empty">No source office records in this scope.</p>
              </div>
            </article>
        </div>

        <div class="obs-panel obs-shippers">
          <div class="obs-toolbar">
            <label class="obs-search">
              <Search :size="14" />
              <input
                v-model="shipperQuery"
                @input="loadTopShippers"
                type="search"
                placeholder="Search shipper by commercial brand or name (e.g. Amazon, Walmart, Home Depot, Tyson, Cargill, XPO)…"
                aria-label="Search commercial shippers"
              />
            </label>
            <div class="obs-clock-highlights">
              <span class="obs-chip">
                <strong>MCMIS fx4q:</strong> Shipper names recorded on inspection rows in this snapshot. Not a current-customer list.
              </span>
            </div>
            <InfoTooltip
              title="Shipper Network Intelligence"
              text="Shows top commercial shippers and manufacturing plants recorded on physical bills of lading during state highway enforcement stops. Click any shipper to view distinct hauling motor carriers."
              align="right"
              position="bottom"
              label="Shipper Tips"
            />
          </div>

          <div v-if="loadingTopShippers" class="p-12 text-center text-slate-400 font-mono text-xs flex items-center justify-center gap-2">
            <RefreshCw class="w-4 h-4 animate-spin text-emerald-600" />
            Querying shipper observations in DuckDB WASM…
          </div>

          <div v-else class="obs-table-wrap obs-scroll-gate">
            <table class="obs-table">
              <thead>
                <tr>
                  <th class="col-rank">#</th>
                  <th>Commercial Shipper / Waybill Name</th>
                  <th class="num">Recorded observations</th>
                  <th class="num">Unique Hauling Carriers</th>
                  <th class="num">Latest Inspection</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(s, sidx) in topShippersList" :key="s.shipper" class="hover:bg-slate-50/70">
                  <td class="col-rank obs-rank">{{ sidx + 1 }}</td>
                  <td>
                    <div class="flex items-center gap-2">
                      <Building2 class="w-4 h-4 text-indigo-600 shrink-0" />
                      <div>
                        <strong class="text-slate-900 font-semibold">{{ s.shipper }}</strong>
                        <span class="text-[10px] text-slate-400 block font-normal">Documented on federal roadside waybills</span>
                      </div>
                    </div>
                  </td>
                  <td class="num">
                    <span class="inline-flex items-center gap-1 font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200/80 text-[11px]">
                      {{ s.totalLoads.toLocaleString() }} BOL{{ s.totalLoads > 1 ? 's' : '' }}
                    </span>
                  </td>
                  <td class="num">
                    <strong class="text-slate-800 font-mono text-xs">{{ s.uniqueCarriers.toLocaleString() }}</strong>
                    <span class="text-[10px] text-slate-500 font-sans ml-1">carriers</span>
                  </td>
                  <td class="num font-mono text-slate-600 text-xs">
                    {{ s.lastSeen ? String(s.lastSeen).slice(0, 4) + '-' + String(s.lastSeen).slice(4, 6) + '-' + String(s.lastSeen).slice(6, 8) : '—' }}
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!topShippersList.length" class="insights-empty">No shippers match the query.</p>
          </div>
        </div>
        </div>
      </section>
      </div>

      <!-- PERSPECTIVE 2: CLASS-8 TRACTORS & VIN DECODER -->
      <div v-show="primaryTab === 'tractors'">
        <p v-if="tractorAnalyticsError" role="status">{{ tractorAnalyticsError }}</p>
        <TruckAnalytics v-else />
      </div>

      <!-- PERSPECTIVE 3: FLEET & CARRIER LEADERBOARDS -->
      <div v-show="primaryTab === 'leaderboards'">
        <div class="insights-section-head">
        <div class="insights-head-inline">
          <span class="insights-eyebrow-pill"><Trophy :size="12" /> Snapshot Rankings</span>
          <h2>Top Carrier &amp; Registration Leaderboards</h2>
          <InfoTooltip
            title="Snapshot Leaderboards"
            text="Top 100 ordinal rankings per category. Contact details are normalised join keys from az4n-8mr2; fleet counts are as filed in MCS-150."
            meta="Stable order: value DESC, dot ASC"
            align="left"
          />
        </div>
      </div>
      <div class="insights-category-tabs" role="group" aria-label="Leaderboard categories"><button v-for="tab in [{id:'all',label:'All insights'},{id:'scale',label:'Fleet & workforce'},{id:'safety',label:'Inspections & safety'},{id:'shared',label:'Shared details'},{id:'geography',label:'Geography'}]" :key="tab.id" :class="{selected:categoryGroup === tab.id}" :aria-pressed="categoryGroup === tab.id" @click="categoryGroup = tab.id">{{ tab.label }}</button></div>
      <section v-if="report" class="insights-grid">
        <article v-for="category in categories" :key="category.id" class="insights-card" :id="`insight-${category.id}`">
          <header>
            <div>
              <p>{{ category.label }}</p>
              <h2>{{ category.title }}</h2>
            </div>
            <button @click="open(category.id)" :aria-label="`View Top 100: ${category.title}`">Top 100<ArrowUpRight :size="13" /></button>
          </header>
          <div v-if="category.id === 'states' && stateRing.length" class="insights-state-ring">
            <svg class="obs-donut" viewBox="0 0 42 42" aria-hidden="true">
              <circle v-for="slice in stateRing" :key="slice.label" cx="21" cy="21" r="15.5" fill="none" :stroke="slice.color" stroke-width="6" :stroke-dasharray="slice.dash" :stroke-dashoffset="slice.offset" transform="rotate(-90 21 21)" />
            </svg>
            <ul>
              <li v-for="slice in stateRing" :key="slice.label"><i :style="{ background: slice.color }" />{{ slice.label }} <b>{{ number(slice.value) }}</b></li>
            </ul>
          </div>
          <ol v-if="entries(category.id).length && meterCategory(category.id)" class="insights-meters">
            <li v-for="(item, index) in entries(category.id).slice(0, 12)" :key="`${item.dot || item.name}-${index}`">
              <span class="insights-position" :class="{ podium: index < 3 }">{{ String(index + 1).padStart(2, '0') }}</span>
              <a v-if="itemUrl(item, category.id)" class="insights-meter-name" :href="itemUrl(item, category.id)">{{ item.name }}</a>
              <span v-else class="insights-meter-name">{{ item.name }}</span>
              <div class="insights-meter" :title="`${number(item.value)} ${category.label}. Bar length is this row against #1 in the published list.`">
                <i :style="{ width: meterWidth(category.id, item.value) + '%' }" />
              </div>
              <strong class="insights-value">{{ number(item.value) }}<span v-if="inactiveNote(item)" class="obs-inline-muted"> {{ inactiveNote(item) }}</span></strong>
            </li>
          </ol>
          <ol v-else-if="entries(category.id).length" class="insights-list">
            <li v-for="(item, index) in entries(category.id).slice(0, 10)" :key="`${item.dot || item.name}-${index}`">
              <span class="insights-position" :class="{ podium: index < 3 }">{{ String(index + 1).padStart(2, '0') }}</span>
              <div class="insights-identity">
                <!-- Carrier ranking: standardized CarrierIdentity with name, location and USDOT/MC badges -->
                <CarrierIdentity
                  v-if="item.dot"
                  :name="item.name"
                  :dot="item.dot"
                  :mc="itemMc(item)"
                  :state="item.st"
                  :location="itemLocationText(item)"
                  :href="itemUrl(item, category.id)"
                  compact
                />

                <!-- Shared identifier / Geography: Single clean chip -->
                <div v-else class="insights-shared-block">
                  <EntityChip
                    :kind="itemKind(item, category.id)"
                    :value="item.name"
                    :href="itemUrl(item, category.id)"
                    compact
                  />
                  <small v-if="itemLocationText(item)" class="insights-subtext-line">{{ itemLocationText(item) }}</small>
                </div>
              </div>
              <strong class="insights-value">{{ number(item.value) }}<span v-if="inactiveNote(item)" class="obs-inline-muted"> {{ inactiveNote(item) }}</span></strong>
            </li>
          </ol>
          <p v-else-if="category.id === 'left_off' && leftOffLoading" class="insights-empty">Reading filed counts against the VIN index and the safety file…</p>
          <p v-else-if="category.id === 'left_off' && leftOffError" class="insights-empty" role="alert">{{ leftOffError }}</p>
          <p v-else-if="category.id === 'file_points' && filePointsLoading" class="insights-empty">Averaging file points on the safety file…</p>
          <p v-else-if="category.id === 'file_points' && filePointsError" class="insights-empty" role="alert">{{ filePointsError }}</p>
          <p v-else-if="(category.id === 'clean_run' || category.id === 'viol_run' || category.id === 'vclear_run' || category.id === 'dclear_run') && streakLoading" class="insights-empty">Counting runs in the inspection history…</p>
          <p v-else-if="(category.id === 'clean_run' || category.id === 'viol_run' || category.id === 'vclear_run' || category.id === 'dclear_run') && streakError" class="insights-empty" role="alert">{{ streakError }}</p>
          <p v-else class="insights-empty">No eligible records in this snapshot / jurisdiction.</p>
          <footer>Top {{ Math.min(meterCategory(category.id) ? 12 : 10, entries(category.id).length) }} of {{ entries(category.id).length }} published <span>{{ selectedState === 'ALL' ? 'All jurisdictions' : selectedState }}</span></footer>
        </article>
      </section>
      </div>

      <div v-if="primaryTab === 'changes'">
        <CarrierChangesTimeline @navigate-carrier="openChangedCarrier" />
      </div>

      <aside class="insights-notice"><strong>Context matters.</strong> Shared phone, email or address values do not establish common ownership or wrongdoing. Crash and violation counts reflect exposure and reporting, not fault, and they are not a safety rating. Fleet and driver values are as reported to FMCSA, not independently verified; source outliers are retained.</aside>
    </main>
    <dialog ref="modal" class="insights-dialog" @close="onClose" @click="($event.target === modal) && close()">
      <div class="insights-dialog-heading">
        <div>
          <p class="insights-eyebrow"><Trophy :size="13" /> {{ selectedState === 'ALL' ? 'All jurisdictions (National)' : selectedState }} · Snapshot ranking</p>
          <h2>{{ active?.title }}</h2>
        </div>
        <button aria-label="Close Top 100" class="insights-control" @click="close"><X :size="16" /></button>
      </div>
      <div class="insights-dialog-body">
        <table class="obs-table">
          <thead>
            <tr>
              <th>Rank</th>
              <th>Record / Identifiers</th>
              <th v-if="activeCategory !== 'states'">Location</th>
              <th class="num">{{ active?.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in entries(activeCategory)" :key="`${item.dot || item.name}-${index}`">
              <td class="obs-rank">{{ index + 1 }}</td>
              <td>
                <CarrierIdentity
                  v-if="item.dot"
                  :name="item.name"
                  :dot="item.dot"
                  :mc="itemMc(item)"
                  :href="itemUrl(item, activeCategory)"
                  :show-location="false"
                  compact
                />
                <div v-else class="insights-modal-entity">
                  <EntityChip
                    :kind="itemKind(item, activeCategory)"
                    :value="item.name"
                    :href="itemUrl(item, activeCategory)"
                  />
                </div>
              </td>
              <td v-if="activeCategory !== 'states'">
                <div v-if="item.st || itemLocationText(item)" class="flex items-center gap-1.5 flex-wrap">
                  <EntityChip v-if="item.st" kind="state" :value="item.st" compact :interactive="false" />
                  <span v-if="itemLocationText(item)" class="obs-inline-muted">{{ itemLocationText(item) }}</span>
                </div>
                <span v-else class="obs-inline-muted">—</span>
              </td>
              <td class="num"><strong class="insights-value">{{ number(item.value) }}<span v-if="inactiveNote(item)" class="obs-inline-muted"> {{ inactiveNote(item) }}</span></strong></td>
            </tr>
          </tbody>
        </table>
        <p v-if="activeCategory === 'left_off' && leftOffLoading" class="insights-empty">Reading filed counts against the VIN index and the safety file…</p>
        <p v-else-if="activeCategory === 'left_off' && leftOffError" class="insights-empty" role="alert">{{ leftOffError }}</p>
        <p v-else-if="!entries(activeCategory).length" class="insights-empty">No eligible records.</p>
      </div>
      <footer>
        <span>Up to 100 records · {{ stamp }} · Values as reported in this snapshot</span>
        <span class="insights-dialog-actions">
          <NuxtLink v-if="searchListTo" class="insights-control" :to="searchListTo"><Search :size="14" /> Open in full search</NuxtLink>
          <button class="insights-control" @click="downloadTable(activeCategory)"><Download :size="14" /> Download JSON</button>
        </span>
      </footer>
    </dialog>
  </div>
</template>

<style scoped>
.insights-workspace{background:#eef3f6;color:#172b3a;font:14px/1.45 Inter,ui-sans-serif,system-ui,sans-serif}.insights-workspace *{box-sizing:border-box}.insights-workspace a,.insights-workspace a:hover{text-decoration:none;color:inherit}.insights-workspace a:hover{color:#008938}.insights-workspace button{font:inherit;cursor:pointer}.insights-workspace :is(a,button,input):focus-visible{outline:2px solid #008938;outline-offset:3px}.insights-topbar{background:#fff;color:#172b3a;border-bottom:1px solid #dce5eb;display:flex;align-items:center;justify-content:space-between;padding:12px 15px;gap:16px}.insights-brand{display:flex;align-items:center;gap:10px;font-weight:750;font-size:17px;letter-spacing:-.4px}.insights-brand span{font-weight:450;color:#b3d3ce}.insights-subtle-link{display:flex;align-items:center;gap:8px;font-size:12px}.insights-main{max-width:none;margin:0;padding:12px 15px}.insights-hero{display:flex;justify-content:space-between;align-items:flex-end;gap:24px}.insights-eyebrow{display:flex;align-items:center;gap:7px;color:#008938;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:0 0 12px}h1{font-size:26px;line-height:1.2;letter-spacing:-.7px;margin:0 0 8px}h1 span{font-weight:450;color:#526777}.insights-hero p{max-width:650px;margin:0;color:#526777;font-size:14px}.insights-controls{display:flex;gap:8px;flex:none}.insights-control{border:1px solid #cddde1;background:white;border-radius:10px;padding:10px 13px;display:flex;align-items:center;justify-content:center;gap:8px;font-weight:600;min-height:40px;color:#24434d}.insights-control:hover{background:#f8fcfa}.insights-control:disabled{opacity:.5;cursor:wait}.insights-picker{position:relative}.insights-popover{position:absolute;right:0;top:calc(100% + 8px);width:280px;border:1px solid #dce5eb;border-radius:14px;background:white;box-shadow:0 18px 50px #102c3622;z-index:5;padding:12px}.insights-find{display:flex;align-items:center;gap:8px;border:1px solid #dce5eb;border-radius:8px;padding:8px}.insights-find input{border:0;min-width:0;width:100%;font:inherit;outline:none}.insights-state-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:5px;max-height:220px;overflow:auto;margin-top:10px}.insights-state-grid button{border:0;border-radius:6px;background:#f0f5f6;padding:8px 0;color:#24434d}.insights-state-grid .selected{background:#008938;color:white}.insights-meta{display:flex;align-items:center;flex-wrap:wrap;gap:7px;color:#526777;font-size:11px;margin:24px 0 18px}.insights-dot{width:6px;height:6px;border-radius:50%;background:#008938}.insights-section-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin:28px 0 14px}.insights-section-head h2{margin:0;color:#173b44;font-size:21px;letter-spacing:-.5px}.insights-section-head p:not(.insights-eyebrow){color:#526777;margin:5px 0 0;font-size:12px}.insights-window{display:flex;padding:3px;border:1px solid #dce5eb;border-radius:10px;background:white}.insights-window button{border:0;border-radius:7px;padding:6px 10px;color:#526777;background:transparent;font-size:11px;font-weight:700}.insights-window .selected{background:#008938;color:white}.insights-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.insights-kpis>div{background:white;border:1px solid #dce5eb;border-radius:12px;padding:14px;box-shadow:0 2px 8px #17313b05}.insights-kpis span,.insights-kpis small{display:block;color:#617680;font-size:10px}.insights-kpis strong{display:block;font:750 23px ui-monospace,monospace;color:#173b44;margin:5px 0}.insights-trend-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:14px}.insights-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.insights-card{min-width:0;background:white;border:1px solid #dce5eb;border-radius:14px;overflow:hidden;box-shadow:0 3px 12px #17313b05}.insights-card>header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:17px 16px 14px;border-bottom:1px solid #edf2f3}.insights-card header p{text-transform:uppercase;font-size:10px;letter-spacing:.09em;color:#526777;margin:0 0 5px}.insights-card h2{font-size:14px;font-weight:700;letter-spacing:-.2px;line-height:1.3;margin:0}.insights-card header button{display:flex;align-items:center;gap:4px;border:1px solid #cfe3dd;border-radius:7px;background:#edf7f2;color:#06685e;white-space:nowrap;font-size:11px;padding:6px 7px;min-height:32px}.insights-list{list-style:none;margin:0;padding:4px 0}.insights-list li{display:flex;align-items:center;gap:10px;padding:9px 15px;border-bottom:1px solid #f1f5f6}.insights-list li:last-child{border:0}.insights-list li:hover{background:#f5faf8}.insights-position{font:11px ui-monospace,monospace;color:#6c808a;min-width:19px}.insights-position.podium{color:#008938;font-weight:750}.insights-identity{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}.insights-carrier-block{display:flex;flex-direction:column;gap:1px;min-width:0}.insights-carrier-headline{display:flex;align-items:center;min-width:0}.insights-carrier-name{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12.5px;font-weight:700;color:#142d3b;line-height:1.25}.insights-carrier-subline{display:flex;align-items:center;gap:6px;min-width:0;margin-top:2px}.insights-dot-badge-wrap{display:inline-flex;align-items:center;gap:4px;flex-shrink:0}.insights-shared-block{display:flex;flex-direction:column;gap:2px;min-width:0}.insights-value{font:650 12px ui-monospace,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;color:#183d44;text-align:right}.insights-card>footer{display:flex;justify-content:space-between;background:#f8fafb;padding:10px 15px;color:#617680;font-size:10px;border-top:1px solid #edf2f3}.insights-bars{padding:14px 16px}.insights-bar-row{display:grid;grid-template-columns:55px 1fr 56px;gap:9px;align-items:center;margin:10px 0;font-size:10px;color:#526777}.insights-bar-row>div{height:8px;background:#e9f0f1;border-radius:999px;overflow:hidden}.insights-bar-row i{display:block;height:100%;background:#008938;border-radius:inherit}.insights-bar-row i.crash-bar{background:#be5061}.insights-bar-row strong{text-align:right;font:650 10px ui-monospace,monospace;color:#24434d}.insights-category-tabs{display:flex;flex-wrap:wrap;gap:7px;margin:4px 0 16px}.insights-category-tabs button{border:1px solid #dce5eb;border-radius:999px;background:white;padding:7px 11px;color:#526777;font-size:11px;font-weight:650}.insights-category-tabs .selected{background:#102c36;border-color:#102c36;color:white}.insights-notice{border:1px solid #d7e4df;border-radius:10px;padding:15px 18px;color:#4b656b;background:#eaf4ef;font-size:12px;margin:22px 0}.insights-empty{padding:28px 16px;color:#526777;font-size:12px}.insights-dialog{padding:0;border:1px solid #dce5eb;border-radius:16px;width:min(900px,94vw);max-height:88dvh;background:white;color:#172b3a;box-shadow:0 24px 80px #102c3644}.insights-dialog[open]{display:flex;flex-direction:column}.insights-dialog::backdrop{background:#102c3688;backdrop-filter:blur(4px)}.insights-dialog-heading{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:20px 22px;border-bottom:1px solid #dce5eb}.insights-dialog-heading h2{margin:0;font-size:20px;letter-spacing:-.5px}.insights-dialog-heading p{margin-bottom:6px}.insights-dialog-body{overflow:auto;flex:1;min-height:0}.insights-dialog table{border-collapse:collapse;width:100%}.insights-dialog th{position:sticky;top:0;background:#f2f6f7;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#526777;text-align:left}.insights-dialog :is(th,td){padding:12px 20px;border-bottom:1px solid #edf2f3}.insights-dialog td{font-size:12px}.insights-dialog td a{font-weight:650}.insights-dialog td small{display:block;color:#617680;margin-top:4px;font-size:11px}.insights-dialog>footer{padding:10px 18px;color:#526777;background:#f8fafb;font-size:11px;display:flex;justify-content:space-between;align-items:center;gap:12px}.spinning{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(max-width:1100px){.insights-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.insights-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.insights-main{padding:12px 15px}.insights-grid,.insights-trend-grid{grid-template-columns:minmax(0,1fr)}.insights-topbar{padding:16px}.insights-subtle-link{display:none}.insights-hero{flex-direction:column;align-items:stretch}.insights-controls{align-self:flex-start}.insights-dialog :is(th,td){padding:10px}.insights-dialog-heading{padding:16px}.insights-dialog-heading h2{font-size:16px}.insights-dialog td small{max-width:50vw;overflow-wrap:anywhere}.insights-kpis{grid-template-columns:minmax(0,1fr)}.insights-section-head{align-items:flex-start;flex-direction:column}.insights-dialog>footer{align-items:flex-start;flex-direction:column}}
/* High-Density Entity Clusters & Micro Tooltips */
.insights-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.insights-dialog-actions .insights-control { text-decoration: none; white-space: nowrap; }
.insights-hero-copy h1 { font-size: 22px; margin: 0; letter-spacing: -0.5px; }
.insights-head-inline { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.insights-head-inline h2 { margin: 0; font-size: 18px; letter-spacing: -0.4px; }
.insights-eyebrow-pill { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; font-weight: 750; text-transform: uppercase; letter-spacing: 0.05em; background: #e6f3f0; color: #086b5f; padding: 2px 7px; border-radius: 999px; }

/* Master Perspective Tabs Navigator — sticks under RoadBar */
.stats-master-nav {
  position: sticky;
  top: var(--stats-nav-top, 52px);
  z-index: 45;
  display: flex;
  gap: 8px;
  margin: 18px 0 22px;
  width: 100%;
  max-width: 100%;
  background: #ffffff;
  padding: 6px;
  border-radius: 14px;
  border: 1px solid #dce5eb;
  box-shadow: 0 6px 18px rgba(15, 38, 52, 0.08);
  flex-wrap: nowrap;
  overflow: hidden;
}

.tab-copy { min-width: 0; }
.tab-short { display: none; }

.stats-master-nav button {
  flex: 1 1 0;
  min-width: 0;
  border: 0;
  background: transparent;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 13.5px;
  font-weight: 700;
  color: #3b5563;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: all 0.15s ease;
}

.stats-master-nav button:hover {
  background: #f4f8fa;
  color: #008938;
}

.stats-master-nav button.selected {
  background: #008938;
  color: #ffffff;
  box-shadow: 0 3px 12px rgba(8, 117, 104, 0.28);
}

.tab-badge {
  font-size: 10px;
  font-weight: 750;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  background: rgba(0, 0, 0, 0.08);
  padding: 2px 6px;
  border-radius: 999px;
  margin-left: 2px;
}

.stats-master-nav button.selected .tab-badge {
  background: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}

/* Top 4 KPI Cards - Clean Aligned Header */
.insights-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.kpi-card { background: #ffffff; border: 1px solid #dce5eb; border-radius: 12px; padding: 12px 14px; box-shadow: 0 2px 8px rgba(15, 38, 52, 0.03); display: flex; flex-direction: column; gap: 3px; }
.kpi-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kpi-card-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #526b7a; white-space: nowrap; }
.kpi-card-val { display: block; font: 800 22px ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; color: #122a36; margin: 3px 0 1px; letter-spacing: -0.5px; }
.kpi-card-foot { display: block; font-size: 11px; color: #627b8a; line-height: 1.35; }

/* Volume + duration stay numeric. The next four are charts. */
.obs-quad { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 6px 0 8px; }
.obs-pair { display: grid; grid-template-columns: 1fr; gap: 0; background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 8px; min-width: 0; align-items: stretch; }
.obs-pair-cell { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; min-width: 0; }
.obs-pair-cell + .obs-pair-cell { border-top: 1px solid #e4eef2; }
.obs-slice { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 12px; padding: 8px 12px 10px; min-width: 0; }
.obs-slice-body { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
.obs-donut-wrap { position: relative; width: 44px; height: 44px; flex: none; }
.obs-donut { width: 44px; height: 44px; display: block; }
.obs-donut-wrap strong { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font: 750 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: #122936; }
.obs-slice-legend { list-style: none; margin: 0; padding: 0; min-width: 0; font-size: 11.5px; color: #24434d; }
.obs-slice-legend li { display: flex; align-items: baseline; gap: 5px; margin: 2px 0; white-space: nowrap; }
.obs-slice-legend i { width: 8px; height: 8px; border-radius: 2px; flex: none; align-self: center; }
.obs-slice-legend b { font: 700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
.obs-slice-legend small { color: #627b8a; font-size: 10.5px; }
.obs-slice-note { color: #627b8a !important; font-size: 10.5px !important; white-space: normal !important; display: block !important; margin-top: 4px !important; }
.obs-trigger-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.obs-trigger-list li { display: grid; grid-template-columns: 86px 1fr auto; grid-template-rows: auto auto; column-gap: 8px; align-items: center; font-size: 11.5px; }
.obs-trigger-list span { grid-row: 1 / span 2; color: #24434d; }
.obs-trigger-list div { height: 8px; background: #e6eef2; border-radius: 99px; overflow: hidden; }
.obs-trigger-list i { display: block; height: 100%; border-radius: inherit; }
.obs-trigger-list strong { font: 700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: #122936; }
.obs-trigger-list small { grid-column: 2 / span 2; color: #627b8a; font-size: 10.5px; }
.obs-mini-stats { list-style: none; margin: 6px 0 0; padding: 0; }
.obs-mini-stats li { display: flex; align-items: baseline; gap: 6px; justify-content: space-between; padding: 2px 0; border-bottom: 1px solid #e7eef2; font-size: 11.5px; color: #3d5562; }
.obs-mini-stats li:last-child { border-bottom: 0; }
.obs-mini-stats b { margin-left: auto; font: 700 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: #122936; }
.obs-mini-stats small { color: #008938; font-size: 10.5px; font-weight: 650; }
.insights-meters { list-style: none; margin: 0; padding: 6px 0; }
.insights-meters li { display: grid; grid-template-columns: 22px minmax(0, 1.1fr) minmax(48px, 0.9fr) auto; gap: 8px; align-items: center; padding: 5px 14px; }
.insights-meters li:hover { background: #f5faf8; }
.insights-meter-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; font-weight: 650; color: #142d3b; }
.insights-meter { height: 7px; background: #e6eef2; border-radius: 99px; overflow: hidden; }
.insights-meter i { display: block; height: 100%; background: #008938; border-radius: inherit; }
.insights-state-ring { display: flex; gap: 12px; align-items: center; padding: 10px 14px 4px; }
.insights-state-ring ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; min-width: 0; flex: 1; }
.insights-state-ring li { display: flex; align-items: baseline; gap: 5px; font-size: 11px; color: #24434d; min-width: 0; }
.insights-state-ring li i { width: 7px; height: 7px; border-radius: 2px; flex: none; align-self: center; }
.insights-state-ring b { margin-left: auto; font: 700 11px ui-monospace, SFMono-Regular, Menlo, monospace; }
.obs-kpi-card { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 12px; padding: 11px 13px; display: flex; flex-direction: column; gap: 2px; }
.obs-kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.obs-kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #526b7a; white-space: nowrap; }
.obs-kpi-val { display: block; font-size: 16px; font-weight: 850; letter-spacing: -0.4px; color: #122936; font-variant-numeric: tabular-nums; margin: 0; }
.obs-kpi-subval { margin-left: 6px; font-size: 11.5px; font-weight: 650; color: #008938; }
.obs-kpi-foot { display: block; margin: 0; font-size: 11px; color: #58707e; line-height: 1.35; }

/* Table Column Widths - Tight & Zero Wasted Space */
.obs-table th.col-rank, .obs-table td.col-rank { width: 38px; min-width: 38px; max-width: 38px; text-align: center; padding-left: 6px; padding-right: 6px; }
.obs-table th.col-state, .obs-table td.col-state { width: 48px; min-width: 48px; max-width: 48px; text-align: center; padding-left: 4px; padding-right: 4px; }
.obs-table th.col-facility, .obs-table td.col-facility { width: 92px; min-width: 92px; max-width: 92px; padding-left: 6px; padding-right: 6px; }
.obs-table th.col-vol, .obs-table td.col-vol { width: 90px; min-width: 90px; }
.obs-table th.col-time, .obs-table td.col-time { width: 105px; min-width: 105px; }
.obs-table th.col-oos, .obs-table td.col-oos { width: 165px; min-width: 165px; }
.obs-table th.col-station { min-width: 220px; }
.obs-table th.col-carrier { min-width: 270px; }

.obs-loc-cell { display: flex; flex-direction: column; gap: 1px; }
.obs-code-tag { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: #5b7482; font-weight: 600; }
.obs-inline-muted { font-size: 11px; color: #627b8a; }
.obs-mono-muted { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #536c7a; }

/* Carrier Cell in Weigh Station Table: Structured 2-Line Row */
.obs-carrier-card-row { display: flex; flex-direction: column; gap: 3px; max-width: 100%; }
.obs-carrier-meta-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.obs-carrier-num-line { display: flex; align-items: center; gap: 5px; }
.obs-carrier-cnt { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; font-weight: 700; color: #0a6b5f; background: #eef6f5; padding: 1px 5px; border-radius: 4px; border: 1px solid #c9e4de; white-space: nowrap; flex-shrink: 0; }

.insights-entity-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; max-width: 100%; }
.insights-subtext-line { display: block; font-size: 10.5px; color: #627b8a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
.insights-modal-entity { display: flex; flex-direction: column; gap: 4px; }
.insights-chip-pair { display: inline-flex; align-items: center; gap: 4px; }

.obs-section { margin: 28px 0 32px; background: #ffffff; border: 1px solid #d5e2e8; border-radius: 18px; padding: 22px; box-shadow: 0 10px 28px rgba(15, 38, 52, 0.04); }
.obs-head { margin-top: 0 !important; padding-bottom: 16px; border-bottom: 1px solid #e5eef2; align-items: flex-start !important; flex-wrap: wrap; }
.obs-tab-bar { display: flex; flex-wrap: wrap; gap: 6px; background: #eef4f7; padding: 5px; border-radius: 12px; border: 1px solid #dce7ec; }
.obs-tab-bar button { border: 0; background: transparent; color: #365261; font-weight: 650; font-size: 12.5px; padding: 8px 12px; border-radius: 9px; display: inline-flex; align-items: center; gap: 6px; transition: all 0.15s ease; }
.obs-tab-bar button:hover { color: #008938; background: rgba(255, 255, 255, 0.55); }
.obs-tab-bar button.selected { background: #0c5d56; color: #ffffff; box-shadow: 0 2px 8px rgba(12, 93, 86, 0.22); }

.obs-kpi-card { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 13px; padding: 12px 14px; display: flex; flex-direction: column; gap: 3px; }
.obs-kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #526b7a; }
.obs-kpi-card strong { font-size: 20px; font-weight: 800; letter-spacing: -0.5px; color: #122936; }
.obs-kpi-subval { font-size: 12px; font-weight: 600; color: #008938; }
.obs-kpi-card small { font-size: 11.5px; color: #58707e; line-height: 1.35; }

.obs-board { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: start; margin-top: 12px; }
.obs-span-2 { grid-column: span 2; }
.obs-span-3 { grid-column: span 3; }
.obs-clock { order: 1; }
.obs-levels { order: 2; }
.obs-heat { order: 3; }
.obs-levels .obs-levels-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.obs-stations { order: 4; }
.obs-weights { order: 5; }
.obs-agencies { order: 6; }
.obs-shippers { order: 7; }
.obs-stations { min-width: 0; }
.obs-weights { min-width: 0; }
.obs-scroll-gate { overscroll-behavior: auto; }
.obs-stations .obs-table-wrap { max-height: 520px; max-width: 100%; }
.obs-shippers .obs-table-wrap,
.obs-agencies .obs-table-wrap { max-height: 520px; overflow: auto; }
.obs-stations .obs-table { table-layout: fixed; width: 100%; }
.obs-stations .obs-table th,
.obs-stations .obs-table td { padding: 7px 6px; }
.obs-stations .obs-table thead th { white-space: normal; letter-spacing: 0.02em; line-height: 1.25; }
.obs-stations .obs-table th.col-rank,
.obs-stations .obs-table td.col-rank { width: 28px; min-width: 0; max-width: 28px; }
.obs-stations .obs-table th.col-state,
.obs-stations .obs-table td.col-state { width: 44px; min-width: 0; max-width: 52px; }
.obs-stations .obs-table th.col-facility,
.obs-stations .obs-table td.col-facility { width: 56px; min-width: 0; max-width: 64px; }
.obs-stations .obs-table th.col-vol,
.obs-stations .obs-table td.col-vol { width: 68px; min-width: 0; }
.obs-stations .obs-table th.col-time,
.obs-stations .obs-table td.col-time { width: 72px; min-width: 0; }
.obs-stations .obs-table th.col-oos,
.obs-stations .obs-table td.col-oos { width: 108px; min-width: 0; }
.obs-stations .obs-table th.col-station,
.obs-stations .obs-table td.col-station { width: 22%; min-width: 0; }
.obs-stations .obs-table th.col-carrier,
.obs-stations .obs-table td.col-carrier { width: 24%; min-width: 0; }
.obs-stations .obs-loc-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.obs-stations .col-carrier { overflow: hidden; }
.obs-weights .obs-weight-row { grid-template-columns: minmax(0, 1.2fr) minmax(36px, 0.5fr) auto !important; }
.obs-weights .obs-weight-row > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.obs-hour-bars { max-height: 520px; overflow: auto; }
.obs-panel { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
@media (max-width: 1100px) {
  .obs-board { grid-template-columns: 1fr 1fr; }
  .obs-span-3 { grid-column: span 2; }
}
@media (max-width: 720px) {
  .obs-board { grid-template-columns: 1fr; }
  .obs-span-2, .obs-span-3 { grid-column: auto; }
}
.obs-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; background: #f4f8fa; border: 1px solid #e1ecef; border-radius: 12px; padding: 10px 12px; }
.obs-search { display: flex; align-items: center; gap: 8px; background: #ffffff; border: 1px solid #cbdce2; border-radius: 9px; padding: 7px 11px; flex: 1 1 280px; min-width: 240px; }
.obs-search input { border: 0; outline: 0; width: 100%; font: inherit; font-size: 13px; color: #172b3a; background: transparent; }
.obs-filter-group { display: inline-flex; flex-wrap: wrap; gap: 4px; background: #e7eff3; padding: 3px; border-radius: 9px; }
.obs-filter-group button { border: 0; background: transparent; color: #395564; font-size: 12px; font-weight: 650; padding: 6px 10px; border-radius: 7px; }
.obs-filter-group button.selected { background: #ffffff; color: #0b5d56; box-shadow: 0 1px 4px rgba(15, 35, 48, 0.1); }

.obs-table-wrap { max-height: 520px; overflow: auto; border: 1px solid #dce6ec; border-radius: 12px; background: #ffffff; }
.obs-compact-table { max-height: 440px; }
.obs-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.obs-table thead th { position: sticky; top: 0; z-index: 2; background: #f3f7f9; color: #3c5665; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 10px 12px; text-align: left; border-bottom: 1px solid #dce6ec; white-space: nowrap; user-select: none; }
.obs-table thead th.obs-th-sortable { cursor: pointer; transition: background 0.12s ease; }
.obs-table thead th.obs-th-sortable:hover { background: #e6eff3; color: #008938; }
.obs-th-content { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.obs-th-content.num { justify-content: flex-end; width: 100%; }
.obs-sort-arrow { font-size: 10px; color: #008938; opacity: 0.85; margin-left: 2px; }
.obs-table thead th.num, .obs-table tbody td.num { text-align: right; font-variant-numeric: tabular-nums; }
.obs-table tbody tr { border-bottom: 1px solid #edf3f6; transition: background 0.12s ease; }
.obs-table tbody tr:hover { background: #f6fbfa; }
.obs-table tbody td { padding: 9px 12px; vertical-align: middle; color: #1c3342; }
.obs-rank { width: 38px; color: #67808f; font-weight: 700; font-variant-numeric: tabular-nums; }
.obs-state-pill { border: 1px solid #c6dce0; background: #eef7f6; color: #0b645b; font-weight: 700; font-size: 11.5px; padding: 3px 8px; border-radius: 6px; }
.obs-state-pill:hover { background: #0b645b; color: #ffffff; }
.obs-loc-name { font-weight: 700; color: #142a38; }
.obs-loc-sub, .obs-cell-sub { display: block; font-size: 11px; color: #647d8c; }
.obs-facility-badge { display: inline-block; padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
.obs-facility-badge.fixed { background: #e6f4f1; color: #096358; border: 1px solid #bce3db; }
.obs-facility-badge.roadside { background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; }

/* Unified Violations & OOS Cell */
.obs-unified-oos { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 2px; min-width: 90px; }
.obs-rate-val { display: inline-flex; align-items: center; gap: 6px; }
.obs-rate-val strong { font-size: 12.5px; font-weight: 800; color: #1e3a47; }
.obs-rate-val strong.high-oos { color: #b45309; }
.obs-sub-stats { font-size: 10.5px; color: #607987; display: inline-flex; align-items: center; gap: 3px; font-variant-numeric: tabular-nums; }
.obs-dot-sep { opacity: 0.6; }
.obs-rate-cell { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 3px; min-width: 68px; }
.obs-mini-bar { width: 52px; height: 5px; background: #e8eff3; border-radius: 999px; overflow: hidden; }
.obs-mini-bar i { display: block; height: 100%; background: linear-gradient(90deg, #0d9488, #d97706); border-radius: 999px; }
.obs-footnote { font-size: 12px; color: #58707f; padding: 2px 4px; }

.obs-two-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.obs-hour-bars { max-height: 520px; }
.obs-hour-row { grid-template-columns: 52px 1fr 78px !important; }
.obs-dow-row { grid-template-columns: 48px 1fr 84px !important; }
.obs-weight-row { grid-template-columns: 220px 1fr 145px !important; }
.obs-weight-row strong small { font-weight: 500; color: #607887; font-size: 11px; }
.insights-bar-row i.oos-bar { background: linear-gradient(90deg, #d97706, #b45309) !important; }
.insights-bar-row i.dur-bar { background: linear-gradient(90deg, #2563eb, #1d4ed8) !important; }
.obs-clock-highlights { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.obs-chip { background: #ffffff; border: 1px solid #d5e3e8; border-radius: 8px; padding: 6px 10px; font-size: 12.5px; color: #243b4a; }
.obs-card-Callout { margin: 0 16px 16px; padding: 11px 13px; background: #f4f9f8; border: 1px solid #d2e7e3; border-radius: 10px; font-size: 12.5px; color: #2b4755; line-height: 1.45; }

.obs-heatmap-scroll { overflow-x: auto; border: 1px solid #dce6ec; border-radius: 12px; background: #ffffff; }
.obs-heatmap-table { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
.obs-heatmap-table th, .obs-heatmap-table td { border: 1px solid #e7eff3; padding: 7px 4px; text-align: center; min-width: 42px; }
.obs-heatmap-table thead th { background: #f4f8fa; color: #425c6c; font-weight: 700; font-size: 11px; }
.obs-heatmap-table tbody th { background: #f8fbfc; color: #1e3545; font-weight: 700; text-align: left; padding: 7px 10px; min-width: 56px; position: sticky; left: 0; }
.obs-heatmap-table tbody td { cursor: pointer; font-weight: 650; transition: transform 0.08s ease; }
.obs-heatmap-table tbody td:hover, .obs-heatmap-table tbody td:focus { outline: 2px solid #0f172a; z-index: 1; position: relative; }

.obs-levels-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.obs-level-card { border: 1px solid #dae5eb; border-radius: 14px; padding: 12px 12px 10px; background: #fff; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.obs-level-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.obs-level-title { display: flex; align-items: center; gap: 4px; }
.obs-level-pill { display: inline-block; background: #0c5d56; color: #ffffff; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 6px; }
.obs-level-card h3 { margin: 0; font-size: 12.5px; font-weight: 650; color: #3d5564; line-height: 1.35; min-height: 2.7em; }
.obs-level-count-block { text-align: right; }
.obs-level-count-block small { display: block; font-size: 10px; color: #6b8492; font-weight: 600; }
.obs-level-count { font-size: 18px; font-weight: 800; color: #0f2938; font-variant-numeric: tabular-nums; line-height: 1; }
.obs-level-share-label { display: flex; justify-content: space-between; font-size: 11px; color: #5c7482; margin-bottom: 4px; }
.obs-level-share-label strong { color: #14303c; font-variant-numeric: tabular-nums; }
.obs-level-bar { height: 8px; background: #e6eff2; border-radius: 999px; overflow: hidden; }
.obs-level-bar i { display: block; height: 100%; background: #0c7a6b; border-radius: 999px; }
.obs-level-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; margin: 2px 0 0; }
.obs-level-facts div { min-width: 0; }
.obs-level-facts dt { font-size: 10.5px; color: #6a8290; font-weight: 650; }
.obs-level-facts dd { margin: 0; font-size: 13px; font-weight: 750; color: #173040; font-variant-numeric: tabular-nums; }

@media (max-width: 1100px) {
  .obs-quad { grid-template-columns: 1fr 1fr; }
  .obs-levels .obs-levels-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .insights-workspace { width: 100%; max-width: 100%; overflow-x: clip; }
  .insights-main { padding: 8px; }
  .insights-hero { gap: 10px; }
  .stats-master-nav {
    gap: 2px;
    margin: 8px 0 10px;
    padding: 3px;
    border-radius: 10px;
    box-shadow: none;
  }
  .stats-master-nav button {
    flex-direction: column;
    gap: 2px;
    padding: 6px 2px;
    border-radius: 8px;
    font-size: 10px;
    font-weight: 750;
    line-height: 1.05;
    letter-spacing: -0.02em;
  }
  .stats-master-nav .tab-full,
  .stats-master-nav .tab-badge { display: none; }
  .stats-master-nav .tab-short { display: block; white-space: nowrap; }
  .stats-master-nav svg { width: 15px; height: 15px; }
  .obs-section, .obs-heatmap-scroll, .obs-table-wrap { max-width: 100%; min-width: 0; }
}
@media (max-width: 720px) {
  .obs-quad { grid-template-columns: 1fr; }
  .obs-two-col, .obs-levels .obs-levels-grid { grid-template-columns: 1fr; }
  .obs-weight-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto !important; }
}
</style>
