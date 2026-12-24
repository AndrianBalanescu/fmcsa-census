<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useHead, useRoute, useRouter } from '#imports'
import DeskSelect from '~/components/DeskSelect.vue'
import {
  VIOLATION_BASICS,
  compiledViolationWindows,
  fetchViolationCatalog,
  fetchViolationCompanies,
  scanViolationWindows,
  smsCatalogCode,
  type ViolationCodeBook,
  type ViolationCodeWindow,
  type ViolationCompanyHit,
  type ViolationLabelCount,
  type ViolationSeverityCount
} from '~/composables/useCarrierViolations'

useHead({
  title: 'Violation codes — OhMyCarrier',
  meta: [{
    name: 'description',
    content: 'Every violation code in this FMCSA citation snapshot, with its group, category, and the companies cited for it.'
  }]
})

const route = useRoute()
const router = useRouter()

type WindowId = 'all' | '7' | '30' | '365'
const WINDOWS: { id: WindowId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: '7', label: '7d' },
  { id: '30', label: '30d' },
  { id: '365', label: '365d' }
]
const HEADS = [10, 25, 50, 100, 0] as const
type SortKey = 'code' | 'group' | 'window' | 'cites' | 'carriers' | 'severity'
type SortDir = 'asc' | 'desc'
const SORT_KEYS: SortKey[] = ['code', 'group', 'window', 'cites', 'carriers', 'severity']
const BASIC_SHORT: Record<string, string> = {
  'Unsafe Driving': 'Unsafe',
  'Hours-of-Service Compliance': 'HOS',
  'Vehicle Maintenance': 'Vehicle',
  'Controlled Substances/Alcohol': 'Drugs',
  'Hazardous Materials Compliance': 'Hazmat',
  'Driver Fitness': 'Fitness'
}

function queryText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function initialWindow(): WindowId {
  const value = queryText(route.query.window)
  return value === '7' || value === '30' || value === '365' ? value : 'all'
}

function initialHead(): number {
  const raw = queryText(route.query.top)
  if (!raw) return 100
  const value = Number(raw)
  return (HEADS as readonly number[]).includes(value) ? value : 100
}

function initialSort(): SortKey | '' {
  const value = queryText(route.query.sort)
  return SORT_KEYS.includes(value as SortKey) ? value as SortKey : ''
}

function initialDir(key: SortKey | ''): SortDir {
  const value = queryText(route.query.dir)
  if (value === 'asc' || value === 'desc') return value
  return key === 'code' || key === 'group' ? 'asc' : 'desc'
}

const q = ref(queryText(route.query.q))
const basic = ref(queryText(route.query.basic))
const group = ref(queryText(route.query.group))
const windowId = ref<WindowId>(initialWindow())
const head = ref(initialHead())
function catalogQueryCode(value: string): string {
  const raw = value.trim().toUpperCase()
  return smsCatalogCode(raw) || raw
}

const code = ref(catalogQueryCode(queryText(route.query.code)))
const sortKey = ref<SortKey | ''>(initialSort())
const sortDir = ref<SortDir>(initialDir(sortKey.value))
const notesOpen = ref(false)
const narrow = ref(import.meta.client && window.matchMedia('(max-width: 980px)').matches)
let narrowQuery: MediaQueryList | null = null

const catalog = ref<ViolationCodeBook | null>(null)
const catalogError = ref('')
const catalogLoading = ref(true)
const windows = ref<ViolationCodeWindow[] | null>(null)
const scanState = ref<'idle' | 'reading' | 'ready' | 'error'>('idle')
const scanError = ref('')
const companies = ref<ViolationCompanyHit[] | null>(null)
const companyState = ref<'idle' | 'reading' | 'ready' | 'error'>('idle')
const companyError = ref('')
let companyToken = 0

const scanByCode = computed(() => {
  const map = new Map<string, ViolationCodeWindow>()
  for (const row of windows.value || []) map.set(row.violCode, row)
  return map
})

const cut = computed(() => windows.value?.[0] || null)

interface ListedCode {
  code: string
  basic: string
  group: string
  section: string
  cites: number
  carriers: number
  oos: number | null
  inWindow: number | null
  lastYmd: number
  severity: number | null
  severityMin: number | null
  sectionTexts: ViolationLabelCount[]
  severityWeights: ViolationSeverityCount[]
}

const listed = computed<ListedCode[]>(() => {
  const needle = q.value.trim().toUpperCase()
  const rows: ListedCode[] = []
  for (const item of catalog.value?.items || []) {
    const extra = scanByCode.value.get(item.violCode)
    const basicName = extra?.basic || item.basicDesc || 'No BASIC on the row'
    const groupName = extra?.group || item.groupDesc
    const section = extra?.section || item.sectionDesc
    if (basic.value && basicName !== basic.value) continue
    if (group.value && groupName !== group.value) continue
    if (needle) {
      const hay = `${item.violCode} ${basicName} ${groupName} ${section}`.toUpperCase()
      const codeNeedle = needle.replace(/[^A-Z0-9%]/g, '')
      if (!hay.includes(needle) && !(codeNeedle && item.violCode.includes(codeNeedle))) continue
    }
    const inWindow = !extra ? null
      : windowId.value === '7' ? extra.week
      : windowId.value === '30' ? extra.month
      : windowId.value === '365' ? extra.year
      : extra.cites
    rows.push({
      code: item.violCode,
      basic: basicName,
      group: groupName,
      section,
      cites: extra?.cites ?? item.cites,
      carriers: extra?.carriers ?? item.carriers,
      oos: extra ? extra.oos : null,
      inWindow,
      lastYmd: extra?.lastYmd || 0,
      severity: extra?.severity ?? item.severity,
      severityMin: extra?.severityMin ?? item.severityMin,
      sectionTexts: extra?.sectionTexts?.length ? extra.sectionTexts : (item.sectionTexts || []),
      severityWeights: extra?.severityWeights?.length ? extra.severityWeights : (item.severityWeights || [])
    })
  }
  const active = sortKey.value === 'window' && windowId.value === 'all' ? '' : sortKey.value
  const dir = sortDir.value === 'asc' ? 1 : -1
  const rank = (row: ListedCode) => windowId.value === 'all' ? row.cites : (row.inWindow ?? -1)
  const numeric = (row: ListedCode): number | null => {
    if (active === 'severity') return row.severity
    if (active === 'window') return row.inWindow
    if (active === 'carriers') return row.carriers
    if (active === 'cites') return row.cites
    return null
  }
  rows.sort((a, b) => {
    if (!active) return rank(b) - rank(a) || b.cites - a.cites || a.code.localeCompare(b.code)
    if (active === 'code') return dir * a.code.localeCompare(b.code)
    if (active === 'group') {
      if (!a.group && b.group) return 1
      if (a.group && !b.group) return -1
      return dir * a.group.localeCompare(b.group) || a.code.localeCompare(b.code)
    }
    const av = numeric(a)
    const bv = numeric(b)
    if (av == null && bv == null) return a.code.localeCompare(b.code)
    if (av == null) return 1
    if (bv == null) return -1
    return dir * (av - bv) || b.cites - a.cites || a.code.localeCompare(b.code)
  })
  if (windowId.value !== 'all' && windows.value) return rows.filter(row => (row.inWindow || 0) > 0)
  return rows
})

const visible = computed(() => head.value > 0 ? listed.value.slice(0, head.value) : listed.value)
const selected = computed(() => listed.value.find(row => row.code === code.value) || null)

const basicChoices = computed(() => {
  const counts = new Map<string, number>()
  for (const item of catalog.value?.items || []) {
    const name = item.basicDesc || 'No BASIC on the row'
    counts.set(name, (counts.get(name) || 0) + item.cites)
  }
  const known = VIOLATION_BASICS.filter(name => counts.has(name))
  const extra = [...counts.keys()].filter(name => !(VIOLATION_BASICS as readonly string[]).includes(name)).sort()
  return [...known, ...extra].map(name => ({ name, cites: counts.get(name) || 0 }))
})

const groupChoices = computed(() => {
  const counts = new Map<string, number>()
  for (const item of catalog.value?.items || []) {
    const extra = scanByCode.value.get(item.violCode)
    const basicName = extra?.basic || item.basicDesc || 'No BASIC on the row'
    const groupName = extra?.group || item.groupDesc
    if (!groupName) continue
    if (basic.value && basicName !== basic.value) continue
    counts.set(groupName, (counts.get(groupName) || 0) + (extra?.cites ?? item.cites))
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
})

const windowLabel = computed(() => {
  const bounds = cut.value
  if (!bounds) return ''
  const from = windowId.value === '7' ? bounds.weekFrom : windowId.value === '30' ? bounds.monthFrom : windowId.value === '365' ? bounds.yearFrom : 0
  if (!from) return `through ${ymdLabel(bounds.latest)}`
  return `${ymdLabel(from)} through ${ymdLabel(bounds.latest)}`
})

function ymdLabel(ymd: number): string {
  const text = String(ymd)
  return text.length === 8 ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}` : text
}

function count(value: number | null): string {
  return value == null ? '—' : value.toLocaleString('en-US')
}

function severityLabel(row: { severity: number | null; severityMin: number | null }): string {
  if (row.severity == null) return '—'
  if (row.severityMin != null && row.severityMin !== row.severity) return `${row.severityMin}–${row.severity}`
  return String(row.severity)
}

function fromYmd(): number {
  const bounds = cut.value
  if (!bounds) return 0
  if (windowId.value === '7') return bounds.weekFrom
  if (windowId.value === '30') return bounds.monthFrom
  if (windowId.value === '365') return bounds.yearFrom
  return 0
}

async function loadCatalog() {
  catalogLoading.value = true
  catalogError.value = ''
  const book = await fetchViolationCatalog()
  catalogLoading.value = false
  if (!book) {
    catalogError.value = 'This snapshot does not include violation_codes.json.'
    return
  }
  catalog.value = book
  const compiled = compiledViolationWindows(book)
  if (compiled) {
    windows.value = compiled
    scanState.value = 'ready'
  }
}

async function runScan() {
  if (windows.value) return
  const compiled = catalog.value ? compiledViolationWindows(catalog.value) : null
  if (compiled) {
    windows.value = compiled
    scanState.value = 'ready'
    return
  }
  scanState.value = 'reading'
  scanError.value = ''
  const rows = await scanViolationWindows()
  if (windows.value) return
  if (!rows) {
    scanState.value = 'error'
    scanError.value = 'The citation file could not be read.'
    return
  }
  windows.value = rows
  scanState.value = 'ready'
}

async function loadCompanies() {
  const selectedCode = code.value
  if (!selectedCode) {
    companies.value = null
    companyState.value = 'idle'
    return
  }
  if (windowId.value !== 'all' && !windows.value) await runScan()
  const token = ++companyToken
  companyState.value = 'reading'
  companyError.value = ''
  const hits = await fetchViolationCompanies(selectedCode, fromYmd(), 100)
  if (token !== companyToken) return
  if (!hits) {
    companyState.value = 'error'
    companyError.value = 'The citation file could not be read.'
    companies.value = null
    return
  }
  companies.value = hits
  companyState.value = 'ready'
}

function pick(next: string) {
  code.value = code.value === next ? '' : next
}

function sortMark(key: SortKey): string {
  const active = sortKey.value || (windowId.value === 'all' ? 'cites' : 'window')
  if (active !== key) return ''
  const dir = sortKey.value ? sortDir.value : 'desc'
  return dir === 'asc' ? ' ↑' : ' ↓'
}

function ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
  const active = sortKey.value || (windowId.value === 'all' ? 'cites' : 'window')
  if (active !== key) return 'none'
  const dir = sortKey.value ? sortDir.value : 'desc'
  return dir === 'asc' ? 'ascending' : 'descending'
}

function sortBy(key: SortKey) {
  if ((key === 'severity' || key === 'group' || key === 'window') && !windows.value) void runScan()
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc'
    return
  }
  sortKey.value = key
  sortDir.value = key === 'code' || key === 'group' ? 'asc' : 'desc'
}

function csvCell(value: string | number): string {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function download(filename: string, lines: string[]) {
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function exportCodes() {
  const header = ['code', 'basic', 'group', 'section', 'citation_rows', 'carriers', 'oos_rows', 'rows_in_window', 'last_inspection_date', 'highest_severity_weight']
  const body = visible.value.map(row => [
    row.code, row.basic, row.group, row.section, row.cites, row.carriers,
    row.oos ?? '', row.inWindow ?? '', row.lastYmd ? ymdLabel(row.lastYmd) : '', row.severity ?? ''
  ].map(csvCell).join(','))
  download(`violation-codes-${windowId.value}.csv`, [header.join(','), ...body])
}

function exportCompanies() {
  if (!companies.value?.length || !code.value) return
  const header = ['dot', 'legal_name', 'citation_rows', 'oos_rows', 'last_inspection_date']
  const body = companies.value.map(row => [
    row.dot, row.name, row.cites, row.oos, row.lastYmd ? ymdLabel(row.lastYmd) : ''
  ].map(csvCell).join(','))
  download(`violation-${code.value}-carriers.csv`, [header.join(','), ...body])
}

function onNarrow(event: MediaQueryListEvent | MediaQueryList) {
  narrow.value = event.matches
}

function syncDetailLock() {
  if (typeof document === 'undefined') return
  document.body.style.overflow = narrow.value && code.value && !notesOpen.value ? 'hidden' : ''
}

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (notesOpen.value) {
    notesOpen.value = false
    return
  }
  if (narrow.value && code.value) code.value = ''
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  if (typeof window.matchMedia === 'function') {
    narrowQuery = window.matchMedia('(max-width: 980px)')
    onNarrow(narrowQuery)
    narrowQuery.addEventListener('change', onNarrow)
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  narrowQuery?.removeEventListener('change', onNarrow)
  if (typeof document !== 'undefined') document.body.style.overflow = ''
})

watch([narrow, code, notesOpen], syncDetailLock)

watch([q, basic, group, windowId, head, code, sortKey, sortDir], () => {
  const query: Record<string, string> = {}
  if (q.value.trim()) query.q = q.value.trim()
  if (basic.value) query.basic = basic.value
  if (group.value) query.group = group.value
  if (windowId.value !== 'all') query.window = windowId.value
  if (head.value !== 100) query.top = String(head.value)
  if (code.value) query.code = code.value
  if (sortKey.value) {
    query.sort = sortKey.value
    query.dir = sortDir.value
  }
  const current = route.query
  const keys = ['q', 'basic', 'group', 'window', 'top', 'code', 'sort', 'dir']
  const same = keys.every(key => queryText(current[key]) === (query[key] || ''))
  if (!same) router.replace({ query })
})

watch(windowId, (next) => {
  if (next !== 'all') void runScan()
  if (code.value) void loadCompanies()
})

watch(code, () => {
  if (code.value) void runScan()
  void loadCompanies()
})

void loadCatalog().then(() => {
  if (!catalog.value?.compiled) void runScan()
  if (code.value) void loadCompanies()
})
</script>

<template>
  <main class="viol">
    <header class="bar">
      <h1>Violations</h1>
      <p v-if="catalog" class="kpis">
        <span><b>{{ catalog.codes.toLocaleString('en-US') }}</b> codes</span>
        <span><b>{{ catalog.rows.toLocaleString('en-US') }}</b> citations</span>
        <span><b>{{ catalog.carriers.toLocaleString('en-US') }}</b> carriers</span>
        <span v-if="catalog.updated">{{ catalog.updated }}</span>
        <span>{{ visible.length.toLocaleString('en-US') }} / {{ listed.length.toLocaleString('en-US') }}</span>
      </p>
      <p v-else-if="catalogLoading" class="muted">Reading the code census…</p>
      <p v-else class="warn" role="alert">{{ catalogError }}</p>
      <button type="button" class="ghost" @click="notesOpen = true">Notes</button>
    </header>

    <div class="tools">
      <input v-model="q" type="search" placeholder="Code, group, section" aria-label="Search violation codes">
      <div class="chips" role="toolbar" aria-label="Category">
        <button type="button" :class="{ on: !basic }" @click="basic = ''; group = ''">All</button>
        <button
          v-for="item in basicChoices"
          :key="item.name"
          type="button"
          :class="{ on: basic === item.name }"
          :title="`${item.name} · ${item.cites.toLocaleString('en-US')} citation rows`"
          @click="basic = basic === item.name ? '' : item.name; group = ''"
        >{{ BASIC_SHORT[item.name] || item.name }}</button>
      </div>
      <DeskSelect
        dense
        :disabled="!groupChoices.length"
        :model-value="group"
        :options="[{ value: '', label: 'All groups' }, ...groupChoices.map(([name]) => ({ value: name, label: name }))]"
        aria-label="Group"
        @update:model-value="group = Array.isArray($event) ? ($event[0] ?? '') : $event"
      />
      <div class="seg" role="group" aria-label="Inspection-date window">
        <button v-for="item in WINDOWS" :key="item.id" type="button" :class="{ on: windowId === item.id }" @click="windowId = item.id">{{ item.label }}</button>
      </div>
      <DeskSelect
        dense
        :model-value="String(head)"
        :options="HEADS.map(n => ({ value: String(n), label: n === 0 ? 'All' : `Top ${n}` }))"
        aria-label="How many codes to show"
        @update:model-value="head = Number(Array.isArray($event) ? $event[0] : $event)"
      />
      <button v-if="catalog && !catalog.compiled" type="button" class="read" :disabled="scanState === 'reading' || scanState === 'ready'" @click="runScan">
        {{ scanState === 'ready' ? 'File read' : scanState === 'reading' ? 'Reading…' : 'Read file' }}
      </button>
      <button type="button" :disabled="!visible.length" @click="exportCodes">Export</button>
    </div>

    <p v-if="scanState === 'reading'" class="status" role="status">Reading citation rows for groups, section text, and the date windows.</p>
    <p v-else-if="scanError" class="status warn" role="alert">{{ scanError }}</p>
    <p v-else-if="cut && windowId !== 'all'" class="status">Window {{ windowLabel }} · inspection dates</p>

    <div class="sorts" role="toolbar" aria-label="Sort codes">
      <button type="button" :class="{ on: (sortKey || (windowId === 'all' ? 'cites' : 'window')) === 'code' }" @click="sortBy('code')">Code{{ sortMark('code') }}</button>
      <button type="button" :class="{ on: sortKey === 'group' }" @click="sortBy('group')">Group{{ sortMark('group') }}</button>
      <button v-if="windowId !== 'all'" type="button" :class="{ on: (sortKey || 'window') === 'window' }" @click="sortBy('window')">{{ windowId }}d{{ sortMark('window') }}</button>
      <button type="button" :class="{ on: sortKey === 'severity' }" @click="sortBy('severity')">Severity{{ sortMark('severity') }}</button>
      <button type="button" :class="{ on: (sortKey || (windowId === 'all' ? 'cites' : '')) === 'cites' }" @click="sortBy('cites')">Citations{{ sortMark('cites') }}</button>
      <button type="button" :class="{ on: sortKey === 'carriers' }" @click="sortBy('carriers')">Carriers{{ sortMark('carriers') }}</button>
    </div>

    <div class="layout" :class="{ split: !!selected && !narrow }">
      <section class="list" aria-label="Violation codes">
        <div class="cards">
          <button
            v-for="row in visible"
            :key="row.code"
            type="button"
            class="card"
            :class="{ on: row.code === code }"
            :aria-pressed="row.code === code"
            @click="pick(row.code)"
          >
            <span class="card-top">
              <b>{{ row.code }}</b>
              <small>{{ BASIC_SHORT[row.basic] || row.basic }}</small>
            </span>
            <span class="card-group">{{ row.group || '—' }}</span>
            <span class="card-nums">
              <span v-if="windowId !== 'all'"><small>{{ windowId }}d</small>{{ count(row.inWindow) }}</span>
              <span><small>Severity</small>{{ severityLabel(row) }}</span>
              <span><small>Citations</small>{{ count(row.cites) }}</span>
              <span><small>Carriers</small>{{ count(row.carriers) }}</span>
            </span>
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th :aria-sort="ariaSort('code')"><button type="button" @click="sortBy('code')">Code{{ sortMark('code') }}</button></th>
              <th :aria-sort="ariaSort('group')"><button type="button" @click="sortBy('group')">Group{{ sortMark('group') }}</button></th>
              <th v-if="windowId !== 'all'" class="num" :aria-sort="ariaSort('window')"><button type="button" @click="sortBy('window')">{{ windowId }}d{{ sortMark('window') }}</button></th>
              <th class="num" :aria-sort="ariaSort('severity')" title="Highest severity weight written on this code"><button type="button" @click="sortBy('severity')">Severity{{ sortMark('severity') }}</button></th>
              <th class="num" :aria-sort="ariaSort('cites')"><button type="button" @click="sortBy('cites')">Citations{{ sortMark('cites') }}</button></th>
              <th class="num" :aria-sort="ariaSort('carriers')"><button type="button" @click="sortBy('carriers')">Carriers{{ sortMark('carriers') }}</button></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in visible"
              :key="row.code"
              :class="{ on: row.code === code }"
              tabindex="0"
              role="button"
              :aria-pressed="row.code === code"
              @click="pick(row.code)"
              @keydown.enter.prevent="pick(row.code)"
              @keydown.space.prevent="pick(row.code)"
            >
              <td>
                <b>{{ row.code }}</b>
                <small>{{ BASIC_SHORT[row.basic] || row.basic }}</small>
              </td>
              <td>
                <span v-if="row.group">{{ row.group }}</span>
                <span v-else class="muted">—</span>
                <small v-if="row.section" :title="row.section">{{ row.section }}</small>
              </td>
              <td v-if="windowId !== 'all'" class="num window">{{ count(row.inWindow) }}</td>
              <td class="num">{{ severityLabel(row) }}</td>
              <td class="num">{{ count(row.cites) }}</td>
              <td class="num">{{ count(row.carriers) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="catalog && !listed.length" class="empty">No code matches.</p>
        <p v-if="catalog && code && !selected" class="empty">{{ code }} is not in this SMS citation file.</p>
      </section>

      <div
        v-if="selected"
        class="detail-back"
        :class="{ modal: narrow }"
        @click.self="narrow && (code = '')"
      >
      <aside
        class="detail"
        :role="narrow ? 'dialog' : undefined"
        :aria-modal="narrow ? 'true' : undefined"
        aria-label="Selected code"
      >
        <header class="detail-head">
          <div>
            <p class="kicker">{{ selected.basic }}</p>
            <h2>{{ selected.code }}</h2>
          </div>
          <button type="button" class="ghost" @click="code = ''">Close</button>
        </header>
        <p v-if="selected.group" class="group">{{ selected.group }}</p>
        <p v-if="selected.section" class="section">{{ selected.section }}</p>
        <p v-else-if="scanState !== 'ready'" class="muted">Section text arrives with the citation file.</p>
        <ul v-if="selected.sectionTexts.length > 1" class="alts">
          <li v-for="item in selected.sectionTexts" :key="item.text">{{ item.text }} · {{ item.cites.toLocaleString('en-US') }} rows</li>
        </ul>
        <dl>
          <div v-if="windowId !== 'all'"><dt>{{ windowId }}d</dt><dd>{{ count(selected.inWindow) }}</dd></div>
          <div><dt>Citations</dt><dd>{{ count(selected.cites) }}</dd></div>
          <div><dt>Carriers, file</dt><dd>{{ count(selected.carriers) }}</dd></div>
          <div><dt>OOS rows</dt><dd>{{ count(selected.oos) }}</dd></div>
          <div><dt>Severity</dt><dd>{{ severityLabel(selected) }}</dd></div>
          <div v-if="selected.lastYmd"><dt>Newest</dt><dd>{{ ymdLabel(selected.lastYmd) }}</dd></div>
        </dl>
        <ul v-if="selected.severityWeights.length > 1" class="alts">
          <li v-for="item in selected.severityWeights" :key="item.weight">Weight {{ item.weight }} · {{ item.cites.toLocaleString('en-US') }} rows</li>
        </ul>
        <header class="co-head">
          <h3>Companies <small>top 100</small></h3>
          <button type="button" :disabled="!companies?.length" @click="exportCompanies">Export</button>
        </header>
        <p v-if="companyState === 'reading'" class="muted" role="status">Reading companies for {{ selected.code }}…</p>
        <p v-else-if="companyError" class="warn" role="alert">{{ companyError }}</p>
        <p v-else-if="companies && !companies.length" class="muted">No citation row for this code in the window.</p>
        <ol v-else-if="companies">
          <li v-for="hit in companies" :key="hit.dot">
            <NuxtLink :to="`/?q=${hit.dot}`">{{ hit.name || 'Name not in the active census' }}</NuxtLink>
            <span class="dot">{{ hit.dot }}</span>
            <b>{{ hit.cites.toLocaleString('en-US') }}</b>
            <small v-if="hit.lastYmd">{{ ymdLabel(hit.lastYmd) }}</small>
          </li>
        </ol>
      </aside>
      </div>
    </div>

    <p class="foot">
      Monthly SMS input 8mt8-2mdr. Citation rows in that month's calculation file.
      <button type="button" class="linkish" @click="notesOpen = true">What this file is</button>
    </p>

    <div v-if="notesOpen" class="notes-back" @click.self="notesOpen = false">
      <section class="notes" role="dialog" aria-modal="true" aria-labelledby="viol-notes-title">
        <header>
          <h2 id="viol-notes-title">What this page reads</h2>
          <button type="button" class="ghost" @click="notesOpen = false">Close</button>
        </header>
        <p>This page reads the monthly SMS input, not the inspection violation file. A code here is a violation SMS used in that month's calculation. The group is the label written on that row. The category is one of six BASICs.</p>
        <p>Crash, the second of the seven cells on a company, has no violation code. Inspection level is written on the inspection, not on the code. Level counts stay on <NuxtLink to="/stats">Stats</NuxtLink>.</p>
        <p>The count is citation rows in that monthly SMS file. Severity is the highest severity weight written on that code. When the file wrote more than one weight or more than one section text, the page lists each value with its citation-row count. The 7, 30, and 365 day windows are inspection dates ending on the newest date in this file. A code lists at most 100 USDOTs. The carrier count on the code is the whole file. This page reads the compiled code census. The citation parquet stays for a company card.</p>
      </section>
    </div>
  </main>
</template>

<style scoped>
.viol {
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 8px 8px 10px;
  color: var(--omc-ink);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: calc(100dvh - 108px);
}
.bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
}
.bar .ghost { margin-left: auto; }
h1 { margin: 0; font-size: 15px; font-weight: 750; letter-spacing: -0.02em; }
.kpis { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0; font-size: 12px; color: #5d7380; }
.kpis b { color: var(--omc-ink); font-variant-numeric: tabular-nums; margin-right: 3px; }
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--omc-chart-grid);
  border-radius: 10px;
  background: var(--omc-surface);
}
.tools input, .tools select {
  border: 1px solid #d6e2e6;
  border-radius: 8px;
  background: #f8fafb;
  color: var(--omc-ink);
  height: 28px;
  padding: 0 8px;
  font-size: 12px;
}
.tools input { flex: 1 1 180px; min-width: 140px; }
.chips, .seg { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.chips button, .seg button, .tools > button, .co-head button, .ghost, .detail-head button {
  border: 1px solid #d6e2e6;
  background: var(--omc-surface);
  color: var(--omc-ink);
  border-radius: 7px;
  height: 28px;
  padding: 0 8px;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}
.chips button.on, .seg button.on { background: var(--omc-ink); color: var(--omc-surface); border-color: var(--omc-ink); }
.read { background: #0f766e !important; color: var(--omc-surface) !important; border-color: #0f766e !important; }
.read:disabled { opacity: 0.7; cursor: default; }
.ghost { background: #f4f7f8; }
.status, .foot, .empty { margin: 0; font-size: 11px; color: var(--omc-chart-muted); }
.warn { color: #9f1239; }
.muted { color: var(--omc-chart-muted); font-size: 12px; }
.sorts { display: none; }
.cards { display: none; }
.detail-back { display: contents; }
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  flex: 1;
  min-height: 0;
}
.layout.split { grid-template-columns: minmax(0, 1.6fr) minmax(300px, 0.7fr); }
.list, .detail {
  border: 1px solid var(--omc-chart-grid);
  border-radius: 10px;
  background: var(--omc-surface);
  min-height: 0;
  overflow: auto;
  max-height: calc(100dvh - 210px);
}
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th {
  position: sticky;
  top: 0;
  text-align: left;
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--omc-chart-muted);
  padding: 0;
  background: #f7fafb;
  border-bottom: 1px solid #eef4f6;
}
th button {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  text-align: left;
  padding: 6px 8px;
  cursor: pointer;
}
th.num button { text-align: right; }
th button:hover { color: var(--omc-ink); }
td { padding: 5px 8px; border-top: 1px solid #f1f5f7; vertical-align: top; cursor: pointer; }
tr.on td { background: #f3fbf8; }
td b { display: block; font-variant-numeric: tabular-nums; font-size: 12px; }
td small { display: block; color: var(--omc-chart-muted); font-size: 11px; line-height: 1.3; max-width: 52ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.window { font-weight: 750; color: #0f766e; }
.detail { padding: 10px; }
.detail-head, .co-head, .notes header { display: flex; justify-content: space-between; align-items: start; gap: 8px; }
.kicker { margin: 0; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--omc-chart-muted); }
.detail h2 { margin: 2px 0 0; font-size: 18px; }
.group { margin: 8px 0 2px; font-weight: 700; font-size: 13px; }
.section { margin: 0 0 8px; font-size: 12px; line-height: 1.4; color: #3d5564; }
.alts { margin: 0 0 8px; padding: 0 0 0 16px; font-size: 12px; line-height: 1.4; color: #3d5564; }
dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin: 0 0 10px; }
dl div { background: #f7fafb; border-radius: 8px; padding: 6px 8px; }
dt { font-size: 10px; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-chart-muted); }
dd { margin: 2px 0 0; font-variant-numeric: tabular-nums; font-weight: 750; font-size: 14px; }
.co-head h3 { margin: 0; font-size: 13px; }
.co-head small { color: var(--omc-chart-muted); font-weight: 600; }
ol { list-style: none; margin: 6px 0 0; padding: 0; }
li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 2px 8px; padding: 5px 0; border-top: 1px solid #f1f5f7; font-size: 12px; }
li a { color: var(--omc-ink); font-weight: 650; text-decoration: none; }
li a:hover { text-decoration: underline; }
.dot, li small { color: var(--omc-chart-muted); font-variant-numeric: tabular-nums; font-size: 11px; }
li b { font-variant-numeric: tabular-nums; }
li small { grid-column: 1; }
.foot { display: flex; gap: 8px; align-items: center; }
.linkish { border: 0; background: none; color: #0f766e; font: inherit; font-weight: 700; cursor: pointer; padding: 0; }
.notes-back {
  position: fixed;
  inset: 0;
  z-index: 220;
  background: #102c3666;
  display: grid;
  place-items: center;
  padding: 16px;
}
.notes {
  width: min(560px, 100%);
  background: var(--omc-surface);
  border-radius: 12px;
  padding: 14px;
  box-shadow: 0 16px 40px #102c3633;
}
.notes h2 { margin: 0; font-size: 16px; }
.notes p { margin: 10px 0 0; font-size: 13px; line-height: 1.45; color: #3d5564; }
.notes a { color: #0f766e; font-weight: 700; }
@media (max-width: 980px) {
  .layout.split { grid-template-columns: 1fr; }
  .list, .detail { max-height: none; }
  .detail-back.modal {
    display: grid;
    position: fixed;
    inset: 0;
    z-index: 210;
    place-items: end stretch;
    padding: 10px;
    background: #102c3666;
  }
  .detail-back.modal .detail {
    width: 100%;
    max-height: min(88dvh, 760px);
    border-radius: 14px 14px 10px 10px;
    box-shadow: 0 16px 40px #102c3633;
  }
}
@media (max-width: 720px) {
  .viol { padding: 8px 8px 12px; }
  .bar { flex-wrap: wrap; align-items: flex-start; }
  .bar .ghost { margin-left: 0; }
  .tools input, .tools select, .chips button, .seg button, .tools > button, .co-head button, .ghost, .detail-head button {
    height: 36px;
    font-size: 13px;
  }
  .tools input { flex-basis: 100%; min-width: 0; }
  .sorts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .sorts button {
    border: 1px solid #d6e2e6;
    background: var(--omc-surface);
    color: var(--omc-ink);
    border-radius: 7px;
    height: 32px;
    padding: 0 8px;
    font-size: 12px;
    font-weight: 650;
  }
  .sorts button.on { background: var(--omc-ink); color: var(--omc-surface); border-color: var(--omc-ink); }
  .list table { display: none; }
  .cards { display: flex; flex-direction: column; }
  .card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    padding: 10px 10px 9px;
    border: 0;
    border-top: 1px solid #f1f5f7;
    background: var(--omc-surface);
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .card.on { background: #f3fbf8; }
  .card-top { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
  .card-top b { font-variant-numeric: tabular-nums; font-size: 14px; }
  .card-top small, .card-group { color: var(--omc-chart-muted); font-size: 12px; }
  .card-group { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-nums { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 6px; }
  .card-nums span { display: flex; flex-direction: column; gap: 1px; font-variant-numeric: tabular-nums; font-weight: 750; font-size: 13px; }
  .card-nums small { font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-chart-muted); }
  .foot { flex-wrap: wrap; }
}
</style>
