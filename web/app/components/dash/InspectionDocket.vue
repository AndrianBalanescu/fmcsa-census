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
import { ChevronDown, ChevronRight, RefreshCw, AlertTriangle } from 'lucide-vue-next'
import InfoTooltip from '~/components/InfoTooltip.vue'
import { inspectionSearchHits, type InspectionRecord, type InspectionSearchHit } from '~/composables/useDuckDB'
import type { CarrierViolationRecord } from '~/composables/useCarrierViolations'
import type { RoadsideTractorRecord } from '~/composables/useCarrierFleet'

const props = withDefaults(defineProps<{
  inspections: InspectionRecord[]
  violations: CarrierViolationRecord[]
  tractors: RoadsideTractorRecord[]
  loading?: boolean
  loadingViolations?: boolean
  /** Page search text. An inspection id or report number marks that one row. */
  focusQuery?: string
}>(), {
  loading: false,
  loadingViolations: false,
  focusQuery: ''
})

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

// The docket query carries no VIN, so tractor identity is joined from the live
// rbkj-cgst records (Fleet DNA) on inspection date + state. Multiple units on the
// same day and state are all listed; no unit is guessed.
const tractorIndex = computed(() => {
  const index = new Map<string, RoadsideTractorRecord[]>()
  for (const r of props.tractors) {
    const key = `${federalDateToYmd(r.inspDate)}|${r.reportState}`
    const bucket = index.get(key)
    if (bucket) bucket.push(r)
    else index.set(key, [r])
  }
  return index
})

function tractorsFor(insp: InspectionRecord): RoadsideTractorRecord[] {
  return tractorIndex.value.get(`${insp.date}|${insp.st}`) ?? []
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
  return tractorsFor(insp)[0]?.violationCategories ?? []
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

function oosReasonLine(insp: InspectionRecord): string {
  const cited = violationsFor(insp).filter(v => v.oos)
  const rows = cited.length ? cited : violationsFor(insp)
  const first = rows[0]
  if (!first) return ''
  const text = (first.sectionDesc || first.basicDesc || first.groupDesc || '').trim()
  if (!text) return first.violCode
  const short = text.length > 72 ? `${text.slice(0, 69)}…` : text
  return rows.length > 1 ? `${first.violCode} ${short} +${rows.length - 1}` : `${first.violCode} ${short}`
}

const filteredInspections = computed(() => {
  const q = unitQuery.value.trim()
  if (!q) return props.inspections
  return props.inspections.filter(insp =>
    tractorsFor(insp).some(t => unitMatches(t, q))
  )
})

const visibleInspections = computed(() => {
  if (unitQuery.value.trim() || docketExpanded.value) return filteredInspections.value
  return filteredInspections.value.slice(0, DOCKET_PREVIEW_ROWS)
})

const docketHiddenCount = computed(() =>
  unitQuery.value.trim() || docketExpanded.value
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
  <div ref="root">
    <!-- Toolbar -->
    <div class="flex items-center justify-between gap-2 flex-wrap">
      <input
        v-model="unitQuery"
        type="search"
        name="docket-unit-filter"
        autocomplete="off"
        spellcheck="false"
        placeholder="Filter by VIN, plate, or report number"
        class="w-full max-w-xs px-2 py-1 text-[10.5px] font-mono border border-slate-200 rounded focus:ring-1 focus:ring-emerald-500"
        aria-label="Filter inspections by tractor VIN, plate, or report number"
      />
      <span v-if="inspections.length" class="inline-flex items-center gap-1.5 text-[9.5px] text-slate-500">
        <template v-if="unitQuery.trim()">
          {{ filteredInspections.length }} of {{ inspections.length }} events for
          <span class="font-mono text-slate-700">{{ unitQuery.trim() }}</span>
          ·
          <button type="button" class="text-emerald-700 hover:underline cursor-pointer" @click="unitQuery = ''">clear</button>
        </template>
        <template v-else>{{ inspections.length }} events</template>
        <InfoTooltip
          title="How to read a plate"
          text="A plate is recorded per inspection, not as a fixed identity. In the full federal roadside file (5,835,481 unit records) 10.9% of VINs carry more than one plate. VIN is the reliable key; treat a plate match as a hint. JSON opens the official inspection file (fx4q-ay7w). One report number from the unit file addresses that report. Otherwise the file is every inspection for this USDOT on that date in that state."
          meta="rbkj-cgst · fx4q-ay7w"
          align="right"
          position="bottom"
          label="Plate vs VIN"
        />
      </span>
    </div>

    <p v-if="focusNote" role="status" class="text-[11px] text-emerald-800 mt-1 leading-snug">{{ focusNote }}</p>

    <!-- Loading / empty -->
    <div v-if="loading" class="p-3 text-center text-slate-500 text-[11px]">
      <RefreshCw :size="12" class="inline animate-spin mr-1" />Querying federal MCMIS events via DuckDB…
    </div>
    <div v-else-if="!inspections.length" class="p-3 text-center text-slate-400 italic text-[11px] bg-slate-50 rounded mt-1.5">
      No recorded roadside inspection events on file.
    </div>

    <!-- Docket table -->
    <div v-else class="border border-slate-200 rounded-lg overflow-x-auto bg-white mt-1.5">
      <table class="w-full text-left border-collapse text-[10.5px]">
        <thead>
          <tr class="bg-slate-50 text-slate-600 border-b border-slate-200 font-medium">
            <th class="p-1.5 pl-2.5">Date</th>
            <th class="p-1.5">ST</th>
            <th class="p-1.5">Tractor (rbkj-cgst)</th>
            <th class="p-1.5">Location / Facility</th>
            <th class="p-1.5">Level</th>
            <th class="p-1.5">Dur.</th>
            <th class="p-1.5">GCVW</th>
            <th class="p-1.5 text-right pr-2.5">Outcome</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          <template v-for="(insp, idx) in visibleInspections" :key="inspectionKey(insp, idx)">
            <tr
              class="hover:bg-slate-50/70 transition-colors"
              :data-inspection-hit="hitBadge(insp) ? 'true' : undefined"
              :class="{
                'bg-emerald-50 ring-2 ring-inset ring-emerald-500': Boolean(hitBadge(insp)),
                'bg-amber-50/30': !hitBadge(insp) && expandedInspections.has(inspectionKey(insp, idx)) && insp.viol > 0,
                'cursor-pointer': insp.viol > 0 || violationsFor(insp).length > 0
              }"
              @click="(insp.viol > 0 || violationsFor(insp).length > 0) ? toggleInspectionExpand(inspectionKey(insp, idx)) : undefined"
            >
              <td class="p-1.5 pl-2.5 font-mono font-medium text-slate-800 whitespace-nowrap">
                <div class="flex items-center gap-1">
                  <button
                    v-if="insp.viol > 0 || violationsFor(insp).length > 0"
                    type="button"
                    class="p-0.5 text-slate-400 hover:text-slate-700 rounded transition cursor-pointer"
                    :title="expandedInspections.has(inspectionKey(insp, idx)) ? 'Collapse violations' : 'Expand violations'"
                    @click.stop="toggleInspectionExpand(inspectionKey(insp, idx))"
                  >
                    <ChevronDown v-if="expandedInspections.has(inspectionKey(insp, idx))" :size="11" class="text-amber-700" />
                    <ChevronRight v-else :size="11" />
                  </button>
                  <span v-else class="w-3 inline-block" />
                  <span>{{ formatInspDate(insp.date) }}</span>
                  <a
                    v-if="inspectionJsonLink(insp)"
                    :href="inspectionJsonLink(insp)?.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="font-sans text-[9px] text-emerald-700 hover:underline"
                    :title="inspectionJsonLink(insp)?.title"
                    @click.stop
                  >JSON</a>
                </div>
                <div v-if="hitBadge(insp)" class="mt-0.5 pl-4 font-sans text-[9px] font-semibold text-emerald-800 whitespace-normal">{{ hitBadge(insp) }}</div>
              </td>
              <td class="p-1.5">
                <span class="px-1 py-0.5 rounded bg-slate-100 font-mono font-bold text-[9px] text-slate-700">{{ insp.st }}</span>
              </td>
              <td class="p-1.5 whitespace-nowrap text-[10px]">
                <template v-if="tractorsFor(insp).length">
                  <template v-for="t in tractorsFor(insp).slice(0, 1)" :key="t.vin">
                  <span
                    class="inline-flex items-baseline gap-1 rounded px-1 -mx-1"
                    :title="`VIN recorded at this inspection · type in the filter above to narrow the docket`"
                    @click.stop
                  >
                    <span class="text-slate-700">{{ tractorLabel(t) }}</span>
                    <span class="font-mono text-[9px] text-slate-400">{{ t.vin }}</span>
                    <span v-if="t.license" class="font-mono text-[9px] text-slate-500">{{ t.licenseState }} {{ t.license }}</span>
                  </span>
                  <span v-if="tractorsFor(insp).length > 1" class="text-slate-400 ml-1">+{{ tractorsFor(insp).length - 1 }}</span>
                  <div v-if="t.violationCategories.length" class="mt-0.5 flex flex-wrap gap-x-2 text-[9px] text-amber-700">
                    <span v-for="c in t.violationCategories" :key="c.key">{{ c.label }} × {{ c.count }}</span>
                  </div>
                  </template>
                </template>
                <span v-else class="text-slate-300">—</span>
              </td>
              <td class="p-1.5 text-slate-700 max-w-[190px] truncate" :title="insp.loc || 'Roadside Patrol'">
                <NuxtLink
                  v-if="insp.loc"
                  :to="`/stats?state=${insp.st}&amp;q=${encodeURIComponent(insp.loc)}`"
                  class="font-medium text-slate-800 hover:text-emerald-700 hover:underline transition"
                  :title="`View weigh station enforcement stats for ${insp.loc} (${insp.st})`"
                  @click.stop
                >
                  {{ insp.loc }}
                </NuxtLink>
                <span v-else class="font-medium">Roadside Patrol</span>
                <small class="text-slate-400 ml-1">({{ insp.fac === 'F' ? 'Scale' : 'Road' }})</small>
              </td>
              <td class="p-1.5 text-slate-600 whitespace-nowrap">{{ getLevelLabel(insp.lvl) }}</td>
              <td class="p-1.5 text-slate-600 whitespace-nowrap font-mono">{{ insp.dur_min ? `${insp.dur_min}m` : '—' }}</td>
              <td class="p-1.5 text-slate-600 whitespace-nowrap font-mono">{{ insp.gcvw ? `${insp.gcvw.toLocaleString()}` : '—' }}</td>
              <td class="p-1.5 text-right pr-2.5">
                <span
                  v-if="insp.oos > 0"
                  class="group/oos relative inline-flex flex-wrap items-center justify-end gap-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold text-[9.5px] cursor-help max-w-[220px]"
                  @click.stop="toggleInspectionExpand(inspectionKey(insp, idx))"
                >
                  <span>⛔ {{ insp.oos }} OOS</span>
                  <span v-if="oosReasonLine(insp)" class="font-medium">{{ oosReasonLine(insp) }}</span>
                  <span v-if="insp.viol > insp.oos" class="text-rose-500 font-medium">({{ insp.viol }} viol)</span>
                  <ChevronDown v-if="violationsFor(insp).length > 0" :size="9" class="text-rose-600 transition-transform" :class="{ 'rotate-180': expandedInspections.has(inspectionKey(insp, idx)) }" />
                  <span
                    v-if="violationsFor(insp).length > 0"
                    class="pointer-events-none absolute right-0 top-full mt-1 z-30 hidden group-hover/oos:block w-72 p-2 bg-slate-900 text-slate-100 rounded-lg shadow-xl text-left font-normal whitespace-normal text-[10px] border border-slate-700"
                  >
                    <span class="block font-bold text-rose-300 mb-1 border-b border-slate-700 pb-0.5">
                      ⛔ {{ insp.oos }} Out-of-Service / {{ insp.viol }} Roadside Violations
                    </span>
                    <span v-for="v in violationsFor(insp)" :key="v.uniqueId" class="block py-0.5 leading-snug">
                      <strong class="font-mono text-amber-400">[{{ v.violCode }}]</strong> {{ v.sectionDesc || v.basicDesc }}
                    </span>
                  </span>
                </span>
                <span
                  v-else-if="insp.viol > 0"
                  class="group/viol relative inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-medium text-[9.5px] cursor-help"
                  @click.stop="toggleInspectionExpand(inspectionKey(insp, idx))"
                >
                  <span>⚠️ {{ insp.viol }} viol</span>
                  <ChevronDown v-if="violationsFor(insp).length > 0" :size="9" class="text-amber-600 transition-transform" :class="{ 'rotate-180': expandedInspections.has(inspectionKey(insp, idx)) }" />
                  <span
                    v-if="violationsFor(insp).length > 0"
                    class="pointer-events-none absolute right-0 top-full mt-1 z-30 hidden group-hover/viol:block w-72 p-2 bg-slate-900 text-slate-100 rounded-lg shadow-xl text-left font-normal whitespace-normal text-[10px] border border-slate-700"
                  >
                    <span class="block font-bold text-amber-300 mb-1 border-b border-slate-700 pb-0.5">
                      ⚠️ {{ insp.viol }} Recorded Roadside Violations
                    </span>
                    <span v-for="v in violationsFor(insp)" :key="v.uniqueId" class="block py-0.5 leading-snug">
                      <strong class="font-mono text-amber-400">[{{ v.violCode }}]</strong> {{ v.sectionDesc || v.basicDesc }}
                    </span>
                  </span>
                </span>
                <span v-else class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold text-[9.5px]">✓ Clean</span>
              </td>
            </tr>

            <!-- Expanded violation details -->
            <tr v-if="expandedInspections.has(inspectionKey(insp, idx))" class="bg-amber-50/20 border-b border-amber-200/50">
              <td colspan="8" class="p-2.5 pl-6 bg-slate-50/60 border-t border-slate-100">
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between text-[10px]">
                    <span class="font-bold text-slate-800 flex items-center gap-1.5">
                      <AlertTriangle class="w-3 h-3 text-amber-600" />
                      Violations for {{ formatInspDate(insp.date) }} in {{ insp.st }}
                      <span v-if="violationsFor(insp).length" class="text-slate-500 font-mono font-normal">({{ violationsFor(insp).length }} citations)</span>
                    </span>
                    <span class="text-slate-400 font-mono text-[9px]">MCMIS 8mt8-2mdr</span>
                  </div>

                  <div v-if="loadingViolations" class="p-2 text-center text-slate-500 text-[10px] italic flex items-center justify-center gap-1.5">
                    <RefreshCw :size="11" class="animate-spin text-amber-600" />
                    <span>Loading FMCSR citations from federal MCMIS…</span>
                  </div>
                  <div v-else-if="violationsFor(insp).length" class="grid grid-cols-1 gap-1.5 pt-0.5">
                    <div
                      v-for="(v, vidx) in violationsFor(insp)"
                      :key="`${v.uniqueId}-${v.violCode}-${vidx}`"
                      class="p-2 rounded-lg bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 shadow-2xs"
                    >
                      <div class="space-y-0.5 min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="font-mono font-bold text-slate-800 text-[9.5px] bg-slate-100 px-1 py-0.2 rounded border border-slate-200">{{ v.violCode }}</span>
                          <span class="font-medium text-slate-600 text-[10px]">{{ v.basicDesc }}</span>
                          <span v-if="v.oos" class="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 font-bold text-[9px]">⛔ OOS</span>
                          <span v-if="v.groupDesc && v.groupDesc !== v.basicDesc" class="text-slate-500 text-[9px]">• {{ v.groupDesc }}</span>
                        </div>
                        <p class="text-[10px] text-slate-700 leading-snug">{{ v.sectionDesc }}</p>
                      </div>
                      <div class="shrink-0 text-right font-mono text-[9px] text-slate-500">
                        Severity: <strong class="text-slate-800">{{ v.severityWeight }}</strong>
                      </div>
                    </div>
                  </div>
                  <div v-else class="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200/70 text-slate-700 text-[10px] space-y-1">
                    <div class="font-medium text-amber-900">
                      ⚠️ {{ insp.viol }} violation{{ insp.viol !== 1 ? 's' : '' }} recorded on the official inspection report
                      <span v-if="insp.oos > 0" class="px-1 py-0.2 rounded bg-rose-100 text-rose-800 font-bold text-[9px]">({{ insp.oos }} OOS)</span>
                    </div>
                    <div v-if="violationCategoriesFor(insp).length" class="text-[9.5px] text-amber-800">
                      Categories cited on unit:
                      <span class="font-medium">{{ violationCategoriesFor(insp).map(c => `${c.label} (${c.count})`).join(', ') }}</span>
                    </div>
                    <p class="text-[9px] text-slate-500 italic leading-normal">
                      Exact FMCSR section text was not included in the federal roadside SMS input feed (8mt8-2mdr) for this report ID. The BASIC violation count remains recorded above.
                    </p>
                  </div>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>

      <!-- Preview cap -->
      <div v-if="docketHiddenCount > 0 || (docketExpanded && filteredInspections.length > DOCKET_PREVIEW_ROWS && !unitQuery.trim())" class="px-2.5 py-1.5 border-t border-slate-100 text-[10px]">
        <button v-if="!docketExpanded" type="button" class="text-emerald-700 hover:underline cursor-pointer" @click="docketExpanded = true">
          Show {{ docketHiddenCount }} older event{{ docketHiddenCount !== 1 ? 's' : '' }} ↓
        </button>
        <button v-else type="button" class="text-emerald-700 hover:underline cursor-pointer" @click="docketExpanded = false">
          Show last {{ DOCKET_PREVIEW_ROWS }} only ↑
        </button>
      </div>

      <!-- Unlinked citations -->
      <div v-if="unlinkedViolations.length > 0" class="px-2.5 py-1.5 border-t border-slate-100 bg-slate-50/50 text-[10px]">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
          @click="showUnlinkedViolations = !showUnlinkedViolations"
        >
          <ChevronDown v-if="showUnlinkedViolations" :size="11" />
          <ChevronRight v-else :size="11" />
          <span>{{ unlinkedViolations.length }} citation{{ unlinkedViolations.length !== 1 ? 's' : '' }} outside the loaded table</span>
        </button>
        <div v-if="showUnlinkedViolations" class="mt-2 space-y-1.5">
          <div
            v-for="(v, vidx) in unlinkedViolations"
            :key="`unlinked-${v.uniqueId}-${v.violCode}-${vidx}`"
            class="p-2 rounded bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1 shadow-2xs text-[10px]"
          >
            <div class="space-y-0.5 min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-mono font-bold text-slate-800 text-[9.5px] bg-slate-100 px-1 py-0.2 rounded border border-slate-200">{{ v.violCode }}</span>
                <span class="font-medium text-slate-600">{{ v.basicDesc }}</span>
                <span v-if="v.oos" class="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 font-bold text-[9px]">⛔ OOS</span>
                <span class="text-slate-400 font-mono text-[9px]">{{ v.inspDate }}</span>
              </div>
              <p class="text-slate-700 leading-snug">{{ v.sectionDesc }}</p>
            </div>
            <div class="shrink-0 text-right font-mono text-[9px] text-slate-500">
              Severity: <strong class="text-slate-800">{{ v.severityWeight }}</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
