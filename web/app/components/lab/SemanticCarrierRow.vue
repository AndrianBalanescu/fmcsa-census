<script setup lang="ts">
/**
 * lab/SemanticCarrierRow.vue — a single dense, semantic carrier row.
 *
 * Honesty invariants (AGENTS.md §2):
 * - Every value is the raw federal field. Null → 'NOT ON FILE' (absence is never
 *   a zero, never a negative verdict).
 * - Inspection/OOS fractions are only rendered when the real denominator
 *   (24-month inspections) is on file. No invented percentages, no scores.
 * - fleet.models are roadside VIN-derived observations over a rolling window —
 *   labeled as such, not current owned fleet. Model labels come from a partial
 *   NHTSA make, model, and year when vin_decode.parquet has that key.
 * - No dead buttons: every control is a real local details toggle or a real
 *   external federal link.
 */
import { ref, computed, onUnmounted, watch, nextTick } from 'vue'
import CategoryGapChips from '~/components/CategoryGapChips.vue'
import type { SnapshotOosMarket } from '~/composables/useDuckDB'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { googleImagesSearchUrl } from '~/utils/googleLinks'
import InspectionPulse from '~/components/InspectionPulse.vue'
import ViolationGroupsModal from '~/components/ViolationGroupsModal.vue'
import EntityChip from '~/components/EntityChip.vue'
import CarrierDashboard from '~/components/CarrierDashboard.vue'
import CarrierOosBadge from '~/components/CarrierOosBadge.vue'
import LastInspPill from '~/components/LastInspPill.vue'
import { getCarrierShippers, searchCarrierShippers, getCarrierChanges, lookupCarrierNames, getSharedEquipment, getHistoryMix, getOosRatePlaces, getTopShipperShare, type CarrierShipperRecord, type CarrierChange, type SharedEquipmentHit, type HistoryMix, type OosRatePlace, type ShipperShare } from '~/composables/useDuckDB'
import { filingStepMatchesCurrent } from '~/composables/useCarrierChanges'
import { fetchTopCitedSection, type CitedSection } from '~/composables/useCarrierViolations'
import SideListDrawer from '~/components/lab/SideListDrawer.vue'
import {
  Phone, Mail, User, Truck, Users,
  AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Copy, Check, ExternalLink,
  FileJson, Siren, Clock
} from 'lucide-vue-next'
import type { CarrierSearchResult, InspectionRecord } from '~/composables/useDuckDB'
import { carriersForVinSeries, type CarrierFleetDNA, type CarrierFleetSummary, type FleetModelBreakdown } from '~/composables/useCarrierFleet'
import { requestVinSeen, trailerSeenMark, vinSeenMark } from '~/composables/useVinSeen'
import {
  carrierHeadline, formatInsurance, formatDate, formatRate, formatCount
} from '~/composables/useCarrierPresentation'

const props = withDefaults(defineProps<{
  inspections?: InspectionRecord[]
  inspectionsLoading?: boolean
  inspectionsError?: string | null
  inspectionTotal?: number
  inspectionPage?: number
  inspectionPageSize?: number
  inspectionQuery?: string
  inspectionFilters?: { oosOnly?: boolean; violationsOnly?: boolean; level?: number | null; state?: string }
  inspectionStates?: string[]
  inspectionStatesError?: string
  carrier: CarrierSearchResult
  market?: SnapshotOosMarket | null
  fleet: CarrierFleetDNA | CarrierFleetSummary | null
  fleetLoading: boolean
  fleetError: string | null
  /** Why the precomputed fleet summary is unavailable: missing, stale, capped, unverified. Empty when not applicable. */
  fleetSummaryNote?: string
  vintage: string | null
  /** True once the root has finished one fetch for this USDOT (even if it returned no records). */
  fleetLoaded?: boolean
  /** Page search text. An inspection id or report number marks that row in the docket. */
  focusQuery?: string
  /** Consecutive clean inspections from the newest history row. Null means not loaded or the query failed. */
  cleanStreak?: number | null
  /** Under the compact list row. Identity, SAFER, census, and list actions live on that row. */
  headless?: boolean
  /** One column, for the record side panel. */
  panel?: boolean
  /** The parent has queued the visible inspection page; secondary work may follow. */
  loadSecondary?: boolean
  /** Opens this record on one published date. Inspection scrolls the docket row. Crash scrolls the events block. */
  jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null
}>(), {
  inspections: () => [],
  inspectionsLoading: false,
  inspectionsError: null,
  inspectionTotal: 0,
  inspectionPage: 1,
  inspectionPageSize: 25,
  inspectionQuery: '',
  inspectionFilters: () => ({}),
  inspectionStates: () => [],
  inspectionStatesError: '',
  fleetLoaded: false,
  fleetSummaryNote: '',
  focusQuery: '',
  cleanStreak: null,
  headless: false,
  panel: false,
  loadSecondary: false,
  jump: null
})

const eventsBlock = ref<HTMLElement | null>(null)
const jumpYmd = computed(() => {
  const digits = props.jump?.date.replace(/\D/g, '') || ''
  return digits.length === 8 ? Number(digits) : null
})
watch(() => props.jump?.token, async () => {
  if (props.jump?.kind !== 'crash') return
  await nextTick()
  eventsBlock.value?.scrollIntoView({ block: 'center', behavior: 'smooth' })
})

const emit = defineEmits<{
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-shipper', name: string): void
  (e: 'load-fleet'): void
  (e: 'select-window', range: { start: number; end: number } | null): void
  (e: 'docket-page', page: number): void
  (e: 'docket-query', query: string): void
  (e: 'docket-filters', filters: { oosOnly?: boolean; violationsOnly?: boolean; level?: number | null; state?: string }): void
}>()

const headline = computed(() => carrierHeadline(props.carrier.name, props.carrier.dba, 64))

/* ------------------------------------------------------------------ */
/* Local detail controls (all real, all local state)                    */
/* ------------------------------------------------------------------ */
const filingDiffs = ref<CarrierChange[]>([])
const filingSteps = computed(() => filingDiffs.value.slice(0, 10))
const pulseWindow = ref<{ start: number; end: number } | null>(null)
function onPulseWindow(range: { start: number; end: number } | null) {
  pulseWindow.value = range
  emit('select-window', range)
}

function diffRow(changeType: string): CarrierChange | null {
  const row = filingDiffs.value.find(item => item.change_type === changeType) ?? null
  if (!row || !filingStepMatchesCurrent(row, props.carrier)) return null
  return row
}

function gitClass(row: CarrierChange | null): string {
  if (!row || row.category !== 'fleet' || row.change_type === 'mcs150_mileage_year_changed') return ''
  const step = filingStep(row)
  if (step.startsWith('+')) return 'up'
  if (step.startsWith('-')) return 'down'
  return ''
}

function gitText(row: CarrierChange | null): string {
  if (!row) return ''
  if (row.category === 'fleet' && row.change_type !== 'mcs150_mileage_year_changed') return filingStep(row)
  return `${filingWas(row.old_value)}→${filingWas(row.new_value)}`
}

function gitTip(row: CarrierChange | null): string {
  if (!row) return ''
  return `${row.title}: ${filingWas(row.old_value)} → ${filingWas(row.new_value)}. Observed ${filingObserved(row.first_observed_at)}. One census snapshot step.`
}

function filingStep(row: CarrierChange): string {
  if (row.category !== 'fleet' || row.change_type === 'mcs150_mileage_year_changed') {
    return `${filingWas(row.old_value)}→${filingWas(row.new_value)}`
  }
  const oldN = Number(row.old_value)
  const newN = Number(row.new_value)
  if (!Number.isFinite(oldN) || !Number.isFinite(newN)) return `${filingWas(row.old_value)}→${filingWas(row.new_value)}`
  const delta = newN - oldN
  if (delta === 0) return '0'
  const grouped = Math.abs(delta).toLocaleString('en-US')
  return delta > 0 ? `+${grouped}` : `-${grouped}`
}

function filingLabel(row: CarrierChange): string {
  return row.title.replace(/ changed$/, '')
}

function filingSignedStep(row: CarrierChange): string {
  const step = filingStep(row)
  return step.startsWith('+') || step.startsWith('-') ? step : ''
}

function filingDate(raw: string): string | null {
  const text = raw.trim()
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  const iso = compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : (/^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '')
  if (!iso) return null
  const d = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function filingWas(raw: string | null): string {
  if (raw === null || raw.trim() === '') return '—'
  return filingDate(raw) || raw
}

function filingShown(raw: string | null): string {
  const text = filingWas(raw)
  if (/^-?\d{5,}$/.test(text)) return Number(text).toLocaleString('en-US')
  return text
}

function filingObserved(value: string | null): string {
  if (!value) return '—'
  return filingDate(value) || value.slice(0, 10)
}

async function loadFilingDiffs(dot: number) {
  try {
    const rows = await getCarrierChanges({ dot, windowDays: null, limit: 500 })
    if (props.carrier.dot !== dot) return
    filingDiffs.value = rows
  } catch {
    if (props.carrier.dot === dot) filingDiffs.value = []
  }
}

const rawJsonOpen = ref(false)
const LIST_PREVIEW = 5
const listDrawer = ref<'shippers' | 'models' | 'shared' | null>(null)
const groupsOpen = ref(false)
const shipperQuery = ref('')
const shipperHits = ref<CarrierShipperRecord[] | null>(null)
const shipperSearchError = ref<string | null>(null)
let shipperSearchTimer = 0
let secondaryController: AbortController | undefined
let secondaryTimer: ReturnType<typeof setTimeout> | undefined
let equipmentController: AbortController | undefined

function inspectionDate(value: number): string {
  const text = String(value)
  return /^\d{8}$/.test(text) ? `${text.slice(0,4)}-${text.slice(4,6)}-${text.slice(6,8)}` : text
}
const shippers = ref<CarrierShipperRecord[]>([])
const shippersLoading = ref(true)
const shippersError = ref<string | null>(null)
const sharedHits = ref<SharedEquipmentHit[]>([])
const historyMix = ref<HistoryMix | null>(null)
const ratePlaces = ref<{ vehicle: OosRatePlace | null; driver: OosRatePlace | null } | null>(null)
const shipperShare = ref<ShipperShare | null>(null)
const citedSection = ref<CitedSection | null>(null)
const vehiclePerUnit = computed(() => {
  const units = props.carrier.power_units
  const insp = props.carrier.vehicle_insp
  if (!units || units <= 0 || insp == null) return null
  const n = insp / units
  return (n >= 10 ? n.toFixed(1) : n.toFixed(2))
})
const shipperSharePct = computed(() => {
  const row = shipperShare.value
  if (!row || row.namedLoads < 1) return null
  return Math.round((row.loads / row.namedLoads) * 1000) / 10
})
async function loadRecordFacts(dot: number, signal: AbortSignal) {
  historyMix.value = null
  ratePlaces.value = null
  shipperShare.value = null
  citedSection.value = null
  void getHistoryMix(dot, signal).then(v => { if (props.carrier.dot === dot) historyMix.value = v }).catch(() => {})
  void getOosRatePlaces(dot, signal).then(v => { if (props.carrier.dot === dot) ratePlaces.value = v }).catch(() => {})
  void getTopShipperShare(dot, signal).then(v => { if (props.carrier.dot === dot) shipperShare.value = v }).catch(() => {})
  void fetchTopCitedSection(dot).then(v => { if (props.carrier.dot === dot) citedSection.value = v }).catch(() => {})
}
watch(() => [props.carrier.dot, props.loadSecondary] as const, ([dot, ready]) => {
  secondaryController?.abort()
  if (secondaryTimer) clearTimeout(secondaryTimer)
  secondaryController = undefined
  if (!ready) { shippersLoading.value = false; return }
  shippersLoading.value = true
  const controller = new AbortController()
  secondaryController = controller
  // Yield once so the docket can render before analytics enter the worker.
  secondaryTimer = setTimeout(() => {
    if (controller.signal.aborted || props.carrier.dot !== dot || !props.loadSecondary) return
    // Precomputed facts are the cheapest reads, so they enter the serialized queue first.
    void loadRecordFacts(dot, controller.signal)
    void loadFilingDiffs(dot)
    void getCarrierShippers(dot, 80).then(rows => {
      if (props.carrier.dot === dot) shippers.value = rows
    }).catch(error => {
      if (props.carrier.dot === dot) shippersError.value = error instanceof Error ? error.message : String(error)
    }).finally(() => {
      if (props.carrier.dot === dot) shippersLoading.value = false
    })
  }, 0)
}, { immediate: true })
onUnmounted(() => {
  secondaryController?.abort()
  equipmentController?.abort()
  if (secondaryTimer) clearTimeout(secondaryTimer)
})
watch(() => props.fleet, (fleet) => {
  sharedHits.value = []
  equipmentController?.abort()
  if (!fleet?.units || !fleet.seconds) { sharedHits.value = []; return }
  const vins = [...fleet.units, ...fleet.seconds].map(unit => unit.vin).filter(vin => vin && vin !== '—')
  const dot = props.carrier.dot
  const controller = new AbortController()
  equipmentController?.abort()
  equipmentController = controller
  void getSharedEquipment(dot, vins, controller.signal).then(hits => {
    if (props.carrier.dot === dot) sharedHits.value = hits
  }).catch(() => {
    if (props.carrier.dot === dot) sharedHits.value = []
  })
})
const fullAddress = computed(() => [props.carrier.street, props.carrier.city, props.carrier.st, props.carrier.zip, props.carrier.country].map(v => v || '').join('|'))
const rawJson = computed(() => JSON.stringify(props.carrier, null, 2))

/* ------------------------------------------------------------------ */
/* Semantic derivations — exact source values only                      */
/* ------------------------------------------------------------------ */

interface OosFraction {
  oos: number
  insp: number
  rate: number
}

/** Fraction only when the denominator (24M inspections) is on file. */
function oosFraction(oos: number, insp: number, rate: number): OosFraction {
  return { oos: Number(oos ?? 0), insp: Number(insp ?? 0), rate: Number(rate ?? 0) }
}
const vehicleOosF = computed(() => oosFraction(props.carrier.vehicle_oos, props.carrier.vehicle_insp, props.carrier.vehicle_oos_rate))
const driverOosF = computed(() => oosFraction(props.carrier.driver_oos, props.carrier.driver_insp, props.carrier.driver_oos_rate))

/** Provenance line for a field: which federal dataset carries it. */
const PROVENANCE: Record<string, string> = {
  census: 'FMCSA census az4n-8mr2 (Motor Carrier Census)',
  auth: 'FMCSA authority 6eyk-hxee (Operating Authority)',
  insp: 'FMCSA safety fx4q-ay7w (24-month inspection window)',
  crash: 'FMCSA crashes aayw-vxb3',
  oos: 'FMCSA Out of Service Orders p2mt-9ige',
  fleet: 'MCMIS roadside inspections rbkj-cgst (current + previous two calendar years)',
  contact: 'FMCSA census contact fields (az4n-8mr2)'
}

/** Status letter → plain label. Absence stays absence. */
function statusLabel(raw: string | null | undefined): { text: string; tone: 'neutral' | 'active' | 'inactive' | 'pending' } {
  const code = raw == null ? null : String(raw).trim().toUpperCase()
  if (code === 'A') return { text: 'Active', tone: 'active' }
  if (code === 'I') return { text: 'Inactive', tone: 'inactive' }
  if (code === 'P') return { text: 'Pending', tone: 'pending' }
  if (code) return { text: `Code ${code}`, tone: 'neutral' }
  return { text: 'NOT ON FILE', tone: 'neutral' }
}
const status = computed(() => statusLabel(props.carrier.status))

const authorityActive = (raw: string | null | undefined) => String(raw ?? '').trim().toUpperCase() === 'A'
const isCarrierRole = computed(() => authorityActive(props.carrier.common_auth) || authorityActive(props.carrier.contract_auth))
const isBrokerRole = computed(() => authorityActive(props.carrier.broker_auth))
const showSecondOfficer = computed(() => {
  const second = String(props.carrier.officer_2 ?? '').trim()
  if (!second) return false
  return second.toUpperCase() !== String(props.carrier.officer_1 ?? '').trim().toUpperCase()
})
const bipdLabel = computed(() => {
  const raw = props.carrier.bipd_on_file
  if (raw === null || raw === undefined || String(raw).trim() === '') return ''
  const label = formatInsurance(raw)
  return label === 'Not on filing' ? '' : label
})
function sharedCount(count: number | null | undefined, key: string | null | undefined) {
  return (count ?? 0) > 1 && !!key
}
function matchLabel(count: number | null | undefined) {
  const n = count ?? 0
  return `${n} match${n === 1 ? '' : 'es'}`
}

const { showInactiveFilings } = useDeskSettings()

const crashCategories = computed(() => {
  const c = props.carrier
  const cats: { key: string; label: string; count: number }[] = [
    { key: 'fatal', label: 'Fatal', count: c.crash_fatal },
    { key: 'injury', label: 'Injury', count: c.crash_injury },
    { key: 'tow', label: 'Tow-away', count: c.crash_tow }
  ]
  return cats
})

const hasCrashData = computed(() =>
  crashCategories.value.some(x => x.count !== null && x.count !== undefined))

const equipmentQuery = ref('')
const seriesLabel = ref('')
const seriesCodeShown = ref('')
const seriesRows = ref<{ dot: number; name: string; sightings: number }[] | null>(null)
const seriesError = ref<string | null>(null)
const seriesLoading = ref(false)

function equipmentMatch(text: string): boolean {
  const needle = equipmentQuery.value.trim().toUpperCase()
  if (!needle) return true
  return text.toUpperCase().includes(needle)
}

const drawerModels = computed(() => (props.fleet?.models ?? []).filter(model => equipmentMatch(`${model.make} ${model.model} ${model.series}`)))

/** Compact "LABEL 2 VIN · 3×" line. VINs lead because they are the vehicles; sightings trail. */
function typeLine(list: { label: string; count: number; vins: number | null }[] | null | undefined): string {
  if (list == null) return 'not in this summary'
  if (!list.length) return 'none'
  return list
    .map(x => x.vins == null
      ? `${x.label} ${x.count}×`
      : `${x.label} ${x.vins}${x.count !== x.vins ? ` · ${x.count}×` : ''}`)
    .join('  ·  ')
}
const drawerUnits = computed(() => (props.fleet?.units ?? []).filter(unit => equipmentMatch(`${unitLine(unit)} ${unit.vin} ${unit.recordedMake}`)))
const drawerSeconds = computed(() => (props.fleet?.seconds ?? []).filter(unit => equipmentMatch(`${unitLine(unit)} ${unit.vin} ${unit.recordedMake}`)))

async function openSeries(model: FleetModelBreakdown) {
  if (!model.series) return
  seriesLabel.value = `${model.make} ${model.model}`
  seriesCodeShown.value = model.series
  seriesLoading.value = true
  seriesError.value = null
  seriesRows.value = null
  try {
    const hits = await carriersForVinSeries(model.series)
    const names = await lookupCarrierNames(hits.map(hit => hit.dot))
    seriesRows.value = hits.map(hit => ({ dot: hit.dot, sightings: hit.sightings, name: names.get(hit.dot) || '' }))
  } catch (error) {
    seriesError.value = error instanceof Error ? error.message : String(error)
  } finally {
    seriesLoading.value = false
  }
}

const drawerShippers = computed(() => shipperHits.value ?? shippers.value)

watch(shipperQuery, (value) => {
  window.clearTimeout(shipperSearchTimer)
  const needle = value.trim()
  if (needle.length < 2) {
    shipperHits.value = null
    shipperSearchError.value = null
    return
  }
  const dot = props.carrier.dot
  shipperSearchTimer = window.setTimeout(async () => {
    try {
      const rows = await searchCarrierShippers(dot, needle)
      if (props.carrier.dot === dot && shipperQuery.value.trim() === needle) {
        shipperHits.value = rows
        shipperSearchError.value = null
      }
    } catch (error) {
      if (props.carrier.dot === dot) shipperSearchError.value = error instanceof Error ? error.message : String(error)
    }
  }, 250)
})

/** Inline paired count bar: inspections vs OOS, only meaningful with denominator. */
function barPct(part: number, total: number): number | null {
  if (!total || total <= 0) return null
  return Math.min(100, (part / total) * 100)
}
const vehicleOosPct = computed(() => barPct(vehicleOosF.value.oos, vehicleOosF.value.insp))
const driverOosPct = computed(() => barPct(driverOosF.value.oos, driverOosF.value.insp))

/**
 * Truck/bus counts only shown when PU is on file (real denominator). When PU
 * is null, truck/bus are shown flat without implying they sum to anything.
 */
const puOnFile = computed(() => props.carrier.power_units !== null && props.carrier.power_units !== undefined)
watch(() => [props.carrier.dot, props.loadSecondary] as const, ([dot, ready]) => { if (dot && ready) requestVinSeen(dot) }, { immediate: true })
const vinMark = computed(() => vinSeenMark(props.carrier.dot, props.carrier.power_units))
const trailerMark = computed(() => trailerSeenMark(props.carrier.dot))

function censusAgeMonths(raw: string | null | undefined): number | undefined {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length < 8) return undefined
  const year = Number(digits.slice(0, 4))
  const month = Number(digits.slice(4, 6))
  const day = Number(digits.slice(6, 8))
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return undefined
  const now = new Date()
  let months = (now.getFullYear() - year) * 12 + (now.getMonth() + 1 - month)
  if (now.getDate() < day) months -= 1
  if (months < 0) return undefined
  return months
}

function censusTenure(raw: string | null | undefined): string | undefined {
  const months = censusAgeMonths(raw)
  if (months == null) return undefined
  const years = Math.floor(months / 12)
  const rem = months % 12
  if (years <= 0) return `${months} mo`
  if (rem === 0) return `${years} yr`
  return `${years} yr ${rem} mo`
}

function unitLine(unit: { year: number | null; make: string; model: string }): string {
  const model = unit.model.startsWith('Series ') || unit.model === 'Chassis' || !unit.model ? '' : unit.model
  return [unit.year, unit.make, model].filter(Boolean).join(' ')
}

const oosLoadFailed = computed(() => props.carrier.oos_col_present === false)
const showCompanyBand = computed(() => !props.headless)

/* ------------------------------------------------------------------ */
/* External federal links (always real)                                 */
/* ------------------------------------------------------------------ */
const SAFER_URL = computed(() =>
  `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${props.carrier.dot}`)
const CENSUS_JSON_URL = computed(() =>
  `https://data.transportation.gov/resource/az4n-8mr2.json?dot_number=${props.carrier.dot}`)
</script>

<template>
  <article class="scr-row" :class="{ 'scr-row--details': headless, 'scr-row--panel': panel }" role="group" :aria-label="`Carrier row ${carrier.name || carrier.dot}`">
    <div v-if="!headless" class="scr-header">
      <div class="scr-ids">
        <EntityChip class="scr-company-anchor scr-cmp-main-dot" kind="dot" :value="carrier.dot" :dot="carrier.dot" />
        <EntityChip v-if="carrier.mc != null" kind="mc" :value="carrier.mc" :dot="carrier.dot" />
      </div>
      <div class="scr-status-stack">
        <span class="scr-status" :class="`scr-status--${status.tone}`">{{ status.text }}</span>
        <div v-if="isCarrierRole || isBrokerRole || bipdLabel" class="scr-role-chips">
          <span
            v-if="isCarrierRole"
            class="scr-role scr-role--carrier"
            title="Common or contract authority is Active on the authority filing."
          >Carrier</span>
          <span
            v-if="isBrokerRole"
            class="scr-role scr-role--broker"
            title="Broker authority is Active on the authority filing."
          >Broker</span>
          <span
            v-if="bipdLabel"
            class="scr-role scr-role--bipd"
            title="BIPD amount on the authority filing. Not a coverage opinion."
          >{{ bipdLabel }}</span>
        </div>
      </div>
      <div class="scr-company-heading">
        <div class="scr-insp-block">
          <LastInspPill :date="carrier.last_insp_date" />
          <p
            v-if="historyMix && historyMix.rows"
            class="scr-fleet-note scr-history-under-insp"
            :title="`Inspection history rows for this USDOT. F is a scale. R is the roadside. A row with another facility code is in the row count and not in those two figures.`"
          >
            History file: <b class="scr-mono">{{ historyMix.states.toLocaleString('en-US') }}</b> states · <b class="scr-mono">{{ historyMix.scaleRows.toLocaleString('en-US') }}</b> scale · <b class="scr-mono">{{ historyMix.roadRows.toLocaleString('en-US') }}</b> roadside.
          </p>
        </div>
        <span v-if="cleanStreak !== null && cleanStreak >= 2" class="scr-name-facts">
          <span
            class="scr-clean"
            :title="`${cleanStreak} consecutive inspections from the newest row in the history file have violation total 0 and OOS totals 0. A blank count stops the run.`"
          >{{ cleanStreak }} clean in a row</span>
        </span>
        <div class="scr-names">
          <h2 class="scr-name" :title="headline.title">{{ headline.primary }}<span v-if="diffRow(headline.showLegal ? 'dba_changed' : 'name_changed')" class="scr-git" :title="gitTip(diffRow(headline.showLegal ? 'dba_changed' : 'name_changed'))">{{ gitText(diffRow(headline.showLegal ? 'dba_changed' : 'name_changed')) }}</span></h2>
          <small v-if="headline.showLegal" class="scr-legal" :title="`Legal name on the census filing: ${headline.legal}`">{{ headline.legal }}<span v-if="diffRow('name_changed')" class="scr-git" :title="gitTip(diffRow('name_changed'))">{{ gitText(diffRow('name_changed')) }}</span></small>
        </div>
        <CarrierOosBadge :date="carrier.oos_date" :reason="carrier.oos_reason" :vintage="vintage" :oos-load-failed="oosLoadFailed" />
      </div>
      <slot name="watch" />
      <div class="scr-header-side">
        <span v-if="vintage" class="scr-vintage" :title="`Artifact vintage: ${vintage}`">{{ vintage }}</span>
        <a :href="SAFER_URL" target="_blank" rel="noopener noreferrer" class="scr-link" title="Open official FMCSA SAFER carrier snapshot">
          SAFER <ExternalLink class="w-2.5 h-2.5" />
        </a>
        <a :href="CENSUS_JSON_URL" target="_blank" rel="noopener noreferrer" class="scr-link" title="Raw census JSON for this USDOT">
          census <ExternalLink class="w-2.5 h-2.5" />
        </a>
        <slot name="tools" />

      </div>
    </div>

    <!-- ============ SEMANTIC BODY: company column + horizontal inspection regions ============ -->
    <div class="scr-body" :class="{ 'scr-body--trio': !showCompanyBand }">
      
      <!-- ------------------------------------------------ -->
      <!-- REGION 1 — COMPANY (contact still on the row; filing opens from the row tools) -->
      <!-- ------------------------------------------------ -->
      <section v-if="showCompanyBand" class="scr-region scr-region--company" aria-label="Company contact">
        <div v-if="!headless && (carrier.street || carrier.city)" class="scr-address-line">
          <span class="scr-pair">
            <EntityChip kind="address" :navigate="false" :value="fullAddress" tooltip="Physical address on the census filing" />
            <span v-if="diffRow('street_changed')" class="scr-git" :title="gitTip(diffRow('street_changed'))">{{ gitText(diffRow('street_changed')) }}</span>
            <span v-if="diffRow('city_changed')" class="scr-git" :title="gitTip(diffRow('city_changed'))">{{ gitText(diffRow('city_changed')) }}</span>
            <span v-if="diffRow('st_changed')" class="scr-git" :title="gitTip(diffRow('st_changed'))">{{ gitText(diffRow('st_changed')) }}</span>
            <span v-if="diffRow('zip_changed')" class="scr-git" :title="gitTip(diffRow('zip_changed'))">{{ gitText(diffRow('zip_changed')) }}</span>
            <button
              v-if="sharedCount(carrier.address_carrier_count, carrier.insight_address_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.address_carrier_count} carriers at this address`"
              :title="`${carrier.address_carrier_count} carriers list this address on the census filing.`"
              @click.stop="emit('open-group', { type: 'address', key: carrier.insight_address_key! })"
            >{{ matchLabel(carrier.address_carrier_count) }}<template v-if="showInactiveFilings && carrier.address_inactive_count != null"> · {{ carrier.address_inactive_count }} inactive</template></button>
          </span>
        </div>

        <!-- Contact line — identity and contact live in the company region -->
        <div v-if="!headless || filingDiffs.length || showSecondOfficer" class="scr-contact-line">
          <span v-if="!headless && carrier.phone" class="scr-pair">
            <EntityChip kind="phone" :navigate="false" :value="carrier.phone" tooltip="Phone on the census filing" />
            <span v-if="diffRow('phone_changed')" class="scr-git" :title="gitTip(diffRow('phone_changed'))">{{ gitText(diffRow('phone_changed')) }}</span>
            <button
              v-if="sharedCount(carrier.phone_carrier_count, carrier.insight_phone_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.phone_carrier_count} carriers at this phone`"
              :title="`${carrier.phone_carrier_count} carriers list this phone on the census filing.`"
              @click.stop="emit('open-group', { type: 'phone', key: carrier.insight_phone_key! })"
            >{{ matchLabel(carrier.phone_carrier_count) }}<template v-if="showInactiveFilings && carrier.phone_inactive_count != null"> · {{ carrier.phone_inactive_count }} inactive</template></button>
          </span>
          <span
            v-else-if="!headless"
            class="scr-contact-item scr-absent"
            :title="`${PROVENANCE.contact} — telephone is not on this filing`"
          ><Phone class="w-3 h-3" /><span>NOT ON FILE</span></span>
          <span v-if="!headless && carrier.email" class="scr-pair">
            <EntityChip kind="email" :navigate="false" :value="carrier.email" tooltip="Email on the census filing" />
            <span v-if="diffRow('email_changed')" class="scr-git" :title="gitTip(diffRow('email_changed'))">{{ gitText(diffRow('email_changed')) }}</span>
            <button
              v-if="sharedCount(carrier.email_carrier_count, carrier.insight_email_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.email_carrier_count} carriers at this email`"
              :title="`${carrier.email_carrier_count} carriers list this email on the census filing.`"
              @click.stop="emit('open-group', { type: 'email', key: carrier.insight_email_key! })"
            >{{ matchLabel(carrier.email_carrier_count) }}<template v-if="showInactiveFilings && carrier.email_inactive_count != null"> · {{ carrier.email_inactive_count }} inactive</template></button>
          </span>
          <span
            v-else-if="!headless"
            class="scr-contact-item scr-absent"
            :title="`${PROVENANCE.contact} — email is not on this filing`"
          ><Mail class="w-3 h-3" /><span>NOT ON FILE</span></span>
          <span v-if="(!headless || showSecondOfficer) && carrier.officer_1" class="scr-officer" :title="`${PROVENANCE.contact} — company officers on filing`">
            <User class="w-3.5 h-3.5" />
            <span class="scr-officer-name">{{ carrier.officer_1 }}</span>
            <span v-if="diffRow('officer_1_changed')" class="scr-git" :title="gitTip(diffRow('officer_1_changed'))">{{ gitText(diffRow('officer_1_changed')) }}</span>
            <span v-if="carrier.officer_2" class="scr-officer2">{{ carrier.officer_2 }}</span>
            <span v-if="diffRow('officer_2_changed')" class="scr-git" :title="gitTip(diffRow('officer_2_changed'))">{{ gitText(diffRow('officer_2_changed')) }}</span>
          </span>
          <span
            v-else-if="!headless"
            class="scr-officer scr-absent"
            :title="`${PROVENANCE.contact} — no company officers listed on this filing`"
          ><User class="w-3.5 h-3.5" /><span>OFFICERS NOT ON FILE</span></span>
        </div>
      </section>

      <!-- ------------------------------------------------ -->
      <!-- REGION 2 — TRUCKS (filed PU + vehicle inspections/OOS + historical makes/models) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--trucks" aria-label="Fleet region: filed power units, vehicle inspections, historical equipment observations">
        <header class="scr-headrow">
          <div class="scr-region-title">
            <Truck class="w-3.5 h-3.5 scr-icon-cyan" />
            <span>Fleet</span>
          </div>
          <div class="scr-big" :title="`${PROVENANCE.census} — power_units: filed MCS-150 count`">
            <span class="scr-big-num" :class="puOnFile ? '' : 'scr-absent'">
              <template v-if="puOnFile">{{ formatCount(carrier.power_units) }}</template>
              <template v-else>NOT ON FILE</template>
            </span>
            <span v-if="diffRow('power_units_changed')" class="scr-git" :class="gitClass(diffRow('power_units_changed'))" :title="gitTip(diffRow('power_units_changed'))">{{ gitText(diffRow('power_units_changed')) }}</span>
            <span class="scr-big-label">filed units</span>
          </div>
          <div class="scr-subcounts">
            <span v-if="vinMark" class="scr-subcount" :title="vinMark.title">
              Seen on inspections <b class="scr-mono">{{ vinMark.vinsLabel }}</b> VINs<template v-if="vinMark.pct"> · {{ vinMark.pct }} of filed</template>
            </span>
            <span v-if="trailerMark" class="scr-subcount" :title="trailerMark.title">
              <b class="scr-mono">{{ trailerMark.text }}</b> trailer VINs
            </span>
            <span class="scr-subcount" :title="`${PROVENANCE.census} — truck_units on filing`">
              Truck units <b class="scr-mono">{{ carrier.truck_units ?? 'NOT ON FILE' }}</b>
              <span v-if="diffRow('truck_units_changed')" class="scr-git" :class="gitClass(diffRow('truck_units_changed'))" :title="gitTip(diffRow('truck_units_changed'))">{{ gitText(diffRow('truck_units_changed')) }}</span>
            </span>
            <span class="scr-subcount" :title="`${PROVENANCE.census} — bus_units on filing`">
              Bus units <b class="scr-mono">{{ carrier.bus_units ?? 'NOT ON FILE' }}</b>
              <span v-if="diffRow('bus_units_changed')" class="scr-git" :class="gitClass(diffRow('bus_units_changed'))" :title="gitTip(diffRow('bus_units_changed'))">{{ gitText(diffRow('bus_units_changed')) }}</span>
            </span>
            <span v-if="vehiclePerUnit != null" class="scr-subcount" title="Vehicle inspections in the 24-month safety file divided by power units on the MCS-150 filing. It is not a utilization measure.">
              Per filed unit <b class="scr-mono">{{ vehiclePerUnit }}</b>
            </span>
            <span class="scr-subcount" title="FMCSA census mcs150_mileage for mcs150_mileage_year. The current census row stores this pair. The year can be older than the MCS-150 date. It is not an odometer.">
              Reported miles <b class="scr-mono">{{ formatCount(carrier.mcs150_mileage, 'NOT ON FILE') }}</b>
              <span v-if="diffRow('mcs150_mileage_changed')" class="scr-git" :class="gitClass(diffRow('mcs150_mileage_changed'))" :title="gitTip(diffRow('mcs150_mileage_changed'))">{{ gitText(diffRow('mcs150_mileage_changed')) }}</span>
              <template v-if="carrier.mcs150_mileage != null && carrier.mcs150_mileage_year"> · {{ carrier.mcs150_mileage_year }}</template>
              <span v-if="diffRow('mcs150_mileage_year_changed')" class="scr-git" :title="gitTip(diffRow('mcs150_mileage_year_changed'))">{{ gitText(diffRow('mcs150_mileage_year_changed')) }}</span>
            </span>
            <span class="scr-subcount" title="Census add_date. Day this USDOT was added to the census. Not an authority grant and not continuous active authority.">
              Registered <b class="scr-mono">{{ formatDate(carrier.add_date) }}</b><template v-if="censusTenure(carrier.add_date)"> · {{ censusTenure(carrier.add_date) }}</template>
            </span>
          </div>
        </header>



        <div class="scr-split" :class="{ 'is-solo': !fleet }">
          <div v-if="fleet" class="scr-fleet-meta" :title="`${PROVENANCE.fleet} — one row per vehicle written down at a roadside stop. The same VIN counts again at every stop. This is not the 24-month inspection total and not the MCS-150 power-unit count.`">
            <span><b class="scr-mono">{{ fleet.totalUnitsInspected }}</b> roadside sightings</span>
            <span><b class="scr-mono">{{ fleet.distinctVins }}</b> distinct VINs</span>
          </div>
        <div class="scr-insp">
          <div class="scr-insp-head">
            <span>Vehicle inspections · last 24 months</span>
            <b class="scr-mono">{{ formatCount(carrier.vehicle_insp) }}</b>
          </div>
          <div
            v-if="vehicleOosPct !== null"
            class="scr-frac"
            :title="`${vehicleOosF.oos} vehicle OOS results across ${vehicleOosF.insp} inspections in the last 24 months (${PROVENANCE.insp}). Federal recorded rate ${formatRate(carrier.vehicle_oos_rate)}.`"
          >
          <span class="scr-oos-count">OOS {{ vehicleOosF.oos }}</span>
            <div class="scr-frac-bar">
              <div class="scr-frac-fill" :style="{ width: vehicleOosPct + '%' }" />
            </div>
            <span class="scr-frac-text">
        
              <span class="scr-oos-rate">{{ formatRate(carrier.vehicle_oos_rate) }}</span>
            </span>
          </div>
          <div v-else class="scr-frac scr-frac--nodata">
            <span>Vehicle OOS {{ formatCount(carrier.vehicle_oos) }} — no inspection denominator on file</span>
          </div>
          <p v-if="ratePlaces?.vehicle" class="scr-fleet-note" :title="`Place ${ratePlaces.vehicle.place} of ${ratePlaces.vehicle.carriers} filings with at least 5 vehicle inspections in this 24-month file. Place 1 is the lowest recorded vehicle out-of-service rate.`">
            Place <b class="scr-mono">{{ ratePlaces.vehicle.place.toLocaleString('en-US') }}</b> of {{ ratePlaces.vehicle.carriers.toLocaleString('en-US') }} by recorded vehicle out-of-service rate.
          </p>
        </div>
        <div v-if="fleet" class="scr-sightings">
          <div v-if="fleet.makes.length || fleet.models.length" class="scr-rank-cols" :title="`${PROVENANCE.fleet} — ranked by distinct 17-character VINs, then roadside sightings. A count is stops, not trucks held.`">
            <div class="scr-rank-col">
              <span class="scr-rank-head">Makes</span>
              <div
                v-for="m in fleet.makes.slice(0, 5)"
                :key="'mk-' + m.make"
                class="scr-rank-row"
                :title="m.vins == null ? `${m.make}: ${m.count} roadside sightings` : `${m.make}: ${m.vins} distinct VIN${m.vins === 1 ? '' : 's'} across ${m.count} roadside sighting${m.count === 1 ? '' : 's'}. Same VIN counted at each stop.`"
              >
                <span class="scr-rank-label">{{ m.make }}</span>
                <b class="scr-mono">{{ m.vins ?? m.count }}<small v-if="m.vins != null && m.count !== m.vins"> · {{ m.count }}×</small><small v-else-if="m.vins == null"> sightings</small></b>
              </div>
            </div>
            <div class="scr-rank-col">
              <span class="scr-rank-head">Models</span>
              <div
                v-for="m in fleet.models.slice(0, 5)"
                :key="'md-' + m.make + '::' + m.model"
                class="scr-rank-row"
                :title="m.vins == null ? `${m.make} ${m.model}: ${m.count} roadside sightings` : `${m.make} ${m.model}: ${m.vins} distinct VIN${m.vins === 1 ? '' : 's'} across ${m.count} roadside sighting${m.count === 1 ? '' : 's'}. Same VIN counted at each stop.`"
              >
                <span class="scr-rank-label">{{ m.make }} {{ m.model }}</span>
                <b class="scr-mono">{{ m.vins ?? m.count }}<small v-if="m.vins != null && m.count !== m.vins"> · {{ m.count }}×</small><small v-else-if="m.vins == null"> sightings</small></b>
              </div>
            </div>
          </div>
        </div>
        </div>

        <div class="scr-fleet">
          <span v-if="fleetLoading" class="scr-fleet-loading">
            <RefreshCw class="w-3 h-3 scr-spin" />
            <span>Loading…</span>
          </span>

          <div v-if="fleetError" :class="fleetError.startsWith('This snapshot') ? 'scr-fleet-note' : 'scr-fleet-error'">
            <AlertTriangle v-if="!fleetError.startsWith('This snapshot')" class="w-3 h-3" />
            <span>{{ fleetError }}</span>
          </div>

          <template v-if="fleet">
            <button
              type="button"
              class="scr-fleet-btn"
              title="Roadside sightings in the loaded window. A count is stops, not trucks held, and it is not the 24-month inspection total or the filed fleet. The list opens beside the card."
              @click="listDrawer = 'models'"
            >
              Equipment details
              <b class="scr-mono">{{ fleet.models.length }}</b> model<template v-if="fleet.models.length !== 1">s</template>
              <template v-if="fleet.units !== null"> · <b class="scr-mono">{{ fleet.units.length }}</b> power unit<template v-if="fleet.units.length !== 1">s</template></template>
            </button>
          <button v-if="sharedHits.length" type="button" class="scr-fleet-btn" title="The same equipment string on an inspection under another USDOT. The list opens beside the card. A shared string is not a link between the companies." @click="listDrawer = 'shared'">
            Same VIN elsewhere <b class="scr-mono">{{ sharedHits.length }}</b>
          </button>
          </template>
          <div v-else-if="fleetLoaded && !fleet && !fleetError" class="scr-fleet-note scr-fleet-note--ok">
            No historical unit records returned for this window.
          </div>
          <div v-else-if="fleetSummaryNote && !fleetLoading && !fleet && !fleetLoaded && !fleetError" class="scr-fleet-note scr-absent">
            <template v-if="fleetSummaryNote === 'capped'">Fleet summary unavailable: this carrier has more roadside sightings than the summary window caps. Load historical equipment to read its units.</template>
            <template v-else-if="fleetSummaryNote === 'stale'">Fleet summary unavailable: the summary was built for a different window. Load historical equipment to read its units.</template>
            <template v-else-if="fleetSummaryNote === 'unverified'">Fleet summary unavailable: its provenance receipt does not match this generation. Load historical equipment to read its units.</template>
            <template v-else-if="fleetSummaryNote === 'missing'">Fleet summary unavailable: this generation has no summary file. Load historical equipment to read its units.</template>
            <template v-else-if="fleetSummaryNote === 'server'">Fleet summary not read: the shared server gave no verified answer for this record. Load historical equipment to read its units.</template>
            <button
              type="button"
              class="scr-fleet-btn"
              :title="`${PROVENANCE.fleet} — read historical roadside unit records for USDOT ${carrier.dot}`"
              @click="emit('load-fleet')"
            >
              <RefreshCw class="w-3 h-3" />
              <span>Load historical equipment</span>
            </button>
          </div>
        </div>
      </section>

      <!-- ------------------------------------------------ -->
      <!-- REGION 3 — DRIVERS (filed count + driver inspections/OOS) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--drivers" aria-label="Drivers region: filed driver counts and driver inspections">
        <header class="scr-headrow">
          <div class="scr-region-title">
            <Users class="w-3.5 h-3.5" />
            <span>Drivers</span>
          </div>
          <div class="scr-big" :title="`${PROVENANCE.census} — drivers: filed driver count on MCS-150`">
            <span class="scr-big-num">{{ formatCount(carrier.drivers) }}</span>
            <span v-if="diffRow('drivers_changed')" class="scr-git" :class="gitClass(diffRow('drivers_changed'))" :title="gitTip(diffRow('drivers_changed'))">{{ gitText(diffRow('drivers_changed')) }}</span>
            <span class="scr-big-label">filed drivers</span>
          </div>
          <div class="scr-subcounts">
            <span class="scr-subcount people" :title="`${PROVENANCE.census} — total_cdl is a separate MCS-150 field from total drivers. Non-CDL drivers exist, and the two numbers are not required to add up.`">
              CDL holders <b class="scr-mono">{{ formatCount(carrier.total_cdl, 'NOT ON FILE') }}</b>
              <span v-if="diffRow('cdl_drivers_changed')" class="scr-git" :class="gitClass(diffRow('cdl_drivers_changed'))" :title="gitTip(diffRow('cdl_drivers_changed'))">{{ gitText(diffRow('cdl_drivers_changed')) }}</span>
            </span>
            <span class="scr-subcount" :title="`${PROVENANCE.census} — intrastate_drivers on filing`">
              Intrastate <b class="scr-mono">{{ formatCount(carrier.intrastate_drivers, 'NOT ON FILE') }}</b>
              <span v-if="diffRow('intrastate_drivers_changed')" class="scr-git" :class="gitClass(diffRow('intrastate_drivers_changed'))" :title="gitTip(diffRow('intrastate_drivers_changed'))">{{ gitText(diffRow('intrastate_drivers_changed')) }}</span>
            </span>
          </div>
        </header>

        <!-- Driver inspections / OOS — directly under the driver counts -->
        <div class="scr-insp">
          <div class="scr-insp-head">
            <span>Driver inspections · last 24 months</span>
            <b class="scr-mono">{{ formatCount(carrier.driver_insp) }}</b>
          </div>
          <div
            v-if="driverOosPct !== null"
            class="scr-frac"
            :title="`${driverOosF.oos} driver OOS results across ${driverOosF.insp} inspections in the last 24 months (${PROVENANCE.insp}). Federal recorded rate ${formatRate(carrier.driver_oos_rate)}.`"
          >
          <span class="scr-oos-count">OOS {{ driverOosF.oos }}</span>
            <div class="scr-frac-bar">
              <div class="scr-frac-fill scr-frac-fill--driver" :style="{ width: driverOosPct + '%' }" />
            </div>
            <span class="scr-frac-text">

              <span class="scr-oos-rate">{{ formatRate(carrier.driver_oos_rate) }}</span>
            </span>
          </div>
          <div v-else class="scr-frac scr-frac--nodata">
            <span>Driver OOS {{ formatCount(carrier.driver_oos) }} — no inspection denominator on file</span>
          </div>
          <p v-if="ratePlaces?.driver" class="scr-fleet-note" :title="`Place ${ratePlaces.driver.place} of ${ratePlaces.driver.carriers} filings with at least 5 driver inspections in this 24-month file. Place 1 is the lowest recorded driver out-of-service rate.`">
            Place <b class="scr-mono">{{ ratePlaces.driver.place.toLocaleString('en-US') }}</b> of {{ ratePlaces.driver.carriers.toLocaleString('en-US') }} by recorded driver out-of-service rate.
          </p>
        </div>
        <div class="scr-shippers" aria-label="Shipper names observed in bills of lading">
          <span class="scr-models-title" title="Names recorded on historical inspection BOL fields; not verified current customers or a complete commercial network.">BOL shipper observations</span>
          <span v-if="!loadSecondary" class="scr-fleet-note">Load full record details to see shipper observations.</span>
          <span v-else-if="shippersLoading" class="scr-fleet-note">Loading…</span>
          <span v-else-if="shippersError" role="alert" class="scr-fleet-error">{{ shippersError }}</span>
          <div v-else-if="shippers.length" class="scr-shipper-chips">
            <button type="button" @click="emit('open-shipper', shipper.shipper)" v-for="shipper in shippers.slice(0, LIST_PREVIEW)" :key="shipper.shipper" class="scr-shipper-chip" :title="`${shipper.loads} recorded BOL observations · latest ${inspectionDate(shipper.lastDate)} · historical, not a current-customer assertion`">{{ shipper.shipper }} <b>{{ shipper.loads }}</b></button>
            <button type="button" class="scr-toggle-inline" @click="listDrawer = 'shippers'">{{ shippers.length > LIST_PREVIEW ? `+${shippers.length - LIST_PREVIEW} more` : 'Search names' }}</button>
          </div>
          <span v-else class="scr-fleet-note">No BOL shipper names returned.</span>
          <p v-if="shipperShare && shipperSharePct != null" class="scr-fleet-note" :title="`${shipperShare.loads.toLocaleString('en-US')} of ${shipperShare.namedLoads.toLocaleString('en-US')} named shipper rows in the history file. A blank shipper is not in the denominator. This is not a customer list.`">
            {{ shipperShare.shipper }} is <b class="scr-mono">{{ shipperSharePct }}%</b> of named shipper rows.
          </p>
        </div>
      </section>

      <!-- ------------------------------------------------ -->
      <!-- REGION 4 — EVENTS (slim: crashes + hazmat) -->
      <!-- ------------------------------------------------ -->
      <section ref="eventsBlock" class="scr-region scr-region--events" :class="{ 'is-jumped': jump?.kind === 'crash' }" aria-label="Events region: crash involvements and hazmat inspections">
        <header class="scr-headrow">
          <div class="scr-region-title">
            <Siren class="w-3.5 h-3.5" />
            <span>Events</span>
          </div>
          <div class="scr-big scr-big--slim" :title="`${PROVENANCE.crash} — reported crash involvements on public highways, no fault determination`">
            <span class="scr-big-num">{{ formatCount(carrier.crash_total) }}</span>
            <span class="scr-big-label">reported crashes</span>
          </div>
          <div v-if="hasCrashData" class="scr-subcounts">
            <span
              v-for="cat in crashCategories"
              :key="cat.key"
              class="scr-subcount"
              :title="`${cat.label} involvements — ${PROVENANCE.crash}. Severity categories are non-mutually exclusive.`"
            >
              {{ cat.label }} <b class="scr-mono">{{ formatCount(cat.count, 'NOT ON FILE') }}</b>
            </span>
            <span v-if="carrier.crash_older != null" class="scr-subcount" title="Crash-file rows with a report date older than the 731-day window. They are not part of the 24-month count.">
              Older than 24 months <b class="scr-mono">{{ formatCount(carrier.crash_older) }}</b>
            </span>
            <span v-if="carrier.last_crash_date" class="scr-crash-last" :title="`Most recent crash involvement on the crash file (${PROVENANCE.crash}). A later inspection is a different event.`">last crash {{ formatDate(carrier.last_crash_date) }}</span>
          </div>
          <span v-else class="scr-frac scr-frac--nodata">Crash severity detail not on file</span>
        </header>

        <div class="scr-event-cols">
          <div class="scr-stat" :title="`${PROVENANCE.insp} — all recorded inspection events and violations over the window`">
            <span>Inspections</span>
            <b class="scr-mono">{{ formatCount(carrier.insp_total) }}</b>
            <span>Violations</span>
            <b class="scr-mono">{{ formatCount(carrier.viol_total) }}</b>
          </div>
          <div class="scr-stat" :title="`${PROVENANCE.insp} — hazmat inspections and hazmat out-of-service results over the 24-month window`">
            <span>Hazmat</span>
            <b class="scr-mono">{{ formatCount(carrier.hazmat_insp, 'NOT ON FILE') }}</b>
            <span title="Hazmat out-of-service results over the same window">OOS</span>
            <b class="scr-mono">
              {{ formatCount(carrier.hazmat_oos, 'NOT ON FILE') }}
              <span
                v-if="carrier.hazmat_insp > 0"
                class="scr-pair-rate"
                :title="`Federal recorded rate: ${formatRate(carrier.hazmat_oos_rate)} (source rate, denominator ${carrier.hazmat_insp})`"
              >{{ formatRate(carrier.hazmat_oos_rate) }}</span>
            </b>
          </div>
        </div>

        <!-- Last inspection anchor -->
        <div class="scr-events-foot" title="Inspections, violations, hazmat, and hazmat OOS in the boxes above are the 731-day safety file. Last inspection is the newest date in that file.">
          <span><Clock class="w-3 h-3" /> last inspection {{ formatDate(carrier.last_insp_date) }}</span>
          <span class="scr-events-window">last 24 months</span>
        </div>
      </section>
    </div>

    <div v-if="filingSteps.length" class="scr-diffs" aria-label="Latest filing changes">
      <span class="scr-diffs-head">Filing changes <small>latest {{ filingSteps.length }}</small></span>
      <ol>
        <li v-for="row in filingSteps" :key="row.change_id" :title="`${row.description} Observed ${filingObserved(row.first_observed_at)}.`">
          <span class="label">{{ filingLabel(row) }}</span>
          <span class="pair">
            <span class="was">{{ filingShown(row.old_value) }}</span>
            <span class="now">{{ filingShown(row.new_value) }}</span>
          </span>
          <span class="delta" :class="{ up: filingSignedStep(row).startsWith('+'), down: filingSignedStep(row).startsWith('-') }">{{ filingSignedStep(row) }}</span>
          <span class="seen">{{ filingObserved(row.first_observed_at) }}</span>
        </li>
      </ol>
    </div>

    <CategoryGapChips size="expanded" :carrier="carrier" :market="market" />
    <InspectionPulse :dot="carrier.dot" :places="loadSecondary" @select-window="onPulseWindow">
      <template v-if="loadSecondary" #lead>
        <button
          type="button"
          class="scr-groups-btn"
          title="Experimental. Opens the monthly SMS input for this USDOT. Each group belongs to one BASIC on that file. The inspection rows below read the MCMIS violation file. The seven cells above are a different count, and Crash is not a violation group."
          @click="groupsOpen = true"
        >SMS groups</button>
      </template>
    </InspectionPulse>
    <ViolationGroupsModal :open="groupsOpen" :dot="carrier.dot" @close="groupsOpen = false" />
    <p v-if="historyMix && historyMix.rows" class="scr-fleet-note" :title="`Inspection history rows for this USDOT. F is a scale. R is the roadside. A row with another facility code is in the row count and not in those two figures.`">
      History file: <b class="scr-mono">{{ historyMix.states.toLocaleString('en-US') }}</b> states · <b class="scr-mono">{{ historyMix.scaleRows.toLocaleString('en-US') }}</b> scale · <b class="scr-mono">{{ historyMix.roadRows.toLocaleString('en-US') }}</b> roadside.
    </p>
    <p v-if="citedSection" class="scr-fleet-note" :title="`Experimental. Most-cited section text on the monthly SMS input 8mt8-2mdr for this USDOT. ${citedSection.cites.toLocaleString('en-US')} citation rows. Inspection rows use the MCMIS violation file. This is not the 24-month safety file.`">
      SMS most-cited section: {{ citedSection.section }} · <b class="scr-mono">{{ citedSection.cites.toLocaleString('en-US') }}</b> citation rows.
    </p>
    <section class="scr-recent" aria-label="Inspections">
      <p v-if="inspectionsError" role="alert">{{ inspectionsError }}</p>
      <CarrierDashboard v-else :load-extras="loadSecondary" :carrier="carrier" :inspections="inspections" :insp-loading="inspectionsLoading" :inspection-total="inspectionTotal" :inspection-page="inspectionPage" :inspection-page-size="inspectionPageSize" :inspection-query="inspectionQuery" :inspection-filters="inspectionFilters" :inspection-states="inspectionStates" :inspection-states-error="inspectionStatesError" :focus-query="focusQuery" :focus-ymd="jump?.kind === 'inspection' ? jumpYmd : null" :focus-token="jump?.kind === 'inspection' ? jump.token : 0" :window-start="pulseWindow?.start ?? null" :window-end="pulseWindow?.end ?? null" @select-window="onPulseWindow" @docket-page="emit('docket-page', $event)" @docket-query="emit('docket-query', $event)" @docket-filters="emit('docket-filters', $event)" />
      <SideListDrawer
        :open="listDrawer === 'models'"
        title="Equipment on those sightings"
        note="Distinct VINs first; the × count is stops for the same VIN. Not ownership and not the filed fleet."
        @close="listDrawer = null"
      >
        <input v-model="equipmentQuery" type="search" class="scr-drawer-search" placeholder="Filter models and VINs" aria-label="Filter models and VINs">
        <p v-if="seriesLoading" class="scr-fleet-note">Reading roadside rows for {{ seriesLabel }}…</p>
        <p v-else-if="seriesError" role="alert" class="scr-fleet-error">{{ seriesError }}</p>
        <div v-else-if="seriesRows" class="scr-drawer-list">
          <p class="scr-units-title">{{ seriesLabel }} · series {{ seriesCodeShown }} · top {{ seriesRows.length }} USDOTs by roadside rows</p>
          <NuxtLink
            v-for="hit in seriesRows"
            :key="hit.dot"
            :to="`/?q=${hit.dot}`"
            class="scr-drawer-row"
          >
            <span>{{ hit.name || 'Name not in this census file' }} <small class="scr-mono">{{ hit.dot }}</small></span>
            <b>{{ hit.sightings.toLocaleString('en-US') }}</b>
          </NuxtLink>
        </div>
        <p class="scr-units-title">Types</p>
        <div class="scr-fleet-types scr-fleet-types--drawer">
          <div class="scr-ft-row"><span>Roadside</span><b>{{ typeLine(fleet?.roadsideTypes) }}</b></div>
          <div class="scr-ft-row"><span>NHTSA type</span><b>{{ typeLine(fleet?.decodedVehicleTypes) }}</b></div>
          <div class="scr-ft-row"><span>NHTSA body</span><b>{{ typeLine(fleet?.decodedBodyClasses) }}</b></div>
        </div>
        <p class="scr-units-title">Models</p>
        <div class="scr-drawer-list">
          <div v-for="m in drawerModels" :key="m.make + '--' + m.model" class="scr-drawer-row">
            <a
              :href="googleImagesSearchUrl(m.make, m.model) || undefined"
              target="_blank"
              rel="noopener noreferrer"
            >{{ m.make }} {{ m.model }}</a>
            <span class="scr-drawer-actions">
              <button v-if="m.series" type="button" @click="openSeries(m)">Carriers</button>
              <b :title="m.vins == null ? `${m.count} roadside sightings` : `${m.vins} distinct VIN${m.vins === 1 ? '' : 's'} · ${m.count} roadside sighting${m.count === 1 ? '' : 's'}`">{{ m.vins ?? m.count }}<small v-if="m.vins != null && m.count !== m.vins"> · {{ m.count }}×</small></b>
            </span>
          </div>
        </div>
        <p class="scr-units-title">Power units</p>
        <p v-if="fleetLoading && !fleet?.units" class="scr-fleet-note">Loading unit details…</p>
        <p v-else-if="fleetError && !fleet?.units" role="alert" class="scr-fleet-error">{{ fleetError }} <button type="button" @click="emit('load-fleet')">Retry</button></p>
        <p v-else-if="fleetLoaded && !fleet" class="scr-fleet-note">No unit records returned for this window.</p>
        <p v-else-if="!fleet?.units" class="scr-fleet-note">Unit details not loaded. <button type="button" @click="emit('load-fleet')">Load details</button></p>
        <p v-else-if="!drawerUnits.length" class="scr-fleet-note">No power units match this view.</p>
        <div v-else class="scr-drawer-list">
          <div v-for="unit in drawerUnits" :key="'pu-' + unit.vin" class="scr-drawer-row scr-drawer-unit">
            <span><b>{{ unitLine(unit) }}</b><small class="scr-mono">{{ unit.vin }}</small></span>
            <b>{{ unit.sightings }}<template v-if="unit.latest"> · {{ unit.latest }}</template></b>
          </div>
        </div>
        <p class="scr-units-title">Second unit on the same stop</p>
        <p class="scr-fleet-note">Written on an inspection under this USDOT. This list does not name other carriers.</p>
        <p v-if="fleetLoading && !fleet?.seconds" class="scr-fleet-note">Loading second-unit details…</p>
        <p v-else-if="fleetError && !fleet?.seconds" role="alert" class="scr-fleet-error">{{ fleetError }}</p>
        <p v-else-if="fleetLoaded && !fleet" class="scr-fleet-note">No unit records returned for this window.</p>
        <p v-else-if="!fleet?.seconds" class="scr-fleet-note">Second-unit details not loaded.</p>
        <p v-else-if="!drawerSeconds.length" class="scr-fleet-note">No second units match this view.</p>
        <div v-else class="scr-drawer-list">
          <div v-for="unit in drawerSeconds" :key="'tr-' + unit.vin" class="scr-drawer-row scr-drawer-unit">
            <span><b>{{ unitLine(unit) || unit.recordedMake || 'Second unit' }}</b><small class="scr-mono">{{ unit.vin }}</small></span>
            <b>{{ unit.sightings }}<template v-if="unit.latest"> · {{ unit.latest }}</template></b>
          </div>
        </div>
      </SideListDrawer>
      <SideListDrawer
        :open="listDrawer === 'shippers'"
        title="BOL shipper observations"
        note="Names are ranked by how many inspection rows carry that text. A name on one report can sit far down the list. Search reads the published shipper file for this USDOT."
        @close="listDrawer = null"
      >
        <input v-model="shipperQuery" type="search" class="scr-drawer-search" placeholder="Search recorded names" aria-label="Search recorded shipper names">
        <p v-if="shipperSearchError" role="alert" class="scr-fleet-error">{{ shipperSearchError }}</p>
        <p v-else-if="shipperHits && !shipperHits.length" class="scr-fleet-note">No recorded name matches that text.</p>
        <div class="scr-drawer-list">
          <button
            v-for="shipper in drawerShippers"
            :key="shipper.shipper"
            type="button"
            class="scr-drawer-row"
            @click="emit('open-shipper', shipper.shipper)"
          >
            <span>{{ shipper.shipper }}</span>
            <b :title="`Latest ${inspectionDate(shipper.lastDate)}`">{{ shipper.loads }}</b>
          </button>
        </div>
      </SideListDrawer>
      <SideListDrawer
        :open="listDrawer === 'shared'"
        title="Same VIN on other USDOTs"
        note="A shared VIN is the same equipment string on two inspections. Trailers get dropped, trucks get sold, and a bad string repeats. It is not a link between the companies."
        @close="listDrawer = null"
      >
        <div class="scr-drawer-list">
          <div v-for="hit in sharedHits" :key="hit.vin + hit.dot" class="scr-drawer-row scr-drawer-unit">
            <span><b class="scr-mono">{{ hit.vin }}</b><small>USDOT {{ hit.dot }}<template v-if="hit.name"> · {{ hit.name }}</template></small></span>
            <b>{{ hit.rows }} {{ hit.rows === 1 ? 'row' : 'rows' }}<template v-if="hit.firstDate && hit.lastDate"><br>{{ hit.firstDate }}–{{ hit.lastDate }}</template></b>
          </div>
        </div>
      </SideListDrawer>
    </section>
    <!-- ============ FOOTER: raw record + vintage ============ -->
    <footer class="scr-footer">
      <button
        type="button"
        class="scr-toggle"
        :aria-expanded="rawJsonOpen"
        @click="rawJsonOpen = !rawJsonOpen"
      >
        <FileJson class="w-3 h-3" />
        <span>{{ rawJsonOpen ? 'Hide raw record' : 'Raw record (JSON)' }}</span>
        <component :is="rawJsonOpen ? ChevronUp : ChevronDown" class="w-3 h-3" />
      </button>
      <span v-if="vintage" class="scr-footer-vintage" :title="`Artifact vintage of this row's dataset: ${vintage}`">vintage {{ vintage }}</span>
      <span class="scr-footer-src" title="Derived locally via DuckDB from published parquet artifacts">local DuckDB · no backend</span>
      <div v-if="rawJsonOpen" class="scr-rawjson-wrap">
        <pre class="scr-rawjson">{{ rawJson }}</pre>
      </div>
    </footer>
  </article>
</template>

<!-- ======================================================================= -->
<!-- Scoped CSS only — graphite/emerald, dense, no external dependencies      -->
<!-- ======================================================================= -->
<style scoped>
.scr-groups-btn {
  border: 1px solid #d6e2e6;
  background: var(--omc-surface);
  color: var(--omc-ink);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
  cursor: pointer;
}
.scr-groups-btn:hover { background: var(--omc-chart-soft); }
.scr-row {
  --scr-bg: var(--omc-slate-50);
  --scr-border: var(--omc-slate-200);
  --scr-text: #1e293b;
  --scr-muted: var(--omc-slate-500);
  --scr-faint: #536575;
  --scr-accent: #059669;
  --scr-accent-soft: #ecfdf5;
  --scr-absent: #a8b3c2;

  background: var(--scr-bg);
  border: 1px solid var(--scr-border);
  border-radius: 10px;
  color: var(--scr-text);
  font-size: 11px;
  line-height: 1.35;
  overflow: hidden;
}
.scr-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
.scr-absent { color: var(--scr-absent); font-size: 11px; letter-spacing: 0.03em; }

/* ---------- header ---------- */
.scr-header {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; flex-wrap: wrap;
  padding: 7px 10px 5px;
  border-bottom: 1px solid var(--scr-border);
  background: linear-gradient(180deg, var(--omc-surface) 0%, #fbfcfd 100%);
}
.scr-header-main { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.scr-company-heading { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; min-width: 0; }
.scr-insp-block {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  flex: 1 0 100%;
  min-width: 0;
}
.scr-insp-block :deep(.last-insp) {
  margin-top: -2px;
  line-height: 1.05;
}
.scr-history-under-insp {
  margin: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scr-name-facts { display: flex; flex-wrap: wrap; gap: 3px; flex: 1 0 100%; }
.scr-clean {
  display: inline-flex; align-items: center; padding: 1px 5px; border-radius: 999px;
  border: 1px solid #b7e4c7; background: #f3fbf6; color: #1f6b45;
  font-size: 10px; font-weight: 650; font-variant-numeric: tabular-nums; line-height: 1.3; white-space: nowrap;
}
.scr-dot {
  display: inline-flex; align-items: center; gap: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px; font-weight: 700; color: var(--scr-text);
  background: transparent; border: 1px solid var(--scr-border);
  padding: 1px 7px; border-radius: 6px; cursor: pointer;
}
.scr-dot:hover { background: #f1f5f9; }
.scr-dot svg { color: var(--scr-faint); }
.scr-names {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  min-width: 0;
  max-width: 100%;
}
.scr-legal {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #7a8793;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.2;
}
.scr-detail-clip {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.scr-name {
  font-size: 18px; font-weight: 750; letter-spacing: -0.02em;
  color: var(--scr-text); margin: 0; min-width: 0;
  line-height: 1.2; white-space: normal;
  max-width: none;
}
.scr-watch { display: inline-flex; align-items: center; border: 0; background: transparent; padding: 0; cursor: pointer; }
.scr-status {
  font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
  padding: 1px 6px; border-radius: 999px; border: 1px solid var(--scr-border);
  background: #f1f5f9; color: var(--scr-muted); white-space: nowrap;
}
.scr-status--active { background: var(--scr-accent-soft); color: var(--scr-accent); border-color: #a7f3d0; }
.scr-status--inactive { background: #fffbeb; color: #b45309; border-color: #fde68a; }
.scr-status--pending { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
.scr-status-stack { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; flex: 0 0 auto; align-self: center; }
.scr-role-chips { display: flex; flex-wrap: wrap; gap: 3px; }
.scr-role { font-size: 10px; font-weight: 750; letter-spacing: 0.02em; line-height: 1.35; padding: 1px 6px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
.scr-role--carrier { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
.scr-role--broker { background: #eff6ff; color: #1e3a8a; border-color: #bfdbfe; }
.scr-role--bipd { background: var(--omc-slate-50); color: var(--omc-slate-700); border-color: var(--omc-slate-200); font-variant-numeric: tabular-nums; }
.scr-pair { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; }
.scr-share {
  display: inline-flex; align-items: center; justify-content: center;
  height: 18px; min-height: 18px; padding: 0 6px;
  border: 1px solid var(--omc-warn-line); border-radius: 999px;
  background: var(--omc-warn-bg); color: var(--omc-warn);
  font-size: 10px; font-weight: 750; font-variant-numeric: tabular-nums; line-height: 1;
  white-space: nowrap; cursor: pointer; flex: 0 0 auto;
}
.scr-share:hover { background: #fff1cc; border-color: #e0b84a; }
.scr-mc {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--scr-muted); white-space: nowrap;
}
.scr-header-side { display: flex; align-items: center; gap: 8px; flex-shrink: 0; margin-left: auto; }
.scr-ids { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; flex: 0 0 auto; }
.scr-header-side :deep(button) { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; background: transparent; color: #126c61; cursor: pointer; }
.scr-header-side :deep(button:hover) { background: #e7f3f1; border-radius: 6px; }
.scr-link {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; font-weight: 600; color: var(--scr-accent);
  text-decoration: none; cursor: pointer;
}
.scr-link:hover { text-decoration: underline; }
.scr-vintage {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--scr-faint); white-space: nowrap;
}

/* ---------- contact line ---------- */
.scr-contact-line {
  display: flex; align-items: center; gap: 4px 14px; flex-wrap: wrap;
  padding: 4px 10px;
  border-bottom: 1px solid var(--scr-border);
  background: #fbfcfd;
  color: var(--scr-muted); font-size: 11px;
}
.scr-contact-item { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.scr-contact-item svg { color: var(--scr-faint); flex-shrink: 0; }
.scr-contact-item .scr-mono { color: var(--omc-slate-700); font-size: 11px; }
.scr-shared {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px; font-weight: 700; color: #b45309;
  background: #fffbeb; border: 1px solid #fde68a;
  padding: 0 4px; border-radius: 999px;
}
.scr-officer {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 0 100%;
  margin: 6px 0 2px;
  padding: 4px 0 4px 8px;
  border-left: 3px solid var(--omc-num-drivers);
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.01em;
  color: var(--omc-num-drivers);
}
.scr-officer svg { color: var(--omc-num-drivers); flex-shrink: 0; }
.scr-officer2 { color: var(--omc-num-drivers); font-size: 13px; font-weight: 650; }
.scr-contact-item.scr-absent svg { opacity: 0.4; }

/* ---------- body regions ---------- */
.scr-body {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--scr-border);
  align-items: stretch;
}
@media (max-width: 1100px) {
  .scr-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
.scr-row--panel .scr-body,
.scr-row--panel .scr-body.scr-body--trio { grid-template-columns: 1fr; }
.scr-row:not(.scr-row--panel) .scr-body.scr-body--trio { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 700px) {
  .scr-body,
  .scr-row--panel .scr-body,
  .scr-row--panel .scr-body.scr-body--trio,
  .scr-row:not(.scr-row--panel) .scr-body.scr-body--trio { grid-template-columns: minmax(0, 1fr); }
}
.scr-row--panel ol.scr-fleet-note {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
}
.scr-row--panel ol.scr-fleet-note li { white-space: normal; }
.scr-region {
  background: var(--scr-bg);
  padding: 8px 10px 10px;
  min-width: 0;
  height: 100%;
  display: flex; flex-direction: column; gap: 7px;
}
.scr-region--trucks { border-left: 3px solid #0e7490; }
.scr-region--drivers { border-left: 3px solid var(--scr-accent); }
.scr-region--events { border-left: 3px solid #536575; }
.scr-region--events.is-jumped { box-shadow: inset 0 0 0 1.5px #d4e06a; background: #f7fbe0; }
.scr-region-title {
  display: flex; align-items: center; gap: 5px;
  font-size: 11px; font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--scr-muted);
}
.scr-region-title svg { color: var(--scr-faint); }
.scr-icon-cyan { color: #0e7490; }

/* company summary */
.scr-summary-grid {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 2px 8px;
  margin: 0;
  align-content: start;
}
.scr-blank-foot {
  margin-top: auto;
  align-self: flex-end;
  max-width: 100%;
  text-align: right;
  font-size: 10px;
  line-height: 1.35;
  color: var(--omc-slate-400);
}
.scr-blank-foot b { font-weight: 650; color: #7c8b98; margin-right: 4px; }
.scr-blank-foot button {
  border: 0; background: none; padding: 0; color: inherit; font: inherit;
  cursor: pointer; text-decoration: underline; text-underline-offset: 2px;
}
.scr-summary-grid dt {
  font-size: 11px; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--scr-faint);
  white-space: nowrap;
}
.scr-summary-grid dd {
  margin: 0; font-size: 11px; font-weight: 600; color: var(--scr-text);
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.scr-val--accent { color: var(--scr-accent); }
.scr-val--warn { color: #b45309; }
.scr-val--danger { color: #be123c; }

/* toggles */
.scr-toggle {
  display: inline-flex; align-items: center; gap: 4px;
  align-self: flex-start;
  font-size: 11px; font-weight: 600; color: var(--scr-accent);
  background: transparent; border: none; padding: 0; cursor: pointer;
}
.scr-toggle:hover { text-decoration: underline; }
.scr-toggle-inline {
  display: inline-flex; align-items: center; gap: 2px;
  font-size: 11px; font-weight: 600; color: var(--scr-muted);
  background: #f1f5f9; border: 1px solid var(--scr-border);
  border-radius: 999px; padding: 1px 6px; cursor: pointer;
}
.scr-toggle-inline:hover { background: var(--omc-slate-200); }

/* detail block */
.scr-detail {
  margin-top: 2px; border-top: 1px dashed var(--scr-border);
  padding-top: 6px;
  display: flex; flex-direction: column; gap: 6px;
  max-height: 420px; overflow-y: auto;
}
.scr-detail-group { display: flex; flex-direction: column; gap: 2px; }
.scr-detail-group-title {
  margin: 0; font-size: 11px; font-weight: 700;
  text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--scr-faint);
}
.scr-detail-row {
  display: grid; grid-template-columns: minmax(120px, 40%) 1fr;
  gap: 8px; align-items: baseline;
  border-radius: 4px; padding: 1.5px 4px; margin: 0 -4px;
}
.scr-detail-row:hover, .scr-detail-row:focus { background: var(--omc-surface); outline: none; }
.scr-detail-label {
  font-size: 11px; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.03em; color: var(--scr-muted);
}
.scr-detail-value { font-size: 11px; color: var(--scr-text); min-width: 0; overflow-wrap: anywhere; }
.scr-detail-sub { display: block; font-size: 11px; color: var(--scr-faint); }
.scr-detail-note { margin: 2px 0 0; font-size: 11px; color: var(--scr-faint); }

/* big numbers */
.scr-big { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.scr-big-num {
  font-size: calc(clamp(1rem, 4.2cqi, 1.35rem) * var(--omc-type-scale, 1)); font-weight: 800; letter-spacing: -0.02em;
  color: var(--scr-text); line-height: 1;
  font-variant-numeric: tabular-nums;
}
.scr-big-num.scr-absent { font-size: 13px; font-weight: 700; }
.scr-big-label { font-size: 11px; color: var(--scr-faint); text-transform: uppercase; letter-spacing: 0.04em; }
.scr-big--slim .scr-big-num { font-size: calc(clamp(0.95rem, 3.8cqi, 1.2rem) * var(--omc-type-scale, 1)); }

.scr-subcounts { display: flex; gap: 6px; flex-wrap: wrap; }
.scr-subcount {
  font-size: 11px; color: var(--scr-muted);
  background: #f1f5f9; border: 1px solid var(--scr-border);
  border-radius: 5px; padding: 1.5px 6px; white-space: nowrap;
}
.scr-subcount b { color: var(--scr-text); font-size: 11px; margin-left: 2px; }
.scr-subcount.people,
.scr-subcount.people b { color: var(--omc-num-drivers); }

/* inspections + fraction bars */
.scr-insp {
  background: var(--omc-surface); border: 1px solid var(--scr-border); border-radius: 7px;
  padding: 5px 7px; display: flex; flex-direction: column; gap: 4px;
}
.scr-insp-head {
  display: flex; justify-content: space-between; align-items: baseline; gap: 6px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-insp-head b { font-size: 11.5px; color: var(--scr-text); }
.scr-frac { display: flex; align-items: center; gap: 6px; }
.scr-frac-bar {
  flex: 1; height: 6px; border-radius: 999px;
  background: #f1f5f9; overflow: hidden; min-width: 40px;
}
.scr-frac-fill {
  height: 100%; border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #d97706);
  transition: width 0.35s ease;
}
.scr-frac-fill--driver { background: linear-gradient(90deg, #10b981a0, #059669); }
.scr-frac-text {
  display: flex; align-items: baseline; gap: 4px; white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.scr-oos-count { font-size: 11px; font-weight: 700; color: #b45309; }
.scr-frac-fill--driver ~ .scr-frac-text .scr-oos-count { color: #047857; }
.scr-oos-rate { font-size: 11px; color: var(--scr-faint); }
.scr-frac--nodata {
  font-size: 11px; color: var(--scr-absent); font-style: italic;
}

/* fleet block */
.scr-fleet { display: flex; flex-direction: column; gap: 5px; }
.scr-fleet-btn {
  display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px; align-self: flex-start;
  max-width: 100%;
  font-size: 11px; font-weight: 600; color: #0e7490;
  background: #f0f9ff; border: 1px solid #bae6fd;
  border-radius: 6px; padding: 4px 8px; cursor: pointer;
  white-space: normal; line-height: 1.35;
}
.scr-fleet-btn:hover { background: #e0f2fe; }
.scr-fleet-loading {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-fleet-error {
  display: flex; align-items: center; gap: 5px;
  font-size: 11px; color: #be123c;
  background: #fff1f2; border: 1px solid #fecdd3; border-radius: 6px; padding: 3px 7px;
}
.scr-fleet-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  font-size: 11px;
  line-height: 1.25;
  color: var(--scr-muted);
  text-align: left;
}
.scr-fleet-meta b { color: var(--scr-text); font-variant-numeric: tabular-nums; }
.scr-fleet-note { margin: 0; font-size: 11px; color: var(--scr-faint); }
.scr-auth-list {
  margin: 0;
  padding: 0 0 0 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  line-height: 1.35;
  color: #52616f;
}
.scr-fleet-note--ok { color: var(--scr-muted); font-style: normal; }

.scr-units { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
.scr-units-title { margin: 0; font-size: 10px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-muted, var(--omc-muted)); }
.scr-unit { display: flex; flex-direction: column; gap: 1px; padding: 4px 6px; border: 1px solid var(--omc-line, var(--omc-line)); border-radius: 8px; background: var(--omc-surface); font-size: 11px; line-height: 1.3; }
.scr-unit b { font-size: 12px; color: var(--omc-ink, var(--omc-ink)); }
.scr-unit span { color: var(--omc-muted, var(--omc-muted)); }
.scr-rank-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 14px; }
.scr-rank-col { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.scr-rank-head {
  font-size: 10px; font-weight: 700; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--scr-faint);
}
.scr-rank-row {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  font-size: 11px; line-height: 1.35; min-width: 0;
}
.scr-rank-label {
  color: var(--scr-muted); min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.scr-rank-row b { color: var(--scr-text); font-variant-numeric: tabular-nums; white-space: nowrap; }
.scr-rank-row small { font-size: 10px; color: var(--scr-faint); font-variant-numeric: tabular-nums; }
.scr-fleet-types {
  display: flex; flex-direction: column; gap: 2px;
  font-size: 11px; line-height: 1.3; color: var(--scr-muted);
}
.scr-ft-row { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 6px; align-items: baseline; }
.scr-ft-row > span {
  font-size: 10px; font-weight: 650; letter-spacing: 0.02em;
  text-transform: uppercase; color: var(--scr-faint);
  white-space: nowrap;
}
.scr-ft-row > b { font-weight: 600; color: var(--scr-text); min-width: 0; overflow-wrap: anywhere; }
.scr-fleet-types--drawer { margin: 2px 0 6px; }

.scr-models { display: flex; flex-direction: column; gap: 3px; }
.scr-models-head { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
.scr-models-title {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; font-weight: 600; color: var(--scr-faint);
  text-transform: uppercase; letter-spacing: 0.04em;
}
.scr-models-list { display: flex; gap: 4px; flex-wrap: wrap; }
.scr-model-tag {
  display: inline-flex; align-items: baseline; gap: 3px;
  font-size: 11px; color: var(--scr-text);
  background: var(--omc-surface); border: 1px solid var(--scr-border);
  border-radius: 5px; padding: 1.5px 6px;
}
.scr-model-tag b { color: var(--scr-muted); font-size: 11px; }

/* events region */
.scr-crash-cats { display: flex; flex-direction: column; gap: 2px; }
.scr-crash-cat {
  display: flex; justify-content: space-between; align-items: baseline; gap: 6px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-crash-cat b { color: var(--scr-text); }
.scr-crash-last { font-size: 11px; color: var(--scr-faint); font-style: italic; }

.scr-hazmat {
  background: var(--omc-surface); border: 1px solid var(--scr-border); border-radius: 7px;
  padding: 4px 7px; display: flex; flex-direction: column; gap: 2px;
}
.scr-hazmat-head {
  display: flex; align-items: baseline; gap: 5px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-hazmat-head b { color: var(--scr-text); font-size: 11.5px; }
.scr-hazmat-sub { font-size: 11px; color: var(--scr-faint); }
.scr-hazmat-rate { margin-left: auto; font-size: 11px; color: var(--scr-faint); }
.scr-hazmat-muted { border-top: 1px dashed var(--scr-border); padding-top: 2px; }
.scr-hazmat-muted span:last-child { margin-left: auto; font-size: 11px; color: var(--scr-text); }

.scr-events-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 11px; color: var(--scr-faint);
}
.scr-events-foot > span:first-child { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.scr-events-window { flex: none; font-variant-numeric: tabular-nums; letter-spacing: 0.01em; }

/* footer */
.scr-footer {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 5px 10px;
  border-top: 1px solid var(--scr-border);
  background: #fbfcfd;
}
.scr-toggle svg:first-child { color: var(--scr-accent); }
.scr-footer-vintage, .scr-footer-src {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--scr-faint);
}
.scr-footer-src { margin-left: auto; }
.scr-rawjson-wrap { width: 100%; max-height: 260px; overflow: auto; }
.scr-rawjson {
  margin: 4px 0 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; line-height: 1.45;
  color: #dbe4ee; background: var(--omc-slate-900);
  border-radius: 6px; padding: 8px 10px;
  white-space: pre; tab-size: 2;
}
/* Values lead; labels remain readable but deliberately secondary. */
.scr-body{background:var(--scr-bg);align-items:start;gap:0}
.scr-region{padding:7px 10px;gap:5px}
.scr-region-title{font-size:11px;letter-spacing:.035em;color:#637282;font-weight:600}
.scr-big{gap:5px}.scr-big-num{font-size:16px;letter-spacing:-.03em}.scr-big-label{font-size:11px;text-transform:none;letter-spacing:0;color:#7a8793;font-weight:400}
.scr-summary-grid dt,.scr-detail-label,.scr-subcount,.scr-insp-head>span,.scr-crash-cat,.scr-hazmat-head>span{color:#7a8793;font-weight:400;text-transform:none;letter-spacing:0}
.scr-summary-grid dd,.scr-subcount b,.scr-insp-head b,.scr-crash-cat b,.scr-hazmat-head b{color:#182633;font-weight:750}
.scr-summary-grid dd.scr-absent,.scr-detail-value.scr-absent{color:var(--omc-slate-400);font-weight:450}
.scr-ins-open{border:0;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left}
.scr-ins-open:hover{text-decoration:underline}
.scr-ins-modal{position:fixed;inset:0;z-index:70;display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;background:rgba(16,44,54,.55);overflow:auto}
.scr-ins-sheet{width:min(980px,100%);max-width:100%;min-width:0;box-sizing:border-box;margin:auto;padding:14px;background:#f4f7f8;border:1px solid var(--omc-line);border-radius:16px;color:var(--omc-ink)}
.scr-ins-sheet header{display:flex;align-items:center;justify-content:space-between;gap:12px}
.scr-ins-sheet h2{margin:0;font-size:15px}
.scr-ins-sheet header button{border:1px solid var(--omc-line);background:var(--omc-surface);border-radius:8px;padding:4px 10px;cursor:pointer}
.scr-ins-sheet p{margin:8px 0;font-size:12px;line-height:1.45;color:var(--omc-muted)}
.scr-ins-sheet a{color:var(--omc-accent-ink)}
.scr-ins-table-wrap{overflow:auto;max-width:100%;background:var(--omc-surface);border:1px solid var(--omc-line);border-radius:10px}
.scr-ins-sheet table{width:100%;border-collapse:collapse;font-size:12px}
.scr-ins-sheet th,.scr-ins-sheet td{padding:6px 8px;text-align:left;border-bottom:1px solid #e7eef2;white-space:nowrap}
.scr-ins-sheet th{font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:var(--omc-slate-500)}
.scr-insp{padding:4px 6px;border-radius:5px;gap:3px}.scr-insp-head b{font-size:14px}.scr-oos-count{font-size:12px}.scr-oos-rate{font-size:11px;color:#52616f}
.scr-models-title{font-size:11px;text-transform:none;letter-spacing:0;font-weight:400}.scr-model-tag{font-size:11px;padding:1px 5px}.scr-models-list{gap:3px}
.scr-fleet-note{font-size:11px;display:flex;gap:4px;align-items:center;color:#7a8793}.scr-fleet-meta{font-size:11px}.scr-fleet-meta b{font-size:12px}
.scr-header{padding:6px 8px;align-items:center;flex-wrap:nowrap}.scr-contact-line{padding:5px 2px 3px;gap:6px 12px;font-size:13.5px;color:#243744}.scr-header-side{flex-wrap:wrap;margin-left:auto}.scr-name{flex:0 1 auto;white-space:normal;font-size:18px;line-height:1.2;max-width:none;letter-spacing:-.02em;font-weight:750;padding:0}.scr-vintage{display:none}
.scr-address-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:1px 2px 0}
.scr-address-line :deep(.ec-addr-card){width:auto!important;flex:0 1 auto;max-width:100%}
.scr-contact-line :deep(.ec-phone),
.scr-contact-line :deep(.ec-email){font-size:14px!important;height:30px!important;padding:4px 11px!important;border-radius:7px!important}
.scr-contact-line :deep(.ec-copy-btn){width:26px!important;height:26px!important}
.scr-contact-item{font-size:13.5px}
.scr-officer{margin-top:8px}
.scr-git{margin-left:2px;font-size:9px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--omc-slate-500);letter-spacing:0;line-height:1;position:relative;top:-0.45em}
.scr-git.up{color:#047857}
.scr-git.down{color:#be123c}
.scr-diffs{
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:4px 8px;
  padding:4px 10px;
  border-top:1px solid var(--scr-border);
  font-size:11px;
  line-height:1.25;
  min-width:0;
}
.scr-diffs-head{
  flex:0 0 auto;
  white-space:nowrap;
  font-size:10px;
  font-weight:700;
  letter-spacing:.04em;
  text-transform:uppercase;
  color:var(--omc-accent);
}
.scr-diffs-head small{
  font-size:10px;
  font-weight:500;
  letter-spacing:0;
  text-transform:none;
  color:#7a8793;
}
.scr-diffs ol{
  display:flex;
  flex-wrap:wrap;
  gap:4px;
  flex:1 1 0;
  min-width:0;
  margin:0;
  padding:0;
  list-style:none;
}
.scr-diffs li{
  display:inline-flex;
  align-items:baseline;
  gap:5px;
  padding:1px 6px;
  min-width:0;
  max-width:100%;
  background:var(--omc-surface);
  border:1px solid #dce5e9;
  border-radius:4px;
}
.scr-diffs .label{
  min-width:0;
  color:#536371;
  font-weight:600;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}
.scr-diffs .pair{
  display:flex;
  align-items:baseline;
  flex:0 1 auto;
  gap:0 4px;
  min-width:0;
  white-space:nowrap;
  font-variant-numeric:tabular-nums;
}
.scr-diffs .was{color:#8b97a3;text-decoration:line-through;overflow-wrap:anywhere}
.scr-diffs .now{color:#0f172a;font-weight:700;overflow-wrap:anywhere}
.scr-diffs .now::before{content:"→ ";color:#94a3b8;font-weight:500;text-decoration:none}
.scr-diffs .delta{
  flex:0 0 auto;
  font-variant-numeric:tabular-nums;
  color:var(--omc-slate-500);
  font-weight:700;
}
.scr-diffs .delta.up{color:#047857}
.scr-diffs .delta.down{color:#be123c}
.scr-diffs .seen{display:none}
.scr-footer{padding:3px 10px}.scr-footer-vintage,.scr-footer-src{font-size:10px;color:#778592}.scr-crash-cats{display:flex;flex-direction:row;gap:10px;flex-wrap:wrap}.scr-crash-cat{gap:4px}.scr-crash-last{flex-basis:100%}
.scr-recent{border-top:1px solid var(--scr-border);background:var(--omc-surface);padding:4px 10px 6px}
.scr-recent header{display:flex;justify-content:space-between;align-items:baseline;gap:4px 8px;flex-wrap:wrap;margin-bottom:4px}.scr-recent header>span{display:flex;align-items:center;gap:5px;color:#536371;font-size:11px;font-weight:600}.scr-recent header small{font-size:10px;color:#7a8793}.scr-recent p{font-size:11px;color:#697987;margin:4px 0}
@media(max-width:720px){.scr-header{flex-wrap:wrap}.scr-region{border-bottom:1px solid var(--scr-border)}.scr-contact-line{order:1;flex-wrap:wrap}.scr-contact-line .scr-pair:has(.ec-phone),.scr-contact-line .scr-pair:has(.ec-email){flex:0 1 auto}.scr-address-line{order:2}}
.scr-shippers{display:grid;gap:5px;border-top:1px solid var(--scr-border);padding-top:7px;margin-top:3px}
.scr-shipper-chips{display:flex;flex-wrap:wrap;gap:4px}.scr-shipper-chip{font-size:10px;line-height:1.5;background:var(--omc-surface);border:1px solid #dce5e9;border-radius:4px;padding:1px 5px;color:#536371}.scr-shipper-chip b{color:#243c32;margin-left:3px;font-variant-numeric:tabular-nums}
.scr-address-line :deep(.ec-addr-street),
.scr-address-line :deep(.ec-addr-sub){overflow-wrap:anywhere}
/* Company boundary: larger existing DOT badge, top-edge marker, no new identity widget. */
.scr-row{container-type:inline-size;container-name:scr;border-top:3px solid #3b716b;border-radius:8px;box-shadow:0 1px 3px #243b4710}
.scr-row.scr-row--details{border:0;border-bottom:1px solid var(--scr-border);border-radius:0;box-shadow:none;background:#f8fdfb}
.scr-region--company{padding-top:3px;padding-left:5px}
.scr-header-main{gap:5px 7px;align-items:center}
.scr-company-anchor{margin-left:-2px;margin-top:-2px}
.scr-company-anchor :deep(.ec-num-badge){--ec-tab-h:40px;--ec-plate-h:34px;--ec-num-size:clamp(16px, 5.5cqi, 23px);--ec-num-track:0.04em;--ec-dot-letter:12px;--ec-mc-letter:16px;padding:0!important}
.scr-company-anchor :deep(.ec-num-val){font-size:23px!important;line-height:1.1!important;letter-spacing:0.04em!important;padding:0 8px!important}
.scr-company-anchor :deep(.ec-vlabel){padding:2px 3px!important}
.scr-company-anchor :deep(.ec-dot .ec-vlabel > span){font-size:12px!important}
.scr-company-anchor :deep(.ec-mc .ec-vlabel > span){font-size:16px!important}
.scr-shipper-chips{gap:2px;align-items:center}
.scr-shipper-chip{padding:0 4px;font-size:9.5px;line-height:1.35;border-radius:3px;min-height:17px;max-width:145px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:-.015em;background:#f7faf9;border-color:#e0e8e5;cursor:pointer}
.scr-shipper-chip b{margin-left:2px;font-size:10px}.scr-shipper-chip:hover,.scr-shipper-chip:focus-visible{background:#e8f2ee;border-color:#85b4a1;max-width:none}
.scr-drawer-search{width:100%;box-sizing:border-box;margin-bottom:8px;padding:6px 8px;border:1px solid #d5e0e6;border-radius:6px;font-size:13px}
.scr-drawer-list{display:flex;flex-direction:column;gap:4px}
.scr-drawer-row{display:flex;justify-content:space-between;gap:12px;align-items:baseline;text-align:left;background:var(--omc-surface);border:1px solid var(--omc-slate-200);border-radius:6px;padding:6px 8px;color:#1e293b;font-size:12px;text-decoration:none;cursor:pointer}
.scr-drawer-row b{font-variant-numeric:tabular-nums;color:var(--omc-slate-700)}
.scr-drawer-row small{display:block;color:var(--omc-slate-500)}
.scr-drawer-actions{display:inline-flex;align-items:center;gap:8px;flex:none}
.scr-drawer-actions button{border:1px solid #d5e0e6;background:var(--omc-surface);border-radius:6px;padding:2px 6px;font-size:11px;cursor:pointer;color:var(--omc-ink)}
.scr-drawer-unit{align-items:flex-start}

.scr-body { align-items: stretch; }
.scr-region--trucks,
.scr-region--drivers,
.scr-region--events { padding: 8px 10px; gap: 7px; }
.scr-headrow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  min-width: 0;
}
.scr-headrow .scr-region-title { flex: 0 0 auto; }
.scr-headrow .scr-big {
  display: inline-flex;
  align-items: baseline;
  flex: 0 1 auto;
  gap: 4px 6px;
  min-width: 0;
}
.scr-oos-count { white-space: nowrap; }
.scr-frac { flex-wrap: nowrap; }
.scr-split .scr-insp-head > span:first-child,
.scr-event-cols .scr-insp-head > span:first-child,
.scr-event-cols .scr-hazmat-head > span {
  min-width: 0;
}
.scr-headrow .scr-big-num { font-size: 16px; line-height: 1; }
.scr-headrow .scr-big--slim .scr-big-num { font-size: 15px; }
.scr-headrow .scr-subcounts { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.scr-headrow .scr-subcount {
  border-radius: 999px;
  padding: 0 7px;
  line-height: 1.5;
  background: var(--omc-slate-50);
}
.scr-headrow .scr-crash-last { font-style: normal; align-self: center; }
.scr-split {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 6px;
  align-items: center;
}
.scr-split.is-solo { grid-template-columns: minmax(0, 1fr); }
.scr-sightings { grid-column: 1 / -1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.scr-event-cols {
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
  gap: 6px;
  align-items: stretch;
}
.scr-event-cols .scr-stat {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-content: start;
  align-items: baseline;
  column-gap: 8px;
  row-gap: 1px;
  height: 100%;
  background: var(--omc-surface);
  border: 1px solid var(--scr-border);
  border-radius: 7px;
  padding: 4px 7px;
}
.scr-event-cols .scr-stat > span {
  font-size: 11px;
  color: #7a8793;
  white-space: nowrap;
}
.scr-event-cols .scr-stat > b {
  font-size: 14px;
  font-weight: 750;
  color: #182633;
  text-align: right;
  white-space: nowrap;
}
.scr-pair-rate {
  margin-left: 6px;
  font-size: 11px;
  font-weight: 500;
  color: #7a8793;
}
.scr-fleet { gap: 6px; }
.scr-models { gap: 4px; }
.scr-shippers { gap: 6px; padding-top: 7px; margin-top: 4px; }
.scr-events-foot { margin-top: 4px; }
.scr-sightings { gap: 4px; }
.scr-insp-head, .scr-frac, .scr-region { min-width: 0; }
.scr-insp-head > span, .scr-subcount { min-width: 0; }
@container scr (max-width: 1100px) {
  .scr-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .scr-row:not(.scr-row--panel) .scr-body.scr-body--trio { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .scr-headrow .scr-big-num,
  .scr-headrow .scr-big--slim .scr-big-num { font-size: 14px; }
  .scr-split, .scr-event-cols { grid-template-columns: minmax(0, 1fr); }
  .scr-insp-head { flex-wrap: wrap; }
  .scr-insp-head b, .scr-event-cols .scr-stat > b { font-size: 13px; }
  .scr-subcount, .scr-fleet-note { white-space: normal; }
}
@container scr (max-width: 700px) {
  .scr-body,
  .scr-row--panel .scr-body,
  .scr-row--panel .scr-body.scr-body--trio,
  .scr-row:not(.scr-row--panel) .scr-body.scr-body--trio {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    background: transparent;
  }
  .scr-summary-grid { grid-template-columns: auto minmax(0, 1fr); }
  .scr-split, .scr-event-cols { grid-template-columns: minmax(0, 1fr); }
  .scr-region--trucks,
  .scr-region--drivers,
  .scr-region--events { padding: 8px 10px; gap: 7px; }
}
@container scr (max-width: 520px) {
  .scr-diffs li { font-size: 12px; }
  .scr-diffs .delta:empty { display: none; }
}
@container scr (max-width: 480px) {
  .scr-name { font-size: 15px; }
  .scr-officer { font-size: 13px; }
  .scr-header { flex-wrap: wrap; }
  .scr-contact-line :deep(.ec-phone),
  .scr-contact-line :deep(.ec-email),
  .scr-contact-line :deep(.ec-chip),
  .scr-contact-line :deep(.ec-val) {
    font-size: 12px !important;
    height: auto !important;
    max-width: 100%;
    white-space: normal !important;
    overflow-wrap: anywhere;
    line-height: 1.3 !important;
  }
  .scr-summary-grid dd, .scr-detail-value { overflow-wrap: anywhere; }
  .scr-row--details { background: #eef5f2; }
  .scr-body { gap: 8px; padding: 0 0 8px; background: transparent; }
  .scr-region {
    margin: 0 8px;
    border: 1px solid #d7e4df;
    border-radius: 14px;
    background: #fff;
    padding: 10px 12px;
  }
  .scr-region--trucks,
  .scr-region--drivers,
  .scr-region--events { border-left-width: 3px; border-bottom: 0; }
  .scr-subcount { white-space: normal; }
  .scr-fleet-btn {
    width: 100%;
    box-sizing: border-box;
    justify-content: flex-start;
    border-radius: 10px;
    min-height: 34px;
    padding: 6px 10px;
  }
  .scr-fleet-note { flex-wrap: wrap; }
  :deep(.category-gaps--expanded) { padding: 0 8px; box-sizing: border-box; }
  .scr-insp, .scr-event-cols .scr-stat { border-radius: 10px; }
}
</style>
