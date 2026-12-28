import type * as DuckDB from '@duckdb/duckdb-wasm'
import { siteUrl } from './useSiteUrl'
import { onPublishedArtifactGenerationChange, readDatasetMeta, readPublishedJson } from './usePublishedArtifact'
import {
  missingPredicateColumns,
  predicateCacheKey,
  predicateUsesSafety,
  predicateUsesVehicles,
  type CarrierPredicate,
  type SortKey
} from './useCarrierFilters'
import { probeRemoteParquet, remoteParquetAvailable, resolveDataSource, withDatasetCacheFallback } from './useDatasetCache'
import { FILE_POINTS_FLOOR, HEAVY_COUNT_LEADERS, HOLY_COW_POINTS } from './useFilePoints'
import { assertPredicateColumns, censusClauses, safetyClauses, sqlLiteral, stateClause, vehicleClauses } from './carrierSql'
import { isSnapshotPreset, snapshotPresetNeeds, snapshotPresetSql, type SnapshotPresetId } from './useSnapshotPresets'
import { boardStepCacheKey, type BoardStep } from './useBoardStep'
import { ddMonYyToDateSql, ddMonYyToYmd } from './federalDates'
import {
  CENSUS_COMPANY_CHANGE_TYPES,
  CENSUS_COMPANY_FIELDS,
  CENSUS_COMPANY_KEYS,
  censusCompanyNumber,
  censusCompanyText,
  type CensusCompanyValues
} from './useCensusCompanyFields'

let db: DuckDB.AsyncDuckDB | null = null
let conn: SerializedDuckDBConnection | null = null
let initialization: Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }> | null = null

export type DuckQueryPriority = 'foreground' | 'background'
type DuckQueryTable = Awaited<ReturnType<DuckDB.AsyncDuckDBConnection['query']>>
export interface DuckQueryOptions {
  priority?: DuckQueryPriority
  signal?: AbortSignal
}
export interface SerializedDuckDBConnection extends DuckDB.AsyncDuckDBConnection {
  queryBackground(sql: string, signal?: AbortSignal): Promise<DuckQueryTable>
  queryWithSignal(sql: string, signal?: AbortSignal): Promise<DuckQueryTable>
}
interface QueueMeasurement { priority: DuckQueryPriority; queuedMs: number; queryMs: number; sql: string }
export interface DuckQueryReceipt { priority: DuckQueryPriority; queuedMs: number; queryMs: number; source: string; operation: string }
const queryMeasurements: QueueMeasurement[] = []
let queriesQueued = 0
let queriesRunning = 0
export function duckQueryQueueStats(): { queued: number; running: number; recent: DuckQueryReceipt[] } {
  return {
    queued: queriesQueued,
    running: queriesRunning,
    recent: queryMeasurements.map(({ priority, queuedMs, queryMs, sql }) => {
      const source = /FROM\s+(?:read_parquet\()?'(?:https?:\/\/[^']*\/|omc_cache_[^']*_)?([^'/]+\.parquet)'/i.exec(sql)?.[1]
        || (/\bDESCRIBE\b/i.test(sql) ? 'schema' : 'query')
      const operation = /count\(\*\)\s+OVER\s*\(\)/i.test(sql) ? 'search+count'
        : /\bDESCRIBE\b/i.test(sql) ? 'describe'
        : /^\s*SELECT\b/i.test(sql) ? 'select' : 'other'
      return { priority, queuedMs, queryMs, source, operation }
    })
  }
}

/** Execute a serialized query on the shared DuckDB-WASM connection with optional lane priority and AbortSignal. */
export async function queryDuckDB(sql: string, options: DuckQueryOptions = {}): Promise<DuckQueryTable> {
  const { conn } = await getDuckDB()
  if (options.priority === 'background') {
    return conn.queryBackground(sql, options.signal)
  }
  return conn.queryWithSignal(sql, options.signal)
}

export async function getDuckDB(): Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }> {
  if (import.meta.server) throw new Error('Carrier database is available only in the browser')
  if (db && conn) return { db, conn: conn as SerializedDuckDBConnection }
  // Search, feed rows and summaries can arrive together on a cold page.
  // Publish only a fully connected engine, and share the in-flight initialization.
  if (initialization) return initialization as Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }>
  initialization = (async () => {
    const duckdb = await import('@duckdb/duckdb-wasm')
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles())
    const workerUrl = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker!}");`], { type: 'text/javascript' })
    )
    let worker: Worker | null = null
    let engine: DuckDB.AsyncDuckDB | null = null
    try {
      worker = new Worker(workerUrl)
      engine = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), worker)
      await engine.instantiate(bundle.mainModule, bundle.pthreadWorker)
      // Browsers get 200 for a ranged HEAD from the data host. With the default
      // HEAD-trusting probe DuckDB then downloads each Parquet whole; probing with
      // a one-byte GET keeps it on range reads.
      await engine.open({ filesystem: { reliableHeadRequests: false, allowFullHTTPReads: true } })
      const connection = await engine.connect()
      // duckdb-wasm connections do not tolerate concurrent query() calls: worker
      // tokens interleave and losing queries fail or silently return nothing
      // (observed 2026-11-25: an eager dashboard loaded 5 queries at once and the
      // inspection docket rendered "no events" for a carrier with 17,886 federal
      // rows). Serialize every query on this shared connection through one
      // promise chain; callers keep using conn.query(sql) unchanged.
      // Only one query enters duckdb-wasm at a time. User-visible foreground
      // queries drain first without mid-burst interruption; background queries
      // run when the foreground queue is idle, or once the oldest queued
      // background query exceeds BACKGROUND_STARVATION_MS so it cannot starve.
      const rawQuery = connection.query.bind(connection)
      type Task = {
        sql: string
        resolve: (value: DuckQueryTable) => void
        reject: (reason: unknown) => void
        enqueuedAt: number
        priority: DuckQueryPriority
        signal?: AbortSignal
      }
      const foreground: Task[] = []
      const background: Task[] = []
      let drainRunning = false
      const BACKGROUND_STARVATION_MS = 4000

      const drain = async () => {
        if (drainRunning) return
        drainRunning = true
        try {
          while (foreground.length || background.length) {
            let task: Task | undefined
            const oldestBgWaitMs = background.length ? performance.now() - background[0]!.enqueuedAt : 0
            if (foreground.length && (!background.length || oldestBgWaitMs < BACKGROUND_STARVATION_MS)) {
              task = foreground.shift()
            } else if (background.length) {
              task = background.shift()
            }
            if (!task) continue
            queriesQueued = foreground.length + background.length

            if (task.signal?.aborted) {
              task.reject(new DOMException('Query aborted before execution', 'AbortError'))
              continue
            }

            const queuedMs = performance.now() - task.enqueuedAt
            const started = performance.now()
            queriesRunning = 1
            try {
              const result = await rawQuery(task.sql) as DuckQueryTable
              task.resolve(result)
            } catch (error) {
              task.reject(error)
            } finally {
              queriesRunning = 0
              queryMeasurements.push({ priority: task.priority, queuedMs, queryMs: performance.now() - started, sql: task.sql })
              if (queryMeasurements.length > 200) queryMeasurements.shift()
            }
          }
        } finally {
          drainRunning = false
          queriesQueued = foreground.length + background.length
          if (foreground.length || background.length) void drain()
        }
      }

      const enqueue = (sql: string, priority: DuckQueryPriority, signal?: AbortSignal): Promise<DuckQueryTable> =>
        new Promise<DuckQueryTable>((resolve, reject) => {
          if (signal?.aborted) {
            reject(new DOMException('Query aborted before execution', 'AbortError'))
            return
          }
          queriesQueued++
          const bucket = priority === 'background' ? background : foreground
          bucket.push({ sql, resolve, reject, enqueuedAt: performance.now(), priority, signal })
          void drain()
        })

      const serialized = Object.assign(connection, {
        query: (sql: string) => enqueue(sql, 'foreground'),
        queryWithSignal: (sql: string, signal?: AbortSignal) => enqueue(sql, 'foreground', signal),
        queryBackground: (sql: string, signal?: AbortSignal) => enqueue(sql, 'background', signal)
      }) as SerializedDuckDBConnection

      db = engine
      conn = serialized
      return { db: engine, conn: serialized }
    } catch (error) {
      if (engine) {
        try { await engine.terminate() } catch (cleanupError) {
          console.warn('DuckDB initialization cleanup failed:', cleanupError)
        }
      }
      worker?.terminate()
      throw error
    } finally {
      URL.revokeObjectURL(workerUrl)
    }
  })() as Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }>
  try {
    return await initialization
  } finally {
    initialization = null
  }
}

// ---------------------------------------------------------------------------
// Harvest-computed desk signals
//
// Everything in snapshot_stats.json and carrier_signals.parquet depends only on
// the snapshot, never on what a visitor searches or sorts. The harvest computes
// it once (ingest/build_desk_signals.py); the browser reads it instead of
// rescanning inspections_history, roadside_units and vin_plate_index per page.
// Each reader keeps its SQL path as a fallback for a snapshot that predates the
// artifact, so an older generation still renders instead of going blank.
// ---------------------------------------------------------------------------

export interface SnapshotStats {
  schema_version: number
  generated_at: string
  sources: { roadside: boolean; vin: boolean; history: boolean }
  pool: SnapshotOosMarket
  heavy: HeavyCountGreens
  file_points: {
    carriers: number
    top: Array<{ dot: number; points: number; place: number; tied?: number }>
    board: StreakBoardRow[]
  }
  runs: {
    order: string[]
    boards: Record<string, StreakBoardRow[]>
    carriers: Record<string, number>
  }
  vin: { minDate: string | null; maxDate: string | null }
  census?: CensusPulse | null
  vehicles?: unknown
  gaps?: CategoryGapBoard[] | null
  shippers?: TopShipperLeaderboardItem[] | null
  fleet_steps?: { trucks: FleetStepLeader[]; cdl: FleetStepLeader[]; fleetEvents: number } | null
  level_months?: Array<{ month: number; lvl: string; n: number }> | null
}

/** National census coverage for /stats. Counts are profile rows on this snapshot. */
export interface CensusPulse {
  profile: number
  status_a: number
  status_p: number
  insp_any: number
  insp_none: number
  vehicle_0: number
  vehicle_1_4: number
  vehicle_5: number
  driver_5: number
  vehicle_0_insp: number
  driver_only: number
  insp_neither: number
  vehicle_only: number
  power_units_1: number
  power_units_0: number
  interstate: number
  interstate_insp: number
  interstate_100: number
  interstate_100_insp: number
  intrastate_c: number
  intrastate_c_none: number
  carship_b: number
  carship_b_none: number
  carship_c: number
  carship_b_letter: number
  carship_c_and_b: number
  carship_b_only: number
  carship_c_pu_insp: number
  carship_b_pu: number
  carship_b_insp: number
  carship_b_pu_insp: number
  carship_b_truck_insp: number
  carship_b_only_pu_insp: number
  unrated: number
  crash_any: number
  crash_no_insp: number
  vehicle_5_safety: number
  safety_outside_profile: number
  history_profile: number | null
  history_no_24: number | null
  no_history_no_24: number | null
  history_min: string | null
  history_max: string | null
  gap_level_3_dots: number | null
  gap_level_3_rows: number | null
  neither_level_4_dots: number | null
  neither_level_9_dots: number | null
  vehicle_only_level_5_dots: number | null
}

let snapshotStatsTask: Promise<SnapshotStats | null> | null = null
onPublishedArtifactGenerationChange(() => {
  snapshotStatsTask = null
})

/** The harvest's snapshot scalars. Null when this generation does not carry the file. */
export function loadSnapshotStats(): Promise<SnapshotStats | null> {
  if (!snapshotStatsTask) {
    snapshotStatsTask = readPublishedJson<SnapshotStats>('snapshot_stats.json', {
      cacheMode: 'revalidate',
      validate: (value): value is SnapshotStats => {
        const body = value as SnapshotStats | null
        return Boolean(body && typeof body === 'object' && body.schema_version === 1 && body.pool && body.file_points)
      }
    }).then((result) => {
      if (result.status === 'ok' || result.status === 'empty') return result.data
      if (result.status === 'error') {
        console.warn('snapshot_stats.json read failed; falling back to raw DuckDB SQL:', result.message)
      }
      // Absent or failed reads do not poison the session cache; next caller retries.
      snapshotStatsTask = null
      return null
    })
  }
  return snapshotStatsTask
}

const CENSUS_PULSE_KEYS: Array<keyof CensusPulse> = [
  'profile', 'status_a', 'status_p', 'insp_any', 'insp_none',
  'vehicle_0', 'vehicle_1_4', 'vehicle_5', 'driver_5',
  'vehicle_0_insp', 'driver_only', 'insp_neither', 'vehicle_only',
  'power_units_1', 'power_units_0',
  'interstate', 'interstate_insp', 'interstate_100', 'interstate_100_insp',
  'intrastate_c', 'intrastate_c_none', 'carship_b', 'carship_b_none',
  'carship_c', 'carship_b_letter', 'carship_c_and_b', 'carship_b_only',
  'carship_c_pu_insp', 'carship_b_pu', 'carship_b_insp', 'carship_b_pu_insp',
  'carship_b_truck_insp', 'carship_b_only_pu_insp',
  'unrated', 'crash_any', 'crash_no_insp',
  'vehicle_5_safety', 'safety_outside_profile'
]

function asCensusPulse(value: unknown): CensusPulse | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  for (const key of CENSUS_PULSE_KEYS) {
    if (typeof row[key] !== 'number' || !Number.isFinite(row[key])) return null
  }
  const optionalCount = (key: 'history_profile' | 'history_no_24' | 'no_history_no_24' | 'gap_level_3_dots' | 'gap_level_3_rows' | 'neither_level_4_dots' | 'neither_level_9_dots' | 'vehicle_only_level_5_dots') => {
    const n = row[key]
    if (n == null) return null
    return typeof n === 'number' && Number.isFinite(n) ? n : null
  }
  const optionalText = (key: 'history_min' | 'history_max') => {
    const text = row[key]
    return typeof text === 'string' && text.trim() ? text : null
  }
  return {
    profile: Number(row.profile),
    status_a: Number(row.status_a),
    status_p: Number(row.status_p),
    insp_any: Number(row.insp_any),
    insp_none: Number(row.insp_none),
    vehicle_0: Number(row.vehicle_0),
    vehicle_1_4: Number(row.vehicle_1_4),
    vehicle_5: Number(row.vehicle_5),
    driver_5: Number(row.driver_5),
    vehicle_0_insp: Number(row.vehicle_0_insp),
    driver_only: Number(row.driver_only),
    insp_neither: Number(row.insp_neither),
    vehicle_only: Number(row.vehicle_only),
    power_units_1: Number(row.power_units_1),
    power_units_0: Number(row.power_units_0),
    interstate: Number(row.interstate),
    interstate_insp: Number(row.interstate_insp),
    interstate_100: Number(row.interstate_100),
    interstate_100_insp: Number(row.interstate_100_insp),
    intrastate_c: Number(row.intrastate_c),
    intrastate_c_none: Number(row.intrastate_c_none),
    carship_b: Number(row.carship_b),
    carship_b_none: Number(row.carship_b_none),
    carship_c: Number(row.carship_c),
    carship_b_letter: Number(row.carship_b_letter),
    carship_c_and_b: Number(row.carship_c_and_b),
    carship_b_only: Number(row.carship_b_only),
    carship_c_pu_insp: Number(row.carship_c_pu_insp),
    carship_b_pu: Number(row.carship_b_pu),
    carship_b_insp: Number(row.carship_b_insp),
    carship_b_pu_insp: Number(row.carship_b_pu_insp),
    carship_b_truck_insp: Number(row.carship_b_truck_insp),
    carship_b_only_pu_insp: Number(row.carship_b_only_pu_insp),
    unrated: Number(row.unrated),
    crash_any: Number(row.crash_any),
    crash_no_insp: Number(row.crash_no_insp),
    vehicle_5_safety: Number(row.vehicle_5_safety),
    safety_outside_profile: Number(row.safety_outside_profile),
    history_profile: optionalCount('history_profile'),
    history_no_24: optionalCount('history_no_24'),
    no_history_no_24: optionalCount('no_history_no_24'),
    history_min: optionalText('history_min'),
    history_max: optionalText('history_max'),
    gap_level_3_dots: optionalCount('gap_level_3_dots'),
    gap_level_3_rows: optionalCount('gap_level_3_rows'),
    neither_level_4_dots: optionalCount('neither_level_4_dots'),
    neither_level_9_dots: optionalCount('neither_level_9_dots'),
    vehicle_only_level_5_dots: optionalCount('vehicle_only_level_5_dots')
  }
}

function censusPulseFromRow(row: Record<string, unknown> | undefined): CensusPulse | null {
  if (!row) return null
  const n = (key: string) => {
    const value = row[key]
    if (value == null) return 0
    const num = Number(value)
    return Number.isFinite(num) ? num : 0
  }
  const opt = (key: string) => {
    const value = row[key]
    if (value == null) return null
    const num = Number(value)
    return Number.isFinite(num) ? num : null
  }
  const text = (key: string) => {
    const value = row[key]
    return value == null || value === '' ? null : String(value)
  }
  return asCensusPulse({
    profile: n('profile'),
    status_a: n('status_a'),
    status_p: n('status_p'),
    insp_any: n('insp_any'),
    insp_none: n('insp_none'),
    vehicle_0: n('vehicle_0'),
    vehicle_1_4: n('vehicle_1_4'),
    vehicle_5: n('vehicle_5'),
    driver_5: n('driver_5'),
    vehicle_0_insp: n('vehicle_0_insp'),
    driver_only: n('driver_only'),
    insp_neither: n('insp_neither'),
    vehicle_only: n('vehicle_only'),
    power_units_1: n('power_units_1'),
    power_units_0: n('power_units_0'),
    interstate: n('interstate'),
    interstate_insp: n('interstate_insp'),
    interstate_100: n('interstate_100'),
    interstate_100_insp: n('interstate_100_insp'),
    intrastate_c: n('intrastate_c'),
    intrastate_c_none: n('intrastate_c_none'),
    carship_b: n('carship_b'),
    carship_b_none: n('carship_b_none'),
    carship_c: n('carship_c'),
    carship_b_letter: n('carship_b_letter'),
    carship_c_and_b: n('carship_c_and_b'),
    carship_b_only: n('carship_b_only'),
    carship_c_pu_insp: n('carship_c_pu_insp'),
    carship_b_pu: n('carship_b_pu'),
    carship_b_insp: n('carship_b_insp'),
    carship_b_pu_insp: n('carship_b_pu_insp'),
    carship_b_truck_insp: n('carship_b_truck_insp'),
    carship_b_only_pu_insp: n('carship_b_only_pu_insp'),
    unrated: n('unrated'),
    crash_any: n('crash_any'),
    crash_no_insp: n('crash_no_insp'),
    vehicle_5_safety: n('vehicle_5_safety'),
    safety_outside_profile: n('safety_outside_profile'),
    history_profile: opt('history_profile'),
    history_no_24: opt('history_no_24'),
    no_history_no_24: opt('no_history_no_24'),
    history_min: text('history_min'),
    history_max: text('history_max'),
    gap_level_3_dots: opt('gap_level_3_dots'),
    gap_level_3_rows: opt('gap_level_3_rows'),
    neither_level_4_dots: opt('neither_level_4_dots'),
    neither_level_9_dots: opt('neither_level_9_dots'),
    vehicle_only_level_5_dots: opt('vehicle_only_level_5_dots')
  })
}

/** Harvest census pulse when the generation carries it; otherwise the same SQL on the shared connection.
 *  Null means the read failed. A missing inspection is not a zero rate. */
export async function getCensusPulse(): Promise<CensusPulse | null> {
  const published = asCensusPulse((await loadSnapshotStats())?.census)
  if (published) return published
  const { db, conn } = await getDuckDB()
  const profileUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const profile = `'${sqlLiteral(profileUrl)}'`
  const safety = `'${sqlLiteral(safetyUrl)}'`
  try {
    const row = (await queryDuckDB(`
      WITH profile AS (
        SELECT dot, status, op_type, power_units, truck_units, carship, safety_rating
        FROM ${profile}
        WHERE status IN ('A', 'P')
      ),
      joined AS (
        SELECT
          p.dot, p.status, p.op_type, p.power_units, p.truck_units, p.carship, p.safety_rating,
          coalesce(s.insp_total, 0) AS insp_total,
          coalesce(s.vehicle_insp, 0) AS vehicle_insp,
          coalesce(s.driver_insp, 0) AS driver_insp,
          coalesce(s.crash_total, 0) AS crash_total
        FROM profile p
        LEFT JOIN ${safety} s ON s.dot_number = p.dot
      )
      SELECT
        count(*)::INTEGER AS profile,
        count(*) FILTER (WHERE status = 'A')::INTEGER AS status_a,
        count(*) FILTER (WHERE status = 'P')::INTEGER AS status_p,
        count(*) FILTER (WHERE insp_total >= 1)::INTEGER AS insp_any,
        count(*) FILTER (WHERE insp_total = 0)::INTEGER AS insp_none,
        count(*) FILTER (WHERE vehicle_insp = 0)::INTEGER AS vehicle_0,
        count(*) FILTER (WHERE vehicle_insp BETWEEN 1 AND 4)::INTEGER AS vehicle_1_4,
        count(*) FILTER (WHERE vehicle_insp >= 5)::INTEGER AS vehicle_5,
        count(*) FILTER (WHERE driver_insp >= 5)::INTEGER AS driver_5,
        count(*) FILTER (WHERE insp_total >= 1 AND vehicle_insp = 0)::INTEGER AS vehicle_0_insp,
        count(*) FILTER (WHERE vehicle_insp = 0 AND driver_insp >= 1)::INTEGER AS driver_only,
        count(*) FILTER (WHERE insp_total >= 1 AND vehicle_insp = 0 AND driver_insp = 0)::INTEGER AS insp_neither,
        count(*) FILTER (WHERE vehicle_insp >= 1 AND driver_insp = 0)::INTEGER AS vehicle_only,
        count(*) FILTER (WHERE power_units = 1)::INTEGER AS power_units_1,
        count(*) FILTER (WHERE power_units = 0)::INTEGER AS power_units_0,
        count(*) FILTER (WHERE op_type = 'A')::INTEGER AS interstate,
        count(*) FILTER (WHERE op_type = 'A' AND insp_total >= 1)::INTEGER AS interstate_insp,
        count(*) FILTER (WHERE op_type = 'A' AND power_units >= 100)::INTEGER AS interstate_100,
        count(*) FILTER (WHERE op_type = 'A' AND power_units >= 100 AND insp_total >= 1)::INTEGER AS interstate_100_insp,
        count(*) FILTER (WHERE op_type = 'C')::INTEGER AS intrastate_c,
        count(*) FILTER (WHERE op_type = 'C' AND insp_total = 0)::INTEGER AS intrastate_c_none,
        count(*) FILTER (WHERE carship = 'B')::INTEGER AS carship_b,
        count(*) FILTER (WHERE carship = 'B' AND insp_total = 0)::INTEGER AS carship_b_none,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;C;%')::INTEGER AS carship_c,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%')::INTEGER AS carship_b_letter,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;C;%' AND (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%')::INTEGER AS carship_c_and_b,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND (';' || upper(trim(cast(carship AS VARCHAR))) || ';') NOT LIKE '%;C;%')::INTEGER AS carship_b_only,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;C;%' AND power_units >= 1 AND insp_total >= 1)::INTEGER AS carship_c_pu_insp,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND power_units >= 1)::INTEGER AS carship_b_pu,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND insp_total >= 1)::INTEGER AS carship_b_insp,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND power_units >= 1 AND insp_total >= 1)::INTEGER AS carship_b_pu_insp,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND truck_units >= 1 AND insp_total >= 1)::INTEGER AS carship_b_truck_insp,
        count(*) FILTER (WHERE (';' || upper(trim(cast(carship AS VARCHAR))) || ';') LIKE '%;B;%' AND (';' || upper(trim(cast(carship AS VARCHAR))) || ';') NOT LIKE '%;C;%' AND power_units >= 1 AND insp_total >= 1)::INTEGER AS carship_b_only_pu_insp,
        count(*) FILTER (WHERE safety_rating IS NULL OR trim(safety_rating) = '')::INTEGER AS unrated,
        count(*) FILTER (WHERE crash_total > 0)::INTEGER AS crash_any,
        count(*) FILTER (WHERE crash_total > 0 AND insp_total = 0)::INTEGER AS crash_no_insp,
        (SELECT count(*)::INTEGER FROM ${safety} WHERE vehicle_insp >= 5) AS vehicle_5_safety,
        (SELECT count(*)::INTEGER FROM ${safety} s LEFT JOIN profile p ON s.dot_number = p.dot WHERE p.dot IS NULL) AS safety_outside_profile
      FROM joined
    `)).toArray()[0] as Record<string, unknown> | undefined
    const pulse = censusPulseFromRow(row)
    if (!pulse) return null
    const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
    if (await remoteParquetAvailable(historyUrl)) {
      const history = `'${sqlLiteral(historyUrl)}'`
      const hist = (await queryDuckDB(`
        WITH profile AS (
          SELECT dot FROM ${profile} WHERE status IN ('A', 'P')
        ),
        h AS (
          SELECT DISTINCT dot FROM ${history} WHERE dot IS NOT NULL
        )
        SELECT
          count(*) FILTER (WHERE h.dot IS NOT NULL)::INTEGER AS history_profile,
          count(*) FILTER (WHERE coalesce(s.insp_total, 0) = 0 AND h.dot IS NOT NULL)::INTEGER AS history_no_24,
          count(*) FILTER (WHERE coalesce(s.insp_total, 0) = 0 AND h.dot IS NULL)::INTEGER AS no_history_no_24,
          (SELECT min(date) FROM ${history}) AS history_min,
          (SELECT max(date) FROM ${history}) AS history_max
        FROM profile p
        LEFT JOIN ${safety} s ON s.dot_number = p.dot
        LEFT JOIN h ON h.dot = p.dot
      `)).toArray()[0] as Record<string, unknown> | undefined
      if (hist) {
        pulse.history_profile = hist.history_profile == null ? null : Number(hist.history_profile)
        pulse.history_no_24 = hist.history_no_24 == null ? null : Number(hist.history_no_24)
        pulse.no_history_no_24 = hist.no_history_no_24 == null ? null : Number(hist.no_history_no_24)
        pulse.history_min = hist.history_min == null ? null : String(hist.history_min)
        pulse.history_max = hist.history_max == null ? null : String(hist.history_max)
      }
      const levels = (await queryDuckDB(`
        WITH profile AS (
          SELECT dot FROM ${profile} WHERE status IN ('A', 'P')
        ),
        joined AS (
          SELECT
            p.dot,
            coalesce(s.insp_total, 0) AS insp_total,
            coalesce(s.vehicle_insp, 0) AS vehicle_insp,
            coalesce(s.driver_insp, 0) AS driver_insp
          FROM profile p
          LEFT JOIN ${safety} s ON s.dot_number = p.dot
        ),
        bounds AS (
          SELECT min(last_insp_date) AS dmin
          FROM ${safety}
          WHERE insp_total > 0 AND last_insp_date IS NOT NULL
        )
        SELECT
          count(DISTINCT h.dot) FILTER (WHERE j.driver_insp >= 1 AND h.lvl = 3)::INTEGER AS gap_level_3_dots,
          count(*) FILTER (WHERE j.driver_insp >= 1 AND h.lvl = 3)::INTEGER AS gap_level_3_rows,
          count(DISTINCT h.dot) FILTER (WHERE j.insp_total >= 1 AND j.vehicle_insp = 0 AND j.driver_insp = 0 AND h.lvl = 4)::INTEGER AS neither_level_4_dots,
          count(DISTINCT h.dot) FILTER (WHERE j.insp_total >= 1 AND j.vehicle_insp = 0 AND j.driver_insp = 0 AND h.lvl = 9)::INTEGER AS neither_level_9_dots,
          count(DISTINCT h.dot) FILTER (WHERE j.vehicle_insp >= 1 AND j.driver_insp = 0 AND h.lvl = 5)::INTEGER AS vehicle_only_level_5_dots
        FROM joined j
        JOIN ${history} h ON h.dot = j.dot
        JOIN bounds b ON h.date >= CAST(b.dmin AS INTEGER)
        WHERE (j.insp_total >= 1 AND j.vehicle_insp = 0)
           OR (j.vehicle_insp >= 1 AND j.driver_insp = 0)
      `)).toArray()[0] as Record<string, unknown> | undefined
      if (levels) {
        pulse.gap_level_3_dots = levels.gap_level_3_dots == null ? null : Number(levels.gap_level_3_dots)
        pulse.gap_level_3_rows = levels.gap_level_3_rows == null ? null : Number(levels.gap_level_3_rows)
        pulse.neither_level_4_dots = levels.neither_level_4_dots == null ? null : Number(levels.neither_level_4_dots)
        pulse.neither_level_9_dots = levels.neither_level_9_dots == null ? null : Number(levels.neither_level_9_dots)
        pulse.vehicle_only_level_5_dots = levels.vehicle_only_level_5_dots == null ? null : Number(levels.vehicle_only_level_5_dots)
      }
    }
    return pulse
  } catch (err) {
    console.warn('Could not read census coverage:', err)
    return null
  }
}

let signalsSourceTask: Promise<string | null> | null = null

/** carrier_signals.parquet, or null when this generation does not carry it. */
async function signalsSource(): Promise<string | null> {
  if (!signalsSourceTask) {
    signalsSourceTask = (async () => {
      const { db, conn } = await getDuckDB()
      const url = await resolveDataSource(db, 'carrier_signals.parquet')
      if (!(await remoteParquetAvailable(url))) {
        // An older snapshot: run places fall back to a history scan.
        void ensureHistoryRuns()
        return null
      }
      // PAR1 magic is not a readable file. A truncated upload or an older column
      // set would pass the probe, flip signalsReady, and then every reader would
      // fail without ever reaching its SQL fallback.
      try {
        const columns = await availableColumns(conn, url)
        for (const required of ['dot', 'cat_stops', 'vin_seen', 'run_vclear', 'run_dclear']) {
          if (!columns.has(required)) throw new Error(`carrier_signals.parquet is missing ${required}`)
        }
      } catch (err) {
        console.warn('carrier_signals.parquet is present but unreadable; using the SQL path:', err)
        void ensureHistoryRuns()
        return null
      }
      signalsReady = true
      fireRunReady()
      return `'${sqlLiteral(url)}'`
    })().catch((err) => {
      signalsSourceTask = null
      console.warn('Could not resolve carrier_signals.parquet:', err)
      return null
    })
  }
  return signalsSourceTask
}

// Vehicle attributes: carrier_vehicles.parquet, one row per USDOT with makes, models,
// years, trailer_bodies, trailer_lengths, and body_classes list columns decoded from
// the roadside VINs. A vehicle filter is a USDOT membership test against this file.
let vehicleSourceTask: Promise<string | null> | null = null

/** Resolved carrier_vehicles.parquet URL, or null when this snapshot has no file. */
function vehicleUrl(): Promise<string | null> {
  if (!vehicleSourceTask) {
    vehicleSourceTask = (async () => {
      const { db } = await getDuckDB()
      const url = await resolveDataSource(db, 'carrier_vehicles.parquet')
      if (!(await remoteParquetAvailable(url))) return null
      return url
    })().catch((err) => {
      vehicleSourceTask = null
      throw err
    })
  }
  return vehicleSourceTask
}

// The columns vehicleClauses reads. A generation that predates a column must fail the
// filter instead of matching every carrier on the empty list.
const VEHICLE_COLUMNS = ['dot', 'makes', 'models', 'years', 'trailer_bodies', 'trailer_lengths']

/** SQL AND-fragment for the vehicle predicates. Empty when none. Throws when the file is missing. */
async function vehicleClause(
  conn: any,
  predicates: CarrierPredicate[],
  dotExpr: string
): Promise<string> {
  const wanted = predicates.filter(predicateUsesVehicles)
  if (!wanted.length) return ''
  const url = await vehicleUrl()
  if (!url) throw new Error('This snapshot has no carrier_vehicles file, so a vehicle filter cannot run.')
  const columns = await availableColumns(conn, url)
  for (const name of VEHICLE_COLUMNS) {
    if (!columns.has(name)) {
      throw new Error(`carrier_vehicles.parquet is missing ${name}, so a vehicle filter cannot run.`)
    }
  }
  const source = url.startsWith('omc_cache_') ? `'${url}'` : `'${sqlLiteral(url)}'`
  return vehicleClauses(wanted, dotExpr, source).join(' AND ')
}

export interface VehicleVocabulary {
  makes: { value: string; label: string; count: number }[]
  models: { value: string; label: string; count: number }[]
  trailerBodies: { value: string; label: string; count: number }[]
}

let vocabularyTask: Promise<VehicleVocabulary | null> | null = null

/** Distinct values the vehicle filters offer, most seen first. Null when the file is absent. */
export function getVehicleVocabulary(): Promise<VehicleVocabulary | null> {
  if (!vocabularyTask) {
    vocabularyTask = (async () => {
      const { conn } = await getDuckDB()
      const url = await vehicleUrl()
      if (!url) return null
      const source = url.startsWith('omc_cache_') ? `'${url}'` : `'${sqlLiteral(url)}'`
      const read = async (column: string) => {
        const res = await conn.query(
          `SELECT b AS value, count(*)::INTEGER AS n FROM (SELECT unnest(${column}) AS b FROM ${source}) GROUP BY 1 ORDER BY n DESC, value ASC`
        )
        const rows = res.toArray().map((row: any) => ({
          value: String(row.value),
          label: String(row.value),
          count: Number(row.n)
        }))
        return rows
      }
      return {
        makes: await read('makes'),
        models: await read('models'),
        trailerBodies: await read('trailer_bodies')
      }
    })().catch((err) => {
      vocabularyTask = null
      console.warn('Could not read the vehicle vocabulary:', err)
      return null
    })
  }
  return vocabularyTask
}

// Run counting needs a reproducible row order. The five keys the browser always
// used (date, st, lvl, fac, loc) tie on real rows that differ on the outcome, so
// run lengths depended on scan order. The harvest adds the identifier and
// measurement columns the file carries; the outcome columns are never a key,
// because ordering by them would group clean rows together and inflate runs.
// Keep this list in step with RUN_TIEBREAK_COLUMNS in build_desk_signals.py.
const RUN_OUTCOME_COLUMNS = new Set(['viol', 'oos', 'd_oos', 'v_oos'])
const RUN_TIEBREAK_COLUMNS = ['report_no', 'inspection_id', 'gcvw', 'dur_min']
const runOrderCache = new Map<string, Promise<string>>()

function runOrder(conn: any, historyUrl: string): Promise<string> {
  let task = runOrderCache.get(historyUrl)
  if (!task) {
    task = availableColumns(conn, historyUrl).then((cols) => {
      const keys = ['date', 'st', 'lvl', 'fac', 'loc']
      for (const name of RUN_TIEBREAK_COLUMNS) {
        if (cols.has(name) && !RUN_OUTCOME_COLUMNS.has(name)) keys.push(name)
      }
      return keys.join(', ')
    })
    runOrderCache.set(historyUrl, task)
  }
  return task
}

/** Exact reverse of runOrder: newest row first, same tie-break direction. */
async function runOrderNewestFirst(conn: any, historyUrl: string): Promise<string> {
  const order = await runOrder(conn, historyUrl)
  return order.split(', ').map(key => `${key} DESC`).join(', ')
}

// Interfata completa cu TOATE semnalele pentru tabelul dens
export interface CarrierSearchResult extends CensusCompanyValues {
  dot: number
  mc: number | null
  name: string
  dba: string | null
  status: string
  street: string | null
  city: string | null
  st: string | null
  zip: string | null
  country: string | null
  phone: string | null
  fax: string | null
  cell_phone: string | null
  email: string | null
  officer_1: string | null
  officer_2: string | null
  mail_street: string | null
  mail_city: string | null
  mail_st: string | null
  mail_zip: string | null
  mail_country: string | null
  trucks: number
  power_units: number
  truck_units: number
  bus_units: number | null
  carship: string | null
  business_org_desc: string | null
  drivers: number
  total_cdl: number
  intrastate_drivers: number | null
  mcs150_date: string | null
  add_date: string | null
  /** MCS-150 reported miles for mcs150_mileage_year. Null when the snapshot has no column or the filing left it blank. Not an odometer. */
  mcs150_mileage: number | null
  mcs150_mileage_year: string | null
  op_type: string | null
  safety_rating: string | null
  safety_rating_date: string | null
  review_date: string | null
  review_type: string | null
  hazmat_indicator: string | null
  general_freight: string | null
  common_auth: string | null
  contract_auth: string | null
  broker_auth: string | null
  /** 6eyk-hxee checkboxes on the one authority row kept for this DOT. Y/N, or null when absent. */
  property_chk: string | null
  passenger_chk: string | null
  hhg_chk: string | null
  private_auth_chk: string | null
  enterprise_chk: string | null
  bipd_on_file: string | null
  bipd_required: string | null
  bipd_required_amount: number | null
  bond_on_file: string | null
  bond_required: string | null
  cargo_on_file: string | null
  cargo_required: string | null
  allowed_to_operate: string | null
  /** Y, N, or null when the carrier has no MCS-150 date (unknown, not not-outdated). */
  mcs150_outdated: string | null
  oos_date: string | null
  /** False when the artifact has no oos_date column (colExpr aliases it to NULL), so a missing field is not read as "no order". */
  oos_col_present?: boolean
  /** False when the artifact has no fax, cell, or mailing columns. A missing column is not a blank filing. */
  mailing_cols_present?: boolean
  /** False when the artifact has no extra census company columns such as classdef. A missing column is not a blank filing. */
  census_profile_cols_present?: boolean
  oos_reason: string | null
  oos_rescinded_date: string | null
  /** Unrescinded orders whose date does not parse. Null when the artifact predates the column, so absence is not read as zero. */
  oos_unknown_date_orders: number | null
  auth_revocations: number
  /** Motus c5y8-a4uz form rows for this DOT. Null when that column is not in the snapshot. */
  insurance_filings: number | null
  /** True when this row was read from inactive_census.parquet because the active and pending file had no exact DOT or MC hit. */
  live_census?: boolean
  driver_oos: number
  vehicle_oos: number
  hazmat_oos: number
  driver_insp: number
  vehicle_insp: number
  hazmat_insp: number
  /** Null when the carrier has no inspections of that kind. Zero is a real rate. */
  driver_oos_rate: number | null
  vehicle_oos_rate: number | null
  hazmat_oos_rate: number | null
  // Null when the artifact does not carry the column. Never a fabricated
  // fallback constant (see mapCarrierRow).
  nat_driver_oos_avg: number | null
  nat_vehicle_oos_avg: number | null
  nat_hazmat_oos_avg: number | null
  nat_avg_year: string | null
  insp_total: number
  viol_total: number
  /** Null when this snapshot's safety file has no category violation column. */
  driver_viol_total: number | null
  vehicle_viol_total: number | null
  hazmat_viol_total: number | null
  crash_total: number
  crash_fatal: number
  crash_injury: number
  crash_tow: number
  /** Crash-file rows older than the 731-day window. Null when the snapshot has no column. */
  crash_older: number | null
  last_crash_date: string | null
  last_insp_date: string | null
  // Build-time insights; absent safely when browsing an older dataset release.
  phone_carrier_count: number | null
  email_carrier_count: number | null
  address_carrier_count: number | null
  /** Census status I filings on the same key. Null when this snapshot did not compute them. */
  phone_inactive_count: number | null
  email_inactive_count: number | null
  address_inactive_count: number | null
  insight_phone_key: string | null
  insight_email_key: string | null
  insight_address_key: string | null
}

export interface InspectionRecord {
  dot: number
  st: string
  date: number
  lvl: number
  fac: string
  loc: string | null
  viol: number
  oos: number
  d_oos: number
  v_oos: number
  dur_min: number | null
  gcvw: number | null
  /** Present when the history artifact carries `report_no`. */
  report: string | null
  /** MCMIS inspection id. The violation lines join on this, not on the date. */
  inspectionId: string | null
  /** Recorded shipper text on that report, when the artifact carries it. */
  shipper: string | null
}

export interface BrokerBondRecord {
  dot: number
  docket: string
  formCode: string
  suretyCompany: string
  policyNo: string | null
  effectiveDate: string | null
  cancelDate: string | null
}

export interface InsuranceFilingRow {
  docket: string
  formCode: string
  typeCode: string
  classCode: string
  company: string
  policyNo: string | null
  effectiveDate: string | null
  maxCoverage: string | null
  underlyingLimit: string | null
  posted: string | null
}

function ymd(raw: string | null | undefined): string | null {
  const text = String(raw || '').trim()
  if (!text) return null
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}` : text
}

/** Motus form rows for one USDOT from insurance_filings.parquet. That file has no cancellation date. */
export async function getInsuranceFilings(dot: number): Promise<InsuranceFilingRow[]> {
  const clean = Math.floor(dot)
  if (!Number.isSafeInteger(clean) || clean <= 0) return []
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'insurance_filings.parquet')
  const state = await probeRemoteParquet(url)
  if (state === 'absent') throw new Error('This snapshot does not include the insurance filing file.')
  if (state === 'unreadable') throw new Error('The insurance filing file could not be read from this snapshot\'s host. Check the connection and try again.')
  const source = sqlLiteral(url)
  const res = await queryDuckDB(`
    SELECT docket, form_code, type_code, class_code, company, policy_no, effective_date, max_cov_amount, underl_lim_amount, trans_date
    FROM '${source}'
    WHERE dot = ${clean}
    ORDER BY effective_date DESC
    LIMIT 200
  `)
  return res.toArray().map((row: Record<string, string>) => ({
    docket: String(row.docket || ''),
    formCode: String(row.form_code || ''),
    typeCode: String(row.type_code || ''),
    classCode: String(row.class_code || ''),
    company: String(row.company || ''),
    policyNo: row.policy_no ? String(row.policy_no) : null,
    effectiveDate: ymd(row.effective_date),
    maxCoverage: row.max_cov_amount ? String(row.max_cov_amount) : null,
    underlyingLimit: row.underl_lim_amount ? String(row.underl_lim_amount) : null,
    posted: ymd(row.trans_date)
  }))
}export interface CarrierShipperRecord {
  dot: number
  shipper: string
  loads: number
  lastDate: number
}

export function normalizeShipperName(raw: string): string {
  let s = String(raw || '').trim().toUpperCase()
  // Strip common punctuation
  s = s.replace(/[,.]/g, ' ')
  // Strip corporate suffixes
  s = s.replace(/\b(INC|LLC|CORP|CORPORATION|CO|LTD|CO\.|L\.L\.C\.|L L C)\b/g, ' ')
  s = s.replace(/\s+/g, ' ').trim()

  // Canonical alias mapping for frequent fragmented officer strings
  if (s.startsWith('CLEARWATER')) return 'CLEARWATER PAPER'
  if (s.startsWith('TYSON')) return 'TYSON FOODS'
  if (s.startsWith('WALMART') || s.startsWith('WAL-MART') || s.startsWith('WAL MART')) return 'WALMART'
  if (s.startsWith('JOHN DEERE') || s.startsWith('DEERE')) return 'JOHN DEERE'
  if (s.startsWith('P&G') || s.startsWith('PROCTER') || s.startsWith('P & G')) return 'P&G'
  if (s.startsWith('CARGILL')) return 'CARGILL'
  if (s.startsWith('GEORGIA PACIFIC') || s.startsWith('GEORGIA-PACIFIC')) return 'GEORGIA-PACIFIC'
  if (s.startsWith('LINEAGE')) return 'LINEAGE LOGISTICS'
  if (s.startsWith('ANHEUSER') || s.startsWith('BUDWEISER')) return 'ANHEUSER-BUSCH'
  if (s.startsWith('COSTCO')) return 'COSTCO'
  if (s.startsWith('AMAZON')) return 'AMAZON'
  if (s.startsWith('FEDEX') || s.startsWith('FED EX')) return 'FEDEX'
  if (s.startsWith('PEPSI')) return 'PEPSI'
  if (s.startsWith('COCA COLA') || s.startsWith('COCA-COLA') || s.startsWith('COCACOLA')) return 'COCA-COLA'

  return s
}

/** Legal name on the census profile for each USDOT that is in the file. */
export async function lookupCarrierNames(dots: number[]): Promise<Map<number, string>> {
  const unique = [...new Set(dots.filter(n => Number.isSafeInteger(n) && n > 0))].slice(0, 100)
  const names = new Map<number, string>()
  if (!unique.length) return names
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const sql = `SELECT dot::BIGINT AS dot, name FROM '${detailsUrl}' WHERE dot IN (${unique.join(',')})`
  const rows = (await conn.query(sql)).toArray()
  for (const row of rows) {
    const dot = Number(row.dot)
    const name = String(row.name || '').trim()
    if (dot && name) names.set(dot, name)
  }
  return names
}

export async function getCarrierShippers(dotNumber: number, limit = 20): Promise<CarrierShipperRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []

  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const shippersSource = `'${shippersUrl}'`

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const fetchCap = Math.min(400, Math.max(safeLimit * 2, 40))
    const sql = `
      SELECT 
        dot::BIGINT as dot,
        shipper,
        loads::INTEGER as loads,
        last_date::INTEGER as last_date
      FROM ${shippersSource}
      WHERE dot = ${cleanDot}
      ORDER BY loads DESC, last_date DESC
      LIMIT ${fetchCap}
    `
    const res = await conn.query(sql)
    const rawRows = res.toArray().map((r: any) => ({
      dot: Number(r.dot),
      shipper: String(r.shipper || ''),
      loads: Number(r.loads || 0),
      lastDate: Number(r.last_date || 0)
    }))

    // Deduplicate and canonicalize variants (e.g. XPO, XPO LOGISTICS, XPOLOGISTICS -> XPO LOGISTICS)
    const grouped = new Map<string, { dot: number; shipper: string; loads: number; lastDate: number }>()
    for (const item of rawRows) {
      const canonical = normalizeShipperName(item.shipper)
      if (!canonical || canonical.length < 2) continue
      const existing = grouped.get(canonical)
      if (existing) {
        existing.loads += item.loads
        if (item.lastDate > existing.lastDate) existing.lastDate = item.lastDate
      } else {
        grouped.set(canonical, {
          dot: item.dot,
          shipper: canonical,
          loads: item.loads,
          lastDate: item.lastDate
        })
      }
    }

    return Array.from(grouped.values())
      .sort((a, b) => b.loads - a.loads || b.lastDate - a.lastDate)
      .slice(0, safeLimit)
  } catch (err) {
    console.warn(`Could not query shipper network for DOT ${cleanDot}:`, err)
    return []
  }
}

/** Recorded shipper text for one USDOT. This reads the artifact, not the ranked head. */
export async function searchCarrierShippers(dotNumber: number, query: string, limit = 40): Promise<CarrierShipperRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  const needle = sqlLiteral(String(query || '').trim().toUpperCase().replace(/[%_]/g, ''))
  if (!cleanDot || cleanDot <= 0 || needle.length < 2) return []

  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const safeLimit = Math.max(1, Math.min(80, Math.floor(limit)))
  try {
    const sql = `
      SELECT dot::BIGINT as dot, shipper, loads::INTEGER as loads, last_date::INTEGER as last_date
      FROM '${shippersUrl}'
      WHERE dot = ${cleanDot} AND shipper ILIKE '%${needle}%'
      ORDER BY loads DESC, last_date DESC
      LIMIT ${safeLimit}
    `
    const res = await conn.query(sql)
    return res.toArray().map((r: any) => ({
      dot: Number(r.dot),
      shipper: normalizeShipperName(String(r.shipper || '')),
      loads: Number(r.loads || 0),
      lastDate: Number(r.last_date || 0)
    })).filter(row => row.shipper.length >= 2)
  } catch (err) {
    console.warn(`Could not search shipper names for DOT ${cleanDot}:`, err)
    throw err
  }
}

export interface ShipperCarrierItem {
  dot: number
  mc: number | null
  name: string
  dba: string | null
  city: string | null
  st: string | null
  phone: string | null
  email: string | null
  power_units: number
  loads: number
  lastDate: number
}

export interface ShipperCarrierGroupResult {
  shipper: string
  totalCarriers: number
  totalLoads: number
  carriers: ShipperCarrierItem[]
}

export async function getShipperCarrierGroup(
  shipperName: string,
  limit = 50
): Promise<ShipperCarrierGroupResult> {
  const cleanName = String(shipperName || '').trim().toUpperCase()
  if (!cleanName || cleanName.length < 2) {
    return { shipper: cleanName, totalCarriers: 0, totalLoads: 0, carriers: [] }
  }

  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const escaped = sqlLiteral(cleanName)

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const summarySql = `
      SELECT 
        count(DISTINCT dot)::INTEGER as total_carriers,
        sum(loads)::INTEGER as total_loads
      FROM '${shippersUrl}'
      WHERE shipper ILIKE '%${escaped}%'
    `
    const sumRes = await conn.query(summarySql)
    const sumRow = sumRes.toArray()[0] as any
    const totalCarriers = Number(sumRow?.total_carriers || 0)
    const totalLoads = Number(sumRow?.total_loads || 0)

    const sql = `
      WITH s AS (
        SELECT 
          dot,
          sum(loads)::INTEGER as loads,
          max(last_date)::INTEGER as last_date
        FROM '${shippersUrl}'
        WHERE shipper ILIKE '%${escaped}%'
        GROUP BY dot
      )
      SELECT 
        c.dot::BIGINT as dot,
        c.mc::BIGINT as mc,
        coalesce(c.name, 'USDOT ' || cast(c.dot as varchar)) as name,
        c.dba,
        c.city,
        c.st,
        c.phone,
        c.email,
        coalesce(c.power_units, 0)::INTEGER as power_units,
        s.loads,
        s.last_date
      FROM s
      LEFT JOIN '${detailsUrl}' c ON s.dot = c.dot
      ORDER BY s.loads DESC, s.last_date DESC
      LIMIT ${safeLimit}
    `
    const res = await conn.query(sql)
    const carriers = res.toArray().map((r: any) => ({
      dot: Number(r.dot),
      mc: r.mc ? Number(r.mc) : null,
      name: String(r.name || `USDOT ${r.dot}`),
      dba: r.dba ? String(r.dba) : null,
      city: r.city ? String(r.city) : null,
      st: r.st ? String(r.st) : null,
      phone: r.phone ? String(r.phone) : null,
      email: r.email ? String(r.email) : null,
      power_units: Number(r.power_units || 0),
      loads: Number(r.loads || 0),
      lastDate: Number(r.last_date || 0)
    }))

    return {
      shipper: cleanName,
      totalCarriers,
      totalLoads,
      carriers
    }
  } catch (err) {
    console.warn(`Could not query carrier group for shipper "${cleanName}":`, err)
    return { shipper: cleanName, totalCarriers: 0, totalLoads: 0, carriers: [] }
  }
}

export interface TopShipperLeaderboardItem {
  shipper: string
  uniqueCarriers: number
  totalLoads: number
  lastSeen: number
}

export async function getTopShippersLeaderboard(
  query = '',
  limit = 50
): Promise<TopShipperLeaderboardItem[]> {
  const cleanQ = sqlLiteral(String(query || '').trim().toUpperCase())
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
  if (!cleanQ) {
    const published = (await loadSnapshotStats())?.shippers
    if (Array.isArray(published) && published.length) {
      return published.slice(0, safeLimit).map(row => ({
        shipper: String(row.shipper || ''),
        uniqueCarriers: Number(row.uniqueCarriers || 0),
        totalLoads: Number(row.totalLoads || 0),
        lastSeen: Number(row.lastSeen || 0)
      }))
    }
  }
  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const whereClause = cleanQ ? `WHERE shipper ILIKE '%${cleanQ}%'` : ''

  try {
    const sql = `
      SELECT 
        shipper,
        count(DISTINCT dot)::INTEGER as unique_carriers,
        sum(loads)::INTEGER as total_loads,
        max(last_date)::INTEGER as last_seen
      FROM '${shippersUrl}'
      ${whereClause}
      GROUP BY shipper
      HAVING sum(loads) >= 5
      ORDER BY total_loads DESC
      LIMIT ${safeLimit}
    `
    const res = await conn.query(sql)
    return res.toArray().map((r: any) => ({
      shipper: String(r.shipper || ''),
      uniqueCarriers: Number(r.unique_carriers || 0),
      totalLoads: Number(r.total_loads || 0),
      lastSeen: Number(r.last_seen || 0)
    }))
  } catch (err) {
    console.warn('Could not query top shippers leaderboard:', err)
    return []
  }
}function mapInspectionRow(r: any): InspectionRecord {
  return {
    dot: Number(r.dot),
    st: String(r.st || ''),
    date: Number(r.date),
    lvl: Number(r.lvl),
    fac: String(r.fac || 'R'),
    loc: r.loc ? String(r.loc) : null,
    viol: Number(r.viol || 0),
    oos: Number(r.oos || 0),
    d_oos: Number(r.d_oos || 0),
    v_oos: Number(r.v_oos || 0),
    dur_min: r.dur_min !== null ? Number(r.dur_min) : null,
    gcvw: r.gcvw !== null ? Number(r.gcvw) : null,
    report: r.report_no ? String(r.report_no) : null,
    shipper: r.shipper ? String(r.shipper) : null,
    inspectionId: r.inspection_id ? String(r.inspection_id) : null
  }
}

const INSPECTION_HISTORY_COLUMNS = `
  dot::INTEGER as dot,
  st,
  date::INTEGER as date,
  lvl::INTEGER as lvl,
  coalesce(fac, 'R') as fac,
  loc,
  viol::INTEGER as viol,
  oos::INTEGER as oos,
  d_oos::INTEGER as d_oos,
  v_oos::INTEGER as v_oos,
  dur_min::INTEGER as dur_min,
  gcvw::INTEGER as gcvw
`

async function inspectionHistorySql(conn: any, historyUrl: string, where: string, order: string, limit?: number, offset = 0): Promise<string> {
  const cols = await availableColumns(conn, historyUrl)
  const from = historyUrl.startsWith('omc_cache_') ? `'${historyUrl}'` : `'${historyUrl}'`
  const tail = limit ? ` LIMIT ${limit}${offset > 0 ? ` OFFSET ${offset}` : ''}` : ''
  return `
    SELECT ${INSPECTION_HISTORY_COLUMNS},
      ${colExpr('', cols, 'report_no')},
      ${colExpr('', cols, 'inspection_id')},
      ${colExpr('', cols, 'shipper')}
    FROM ${from}
    ${where}
    ${order}${tail}
  `
}

export async function getCarrierInspectionHistory(dotNumber: number, limit = 50, offset = 0): Promise<InspectionRecord[]> {
  return queryCarrierInspections(dotNumber, limit, '', offset)
}

/** History-file row count for one USDOT. Optional extraWhere is already SQL, such as a date span. */
export async function countCarrierInspections(dotNumber: number, extraWhere = ''): Promise<number> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return 0
  const { db, conn } = await getDuckDB()

  // Fast path: unfiltered count can be answered directly from carrier_signals.parquet
  if (!extraWhere.trim()) {
    try {
      const signals = await signalsSource()
      if (signals) {
        const url = await resolveDataSource(db, 'carrier_signals.parquet')
        const cols = await availableColumns(conn, url)
        if (cols.has('history_total')) {
          const res = await queryDuckDB(`SELECT history_total FROM ${signals} WHERE dot = ${cleanDot}`)
          const row = res.toArray()[0] as { history_total?: number | null } | undefined
          if (row?.history_total != null) {
            return Number(row.history_total)
          }
        }
      }
    } catch (err) {
      console.warn(`Could not read history_total from carrier_signals for DOT ${cleanDot}:`, err)
    }
  }

  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const from = historyUrl.startsWith('omc_cache_') ? `'${historyUrl}'` : `'${historyUrl}'`
  const res = await queryDuckDB(`
    SELECT count(*)::INTEGER AS n
    FROM ${from}
    WHERE dot = ${cleanDot} ${extraWhere}
  `)
  return Number(res.toArray()[0]?.n || 0)
}

export interface InspectionLevelMonth {
  /** YYYYMM from the inspection row date. */
  month: number
  key: string
  n: number
}

const LEVEL_NAMES: Record<string, string> = {
  '1': 'Level 1 full',
  '2': 'Level 2 walk-around',
  '3': 'Level 3 driver only',
  '4': 'Level 4 special study',
  '5': 'Level 5 vehicle only',
  '6': 'Level 6 radioactive'
}

let levelMonthTask: Promise<InspectionLevelMonth[] | null> | null = null

/** Inspection rows by level and month. Null means the history file could not be read. */
export function fetchInspectionLevelMonths(): Promise<InspectionLevelMonth[] | null> {
  if (!levelMonthTask) {
    levelMonthTask = readInspectionLevelMonths().then(rows => {
      if (!rows) levelMonthTask = null
      return rows
    })
  }
  return levelMonthTask
}

async function readInspectionLevelMonths(): Promise<InspectionLevelMonth[] | null> {
  const published = (await loadSnapshotStats())?.level_months
  if (Array.isArray(published)) {
    return published.map(row => {
      const code = String(row.lvl || '').trim()
      return {
        month: Number(row.month || 0),
        key: LEVEL_NAMES[code] || (code ? `Level ${code}` : 'Level not recorded'),
        n: Number(row.n || 0)
      }
    }).filter(row => row.month >= 190001 && row.n > 0)
  }
  try {
    const { db, conn } = await getDuckDB()
    const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
    if (!(await remoteParquetAvailable(historyUrl))) return null
    const cols = await availableColumns(conn, historyUrl)
    if (!cols.has('date') || !cols.has('lvl')) return null
    const from = historyUrl.startsWith('omc_cache_') ? `'${historyUrl}'` : `'${sqlLiteral(historyUrl)}'`
    const res = await queryDuckDB(`
      SELECT (date / 100)::INTEGER AS month,
             CAST(lvl AS VARCHAR) AS lvl,
             count(*)::INTEGER AS n
      FROM ${from}
      WHERE date IS NOT NULL AND date > 0
      GROUP BY 1, 2
      ORDER BY 1, 2
    `)
    return res.toArray().map((row: { month?: number; lvl?: string; n?: number }) => {
      const code = String(row.lvl || '').trim()
      return {
        month: Number(row.month || 0),
        key: LEVEL_NAMES[code] || (code ? `Level ${code}` : 'Level not recorded'),
        n: Number(row.n || 0)
      }
    }).filter((row: InspectionLevelMonth) => row.month >= 190001 && row.n > 0)
  } catch (err) {
    console.warn('Could not group inspections by level:', err)
    return null
  }
}

/** History rows for one USDOT whose date is inside an inclusive YYYYMMDD span. */
export async function getCarrierInspectionsBetween(dotNumber: number, start: number, end: number, limit = 200, offset = 0): Promise<InspectionRecord[]> {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 19000101 || end > 21001231 || start > end) return []
  return queryCarrierInspections(dotNumber, limit, `AND date >= ${start} AND date <= ${end}`, offset)
}

async function queryCarrierInspections(dotNumber: number, limit: number, extraWhere = '', offset = 0): Promise<InspectionRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []

  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const safeOffset = Math.max(0, Math.floor(offset))
    const order = await runOrderNewestFirst(conn, historyUrl)
    const sql = await inspectionHistorySql(conn, historyUrl, `WHERE dot = ${cleanDot} ${extraWhere}`, `ORDER BY ${order}`, safeLimit, safeOffset)
    const res = await conn.query(sql)
    return res.toArray().map(mapInspectionRow)
  } catch (err) {
    console.warn(`Could not query inspection history for DOT ${cleanDot}:`, err)
    throw err
  }
}

export async function queryCarrierInspectionsWhere(dotNumber: number, extraWhere: string, limit: number, offset = 0): Promise<InspectionRecord[]> {
  return queryCarrierInspections(dotNumber, limit, extraWhere, offset)
}

export interface HistoryRunSpan {
  start: number
  end: number
}

export interface HistoryOosRun {
  count: number
  span: HistoryRunSpan | null
}

export interface HistoryRunLengths {
  clean: number
  violations: number
  /** First and last inspection dates of the longest clean run. Null when that run has no dates. */
  cleanSpan: HistoryRunSpan | null
  /** First and last inspection dates of the longest violation run. Null when that run has no dates. */
  violationSpan: HistoryRunSpan | null
  /** Longest run of rows whose vehicle OOS total is blank or zero, and the longest run above zero. */
  vehicleClear: HistoryOosRun
  vehicleOos: HistoryOosRun
  /** Longest run of rows whose driver OOS total is blank or zero, and the longest run above zero. */
  driverClear: HistoryOosRun
  driverOos: HistoryOosRun
  /** Rows from the newest inspection with a blank or zero vehicle OOS total, until one is above zero. */
  vehicleClearNow: number
  /** Rows from the newest inspection with a blank or zero driver OOS total, until one is above zero. */
  driverClearNow: number
}

function historyYmd(value: unknown): number | null {
  if (value == null || value === '') return null
  const n = typeof value === 'bigint' ? Number(value) : Number(value)
  if (!Number.isInteger(n) || n < 19000101 || n > 21001231) return null
  return n
}

function historySpan(count: number, start: unknown, end: unknown): HistoryRunSpan | null {
  const a = historyYmd(start)
  const b = historyYmd(end)
  if (count <= 0 || a == null || b == null) return null
  return a <= b ? { start: a, end: b } : { start: b, end: a }
}

function historyOosRun(count: number, start: unknown, end: unknown): HistoryOosRun {
  return { count, span: historySpan(count, start, end) }
}

function emptyHistoryRunLengths(): HistoryRunLengths {
  return {
    clean: 0,
    violations: 0,
    cleanSpan: null,
    violationSpan: null,
    vehicleClear: { count: 0, span: null },
    vehicleOos: { count: 0, span: null },
    driverClear: { count: 0, span: null },
    driverOos: { count: 0, span: null },
    vehicleClearNow: 0,
    driverClearNow: 0,
  }
}

function mapHistoryRunLengths(row: Record<string, unknown> | undefined, now?: { vclear_now?: number; dclear_now?: number }): HistoryRunLengths {
  const clean = Number(row?.clean || 0)
  const violations = Number(row?.violations || 0)
  const vehicleClearCount = Number(row?.vclear || 0)
  const vehicleOosCount = Number(row?.voos || 0)
  const driverClearCount = Number(row?.dclear || 0)
  const driverOosCount = Number(row?.doos || 0)
  return {
    clean,
    violations,
    cleanSpan: historySpan(clean, row?.clean_start, row?.clean_end),
    violationSpan: historySpan(violations, row?.viol_start, row?.viol_end),
    vehicleClear: historyOosRun(vehicleClearCount, row?.vclear_start, row?.vclear_end),
    vehicleOos: historyOosRun(vehicleOosCount, row?.voos_start, row?.voos_end),
    driverClear: historyOosRun(driverClearCount, row?.dclear_start, row?.dclear_end),
    driverOos: historyOosRun(driverOosCount, row?.doos_start, row?.doos_end),
    vehicleClearNow: Number(now?.vclear_now || 0),
    driverClearNow: Number(now?.dclear_now || 0),
  }
}

const runLengthCache = new Map<number, HistoryRunLengths | null>()
const runLengthWaiters = new Map<number, Array<(value: HistoryRunLengths | null) => void>>()

let runLengthTimer: ReturnType<typeof setTimeout> | null = null
let runLengthFlush: Promise<void> = Promise.resolve()

function scheduleRunLengthFlush() {
  if (runLengthTimer) return
  runLengthTimer = setTimeout(() => {
    runLengthTimer = null
    runLengthFlush = runLengthFlush.then(flushHistoryRunLengths, flushHistoryRunLengths)
  }, 40)
}

async function readHistoryRunLengths(dots: number[]): Promise<Map<number, HistoryRunLengths>> {
  const out = new Map<number, HistoryRunLengths>()
  for (const dot of dots) out.set(dot, emptyHistoryRunLengths())
  if (!dots.length) return out
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const historySource = `'${sqlLiteral(historyUrl)}'`
  const order = await runOrder(conn, historyUrl)
  const orderNewest = await runOrderNewestFirst(conn, historyUrl)
  const list = dots.join(',')
  const sql = `
    WITH ordered AS (
      SELECT dot::INTEGER AS dot, date::INTEGER AS date,
        row_number() OVER (PARTITION BY dot ORDER BY ${order}) AS n,
        (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
          AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean,
        (viol IS NOT NULL AND viol > 0) AS marked,
        (coalesce(v_oos, 0) > 0) AS vehicle_oos,
        (coalesce(d_oos, 0) > 0) AS driver_oos
      FROM ${historySource}
      WHERE dot IN (${list})
    ),
    tagged AS (
      SELECT dot, date, n, 'clean' AS kind FROM ordered WHERE clean
      UNION ALL SELECT dot, date, n, 'viol' FROM ordered WHERE marked
      UNION ALL SELECT dot, date, n, 'vclear' FROM ordered WHERE NOT vehicle_oos
      UNION ALL SELECT dot, date, n, 'voos' FROM ordered WHERE vehicle_oos
      UNION ALL SELECT dot, date, n, 'dclear' FROM ordered WHERE NOT driver_oos
      UNION ALL SELECT dot, date, n, 'doos' FROM ordered WHERE driver_oos
    ),
    best AS (
      SELECT dot, kind, cnt, start_date, end_date
      FROM (
        SELECT dot, kind, cnt, start_date, end_date,
          row_number() OVER (PARTITION BY dot, kind ORDER BY cnt DESC, end_date DESC, start_date DESC) AS rk
        FROM (
          SELECT dot, kind, count(*)::INTEGER AS cnt,
            min(date)::INTEGER AS start_date, max(date)::INTEGER AS end_date
          FROM (
            SELECT dot, date, kind, n - row_number() OVER (PARTITION BY dot, kind ORDER BY n) AS grp
            FROM tagged
          )
          GROUP BY dot, kind, grp
        )
      )
      WHERE rk = 1
    )
    SELECT dot,
      coalesce(max(CASE WHEN kind = 'clean' THEN cnt END), 0)::INTEGER AS clean,
      max(CASE WHEN kind = 'clean' THEN start_date END) AS clean_start,
      max(CASE WHEN kind = 'clean' THEN end_date END) AS clean_end,
      coalesce(max(CASE WHEN kind = 'viol' THEN cnt END), 0)::INTEGER AS violations,
      max(CASE WHEN kind = 'viol' THEN start_date END) AS viol_start,
      max(CASE WHEN kind = 'viol' THEN end_date END) AS viol_end,
      coalesce(max(CASE WHEN kind = 'vclear' THEN cnt END), 0)::INTEGER AS vclear,
      max(CASE WHEN kind = 'vclear' THEN start_date END) AS vclear_start,
      max(CASE WHEN kind = 'vclear' THEN end_date END) AS vclear_end,
      coalesce(max(CASE WHEN kind = 'voos' THEN cnt END), 0)::INTEGER AS voos,
      max(CASE WHEN kind = 'voos' THEN start_date END) AS voos_start,
      max(CASE WHEN kind = 'voos' THEN end_date END) AS voos_end,
      coalesce(max(CASE WHEN kind = 'dclear' THEN cnt END), 0)::INTEGER AS dclear,
      max(CASE WHEN kind = 'dclear' THEN start_date END) AS dclear_start,
      max(CASE WHEN kind = 'dclear' THEN end_date END) AS dclear_end,
      coalesce(max(CASE WHEN kind = 'doos' THEN cnt END), 0)::INTEGER AS doos,
      max(CASE WHEN kind = 'doos' THEN start_date END) AS doos_start,
      max(CASE WHEN kind = 'doos' THEN end_date END) AS doos_end
    FROM best
    GROUP BY dot
  `
  const bestRows = (await conn.query(sql)).toArray() as Array<Record<string, unknown>>
  const nowRes = await queryDuckDB(`
    WITH ordered AS (
      SELECT dot::INTEGER AS dot,
        row_number() OVER (PARTITION BY dot ORDER BY ${orderNewest}) AS n,
        (coalesce(v_oos, 0) > 0) AS vehicle_oos,
        (coalesce(d_oos, 0) > 0) AS driver_oos
      FROM ${historySource}
      WHERE dot IN (${list})
    ),
    first_vehicle AS (
      SELECT dot, min(n) AS first_oos FROM ordered WHERE vehicle_oos GROUP BY dot
    ),
    first_driver AS (
      SELECT dot, min(n) AS first_oos FROM ordered WHERE driver_oos GROUP BY dot
    )
    SELECT o.dot,
      sum(CASE WHEN NOT o.vehicle_oos AND o.n < coalesce(v.first_oos, 2147483647) THEN 1 ELSE 0 END)::INTEGER AS vclear_now,
      sum(CASE WHEN NOT o.driver_oos AND o.n < coalesce(d.first_oos, 2147483647) THEN 1 ELSE 0 END)::INTEGER AS dclear_now
    FROM ordered o
    LEFT JOIN first_vehicle v ON v.dot = o.dot
    LEFT JOIN first_driver d ON d.dot = o.dot
    GROUP BY o.dot
  `)
  const nowByDot = new Map<number, { vclear_now?: number; dclear_now?: number }>()
  for (const row of nowRes.toArray() as Array<{ dot?: number; vclear_now?: number; dclear_now?: number }>) {
    const dot = Number(row.dot)
    if (dot > 0) nowByDot.set(dot, row)
  }
  const seen = new Set<number>()
  for (const row of bestRows) {
    const dot = Number(row.dot)
    if (dot > 0) {
      seen.add(dot)
      out.set(dot, mapHistoryRunLengths(row, nowByDot.get(dot)))
    }
  }
  for (const dot of dots) {
    if (!seen.has(dot) && nowByDot.has(dot)) out.set(dot, mapHistoryRunLengths(undefined, nowByDot.get(dot)))
  }
  return out
}

async function flushHistoryRunLengths() {
  const waiters = new Map(runLengthWaiters)
  runLengthWaiters.clear()
  const dots = [...waiters.keys()]
  if (!dots.length) return
  try {
    const found = await readHistoryRunLengths(dots)
    for (const dot of dots) {
      const value = found.get(dot) || emptyHistoryRunLengths()
      runLengthCache.set(dot, value)
      for (const waiter of waiters.get(dot) || []) waiter(value)
    }
  } catch (err) {
    console.warn('Could not count inspection runs for the visible USDOTs:', err)
    for (const dot of dots) {
      for (const waiter of waiters.get(dot) || []) waiter(null)
    }
  }
}

/** Longest runs in the history file for one USDOT.
 *  Clean and violation runs keep the violation-total rule used by the stats boards.
 *  Vehicle and driver runs follow the OOS totals: a blank count is zero, matching the green bar.
 *  A day with no inspection is not a row. When several runs share a length, the one whose last
 *  inspection is latest is kept, then the one whose first inspection is latest.
 *  Visible list rows that ask together share one history read.
 *  Null means the query failed. */
export async function getHistoryRunLengths(dotNumber: number): Promise<HistoryRunLengths | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return null
  if (runLengthCache.has(cleanDot)) return runLengthCache.get(cleanDot) ?? null
  return new Promise((resolve) => {
    const list = runLengthWaiters.get(cleanDot) || []
    list.push(resolve)
    runLengthWaiters.set(cleanDot, list)
    scheduleRunLengthFlush()
  })
}

/** Consecutive clean inspections from the newest row in inspections_history.
 *  Clean means viol, oos, driver OOS, and vehicle OOS are all present and all zero.
 *  A blank count stops the run. Null return means the query failed, not a streak of zero. */
export async function getCurrentCleanStreak(dotNumber: number): Promise<number | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return null
  const { db, conn } = await getDuckDB()

  // Fast path: carrier_signals.parquet has current_clean_streak precalculated by harvest
  try {
    const signals = await signalsSource()
    if (signals) {
      const url = await resolveDataSource(db, 'carrier_signals.parquet')
      const cols = await availableColumns(conn, url)
      if (cols.has('current_clean_streak')) {
        const res = await queryDuckDB(`SELECT current_clean_streak FROM ${signals} WHERE dot = ${cleanDot}`)
        const row = res.toArray()[0] as { current_clean_streak?: number | null } | undefined
        if (row && row.current_clean_streak !== undefined) {
          return row.current_clean_streak != null ? Number(row.current_clean_streak) : 0
        }
      }
    }
  } catch (err) {
    console.warn(`Could not read precalculated clean streak for DOT ${cleanDot}, falling back to SQL:`, err)
  }

  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const historySource = `'${sqlLiteral(historyUrl)}'`
  const orderNewest = await runOrderNewestFirst(conn, historyUrl)
  try {
    const sql = `
      WITH ordered AS (
        SELECT row_number() OVER (ORDER BY ${orderNewest}) AS n,
          (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
            AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean
        FROM ${historySource}
        WHERE dot = ${cleanDot}
      )
      SELECT count(*)::INTEGER AS streak
      FROM ordered
      WHERE clean
        AND n < coalesce((SELECT min(n) FROM ordered WHERE NOT clean), 2147483647)
    `
    const res = await conn.query(sql)
    const row = res.toArray()[0] as { streak?: number } | undefined
    return row ? Number(row.streak) : 0
  } catch (err) {
    console.warn(`Could not count the clean inspection run for DOT ${cleanDot}:`, err)
    return null
  }
}/** Pooled OOS rates for the safety file the page opened.
 *  All out-of-service results of that kind divided by all inspections of that kind.
 *  This is not the 2009-2010 constant stored on each row. Null means the query failed. */
export interface SnapshotOosMarket {
  vehicleRate: number | null
  vehicleInsp: number
  driverRate: number | null
  driverInsp: number
  hazmatRate: number | null
  hazmatInsp: number
  inspTotal: number
  crashTotal: number
  /** Crashes per 100 inspections in this safety file. Null when the file has no inspections. */
  crashRate: number | null
}

/** The 100 companies with the most crashes, and the 100 with the most violations.
 *  Green is a whole-market score above zero. Holy is that score past HOLY_COW_POINTS.
 *  A company with one empty inspection row has no whole-market score.
 *  Null means the query failed. */
export interface HeavyCountGreens {
  leaders: number
  crashGreen: number
  crashHoly: number
  violGreen: number
  violHoly: number
}

let snapshotOosMarket: Promise<SnapshotOosMarket | null> | null = null

export function getSnapshotOosMarket(): Promise<SnapshotOosMarket | null> {
  if (!snapshotOosMarket) {
    snapshotOosMarket = loadSnapshotOosMarket().catch((err) => {
      snapshotOosMarket = null
      console.warn('Could not pool the snapshot OOS rates:', err)
      return null
    })
  }
  return snapshotOosMarket
}

let heavyCountGreens: Promise<HeavyCountGreens | null> | null = null

export function getHeavyCountGreens(): Promise<HeavyCountGreens | null> {
  if (!heavyCountGreens) {
    heavyCountGreens = loadHeavyCountGreens().catch((err) => {
      heavyCountGreens = null
      console.warn('Could not count green scores among the heaviest crash and violation counts:', err)
      return null
    })
  }
  return heavyCountGreens
}

async function loadHeavyCountGreens(): Promise<HeavyCountGreens> {
  const stats = await loadSnapshotStats()
  if (stats?.heavy) return stats.heavy
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const source = `'${sqlLiteral(safetyUrl)}'`
  const vehicle = filePointSql('vehicle_oos', 'vehicle_insp', 'vehicle_oos_rate', 'pool.vehicle_rate')
  const driver = filePointSql('driver_oos', 'driver_insp', 'driver_oos_rate', 'pool.driver_rate')
  const res = await queryDuckDB(`
    WITH pool AS (
      SELECT
        100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
        100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
      FROM ${source}
    ), scored AS (
      SELECT crash_total, viol_total, dot_number,
        CASE WHEN (${vehicle}) IS NULL OR (${driver}) IS NULL THEN NULL
             ELSE round(((${vehicle}) + (${driver})) / 2, 1) END AS mean_pts
      FROM ${source}
      CROSS JOIN pool
    ), ranked AS (
      SELECT mean_pts,
        row_number() OVER (ORDER BY crash_total DESC, dot_number ASC) AS crash_rank,
        row_number() OVER (ORDER BY viol_total DESC, dot_number ASC) AS viol_rank
      FROM scored
    )
    SELECT
      count(*) FILTER (WHERE crash_rank <= ${HEAVY_COUNT_LEADERS} AND mean_pts > 0)::INTEGER AS crash_green,
      count(*) FILTER (WHERE crash_rank <= ${HEAVY_COUNT_LEADERS} AND mean_pts > ${HOLY_COW_POINTS})::INTEGER AS crash_holy,
      count(*) FILTER (WHERE viol_rank <= ${HEAVY_COUNT_LEADERS} AND mean_pts > 0)::INTEGER AS viol_green,
      count(*) FILTER (WHERE viol_rank <= ${HEAVY_COUNT_LEADERS} AND mean_pts > ${HOLY_COW_POINTS})::INTEGER AS viol_holy
    FROM ranked
  `)
  const row = res.toArray()[0] as {
    crash_green?: number
    crash_holy?: number
    viol_green?: number
    viol_holy?: number
  } | undefined
  return {
    leaders: HEAVY_COUNT_LEADERS,
    crashGreen: Number(row?.crash_green || 0),
    crashHoly: Number(row?.crash_holy || 0),
    violGreen: Number(row?.viol_green || 0),
    violHoly: Number(row?.viol_holy || 0),
  }
}

async function loadSnapshotOosMarket(): Promise<SnapshotOosMarket> {
  // Harvest-computed first: this is a snapshot scalar, not a per-visitor query.
  const stats = await loadSnapshotStats()
  if (stats?.pool) return stats.pool
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const source = `'${sqlLiteral(safetyUrl)}'`
  const sql = `
    SELECT
      sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0)::DOUBLE AS vehicle_oos,
      sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0)::DOUBLE AS vehicle_insp,
      sum(driver_oos) FILTER (WHERE driver_insp > 0)::DOUBLE AS driver_oos,
      sum(driver_insp) FILTER (WHERE driver_insp > 0)::DOUBLE AS driver_insp,
      sum(hazmat_oos) FILTER (WHERE hazmat_insp > 0)::DOUBLE AS hazmat_oos,
      sum(hazmat_insp) FILTER (WHERE hazmat_insp > 0)::DOUBLE AS hazmat_insp,
      sum(insp_total)::DOUBLE AS insp_total,
      sum(crash_total)::DOUBLE AS crash_total
    FROM ${source}
  `
  const res = await conn.query(sql)
  const row = res.toArray()[0] as {
    vehicle_oos?: number
    vehicle_insp?: number
    driver_oos?: number
    driver_insp?: number
    hazmat_oos?: number
    hazmat_insp?: number
    insp_total?: number
    crash_total?: number
  } | undefined
  const vehicleInsp = Number(row?.vehicle_insp || 0)
  const driverInsp = Number(row?.driver_insp || 0)
  const hazmatInsp = Number(row?.hazmat_insp || 0)
  return {
    vehicleRate: vehicleInsp > 0 ? (Number(row?.vehicle_oos || 0) / vehicleInsp) * 100 : null,
    vehicleInsp,
    driverRate: driverInsp > 0 ? (Number(row?.driver_oos || 0) / driverInsp) * 100 : null,
    driverInsp,
    hazmatRate: hazmatInsp > 0 ? (Number(row?.hazmat_oos || 0) / hazmatInsp) * 100 : null,
    hazmatInsp,
    inspTotal: Number(row?.insp_total || 0),
    crashTotal: Number(row?.crash_total || 0),
    crashRate: Number(row?.insp_total || 0) > 0
      ? (Number(row?.crash_total || 0) / Number(row?.insp_total || 0)) * 100
      : null,
  }
}

export interface CategoryStopCounts {
  stops: number
  unsafe: number
  hos: number
  maint: number
  drugs: number
  hazmat: number
  fitness: number
}

function mapCategoryStops(row: Record<string, unknown> | undefined): CategoryStopCounts {
  return {
    stops: Number(row?.stops || 0),
    unsafe: Number(row?.unsafe || 0),
    hos: Number(row?.hos || 0),
    maint: Number(row?.maint || 0),
    drugs: Number(row?.drugs || 0),
    hazmat: Number(row?.hazmat || 0),
    fitness: Number(row?.fitness || 0),
  }
}

/** One roadside stop is one report. A category counts when any unit on that stop has that violation count above zero. */
function categoryStopSql(source: string, where: string, byDot: boolean): string {
  const head = byDot
    ? `SELECT dot,
      count(*)::INTEGER AS stops,`
    : `SELECT
      count(*)::INTEGER AS stops,`
  const tail = byDot ? 'GROUP BY dot' : ''
  return `
    WITH units AS (
      SELECT
        dot,
        coalesce(report_state, '') || '|' || coalesce(report_number, '') || '|' || coalesce(insp_date, '') AS stop_key,
        coalesce(unsafe_viol, 0) AS unsafe_viol,
        coalesce(fatigued_viol, 0) AS fatigued_viol,
        coalesce(vh_maint_viol, 0) AS vh_maint_viol,
        coalesce(subt_alcohol_viol, 0) AS subt_alcohol_viol,
        coalesce(hm_viol, 0) AS hm_viol,
        coalesce(dr_fitness_viol, 0) AS dr_fitness_viol
      FROM ${source}
      ${where}
    ),
    stops AS (
      SELECT dot, stop_key,
        max(CASE WHEN unsafe_viol > 0 THEN 1 ELSE 0 END) AS unsafe,
        max(CASE WHEN fatigued_viol > 0 THEN 1 ELSE 0 END) AS hos,
        max(CASE WHEN vh_maint_viol > 0 THEN 1 ELSE 0 END) AS maint,
        max(CASE WHEN subt_alcohol_viol > 0 THEN 1 ELSE 0 END) AS drugs,
        max(CASE WHEN hm_viol > 0 THEN 1 ELSE 0 END) AS hazmat,
        max(CASE WHEN dr_fitness_viol > 0 THEN 1 ELSE 0 END) AS fitness
      FROM units
      GROUP BY 1, 2
    )
    ${head}
      sum(unsafe)::INTEGER AS unsafe,
      sum(hos)::INTEGER AS hos,
      sum(maint)::INTEGER AS maint,
      sum(drugs)::INTEGER AS drugs,
      sum(hazmat)::INTEGER AS hazmat,
      sum(fitness)::INTEGER AS fitness
    FROM stops
    ${tail}
  `
}

let categoryPoolTask: Promise<CategoryStopCounts | null> | null = null

/** Pooled roadside stops for the six violation categories. Null when that parquet is absent. */
export function getCategoryPool(): Promise<CategoryStopCounts | null> {
  if (!categoryPoolTask) {
    categoryPoolTask = loadCategoryPool().catch((err) => {
      categoryPoolTask = null
      console.warn('Could not pool roadside violation stops:', err)
      return null
    })
  }
  return categoryPoolTask
}

let roadsideSourceTask: Promise<string | null> | null = null

async function roadsideSource(): Promise<string | null> {
  if (roadsideSourceTask) return roadsideSourceTask
  roadsideSourceTask = (async () => {
    const { db, conn } = await getDuckDB()
    const url = await resolveDataSource(db, 'roadside_units.parquet')
    if (!(await remoteParquetAvailable(url))) return null
    const source = `'${sqlLiteral(url)}'`
    const described = await queryDuckDB(`DESCRIBE SELECT * FROM ${source}`)
    const names = new Set(described.toArray().map((row: { column_name?: string }) => String(row.column_name)))
    if (!names.has('unsafe_viol') || !names.has('report_number')) return null
    return source
  })().catch((err) => {
    roadsideSourceTask = null
    throw err
  })
  return roadsideSourceTask
}

async function loadCategoryPoolFromJson(): Promise<CategoryStopCounts | null> {
  try {
    const res = await fetch(siteUrl('data/category_pool.json'), { cache: 'no-cache' })
    if (!res.ok) return null
    const body = await res.json() as Record<string, unknown>
    const stops = Number(body.stops)
    if (!Number.isFinite(stops) || stops < 1) return null
    return mapCategoryStops(body)
  } catch {
    return null
  }
}

async function loadCategoryPool(): Promise<CategoryStopCounts | null> {
  // Prefer the tiny published pool. A live scan of roadside_units is ~145MB and blocks the desk.
  const published = await loadCategoryPoolFromJson()
  if (published) return published
  const source = await roadsideSource()
  if (!source) return null
  const { conn } = await getDuckDB()
  const res = await conn.query(categoryStopSql(source, 'WHERE dot > 0', false))
  return mapCategoryStops(res.toArray()[0] as Record<string, unknown> | undefined)
}

/** Stop counts for the listed USDOTs. Missing dots are absent from the map. */
export async function getCategoryHits(dots: number[]): Promise<Map<number, CategoryStopCounts>> {
  const ids = [...new Set(dots.map(dot => Math.floor(Number(dot))).filter(dot => dot > 0))]
  const out = new Map<number, CategoryStopCounts>()
  if (!ids.length) return out
  // Harvest-computed per-DOT stops first. The roadside fallback scans ~145MB.
  const signals = await signalsSource()
  if (signals) {
    const { conn } = await getDuckDB()
    const res = await queryDuckDB(`
      SELECT dot, cat_stops, cat_unsafe, cat_hos, cat_maint, cat_drugs, cat_hazmat, cat_fitness
      FROM ${signals}
      WHERE dot IN (${ids.join(',')})
    `)
    for (const row of res.toArray() as Array<Record<string, unknown>>) {
      const dot = Number(row.dot)
      // A row with no stops is a carrier with no roadside row: absent, not zero.
      if (dot > 0 && row.cat_stops != null) {
        out.set(dot, mapCategoryStops({
          stops: row.cat_stops,
          unsafe: row.cat_unsafe,
          hos: row.cat_hos,
          maint: row.cat_maint,
          drugs: row.cat_drugs,
          hazmat: row.cat_hazmat,
          fitness: row.cat_fitness,
        }))
      }
    }
    return out
  }
  const source = await roadsideSource()
  if (!source) return out
  const { conn } = await getDuckDB()
  const res = await conn.query(categoryStopSql(source, `WHERE dot IN (${ids.join(',')})`, true))
  for (const row of res.toArray() as Array<Record<string, unknown>>) {
    const dot = Number(row.dot)
    if (dot > 0) out.set(dot, mapCategoryStops(row))
  }
  return out
}

/** Distinct 17-character unit VINs per USDOT, harvest-computed.
 *  Null when this generation carries no signals file; the caller then falls back. */
export async function getVinSeenCounts(dots: number[]): Promise<Map<number, number> | null> {
  const signals = await signalsSource()
  if (!signals) return null
  const ids = [...new Set(dots.map(dot => Math.floor(Number(dot))).filter(dot => dot > 0))]
  const out = new Map<number, number>()
  if (!ids.length) return out
  const { conn } = await getDuckDB()
  const res = await queryDuckDB(`
    SELECT dot, vin_seen FROM ${signals} WHERE dot IN (${ids.join(',')})
  `)
  for (const row of res.toArray() as Array<Record<string, unknown>>) {
    const dot = Number(row.dot)
    if (dot > 0 && row.vin_seen != null) out.set(dot, Number(row.vin_seen))
  }
  return out
}

/** Roadside row date window, e.g. "2024-10-30 through 2026-10-29". Empty when unknown. */
export async function getRoadsideWindow(): Promise<string> {
  const stats = await loadSnapshotStats()
  const min = stats?.vin?.minDate
  const max = stats?.vin?.maxDate
  return min && max ? `${min} through ${max}` : ''
}

export interface StreakBoardRow {
  rank: number
  dot: number
  name: string
  subtext: string
  value: number
  metricLabel: string
  st: string
  /** Carriers that share this distinct step. 1 when the step is unique. */
  tied?: number
}

/** Fallback only: one scan of the history file, kept for the session. Used when this
 *  generation carries no carrier_signals.parquet. Newer snapshots read the harvest's
 *  run columns instead and never build this table. */
let runTableTask: Promise<boolean> | null = null
let runTableReady = false
let signalsReady = false
const runReadyListeners = new Set<() => void>()

function fireRunReady() {
  for (const fn of runReadyListeners) fn()
  runReadyListeners.clear()
}

/** True when run places can be answered: harvest signals, or the fallback table. */
export function historyRunsReady(): boolean {
  // Start the probe on first ask; the answer arrives through whenHistoryRunsReady.
  if (!signalsReady && !runTableReady) void signalsSource()
  return signalsReady || runTableReady
}

/** Fires immediately when run places are answerable, otherwise when they become answerable. */
export function whenHistoryRunsReady(fn: () => void): () => void {
  if (historyRunsReady()) {
    fn()
    return () => {}
  }
  runReadyListeners.add(fn)
  return () => { runReadyListeners.delete(fn) }
}

async function buildRunTable(): Promise<boolean> {
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const history = `'${sqlLiteral(historyUrl)}'`
  const order = await runOrder(conn, historyUrl)
  await queryDuckDB(`
    CREATE OR REPLACE TEMP TABLE run_best AS
    WITH ordered AS (
      SELECT dot,
        row_number() OVER (PARTITION BY dot ORDER BY ${order}) AS n,
        (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
          AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean,
        (viol IS NOT NULL AND viol > 0) AS has_viol,
        (coalesce(v_oos, 0) = 0) AS vclear,
        (coalesce(d_oos, 0) = 0) AS dclear
      FROM ${history}
    ),
    tagged AS (
      SELECT dot, 'clean' AS kind, n - row_number() OVER (PARTITION BY dot ORDER BY n) AS grp FROM ordered WHERE clean
      UNION ALL
      SELECT dot, 'violation', n - row_number() OVER (PARTITION BY dot ORDER BY n) FROM ordered WHERE has_viol
      UNION ALL
      SELECT dot, 'vclear', n - row_number() OVER (PARTITION BY dot ORDER BY n) FROM ordered WHERE vclear
      UNION ALL
      SELECT dot, 'dclear', n - row_number() OVER (PARTITION BY dot ORDER BY n) FROM ordered WHERE dclear
    )
    SELECT dot, kind, max(cnt)::INTEGER AS streak FROM (
      SELECT dot, kind, count(*)::INTEGER AS cnt FROM tagged GROUP BY dot, kind, grp
    ) GROUP BY dot, kind
  `)
  runTableReady = true
  fireRunReady()
  return true
}

/** Fallback only. Builds the per-USDOT run table once for a snapshot without signals. */
export function ensureHistoryRuns(): Promise<boolean> {
  if (!runTableTask) {
    runTableTask = buildRunTable().catch((err) => {
      runTableTask = null
      runTableReady = false
      console.warn('Could not rank inspection runs:', err)
      return false
    })
  }
  return runTableTask
}

export interface RunPlace {
  place: number
  carriers: number
}

export interface ClearRunPlaces {
  vehicle: RunPlace | null
  driver: RunPlace | null
}

const runPlaceCache = new Map<number, ClearRunPlaces>()
const runPlaceWaiters = new Map<number, Array<(value: ClearRunPlaces) => void>>()
let runPlaceTimer: ReturnType<typeof setTimeout> | null = null
let runPlaceFlush: Promise<void> = Promise.resolve()

function scheduleClearRunPlaceFlush() {
  if (runPlaceTimer) return
  runPlaceTimer = setTimeout(() => {
    runPlaceTimer = null
    runPlaceFlush = runPlaceFlush.then(flushClearRunPlaces, flushClearRunPlaces)
  }, 40)
}

function mapClearRunPlaces(rows: Array<Record<string, unknown>>, dots: number[]): Map<number, ClearRunPlaces> {
  const out = new Map<number, ClearRunPlaces>()
  for (const dot of dots) out.set(dot, { vehicle: null, driver: null })
  for (const row of rows) {
    const dot = Number(row.dot)
    const entry = out.get(dot)
    if (!entry) continue
    if (row.v_place != null && row.v_carriers != null) {
      entry.vehicle = { place: Number(row.v_place), carriers: Number(row.v_carriers) }
    }
    if (row.d_place != null && row.d_carriers != null) {
      entry.driver = { place: Number(row.d_place), carriers: Number(row.d_carriers) }
    }
  }
  return out
}

/** Places of the longest clear runs for a set of USDOTs in one read.
 *  Place 1 is the longest run in the history file; ties share the place.
 *  Null per kind means the run data is not available or this USDOT has no such run. */
async function readClearRunPlaces(dots: number[]): Promise<Map<number, ClearRunPlaces>> {
  const signals = await signalsSource()
  if (signals) {
    const { conn } = await getDuckDB()
    const values = dots.map(dot => `(${dot})`).join(', ')
    const res = await queryDuckDB(`
      WITH v AS (
        SELECT dot, rank() OVER (ORDER BY run_vclear DESC)::INTEGER AS place,
          count(*) OVER ()::INTEGER AS carriers
        FROM ${signals} WHERE run_vclear IS NOT NULL
      ),
      d AS (
        SELECT dot, rank() OVER (ORDER BY run_dclear DESC)::INTEGER AS place,
          count(*) OVER ()::INTEGER AS carriers
        FROM ${signals} WHERE run_dclear IS NOT NULL
      )
      SELECT x.dot,
        v.place AS v_place, v.carriers AS v_carriers,
        d.place AS d_place, d.carriers AS d_carriers
      FROM (VALUES ${values}) AS x(dot)
      LEFT JOIN v ON v.dot = x.dot
      LEFT JOIN d ON d.dot = x.dot
    `)
    return mapClearRunPlaces(res.toArray() as Array<Record<string, unknown>>, dots)
  }
  if (!await ensureHistoryRuns()) {
    const out = new Map<number, ClearRunPlaces>()
    for (const dot of dots) out.set(dot, { vehicle: null, driver: null })
    return out
  }
  const { conn } = await getDuckDB()
  const values = dots.map(dot => `(${dot})`).join(', ')
  const res = await queryDuckDB(`
    WITH v AS (
      SELECT dot, rank() OVER (ORDER BY streak DESC)::INTEGER AS place,
        count(*) OVER ()::INTEGER AS carriers
      FROM run_best WHERE kind = 'vclear'
    ),
    d AS (
      SELECT dot, rank() OVER (ORDER BY streak DESC)::INTEGER AS place,
        count(*) OVER ()::INTEGER AS carriers
      FROM run_best WHERE kind = 'dclear'
    )
    SELECT x.dot,
      v.place AS v_place, v.carriers AS v_carriers,
      d.place AS d_place, d.carriers AS d_carriers
    FROM (VALUES ${values}) AS x(dot)
    LEFT JOIN v ON v.dot = x.dot
    LEFT JOIN d ON d.dot = x.dot
  `)
  return mapClearRunPlaces(res.toArray() as Array<Record<string, unknown>>, dots)
}

async function flushClearRunPlaces() {
  const waiters = new Map(runPlaceWaiters)
  runPlaceWaiters.clear()
  const dots = [...waiters.keys()]
  if (!dots.length) return
  let found: Map<number, ClearRunPlaces> | null = null
  try {
    found = await readClearRunPlaces(dots)
  } catch (err) {
    console.warn('Could not place the clear runs for the visible USDOTs:', err)
  }
  for (const dot of dots) {
    const value = found?.get(dot) ?? { vehicle: null, driver: null }
    if (found) runPlaceCache.set(dot, value)
    for (const waiter of waiters.get(dot) || []) waiter(value)
  }
}

/** Places of this USDOT's longest clear runs. Visible list rows that ask together share one read. */
export function getClearRunPlaces(dotNumber: number): Promise<ClearRunPlaces> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return Promise.resolve({ vehicle: null, driver: null })
  const cached = runPlaceCache.get(dot)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve) => {
    const list = runPlaceWaiters.get(dot) || []
    list.push(resolve)
    runPlaceWaiters.set(dot, list)
    scheduleClearRunPlaceFlush()
  })
}

async function describeSource(conn: { query: (sql: string) => Promise<{ toArray: () => unknown[] }> }, source: string): Promise<Set<string>> {
  const res = await queryDuckDB(`DESCRIBE SELECT * FROM ${source}`)
  return new Set<string>((res.toArray() as Array<{ column_name?: string }>).map(row => String(row.column_name)))
}

async function standoutStreakBoards(signalsSql: string): Promise<{
  clean: StreakBoardRow[]
  violation: StreakBoardRow[]
  vehicleClear: StreakBoardRow[]
  driverClear: StreakBoardRow[]
}> {
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const safety = `'${sqlLiteral(safetyUrl)}'`
  const details = `'${sqlLiteral(detailsUrl)}'`
  const res = await queryDuckDB(`
    WITH names AS (${profileNamesSql(details)}),
    insp AS (
      SELECT dot_number AS dot, max(last_insp_date) AS last_insp
      FROM ${safety} GROUP BY 1
    ),
    long AS (
      SELECT dot, 'clean' AS kind, run_clean AS value, run_dclear FROM ${signalsSql} WHERE run_clean IS NOT NULL
      UNION ALL
      SELECT dot, 'violation', run_violation, run_dclear FROM ${signalsSql} WHERE run_violation IS NOT NULL
      UNION ALL
      SELECT dot, 'vclear', run_vclear, run_dclear FROM ${signalsSql} WHERE run_vclear IS NOT NULL
      UNION ALL
      SELECT dot, 'dclear', run_dclear AS value, run_dclear FROM ${signalsSql} WHERE run_dclear IS NOT NULL
    ),
    scored AS (
      SELECT l.kind, l.value, l.dot, n.name, n.city, n.st, i.last_insp, l.run_dclear
      FROM long l
      LEFT JOIN names n ON n.dot = l.dot
      LEFT JOIN insp i ON i.dot = l.dot
    ),
    heads AS (
      SELECT kind, value, dot, name, city, st, tied, last_insp, run_dclear FROM (
        SELECT kind, value, dot, name, city, st, last_insp, run_dclear,
          count(*) OVER (PARTITION BY kind, value) AS tied,
          row_number() OVER (PARTITION BY kind, value ORDER BY ${STANDOUT_ORDER}) AS rn
        FROM scored
      ) WHERE rn = 1
    )
    SELECT * FROM heads
  `)
  const clean: StreakBoardRow[] = []
  const violation: StreakBoardRow[] = []
  const vehicleClear: StreakBoardRow[] = []
  const driverClear: StreakBoardRow[] = []
  const buckets: Record<string, StreakBoardRow[]> = { clean, violation, vclear: vehicleClear, dclear: driverClear }
  const grouped = new Map<string, Array<{ dot?: number; name?: string; city?: string; st?: string; tied?: number; last_insp?: unknown; run_dclear?: unknown; value?: number }>>()
  for (const row of res.toArray() as Array<{ kind?: string; value?: number; dot?: number; name?: string; city?: string; st?: string; tied?: number; last_insp?: unknown; run_dclear?: unknown }>) {
    const kind = String(row.kind || '')
    const list = grouped.get(kind) || []
    list.push(row)
    grouped.set(kind, list)
  }
  for (const [kind, list] of grouped) {
    const bucket = buckets[kind]
    if (!bucket) continue
    list.sort((a, b) => Number(b.value || 0) - Number(a.value || 0) || Number(a.dot || 0) - Number(b.dot || 0))
    const shown = list.slice(0, 100)
    shown.forEach((row, index) => bucket.push(mapStandoutRow(row, index, Number(row.value || 0), RUN_LABEL[kind] || kind)))
  }
  return { clean, violation, vehicleClear, driverClear }
}

const RUN_LABEL: Record<string, string> = {
  clean: 'clean inspections in a row',
  violation: 'inspections with a violation in a row',
  vclear: 'history rows in a row without vehicle OOS',
  dclear: 'history rows in a row without driver OOS',
}

function publishedStreakBoards(stats: SnapshotStats | null): {
  clean: StreakBoardRow[]
  violation: StreakBoardRow[]
  vehicleClear: StreakBoardRow[]
  driverClear: StreakBoardRow[]
} | null {
  if (!stats?.runs?.boards) return null
  const boards = stats.runs.boards
  return {
    clean: (boards.clean ?? []).map(withTied),
    violation: (boards.violation ?? []).map(withTied),
    vehicleClear: (boards.vclear ?? []).map(withTied),
    driverClear: (boards.dclear ?? []).map(withTied),
  }
}

/** Longest consecutive runs in the inspection history file, one row per distinct length.
 *  Clean: viol, oos, driver OOS, and vehicle OOS are all present and all zero.
 *  Violation run: viol is present and greater than zero.
 *  Vehicle-clear and driver-clear: a blank OOS count counts as zero.
 *  The name on a length follows STANDOUT_ORDER. Null means the query failed. */
export async function getStreakBoards(): Promise<{
  clean: StreakBoardRow[]
  violation: StreakBoardRow[]
  vehicleClear: StreakBoardRow[]
  driverClear: StreakBoardRow[]
} | null> {
  const published = publishedStreakBoards(await loadSnapshotStats())
  if (published && (published.clean.length || published.violation.length || published.vehicleClear.length || published.driverClear.length)) {
    return published
  }
  const signals = await signalsSource()
  if (signals) {
    const { conn } = await getDuckDB()
    const columns = await describeSource(conn, signals)
    if (['run_clean', 'run_violation', 'run_vclear', 'run_dclear'].every(name => columns.has(name))) {
      try {
        return await standoutStreakBoards(signals)
      } catch (err) {
        console.warn('Could not name streak steps:', err)
        const published = publishedStreakBoards(await loadSnapshotStats())
        if (published) return published
      }
    }
  }
  if (!await ensureHistoryRuns()) return null
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const details = `'${sqlLiteral(detailsUrl)}'`
  const sql = `
    WITH ranked AS (
      SELECT kind, streak, dot FROM (
        SELECT kind, streak, dot,
          row_number() OVER (PARTITION BY kind ORDER BY streak DESC, dot ASC) AS rk
        FROM run_best
        WHERE kind IN ('clean', 'violation', 'vclear', 'dclear')
      ) WHERE rk <= 100
    )
    SELECT r.kind, r.streak, r.dot, c.name, c.city, c.st
    FROM ranked r
    LEFT JOIN ${details} c ON c.dot = r.dot
    ORDER BY r.kind, r.streak DESC, r.dot
  `
  try {
    const res = await conn.query(sql)
    const clean: StreakBoardRow[] = []
    const violation: StreakBoardRow[] = []
    const vehicleClear: StreakBoardRow[] = []
    const driverClear: StreakBoardRow[] = []
    const buckets: Record<string, StreakBoardRow[]> = { clean, violation, vclear: vehicleClear, dclear: driverClear }
    for (const row of res.toArray() as Array<{ kind?: string; streak?: number; dot?: number; name?: string; city?: string; st?: string }>) {
      const kind = String(row.kind || '')
      const bucket = buckets[kind]
      if (!bucket) continue
      const dot = Number(row.dot)
      const city = String(row.city || '').trim()
      const st = String(row.st || '').trim()
      const loc = [city, st].filter(Boolean).join(', ')
      bucket.push({
        rank: bucket.length + 1,
        dot,
        name: String(row.name || '').trim() || '(NAME NOT ON FILE)',
        subtext: `USDOT ${dot}${loc ? ` · ${loc}` : ''}`,
        value: Number(row.streak || 0),
        metricLabel: RUN_LABEL[kind] || 'history rows in a row',
        st,
      })
    }
    return { clean, violation, vehicleClear, driverClear }
  } catch (err) {
    console.warn('Could not rank inspection runs:', err)
    return null
  }
}

/** Who is named when many carriers share one step.
 *  A legal name, then the latest inspection in the safety file, then the longest
 *  driver-clear run, then the lowest USDOT. The number is only the last key. */
const STANDOUT_ORDER = `CASE WHEN nullif(trim(name), '') IS NOT NULL AND name <> '(NAME NOT ON FILE)' THEN 0 ELSE 1 END, last_insp DESC NULLS LAST, run_dclear DESC NULLS LAST, dot ASC`

function profileNamesSql(details: string): string {
  return `SELECT dot, name, city, st FROM (
    SELECT dot, name, city, st,
      row_number() OVER (
        PARTITION BY dot
        ORDER BY CASE status WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,
          mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
      ) AS rn
    FROM ${details}
    WHERE status IN ('A', 'P')
  ) WHERE rn = 1`
}

function formatInspDate(value: unknown): string {
  const text = String(value ?? '').trim()
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
  return text
}

function standoutSubtext(dot: number, loc: string, tied: number, label: string, lastInsp: unknown, driverRun: unknown): string {
  const parts = [`USDOT ${dot}`]
  if (loc) parts.push(loc)
  const date = formatInspDate(lastInsp)
  if (date) parts.push(`last inspection ${date}`)
  const run = Number(driverRun)
  if (Number.isFinite(run) && run > 0) parts.push(`driver run ${run.toLocaleString('en-US')}`)
  if (tied > 1) parts.push(`${tied.toLocaleString('en-US')} share this ${label}`)
  return parts.join(' · ')
}

function tiedFromSubtext(subtext: string | undefined, tied?: number): number {
  const stored = Number(tied)
  if (Number.isFinite(stored) && stored >= 1) return stored
  const match = String(subtext || '').match(/([\d,]+) share this /)
  if (!match) return 1
  const parsed = Number((match[1] || '').replace(/,/g, ''))
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
}

function withTied(row: StreakBoardRow): StreakBoardRow {
  return { ...row, tied: tiedFromSubtext(row.subtext, row.tied) }
}

function mapStandoutRow(
  row: { dot?: number; name?: string; city?: string; st?: string; tied?: number; last_insp?: unknown; run_dclear?: unknown },
  index: number,
  value: number,
  label: string,
): StreakBoardRow {
  const dot = Number(row.dot)
  const city = String(row.city || '').trim()
  const st = String(row.st || '').trim()
  const loc = [city, st].filter(Boolean).join(', ')
  return {
    rank: index + 1,
    dot,
    name: String(row.name || '').trim() || '(NAME NOT ON FILE)',
    subtext: standoutSubtext(dot, loc, Number(row.tied || 1), label, row.last_insp, row.run_dclear),
    value,
    metricLabel: label,
    st,
    tied: Number(row.tied || 1),
  }
}

/** Top 100 distinct AVG steps. Both the vehicle row and the driver row must exist.
 *  The arithmetic matches filePoints(). The name on a step follows STANDOUT_ORDER.
 *  Null means the query failed. */
let meanFilePointsBoardCache: { url: string; rows: StreakBoardRow[] } | null = null

export async function getMeanFilePointsBoard(): Promise<StreakBoardRow[] | null> {
  const published = (await loadSnapshotStats())?.file_points?.board
  if (Array.isArray(published) && published.length) return published.map(withTied)
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const signals = await signalsSource()
  const cacheKey = `${safetyUrl}|${signals || ''}|standout`
  if (meanFilePointsBoardCache?.url === cacheKey) return meanFilePointsBoardCache.rows
  const safety = `'${sqlLiteral(safetyUrl)}'`
  const details = `'${sqlLiteral(detailsUrl)}'`
  const signalColumns = signals ? await describeSource(conn, signals) : new Set<string>()
  const vehicle = filePointSql('s.vehicle_oos', 's.vehicle_insp', 's.vehicle_oos_rate', 'pool.vehicle_rate')
  const driver = filePointSql('s.driver_oos', 's.driver_insp', 's.driver_oos_rate', 'pool.driver_rate')
  const heads = `
    heads AS (
      SELECT points, dot, name, city, st, tied, last_insp, run_dclear FROM (
        SELECT points, dot, name, city, st, last_insp, run_dclear,
          count(*) OVER (PARTITION BY points) AS tied,
          row_number() OVER (PARTITION BY points ORDER BY ${STANDOUT_ORDER}) AS rn
        FROM scored
      ) WHERE rn = 1
    )
    SELECT * FROM heads ORDER BY points DESC LIMIT 100`
  let sql: string
  if (signals && signalColumns.has('fp_avg')) {
    const run = signalColumns.has('run_dclear') ? 'g.run_dclear' : 'CAST(NULL AS INTEGER)'
    sql = `
      WITH names AS (${profileNamesSql(details)}),
      insp AS (
        SELECT dot_number AS dot, max(last_insp_date) AS last_insp
        FROM ${safety} GROUP BY 1
      ),
      scored AS (
        SELECT g.dot, g.fp_avg AS points, n.name, n.city, n.st, i.last_insp, ${run} AS run_dclear
        FROM ${signals} g
        LEFT JOIN names n ON n.dot = g.dot
        LEFT JOIN insp i ON i.dot = g.dot
        WHERE g.fp_avg IS NOT NULL
      ),
      ${heads}`
  } else {
    const runJoin = signals && signalColumns.has('run_dclear') ? `LEFT JOIN ${signals} g ON g.dot = s.dot_number` : ''
    const run = signals && signalColumns.has('run_dclear') ? 'g.run_dclear' : 'CAST(NULL AS INTEGER)'
    sql = `
      WITH pool AS (
        SELECT
          100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
          100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
        FROM ${safety}
      ), names AS (${profileNamesSql(details)}),
      base AS (
        SELECT s.dot_number AS dot, ${vehicle} AS vp, ${driver} AS dp, n.name, n.city, n.st,
          s.last_insp_date AS last_insp, ${run} AS run_dclear
        FROM ${safety} s
        CROSS JOIN pool
        LEFT JOIN names n ON n.dot = s.dot_number
        ${runJoin}
      ),
      scored AS (
        SELECT dot, round((vp + dp) / 2, 1) AS points, name, city, st, last_insp, run_dclear
        FROM base
        WHERE vp IS NOT NULL AND dp IS NOT NULL
      ),
      ${heads}`
  }
  try {
    const res = await conn.query(sql)
    const rows = (res.toArray() as Array<{ dot?: number; points?: number; name?: string; city?: string; st?: string; tied?: number; last_insp?: unknown; run_dclear?: unknown }>).map((row, index) =>
      mapStandoutRow(row, index, Number(row.points || 0), 'AVG'))
    meanFilePointsBoardCache = { url: cacheKey, rows }
    return rows
  } catch (err) {
    console.warn('Could not rank AVG:', err)
    const stats = await loadSnapshotStats()
    return stats?.file_points?.board?.map(withTied) ?? null
  }
}

export interface MeanFilePointPlace {
  place: number
  carriers: number
  points: number
  /** How many carriers share this place. 1 when the place is unique. */
  tied: number
}

export interface CategoryGapBoard {
  id: string
  rows: StreakBoardRow[]
  min: number
  max: number
  mean: number
  /** Carriers on the highest step. */
  topTied: number
}

const GAP_BOARD_KEYS = ['unsafe', 'crash', 'hos', 'maint', 'drugs', 'hazmat', 'fitness'] as const

function gapExpr(hits: string, denom: string, rate: string): string {
  const share = `CASE WHEN ${denom} >= 5 THEN 100.0 * coalesce(${hits}, 0) / ${denom} ELSE 100.0 * (coalesce(${hits}, 0) + (5 - ${denom}) * (${rate} / 100.0)) / 5 END`
  return `CASE WHEN ${denom} IS NULL OR ${denom} < 1 THEN NULL ELSE round((${rate} - (${share})) * 10) / 10 END`
}

function sqlNum(value: number): string {
  if (!Number.isFinite(value)) throw new Error('Category pool rate is not a number')
  return String(value)
}

/** Top 100 distinct values of each category gap. Highest gap first.
 *  The arithmetic matches categoryGap(): pool share minus this company's share,
 *  with the same floor of 5. A filing of 100 or more power units is left off
 *  when distinct VINs seen are under 1 percent of that filing and vehicle
 *  inspections are under 10 percent of it, the same blank as the row.
 *  The name on a step follows STANDOUT_ORDER.
 *  min, max, and mean describe these 100 steps. Null means the query failed. */
let categoryGapBoardCache: { key: string; boards: CategoryGapBoard[] } | null = null

export async function getCategoryGapBoards(): Promise<CategoryGapBoard[] | null> {
  const published = (await loadSnapshotStats())?.gaps
  if (Array.isArray(published) && published.length) {
    return published.map(board => ({
      ...board,
      rows: (board.rows || []).map(withTied)
    }))
  }
  const pool = await getCategoryPool()
  const market = await loadSnapshotOosMarket()
  const signals = await signalsSource()
  if (!pool || !signals || market.crashRate == null) return null
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const cacheKey = `${signals}|${safetyUrl}|${pool.stops}|${market.crashRate}|standout`
  if (categoryGapBoardCache?.key === cacheKey) return categoryGapBoardCache.boards
  const rates: Record<(typeof GAP_BOARD_KEYS)[number], string> = {
    unsafe: sqlNum((100 * pool.unsafe) / pool.stops),
    hos: sqlNum((100 * pool.hos) / pool.stops),
    maint: sqlNum((100 * pool.maint) / pool.stops),
    drugs: sqlNum((100 * pool.drugs) / pool.stops),
    hazmat: sqlNum((100 * pool.hazmat) / pool.stops),
    fitness: sqlNum((100 * pool.fitness) / pool.stops),
    crash: sqlNum(market.crashRate),
  }
  const gapColumns = GAP_BOARD_KEYS.map(key => {
    const hits = key === 'crash' ? 'crash_total' : `cat_${key}`
    const denom = key === 'crash' ? 'insp_total' : 'cat_stops'
    return `CASE WHEN confirmed THEN ${gapExpr(hits, denom, rates[key])} ELSE NULL END AS gap_${key}`
  }).join(',\n        ')
  const arms = GAP_BOARD_KEYS.map(key => `
      SELECT '${key}' AS kind, gap, tied, dot FROM (
        SELECT gap, tied, dot, row_number() OVER (ORDER BY gap DESC) AS step FROM (
          SELECT gap_${key} AS gap, count(*)::INTEGER AS tied,
            min(dot) FILTER (WHERE pick = 1) AS dot
          FROM (
            SELECT gap_${key}, dot,
              row_number() OVER (
                PARTITION BY gap_${key}
                ORDER BY ${STANDOUT_ORDER}
              ) AS pick
            FROM gap_scored
            WHERE gap_${key} IS NOT NULL
          )
          GROUP BY gap_${key}
        )
      ) WHERE step <= 100`).join('\n      UNION ALL')
  try {
    await queryDuckDB(`
      CREATE OR REPLACE TEMP TABLE gap_scored AS
      WITH details AS (
        SELECT dot, name, city, st, power_units FROM (
          SELECT dot, name, city, st, power_units,
            row_number() OVER (
              PARTITION BY dot
              ORDER BY CASE status WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,
                mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
            ) AS rn
          FROM '${sqlLiteral(detailsUrl)}'
          WHERE status IN ('A', 'P')
        ) WHERE rn = 1
      ),
      safety_one AS (
        SELECT dot, insp_total, crash_total, vehicle_insp FROM (
          SELECT dot_number AS dot, insp_total, crash_total, vehicle_insp,
            row_number() OVER (PARTITION BY dot_number ORDER BY dot_number) AS rn
          FROM '${sqlLiteral(safetyUrl)}'
        ) WHERE rn = 1
      ),
      universe AS (
        SELECT dot_number AS dot FROM '${sqlLiteral(safetyUrl)}'
        UNION
        SELECT dot FROM ${signals}
      )
      SELECT
        dot, name, city, st, last_insp, run_dclear,
        ${gapColumns}
      FROM (
        SELECT
          u.dot,
          d.name,
          d.city,
          d.st,
          i.last_insp,
          s.run_dclear,
          f.insp_total,
          f.crash_total,
          s.cat_stops,
          s.cat_unsafe,
          s.cat_hos,
          s.cat_maint,
          s.cat_drugs,
          s.cat_hazmat,
          s.cat_fitness,
          NOT (
            coalesce(d.power_units, 0) >= 100
            AND coalesce(s.vin_seen, 0) * 100 < coalesce(d.power_units, 0)
            AND coalesce(f.vehicle_insp, 0) * 10 < coalesce(d.power_units, 0)
          ) AS confirmed
        FROM universe u
        JOIN details d ON d.dot = u.dot
        LEFT JOIN safety_one f ON f.dot = u.dot
        LEFT JOIN (
          SELECT dot_number AS dot, max(last_insp_date) AS last_insp
          FROM '${sqlLiteral(safetyUrl)}'
          GROUP BY 1
        ) i ON i.dot = u.dot
        LEFT JOIN ${signals} s ON s.dot = u.dot
      )
    `)
    const res = await queryDuckDB(`
      WITH heads AS (${arms})
      SELECT h.kind, h.gap, h.tied, h.dot, d.name, d.city, d.st, d.last_insp, d.run_dclear
      FROM heads h
      LEFT JOIN gap_scored d ON d.dot = h.dot
    `)
    const buckets = new Map<string, StreakBoardRow[]>()
    const tieByStep = new Map<string, number>()
    for (const key of GAP_BOARD_KEYS) buckets.set(key, [])
    for (const row of res.toArray() as Array<{ kind?: string; dot?: number; gap?: number; tied?: number; name?: string; city?: string; st?: string; last_insp?: unknown; run_dclear?: unknown }>) {
      const kind = String(row.kind || '')
      const bucket = buckets.get(kind)
      if (!bucket) continue
      const gap = Number(row.gap || 0)
      const tied = Number(row.tied || 0)
      tieByStep.set(`${kind}:${gap}`, tied)
      const item = mapStandoutRow(row, bucket.length, gap, 'gap')
      item.metricLabel = 'points versus the pool'
      bucket.push(item)
    }
    const boards = GAP_BOARD_KEYS.map(key => {
      const rows = (buckets.get(key) || []).sort((a, b) => b.value - a.value || a.dot - b.dot).map((row, index) => ({ ...row, rank: index + 1 }))
      const values = rows.map(row => row.value)
      const sum = values.reduce((total, value) => total + value, 0)
      const topValue = rows[0]?.value
      const topTied = topValue == null ? 0 : tieByStep.get(`${key}:${topValue}`) || 1
      return {
        id: `gap_${key}`,
        rows,
        min: values.length ? Math.min(...values) : 0,
        max: values.length ? Math.max(...values) : 0,
        mean: values.length ? Math.round((sum / values.length) * 10) / 10 : 0,
        topTied,
      }
    })
    categoryGapBoardCache = { key: cacheKey, boards }
    return boards
  } catch (err) {
    console.warn('Could not rank category gaps:', err)
    return null
  }
}

/** Places 1–1000 by AVG. Same order as getMeanFilePointsBoard: highest average, then USDOT. */
let meanFilePointTopCache: { url: string; rows: Map<number, MeanFilePointPlace> } | null = null

export async function getMeanFilePointTop(): Promise<Map<number, MeanFilePointPlace> | null> {
  // Harvest-computed ranking head first: 1000 rows of JSON instead of a full safety scan.
  const stats = await loadSnapshotStats()
  if (stats?.file_points?.top) {
    const rows = new Map<number, MeanFilePointPlace>()
    for (const row of stats.file_points.top) {
      const dot = Number(row.dot)
      const place = Number(row.place)
      if (!dot || !place) continue
      rows.set(dot, { place, carriers: Number(stats.file_points.carriers || 0), points: Number(row.points || 0), tied: Number(row.tied || 1) })
    }
    return rows
  }
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  if (meanFilePointTopCache?.url === safetyUrl) return meanFilePointTopCache.rows
  const safety = `'${sqlLiteral(safetyUrl)}'`
  const vehicle = filePointSql('s.vehicle_oos', 's.vehicle_insp', 's.vehicle_oos_rate', 'pool.vehicle_rate')
  const driver = filePointSql('s.driver_oos', 's.driver_insp', 's.driver_oos_rate', 'pool.driver_rate')
  try {
    const res = await queryDuckDB(`
      WITH pool AS (
        SELECT
          100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
          100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
        FROM ${safety}
      ), scored AS (
        SELECT s.dot_number AS dot, ${vehicle} AS vp, ${driver} AS dp
        FROM ${safety} s
        CROSS JOIN pool
      ), ranked AS (
        SELECT dot,
          round((vp + dp) / 2, 1) AS points,
          rank() OVER (ORDER BY round((vp + dp) / 2, 1) DESC) AS place,
          count(*) OVER (PARTITION BY round((vp + dp) / 2, 1)) AS tied,
          count(*) OVER () AS carriers
        FROM scored
        WHERE vp IS NOT NULL AND dp IS NOT NULL
      )
      SELECT dot, points, place::INTEGER AS place, tied::INTEGER AS tied, carriers::INTEGER AS carriers
      FROM ranked
      WHERE place <= 1000
    `)
    const rows = new Map<number, MeanFilePointPlace>()
    for (const row of res.toArray() as Array<{ dot?: number; points?: number; place?: number; tied?: number; carriers?: number }>) {
      const dot = Number(row.dot)
      const place = Number(row.place)
      if (!dot || !place) continue
      rows.set(dot, { place, carriers: Number(row.carriers || 0), points: Number(row.points || 0), tied: Number(row.tied || 1) })
    }
    meanFilePointTopCache = { url: safetyUrl, rows }
    return rows
  } catch (err) {
    console.warn('Could not rank the top 1000 by AVG:', err)
    return null
  }
}

export interface OosRatePlace {
  place: number
  carriers: number
}

/** Place by the recorded out-of-service rate among carriers with at least five inspections of that kind.
 *  Place 1 is the lowest rate. A carrier under five inspections is omitted. Null means the query failed. */
export async function getOosRatePlaces(dotNumber: number, signal?: AbortSignal): Promise<{ vehicle: OosRatePlace | null; driver: OosRatePlace | null } | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const { db, conn } = await getDuckDB()
  const signals = await signalsSource()
  if (signals) {
    const url = await resolveDataSource(db, 'carrier_signals.parquet')
    const columns = await availableColumns(conn, url)
    if (columns.has('vehicle_place') && columns.has('driver_place')) {
      const row = (await queryDuckDB(`SELECT vehicle_place, vehicle_of, driver_place, driver_of FROM ${signals} WHERE dot = ${dot}`, { signal })).toArray()[0] as Record<string, number | null> | undefined
      if (row) return {
        vehicle: row.vehicle_place == null ? null : { place: Number(row.vehicle_place), carriers: Number(row.vehicle_of || 0) },
        driver: row.driver_place == null ? null : { place: Number(row.driver_place), carriers: Number(row.driver_of || 0) },
      }
    }
  }
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const safety = `'${sqlLiteral(safetyUrl)}'`
  try {
    const row = (await queryDuckDB(`
      WITH mine AS (
        SELECT vehicle_insp, vehicle_oos_rate, driver_insp, driver_oos_rate
        FROM ${safety} WHERE dot_number = ${dot}
      )
      SELECT
        (SELECT vehicle_insp FROM mine) AS vehicle_insp,
        (SELECT driver_insp FROM mine) AS driver_insp,
        CASE WHEN (SELECT vehicle_insp FROM mine) >= 5 THEN
          (SELECT count(*)::INTEGER FROM ${safety} WHERE vehicle_insp >= 5 AND vehicle_oos_rate < (SELECT vehicle_oos_rate FROM mine)) + 1
        END AS vehicle_place,
        (SELECT count(*)::INTEGER FROM ${safety} WHERE vehicle_insp >= 5) AS vehicle_of,
        CASE WHEN (SELECT driver_insp FROM mine) >= 5 THEN
          (SELECT count(*)::INTEGER FROM ${safety} WHERE driver_insp >= 5 AND driver_oos_rate < (SELECT driver_oos_rate FROM mine)) + 1
        END AS driver_place,
        (SELECT count(*)::INTEGER FROM ${safety} WHERE driver_insp >= 5) AS driver_of
    `, { signal })).toArray()[0] as Record<string, number | null> | undefined
    if (!row) return { vehicle: null, driver: null }
    const place = (p: number | null | undefined, of: number | null | undefined, insp: number | null | undefined): OosRatePlace | null => {
      if (insp == null || Number(insp) < 5 || p == null) return null
      return { place: Number(p), carriers: Number(of || 0) }
    }
    return {
      vehicle: place(row.vehicle_place, row.vehicle_of, row.vehicle_insp),
      driver: place(row.driver_place, row.driver_of, row.driver_insp),
    }
  } catch (err) {
    console.warn(`Could not place OOS rates for DOT ${dot}:`, err)
    return null
  }
}

export interface HistoryMix {
  rows: number
  states: number
  scaleRows: number
  roadRows: number
}

/** States and facility split for one USDOT in the history file. F is a scale. R is the roadside. */
export async function getHistoryMix(dotNumber: number, signal?: AbortSignal): Promise<HistoryMix | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const { db, conn } = await getDuckDB()
  const signals = await signalsSource()
  if (signals) {
    const url = await resolveDataSource(db, 'carrier_signals.parquet')
    const columns = await availableColumns(conn, url)
    if (columns.has('history_scale_rows') && columns.has('history_road_rows')) {
      const row = (await queryDuckDB(`SELECT history_total, history_states, history_scale_rows, history_road_rows FROM ${signals} WHERE dot = ${dot}`, { signal })).toArray()[0] as Record<string, number | null> | undefined
      if (row) return { rows: Number(row.history_total || 0), states: Number(row.history_states || 0), scaleRows: Number(row.history_scale_rows || 0), roadRows: Number(row.history_road_rows || 0) }
    }
  }
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const history = `'${sqlLiteral(historyUrl)}'`
  try {
    const row = (await queryDuckDB(`
      SELECT count(*)::INTEGER AS rows,
        count(DISTINCT st) FILTER (WHERE st IS NOT NULL AND st <> '')::INTEGER AS states,
        count(*) FILTER (WHERE fac = 'F')::INTEGER AS scale_rows,
        count(*) FILTER (WHERE fac = 'R')::INTEGER AS road_rows
      FROM ${history} WHERE dot = ${dot}
    `, { signal })).toArray()[0] as { rows?: number; states?: number; scale_rows?: number; road_rows?: number } | undefined
    if (!row) return null
    return {
      rows: Number(row.rows || 0),
      states: Number(row.states || 0),
      scaleRows: Number(row.scale_rows || 0),
      roadRows: Number(row.road_rows || 0),
    }
  } catch (err) {
    console.warn(`Could not read the history mix for DOT ${dot}:`, err)
    return null
  }
}

export interface ShipperShare {
  shipper: string
  loads: number
  namedLoads: number
}

/** The busiest shipper name and its share of this USDOT's named shipper rows.
 *  A blank shipper is not in the denominator. */
export async function getTopShipperShare(dotNumber: number, signal?: AbortSignal): Promise<ShipperShare | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const { db, conn } = await getDuckDB()
  const signals = await signalsSource()
  if (signals) {
    const url = await resolveDataSource(db, 'carrier_signals.parquet')
    const columns = await availableColumns(conn, url)
    if (columns.has('shipper_top') && columns.has('shipper_named_loads')) {
      const row = (await queryDuckDB(`SELECT shipper_top, shipper_top_loads, shipper_named_loads FROM ${signals} WHERE dot = ${dot}`, { signal })).toArray()[0] as Record<string, string | number | null> | undefined
      if (row) {
        const shipper = String(row.shipper_top || '').trim()
        return shipper && Number(row.shipper_top_loads) > 0 ? { shipper, loads: Number(row.shipper_top_loads), namedLoads: Number(row.shipper_named_loads || row.shipper_top_loads) } : null
      }
    }
  }
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const shippers = `'${sqlLiteral(shippersUrl)}'`
  try {
    const row = (await queryDuckDB(`
      SELECT shipper, loads::INTEGER AS loads, sum(loads) OVER ()::INTEGER AS named_loads
      FROM ${shippers} WHERE dot = ${dot}
      ORDER BY loads DESC, last_date DESC
      LIMIT 1
    `, { signal })).toArray()[0] as { shipper?: string; loads?: number; named_loads?: number } | undefined
    const name = String(row?.shipper || '').trim()
    if (!row || !name || !row.loads) return null
    return { shipper: name, loads: Number(row.loads), namedLoads: Number(row.named_loads || row.loads) }
  } catch (err) {
    console.warn(`Could not read the shipper share for DOT ${dot}:`, err)
    return null
  }
}

/** Rows for one USDOT on one YYYYMMDD. Used when an id search points at an event outside the newest 50. */
export async function getCarrierInspectionsOnDate(dotNumber: number, ymd: number): Promise<InspectionRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  const date = Math.floor(Number(ymd))
  if (!cleanDot || cleanDot <= 0 || !Number.isSafeInteger(date) || date < 19900101 || date > 21001231) return []

  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  try {
    const sql = await inspectionHistorySql(conn, historyUrl, `WHERE dot = ${cleanDot} AND date = ${date}`, '')
    const res = await conn.query(sql)
    return res.toArray().map(mapInspectionRow)
  } catch (err) {
    console.warn(`Could not query inspections for DOT ${cleanDot} on ${date}:`, err)
    return []
  }
}

export interface SearchFilters {
  searchField?: 'all' | 'name' | 'dot' | 'mc' | 'officer' | 'phone' | 'email' | 'vehicle'
  /** Census and 24-month predicates. Empty means no row filter. */
  predicates?: CarrierPredicate[]
  /** A /stats count opened as a search. Same rule as that row. */
  preset?: SnapshotPresetId | null
  /** All carriers on one AVG, gap, or run step. */
  step?: BoardStep | null
}

/** Normalise the state filter to a list of codes, or [] when unfiltered. */
export interface CarrierChange {
  change_id: string
  dot: number
  category: string
  change_type: string
  title: string
  description: string
  source_updated_at: string | null
  event_date: string | null
  old_value: string | null
  new_value: string | null
  first_observed_at: string | null
  source_dataset: string
  carrier_name: string
  st: string | null
}

export interface ChangeFeedMetadata {
  sources?: Record<string, number | string>
  generated_at?: string
  change_feed_window_days?: number
}

// Column-flexible dataset reads: the ETL may add/drop projection fields; a
// hard-coded SELECT list breaks with Binder Errors (e.g. oos_date only lands
// when the OOS sub-resource is ingested). We resolve the real column surface
// once per dataset and alias missing columns to NULL.

function parquetSource(src: string): string {
  // If the source is a registered file name (starts with omc_cache_), use it directly;
  // otherwise wrap in read_parquet('url')
  return src.startsWith('omc_cache_') ? `'${src}'` : `'${src}'`
}

const columnCache = new Map<string, Set<string>>()
const columnTasks = new Map<string, Promise<Set<string>>>()
// DESCRIBE types per returned column set, keyed by set identity so colExpr()
// can tell an integer column from a text one without a second round trip.
const columnTypes = new WeakMap<Set<string>, Map<string, string>>()

/** DuckDB type family: integers carry the PlainSkip workaround, text does not. */
function isIntegerType(type: string | undefined): boolean {
  return !!type && /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|INT\d+|UINT\d+)/i.test(type.trim())
}

export async function availableColumns(conn: any, url: string): Promise<Set<string>> {
  const hit = columnCache.get(url)
  if (hit) return hit
  const running = columnTasks.get(url)
  if (running) return running
  const fromClause = url.startsWith('omc_cache_') ? `'${url}'` : `'${url}'`
  const task = queryDuckDB(`DESCRIBE SELECT * FROM ${fromClause}`).then((res: any) => {
    const rows = res.toArray() as Array<{ column_name?: string; column_type?: string }>
    const cols = new Set<string>(rows.map(r => String(r.column_name)))
    const types = new Map<string, string>()
    for (const row of rows) types.set(String(row.column_name), String(row.column_type ?? ''))
    columnTypes.set(cols, types)
    columnCache.set(url, cols)
    return cols
  }).finally(() => columnTasks.delete(url))
  columnTasks.set(url, task)
  return task
}
function colExpr(prefix: string, cols: Set<string>, name: string, alias?: string): string {
  const as = alias ?? name
  if (!cols.has(name)) return `NULL AS ${as}`
  const qual = prefix ? `${prefix}.` : ''
  // DuckDB-WASM throws "PlainSkip not implemented" when a filter skips rows of a
  // PLAIN INT32 bipd_insurance_required. Adding zero makes the scan materialize
  // the page. NULL + 0 is still NULL, and a stored integer is unchanged. The
  // workaround only applies to an integer column: when the artifact stores this
  // as VARCHAR, `+ 0` is a Binder Error that kills the whole profile query.
  if (name === 'bipd_insurance_required' && isIntegerType(columnTypes.get(cols)?.get(name))) {
    return `(${qual}${name} + 0) AS ${as}`
  }
  return alias ? `${qual}${name} AS ${alias}` : `${qual}${name}`
}

const DETAIL_COLUMNS: Array<[string, string?]> = [
  ['dot'], ['mc'], ['name'], ['dba'], ['status'], ['street'], ['city'], ['st'], ['zip'], ['country'],
  ['phone'], ['fax'], ['cell_phone'], ['email'], ['officer_1'], ['officer_2'],
  ['mail_street'], ['mail_city'], ['mail_st'], ['mail_zip'], ['mail_country'],
  ['power_units', 'trucks'], ['power_units'], ['truck_units'], ['bus_units'], ['carship'], ['business_org_desc'],
  ['drivers'], ['total_cdl'], ['intrastate_drivers'],
  ['mcs150_date'], ['add_date'], ['mcs150_mileage'], ['mcs150_mileage_year'], ['op_type'],
  ['safety_rating'], ['safety_rating_date'], ['review_date'], ['review_type'],
  ['hazmat_indicator'], ['general_freight'],
  ['common_authority_status', 'common_auth'], ['contract_authority_status', 'contract_auth'], ['broker_authority_status', 'broker_auth'],
  ['property_chk'], ['passenger_chk'], ['hhg_chk'], ['private_auth_chk'], ['enterprise_chk'],
  ['bipd_insurance_on_file', 'bipd_on_file'], ['bipd_insurance_required', 'bipd_required'], ['bipd_required_amount'],
  ['bond_insurance_on_file', 'bond_on_file'], ['bond_insurance_required', 'bond_required'],
  ['cargo_insurance_on_file', 'cargo_on_file'], ['cargo_insurance_required', 'cargo_required'],
  ['allowed_to_operate'], ['mcs150_outdated'], ['oos_date'], ['oos_reason'], ['oos_rescinded_date'], ['oos_unknown_date_orders'], ['auth_revocations'],
  ['insurance_filings'],
  ['phone_carrier_count'], ['email_carrier_count'], ['address_carrier_count'],
  ['phone_inactive_count'], ['email_inactive_count'], ['address_inactive_count'],
  ['insight_phone_key'], ['insight_email_key'], ['insight_address_key'],
  ...CENSUS_COMPANY_KEYS.map(name => [name] as [string]),
  // rank_* columns are not read and, as of 2026-10-27, no longer produced: a rank we
  // compute ourselves is a verdict about a carrier, and this product ships federal
  // facts, not rankings. Older cached artifacts may still carry them; colExpr()
  // aliases any absent column to NULL, so a stale copy still queries cleanly.
]

const SAFETY_COLUMNS: Array<[string]> = [
  ['driver_oos'], ['vehicle_oos'], ['hazmat_oos'],
  ['driver_insp'], ['vehicle_insp'], ['hazmat_insp'],
  ['driver_oos_rate'], ['vehicle_oos_rate'], ['hazmat_oos_rate'],
  ['nat_driver_oos_avg'], ['nat_vehicle_oos_avg'], ['nat_hazmat_oos_avg'], ['nat_avg_year'],
  ['insp_total'], ['viol_total'], ['driver_viol_total'], ['vehicle_viol_total'], ['hazmat_viol_total'], ['crash_total'], ['crash_fatal'], ['crash_injury'], ['crash_tow'], ['crash_older'],
  ['last_crash_date'], ['last_insp_date']
]

/**
 * Column sort requested by the results table. `key` is the UI sort column; the
 * expression is resolved against the joined row, so safety columns are allowed.
 */
export interface SortSpec {
  key: SortKey
  direction: 'asc' | 'desc'
}

/** Same arithmetic as filePoints() in useFilePoints.ts. `pooled` is a percent. */
function filePointSql(oos: string, insp: string, rate: string, pooled: string): string {
  return `CASE
    WHEN ${insp} IS NULL OR ${insp} < 1 OR ${pooled} IS NULL THEN NULL
    -- Below the floor the gap is filled toward the pool, so a numerator must
    -- exist. coalesce(oos, 0) would invent a perfect record from missing inputs.
    WHEN ${insp} < ${FILE_POINTS_FLOOR} AND ${oos} IS NULL AND ${rate} IS NULL THEN NULL
    WHEN ${insp} < ${FILE_POINTS_FLOOR} THEN round(${pooled} - (100.0 * (coalesce(${oos}, 0) + (${FILE_POINTS_FLOOR}.0 - ${insp}) * (${pooled} / 100.0)) / ${FILE_POINTS_FLOOR}.0), 1)
    ELSE round(${pooled} - ${rate}, 1)
  END`
}

function pooledRateSql(safetySource: string, oos: string, insp: string): string {
  return `(SELECT 100.0 * sum(${oos}) FILTER (WHERE ${insp} > 0) / nullif(sum(${insp}) FILTER (WHERE ${insp} > 0), 0) FROM ${safetySource})`
}

function meanFilePointsSql(prefix: string, vehiclePooled: string, driverPooled: string): string {
  const vehicle = filePointSql(`${prefix}vehicle_oos`, `${prefix}vehicle_insp`, `${prefix}vehicle_oos_rate`, vehiclePooled)
  const driver = filePointSql(`${prefix}driver_oos`, `${prefix}driver_insp`, `${prefix}driver_oos_rate`, driverPooled)
  return `CASE WHEN (${vehicle}) IS NULL OR (${driver}) IS NULL THEN NULL ELSE round(((${vehicle}) + (${driver})) / 2, 1) END`
}

/**
 * SQL expression for a UI sort column, on the joined row (details c + safety s).
 * `allowed_to_operate` is NULL across bulk data, so "allowed" sorts by whether a
 * live QCMobile verification exists — which lives in the browser, not in SQL — and
 * therefore falls back to power_units here.
 */
function sortExpression(sort: SortSpec, scope: 'details' | 'joined' = 'details', safetySource = ''): string {
  // In the details scope the row is aliased c (and safety s). After the safety join
  // the combined row is aliased `joined`, where safety columns are bare names.
  const d = scope === 'joined' ? 'joined' : 'c'
  const safetyPrefix = scope === 'joined' ? '' : 's.'
  switch (sort.key) {
    case 'carrier': return `${d}.name`
    case 'dot': return `${d}.dot`
    case 'mc': return `coalesce(${d}.mc, 0)`
    case 'fleet': return `coalesce(${d}.power_units, 0)`
    case 'drivers': return `coalesce(${d}.drivers, 0)`
    case 'cdl': return `coalesce(${d}.total_cdl, 0)`
    case 'add_date': return `try_strptime(nullif(trim(cast(${d}.add_date AS VARCHAR)), ''), '%Y%m%d')`
    case 'mcs150': return `try_strptime(nullif(trim(cast(${d}.mcs150_date AS VARCHAR)), ''), '%Y%m%d')`
    case 'crash': return `coalesce(${safetyPrefix}crash_total, 0)`
    case 'safety': return `coalesce(${safetyPrefix}insp_total, 0)`
    case 'last_insp': return `try_strptime(nullif(trim(cast(${safetyPrefix}last_insp_date AS VARCHAR)), ''), '%Y%m%d')`
    case 'filepoints': return meanFilePointsSql(
      safetyPrefix,
      pooledRateSql(safetySource, 'vehicle_oos', 'vehicle_insp'),
      pooledRateSql(safetySource, 'driver_oos', 'driver_insp'),
    )
    default: return `coalesce(${d}.power_units, 0)`
  }
}

/** True when the sort needs the safety artifact joined before LIMIT can be applied. */
function sortNeedsSafety(sort?: SortSpec | null): boolean {
  return !!sort && (sort.key === 'crash' || sort.key === 'safety' || sort.key === 'filepoints' || sort.key === 'last_insp')
}

function sortNulls(sort?: SortSpec | null): string {
  if (!sort) return ''
  if (sort.key === 'filepoints' || sort.key === 'last_insp' || sort.key === 'add_date' || sort.key === 'mcs150') return ' NULLS LAST'
  return ''
}

/** Columns the list row and the opened record read from this one result.
 *  Officers and the shared-contact keys stay because the list row renders them.
 *  Fax, cell, and mailing columns are read when the generation has them. */
function profileProjection(dcols: Set<string>): string {
  const names = [...new Set(DETAIL_COLUMNS.map(([name]) => name))].filter(name => dcols.has(name))
  return names.map(name => `c."${name}"`).join(', ')
}

function buildSafetyFilteredQuery(
  detailsSource: string,
  safetySource: string,
  dcols: Set<string>,
  scols: Set<string>,
  whereClause: string,
  orderByClause: string,
  limit: number,
  offset: number,
  withTotal: boolean,
  sort: SortSpec | null | undefined,
  safetyWhere: string,
  oosColMarker: string
): string {
  const safeLimit = Math.max(1, Math.min(1000, Number.isFinite(limit) ? Math.floor(limit) : 50))
  const safeOffset = Math.max(0, Number.isFinite(offset) ? Math.floor(offset) : 0)
  const offsetClause = safeOffset > 0 ? `OFFSET ${safeOffset}` : ''
  const dir = sort?.direction === 'asc' ? 'ASC' : 'DESC'
  const nulls = sortNulls(sort)
  const isFilePoints = sort?.key === 'filepoints'
  const pool = isFilePoints ? `pool AS (
      SELECT
        100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
        100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
      FROM ${safetySource}
    ),` : ''
  const mean = isFilePoints
    ? `, ${meanFilePointsSql('', 'pool.vehicle_rate', 'pool.driver_rate')} AS mean_file_points`
    : ''
  const poolJoin = isFilePoints ? 'CROSS JOIN pool' : ''
  const safetySelect = SAFETY_COLUMNS.map(([n]) => colExpr('s', scols, n)).join(', ')
  const projected = profileProjection(dcols)
  const safetyAliased = SAFETY_COLUMNS.map(([n]) => `"${n}"`).join(', ')
  const detailJoined = DETAIL_COLUMNS.map(([n, a]) => colExpr('joined', dcols, n, a)).join(', ')
  let order = ''
  if (isFilePoints) {
    order = `ORDER BY mean_file_points ${dir} NULLS LAST, joined.dot ASC`
  } else if (sort) {
    order = `ORDER BY ${sortExpression(sort, 'joined', safetySource)} ${dir}${nulls}${sort.key === 'dot' ? '' : ', joined.dot ASC'}`
  } else {
    const rankExpr = orderByClause ? orderByClause.replace(/^\s*ORDER BY\s*/i, '').trim() : ''
    order = rankExpr ? `ORDER BY ${rankExpr.replace(/\bc\./g, 'joined.')}` : ''
  }
  return `
    WITH ${pool} matched AS (
      SELECT ${projected}
      FROM ${detailsSource} c
      ${whereClause}
    ), joined_rows AS (
      SELECT c.*, ${safetySelect}${mean}
      FROM matched c
      LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
      ${poolJoin}
    ), filtered AS (
      SELECT *${withTotal ? ', count(*) OVER () AS match_total' : ''}
      FROM joined_rows
      WHERE ${safetyWhere}
    )
    SELECT
      ${detailJoined}${oosColMarker},
      ${safetyAliased}${withTotal ? ',\n      match_total' : ''}
    FROM filtered AS joined
    ${order}
    LIMIT ${safeLimit}
    ${offsetClause}
  `
}

function buildOptimizedProfileQuery(
  detailsUrl: string,
  safetyUrl: string,
  dcols: Set<string>,
  scols: Set<string>,
  whereClause: string,
  orderByClause: string,
  limit: number,
  offset: number = 0,
  withTotal: boolean = false,
  sort?: SortSpec | null,
  safetyWhere = ''
): string {
  const s = SAFETY_COLUMNS.map(([n]) => colExpr('s', scols, n)).join(', ')
  const detailsSource = `'${detailsUrl}'`
  const safetySource = `'${safetyUrl}'`
  const safeLimit = Math.max(1, Math.min(1000, Number.isFinite(limit) ? Math.floor(limit) : 50))
  const safeOffset = Math.max(0, Number.isFinite(offset) ? Math.floor(offset) : 0)
  const offsetClause = safeOffset > 0 ? `OFFSET ${safeOffset}` : ''
  // OOS readability marker: colExpr aliases an absent column to NULL, which would
  // make a missing oos_date column indistinguishable from "no order in snapshot".
  const oosColMarker = `, ${dcols.has('oos_date') ? "'present'" : "'missing'"} AS oos_col_present, ${dcols.has('mail_street') ? "'present'" : "'missing'"} AS mailing_cols_present, ${dcols.has('classdef') ? "'present'" : "'missing'"} AS census_profile_cols_present`
  const detailSelect = DETAIL_COLUMNS.map(([n, a]) => colExpr('c', dcols, n, a)).join(', ') + oosColMarker

  // The relevance ranking ORDER BY is repeated at the OUTER level, after the safety
  // join, because DuckDB (single-threaded in WASM) does not preserve CTE ordering
  // across a LEFT JOIN: exact-name matches came back interleaved with fuzzy ones.
  const rankExpr = orderByClause ? orderByClause.replace(/^\s*ORDER BY\s*/i, '').trim() : ''

  // A user column-sort must be applied to the WHOLE matched set, before LIMIT.
  // Applying it only outside the CTE sorts the current page, which is how
  // "sort by fleet" used to order 50 relevance-ranked rows instead of all matches.
  const dir = sort?.direction === 'asc' ? 'ASC' : 'DESC'
  const nulls = sortNulls(sort)
  if (safetyWhere.trim()) {
    return buildSafetyFilteredQuery(
      detailsSource, safetySource, dcols, scols, whereClause, orderByClause,
      limit, offset, withTotal, sort, safetyWhere, oosColMarker
    )
  }
  const detailsSortExpr = sort ? `${sortExpression(sort, 'details', safetySource)} ${dir}${nulls}${sort.key === 'dot' ? '' : ', c.dot ASC'}` : ''
  const joinedSortExpr = sort ? `${sortExpression(sort, 'joined', safetySource)} ${dir}${nulls}${sort.key === 'dot' ? '' : ', joined.dot ASC'}` : ''

  const pageOrder = sort ? `ORDER BY ${detailsSortExpr}` : orderByClause
  const outerOrder = sort
    ? (sortNeedsSafety(sort) ? `ORDER BY ${joinedSortExpr}` : `ORDER BY ${detailsSortExpr}`)
    : (rankExpr ? `ORDER BY ${rankExpr}` : '')

  // Sorting by a safety column needs the join before LIMIT, so the join moves into a
  // CTE over the filtered matches (still not over all 2.24M rows).
  if (sort?.key === 'filepoints') {
    const safetyAliased = SAFETY_COLUMNS.map(([n]) => `"${n}"`).join(', ')
    const mean = meanFilePointsSql('', 'pool.vehicle_rate', 'pool.driver_rate')
    return `
    WITH pool AS (
      SELECT
        100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
        100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
      FROM ${safetySource}
    ), matched AS (
      SELECT ${profileProjection(dcols)} FROM ${detailsSource} c
      ${whereClause}
    ), joined AS (
      SELECT c.*, ${s}${withTotal ? ',\n        count(*) OVER () AS match_total' : ''},
        ${mean} AS mean_file_points
      FROM matched c
      LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
      CROSS JOIN pool
    )
    SELECT
      ${DETAIL_COLUMNS.map(([n, a]) => colExpr('joined', dcols, n, a)).join(', ')}${oosColMarker},
      ${safetyAliased}${withTotal ? ',\n      match_total' : ''}
    FROM joined
    ORDER BY mean_file_points ${dir} NULLS LAST, joined.dot ASC
    LIMIT ${safeLimit}
    ${offsetClause}
  `
  }

  if (sort && sortNeedsSafety(sort)) {
    const safetyAliased = SAFETY_COLUMNS.map(([n]) => `"${n}"`).join(', ')
    return `
    WITH matched AS (
      SELECT ${profileProjection(dcols)}
      FROM ${detailsSource} c
      ${whereClause}
    ), joined AS (
      SELECT
        c.*,
        ${s}${withTotal ? ',\n        count(*) OVER () AS match_total' : ''}
      FROM matched c
      LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
    )
    SELECT
      ${DETAIL_COLUMNS.map(([n, a]) => colExpr('joined', dcols, n, a)).join(', ')}${oosColMarker},
      ${safetyAliased}${withTotal ? ',\n      match_total' : ''}
    FROM joined
    ORDER BY ${joinedSortExpr}
    LIMIT ${safeLimit}
    ${offsetClause}
  `
  }

  if (withTotal) {
    return `
    WITH matched AS (
      SELECT ${profileProjection(dcols)}, count(*) OVER () AS match_total
      FROM ${detailsSource} c
      ${whereClause}
    ), paged AS (
      SELECT *
      FROM matched c
      ${pageOrder}
      LIMIT ${safeLimit}
      ${offsetClause}
    )
    SELECT
      ${detailSelect},
      ${s},
      match_total
    FROM paged c
    LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
    ${outerOrder}
  `
  }

  return `
    WITH matched AS (
      SELECT ${profileProjection(dcols)}
      FROM ${detailsSource} c
      ${whereClause}
    ), paged AS (
      SELECT *
      FROM matched c
      ${pageOrder}
      LIMIT ${safeLimit}
      ${offsetClause}
    )
    SELECT
      ${detailSelect},
      ${s}
    FROM paged c
    LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
    ${outerOrder}
  `
}

function normalizeChangeTimestamp(value: any): string {
  if (typeof value === 'string') return value
  if (value instanceof Date) return value.toISOString()
  const milliseconds = Number(value?.epochMilliseconds ?? value)
  return new Date(milliseconds).toISOString()
}

function getParquetUrl(path: string) {
  // Resolve under the deployment base path (root domain or project subpath).
  return siteUrl(path)
}

function mapCarrierRow(row: any): CarrierSearchResult {
  return {
    dot: Number(row.dot),
    mc: row.mc ? Number(row.mc) : null,
    name: String(row.name || ''),
    dba: row.dba ? String(row.dba) : null,
    status: String(row.status || 'A'),
    street: row.street ? String(row.street) : null,
    city: row.city ? String(row.city) : null,
    st: row.st ? String(row.st) : null,
    zip: row.zip ? String(row.zip) : null,
    country: row.country ? String(row.country) : null,
    phone: row.phone ? String(row.phone) : null,
    fax: row.fax ? String(row.fax) : null,
    cell_phone: row.cell_phone ? String(row.cell_phone) : null,
    email: row.email ? String(row.email) : null,
    officer_1: row.officer_1 ? String(row.officer_1) : null,
    officer_2: row.officer_2 ? String(row.officer_2) : null,
    mail_street: row.mail_street ? String(row.mail_street) : null,
    mail_city: row.mail_city ? String(row.mail_city) : null,
    mail_st: row.mail_st ? String(row.mail_st) : null,
    mail_zip: row.mail_zip ? String(row.mail_zip) : null,
    mail_country: row.mail_country ? String(row.mail_country) : null,
    trucks: Number(row.trucks || 0),
    power_units: Number(row.power_units || 0),
    truck_units: Number(row.truck_units || 0),
    bus_units: row.bus_units != null ? Number(row.bus_units) : null,
    carship: row.carship ? String(row.carship) : null,
    business_org_desc: row.business_org_desc ? String(row.business_org_desc) : null,
    drivers: Number(row.drivers || 0),
    total_cdl: Number(row.total_cdl || 0),
    intrastate_drivers: row.intrastate_drivers != null ? Number(row.intrastate_drivers) : null,
    mcs150_date: row.mcs150_date ? String(row.mcs150_date) : null,
    add_date: row.add_date ? String(row.add_date) : null,
    mcs150_mileage: row.mcs150_mileage != null && row.mcs150_mileage !== '' ? Number(row.mcs150_mileage) : null,
    mcs150_mileage_year: row.mcs150_mileage_year ? String(row.mcs150_mileage_year) : null,
    op_type: row.op_type ? String(row.op_type) : null,
    // Null, not a sentinel string: "no federal rating issued" is an absence of a
    // record, and exporting "NONE" into CSV/JSON would invent a value FMCSA never
    // wrote. The UI renders null as "Unrated" with an explanation.
    safety_rating: row.safety_rating ? String(row.safety_rating) : null,
    safety_rating_date: row.safety_rating_date ? String(row.safety_rating_date) : null,
    review_date: row.review_date ? String(row.review_date) : null,
    review_type: row.review_type ? String(row.review_type) : null,
    hazmat_indicator: row.hazmat_indicator ? String(row.hazmat_indicator) : null,
    general_freight: row.general_freight ? String(row.general_freight) : null,
    common_auth: row.common_auth ? String(row.common_auth) : null,
    contract_auth: row.contract_auth ? String(row.contract_auth) : null,
    broker_auth: row.broker_auth ? String(row.broker_auth) : null,
    property_chk: row.property_chk ? String(row.property_chk) : null,
    passenger_chk: row.passenger_chk ? String(row.passenger_chk) : null,
    hhg_chk: row.hhg_chk ? String(row.hhg_chk) : null,
    private_auth_chk: row.private_auth_chk ? String(row.private_auth_chk) : null,
    enterprise_chk: row.enterprise_chk ? String(row.enterprise_chk) : null,
    bipd_on_file: row.bipd_on_file ? String(row.bipd_on_file) : null,
    bipd_required: row.bipd_required ? String(row.bipd_required) : null,
    bipd_required_amount: row.bipd_required_amount != null ? Number(row.bipd_required_amount) : null,
    bond_on_file: row.bond_on_file ? String(row.bond_on_file) : null,
    bond_required: row.bond_required ? String(row.bond_required) : null,
    cargo_on_file: row.cargo_on_file ? String(row.cargo_on_file) : null,
    cargo_required: row.cargo_required ? String(row.cargo_required) : null,
    // Invariant: bulk datasets do not carry official operating permission. Old snapshots
    // contained guessed Y/N values. Always treat bulk records as unverified (null) so old
    // snapshots cannot show invented statuses. Official Y/N is only set via live QCMobile.
    allowed_to_operate: null,
    mcs150_outdated: row.mcs150_outdated ? String(row.mcs150_outdated) : null,
    oos_date: row.oos_date ? String(row.oos_date) : null,
    // Absent column is not "no order": colExpr aliases a missing oos_date to NULL.
    oos_col_present: String(row.oos_col_present ?? 'present') !== 'missing',
    mailing_cols_present: String(row.mailing_cols_present ?? 'missing') !== 'missing',
    census_profile_cols_present: String(row.census_profile_cols_present ?? 'missing') !== 'missing',
    ...Object.fromEntries(CENSUS_COMPANY_FIELDS.map(field => [
      field.key,
      field.kind === 'text' ? censusCompanyText(row[field.key]) : censusCompanyNumber(row[field.key])
    ])),
    oos_reason: row.oos_reason ? String(row.oos_reason) : null,
    oos_rescinded_date: row.oos_rescinded_date ? String(row.oos_rescinded_date) : null,
    oos_unknown_date_orders: row.oos_unknown_date_orders != null && row.oos_unknown_date_orders !== '' ? Number(row.oos_unknown_date_orders) : null,
    auth_revocations: Number(row.auth_revocations || 0),
    insurance_filings: row.insurance_filings != null && row.insurance_filings !== '' ? Number(row.insurance_filings) : null,
    live_census: row.live_census === true,
    driver_oos: Number(row.driver_oos || 0),
    vehicle_oos: Number(row.vehicle_oos || 0),
    hazmat_oos: Number(row.hazmat_oos || 0),
    driver_insp: Number(row.driver_insp || 0),
    vehicle_insp: Number(row.vehicle_insp || 0),
    hazmat_insp: Number(row.hazmat_insp || 0),
    driver_oos_rate: row.driver_oos_rate != null && row.driver_oos_rate !== '' ? Number(row.driver_oos_rate) : null,
    vehicle_oos_rate: row.vehicle_oos_rate != null && row.vehicle_oos_rate !== '' ? Number(row.vehicle_oos_rate) : null,
    hazmat_oos_rate: row.hazmat_oos_rate != null && row.hazmat_oos_rate !== '' ? Number(row.hazmat_oos_rate) : null,
    // No silent fallback. These used to read `Number(row.x || 5.51)`, so an
    // artifact that lacked the column made the browser invent the exact same
    // sixteen-year-old constant the pipeline had typed in — and the QCMobile
    // diff then "compared" our fabricated figure against FMCSA's real one and
    // reported a mismatch that was ours alone. Absent means null; the diff
    // renders null as '—' (not measured), which is the truth.
    nat_driver_oos_avg: row.nat_driver_oos_avg != null ? Number(row.nat_driver_oos_avg) : null,
    nat_vehicle_oos_avg: row.nat_vehicle_oos_avg != null ? Number(row.nat_vehicle_oos_avg) : null,
    nat_hazmat_oos_avg: row.nat_hazmat_oos_avg != null ? Number(row.nat_hazmat_oos_avg) : null,
    nat_avg_year: row.nat_avg_year ? String(row.nat_avg_year) : null,
    insp_total: Number(row.insp_total || 0),
    viol_total: Number(row.viol_total || 0),
    driver_viol_total: row.driver_viol_total != null && row.driver_viol_total !== '' ? Number(row.driver_viol_total) : null,
    vehicle_viol_total: row.vehicle_viol_total != null && row.vehicle_viol_total !== '' ? Number(row.vehicle_viol_total) : null,
    hazmat_viol_total: row.hazmat_viol_total != null && row.hazmat_viol_total !== '' ? Number(row.hazmat_viol_total) : null,
    crash_total: Number(row.crash_total || 0),
    crash_fatal: Number(row.crash_fatal || 0),
    crash_injury: Number(row.crash_injury || 0),
    crash_tow: Number(row.crash_tow || 0),
    crash_older: row.crash_older != null && row.crash_older !== '' ? Number(row.crash_older) : null,
    last_crash_date: row.last_crash_date ? String(row.last_crash_date) : null,
    last_insp_date: row.last_insp_date ? String(row.last_insp_date) : null,
    phone_carrier_count: row.phone_carrier_count != null ? Number(row.phone_carrier_count) : null,
    email_carrier_count: row.email_carrier_count != null ? Number(row.email_carrier_count) : null,
    address_carrier_count: row.address_carrier_count != null ? Number(row.address_carrier_count) : null,
    phone_inactive_count: row.phone_inactive_count != null && row.phone_inactive_count !== '' ? Number(row.phone_inactive_count) : null,
    email_inactive_count: row.email_inactive_count != null && row.email_inactive_count !== '' ? Number(row.email_inactive_count) : null,
    address_inactive_count: row.address_inactive_count != null && row.address_inactive_count !== '' ? Number(row.address_inactive_count) : null,
    insight_phone_key: row.insight_phone_key ? String(row.insight_phone_key) : null,
    insight_email_key: row.insight_email_key ? String(row.insight_email_key) : null,
    insight_address_key: row.insight_address_key ? String(row.insight_address_key) : null
  }
}

// Fast in-memory query cache for instant (0ms) consecutive and repeated searches
const queryCache = new Map<string, CarrierSearchResult[]>()
const MAX_CACHE_ENTRIES = 100

function hasBrowseFilters(filters: SearchFilters): boolean {
  return (filters.predicates?.length ?? 0) > 0 || !!filters.preset || !!filters.step
}

async function snapshotPresetClause(
  db: DuckDB.AsyncDuckDB,
  filters: SearchFilters,
  dotExpr: string,
  censusPrefix: string
): Promise<string> {
  const id = filters.preset
  if (!id) return ''
  if (!isSnapshotPreset(id)) throw new Error(`Unknown snapshot preset ${id}.`)
  const need = snapshotPresetNeeds(id)
  const safety = await resolveDataSource(db, 'safety.parquet')
  const history = need.history ? await resolveDataSource(db, 'inspections_history.parquet') : undefined
  const roadside = need.roadside ? await resolveDataSource(db, 'roadside_units.parquet') : undefined
  if (history && !(await remoteParquetAvailable(history))) {
    throw new Error('This snapshot has no inspections_history file, so that preset cannot run.')
  }
  if (roadside && !(await remoteParquetAvailable(roadside))) {
    throw new Error('This snapshot has no roadside_units file, so that preset cannot run.')
  }
  return snapshotPresetSql(id, dotExpr, { safety, history, roadside }, censusPrefix)
}

const RUN_STEP_COLUMN: Record<string, string> = {
  clean: 'run_clean',
  violation: 'run_violation',
  vclear: 'run_vclear',
  dclear: 'run_dclear'
}

/** Same carrier set as one /stats AVG, gap, or run step. */
async function boardStepClause(dotExpr: string, step: BoardStep | null | undefined): Promise<string> {
  if (!step) return ''
  const value = sqlNum(step.value)
  if (step.kind === 'avg') {
    const signals = await signalsSource()
    if (signals) {
      const { conn } = await getDuckDB()
      const columns = await describeSource(conn, signals)
      if (columns.has('fp_avg')) {
        return `${dotExpr} IN (SELECT dot FROM ${signals} WHERE round(fp_avg, 1) = ${value})`
      }
    }
    const { db } = await getDuckDB()
    const safetyUrl = await resolveDataSource(db, 'safety.parquet')
    const safety = `'${sqlLiteral(safetyUrl)}'`
    const vehicle = filePointSql('s.vehicle_oos', 's.vehicle_insp', 's.vehicle_oos_rate', 'pool.vehicle_rate')
    const driver = filePointSql('s.driver_oos', 's.driver_insp', 's.driver_oos_rate', 'pool.driver_rate')
    return `${dotExpr} IN (
      WITH pool AS (
        SELECT
          100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
          100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
        FROM ${safety}
      )
      SELECT s.dot_number
      FROM ${safety} s
      CROSS JOIN pool
      WHERE (${vehicle}) IS NOT NULL AND (${driver}) IS NOT NULL
        AND round(((${vehicle}) + (${driver})) / 2, 1) = ${value}
    )`
  }
  if (step.kind === 'run') {
    const signals = await signalsSource()
    const column = RUN_STEP_COLUMN[step.key]
    if (!signals || !column) throw new Error('This snapshot cannot list that shared inspection-run step.')
    const { conn } = await getDuckDB()
    const columns = await describeSource(conn, signals)
    if (!columns.has(column)) throw new Error('This snapshot cannot list that shared inspection-run step.')
    return `${dotExpr} IN (SELECT dot FROM ${signals} WHERE ${column} = ${value})`
  }
  const pool = await getCategoryPool()
  const market = await loadSnapshotOosMarket()
  const signals = await signalsSource()
  if (!pool || !signals || market.crashRate == null) throw new Error('This snapshot cannot list that shared gap step.')
  const { db } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const rates: Record<string, string> = {
    unsafe: sqlNum((100 * pool.unsafe) / pool.stops),
    hos: sqlNum((100 * pool.hos) / pool.stops),
    maint: sqlNum((100 * pool.maint) / pool.stops),
    drugs: sqlNum((100 * pool.drugs) / pool.stops),
    hazmat: sqlNum((100 * pool.hazmat) / pool.stops),
    fitness: sqlNum((100 * pool.fitness) / pool.stops),
    crash: sqlNum(market.crashRate)
  }
  const rate = rates[step.key]
  if (!rate) throw new Error('This snapshot cannot list that shared gap step.')
  const hits = step.key === 'crash' ? 'f.crash_total' : `s.cat_${step.key}`
  const denom = step.key === 'crash' ? 'f.insp_total' : 's.cat_stops'
  const gap = gapExpr(hits, denom, rate)
  return `${dotExpr} IN (
    WITH details AS (
      SELECT dot, power_units FROM (
        SELECT dot, power_units,
          row_number() OVER (
            PARTITION BY dot
            ORDER BY CASE status WHEN 'A' THEN 0 WHEN 'P' THEN 1 ELSE 2 END,
              mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
          ) AS rn
        FROM '${sqlLiteral(detailsUrl)}'
        WHERE status IN ('A', 'P')
      ) WHERE rn = 1
    ),
    safety_one AS (
      SELECT dot, insp_total, crash_total, vehicle_insp FROM (
        SELECT dot_number AS dot, insp_total, crash_total, vehicle_insp,
          row_number() OVER (PARTITION BY dot_number ORDER BY dot_number) AS rn
        FROM '${sqlLiteral(safetyUrl)}'
      ) WHERE rn = 1
    ),
    universe AS (
      SELECT dot_number AS dot FROM '${sqlLiteral(safetyUrl)}'
      UNION
      SELECT dot FROM ${signals}
    )
    SELECT u.dot
    FROM universe u
    JOIN details d ON d.dot = u.dot
    LEFT JOIN safety_one f ON f.dot = u.dot
    LEFT JOIN ${signals} s ON s.dot = u.dot
    WHERE NOT (
        coalesce(d.power_units, 0) >= 100
        AND coalesce(s.vin_seen, 0) * 100 < coalesce(d.power_units, 0)
        AND coalesce(f.vehicle_insp, 0) * 10 < coalesce(d.power_units, 0)
      )
      AND ${gap} = ${value}
  )`
}

function censusText(value: unknown): string | null {
  const text = String(value ?? '').trim()
  return text ? text : null
}

function censusNumber(value: unknown): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Exact DOT or MC from inactive_census.parquet when the active/pending snapshot has no row. */
async function lookupMissedRegistration(num: number, mcOnly: boolean): Promise<CarrierSearchResult | null> {
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'inactive_census.parquet')
  const source = sqlLiteral(url)
  const where = mcOnly ? `mc = ${num}` : `dot = ${num}`
  const res = await queryDuckDB(`SELECT * FROM '${source}' WHERE ${where} LIMIT 2`)
  const rows = res.toArray() as Record<string, string>[]
  if (rows.length !== 1) return null
  const row = rows[0]!
  const dot = Number(row.dot)
  if (!Number.isSafeInteger(dot) || dot <= 0) return null
  const status = String(row.status || '').trim().toUpperCase()
  if (status !== 'I') return null
  const mc = censusNumber(row.mc)
  return {
    dot,
    mc,
    name: censusText(row.legal_name) || '(NAME NOT ON FILE)',
    dba: censusText(row.dba_name),
    status,
    street: censusText(row.phy_street),
    city: censusText(row.phy_city),
    st: censusText(row.phy_state),
    zip: censusText(row.phy_zip),
    country: censusText(row.phy_country) || 'US',
    phone: censusText(row.phone),
    fax: censusText(row.fax),
    cell_phone: censusText(row.cell_phone),
    email: censusText(row.email_address),
    officer_1: censusText(row.company_officer_1),
    officer_2: censusText(row.company_officer_2),
    mail_street: censusText(row.carrier_mailing_street) || censusText(row.mail_street),
    mail_city: censusText(row.carrier_mailing_city) || censusText(row.mail_city),
    mail_st: censusText(row.carrier_mailing_state) || censusText(row.mail_st),
    mail_zip: censusText(row.carrier_mailing_zip) || censusText(row.mail_zip),
    mail_country: censusText(row.carrier_mailing_country) || censusText(row.mail_country),
    trucks: censusNumber(row.power_units) ?? 0,
    power_units: censusNumber(row.power_units) ?? 0,
    truck_units: censusNumber(row.truck_units) ?? 0,
    bus_units: censusNumber(row.bus_units),
    carship: censusText(row.carship),
    business_org_desc: censusText(row.business_org_desc),
    drivers: censusNumber(row.total_drivers) ?? 0,
    total_cdl: censusNumber(row.total_cdl) ?? 0,
    intrastate_drivers: censusNumber(row.total_intrastate_drivers),
    mcs150_date: censusText(row.mcs150_date),
    add_date: censusText(row.add_date),
    mcs150_mileage: censusNumber(row.mcs150_mileage),
    mcs150_mileage_year: censusText(row.mcs150_mileage_year),
    op_type: censusText(row.carrier_operation),
    safety_rating: censusText(row.safety_rating),
    safety_rating_date: censusText(row.safety_rating_date),
    review_date: censusText(row.review_date),
    review_type: censusText(row.review_type),
    hazmat_indicator: censusText(row.hm_ind),
    general_freight: censusText(row.crgo_genfreight),
    common_auth: null,
    contract_auth: null,
    broker_auth: null,
    property_chk: null,
    passenger_chk: null,
    hhg_chk: null,
    private_auth_chk: null,
    enterprise_chk: null,
    bipd_on_file: null,
    bipd_required: null,
    bipd_required_amount: null,
    bond_on_file: null,
    bond_required: null,
    cargo_on_file: null,
    cargo_required: null,
    allowed_to_operate: null,
    mcs150_outdated: null,
    oos_date: null,
    oos_col_present: false,
    mailing_cols_present: false,
    census_profile_cols_present: false,
    oos_reason: null,
    oos_rescinded_date: null,
    oos_unknown_date_orders: null,
    auth_revocations: 0,
    insurance_filings: null,
    live_census: true,
    driver_oos: 0,
    vehicle_oos: 0,
    hazmat_oos: 0,
    driver_insp: 0,
    vehicle_insp: 0,
    hazmat_insp: 0,
    driver_oos_rate: null,
    vehicle_oos_rate: null,
    hazmat_oos_rate: null,
    nat_driver_oos_avg: null,
    nat_vehicle_oos_avg: null,
    nat_hazmat_oos_avg: null,
    nat_avg_year: null,
    insp_total: 0,
    viol_total: 0,
    driver_viol_total: null,
    vehicle_viol_total: null,
    hazmat_viol_total: null,
    crash_total: 0,
    crash_fatal: 0,
    crash_injury: 0,
    crash_tow: 0,
    crash_older: null,
    last_crash_date: null,
    last_insp_date: null,
    phone_carrier_count: null,
    email_carrier_count: null,
    address_carrier_count: null,
    phone_inactive_count: null,
    email_inactive_count: null,
    address_inactive_count: null,
    insight_phone_key: null,
    insight_email_key: null,
    insight_address_key: null
  }
}

export interface AuthorityEvent {
  docket: string
  authority: string
  action: string
  served: string
  disposition: string | null
  dispositionServed: string | null
}

/** Newest 40 AuthHist rows for one DOT from authority_history.parquet. */
export async function getAuthorityHistory(dot: number): Promise<AuthorityEvent[]> {
  const clean = Math.floor(dot)
  if (!Number.isSafeInteger(clean) || clean <= 0) return []
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'authority_history.parquet')
  const state = await probeRemoteParquet(url)
  if (state === 'absent') throw new Error('This snapshot does not include the authority history file.')
  if (state === 'unreadable') throw new Error('The authority history file could not be read from this snapshot\'s host. Check the connection and try again.')
  const source = sqlLiteral(url)
  const res = await queryDuckDB(`
    SELECT docket, authority, action, served, disposition, disposition_served
    FROM '${source}'
    WHERE dot = ${clean}
    ORDER BY served_on DESC NULLS LAST, served DESC
    LIMIT 40
  `)
  return res.toArray().map((row: Record<string, string>) => ({
    docket: String(row.docket || ''),
    authority: String(row.authority || ''),
    action: String(row.action || ''),
    served: String(row.served || ''),
    disposition: row.disposition ? String(row.disposition) : null,
    dispositionServed: row.disposition_served ? String(row.disposition_served) : null
  }))
}

export interface SharedEquipmentHit {
  vin: string
  dot: number
  name: string | null
  rows: number
  firstDate: string
  lastDate: string
  /** Other USDOTs on this same VIN string. A wide count is a burned or pooled string. */
  otherCarriers: number
}

/** Other USDOTs that recorded the same VIN string. Not a company link and not a risk grade. */
export async function getSharedEquipment(dot: number, vins: string[], signal?: AbortSignal): Promise<SharedEquipmentHit[]> {
  const cleanDot = Math.floor(dot)
  const keys = [...new Set(vins.map(v => v.trim().toUpperCase().replace(/\s/g, '')).filter(v => /^[A-HJ-NPR-Z0-9]{17}$/.test(v) && !/^(.)\1{16}$/.test(v)))].slice(0, 40)
  if (!keys.length || !Number.isSafeInteger(cleanDot) || cleanDot <= 0) return []
  const { db, conn } = await getDuckDB()
  const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
  if (!idxUrl) return []
  const list = keys.map(v => `'${sqlLiteral(v)}'`).join(',')
  const source = sqlLiteral(idxUrl)
  const idxCols = await availableColumns(conn, idxUrl)
  const dateExpr = idxCols.has('insp_date')
    ? `strftime(min(${ddMonYyToDateSql('insp_date')}), '%Y-%m-%d') AS first_date,
        strftime(max(${ddMonYyToDateSql('insp_date')}), '%Y-%m-%d') AS last_date`
    : `CAST(NULL AS VARCHAR) AS first_date, CAST(NULL AS VARCHAR) AS last_date`
  const res = await queryDuckDB(`
    WITH hits AS (
      SELECT vin_norm, dot, count(*)::INTEGER AS n,
        ${dateExpr}
      FROM '${source}'
      WHERE vin_norm IN (${list}) AND dot IS NOT NULL AND dot <> ${cleanDot}
      GROUP BY vin_norm, dot
    ), wide AS (
      SELECT vin_norm, count(*)::INTEGER AS carriers FROM hits GROUP BY vin_norm
    )
    SELECT h.vin_norm, h.dot, h.n, h.first_date, h.last_date, w.carriers
    FROM hits h JOIN wide w USING (vin_norm)
    WHERE w.carriers <= 30
    ORDER BY w.carriers DESC, h.n DESC
    LIMIT 40
  `, { signal })
  const raw = res.toArray() as Array<Record<string, unknown>>
  if (!idxCols.has('insp_date') && raw.length) {
    const roadUrl = await resolveDataSource(db, 'roadside_units.parquet').catch(() => null)
    if (roadUrl) {
      const roadCols = await availableColumns(conn, roadUrl)
      if (roadCols.has('ymd') && roadCols.has('vin')) {
        const dotsForDates = [...new Set(raw.map(row => Number(row.dot)).filter(n => Number.isSafeInteger(n) && n > 0))]
        if (dotsForDates.length) {
          const dated = await queryDuckDB(`
            SELECT upper(regexp_replace(vin, '\\s', '', 'g')) AS vin_norm, dot,
              strftime(try_strptime(printf('%08d', min(ymd)), '%Y%m%d'), '%Y-%m-%d') AS first_date,
              strftime(try_strptime(printf('%08d', max(ymd)), '%Y%m%d'), '%Y-%m-%d') AS last_date
            FROM '${sqlLiteral(roadUrl)}'
            WHERE dot IN (${dotsForDates.join(',')})
              AND upper(regexp_replace(vin, '\\s', '', 'g')) IN (${list})
              AND ymd IS NOT NULL
            GROUP BY 1, 2
          `, { signal })
          const dates = new Map<string, { first: string; last: string }>()
          for (const row of dated.toArray() as Array<Record<string, unknown>>) {
            dates.set(`${row.vin_norm}|${row.dot}`, {
              first: String(row.first_date || ''),
              last: String(row.last_date || '')
            })
          }
          for (const row of raw) {
            const span = dates.get(`${row.vin_norm}|${row.dot}`)
            if (!span) continue
            row.first_date = span.first
            row.last_date = span.last
          }
        }
      }
    }
  }
  const dots = [...new Set(raw.map(r => Number(r.dot)).filter(n => Number.isSafeInteger(n) && n > 0))]
  const names = new Map<number, string>()
  if (dots.length) {
    const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
    const details = sqlLiteral(detailsUrl)
    const named = await queryDuckDB(`SELECT dot, name FROM '${details}' WHERE dot IN (${dots.join(',')})`, { signal })
    for (const row of named.toArray() as Array<Record<string, unknown>>) names.set(Number(row.dot), String(row.name || ''))
  }
  return raw.map(row => ({
    vin: String(row.vin_norm || ''),
    dot: Number(row.dot),
    name: names.get(Number(row.dot)) || null,
    rows: Number(row.n || 0),
    firstDate: String(row.first_date || ''),
    lastDate: String(row.last_date || ''),
    otherCarriers: Number(row.carriers || 0)
  }))
}

function getCacheKey(query: string, filters: SearchFilters, limit: number, offset: number = 0): string {
  return `${query.trim().toUpperCase()}|${filters.searchField || 'all'}|${predicateCacheKey(filters.predicates ?? [])}|${filters.preset || ''}|${boardStepCacheKey(filters.step)}|${limit}|${offset}`
}

// Cautare avansata cu streaming in timp real (progressive load & pagination)
export async function searchCarriers(
  query: string,
  filters: SearchFilters = {},
  limit = 50,
  offset = 0,
  onProgress?: (batch: CarrierSearchResult[]) => void,
  sort?: SortSpec | null
): Promise<CarrierSearchResult[]> {
  const cacheKey = `${getCacheKey(query, filters, limit, offset)}|${sort ? `${sort.key}:${sort.direction}` : ''}`
  const cached = queryCache.get(cacheKey)
  if (cached) {
    if (onProgress && cached.length > 5) onProgress(cached.slice(0, 10))
    return cached
  }

  const results = await withDatasetCacheFallback(() => searchCarriersInner(query, filters, limit, offset, onProgress, undefined, sort))
  if (results && results.length > 0) {
    if (queryCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = queryCache.keys().next().value
      if (firstKey) queryCache.delete(firstKey)
    }
    queryCache.set(cacheKey, results)
  }
  return results
}

/** Carriers for an exact set of USDOTs, in the same profile shape as a normal search. */
async function carriersForDots(
  conn: any,
  detailsUrl: string,
  safetyUrl: string,
  dots: number[],
  filters: SearchFilters,
  limit: number,
  offset: number,
  totalOut?: { value: number | null },
  sort?: SortSpec | null
): Promise<CarrierSearchResult[]> {
  const unique = [...new Set(dots.filter(n => Number.isSafeInteger(n) && n > 0))]
  if (!unique.length) return []
  const dcols = await availableColumns(conn, detailsUrl)
  const scols = await availableColumns(conn, safetyUrl)
  const predicates = filters.predicates ?? []
  assertPredicateColumns(predicates, dcols, scols)
  const extra = censusClauses(predicates, 'c.').join(' AND ')
  const vehicle = await vehicleClause(conn, predicates, 'c.dot')
  const { db } = await getDuckDB()
  const preset = await snapshotPresetClause(db, filters, 'c.dot', 'c.')
  const step = await boardStepClause('c.dot', filters.step)
  const safetyWhere = safetyClauses(predicates, '').join(' AND ')
  const where = `WHERE c.dot IN (${unique.join(',')})${extra ? ` AND ${extra}` : ''}${vehicle ? ` AND ${vehicle}` : ''}${preset ? ` AND ${preset}` : ''}${step ? ` AND ${step}` : ''}`
  const sql = buildOptimizedProfileQuery(detailsUrl, safetyUrl, dcols, scols, where, '', limit, offset, false, sort, safetyWhere)
  const rows = (await conn.query(sql)).toArray().map(mapCarrierRow)
  if (rows.length > 0 && totalOut) totalOut.value = unique.length
  return rows
}

/** What an inspection-id or report-number search resolved to. The list has no id column; this is how one row gets marked. */
export interface InspectionSearchHit {
  query: string
  kind: 'inspection_id' | 'report_number'
  dot: number
  /** YYYYMMDD. 0 when the date could not be read. */
  date: number
  state: string
  reportNumber: string
  inspectionId: string | null
}

const inspectionHitCache = new Map<string, InspectionSearchHit[]>()

/** Hits recorded while resolving this search. Empty when the query was not an inspection key. */
export function inspectionSearchHits(query: string): InspectionSearchHit[] {
  const compact = query.trim().replace(/\s+/g, '').toUpperCase()
  return inspectionHitCache.get(compact) ?? []
}

/** fx4q dates are YYYYMMDD; the unit index stores DD-MON-YY. A two-digit year is 20xx. */
function inspectionDateToYmd(raw: string): number {
  const s = raw.trim().toUpperCase()
  const digits = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (digits) return Number(digits[1]! + digits[2]! + digits[3]!)
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (iso) return Number(iso[1]! + iso[2]! + iso[3]!)
  return ddMonYyToYmd(s)
}

function rememberInspectionHits(query: string, hits: InspectionSearchHit[]) {
  if (hits.length) inspectionHitCache.set(query, hits)
}

/** One inspection_id from inspections_history.parquet. Generations built before the column return null. */
async function lookupInspectionId(inspectionId: string): Promise<InspectionSearchHit | null> {
  const cached = inspectionHitCache.get(inspectionId)
  if (cached?.length === 1 && cached[0]?.kind === 'inspection_id') return cached[0]
  if (!/^\d{8}$/.test(inspectionId)) return null
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const cols = await availableColumns(conn, historyUrl)
  if (!cols.has('inspection_id')) return null
  const source = sqlLiteral(historyUrl)
  const res = await queryDuckDB(`
    SELECT inspection_id, dot, report_no, st, date
    FROM '${source}'
    WHERE inspection_id = '${inspectionId}'
    LIMIT 2
  `)
  const rows = res.toArray() as Array<{ inspection_id?: string; dot?: number; report_no?: string; st?: string; date?: number }>
  if (rows.length !== 1) return null
  const row = rows[0]!
  if (String(row.inspection_id || '') !== inspectionId) return null
  const dot = Number(row.dot)
  if (!Number.isSafeInteger(dot) || dot <= 0) return null
  const hit: InspectionSearchHit = {
    query: inspectionId,
    kind: 'inspection_id',
    dot,
    date: inspectionDateToYmd(String(row.date || '')),
    state: String(row.st || '').trim().toUpperCase(),
    reportNumber: String(row.report_no || '').trim().toUpperCase(),
    inspectionId
  }
  rememberInspectionHits(inspectionId, [hit])
  return hit
}

/** A 10-character report number lives on the inspection row. The unit index is the second copy. */
async function lookupReportNumber(db: Awaited<ReturnType<typeof getDuckDB>>['db'], conn: Awaited<ReturnType<typeof getDuckDB>>['conn'], reportNumber: string): Promise<InspectionSearchHit[]> {
  const key = sqlLiteral(reportNumber)
  const hits: InspectionSearchHit[] = []
  const seen = new Set<string>()
  function push(dotRaw: unknown, dateRaw: unknown, stateRaw: unknown, reportRaw: unknown) {
    const dot = Number(dotRaw)
    if (!Number.isSafeInteger(dot) || dot <= 0) return
    const state = String(stateRaw || '').trim().toUpperCase()
    const date = inspectionDateToYmd(String(dateRaw || ''))
    const mark = `${dot}|${state}|${date}`
    if (seen.has(mark)) return
    seen.add(mark)
    hits.push({
      query: reportNumber,
      kind: 'report_number',
      dot,
      date,
      state,
      reportNumber: String(reportRaw || reportNumber).trim().toUpperCase(),
      inspectionId: null
    })
  }
  try {
    const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
    const cols = await availableColumns(conn, historyUrl)
    if (cols.has('report_no')) {
      const source = sqlLiteral(historyUrl)
      const res = await queryDuckDB(`
        SELECT DISTINCT dot, report_no, st, date
        FROM '${source}'
        WHERE upper(trim(CAST(report_no AS VARCHAR))) = '${key}' AND dot IS NOT NULL
      `)
      for (const row of res.toArray() as Array<{ dot?: unknown; report_no?: unknown; st?: unknown; date?: unknown }>) {
        push(row.dot, row.date, row.st, row.report_no)
      }
    }
  } catch (err) {
    console.warn('Could not read report numbers from inspection history:', err)
  }
  if (hits.length) return hits
  try {
    const roadUrl = await resolveDataSource(db, 'roadside_units.parquet').catch(() => null)
    if (roadUrl) {
      const roadCols = await availableColumns(conn, roadUrl)
      if (roadCols.has('report_number')) {
        const source = sqlLiteral(roadUrl)
        const res = await queryDuckDB(`
          SELECT DISTINCT dot, upper(trim(CAST(report_state AS VARCHAR))) AS report_state,
            CAST(insp_date AS VARCHAR) AS insp_date,
            upper(trim(CAST(report_number AS VARCHAR))) AS report_number
          FROM '${source}'
          WHERE upper(trim(report_number)) = '${key}' AND dot IS NOT NULL
        `)
        for (const row of res.toArray() as Array<{ dot?: unknown; report_state?: unknown; insp_date?: unknown; report_number?: unknown }>) {
          push(row.dot, row.insp_date, row.report_state, row.report_number)
        }
      }
    }
  } catch (err) {
    console.warn('Could not read report numbers from roadside units:', err)
  }
  if (hits.length) return hits
  try {
    const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
    if (!idxUrl) return hits
    const cols = await availableColumns(conn, idxUrl)
    if (!cols.has('report_number')) return hits
    const source = sqlLiteral(idxUrl)
    const res = await queryDuckDB(`
      SELECT DISTINCT dot, upper(trim(CAST(report_state AS VARCHAR))) AS report_state, CAST(insp_date AS VARCHAR) AS insp_date, upper(trim(CAST(report_number AS VARCHAR))) AS report_number
      FROM '${source}'
      WHERE upper(trim(report_number)) = '${key}' AND dot IS NOT NULL
    `)
    for (const row of res.toArray() as Array<{ dot?: unknown; report_state?: unknown; insp_date?: unknown; report_number?: unknown }>) {
      push(row.dot, row.insp_date, row.report_state, row.report_number)
    }
  } catch (err) {
    console.warn('Could not read report numbers from the VIN index:', err)
  }
  return hits
}

/** Fold a searched date into a newest-N history when that event sits outside the window. */
export async function withFocusedInspection(dot: number, rows: InspectionRecord[], query: string): Promise<InspectionRecord[]> {
  const hits = inspectionSearchHits(query).filter(hit => hit.dot === dot && hit.date > 0)
  if (!hits.length) return rows
  let merged = rows
  for (const hit of hits) {
    if (merged.some(row => row.date === hit.date && row.st === hit.state)) continue
    const extra = await getCarrierInspectionsOnDate(dot, hit.date)
    const sameState = hit.state ? extra.filter(row => row.st === hit.state) : extra
    const add = sameState.length ? sameState : extra
    if (add.length) merged = [...merged, ...add]
  }
  if (merged === rows) return rows
  return merged.sort((a, b) => b.date - a.date)
}

// Cautare avansata cu streaming in timp real (progressive load)
async function searchCarriersInner(
  query: string,
  filters: SearchFilters = {},
  limit = 50,
  offset = 0,
  onProgress?: (batch: CarrierSearchResult[]) => void,
  totalOut?: { value: number | null },
  sort?: SortSpec | null
): Promise<CarrierSearchResult[]> {
  const q = query.trim()
  if (!q && !hasBrowseFilters(filters)) {
    // An empty box with no filters must not scan the whole census.
    return []
  }
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const searchField = filters.searchField || 'all'
  const searchCols = await availableColumns(conn, detailsUrl)

  // The filing key is STREET|CITY|STATE|ZIP|COUNTRY. A typed line uses
  // spaces, commas, or semicolons for the same breaks. Split on those
  // separators, join with one space, and compare to the key with bars removed.
  const addressPhrase = q.toUpperCase().split(/[|,;]+|\s+/).filter(Boolean).join(' ')
  const wroteSeparator = /[|,;]/.test(q)
  const looksLikeStreet = /^\d+\s+\S/.test(addressPhrase) && /\b\d{5}(?:-\d{4})?\b/.test(addressPhrase)
  if (searchField === 'all' && (wroteSeparator || looksLikeStreet) && addressPhrase.split(' ').length >= 3) {
    const escaped = sqlLiteral(addressPhrase)
    const withoutCountry = addressPhrase.replace(/\s+US$/, '')
    const escapedShort = sqlLiteral(withoutCountry)
    const detailsSource = `'${sqlLiteral(detailsUrl)}'`
    try {
      const idxRes = await queryDuckDB(`
        SELECT DISTINCT dot FROM ${detailsSource}
        WHERE insight_address_key IS NOT NULL
          AND status = 'A'
          AND (
            replace(insight_address_key, '|', ' ') = '${escaped}'
            OR replace(insight_address_key, '|', ' ') = '${escapedShort}'
          )
      `)
      const dots = idxRes.toArray().map((r: any) => Number(r.dot)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
      if (dots.length > 0) {
        return carriersForDots(conn, detailsUrl, safetyUrl, dots, filters, limit, offset, totalOut, sort)
      }
    } catch {
      // Column missing on an older file: the text scan below still runs.
    }
  }
  const digits = q.replace(/\D/g, '')
  const compact = q.replace(/\s+/g, '').toUpperCase()

  // Inspection keys, only on the open search. A 10-character report number is
  // report_no on the inspection history, then report_number on the unit index.
  // An 8-digit inspection id is inspection_id on that same history. Both are
  // tried before a pure number is read as a USDOT, because parseInt would drop
  // the leading zeros on a report number and look up a different carrier.
  // A typed USDOT or MC field keeps the number path below.
  const isReportKey = /^[A-Z0-9]{10}$/.test(compact) && /\d/.test(compact)
  const isInspectionKey = /^\d{8}$/.test(compact)
  if (searchField === 'all' && (isReportKey || isInspectionKey)) {
    try {
      if (isReportKey) {
        const hits = await lookupReportNumber(db, conn, compact)
        rememberInspectionHits(compact, hits)
        const dots = [...new Set(hits.map(hit => hit.dot))]
        const rows = await carriersForDots(conn, detailsUrl, safetyUrl, dots, filters, limit, offset, totalOut, sort)
        if (rows.length > 0) return rows
        // The token is a report number. Do not continue into the USDOT cast.
        return []
      }
      const inspectionHit = await lookupInspectionId(compact)
      if (inspectionHit) {
        const rows = await carriersForDots(conn, detailsUrl, safetyUrl, [inspectionHit.dot], filters, limit, offset, totalOut, sort)
        if (rows.length > 0) return rows
      }
    } catch {
      // Index missing or the history file unreachable: a report number still must
      // not be re-read as a shorter USDOT. An inspection id may fall through.
      if (isReportKey) return []
    }
  }

  // FAST PATH: Pure number or MC docket input (e.g. "53467", "MC 138328", "MC138328")
  // Immediately query by exact integer key (c.dot = X or c.mc = X) - sub-50ms instant return!
  const isPureNumber = /^\d+$/.test(q)
  const isMcNumber = /^MC\s*\d+$/i.test(q)

  if ((isPureNumber || isMcNumber || searchField === 'dot' || searchField === 'mc') && digits.length >= 2) {
    const parsedNum = parseInt(digits, 10)
    if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
      const num = parsedNum
      const keyConditions: string[] = []
      if (isMcNumber || searchField === 'mc') {
        keyConditions.push(`c.mc = ${num}`)
      } else if (searchField === 'dot') {
        keyConditions.push(`c.dot = ${num}`)
      } else {
        keyConditions.push(`(c.dot = ${num} OR c.mc = ${num})`)
      }

      const dcols = await availableColumns(conn, detailsUrl)
      const scols = await availableColumns(conn, safetyUrl)
      const predicates = filters.predicates ?? []
      assertPredicateColumns(predicates, dcols, scols)
      keyConditions.push(...censusClauses(predicates, 'c.'))
      const vehicle = await vehicleClause(conn, predicates, 'c.dot')
      if (vehicle) keyConditions.push(vehicle)
      const preset = await snapshotPresetClause(db, filters, 'c.dot', 'c.')
      if (preset) keyConditions.push(preset)
      const step = await boardStepClause('c.dot', filters.step)
      if (step) keyConditions.push(step)
      const safetyWhere = safetyClauses(predicates, '').join(' AND ')

      try {
        // Two steps on purpose. An OR over dot and mc defeats row-group pruning, so
        // selecting the whole profile in one pass downloads nearly the entire file.
        // Find the matching DOTs from the key columns, then read only those rows.
        const keyResult = await conn.query(
          `SELECT c.dot FROM '${detailsUrl}' c WHERE ${keyConditions.join(' AND ')}`
        )
        const keyDots = keyResult.toArray().map((r: any) => Number(r.dot)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
        const fastRows = keyDots.length === 0
          ? []
          : (await conn.query(buildOptimizedProfileQuery(
              detailsUrl,
              safetyUrl,
              dcols,
              scols,
              `WHERE c.dot IN (${keyDots.join(',')})`,
              '',
              limit,
              0,
              false,
              sort,
              safetyWhere
            ))).toArray().map(mapCarrierRow)
        if (fastRows.length > 0) {
          return fastRows
        }
        // An exact DOT or MC that is absent from the active/pending snapshot.
        // Name search never reaches this branch. Inactive registrations stay out of it.
        // A predicate stays on the snapshot. The inactive census row does not carry it.
        if (!hasBrowseFilters(filters) && (isPureNumber || isMcNumber || searchField === 'dot' || searchField === 'mc')) {
          try {
            const live = await lookupMissedRegistration(num, isMcNumber || searchField === 'mc')
            if (live) return [live]
          } catch {
            // The inactive file is a fallback. A missing file continues the prefix search.
          }
        }
        // If exact key match not found (e.g. typing prefix like 534...), continue to standard prefix search
      } catch (e) {
        // Fall through to general query planner
      }
    }
  }

  // VIN / plate fast path. A 17-character VIN, or a plate that carries both a letter and
  // a digit (5-9 chars), is looked up in vin_plate_index.parquet; the matching DOTs are
  // then resolved through the normal carrier profile query. Plain digits never reach
  // here, so DOT numbers keep their own path. Names and phones are unaffected.
  const isVin = /^[A-HJ-NPR-Z0-9]{17}$/.test(compact)
  const isPlate = !isVin && /^[A-Z0-9]{5,9}$/.test(compact) && /[A-Z]/.test(compact) && /[0-9]/.test(compact)
  if (searchField === 'vehicle' && !isVin && !isPlate) {
    if (totalOut) totalOut.value = 0
    return []
  }
  if (isVin || isPlate) {
    const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
    if (idxUrl) {
      const key = sqlLiteral(compact)
      const matchCol = isVin ? 'vin_norm' : 'plate_norm'
      try {
        const source = sqlLiteral(idxUrl)
        const idxRes = await conn.query(
          `SELECT DISTINCT dot FROM '${source}' WHERE ${matchCol} = '${key}' AND dot IS NOT NULL`
        )
        const dots = idxRes.toArray().map((r: any) => Number(r.dot)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
        const idxRows = await carriersForDots(conn, detailsUrl, safetyUrl, dots, filters, limit, offset, totalOut, sort)
        if (idxRows.length > 0) return idxRows
      } catch (e) {
        // Index missing or unreadable: fall through to the general search.
      }
    }
    if (searchField === 'vehicle') {
      if (totalOut) totalOut.value = 0
      return []
    }
  }

  const conditions: string[] = []

  if (q) {
    const escaped = sqlLiteral(q.toUpperCase())
    const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => sqlLiteral(w))

    if (searchField === 'officer') {
      // Every typed word should match in officer_1 or officer_2 (order-independent)
      if (words.length > 1) {
        const wordConditions = words.map(w => 
          `(UPPER(coalesce(c.officer_1, '')) LIKE '%${w}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%${w}%')`
        )
        conditions.push(`(${wordConditions.join(' AND ')})`)
      } else {
        conditions.push(`(UPPER(coalesce(c.officer_1, '')) LIKE '%${escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%${escaped}%')`)
      }
    } else if (searchField === 'name') {
      if (words.length > 1) {
        const wordConditions = words.map(w => 
          `(UPPER(c.name) LIKE '%${w}%' OR UPPER(coalesce(c.dba, '')) LIKE '%${w}%')`
        )
        conditions.push(`(${wordConditions.join(' AND ')})`)
      } else {
        conditions.push(`(UPPER(c.name) LIKE '%${escaped}%' OR UPPER(coalesce(c.dba, '')) LIKE '%${escaped}%')`)
      }
    } else if (searchField === 'phone') {
      conditions.push(`c.phone LIKE '%${digits}%'`)
    } else if (searchField === 'email') {
      conditions.push(`UPPER(coalesce(c.email, '')) LIKE '%${escaped}%'`)
    } else if (searchField === 'dot') {
      if (digits) {
        // Fast path: if exact integer match is entered, use exact integer comparison to avoid casting 2.25M integers to strings
        const parsedNum = parseInt(digits, 10)
        if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
          conditions.push(`(c.dot = ${parsedNum} OR CAST(c.dot AS VARCHAR) LIKE '${digits}%')`)
        } else {
          conditions.push(`CAST(c.dot AS VARCHAR) LIKE '${digits}%'`)
        }
      }
    } else if (searchField === 'mc') {
      if (digits) {
        const parsedNum = parseInt(digits, 10)
        if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
          conditions.push(`(c.mc = ${parsedNum} OR CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '${digits}%')`)
        } else {
          conditions.push(`CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '${digits}%'`)
        }
      }
    } else {
      // Smart search across all fields (mc, dot, name/dba, officer, address, phone, email)
      if (words.length > 1) {
        // Multi-word search: each word must match somewhere in the carrier profile
        const wordClauses = words.map(w => {
          return `(
            UPPER(c.name) LIKE '%${w}%' OR
            UPPER(coalesce(c.dba, '')) LIKE '%${w}%' OR
            UPPER(coalesce(c.officer_1, '')) LIKE '%${w}%' OR
            UPPER(coalesce(c.officer_2, '')) LIKE '%${w}%' OR
            UPPER(coalesce(c.street, '')) LIKE '%${w}%' OR
            UPPER(coalesce(c.city, '')) LIKE '%${w}%' OR
            UPPER(coalesce(c.email, '')) LIKE '%${w}%'${searchCols.has('mail_street') ? ` OR UPPER(coalesce(c.mail_street, '')) LIKE '%${w}%' OR UPPER(coalesce(c.mail_city, '')) LIKE '%${w}%'` : ''}
          )`
        })
        conditions.push(`(${wordClauses.join(' AND ')})`)
      } else {
        const orClauses: string[] = [
          `UPPER(c.name) LIKE '%${escaped}%'`,
          `UPPER(coalesce(c.dba, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(c.officer_1, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(c.officer_2, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(c.street, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(c.city, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(c.email, '')) LIKE '%${escaped}%'`
        ]
        if (searchCols.has('mail_street')) orClauses.push(`UPPER(coalesce(c.mail_street, '')) LIKE '%${escaped}%'`)
        if (searchCols.has('mail_city')) orClauses.push(`UPPER(coalesce(c.mail_city, '')) LIKE '%${escaped}%'`)
        if (digits) {
          const parsedNum = parseInt(digits, 10)
          if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
            orClauses.push(`c.dot = ${parsedNum}`)
            orClauses.push(`c.mc = ${parsedNum}`)
          }
          if (digits.length >= 3) {
            orClauses.push(`CAST(c.dot AS VARCHAR) LIKE '${digits}%'`)
            orClauses.push(`CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '${digits}%'`)
          }
          if (digits.length >= 7) {
            orClauses.push(`c.phone LIKE '%${digits}%'`)
            if (searchCols.has('fax')) orClauses.push(`c.fax LIKE '%${digits}%'`)
            if (searchCols.has('cell_phone')) orClauses.push(`c.cell_phone LIKE '%${digits}%'`)
          }
        }
        conditions.push(`(${orClauses.join(' OR ')})`)
      }
    }
  }

  const predicates = filters.predicates ?? []
  conditions.push(...censusClauses(predicates, 'c.'))
  const vehicle = await vehicleClause(conn, predicates, 'c.dot')
  if (vehicle) conditions.push(vehicle)
  const preset = await snapshotPresetClause(db, filters, 'c.dot', 'c.')
  if (preset) conditions.push(preset)
  const step = await boardStepClause('c.dot', filters.step)
  if (step) conditions.push(step)

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  let orderByClause = ''
  if (q && searchField === 'officer') {
    const escaped = sqlLiteral(q.toUpperCase())
    const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => sqlLiteral(w))
    const multiWordCheck = words.length > 1
      ? `WHEN (${words.map(w => `(UPPER(coalesce(c.officer_1,'')) LIKE '%${w}%' OR UPPER(coalesce(c.officer_2,'')) LIKE '%${w}%')`).join(' AND ')}) THEN 70`
      : ''

    orderByClause = `
      ORDER BY (
        CASE
          WHEN UPPER(coalesce(c.officer_1, '')) = '${escaped}' OR UPPER(coalesce(c.officer_2, '')) = '${escaped}' THEN 100
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '${escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '${escaped}%' THEN 90
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '%${escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%${escaped}%' THEN 80
          ${multiWordCheck}
          ELSE 30
        END
      ) DESC, c.power_units DESC, c.dot ASC
    `
  } else if (q && searchField === 'name') {
    const escaped = sqlLiteral(q.toUpperCase())
    orderByClause = `
      ORDER BY (
        CASE
          WHEN UPPER(c.name) = '${escaped}' THEN 1000
          WHEN UPPER(coalesce(c.dba, '')) = '${escaped}' THEN 980
          WHEN UPPER(c.name) LIKE '${escaped} %' OR UPPER(c.name) LIKE '${escaped},%' OR UPPER(c.name) LIKE '${escaped}.%' THEN 900
          WHEN UPPER(coalesce(c.dba, '')) LIKE '${escaped} %' OR UPPER(coalesce(c.dba, '')) LIKE '${escaped},%' THEN 880
          WHEN UPPER(c.name) LIKE '${escaped}%' THEN 800
          WHEN UPPER(coalesce(c.dba, '')) LIKE '${escaped}%' THEN 780
          WHEN UPPER(c.name) LIKE '%${escaped}%' THEN 600
          WHEN UPPER(coalesce(c.dba, '')) LIKE '%${escaped}%' THEN 580
          ELSE 30
        END
      ) DESC, c.power_units DESC, c.dot ASC
    `
  } else if (q && searchField === 'all') {
    const escaped = sqlLiteral(q.toUpperCase())
    const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => sqlLiteral(w))
    const numCheck = digits ? `
      WHEN CAST(c.dot AS VARCHAR) = '${digits}' THEN 100
      WHEN CAST(coalesce(c.mc, 0) AS VARCHAR) = '${digits}' THEN 98
      WHEN CAST(c.dot AS VARCHAR) LIKE '${digits}%' THEN 92
      WHEN CAST(coalesce(c.mc, 0) AS VARCHAR) LIKE '${digits}%' THEN 90
    ` : ''

    const multiOfficerCheck = words.length > 1
      ? `WHEN (${words.map(w => `(UPPER(coalesce(c.officer_1,'')) LIKE '%${w}%' OR UPPER(coalesce(c.officer_2,'')) LIKE '%${w}%')`).join(' AND ')}) THEN 78`
      : ''
    const multiNameCheck = words.length > 1
      ? `WHEN (${words.map(w => `(UPPER(c.name) LIKE '%${w}%' OR UPPER(coalesce(c.dba,'')) LIKE '%${w}%')`).join(' AND ')}) THEN 75`
      : ''

    orderByClause = `
      ORDER BY (
        CASE
          ${numCheck}
          -- Tier 1: Exact company name or DBA match (Score 1000)
          WHEN UPPER(c.name) = '${escaped}' THEN 1000
          WHEN UPPER(coalesce(c.dba, '')) = '${escaped}' THEN 980

          -- Tier 2: Company name begins with whole search term (e.g. "SMARTLOG INC" for query "SMARTLOG") (Score 900)
          WHEN UPPER(c.name) LIKE '${escaped} %' OR UPPER(c.name) LIKE '${escaped},%' OR UPPER(c.name) LIKE '${escaped}.%' THEN 900
          WHEN UPPER(coalesce(c.dba, '')) LIKE '${escaped} %' OR UPPER(coalesce(c.dba, '')) LIKE '${escaped},%' THEN 880

          -- Tier 3: Company name prefix match (e.g. "SMARTLOGICS" for query "SMARTLOG") (Score 800)
          WHEN UPPER(c.name) LIKE '${escaped}%' THEN 800
          WHEN UPPER(coalesce(c.dba, '')) LIKE '${escaped}%' THEN 780

          -- Tier 4: Exact officer name match (Score 700)
          WHEN UPPER(coalesce(c.officer_1, '')) = '${escaped}' OR UPPER(coalesce(c.officer_2, '')) = '${escaped}' THEN 700
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '${escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '${escaped}%' THEN 650

          -- Tier 5: Substring match inside company name or DBA (Score 600)
          ${multiNameCheck}
          WHEN UPPER(c.name) LIKE '%${escaped}%' THEN 600
          WHEN UPPER(coalesce(c.dba, '')) LIKE '%${escaped}%' THEN 580

          -- Tier 6: Substring match in officer name (Score 400)
          ${multiOfficerCheck}
          WHEN UPPER(coalesce(c.officer_1, '')) LIKE '%${escaped}%' OR UPPER(coalesce(c.officer_2, '')) LIKE '%${escaped}%' THEN 400

          -- Tier 7: Secondary metadata matches (Street, City, Email) (Score 100)
          -- A match in email or street address should NEVER outrank a company name match!
          WHEN UPPER(coalesce(c.city, '')) = '${escaped}' THEN 150
          WHEN UPPER(coalesce(c.street, '')) LIKE '%${escaped}%' OR UPPER(coalesce(c.city, '')) LIKE '%${escaped}%' THEN 100
          WHEN UPPER(coalesce(c.email, '')) LIKE '%${escaped}%' THEN 50
          ELSE 10
        END
      ) DESC, c.power_units DESC, c.dot ASC
    `
  }

  const dcols = await availableColumns(conn, detailsUrl)
  const scols = await availableColumns(conn, safetyUrl)
  assertPredicateColumns(predicates, dcols, scols)
  const safetyWhere = safetyClauses(predicates, '').join(' AND ')
  const withTotal = !!totalOut
  // Ranked text search reads in two steps: rank and count on the searched columns,
  // then fetch the wide profile for the page's DOTs only. Column sorts and safety
  // filters need the join before LIMIT, so they keep the single query.
  const twoStep = !!orderByClause && !sort && !safetyWhere.trim()
  let sql = ''

  try {
    let pageWhere = whereClause
    let pageOffset = offset
    let skipPage = false
    if (twoStep) {
      const safeLimit = Math.max(1, Math.min(1000, Number.isFinite(limit) ? Math.floor(limit) : 50))
      const safeOffset = Math.max(0, Number.isFinite(offset) ? Math.floor(offset) : 0)
      sql = `SELECT c.dot${withTotal ? ', count(*) OVER () AS match_total' : ''} FROM '${detailsUrl}' c ${whereClause} ${orderByClause} LIMIT ${safeLimit} OFFSET ${safeOffset}`
      const keyRows = (await conn.query(sql)).toArray()
      if (withTotal && totalOut) totalOut.value = Number((keyRows[0] as any)?.match_total ?? 0)
      const pageDots = keyRows.map((r: any) => Number(r.dot)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
      skipPage = pageDots.length === 0
      pageWhere = `WHERE c.dot IN (${pageDots.join(',')})`
      pageOffset = 0
    }
    let rawRows: any[] = []
    if (!skipPage) {
      sql = buildOptimizedProfileQuery(detailsUrl, safetyUrl, dcols, scols, pageWhere, orderByClause, limit, pageOffset, withTotal && !twoStep, sort, safetyWhere)
      rawRows = (await conn.query(sql)).toArray()
    }
    if (withTotal && totalOut && !twoStep) {
      // match_total rides on every row of the page; 0 rows means an empty match set.
      const first = rawRows[0] as any
      const rawTotal = first?.match_total ?? first?.toJSON?.().match_total
      totalOut.value = rawTotal == null ? 0 : Number(rawTotal)
    }
    const allRows = rawRows.map(mapCarrierRow)
    
    // If onProgress callback is provided and we have multiple items, emit fast first batch
    if (onProgress && allRows.length > 5) {
      onProgress(allRows.slice(0, 10))
    }

    // Offline downloads are explicit user actions, never a side effect of search.

    return allRows
  } catch (err) {
    console.error('DuckDB query error in searchCarriers:', err, 'SQL:', sql)
    throw err
  }
}

/**
 * Search + total match count in a SINGLE table scan.
 *
 * Previously index.vue fired searchCarriers() and countMatchingCarriers() as two
 * independent queries, so every keystroke-submitted search scanned the seven
 * searchable text columns twice (~1.2s native, doubled in WASM). The count is now
 * computed by a window aggregate inside the same query that produces the page.
 *
 * Results are deliberately not served from the LRU cache here: a cached page would
 * carry a stale total for the paging offset. Paging still goes through searchCarriers.
 */
export async function searchCarriersWithTotal(
  query: string,
  filters: SearchFilters = {},
  limit = 50,
  offset = 0,
  onProgress?: (batch: CarrierSearchResult[]) => void,
  sort?: SortSpec | null
): Promise<{ rows: CarrierSearchResult[]; total: number }> {
  const totalOut = { value: null as number | null }
  const rows = await withDatasetCacheFallback(() =>
    searchCarriersInner(query, filters, limit, offset, onProgress, totalOut, sort)
  )
  return { rows, total: totalOut.value ?? rows.length }
}

// Match count for the current query. Counts against carriers_details.parquet,
// the same artifact searchCarriers reads. It must never move to a leaner index:
// the old search_index.parquet carried only dot/mc/name/city/st/trucks (it was
// dropped 2026-10-27 for exactly this reason — never queried, and counting there
// undercounted every officer, DBA, street and email match; measured "WERNER"
// 143 there vs 435 real matches).
export async function countMatchingCarriers(query: string, filters: SearchFilters = {}): Promise<number> {
  const q = query.trim()
  if (!q && !hasBrowseFilters(filters)) return 0
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const searchField = filters.searchField || 'all'
  const searchCols = await availableColumns(conn, detailsUrl)
  const escaped = sqlLiteral(q.toUpperCase())
  const digits = q.replace(/\D/g, '')
  const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => sqlLiteral(w))
  const conditions: string[] = []

  if (q) {
    const isPureNumber = /^\d+$/.test(q)
    const isMcNumber = /^MC\s*\d+$/i.test(q)
    if (isPureNumber) {
      const parsedNum = parseInt(digits, 10)
      if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
        conditions.push(`(dot = ${parsedNum} OR mc = ${parsedNum} OR CAST(dot AS VARCHAR) LIKE '${digits}%')`)
      } else {
        conditions.push(`CAST(dot AS VARCHAR) LIKE '${digits}%'`)
      }
    } else if (isMcNumber) {
      const parsedNum = parseInt(digits, 10)
      if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
        conditions.push(`mc = ${parsedNum}`)
      } else {
        conditions.push(`CAST(coalesce(mc, 0) AS VARCHAR) LIKE '${digits}%'`)
      }
    } else if (searchField === 'officer') {
      conditions.push(words.length > 1
        ? `(${words.map(w => `(UPPER(coalesce(officer_1, '')) LIKE '%${w}%' OR UPPER(coalesce(officer_2, '')) LIKE '%${w}%')`).join(' AND ')})`
        : `(UPPER(coalesce(officer_1, '')) LIKE '%${escaped}%' OR UPPER(coalesce(officer_2, '')) LIKE '%${escaped}%')`)
    } else if (searchField === 'name') {
      conditions.push(words.length > 1
        ? `(${words.map(w => `(UPPER(name) LIKE '%${w}%' OR UPPER(coalesce(dba, '')) LIKE '%${w}%')`).join(' AND ')})`
        : `(UPPER(name) LIKE '%${escaped}%' OR UPPER(coalesce(dba, '')) LIKE '%${escaped}%')`)
    } else if (searchField === 'phone') {
      conditions.push(`phone LIKE '%${digits}%'`)
    } else if (searchField === 'email') {
      conditions.push(`UPPER(coalesce(email, '')) LIKE '%${escaped}%'`)
    } else if (searchField === 'dot') {
      if (digits) {
        const parsedNum = parseInt(digits, 10)
        if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
          conditions.push(`(dot = ${parsedNum} OR CAST(dot AS VARCHAR) LIKE '${digits}%')`)
        } else {
          conditions.push(`CAST(dot AS VARCHAR) LIKE '${digits}%'`)
        }
      }
    } else if (searchField === 'mc') {
      if (digits) {
        const parsedNum = parseInt(digits, 10)
        if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
          conditions.push(`(mc = ${parsedNum} OR CAST(coalesce(mc, 0) AS VARCHAR) LIKE '${digits}%')`)
        } else {
          conditions.push(`CAST(coalesce(mc, 0) AS VARCHAR) LIKE '${digits}%'`)
        }
      }
    } else {
      // Smart search — same field surface as searchCarriersInner.
      if (words.length > 1) {
        conditions.push(`(${words.map(w => `(
            UPPER(name) LIKE '%${w}%' OR
            UPPER(coalesce(dba, '')) LIKE '%${w}%' OR
            UPPER(coalesce(officer_1, '')) LIKE '%${w}%' OR
            UPPER(coalesce(officer_2, '')) LIKE '%${w}%' OR
            UPPER(coalesce(street, '')) LIKE '%${w}%' OR
            UPPER(coalesce(city, '')) LIKE '%${w}%' OR
            UPPER(coalesce(email, '')) LIKE '%${w}%'${searchCols.has('mail_street') ? ` OR UPPER(coalesce(mail_street, '')) LIKE '%${w}%' OR UPPER(coalesce(mail_city, '')) LIKE '%${w}%'` : ''})`).join(' AND ')})`)
      } else {
        const orClauses = [
          `UPPER(name) LIKE '%${escaped}%'`,
          `UPPER(coalesce(dba, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(officer_1, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(officer_2, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(street, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(city, '')) LIKE '%${escaped}%'`,
          `UPPER(coalesce(email, '')) LIKE '%${escaped}%'`
        ]
        if (searchCols.has('mail_street')) orClauses.push(`UPPER(coalesce(mail_street, '')) LIKE '%${escaped}%'`)
        if (searchCols.has('mail_city')) orClauses.push(`UPPER(coalesce(mail_city, '')) LIKE '%${escaped}%'`)
        if (digits) {
          const parsedNum = parseInt(digits, 10)
          if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
            orClauses.push(`dot = ${parsedNum}`, `mc = ${parsedNum}`)
          }
          if (digits.length >= 3) {
            orClauses.push(`CAST(dot AS VARCHAR) LIKE '${digits}%'`, `CAST(coalesce(mc, 0) AS VARCHAR) LIKE '${digits}%'`)
          }
          if (digits.length >= 7) {
            orClauses.push(`phone LIKE '%${digits}%'`)
            if (searchCols.has('fax')) orClauses.push(`fax LIKE '%${digits}%'`)
            if (searchCols.has('cell_phone')) orClauses.push(`cell_phone LIKE '%${digits}%'`)
          }
        }
        conditions.push(`(${orClauses.join(' OR ')})`)
      }
    }
  }

  const predicates = filters.predicates ?? []
  const dcols = await availableColumns(conn, detailsUrl)
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const scols = await availableColumns(conn, safetyUrl)
  assertPredicateColumns(predicates, dcols, scols)
  conditions.push(...censusClauses(predicates, ''))
  const vehicle = await vehicleClause(conn, predicates, 'dot')
  if (vehicle) conditions.push(vehicle)
  const preset = await snapshotPresetClause(db, filters, 'dot', '')
  if (preset) conditions.push(preset)
  const step = await boardStepClause('dot', filters.step)
  if (step) conditions.push(step)
  const safety = safetyClauses(predicates, 's.')

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const sql = safety.length
    ? `WITH census AS (SELECT dot FROM '${detailsUrl}' ${where})
       SELECT count(*)::INTEGER AS n FROM census c
       LEFT JOIN '${safetyUrl}' s ON c.dot = s.dot_number
       WHERE ${safety.join(' AND ')}`
    : `SELECT count(*)::INTEGER AS n FROM '${detailsUrl}' ${where}`
  try {
    const res = await conn.query(sql)
    const row = res.toArray()[0] as Record<string, unknown> | undefined
    return Number(row?.n ?? row?.['count_star()'] ?? 0)
  } catch (err) {
    console.error('DuckDB query error in countMatchingCarriers:', err)
    // Propagate. A failed count is not "zero matches" — returning 0 here would
    // render a query failure as the positive claim "no carriers match", the same
    // false-negative class fixed in batchLookupCarriers. Note the early return
    // above is different: an empty query with no filters genuinely matches
    // everything, and 0 is the correct answer there.
    throw err
  }
}

// Bulk check (pentru lipirea unei liste de MC sau DOT-uri)
export async function batchLookupCarriers(identifiers: (number | string)[]): Promise<CarrierSearchResult[]> {
  return withDatasetCacheFallback(() => batchLookupCarriersInner(identifiers))
}

async function batchLookupCarriersInner(identifiers: (number | string)[]): Promise<CarrierSearchResult[]> {
  if (identifiers.length === 0) return []
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')

  const dotList: number[] = []
  const mcList: number[] = []

  for (const raw of identifiers) {
    const str = String(raw).trim()
    const digitsStr = str.replace(/\D/g, '')
    if (digitsStr) {
      const parsedNum = parseInt(digitsStr, 10)
      if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
        if (str.toUpperCase().startsWith('MC')) {
          mcList.push(parsedNum)
        } else {
          dotList.push(parsedNum)
        }
      }
    }
  }

  const clauses: string[] = []
  if (dotList.length > 0) clauses.push(`c.dot IN (${dotList.slice(0, 100).join(',')})`)
  if (mcList.length > 0) clauses.push(`c.mc IN (${mcList.slice(0, 100).join(',')})`)

  if (clauses.length === 0) return []

  const dcols = await availableColumns(conn, detailsUrl)
  const scols = await availableColumns(conn, safetyUrl)
  const sql = buildOptimizedProfileQuery(
    detailsUrl,
    safetyUrl,
    dcols,
    scols,
    `WHERE ${clauses.join(' OR ')}`,
    '',
    100
  )

  try {
    const arrowResult = await conn.query(sql)
    return arrowResult.toArray().map(mapCarrierRow)
  } catch (err) {
    console.error('Batch lookup error:', err)
    // Propagate. Returning [] here made a failed read indistinguishable from a
    // legitimate "no such carrier", and the caller renders [] as
    // "None of the N identifiers were found in the database" — a false negative
    // about carriers that may well exist. The caller already has a try/catch
    // that surfaces the real message.
    throw err
  }
}

/** Snapshot diffs only. Inspections and crashes already render on the carrier row. */
const FILING_CHANGE_CATEGORIES = ['carrier_status', 'authority', 'insurance', 'fleet', 'safety_rating', 'operations', 'registration', 'identity', 'contact'] as const
const FILING_CHANGE_SQL = FILING_CHANGE_CATEGORIES.map(category => `'${category}'`).join(',')

export interface FleetStepLeader {
  dot: number
  name: string
  st: string | null
  change_type: 'power_units_changed' | 'cdl_drivers_changed'
  old_n: number
  new_n: number
  delta: number
  observed_at: string | null
}

/** Largest positive MCS-150 steps in the last 180 days of the ledger. Latest step per USDOT per field. */
export async function getFleetStepLeaders(limit = 8): Promise<{ trucks: FleetStepLeader[]; cdl: FleetStepLeader[]; fleetEvents: number }> {
  const n = Math.max(1, Math.min(100, Math.floor(limit)))
  const published = (await loadSnapshotStats())?.fleet_steps
  if (published && Array.isArray(published.trucks) && Array.isArray(published.cdl)) {
    return {
      trucks: published.trucks.slice(0, n),
      cdl: published.cdl.slice(0, n),
      fleetEvents: Number(published.fleetEvents || 0)
    }
  }
  return withDatasetCacheFallback(async () => {
    const { db, conn } = await getDuckDB()
    const changesUrl = await resolveDataSource(db, 'changes.parquet')
    const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
    const sql = `
      WITH steps AS (
        SELECT ch.dot, ch.change_type,
          try_cast(ch.old_value AS INTEGER) AS old_n,
          try_cast(ch.new_value AS INTEGER) AS new_n,
          ch.first_observed_at,
          c.name AS carrier_name,
          coalesce(ch.st, c.st) AS st
        FROM '${changesUrl}' ch
        LEFT JOIN (SELECT DISTINCT dot, name, st FROM '${detailsUrl}') c ON ch.dot = c.dot
        WHERE ch.change_type IN ('power_units_changed', 'cdl_drivers_changed')
          AND try_cast(ch.old_value AS INTEGER) IS NOT NULL
          AND try_cast(ch.new_value AS INTEGER) IS NOT NULL
          AND epoch(coalesce(ch.source_updated_at, ch.first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - 180 * 86400 FROM '${changesUrl}')
      ),
      latest AS (
        SELECT *, row_number() OVER (
          PARTITION BY dot, change_type
          ORDER BY first_observed_at DESC NULLS LAST
        ) AS rn
        FROM steps
        WHERE new_n > old_n
      )
      SELECT dot, change_type, old_n, new_n, new_n - old_n AS delta,
        first_observed_at, carrier_name, st
      FROM latest
      WHERE rn = 1
      ORDER BY delta DESC
    `
    const fleetEvents = Number((await queryDuckDB(`
      SELECT count(*) AS n FROM '${changesUrl}'
      WHERE change_type IN ('power_units_changed', 'cdl_drivers_changed')
        AND epoch(coalesce(source_updated_at, first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - 180 * 86400 FROM '${changesUrl}')
    `)).toArray()[0].n)
    const result = await conn.query(sql)
    const trucks: FleetStepLeader[] = []
    const cdl: FleetStepLeader[] = []
    for (const row of result.toArray()) {
      const item: FleetStepLeader = {
        dot: Number(row.dot),
        name: String(row.carrier_name || '(Carrier name unavailable)'),
        st: row.st ? String(row.st) : null,
        change_type: String(row.change_type) as FleetStepLeader['change_type'],
        old_n: Number(row.old_n),
        new_n: Number(row.new_n),
        delta: Number(row.delta),
        observed_at: row.first_observed_at ? normalizeChangeTimestamp(row.first_observed_at) : null
      }
      if (item.change_type === 'power_units_changed' && trucks.length < n) trucks.push(item)
      if (item.change_type === 'cdl_drivers_changed' && cdl.length < n) cdl.push(item)
    }
    return { trucks, cdl, fleetEvents }
  })
}

export async function getCarrierChanges(options: {
  windowDays?: number | null
  category?: string
  limit?: number
  offset?: number
  dot?: number
} = {}): Promise<CarrierChange[]> {
  return withDatasetCacheFallback(() => getCarrierChangesInner(options))
}

async function getCarrierChangesInner(options: {
  windowDays?: number | null
  category?: string
  limit?: number
  offset?: number
  dot?: number
} = {}): Promise<CarrierChange[]> {
  if (options.windowDays !== undefined && options.windowDays !== null &&
      (!Number.isSafeInteger(options.windowDays) || options.windowDays <= 0)) {
    throw new Error('Invalid change-feed window')
  }
  if (options.category !== undefined && options.category !== 'all' &&
      !FILING_CHANGE_CATEGORIES.includes(options.category as typeof FILING_CHANGE_CATEGORIES[number])) {
    throw new Error('Invalid change-feed category')
  }
  if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit <= 0)) {
    throw new Error('Invalid change-feed limit')
  }
  if (options.offset !== undefined && (!Number.isSafeInteger(options.offset) || options.offset < 0 || options.offset > 9007199254740991)) {
    throw new Error('Invalid change-feed offset')
  }
  if (options.dot !== undefined && (!Number.isSafeInteger(options.dot) || options.dot <= 0 || options.dot > 4294967295)) {
    throw new Error('Invalid carrier USDOT')
  }
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const conditions: string[] = []
  if (typeof options.windowDays === 'number') {
    conditions.push(`epoch(coalesce(ch.source_updated_at, ch.first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - ${Math.floor(options.windowDays) * 86400} FROM '${changesUrl}')`)
  }
  if (options.category && options.category !== 'all') {
    conditions.push(`category = '${sqlLiteral(options.category)}'`)
  } else {
    conditions.push(`category IN (${FILING_CHANGE_SQL})`)
  }
  if (options.dot !== undefined) {
    conditions.push(`ch.dot = ${options.dot}`)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  // 5000 covers a single USDOT in the current ledger (largest measured slice: 1,037
  // rows for USDOT 86876 on the 2026-10-28 changes.parquet). A truncated read
  // must be labeled; do not raise this to pull the whole multi-carrier feed.
  const limit = Math.min(5000, options.limit ?? 500)
  const offset = options.offset ?? 0
  const sql = `
    SELECT ch.change_id, ch.dot, ch.category, ch.change_type, ch.title, ch.description,
      ch.source_updated_at, ch.event_date, ch.old_value, ch.new_value, ch.first_observed_at,
      ch.source_dataset, c.name AS carrier_name, coalesce(ch.st, c.st) AS st
    FROM '${changesUrl}' ch
    LEFT JOIN (SELECT DISTINCT dot, name, st FROM '${detailsUrl}') c ON ch.dot = c.dot
    ${where}
    ORDER BY coalesce(ch.source_updated_at, ch.first_observed_at) DESC NULLS LAST,
      ch.first_observed_at DESC NULLS LAST, ch.change_id ASC
    LIMIT ${limit} OFFSET ${offset}
  `

  try {
    const result = await conn.query(sql)
    return result.toArray().map((row: any) => ({
      change_id: String(row.change_id),
      dot: Number(row.dot),
      category: String(row.category),
      change_type: String(row.change_type),
      title: String(row.title),
      description: String(row.description),
      source_updated_at: row.source_updated_at ? normalizeChangeTimestamp(row.source_updated_at) : null,
      event_date: row.event_date ? normalizeChangeTimestamp(row.event_date) : null,
      old_value: row.old_value == null ? null : String(row.old_value),
      new_value: row.new_value == null ? null : String(row.new_value),
      first_observed_at: row.first_observed_at ? normalizeChangeTimestamp(row.first_observed_at) : null,
      source_dataset: String(row.source_dataset),
      carrier_name: String(row.carrier_name || '(Carrier name unavailable)'),
      st: row.st ? String(row.st) : null,
    }))
  } catch (error) {
    console.error('DuckDB query error in getCarrierChanges:', error)
    throw error
  }
}

const FILING_CHANGE_TYPES = new Set([
  'status_changed', 'carrier_deactivated', 'carrier_reactivated',
  'op_type_changed', 'mcs150_date_changed', 'hazmat_indicator_changed', 'general_freight_changed',
  'common_auth_changed', 'contract_auth_changed', 'broker_auth_changed',
  'property_chk_changed', 'passenger_chk_changed', 'hhg_chk_changed',
  'private_auth_chk_changed', 'enterprise_chk_changed',
  'bipd_on_file_changed', 'bond_on_file_changed', 'cargo_file_changed', 'bipd_required_amount_changed',
  'bond_required_changed', 'cargo_required_changed',
  'power_units_changed', 'truck_units_changed', 'bus_units_changed', 'drivers_changed', 'cdl_drivers_changed',
  'intrastate_drivers_changed',
  'mcs150_mileage_changed', 'mcs150_mileage_year_changed', 'safety_rating_changed',
  'safety_rating_date_changed', 'review_date_changed', 'review_type_changed', 'add_date_changed',
  'name_changed', 'dba_changed', 'officer_1_changed', 'officer_2_changed', 'mc_changed',
  'business_org_desc_changed', 'carship_changed',
  'street_changed', 'city_changed', 'st_changed', 'zip_changed', 'country_changed',
  'phone_changed', 'fax_changed', 'cell_phone_changed', 'email_changed',
  'mail_street_changed', 'mail_city_changed', 'mail_st_changed', 'mail_zip_changed', 'mail_country_changed',
  ...CENSUS_COMPANY_CHANGE_TYPES
])

/** Distinct active-profile USDOTs with one of these filing change types in the retained ledger.
 *  Newest observation first. The total is distinct USDOTs, not change rows. */
export async function getChangeTypeCarrierPage(changeTypes: string[], offset = 0, limit = 50): Promise<{ total: number; dots: number[] }> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid change-feed offset')
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) throw new Error('Invalid change-feed limit')
  const types = [...new Set(changeTypes.map(type => type.trim()).filter(type => FILING_CHANGE_TYPES.has(type)))]
  if (!types.length) throw new Error('Invalid change type')
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const src = `'${sqlLiteral(changesUrl)}'`
  const details = `'${sqlLiteral(detailsUrl)}'`
  const typeSql = types.map(type => `'${sqlLiteral(type)}'`).join(',')
  const where = `ch.change_type IN (${typeSql})`
  const countRes = await queryDuckDB(`
    SELECT count(DISTINCT ch.dot)::INTEGER AS total
    FROM ${src} ch
    JOIN (SELECT DISTINCT dot FROM ${details}) c ON c.dot = ch.dot
    WHERE ${where}
  `)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await queryDuckDB(`
    SELECT ch.dot
    FROM ${src} ch
    JOIN (SELECT DISTINCT dot FROM ${details}) c ON c.dot = ch.dot
    WHERE ${where}
    GROUP BY ch.dot
    ORDER BY max(epoch(coalesce(ch.source_updated_at, ch.first_observed_at))) DESC, ch.dot ASC
    LIMIT ${limit} OFFSET ${offset}
  `)
  return { total, dots: page.toArray().map((row: { dot: unknown }) => Number(row.dot)).filter(dot => Number.isSafeInteger(dot) && dot > 0) }
}

/** Distinct USDOTs with a filing-change row in the ledger window.
 *  The window matches the change ledger: days before the latest ledger time, not the wall clock.
 *  `total` is distinct USDOTs. It is not the number of change rows. */
export async function getFilingChangeCarrierPage(offset = 0, limit = 50, windowDays = 1): Promise<{ total: number; dots: number[] }> {
  if (!Number.isSafeInteger(windowDays) || windowDays <= 0) throw new Error('Invalid change-feed window')
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid change-feed offset')
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) throw new Error('Invalid change-feed limit')
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const src = `'${sqlLiteral(changesUrl)}'`
  const where = `category IN (${FILING_CHANGE_SQL}) AND epoch(coalesce(source_updated_at, first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - ${Math.floor(windowDays) * 86400} FROM ${src})`
  const countRes = await queryDuckDB(`SELECT count(DISTINCT dot)::INTEGER AS total FROM ${src} WHERE ${where}`)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await queryDuckDB(`
    SELECT dot
    FROM ${src}
    WHERE ${where}
    GROUP BY dot
    ORDER BY max(epoch(coalesce(source_updated_at, first_observed_at))) DESC, dot ASC
    LIMIT ${limit} OFFSET ${offset}
  `)
  return { total, dots: page.toArray().map((row: { dot: unknown }) => Number(row.dot)).filter(dot => Number.isSafeInteger(dot) && dot > 0) }
}

/** Distinct profile USDOTs whose insight key is one of the published shared values.
 *  A carrier on two of those values counts once. The total is not the sum of the board counts. */
export async function getInsightKeyCarrierPage(
  column: 'insight_phone_key' | 'insight_email_key' | 'insight_address_key',
  keys: string[],
  offset = 0,
  limit = 50
): Promise<{ total: number; dots: number[] }> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid list offset')
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) throw new Error('Invalid list limit')
  const usable = keys.map(key => key.trim()).filter(Boolean).slice(0, 100)
  if (!usable.length) return { total: 0, dots: [] }
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const cols = await availableColumns(conn, detailsUrl)
  if (!cols.has(column)) throw new Error(`This snapshot has no ${column}`)
  const src = `'${sqlLiteral(detailsUrl)}'`
  const list = usable.map(key => `'${sqlLiteral(key)}'`).join(',')
  const where = `${column} IN (${list})`
  const countRes = await queryDuckDB(`SELECT count(DISTINCT dot)::INTEGER AS total FROM ${src} WHERE ${where}`)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await queryDuckDB(`
    SELECT DISTINCT dot
    FROM ${src}
    WHERE ${where}
    ORDER BY dot
    LIMIT ${limit} OFFSET ${offset}
  `)
  return { total, dots: page.toArray().map((row: { dot: unknown }) => Number(row.dot)).filter(dot => Number.isSafeInteger(dot) && dot > 0) }
}

export async function getCarrierChangeSummary(windowDays: number | null = 1, dot?: number) {
  return withDatasetCacheFallback(() => getCarrierChangeSummaryInner(windowDays, dot))
}

async function getCarrierChangeSummaryInner(windowDays: number | null = 1, dot?: number) {
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const conditions: string[] = []
  if (typeof windowDays === 'number' && windowDays > 0) {
    conditions.push(`epoch(coalesce(source_updated_at, first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - ${Math.floor(windowDays) * 86400} FROM '${changesUrl}')`)
  }
  if (dot !== undefined) {
    if (!Number.isSafeInteger(dot) || dot <= 0) throw new Error('Invalid carrier USDOT')
    conditions.push(`dot = ${dot}`)
  }
  conditions.push(`category IN (${FILING_CHANGE_SQL})`)
  const timeCondition = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const result = await queryDuckDB(`
    SELECT category, count(*)::INTEGER AS change_count
    FROM '${changesUrl}' ${timeCondition}
    GROUP BY category
  `)
  return result.toArray().map((row: any) => ({ category: String(row.category), count: Number(row.change_count) }))
}

export async function getChangeFeedMetadata(): Promise<ChangeFeedMetadata> {
  const response = await fetch(getParquetUrl('data/change-feed-meta.json'), { cache: 'no-cache' })
  if (!response.ok) throw new Error(`Change-feed metadata unavailable (HTTP ${response.status})`)
  return await response.json() as ChangeFeedMetadata
}

export interface SharedCarrierGroupResult {
  total: number
  carriers: CarrierSearchResult[]
  /** Null when inactive filings were not requested, or the snapshot has no file. */
  inactiveTotal: number | null
  inactiveCarriers: CarrierSearchResult[]
  /** True when the caller asked for inactive filings and this snapshot has no companion file. */
  inactiveMissing: boolean
}

const ALLOWED_INSIGHT_COLUMNS: Record<'phone' | 'email' | 'address', string> = {
  phone: 'insight_phone_key',
  email: 'insight_email_key',
  address: 'insight_address_key'
}

// ---------------------------------------------------------------------------
// Sender-to-record correspondence — the one check that precedes the Rate Con.
//
// The question a broker actually has to answer is narrow: "is the address that
// just emailed me the address FMCSA has on file for the USDOT it claims to be?"
// That is layer 1 of the four questions (AGENTS.md §3.7b). It is answered by
// comparing two strings, not by a score, a model, or a sensor.
//
// What this returns is deliberately narrow:
//   match      - the address is on file for exactly the USDOT supplied
//   no-record  - the USDOT has no email published in this snapshot
//   mismatch   - the address is not the one on file for that USDOT
//   shared     - the address is on file for several USDOTs, so it cannot
//                distinguish one of them (the honest majority case: an honest
//                owner-operator with one mailbox, or a shared dispatch desk)
//   unknown    - the query failed or the dataset lacks the column. NEVER folded
//                into no-record: a failed read is not a negative finding.
//
// It does NOT answer whether the mailbox is still controlled by the carrier
// (layer 2), whether the sender may commit this load (layer 3), or whether the
// pickup is authorised (layer 4). Those stay the reader's problem, and the UI
// says so out loud.
// ---------------------------------------------------------------------------

export type SenderMatchVerdict = 'match' | 'no-record' | 'mismatch' | 'shared' | 'unknown'

export interface SenderMatchResult {
  verdict: SenderMatchVerdict
  /** Normalized address that was checked. */
  queriedEmail: string
  /** USDOT the caller claimed, when one was supplied. */
  claimedDot: number | null
  /** The actual raw email on file for the claimed USDOT in the federal census, if one was found. */
  onFileEmail?: string | null
  /** The actual raw phone number on file for the claimed USDOT in the federal census, if one was found. */
  onFilePhone?: string | null
  /** Total number of active carriers listing the queried address (not the page size). */
  total: number
  /** First page of carriers listing the queried address. */
  carriers: Array<{ dot: number; name: string; st: string | null }>
  /** Snapshot date this answer came from, from the manifest when available. */
  snapshot: string | null
}

function normalizeEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase()
}// Every answer carries its vintage. Cached once per page load; a missing manifest
// is not an error, it just means the answer cannot be dated.
let snapshotPromise: Promise<string | null> | null = null
onPublishedArtifactGenerationChange(() => {
  snapshotPromise = null
})
async function snapshotStamp(): Promise<string | null> {
  if (!snapshotPromise) {
    snapshotPromise = readDatasetMeta({ cacheMode: 'revalidate' })
      .then(result => {
        if (result.status === 'ok' || result.status === 'empty') {
          return result.data.generated_at ? String(result.data.generated_at) : null
        }
        // A failed manifest read is not "no vintage": log it so it is not silent.
        if (result.status === 'error') console.warn('Snapshot vintage unavailable:', result.message)
        snapshotPromise = null
        return null
      })
  }
  return snapshotPromise
}

export async function getSharedCarrierGroup(
  type: 'phone' | 'email' | 'address',
  key: string,
  offset = 0,
  limit = 50,
  includeInactive = false
): Promise<SharedCarrierGroupResult> {
  return withDatasetCacheFallback(() => getSharedCarrierGroupInner(type, key, offset, limit, includeInactive))
}

const emptySharedGroup = (): SharedCarrierGroupResult => ({
  total: 0,
  carriers: [],
  inactiveTotal: null,
  inactiveCarriers: [],
  inactiveMissing: false
})

async function inactiveFilingsOnKey(
  db: Awaited<ReturnType<typeof getDuckDB>>['db'],
  conn: Awaited<ReturnType<typeof getDuckDB>>['conn'],
  colName: string,
  escapedKey: string
): Promise<Pick<SharedCarrierGroupResult, 'inactiveTotal' | 'inactiveCarriers' | 'inactiveMissing'>> {
  try {
    const url = await resolveDataSource(db, 'inactive_contacts.parquet')
    const source = `'${url}'`
    const countRes = await queryDuckDB(`
      SELECT count(DISTINCT dot)::INTEGER AS total
      FROM ${source}
      WHERE ${colName} = '${escapedKey}'
    `)
    const inactiveTotal = Number(countRes.toArray()[0]?.total ?? 0)
    const dataRes = await queryDuckDB(`
      SELECT dot, name, street, city, st, zip
      FROM ${source}
      WHERE ${colName} = '${escapedKey}'
      ORDER BY name, dot
      LIMIT 200
    `)
    const inactiveCarriers = dataRes.toArray().map((row: any) => mapCarrierRow({
      dot: row.dot,
      name: row.name,
      status: 'I',
      street: row.street,
      city: row.city,
      st: row.st,
      zip: row.zip,
      oos_col_present: 'missing'
    }))
    return { inactiveTotal, inactiveCarriers, inactiveMissing: false }
  } catch {
    return { inactiveTotal: null, inactiveCarriers: [], inactiveMissing: true }
  }
}

async function getSharedCarrierGroupInner(
  type: 'phone' | 'email' | 'address',
  key: string,
  offset = 0,
  limit = 50,
  includeInactive = false
): Promise<SharedCarrierGroupResult> {
  const colName = ALLOWED_INSIGHT_COLUMNS[type]
  if (!colName) {
    throw new Error(`Invalid shared carrier group type: ${type}`)
  }
  let cleanKey = String(key || '').trim()
  if (!cleanKey) {
    return emptySharedGroup()
  }
  if (type === 'phone') {
    cleanKey = cleanKey.replace(/\D/g, '')
    if (cleanKey.length === 11 && cleanKey.startsWith('1')) cleanKey = cleanKey.slice(1)
  } else if (type === 'email') {
    cleanKey = cleanKey.toLowerCase()
  }

  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')

  const dcols = await availableColumns(conn, detailsUrl)
  if (!dcols.has(colName)) {
    throw new Error('dataset upgrade required')
  }

  const scols = await availableColumns(conn, safetyUrl)
  const escapedKey = sqlLiteral(cleanKey)
  const detailsSource = detailsUrl.startsWith('omc_cache_') ? `'${detailsUrl}'` : `'${detailsUrl}'`
  const safetySource = safetyUrl.startsWith('omc_cache_') ? `'${safetyUrl}'` : `'${safetyUrl}'`

  // Count distinct USDOT registrations with status = 'A' matching exact normalized key
  const countSql = `
    SELECT count(DISTINCT dot)::INTEGER AS total
    FROM ${detailsSource}
    WHERE ${colName} = '${escapedKey}' AND status = 'A'
  `
  const countRes = await conn.query(countSql)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const inactive = includeInactive && offset === 0
    ? await inactiveFilingsOnKey(db, conn, colName, escapedKey)
    : { inactiveTotal: null, inactiveCarriers: [], inactiveMissing: false }

  if (total === 0) {
    return { total: 0, carriers: [], ...inactive }
  }

  // Deterministic canonical distinct DOT with pagination
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
  const safeOffset = Math.max(0, Math.floor(offset))
  const offsetClause = safeOffset > 0 ? `OFFSET ${safeOffset}` : ''

  const s = SAFETY_COLUMNS.map(([n]) => colExpr('s', scols, n)).join(', ')

  const querySql = `
    WITH ranked AS (
      SELECT ${profileProjection(dcols)},
        ROW_NUMBER() OVER (PARTITION BY dot ORDER BY power_units DESC, drivers DESC, dot ASC) AS rn
      FROM ${detailsSource} c
      WHERE ${colName} = '${escapedKey}' AND status = 'A'
    ),
    canonical AS (
      SELECT *
      FROM ranked
      WHERE rn = 1
      ORDER BY power_units DESC, dot ASC
      LIMIT ${safeLimit}
      ${offsetClause}
    )
    SELECT
      ${DETAIL_COLUMNS.map(([n, a]) => colExpr('c', dcols, n, a)).join(', ')},
      ${dcols.has('oos_date') ? "'present'" : "'missing'"} AS oos_col_present,
      ${dcols.has('mail_street') ? "'present'" : "'missing'"} AS mailing_cols_present,
      ${dcols.has('classdef') ? "'present'" : "'missing'"} AS census_profile_cols_present,
      ${s}
    FROM canonical c
    LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
    ORDER BY c.power_units DESC, c.dot ASC
  `

  const dataRes = await conn.query(querySql)
  const carriers = dataRes.toArray().map(mapCarrierRow)
  return { total, carriers, ...inactive }
}
