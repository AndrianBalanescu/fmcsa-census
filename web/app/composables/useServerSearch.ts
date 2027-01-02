// Optional server-side carrier search. When NUXT_PUBLIC_SERVER_SEARCH_URL points
// at a deployment of scripts/query_api.py, the desk asks that server first and
// falls back to local DuckDB-WASM when the server is busy (HTTP 503), slow, or
// unreachable. Without the URL every call resolves to null and the browser query
// answers exactly as before. The load level is read from the same server so the
// desk can show whether the shared server is light, medium, or near capacity.

import { ref } from 'vue'
import { useRuntimeConfig } from '#imports'
import { siteUrl } from './useSiteUrl'
import { encodeDeskQuery, type CarrierPredicate, type DeskSort } from './useCarrierFilters'
import { fetchQueryServer } from './useCarrierDetail'
import { boardStepQuery, type BoardStep } from './useBoardStep'
import type { SearchFilters } from './useDuckDB'

export type SearchSource = 'server' | 'local'
export interface ServerLoad {
  level: 'low' | 'medium' | 'high'
  active: number
  queued: number
  max_active: number
  max_queue: number
  accepting: boolean
  ratio: number
}

export interface CarrierSearchOutcome {
  rows: any[]
  total: number
  source: SearchSource
  /** Present when the server was tried and the answer came from local WASM. */
  fallbackReason: string | null
  load: ServerLoad | null
}

export const serverLoad = ref<ServerLoad | null>(null)
export const serverConfigured = ref(false)
export const serverFallbackReason = ref<string | null>(null)

const SEARCH_DEPENDENCIES = [
  'carriers_details.parquet',
  'meta.json',
  'safety.parquet',
  'carrier_signals.parquet',
  'carrier_vehicles.parquet',
  'inspections_history.parquet',
  'roadside_units.parquet',
  'vin_plate_index.parquet',
  'inactive_census.parquet',
  'category_pool.json',
  'snapshot_stats.json',
  'changes.parquet',
  'carrier_shippers.parquet',
  'broker_bonds.parquet'
] as const
const REQUIRED_PUBLICATION_DEPENDENCIES = new Set(['carriers_details.parquet', 'meta.json'])
const GENERATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const HEX64 = /^[0-9a-f]{64}$/

interface PublicationIdentity {
  generation: string
  manifest_sha256: string
  data_base_url: string
}

interface PublicationReceiptFile {
  sha256?: unknown
  bytes?: unknown
}

function isPublicationIdentity(value: unknown): value is PublicationIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Partial<PublicationIdentity>
  return typeof item.generation === 'string' && GENERATION_ID.test(item.generation)
    && typeof item.manifest_sha256 === 'string' && HEX64.test(item.manifest_sha256)
    && typeof item.data_base_url === 'string' && item.data_base_url.length > 0
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown | null> {
    try {
        const res = await fetch(url, { cache: 'no-store', signal })
        if (!res.ok) return null
        return await res.json()
  } catch {
    return null
  }
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

/** Read the immutable selector and receipt from the data base this page reads. */
async function selectedPublicationIdentity(signal?: AbortSignal): Promise<PublicationIdentity | null> {
    const selector = await fetchJson(siteUrl('data/generation.json'), signal)
  if (!selector || typeof selector !== 'object' || Array.isArray(selector)) return null
  const item = selector as { generation?: unknown; publication_manifest_sha256?: unknown; data_base_url?: unknown }
  const identity: PublicationIdentity = {
    generation: item.generation as string,
    manifest_sha256: item.publication_manifest_sha256 as string,
    data_base_url: item.data_base_url as string,
  }
  if (!isPublicationIdentity(identity)) return null
  let selectorUrl: URL
  try {
    selectorUrl = new URL(identity.data_base_url)
  } catch {
    return null
  }
  if (
    selectorUrl.protocol !== 'https:' || selectorUrl.username || selectorUrl.password
    || selectorUrl.search || selectorUrl.hash
    || selectorUrl.pathname.replace(/\/$/, '') !== `/generations/${identity.generation}`
  ) return null
  const selectedBase = siteUrl('data/').replace(/\/?data\/$/, '').replace(/\/$/, '')
  if (identity.data_base_url.replace(/\/$/, '') !== selectedBase) return null

  let receiptBuffer: ArrayBuffer
    try {
        const receiptRes = await fetch(siteUrl('data/publication-manifest.json'), { cache: 'no-store', signal })
    if (!receiptRes.ok || (receiptRes.headers.get('content-type') || '').toLowerCase().includes('text/html')) return null
    receiptBuffer = await receiptRes.arrayBuffer()
  } catch {
    return null
  }
  const receiptSha = await sha256Hex(receiptBuffer)
  if (!receiptSha || receiptSha !== identity.manifest_sha256) return null

  let receipt: unknown
  try {
    receipt = JSON.parse(new TextDecoder().decode(new Uint8Array(receiptBuffer)))
  } catch {
    return null
  }
  const files = receipt && typeof receipt === 'object' && !Array.isArray(receipt)
    ? (receipt as { schema?: unknown; files?: unknown }).files
    : null
  if (!files || typeof files !== 'object' || Array.isArray(files)) return null
  const receiptObject = receipt as { schema?: unknown }
  if (receiptObject.schema !== 'publication-files-v1') return null
  const entries = files as Record<string, unknown>
  for (const name of SEARCH_DEPENDENCIES) {
    const entry = entries[name]
    if (entry === undefined) {
      if (REQUIRED_PUBLICATION_DEPENDENCIES.has(name)) return null
      continue
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
    const file = entry as PublicationReceiptFile
    if (typeof file.sha256 !== 'string' || !HEX64.test(file.sha256)) return null
    if (typeof file.bytes !== 'number' || !Number.isSafeInteger(file.bytes) || file.bytes < 0) return null
  }
  return {
    generation: identity.generation,
    manifest_sha256: identity.manifest_sha256,
    data_base_url: identity.data_base_url.replace(/\/$/, '')
  }
}

function samePublication(answer: unknown, selected: PublicationIdentity): boolean {
  if (!isPublicationIdentity(answer)) return false
  return answer.generation === selected.generation
    && answer.manifest_sha256 === selected.manifest_sha256
    && answer.data_base_url.replace(/\/$/, '') === selected.data_base_url
}

/** After a 503 or a timeout, do not re-hit the server for this many ms.
 * Without this, every search pays the full timeout while the server is
 * already known to be at capacity, which is strictly worse than just
 * running locally. */
const COOLDOWN_MS = 30_000
let cooledUntil = 0

/** Measured real-proxy answers through srv.ohmycarrier.com: the
 * `sort=filepoints` row took 14.3 s once and 15.2 s / 14.1 s / 7.5 s on repeat,
 * so a 12 s budget still discarded a correct server row. */
const SEARCH_TIMEOUT_MS = 20_000

function baseUrl(): string {
  const config = useRuntimeConfig()
  const raw = String((config.public as Record<string, unknown>).serverSearchUrl || '').trim()
  return raw.replace(/\/+$/, '')
}

function isEnabled(): boolean {
  if (import.meta.server) return false
  const base = baseUrl()
  serverConfigured.value = !!base
  return !!base
}

/** True when the build embeds a shared server URL. Safe to call before the
 * first search, unlike the `serverConfigured` ref which only fills in on the
 * first `searchServerFirst`. */
export function serverSearchConfigured(): boolean {
  if (import.meta.server) return false
  return !!baseUrl()
}

let loadTask: Promise<ServerLoad | null> | null = null
let loadFetchedAt = 0

/** Read /api/load once per short window. Never throws; null means unknown. */
export function fetchServerLoad(force = false): Promise<ServerLoad | null> {
  if (!isEnabled()) return Promise.resolve(null)
  if (!force && serverLoad.value && Date.now() - loadFetchedAt < 10_000) return Promise.resolve(serverLoad.value)
  if (!force && loadTask) return loadTask
  const base = baseUrl()
  loadTask = fetchQueryServer(`${base}/api/load`, { cache: 'no-store' })
    .then(async (res) => {
      if (!res?.ok) return null
      const body = await res.json() as ServerLoad
      if (!body || !['low', 'medium', 'high'].includes(body.level)) return null
      serverLoad.value = body
      loadFetchedAt = Date.now()
      return body
    })
    .catch(() => null)
    .finally(() => { loadTask = null })
  return loadTask
}

function deskQueryString(
  query: string,
  filters: SearchFilters,
  limit: number,
  offset: number,
  sort?: DeskSort | null
): string {
  const params: Record<string, string> = {
    ...encodeDeskQuery((filters.predicates ?? []) as CarrierPredicate[], sort ?? null),
  }
  delete params.f
  const q = query.trim()
  if (q) params.q = q
  if (filters.searchField && filters.searchField !== 'all') params.search_field = filters.searchField
  if (filters.preset) params.preset = filters.preset
  if (filters.step) Object.assign(params, boardStepQuery(filters.step as BoardStep))
  params.limit = String(limit)
  params.offset = String(offset)
  return new URLSearchParams(params).toString()
}

export interface ServerSearchArgs {
  query: string
  filters: SearchFilters
  limit: number
  offset: number
  sort?: DeskSort | null
  signal?: AbortSignal
  /** Skip the server path (used after a busy answer for this search session). */
  skipServer?: boolean
}

/**
 * Run one desk search against the shared server. Returns null when the server
 * is not configured, refuses with 503, answers slowly, or errors, so the caller
 * can run its local DuckDB-WASM query unchanged.
 */
export async function searchServerFirst(args: ServerSearchArgs): Promise<CarrierSearchOutcome | null> {
  if (args.skipServer || !isEnabled()) return null
  serverFallbackReason.value = null
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null
  // The server told us it is at capacity: do not spend a timeout proving it.
  const known = serverLoad.value
  if (known && (!known.accepting || known.level === 'high')) {
    serverFallbackReason.value = 'Shared server is busy or unreachable — this search ran in your browser.'
    return null
  }
  if (Date.now() < cooledUntil) {
    serverFallbackReason.value = 'Shared server is busy or unreachable — this search ran in your browser.'
    return null
  }
    const identityTimeout = new AbortController()
    const identityTimer = setTimeout(() => identityTimeout.abort(), 4000)
    const identitySignals = [identityTimeout.signal]
    if (args.signal) identitySignals.push(args.signal)
    const identitySignal = typeof AbortSignal.any === 'function' ? AbortSignal.any(identitySignals) : identityTimeout.signal
    let selected: PublicationIdentity | null
    try {
        selected = await selectedPublicationIdentity(identitySignal)
    } catch (err) {
        if (args.signal?.aborted) throw err
        selected = null
    } finally {
        clearTimeout(identityTimer)
    }
    if (!selected) {
        if (args.signal?.aborted) return null
        serverFallbackReason.value = 'Shared server skipped: this page could not verify its selected dataset generation and receipt.'
        return null
    }
  const base = baseUrl()
  const url = `${base}/api/search?${deskQueryString(args.query, args.filters, args.limit, args.offset, args.sort)}`
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), SEARCH_TIMEOUT_MS)
  const signals: AbortSignal[] = [timeout.signal]
  if (args.signal) signals.push(args.signal)
  const merged = typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : timeout.signal
  try {
    const res = await fetchQueryServer(url, { signal: merged, cache: 'no-store' })
    if (res?.status === 503 || res?.status === 429 || !res) {
      cooledUntil = Date.now() + COOLDOWN_MS
      serverFallbackReason.value = 'Shared server is busy or unreachable — this search ran in your browser.'
      try {
        const body = await res?.json() as { load?: ServerLoad } | undefined
        if (body?.load) {
          serverLoad.value = body.load
          loadFetchedAt = Date.now()
        }
      } catch { /* body is advisory */ }
      return null
    }
    if (!res.ok) {
      serverFallbackReason.value = 'Shared server is busy or unreachable — this search ran in your browser.'
      return null
    }
    const body = await res.json() as {
      rows?: unknown[]
      total?: number
      error?: string
      publication?: unknown
    }
    if (body.error || !Array.isArray(body.rows) || typeof body.total !== 'number') {
        serverFallbackReason.value = 'Shared server returned an incomplete answer — this search ran in your browser.'
        return null
    }
    if (!samePublication(body.publication, selected)) {
      serverFallbackReason.value = 'Shared server dataset does not match this page’s generation — this search ran in your browser.'
      return null
    }
    return {
      rows: body.rows as any[],
      total: body.total,
      source: 'server',
      fallbackReason: null,
      load: serverLoad.value,
    }
  } catch (err) {
    if (args.signal?.aborted) throw err
    // Timed out or unreachable: cool down instead of retrying every search.
    if (timeout.signal.aborted) cooledUntil = Date.now() + COOLDOWN_MS
    serverFallbackReason.value = 'Shared server is busy or unreachable — this search ran in your browser.'
    return null
  } finally {
    clearTimeout(timer)
  }
}
