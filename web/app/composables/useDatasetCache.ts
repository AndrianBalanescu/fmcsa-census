import type * as DuckDB from '@duckdb/duckdb-wasm'
import { siteUrl } from './useSiteUrl'
import { readDatasetMeta } from './usePublishedArtifact'
import { noteTransferDone, noteTransferFailed, noteTransferProgress } from './useLoadBudget'
import { setMainSearchPhase } from './useTabMeters'

// Local-first dataset cache (OPFS).
//
// When a user requests offline mode, the Parquet files they need are
// downloaded explicitly into the browser's Origin Private File System. Queries then
// read the local copies: no network range requests, and search keeps working
// offline. Freshness is gated per file on data/meta.json's SHA-256:
// a file whose sidecar hash does not match the current file is served
// from the network instead, so results never mix dataset versions while online.
// Cache unavailability degrades to the network path; query failures remain visible.

const CACHE_DIR = 'tdot-cache'
// These are only downloaded when a person explicitly asks for offline use.
// search_index.parquet was dropped 2026-10-27: it was never queried (only
// carriers_details, safety and changes are read), so caching it wasted 30.5 MB
// of the offline download.
export const DATASET_FILES = [
  'carriers_details.parquet',
  'safety.parquet',
  'changes.parquet',
  'inspections_history.parquet',
  'carrier_shippers.parquet',
  'broker_bonds.parquet'
] as const
const REGISTERED_PREFIX = 'omc_cache_'
// A locked or unreadable local copy must not keep failing this tab. The next
// resolve reads the published file. The saved copy stays on disk.
let preferRemote = false

type DatasetFile = (typeof DATASET_FILES)[number]

async function cacheDir(): Promise<any | null> {
  try {
    const storage = (navigator as any).storage
    if (!storage?.getDirectory) return null
    const root = await storage.getDirectory()
    return await root.getDirectoryHandle(CACHE_DIR, { create: true })
  } catch {
    return null // OPFS unavailable (old browser / insecure context)
  }
}

async function writeTextFile(dir: any, name: string, text: string): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(text)
  await writable.close()
}

interface CacheManifest {
  sha256?: Record<string, string>
  bytes?: Record<string, number>
  row_counts?: Record<string, number>
  dataset_version?: string
  generated_at?: string
}
function remoteMeta(refresh = false): Promise<CacheManifest | null> {
  return readDatasetMeta({ cacheMode: 'revalidate', refresh, revalidateTtlMs: 60_000 })
    .then(result => {
      if (result.status === 'ok' || result.status === 'empty') return result.data as CacheManifest
      if (result.status === 'error') console.warn('Dataset manifest read failed:', result.message)
      return null
    })
}
const fileKey = (filename: string) => filename.replace(/\.parquet$/, '')
async function remoteBytes(filename: string): Promise<number | null> {
  const value = (await remoteMeta())?.bytes?.[fileKey(filename)]
  return typeof value === 'number' && value > 0 ? value : null
}

async function removeDatasetFile(dir: any, filename: string): Promise<void> {
  for (const name of [filename, `${filename}.version`, `${filename}.bytes`, `${filename}.sha256`]) {
    try { await dir.removeEntry(name) } catch (error) {
      if (!(error instanceof Error) || error.name !== 'NotFoundError') throw error
    }
  }
}

const registered = new Map<DuckDB.AsyncDuckDB, Set<string>>()
function registrations(db: DuckDB.AsyncDuckDB): Set<string> {
  let files = registered.get(db)
  if (!files) {
    files = new Set<string>()
    registered.set(db, files)
  }
  return files
}

/**
 * Resolve where a query should read a dataset file from: the registered local
 * OPFS copy when it is current (or when offline with any complete cached copy),
 * otherwise the remote parquet URL.
 */
// vin_plate_index.parquet is fetched on demand for VIN/plate search but is not
// part of DATASET_FILES (the offline bulk download set) — accept it here
// without changing the offline plan.
type ResolvableFile = DatasetFile | 'vin_plate_index.parquet' | 'inactive_contacts.parquet' | 'violations.parquet' | 'inspection_violations.parquet' | 'authority_history.parquet' | 'roadside_units.parquet' | 'insurance_filings.parquet' | 'inactive_census.parquet' | 'trailer_seen.parquet' | 'carrier_signals.parquet' | 'vin_decode.parquet' | 'carrier_vehicles.parquet' | 'carrier_fleet_summary.parquet' | 'inspection_pulse.parquet'

const parquetProbe = new Map<string, Promise<ParquetProbe>>()

/**
 * available: the file is there and starts with the Parquet magic.
 * absent: the host answered, and it has no such file (404, or the app shell on a same-origin miss).
 * unreadable: the host could not be reached or answered with an error. This is not "no such file".
 */
export type ParquetProbe = 'available' | 'absent' | 'unreadable'

/** A same-origin miss can be the app shell with status 200. DuckDB then reports missing magic bytes. */
export function probeRemoteParquet(url: string): Promise<ParquetProbe> {
  if (!/^https?:/i.test(url)) return Promise.resolve('available')
  const cached = parquetProbe.get(url)
  if (cached) return cached
  const task = probeParquet(url).then(state => {
    if (state !== 'available') parquetProbe.delete(url)
    return state
  })
  parquetProbe.set(url, task)
  return task
}

/** True only when the file is there. An unreadable host is false, with the reason logged. */
export function remoteParquetAvailable(url: string): Promise<boolean> {
  return probeRemoteParquet(url).then(state => {
    if (state === 'unreadable') console.warn(`Could not read ${url} to check whether this snapshot includes the file.`)
    return state === 'available'
  })
}

async function probeParquet(url: string): Promise<ParquetProbe> {
  let head: Response
  try {
    head = await fetch(url, { method: 'HEAD' })
  } catch {
    return 'unreadable'
  }
  const type = (head.headers.get('content-type') || '').toLowerCase()
  // The app shell answers a same-origin miss with 200 and HTML.
  if (head.ok && (type.includes('text/html') || type.includes('application/json'))) return 'absent'
  // A HEAD that is refused or errors does not decide anything: the ranged GET below does.
  let res: Response
  try {
    res = await fetch(url, { headers: { Range: 'bytes=0-3' } })
  } catch {
    return 'unreadable'
  }
  if (res.status === 404 || res.status === 410) return 'absent'
  if (!res.ok && res.status !== 206) return 'unreadable'
  const reader = res.body?.getReader()
  if (!reader) return 'absent'
  const { value } = await reader.read()
  await reader.cancel()
  const bytes = value || new Uint8Array()
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x52 && bytes[3] === 0x31
    ? 'available'
    : 'absent'
}


const PREFETCHABLE_FILES = new Set<string>(['carriers_details.parquet', 'safety.parquet'])
const prefetchedNames = new WeakMap<DuckDB.AsyncDuckDB, Set<string>>()
const prefetchTasks = new Map<string, Promise<string>>()
const completedPrefetch = new Set<string>()

function prefetchedSet(db: DuckDB.AsyncDuckDB): Set<string> {
  let set = prefetchedNames.get(db)
  if (!set) { set = new Set<string>(); prefetchedNames.set(db, set) }
  return set
}

/**
 * Start downloading a Parquet over async fetch and register it directly inside
 * DuckDB-WASM under its exact remote URL, so later SQL on that URL reads local
 * memory and never issues a second HTTP request. Concurrent callers share the
 * single in-flight download. Used to warm the main search file as soon as the
 * user starts typing — before they press Enter — without occupying the
 * serialized SQL queue (unlike a warmup SQL query, this cannot block search).
 */
export function prefetchMainParquet(filename: 'carriers_details.parquet' | 'safety.parquet'): Promise<string> {
  const remote = siteUrl(`data/${filename}`)
  if (import.meta.client && filename === 'carriers_details.parquet'
      && new URLSearchParams(window.location.search).has('dataTrace')) {
    console.log('[dataTrace] prefetch carriers_details\n' + (new Error().stack || ''))
  }
  if (completedPrefetch.has(remote)) return Promise.resolve(remote)
  const existing = prefetchTasks.get(remote)
  if (existing) return existing
  // Start the network fetch before booting the engine so the download runs in
  // parallel with worker/WASM startup instead of waiting behind it.
  const response = fetch(remote)
  const loadBody = (async () => {
    const res = await response
    if (!res.ok) throw new Error(`Prefetch ${filename} failed: ${res.status}`)
    const headerBytes = Number(res.headers.get('content-length'))
    const totalBytes = Number.isFinite(headerBytes) && headerBytes > 0 ? headerBytes : null
    noteTransferProgress(filename, 0, totalBytes, 'prefetch')
    if (!res.body) {
      const buffer = new Uint8Array(await res.arrayBuffer())
      noteTransferDone(filename, buffer.byteLength, 'prefetch')
      return buffer
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let loaded = 0
    let lastReportBytes = 0
    let lastReportAt = performance.now()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      chunks.push(value)
      loaded += value.byteLength
      const now = performance.now()
      if (loaded - lastReportBytes >= 1_048_576 || now - lastReportAt >= 250) {
        lastReportBytes = loaded
        lastReportAt = now
        noteTransferProgress(filename, loaded, totalBytes, 'prefetch')
      }
    }
    const buffer = new Uint8Array(loaded)
    let offset = 0
    for (const chunk of chunks) {
      buffer.set(chunk, offset)
      offset += chunk.byteLength
    }
    noteTransferDone(filename, buffer.byteLength, 'prefetch')
    return buffer
  })()
  const task = (async () => {
    const { db } = await import('./duckdb/connection').then(m => m.getDuckDB())
    const buf = await loadBody
    await db.registerFileBuffer(remote, buf)
    prefetchedSet(db).add(remote)
    completedPrefetch.add(remote)
    // Route this fetch size into the tab's NET meter as well.
    try { (await import('./useTabMeters')).addNetBytes(buf.byteLength) } catch { /* optional */ }
    return remote
  })().catch((err) => {
    noteTransferFailed(filename, 'prefetch')
    console.warn(`Prefetch of ${filename} skipped:`, err)
    prefetchTasks.delete(remote)
    return ''
  })
  prefetchTasks.set(remote, task)
  return task
}

/**
 * Signal that the user is actively searching (typing or pressing Enter in the
 * search box). Kicks off the main file download once per tab and never throws.
 */
export function signalSearchIntent(): void {
  if (import.meta.server) return
  void prefetchMainParquet('carriers_details.parquet')
}

export async function resolveDataSource(db: DuckDB.AsyncDuckDB, filename: ResolvableFile): Promise<string> {
  const remote = siteUrl(`data/${filename}`)
  if (import.meta.client && filename === 'carriers_details.parquet'
      && new URLSearchParams(window.location.search).has('dataTrace')) {
    console.log('[dataTrace] resolve carriers_details\n' + (new Error().stack || ''))
  }
  if (PREFETCHABLE_FILES.has(filename)) {
    // If a prefetch is already in flight, wait on that same download instead
    // of letting DuckDB start a second full GET of the file.
    const inflight = prefetchTasks.get(remote)
    if (inflight) {
      const ready = await inflight
      if (ready) return ready
    }
    if (prefetchedSet(db).has(remote)) return remote
  }
  const files = registrations(db)
  try {
    setMainSearchPhase('dataset')
    const { markDatasetResolve } = await import('./useLoadBudget')
    markDatasetResolve(filename)
  } catch {
    /* load budget is optional UI; never block a query */
  }
  try {
    const isCustomScheme = remote.startsWith('tauri://') || remote.startsWith('file://') || remote.startsWith('app://')
    if (isCustomScheme) {
      const localName = `${REGISTERED_PREFIX}${filename}`
      if (!files.has(localName)) {
        const res = await fetch(remote)
        if (!res.ok) throw new Error(`Failed to load ${remote}: ${res.status}`)
        const buf = new Uint8Array(await res.arrayBuffer())
        await db.registerFileBuffer(localName, buf)
        files.add(localName)
      }
      return localName
    }

    const dir = await cacheDir()
    if (!dir || preferRemote) return remote
    const localHash = await readHash(dir, filename)
    const manifest = await remoteMeta()
    const expectedHash = manifest?.sha256?.[fileKey(filename)]
    const online = typeof navigator === 'undefined' || navigator.onLine !== false
    if (!localHash || (expectedHash ? localHash !== expectedHash : online)) return remote

    const localName = `${REGISTERED_PREFIX}${localHash}_${filename}`
    if (!files.has(localName)) {
      // Size validation: a truncated local file must never be served as a
      // dataset ("too small to be a Parquet file" fails the whole query).
      const expected = await remoteBytes(filename)
      const handle = await dir.getFileHandle(filename)
      const file = await handle.getFile()
      if (file.size === 0 || (expected !== null && file.size !== expected)) {
        await removeDatasetFile(dir, filename)
        return remote
      }
      const { DuckDBDataProtocol } = await import('@duckdb/duckdb-wasm')
      try {
        await db.registerFileHandle(localName, handle, DuckDBDataProtocol.BROWSER_FSACCESS, true)
      } catch (err) {
        // Exclusive OPFS handles fail when another tab, a leftover worker, or a
        // download still holds the file. The published copy is the recovery path.
        if (isLocalDatasetFailure(err)) {
          preferRemote = true
          console.warn('Local dataset file is locked or unreadable, using network:', err)
          return remote
        }
        throw err
      }
      files.add(localName)
    }
    return localName
  } catch (err) {
    if (err instanceof Error && (err.name === 'NotFoundError' || err.name === 'NotSupportedError')) {
      console.warn('Local dataset cache unavailable, using network:', err)
      return remote
    }
    if (isLocalDatasetFailure(err)) {
      preferRemote = true
      console.warn('Local dataset cache failed, using network:', err)
      return remote
    }
    throw err
  }
}

function isLocalDatasetFailure(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '')
  const name = String((err as { name?: string })?.name || '')
  return msg.includes(REGISTERED_PREFIX)
    || /createSyncAccessHandle|Access Handle|FileSystemFileHandle|Writable stream/i.test(msg)
    || ((name === 'InvalidStateError' || name === 'NoModificationAllowedError' || name === 'NotReadableError')
      && /parquet|opfs|cache|handle|file/i.test(msg))
}

/**
 * Purge the cached dataset files entirely (e.g. after DuckDB reports a cached
 * copy is unreadable). The next resolveDataSource goes back to the network.
 */
async function releaseLocalHandles(): Promise<void> {
  // FSACCESS holds an exclusive sync handle in the worker. Drop it before
  // another read, and forget only the registrations that were released.
  for (const [db, files] of registered) {
    for (const name of [...files]) {
      try {
        await db.dropFile(name)
      } catch (err) {
        console.warn('Could not release a local dataset handle:', err)
      }
      files.delete(name)
    }
    registered.delete(db)
  }
}

export async function purgeDatasetCache(): Promise<void> {
  preferRemote = false
  await releaseLocalHandles()
  const dir = await cacheDir()
  if (dir) {
    for (const filename of [...DATASET_FILES, 'vin_plate_index.parquet']) {
      await removeDatasetFile(dir, filename)
    }
  }
}

/**
 * Run a data-facing query fn. A failed local copy — locked handle, truncated
 * file, or unreadable Parquet — releases this tab's handles and retries once
 * from the published files. The saved copy is deleted only when the file itself
 * is corrupt. A second failure stays an error, not an empty result.
 */
export async function withDatasetCacheFallback<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err: any) {
    if (!isLocalDatasetFailure(err)) throw err
    const msg = String(err?.message || err || '')
    const looksCorrupt = msg.includes('too small') || msg.includes('invalid input') || msg.toLowerCase().includes('magic bytes')
      || (msg.includes(REGISTERED_PREFIX) && msg.includes('Parquet') && !/Access Handle|createSyncAccessHandle/i.test(msg))
    preferRemote = true
    try {
      if (looksCorrupt) await purgeDatasetCache()
      else await releaseLocalHandles()
      preferRemote = true
    } catch (releaseError) {
      console.warn('Could not release the local dataset copy:', releaseError)
    }
    try {
      return await fn()
    } catch (retryErr) {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false
      if (!online) {
        throw new Error('The saved dataset copy is locked by another tab or a download. Close the other tab, or reconnect and search again.')
      }
      throw retryErr instanceof Error ? retryErr : err
    }
  }
}

async function readHash(dir: any, filename: string): Promise<string | null> {
  try { return (await (await (await dir.getFileHandle(`${filename}.sha256`)).getFile()).text()).trim() || null }
  catch { return null }
}

export interface OfflineDownloadPlan { totalBytes: number; downloadBytes: number; files: string[] }
export interface OfflineDownloadProgress { phase: 'start' | 'file' | 'done'; file?: string; completedBytes: number; totalBytes: number; message: string }
const formatBytes = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`
export async function getOfflineDownloadPlan(): Promise<OfflineDownloadPlan> {
  const manifest = await remoteMeta(true)
  if (!manifest) throw new Error('Dataset manifest unavailable. Cannot estimate offline download.')
  const dir = await cacheDir()
  if (!dir) throw new Error('Offline storage is not supported in this browser.')
  let totalBytes = 0
  let downloadBytes = 0
  const files: string[] = []
  for (const filename of DATASET_FILES) {
    const key = fileKey(filename), hash = manifest.sha256?.[key], size = manifest.bytes?.[key]
    if (!hash || size === undefined || size <= 0) throw new Error(`Missing integrity metadata for ${filename}`)
    totalBytes += size
    let current = false
    if (await readHash(dir, filename) === hash) {
      try { current = (await (await dir.getFileHandle(filename)).getFile()).size === size } catch { /* missing */ }
    }
    if (!current) { downloadBytes += size; files.push(filename) }
  }
  return { totalBytes, downloadBytes, files }
}

let downloadRequest: Promise<void> | null = null
/** Explicit offline action only. Unchanged SHA-256 files are reused across releases. */
export function downloadDatasetForOffline(onProgress?: (progress: OfflineDownloadProgress) => void): Promise<void> {
  if (downloadRequest) return downloadRequest
  downloadRequest = downloadDataset(onProgress).finally(() => { downloadRequest = null })
  return downloadRequest
}
async function downloadDataset(onProgress?: (progress: OfflineDownloadProgress) => void): Promise<void> {
  const dir = await cacheDir()
  if (!dir) throw new Error('Offline storage is not supported in this browser.')
  const plan = await getOfflineDownloadPlan()
  const manifest = await remoteMeta()
  if (!manifest) throw new Error('Dataset manifest unavailable; cannot safely cache offline dataset')
  if (!plan.files.length) {
    onProgress?.({ phase: 'done', completedBytes: 0, totalBytes: 0, message: 'All offline files are already current.' })
    return
  }
  let completedBytes = 0
  onProgress?.({ phase: 'start', completedBytes, totalBytes: plan.downloadBytes, message: `Downloading ${formatBytes(plan.downloadBytes)} across ${plan.files.length} changed files.` })
  for (const filename of plan.files) {
    const expectedHash = manifest.sha256![fileKey(filename)]
    const expectedBytes = manifest.bytes?.[fileKey(filename)]
    if (expectedBytes === undefined || expectedBytes <= 0) throw new Error(`Missing byte metadata for ${filename}`)
    onProgress?.({ phase: 'file', file: filename, completedBytes, totalBytes: plan.downloadBytes, message: `Downloading ${filename}` })
    const response = await fetch(siteUrl(`data/${filename}?v=${expectedHash}`))
    if (!response.ok || !response.body) throw new Error(`Download failed: ${filename} (HTTP ${response.status})`)
    // Never advertise a partially written cache file as valid.
    await removeDatasetFile(dir, filename)
    const handle = await dir.getFileHandle(filename, { create: true })
    await response.body.pipeTo(await handle.createWritable())
    const file = await handle.getFile()
    if (file.size !== expectedBytes) throw new Error(`Download size mismatch: ${filename}`)
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    const hash = Array.from(new Uint8Array(digest)).map(v => v.toString(16).padStart(2, '0')).join('')
    if (hash !== expectedHash) { await removeDatasetFile(dir, filename); throw new Error(`Download integrity mismatch: ${filename}`) }
    await writeTextFile(dir, `${filename}.sha256`, hash)
    completedBytes += expectedBytes
  }
  onProgress?.({ phase: 'done', completedBytes, totalBytes: plan.downloadBytes, message: `Offline dataset ready (${formatBytes(completedBytes)} downloaded).` })
}

export interface BrowserDatasetCopy {
  filename: string
  publishedBytes: number | null
  publishedRows: number | null
  localBytes: number | null
  savedAt: string | null
  matchesPublication: boolean
}

export interface BrowserDatasetInventory {
  storage: 'available' | 'unavailable'
  datasetVersion: string | null
  generatedAt: string | null
  publishedFileCount: number | null
  copies: BrowserDatasetCopy[]
}

/** The six files an explicit offline download writes. Search does not call this. */
export async function listBrowserDatasetCopies(): Promise<BrowserDatasetInventory> {
  const manifest = await remoteMeta(true)
  const dir = await cacheDir()
  const copies: BrowserDatasetCopy[] = []
  for (const filename of DATASET_FILES) {
    const key = fileKey(filename)
    const publishedBytes = manifest?.bytes?.[key]
    const publishedRows = manifest?.row_counts?.[key]
    const expectedHash = manifest?.sha256?.[key] ?? null
    let localBytes: number | null = null
    let savedAt: string | null = null
    let matchesPublication = false
    if (dir) {
      try {
        const file = await (await dir.getFileHandle(filename)).getFile()
        localBytes = file.size
        savedAt = new Date(file.lastModified).toISOString()
        const localHash = await readHash(dir, filename)
        matchesPublication = expectedHash != null
          && typeof publishedBytes === 'number'
          && localHash === expectedHash
          && file.size === publishedBytes
      } catch {
        /* This browser has no copy of the file. */
      }
    }
    copies.push({
      filename,
      publishedBytes: typeof publishedBytes === 'number' ? publishedBytes : null,
      publishedRows: typeof publishedRows === 'number' ? publishedRows : null,
      localBytes,
      savedAt,
      matchesPublication
    })
  }
  const publishedFileCount = manifest?.sha256 ? Object.keys(manifest.sha256).length : null
  return {
    storage: dir ? 'available' : 'unavailable',
    datasetVersion: manifest?.dataset_version ?? null,
    generatedAt: manifest?.generated_at ?? null,
    publishedFileCount,
    copies
  }
}

export function formatDatasetBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}
