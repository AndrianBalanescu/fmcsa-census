import type * as DuckDB from '@duckdb/duckdb-wasm'
import { siteUrl } from './useSiteUrl'
import {
  missingPredicateColumns,
  predicateCacheKey,
  predicateUsesSafety,
  type CarrierPredicate,
  type SortKey
} from './useCarrierFilters'
import { probeRemoteParquet, remoteParquetAvailable, resolveDataSource, withDatasetCacheFallback } from './useDatasetCache'
import { FILE_POINTS_FLOOR, HEAVY_COUNT_LEADERS, HOLY_COW_POINTS } from './useFilePoints'
import { assertPredicateColumns, censusClauses, safetyClauses, sqlLiteral, stateClause } from './carrierSql'

let db: DuckDB.AsyncDuckDB | null = null
let conn: DuckDB.AsyncDuckDBConnection | null = null
let initialization: Promise<{ db: DuckDB.AsyncDuckDB; conn: DuckDB.AsyncDuckDBConnection }> | null = null

export async function getDuckDB() {
  if (import.meta.server) throw new Error('Carrier database is available only in the browser')
  if (db && conn) return { db, conn }
  // Search, feed rows and summaries can arrive together on a cold page.
  // Publish only a fully connected engine, and share the in-flight initialization.
  if (initialization) return initialization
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
      const connection = await engine.connect()
      // duckdb-wasm connections do not tolerate concurrent query() calls: worker
      // tokens interleave and losing queries fail or silently return nothing
      // (observed 2026-11-25: an eager dashboard loaded 5 queries at once and the
      // inspection docket rendered "no events" for a carrier with 17,886 federal
      // rows). Serialize every query on this shared connection through one
      // promise chain; callers keep using conn.query(sql) unchanged.
      const rawQuery = connection.query.bind(connection)
      let queryChain: Promise<unknown> = Promise.resolve()
      ;(connection as any).query = (sql: string) => {
        const run = queryChain.then(() => rawQuery(sql))
        queryChain = run.then(() => undefined, () => undefined)
        return run
      }
      db = engine
      conn = connection
      return { db: engine, conn: connection }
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
  })()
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
    top: Array<{ dot: number; points: number; place: number }>
    board: StreakBoardRow[]
  }
  runs: {
    order: string[]
    boards: Record<string, StreakBoardRow[]>
    carriers: Record<string, number>
  }
  vin: { minDate: string | null; maxDate: string | null }
}

let snapshotStatsTask: Promise<SnapshotStats | null> | null = null

/** The harvest's snapshot scalars. Null when this generation does not carry the file. */
export function loadSnapshotStats(): Promise<SnapshotStats | null> {
  if (!snapshotStatsTask) {
    snapshotStatsTask = (async () => {
      try {
        const res = await fetch(siteUrl('data/snapshot_stats.json'), { cache: 'no-cache' })
        if (!res.ok) return null
        const body = await res.json() as SnapshotStats
        if (body?.schema_version !== 1 || !body.pool || !body.file_points) return null
        return body
      } catch {
        return null
      }
    })().then((value) => {
      // A transient failure must not downgrade the whole session to full-table
      // scans. Keep a good value; forget a null so the next caller retries.
      if (value === null) snapshotStatsTask = null
      return value
    })
  }
  return snapshotStatsTask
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
export interface CarrierSearchResult {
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
  email: string | null
  officer_1: string | null
  officer_2: string | null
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
  const res = await conn.query(`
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
}

export async function getBrokerBondInfo(dotNumber: number): Promise<BrokerBondRecord | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return null

  const { db, conn } = await getDuckDB()
  const bondsUrl = await resolveDataSource(db, 'broker_bonds.parquet')
  const bondsSource = `'${bondsUrl}'`

  try {
    const sql = `
      SELECT 
        dot::BIGINT as dot,
        docket,
        form_code,
        surety_company,
        policy_no,
        strftime(effective_date, '%Y-%m-%d') as effective_date,
        strftime(cancel_date, '%Y-%m-%d') as cancel_date
      FROM ${bondsSource}
      WHERE dot = ${cleanDot}
      ORDER BY effective_date DESC
      LIMIT 1
    `
    const res = await conn.query(sql)
    const rows = res.toArray()
    if (!rows.length) return null
    const r = rows[0] as any
    return {
      dot: Number(r.dot),
      docket: String(r.docket || ''),
      formCode: String(r.form_code || ''),
      suretyCompany: String(r.surety_company || ''),
      policyNo: r.policy_no ? String(r.policy_no) : null,
      effectiveDate: r.effective_date ? String(r.effective_date) : null,
      cancelDate: r.cancel_date ? String(r.cancel_date) : null
    }
  } catch (err) {
    console.warn(`Could not query broker bond for DOT ${cleanDot}:`, err)
    return null
  }
}

export interface CarrierShipperRecord {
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
  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const cleanQ = sqlLiteral(String(query || '').trim().toUpperCase())
  const whereClause = cleanQ ? `WHERE shipper ILIKE '%${cleanQ}%'` : ''

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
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
}

export async function findCarriersByShipper(shipperName: string, limit = 50): Promise<{ dot: number; shipper: string; loads: number; lastDate: number }[]> {
  const cleanName = String(shipperName || '').trim().toUpperCase()
  if (!cleanName || cleanName.length < 2) return []

  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const shippersSource = `'${shippersUrl}'`
  const escaped = sqlLiteral(cleanName)

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const sql = `
      SELECT 
        dot::BIGINT as dot,
        shipper,
        loads::INTEGER as loads,
        last_date::INTEGER as last_date
      FROM ${shippersSource}
      WHERE shipper ILIKE '%${escaped}%'
      ORDER BY loads DESC, last_date DESC
      LIMIT ${safeLimit}
    `
    const res = await conn.query(sql)
    return res.toArray().map((r: any) => ({
      dot: Number(r.dot),
      shipper: String(r.shipper || ''),
      loads: Number(r.loads || 0),
      lastDate: Number(r.last_date || 0)
    }))
  } catch (err) {
    console.warn(`Could not query carriers for shipper "${cleanName}":`, err)
    return []
  }
}

function mapInspectionRow(r: any): InspectionRecord {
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
    shipper: r.shipper ? String(r.shipper) : null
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

async function inspectionHistorySql(conn: any, historyUrl: string, where: string, order: string, limit?: number): Promise<string> {
  const cols = await availableColumns(conn, historyUrl)
  const from = historyUrl.startsWith('omc_cache_') ? `'${historyUrl}'` : `'${historyUrl}'`
  const tail = limit ? ` LIMIT ${limit}` : ''
  return `
    SELECT ${INSPECTION_HISTORY_COLUMNS},
      ${colExpr('', cols, 'report_no')},
      ${colExpr('', cols, 'shipper')}
    FROM ${from}
    ${where}
    ${order}${tail}
  `
}

export async function getCarrierInspectionHistory(dotNumber: number, limit = 50): Promise<InspectionRecord[]> {
  return queryCarrierInspections(dotNumber, limit)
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
  try {
    const { db, conn } = await getDuckDB()
    const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
    if (!(await remoteParquetAvailable(historyUrl))) return null
    const cols = await availableColumns(conn, historyUrl)
    if (!cols.has('date') || !cols.has('lvl')) return null
    const from = historyUrl.startsWith('omc_cache_') ? `'${historyUrl}'` : `'${sqlLiteral(historyUrl)}'`
    const res = await conn.query(`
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
export async function getCarrierInspectionsBetween(dotNumber: number, start: number, end: number, limit = 200): Promise<InspectionRecord[]> {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 19000101 || end > 21001231 || start > end) return []
  return queryCarrierInspections(dotNumber, limit, `AND date >= ${start} AND date <= ${end}`)
}

async function queryCarrierInspections(dotNumber: number, limit: number, extraWhere = ''): Promise<InspectionRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []

  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const sql = await inspectionHistorySql(conn, historyUrl, `WHERE dot = ${cleanDot} ${extraWhere}`, 'ORDER BY date DESC', safeLimit)
    const res = await conn.query(sql)
    return res.toArray().map(mapInspectionRow)
  } catch (err) {
    console.warn(`Could not query inspection history for DOT ${cleanDot}:`, err)
    throw err
  }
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

/** Longest runs in the history file for one USDOT.
 *  Clean and violation runs keep the violation-total rule used by the stats boards.
 *  Vehicle and driver runs follow the OOS totals: a blank count is zero, matching the green bar.
 *  A day with no inspection is not a row. When several runs share a length, the one whose last
 *  inspection is latest is kept, then the one whose first inspection is latest.
 *  Null means the query failed. */
export async function getHistoryRunLengths(dotNumber: number): Promise<HistoryRunLengths | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return null
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const historySource = `'${sqlLiteral(historyUrl)}'`
  const order = await runOrder(conn, historyUrl)
  const orderNewest = await runOrderNewestFirst(conn, historyUrl)
  try {
    const sql = `
      WITH ordered AS (
        SELECT date::INTEGER AS date,
          row_number() OVER (ORDER BY ${order}) AS n,
          (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
            AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean,
          (viol IS NOT NULL AND viol > 0) AS marked,
          (coalesce(v_oos, 0) > 0) AS vehicle_oos,
          (coalesce(d_oos, 0) > 0) AS driver_oos
        FROM ${historySource}
        WHERE dot = ${cleanDot}
      ),
      tagged AS (
        SELECT date, n, 'clean' AS kind FROM ordered WHERE clean
        UNION ALL SELECT date, n, 'viol' FROM ordered WHERE marked
        UNION ALL SELECT date, n, 'vclear' FROM ordered WHERE NOT vehicle_oos
        UNION ALL SELECT date, n, 'voos' FROM ordered WHERE vehicle_oos
        UNION ALL SELECT date, n, 'dclear' FROM ordered WHERE NOT driver_oos
        UNION ALL SELECT date, n, 'doos' FROM ordered WHERE driver_oos
      ),
      best AS (
        SELECT kind, cnt, start_date, end_date
        FROM (
          SELECT kind, cnt, start_date, end_date,
            row_number() OVER (PARTITION BY kind ORDER BY cnt DESC, end_date DESC, start_date DESC) AS rk
          FROM (
            SELECT kind, count(*)::INTEGER AS cnt,
              min(date)::INTEGER AS start_date, max(date)::INTEGER AS end_date
            FROM (
              SELECT date, kind, n - row_number() OVER (PARTITION BY kind ORDER BY n) AS grp
              FROM tagged
            )
            GROUP BY kind, grp
          )
        )
        WHERE rk = 1
      )
      SELECT
        coalesce((SELECT cnt FROM best WHERE kind = 'clean'), 0)::INTEGER AS clean,
        (SELECT start_date FROM best WHERE kind = 'clean') AS clean_start,
        (SELECT end_date FROM best WHERE kind = 'clean') AS clean_end,
        coalesce((SELECT cnt FROM best WHERE kind = 'viol'), 0)::INTEGER AS violations,
        (SELECT start_date FROM best WHERE kind = 'viol') AS viol_start,
        (SELECT end_date FROM best WHERE kind = 'viol') AS viol_end,
        coalesce((SELECT cnt FROM best WHERE kind = 'vclear'), 0)::INTEGER AS vclear,
        (SELECT start_date FROM best WHERE kind = 'vclear') AS vclear_start,
        (SELECT end_date FROM best WHERE kind = 'vclear') AS vclear_end,
        coalesce((SELECT cnt FROM best WHERE kind = 'voos'), 0)::INTEGER AS voos,
        (SELECT start_date FROM best WHERE kind = 'voos') AS voos_start,
        (SELECT end_date FROM best WHERE kind = 'voos') AS voos_end,
        coalesce((SELECT cnt FROM best WHERE kind = 'dclear'), 0)::INTEGER AS dclear,
        (SELECT start_date FROM best WHERE kind = 'dclear') AS dclear_start,
        (SELECT end_date FROM best WHERE kind = 'dclear') AS dclear_end,
        coalesce((SELECT cnt FROM best WHERE kind = 'doos'), 0)::INTEGER AS doos,
        (SELECT start_date FROM best WHERE kind = 'doos') AS doos_start,
        (SELECT end_date FROM best WHERE kind = 'doos') AS doos_end
    `
    const res = await conn.query(sql)
    const row = res.toArray()[0] as Record<string, unknown> | undefined
    const clean = Number(row?.clean || 0)
    const violations = Number(row?.violations || 0)
    const vehicleClearCount = Number(row?.vclear || 0)
    const vehicleOosCount = Number(row?.voos || 0)
    const driverClearCount = Number(row?.dclear || 0)
    const driverOosCount = Number(row?.doos || 0)
    const nowSql = `
      WITH ordered AS (
        SELECT row_number() OVER (ORDER BY ${orderNewest}) AS n,
          (coalesce(v_oos, 0) > 0) AS vehicle_oos,
          (coalesce(d_oos, 0) > 0) AS driver_oos
        FROM ${historySource}
        WHERE dot = ${cleanDot}
      )
      SELECT
        (SELECT count(*)::INTEGER FROM ordered
          WHERE NOT vehicle_oos AND n < coalesce((SELECT min(n) FROM ordered WHERE vehicle_oos), 2147483647)) AS vclear_now,
        (SELECT count(*)::INTEGER FROM ordered
          WHERE NOT driver_oos AND n < coalesce((SELECT min(n) FROM ordered WHERE driver_oos), 2147483647)) AS dclear_now
    `
    const now = (await conn.query(nowSql)).toArray()[0] as { vclear_now?: number; dclear_now?: number } | undefined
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
  } catch (err) {
    console.warn(`Could not count inspection runs for DOT ${cleanDot}:`, err)
    return null
  }
}

/** Consecutive clean inspections from the newest row in inspections_history.
 *  Clean means viol, oos, driver OOS, and vehicle OOS are all present and all zero.
 *  A blank count stops the run. Null return means the query failed, not a streak of zero. */
export async function getCurrentCleanStreak(dotNumber: number): Promise<number | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return null
  const { db, conn } = await getDuckDB()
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
}

/** Longest run of consecutive clean inspections in the history file.
 *  Same clean rule as getCurrentCleanStreak. Order is date, then the row keys.
 *  Null means the query failed. Zero means no clean row. */
export async function getBestCleanStreak(dotNumber: number): Promise<number | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return null
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const historySource = `'${sqlLiteral(historyUrl)}'`
  const order = await runOrder(conn, historyUrl)
  try {
    const sql = `
      WITH ordered AS (
        SELECT row_number() OVER (ORDER BY ${order}) AS n,
          (viol IS NOT NULL AND oos IS NOT NULL AND d_oos IS NOT NULL AND v_oos IS NOT NULL
            AND viol = 0 AND oos = 0 AND d_oos = 0 AND v_oos = 0) AS clean
        FROM ${historySource}
        WHERE dot = ${cleanDot}
      ),
      islands AS (
        SELECT n - row_number() OVER (ORDER BY n) AS grp
        FROM ordered
        WHERE clean
      )
      SELECT coalesce(max(cnt), 0)::INTEGER AS streak
      FROM (SELECT count(*)::INTEGER AS cnt FROM islands GROUP BY grp)
    `
    const res = await conn.query(sql)
    const row = res.toArray()[0] as { streak?: number } | undefined
    return row ? Number(row.streak) : 0
  } catch (err) {
    console.warn(`Could not count the longest clean inspection run for DOT ${cleanDot}:`, err)
    return null
  }
}

/** Pooled OOS rates for the safety file the page opened.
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
 *  This is not a safety rating. Null means the query failed. */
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
  const res = await conn.query(`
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
    const described = await conn.query(`DESCRIBE SELECT * FROM ${source}`)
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
    const res = await conn.query(`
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
  const res = await conn.query(`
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
  await conn.query(`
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

/** Place of this USDOT's longest clear run. Place 1 is the longest run in the history file.
 *  Null means the run data is not available, the query failed, or this USDOT has no such run. */
export async function getClearRunPlace(dotNumber: number, kind: 'vclear' | 'dclear'): Promise<RunPlace | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const column = kind === 'vclear' ? 'run_vclear' : 'run_dclear'
  const signals = await signalsSource()
  if (signals) {
    const { conn } = await getDuckDB()
    try {
      const row = (await conn.query(`
        SELECT
          (SELECT count(*)::INTEGER FROM ${signals} WHERE ${column} > coalesce((SELECT ${column} FROM ${signals} WHERE dot = ${dot}), -1)) + 1 AS place,
          (SELECT count(*)::INTEGER FROM ${signals} WHERE ${column} IS NOT NULL) AS carriers,
          (SELECT ${column} FROM ${signals} WHERE dot = ${dot}) AS streak
      `)).toArray()[0] as { place?: number; carriers?: number; streak?: number } | undefined
      if (!row || row.streak == null) return null
      return { place: Number(row.place), carriers: Number(row.carriers) }
    } catch (err) {
      console.warn(`Could not place the ${kind} run for DOT ${dot}:`, err)
      return null
    }
  }
  if (!await ensureHistoryRuns()) return null
  const { conn } = await getDuckDB()
  try {
    const row = (await conn.query(`
      SELECT
        (SELECT count(*)::INTEGER FROM run_best WHERE kind = '${kind}' AND streak > coalesce((SELECT streak FROM run_best WHERE kind = '${kind}' AND dot = ${dot}), -1)) + 1 AS place,
        (SELECT count(*)::INTEGER FROM run_best WHERE kind = '${kind}') AS carriers,
        (SELECT streak FROM run_best WHERE kind = '${kind}' AND dot = ${dot}) AS streak
    `)).toArray()[0] as { place?: number; carriers?: number; streak?: number } | undefined
    if (!row || row.streak == null) return null
    return { place: Number(row.place), carriers: Number(row.carriers) }
  } catch (err) {
    console.warn(`Could not place the ${kind} run for DOT ${dot}:`, err)
    return null
  }
}

const RUN_LABEL: Record<string, string> = {
  clean: 'clean inspections in a row',
  violation: 'inspections with a violation in a row',
  vclear: 'history rows in a row without vehicle OOS',
  dclear: 'history rows in a row without driver OOS',
}

/** Top 100 by MCS-150 miles. Status A, one row per DOT, miles above 0.
 *  recentYears is the browser calendar year and the year before it.
 *  any is every stored mileage year, including years long before the MCS-150 date.
 *  Null means the query failed. */
export async function getReportedMilesBoards(
  scopeState: string | null,
  recentYears: [number, number]
): Promise<{ recent: StreakBoardRow[]; any: StreakBoardRow[] } | null> {
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const state = scopeState && scopeState !== 'ALL' ? sqlLiteral(scopeState) : ''
  const stateSql = state ? `AND st = '${state}'` : ''
  const [older, newer] = recentYears
  const lo = Math.trunc(Math.min(older, newer))
  const hi = Math.trunc(Math.max(older, newer))
  const yearExpr = `try_cast(nullif(trim(cast(mcs150_mileage_year AS VARCHAR)), '') AS INTEGER)`
  const sql = `
    WITH canonical AS (
      SELECT * EXCLUDE (rn) FROM (
        SELECT dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date,
          row_number() OVER (
            PARTITION BY dot
            ORDER BY mcs150_date DESC NULLS LAST, add_date DESC NULLS LAST, name ASC
          ) AS rn
        FROM '${sqlLiteral(detailsUrl)}'
        WHERE status = 'A' ${stateSql}
      ) WHERE rn = 1
    ),
    base AS (
      SELECT dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date,
        ${yearExpr} AS yr
      FROM canonical
      WHERE mcs150_mileage > 0
    ),
    picked AS (
      SELECT 'any' AS bucket, dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date, rk FROM (
        SELECT dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date,
          row_number() OVER (ORDER BY mcs150_mileage DESC, dot ASC) AS rk
        FROM base
      ) WHERE rk <= 100
      UNION ALL
      SELECT 'recent' AS bucket, dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date, rk FROM (
        SELECT dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date,
          row_number() OVER (ORDER BY mcs150_mileage DESC, dot ASC) AS rk
        FROM base
        WHERE yr BETWEEN ${lo} AND ${hi}
      ) WHERE rk <= 100
    )
    SELECT bucket, dot, name, city, st, mcs150_mileage, mcs150_mileage_year, mcs150_date, rk
    FROM picked
    ORDER BY bucket, rk
  `
  try {
    const res = await conn.query(sql)
    const any: StreakBoardRow[] = []
    const recent: StreakBoardRow[] = []
    const rows = (res.toArray() as Array<Record<string, unknown>>)
      .sort((a, b) => String(a.bucket).localeCompare(String(b.bucket)) || Number(a.rk) - Number(b.rk))
    const push = (bucket: StreakBoardRow[], row: Record<string, unknown>) => {
      const dot = Number(row.dot || 0)
      const city = String(row.city || '')
      const st = String(row.st || '')
      const loc = [city, st].filter(Boolean).join(', ')
      const year = String(row.mcs150_mileage_year ?? '').trim()
      const filed = String(row.mcs150_date ?? '').trim()
      const day = /^\d{8}$/.test(filed) ? `${filed.slice(0, 4)}-${filed.slice(4, 6)}-${filed.slice(6, 8)}` : filed
      const bits = [`USDOT ${dot}`]
      if (loc) bits.push(loc)
      bits.push(`year ${year || 'blank'}`)
      if (day) bits.push(`MCS-150 ${day}`)
      bucket.push({
        rank: bucket.length + 1,
        dot,
        name: String(row.name || '(NAME NOT ON FILE)'),
        subtext: bits.join(' · '),
        value: Number(row.mcs150_mileage || 0),
        metricLabel: 'Reported miles',
        st
      })
    }
    for (const row of rows) push(String(row.bucket) === 'recent' ? recent : any, row)
    return { recent, any }
  } catch (err) {
    console.warn('Could not rank reported miles:', err)
    return null
  }
}

/** Longest consecutive runs in the inspection history file, top 100 of each kind.
 *  Clean: viol, oos, driver OOS, and vehicle OOS are all present and all zero.
 *  Violation run: viol is present and greater than zero.
 *  Vehicle-clear and driver-clear: a blank OOS count counts as zero.
 *  Null means the query failed. */
export async function getStreakBoards(): Promise<{
  clean: StreakBoardRow[]
  violation: StreakBoardRow[]
  vehicleClear: StreakBoardRow[]
  driverClear: StreakBoardRow[]
} | null> {
  // Harvest-computed boards first: names included, no history scan, no details join.
  const stats = await loadSnapshotStats()
  if (stats?.runs?.boards) {
    const boards = stats.runs.boards
    return {
      clean: boards.clean ?? [],
      violation: boards.violation ?? [],
      vehicleClear: boards.vclear ?? [],
      driverClear: boards.dclear ?? [],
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

/** Top 100 by AVG. Both the vehicle row and the driver row must exist.
 *  The arithmetic matches filePoints(). Null means the query failed. */
let meanFilePointsBoardCache: { url: string; rows: StreakBoardRow[] } | null = null

export async function getMeanFilePointsBoard(): Promise<StreakBoardRow[] | null> {
  const stats = await loadSnapshotStats()
  if (stats?.file_points?.board) return stats.file_points.board
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  if (meanFilePointsBoardCache?.url === safetyUrl) return meanFilePointsBoardCache.rows
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const safety = `'${sqlLiteral(safetyUrl)}'`
  const details = `'${sqlLiteral(detailsUrl)}'`
  const vehicle = filePointSql('s.vehicle_oos', 's.vehicle_insp', 's.vehicle_oos_rate', 'pool.vehicle_rate')
  const driver = filePointSql('s.driver_oos', 's.driver_insp', 's.driver_oos_rate', 'pool.driver_rate')
  try {
    const res = await conn.query(`
      WITH pool AS (
        SELECT
          100.0 * sum(vehicle_oos) FILTER (WHERE vehicle_insp > 0) / nullif(sum(vehicle_insp) FILTER (WHERE vehicle_insp > 0), 0) AS vehicle_rate,
          100.0 * sum(driver_oos) FILTER (WHERE driver_insp > 0) / nullif(sum(driver_insp) FILTER (WHERE driver_insp > 0), 0) AS driver_rate
        FROM ${safety}
      ), scored AS (
        SELECT s.dot_number AS dot, ${vehicle} AS vp, ${driver} AS dp, c.name, c.city, c.st
        FROM ${safety} s
        CROSS JOIN pool
        LEFT JOIN ${details} c ON c.dot = s.dot_number
      )
      SELECT dot, round((vp + dp) / 2, 1) AS points, name, city, st
      FROM scored
      WHERE vp IS NOT NULL AND dp IS NOT NULL
      ORDER BY points DESC, dot ASC
      LIMIT 100
    `)
    const rows = (res.toArray() as Array<{ dot?: number; points?: number; name?: string; city?: string; st?: string }>).map((row, index) => {
      const dot = Number(row.dot)
      const city = String(row.city || '').trim()
      const st = String(row.st || '').trim()
      const loc = [city, st].filter(Boolean).join(', ')
      return {
        rank: index + 1,
        dot,
        name: String(row.name || '').trim() || '(NAME NOT ON FILE)',
        subtext: `USDOT ${dot}${loc ? ` · ${loc}` : ''}`,
        value: Number(row.points || 0),
        metricLabel: 'AVG',
        st,
      }
    })
    meanFilePointsBoardCache = { url: safetyUrl, rows }
    return rows
  } catch (err) {
    console.warn('Could not rank AVG:', err)
    return null
  }
}

export interface MeanFilePointPlace {
  place: number
  carriers: number
  points: number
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
      rows.set(dot, { place, carriers: Number(stats.file_points.carriers || 0), points: Number(row.points || 0) })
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
    const res = await conn.query(`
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
          row_number() OVER (ORDER BY round((vp + dp) / 2, 1) DESC, dot ASC) AS place,
          count(*) OVER () AS carriers
        FROM scored
        WHERE vp IS NOT NULL AND dp IS NOT NULL
      )
      SELECT dot, points, place::INTEGER AS place, carriers::INTEGER AS carriers
      FROM ranked
      WHERE place <= 1000
    `)
    const rows = new Map<number, MeanFilePointPlace>()
    for (const row of res.toArray() as Array<{ dot?: number; points?: number; place?: number; carriers?: number }>) {
      const dot = Number(row.dot)
      const place = Number(row.place)
      if (!dot || !place) continue
      rows.set(dot, { place, carriers: Number(row.carriers || 0), points: Number(row.points || 0) })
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
export async function getOosRatePlaces(dotNumber: number): Promise<{ vehicle: OosRatePlace | null; driver: OosRatePlace | null } | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const { db, conn } = await getDuckDB()
  const safetyUrl = await resolveDataSource(db, 'safety.parquet')
  const safety = `'${sqlLiteral(safetyUrl)}'`
  try {
    const row = (await conn.query(`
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
    `)).toArray()[0] as Record<string, number | null> | undefined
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
export async function getHistoryMix(dotNumber: number): Promise<HistoryMix | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const history = `'${sqlLiteral(historyUrl)}'`
  try {
    const row = (await conn.query(`
      SELECT count(*)::INTEGER AS rows,
        count(DISTINCT st) FILTER (WHERE st IS NOT NULL AND st <> '')::INTEGER AS states,
        count(*) FILTER (WHERE fac = 'F')::INTEGER AS scale_rows,
        count(*) FILTER (WHERE fac = 'R')::INTEGER AS road_rows
      FROM ${history} WHERE dot = ${dot}
    `)).toArray()[0] as { rows?: number; states?: number; scale_rows?: number; road_rows?: number } | undefined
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
export async function getTopShipperShare(dotNumber: number): Promise<ShipperShare | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const shippers = `'${sqlLiteral(shippersUrl)}'`
  try {
    const row = (await conn.query(`
      SELECT shipper, loads::INTEGER AS loads, sum(loads) OVER ()::INTEGER AS named_loads
      FROM ${shippers} WHERE dot = ${dot}
      ORDER BY loads DESC, last_date DESC
      LIMIT 1
    `)).toArray()[0] as { shipper?: string; loads?: number; named_loads?: number } | undefined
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
async function availableColumns(conn: any, url: string): Promise<Set<string>> {
  const hit = columnCache.get(url)
  if (hit) return hit
  const fromClause = url.startsWith('omc_cache_') ? `'${url}'` : `'${url}'`
  const res = await conn.query(`DESCRIBE SELECT * FROM ${fromClause}`)
  const cols = new Set<string>(res.toArray().map((r: any) => String(r.column_name)))
  columnCache.set(url, cols)
  return cols
}
function colExpr(prefix: string, cols: Set<string>, name: string, alias?: string): string {
  const as = alias ?? name
  if (!cols.has(name)) return `NULL AS ${as}`
  const qual = prefix ? `${prefix}.` : ''
  // DuckDB-WASM 1.5.4 throws "PlainSkip not implemented" when a filter skips
  // rows of bipd_insurance_required. That column is INT32 PLAIN. Adding zero
  // makes the scan materialize the page. NULL + 0 is still NULL, and a stored
  // integer (older generations put cargo_req here) is unchanged.
  if (name === 'bipd_insurance_required') return `(${qual}${name} + 0) AS ${as}`
  return alias ? `${qual}${name} AS ${alias}` : `${qual}${name}`
}

const DETAIL_COLUMNS: Array<[string, string?]> = [
  ['dot'], ['mc'], ['name'], ['dba'], ['status'], ['street'], ['city'], ['st'], ['zip'], ['country'],
  ['phone'], ['email'], ['officer_1'], ['officer_2'],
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
      SELECT *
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
  const oosColMarker = `, ${dcols.has('oos_date') ? "'present'" : "'missing'"} AS oos_col_present`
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
      SELECT * FROM ${detailsSource} c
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
      SELECT *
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
      SELECT *, count(*) OVER () AS match_total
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
      SELECT *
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
    email: row.email ? String(row.email) : null,
    officer_1: row.officer_1 ? String(row.officer_1) : null,
    officer_2: row.officer_2 ? String(row.officer_2) : null,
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
  return (filters.predicates?.length ?? 0) > 0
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
  const res = await conn.query(`SELECT * FROM '${source}' WHERE ${where} LIMIT 2`)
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
    email: censusText(row.email_address),
    officer_1: censusText(row.company_officer_1),
    officer_2: censusText(row.company_officer_2),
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
  const res = await conn.query(`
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
export async function getSharedEquipment(dot: number, vins: string[]): Promise<SharedEquipmentHit[]> {
  const cleanDot = Math.floor(dot)
  const keys = [...new Set(vins.map(v => v.trim().toUpperCase().replace(/\s/g, '')).filter(v => /^[A-HJ-NPR-Z0-9]{17}$/.test(v) && !/^(.)\1{16}$/.test(v)))].slice(0, 40)
  if (!keys.length || !Number.isSafeInteger(cleanDot) || cleanDot <= 0) return []
  const { db, conn } = await getDuckDB()
  const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
  if (!idxUrl) return []
  const list = keys.map(v => `'${sqlLiteral(v)}'`).join(',')
  const source = sqlLiteral(idxUrl)
  const res = await conn.query(`
    WITH hits AS (
      SELECT vin_norm, dot, count(*)::INTEGER AS n,
        strftime(min(try_strptime(upper(insp_date), '%d-%b-%y')), '%Y-%m-%d') AS first_date,
        strftime(max(try_strptime(upper(insp_date), '%d-%b-%y')), '%Y-%m-%d') AS last_date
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
  `)
  const raw = res.toArray() as Array<Record<string, unknown>>
  const dots = [...new Set(raw.map(r => Number(r.dot)).filter(n => Number.isSafeInteger(n) && n > 0))]
  const names = new Map<number, string>()
  if (dots.length) {
    const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
    const details = sqlLiteral(detailsUrl)
    const named = await conn.query(`SELECT dot, name FROM '${details}' WHERE dot IN (${dots.join(',')})`)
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
  return `${query.trim().toUpperCase()}|${filters.searchField || 'all'}|${predicateCacheKey(filters.predicates ?? [])}|${limit}|${offset}`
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
  const safetyWhere = safetyClauses(predicates, '').join(' AND ')
  const where = `WHERE c.dot IN (${unique.join(',')})${extra ? ` AND ${extra}` : ''}`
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

const INSPECTION_MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
}

/** fx4q dates are YYYYMMDD; the unit index stores DD-MON-YY or a date cast. */
function inspectionDateToYmd(raw: string): number {
  const s = raw.trim().toUpperCase()
  const digits = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (digits) return Number(digits[1]! + digits[2]! + digits[3]!)
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (iso) return Number(iso[1]! + iso[2]! + iso[3]!)
  const mon = /^(\d{2})-([A-Z]{3})-(\d{2})$/.exec(s)
  const month = mon ? INSPECTION_MONTHS[mon[2]!] : undefined
  if (!mon || !month) return 0
  const yy = Number(mon[3])
  const year = yy >= 70 ? 1900 + yy : 2000 + yy
  return year * 10000 + Number(month) * 100 + Number(mon[1])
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
  const res = await conn.query(`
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
      const res = await conn.query(`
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
    const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
    if (!idxUrl) return hits
    const cols = await availableColumns(conn, idxUrl)
    if (!cols.has('report_number')) return hits
    const source = sqlLiteral(idxUrl)
    const res = await conn.query(`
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
      const idxRes = await conn.query(`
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
      const safetyWhere = safetyClauses(predicates, '').join(' AND ')
      const fastKeySql = buildOptimizedProfileQuery(
        detailsUrl,
        safetyUrl,
        dcols,
        scols,
        `WHERE ${keyConditions.join(' AND ')}`,
        '',
        limit,
        0,
        false,
        sort,
        safetyWhere
      )

      try {
        const fastResult = await conn.query(fastKeySql)
        const fastRows = fastResult.toArray().map(mapCarrierRow)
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
            UPPER(coalesce(c.email, '')) LIKE '%${w}%'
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
          }
        }
        conditions.push(`(${orClauses.join(' OR ')})`)
      }
    }
  }

  const predicates = filters.predicates ?? []
  conditions.push(...censusClauses(predicates, 'c.'))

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
  const sql = buildOptimizedProfileQuery(detailsUrl, safetyUrl, dcols, scols, whereClause, orderByClause, limit, offset, withTotal, sort, safetyWhere)

  try {
    const arrowResult = await conn.query(sql)
    const rawRows = arrowResult.toArray()
    if (withTotal && totalOut) {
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
            UPPER(coalesce(email, '')) LIKE '%${w}%')`).join(' AND ')})`)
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
        if (digits) {
          const parsedNum = parseInt(digits, 10)
          if (Number.isSafeInteger(parsedNum) && parsedNum > 0 && parsedNum <= 4294967295) {
            orClauses.push(`dot = ${parsedNum}`, `mc = ${parsedNum}`)
          }
          if (digits.length >= 3) {
            orClauses.push(`CAST(dot AS VARCHAR) LIKE '${digits}%'`, `CAST(coalesce(mc, 0) AS VARCHAR) LIKE '${digits}%'`)
          }
          if (digits.length >= 7) orClauses.push(`phone LIKE '%${digits}%'`)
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
  const safety = safetyClauses(predicates, 's.')

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const sql = safety.length
    ? `WITH census AS (SELECT * FROM '${detailsUrl}' ${where})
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
const FILING_CHANGE_CATEGORIES = ['carrier_status', 'authority', 'insurance', 'fleet', 'safety_rating', 'operations', 'registration'] as const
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

/** Largest positive MCS-150 steps still in the 30-day ledger. Latest step per USDOT per field. */
export async function getFleetStepLeaders(limit = 8): Promise<{ trucks: FleetStepLeader[]; cdl: FleetStepLeader[]; fleetEvents: number }> {
  return withDatasetCacheFallback(async () => {
    const { db, conn } = await getDuckDB()
    const changesUrl = await resolveDataSource(db, 'changes.parquet')
    const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
    const n = Math.max(1, Math.min(100, Math.floor(limit)))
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
    const fleetEvents = Number((await conn.query(`
      SELECT count(*) AS n FROM '${changesUrl}'
      WHERE change_type IN ('power_units_changed', 'cdl_drivers_changed')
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
  const countRes = await conn.query(`SELECT count(DISTINCT dot)::INTEGER AS total FROM ${src} WHERE ${where}`)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await conn.query(`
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
  const countRes = await conn.query(`SELECT count(DISTINCT dot)::INTEGER AS total FROM ${src} WHERE ${where}`)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await conn.query(`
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
  const result = await conn.query(`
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
}

export async function findCarriersByEmail(
  email: string,
  claimedDot?: number | null,
  limit = 25
): Promise<SenderMatchResult> {
  const queried = normalizeEmail(email)
  const parsedDot = claimedDot != null ? Number(claimedDot) : null
  const claimed = parsedDot != null && Number.isSafeInteger(parsedDot) && parsedDot > 0 && parsedDot <= 4294967295
    ? parsedDot
    : null
  const empty: SenderMatchResult = {
    verdict: 'no-record',
    queriedEmail: queried,
    claimedDot: claimed,
    total: 0,
    carriers: [],
    snapshot: null
  }
  // A string that cannot be an address is not a record we can fail to match.
  if (!queried || !queried.includes('@') || queried.startsWith('@') || queried.endsWith('@')) {
    return empty
  }

  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const dcols = await availableColumns(conn, detailsUrl)
  if (!dcols.has('email')) {
    // The column is absent, so nothing about the address was checked. Reporting
    // "no record" here would assert an absence we never looked for.
    return { ...empty, verdict: 'unknown' }
  }

  const escaped = sqlLiteral(queried)
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))

  // Compare lowercase-trimmed on both sides: the stored values are inconsistent
  // in case and trailing space, and a raw equality check would report an honest
  // carrier as a mismatch for that reason alone.
  //
  // This page is for DISPLAY only. It is never the basis of the verdict: 162
  // addresses are shared by more than 25 active USDOTs, and 10,434 carriers that
  // do publish their own shared address fall beyond this page. Deciding "match"
  // from a truncated page reported a red, company-level mismatch to those honest
  // carriers. The verdict below is an exact lookup on the claimed USDOT instead.
  const sql = `
    SELECT dot, name, st
    FROM '${detailsUrl}'
    WHERE lower(trim(email)) = '${escaped}'
      AND status IN ('A','P')
    ORDER BY power_units DESC, dot ASC
    LIMIT ${safeLimit}
  `

  // The total is a separate count so the UI never reports the page size as if it
  // were the population. An address shared by 803 carriers must say 803.
  const countSql = `
    SELECT count(DISTINCT dot)::INTEGER AS total
    FROM '${detailsUrl}'
    WHERE lower(trim(email)) = '${escaped}'
      AND status IN ('A','P')
  `

  try {
    const rows = (await conn.query(sql)).toArray().map((r: any) => ({
      dot: Number(r.dot),
      name: String(r.name || ''),
      st: r.st ? String(r.st) : null
    }))

    const countRow = (await conn.query(countSql)).toArray()[0] as any
    const total = Number(countRow?.total ?? rows.length)

    // With a claimed USDOT, "match" means this exact address is published for that
    // exact USDOT. Without one, a match is only meaningful when the address points
    // to a single carrier — otherwise it cannot discriminate and we say so.
    let verdict: SenderMatchVerdict
    let onFileEmail: string | null = null
    let onFilePhone: string | null = null
    if (claimed != null) {
      // Exact lookup on the claimed USDOT: independent of page size, ordering and
      // how many other carriers share the address.
      const record = (await conn.query(`
        SELECT email, phone FROM '${detailsUrl}' WHERE dot = ${claimed} LIMIT 1
      `)).toArray()[0] as any
      if (record === undefined) {
        // The claimed USDOT is not in this snapshot at all. That is not a finding
        // about the address, so it must not render as a mismatch.
        verdict = 'unknown'
      } else {
        onFileEmail = record.email ? String(record.email).trim() : null
        onFilePhone = record.phone ? String(record.phone).trim() : null
        const onFileNorm = onFileEmail ? normalizeEmail(onFileEmail) : ''
        if (!onFileNorm) verdict = 'no-record'
        else verdict = onFileNorm === queried ? 'match' : 'mismatch'
      }
    } else {
      verdict = rows.length === 0 ? 'mismatch' : (total === 1 ? 'match' : 'shared')
    }

    return { ...empty, verdict, onFileEmail, onFilePhone, total, carriers: rows, snapshot: await snapshotStamp() }
  } catch {
    // A failed query is not a negative finding. Caller renders this as unknown.
    return { ...empty, verdict: 'unknown' }
  }
}

// Every answer carries its vintage. Cached once per page load; a missing manifest
// is not an error, it just means the answer cannot be dated.
let snapshotPromise: Promise<string | null> | null = null
async function snapshotStamp(): Promise<string | null> {
  if (!snapshotPromise) {
    snapshotPromise = fetch(siteUrl('data/meta.json'), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((m: any) => (m?.generated_at ? String(m.generated_at) : null))
      .catch(error => {
        // A failed manifest read is not "no vintage": log it so it is not silent.
        console.warn('Snapshot vintage unavailable', error)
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
    const countRes = await conn.query(`
      SELECT count(DISTINCT dot)::INTEGER AS total
      FROM ${source}
      WHERE ${colName} = '${escapedKey}'
    `)
    const inactiveTotal = Number(countRes.toArray()[0]?.total ?? 0)
    const dataRes = await conn.query(`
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
      SELECT *,
        ROW_NUMBER() OVER (PARTITION BY dot ORDER BY power_units DESC, drivers DESC, dot ASC) AS rn
      FROM ${detailsSource}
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
      ${s}
    FROM canonical c
    LEFT JOIN ${safetySource} s ON c.dot = s.dot_number
    ORDER BY c.power_units DESC, c.dot ASC
  `

  const dataRes = await conn.query(querySql)
  const carriers = dataRes.toArray().map(mapCarrierRow)
  return { total, carriers, ...inactive }
}
