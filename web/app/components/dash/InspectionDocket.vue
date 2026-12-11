<script setup lang="ts">
/**
 * InspectionDocket — the roadside event table with violation drill-down.
 *
 * Pure presentation + local UI state: all data is loaded by the parent
 * dashboard (one fetch serves the activity strip and this table). Ports the
 * docket behavior of the old CarrierDetails wholesale: VIN/plate filter,
 * expandable violation rows, hover violation receipts, unlinked citations.
 *
 * Honesty contract preserved:
 *  - a plate is one inspection's reading, not a fixed identity (the caution is
 *    rendered, not deleted);
 *  - citations without FMCSR section text say so instead of inventing text.
 */
import { ref, computed, watch, nextTick } from 'vue'
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-vue-next'
import { inspectionSearchHits, lookupCarrierNames, type InspectionRecord, type InspectionSearchHit } from '~/composables/useDuckDB'
import {
  cachedCommonViolations,
  cachedViolationFile,
  cachedViolationPrevalence,
  fetchCarriersForViolation,
  fetchCommonViolations,
  fetchViolationFile,
  fetchViolationPrevalence,
  type CarrierViolationRecord,
  type ViolationCodeStat
} from '~/composables/useCarrierViolations'
import { matchInspectionUnits, type DocketInspectionReport, type RoadsideTractorRecord } from '~/composables/useCarrierFleet'

const props = withDefaults(defineProps<{
  inspections: InspectionRecord[]
  violations: CarrierViolationRecord[]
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
}>(), {
  reports: () => [],
  loading: false,
  loadingViolations: false,
  violationsError: '',
  focusQuery: '',
  focusYmd: null,
  focusToken: 0,
  windowStart: null,
  windowEnd: null
})

const emit = defineEmits<{
  (e: 'select-window', range: { start: number; end: number } | null): void
}>()
const dateFrom = ref('')
const dateTo = ref('')

const MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
}

// rbkj-cgst and 8mt8-2mdr report dates as DD-MON-YY (e.g. "31-OCT-24"); the docket keys on
// YYYYMMDD. Unparseable values return '' so they can never match a docket row.
function federalDateToYmd(raw: string): string {
  const m = /^(\d{2})-([A-Z]{3})-(\d{2})$/.exec(raw.trim().toUpperCase())
  const month = m ? MONTHS[m[2]!] : undefined
  if (!m || !month) return ''
  return `20${m[3]}${month}${m[1]}`
}

function formatInspDate(d: number): string {
  const s = String(d)
  if (s.length !== 8) return s
  return `${s.substring(0, 4)}-${s.substring(4, 6)}-${s.substring(6, 8)}`
}

function inspYear(d: number): string {
  const s = String(d)
  return s.length === 8 ? s.substring(0, 4) : ''
}

function inspMonthDay(d: number): string {
  const s = String(d)
  return s.length === 8 ? `${s.substring(4, 6)}-${s.substring(6, 8)}` : s
}

function getLevelLabel(lvl: number): string {
  switch (lvl) {
    case 1: return 'L1 Full Standard'
    case 2: return 'L2 Walk-Around'
    case 3: return 'L3 Driver-Only'
    case 4: return 'L4 Special Study'
    case 5: return 'L5 Vehicle-Only'
    case 6: return 'L6 Hazmat/Rad'
    default: return `L${lvl}`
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
  return `${insp.date}|${insp.st}|${insp.lvl}|${idx}`
}

// Index violations from MCMIS 8mt8-2mdr by YYYYMMDD date
const violationsByDate = computed(() => {
  const map = new Map<string, CarrierViolationRecord[]>()
  for (const v of props.violations) {
    const ymd = federalDateToYmd(v.inspDate)
    if (!ymd) continue
    const bucket = map.get(ymd)
    if (bucket) bucket.push(v)
    else map.set(ymd, [v])
  }
  return map
})

function violationsFor(insp: InspectionRecord): CarrierViolationRecord[] {
  return violationsByDate.value.get(String(insp.date)) ?? []
}

// Violations from 8mt8-2mdr that don't match any loaded inspection row
const unlinkedViolations = computed(() => {
  const dates = new Set(props.inspections.map(i => String(i.date)))
  return props.violations.filter(v => {
    const ymd = federalDateToYmd(v.inspDate)
    return !ymd || !dates.has(ymd)
  })
})

const showUnlinkedViolations = ref(false)

function unitMatch(insp: InspectionRecord) {
  return matchInspectionUnits(insp, props.tractors, props.reports)
}

function tractorsFor(insp: InspectionRecord): RoadsideTractorRecord[] {
  return unitMatch(insp).units
}

const INSPECTION_JSON = 'https://data.transportation.gov/resource/fx4q-ay7w.json'

function sodaString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/** Official fx4q-ay7w JSON for this row.
 *  One report number from the unit file addresses that report.
 *  Otherwise the link is every inspection for this USDOT on that date in that state.
 */
function inspectionJsonLink(insp: InspectionRecord): { href: string; title: string } | null {
  const state = insp.st.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(state)) return null
  const reports = [...new Set(
    tractorsFor(insp)
      .map(t => t.reportNumber.trim())
      .filter(n => /^[A-Za-z0-9-]{1,32}$/.test(n))
  )]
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
    : 'No single report number is on the unit file yet, so this is every inspection for this USDOT on this date in this state.'
  return {
    href: `${INSPECTION_JSON}?${new URLSearchParams({ '$where': where, '$limit': '25' })}`,
    title: `Official inspection file fx4q-ay7w for USDOT ${insp.dot} on ${formatInspDate(insp.date)} in ${state}. ${scope}`
  }
}

function tractorLabel(r: RoadsideTractorRecord): string {
  return [r.year, r.make, r.model].filter(Boolean).join(' ')
}

// First tractor for a docket row, typed for strict index access: templates
// iterate `firstTractorOf(insp)` via slice(0, 1) or use this for category text.
function violationCategoriesFor(insp: InspectionRecord) {
  const match = unitMatch(insp)
  if (!match.assigned || match.units.length !== 1) return []
  return match.units[0]?.violationCategories ?? []
}

function tractorTitle(t: RoadsideTractorRecord): string {
  const recorded = t.recordedMake && t.recordedMake !== t.make.toUpperCase()
    ? ` Recorded unit_make ${t.recordedMake}.` : ''
  return `${tractorLabel(t)} · VIN ${t.vin}${t.license ? ` · ${t.licenseState} ${t.license}` : ''}.${recorded}`
}

// Unit filter: keep only docket rows whose matched tractor matches the query.
// Matches on VIN (exact, case-insensitive) or plate. Plates are normalized
// (upper-case, spaces stripped) because the federal file records the same plate
// with and without a space.
const unitQuery = ref('')

function normalizePlate(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase()
}

// The VIN/plate is display-only (no click-to-filter): the filter input above
// is the single, explicit way to narrow the docket — chips that silently
// re-filter the table read as "auto-search" and confuse the reader.

function unitMatches(t: RoadsideTractorRecord, query: string): boolean {
  const q = query.trim()
  if (!q) return true
  const upper = q.toUpperCase()
  if (t.vin.toUpperCase() === upper) return true
  if (normalizePlate(t.license) === normalizePlate(q)) return true
  if (t.reportNumber && normalizePlate(t.reportNumber) === normalizePlate(q)) return true
  // The chip displays "ST PLATE" together, so users type it together.
  return normalizePlate(`${t.licenseState} ${t.license}`) === normalizePlate(q)
}

const DOCKET_PREVIEW_ROWS = 5
const docketExpanded = ref(false)
const root = ref<HTMLElement | null>(null)
const scrolledKey = ref('')

function matchedHit(insp: InspectionRecord): InspectionSearchHit | null {
  const query = props.focusQuery.trim()
  if (!query) return null
  const hits = inspectionSearchHits(query).filter(hit => hit.dot === insp.dot)
  for (const hit of hits) {
    const dated = hit.date > 0 && /^[A-Z]{2}$/.test(hit.state)
    if (dated && (insp.date !== hit.date || insp.st !== hit.state)) continue
    const reports = tractorsFor(insp).map(t => (t.reportNumber || '').trim().toUpperCase()).filter(Boolean)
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
  if (idx >= DOCKET_PREVIEW_ROWS) docketExpanded.value = true
  await nextTick()
  const el = root.value?.querySelector('[data-inspection-hit="true"]')
  if (!(el instanceof HTMLElement)) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  scrolledKey.value = key
})

/** How many citation chips stay on the closed row. The rest open under Expand. */
const CHIP_PREVIEW = 5

function needsExpand(insp: InspectionRecord): boolean {
  return violationsFor(insp).length > CHIP_PREVIEW || insp.viol > CHIP_PREVIEW
}

function unitLine(insp: InspectionRecord): string {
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
  if (!st || loc.toUpperCase().endsWith(` ${st.toUpperCase()}`)) return loc
  return loc ? `${loc} ${st}` : st
}

function placeLine(insp: InspectionRecord): string {
  const shipper = insp.shipper || unitMatch(insp).shippers[0] || ''
  return [placeName(insp), insp.fac === 'F' ? 'Scale' : 'Road', shipper].filter(Boolean).join(' · ')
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

watch(() => [props.windowStart, props.windowEnd] as const, ([start, end]) => {
  dateFrom.value = start != null ? ymdLabel(start) : ''
  dateTo.value = end != null ? ymdLabel(end) : ''
})

function ymdLabel(value: number): string {
  const s = String(value)
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s
}

function reportLabel(insp: InspectionRecord): string {
  if (insp.report) return insp.report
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
  const units = unitMatch(insp).units
  if (unitMatch(insp).assigned && units.length === 1 && units[0]?.license) {
    return `${units[0].licenseState} ${units[0].license}`.trim()
  }
  return ''
}

function inspectionMatchesQuery(insp: InspectionRecord, query: string): boolean {
  if (tractorsFor(insp).some(t => unitMatches(t, query))) return true
  const needle = query.trim().toUpperCase()
  if (!needle) return true
  if ((insp.report || '').toUpperCase().includes(needle)) return true
  return violationsFor(insp).some(v =>
    v.violCode.toUpperCase().includes(needle)
    || v.sectionDesc.toUpperCase().includes(needle)
    || v.basicDesc.toUpperCase().includes(needle)
    || v.groupDesc.toUpperCase().includes(needle)
  )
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
    return inspectionMatchesQuery(insp, q)
  })
})

const prevalenceTick = ref(0)
const fileTick = ref(0)
const commonCodes = ref<ViolationCodeStat[] | null>(cachedCommonViolations())
const commonState = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
const peers = ref<Array<{ dot: number; cites: number; name: string }>>([])
const peersLoading = ref(false)
const peersFor = ref('')
const peersError = ref('')

const violationFile = computed(() => {
  fileTick.value
  return cachedViolationFile()
})

const activeCode = computed(() => {
  const code = unitQuery.value.trim().toUpperCase()
  return /^[A-Z0-9]{2,20}$/.test(code) ? code : ''
})

watch(() => props.violations.map(v => v.violCode).join('|'), (key) => {
  const codes = key.split('|').filter(Boolean)
  if (!codes.length) return
  void fetchViolationPrevalence(codes).then(() => { prevalenceTick.value += 1 })
}, { immediate: true })

function chipText(v: CarrierViolationRecord): string {
  return (v.sectionDesc || v.basicDesc || v.groupDesc || '').trim()
}

function chipLabel(v: CarrierViolationRecord): string {
  const text = chipText(v)
  if (!text) return v.violCode
  return text.length > 48 ? `${text.slice(0, 45)}…` : text
}

function violationChipTitle(insp: InspectionRecord): string {
  const n = `${insp.viol} violation${insp.viol === 1 ? '' : 's'} on this inspection row.`
  if (props.loadingViolations) return n
  if (!violationsFor(insp).length) return `${n} Section text is not in the violation file.`
  return n
}

function allViolations(insp: InspectionRecord): CarrierViolationRecord[] {
  return violationsFor(insp)
}

function isInspOpen(insp: InspectionRecord, idx: number): boolean {
  return expandedInspections.value.has(inspectionKey(insp, idx))
}

function shownViolations(insp: InspectionRecord, idx: number): CarrierViolationRecord[] {
  const all = allViolations(insp)
  if (isInspOpen(insp, idx)) return all
  return all.slice(0, CHIP_PREVIEW)
}

function hiddenViolationCount(insp: InspectionRecord, idx: number): number {
  const all = allViolations(insp)
  if (isInspOpen(insp, idx)) return 0
  return Math.max(0, all.length - CHIP_PREVIEW)
}

function missingCitationCount(insp: InspectionRecord): number {
  if (props.loadingViolations) return 0
  if (allViolations(insp).length) return 0
  return insp.viol > 0 ? insp.viol : 0
}

function prevalenceLabel(code: string): string {
  prevalenceTick.value
  fileTick.value
  const hit = cachedViolationPrevalence(code)
  if (!hit) return ''
  const file = cachedViolationFile()
  if (file && file.carriers > 0) {
    const pct = (hit.carriers / file.carriers) * 100
    const share = pct >= 10 ? `${Math.round(pct)}%` : pct >= 1 ? `${pct.toFixed(1)}%` : 'under 1%'
    return `${share} of carriers`
  }
  return `${hit.carriers.toLocaleString('en-US')} carriers`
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
  return `${what}. ${denom} The file is 8mt8-2mdr, not the census snapshot and not the 24-month safety file. This is not a safety rating.${when}`
}

function toggleCode(code: string) {
  const next = code.trim().toUpperCase()
  unitQuery.value = unitQuery.value.trim().toUpperCase() === next ? '' : next
  peers.value = []
  peersFor.value = ''
  peersError.value = ''
}

async function loadPeers() {
  const code = activeCode.value
  if (!code) return
  peersLoading.value = true
  peersError.value = ''
  peersFor.value = code
  try {
    const ranked = await fetchCarriersForViolation(code, 12)
    if (!ranked.length) {
      peers.value = []
      peersError.value = 'No carrier rows came back for this code.'
      return
    }
    const names = await lookupCarrierNames(ranked.map(row => row.dot))
    peers.value = ranked.map(row => ({
      dot: row.dot,
      cites: row.cites,
      name: names.get(row.dot) || ''
    }))
  } catch (err) {
    peers.value = []
    peersError.value = err instanceof Error ? err.message : 'The carrier list did not load.'
  } finally {
    peersLoading.value = false
  }
}

const jumpedDate = ref<number | null>(null)
watch(() => [props.focusYmd, props.focusToken, props.loading, filteredInspections.value.length] as const, async ([ymd, token, loading]) => {
  if (!ymd || !token || loading) return
  const idx = filteredInspections.value.findIndex(row => Number(row.date) === ymd)
  if (idx < 0) return
  if (idx >= DOCKET_PREVIEW_ROWS) docketExpanded.value = true
  jumpedDate.value = ymd
  await nextTick()
  const el = root.value?.querySelector(`[data-insp-date="${ymd}"]`)
  if (el instanceof HTMLElement) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
})

watch(() => [props.windowStart, props.windowEnd, filteredInspections.value.length, props.loading] as const, async ([start, , count, loading]) => {
  if (start == null || loading || count < 1) return
  docketExpanded.value = true
  await nextTick()
  const el = root.value?.querySelector('[data-window-row="true"]')
  if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

const visibleInspections = computed(() => {
  if (unitQuery.value.trim() || docketExpanded.value || props.windowStart != null) return filteredInspections.value
  return filteredInspections.value.slice(0, DOCKET_PREVIEW_ROWS)
})

const docketHiddenCount = computed(() =>
  unitQuery.value.trim() || docketExpanded.value || props.windowStart != null
    ? 0
    : Math.max(0, filteredInspections.value.length - DOCKET_PREVIEW_ROWS)
)

function resetLocal() {
  unitQuery.value = ''
  docketExpanded.value = false
  expandedInspections.value.clear()
  showUnlinkedViolations.value = false
}

defineExpose({ resetLocal })
</script>

<template>
  <div ref="root" class="docket">
    <div class="docket-toolbar">
      <input
        v-model="unitQuery"
        type="search"
        name="docket-unit-filter"
        autocomplete="off"
        spellcheck="false"
        enterkeyhint="search"
        placeholder="Search this carrier"
        class="docket-filter"
        aria-label="Search this carrier's inspections by VIN, plate, report, or violation"
      />
      <input v-model="dateFrom" type="date" class="docket-date" aria-label="From date" @change="commitDates" />
      <input v-model="dateTo" type="date" class="docket-date" aria-label="To date" @change="commitDates" />
      <span v-if="inspections.length" class="docket-count">{{ filteredInspections.length }}</span>
    </div>

    <p v-if="violationsError" role="alert" class="docket-status">{{ violationsError }}</p>
    <div v-if="loading" class="docket-status">
      <RefreshCw :size="12" class="inline animate-spin mr-1" />Loading
    </div>
    <div v-else-if="!inspections.length" class="docket-status docket-empty">
      No inspections in this file.
    </div>

    <div v-else class="docket-sheet">
      <div class="docket-head" aria-hidden="true">
        <span>Date</span>
        <span class="docket-head-main"><span>Unit</span><span>Place</span></span>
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
          'is-open': expandedInspections.has(inspectionKey(insp, idx))
        }"
      >
        <div class="docket-line">
          <div class="docket-stack docket-when">
            <span class="docket-date-line">
              <time :datetime="formatInspDate(insp.date)" :title="formatInspDate(insp.date)">
                <b>{{ inspMonthDay(insp.date) }}</b>
                <i>{{ inspYear(insp.date) }}</i>
              </time>
            </span>
            <span v-if="reportLabel(insp) || inspectionJsonLink(insp)" class="docket-report" :title="reportTitle(insp)">
              {{ reportLabel(insp) }}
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
          <div class="docket-main">
          <div class="docket-unit" :title="unitLine(insp)" @click.stop>
            <div class="docket-unit-body">
            <template v-if="unitMatch(insp).assigned && unitMatch(insp).units.length === 1">
              <template v-for="t in unitMatch(insp).units" :key="t.vin">
                <span class="docket-unit-name" :title="tractorTitle(t)">{{ tractorLabel(t) || t.vin }}</span>
                <span class="docket-unit-sub docket-id" title="VIN">
                  <svg class="docket-glyph" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M6.5 5.5h11A3.5 3.5 0 0 1 21 9v6a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 15V9a3.5 3.5 0 0 1 3.5-3.5m0 3.5v6m3-6v6M12 9v6m3-6v6m2.5-6v6"/></svg>
                  {{ t.vin }}
                </span>
                <span v-if="plateLine(insp)" class="docket-unit-sub docket-id" title="Plate">
                  <svg class="docket-glyph" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect width="18.5" height="11.5" x="2.75" y="6.25" stroke-width="1.5" rx="2.5"/><path stroke-width="2" d="M6.25 9.25h.01m11.49 0h.01"/><path stroke-width="1.5" d="M6.25 13.75h4.25m3 0h4.25"/></g></svg>
                  {{ plateLine(insp) }}
                </span>
              </template>
            </template>
            <template v-else-if="unitMatch(insp).units.length">
              <span class="docket-unit-name">{{ unitMatch(insp).units.length }} units</span>
              <span v-for="t in unitMatch(insp).units.slice(0, 2)" :key="t.reportNumber + t.vin" class="docket-unit-sub docket-id" :title="tractorTitle(t)">
                <svg class="docket-glyph" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M6.5 5.5h11A3.5 3.5 0 0 1 21 9v6a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 15V9a3.5 3.5 0 0 1 3.5-3.5m0 3.5v6m3-6v6M12 9v6m3-6v6m2.5-6v6"/></svg>
                {{ t.vin }}
              </span>
            </template>
            </div>
            <span class="docket-facts">
              <span v-if="insp.oos > 0" class="docket-pill docket-pill--oos" :title="`${insp.oos} out-of-service result${insp.oos === 1 ? '' : 's'} on this inspection row.`">{{ insp.oos }} OOS</span>
              <button
                v-else-if="insp.viol > 0"
                type="button"
                class="docket-pill docket-pill--viol"
                :title="violationChipTitle(insp)"
                @click.stop="toggleInspectionExpand(inspectionKey(insp, idx))"
              >{{ insp.viol }}</button>
              <span v-else class="docket-pill docket-pill--clean" title="No violations and no out-of-service result on this inspection row.">Clean</span>
              <span class="docket-fact" :title="getLevelLabel(insp.lvl)">
                <svg class="docket-glyph" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M2.75 20.25h18.5M7 17.25V13m5 4.25V9m5 8.25V4.75"/></svg>
                L{{ insp.lvl }}
              </span>
              <span v-if="insp.dur_min != null" class="docket-fact" title="Inspection minutes">
                <svg class="docket-glyph" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" d="M12 13V8.5m0 4.5 2.6 1.8M9.2 4.2h5.6"/></svg>
                {{ insp.dur_min }}m
              </span>
              <span v-if="insp.gcvw != null" class="docket-fact" title="Gross combination weight">
                <svg class="docket-glyph" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 20v-1h8.5V7.94q-.708-.129-1.25-.642T9.56 6H6.116L9 13.212q-.058 1-.929 1.702T6 15.616t-2.071-.702T3 13.212L5.885 6H4V5h5.56q.165-.836.834-1.418T12 3t1.606.582T14.44 5H20v1h-1.884L21 13.212q-.058 1-.929 1.702T18 15.616t-2.071-.702T15 13.212L17.884 6h-3.443q-.149.785-.691 1.298t-1.25.643V19H21v1zm12.99-6.884h4.02L18 8.092zm-12 0h4.02L6 8.092zM12 7q.617 0 1.059-.441q.441-.442.441-1.059t-.441-1.059Q12.617 4 12 4t-1.059.441T10.5 5.5t.441 1.059Q11.383 7 12 7"/></svg>
                {{ insp.gcvw.toLocaleString('en-US') }} lb
              </span>
            </span>
          </div>
          <div class="docket-stack docket-place" :title="placeLine(insp)" @click.stop>
            <NuxtLink
              v-if="placeName(insp)"
              :to="`/stats?state=${insp.st}&amp;q=${encodeURIComponent(insp.loc)}`"
              class="docket-loc-link"
              :title="`Weigh station stats for ${placeName(insp)}`"
            >{{ placeName(insp) }}</NuxtLink>
            <span>{{ insp.fac === 'F' ? 'Scale' : 'Road' }}</span>
            <span v-if="insp.shipper || unitMatch(insp).shippers[0]" class="docket-unit-sub">{{ insp.shipper || unitMatch(insp).shippers[0] }}</span>
          </div>
          </div>
        </div>
        <div
          v-if="shownViolations(insp, idx).length || missingCitationCount(insp) || hitBadge(insp) || hiddenViolationCount(insp, idx)"
          class="docket-chips"
        >
          <span v-if="hitBadge(insp)" class="docket-hit">{{ hitBadge(insp) }}</span>
          <button
            v-for="(v, vidx) in shownViolations(insp, idx)"
            :key="`${v.uniqueId}-${v.violCode}-${vidx}`"
            type="button"
            class="docket-vchip"
            :class="{ 'is-oos': v.oos, 'is-on': activeCode === v.violCode.toUpperCase() }"
            :title="chipText(v) || v.violCode"
            @click.stop="toggleCode(v.violCode)"
          >
            <b>{{ v.violCode }}</b>
            <span>{{ chipLabel(v) }}</span>
          </button>
          <span
            v-if="missingCitationCount(insp)"
            class="docket-vchip docket-vchip--missing"
            :title="violationChipTitle(insp)"
          >
            <b>{{ missingCitationCount(insp) }}</b>
            <span>citations · section text not in the violation file</span>
          </span>
          <button
            v-if="hiddenViolationCount(insp, idx) || (isInspOpen(insp, idx) && allViolations(insp).length > CHIP_PREVIEW)"
            type="button"
            class="docket-vchip docket-vchip--more"
            :title="isInspOpen(insp, idx) ? 'Show fewer citations on this row.' : `Show ${hiddenViolationCount(insp, idx)} more citations on this row.`"
            @click.stop="toggleInspectionExpand(inspectionKey(insp, idx))"
          >
            <template v-if="isInspOpen(insp, idx)">Show fewer</template>
            <template v-else>+{{ hiddenViolationCount(insp, idx) }} more</template>
          </button>
        </div>
        <div v-if="isInspOpen(insp, idx) && allViolations(insp).length" class="docket-cites docket-cites--row">
          <div
            v-for="(v, vidx) in allViolations(insp)"
            :key="`open-${v.uniqueId}-${v.violCode}-${vidx}`"
            class="docket-cite"
          >
            <div class="min-w-0">
              <div class="docket-cite-top">
                <span class="docket-code">{{ v.violCode }}</span>
                <span>{{ v.basicDesc }}</span>
                <span v-if="v.oos" class="docket-pill docket-pill--oos">OOS</span>
              </div>
              <p>{{ v.sectionDesc || 'Section text is not on this citation row.' }}</p>
            </div>
            <div class="docket-sev">Severity <strong>{{ v.severityWeight }}</strong></div>
          </div>
        </div>
      </article>

      <div v-if="docketHiddenCount > 0 || (docketExpanded && filteredInspections.length > DOCKET_PREVIEW_ROWS && !unitQuery.trim())" class="docket-more-row">
        <button v-if="!docketExpanded" type="button" @click="docketExpanded = true">
          Show {{ docketHiddenCount }} older event{{ docketHiddenCount !== 1 ? 's' : '' }}
        </button>
        <button v-else type="button" @click="docketExpanded = false">
          Show last {{ DOCKET_PREVIEW_ROWS }} only
        </button>
      </div>

      <div v-if="unlinkedViolations.length > 0" class="docket-unlinked">
        <button type="button" @click="showUnlinkedViolations = !showUnlinkedViolations">
          <ChevronDown v-if="showUnlinkedViolations" :size="11" />
          <ChevronRight v-else :size="11" />
          {{ unlinkedViolations.length }} citation{{ unlinkedViolations.length !== 1 ? 's' : '' }} not on these rows
        </button>
        <div v-if="showUnlinkedViolations" class="docket-cites">
          <div
            v-for="(v, vidx) in unlinkedViolations"
            :key="`unlinked-${v.uniqueId}-${v.violCode}-${vidx}`"
            class="docket-cite"
          >
            <div class="min-w-0">
              <div class="docket-cite-top">
                <span class="docket-code">{{ v.violCode }}</span>
                <span>{{ v.basicDesc }}</span>
                <span v-if="v.oos" class="docket-pill docket-pill--oos">OOS</span>
                <span class="docket-muted">{{ v.inspDate }}</span>
              </div>
              <p>{{ v.sectionDesc }}</p>
            </div>
            <div class="docket-sev">Severity <strong>{{ v.severityWeight }}</strong></div>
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
  min-width: 0;
}
.docket-filter, .docket-date {
  box-sizing: border-box;
  height: 26px;
  margin: 0;
  padding: 0 8px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #0f172a;
  font: 12px/1.2 ui-sans-serif, system-ui, sans-serif;
  outline: none;
  appearance: none;
}
.docket-filter { flex: 1 1 160px; min-width: 0; width: auto; max-width: none; }
.docket-date { flex: 0 0 auto; width: 132px; font-variant-numeric: tabular-nums; }
.docket-filter:focus {
  border-color: #10b981;
  background: #fff;
  box-shadow: 0 0 0 3px #10b98122;
}
.docket-filter::placeholder {
  color: #94a3b8;
  font-family: ui-sans-serif, system-ui, sans-serif;
  font-size: 12px;
}
.docket-count {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  color: #64748b;
  font-size: 11px;
  white-space: nowrap;
}
.docket-clear {
  border: 0;
  background: transparent;
  padding: 0;
  color: #047857;
  font: inherit;
  cursor: pointer;
}
.docket-focus {
  margin: 4px 0 0;
  color: #065f46;
  font-size: 11px;
  line-height: 1.35;
}
.docket-status {
  margin-top: 6px;
  padding: 8px;
  text-align: center;
  color: #64748b;
  font-size: 11px;
}
.docket-empty {
  border-radius: 10px;
  background: #f8fafc;
  color: #94a3b8;
  font-style: italic;
}
.docket-sheet {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-top: 2px;
  border: 1px solid #e2e8f0;
  border-radius: 0;
  background: #fff;
  overflow: hidden;
}
.docket-head,
.docket-line {
  display: grid;
  grid-template-columns: 108px minmax(0, 1fr);
  column-gap: 8px;
  align-items: start;
  min-width: 0;
}
.docket-event { min-width: 0; }
.docket-head,
.docket-chips,
.docket-more-row,
.docket-unlinked { grid-column: 1 / -1; }
@container docket (min-width: 1100px) {
  .docket-sheet { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .docket-head { display: none; }
  .docket-event:nth-child(odd) { box-shadow: inset 1px 0 0 #e2e8f0; }
}
.docket-head,
.docket-line { padding: 3px 8px; }
.docket-chips,
.docket-more-row,
.docket-unlinked { grid-column: 1 / -1; }
.docket-stack {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0;
  min-width: 0;
  max-width: 100%;
  overflow: visible;
  line-height: 1.15;
}
.docket-stack > * { min-width: 0; max-width: 100%; }
.docket-head .docket-stack b { font-weight: 700; color: #334155; }
.docket-head .docket-stack i { font-style: normal; font-weight: 500; color: #94a3b8; }
.docket-sheet .docket-event {
  padding: 0;
  border-radius: 0;
  box-shadow: none;
}
.docket-event.is-window { background: #f3fbf7; }
.docket-head {
  align-items: center;
  background: #f8fafc;
  color: #64748b;
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  border-bottom: 1px solid #e2e8f0;
}
.docket-event + .docket-event { border-top: 1px solid #f1f5f9; }
.docket-event.is-hit { background: #ecfdf5; box-shadow: inset 0 0 0 1.5px #10b981; }
.docket-event.is-jumped { background: #f7fbe0; box-shadow: inset 0 0 0 1.5px #d4e06a; }
.docket-event.is-open { background: #fffbeb; }
.docket-line { min-height: 0; height: auto; font-size: 12px; }
.docket-line.is-click { cursor: pointer; }
.docket-line.is-click:active { background: #f8fafc; }
.docket-when {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  min-width: 0;
}
.docket-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  min-width: 12px;
  height: 16px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  flex: none;
}
.docket-event.is-open .docket-chevron { color: #b45309; }
.docket-chevron--spacer { cursor: default; }
.docket-date-line, .docket-when time {
  display: flex;
  align-items: baseline;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}
.docket-head-main,
.docket-main {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.9fr);
  column-gap: 10px;
  align-items: start;
  min-width: 0;
}
.docket-unit {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  column-gap: 12px;
  align-items: end;
  min-width: 0;
}
@media (max-width: 600px) {
  .docket-head-main,
  .docket-main { grid-template-columns: minmax(0, 1fr); }
  .docket-head-main span:last-child { display: none; }
}
@media (max-width: 500px) {
  .docket-line > .docket-main,
  .docket-line .docket-unit { display: contents; }
  .docket-when { grid-column: 1; grid-row: 1; }
  .docket-facts { grid-column: 1; grid-row: 2; align-self: start; white-space: normal; }
  .docket-unit-body { grid-column: 2; grid-row: 1 / span 2; }
  .docket-place { grid-column: 2; grid-row: 3; }
}
.docket-unit-body { min-width: 0; display: flex; flex-direction: column; }
.docket-facts .docket-pill { align-self: flex-start; }
.docket-facts {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  color: #334155;
  font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.docket-fact, .docket-id {
  display: flex;
  align-items: center;
  gap: 3px;
}
.docket-glyph {
  width: 11px;
  height: 11px;
  flex: none;
  color: #64748b;
}
.docket-line time { font: 700 12px/1.15 ui-monospace, SFMono-Regular, Menlo, monospace; color: #0f172a; font-variant-numeric: tabular-nums; }
.docket-line time i { font-style: normal; font-weight: 500; color: #64748b; margin-left: 3px; }
.docket-report {
  font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #334155;
}
.docket-measure { font: 11px/1.15 ui-monospace, SFMono-Regular, Menlo, monospace; color: #334155; font-variant-numeric: tabular-nums; align-items: flex-start; text-align: left; }
.docket-chips {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  min-width: 0;
  padding: 0 8px 4px;
}
.docket-vchip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  height: auto;
  min-height: 0;
  min-width: 0;
  padding: 1px 5px;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #fff;
  box-shadow: none;
  color: #334155;
  font-size: 11px;
  font-weight: 450;
  line-height: 1.35;
  white-space: normal;
  text-align: left;
  cursor: pointer;
  width: auto;
}
.docket-vchip b { flex: none; font: 650 11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace; color: #0f172a; }
.docket-vchip span { flex: 1 1 auto; min-width: 0; white-space: normal; overflow: visible; text-overflow: unset; max-width: 28rem; }
.docket-vchip i { font-style: normal; color: #64748b; }
.docket-vchip.is-oos { border-color: #fecdd3; background: #fff1f2; }
.docket-vchip.is-on { border-color: #0f766e; background: #ecfdf5; }
.docket-vchip--more { color: #0f766e; font-weight: 650; }
.docket-vchip--missing { cursor: default; color: #92400e; background: #fffbeb; border-color: #fcd34d; }
.docket-cites--row {
  margin: 0 0 6px;
  padding: 0 0 0 2px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.docket-market { margin: 4px 0; color: #475569; font-size: 11px; line-height: 1.35; }
.docket-market p { margin: 0 0 3px; }
.docket-peers { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
.docket-peers a {
  display: inline-flex;
  flex-direction: column;
  gap: 0;
  padding: 2px 6px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #0f172a;
  font-size: 11px;
  text-decoration: none;
}
.docket-peers small { color: #64748b; font-size: 10px; }
.docket-reason, .docket-hit {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  line-height: 1.2;
}
.docket-hit { display: inline-flex; width: auto; color: #065f46; font-weight: 650; }
.docket-reason { color: #9f1239; }
.docket-json {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #047857;
  text-decoration: none;
}
.docket-st {
  justify-self: start;
  padding: 1px 4px;
  border-radius: 5px;
  background: #f1f5f9;
  color: #334155;
  font: 700 10px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
}
.docket-unit { min-width: 0; width: 100%; }
.docket-unit-name,
.docket-unit-sub,
.docket-unit-cats,
.docket-unit-meta,
.docket-loc,
.docket-loc-link,
.docket-reason,
.docket-hit {
  overflow: visible;
  text-overflow: unset;
  white-space: normal;
}
.docket-unit-name {
  display: block;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: #0f172a;
}
.docket-more { margin-left: 4px; color: #94a3b8; font-weight: 500; font-size: 10px; }
.docket-unit-sub {
  display: block;
  margin-top: 1px;
  color: #94a3b8;
  font: 10px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
}
.docket-unit-sub.docket-id { display: flex; }
.docket-unit-cats {
  display: block;
  color: #b45309;
  font-size: 10px;
}
.docket-unit-meta {
  display: block;
  color: #64748b;
  font-size: 10px;
}
.docket-muted { color: #94a3b8; font-weight: 500; }
.docket-place, .docket-measure { font-size: 11px; color: #334155; }
.docket-measure { font-variant-numeric: tabular-nums; }
.docket-place span, .docket-loc-link, .docket-report { max-width: 100%; }
.docket-loc-link { color: #0f172a; font-weight: 600; text-decoration: none; }
.docket-loc-link:hover { color: #047857; text-decoration: underline; }
.docket-out { justify-self: end; }
.docket-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: -0.01em;
  white-space: nowrap;
}
.docket-pill--oos { background: #fff1f2; color: #be123c; cursor: pointer; }
.docket-pill--viol {
  border: 0;
  background: #fffbeb;
  color: #b45309;
  cursor: pointer;
  font: inherit;
  font-weight: 650;
}
.docket-pill--clean { background: #ecfdf5; color: #047857; }
.docket-detail {
  padding: 2px 0 4px 18px;
  background: #f8fafc;
  border-top: 1px solid #e2e8f0;
}
.docket-detail-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 700;
}
.docket-detail-head span:first-child { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.docket-src { color: #94a3b8; font: 9px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 500; }
.docket-cites { display: grid; gap: 0; margin-top: 0; }
.docket-cite {
  display: flex;
  flex-wrap: nowrap;
  justify-content: space-between;
  gap: 4px 8px;
  padding: 1px 0;
  border: 0;
  border-bottom: 1px solid #e2e8f0;
  border-radius: 0;
  background: transparent;
  font-size: 11px;
}
.docket-cite p { margin: 2px 0 0; color: #334155; line-height: 1.35; white-space: normal; }
.docket-cite-top { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: #475569; }
.docket-code {
  padding: 0 4px;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #f8fafc;
  font: 700 10px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #0f172a;
}
.docket-sev {
  color: #64748b;
  font: 10px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
}
.docket-cite-missing {
  margin-top: 6px;
  padding: 8px;
  border: 1px solid #fde68a;
  border-radius: 10px;
  background: #fffbeb;
  color: #78350f;
  font-size: 11px;
}
.docket-cite-missing p { margin: 4px 0 0; color: #64748b; font-size: 10px; font-style: italic; }
.docket-more-row, .docket-unlinked {
  padding: 6px 8px;
  border-top: 1px solid #f1f5f9;
  font-size: 11px;
}
.docket-more-row button, .docket-unlinked > button {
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
.docket-unlinked { background: #f8fafc; }
.docket-unlinked > button { color: #475569; font-weight: 600; }

</style>
