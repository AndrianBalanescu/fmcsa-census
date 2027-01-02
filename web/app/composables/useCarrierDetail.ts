/**
 * Server-side carrier detail for one USDOT: fleet and signal rows, the newest inspection page with its
 * full count, and the MCMIS citation lines for exactly those rows. The shared query server answers one
 * small request, so the browser does not download the full history or violation Parquets.
 *
 * Every answer is checked against the selected publication (generation.json plus the hashed
 * publication-manifest.json receipt) before use. Without NUXT_PUBLIC_SERVER_SEARCH_URL, or on any
 * mismatch, timeout, or malformed payload, this returns null and callers keep their local read path.
 */
import { useRuntimeConfig } from '#imports'
import { siteUrl } from './useSiteUrl'
import { getPublishedArtifactGeneration } from './usePublishedArtifact'

export interface CarrierDetailHistory {
  rows: Array<Record<string, unknown>>
  total: number
  /** Distinct two-letter report states on this DOT's history, newest file only. */
  states: string[]
}

export interface CarrierDetail {
  /** Null is a confirmed miss in the selected publication, not a failed request. */
  fleet: Record<string, unknown> | null
  signal: Record<string, unknown> | null
  history: CarrierDetailHistory
  /** Citation lines for the returned history rows only. */
  violations: Array<Record<string, unknown>> | null
  /** Roadside units attached to the returned first page. Null when the server could not supply them. */
  pageEquipment?: CarrierEquipment | null
  /** Section with the most citation rows on this carrier. Null is a confirmed miss, not a failed read. */
  citedSection?: { section: string; cites: number } | null
  sections: { fleet: boolean; signal: boolean; violations: boolean; citedSection?: boolean }
}

export interface CarrierEquipment {
  dot: number
  cutoff: number
  columns: string[]
  rows: unknown[][]
  decoded: Array<Record<string, unknown>>
}

interface PublicationIdentity {
  generation: string
  manifestSha256: string
  dataBaseUrl: string
}

const GENERATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const HEX64 = /^[0-9a-f]{64}$/
const PAGE_ROWS = 25
const MAX_CACHE_ENTRIES = 32
const IDENTITY_TIMEOUT_MS = 4000
const DETAIL_TIMEOUT_MS = 20000
const REQUIRED_RECEIPT_FILES = ['carriers_details.parquet', 'meta.json'] as const
const OPTIONAL_RECEIPT_FILES = [
  'carrier_fleet_summary.parquet',
  'carrier_signals.parquet',
  'inspections_history.parquet',
  'inspection_violations.parquet',
  'roadside_units.parquet',
  'vin_decode.parquet',
] as const

const detailCache = new Map<string, Promise<CarrierDetail | null>>()
const citationCache = new Map<string, Promise<Array<Record<string, unknown>> | null>>()
const equipmentCache = new Map<string, Promise<CarrierEquipment | null>>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isReceiptEntry(value: unknown): boolean {
  return isRecord(value) && typeof value.sha256 === 'string' && HEX64.test(value.sha256)
    && typeof value.bytes === 'number' && Number.isSafeInteger(value.bytes) && value.bytes >= 0
}

function isPrimitiveRow(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.values(value).every(
    entry => entry === null || ['number', 'string', 'boolean'].includes(typeof entry)
  )
}

function sameDot(row: Record<string, unknown>, dot: number): boolean {
  return row.dot === undefined || row.dot === dot
}

function validEquipment(body: unknown): body is CarrierEquipment {
  if (!isRecord(body) || !Number.isSafeInteger(body.cutoff) || !Array.isArray(body.columns)
    || !body.columns.every(column => typeof column === 'string') || !Array.isArray(body.rows)
    || !Array.isArray(body.decoded) || !body.decoded.every(isPrimitiveRow)) return false
  const columns = body.columns as string[]
  return columns.includes('vin') && columns.includes('vin2') && columns.includes('dot')
    && (body.rows as unknown[]).every(row => Array.isArray(row) && row.length === columns.length)
}

/** Read generation.json, then accept the receipt only when its exact bytes match the selector hash. */
async function currentPublication(signal: AbortSignal): Promise<PublicationIdentity | null> {
  const selectorRes = await fetch(siteUrl('data/generation.json'), { cache: 'no-store', signal })
  if (!selectorRes.ok) return null
  const selector: unknown = await selectorRes.json()
  if (!isRecord(selector)) return null
  const { generation, publication_manifest_sha256: manifestSha256, data_base_url: dataBaseUrl } = selector
  if (typeof generation !== 'string' || !GENERATION_ID.test(generation)
    || typeof manifestSha256 !== 'string' || !HEX64.test(manifestSha256)
    || typeof dataBaseUrl !== 'string' || !dataBaseUrl) return null

  let selectorUrl: URL
  try {
    selectorUrl = new URL(dataBaseUrl)
  } catch {
    return null
  }
  if (selectorUrl.protocol !== 'https:' || selectorUrl.username || selectorUrl.password
    || selectorUrl.search || selectorUrl.hash
    || selectorUrl.pathname.replace(/\/$/, '') !== `/generations/${generation}`) return null
  const pageBase = siteUrl('data/').replace(/\/?data\/$/, '').replace(/\/$/, '')
  if (dataBaseUrl.replace(/\/$/, '') !== pageBase) return null

  const receiptRes = await fetch(siteUrl('data/publication-manifest.json'), { cache: 'no-store', signal })
  if (!receiptRes.ok || (receiptRes.headers.get('content-type') || '').toLowerCase().includes('text/html')) return null
  const bytes = await receiptRes.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const receivedSha = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  if (receivedSha !== manifestSha256) return null

  const receipt: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)))
  if (!isRecord(receipt) || receipt.schema !== 'publication-files-v1' || !isRecord(receipt.files)) return null
  const files = receipt.files
  for (const name of REQUIRED_RECEIPT_FILES) if (!isReceiptEntry(files[name])) return null
  for (const name of OPTIONAL_RECEIPT_FILES) {
    if (files[name] !== undefined && !isReceiptEntry(files[name])) return null
  }
  return { generation, manifestSha256, dataBaseUrl: dataBaseUrl.replace(/\/$/, '') }
}

function answersSelectedPublication(body: Record<string, unknown>, selected: PublicationIdentity): boolean {
  const pub = body.publication
  return isRecord(pub) && pub.generation === selected.generation
    && pub.manifest_sha256 === selected.manifestSha256
    && typeof pub.data_base_url === 'string'
    && pub.data_base_url.replace(/\/$/, '') === selected.dataBaseUrl
}

function samePublication(left: PublicationIdentity, right: PublicationIdentity): boolean {
  return left.generation === right.generation && left.manifestSha256 === right.manifestSha256
    && left.dataBaseUrl === right.dataBaseUrl
}

/** Accept only the exact shape the server writes. Anything else is treated as unavailable. */
function validDetail(body: unknown, dot: number, selected: PublicationIdentity): body is CarrierDetail & { publication: unknown } {
  if (!isRecord(body) || body.error || body.dot !== dot || !answersSelectedPublication(body, selected)) return false
  const { fleet, signal, history, violations, sections, citedSection } = body
  if (fleet !== null && (!isPrimitiveRow(fleet) || !sameDot(fleet, dot))) return false
  if (signal !== null && (!isPrimitiveRow(signal) || !sameDot(signal, dot))) return false
  if (!isRecord(sections) || typeof sections.fleet !== 'boolean' || typeof sections.signal !== 'boolean'
    || typeof sections.violations !== 'boolean'
    || (sections.citedSection !== undefined && typeof sections.citedSection !== 'boolean')) return false
  if (citedSection != null && (!isRecord(citedSection) || typeof citedSection.section !== 'string'
    || !Number.isSafeInteger(citedSection.cites) || (citedSection.cites as number) < 0)) return false
  if ((!sections.fleet && fleet !== null) || (!sections.signal && signal !== null)) return false
  if (!isRecord(history) || !Number.isSafeInteger(history.total) || (history.total as number) < 0) return false
  const total = history.total as number
  if (!Array.isArray(history.rows) || history.rows.length !== Math.min(PAGE_ROWS, total)) return false
  if (!Array.isArray(history.states) || !history.states.every(state => typeof state === 'string'
    && /^[A-Z]{2}$/.test(state))) return false
  if (body.pageEquipment != null && !validEquipment(body.pageEquipment)) return false
  const covered = new Set<string>()
  for (const row of history.rows) {
    if (!isPrimitiveRow(row) || !sameDot(row, dot) || !Number.isSafeInteger(row.date)
      || !Number.isSafeInteger(row.lvl) || !('inspection_id' in row)) return false
    for (const field of ['viol', 'oos', 'd_oos', 'v_oos', 'dur_min', 'gcvw']) {
      if (row[field] != null && !Number.isSafeInteger(row[field])) return false
    }
    if (row.inspection_id != null) {
      if (!/^\d{1,12}$/.test(String(row.inspection_id))) return false
      covered.add(String(row.inspection_id))
    }
  }
  if (violations !== null && !Array.isArray(violations)) return false
  if (sections.violations && !Array.isArray(violations)) return false
  if (!sections.violations && violations !== null) return false
  for (const line of violations ?? []) {
    if (!isPrimitiveRow(line) || !sameDot(line, dot) || !('viol_code' in line) || !('violation_id' in line)
      || (line.ymd !== null && !Number.isSafeInteger(line.ymd)) || (line.oos != null && typeof line.oos !== 'boolean')
      || line.inspection_id == null || !covered.has(String(line.inspection_id))) return false
  }
  return true
}

async function selectedServer(): Promise<{ base: string; selected: PublicationIdentity; current: () => boolean } | null> {
  if (import.meta.server) return null
  const base = String((useRuntimeConfig().public as Record<string, unknown>).serverSearchUrl || '').trim().replace(/\/+$/, '')
  if (!base) return null
  const pageBase = siteUrl('data/')
  const version = getPublishedArtifactGeneration()
  const current = () => siteUrl('data/') === pageBase && getPublishedArtifactGeneration() === version
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), IDENTITY_TIMEOUT_MS)
  try {
    const selected = await currentPublication(controller.signal)
    return selected && current() ? { base, selected, current } : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** The server allows two concurrent requests per address (QUERY_MAX_PER_IP, default 2),
 *  and one card open fires four reads at once (detail, signals, pulse, run-lengths), so
 *  two got 429 and their callers fell back to the 30 MB shipper and 18 MB signal files.
 *  This gate keeps at most two in flight from this page and retries one 429 after 800 ms. */
const SERVER_CONCURRENCY = 2
let serverActive = 0
const serverWaiters: Array<() => void> = []

function takeServerSlot(): Promise<void> {
  if (serverActive < SERVER_CONCURRENCY) {
    serverActive += 1
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => { serverWaiters.push(resolve) })
}

function releaseServerSlot(): void {
  const next = serverWaiters.shift()
  if (next) next()
  else serverActive = Math.max(0, serverActive - 1)
}

/** Fetch through the two-slot gate, retrying one 429 the way the batches already do. */
export async function fetchQueryServer(url: string, init: RequestInit): Promise<Response | null> {
  await takeServerSlot()
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 800))
      const response = await fetch(url, init)
      if (response.status !== 429) return response
    }
    return null
  } finally {
    releaseServerSlot()
  }
}

async function verifiedRequest<T>(url: string, dot: number, isPayload: (body: Record<string, unknown>) => body is Record<string, unknown> & T): Promise<T | null> {
  const context = await selectedServer()
  if (!context) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
  try {
    const response = await fetchQueryServer(`${context.base}/api/carrier-detail?dot=${dot}${url}`, { cache: 'no-store', signal: controller.signal })
    if (!response?.ok) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || body.dot !== dot || !answersSelectedPublication(body, context.selected)
      || !isPayload(body)) return null
    const verifyController = new AbortController()
    const verifyTimer = setTimeout(() => verifyController.abort(), IDENTITY_TIMEOUT_MS)
    try {
      const latest = await currentPublication(verifyController.signal)
      return latest && samePublication(latest, context.selected) && context.current() ? body as T : null
    } finally { clearTimeout(verifyTimer) }
  } catch { return null } finally { clearTimeout(timer) }
}

/** Citation lookup for any page, bounded to its requested inspection IDs. */
export async function readCarrierCitationLines(dot: number, ids: string[]): Promise<Array<Record<string, unknown>> | null> {
  const clean = [...new Set(ids.map(String).filter(id => /^\d{1,12}$/.test(id)))].sort()
  if (!clean.length || clean.length > 200) return null
  const context = await selectedServer()
  if (!context) return null
  const key = `${context.selected.generation}|${context.selected.manifestSha256}|${dot}|${clean.join(',')}`
  let task = citationCache.get(key)
  if (!task) {
    task = verifiedRequest(`&inspection_ids=${encodeURIComponent(clean.join(','))}`, dot, (body): body is Record<string, unknown> & { violations: Array<Record<string, unknown>> } => {
      return Array.isArray(body.violations) && body.violations.every(row => isPrimitiveRow(row)
        && row.inspection_id != null && clean.includes(String(row.inspection_id))
        && typeof row.viol_code === 'string' && (row.oos == null || typeof row.oos === 'boolean'))
    }).then(body => body?.violations ?? null)
    citationCache.set(key, task)
    if (citationCache.size > MAX_CACHE_ENTRIES) citationCache.delete(citationCache.keys().next().value!)
  }
  return task
}

/** Equipment is only fetched after the visitor opens Equipment; never with the initial card. */
export async function readCarrierEquipment(dot: number): Promise<CarrierEquipment | null> {
  const context = await selectedServer()
  if (!context) return null
  const key = `${context.selected.generation}|${context.selected.manifestSha256}|${dot}`
  let task = equipmentCache.get(key)
  if (!task) {
    task = verifiedRequest('&equipment=1', dot, (body): body is Record<string, unknown> & CarrierEquipment => validEquipment(body))
      .then(body => body as CarrierEquipment | null)
    equipmentCache.set(key, task)
    if (equipmentCache.size > MAX_CACHE_ENTRIES) equipmentCache.delete(equipmentCache.keys().next().value!)
  }
  return task
}

export interface CarrierSignalBatch {
  /** Per-DOT harvest signal row. A missing key is a confirmed miss for that USDOT. */
  signals: Map<number, Record<string, unknown>>
  /** Per-DOT trailer counts from trailer_seen.parquet. A missing key is a confirmed miss. */
  trailers: Map<number, { trailers: number; shared: number }>
  /** False when that file is absent from the selected publication. */
  signalsPresent: boolean
  trailersPresent: boolean
  /** Rank of each USDOT's longest vehicle- and driver-clear run among carriers that have one.
   *  An explicit null is a USDOT the server answered with no run data. */
  runPlaces: Map<number, { vehicle: RunPlace | null; driver: RunPlace | null } | null> | null
  runPlacesPresent: boolean
}

export interface RunPlace {
  place: number
  carriers: number
}

const signalRowCache = new Map<string, Record<string, unknown> | null>()
const trailerRowCache = new Map<string, { trailers: number; shared: number } | null>()
const runPlaceRowCache = new Map<string, { vehicle: RunPlace | null; driver: RunPlace | null } | null>()
const signalWaiters = new Map<number, { promise: Promise<void>; settle: () => void }>()
let signalQueue: number[] = []
let signalFlush: Promise<void> | null = null
let signalContext: { base: string; selected: PublicationIdentity; current: () => boolean } | null = null
/** False after a request the server did not answer; callers keep their local read. */
let signalServerOk: boolean | null = null

/**
 * Per-DOT signal rows and trailer counts for a list of USDOTs in one server request.
 *
 * The list rows print gap cells, VIN counts and trailer counts from these harvest columns, so
 * without this every search pulled the whole national carrier_signals file. USDOTs queued in
 * the same tick share one request and repeats are answered from the cache. Null means the
 * server cannot answer: the caller keeps its local read instead of reading a miss as zero.
 */
export async function readCarrierSignalRows(dots: number[]): Promise<CarrierSignalBatch | null> {
  if (import.meta.server) return null
  const clean = [...new Set(dots.filter(dot => Number.isSafeInteger(dot) && dot > 0 && dot <= 0xffffffff))].sort((a, b) => a - b)
  if (!clean.length) return null
  const context = await selectedServer()
  if (!context) return null
  if (Date.now() < signalCooldownUntil) return null
  signalContext = context
  const prefix = `${context.selected.generation}|${context.selected.manifestSha256}`
  const uncached = clean.filter(dot => !signalRowCache.has(`${prefix}|${dot}`))
  if (uncached.length) await Promise.all(uncached.map(queueSignalDot))
  if (signalServerOk !== true) return null
  const signals = new Map<number, Record<string, unknown>>()
  const trailers = new Map<number, { trailers: number; shared: number }>()
  const runPlaces = new Map<number, { vehicle: RunPlace | null; driver: RunPlace | null } | null>()
  for (const dot of clean) {
    const row = signalRowCache.get(`${prefix}|${dot}`)
    if (row) signals.set(dot, row)
    const trailer = trailerRowCache.get(`${prefix}|${dot}`)
    if (trailer) trailers.set(dot, trailer)
    const place = runPlaceRowCache.get(`${prefix}|${dot}`)
    if (place !== undefined) runPlaces.set(dot, place)
  }
  return {
    signals, trailers, runPlaces,
    signalsPresent: signalSections?.signals ?? true,
    trailersPresent: signalSections?.trailers ?? true,
    runPlacesPresent: signalSections?.runPlaces ?? false,
  }
}

let signalSections: { signals: boolean; trailers: boolean; runPlaces?: boolean } | null = null
/** Epoch ms before which a failed server answer is not tried again, so one rejection
 *  does not turn every later caller into another request. */
let signalCooldownUntil = 0

function queueSignalDot(dot: number): Promise<void> {
  const known = signalWaiters.get(dot)
  if (known) return known.promise
  let settle!: () => void
  const promise = new Promise<void>((resolve) => { settle = resolve })
  signalWaiters.set(dot, { promise, settle })
  signalQueue.push(dot)
  if (!signalFlush) signalFlush = Promise.resolve().then(flushSignalQueue)
  return promise
}

async function flushSignalQueue(): Promise<void> {
  // The server takes at most 50 USDOTs per read, so a longer list goes in chunks.
  const dots = signalQueue.splice(0, 50)
  try {
    if (dots.length) await fetchSignalRows(dots)
  } finally {
    for (const dot of dots) {
      const waiter = signalWaiters.get(dot)
      signalWaiters.delete(dot)
      waiter?.settle()
    }
    signalFlush = null
    if (signalQueue.length) signalFlush = Promise.resolve().then(flushSignalQueue)
  }
}

async function fetchSignalRows(dots: number[]): Promise<void> {
  const context = signalContext
  if (!context) return
  // serverFetch already retried one 429; a remaining failure marks the answer
  // unavailable for a few seconds instead of repeating it.
  const outcome = await attemptSignalRows(context, dots)
  if (outcome === 'ok') {
    signalCooldownUntil = 0
    signalServerOk = true
    return
  }
  signalServerOk = false
  signalCooldownUntil = Date.now() + 5000
}

/** A rank is a count over the whole carrier pool; a missing one is not rank zero. */
function runPlaceOf(row: Record<string, unknown>, placeKey: string, carriersKey: string): RunPlace | null {
  const place = row[placeKey]
  const carriers = row[carriersKey]
  if (!Number.isSafeInteger(place) || !Number.isSafeInteger(carriers)) return null
  return { place: place as number, carriers: carriers as number }
}

type SignalFetchOutcome = 'ok' | 'unavailable'

async function attemptSignalRows(
  context: { base: string; selected: PublicationIdentity; current: () => boolean },
  dots: number[],
): Promise<SignalFetchOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
  try {
    const response = await fetchQueryServer(`${context.base}/api/carrier-signals?dots=${dots.join(',')}`, { cache: 'no-store', signal: controller.signal })
    if (!response?.ok) return 'unavailable'
    const body: unknown = await response.json()
    if (!isRecord(body) || body.error || !answersSelectedPublication(body, context.selected)
      || !isRecord(body.sections) || typeof body.sections.signals !== 'boolean'
      || typeof body.sections.trailers !== 'boolean'
      || (body.signals != null && !isRecord(body.signals))
      || (body.trailers != null && !isRecord(body.trailers))
      || (body.runPlaces != null && !isRecord(body.runPlaces))
      || (body.sections.runPlaces !== undefined && typeof body.sections.runPlaces !== 'boolean')) return 'unavailable'
    const latest = await currentPublication(controller.signal)
    if (!latest || !samePublication(latest, context.selected) || !context.current()) return 'unavailable'
    const prefix = `${context.selected.generation}|${context.selected.manifestSha256}`
    const signals = body.signals as Record<string, unknown> | null
    const trailers = body.trailers as Record<string, unknown> | null
    const runPlaces = body.runPlaces as Record<string, unknown> | null
    for (const dot of dots) {
      const key = `${prefix}|${dot}`
      const row = signals?.[String(dot)]
      signalRowCache.set(key, isRecord(row) ? row : null)
      const trailer = trailers?.[String(dot)]
      trailerRowCache.set(key, isRecord(trailer) ? { trailers: Number(trailer.trailers || 0), shared: Number(trailer.shared || 0) } : null)
      const place = runPlaces?.[String(dot)]
      runPlaceRowCache.set(key, isRecord(place) ? {
        vehicle: runPlaceOf(place, 'v_place', 'v_carriers'),
        driver: runPlaceOf(place, 'd_place', 'd_carriers'),
      } : null)
    }
    signalSections = { signals: body.sections.signals as boolean, trailers: body.sections.trailers as boolean, runPlaces: body.sections.runPlaces === true }
    return 'ok'
  } catch {
    return 'unavailable'
  } finally {
    clearTimeout(timer)
  }
}

async function requestDetail(base: string, dot: number, selected: PublicationIdentity): Promise<CarrierDetail | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
  try {
    const res = await fetchQueryServer(`${base}/api/carrier-detail?dot=${dot}`, { cache: 'no-store', signal: controller.signal })
    if (!res?.ok) return null
    const body: unknown = await res.json()
    return validDetail(body, dot, selected) ? body : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export interface PulseDay { date: number; inspections: number; oosEvents: number }

const pulseBatchCache = new Map<string, Promise<Map<number, PulseDay[]> | null>>()

/**
 * Daily pulse for several USDOTs in one server request. Callers that ask in the same tick share it,
 * so a list of rows costs one request instead of one per row. Null means use the local path.
 */
/** Epoch ms before which a rejected endpoint is not asked again. Per endpoint, so a
 *  rejected pulse does not silence run-lengths. */
const batchCooldown = new Map<string, number>()

/** One gate: a rejected batch cools that endpoint down for five seconds instead of
 *  turning every later caller into another request (and a national file read). */
async function withRateLimitRetry<T>(key: string, run: () => Promise<T | null>): Promise<T | null> {
  if (Date.now() < (batchCooldown.get(key) ?? 0)) return null
  const outcome = await run()
  if (outcome === null) { batchCooldown.set(key, Date.now() + 5000); return null }
  batchCooldown.delete(key)
  return outcome
}

export async function readCarrierPulseBatch(dots: number[]): Promise<Map<number, PulseDay[]> | null> {
  const clean = [...new Set(dots.filter(dot => Number.isSafeInteger(dot) && dot > 0 && dot <= 0xffffffff))].sort((a, b) => a - b)
  if (!clean.length) return null
  const context = await selectedServer()
  if (!context) return null
  const out = new Map<number, PulseDay[]>()
  // The server takes at most 50 DOTs per read and holds two concurrent slots per address,
  // so chunks go one after another rather than in parallel.
  for (let start = 0; start < clean.length; start += 50) {
    const chunk = clean.slice(start, start + 50)
    const key = `${context.selected.generation}|${context.selected.manifestSha256}|${chunk.join(',')}`
    let task = pulseBatchCache.get(key)
    if (!task) {
      task = withRateLimitRetry('pulse', () => verifiedBatch(chunk, context)).then(body => {
        if (!body) return null
        const found = new Map<number, PulseDay[]>()
        for (const dot of chunk) {
          const rows = body.get(String(dot))
          if (!Array.isArray(rows)) return null
          found.set(dot, rows.map(row => ({ date: Number(row.date), inspections: Number(row.inspections), oosEvents: Number(row.oosEvents) })))
        }
        return found
      })
      pulseBatchCache.set(key, task)
      if (pulseBatchCache.size > MAX_CACHE_ENTRIES) pulseBatchCache.delete(pulseBatchCache.keys().next().value!)
    }
    const found = await task
    if (!found) {
      if (pulseBatchCache.get(key) === task) pulseBatchCache.delete(key)
      return null
    }
    for (const [dot, days] of found) out.set(dot, days)
  }
  return out
}

async function verifiedBatch(dots: number[], context: { base: string; selected: PublicationIdentity; current: () => boolean }): Promise<Map<string, Array<Record<string, unknown>>> | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
  try {
    const response = await fetchQueryServer(`${context.base}/api/pulse?dots=${dots.join(',')}`, { cache: 'no-store', signal: controller.signal })
    if (!response?.ok) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || body.error || !answersSelectedPublication(body, context.selected)) return null
    if (!isRecord(body.pulse)) return null
    const byDot = body.pulse
    for (const dot of dots) {
      const rows = byDot[String(dot)]
      if (!Array.isArray(rows) || !rows.every(row => isPrimitiveRow(row) && Number.isSafeInteger(row.date)
        && Number.isSafeInteger(row.inspections) && Number.isSafeInteger(row.oosEvents))) return null
    }
    const latest = await currentPublication(controller.signal)
    if (!latest || !samePublication(latest, context.selected) || !context.current()) return null
    return new Map(dots.map(dot => [String(dot), byDot[String(dot)] as Array<Record<string, unknown>>]))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

const runLengthCache = new Map<string, Promise<Map<number, Record<string, unknown>> | null>>()

const RUN_LENGTH_INT_FIELDS = [
  'clean', 'clean_start', 'clean_end', 'violations', 'viol_start', 'viol_end',
  'vclear', 'vclear_start', 'vclear_end', 'voos', 'voos_start', 'voos_end',
  'dclear', 'dclear_start', 'dclear_end', 'doos', 'doos_start', 'doos_end',
  'vclear_now', 'dclear_now',
] as const

function isRunLengthRow(value: unknown): value is Record<string, unknown> {
  if (!isPrimitiveRow(value)) return false
  return RUN_LENGTH_INT_FIELDS.every(field => {
    const entry = value[field]
    return entry == null || Number.isSafeInteger(entry)
  })
}

/**
 * Longest inspection runs for several USDOTs in one server request, so a list of rows no longer reads
 * the national pulse Parquet. Same SQL as the local reader. Null keeps the local read path.
 */
export async function readCarrierRunLengthsBatch(dots: number[]): Promise<Map<number, Record<string, unknown>> | null> {
  const clean = [...new Set(dots.filter(dot => Number.isSafeInteger(dot) && dot > 0 && dot <= 0xffffffff))].sort((a, b) => a - b)
  if (!clean.length) return null
  const context = await selectedServer()
  if (!context) return null
  const out = new Map<number, Record<string, unknown>>()
  for (let start = 0; start < clean.length; start += 50) {
    const chunk = clean.slice(start, start + 50)
    const key = `${context.selected.generation}|${context.selected.manifestSha256}|${chunk.join(',')}`
    let task = runLengthCache.get(key)
    if (!task) {
      task = withRateLimitRetry('run-lengths', () => verifiedRunLengths(chunk, context)).then(body => {
        if (!body) return null
        const found = new Map<number, Record<string, unknown>>()
        for (const dot of chunk) {
          const row = body.get(String(dot))
          if (!isRunLengthRow(row)) return null
          found.set(dot, row)
        }
        return found
      })
      runLengthCache.set(key, task)
      if (runLengthCache.size > MAX_CACHE_ENTRIES) runLengthCache.delete(runLengthCache.keys().next().value!)
    }
    const found = await task
    if (!found) {
      if (runLengthCache.get(key) === task) runLengthCache.delete(key)
      return null
    }
    for (const [dot, row] of found) out.set(dot, row)
  }
  return out
}

async function verifiedRunLengths(dots: number[], context: { base: string; selected: PublicationIdentity; current: () => boolean }): Promise<Map<string, Record<string, unknown>> | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
  try {
    const response = await fetchQueryServer(`${context.base}/api/run-lengths?dots=${dots.join(',')}`, { cache: 'no-store', signal: controller.signal })
    if (!response?.ok) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || body.error || !answersSelectedPublication(body, context.selected)) return null
    if (!isRecord(body.runLengths)) return null
    const rows = body.runLengths
    for (const dot of dots) {
      const row = rows[String(dot)]
      if (!isRecord(row) || !isRunLengthRow(row)) return null
    }
    const latest = await currentPublication(controller.signal)
    if (!latest || !samePublication(latest, context.selected) || !context.current()) return null
    return new Map(dots.map(dot => [String(dot), rows[String(dot)] as Record<string, unknown>]))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Verified detail for one USDOT on the selected publication, or null when the server is not configured
 * or any check fails. Concurrent calls share one request. The cache key carries the generation and
 * receipt hash, so a publication change cannot reuse an earlier answer.
 */
export async function readCarrierDetail(dotNumber: number): Promise<CarrierDetail | null> {
  if (import.meta.server) return null
  const base = String((useRuntimeConfig().public as Record<string, unknown>).serverSearchUrl || '').trim().replace(/\/+$/, '')
  const dot = dotNumber
  if (!base || !Number.isSafeInteger(dot) || dot <= 0 || dot > 0xffffffff) return null

  const pageBase = siteUrl('data/')
  const version = getPublishedArtifactGeneration()
  const current = () => siteUrl('data/') === pageBase && getPublishedArtifactGeneration() === version
  const identityTimer = new AbortController()
  const timeout = setTimeout(() => identityTimer.abort(), IDENTITY_TIMEOUT_MS)
  let selected: PublicationIdentity | null
  try {
    selected = await currentPublication(identityTimer.signal)
  } catch {
    selected = null
  } finally {
    clearTimeout(timeout)
  }
  if (!selected || !current()) return null

  const key = `${base}|${selected.dataBaseUrl}|${selected.generation}|${selected.manifestSha256}|${dot}`
  let task = detailCache.get(key)
  if (!task) {
    task = requestDetail(base, dot, selected).then(async detail => {
      if (!detail) return null
      const verifyController = new AbortController()
      const verifyTimer = setTimeout(() => verifyController.abort(), IDENTITY_TIMEOUT_MS)
      try {
        const latest = await currentPublication(verifyController.signal)
        return latest && samePublication(latest, selected!) ? detail : null
      } catch {
        return null
      } finally {
        clearTimeout(verifyTimer)
      }
    })
    detailCache.set(key, task)
    if (detailCache.size > MAX_CACHE_ENTRIES) detailCache.delete(detailCache.keys().next().value!)
  }
  const detail = await task
  if (!detail && detailCache.get(key) === task) detailCache.delete(key)
  return current() ? detail : null
}

export interface CarrierChangePage {
  /** Filing-ledger rows for this USDOT, newest first. Null when the file is absent. */
  rows: Array<Record<string, unknown>> | null
  /** False when the selected publication carries no ledger file. */
  changesPresent: boolean
}

const changePageCache = new Map<string, Promise<CarrierChangePage | null>>()

/**
 * Filing-ledger rows for one USDOT from the shared query server.
 *
 * The record's "Filing changes" block used to read the whole national ledger and then
 * the whole national profile file (about 9 MB and 202 MB) to print a name beside each
 * change; this answers both from one small response. Null means the server cannot
 * answer, so the caller keeps its local read; an empty list with `changesPresent` is a
 * confirmed miss for this USDOT.
 */
export async function readCarrierChanges(dotNumber: number, limit: number): Promise<CarrierChangePage | null> {
  if (import.meta.server) return null
  const dot = dotNumber
  if (!Number.isSafeInteger(dot) || dot <= 0 || dot > 0xffffffff) return null
  const rows = Math.max(1, Math.min(500, Math.floor(limit) || 500))
  const context = await selectedServer()
  if (!context) return null
  const key = `${context.selected.generation}|${context.selected.manifestSha256}|${dot}|${rows}`
  let task = changePageCache.get(key)
  if (!task) {
    task = verifiedRequest(`&changes=1&limit=${rows}`, dot, (body): body is Record<string, unknown> & { rows: Array<Record<string, unknown>> | null; sections: { changes: boolean } } => {
      if (!isRecord(body.sections) || typeof body.sections.changes !== 'boolean') return false
      if (!body.sections.changes) return body.rows === null
      if (!Array.isArray(body.rows) || body.rows.length > rows) return false
      return body.rows.every(row => isPrimitiveRow(row) && row.dot === dot
        && typeof row.change_id === 'string' && typeof row.category === 'string'
        && typeof row.change_type === 'string' && typeof row.title === 'string'
        && typeof row.description === 'string' && typeof row.source_dataset === 'string'
        && typeof row.carrier_name === 'string'
        && (row.st === null || typeof row.st === 'string')
        && (row.old_value === null || typeof row.old_value === 'string')
        && (row.new_value === null || typeof row.new_value === 'string')
        && ['source_updated_at', 'event_date', 'first_observed_at'].every(field =>
          row[field] === null || (Number.isSafeInteger(row[field]) && (row[field] as number) >= 0)))
    }).then(body => body
      ? { rows: body.rows as Array<Record<string, unknown>> | null, changesPresent: body.sections.changes }
      : null)
    changePageCache.set(key, task)
    if (changePageCache.size > MAX_CACHE_ENTRIES) changePageCache.delete(changePageCache.keys().next().value!)
  }
  return task
}

export interface CarrierShipperPage {
  /** Shipper rows recorded on this USDOT's inspections, ranked as the browser read ranks them. */
  rows: Array<{ dot: number; shipper: string; loads: number; last_date: number }> | null
  /** False when the selected publication carries no shipper file. */
  shippersPresent: boolean
}

const shipperPageCache = new Map<string, Promise<CarrierShipperPage | null>>()

/**
 * Shipper rows for one USDOT from the shared query server.
 *
 * The opened card asked for these by reading the whole 30 MB national shipper file.
 * The server answers the same rows by USDOT; the caller still canonicalizes and
 * re-ranks them exactly as its local read does, so the labels and counts are
 * unchanged. Null means the server cannot answer and the caller keeps its local read.
 */
export async function readCarrierShippers(dotNumber: number, limit: number): Promise<CarrierShipperPage | null> {
  if (import.meta.server) return null
  const dot = dotNumber
  if (!Number.isSafeInteger(dot) || dot <= 0 || dot > 0xffffffff) return null
  const rows = Math.max(1, Math.min(400, Math.floor(limit) || 40))
  const context = await selectedServer()
  if (!context) return null
  const key = `${context.selected.generation}|${context.selected.manifestSha256}|${dot}|${rows}`
  let task = shipperPageCache.get(key)
  if (!task) {
    task = verifiedRequest(`&shippers=1&limit=${rows}`, dot, (body): body is Record<string, unknown> & { rows: Array<Record<string, unknown>> | null; sections: { shippers: boolean } } => {
      if (!isRecord(body.sections) || typeof body.sections.shippers !== 'boolean') return false
      if (!body.sections.shippers) return body.rows === null
      if (!Array.isArray(body.rows) || body.rows.length > rows) return false
      return body.rows.every(row => isPrimitiveRow(row) && row.dot === dot
        && typeof row.shipper === 'string'
        && Number.isSafeInteger(row.loads) && (row.loads as number) >= 0
        && Number.isSafeInteger(row.last_date) && (row.last_date as number) >= 0)
    }).then(body => body
      ? {
          rows: (body.rows as Array<Record<string, unknown>> | null)?.map(row => ({
            dot: Number(row.dot),
            shipper: String(row.shipper ?? ''),
            loads: Number(row.loads ?? 0),
            last_date: Number(row.last_date ?? 0),
          })) ?? null,
          shippersPresent: body.sections.shippers,
        }
      : null)
    shipperPageCache.set(key, task)
    if (shipperPageCache.size > MAX_CACHE_ENTRIES) shipperPageCache.delete(shipperPageCache.keys().next().value!)
  }
  return task
}

const nameCache = new Map<string, Promise<Map<number, string> | null>>()

/**
 * Legal names for a list of USDOTs from the shared query server.
 *
 * The opened card read the whole 202 MB profile file just to name the other carriers
 * that recorded the same VIN. Null means the server cannot answer, so the caller keeps
 * its local read; an empty map from an answered request is a confirmed miss.
 */
export async function readCarrierNames(dots: number[]): Promise<Map<number, string> | null> {
  if (import.meta.server) return null
  const clean = [...new Set(dots.filter(dot => Number.isSafeInteger(dot) && dot > 0 && dot <= 0xffffffff))].sort((a, b) => a - b)
  if (!clean.length || clean.length > 50) return null
  const context = await selectedServer()
  if (!context) return null
  const key = `${context.selected.generation}|${context.selected.manifestSha256}|${clean.join(',')}`
  let task = nameCache.get(key)
  if (!task) {
    task = (async () => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), DETAIL_TIMEOUT_MS)
      try {
        const response = await fetchQueryServer(`${context.base}/api/carrier-names?dots=${clean.join(',')}`, { cache: 'no-store', signal: controller.signal })
        if (!response?.ok) return null
        const body: unknown = await response.json()
        if (!isRecord(body) || body.error || !answersSelectedPublication(body, context.selected)) return null
        if (!isRecord(body.sections) || typeof body.sections.names !== 'boolean') return null
        if (!body.sections.names) return null
        if (!isRecord(body.names)) return null
        const names = new Map<number, string>()
        for (const dot of clean) {
          const value = body.names[String(dot)]
          if (typeof value !== 'string' || !value.trim()) continue
          names.set(dot, value.trim())
        }
        const latest = await currentPublication(controller.signal)
        if (!latest || !samePublication(latest, context.selected) || !context.current()) return null
        return names
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    })()
    nameCache.set(key, task)
    if (nameCache.size > MAX_CACHE_ENTRIES) nameCache.delete(nameCache.keys().next().value!)
  }
  return task
}
