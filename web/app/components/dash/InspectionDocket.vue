<script setup lang="ts">
/**
 * InspectionDocket — roadside event table with citation lines.
 *
 * Presentation and local UI state. The parent dashboard loads inspections,
 * MCMIS citation lines, and roadside units once per carrier.
 *
 * Honesty:
 *  - a plate is one inspection's reading, not a fixed identity;
 *  - citation codes stay the published MCMIS strings, with punctuation;
 *  - SMS severity is a catalog value, labeled as such, and stays blank on a miss.
 */
import { ref, computed, watch, nextTick } from 'vue'
import { CalendarDays, ChevronDown, ChevronRight, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-vue-next'
import { docketFiltersActive, type DocketFilters } from '~/composables/useDocketInspections'
import { inspectionSearchHits, type InspectionRecord, type InspectionSearchHit } from '~/composables/useDuckDB'
import {
  cachedViolationFile,
  cachedViolationPrevalence,
  catalogHasSmsCode,
  catalogSmsEntry,
  fetchViolationCatalog,
  fetchViolationPrevalence,
  smsCatalogCode,
  type InspectionViolationRecord
} from '~/composables/useCarrierViolations'
import { matchInspectionUnits, type DocketInspectionReport, type RoadsideTractorRecord } from '~/composables/useCarrierFleet'
import { normalizeStationText, type StationLookupRow } from '~/composables/useStats'

const props = withDefaults(defineProps<{
  inspections: InspectionRecord[]
  violations: InspectionViolationRecord[]
  tractors: RoadsideTractorRecord[]
  reports?: DocketInspectionReport[]
  loading?: boolean
  loadingViolations?: boolean
  violationsError?: string
  /** Page search text. An inspection id or report number marks that one row. */
  focusQuery?: string
  /** YYYYMMDD of the inspection the pulse asked to show. */
  focusYmd?: number | null
  focusToken?: number
  /** Inclusive YYYYMMDD span chosen from the history pulse. Null shows the loaded list. */
  windowStart?: number | null
  windowEnd?: number | null
  total?: number
  page?: number
  pageSize?: number
  query?: string
  filters?: DocketFilters
  states?: string[]
  statesError?: string
  /** Published scale-station figures keyed STATE|normalized location (F-only, ≥25 insp). */
  stationLookup?: Record<string, StationLookupRow> | null
  /** idle | loading | ready | missing — an older generation has no station_lookup. */
  stationLookupState?: 'idle' | 'loading' | 'ready' | 'missing'
  /** Publication window label for provenance tooltips, e.g. "2023-01-01 → 2024-12-31". */
  stationWindow?: string
  /** Roadside unit rows load on an explicit request, never on docket open. */
  unitsState?: 'idle' | 'loading' | 'ready' | 'missing' | 'error'
  unitsError?: string
}>(), {
  reports: () => [],
  loading: false,
  loadingViolations: false,
  violationsError: '',
  focusQuery: '',
  focusYmd: null,
  focusToken: 0,
  windowStart: null,
  windowEnd: null,
  total: 0,
  page: 1,
  pageSize: 25,
  query: '',
  filters: () => ({}),
  states: () => [],
  statesError: '',
  stationLookup: null,
  stationLookupState: 'idle',
  stationWindow: '',
  unitsState: 'idle',
  unitsError: ''
})

const emit = defineEmits<{
  (e: 'select-window', range: { start: number; end: number } | null): void
  (e: 'select-page', page: number): void
  (e: 'search-query', query: string): void
  (e: 'select-filters', filters: DocketFilters): void
  (e: 'load-units'): void
}>()
const dateFrom = ref('')
const dateTo = ref('')
const datesOpen = ref(false)
const filtersOpen = ref(false)
const draftOos = ref(Boolean(props.filters?.oosOnly))
const draftViol = ref(Boolean(props.filters?.violationsOnly))
const draftLevel = ref(props.filters?.level != null ? String(props.filters.level) : '')
const draftState = ref((props.filters?.state || '').toUpperCase())

function formatInspDate(d: number): string {
  const s = String(d)
  if (s.length !== 8) return s
  return `${s.substring(0, 4)}-${s.substring(4, 6)}-${s.substring(6, 8)}`
}

function getLevelLabel(lvl: number): string {
  switch (lvl) {
    case 1: return 'Level 1 · Full Standard'
    case 2: return 'Level 2 · Walk-Around'
    case 3: return 'Level 3 · Driver-Only'
    case 4: return 'Level 4 · Special Study'
    case 5: return 'Level 5 · Vehicle-Only'
    case 6: return 'Level 6 · Hazmat/Rad'
    default: return `Level ${lvl}`
  }
}

const expandedInspections = ref<Set<string>>(new Set())

function toggleInspectionExpand(key: string) {
  const next = new Set(expandedInspections.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedInspections.value = next
}

function inspectionKey(insp: InspectionRecord, idx: number): string {
  return `${insp.date}|${insp.st}|${insp.lvl}|${insp.inspectionId || ''}|${idx}`
}

// MCMIS 876r-jsdb lines join on inspection_id. A date match would paste one
// stop's citations onto every inspection that day.
const violationsByInspection = computed(() => {
  const map = new Map<string, InspectionViolationRecord[]>()
  for (const v of props.violations) {
    const id = v.inspectionId.trim()
    if (!id) continue
    const bucket = map.get(id)
    if (bucket) bucket.push(v)
    else map.set(id, [v])
  }
  return map
})

function violationsFor(insp: InspectionRecord): InspectionViolationRecord[] {
  const id = (insp.inspectionId || '').trim()
  if (!id) return []
  return violationsByInspection.value.get(id) ?? []
}

const unlinkedViolations = computed(() => {
  const ids = new Set(props.inspections.map(i => (i.inspectionId || '').trim()).filter(Boolean))
  return props.violations.filter(v => !v.inspectionId || !ids.has(v.inspectionId))
})

const showUnlinkedViolations = ref(false)

function unitMatch(insp: InspectionRecord) {
  return matchInspectionUnits(insp, props.tractors, props.reports)
}

/** True only after the visitor asked for the roadside unit rows for this docket. */
const unitsLoaded = computed(() => props.unitsState === 'ready')

function tractorsFor(insp: InspectionRecord): RoadsideTractorRecord[] {
  return unitMatch(insp).units
}

const INSPECTION_JSON = 'https://data.transportation.gov/resource/fx4q-ay7w.json'

function sodaString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/** Official fx4q-ay7w JSON for this row.
 *  The history report number addresses that report when it is present.
 *  One unit-file report number is the fallback.
 *  Otherwise the link is every inspection for this USDOT on that date in that state.
 */
function inspectionJsonLink(insp: InspectionRecord): { href: string; title: string } | null {
  const state = insp.st.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(state)) return null
  const historyReport = (insp.report || '').trim()
  const unitReports = !unitsLoaded.value ? [] : [...new Set(
    tractorsFor(insp)
      .map(t => t.reportNumber.trim())
      .filter(n => /^[A-Za-z0-9-]{1,32}$/.test(n))
  )]
  const reports = /^[A-Za-z0-9-]{1,32}$/.test(historyReport) ? [historyReport] : unitReports
  if (reports.length === 1 && Number.isSafeInteger(insp.dot) && insp.dot > 0) {
    const where = `report_state=${sodaString(state)} AND report_number=${sodaString(reports[0]!)} AND dot_number=${sodaString(String(insp.dot))}`
    return {
      href: `${INSPECTION_JSON}?${new URLSearchParams({ '$where': where, '$limit': '5' })}`,
      title: `Official inspection file fx4q-ay7w for report ${state} ${reports[0]}, USDOT ${insp.dot}.`
    }
  }
  const date = String(insp.date)
  if (!/^\d{8}$/.test(date) || !Number.isSafeInteger(insp.dot) || insp.dot <= 0) return null
  const where = `dot_number=${sodaString(String(insp.dot))} AND insp_date=${sodaString(date)} AND report_state=${sodaString(state)}`
  const scope = reports.length > 1
    ? `${reports.length} report numbers share this date and state, so the file lists each matching inspection.`
    : 'No single report number is on this history row or its unit file, so this is every inspection for this USDOT on this date in this state.'
  return {
    href: `${INSPECTION_JSON}?${new URLSearchParams({ '$where': where, '$limit': '25' })}`,
    title: `Official inspection file fx4q-ay7w for USDOT ${insp.dot} on ${formatInspDate(insp.date)} in ${state}. ${scope}`
  }
}

function tractorLabel(r: RoadsideTractorRecord): string {
  return [r.year, r.make, r.model].filter(Boolean).join(' ')
}

function tractorTitle(t: RoadsideTractorRecord): string {
  const recorded = t.recordedMake && t.recordedMake !== t.make.toUpperCase()
    ? ` Recorded unit_make ${t.recordedMake}.` : ''
  return `${tractorLabel(t)} · VIN ${t.vin}${t.license ? ` · ${t.licenseState} ${t.license}` : ''}.${recorded}`
}

const unitQuery = ref(props.query)
let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(() => props.query, (value) => {
  if (value !== unitQuery.value) unitQuery.value = value
})
watch(unitQuery, (value) => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    if (value.trim() !== props.query.trim()) emit('search-query', value.trim())
  }, 250)
})

function normalizePlate(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase()
}

function compactToken(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9%]/g, '')
}

const root = ref<HTMLElement | null>(null)
const scrolledKey = ref('')

function matchedHit(insp: InspectionRecord): InspectionSearchHit | null {
  const query = props.focusQuery.trim()
  if (!query) return null
  const hits = inspectionSearchHits(query).filter(hit => hit.dot === insp.dot)
  for (const hit of hits) {
    const dated = hit.date > 0 && /^[A-Z]{2}$/.test(hit.state)
    if (dated && (insp.date !== hit.date || insp.st !== hit.state)) continue
    const reports = unitsLoaded.value ? tractorsFor(insp).map(t => (t.reportNumber || '').trim().toUpperCase()).filter(Boolean) : []
    if (hit.reportNumber && reports.length > 0 && !reports.includes(hit.reportNumber)) continue
    if (!dated && (!hit.reportNumber || reports.length === 0)) continue
    return hit
  }
  return null
}

function hitBadge(insp: InspectionRecord): string {
  const hit = matchedHit(insp)
  if (!hit) return ''
  if (hit.kind === 'inspection_id' && hit.inspectionId) {
    return hit.reportNumber ? `inspection ${hit.inspectionId} · report ${hit.reportNumber}` : `inspection ${hit.inspectionId}`
  }
  return hit.reportNumber ? `report ${hit.reportNumber}` : ''
}

const focusNote = computed(() => {
  const query = props.focusQuery.trim()
  if (!query || !props.inspections.length) return ''
  const mine = inspectionSearchHits(query).filter(hit => props.inspections.some(insp => insp.dot === hit.dot))
  const hit = mine[0]
  if (!hit) return ''
  const label = hit.kind === 'inspection_id' && hit.inspectionId ? `inspection ${hit.inspectionId}` : `report ${hit.reportNumber}`
  const when = hit.date > 0 ? formatInspDate(hit.date) : ''
  const where = /^[A-Z]{2}$/.test(hit.state) ? hit.state : ''
  const place = [when, where].filter(Boolean).join(' · ')
  const prefix = `This search is ${label}${place ? ` · ${place}` : ''}.`
  if (props.inspections.some(insp => matchedHit(insp))) return `${prefix} That row is marked in the list.`
  const onDate = hit.date > 0 && props.inspections.some(insp => insp.date === hit.date && (!hit.state || insp.st === hit.state))
  if (!unitsLoaded.value && hit.reportNumber && !hit.inspectionId) {
    return `${prefix} The roadside unit file is not loaded, so a report number cannot be marked on a row.`
  }
  if (onDate && hit.reportNumber) return `${prefix} The unit file for that day does not list report ${hit.reportNumber}, so no single row is marked.`
  return `${prefix} That date is not in the inspections loaded for this company.`
})

const focusScrollKey = computed(() => {
  const marks = props.inspections.map((insp, index) => {
    const badge = hitBadge(insp)
    return badge ? `${index}:${badge}` : ''
  }).filter(Boolean)
  return marks.length ? `${props.focusQuery}|${marks.join(',')}|${props.tractors.length}|${props.loading ? 1 : 0}` : ''
})

watch(focusScrollKey, async (key) => {
  if (!key || key === scrolledKey.value) return
  const idx = filteredInspections.value.findIndex(insp => matchedHit(insp))
  if (idx < 0) return
  await nextTick()
  const el = root.value?.querySelector('[data-inspection-hit="true"]')
  if (!(el instanceof HTMLElement)) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  scrolledKey.value = key
})

/** How many citation chips stay on the closed row. The rest open under Expand. */
const CHIP_PREVIEW = 5

function unitLine(insp: InspectionRecord): string {
  if (!unitsLoaded.value) return ''
  const match = unitMatch(insp)
  if (match.assigned && match.units.length === 1) {
    const t = match.units[0]!
    return [tractorLabel(t), t.vin, plateLine(insp)].filter(Boolean).join(' · ')
  }
  if (match.units.length) return `${match.units.length} units · ${match.units.slice(0, 2).map(t => t.vin).filter(Boolean).join(' · ')}`
  return ''
}

function placeName(insp: InspectionRecord): string {
  const loc = (insp.loc || '').trim()
  const st = (insp.st || '').trim()
  if (!loc) return st
  if (!st) return loc
  // 'US' is a report-state bucket for border stations, not a place suffix —
  // LAREDO TX must not render as "LAREDO TX US".
  if (st.toUpperCase() === 'US') return loc
  const locU = loc.toUpperCase()
  const stU = st.toUpperCase()
  if (locU === stU || locU.endsWith(` ${stU}`)) return loc
  return `${loc} ${st}`
}

/** Labels the producer excludes from station_lookup (raw compare, uppercased here). */
const STATION_EXCLUDED_LOCS = new Set(['ROADSIDE', 'UNKNOWN', 'NONE', 'N/A', 'NA'])

/** Published row for this stop, or null: road row, no lookup, or no entry. */
function stationDetail(insp: InspectionRecord): StationLookupRow | null {
  if (insp.fac !== 'F' || !props.stationLookup || !insp.loc || !insp.st) return null
  return props.stationLookup[`${insp.st}|${normalizeStationText(insp.loc)}`] ?? null
}

/** The published history row records the location text as the state only. */
function stateOnlyPlace(insp: InspectionRecord): boolean {
  if (insp.fac !== 'F' || !insp.loc || !insp.st) return false
  return normalizeStationText(insp.loc) === insp.st.trim().toUpperCase()
}

/** A named F location the producer would key (length, exclusions, state-only). */
function stationNamedLoc(insp: InspectionRecord): boolean {
  if (insp.fac !== 'F' || !insp.loc || !insp.st) return false
  const loc = normalizeStationText(insp.loc)
  return loc.length > 2 && !STATION_EXCLUDED_LOCS.has(loc) && loc !== insp.st.trim().toUpperCase()
}

/** Named F location with no lookup entry while the lookup is loaded. */
function stationBelowFloor(insp: InspectionRecord): boolean {
  return stationNamedLoc(insp) && !stationDetail(insp) && props.stationLookupState === 'ready'
}

function stationSummary(insp: InspectionRecord): string {
  const row = stationDetail(insp)
  if (!row) return ''
  const [code, total, , withOos, median] = row
  const parts: string[] = []
  if (code) parts.push(`Station ${code}`)
  parts.push(`${total.toLocaleString('en-US')} scale insp`)
  parts.push(total > 0 ? `${((withOos / total) * 100).toFixed(1)}% OOS` : '—')
  if (median > 0) parts.push(`${median % 1 === 0 ? median : median.toFixed(1)} min median`)
  return parts.join(' · ')
}

/** Name only — no DOT chip here, matching the /stats station table. */
function stationTopLine(insp: InspectionRecord): string {
  const row = stationDetail(insp)
  if (!row || !row[6]) return ''
  return row[7] ? `Top: ${row[6]} ×${row[7].toLocaleString('en-US')}` : `Top: ${row[6]}`
}

/** Provenance tooltip: file, window, formula, floor. */
function stationTitle(insp: InspectionRecord): string {
  const row = stationDetail(insp)
  if (!row) return ''
  const [code, total, withViol, withOos, median] = row
  const head = `inspection_analytics.json${props.stationWindow ? ` · window ${props.stationWindow}` : ''}`
  const figures = `${total.toLocaleString('en-US')} recorded scale (F) inspections${code ? ` · station ${code}` : ''}`
    + ` · OOS rate = ${withOos}/${total} = ${total > 0 ? ((withOos / total) * 100).toFixed(1) : '0.0'}%`
    + ` · median = ${median} min over rows with duration 1–360 min · ${withViol} with violations`
  return `${head}\n${figures}\nF-only lookup; stations under 25 recorded scale inspections are not included.`
}

function placeTitle(insp: InspectionRecord): string {
  const parts: string[] = [placeName(insp), insp.fac === 'F' ? 'Scale' : 'Road'].filter(Boolean)
  const summary = stationSummary(insp)
  if (summary) parts.push(`station detail: ${summary}`)
  else if (stateOnlyPlace(insp)) parts.push('location recorded as state only')
  else if (stationBelowFloor(insp)) parts.push('no matching station detail in the published lookup')
  else if (insp.fac === 'F' && props.stationLookupState === 'missing' && stationNamedLoc(insp)) {
    parts.push('weigh-station detail unavailable on this generation')
  }
  const shipper = insp.shipper || (unitsLoaded.value ? unitMatch(insp).shippers[0] : '') || ''
  if (shipper) parts.push(shipper)
  return parts.join(' · ')
}

function inPulseWindow(date: number): boolean {
  if (props.windowStart == null || props.windowEnd == null) return true
  return date >= props.windowStart && date <= props.windowEnd
}

function typedYmd(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const n = Number(value.replaceAll('-', ''))
  return Number.isInteger(n) ? n : null
}

function commitDates() {
  const start = typedYmd(dateFrom.value)
  const end = typedYmd(dateTo.value)
  if (start && end && start <= end) emit('select-window', { start, end })
  else if (!dateFrom.value && !dateTo.value) emit('select-window', null)
}

function applyDates() {
  commitDates()
  datesOpen.value = false
}

function clearDates() {
  dateFrom.value = ''
  dateTo.value = ''
  emit('select-window', null)
  datesOpen.value = false
}

function currentFilters(): DocketFilters {
  const level = Number(draftLevel.value)
  return {
    oosOnly: draftOos.value,
    violationsOnly: draftViol.value,
    level: Number.isInteger(level) && level >= 1 && level <= 6 ? level : null,
    state: draftState.value
  }
}

function sameFilters(a?: DocketFilters, b?: DocketFilters): boolean {
  return Boolean(a?.oosOnly) === Boolean(b?.oosOnly)
    && Boolean(a?.violationsOnly) === Boolean(b?.violationsOnly)
    && (a?.level ?? null) === (b?.level ?? null)
    && (a?.state || '').toUpperCase() === (b?.state || '').toUpperCase()
}

function emitFilters() {
  const next = currentFilters()
  if (!sameFilters(next, props.filters)) emit('select-filters', next)
}

function clearFilters() {
  draftOos.value = false
  draftViol.value = false
  draftLevel.value = ''
  draftState.value = ''
  emitFilters()
}

function toggleDates() {
  datesOpen.value = !datesOpen.value
  if (datesOpen.value) filtersOpen.value = false
}

function toggleFilters() {
  filtersOpen.value = !filtersOpen.value
  if (filtersOpen.value) datesOpen.value = false
}

watch(() => props.filters, (filters) => {
  draftOos.value = Boolean(filters?.oosOnly)
  draftViol.value = Boolean(filters?.violationsOnly)
  draftLevel.value = filters?.level != null ? String(filters.level) : ''
  draftState.value = (filters?.state || '').toUpperCase()
}, { deep: true })

watch([draftOos, draftViol, draftLevel, draftState], () => emitFilters())

const filterCount = computed(() => {
  let n = 0
  if (draftOos.value) n += 1
  if (draftViol.value) n += 1
  if (draftLevel.value) n += 1
  if (draftState.value) n += 1
  return n
})

const emptyListLabel = computed(() => {
  if (unitQuery.value.trim()) return 'No inspection on this carrier matches that search.'
  if (docketFiltersActive(props.filters)) return 'No inspection on this carrier matches these filters.'
  if (props.windowStart != null && props.windowEnd != null) return 'No inspections in this date range.'
  return 'No inspections in this file.'
})

const filterCaption = computed(() => {
  const bits: string[] = []
  if (props.filters?.oosOnly) bits.push('OOS')
  if (props.filters?.violationsOnly) bits.push('violations')
  if (props.filters?.level) bits.push(`L${props.filters.level}`)
  const state = (props.filters?.state || '').toUpperCase()
  if (state) bits.push(state)
  return bits.length ? `${bits.join(' · ')} · ` : ''
})

watch(() => [props.windowStart, props.windowEnd] as const, ([start, end]) => {
  dateFrom.value = start != null ? ymdLabel(start) : ''
  dateTo.value = end != null ? ymdLabel(end) : ''
})

function ymdLabel(value: number): string {
  const s = String(value)
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s
}

const dateRangeLabel = computed(() => {
  if (dateFrom.value && dateTo.value) return `${dateFrom.value} – ${dateTo.value}`
  if (dateFrom.value) return `from ${dateFrom.value}`
  if (dateTo.value) return `to ${dateTo.value}`
  return ''
})

function reportLabel(insp: InspectionRecord): string {
  if (insp.report) return insp.report
  if (!unitsLoaded.value) return ''
  const numbers = [...new Set(tractorsFor(insp).map(t => t.reportNumber.trim()).filter(Boolean))]
  if (numbers.length === 1) return numbers[0]!
  if (numbers.length > 1) return `${numbers.length} reports`
  return ''
}

function reportTitle(insp: InspectionRecord): string {
  if (insp.report) return `Report number on the history row: ${insp.report}`
  const label = reportLabel(insp)
  return label ? `Report number from the unit file: ${label}` : 'No report number on this history row or its unit file'
}

function plateLine(insp: InspectionRecord): string {
  if (!unitsLoaded.value) return ''
  const units = unitMatch(insp).units
  if (unitMatch(insp).assigned && units.length === 1 && units[0]?.license) {
    return `${units[0].licenseState} ${units[0].license}`.trim()
  }
  return ''
}

function inspectionHaystack(insp: InspectionRecord): { text: string; compact: string } {
  catalogTick.value
  const parts: string[] = [
    formatInspDate(insp.date),
    String(insp.date),
    insp.st,
    insp.loc || '',
    insp.shipper || '',
    insp.fac === 'F' ? 'Scale' : 'Road',
    getLevelLabel(insp.lvl),
    `L${insp.lvl}`,
    insp.report || '',
    insp.inspectionId || '',
    reportLabel(insp),
    insp.dur_min != null ? `${insp.dur_min}m` : '',
    insp.gcvw != null ? String(insp.gcvw) : '',
    insp.oos > 0 ? `${insp.oos} OOS` : '',
    insp.viol > 0 ? `${insp.viol} viol` : 'Clean',
    placeName(insp)
  ]
  for (const t of (unitsLoaded.value ? tractorsFor(insp) : [])) {
    parts.push(
      t.vin,
      t.make,
      t.recordedMake,
      t.model,
      t.year != null ? String(t.year) : '',
      t.license,
      t.licenseState,
      `${t.licenseState} ${t.license}`,
      t.reportNumber,
      tractorLabel(t)
    )
  }
  for (const v of violationsFor(insp)) {
    const sms = catalogSmsEntry(v.violCode)
    parts.push(
      v.violCode,
      smsCatalogCode(v.violCode),
      v.violDesc,
      v.unit,
      v.uniqueId,
      sms?.basicDesc || '',
      sms?.groupDesc || '',
      sms?.sectionDesc || '',
      sms?.severity != null ? String(sms.severity) : ''
    )
  }
  const text = parts.filter(Boolean).join(' ').toUpperCase()
  return { text, compact: compactToken(text) }
}

function inspectionMatchesQuery(insp: InspectionRecord, query: string): boolean {
  const tokens = query.trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const hay = inspectionHaystack(insp)
  return tokens.every(token => {
    const upper = token.toUpperCase()
    if (hay.text.includes(upper)) return true
    const compact = compactToken(token)
    return compact.length >= 2 && hay.compact.includes(compact)
  })
}

const filteredInspections = computed(() => {
  const q = unitQuery.value.trim()
  const start = typedYmd(dateFrom.value)
  const end = typedYmd(dateTo.value)
  return props.inspections.filter(insp => {
    if (!inPulseWindow(insp.date)) return false
    if (start && insp.date < start) return false
    if (end && insp.date > end) return false
    if (!q) return true
    if (props.total > 0) return true
    return inspectionMatchesQuery(insp, q)
  })
})

const prevalenceTick = ref(0)
const fileTick = ref(0)

const violationFile = computed(() => {
  fileTick.value
  return cachedViolationFile()
})

const activeCode = computed(() => {
  const raw = unitQuery.value.trim().toUpperCase()
  if (!raw) return ''
  const stripped = smsCatalogCode(raw)
  const hit = props.violations.find(row => {
    const code = row.violCode.trim().toUpperCase()
    return code === raw || (stripped !== '' && smsCatalogCode(code) === stripped)
  })
  return hit ? hit.violCode.trim().toUpperCase() : ''
})

const catalogTick = ref(0)
const catalogReady = ref(false)
const smsCode = computed(() => {
  catalogTick.value
  return smsCatalogCode(activeCode.value)
})
const smsListed = computed(() => {
  catalogTick.value
  return catalogHasSmsCode(activeCode.value)
})

watch(() => props.violations.map(v => v.violCode).join('|'), () => {
  void fetchViolationCatalog().then((book) => {
    catalogReady.value = Boolean(book)
    catalogTick.value += 1
  })
}, { immediate: true })

watch(activeCode, (code) => {
  if (!code) return
  void fetchViolationCatalog().then((book) => {
    catalogReady.value = Boolean(book)
    catalogTick.value += 1
  })
}, { immediate: true })

watch(() => props.violations.map(v => v.violCode).join('|'), (key) => {
  const codes = key.split('|').filter(Boolean)
  if (!codes.length) return
  void fetchViolationPrevalence(codes).then(() => { prevalenceTick.value += 1 })
}, { immediate: true })

function smsBasic(v: InspectionViolationRecord): string {
  catalogTick.value
  return catalogSmsEntry(v.violCode)?.basicDesc || ''
}

function smsGroup(v: InspectionViolationRecord): string {
  catalogTick.value
  return catalogSmsEntry(v.violCode)?.groupDesc || ''
}

function severityLabel(v: InspectionViolationRecord): string {
  catalogTick.value
  const entry = catalogSmsEntry(v.violCode)
  if (!entry || entry.severity == null) return ''
  if (entry.severityMin != null && entry.severityMin !== entry.severity) {
    return `${entry.severityMin}–${entry.severity}`
  }
  return String(entry.severity)
}

function severityTitle(v: InspectionViolationRecord): string {
  catalogTick.value
  const entry = catalogSmsEntry(v.violCode)
  const published = v.violCode
  const catalog = smsCatalogCode(published)
  if (!entry || entry.severity == null) {
    return `No SMS severity weight for ${published}${catalog && catalog !== published ? ` (catalog ${catalog})` : ''}. The inspection violation file has no severity column.`
  }
  const range = entry.severityMin != null && entry.severityMin !== entry.severity
    ? `lowest ${entry.severityMin}, highest ${entry.severity}`
    : `highest ${entry.severity}`
  return `SMS severity weight for catalog code ${entry.violCode}: ${range}. Inspection lines keep the published code ${published}. This is the monthly SMS file.`
}

function violationChipTitle(insp: InspectionRecord): string {
  const n = `${insp.viol} violation${insp.viol === 1 ? '' : 's'} on this inspection row.`
  if (props.loadingViolations) return n
  if (!violationsFor(insp).length) return `${n} No line for this inspection id is in the inspection violation file.`
  return n
}

function allViolations(insp: InspectionRecord): InspectionViolationRecord[] {
  return violationsFor(insp)
}

function isInspOpen(insp: InspectionRecord, idx: number): boolean {
  return expandedInspections.value.has(inspectionKey(insp, idx))
}

function previewViolations(insp: InspectionRecord): InspectionViolationRecord[] {
  return allViolations(insp).slice(0, CHIP_PREVIEW)
}

function extraViolations(insp: InspectionRecord, idx: number): InspectionViolationRecord[] {
  if (!isInspOpen(insp, idx)) return []
  return allViolations(insp).slice(CHIP_PREVIEW)
}

function hiddenViolationCount(insp: InspectionRecord, idx: number): number {
  const all = allViolations(insp)
  if (isInspOpen(insp, idx)) return 0
  return Math.max(0, all.length - CHIP_PREVIEW)
}

function missingCitationCount(insp: InspectionRecord): number {
  if (props.loadingViolations || props.violationsError) return 0
  if (allViolations(insp).length) return 0
  return insp.viol > 0 ? insp.viol : 0
}

function prevalenceTitle(code: string, section = ''): string {
  prevalenceTick.value
  fileTick.value
  const hit = cachedViolationPrevalence(code)
  const file = cachedViolationFile()
  const what = section ? `${code} ${section}` : code
  if (!hit) return `${what}. Carrier count is still loading from SMS Input - Violation (8mt8-2mdr).`
  const when = file?.updated ? ` Publisher update ${file.updated}.` : ''
  const denom = file
    ? `${hit.carriers.toLocaleString('en-US')} of ${file.carriers.toLocaleString('en-US')} carriers on that file have at least one row of this code (${hit.cites.toLocaleString('en-US')} citation rows).`
    : `${hit.carriers.toLocaleString('en-US')} carriers have at least one row of this code (${hit.cites.toLocaleString('en-US')} citation rows).`
  return `${what}. ${denom} The file is 8mt8-2mdr, not the census snapshot and not the 24-month safety file.${when}`
}

function searchCode(code: string) {
  const next = code.trim()
  unitQuery.value = unitQuery.value.trim().toUpperCase() === next.toUpperCase() ? '' : next
}

function outcomeStamp(insp: InspectionRecord): { kind: 'oos' | 'viol' | 'clean'; label: string; title: string } {
  if (insp.oos > 0) {
    return {
      kind: 'oos',
      label: `${insp.oos} OOS`,
      title: `${insp.oos} out-of-service result${insp.oos === 1 ? '' : 's'} on this inspection row.`
    }
  }
  if (insp.viol > 0) {
    return {
      kind: 'viol',
      label: `${insp.viol} viol`,
      title: violationChipTitle(insp)
    }
  }
  return {
    kind: 'clean',
    label: 'Clean',
    title: 'No violations and no out-of-service result on this inspection row.'
  }
}

const jumpedDate = ref<number | null>(null)
watch(() => [props.focusYmd, props.focusToken, props.loading, filteredInspections.value.length] as const, async ([ymd, token, loading]) => {
  if (!ymd || !token || loading) return
  const idx = filteredInspections.value.findIndex(row => Number(row.date) === ymd)
  if (idx < 0) return
  jumpedDate.value = ymd
  await nextTick()
  const el = root.value?.querySelector(`[data-insp-date="${ymd}"]`)
  if (el instanceof HTMLElement) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
})

watch(() => [props.windowStart, props.windowEnd, filteredInspections.value.length, props.loading] as const, async ([start, , count, loading]) => {
  if (start == null || loading || count < 1) return
  await nextTick()
  const el = root.value?.querySelector('[data-window-row="true"]')
  if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

const visibleInspections = computed(() => filteredInspections.value)

const pageCount = computed(() => Math.max(1, Math.ceil((props.total || 0) / Math.max(1, props.pageSize))))
const pageButtons = computed(() => {
  const last = pageCount.value
  const current = Math.min(Math.max(1, props.page), last)
  const marks = new Set([1, last, current - 1, current, current + 1].filter(n => n >= 1 && n <= last))
  return [...marks].sort((a, b) => a - b)
})
const viewRangeLabel = computed(() => {
  const rows = visibleInspections.value
  if (!rows.length) return ''
  const dates = rows.map(row => row.date).filter(date => Number.isInteger(date) && date > 0)
  if (!dates.length) return ''
  const newest = formatInspDate(Math.max(...dates))
  const oldest = formatInspDate(Math.min(...dates))
  const start = (Math.max(1, props.page) - 1) * Math.max(1, props.pageSize) + 1
  const end = start + rows.length - 1
  const total = props.total || rows.length
  const span = oldest === newest ? newest : `${oldest} – ${newest}`
  const scope = props.windowStart != null && props.windowEnd != null
    ? `window ${formatInspDate(props.windowStart)} – ${formatInspDate(props.windowEnd)} · `
    : ''
  const find = unitQuery.value.trim() ? `search “${unitQuery.value.trim()}” · ` : ''
  return `${scope}${filterCaption.value}${find}${start.toLocaleString('en-US')}–${end.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} · ${span}`
})

function goPage(page: number) {
  const next = Math.min(Math.max(1, page), pageCount.value)
  if (next !== props.page) emit('select-page', next)
}

function resetLocal() {
  unitQuery.value = ''
  expandedInspections.value.clear()
  showUnlinkedViolations.value = false
  datesOpen.value = false
  filtersOpen.value = false
}

defineExpose({ resetLocal })
</script>

<template>
  <div ref="root" class="docket">
    <div class="docket-toolbar">
      <label class="docket-search">
        <Search :size="14" aria-hidden="true" />
        <input
          v-model="unitQuery"
          type="search"
          name="docket-unit-filter"
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="search"
          placeholder="Search this carrier: make, VIN, plate, report, code, place…"
          aria-label="Search this carrier's inspections by make, VIN, plate, report, inspection id, place, shipper, or violation"
        />
        <button
          v-if="unitQuery"
          type="button"
          class="docket-search-clear"
          title="Clear inspection search"
          aria-label="Clear inspection search"
          @click="unitQuery = ''"
        >
          <X :size="13" />
        </button>
      </label>
      <button
        type="button"
        class="docket-cal"
        :class="{ 'is-on': Boolean(dateRangeLabel) }"
        :title="dateRangeLabel || 'Choose an inspection date range'"
        :aria-expanded="datesOpen"
        aria-haspopup="dialog"
        @click="toggleDates"
      >
        <CalendarDays :size="15" />
        <span v-if="dateRangeLabel">{{ dateRangeLabel }}</span>
      </button>
      <button
        type="button"
        class="docket-cal"
        :class="{ 'is-on': filterCount > 0 }"
        :title="filterCount ? `${filterCount} inspection filter${filterCount === 1 ? '' : 's'} on` : 'Filter these inspections'"
        :aria-expanded="filtersOpen"
        aria-haspopup="dialog"
        aria-label="Filter these inspections"
        @click="toggleFilters"
      >
        <SlidersHorizontal :size="15" />
        <span v-if="filterCount">{{ filterCount }}</span>
      </button>
      <span v-if="total || inspections.length" class="docket-count">{{ (total || inspections.length).toLocaleString('en-US') }}</span>
      <NuxtLink
        v-if="smsListed"
        class="docket-all"
        :to="{ path: '/violations', query: { code: smsCode } }"
        :title="`Monthly SMS citation file 8mt8-2mdr. Up to 100 USDOTs with the most citation rows for ${smsCode}. The inspection line writes ${activeCode}. The SMS file writes ${smsCode}. This is the citation file, not the inspection list on this card.`"
      >Carriers cited for {{ smsCode }}</NuxtLink>
      <span
        v-else-if="activeCode && catalogReady && !smsListed"
        class="docket-all docket-all--miss"
      >{{ activeCode }} is not on the SMS citation file</span>
    </div>

    <div v-if="datesOpen" class="docket-dates" role="dialog" aria-label="Inspection date range">
      <label>
        From
        <input v-model="dateFrom" type="date" aria-label="From date" />
      </label>
      <label>
        To
        <input v-model="dateTo" type="date" aria-label="To date" />
      </label>
      <button type="button" class="docket-dates-apply" @click="applyDates">Apply</button>
      <button type="button" class="docket-dates-clear" @click="clearDates">Clear</button>
    </div>

    <div v-if="filtersOpen" class="docket-dates docket-filters" role="dialog" aria-label="Inspection filters">
      <label class="docket-filter-check">
        <input v-model="draftOos" type="checkbox" />
        OOS only
      </label>
      <label class="docket-filter-check">
        <input v-model="draftViol" type="checkbox" />
        Violations only
      </label>
      <label>
        Level
        <select v-model="draftLevel" aria-label="Inspection level">
          <option value="">Any level</option>
          <option value="1">Level 1 · Full Standard</option>
          <option value="2">Level 2 · Walk-Around</option>
          <option value="3">Level 3 · Driver-Only</option>
          <option value="4">Level 4 · Special Study</option>
          <option value="5">Level 5 · Vehicle-Only</option>
          <option value="6">Level 6 · Hazmat/Rad</option>
        </select>
      </label>
      <label>
        Report state
        <select v-model="draftState" aria-label="Report state" :disabled="Boolean(statesError)">
          <option value="">Any state</option>
          <option v-for="st in states" :key="st" :value="st">{{ st }}</option>
        </select>
      </label>
      <button type="button" class="docket-dates-clear" :disabled="filterCount === 0" @click="clearFilters">Clear</button>
      <p v-if="statesError" class="docket-filter-note" role="alert">Report states could not be read. {{ statesError }}</p>
      <p v-else class="docket-filter-note">OOS only is a recorded inspection OOS total above zero. Violations only is a recorded violation total above zero. A blank count stays out of those lists. Level and state use the recorded history values. These filters read this USDOT’s history file, not only the page on screen.</p>
    </div>

    <p v-if="viewRangeLabel" class="docket-range">{{ viewRangeLabel }}</p>
    <p v-if="focusNote" class="docket-focus">{{ focusNote }}</p>
    <p v-if="violationsError" role="alert" class="docket-status">{{ violationsError }}</p>
    <p v-if="unitsState === 'error'" role="alert" class="docket-status">Roadside units could not be read. {{ unitsError }}</p>
    <p v-else-if="unitsState === 'missing'" class="docket-status">This generation has no roadside unit file, so unit and plate details are unavailable.</p>
    <p v-else-if="unitsState === 'loading'" class="docket-status">Loading roadside unit details…</p>
    <p v-else-if="!unitsLoaded && inspections.length" class="docket-status">
      Unit and plate details come from the roadside unit file and are not loaded.
      <button type="button" class="docket-dates-apply" @click="emit('load-units')">Load unit details</button>
    </p>
    <div v-if="loading" class="docket-status">
      <RefreshCw :size="12" class="inline animate-spin mr-1" />Loading
    </div>
    <div v-else-if="!inspections.length" class="docket-status docket-empty">
      {{ emptyListLabel }}
    </div>
    <div v-else-if="!filteredInspections.length" class="docket-status docket-empty">
      No inspection on this carrier matches that search.
    </div>

    <div v-else class="docket-sheet">
      <div class="docket-head" aria-hidden="true">
        <span>Date</span>
        <span>Unit · level · weight</span>
        <span>Report / inspection id</span>
      </div>

      <article
        v-for="(insp, idx) in visibleInspections"
        :key="inspectionKey(insp, idx)"
        class="docket-event"
        :data-inspection-hit="hitBadge(insp) ? 'true' : undefined"
        :data-insp-date="insp.date"
        :data-window-row="windowStart != null && idx === 0 ? 'true' : undefined"
        :class="{
          'is-hit': Boolean(hitBadge(insp)),
          'is-jumped': jumpedDate === Number(insp.date),
          'is-window': windowStart != null,
          'is-open': expandedInspections.has(inspectionKey(insp, idx)),
          'is-oos': insp.oos > 0,
          'is-clean': insp.oos <= 0 && insp.viol <= 0
        }"
      >
        <span
          class="docket-stamp"
          :class="`docket-stamp--${outcomeStamp(insp).kind}`"
          :title="outcomeStamp(insp).title"
        >{{ outcomeStamp(insp).label }}</span>

        <div class="docket-line">
          <div class="docket-when">
            <time :datetime="formatInspDate(insp.date)">{{ formatInspDate(insp.date) }}</time>
            <span class="docket-st">{{ insp.st }}</span>
          </div>
          <div class="docket-unitplace">
            <div class="docket-facts">
              <span class="docket-level" :title="getLevelLabel(insp.lvl)">{{ getLevelLabel(insp.lvl) }}</span>
              <span v-if="insp.gcvw != null" class="docket-weight">{{ insp.gcvw.toLocaleString('en-US') }} lb</span>
              <span v-if="insp.dur_min != null" class="docket-dur">{{ insp.dur_min }}m</span>
            </div>
            <div class="docket-unit" :title="unitLine(insp)">
              <template v-if="unitMatch(insp).assigned && unitMatch(insp).units.length === 1">
                <template v-for="t in unitMatch(insp).units" :key="t.vin">
                  <span class="docket-unit-name" :title="tractorTitle(t)">{{ tractorLabel(t) || t.vin }}</span>
                  <span v-if="t.unitType" class="docket-unit-type">{{ t.unitType }}</span>
                  <span class="docket-unit-sub" title="VIN">VIN {{ t.vin }}</span>
                  <span v-if="plateLine(insp)" class="docket-unit-sub" title="Plate">Plate {{ plateLine(insp) }}</span>
                </template>
              </template>
              <template v-else-if="unitMatch(insp).units.length">
                <span class="docket-unit-name">{{ unitMatch(insp).units.length }} units</span>
                <span v-for="t in unitMatch(insp).units.slice(0, 2)" :key="t.reportNumber + t.vin" class="docket-unit-sub" :title="tractorTitle(t)">
                  {{ tractorLabel(t) || t.vin }}<template v-if="t.unitType"> · {{ t.unitType }}</template>
                </span>
              </template>
              <span v-else-if="!unitsLoaded" class="docket-unit-sub">Unit not loaded</span>
              <span v-else class="docket-unit-sub">Unit not on the roadside file for this stop</span>
            </div>
            <div class="docket-place" :title="placeTitle(insp)">
              <NuxtLink
                v-if="placeName(insp)"
                :to="`/stats?state=${insp.st}&q=${encodeURIComponent(insp.loc || '')}`"
                class="docket-loc-link"
                :title="`Weigh station stats for ${placeName(insp)}`"
              >{{ placeName(insp) }}</NuxtLink>
              <span>{{ insp.fac === 'F' ? 'Scale' : 'Road' }}</span>
              <template v-if="stationSummary(insp)">
                <span class="docket-station" :title="stationTitle(insp)">{{ stationSummary(insp) }}</span>
                <span v-if="stationTopLine(insp)" class="docket-station docket-station-top" :title="stationTitle(insp)">{{ stationTopLine(insp) }}</span>
              </template>
              <span v-else-if="stateOnlyPlace(insp)" class="docket-station docket-station-none" title="This history row records the location text as the state only. The published station lookup matches location text, so it cannot identify a station from this row.">State only — no station name</span>
              <span v-if="insp.shipper || (unitsLoaded && unitMatch(insp).shippers[0])" class="docket-unit-sub">{{ insp.shipper || unitMatch(insp).shippers[0] }}</span>
            </div>
          </div>
          <div class="docket-ids">
            <span class="docket-id" :title="reportTitle(insp)">
              <i>Report</i>
              <b>{{ reportLabel(insp) || '—' }}</b>
            </span>
            <span class="docket-id" :title="insp.inspectionId ? `MCMIS inspection id ${insp.inspectionId}. Citation lines join on this id.` : 'No inspection id on this history row.'">
              <i>Insp. id</i>
              <b>{{ insp.inspectionId || '—' }}</b>
              <a
                v-if="inspectionJsonLink(insp)"
                :href="inspectionJsonLink(insp)?.href"
                target="_blank"
                rel="noopener noreferrer"
                class="docket-json"
                :title="inspectionJsonLink(insp)?.title"
                @click.stop
              >JSON</a>
            </span>
          </div>
        </div>

        <div
          v-if="previewViolations(insp).length || extraViolations(insp, idx).length || missingCitationCount(insp) || hitBadge(insp) || hiddenViolationCount(insp, idx)"
          class="docket-chips"
        >
          <span v-if="hitBadge(insp)" class="docket-hit">{{ hitBadge(insp) }}</span>
          <div
            v-for="(v, vidx) in previewViolations(insp)"
            :key="`${v.uniqueId}-${v.violCode}-${vidx}`"
            class="docket-vchip"
            :class="{ 'is-oos': v.oos, 'is-on': activeCode === v.violCode.toUpperCase() }"
          >
            <span class="docket-si" :title="severityTitle(v)">{{ severityLabel(v) || '—' }}</span>
            <b :title="prevalenceTitle(v.violCode, v.violDesc)">{{ v.violCode }}</b>
            <span class="docket-vtext">{{ v.violDesc || 'Citation text is not on this inspection line.' }}</span>
            <span v-if="v.unit || v.oos || smsBasic(v) || smsGroup(v)" class="docket-vmeta">
              <span v-if="v.unit">Unit {{ v.unit }}</span>
              <span v-if="v.oos" class="docket-vmeta--oos">OOS</span>
              <span v-if="smsBasic(v)">{{ smsBasic(v) }}</span>
              <span v-if="smsGroup(v)">{{ smsGroup(v) }}</span>
            </span>
            <button
              type="button"
              class="docket-vsearch"
              :title="`Search these inspections for ${v.violCode}`"
              :aria-label="`Search these inspections for ${v.violCode}`"
              @click.stop="searchCode(v.violCode)"
            >
              <Search :size="12" />
            </button>
          </div>
          <div
            v-for="(v, vidx) in extraViolations(insp, idx)"
            :key="`extra-${v.uniqueId}-${v.violCode}-${vidx}`"
            class="docket-vchip"
            :class="{ 'is-oos': v.oos, 'is-on': activeCode === v.violCode.toUpperCase() }"
          >
            <span class="docket-si" :title="severityTitle(v)">{{ severityLabel(v) || '—' }}</span>
            <b :title="prevalenceTitle(v.violCode, v.violDesc)">{{ v.violCode }}</b>
            <span class="docket-vtext">{{ v.violDesc || 'Citation text is not on this inspection line.' }}</span>
            <span v-if="v.unit || v.oos || smsBasic(v) || smsGroup(v)" class="docket-vmeta">
              <span v-if="v.unit">Unit {{ v.unit }}</span>
              <span v-if="v.oos" class="docket-vmeta--oos">OOS</span>
              <span v-if="smsBasic(v)">{{ smsBasic(v) }}</span>
              <span v-if="smsGroup(v)">{{ smsGroup(v) }}</span>
            </span>
            <button
              type="button"
              class="docket-vsearch"
              :title="`Search these inspections for ${v.violCode}`"
              :aria-label="`Search these inspections for ${v.violCode}`"
              @click.stop="searchCode(v.violCode)"
            >
              <Search :size="12" />
            </button>
          </div>
          <span
            v-if="missingCitationCount(insp)"
            class="docket-vchip docket-vchip--missing"
            :title="violationChipTitle(insp)"
          >
            <b>{{ missingCitationCount(insp) }}</b>
            <span class="docket-vtext">violations · no line in the inspection violation file</span>
          </span>
          <button
            v-if="hiddenViolationCount(insp, idx) || (isInspOpen(insp, idx) && allViolations(insp).length > CHIP_PREVIEW)"
            type="button"
            class="docket-morechip"
            :title="isInspOpen(insp, idx) ? 'Show fewer citations on this row.' : `Show ${hiddenViolationCount(insp, idx)} more citations on this row.`"
            @click.stop="toggleInspectionExpand(inspectionKey(insp, idx))"
          >
            <template v-if="isInspOpen(insp, idx)">Show fewer</template>
            <template v-else>+{{ hiddenViolationCount(insp, idx) }} more</template>
          </button>
        </div>
      </article>

      <div v-if="pageCount > 1" class="docket-pager">
        <button type="button" :disabled="page <= 1 || loading" @click="goPage(page - 1)">Previous</button>
        <template v-for="(n, i) in pageButtons" :key="n">
          <span v-if="i > 0 && n - pageButtons[i - 1]! > 1" class="docket-pager-gap">…</span>
          <button type="button" :class="{ 'is-on': n === page }" :disabled="loading" @click="goPage(n)">{{ n }}</button>
        </template>
        <button type="button" :disabled="page >= pageCount || loading" @click="goPage(page + 1)">Next</button>
      </div>

      <div v-if="unlinkedViolations.length > 0" class="docket-unlinked">
        <button type="button" @click="showUnlinkedViolations = !showUnlinkedViolations">
          <ChevronDown v-if="showUnlinkedViolations" :size="11" />
          <ChevronRight v-else :size="11" />
          {{ unlinkedViolations.length }} citation{{ unlinkedViolations.length !== 1 ? 's' : '' }} not on these rows
        </button>
        <div v-if="showUnlinkedViolations" class="docket-chips">
          <div
            v-for="(v, vidx) in unlinkedViolations"
            :key="`unlinked-${v.uniqueId}-${v.violCode}-${vidx}`"
            class="docket-vchip"
            :class="{ 'is-oos': v.oos }"
          >
            <span class="docket-si" :title="severityTitle(v)">{{ severityLabel(v) || '—' }}</span>
            <b>{{ v.violCode }}</b>
            <span class="docket-vtext">{{ v.violDesc }}</span>
            <span class="docket-vmeta">
              <span v-if="v.unit">Unit {{ v.unit }}</span>
              <span v-if="v.oos" class="docket-vmeta--oos">OOS</span>
              <span>{{ v.inspDate }}</span>
            </span>
            <button
              type="button"
              class="docket-vsearch"
              :title="`Search these inspections for ${v.violCode}`"
              :aria-label="`Search these inspections for ${v.violCode}`"
              @click.stop="searchCode(v.violCode)"
            >
              <Search :size="12" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.docket {
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
  color: #1e293b;
  container-type: inline-size;
  container-name: docket;
}
.docket-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin-bottom: 8px;
}
.docket-search {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 180px;
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  background: var(--omc-surface);
  color: var(--omc-slate-500);
}
.docket-search:focus-within {
  border-color: #0f766e;
  box-shadow: 0 0 0 3px #0f766e22;
}
.docket-search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  border: 0;
  background: transparent;
  color: var(--omc-slate-900);
  font: 13px/1.2 ui-sans-serif, system-ui, sans-serif;
  outline: none;
}
.docket-search input::placeholder { color: var(--omc-slate-400); }
/* Hide the browser's native search cancel button; this toolbar draws its own. */
.docket-search input::-webkit-search-cancel-button,
.docket-search input::-webkit-search-decoration {
  -webkit-appearance: none;
  appearance: none;
  display: none;
}
.docket-search-clear {
  display: inline-flex;
  border: 0;
  background: transparent;
  color: var(--omc-slate-500);
  padding: 0;
  cursor: pointer;
  flex: 0 0 auto;
}
.docket-cal {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  background: var(--omc-surface);
  color: var(--omc-slate-700);
  font: 12px/1 ui-sans-serif, system-ui, sans-serif;
  cursor: pointer;
}
.docket-cal.is-on {
  border-color: #0f766e;
  background: #ecfdf5;
  color: #065f46;
}
.docket-dates {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
  margin: 0 0 8px;
  padding: 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  background: var(--omc-slate-50);
}
.docket-dates label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: var(--omc-slate-600);
  font-size: 11px;
  font-weight: 650;
}
.docket-dates input {
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  background: var(--omc-surface);
  color: var(--omc-slate-900);
  font: 12px/1 ui-sans-serif, system-ui, sans-serif;
}
.docket-dates-apply,
.docket-dates-clear {
  height: 30px;
  padding: 0 10px;
  border-radius: 6px;
  font: 650 12px/1 ui-sans-serif, system-ui, sans-serif;
  cursor: pointer;
}
.docket-dates-apply {
  border: 0;
  background: #0f766e;
  color: var(--omc-surface);
}
.docket-dates-clear {
  border: 1px solid var(--omc-slate-300);
  background: var(--omc-surface);
  color: var(--omc-slate-700);
}
.docket-dates select {
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  background: var(--omc-surface);
  color: var(--omc-slate-900);
  font: 12px/1 ui-sans-serif, system-ui, sans-serif;
}
.docket-filter-check {
  display: inline-flex !important;
  flex-direction: row !important;
  align-items: center;
  gap: 6px;
  height: 30px;
  color: var(--omc-slate-700);
  font-size: 12px;
  font-weight: 650;
}
.docket-filter-note {
  flex: 1 1 100%;
  margin: 0;
  color: var(--omc-slate-500);
  font-size: 11px;
  line-height: 1.35;
}
.docket-count {
  flex: 0 0 auto;
  color: var(--omc-slate-500);
  font-size: 11px;
  white-space: nowrap;
}
.docket-all {
  color: #0f766e;
  font-size: 11px;
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
  white-space: nowrap;
}
.docket-all--miss {
  color: var(--omc-slate-500);
  font-weight: 450;
  text-decoration: none;
}
.docket-range {
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 0 0 6px;
  padding: 5px 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  background: var(--omc-slate-50);
  color: var(--omc-slate-700);
  font-size: 11px;
  line-height: 1.35;
}
.docket-focus {
  margin: 0 0 6px;
  color: #065f46;
  font-size: 11px;
  line-height: 1.35;
}
.docket-status {
  margin-top: 6px;
  padding: 8px;
  text-align: center;
  color: var(--omc-slate-500);
  font-size: 11px;
}
.docket-empty { color: var(--omc-slate-400); }
.docket-sheet {
  border: 1px solid var(--omc-slate-300);
  border-radius: 8px;
  overflow: visible;
  background: var(--omc-surface);
}
.docket-head,
.docket-line {
  display: grid;
  grid-template-columns: 108px minmax(0, 1.7fr) minmax(118px, 0.7fr);
  gap: 6px 10px;
  align-items: start;
}
.docket-head {
  padding: 7px 10px 7px 12px;
  background: #1e293b;
  color: var(--omc-slate-200);
  font: 700 10px/1.2 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.docket-event {
  position: relative;
  margin-top: 8px;
  padding: 14px 10px 8px 12px;
  border-top: 1px solid var(--omc-slate-200);
  background: var(--omc-surface);
}
.docket-event:nth-child(even) { background: var(--omc-slate-50); }
.docket-event.is-hit { background: #ecfdf5; box-shadow: inset 0 0 0 1.5px #10b981; }
.docket-event.is-jumped { background: #f7fbe0; box-shadow: inset 0 0 0 1.5px #d4e06a; }
.docket-event.is-open { background: #fffbeb; }
.docket-stamp {
  position: absolute;
  top: -7px;
  left: 8px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font: 750 10px/1.4 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: 0.02em;
  box-shadow: 0 0 0 2px var(--omc-surface);
}
.docket-stamp--clean { background: #d1fae5; color: #047857; }
.docket-stamp--oos { background: #ffe4e6; color: #be123c; }
.docket-stamp--viol { background: #fef3c7; color: #b45309; }
.docket-when {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.docket-when time {
  font: 700 12px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--omc-slate-900);
  font-variant-numeric: tabular-nums;
}
.docket-st {
  align-self: start;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--omc-slate-200);
  color: var(--omc-slate-700);
  font: 700 10px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
}
.docket-ids,
.docket-unit,
.docket-place,
.docket-stop,
.docket-unitplace {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.docket-unitplace { gap: 6px; }
.docket-id {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 6px;
  min-width: 0;
}
.docket-id i {
  flex: none;
  font: 650 8px/1.2 ui-sans-serif, system-ui, sans-serif;
  font-style: normal;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--omc-slate-400);
}
.docket-id b {
  font: 550 10px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--omc-slate-500);
  word-break: break-all;
}
.docket-facts {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
}
.docket-level {
  font-size: 12px;
  font-weight: 750;
  color: var(--omc-slate-900);
}
.docket-weight {
  font-size: 13px;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  color: var(--omc-slate-900);
}
.docket-dur {
  font-size: 11px;
  color: var(--omc-slate-600);
}
.docket-unit-type {
  font-size: 11px;
  font-weight: 650;
  color: var(--omc-slate-700);
}
.docket-json {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #047857;
  text-decoration: none;
}
.docket-unit-name {
  font-size: 13px;
  font-weight: 750;
  color: var(--omc-slate-900);
}
.docket-unit-sub,
.docket-place,
.docket-stop {
  color: var(--omc-slate-600);
  font-size: 11px;
}
.docket-unit-sub {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
}
.docket-loc-link {
  color: var(--omc-slate-900);
  font-weight: 650;
  text-decoration: none;
}
.docket-loc-link:hover { color: #047857; text-decoration: underline; }
.docket-station {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  line-height: 1.35;
  color: var(--omc-slate-500);
}
.docket-station-top { color: var(--omc-slate-600); font-weight: 600; }
.docket-station-none { color: var(--omc-slate-400); font-style: italic; }
.docket-stop {
  color: var(--omc-slate-600);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.docket-chips {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  margin-top: 8px;
}
.docket-vchip {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 2px 8px;
  width: 100%;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--omc-slate-200);
  border-radius: 4px;
  background: var(--omc-surface);
  color: var(--omc-slate-700);
  font-size: 12px;
  line-height: 1.35;
}
.docket-vchip.is-oos { border-color: #fecdd3; background: #fff1f2; }
.docket-vchip.is-on { border-color: #0f766e; background: #ecfdf5; }
.docket-vchip--missing {
  grid-template-columns: auto minmax(0, 1fr);
  color: #92400e;
  background: #fffbeb;
  border-color: #fcd34d;
}
.docket-si {
  flex: none;
  min-width: 1.6rem;
  color: var(--omc-slate-900);
  font: 750 11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
}
.docket-vchip b {
  flex: none;
  font: 700 11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--omc-slate-900);
}
.docket-vtext {
  min-width: 0;
  white-space: normal;
}
.docket-vmeta {
  grid-column: 3;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  color: var(--omc-slate-500);
  font-size: 10px;
  font-weight: 650;
}
.docket-vmeta--oos { color: #be123c; }
.docket-vsearch {
  grid-column: 4;
  grid-row: 1 / span 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 4px;
  background: var(--omc-slate-50);
  color: #0f766e;
  cursor: pointer;
}
.docket-morechip {
  align-self: start;
  border: 0;
  background: transparent;
  padding: 0;
  color: #0f766e;
  font: 650 11px/1.3 ui-sans-serif, system-ui, sans-serif;
  cursor: pointer;
}
.docket-hit {
  color: #065f46;
  font-size: 11px;
  font-weight: 650;
}
.docket-pager,
.docket-unlinked {
  padding: 8px 10px;
  border-top: 1px solid var(--omc-slate-200);
  font-size: 11px;
}
.docket-pager {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  background: var(--omc-slate-50);
}
.docket-pager button {
  min-width: 28px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--omc-slate-300);
  border-radius: 4px;
  background: var(--omc-surface);
  color: #0f766e;
  font: 650 11px/1 ui-sans-serif, system-ui, sans-serif;
  cursor: pointer;
}
.docket-pager button.is-on {
  border-color: #0f766e;
  background: #0f766e;
  color: var(--omc-surface);
}
.docket-pager button:disabled {
  color: var(--omc-slate-400);
  cursor: default;
}
.docket-pager-gap { color: var(--omc-slate-500); padding: 0 2px; }
.docket-unlinked > button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  padding: 0;
  color: #047857;
  font: inherit;
  cursor: pointer;
}
.docket-unlinked { background: var(--omc-slate-50); }
.docket-unlinked > button { color: var(--omc-slate-600); font-weight: 600; }
.docket-unlinked .docket-chips { padding: 8px 0 0; }

@container docket (max-width: 420px) {
  .docket-head { display: none; }
  .docket-line {
    grid-template-columns: 96px minmax(0, 1fr);
  }
  .docket-ids { grid-column: 1 / -1; }
}
</style>
