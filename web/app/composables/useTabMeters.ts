import { ref } from 'vue'

interface HeapMemory {
  usedJSHeapSize: number
  totalJSHeapSize: number
  jsHeapSizeLimit: number
}

const netBytes = ref(0)
const netResponses = ref(0)
const seen = new Set<string>()
let netStarted = false

function take(entry: PerformanceResourceTiming | PerformanceNavigationTiming) {
  const key = `${entry.entryType}|${entry.name}|${entry.startTime}`
  if (seen.has(key)) return
  seen.add(key)
  netResponses.value += 1
  if (entry.transferSize > 0) netBytes.value += entry.transferSize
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
  return { netBytes, netResponses }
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
