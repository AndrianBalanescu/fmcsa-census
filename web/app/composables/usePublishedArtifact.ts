import { siteUrl } from './useSiteUrl'

export type ArtifactCacheMode = 'immutable' | 'revalidate' | 'no-store'

export type ArtifactErrorReason = 'network' | 'http' | 'parse' | 'invalid'

export type ArtifactResult<T> =
  | { status: 'ok'; data: T; generation: string | null; fromCache: boolean }
  | { status: 'empty'; data: T; generation: string | null; fromCache: boolean }
  | { status: 'absent'; reason: 'not_found'; message: string; generation: string | null }
  | { status: 'error'; reason: ArtifactErrorReason; statusCode?: number; message: string; generation: string | null }

export interface PublishedMetaPayload {
  dataset_version?: string
  generated_at?: string
  sha256?: Record<string, string>
  row_counts?: Record<string, number>
  bytes?: Record<string, number>
  sources?: Record<string, number | string | { socrata_rows_updated_at?: number | string }>
}

export interface ReadPublishedJsonOptions<T> {
  /** Generation pin used for memory-cache keys. Defaults to undefined (unscoped). */
  generation?: string | null
  /**
   * - `immutable`: generation-prefixed artifact, cached in memory per generation.
   * - `revalidate`: mutable pointer (e.g. `meta.json`), short TTL memory cache + `no-cache`.
   * - `no-store`: bypasses both memory cache and browser HTTP cache (freshness probes).
   */
  cacheMode?: ArtifactCacheMode
  /** Force a fresh network read even if a cached entry exists. Ignored for `immutable`. */
  refresh?: boolean
  /** Revalidate TTL in ms when `cacheMode === 'revalidate'`. Defaults to 60_000 ms. */
  revalidateTtlMs?: number
  /** Optional AbortSignal for caller cancellation. */
  signal?: AbortSignal
  /** Structural validator; returning false produces `status: 'error', reason: 'invalid'`. */
  validate?: (value: unknown) => value is T
  /** Predicate distinguishing a valid empty payload from a populated one. */
  isEmpty?: (value: T) => boolean
  /** Override fetch implementation for deterministic unit/behavior checks. */
  fetchImpl?: typeof fetch
}

interface CacheEntry {
  result: ArtifactResult<unknown>
  storedAt: number
  generation: string | null
}

const memoryCache = new Map<string, CacheEntry>()
const inFlight = new Map<string, Promise<ArtifactResult<unknown>>>()
const generationListeners = new Set<(previous: string | null, next: string | null) => void>()
let activeGeneration: string | null = null

function normalizeArtifactPath(path: string): string {
  const clean = path.replace(/^\/+/, '')
  return clean.startsWith('data/') ? clean : `data/${clean}`
}

function isHtmlResponse(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  return ct.includes('text/html')
}

function cacheKeyFor(url: string, generation: string | null, cacheMode: ArtifactCacheMode): string {
  if (cacheMode === 'immutable') return `imm:${generation || 'default'}:${url}`
  return `reval:${url}`
}

/** Clear memory cache entries, optionally scoped to one generation. */
export function invalidatePublishedArtifacts(generation?: string | null): void {
  if (generation === undefined) {
    memoryCache.clear()
    return
  }
  for (const [key, entry] of memoryCache.entries()) {
    if (entry.generation === generation || key.startsWith(`imm:${generation || 'default'}:`)) {
      memoryCache.delete(key)
    }
  }
}

/** Subscribe to dataset generation swaps so outer composable singletons can invalidate cleanly. */
export function onPublishedArtifactGenerationChange(
  listener: (previous: string | null, next: string | null) => void
): () => void {
  generationListeners.add(listener)
  return () => {
    generationListeners.delete(listener)
  }
}

/** Track the active dataset generation; switching generations invalidates stale immutable and revalidate entries. */
export function setPublishedArtifactGeneration(generation: string | null): void {
  const previous = activeGeneration
  if (previous !== null && generation !== null && previous !== generation) {
    invalidatePublishedArtifacts(previous)
    for (const key of memoryCache.keys()) {
      if (key.startsWith('reval:')) memoryCache.delete(key)
    }
  }
  activeGeneration = generation
  if (previous !== generation) {
    for (const listener of generationListeners) {
      try { listener(previous, generation) } catch { /* listener errors must not break artifact reads */ }
    }
  }
}

export function getPublishedArtifactGeneration(): string | null {
  return activeGeneration
}

export async function readPublishedJson<T = unknown>(
  path: string,
  options: ReadPublishedJsonOptions<T> = {}
): Promise<ArtifactResult<T>> {
  const cacheMode = options.cacheMode ?? 'revalidate'
  const generation = options.generation !== undefined ? options.generation : activeGeneration
  const url = siteUrl(normalizeArtifactPath(path))
  const key = cacheKeyFor(url, generation, cacheMode)
  const ttl = options.revalidateTtlMs ?? 60_000
  const canUseMemory = cacheMode !== 'no-store' && !options.signal && !options.fetchImpl
  const forceRefresh = Boolean(options.refresh) && cacheMode !== 'immutable'

  if (canUseMemory && !forceRefresh) {
    const cached = memoryCache.get(key)
    if (cached) {
      const fresh = cacheMode === 'immutable'
        ? cached.generation === generation
        : (Date.now() - cached.storedAt) < ttl
      if (fresh && (cached.result.status === 'ok' || cached.result.status === 'empty')) {
        return { ...cached.result, fromCache: true } as ArtifactResult<T>
      }
      if (!fresh) memoryCache.delete(key)
    }
    const running = inFlight.get(key)
    if (running) return running as Promise<ArtifactResult<T>>
  }

  const doFetch = options.fetchImpl ?? fetch
  const fetchCache: RequestCache = cacheMode === 'no-store'
    ? 'no-store'
    : cacheMode === 'revalidate'
      ? 'no-cache'
      : 'default'

  const request = (async (): Promise<ArtifactResult<T>> => {
    let response: Response
    try {
      response = await doFetch(url, {
        cache: fetchCache,
        signal: options.signal
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { status: 'error', reason: 'network', message, generation }
    }

    if (response.status === 404) {
      return { status: 'absent', reason: 'not_found', message: `Artifact not found (HTTP 404): ${path}`, generation }
    }
    if (!response.ok) {
      return {
        status: 'error',
        reason: 'http',
        statusCode: response.status,
        message: `Artifact request failed (HTTP ${response.status}): ${path}`,
        generation
      }
    }
    if (isHtmlResponse(response)) {
      return {
        status: 'error',
        reason: 'invalid',
        statusCode: response.status,
        message: `Artifact endpoint returned an HTML shell instead of JSON (${path})`,
        generation
      }
    }

    let parsed: unknown
    try {
      parsed = await response.json()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { status: 'error', reason: 'parse', message: `Artifact JSON parse failed (${path}): ${message}`, generation }
    }

    if (options.validate && !options.validate(parsed)) {
      return {
        status: 'error',
        reason: 'invalid',
        message: `Artifact failed structural validation (${path})`,
        generation
      }
    }

    const data = parsed as T
    const isEmpty = options.isEmpty ? options.isEmpty(data) : false
    return {
      status: isEmpty ? 'empty' : 'ok',
      data,
      generation,
      fromCache: false
    }
  })()

  if (canUseMemory) {
    inFlight.set(key, request as Promise<ArtifactResult<unknown>>)
  }
  try {
    const result = await request
    if (canUseMemory && (result.status === 'ok' || result.status === 'empty')) {
      memoryCache.set(key, { result, storedAt: Date.now(), generation })
    }
    return result
  } finally {
    if (inFlight.get(key) === (request as Promise<ArtifactResult<unknown>>)) {
      inFlight.delete(key)
    }
  }
}

export function isPublishedMetaPayload(value: unknown): value is PublishedMetaPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const m = value as Record<string, unknown>
  if (typeof m.dataset_version !== 'string' || !m.dataset_version.trim()) return false
  if (typeof m.generated_at !== 'string' || !Number.isFinite(Date.parse(m.generated_at))) return false
  return true
}

export function readDatasetMeta(
  options: Omit<ReadPublishedJsonOptions<PublishedMetaPayload>, 'validate'> = {}
): Promise<ArtifactResult<PublishedMetaPayload>> {
  return readPublishedJson<PublishedMetaPayload>('meta.json', {
    cacheMode: 'revalidate',
    ...options,
    validate: isPublishedMetaPayload
  })
}
