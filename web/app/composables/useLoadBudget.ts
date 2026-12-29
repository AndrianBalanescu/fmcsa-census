/**
 * Desk load budget: which widget opens which artifact, and what this tab
 * has already started. Gate before adding another desk widget.
 */
import { computed, ref } from 'vue'
import { siteUrl } from './useSiteUrl'
import { formatBytes, setMainSearchPhase, useTabMeters } from './useTabMeters'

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
  { widget: 'List pulse and in-a-row counts', file: 'inspection_pulse.parquet', when: 'list row', gate: 'medium', note: 'Visible list rows share one read for the candles and one for the in-a-row counts. A generation without this file reads inspections_history.parquet.' },
  { widget: 'Inspection history rows', file: 'inspections_history.parquet', when: 'open record', gate: 'heavy' },
  { widget: 'Category gap pool', file: 'category_pool.json', when: 'idle (preferred over roadside scan)', gate: 'cheap', note: 'Built with roadside_units. Absent → browser may scan the roadside parquet.' },
  { widget: 'Category gaps (six stop cells)', file: 'roadside_units.parquet', when: 'open USDOT first; rest of list on idle', gate: 'heavy', note: '~145 MB companion when published.' },
  { widget: 'Fleet DNA / unit cards', file: 'roadside_units.parquet', when: 'open fleet / docket units', gate: 'heavy' },
  { widget: 'NHTSA VIN decode', file: 'vin_decode.parquet', when: 'fleet card, docket units, /stats VIN inspector', gate: 'medium' },
  { widget: 'Vehicle filters (make, model, year, trailer body)', file: 'carrier_vehicles.parquet', when: 'first vehicle filter or its option list', gate: 'medium', note: 'One row per USDOT with list columns. Built from the roadside rows and the VIN decode.' },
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

export interface DatasetTransfer {
  file: string
  state: 'running' | 'done' | 'failed'
  source: 'prefetch' | 'worker'
  loadedBytes: number
  totalBytes: number | null
  startedAt: number
  endedAt: number | null
}

const sheetOpen = ref(false)
const events = ref<LoadEvent[]>([])
const transfers = ref<DatasetTransfer[]>([])
/** Highest received bytes per file in the current search; keeps the bar from falling back when a second read starts. */
const transferHighWater = new Map<string, number>()
const publishedBytes = ref<Record<string, number>>({})
let metaLoaded = false
let resourceHooked = false

function fileFromUrl(url: string): string | null {
  try {
    const path = new URL(url, typeof location !== 'undefined' ? location.href : 'https://local').pathname
    const marker = '/data/'
    const at = path.lastIndexOf(marker)
    if (at < 0) return null
    return path.slice(at + marker.length) || null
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
      if (typeof value === 'number' && value > 0) next[key] = value
    }
    publishedBytes.value = next
  } catch {
    /* leave empty; gate still names files */
  }
}

function pushEvent(event: LoadEvent) {
  events.value = [...events.value, event].slice(-200)
}

function transferIndex(file: string, source: DatasetTransfer['source']): number {
  return transfers.value.findIndex(row => row.file === file && row.source === source)
}

function upsertTransfer(file: string, source: DatasetTransfer['source'], patch: Partial<DatasetTransfer>) {
  const index = transferIndex(file, source)
  if (index < 0) {
    const row: DatasetTransfer = {
      file,
      state: 'running',
      source,
      loadedBytes: 0,
      totalBytes: publishedFor(file),
      startedAt: performance.now(),
      endedAt: null,
      ...patch,
    }
    transfers.value = [...transfers.value, row].slice(-40)
    return
  }
  transfers.value = transfers.value.map((row, i) => i === index ? { ...row, ...patch } : row)
}

/** Start or update a real dataset transfer observed by fetch streaming or the DuckDB worker. */
export function noteTransferProgress(file: string, loadedBytes: number, totalBytes?: number | null, source: DatasetTransfer['source'] = 'prefetch') {
  if (!import.meta.client || !file) return
  void ensurePublishedBytes()
  const total = typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0
    ? totalBytes
    : publishedFor(file)
  if (useTabMeters().searchPhase.value === 'engine') setMainSearchPhase('dataset')
  transferHighWater.set(file, Math.max(transferHighWater.get(file) ?? 0, loadedBytes))
  const index = transferIndex(file, source)
  if (index < 0) {
    upsertTransfer(file, source, { loadedBytes: Math.max(0, loadedBytes), totalBytes: total, state: 'running' })
    return
  }
  upsertTransfer(file, source, {
    loadedBytes: Math.max(0, loadedBytes),
    totalBytes: total,
    state: 'running',
    endedAt: null,
  })
}

/** Mark a transfer as active without discarding bytes already observed for the same file and source. */
export function noteTransferStart(file: string, source: DatasetTransfer['source'] = 'worker') {
  if (!import.meta.client || !file) return
  void ensurePublishedBytes()
  if (useTabMeters().searchPhase.value === 'engine') setMainSearchPhase('dataset')
  const index = transferIndex(file, source)
  if (index < 0) {
    upsertTransfer(file, source, { loadedBytes: 0, totalBytes: publishedFor(file), state: 'running' })
    return
  }
  const previous = transfers.value[index]!
  if (previous.state === 'running') {
    upsertTransfer(file, source, { endedAt: null })
    return
  }
  upsertTransfer(file, source, {
    state: 'running',
    loadedBytes: 0,
    totalBytes: publishedFor(file),
    startedAt: performance.now(),
    endedAt: null,
  })
}

export function noteTransferDone(file: string, bytes: number, source: DatasetTransfer['source'] = 'prefetch') {
  if (!import.meta.client || !file) return
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : null
  if (source === 'worker') {
    // DuckDB worker reads arrive as many range requests; accumulate them for
    // the active read and leave the row running until expireWorkerTransfers().
    noteTransferStart(file, 'worker')
    const index = transferIndex(file, 'worker')
    const previous = index >= 0 ? transfers.value[index]!.loadedBytes : 0
    upsertTransfer(file, 'worker', {
      loadedBytes: previous + (safe ?? 0),
      totalBytes: publishedFor(file),
      state: 'running',
      endedAt: null,
    })
    transferHighWater.set(file, Math.max(transferHighWater.get(file) ?? 0, previous + (safe ?? 0)))
    return
  }
  upsertTransfer(file, source, {
    loadedBytes: safe ?? transfers.value[transferIndex(file, source)]?.loadedBytes ?? 0,
    totalBytes: safe ?? publishedFor(file),
    state: 'done',
    endedAt: performance.now(),
  })
}

export function noteTransferFailed(file: string, source: DatasetTransfer['source'] = 'prefetch') {
  if (!import.meta.client || !file) return
  upsertTransfer(file, source, { state: 'failed', endedAt: performance.now() })
}

/** Start a new main search: a fresh progress reading may start from zero again. */
export function resetTransferHighWater() {
  transferHighWater.clear()
}

/** Mark worker reads still open from the finished search as ended so they do not stay "running". */
export function expireWorkerTransfers() {
  if (!import.meta.client) return
  transferHighWater.clear()
  if (!transfers.value.some(row => row.source === 'worker' && row.state === 'running')) return
  const now = performance.now()
  transfers.value = transfers.value.map(row =>
    row.source === 'worker' && row.state === 'running'
      ? { ...row, state: 'done' as const, endedAt: now }
      : row
  )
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

  const activeTransfers = computed(() => transfers.value.filter(row => row.state === 'running'))
  const latestTransfers = computed(() => {
    const byFile = new Map<string, DatasetTransfer>()
    for (const row of transfers.value) {
      const seen = byFile.get(row.file)
      if (!seen || row.startedAt >= seen.startedAt) byFile.set(row.file, row)
    }
    return [...byFile.values()].sort((a, b) => b.startedAt - a.startedAt)
  })
  const downloadProgress = computed(() => {
    // One running row per file: if DuckDB starts a second read of a file whose
    // first read is still reporting bytes, keep the read that has received more
    // so the percentage never jumps backward mid-file.
    const byFile = new Map<string, DatasetTransfer>()
    for (const row of transfers.value) {
      if (row.state !== 'running') continue
      const seen = byFile.get(row.file)
      if (!seen || row.loadedBytes > seen.loadedBytes) byFile.set(row.file, row)
    }
    const rows = [...byFile.values()].sort((a, b) => b.startedAt - a.startedAt)
    if (!rows.length) return null
    const reported = rows.map(row => ({
      file: row.file,
      loadedBytes: Math.max(row.loadedBytes, transferHighWater.get(row.file) ?? 0),
      totalBytes: row.totalBytes ?? publishedFor(row.file),
      source: row.source,
      startedAt: row.startedAt,
    }))
    const knownTotal = reported.reduce((sum, row) => sum + (row.totalBytes ?? 0), 0)
    const loaded = reported.reduce((sum, row) => sum + row.loadedBytes, 0)
    return {
      loadedBytes: loaded,
      totalBytes: knownTotal > 0 ? knownTotal : null,
      percent: knownTotal > 0 ? Math.min(100, Math.round((loaded / knownTotal) * 100)) : null,
      files: reported,
    }
  })

  return {
    sheetOpen,
    events,
    transfers,
    activeTransfers,
    latestTransfers,
    downloadProgress,
    fileRows,
    gateRows,
    measuredTotal,
    publishedStarted,
    noteTransferProgress,
    noteTransferStart,
    noteTransferDone,
    noteTransferFailed,
    expireWorkerTransfers,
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

const DATASET_DISPLAY_NAMES: Record<string, string> = {
  'carriers_details.parquet': 'carrier records',
  'safety.parquet': 'safety summary',
  'carrier_signals.parquet': 'carrier insights',
  'carrier_vehicles.parquet': 'vehicle list',
  'inspections_history.parquet': 'inspection history',
  'inspection_pulse.parquet': 'inspection pulse',
  'inspection_violations.parquet': 'inspection violations',
  'violations.parquet': 'violation groups',
  'roadside_units.parquet': 'roadside stops',
  'vin_plate_index.parquet': 'VIN and plate index',
  'vin_decode.parquet': 'VIN decodes',
  'inactive_census.parquet': 'inactive carriers',
  'changes.parquet': 'change ledger',
  'carrier_shippers.parquet': 'shipper records',
  'broker_bonds.parquet': 'broker bonds',
  'carrier_fleet_summary.parquet': 'fleet summary',
  'footer_stats.json': 'snapshot statistics',
  'snapshot_stats.json': 'snapshot statistics',
  'category_pool.json': 'category pool',
  'meta.json': 'dataset details',
  'harvest-status.json': 'harvest status',
  'publication-manifest.json': 'publication receipt',
  'generation.json': 'dataset pointer',
  'change-feed-meta.json': 'change feed metadata'
}

/** User-facing name for a published artifact; the raw filename stays in tooltips. */
export function datasetDisplayName(file: string): string {
  if (!file) return 'dataset'
  return DATASET_DISPLAY_NAMES[file] ?? file.replace(/\.(parquet|json)$/, '').replace(/[_-]+/g, ' ')
}
