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
 *   VDS mapping ('Chassis' / 'Series XXXX' = unmapped), shown as-is.
 * - No dead buttons: every control is a real local details toggle or a real
 *   external federal link.
 */
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { googleImagesSearchUrl } from '~/utils/googleLinks'
import InspectionPulse from '~/components/InspectionPulse.vue'
import EntityChip from '~/components/EntityChip.vue'
import CarrierDashboard from '~/components/CarrierDashboard.vue'
import CarrierOosBadge from '~/components/CarrierOosBadge.vue'
import LastInspPill from '~/components/LastInspPill.vue'
import { getCarrierShippers, searchCarrierShippers, getCarrierChanges, lookupCarrierNames, getAuthorityHistory, getInsuranceFilings, getSharedEquipment, getHistoryMix, getOosRatePlaces, getTopShipperShare, ensureHistoryRuns, type CarrierShipperRecord, type CarrierChange, type AuthorityEvent, type InsuranceFilingRow, type SharedEquipmentHit, type HistoryMix, type OosRatePlace, type ShipperShare } from '~/composables/useDuckDB'
import { fetchTopCitedSection, type CitedSection } from '~/composables/useCarrierViolations'
import SideListDrawer from '~/components/lab/SideListDrawer.vue'
import {
  Building2, Phone, Mail, User, Truck, Users,
  AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Copy, Check, ExternalLink,
  FileJson, Siren, Clock
} from 'lucide-vue-next'
import type { CarrierSearchResult, InspectionRecord } from '~/composables/useDuckDB'
import { carriersForVinSeries, type CarrierFleetDNA, type FleetModelBreakdown } from '~/composables/useCarrierFleet'
import { requestVinSeen, trailerSeenMark, vinSeenMark } from '~/composables/useVinSeen'
import {
  carrierHeadline, truncateTradeName, formatInsurance, formatDate, formatRate, formatCount,
  formatPhoneDisplay, formatCityState
} from '~/composables/useCarrierPresentation'
import {
  operationLabel, safetyRatingLabel, authorityLabel, flagLabel
} from '~/composables/useFieldLabels'

const props = withDefaults(defineProps<{
  inspections?: InspectionRecord[]
  inspectionsLoading?: boolean
  inspectionsError?: string | null
  carrier: CarrierSearchResult
  fleet: CarrierFleetDNA | null
  fleetLoading: boolean
  fleetError: string | null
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
  /** Opens this record on one published date. Inspection scrolls the docket row. Crash scrolls the events block. */
  jump?: { kind: 'inspection' | 'crash'; date: string; token: number } | null
}>(), {
  inspections: () => [],
  inspectionsLoading: false,
  inspectionsError: null,
  fleetLoaded: false,
  focusQuery: '',
  cleanStreak: null,
  headless: false,
  panel: false,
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
}>()

const headline = computed(() => carrierHeadline(props.carrier.name, props.carrier.dba, 64))

/* ------------------------------------------------------------------ */
/* Local detail controls (all real, all local state)                    */
/* ------------------------------------------------------------------ */
const filingDiffs = ref<CarrierChange[]>([])
const pulseWindow = ref<{ start: number; end: number } | null>(null)
function onPulseWindow(range: { start: number; end: number } | null) {
  pulseWindow.value = range
  emit('select-window', range)
}

function diffRow(changeType: string): CarrierChange | null {
  return filingDiffs.value.find(row => row.change_type === changeType) ?? null
}

function gitClass(row: CarrierChange | null): string {
  if (!row || row.category !== 'fleet') return ''
  const step = filingStep(row)
  if (step.startsWith('+')) return 'up'
  if (step.startsWith('-')) return 'down'
  return ''
}

function gitText(row: CarrierChange | null): string {
  if (!row) return ''
  if (row.category === 'fleet') return filingStep(row)
  return `${filingWas(row.old_value)}→${filingWas(row.new_value)}`
}

function gitTip(row: CarrierChange | null): string {
  if (!row) return ''
  return `${row.title}: ${filingWas(row.old_value)} → ${filingWas(row.new_value)}. Observed ${filingObserved(row.first_observed_at)}. One census snapshot step, retained 30 days.`
}

function filingStep(row: CarrierChange): string {
  if (row.category !== 'fleet') return '—'
  const oldN = Number(row.old_value)
  const newN = Number(row.new_value)
  if (!Number.isFinite(oldN) || !Number.isFinite(newN)) return '—'
  const delta = newN - oldN
  if (delta === 0) return '0'
  return delta > 0 ? `+${delta}` : String(delta)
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

function filingObserved(value: string | null): string {
  if (!value) return '—'
  return filingDate(value) || value.slice(0, 10)
}

async function loadFilingDiffs(dot: number) {
  try {
    const rows = await getCarrierChanges({ dot, windowDays: null, limit: 12 })
    if (props.carrier.dot !== dot) return
    filingDiffs.value = rows
  } catch {
    if (props.carrier.dot === dot) filingDiffs.value = []
  }
}

const companyExpanded = ref(false)
const rawJsonOpen = ref(false)
const LIST_PREVIEW = 5
const INLINE_LIST = 3
const listDrawer = ref<'shippers' | 'models' | 'authority' | 'shared' | 'insurance' | null>(null)
const shipperQuery = ref('')
const shipperHits = ref<CarrierShipperRecord[] | null>(null)
const shipperSearchError = ref<string | null>(null)
let shipperSearchTimer = 0

function inspectionDate(value: number): string {
  const text = String(value)
  return /^\d{8}$/.test(text) ? `${text.slice(0,4)}-${text.slice(4,6)}-${text.slice(6,8)}` : text
}
const shippers = ref<CarrierShipperRecord[]>([])
const shippersLoading = ref(true)
const shippersError = ref<string | null>(null)
const authorityEvents = ref<AuthorityEvent[]>([])
const authorityError = ref('')
const sharedHits = ref<SharedEquipmentHit[]>([])
async function loadAuthority(dot: number) {
  authorityError.value = ''
  try { authorityEvents.value = await getAuthorityHistory(dot) }
  catch (error) {
    authorityEvents.value = []
    authorityError.value = error instanceof Error ? error.message : String(error)
  }
}

const ABSENT_FILING = new Set(['No filing', 'Not on filing', 'NOT ON FILE', 'None on filing', 'Not specified'])
function filingClass(text: string, ...extra: string[]): string[] {
  return ABSENT_FILING.has(text) ? ['scr-absent', ...extra] : extra
}
function moneyOnFile(raw: string | null): string {
  if (!raw) return '—'
  const amount = Number(raw)
  if (!Number.isFinite(amount)) return raw
  return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
}
const insuranceRows = ref<InsuranceFilingRow[]>([])
const insuranceLoading = ref(false)
const insuranceError = ref('')
const insuranceJsonUrl = computed(() => {
  const dot = Math.floor(props.carrier.dot)
  return `https://data.transportation.gov/resource/c5y8-a4uz.json?${new URLSearchParams({
    '$where': `usdot_number='${dot}' OR usdot_number='${String(dot).padStart(8, '0')}'`,
    '$order': 'effective_date DESC',
    '$limit': '200'
  })}`
})
async function openInsurance() {
  listDrawer.value = 'insurance'
  insuranceLoading.value = true
  insuranceError.value = ''
  insuranceRows.value = []
  try { insuranceRows.value = await getInsuranceFilings(props.carrier.dot) }
  catch (error) { insuranceError.value = error instanceof Error ? error.message : String(error) }
  finally { insuranceLoading.value = false }
}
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
function loadRecordFacts(dot: number) {
  historyMix.value = null
  ratePlaces.value = null
  shipperShare.value = null
  citedSection.value = null
  void getHistoryMix(dot).then(v => { if (props.carrier.dot === dot) historyMix.value = v })
  void getOosRatePlaces(dot).then(v => { if (props.carrier.dot === dot) ratePlaces.value = v })
  void getTopShipperShare(dot).then(v => { if (props.carrier.dot === dot) shipperShare.value = v })
  void fetchTopCitedSection(dot).then(v => { if (props.carrier.dot === dot) citedSection.value = v })
  void ensureHistoryRuns()
}
onMounted(async () => {
  void loadFilingDiffs(props.carrier.dot)
  void loadAuthority(props.carrier.dot)
  void loadRecordFacts(props.carrier.dot)
  try { shippers.value = await getCarrierShippers(props.carrier.dot, 80) }
  catch (error) { shippersError.value = error instanceof Error ? error.message : String(error) }
  finally { shippersLoading.value = false }
})
watch(() => props.carrier.dot, (dot) => {
  void loadFilingDiffs(dot)
  void loadAuthority(dot)
  void loadRecordFacts(dot)
})
watch(() => props.fleet, (fleet) => {
  sharedHits.value = []
  if (!fleet) return
  const vins = [...fleet.units, ...fleet.seconds].map(unit => unit.vin).filter(vin => vin && vin !== '—')
  void getSharedEquipment(props.carrier.dot, vins).then(hits => { sharedHits.value = hits }).catch(() => { sharedHits.value = [] })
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
function sharedCarrierLabel(count: number | null | undefined, inactive?: number | null): string | null {
  if (count == null) return null
  const base = count <= 1 ? 'Only this filing' : `${count} filings`
  if (!showInactiveFilings.value || inactive == null) return base
  return `${base} · ${inactive.toLocaleString()} inactive`
}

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
watch(() => props.carrier.dot, dot => { if (dot) requestVinSeen(dot) }, { immediate: true })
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

function censusMonths(raw: string | null | undefined): string | undefined {
  const months = censusAgeMonths(raw)
  if (months == null) return undefined
  return `${months} mo since this census add date`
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

const oosOrderOnFile = computed(() => Boolean(props.carrier.oos_date))
const oosLoadFailed = computed(() => props.carrier.oos_col_present === false)

/** Phrases that mean the federal field is blank. Yes, No, Active, Inactive, and Code N stay in the grid. */
const BLANK_GLANCE = new Set(['No filing', 'Not on filing', 'NOT ON FILE', 'None on filing', 'Not specified', '—'])

interface FilingGlanceCell {
  key: string
  label: string
  title: string
  text: string
  cls: string[]
  sub?: string
  git: CarrierChange | null
  action?: 'insurance'
}

const filingGlance = computed(() => {
  const c = props.carrier
  const rating = safetyRatingLabel(c.safety_rating)
  const specs: Array<Omit<FilingGlanceCell, 'git'> & { gitKey?: string; pin?: boolean }> = [
    { key: 'common', label: 'Common', title: PROVENANCE.auth, text: authorityLabel(c.common_auth), cls: filingClass(authorityLabel(c.common_auth), c.common_auth === 'A' ? 'scr-val--accent' : ''), gitKey: 'common_auth_changed' },
    { key: 'contract', label: 'Contract', title: PROVENANCE.auth, text: authorityLabel(c.contract_auth), cls: filingClass(authorityLabel(c.contract_auth), c.contract_auth === 'A' ? 'scr-val--accent' : ''), gitKey: 'contract_auth_changed' },
    { key: 'broker', label: 'Broker', title: PROVENANCE.auth, text: authorityLabel(c.broker_auth), cls: filingClass(authorityLabel(c.broker_auth), c.broker_auth === 'A' ? 'scr-val--warn' : ''), gitKey: 'broker_auth_changed' },
    { key: 'property', label: 'Property', title: 'FMCSA 6eyk-hxee property_chk. Yes is the checkbox on the authority row kept for this DOT.', text: flagLabel(c.property_chk), cls: filingClass(flagLabel(c.property_chk)), gitKey: 'property_chk_changed' },
    { key: 'passenger', label: 'Passenger', title: 'FMCSA 6eyk-hxee passenger_chk on the same authority row.', text: flagLabel(c.passenger_chk), cls: filingClass(flagLabel(c.passenger_chk)), gitKey: 'passenger_chk_changed' },
    { key: 'hhg', label: 'HHG', title: 'Household goods. FMCSA 6eyk-hxee hhg_chk. A property grant is not household goods.', text: flagLabel(c.hhg_chk), cls: filingClass(flagLabel(c.hhg_chk)), gitKey: 'hhg_chk_changed' },
    { key: 'rating', label: 'Rating', title: PROVENANCE.insp, text: rating, cls: c.safety_rating ? [] : ['scr-absent'], gitKey: 'safety_rating_changed' },
    { key: 'rated', label: 'Rated', title: PROVENANCE.insp, text: formatDate(c.safety_rating_date), cls: ['scr-mono'] },
    { key: 'bipd', label: 'BIPD', title: `${PROVENANCE.auth} BIPD amount on the authority filing. Not a coverage opinion.`, text: formatInsurance(c.bipd_on_file), cls: filingClass(formatInsurance(c.bipd_on_file), 'scr-mono'), gitKey: 'bipd_on_file_changed' },
    { key: 'bipdmin', label: 'Min', title: 'FMCSA 6eyk-hxee MIN_COV_AMOUNT. BIPD minimum on the authority row.', text: formatInsurance(c.bipd_required_amount), cls: filingClass(formatInsurance(c.bipd_required_amount), 'scr-mono') },
    { key: 'forms', label: 'Forms', title: 'Count of Motus insurance form rows for this DOT on c5y8-a4uz. Open the list to read company, form, policy, and effective date.', text: formatCount(c.insurance_filings, 'NOT ON FILE'), cls: filingClass(formatCount(c.insurance_filings, 'NOT ON FILE'), 'scr-mono'), action: 'insurance' },
    { key: 'cargo', label: 'Cargo', title: `${PROVENANCE.auth} Cargo filing.`, text: flagLabel(c.cargo_on_file), cls: filingClass(flagLabel(c.cargo_on_file)), gitKey: 'cargo_file_changed' },
    { key: 'bond', label: 'Bond', title: `${PROVENANCE.auth} Bond / trust.`, text: flagLabel(c.bond_on_file), cls: filingClass(flagLabel(c.bond_on_file)), gitKey: 'bond_on_file_changed' },
    { key: 'oos', label: 'OOS', title: PROVENANCE.oos, text: oosOrderOnFile.value ? String(c.oos_date) : 'None on filing', cls: oosOrderOnFile.value ? ['scr-val--danger', 'scr-mono'] : filingClass('None on filing') },
    { key: 'mcs', label: 'MCS-150', title: PROVENANCE.census, text: formatDate(c.mcs150_date), cls: ['scr-mono'] },
    { key: 'operation', label: 'Operation', title: PROVENANCE.census, text: operationLabel(c.op_type), cls: filingClass(operationLabel(c.op_type)), pin: true },
    { key: 'structure', label: 'Structure', title: PROVENANCE.census, text: c.business_org_desc || 'NOT ON FILE', cls: filingClass(c.business_org_desc || 'NOT ON FILE'), pin: true }
  ]
  const shown: FilingGlanceCell[] = []
  const blank: FilingGlanceCell[] = []
  for (const spec of specs) {
    const git = spec.gitKey ? diffRow(spec.gitKey) : null
    const cell: FilingGlanceCell = { key: spec.key, label: spec.label, title: spec.title, text: spec.text, cls: spec.cls, sub: spec.sub, git, action: spec.action }
    if (spec.pin || git || !BLANK_GLANCE.has(spec.text)) shown.push(cell)
    else blank.push(cell)
  }
  return { shown, blank }
})
const filingBlankTitle = computed(() => filingGlance.value.blank.map(cell => `${cell.title.includes('Household') ? 'Household goods' : cell.label}: ${cell.text}`).join('\n'))

/** Company identity/contact/authority/insurance expandable details block. */
const detailRows = computed(() => {
  const c = props.carrier
  return [
    { group: 'Registration', rows: [
      { label: 'MC / Docket', value: c.mc != null ? String(c.mc) : null, prov: PROVENANCE.auth, mono: true },
      { label: 'DBA / Trade name', value: c.dba ? truncateTradeName(c.dba, 72) : null, full: c.dba, prov: PROVENANCE.census },
      { label: 'Business structure', value: c.business_org_desc, prov: PROVENANCE.census },
      { label: 'Operation class', value: operationLabel(c.op_type), prov: PROVENANCE.census },
      { label: 'Carrier/shipper flags', value: c.carship, prov: PROVENANCE.census, mono: true },
      { label: 'Census add date', value: formatDate(c.add_date), sub: censusTenure(c.add_date) || censusMonths(c.add_date), prov: 'Day this USDOT was added to the census. The year count is from that day to today. It is not an authority grant and it is not continuous active authority.', mono: true },
      { label: 'Reported miles', value: c.mcs150_mileage == null ? null : formatCount(c.mcs150_mileage), sub: c.mcs150_mileage_year ? `MCS-150 year ${c.mcs150_mileage_year}` : undefined, prov: 'FMCSA census az4n-8mr2 mcs150_mileage. The carrier reported this figure for that year. It is not an odometer.', mono: true },
      { label: 'MCS-150 filed', value: formatDate(c.mcs150_date), sub: c.mcs150_outdated === 'Y' ? 'Filing >24 months old' : undefined, prov: PROVENANCE.census, mono: true },
      { label: 'Status code', value: c.status, prov: PROVENANCE.census, mono: true }
    ]},
    { group: 'Contact & location', rows: [
      { label: 'Street address', value: c.street, prov: PROVENANCE.contact },
      { label: 'City / state / zip', value: formatCityState(c.city, c.st, c.zip, c.country), prov: PROVENANCE.contact },
      { label: 'Telephone', value: props.carrier.phone ? formatPhoneDisplay(c.phone) : null, prov: PROVENANCE.contact, mono: true },
      { label: 'Email', value: c.email, prov: PROVENANCE.contact, mono: true },
      { label: 'Address shared with carriers', value: sharedCarrierLabel(c.address_carrier_count, c.address_inactive_count), prov: 'Active count is distinct status A filings on this address. The inactive count, when shown, is status I filings on the same key. The address itself is the street row above.' },
      { label: 'Phone shared with carriers', value: sharedCarrierLabel(c.phone_carrier_count, c.phone_inactive_count), prov: 'Active count is distinct status A filings on this phone. The inactive count, when shown, is status I filings on the same key. The number itself is the telephone row above.' },
      { label: 'Email shared with carriers', value: sharedCarrierLabel(c.email_carrier_count, c.email_inactive_count), prov: 'Active count is distinct status A filings on this email. The inactive count, when shown, is status I filings on the same key. The address itself is the email row above.' },
      { label: 'Officer 1', value: c.officer_1, prov: PROVENANCE.contact },
      { label: 'Officer 2', value: c.officer_2, prov: PROVENANCE.contact }
    ]},
    { group: 'Authority & orders', rows: [
      { label: 'Common authority', value: authorityLabel(c.common_auth), prov: PROVENANCE.auth },
      { label: 'Contract authority', value: authorityLabel(c.contract_auth), prov: PROVENANCE.auth },
      { label: 'Broker authority', value: authorityLabel(c.broker_auth), prov: PROVENANCE.auth },
      { label: 'Property', value: flagLabel(c.property_chk), prov: 'FMCSA 6eyk-hxee property_chk on the one authority row kept for this DOT. Yes is the checkbox. It is not a grant date.' },
      { label: 'Passenger', value: flagLabel(c.passenger_chk), prov: 'FMCSA 6eyk-hxee passenger_chk on the same authority row.' },
      { label: 'Household goods', value: flagLabel(c.hhg_chk), prov: 'FMCSA 6eyk-hxee hhg_chk. A property grant is not a household-goods grant. The words "motor property" do not flip this checkbox.' },
      { label: 'Private authority', value: flagLabel(c.private_auth_chk), prov: 'FMCSA 6eyk-hxee private_auth_chk on the same authority row.' },
      { label: 'Enterprise', value: flagLabel(c.enterprise_chk), prov: 'FMCSA 6eyk-hxee enterprise_chk on the same authority row.' },
      { label: 'Revocation orders (history)', value: formatCount(c.auth_revocations), prov: 'FMCSA wb4f-neki', mono: true },
      { label: 'OOS order date', value: c.oos_date, sub: c.oos_reason ? c.oos_reason : undefined, prov: PROVENANCE.oos, mono: true },
      { label: 'OOS rescinded', value: c.oos_rescinded_date, prov: PROVENANCE.oos, mono: true }
    ]},
    { group: 'Insurance filings', rows: [
      { label: 'BIPD on file', value: formatInsurance(c.bipd_on_file), prov: PROVENANCE.auth },
      { label: 'BIPD min amount', value: formatInsurance(c.bipd_required_amount), prov: 'FMCSA 6eyk-hxee MIN_COV_AMOUNT', mono: true },
      { label: 'Cargo insurance', value: flagLabel(c.cargo_on_file), prov: PROVENANCE.auth },
      { label: 'Cargo required', value: flagLabel(c.cargo_required), prov: PROVENANCE.auth },
      { label: 'Bond / trust', value: flagLabel(c.bond_on_file), prov: PROVENANCE.auth },
      { label: 'Bond required', value: flagLabel(c.bond_required), prov: PROVENANCE.auth }
    ]},
    { group: 'Safety record', rows: [
      { label: 'Safety rating', value: safetyRatingLabel(c.safety_rating), prov: PROVENANCE.insp },
      { label: 'Rating date', value: formatDate(c.safety_rating_date), prov: PROVENANCE.insp, mono: true },
      { label: 'Compliance review', value: c.review_date ? `${formatDate(c.review_date)}${c.review_type ? ` (${c.review_type})` : ''}` : null, prov: PROVENANCE.insp },
      { label: 'Hazmat carrier', value: flagLabel(c.hazmat_indicator), prov: PROVENANCE.census },
      { label: 'General freight', value: flagLabel(c.general_freight), prov: PROVENANCE.census }
    ]}
  ]
})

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
            title="Common or contract authority is Active on the authority filing. This is not an operating verdict."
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
        <LastInspPill :date="carrier.last_insp_date" />
        <span v-if="cleanStreak !== null && cleanStreak >= 2" class="scr-name-facts">
          <span
            class="scr-clean"
            :title="`${cleanStreak} consecutive inspections from the newest row in the history file have violation total 0 and OOS totals 0. A blank count stops the run. This is not a safety rating.`"
          >{{ cleanStreak }} clean in a row</span>
        </span>
        <div class="scr-names">
          <h2 class="scr-name" :title="headline.title">{{ headline.primary }}</h2>
          <small v-if="headline.showLegal" class="scr-legal" :title="`Legal name on the census filing: ${headline.legal}`">{{ headline.legal }}</small>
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
    <div class="scr-body">
      <!-- ------------------------------------------------ -->
      <!-- REGION 1 — COMPANY (identity / authority / insurance) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--company" aria-label="Company region: identity, contact, authority, insurance">
        <div v-if="!headless && (carrier.street || carrier.city)" class="scr-address-line">
          <span class="scr-pair">
            <EntityChip kind="address" :navigate="false" :value="fullAddress" tooltip="Physical address on the census filing" />
            <button
              v-if="sharedCount(carrier.address_carrier_count, carrier.insight_address_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.address_carrier_count} carriers at this address`"
              :title="`${carrier.address_carrier_count} carriers list this address. A shared address is not affiliation.`"
              @click.stop="emit('open-group', { type: 'address', key: carrier.insight_address_key! })"
            >{{ matchLabel(carrier.address_carrier_count) }}<template v-if="showInactiveFilings && carrier.address_inactive_count != null"> · {{ carrier.address_inactive_count }} inactive</template></button>
          </span>
        </div>

        <!-- Contact line — identity and contact live in the company region -->
        <div v-if="!headless || filingDiffs.length || showSecondOfficer" class="scr-contact-line">
          <span v-if="!headless && carrier.phone" class="scr-pair">
            <EntityChip kind="phone" :navigate="false" :value="carrier.phone" tooltip="Phone on the census filing" />
            <button
              v-if="sharedCount(carrier.phone_carrier_count, carrier.insight_phone_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.phone_carrier_count} carriers at this phone`"
              :title="`${carrier.phone_carrier_count} carriers list this phone. A shared phone is not affiliation.`"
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
            <button
              v-if="sharedCount(carrier.email_carrier_count, carrier.insight_email_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.email_carrier_count} carriers at this email`"
              :title="`${carrier.email_carrier_count} carriers list this email. A shared email is not affiliation.`"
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
            <span v-if="carrier.officer_2" class="scr-officer2">{{ carrier.officer_2 }}</span>
          </span>
          <span
            v-else-if="!headless"
            class="scr-officer scr-absent"
            :title="`${PROVENANCE.contact} — no company officers listed on this filing`"
          ><User class="w-3.5 h-3.5" /><span>OFFICERS NOT ON FILE</span></span>
          <table v-if="filingDiffs.length" class="scr-diffs" aria-label="Filing changes in the retained window">
            <caption>Filing changes · last 30 days on file</caption>
            <tbody>
              <tr v-for="row in filingDiffs" :key="row.change_id" :title="`${row.description} Observed ${filingObserved(row.first_observed_at)}.`">
                <th>{{ row.title.replace(/ changed$/, '') }}</th>
                <td class="was">{{ filingWas(row.old_value) }}</td>
                <td class="now">{{ filingWas(row.new_value) }}</td>
                <td class="step" :class="{ up: filingStep(row).startsWith('+'), down: filingStep(row).startsWith('-') }">{{ filingStep(row) }}</td>
                <td class="when">{{ filingObserved(row.first_observed_at) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="scr-region-title scr-region-title--company">
          <Building2 class="w-3.5 h-3.5" />
          <span>Filing & authority</span>
        </div>
        <p v-if="carrier.live_census" class="scr-fleet-note">{{ status.text }} registration from the inactive census file. This USDOT is not in the active and pending snapshot. Inspection, crash, and insurance counts were not loaded with this row.</p>

        <dl class="scr-summary-grid">
          <template v-for="cell in filingGlance.shown" :key="cell.key">
            <dt :title="cell.title">{{ cell.label }}</dt>
            <dd :class="cell.cls" :title="cell.text">
              <button v-if="cell.action === 'insurance'" type="button" class="scr-ins-open" @click="openInsurance">{{ cell.text }}</button>
              <template v-else>{{ cell.text }}</template>
              <span v-if="cell.git" class="scr-git" :title="gitTip(cell.git)">{{ gitText(cell.git) }}</span>
            </dd>
          </template>
        </dl>
        <p v-if="filingGlance.blank.length" class="scr-blank-foot" :title="filingBlankTitle">
          <b>Not on file</b>
          {{ ' ' }}
          <template v-for="(cell, index) in filingGlance.blank" :key="cell.key">
            <button v-if="cell.action === 'insurance'" type="button" @click="openInsurance">{{ cell.label }}</button>
            <span v-else>{{ cell.label }}</span><template v-if="index < filingGlance.blank.length - 1"> · </template>
          </template>
        </p>
        <button v-if="authorityEvents.length > INLINE_LIST" type="button" class="scr-fleet-btn" @click="listDrawer = 'authority'">
          Authority history <b class="scr-mono">{{ authorityEvents.length }}</b>
        </button>
        <ol v-else-if="authorityEvents.length" class="scr-auth-list" aria-label="Authority history">
          <li v-for="(event, index) in authorityEvents" :key="event.docket + event.served + event.action + index">
            {{ event.served }} · {{ event.authority }} · {{ event.action }}<template v-if="event.disposition"> · {{ event.disposition }} {{ event.dispositionServed }}</template>
          </li>
        </ol>
        <p v-else-if="authorityError" class="scr-fleet-note">Authority history did not load. {{ authorityError }}</p>

        <!-- Expand: full company fields -->
        <button
          type="button"
          class="scr-toggle"
          :aria-expanded="companyExpanded"
          @click="companyExpanded = !companyExpanded"
        >
          <component :is="companyExpanded ? ChevronUp : ChevronDown" class="w-3 h-3" />
          <span>{{ companyExpanded ? 'Collapse full company detail' : 'Expand full company detail' }}</span>
        </button>

        <div v-if="companyExpanded" class="scr-detail">
          <div v-for="grp in detailRows" :key="grp.group" class="scr-detail-group">
            <h4 class="scr-detail-group-title">{{ grp.group }}</h4>
            <div
              v-for="row in grp.rows"
              :key="row.label"
              class="scr-detail-row"
              :title="row.full ? `${row.prov}\nFull value: ${row.full}` : row.prov"
              tabindex="0"
            >
              <span class="scr-detail-label">{{ row.label }}</span>
              <span class="scr-detail-value" :class="[row.mono ? 'scr-mono' : '', filingClass(row.value != null && row.value !== '' ? String(row.value) : 'NOT ON FILE'), row.full && row.value !== row.full ? 'scr-detail-clip' : '']">
                <template v-if="row.value != null && row.value !== ''">{{ row.value }}</template>
                <template v-else>NOT ON FILE</template>
                <span v-if="row.sub" class="scr-detail-sub">{{ row.sub }}</span>
              </span>
            </div>
          </div>
          <p class="scr-detail-note">Every value is the raw federal field at its snapshot vintage. Shared-contact counts are build-time observations, not verdicts.</p>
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
            </span>
            <span v-if="vehiclePerUnit != null" class="scr-subcount" title="Vehicle inspections in the 24-month safety file divided by power units on the MCS-150 filing. It is not a utilization measure.">
              Per filed unit <b class="scr-mono">{{ vehiclePerUnit }}</b>
            </span>
            <span class="scr-subcount" title="FMCSA census mcs150_mileage for mcs150_mileage_year. The carrier reported this figure on the MCS-150. It is not an odometer.">
              Reported miles <b class="scr-mono">{{ formatCount(carrier.mcs150_mileage, 'NOT ON FILE') }}</b><template v-if="carrier.mcs150_mileage != null && carrier.mcs150_mileage_year"> · {{ carrier.mcs150_mileage_year }}</template>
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
            <span>Vehicle inspections · 24M</span>
            <b class="scr-mono">{{ formatCount(carrier.vehicle_insp) }}</b>
          </div>
          <div
            v-if="vehicleOosPct !== null"
            class="scr-frac"
            :title="`${vehicleOosF.oos} vehicle OOS results across ${vehicleOosF.insp} 24M inspections (${PROVENANCE.insp}). Federal recorded rate ${formatRate(carrier.vehicle_oos_rate)}.`"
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
          <p v-if="ratePlaces?.vehicle" class="scr-fleet-note" :title="`Place ${ratePlaces.vehicle.place} of ${ratePlaces.vehicle.carriers} filings with at least 5 vehicle inspections in this 24-month file. Place 1 is the lowest recorded vehicle out-of-service rate. This is not a safety rating.`">
            Place <b class="scr-mono">{{ ratePlaces.vehicle.place.toLocaleString('en-US') }}</b> of {{ ratePlaces.vehicle.carriers.toLocaleString('en-US') }} by recorded vehicle out-of-service rate.
          </p>
        </div>
        <div v-if="fleet" class="scr-sightings">

          <div v-if="fleet.makes.length" class="scr-makes">
            <div class="scr-makes-bar">
              <div
                v-for="m in fleet.makes"
                :key="m.make"
                class="scr-makes-seg"
                :style="{ width: m.percent + '%', backgroundColor: m.color }"
                :title="`${m.make}: ${m.count} sightings of ${fleet.totalUnitsInspected} (${m.percent}%). Same VIN counted at each stop.`"
              />
            </div>
            <div class="scr-makes-legend">
              <span
                v-for="m in fleet.makes.slice(0, 4)"
                :key="'lg-' + m.make"
                class="scr-makes-item"
                :title="`${m.make}: ${m.count} roadside sightings`"
              >
                <i :style="{ backgroundColor: m.color }" />
                {{ m.make }} <b>{{ m.count }}</b>
              </span>
            </div>
          </div>
        </div>
        </div>

        <div class="scr-fleet">
          <button
            v-if="!fleet && !fleetLoading && !fleetLoaded"
            type="button"
            class="scr-fleet-btn"
            :title="`${PROVENANCE.fleet} — fetch historical roadside unit records for USDOT ${carrier.dot}`"
            @click="emit('load-fleet')"
          >
            <RefreshCw class="w-3 h-3" />
            <span>Load historical equipment ({{ PROVENANCE.fleet.split(' ')[0] }})</span>
          </button>
          <span v-else-if="fleetLoading" class="scr-fleet-loading">
            <RefreshCw class="w-3 h-3 scr-spin" />
            <span>Loading…</span>
          </span>

          <div v-if="fleetError" class="scr-fleet-error">
            <AlertTriangle class="w-3 h-3" />
            <span>{{ fleetError }}</span>
          </div>

          <template v-if="fleet">
            <button
              type="button"
              class="scr-fleet-btn"
              title="Roadside sightings in the loaded window. A count is stops, not trucks held, and it is not the 24-month inspection total or the filed fleet. The list opens beside the card."
              @click="listDrawer = 'models'"
            >
              Equipment
              <b class="scr-mono">{{ fleet.models.length }}</b> models ·
              <b class="scr-mono">{{ fleet.units.length }}</b> power units ·
              <b class="scr-mono">{{ fleet.seconds.length }}</b> second units
            </button>
          <button v-if="sharedHits.length" type="button" class="scr-fleet-btn" title="The same equipment string on an inspection under another USDOT. The list opens beside the card. A shared string is not a link between the companies." @click="listDrawer = 'shared'">
            Same VIN elsewhere <b class="scr-mono">{{ sharedHits.length }}</b>
          </button>
          </template>
          <div v-else-if="fleetLoaded && !fleet && !fleetError" class="scr-fleet-note scr-fleet-note--ok">
            No historical unit records returned for this window.
          </div>
          <div v-else-if="!fleetLoading && !fleet && !fleetLoaded" class="scr-fleet-note scr-absent">
            Live historical equipment not loaded.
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
            </span>
          </div>
        </header>

        <!-- Driver inspections / OOS — directly under the driver counts -->
        <div class="scr-insp">
          <div class="scr-insp-head">
            <span>Driver inspections · 24M</span>
            <b class="scr-mono">{{ formatCount(carrier.driver_insp) }}</b>
          </div>
          <div
            v-if="driverOosPct !== null"
            class="scr-frac"
            :title="`${driverOosF.oos} driver OOS results across ${driverOosF.insp} 24M inspections (${PROVENANCE.insp}). Federal recorded rate ${formatRate(carrier.driver_oos_rate)}.`"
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
          <p v-if="ratePlaces?.driver" class="scr-fleet-note" :title="`Place ${ratePlaces.driver.place} of ${ratePlaces.driver.carriers} filings with at least 5 driver inspections in this 24-month file. Place 1 is the lowest recorded driver out-of-service rate. This is not a safety rating.`">
            Place <b class="scr-mono">{{ ratePlaces.driver.place.toLocaleString('en-US') }}</b> of {{ ratePlaces.driver.carriers.toLocaleString('en-US') }} by recorded driver out-of-service rate.
          </p>
        </div>
        <div class="scr-shippers" aria-label="Shipper names observed in bills of lading">
          <span class="scr-models-title" title="Names recorded on historical inspection BOL fields; not verified current customers or a complete commercial network.">BOL shipper observations</span>
          <span v-if="shippersLoading" class="scr-fleet-note">Loading…</span>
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
          <span class="scr-events-window">24-month file</span>
        </div>
      </section>
    </div>

    <InspectionPulse :dot="carrier.dot" @select-window="onPulseWindow" />
    <p v-if="historyMix && historyMix.rows" class="scr-fleet-note" :title="`Inspection history rows for this USDOT. F is a scale. R is the roadside. A row with another facility code is in the row count and not in those two figures.`">
      History file: <b class="scr-mono">{{ historyMix.states.toLocaleString('en-US') }}</b> states · <b class="scr-mono">{{ historyMix.scaleRows.toLocaleString('en-US') }}</b> scale · <b class="scr-mono">{{ historyMix.roadRows.toLocaleString('en-US') }}</b> roadside.
    </p>
    <p v-if="citedSection" class="scr-fleet-note" :title="`Most-cited section text on violation file 8mt8-2mdr for this USDOT. ${citedSection.cites.toLocaleString('en-US')} citation rows. This is not the 24-month safety file and not a safety rating.`">
      Most-cited section: {{ citedSection.section }} · <b class="scr-mono">{{ citedSection.cites.toLocaleString('en-US') }}</b> citation rows.
    </p>
    <section class="scr-recent" aria-label="Inspections">
      <p v-if="inspectionsError" role="alert">{{ inspectionsError }}</p>
      <CarrierDashboard v-else :carrier="carrier" :inspections="inspections" :insp-loading="inspectionsLoading" :focus-query="focusQuery" :focus-ymd="jump?.kind === 'inspection' ? jumpYmd : null" :focus-token="jump?.kind === 'inspection' ? jump.token : 0" :window-start="pulseWindow?.start ?? null" :window-end="pulseWindow?.end ?? null" @select-window="onPulseWindow" />
      <SideListDrawer
        :open="listDrawer === 'models'"
        title="Equipment on those sightings"
        note="One row per model, power-unit VIN, or second-unit VIN in this carrier's loaded window. A count is stops, not trucks held, and it is not the 24-month inspection total or the filed fleet. The same truck counts again at every stop."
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
              <b>{{ m.count }}</b>
            </span>
          </div>
        </div>
        <p class="scr-units-title">Power units</p>
        <div class="scr-drawer-list">
          <div v-for="unit in drawerUnits" :key="'pu-' + unit.vin" class="scr-drawer-row scr-drawer-unit">
            <span><b>{{ unitLine(unit) }}</b><small class="scr-mono">{{ unit.vin }}</small></span>
            <b>{{ unit.sightings }}<template v-if="unit.latest"> · {{ unit.latest }}</template></b>
          </div>
        </div>
        <p class="scr-units-title">Second unit on the same stop</p>
        <p class="scr-fleet-note">Written on an inspection under this USDOT. This list does not name other carriers.</p>
        <div class="scr-drawer-list">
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
        :open="listDrawer === 'authority'"
        title="Authority history"
        note="Live AuthHist rows for this USDOT, newest served date first, at most 40. A disposition is the later action on that same row. This is the filing record."
        @close="listDrawer = null"
      >
        <ol class="scr-auth-list">
          <li v-for="(event, index) in authorityEvents" :key="event.docket + event.served + event.action + index">
            {{ event.served }} · {{ event.authority }} · {{ event.action }}<template v-if="event.disposition"> · {{ event.disposition }} {{ event.dispositionServed }}</template>
          </li>
        </ol>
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
      <SideListDrawer
        :open="listDrawer === 'insurance'"
        title="Insurance filings"
        note="Form rows from insurance_filings.parquet for this USDOT. The snapshot count is every form row. This file has no cancellation date, so a revoked or cancelled policy is not a row here."
        @close="listDrawer = null"
      >
        <p v-if="insuranceLoading">Reading the insurance file…</p>
        <p v-else-if="insuranceError">The insurance file did not load. {{ insuranceError }}</p>
        <p v-else-if="!insuranceRows.length">No form row for this USDOT in the live file.</p>
        <div v-else class="scr-ins-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Effective</th>
                <th>Posted</th>
                <th>Form</th>
                <th>Type</th>
                <th>Class</th>
                <th>Company</th>
                <th>Policy</th>
                <th>Docket</th>
                <th>Max coverage</th>
                <th>Underlying</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in insuranceRows" :key="`${row.docket}-${row.formCode}-${row.policyNo}-${index}`">
                <td>{{ row.effectiveDate || '—' }}</td>
                <td>{{ row.posted || '—' }}</td>
                <td>{{ row.formCode || '—' }}</td>
                <td>{{ row.typeCode || '—' }}</td>
                <td>{{ row.classCode || '—' }}</td>
                <td>{{ row.company || '—' }}</td>
                <td>{{ row.policyNo || '—' }}</td>
                <td>{{ row.docket || '—' }}</td>
                <td>{{ moneyOnFile(row.maxCoverage) }}</td>
                <td>{{ moneyOnFile(row.underlyingLimit) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="insuranceRows.length === 200">Showing the newest 200 rows.</p>
          <p><a :href="insuranceJsonUrl" target="_blank" rel="noopener noreferrer">JSON for this USDOT</a></p>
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
.scr-row {
  --scr-bg: #f8fafc;
  --scr-border: #e2e8f0;
  --scr-text: #1e293b;
  --scr-muted: #64748b;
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
  background: linear-gradient(180deg, #ffffff 0%, #fbfcfd 100%);
}
.scr-header-main { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.scr-company-heading { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; min-width: 0; }
.scr-company-heading :deep(.last-insp) { flex: 1 0 100%; }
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
.scr-role--bipd { background: #f8fafc; color: #334155; border-color: #e2e8f0; font-variant-numeric: tabular-nums; }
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
.scr-contact-item .scr-mono { color: #334155; font-size: 11px; }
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
@media (max-width: 720px) {
  .scr-body { grid-template-columns: 1fr; }
}
.scr-row--panel .scr-body { grid-template-columns: 1fr; }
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
  color: #94a3b8;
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
.scr-toggle-inline:hover { background: #e2e8f0; }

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
.scr-detail-row:hover, .scr-detail-row:focus { background: #ffffff; outline: none; }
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
  font-size: 26px; font-weight: 800; letter-spacing: -0.02em;
  color: var(--scr-text); line-height: 1;
  font-variant-numeric: tabular-nums;
}
.scr-big-num.scr-absent { font-size: 13px; font-weight: 700; }
.scr-big-label { font-size: 11px; color: var(--scr-faint); text-transform: uppercase; letter-spacing: 0.04em; }
.scr-big--slim .scr-big-num { font-size: 22px; }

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
  background: #ffffff; border: 1px solid var(--scr-border); border-radius: 7px;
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
  display: inline-flex; align-items: center; gap: 5px; align-self: flex-start;
  font-size: 11px; font-weight: 600; color: #0e7490;
  background: #f0f9ff; border: 1px solid #bae6fd;
  border-radius: 6px; padding: 2px 8px; cursor: pointer;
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
.scr-units-title { margin: 0; font-size: 10px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-muted, #526777); }
.scr-unit { display: flex; flex-direction: column; gap: 1px; padding: 4px 6px; border: 1px solid var(--omc-line, #dce5eb); border-radius: 8px; background: #fff; font-size: 11px; line-height: 1.3; }
.scr-unit b { font-size: 12px; color: var(--omc-ink, #172b3a); }
.scr-unit span { color: var(--omc-muted, #526777); }
.scr-makes { display: flex; flex-direction: column; gap: 3px; }
.scr-makes-bar { display: flex; height: 7px; border-radius: 999px; overflow: hidden; }
.scr-makes-seg { height: 100%; }
.scr-makes-legend { display: flex; gap: 8px; flex-wrap: wrap; }
.scr-makes-item {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-makes-item i { width: 7px; height: 7px; border-radius: 999px; display: inline-block; }
.scr-makes-item b { color: var(--scr-text); }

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
  background: #ffffff; border: 1px solid var(--scr-border);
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
  background: #ffffff; border: 1px solid var(--scr-border); border-radius: 7px;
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
  color: #dbe4ee; background: #0f172a;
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
.scr-summary-grid dd.scr-absent,.scr-detail-value.scr-absent{color:#94a3b8;font-weight:450}
.scr-ins-open{border:0;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left}
.scr-ins-open:hover{text-decoration:underline}
.scr-ins-modal{position:fixed;inset:0;z-index:70;display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;background:rgba(16,44,54,.55);overflow:auto}
.scr-ins-sheet{width:min(980px,100%);max-width:100%;min-width:0;box-sizing:border-box;margin:auto;padding:14px;background:#f4f7f8;border:1px solid #dce5eb;border-radius:16px;color:#172b3a}
.scr-ins-sheet header{display:flex;align-items:center;justify-content:space-between;gap:12px}
.scr-ins-sheet h2{margin:0;font-size:15px}
.scr-ins-sheet header button{border:1px solid #dce5eb;background:#fff;border-radius:8px;padding:4px 10px;cursor:pointer}
.scr-ins-sheet p{margin:8px 0;font-size:12px;line-height:1.45;color:#526777}
.scr-ins-sheet a{color:#007c38}
.scr-ins-table-wrap{overflow:auto;max-width:100%;background:#fff;border:1px solid #dce5eb;border-radius:10px}
.scr-ins-sheet table{width:100%;border-collapse:collapse;font-size:12px}
.scr-ins-sheet th,.scr-ins-sheet td{padding:6px 8px;text-align:left;border-bottom:1px solid #e7eef2;white-space:nowrap}
.scr-ins-sheet th{font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#64748b}
.scr-insp{padding:4px 6px;border-radius:5px;gap:3px}.scr-insp-head b{font-size:14px}.scr-oos-count{font-size:12px}.scr-oos-rate{font-size:11px;color:#52616f}
.scr-makes-bar{height:4px}.scr-makes-legend{gap:4px 8px}.scr-models-title{font-size:11px;text-transform:none;letter-spacing:0;font-weight:400}.scr-model-tag{font-size:11px;padding:1px 5px}.scr-models-list{gap:3px}
.scr-fleet-note{font-size:11px;display:flex;gap:4px;align-items:center;color:#7a8793}.scr-fleet-meta{font-size:11px}.scr-fleet-meta b{font-size:12px}
.scr-header{padding:6px 8px;align-items:center;flex-wrap:nowrap}.scr-contact-line{padding:5px 2px 3px;gap:6px 12px;font-size:13.5px;color:#243744}.scr-header-side{flex-wrap:wrap;margin-left:auto}.scr-name{flex:0 1 auto;white-space:normal;font-size:18px;line-height:1.2;max-width:none;letter-spacing:-.02em;font-weight:750;padding:0}.scr-vintage{display:none}
.scr-address-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:1px 2px 0}
.scr-address-line :deep(.ec-addr-card){width:auto!important;flex:0 1 auto;max-width:100%}
.scr-contact-line :deep(.ec-phone),
.scr-contact-line :deep(.ec-email){font-size:14px!important;height:30px!important;padding:4px 11px!important;border-radius:7px!important}
.scr-contact-line :deep(.ec-copy-btn){width:26px!important;height:26px!important}
.scr-contact-item{font-size:13.5px}
.scr-officer{margin-top:8px}
.scr-git{margin-left:4px;font-size:11px;font-weight:750;font-variant-numeric:tabular-nums;color:#64748b;letter-spacing:0}
.scr-git.up{color:#047857}
.scr-git.down{color:#be123c}
.scr-diffs{flex:1 0 100%;width:100%;margin-top:6px;border-collapse:collapse;font-size:11px;line-height:1.3}
.scr-diffs caption{caption-side:top;text-align:left;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#008938;padding:0 0 3px}
.scr-diffs th,.scr-diffs td{padding:2px 6px 2px 0;text-align:left;font-weight:500;white-space:nowrap}
.scr-diffs th{color:#334155;font-weight:650;max-width:140px;overflow:hidden;text-overflow:ellipsis}
.scr-diffs .was{color:#94a3b8;text-decoration:line-through}
.scr-diffs .now{color:#0f172a;font-weight:700}
.scr-diffs .step{font-variant-numeric:tabular-nums;color:#64748b}
.scr-diffs .step.up{color:#047857}
.scr-diffs .step.down{color:#be123c}
.scr-diffs .when{color:#64748b;font-variant-numeric:tabular-nums}
.scr-footer{padding:3px 10px}.scr-footer-vintage,.scr-footer-src{font-size:10px;color:#778592}.scr-crash-cats{display:flex;flex-direction:row;gap:10px;flex-wrap:wrap}.scr-crash-cat{gap:4px}.scr-crash-last{flex-basis:100%}
.scr-recent{border-top:1px solid var(--scr-border);background:#fff;padding:2px 0 4px}
.scr-recent header{display:flex;justify-content:space-between;align-items:baseline;gap:4px 8px;flex-wrap:wrap;margin-bottom:4px}.scr-recent header>span{display:flex;align-items:center;gap:5px;color:#536371;font-size:11px;font-weight:600}.scr-recent header small{font-size:10px;color:#7a8793}.scr-recent p{font-size:11px;color:#697987;margin:4px 0}
@media(max-width:720px){.scr-header{flex-wrap:wrap}.scr-region{border-bottom:1px solid var(--scr-border)}}
.scr-shippers{display:grid;gap:5px;border-top:1px solid var(--scr-border);padding-top:7px;margin-top:3px}
.scr-shipper-chips{display:flex;flex-wrap:wrap;gap:4px}.scr-shipper-chip{font-size:10px;line-height:1.5;background:#fff;border:1px solid #dce5e9;border-radius:4px;padding:1px 5px;color:#536371}.scr-shipper-chip b{color:#243c32;margin-left:3px;font-variant-numeric:tabular-nums}
.scr-address-line :deep(.ec-addr-street),
.scr-address-line :deep(.ec-addr-sub){overflow-wrap:anywhere}
/* Company boundary: larger existing DOT badge, top-edge marker, no new identity widget. */
.scr-row{container-type:inline-size;container-name:scr;border-top:3px solid #3b716b;border-radius:8px;box-shadow:0 1px 3px #243b4710}
.scr-row.scr-row--details{border:0;border-bottom:1px solid var(--scr-border);border-radius:0;box-shadow:none;background:#f8fdfb}
.scr-region--company{padding-top:3px;padding-left:5px}
.scr-header-main{gap:5px 7px;align-items:center}
.scr-company-anchor{margin-left:-2px;margin-top:-2px}
.scr-company-anchor :deep(.ec-num-badge){--ec-tab-h:40px;--ec-plate-h:34px;--ec-num-size:23px;--ec-num-track:0.04em;--ec-dot-letter:12px;--ec-mc-letter:16px;padding:0!important}
.scr-company-anchor :deep(.ec-num-val){font-size:23px!important;line-height:1.1!important;letter-spacing:0.04em!important;padding:0 8px!important}
.scr-company-anchor :deep(.ec-vlabel){padding:2px 3px!important}
.scr-company-anchor :deep(.ec-dot .ec-vlabel > span){font-size:12px!important}
.scr-company-anchor :deep(.ec-mc .ec-vlabel > span){font-size:16px!important}
.scr-shipper-chips{gap:2px;align-items:center}
.scr-shipper-chip{padding:0 4px;font-size:9.5px;line-height:1.35;border-radius:3px;min-height:17px;max-width:145px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:-.015em;background:#f7faf9;border-color:#e0e8e5;cursor:pointer}
.scr-shipper-chip b{margin-left:2px;font-size:10px}.scr-shipper-chip:hover,.scr-shipper-chip:focus-visible{background:#e8f2ee;border-color:#85b4a1;max-width:none}
.scr-drawer-search{width:100%;box-sizing:border-box;margin-bottom:8px;padding:6px 8px;border:1px solid #d5e0e6;border-radius:6px;font-size:13px}
.scr-drawer-list{display:flex;flex-direction:column;gap:4px}
.scr-drawer-row{display:flex;justify-content:space-between;gap:12px;align-items:baseline;text-align:left;background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:6px 8px;color:#1e293b;font-size:12px;text-decoration:none;cursor:pointer}
.scr-drawer-row b{font-variant-numeric:tabular-nums;color:#334155}
.scr-drawer-row small{display:block;color:#64748b}
.scr-drawer-actions{display:inline-flex;align-items:center;gap:8px;flex:none}
.scr-drawer-actions button{border:1px solid #d5e0e6;background:#fff;border-radius:6px;padding:2px 6px;font-size:11px;cursor:pointer;color:#172b3a}
.scr-drawer-unit{align-items:flex-start}

.scr-body { align-items: stretch; }
.scr-region--trucks,
.scr-region--drivers,
.scr-region--events { padding: 4px 8px 5px; gap: 3px; }
.scr-headrow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px 8px;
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
  background: #f8fafc;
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
.scr-makes-item { white-space: nowrap; }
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
  background: #fff;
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
.scr-fleet { gap: 3px; }
.scr-models { gap: 2px; }
.scr-shippers { gap: 3px; padding-top: 4px; margin-top: 1px; }
.scr-events-foot { margin-top: 1px; }
.scr-insp-head, .scr-frac, .scr-region { min-width: 0; }
.scr-insp-head > span, .scr-subcount { min-width: 0; }
@container scr (max-width: 1100px) {
  .scr-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .scr-headrow .scr-big-num,
  .scr-headrow .scr-big--slim .scr-big-num { font-size: 14px; }
  .scr-split, .scr-event-cols { grid-template-columns: minmax(0, 1fr); }
  .scr-insp-head { flex-wrap: wrap; }
  .scr-insp-head b, .scr-event-cols .scr-stat > b { font-size: 13px; }
}
@container scr (max-width: 680px) {
  .scr-body { grid-template-columns: minmax(0, 1fr); }
  .scr-summary-grid { grid-template-columns: auto minmax(0, 1fr); }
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
}
</style>
