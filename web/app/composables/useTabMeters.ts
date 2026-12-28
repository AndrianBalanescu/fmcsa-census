import { computed, readonly, ref } from 'vue'

interface HeapMemory {
  usedJSHeapSize: number
  totalJSHeapSize: number
  jsHeapSizeLimit: number
}

const netBytes = ref(0)
const netResponses = ref(0)
const searchCount = ref(0)
const searchTotalMs = ref(0)
const searchLastMs = ref<number | null>(null)
const searchAverageMs = computed(() => searchCount.value ? searchTotalMs.value / searchCount.value : null)
const seen = new Set<string>()
let netStarted = false

function take(entry: PerformanceResourceTiming | PerformanceNavigationTiming) {
  const key = `${entry.entryType}|${entry.name}|${entry.startTime}`
  if (seen.has(key)) return
  seen.add(key)
  addNetBytes(entry.transferSize > 0 ? entry.transferSize : 0)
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
    searchLastMs: readonly(searchLastMs), searchAverageMs
  }
}

/** Successful, current main-search completions only; one scoped retry is one search. */
export function recordSearchDuration(elapsedMs: number) {
  if (!import.meta.client || !Number.isFinite(elapsedMs) || elapsedMs < 0) return
  searchCount.value += 1
  searchTotalMs.value += elapsedMs
  searchLastMs.value = elapsedMs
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
