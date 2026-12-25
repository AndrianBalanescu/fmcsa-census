import { ref, computed, onUnmounted } from 'vue'
import { readDatasetMeta, setPublishedArtifactGeneration } from './usePublishedArtifact'
import { clearPublishedListsCache } from './usePublishedLists'

export interface DatasetMeta {
  dataset_version: string
  generated_at: string
  sha256?: Record<string, string>
  row_counts?: Record<string, number>
  bytes?: Record<string, number>
  sources?: Record<string, number | string | { socrata_rows_updated_at?: number | string }>
  /** Derived coverage counts. Rendered instead of hardcoded numbers so the text
   *  cannot outlive the snapshot it describes (AGENTS.md §3.9). */
  email_coverage?: {
    total_carriers: number
    publishing_email: number
    no_email: number
    unique_addresses: number
  } | null
  /** Census CSV counts for status A, P, and I on this generation. */
  census_status?: { A: number; P: number; I: number } | null
  /** Producer-owned source catalogue for this generation. */
  source_catalog?: Array<{
    key: string
    id: string
    name: string
    use: string
    mode: 'whole' | 'changes'
    download: string
  }>
}

export type DatasetStatus = 'current' | 'aging' | 'stale' | 'offline' | 'unknown'

const STORAGE_KEY = 'omc_dataset_meta'
const RECHECK_INTERVAL_MS = 30 * 60 * 1000
let seenDatasetVersion: string | null = null

function isDatasetMeta(value: unknown): value is DatasetMeta {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const manifest = value as Partial<DatasetMeta>
  if (typeof manifest.dataset_version !== 'string' || !manifest.dataset_version.trim()) return false
  if (typeof manifest.generated_at !== 'string' || !Number.isFinite(Date.parse(manifest.generated_at))) return false
  if (manifest.sha256 !== undefined) {
    if (!manifest.sha256 || typeof manifest.sha256 !== 'object' || Array.isArray(manifest.sha256)) return false
    if (Object.values(manifest.sha256).some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash))) return false
  }
  if (manifest.bytes !== undefined) {
    if (!manifest.bytes || typeof manifest.bytes !== 'object' || Array.isArray(manifest.bytes)) return false
    if (Object.values(manifest.bytes).some(size => typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0)) return false
  }
  if (manifest.row_counts !== undefined) {
    if (!manifest.row_counts || typeof manifest.row_counts !== 'object' || Array.isArray(manifest.row_counts)) return false
    if (Object.values(manifest.row_counts).some(count => typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)) return false
  }
  return true
}

export function classifyDataset(m: DatasetMeta): DatasetStatus {
  if (!isDatasetMeta(m)) return 'unknown'
  const generated = new Date(m.generated_at).getTime()
  const ageHours = (Date.now() - generated) / 36e5
  if (!Number.isFinite(ageHours) || ageHours < 0) return 'unknown'
  // Weekends legitimately produce older snapshots under the weekday schedule.
  if (ageHours < 36) return 'current'
  if (ageHours < 96) return 'aging'
  return 'stale'
}

export function datasetStatusLabel(status: DatasetStatus): string {
  switch (status) {
    case 'current': return 'Data current'
    case 'aging': return 'Snapshot older than 36h'
    case 'stale': return 'Data stale'
    case 'offline': return 'Offline'
    default: return 'Manifest n/a'
  }
}

export function useDatasetSync() {
  const meta = ref<DatasetMeta | null>(null)
  const status = ref<DatasetStatus>('unknown')
  const source = ref<'network' | 'cached' | 'unavailable'>('unavailable')
  const lastError = ref<string | null>(null)
  const checkedAt = ref<string | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null
  onUnmounted(() => {
    if (timer !== null) clearInterval(timer)
    timer = null
  })

  async function checkDataset(): Promise<void> {
    // Freshness detection must bypass both browser HTTP cache and memory cache.
    const result = await readDatasetMeta({ cacheMode: 'no-store', refresh: true })
    if (result.status === 'ok' && isDatasetMeta(result.data)) {
      const manifest = result.data as DatasetMeta
      lastError.value = null
      // A same-origin deploy can replace the Parquet files under this page. A
      // partial cache clear would leave mounted rows waiting on requests that are
      // never re-issued; a reload starts every USDOT-keyed cache from the new
      // generation. A generation-pinned data base never changes this value.
      if (seenDatasetVersion !== null && seenDatasetVersion !== manifest.dataset_version) {
        if (typeof window !== 'undefined') {
          window.location.reload()
          return
        }
      }
      seenDatasetVersion = manifest.dataset_version
      setPublishedArtifactGeneration(manifest.dataset_version)
      clearPublishedListsCache(manifest.dataset_version)
      try {
        const { useCarrierRecordStore } = await import('~/stores/carrierRecord')
        useCarrierRecordStore().setGeneration(manifest.dataset_version || manifest.generated_at || null)
      } catch {
        // non-blocking
      }
      meta.value = manifest
      source.value = 'network'
      status.value = classifyDataset(manifest)
      checkedAt.value = new Date().toISOString()
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(manifest)) } catch { /* storage blocked */ }
      return
    }

    lastError.value = result.status === 'absent'
      ? result.message
      : result.status === 'error'
        ? result.message
        : 'meta.json returned an empty manifest'
    let cached: DatasetMeta | null = null
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed: unknown = JSON.parse(raw)
        if (isDatasetMeta(parsed)) cached = parsed
      }
    } catch { /* ignore */ }
    meta.value = cached
    source.value = cached ? 'cached' : 'unavailable'
    status.value = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'unknown'
  }

  function startDatasetWatch() {
    void checkDataset()
    if (timer === null) timer = setInterval(() => void checkDataset(), RECHECK_INTERVAL_MS)
  }

  const label = computed(() => datasetStatusLabel(status.value))

  const tooltip = computed(() => {
    const m = meta.value
    if (status.value === 'offline' && m) {
      return `Offline - dataset manifest from ${m.dataset_version} (generated ${m.generated_at} UTC). Verify critical insurance status when back online. Click to re-check.`
    }
    if (!m) {
      const reason = lastError.value ? ` (${lastError.value})` : ''
      return `Dataset manifest unavailable${reason}. Data files still load live from the site data folder. Click to re-check.`
    }
    const carriers = m.row_counts?.carriers_details
    return `FMCSA dataset ${m.dataset_version} - generated ${m.generated_at} UTC${carriers ? ` - ${carriers.toLocaleString()} carrier profiles` : ''}. The publisher VM reads source timestamps every 5 minutes. Click to re-check.`
  })

  return { meta, status, source, lastError, checkedAt, label, tooltip, checkDataset, startDatasetWatch }
}
