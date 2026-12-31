<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, defineAsyncComponent } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { type SnapshotPresetId } from '~/composables/useSnapshotPresets'
import { boardStepFromCategory, boardStepHref, boardStepShareText, type BoardStep } from '~/composables/useBoardStep'
import { useDeskSettings } from '~/composables/useDeskSettings'
import CarrierIdentity from '~/components/CarrierIdentity.vue'
const CarrierChangesTimeline = defineAsyncComponent(() => import('~/components/CarrierChangesTimeline.vue'))
const TruckAnalytics = defineAsyncComponent(() => import('~/components/TruckAnalytics.vue'))
const MarketWeeks = defineAsyncComponent(() => import('~/components/MarketWeeks.vue'))
const OosOrderBoard = defineAsyncComponent(() => import('~/components/OosOrderBoard.vue'))
const ChartLabBoard = defineAsyncComponent(() => import('~/components/ChartLabBoard.vue'))
const CategoryMonthChart = defineAsyncComponent(() => import('~/components/CategoryMonthChart.vue'))
import PulseBoard from '~/components/stats/PulseBoard.vue'
const StatsBoardModal = defineAsyncComponent(() => import('~/components/StatsBoardModal.vue'))
import {
  getTopShippersLeaderboard,
  getStreakBoards,
  fetchInspectionLevelMonths,
  getMeanFilePointsBoard,
  getCategoryGapBoards,
  getCensusPulse,
  type CategoryGapBoard,
  type CensusPulse,
  type InspectionLevelMonth,
  type StreakBoardRow,
  type TopShipperLeaderboardItem
} from '~/composables/useDuckDB'
import type { DatasetMeta } from '~/composables/useDatasetSync'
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
import { getVehiclePulse, type VehiclePulse } from '~/composables/useVehiclePulse'
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Download,
  History,
  RefreshCw,
  Scale,
  Search,
  Trophy,
  Truck
} from 'lucide-vue-next'

const censusPulse = ref<CensusPulse | null>(null)
const censusPulseLoading = ref(true)
const censusPulseError = ref('')
const vehiclePulse = ref<VehiclePulse | null>(null)
const vehiclePulseLoading = ref(true)
const vehiclePulseError = ref('')
const censusMeta = ref<DatasetMeta | null>(null)
const report = ref<CompiledStatsIndex | null>(null)
const inspObs = ref<InspectionAnalytics | null>(null)
const selectedEntries = ref<Record<string, StatLeaderItem[]>>({})
let scopeRequest = 0
const error = ref('')
const loading = ref(true)
const selectedState = ref('ALL')
const showStateMenu = ref(false)
const stateQuery = ref('')
const timeWindow = ref<6 | 12 | 24>(12)
const activeCategory = ref('')
const primaryTab = ref<'charts' | 'observatory' | 'tractors' | 'leaderboards' | 'recent'>('observatory')
const recentPane = ref<'changes' | 'oos'>('changes')
const levelRows = ref<InspectionLevelMonth[] | null>(null)
const levelLoading = ref(false)
const levelError = ref('')
async function loadLevelMonths() {
  if (levelRows.value || levelLoading.value) return
  levelLoading.value = true
  levelError.value = ''
  const rows = await fetchInspectionLevelMonths()
  levelLoading.value = false
  if (!rows) levelError.value = 'The inspection history could not be grouped by level.'
  else levelRows.value = rows
}
const route = useRoute()
const router = useRouter()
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
const GAP_CATEGORIES = [
  { id: 'gap_unsafe', title: 'Highest Unsafe Driving gap', label: 'points versus the pool', group: 'safety' },
  { id: 'gap_crash', title: 'Highest Crash gap', label: 'points versus the pool', group: 'safety' },
  { id: 'gap_hos', title: 'Highest Hours-of-Service gap', label: 'points versus the pool', group: 'safety' },
  { id: 'gap_maint', title: 'Highest Vehicle Maintenance gap', label: 'points versus the pool', group: 'safety' },
  { id: 'gap_drugs', title: 'Highest Drugs / Alcohol gap', label: 'points versus the pool', group: 'safety' },
  { id: 'gap_hazmat', title: 'Highest Hazmat gap', label: 'points versus the pool', group: 'safety' },
  { id: 'gap_fitness', title: 'Highest Driver Fitness gap', label: 'points versus the pool', group: 'safety' },
] as const
const STREAK_CATEGORIES = [
  { id: 'file_points', title: 'Highest AVG', label: 'AVG', group: 'safety' },
  ...GAP_CATEGORIES,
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
    if (!rows) filePointsError.value = 'The AVG ranking failed.'
    else filePointsBoard.value = rows
  }).catch((err: unknown) => {
    filePointsError.value = err instanceof Error ? err.message : String(err)
    filePointsRequest = null
  }).finally(() => { filePointsLoading.value = false })
  return filePointsRequest
}
const gapBoards = ref<CategoryGapBoard[] | null>(null)
const gapLoading = ref(false)
const gapError = ref('')
let gapRequest: Promise<void> | null = null
function isGap(id: string): boolean {
  return id.startsWith('gap_')
}
function gapBoard(id: string): CategoryGapBoard | undefined {
  return gapBoards.value?.find(board => board.id === id)
}
function loadGapBoards() {
  if (gapBoards.value || gapRequest) return gapRequest
  gapLoading.value = true
  gapError.value = ''
  gapRequest = getCategoryGapBoards().then(boards => {
    if (!boards) gapError.value = 'The category-gap ranking failed.'
    else gapBoards.value = boards
  }).catch((err: unknown) => {
    gapError.value = err instanceof Error ? err.message : String(err)
    gapRequest = null
  }).finally(() => { gapLoading.value = false })
  return gapRequest
}
function signedPoints(value: number | string | undefined | null): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  if (n === 0) return '0.0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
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
const milesWindow = ref<'recent' | 'any'>('recent')
const milesYearLabel = computed(() => {
  const current = new Date().getFullYear()
  return `${current - 1}–${current}`
})
const entries = (id: string) => {
  if (id === 'file_points') return filePointsBoard.value || []
  if (isGap(id)) return gapBoard(id)?.rows || []
  // left_off ships in the compiled scope file (carrier_insights.get_left_off).
  if (id === 'left_off') return scoped.value.left_off || []
  // Both mileage boards ship in the compiled scope file too
  // (carrier_insights.get_reported_miles), so the page never scans
  // carriers_details for them.
  if (id === 'reported_miles') {
    return (milesWindow.value === 'recent' ? scoped.value.reported_miles : scoped.value.reported_miles_any) || []
  }
  if (id === 'clean_run') return streakBoards.value?.clean || []
  if (id === 'viol_run') return streakBoards.value?.violation || []
  if (id === 'vclear_run') return streakBoards.value?.vehicleClear || []
  if (id === 'dclear_run') return streakBoards.value?.driverClear || []
  return scoped.value[id] || []
}
// An empty table is not one thing. A scope-backed board can be absent from a
// generation, still loading, or failed to read, and each must say so instead of
// claiming no records.
function emptyText(id: string): string {
  if (id === 'left_off' || id === 'reported_miles') {
    if (loading.value) return 'Reading this state file…'
    if (error.value) return error.value
    const key = id === 'reported_miles' ? (milesWindow.value === 'recent' ? 'reported_miles' : 'reported_miles_any') : id
    if (!(key in scoped.value)) return 'Not in this generation.'
  }
  return 'No eligible records.'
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
const number = (value: number | string | undefined | null) => typeof value === 'number' ? value.toLocaleString() : (value ?? '0')
const { showInactiveFilings } = useDeskSettings()
function inactiveNote(item: { inactiveCount?: number }) {
  if (!showInactiveFilings.value || item.inactiveCount == null) return ''
  return `${number(item.inactiveCount)} inactive`
}
const pct = (num: number, den: number) => den > 0 ? ((num / den) * 100).toFixed(1) : '0.0'
const grouped = (value: number) => value.toLocaleString('en-US')
function ymdLabel(value: string | null | undefined) {
  const text = String(value || '').trim()
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
  return text
}
async function loadCensusPulse() {
  censusPulseLoading.value = true
  censusPulseError.value = ''
  try {
    const [pulse, metaRes] = await Promise.all([
      getCensusPulse(),
      fetch(siteUrl('data/meta.json'), { cache: 'no-store' }).then(res => res.ok ? res.json() as Promise<DatasetMeta> : null).catch(() => null)
    ])
    censusMeta.value = metaRes
    if (!pulse) {
      censusPulse.value = null
      censusPulseError.value = 'Census coverage could not be read from this snapshot.'
      return
    }
    censusPulse.value = pulse
  } catch (err) {
    censusPulse.value = null
    censusPulseError.value = 'Census coverage could not be read from this snapshot.'
    console.warn('Could not load census coverage:', err)
  } finally {
    censusPulseLoading.value = false
  }
}
async function loadVehiclePulse() {
  vehiclePulseLoading.value = true
  vehiclePulseError.value = ''
  try {
    const pulse = await getVehiclePulse()
    if (!pulse) {
      vehiclePulse.value = null
      vehiclePulseError.value = 'Fleet coverage could not be read from this snapshot.'
      return
    }
    vehiclePulse.value = pulse
  } catch (err) {
    vehiclePulse.value = null
    vehiclePulseError.value = 'Fleet coverage could not be read from this snapshot.'
    console.warn('Could not load fleet coverage:', err)
  } finally {
    vehiclePulseLoading.value = false
  }
}
type CensusPulseRow = { group: string; value: string; label: string; share?: string; title: string; preset?: SnapshotPresetId }
const censusPulseRows = computed<CensusPulseRow[]>(() => {
  const pulse = censusPulse.value
  if (!pulse) return []
  const share = (n: number, d: number) => d > 0 ? `${pct(n, d)}%` : ''
  const rows: CensusPulseRow[] = [
    { group: 'Census', value: grouped(pulse.profile), label: 'Active + pending', title: 'Profile rows with status A or P on this snapshot.', preset: 'profile' },
    { group: 'Census', value: grouped(pulse.status_a), label: 'Active', title: 'Status A profile rows.', preset: 'status_a' },
    { group: 'Census', value: grouped(pulse.status_p), label: 'Pending', title: 'Status P profile rows.', preset: 'status_p' }
  ]
  if (censusMeta.value?.census_status?.I != null) {
    rows.push({ group: 'Census', value: grouped(censusMeta.value.census_status.I), label: 'Inactive, not in search', title: 'Status I from meta.json census_status. Outside the search population.' })
  }
  rows.push(
    { group: '24-month inspections', value: grouped(pulse.insp_none), label: 'No inspection', share: share(pulse.insp_none, pulse.profile), title: 'Active and pending filings with no inspection row in the 731-day safety file. A missing roadside row, not a finding that the filing is idle.', preset: 'insp_none' },
    { group: '24-month inspections', value: grouped(pulse.insp_any), label: 'Any inspection', share: share(pulse.insp_any, pulse.profile), title: 'Active and pending filings with at least one inspection in the 731-day safety file.', preset: 'insp_any' },
    { group: '24-month inspections', value: grouped(pulse.vehicle_0_insp), label: 'Inspected, 0 vehicle', share: share(pulse.vehicle_0_insp, pulse.insp_any), title: 'Had at least one 24-month inspection, but none were vehicle levels 1, 2, 5 or 6. These filings sit inside 0 vehicle-level inspections and outside No inspection.', preset: 'vehicle_0_insp' },
    { group: '24-month inspections', value: grouped(pulse.driver_only), label: 'Driver insp., 0 vehicle', share: share(pulse.driver_only, pulse.vehicle_0_insp), title: 'Inspected, vehicle_insp = 0, and at least one driver inspection at levels 1, 2, 3 or 6. Almost all of these are Level 3, driver only.', preset: 'driver_only' },
    { group: '24-month inspections', value: grouped(pulse.insp_neither), label: 'Other level, 0 vehicle', share: share(pulse.insp_neither, pulse.vehicle_0_insp), title: 'Inspected, but neither driver levels 1/2/3/6 nor vehicle levels 1/2/5/6. insp_total still counts the row.', preset: 'insp_neither' },
    { group: '24-month inspections', value: grouped(pulse.vehicle_0), label: '0 vehicle-level insp.', share: share(pulse.vehicle_0, pulse.profile), title: 'vehicle_insp = 0. This includes every filing with no inspection, plus filings whose inspections were not levels 1, 2, 5 or 6.', preset: 'vehicle_0' },
    { group: '24-month inspections', value: grouped(pulse.vehicle_1_4), label: '1–4 vehicle inspections', share: share(pulse.vehicle_1_4, pulse.profile), title: 'Too few vehicle inspections for the out-of-service place on an opened record.', preset: 'vehicle_1_4' },
    { group: '24-month inspections', value: grouped(pulse.vehicle_5), label: '5+ vehicle inspections', share: share(pulse.vehicle_5, pulse.profile), title: 'Active and pending filings with at least five vehicle inspections.', preset: 'vehicle_5' },
    { group: '24-month inspections', value: grouped(pulse.vehicle_5_safety), label: 'Vehicle OOS rank pool', title: 'Safety-file USDOTs with at least five vehicle inspections. This is the denominator on the opened-record place line.' },
    { group: '24-month inspections', value: grouped(pulse.driver_5), label: '5+ driver inspections', share: share(pulse.driver_5, pulse.profile), title: 'Active and pending filings with at least five driver inspections.', preset: 'driver_5' },
    { group: '24-month inspections', value: grouped(pulse.vehicle_only), label: 'Vehicle insp., 0 driver', share: share(pulse.vehicle_only, pulse.profile), title: 'At least one vehicle inspection and no driver inspection. Level 5 is vehicle only, with no driver present.', preset: 'vehicle_only' },
    { group: 'Fleet and operation', value: grouped(pulse.power_units_1), label: 'One power unit', share: share(pulse.power_units_1, pulse.profile), title: 'Filed MCS-150 power units equal 1.', preset: 'power_units_1' },
    { group: 'Fleet and operation', value: grouped(pulse.power_units_0), label: 'Zero power units', share: share(pulse.power_units_0, pulse.profile), title: 'Filed MCS-150 power units equal 0.', preset: 'power_units_0' },
    { group: 'Fleet and operation', value: grouped(pulse.interstate), label: 'Interstate', share: share(pulse.interstate, pulse.profile), title: 'Census operation A.', preset: 'interstate' },
    { group: 'Fleet and operation', value: grouped(pulse.interstate_insp), label: 'Interstate, inspected', share: share(pulse.interstate_insp, pulse.interstate), title: 'Interstate filings with at least one 24-month inspection.', preset: 'interstate_insp' },
    { group: 'Fleet and operation', value: grouped(pulse.interstate_100_insp), label: 'Interstate 100+ inspected', share: pulse.interstate_100 ? `${grouped(pulse.interstate_100_insp)} / ${grouped(pulse.interstate_100)}` : '', title: 'Interstate filings with 100 or more power units that had a 24-month inspection.', preset: 'interstate_100_insp' },
    { group: 'Fleet and operation', value: grouped(pulse.intrastate_c), label: 'Intrastate non-hazmat', share: share(pulse.intrastate_c, pulse.profile), title: 'Census operation C.', preset: 'intrastate_c' },
    { group: 'Fleet and operation', value: grouped(pulse.intrastate_c_none), label: 'Intrastate C, no inspection', share: share(pulse.intrastate_c_none, pulse.intrastate_c), title: 'Operation C filings with no 24-month inspection.', preset: 'intrastate_c_none' },
    { group: 'Company type', value: grouped(pulse.carship_c), label: 'Carrier, carship C', share: share(pulse.carship_c, pulse.profile), title: 'Active and pending filings whose census carship list includes letter C. A filing can also hold other letters, including B.', preset: 'carship_c' },
    { group: 'Company type', value: grouped(pulse.carship_b_letter), label: 'Broker, carship B', share: share(pulse.carship_b_letter, pulse.profile), title: 'Active and pending filings whose census carship list includes letter B. This is larger than exact carship = B, because C;B and other mixed strings count.', preset: 'carship_b_letter' },
    { group: 'Company type', value: grouped(pulse.carship_c_and_b), label: 'Carrier and broker', share: share(pulse.carship_c_and_b, pulse.carship_b_letter), title: 'Carship list includes both C and B.', preset: 'carship_c_and_b' },
    { group: 'Company type', value: grouped(pulse.carship_b_only), label: 'Broker, no carrier letter', share: share(pulse.carship_b_only, pulse.carship_b_letter), title: 'Carship list includes B and does not include C.', preset: 'carship_b_only' },
    { group: 'Company type', value: grouped(pulse.carship_c_pu_insp), label: 'Carrier, PU ≥ 1, inspected', share: share(pulse.carship_c_pu_insp, pulse.carship_c), title: 'Carship letter C, filed MCS-150 power units at least 1, and at least one 24-month inspection. A blank power-unit count does not count as 1.', preset: 'carship_c_pu_insp' },
    { group: 'Company type', value: grouped(pulse.carship_b_pu), label: 'Broker, filed PU ≥ 1', share: share(pulse.carship_b_pu, pulse.carship_b_letter), title: 'Carship letter B and filed MCS-150 power units at least 1. A blank power-unit count does not count as 1.', preset: 'carship_b_pu' },
    { group: 'Company type', value: grouped(pulse.carship_b_insp), label: 'Broker, inspected', share: share(pulse.carship_b_insp, pulse.carship_b_letter), title: 'Carship letter B and at least one inspection in the 731-day safety file.', preset: 'carship_b_insp' },
    { group: 'Company type', value: grouped(pulse.carship_b_pu_insp), label: 'Broker, PU ≥ 1, inspected', share: share(pulse.carship_b_pu_insp, pulse.carship_b_letter), title: 'Carship letter B, filed MCS-150 power units at least 1, and at least one 24-month inspection.', preset: 'carship_b_pu_insp' },
    { group: 'Company type', value: grouped(pulse.carship_b_truck_insp), label: 'Broker, truck units ≥ 1, inspected', share: share(pulse.carship_b_truck_insp, pulse.carship_b_letter), title: 'Carship letter B, filed MCS-150 truck units at least 1, and at least one 24-month inspection. Truck units are the straight-truck filing, distinct from power units.', preset: 'carship_b_truck_insp' },
    { group: 'Company type', value: grouped(pulse.carship_b_only_pu_insp), label: 'Broker only, PU ≥ 1, inspected', share: share(pulse.carship_b_only_pu_insp, pulse.carship_b_only), title: 'Carship letter B, no letter C, filed power units at least 1, and at least one 24-month inspection.', preset: 'carship_b_only_pu_insp' },
    { group: 'Company type', value: grouped(pulse.carship_b), label: 'Carship exactly B', share: share(pulse.carship_b, pulse.profile), title: 'Census carship is exactly B. Mixed strings such as C;B are outside this count.', preset: 'carship_b' },
    { group: 'Company type', value: grouped(pulse.carship_b_none), label: 'Carship exactly B, no inspection', share: share(pulse.carship_b_none, pulse.carship_b), title: 'Exact carship B filings with no 24-month inspection.', preset: 'carship_b_none' },
    { group: 'Other recorded rows', value: grouped(pulse.unrated), label: 'Unrated', share: share(pulse.unrated, pulse.profile), title: 'No safety rating on the census row. A missing rating is Unrated.', preset: 'unrated' },
    { group: 'Other recorded rows', value: grouped(pulse.crash_any), label: 'Crash in 24 months', share: share(pulse.crash_any, pulse.profile), title: 'Profile filings with crash_total above 0 in the 731-day safety file.', preset: 'crash_any' },
    { group: 'Other recorded rows', value: grouped(pulse.crash_no_insp), label: 'Crash, no inspection', title: 'Crash in the 24-month file and no inspection in that same window.', preset: 'crash_no_insp' },
    { group: 'Other recorded rows', value: grouped(pulse.safety_outside_profile), label: 'Safety rows outside A+P', title: 'safety.parquet USDOTs that are not in the active and pending profile.' }
  )
  if (pulse.history_profile != null) {
    const window = pulse.history_min && pulse.history_max ? ` ${ymdLabel(pulse.history_min)} through ${ymdLabel(pulse.history_max)}` : ''
    rows.push(
      { group: 'Inspection history', value: grouped(pulse.history_profile), label: 'In history file', title: `Profile filings with at least one inspections_history row.${window}`, preset: 'history_profile' },
      { group: 'Inspection history', value: grouped(pulse.history_no_24 || 0), label: 'History, none in 24 mo', title: 'In the history file, but no inspection in the 731-day safety file.', preset: 'history_no_24' },
      { group: 'Inspection history', value: grouped(pulse.no_history_no_24 || 0), label: 'No history row', title: 'No 24-month inspection and no inspections_history row.', preset: 'no_history_no_24' }
    )
  }
  if (pulse.gap_level_3_dots != null) {
    rows.push(
      { group: 'Inspection levels in the gap', value: grouped(pulse.gap_level_3_dots), label: 'Level 3, driver only', share: pulse.driver_only ? share(pulse.gap_level_3_dots, pulse.driver_only) : '', title: 'USDOTs with driver inspections and 0 vehicle inspections that have at least one Level 3 history row in the 731-day safety window.', preset: 'gap_level_3' },
      { group: 'Inspection levels in the gap', value: grouped(pulse.gap_level_3_rows || 0), label: 'Level 3 rows on those', title: 'Level 3 history rows on those driver-only filings, inside the safety-file date window. A filing can have more than one row.' }
    )
  }
  if (pulse.neither_level_4_dots != null) {
    rows.push(
      { group: 'Inspection levels in the gap', value: grouped(pulse.neither_level_4_dots), label: 'Level 4, neither side', title: 'USDOTs with a 24-month inspection, 0 driver inspections and 0 vehicle inspections, and at least one Level 4 special-study row in the safety window.', preset: 'neither_level_4' },
      { group: 'Inspection levels in the gap', value: grouped(pulse.neither_level_9_dots || 0), label: 'Level 9, neither side', title: 'USDOTs with a 24-month inspection, 0 driver inspections and 0 vehicle inspections, and at least one history row with lvl = 9 in the safety window.', preset: 'neither_level_9' }
    )
  }
  if (pulse.vehicle_only_level_5_dots != null) {
    rows.push(
      { group: 'Inspection levels in the gap', value: grouped(pulse.vehicle_only_level_5_dots), label: 'Level 5, vehicle only', share: pulse.vehicle_only ? share(pulse.vehicle_only_level_5_dots, pulse.vehicle_only) : '', title: 'USDOTs with vehicle inspections and 0 driver inspections that have at least one Level 5 history row in the safety window.', preset: 'vehicle_only_level_5' }
    )
  }
  return rows
})
const censusPulseNote = 'A linked count opens search for those active and pending filings. Missing inspection = no roadside row in 731 days. 0 vehicle-level inspections includes those filings, plus inspections that were not levels 1, 2, 5 or 6.'
function ymdShareDate(value: number | null) {
  const text = value == null ? '' : String(value)
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}` : ''
}
const vehiclePulseRows = computed<CensusPulseRow[]>(() => {
  const pulse = vehiclePulse.value
  if (!pulse) return []
  const share = (n: number, d: number) => d > 0 ? `${pct(n, d)}%` : ''
  const rows: CensusPulseRow[] = [
    { group: 'Roadside file', value: grouped(pulse.roadside_rows), label: 'Unit sightings', title: 'Rows in roadside_units.parquet. One row is one stop, not a unique vehicle.' },
    { group: 'Roadside file', value: grouped(pulse.roadside_dots), label: 'USDOTs seen', share: share(pulse.roadside_dots, pulse.profile), title: 'Distinct USDOTs with at least one roadside row.' },
    { group: 'Roadside file', value: grouped(pulse.profile_seen), label: 'A+P filings seen', share: share(pulse.profile_seen, pulse.profile), title: 'Active and pending profile filings with at least one roadside row.', preset: 'profile_seen' },
    { group: 'Roadside file', value: grouped(pulse.profile_unseen), label: 'A+P filings not seen', share: share(pulse.profile_unseen, pulse.profile), title: 'Active and pending filings with no roadside row in this file. Not a finding that the filing is idle.', preset: 'profile_unseen' },
    { group: 'Roadside file', value: grouped(pulse.roadside_outside_profile), label: 'Seen, outside A+P', title: 'Roadside USDOTs that are not in the active and pending profile.' },
    { group: 'VIN strings', value: grouped(pulse.vin1_17), label: 'Unit 1 VIN, 17 chars', share: share(pulse.vin1_17, pulse.roadside_rows), title: 'Unit 1 VIN strings of length 17 after case and space normalization.' },
    { group: 'VIN strings', value: grouped(pulse.vin1_blank), label: 'Unit 1 VIN blank', title: 'Unit 1 VIN missing or blank.' },
    { group: 'VIN strings', value: grouped(pulse.vin1_not_17), label: 'Unit 1 VIN, not 17', title: 'Unit 1 VIN present but not 17 characters.' },
    { group: 'VIN strings', value: grouped(pulse.vin2_17), label: 'Unit 2 VIN, 17 chars', share: share(pulse.vin2_17, pulse.roadside_rows), title: 'vin2 strings of length 17. Usually the second unit on the same stop.' },
    { group: 'Unique VINs', value: grouped(pulse.distinct_vin1_17), label: 'Distinct unit 1 VINs', title: 'Distinct 17-character unit 1 VINs. Includes every recorded type in that column.' },
    { group: 'Unique VINs', value: grouped(pulse.distinct_vin2_17), label: 'Distinct unit 2 VINs', title: 'Distinct 17-character vin2 values.' },
    { group: 'Unique VINs', value: grouped(pulse.distinct_vin_union), label: 'Distinct VINs, both units', title: 'Union of 17-character unit 1 and unit 2 VINs. Includes trailers. Not owned trucks.' }
  ]
  if (pulse.types_present) {
    rows.push(
      { group: 'Unit 1 types', value: grouped(pulse.unit1_tractor_rows || 0), label: 'Truck tractor', share: share(pulse.unit1_tractor_rows || 0, pulse.roadside_rows), title: 'Sightings whose recorded unit_type_desc is TRUCK TRACTOR. Not proof of Class 8 weight.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_straight_rows || 0), label: 'Straight truck', share: share(pulse.unit1_straight_rows || 0, pulse.roadside_rows), title: 'Sightings whose recorded unit_type_desc is STRAIGHT TRUCK.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_school_rows || 0), label: 'School bus', title: 'Sightings whose recorded unit_type_desc is SCHOOL BUS.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_bus_rows || 0), label: 'Bus', title: 'Sightings whose recorded unit_type_desc is BUS.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_coach_rows || 0), label: 'Motor coach', title: 'Sightings whose recorded unit_type_desc is MOTOR COACH.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_van_rows || 0), label: 'Passenger van', title: 'Sightings whose recorded unit_type_desc is PASSENGER VAN.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_limo_rows || 0), label: 'Limousine', title: 'Sightings whose recorded unit_type_desc is LIMOUSINE.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_other_rows || 0), label: 'Other', title: 'Sightings whose recorded unit_type_desc is OTHER.' },
      { group: 'Unit 1 types', value: grouped(pulse.unit1_blank_type_rows || 0), label: 'Type blank', title: 'Unit 1 type missing or blank.' },
      { group: 'Unit 2 types', value: grouped(pulse.unit2_semi_rows || 0), label: 'Semi-trailer', title: 'Sightings whose recorded unit_type_desc2 is SEMI-TRAILER.' },
      { group: 'Unit 2 types', value: grouped(pulse.unit2_chassis_rows || 0), label: 'Intermodal chassis', title: 'Sightings whose recorded unit_type_desc2 is INTERMODAL CHASSIS.' },
      { group: 'Companies seen', value: grouped(pulse.dots_tractor || 0), label: '≥1 tractor', share: share(pulse.dots_tractor || 0, pulse.roadside_dots), title: 'USDOTs with at least one TRUCK TRACTOR on unit 1 or unit 2.' },
      { group: 'Companies seen', value: grouped(pulse.dots_straight || 0), label: '≥1 straight truck', share: share(pulse.dots_straight || 0, pulse.roadside_dots), title: 'USDOTs with at least one STRAIGHT TRUCK on unit 1 or unit 2.' },
      { group: 'Companies seen', value: grouped(pulse.dots_tractor_and_straight || 0), label: 'Tractor and straight', title: 'USDOTs with at least one tractor and at least one straight truck.' },
      { group: 'Companies seen', value: grouped(pulse.dots_passenger || 0), label: '≥1 passenger unit', title: 'USDOTs with a bus, school bus, motor coach, limousine, or passenger van.' },
      { group: 'Companies seen', value: grouped(pulse.dots_school || 0), label: '≥1 school bus', title: 'USDOTs with at least one SCHOOL BUS.' },
      { group: 'Companies seen', value: grouped(pulse.dots_bus || 0), label: '≥1 bus', title: 'USDOTs with at least one BUS.' },
      { group: 'Companies seen', value: grouped(pulse.dots_coach || 0), label: '≥1 motor coach', title: 'USDOTs with at least one MOTOR COACH.' },
      { group: 'Companies seen', value: grouped(pulse.dots_tractor_and_passenger || 0), label: 'Tractor and passenger', title: 'USDOTs with at least one tractor and at least one passenger unit.' },
      { group: 'Companies seen', value: grouped(pulse.dots_trailer || 0), label: '≥1 trailer or chassis', title: 'USDOTs with a recorded type containing TRAILER or INTERMODAL CHASSIS.' },
      { group: 'Unique VINs by type', value: grouped(pulse.distinct_tractor_vin || 0), label: 'Tractor VINs', title: 'Distinct 17-character unit 1 VINs recorded as TRUCK TRACTOR.' },
      { group: 'Unique VINs by type', value: grouped(pulse.distinct_straight_vin || 0), label: 'Straight-truck VINs', title: 'Distinct 17-character unit 1 VINs recorded as STRAIGHT TRUCK.' },
      { group: 'Unique VINs by type', value: grouped(pulse.distinct_passenger_vin || 0), label: 'Passenger VINs', title: 'Distinct 17-character unit 1 VINs recorded as a passenger type.' },
      { group: 'Unique VINs by type', value: grouped(pulse.distinct_trailer_vin || 0), label: 'Trailer or chassis VINs', title: 'Distinct 17-character VINs whose recorded type contains TRAILER or is INTERMODAL CHASSIS, unit 1 or unit 2.' }
    )
  }
  rows.push(
    { group: 'Parser on unit 1', value: grouped(pulse.wmi_hit), label: 'WMI in the card map', share: share(pulse.wmi_hit, pulse.vin1_17), title: '17-character unit 1 VINs whose positions 1–3 are in the browser WMI map.' },
    { group: 'Parser on unit 1', value: grouped(pulse.vds_hit), label: 'VDS in the model map', share: share(pulse.vds_hit, pulse.vin1_17), title: '17-character unit 1 VINs whose positions 4–7 are in the 18-code browser VDS map. An unmapped VDS is Series plus those characters.' },
    { group: 'Parser on unit 1', value: grouped(pulse.year_hit), label: 'Year code mapped', share: share(pulse.year_hit, pulse.vin1_17), title: '17-character unit 1 VINs whose character 10 is in the browser year map. The map has no T or W.' },
    { group: 'Parser on unit 1', value: grouped(pulse.year_t), label: 'Year code T, unmapped', title: 'Character 10 is T. The browser year map does not name that code.' },
    { group: 'Parser on unit 1', value: grouped(pulse.year_w), label: 'Year code W, unmapped', title: 'Character 10 is W. The browser year map does not name that code.' },
    { group: 'Parser on unit 1', value: grouped(pulse.vds_mmmm), label: 'VDS MMMM', title: 'Positions 4–7 are MMMM. A placeholder-looking VDS, not a model name.' },
    { group: 'Parser on unit 1', value: grouped(pulse.recorded_norm_hit), label: 'Make text in the card map', share: share(pulse.recorded_norm_hit, pulse.roadside_rows), title: 'Recorded unit_make text that the browser NORM_MAP rewrites.' },
    { group: 'Parser on unit 1', value: grouped(pulse.recorded_blank), label: 'Make text blank', title: 'unit_make missing or blank.' },
    { group: 'Parser on unit 1', value: grouped(pulse.distinct_recorded_makes), label: 'Distinct make strings', title: 'Distinct nonblank recorded unit_make strings.' },
    { group: 'Parser on unit 1', value: grouped(pulse.wmi_recorded_disagree), label: 'WMI vs make disagree', title: 'Both the WMI map and the recorded-make map named a make, and the two names differ.' },
    { group: 'Filed vs seen', value: grouped(pulse.filed_pu_sum), label: 'Filed power units, 1–9999', title: 'Sum of MCS-150 power_units on A+P filings whose filed count is 1 through 9999. Larger filed counts are left out of this sum.' },
    { group: 'Filed vs seen', value: grouped(pulse.filed_pu_filings), label: 'Filings with 1–9999 PU', title: 'A+P filings with power_units from 1 through 9999.', preset: 'filed_pu_1_9999' },
    { group: 'Filed vs seen', value: grouped(pulse.filed_pu_ge_10000), label: 'Filings with PU ≥ 10,000', title: 'A+P filings whose filed power_units are 10,000 or more. The filed number stays on the census row.', preset: 'filed_pu_ge_10000' },
    { group: 'Filed vs seen', value: grouped(pulse.filed_truck_sum), label: 'Filed straight trucks, 1–9999', title: 'Sum of MCS-150 truck_units on filings whose filed count is 1 through 9999.' },
    { group: 'Filed vs seen', value: grouped(pulse.filed_bus), label: 'Filings with bus units', title: 'A+P filings with bus_units above 0.', preset: 'filed_bus' },
    { group: 'Filed vs seen', value: grouped(pulse.filed_bus_seen), label: 'Bus filings seen roadside', share: pulse.filed_bus ? share(pulse.filed_bus_seen, pulse.filed_bus) : '', title: 'Those bus filings that also have a roadside row. Seen is not a count of owned buses.', preset: 'filed_bus_seen' },
  )
  if (pulse.trailer_dots != null) {
    rows.push(
      { group: 'Trailers seen', value: grouped(pulse.trailer_dots), label: 'USDOTs with a trailer VIN', title: 'trailer_seen.parquet rows. Distinct 17-character trailer or chassis VINs per USDOT.' },
      { group: 'Trailers seen', value: grouped(pulse.trailer_pairs || 0), label: 'DOT–VIN trailer pairs', title: 'Sum of trailer_seen.trailers. A VIN on two USDOTs counts twice. Not ownership.' },
      { group: 'Trailers seen', value: grouped(pulse.trailer_shared_pairs || 0), label: 'Shared trailer pairs', title: 'Sum of trailer_seen.shared. Those pairs whose VIN also appears on another USDOT.' }
    )
  }
  for (const make of pulse.makes) {
    rows.push({ group: 'Recorded makes, unit 1', value: grouped(make.n), label: make.make, share: share(make.n, pulse.roadside_rows), title: 'Sightings grouped from the recorded unit_make text. Not a VIN decode and not unique trucks.' })
  }
  for (const make of pulse.makes2) {
    rows.push({ group: 'Recorded makes, unit 2', value: grouped(make.n), label: make.make, share: share(make.n, pulse.roadside_rows), title: 'Sightings of the recorded unit_make2 text, unchanged. Usually the second unit.' })
  }
  return rows
})
const vehicleWindow = computed(() => {
  const pulse = vehiclePulse.value
  if (!pulse?.ymd_min || !pulse.ymd_max) return ''
  return `${ymdShareDate(pulse.ymd_min)} through ${ymdShareDate(pulse.ymd_max)}`
})
const vehiclePulseMeta = computed(() => vehicleWindow.value ? `${vehicleWindow.value} · sightings, not owned trucks` : '')
const vehiclePulseNote = computed(() => {
  const pulse = vehiclePulse.value
  const typeNote = pulse && !pulse.types_present
    ? ' This generation’s roadside file has no unit type, so tractor, straight truck, bus, and trailer type rows stay off.'
    : ''
  return `Counts are roadside sightings or distinct VIN strings on this snapshot.${typeNote} Parser rows use the card WMI, VDS, year, and make maps.`
})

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
// The two coverage boards sit above every perspective tab, so they start
// clamped to 350px of content. The arrow opens them fully; the clamp only
// shows when the content is taller than 350px.
const PULSE_ZONE_MAX_PX = 350
const pulseOpen = ref(false)
const pulseBodyEl = ref<HTMLElement | null>(null)
const pulseContentHeight = ref(0)
let pulseRo: ResizeObserver | null = null
const pulseOverflow = computed(() => pulseContentHeight.value > PULSE_ZONE_MAX_PX)
onMounted(() => {
  const body = pulseBodyEl.value
  if (!body) return
  const measure = () => { pulseContentHeight.value = body.scrollHeight }
  measure()
  pulseRo = new ResizeObserver(measure)
  pulseRo.observe(body)
})
onUnmounted(() => { pulseRo?.disconnect(); pulseRo = null })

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

/** Relative luminance of an sRGB colour (WCAG 2.x). */
function heatLuma(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/**
 * Text colour for one heatmap cell. The old fixed `ratio > 0.55` switch put
 * white on mid-tone fills, where it measured 2.4:1 against the composited
 * colour. Whichever of white or near-black contrasts harder wins instead, so
 * every fill luminance clears 4.5:1 while the colour scale stays untouched.
 */
function heatText(fill: [number, number, number], alpha: number): string {
  const mix = (c: number) => c * alpha + 255 * (1 - alpha)
  const luma = heatLuma(mix(fill[0]), mix(fill[1]), mix(fill[2]))
  return 1.05 / (luma + 0.05) >= (luma + 0.05) / 0.0517 ? '#ffffff' : '#030608'
}

function cellStyle(c: InspectionDayHourCell) {
  if (c.total === 0) return { backgroundColor: '#f1f5f9', color: '#526777' }
  const v = cellVal(c)
  const { min, max } = heatmapBounds.value
  const ratio = Math.max(0, Math.min(1, (v - min) / Math.max(0.001, max - min)))
  if (heatmapMetric.value === 'oos_rate') {
    const alpha = 0.12 + ratio * 0.78
    return { backgroundColor: `rgba(180, 83, 9, ${alpha.toFixed(2)})`, color: heatText([180, 83, 9], alpha) }
  }
  if (heatmapMetric.value === 'duration') {
    const alpha = 0.12 + ratio * 0.78
    return { backgroundColor: `rgba(30, 64, 175, ${alpha.toFixed(2)})`, color: heatText([30, 64, 175], alpha) }
  }
  const alpha = 0.10 + ratio * 0.82
  return { backgroundColor: `rgba(8, 117, 104, ${alpha.toFixed(2)})`, color: heatText([8, 117, 104], alpha) }
}

function formatHourLabel(h: number): string {
  return `${String(h).padStart(2, '0')}:00`
}

async function refresh(force = false) {
  loading.value = true
  error.value = ''
  void loadCensusPulse()
  void loadVehiclePulse()
  try {
    const [idx, obs] = await Promise.all([
      loadCompiledStatsIndex(force),
      loadInspectionAnalytics(force)
    ])
    report.value = idx
    inspObs.value = obs
    selectedEntries.value = await loadStatsScope(selectedState.value, force)
  } catch (err: any) { error.value = err.message || String(err) }
  finally { loading.value = false }
}
function selectState(value: string) {
  selectedState.value = value
  showStateMenu.value = false
  void loadSelectedScope(value)
  if (primaryTab.value === 'leaderboards') {
  }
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
  if (category === 'file_points') void loadFilePointsBoard()
  if (category.startsWith('gap_')) void loadGapBoards()
  if (category === 'clean_run' || category === 'viol_run' || category === 'vclear_run' || category === 'dclear_run') void loadStreakBoards()
  activeCategory.value = category
}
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
function isStandoutBoard(id: string): boolean {
  return id === 'file_points' || id.startsWith('gap_') || id === 'clean_run' || id === 'viol_run' || id === 'vclear_run' || id === 'dclear_run'
}
function boardTied(item: StatLeaderItem): number {
  const stored = Number(item.tied)
  if (Number.isFinite(stored) && stored >= 1) return stored
  const match = String(item.subtext || '').match(/([\d,]+) share this /)
  if (!match) return 1
  const parsed = Number((match[1] || '').replace(/,/g, ''))
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
}
function tiedStep(item: StatLeaderItem, category: string): BoardStep | null {
  if (!isStandoutBoard(category) || boardTied(item) <= 1) return null
  return boardStepFromCategory(category, Number(item.value))
}
function tiedShareText(item: StatLeaderItem, category: string): string {
  const step = tiedStep(item, category)
  return step ? boardStepShareText(step, boardTied(item)) : ''
}
function itemUrl(item: StatLeaderItem, category: string) {
  const step = tiedStep(item, category)
  if (step) {
    const href = boardStepHref(step)
    return siteUrl(`?${new URLSearchParams(href.query).toString()}`)
  }
  if (item.dot) return siteUrl(`?dot=${item.dot}`)
  const group = ({ phones: 'phone', emails: 'email', addresses: 'address' } as Record<string, string>)[category]
  return group && item.key ? siteUrl(`?group=${group}&key=${encodeURIComponent(item.key)}`) : null
}
function itemLocationText(item: StatLeaderItem): string {
  if (!item.subtext) return ''
  const parts = item.subtext.split(' · ')
  return parts.length > 1 ? parts.slice(1).join(' · ') : (item.dot ? '' : item.subtext)
}
/** City and state from the published location. Extra board notes stay in the title. */
function itemPlace(item: StatLeaderItem): string {
  if (!item.dot) return ''
  const loc = itemLocationText(item).split(' · ')[0]?.trim() || ''
  return loc || String(item.st || '').trim()
}
function itemCity(item: StatLeaderItem): string {
  const place = itemPlace(item)
  const st = String(item.st || '').trim()
  if (!place) return ''
  if (st && place.toUpperCase().endsWith(`, ${st.toUpperCase()}`)) return place.slice(0, place.length - st.length - 2).trim()
  if (st && place.toUpperCase() === st.toUpperCase()) return ''
  return place
}
function itemTitle(item: StatLeaderItem, category = ''): string {
  const share = category ? tiedShareText(item, category) : ''
  if (share) return `${share}. Opens search for every carrier on this step.`
  const bits = [item.name]
  if (item.dot) bits.push(`USDOT ${item.dot}`)
  const place = itemPlace(item)
  if (place) bits.push(place)
  const extra = item.dot ? itemLocationText(item).split(' · ').slice(1).join(' · ').trim() : ''
  if (extra) bits.push(extra)
  return bits.filter(Boolean).join(' · ')
}
function applyOpenedTab(tab: string | null | undefined) {
  if (tab === 'charts') {
    primaryTab.value = 'charts'
    return
  }
  if (tab === 'changes' || tab === 'oos') {
    primaryTab.value = 'recent'
    recentPane.value = tab
    return
  }
  if (tab === 'recent') {
    primaryTab.value = 'recent'
    return
  }
  if (tab === 'tractors' || tab === 'leaderboards' || tab === 'observatory') {
    primaryTab.value = tab
    if (tab === 'leaderboards') {
      void loadStreakBoards()
      void loadFilePointsBoard()
      void loadGapBoards()
    }
  }
}
function selectPerspective(tab: 'charts' | 'observatory' | 'tractors' | 'leaderboards' | 'recent') {
  primaryTab.value = tab
  if (tab === 'leaderboards') {
    void loadStreakBoards()
    void loadFilePointsBoard()
    void loadGapBoards()
  }
  const query: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(route.query)) {
    if (typeof value === 'string' || Array.isArray(value)) query[name] = value
  }
  if (tab === 'recent') query.tab = recentPane.value
  else query.tab = tab
  void router.replace({ query })
}
function selectRecentPane(pane: 'changes' | 'oos') {
  primaryTab.value = 'recent'
  recentPane.value = pane
  const query: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(route.query)) {
    if (typeof value === 'string' || Array.isArray(value)) query[name] = value
  }
  query.tab = pane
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
const pickerEl = ref<HTMLElement | null>(null)
let stickyRo: ResizeObserver | null = null

function onDocPointerDown(event: MouseEvent | PointerEvent) {
  if (!showStateMenu.value) return
  const target = event.target as Node | null
  if (pickerEl.value && target && !pickerEl.value.contains(target)) {
    showStateMenu.value = false
  }
}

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
watch(() => route.query.tab, tab => { applyOpenedTab(typeof tab === 'string' ? tab : null) })
onMounted(async () => {
  const params = new URLSearchParams(window.location.search)
  applyOpenedTab(params.get('tab'))
  await nextTick()
  measureStickyOffsets()
  stickyRo = new ResizeObserver(() => measureStickyOffsets())
  const road = document.querySelector('.tdot-road--top')
  if (road) stickyRo.observe(road)
  if (masterNavEl.value) stickyRo.observe(masterNavEl.value)
  window.addEventListener('resize', measureStickyOffsets)
  document.addEventListener('pointerdown', onDocPointerDown)
  void loadLevelMonths()
  await refresh()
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
  document.removeEventListener('pointerdown', onDocPointerDown)
})
useHead({ title: 'Analytics & Stats — OhMyCarrier', meta: [{ name: 'description', content: 'National and state counts from this FMCSA snapshot: filings, inspections, crashes, and gaps versus the pool.' }] })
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
              title="Snapshot provenance"
              text="All statistics are compiled offline from FMCSA MCMIS bulk snapshots. Active, distinct USDOT registrations. Ranks are reported volume or exposure on this snapshot."
              meta="Sources: az4n-8mr2 · fx4q-ay7w · aayw-vxb3"
              align="left"
              position="bottom"
              label="Methodology"
            />
          </div>
          <h1>Carrier &amp; Inspection Intelligence</h1>
        </div>
        <div class="insights-controls">
          <div ref="pickerEl" class="insights-picker" @keydown.esc="showStateMenu = false">
            <button class="insights-control" :aria-expanded="showStateMenu" aria-controls="insight-scopes" @click="showStateMenu = !showStateMenu">
              {{ selectedState === 'ALL' ? 'All jurisdictions (National)' : `Jurisdiction: ${selectedState}` }}<ChevronDown :size="14" />
            </button>
            <div v-if="showStateMenu" id="insight-scopes" class="insights-popover">
              <label class="insights-find"><Search :size="13" /><input v-model="stateQuery" placeholder="Filter state / code…" aria-label="Find jurisdiction" /></label>
              <div class="insights-state-grid"><button v-for="scope in filteredScopes" :key="scope" :class="{ selected: selectedState === scope }" @click="selectState(scope)">{{ scope }}</button></div>
            </div>
          </div>
          <button v-if="selectedState !== 'ALL'" class="insights-control" title="Reset to All Jurisdictions" @click="selectState('ALL')">Reset ALL</button>
          <button class="insights-control insights-refresh" aria-label="Reload compiled insights" :disabled="loading" @click="refresh(true)"><RefreshCw :size="15" :class="{ spinning: loading }" /></button>
        </div>
      </section>
      <section class="pulse-zone" :class="{ 'is-open': pulseOpen }">
        <div id="pulse-zone-body" ref="pulseBodyEl" class="pulse-zone-body">
          <PulseBoard
            title="This snapshot"
            title-id="census-pulse-title"
            :meta="censusMeta?.dataset_version ? `Census ${censusMeta.dataset_version} · ${censusMeta.generated_at}` : ''"
            :loading="censusPulseLoading"
            :error="censusPulseError"
            loading-text="Reading census coverage…"
            :rows="censusPulseRows"
            :note="censusPulseNote"
            kpi-group="Census"
          />
          <PulseBoard
            title="Roadside fleet"
            title-id="vehicle-pulse-title"
            :meta="vehiclePulseMeta"
            :loading="vehiclePulseLoading"
            :error="vehiclePulseError"
            loading-text="Reading roadside fleet…"
            :rows="vehiclePulseRows"
            :note="vehiclePulseNote"
            kpi-group="Roadside file"
          />
        </div>
        <button
          v-if="pulseOverflow"
          type="button"
          class="pulse-zone-toggle"
          :aria-expanded="pulseOpen"
          aria-controls="pulse-zone-body"
          @click="pulseOpen = !pulseOpen"
        >
          <span>{{ pulseOpen ? 'Collapse counts' : 'Show all counts' }}</span>
          <ChevronUp v-if="pulseOpen" :size="14" aria-hidden="true" />
          <ChevronDown v-else :size="14" aria-hidden="true" />
        </button>
      </section>
      <div v-if="error" class="insights-notice" role="alert">{{ error }} <button @click="refresh(true)">Try again</button></div>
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
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'observatory'"
          :class="{ selected: primaryTab === 'observatory' }"
          aria-label="Highway enforcement and weigh stations"
          @click="selectPerspective('observatory')"
        >
          <Scale :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Weigh stations</span><span class="tab-short">Weigh</span></span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'tractors'"
          :class="{ selected: primaryTab === 'tractors' }"
          aria-label="Class-8 tractors and VIN decoder"
          @click="selectPerspective('tractors')"
        >
          <Truck :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Tractors</span><span class="tab-short">Trucks</span></span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'leaderboards'"
          :class="{ selected: primaryTab === 'leaderboards' }"
          aria-label="Fleet and carrier leaderboards"
          @click="selectPerspective('leaderboards')"
        >
          <Trophy :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Leaderboards</span><span class="tab-short">Ranks</span></span>
        </button>
        <button
          role="tab"
          :aria-selected="primaryTab === 'recent'"
          :class="{ selected: primaryTab === 'recent' }"
          aria-label="Recent filing changes and company out-of-service orders"
          @click="selectPerspective('recent')"
        >
          <History :size="15" aria-hidden="true" />
          <span class="tab-copy"><span class="tab-full">Recent</span><span class="tab-short">Recent</span></span>
        </button>
      </nav>
      <nav v-if="primaryTab === 'recent'" class="stats-sub-nav" role="tablist" aria-label="Recent lists">
        <button
          role="tab"
          :aria-selected="recentPane === 'changes'"
          :class="{ selected: recentPane === 'changes' }"
          @click="selectRecentPane('changes')"
        >
          Filing changes
        </button>
        <button
          role="tab"
          :aria-selected="recentPane === 'oos'"
          :class="{ selected: recentPane === 'oos' }"
          @click="selectRecentPane('oos')"
        >
          Company OOS orders
        </button>
      </nav>

      <div v-if="primaryTab === 'charts'">
        <ChartLabBoard />
      </div>

      <!-- PERSPECTIVE 1: HIGHWAY ENFORCEMENT & WEIGH STATIONS -->
      <div v-show="primaryTab === 'observatory'">

        <!-- INSPECTION INTELLIGENCE & WEIGH STATION OBSERVATORY (fx4q-ay7w) -->
        <section v-if="inspObs && obsSummary" class="obs-section" aria-labelledby="obs-heading">
          <div class="insights-section-head obs-head">
            <div class="insights-head-inline">
              <span class="insights-eyebrow-pill"><Scale :size="12" /> {{ inspObs.window.source_id }} · {{ inspObs.window.min_date }}→{{ inspObs.window.max_date }}</span>
              <h2 id="obs-heading">Inspection &amp; Weigh Station Observatory</h2>
              <EntityChip :kind="'state'" :value="selectedState === 'ALL' ? 'ALL US' : selectedState" :interactive="selectedState !== 'ALL'" compact @select-state="selectState('ALL')" />
              <InfoTooltip
                title="Official MCMIS Inspection Dataset"
                text="36 months of inspection records from weigh stations and highway patrol stops nationwide, as published in this snapshot. This file lists inspection-level facts only; it carries no driver-identity or VIN field. VIN and plate readings live in a separate roadside file."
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
                    <!-- Name only: the DOT/MC chips made this cell read as an
                         identity card, not a "top carrier at this site" figure.
                         The dot prop still drives the link and hover title;
                         show-badges keeps the chips off the row. ×N is that
                         carrier's inspection count at this station. -->
                    <CarrierIdentity
                      v-if="loc.top_carrier_name || loc.top_dot"
                      :name="loc.top_carrier_name || ''"
                      :dot="loc.top_dot"
                      :extra-count="number(loc.top_carrier_count)"
                      :show-badges="false"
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

        <div v-if="obsLevels.length" class="obs-panel obs-span-3 obs-levels">
          <InspectionLevelCards :levels="obsLevels" :total="obsSummary.total" />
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
                        <span class="text-[10px] text-slate-500 block font-normal">Documented on federal roadside waybills</span>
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

        <CategoryMonthChart
          title="Inspection levels"
          note="Inspection rows in the published history, counted by level and by month. A level is the inspection type written on the row. It is not the 24-month safety rollup."
          unit="inspections"
          :loading="levelLoading"
          :error="levelError"
          :rows="levelRows"
        />

        <MarketWeeks :crashes="nationalCrashMonths" />
      </div>

      <!-- PERSPECTIVE 2: CLASS-8 TRACTORS & VIN DECODER -->
      <div v-if="primaryTab === 'tractors'">
        <TruckAnalytics />
      </div>

      <!-- PERSPECTIVE 3: FLEET & CARRIER LEADERBOARDS -->
      <div v-if="primaryTab === 'leaderboards'" class="insights-ranks">
        <div class="insights-section-head">
        <div class="insights-head-inline">
          <span class="insights-eyebrow-pill"><Trophy :size="12" /> Snapshot Rankings</span>
          <h2>Top Carrier &amp; Registration Leaderboards</h2>
          <InfoTooltip
            title="Snapshot Leaderboards"
            text="Top 100 ordinal rankings per category. Contact details are normalised join keys from az4n-8mr2; fleet counts are as filed in MCS-150. The two increase boards rank the latest positive power-unit or CDL step per USDOT in the last 180 days of the change ledger."
            meta="Stable order: value DESC, dot ASC"
            align="left"
          />
        </div>
      </div>
      <div class="insights-category-tabs" role="group" aria-label="Leaderboard categories"><button v-for="tab in [{id:'all',label:'All insights'},{id:'scale',label:'Fleet & workforce'},{id:'safety',label:'Inspections & safety'},{id:'shared',label:'Shared details'},{id:'geography',label:'Geography'}]" :key="tab.id" :class="{selected:categoryGroup === tab.id}" :aria-pressed="categoryGroup === tab.id" @click="categoryGroup = tab.id">{{ tab.label }}</button></div>
      <section v-if="report" class="insights-grid">
        <FleetStepBoard v-if="categoryGroup === 'all' || categoryGroup === 'scale'" />
        <article v-for="category in categories" :key="category.id" class="insights-card" :id="`insight-${category.id}`">
          <header>
            <div>
              <p>{{ category.label }}</p>
              <h2>{{ category.title }}</h2>
            </div>
            <button @click="open(category.id)" :aria-label="`View Top 100: ${category.title}`">Top 100<ArrowUpRight :size="13" /></button>
          </header>
          <div v-if="category.id === 'reported_miles'" class="insights-window miles-window" role="tablist" aria-label="Reported miles year">
            <button type="button" role="tab" :class="{ selected: milesWindow === 'recent' }" :aria-selected="milesWindow === 'recent'" @click="milesWindow = 'recent'">{{ milesYearLabel }}</button>
            <button type="button" role="tab" :class="{ selected: milesWindow === 'any' }" :aria-selected="milesWindow === 'any'" @click="milesWindow = 'any'">Any year on file</button>
          </div>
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
              <a v-if="itemUrl(item, category.id)" class="insights-meter-name" :href="itemUrl(item, category.id)" :title="item.name">{{ item.name }}</a>
              <span v-else class="insights-meter-name" :title="item.name">{{ item.name }}</span>
              <div class="insights-meter" :title="`${number(item.value)} ${category.label}. Bar length is this row against #1 in the published list.`">
                <i :style="{ width: meterWidth(category.id, item.value) + '%' }" />
              </div>
              <strong class="insights-value">{{ number(item.value) }}<span v-if="inactiveNote(item)" class="obs-inline-muted"> {{ inactiveNote(item) }}</span></strong>
            </li>
          </ol>
          <ol v-else-if="entries(category.id).length" class="insights-list">
            <li v-for="(item, index) in entries(category.id).slice(0, 10)" :key="`${item.dot || item.name}-${index}`" class="insights-rank-row" :class="{ 'is-tied': !!tiedStep(item, category.id) }">
              <span class="insights-position" :class="{ podium: index < 3 }">{{ String(index + 1).padStart(2, '0') }}</span>
              <a v-if="tiedStep(item, category.id) && itemUrl(item, category.id)" class="insights-rank-name" :href="itemUrl(item, category.id)!" :title="itemTitle(item, category.id)">{{ tiedShareText(item, category.id) }}</a>
              <a v-else-if="itemUrl(item, category.id)" class="insights-rank-name" :href="itemUrl(item, category.id)" :title="itemTitle(item, category.id)">{{ item.name }}</a>
              <span v-else class="insights-rank-name" :title="itemTitle(item, category.id)">{{ item.name }}</span>
              <span v-if="!tiedStep(item, category.id)" class="insights-rank-place">
                <span>{{ itemCity(item) }}</span>
                <b>{{ item.st }}</b>
              </span>
              <strong class="insights-value">{{ isGap(category.id) ? signedPoints(item.value) : number(item.value) }}<span v-if="inactiveNote(item)" class="obs-inline-muted"> {{ inactiveNote(item) }}</span></strong>
            </li>
          </ol>
          <p v-if="category.id === 'file_points' && filePointsLoading" class="insights-empty">Averaging the vehicle row and the driver row on the safety file…</p>
          <p v-else-if="category.id === 'file_points' && filePointsError" class="insights-empty" role="alert">{{ filePointsError }}</p>
          <p v-else-if="(category.id === 'clean_run' || category.id === 'viol_run' || category.id === 'vclear_run' || category.id === 'dclear_run') && streakLoading" class="insights-empty">Counting runs in the inspection history…</p>
          <p v-else-if="(category.id === 'clean_run' || category.id === 'viol_run' || category.id === 'vclear_run' || category.id === 'dclear_run') && streakError" class="insights-empty" role="alert">{{ streakError }}</p>
          <p v-else-if="isGap(category.id) && gapLoading" class="insights-empty">Ranking this gap against the file…</p>
          <p v-else-if="isGap(category.id) && gapError" class="insights-empty" role="alert">{{ gapError }}</p>
          <p v-else-if="!entries(category.id).length" class="insights-empty">No eligible records in this snapshot / jurisdiction.</p>
          <footer v-if="category.id === 'reported_miles'">Top {{ Math.min(10, entries(category.id).length) }} of {{ entries(category.id).length }} · {{ milesWindow === 'recent' ? `mileage year ${milesYearLabel}` : 'any mileage year on file' }} · miles above 0 · active registrations <span>{{ selectedState === 'ALL' ? 'All jurisdictions' : selectedState }}</span></footer>
          <footer v-else-if="gapBoard(category.id)">{{ gapBoard(category.id)?.topTied.toLocaleString('en-US') }} on {{ signedPoints(gapBoard(category.id)?.max) }} · lowest step shown {{ signedPoints(gapBoard(category.id)?.min) }} · mean of these steps {{ signedPoints(gapBoard(category.id)?.mean) }} <span>All jurisdictions</span></footer>
          <footer v-else>Top {{ Math.min(meterCategory(category.id) ? 12 : 10, entries(category.id).length) }} of {{ entries(category.id).length }} published <span>{{ selectedState === 'ALL' ? 'All jurisdictions' : selectedState }}</span></footer>
        </article>
      </section>
      </div>

      <div v-if="primaryTab === 'recent' && recentPane === 'changes'">
        <CarrierChangesTimeline @navigate-carrier="openChangedCarrier" />
      </div>

      <div v-if="primaryTab === 'recent' && recentPane === 'oos'">
        <OosOrderBoard />
      </div>

      <aside class="insights-notice"><strong>What these counts are.</strong> A shared phone, email, or address is a contact match on the census. Crash and violation counts are rows in the 24-month file. Fleet and driver values are the MCS-150 filing.</aside>
    </main>
    <StatsBoardModal
      :open="!!activeCategory"
      :title="active?.title || 'Top 100'"
      :eyebrow="`${selectedState === 'ALL' ? 'All jurisdictions (National)' : selectedState} · Snapshot ranking`"
      :search-to="searchListTo"
      close-label="Close Top 100"
      @close="onClose"
    >
      <template #tools>
        <p v-if="gapBoard(activeCategory)" class="insights-eyebrow">{{ gapBoard(activeCategory)?.topTied.toLocaleString('en-US') }} on {{ signedPoints(gapBoard(activeCategory)?.max) }} · lowest step shown {{ signedPoints(gapBoard(activeCategory)?.min) }} · mean of these steps {{ signedPoints(gapBoard(activeCategory)?.mean) }}</p>
        <div v-if="activeCategory === 'reported_miles'" class="insights-window miles-window" role="tablist" aria-label="Reported miles year">
          <button type="button" role="tab" :class="{ selected: milesWindow === 'recent' }" :aria-selected="milesWindow === 'recent'" @click="milesWindow = 'recent'">{{ milesYearLabel }}</button>
          <button type="button" role="tab" :class="{ selected: milesWindow === 'any' }" :aria-selected="milesWindow === 'any'" @click="milesWindow = 'any'">Any year on file</button>
        </div>
      </template>
      <table class="obs-table insights-rank-table">
        <thead>
          <tr>
            <th>Rank</th>
            <th>{{ activeCategory === 'states' ? 'Jurisdiction' : 'Name' }}</th>
            <th v-if="activeCategory !== 'states'">Place</th>
            <th class="num">{{ active?.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(item, index) in entries(activeCategory)" :key="`${item.dot || item.name}-${index}`">
            <td class="obs-rank">{{ String(index + 1).padStart(2, '0') }}</td>
            <td>
              <a v-if="tiedStep(item, activeCategory) && itemUrl(item, activeCategory)" class="insights-rank-name" :href="itemUrl(item, activeCategory)!" :title="itemTitle(item, activeCategory)">{{ tiedShareText(item, activeCategory) }}</a>
              <a v-else-if="itemUrl(item, activeCategory)" class="insights-rank-name" :href="itemUrl(item, activeCategory)" :title="itemTitle(item, activeCategory)">{{ item.name }}</a>
              <span v-else class="insights-rank-name" :title="itemTitle(item, activeCategory)">{{ item.name }}</span>
            </td>
            <td v-if="activeCategory !== 'states'">
              <span v-if="!tiedStep(item, activeCategory) && (item.st || itemCity(item))" class="insights-rank-place">
                <span>{{ itemCity(item) }}</span>
                <b>{{ item.st }}</b>
              </span>
              <span v-else class="obs-inline-muted">—</span>
            </td>
            <td class="num"><strong class="insights-value">{{ isGap(activeCategory) ? signedPoints(item.value) : number(item.value) }}<span v-if="inactiveNote(item)" class="obs-inline-muted"> {{ inactiveNote(item) }}</span></strong></td>
          </tr>
        </tbody>
      </table>
      <p v-if="!entries(activeCategory).length" class="insights-empty">{{ emptyText(activeCategory) }}</p>
      <template #footer>
        <span v-if="activeCategory === 'reported_miles'">Up to 100 · {{ milesWindow === 'recent' ? `mileage year ${milesYearLabel}` : 'any mileage year on file' }} · miles above 0 · active registrations · {{ stamp }}</span>
        <span v-else>Up to 100 records · {{ stamp }} · Values as reported in this snapshot</span>
        <button class="insights-control" @click="downloadTable(activeCategory)"><Download :size="14" /> Download JSON</button>
      </template>
    </StatsBoardModal>
  </div>
</template>

<style scoped>
.insights-workspace{background:var(--omc-bg);color:var(--omc-ink);font:14px/1.45 var(--omc-font,ui-sans-serif,system-ui,sans-serif)}.insights-workspace *{box-sizing:border-box}.insights-workspace a,.insights-workspace a:hover{text-decoration:none;color:inherit}.insights-workspace a:hover{color:var(--omc-accent)}.insights-workspace button{font:inherit;cursor:pointer}.insights-workspace :is(a,button,input):focus-visible{outline:2px solid var(--omc-accent);outline-offset:3px}.insights-topbar{background:var(--omc-surface);color:var(--omc-ink);border-bottom:1px solid var(--omc-line);display:flex;align-items:center;justify-content:space-between;padding:12px 15px;gap:16px}.insights-brand{display:flex;align-items:center;gap:10px;font-weight:750;font-size:17px;letter-spacing:-.4px}.insights-brand span{font-weight:450;color:#b3d3ce}.insights-subtle-link{display:flex;align-items:center;gap:8px;font-size:12px;min-height:24px}.insights-main{max-width:none;margin:0;padding:12px 15px}.insights-hero{display:flex;justify-content:space-between;align-items:flex-end;gap:24px}.insights-eyebrow{display:flex;align-items:center;gap:7px;color:#007231;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:0 0 12px}h1{font-size:26px;line-height:1.2;letter-spacing:-.7px;margin:0 0 8px}h1 span{font-weight:450;color:var(--omc-muted)}.insights-hero p{max-width:650px;margin:0;color:var(--omc-muted);font-size:14px}.insights-controls{display:flex;gap:8px;flex:none}.insights-control{border:1px solid #cddde1;background:white;border-radius:10px;padding:10px 13px;display:flex;align-items:center;justify-content:center;gap:8px;font-weight:600;min-height:40px;color:#24434d}.insights-control:hover{background:#f8fcfa}.insights-control:disabled{opacity:.5;cursor:wait}.insights-picker{position:relative}.insights-popover{position:absolute;right:0;top:calc(100% + 8px);width:280px;border:1px solid var(--omc-line);border-radius:14px;background:white;box-shadow:0 18px 50px #102c3622;z-index:5;padding:12px}.insights-find{display:flex;align-items:center;gap:8px;border:1px solid var(--omc-line);border-radius:8px;padding:8px}.insights-find input{border:0;min-width:0;width:100%;font:inherit;outline:none;min-height:24px}.insights-state-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:5px;max-height:220px;overflow:auto;margin-top:10px}.insights-state-grid button{border:0;border-radius:6px;background:#f0f5f6;padding:8px 0;color:#24434d}.insights-state-grid .selected{background:var(--omc-accent);color:white}.insights-meta{display:flex;align-items:center;flex-wrap:wrap;gap:7px;color:var(--omc-muted);font-size:11px;margin:24px 0 18px}.insights-dot{width:6px;height:6px;border-radius:50%;background:var(--omc-accent)}.insights-section-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin:28px 0 14px}.insights-section-head h2{margin:0;color:#173b44;font-size:21px;letter-spacing:-.5px}.insights-section-head p:not(.insights-eyebrow){color:var(--omc-muted);margin:5px 0 0;font-size:12px}.insights-window{display:flex;padding:3px;border:1px solid var(--omc-line);border-radius:10px;background:white}.insights-window button{border:0;border-radius:7px;padding:6px 10px;color:var(--omc-muted);background:transparent;font-size:11px;font-weight:700}.insights-window .selected{background:var(--omc-accent);color:white}.insights-card .miles-window,.insights-dialog-heading .miles-window{margin:10px 16px 0}.insights-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.insights-kpis>div{background:white;border:1px solid var(--omc-line);border-radius:12px;padding:14px;box-shadow:0 2px 8px #17313b05}.insights-kpis span,.insights-kpis small{display:block;color:#617680;font-size:10px}.insights-kpis strong{display:block;font:750 23px ui-monospace,monospace;color:#173b44;margin:5px 0}.insights-trend-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:14px}.insights-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.insights-card{min-width:0;background:white;border:1px solid var(--omc-line);border-radius:14px;overflow:hidden;box-shadow:0 3px 12px #17313b05}.insights-card>header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:17px 16px 14px;border-bottom:1px solid #edf2f3}.insights-card header p{text-transform:uppercase;font-size:10px;letter-spacing:.09em;color:var(--omc-muted);margin:0 0 5px}.insights-card h2{font-size:14px;font-weight:700;letter-spacing:-.2px;line-height:1.3;margin:0}.insights-card header button{display:flex;align-items:center;gap:4px;border:1px solid #cfe3dd;border-radius:7px;background:#edf7f2;color:#06685e;white-space:nowrap;font-size:11px;padding:6px 7px;min-height:32px}.insights-list{list-style:none;margin:0;padding:4px 0}.insights-list li{display:flex;align-items:center;gap:10px;padding:9px 15px;border-bottom:1px solid #f1f5f6}.insights-list li:last-child{border:0}.insights-list li:hover{background:#f5faf8}.insights-position{font:11px ui-monospace,monospace;color:#526777;min-width:19px}.insights-position.podium{color:var(--omc-accent);font-weight:750}.insights-identity{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}.insights-carrier-block{display:flex;flex-direction:column;gap:1px;min-width:0}.insights-carrier-headline{display:flex;align-items:center;min-width:0}.insights-carrier-name{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12.5px;font-weight:700;color:#142d3b;line-height:1.25}.insights-carrier-subline{display:flex;align-items:center;gap:6px;min-width:0;margin-top:2px}.insights-dot-badge-wrap{display:inline-flex;align-items:center;gap:4px;flex-shrink:0}.insights-shared-block{display:flex;flex-direction:column;gap:2px;min-width:0}.insights-value{font:650 12px ui-monospace,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;color:#183d44;text-align:right}.insights-card>footer{display:flex;justify-content:space-between;background:#f8fafb;padding:10px 15px;color:#617680;font-size:10px;border-top:1px solid #edf2f3}.insights-bars{padding:14px 16px}.insights-bar-row{display:grid;grid-template-columns:55px 1fr 56px;gap:9px;align-items:center;margin:10px 0;font-size:10px;color:var(--omc-muted)}.insights-bar-row>div{height:8px;background:#e9f0f1;border-radius:999px;overflow:hidden}.insights-bar-row i{display:block;height:100%;background:var(--omc-accent);border-radius:inherit}.insights-bar-row i.crash-bar{background:#be5061}.insights-bar-row strong{text-align:right;font:650 10px ui-monospace,monospace;color:#24434d}.insights-category-tabs{display:flex;flex-wrap:wrap;gap:7px;margin:4px 0 16px}.insights-category-tabs button{border:1px solid var(--omc-line);border-radius:999px;background:white;padding:7px 11px;color:var(--omc-muted);font-size:11px;font-weight:650}.insights-category-tabs .selected{background:var(--omc-sidebar);border-color:var(--omc-sidebar);color:white}.insights-notice{border:1px solid #d7e4df;border-radius:10px;padding:15px 18px;color:#4b656b;background:#eaf4ef;font-size:12px;margin:22px 0}.insights-empty{padding:28px 16px;color:var(--omc-muted);font-size:12px}.insights-dialog{padding:0;border:1px solid var(--omc-line);border-radius:16px;width:min(900px,94vw);max-height:88dvh;background:white;color:var(--omc-ink);box-shadow:0 24px 80px #102c3644}.insights-dialog[open]{display:flex;flex-direction:column}.insights-dialog::backdrop{background:#102c3688;backdrop-filter:blur(4px)}.insights-dialog-heading{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:20px 22px;border-bottom:1px solid var(--omc-line)}.insights-dialog-heading h2{margin:0;font-size:20px;letter-spacing:-.5px}.insights-dialog-heading p{margin-bottom:6px}.insights-dialog-body{overflow:auto;flex:1;min-height:0}.insights-dialog table{border-collapse:collapse;width:100%}.insights-dialog th{position:sticky;top:0;background:#f2f6f7;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--omc-muted);text-align:left}.insights-dialog :is(th,td){padding:12px 20px;border-bottom:1px solid #edf2f3}.insights-dialog td{font-size:12px}.insights-dialog td a{font-weight:650}.insights-dialog td small{display:block;color:#617680;margin-top:4px;font-size:11px}.insights-dialog>footer{padding:10px 18px;color:var(--omc-muted);background:#f8fafb;font-size:11px;display:flex;justify-content:space-between;align-items:center;gap:12px}.spinning{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(max-width:1100px){.insights-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.insights-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.insights-main{padding:12px 15px}.insights-grid,.insights-trend-grid{grid-template-columns:minmax(0,1fr)}.insights-topbar{padding:16px}.insights-subtle-link{display:none}.insights-hero{flex-direction:column;align-items:stretch}.insights-controls{align-self:flex-start}.insights-dialog :is(th,td){padding:10px}.insights-dialog-heading{padding:16px}.insights-dialog-heading h2{font-size:16px}.insights-dialog td small{max-width:50vw;overflow-wrap:anywhere}.insights-kpis{grid-template-columns:minmax(0,1fr)}.insights-section-head{align-items:flex-start;flex-direction:column}.insights-dialog>footer{align-items:flex-start;flex-direction:column}}
/* Coverage boards: clamped to 350px until the reader opens them. */
.pulse-zone { position: relative; }
.pulse-zone-body {
  position: relative;
  max-height: 350px;
  overflow: hidden;
  transition: max-height 0.2s ease;
}
.pulse-zone-body::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 54px;
  pointer-events: none;
  background: linear-gradient(180deg, #ffffff00, var(--omc-bg, #f4f7f8) 92%);
}
.pulse-zone.is-open .pulse-zone-body { max-height: none; overflow: visible; }
.pulse-zone.is-open .pulse-zone-body::after { display: none; }
.pulse-zone-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 34px;
  margin: -10px 0 6px;
  border: 1px solid var(--omc-line);
  border-radius: 8px;
  background: var(--omc-surface);
  color: var(--omc-accent);
  font-size: 12px;
  font-weight: 700;
  position: relative;
  z-index: 1;
}
.pulse-zone-toggle:hover { background: #f1faf6; }
@media (prefers-reduced-motion: reduce) {
  .pulse-zone-body { transition: none; }
}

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
  gap: 4px;
  margin: 18px 0 10px;
  width: 100%;
  max-width: 100%;
  background: var(--omc-surface);
  padding: 4px;
  border-radius: 12px;
  border: 1px solid var(--omc-line);
  box-shadow: 0 6px 18px rgba(15, 38, 52, 0.08);
  flex-wrap: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
}

.tab-copy { min-width: 0; }
.tab-short { display: none; }
.tab-full { white-space: nowrap; }

.stats-master-nav button {
  flex: 1 1 0;
  min-width: 0;
  border: 0;
  background: transparent;
  padding: 8px 8px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 700;
  color: #3b5563;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.stats-sub-nav {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin: 0 0 18px;
}
.stats-sub-nav button {
  border: 1px solid var(--omc-line);
  background: var(--omc-surface);
  border-radius: 999px;
  padding: 6px 11px;
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  color: var(--omc-muted);
  cursor: pointer;
}
.stats-sub-nav button.selected {
  background: var(--omc-sidebar);
  border-color: var(--omc-sidebar);
  color: var(--omc-surface);
}

.stats-master-nav button:hover {
  background: var(--omc-chart-soft);
  color: var(--omc-accent);
}

.stats-master-nav button.selected {
  background: var(--omc-accent);
  color: var(--omc-surface);
  box-shadow: 0 3px 12px rgba(8, 117, 104, 0.28);
}

.stats-master-nav .tab-badge { display: none; }

/* Top 4 KPI Cards - Clean Aligned Header */
.insights-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.kpi-card { background: var(--omc-surface); border: 1px solid var(--omc-line); border-radius: 12px; padding: 12px 14px; box-shadow: 0 2px 8px rgba(15, 38, 52, 0.03); display: flex; flex-direction: column; gap: 3px; }
.kpi-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kpi-card-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #526b7a; white-space: nowrap; }
.kpi-card-val { display: block; font: 800 22px ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; color: #122a36; margin: 3px 0 1px; letter-spacing: -0.5px; }
.kpi-card-foot { display: block; font-size: 11px; color: #526777; line-height: 1.35; }

/* Volume + duration stay numeric. The next four are charts. */
.obs-quad { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 6px 0 8px; }
.obs-pair { display: grid; grid-template-columns: 1fr; gap: 0; background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 8px; min-width: 0; align-items: stretch; }
.obs-pair-cell { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; min-width: 0; }
.obs-pair-cell + .obs-pair-cell { border-top: 1px solid var(--omc-chart-grid); }
.obs-slice { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 12px; padding: 8px 12px 10px; min-width: 0; }
.obs-slice-body { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
.obs-donut-wrap { position: relative; width: 44px; height: 44px; flex: none; }
.obs-donut { width: 44px; height: 44px; display: block; }
.obs-donut-wrap strong { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font: 750 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: #122936; }
.obs-slice-legend { list-style: none; margin: 0; padding: 0; min-width: 0; font-size: 11.5px; color: #24434d; }
.obs-slice-legend li { display: flex; align-items: baseline; gap: 5px; margin: 2px 0; white-space: nowrap; }
.obs-slice-legend i { width: 8px; height: 8px; border-radius: 2px; flex: none; align-self: center; }
.obs-slice-legend b { font: 700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
.obs-slice-legend small { color: #526777; font-size: 10.5px; }
.obs-slice-note { color: #526777 !important; font-size: 10.5px !important; white-space: normal !important; display: block !important; margin-top: 4px !important; }
.obs-trigger-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.obs-trigger-list li { display: grid; grid-template-columns: 86px 1fr auto; grid-template-rows: auto auto; column-gap: 8px; align-items: center; font-size: 11.5px; }
.obs-trigger-list span { grid-row: 1 / span 2; color: #24434d; }
.obs-trigger-list div { height: 8px; background: #e6eef2; border-radius: 99px; overflow: hidden; }
.obs-trigger-list i { display: block; height: 100%; border-radius: inherit; }
.obs-trigger-list strong { font: 700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: #122936; }
.obs-trigger-list small { grid-column: 2 / span 2; color: #526777; font-size: 10.5px; }
.obs-mini-stats { list-style: none; margin: 6px 0 0; padding: 0; }
.obs-mini-stats li { display: flex; align-items: baseline; gap: 6px; justify-content: space-between; padding: 2px 0; border-bottom: 1px solid #e7eef2; font-size: 11.5px; color: #3d5562; }
.obs-mini-stats li:last-child { border-bottom: 0; }
.obs-mini-stats b { margin-left: auto; font: 700 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: #122936; }
.obs-mini-stats small { color: var(--omc-accent); font-size: 10.5px; font-weight: 650; }
.insights-meters { list-style: none; margin: 0; padding: 6px 0; }
.insights-meters li { display: grid; grid-template-columns: 22px minmax(0, 1.1fr) minmax(48px, 0.9fr) auto; gap: 8px; align-items: center; padding: 5px 14px; }
.insights-meters li:hover { background: #f5faf8; }
.insights-meter-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; font-weight: 650; color: #142d3b; }
.insights-meter { height: 7px; background: #e6eef2; border-radius: 99px; overflow: hidden; }
.insights-meter i { display: block; height: 100%; background: var(--omc-accent); border-radius: inherit; }
.insights-state-ring { display: flex; gap: 12px; align-items: center; padding: 10px 14px 4px; }
.insights-state-ring ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; min-width: 0; flex: 1; }
.insights-state-ring li { display: flex; align-items: baseline; gap: 5px; font-size: 11px; color: #24434d; min-width: 0; }
.insights-state-ring li i { width: 7px; height: 7px; border-radius: 2px; flex: none; align-self: center; }
.insights-state-ring b { margin-left: auto; font: 700 11px ui-monospace, SFMono-Regular, Menlo, monospace; }
.obs-kpi-card { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 12px; padding: 11px 13px; display: flex; flex-direction: column; gap: 2px; }
.obs-kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.obs-kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #526b7a; white-space: nowrap; }
.obs-kpi-val { display: block; font-size: 16px; font-weight: 850; letter-spacing: -0.4px; color: #122936; font-variant-numeric: tabular-nums; margin: 0; }
.obs-kpi-subval { margin-left: 6px; font-size: 11.5px; font-weight: 650; color: #007231; }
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
.obs-code-tag { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: #526777; font-weight: 600; }
.obs-inline-muted { font-size: 11px; color: #526777; }
.obs-mono-muted { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #536c7a; }

/* Carrier Cell in Weigh Station Table: Structured 2-Line Row */
.obs-carrier-card-row { display: flex; flex-direction: column; gap: 3px; max-width: 100%; }
.obs-carrier-meta-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.obs-carrier-num-line { display: flex; align-items: center; gap: 5px; }
.obs-carrier-cnt { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; font-weight: 700; color: #0a6b5f; background: #eef6f5; padding: 1px 5px; border-radius: 4px; border: 1px solid #c9e4de; white-space: nowrap; flex-shrink: 0; }

.insights-entity-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; max-width: 100%; }
.insights-subtext-line { display: block; font-size: 10.5px; color: #526777; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
.insights-modal-entity { display: flex; flex-direction: column; gap: 4px; }
.insights-chip-pair { display: inline-flex; align-items: center; gap: 4px; }

.obs-section { margin: 28px 0 32px; background: var(--omc-surface); border: 1px solid #d5e2e8; border-radius: 18px; padding: 22px; box-shadow: 0 10px 28px rgba(15, 38, 52, 0.04); }
.obs-head { margin-top: 0 !important; padding-bottom: 16px; border-bottom: 1px solid #e5eef2; align-items: flex-start !important; flex-wrap: wrap; }
.obs-tab-bar { display: flex; flex-wrap: wrap; gap: 6px; background: #eef4f7; padding: 5px; border-radius: 12px; border: 1px solid #dce7ec; }
.obs-tab-bar button { border: 0; background: transparent; color: #365261; font-weight: 650; font-size: 12.5px; padding: 8px 12px; border-radius: 9px; display: inline-flex; align-items: center; gap: 6px; transition: all 0.15s ease; }
.obs-tab-bar button:hover { color: var(--omc-accent); background: rgba(255, 255, 255, 0.55); }
.obs-tab-bar button.selected { background: #0c5d56; color: var(--omc-surface); box-shadow: 0 2px 8px rgba(12, 93, 86, 0.22); }

.obs-kpi-card { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 13px; padding: 12px 14px; display: flex; flex-direction: column; gap: 3px; }
.obs-kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #526b7a; }
.obs-kpi-card strong { font-size: 20px; font-weight: 800; letter-spacing: -0.5px; color: #122936; }
.obs-kpi-subval { font-size: 12px; font-weight: 600; color: var(--omc-accent); }
.obs-kpi-card small { font-size: 11.5px; color: #58707e; line-height: 1.35; }

.obs-board { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: start; margin-top: 12px; }
.obs-span-2 { grid-column: span 2; }
.obs-span-3 { grid-column: span 3; }
.obs-stations { min-width: 0; }
.obs-weights { min-width: 0; }
.obs-scroll-gate { overscroll-behavior: auto; }
.obs-stations .obs-table-wrap { max-height: 520px; max-width: 100%; }
.obs-shippers .obs-table-wrap,
.obs-agencies .obs-table-wrap { max-height: 520px; overflow: auto; }
.obs-stations .obs-table { table-layout: fixed; width: 100%; }
.obs-stations .obs-table th,
.obs-stations .obs-table td { padding: 5px 6px; }
.obs-stations .obs-table { font-size: 12px; }
.obs-stations .obs-table thead th { white-space: nowrap; letter-spacing: 0.03em; line-height: 1.2; font-size: 10px; padding: 6px 6px; overflow: hidden; text-overflow: ellipsis; }
.obs-stations .obs-th-content { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.obs-stations .obs-table tbody td { font-size: 12px; line-height: 1.25; }
.obs-stations .obs-table tbody td strong { font-size: 12px; }
.obs-stations .obs-rate-val strong { font-size: 11.5px; }
.obs-stations .obs-sub-stats { font-size: 10px; }
.obs-stations .obs-code-tag { font-size: 9.5px; }
.obs-stations .obs-table td.col-carrier .carrier-name { font-size: 11.5px; line-height: 1.2; }
.obs-stations .obs-table td.col-carrier .carrier-extra-count { font-size: 9.5px; }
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
.obs-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; background: var(--omc-chart-soft); border: 1px solid #e1ecef; border-radius: 12px; padding: 10px 12px; }
.obs-search { display: flex; align-items: center; gap: 8px; background: var(--omc-surface); border: 1px solid #cbdce2; border-radius: 9px; padding: 7px 11px; flex: 1 1 280px; min-width: 240px; }
.obs-search input { border: 0; outline: 0; width: 100%; font: inherit; font-size: 13px; color: var(--omc-ink); background: transparent; }
.obs-filter-group { display: inline-flex; flex-wrap: wrap; gap: 4px; background: #e7eff3; padding: 3px; border-radius: 9px; }
.obs-filter-group button { border: 0; background: transparent; color: #395564; font-size: 12px; font-weight: 650; padding: 6px 10px; border-radius: 7px; }
.obs-filter-group button.selected { background: var(--omc-surface); color: #0b5d56; box-shadow: 0 1px 4px rgba(15, 35, 48, 0.1); }

.obs-table-wrap { max-height: 520px; overflow: auto; -webkit-overflow-scrolling: touch; border: 1px solid #dce6ec; border-radius: 12px; background: var(--omc-surface); }
.obs-compact-table { max-height: 440px; }
.obs-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 13px; }
.obs-table thead th { position: sticky; top: 0; z-index: 2; background: #f3f7f9; color: #3c5665; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 10px 12px; text-align: left; border-bottom: 1px solid #dce6ec; white-space: nowrap; user-select: none; }
.obs-table thead th.obs-th-sortable { cursor: pointer; transition: background 0.12s ease; }
.obs-table thead th.obs-th-sortable:hover { background: #e6eff3; color: var(--omc-accent); }
.obs-th-content { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.obs-th-content.num { justify-content: flex-end; width: 100%; }
.obs-sort-arrow { font-size: 10px; color: var(--omc-accent); opacity: 0.85; margin-left: 2px; }
.obs-table thead th.num, .obs-table tbody td.num { text-align: right; font-variant-numeric: tabular-nums; }
.obs-table tbody tr { border-bottom: 1px solid #edf3f6; transition: background 0.12s ease; }
.obs-table tbody tr:hover { background: #f6fbfa; }
.obs-table tbody td { padding: 9px 12px; vertical-align: middle; color: #1c3342; }
.obs-rank { width: 38px; color: #526777; font-weight: 700; font-variant-numeric: tabular-nums; }
.obs-state-pill { border: 1px solid #c6dce0; background: #eef7f6; color: #0b645b; font-weight: 700; font-size: 11.5px; padding: 3px 8px; border-radius: 6px; }
.obs-state-pill:hover { background: #0b645b; color: var(--omc-surface); }
.obs-loc-name { font-weight: 700; color: #142a38; }
.obs-loc-sub, .obs-cell-sub { display: block; font-size: 11px; color: #526777; }
.obs-facility-badge { display: inline-block; padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
.obs-facility-badge.fixed { background: #e6f4f1; color: #096358; border: 1px solid #bce3db; }
.obs-facility-badge.roadside { background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; }

/* Unified Violations & OOS Cell */
.obs-unified-oos { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 2px; min-width: 90px; }
.obs-rate-val { display: inline-flex; align-items: center; gap: 6px; }
.obs-rate-val strong { font-size: 12.5px; font-weight: 800; color: #1e3a47; }
.obs-rate-val strong.high-oos { color: #b45309; }
.obs-sub-stats { font-size: 10.5px; color: #526777; display: inline-flex; align-items: center; gap: 3px; font-variant-numeric: tabular-nums; }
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
.obs-weight-row strong small { font-weight: 500; color: #526777; font-size: 11px; }
.insights-bar-row i.oos-bar { background: linear-gradient(90deg, #d97706, #b45309) !important; }
.insights-bar-row i.dur-bar { background: linear-gradient(90deg, #2563eb, #1d4ed8) !important; }
.obs-clock-highlights { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.obs-chip { background: var(--omc-surface); border: 1px solid #d5e3e8; border-radius: 8px; padding: 6px 10px; font-size: 12.5px; color: #243b4a; }
.obs-card-Callout { margin: 0 16px 16px; padding: 11px 13px; background: #f4f9f8; border: 1px solid #d2e7e3; border-radius: 10px; font-size: 12.5px; color: #2b4755; line-height: 1.45; }

.obs-heatmap-scroll { overflow-x: auto; border: 1px solid #dce6ec; border-radius: 12px; background: var(--omc-surface); }
.obs-heatmap-table { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
.obs-heatmap-table th, .obs-heatmap-table td { border: 1px solid #e7eff3; padding: 7px 4px; text-align: center; min-width: 42px; }
.obs-heatmap-table thead th { background: var(--omc-chart-soft); color: #425c6c; font-weight: 700; font-size: 11px; }
.obs-heatmap-table tbody th { background: #f8fbfc; color: #1e3545; font-weight: 700; text-align: left; padding: 7px 10px; min-width: 56px; position: sticky; left: 0; }
.obs-heatmap-table tbody td { cursor: pointer; font-weight: 650; transition: transform 0.08s ease; }
.obs-heatmap-table tbody td:hover, .obs-heatmap-table tbody td:focus { outline: 2px solid var(--omc-slate-900); z-index: 1; position: relative; }

@media (max-width: 1100px) {
  .obs-quad { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 960px) {
  .insights-workspace { width: 100%; max-width: 100%; overflow-x: clip; min-width: 0; }
  .insights-main, .insights-card, .obs-board, .obs-panel { min-width: 0; max-width: 100%; }
  .insights-main { padding: 8px; }
  .insights-hero { gap: 10px; }
  .stats-master-nav {
    gap: 2px;
    margin: 8px 0 8px;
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
  .stats-master-nav .tab-full { display: none; }
  .stats-master-nav .tab-short { display: block; white-space: nowrap; }
  .stats-master-nav svg { width: 14px; height: 14px; }
  .stats-sub-nav { margin-bottom: 12px; }
  .obs-section, .obs-heatmap-scroll, .obs-table-wrap { max-width: 100%; min-width: 0; }
}
@media (max-width: 720px) {
  .obs-quad { grid-template-columns: 1fr; }
  .obs-two-col { grid-template-columns: 1fr; }
  .obs-weight-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto !important; }
  .insights-hero { flex-direction: column; align-items: stretch; }
  .insights-controls { flex-wrap: wrap; width: 100%; }
  .insights-control { max-width: 100%; }
  .obs-stations .obs-table-wrap.obs-scroll-gate { overflow-x: auto !important; overflow-y: auto !important; }
  .obs-stations .obs-table { table-layout: auto; min-width: 680px; }
  .obs-stations .obs-table th.col-carrier,
  .obs-stations .obs-table td.col-carrier { width: auto; min-width: 160px; }
}

/* Compact leaderboard ranks: name, place, count. USDOT stays on the link title. */
.insights-ranks .insights-section-head { margin: 10px 0 8px; }
.insights-ranks .insights-head-inline h2 { font-size: 15px; }
.insights-ranks .insights-category-tabs { gap: 5px; margin: 0 0 8px; }
.insights-ranks .insights-category-tabs button { padding: 4px 8px; font-size: 10.5px; }
.insights-ranks .insights-grid { gap: 8px; }
.insights-ranks .insights-card { border-radius: 8px; box-shadow: none; }
.insights-ranks .insights-card > header { padding: 7px 8px 6px; gap: 8px; }
.insights-ranks .insights-card header p { margin: 0 0 1px; font-size: 9px; letter-spacing: .07em; }
.insights-ranks .insights-card h2 { font-size: 12.5px; }
.insights-ranks .insights-card header button { min-height: 24px; padding: 2px 6px; font-size: 10px; border-radius: 5px; }
.insights-ranks .insights-list { padding: 0; }
.insights-ranks .insights-list li.insights-rank-row,
.insights-rank-table td { vertical-align: baseline; }
.insights-ranks .insights-list li.insights-rank-row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto minmax(3.4rem, auto);
  align-items: baseline;
  gap: 6px;
  padding: 2px 8px;
  min-height: 20px;
  border-bottom: 1px solid #f1f5f6;
}
.insights-ranks .insights-list li.insights-rank-row.is-tied {
  grid-template-columns: 18px minmax(0, 1fr) auto;
}
.insights-ranks :deep(.insights-step-row) {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 6px;
  padding: 2px 8px;
  min-height: 20px;
  border-bottom: 1px solid #f1f5f6;
}
.insights-ranks .insights-position { min-width: 18px; font-size: 10px; }
.insights-rank-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.25;
  color: #142d3b;
}
.insights-rank-place {
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 4px;
  min-width: 2.6ch;
  max-width: 11rem;
  overflow: visible;
  color: #617680;
  font-size: 10px;
  line-height: 1.2;
  white-space: nowrap;
}
.insights-rank-place b {
  flex: 0 0 auto;
  min-width: 2.4ch;
  font-weight: 750;
  letter-spacing: .03em;
  color: #3d5564;
  text-align: right;
  overflow: visible;
}
.insights-rank-place span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
}
.insights-ranks .insights-value { min-width: 3.4rem; font-size: 11px; text-align: right; }
.insights-ranks .insights-card > footer { padding: 4px 8px; font-size: 9.5px; }
.insights-ranks .insights-meters { padding: 2px 0; }
.insights-ranks .insights-meters li { padding: 2px 8px; gap: 6px; grid-template-columns: 18px minmax(0, 1.2fr) minmax(36px, 0.7fr) auto; }
.insights-ranks .insights-meter-name { font-size: 11.5px; }
.insights-ranks .insights-meter { height: 5px; }
.insights-ranks .insights-state-ring { padding: 6px 8px 2px; gap: 8px; }
.insights-ranks .insights-empty { padding: 12px 8px; }
.insights-dialog .insights-rank-table :is(th, td) { padding: 4px 10px; }
.insights-dialog .insights-rank-table td { font-size: 12px; }
.insights-dialog .insights-rank-table .insights-rank-name { font-size: 12px; }
.insights-dialog .insights-rank-table .obs-rank { font: 650 11px ui-monospace, monospace; color: #526777; width: 36px; }
@media (max-width: 650px) {
  .insights-ranks .insights-list li.insights-rank-row { grid-template-columns: 18px minmax(0, 1fr) auto minmax(3.2rem, auto); }
  .insights-ranks .insights-list li.insights-rank-row.is-tied { grid-template-columns: 18px minmax(0, 1fr) auto; }
  .insights-ranks .insights-value { min-width: 3.2rem; }
  .insights-rank-place span { display: none; }
  .insights-rank-place { max-width: none; }
}

/* Mobile type and chrome for the whole stats workspace. */
.insights-hero-copy h1,
.insights-workspace h1 { font-size: clamp(1.05rem, 4.4vw, 1.375rem); }
.insights-head-inline h2 { font-size: clamp(0.95rem, 3.4vw, 1.125rem); }
.insights-kpis strong { font-size: clamp(1rem, 4vw, 1.4375rem); }
.obs-kpi-card strong { font-size: clamp(1rem, 3.6vw, 1.25rem); }
.obs-kpi-val { font-size: clamp(0.9rem, 3.2vw, 1rem); }

@media (max-width: 720px) {
  .insights-topbar { display: none; }
  .insights-main { padding: 8px 8px 16px; }
  .insights-hero { gap: 8px; }
  .insights-eyebrow { margin-bottom: 6px; font-size: 10px; flex-wrap: wrap; }
  .insights-control { min-height: 36px; padding: 7px 10px; font-size: 12px; }
  .insights-popover { width: min(280px, calc(100vw - 24px)); right: auto; left: 0; }
  .insights-card > header { padding: 10px 10px 8px; }
  .insights-section-head { margin: 14px 0 8px; }
  .insights-section-head h2 { font-size: 15px; }
  .obs-search { min-width: 0; flex-basis: 100%; }
  .obs-toolbar { padding: 8px; }
  .obs-table { font-size: 12px; }
  .obs-table thead th { padding: 8px; font-size: 10px; }
  .obs-table tbody td { padding: 7px 8px; }
  .obs-heatmap-scroll { max-width: 100%; }
  .insights-notice { padding: 10px 12px; font-size: 11px; margin: 12px 0; }
  .stats-master-nav button { min-height: 40px; }
}
</style>

