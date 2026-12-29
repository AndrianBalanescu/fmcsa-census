import { computed, readonly, ref } from 'vue'

interface HeapMemory {
  usedJSHeapSize: number
  totalJSHeapSize: number
  jsHeapSizeLimit: number
}

export type SearchPhase = 'idle' | 'engine' | 'dataset' | 'query'
export type SearchKind = 'server' | 'local'
export interface SearchDurationDetail {
  engineMs: number
  datasetMs: number
  queryMs: number
}

const netBytes = ref(0)
const netResponses = ref(0)
const searchCount = ref(0)
const searchTotalMs = ref(0)
const searchLastMs = ref<number | null>(null)
const searchAverageMs = computed(() => searchCount.value ? searchTotalMs.value / searchCount.value : null)
const searchFirstMs = ref<number | null>(null)
const serverSearchCount = ref(0)
const localSearchCount = ref(0)
const searchLastKind = ref<SearchKind | null>(null)
const searchLastDetail = ref<SearchDurationDetail | null>(null)
const searchDetailCount = ref(0)
const searchEngineTotalMs = ref(0)
const searchDatasetTotalMs = ref(0)
const searchQueryTotalMs = ref(0)
const avgEngineMs = computed(() => searchDetailCount.value ? searchEngineTotalMs.value / searchDetailCount.value : null)
const avgDatasetMs = computed(() => searchDetailCount.value ? searchDatasetTotalMs.value / searchDetailCount.value : null)
const avgQueryMs = computed(() => searchDetailCount.value ? searchQueryTotalMs.value / searchDetailCount.value : null)
const searchPhase = ref<SearchPhase>('idle')
const searchStartedAt = ref<number | null>(null)
let searchOwner: AbortSignal | null = null
let searchPhaseStartedAt = 0
let searchDetailAccum: SearchDurationDetail = { engineMs: 0, datasetMs: 0, queryMs: 0 }
const seen = new Set<string>()
let netStarted = false

const explicitUrls = new Set<string>()

function take(entry: PerformanceResourceTiming | PerformanceNavigationTiming) {
  const key = `${entry.entryType}|${entry.name}|${entry.startTime}`
  if (seen.has(key)) return
  seen.add(key)
  // A download the code already counted through addNetBytes (the prefetch
  // fetch) would otherwise be counted twice once a cross-origin response
  // carries Timing-Allow-Origin and exposes a real transferSize.
  if (explicitUrls.has(entry.name)) return
  addNetBytes(entry.transferSize > 0 ? entry.transferSize : 0)
}

/** Mark a URL whose bytes are counted explicitly, so Resource Timing skips it. */
export function markNetUrlCounted(url: string) {
  if (url) explicitUrls.add(url)
}

/** Add bytes observed outside Resource Timing (e.g. sync XHR inside the WASM worker). */
export function addNetBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return
  netResponses.value += 1
  netBytes.value += bytes
}

/** Start once, as early as the client plugin runs, so later files are not dropped. */
export function startTabMeters() {
  if (!import.meta.client || netStarted) return
  netStarted = true
  performance.setResourceTimingBufferSize(3000)
  for (const entry of performance.getEntriesByType('resource')) {
    take(entry as PerformanceResourceTiming)
  }
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (navigation) take(navigation)
  try {
    const resources = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) take(entry as PerformanceResourceTiming)
    })
    resources.observe({ type: 'resource', buffered: true })
  } catch {
    // Resource Timing is missing. The counter stays at whatever was already summed.
  }
}

export function useTabMeters() {
  return {
    netBytes, netResponses,
    searchCount: readonly(searchCount), searchTotalMs: readonly(searchTotalMs),
    searchLastMs: readonly(searchLastMs), searchAverageMs,
    searchFirstMs: readonly(searchFirstMs),
    serverSearchCount: readonly(serverSearchCount),
    localSearchCount: readonly(localSearchCount),
    searchLastKind: readonly(searchLastKind),
    searchLastDetail: readonly(searchLastDetail),
    searchDetailCount: readonly(searchDetailCount),
    avgEngineMs, avgDatasetMs, avgQueryMs,
    searchPhase: readonly(searchPhase),
    searchStartedAt: readonly(searchStartedAt),
  }
}

/** Successful, current main-search completions only; one scoped retry is one search. */
export function recordSearchDuration(elapsedMs: number, detail?: SearchDurationDetail, kind: SearchKind = 'local') {
  if (!import.meta.client || !Number.isFinite(elapsedMs) || elapsedMs < 0) return
  if (searchCount.value === 0) searchFirstMs.value = elapsedMs
  searchCount.value += 1
  searchLastKind.value = kind
  if (kind === 'server') serverSearchCount.value += 1
  else localSearchCount.value += 1
  searchTotalMs.value += elapsedMs
  searchLastMs.value = elapsedMs
  if (detail) {
    const engineMs = Number.isFinite(detail.engineMs) ? Math.max(0, detail.engineMs) : 0
    const datasetMs = Number.isFinite(detail.datasetMs) ? Math.max(0, detail.datasetMs) : 0
    const queryMs = Number.isFinite(detail.queryMs) ? Math.max(0, detail.queryMs) : 0
    searchLastDetail.value = { engineMs, datasetMs, queryMs }
    searchDetailCount.value += 1
    searchEngineTotalMs.value += engineMs
    searchDatasetTotalMs.value += datasetMs
    searchQueryTotalMs.value += queryMs
  }
}

function accumulateSearchPhase(now: number) {
  if (searchPhase.value === 'idle') return
  const elapsed = Math.max(0, now - searchPhaseStartedAt)
  if (searchPhase.value === 'engine') searchDetailAccum.engineMs += elapsed
  else if (searchPhase.value === 'dataset') searchDetailAccum.datasetMs += elapsed
  else searchDetailAccum.queryMs += elapsed
}

/** Start tracking the live phase of the current main search for the loading widget. */
export function beginMainSearch(startedAt = performance.now(), owner?: AbortSignal | null) {
  if (!import.meta.client) return
  searchOwner = owner ?? null
  searchPhase.value = 'engine'
  searchStartedAt.value = startedAt
  searchPhaseStartedAt = startedAt
  searchDetailAccum = { engineMs: 0, datasetMs: 0, queryMs: 0 }
}

/** Update the live phase as the search waits for the engine, dataset, or SQL.
 * When the main search was started with an AbortSignal owner, a foreground SQL
 * task only moves the phase to 'query' if it belongs to that same search. */
export function setMainSearchPhase(phase: Exclude<SearchPhase, 'idle'>, owner?: AbortSignal | null) {
  if (searchPhase.value === 'idle' || searchPhase.value === phase) return
  if (searchOwner && owner !== searchOwner && (phase === 'query' || owner)) return
  const now = performance.now()
  accumulateSearchPhase(now)
  searchPhase.value = phase
  searchPhaseStartedAt = now
}

/** Complete the current main search: finalize its phase breakdown and elapsed time. */
export function finishMainSearch(): { elapsedMs: number; detail: SearchDurationDetail } {
  const now = performance.now()
  accumulateSearchPhase(now)
  const startedAt = searchStartedAt.value ?? now
  const detail = { ...searchDetailAccum }
  searchOwner = null
  searchPhase.value = 'idle'
  searchStartedAt.value = null
  searchDetailAccum = { engineMs: 0, datasetMs: 0, queryMs: 0 }
  return { elapsedMs: Math.max(0, now - startedAt), detail }
}

/** Drop an aborted or failed main search without adding it to the averages. */
export function cancelMainSearch() {
  searchOwner = null
  searchPhase.value = 'idle'
  searchStartedAt.value = null
  searchDetailAccum = { engineMs: 0, datasetMs: 0, queryMs: 0 }
}

export function formatSearchDuration(ms: number | null): string {
  if (ms === null) return '—'
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'n/a'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) {
    const mb = bytes / (1024 * 1024)
    return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function readHeapBytes(): number | null {
  const memory = (performance as Performance & { memory?: HeapMemory }).memory
  const used = memory?.usedJSHeapSize
  return typeof used === 'number' && used >= 0 ? used : null
}
