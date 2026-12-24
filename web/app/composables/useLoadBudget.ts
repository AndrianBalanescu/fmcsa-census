/**
 * Desk load budget: which widget opens which artifact, and what this tab
 * has already started. Gate before adding another desk widget.
 */
import { computed, ref } from 'vue'
import { siteUrl } from './useSiteUrl'
import { formatBytes } from './useTabMeters'

export type LoadGate = 'cheap' | 'medium' | 'heavy' | 'required'

export interface LoadGateRow {
  widget: string
  file: string
  when: string
  gate: LoadGate
  note?: string
}

/** Static gate. Published MB comes from meta when present; companions may be absent on older generations. */
export const DESK_LOAD_GATE: LoadGateRow[] = [
  { widget: 'Footer / shell JSON', file: 'footer_stats.json', when: 'page shell', gate: 'cheap' },
  { widget: 'Search / list rows', file: 'carriers_details.parquet', when: 'first search', gate: 'required', note: 'The search reads the list columns by name. On generation 20261213T045154Z-dfc8858f1460 the file is exactly those 65 columns, so the projection does not drop a column and does not shrink the transfer. Officers and the shared-contact keys stay on the list row.' },
  { widget: 'AVG / file points / TOP chip', file: 'safety.parquet', when: 'desk mount + list', gate: 'required' },
  { widget: 'Inspection pulse / history rows', file: 'inspections_history.parquet', when: 'list row or open record', gate: 'heavy', note: 'Visible list rows share one history read for the candles and one for the in-a-row counts.' },
  { widget: 'Category gap pool', file: 'category_pool.json', when: 'idle (preferred over roadside scan)', gate: 'cheap', note: 'Built with roadside_units. Absent → browser may scan the roadside parquet.' },
  { widget: 'Category gaps (six stop cells)', file: 'roadside_units.parquet', when: 'open USDOT first; rest of list on idle', gate: 'heavy', note: '~145 MB companion when published.' },
  { widget: 'Fleet DNA / unit cards', file: 'roadside_units.parquet', when: 'open fleet / docket units', gate: 'heavy' },
  { widget: 'NHTSA VIN decode', file: 'vin_decode.parquet', when: 'fleet card, docket units, /stats VIN inspector', gate: 'medium' },
  { widget: 'Violation chips', file: 'inspection_violations.parquet', when: 'chips when the docket opens', gate: 'heavy' },
  { widget: 'SMS group chart', file: 'violations.parquet', when: 'experimental SMS groups modal', gate: 'heavy' },
  { widget: 'Violation code page', file: 'violation_codes.json', when: '/violations', gate: 'cheap' },
  { widget: 'Violation code companies', file: 'violation_code_tops.json', when: 'open a code', gate: 'medium', note: 'Top 100 USDOTs per code. A generation without this file falls back to the citation parquet.' },
  { widget: 'Violation groups, windows, companies', file: 'violations.parquet', when: 'SMS groups modal, or a generation without the compiled bites', gate: 'heavy' },
  { widget: 'Shipper board', file: 'carrier_shippers.parquet', when: 'open shippers', gate: 'medium' },
  { widget: 'VIN / plate search', file: 'vin_plate_index.parquet', when: 'VIN or plate query only', gate: 'heavy' },
  { widget: 'Desk heavy-greens / TOP boards', file: 'safety.parquet', when: 'idle after mount', gate: 'medium' },
  { widget: 'Stats page scopes', file: 'stats/index.json', when: '/stats only', gate: 'cheap', note: 'Does not load on the desk.' },
]

export interface LoadEvent {
  file: string
  at: number
  source: 'resolve' | 'resource'
  /** Measured transferSize when Timing-Allow-Origin exposes it; else null. */
  bytes: number | null
  url?: string
}

export interface FileBudgetRow {
  file: string
  publishedBytes: number | null
  startedAt: number | null
  resolveCount: number
  measuredBytes: number
  measuredHits: number
}

const sheetOpen = ref(false)
const events = ref<LoadEvent[]>([])
const publishedBytes = ref<Record<string, number>>({})
let metaLoaded = false
let resourceHooked = false

const KNOWN_SUFFIXES = [
  ...new Set([
    ...DESK_LOAD_GATE.map(row => row.file),
    'carriers_details.parquet',
    'safety.parquet',
    'inspections_history.parquet',
    'carrier_shippers.parquet',
    'broker_bonds.parquet',
    'changes.parquet',
    'vin_plate_index.parquet',
    'roadside_units.parquet',
    'violations.parquet',
    'inspection_violations.parquet',
    'violation_codes.json',
    'violation_code_tops.json',
    'authority_history.parquet',
    'insurance_filings.parquet',
    'inactive_census.parquet',
    'trailer_seen.parquet',
    'vin_decode.parquet',
    'vin_undecoded.json',
    'category_pool.json',
    'meta.json',
    'footer_stats.json',
    'inspection_analytics.json',
    'market_weeks.json',
    'stats/index.json',
  ]),
]

function fileFromUrl(url: string): string | null {
  try {
    const path = new URL(url, typeof location !== 'undefined' ? location.href : 'https://local').pathname
    for (const name of KNOWN_SUFFIXES) {
      if (path.endsWith(`/data/${name}`) || path.endsWith(`/${name}`)) return name
    }
  } catch {
    /* ignore bad URLs */
  }
  return null
}

async function ensurePublishedBytes() {
  if (metaLoaded || !import.meta.client) return
  metaLoaded = true
  try {
    const res = await fetch(siteUrl('data/meta.json'), { cache: 'no-cache' })
    if (!res.ok) return
    const body = await res.json() as { bytes?: Record<string, number> }
    const next: Record<string, number> = {}
    for (const [key, value] of Object.entries(body.bytes || {})) {
      if (typeof value === 'number' && value > 0) {
        next[key.endsWith('.parquet') || key.endsWith('.json') ? key : `${key}.parquet`] = value
        next[key] = value
      }
    }
    publishedBytes.value = next
  } catch {
    /* leave empty; gate still names files */
  }
}

function pushEvent(event: LoadEvent) {
  events.value = [...events.value, event].slice(-200)
}

/** Call when DuckDB resolves a dataset path (remote or OPFS). */
export function markDatasetResolve(filename: string) {
  if (!import.meta.client || !filename) return
  void ensurePublishedBytes()
  pushEvent({
    file: filename.replace(/^omc_cache_[^_]+_/, '').replace(/^omc_cache_/, ''),
    at: performance.now(),
    source: 'resolve',
    bytes: null,
  })
}

function takeResource(entry: PerformanceResourceTiming) {
  const file = fileFromUrl(entry.name)
  if (!file) return
  pushEvent({
    file,
    at: entry.startTime,
    source: 'resource',
    bytes: entry.transferSize > 0 ? entry.transferSize : null,
    url: entry.name,
  })
}

export function startLoadBudgetWatch() {
  if (!import.meta.client || resourceHooked) return
  resourceHooked = true
  void ensurePublishedBytes()
  for (const entry of performance.getEntriesByType('resource')) {
    takeResource(entry as PerformanceResourceTiming)
  }
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) takeResource(entry as PerformanceResourceTiming)
    })
    observer.observe({ type: 'resource', buffered: true })
  } catch {
    /* Resource Timing missing */
  }
}

function publishedFor(file: string): number | null {
  const map = publishedBytes.value
  const direct = map[file]
  if (typeof direct === 'number') return direct
  const key = file.replace(/\.parquet$/, '').replace(/\.json$/, '')
  const alt = map[key] ?? map[`${key}.parquet`] ?? map[`${key}.json`]
  return typeof alt === 'number' ? alt : null
}

export function useLoadBudget() {
  startLoadBudgetWatch()
  void ensurePublishedBytes()

  const fileRows = computed((): FileBudgetRow[] => {
    const map = new Map<string, FileBudgetRow>()
    for (const event of events.value) {
      let row = map.get(event.file)
      if (!row) {
        row = {
          file: event.file,
          publishedBytes: publishedFor(event.file),
          startedAt: null,
          resolveCount: 0,
          measuredBytes: 0,
          measuredHits: 0,
        }
        map.set(event.file, row)
      }
      if (row.startedAt == null || event.at < row.startedAt) row.startedAt = event.at
      if (event.source === 'resolve') row.resolveCount += 1
      if (event.source === 'resource' && event.bytes != null) {
        row.measuredBytes += event.bytes
        row.measuredHits += 1
      }
      if (row.publishedBytes == null) row.publishedBytes = publishedFor(event.file)
    }
    return [...map.values()].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
  })

  const gateRows = computed(() =>
    DESK_LOAD_GATE.map(row => ({
      ...row,
      publishedBytes: publishedFor(row.file),
      started: fileRows.value.some(f => f.file === row.file),
    })),
  )

  const measuredTotal = computed(() =>
    fileRows.value.reduce((sum, row) => sum + row.measuredBytes, 0),
  )

  const publishedStarted = computed(() =>
    fileRows.value.reduce((sum, row) => sum + (row.publishedBytes ?? 0), 0),
  )

  return {
    sheetOpen,
    events,
    fileRows,
    gateRows,
    measuredTotal,
    publishedStarted,
    openSheet: () => { sheetOpen.value = true },
    closeSheet: () => { sheetOpen.value = false },
    formatBytes,
    gateLabel,
  }
}

export function gateLabel(gate: LoadGate): string {
  if (gate === 'required') return 'required'
  if (gate === 'cheap') return 'cheap'
  if (gate === 'medium') return 'medium'
  return 'heavy'
}
