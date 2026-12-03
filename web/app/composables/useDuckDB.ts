import type * as DuckDB from '@duckdb/duckdb-wasm'
import { siteUrl } from './useSiteUrl'
import { resolveDataSource, withDatasetCacheFallback } from './useDatasetCache'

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
  bipd_on_file: string | null
  bipd_required: string | null
  bipd_required_amount: number | null
  bond_on_file: string | null
  bond_required: string | null
  cargo_on_file: string | null
  cargo_required: string | null
  allowed_to_operate: string | null
  mcs150_outdated: string
  oos_date: string | null
  /** False when the artifact has no oos_date column (colExpr aliases it to NULL), so a missing field is not read as "no order". */
  oos_col_present?: boolean
  oos_reason: string | null
  oos_rescinded_date: string | null
  auth_revocations: number
  driver_oos: number
  vehicle_oos: number
  hazmat_oos: number
  driver_insp: number
  vehicle_insp: number
  hazmat_insp: number
  driver_oos_rate: number
  vehicle_oos_rate: number
  hazmat_oos_rate: number
  // Null when the artifact does not carry the column. Never a fabricated
  // fallback constant (see mapCarrierRow).
  nat_driver_oos_avg: number | null
  nat_vehicle_oos_avg: number | null
  nat_hazmat_oos_avg: number | null
  nat_avg_year: string | null
  insp_total: number
  viol_total: number
  crash_total: number
  crash_fatal: number
  crash_injury: number
  crash_tow: number
  last_crash_date: string | null
  last_insp_date: string | null
  // Build-time insights; absent safely when browsing an older dataset release.
  phone_carrier_count: number | null
  email_carrier_count: number | null
  address_carrier_count: number | null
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
  if (s.startsWith('XPO')) return 'XPO LOGISTICS'
  if (s.startsWith('HOME DEPOT') || s.startsWith('THE HOME DEPOT')) return 'HOME DEPOT'
  if (s.startsWith('EPSON')) return 'EPSON PORTLAND'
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

export async function getCarrierShippers(dotNumber: number, limit = 20): Promise<CarrierShipperRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []

  const { db, conn } = await getDuckDB()
  const shippersUrl = await resolveDataSource(db, 'carrier_shippers.parquet')
  const shippersSource = `'${shippersUrl}'`

  try {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
    const sql = `
      SELECT 
        dot::BIGINT as dot,
        shipper,
        loads::INTEGER as loads,
        last_date::INTEGER as last_date
      FROM ${shippersSource}
      WHERE dot = ${cleanDot}
      ORDER BY loads DESC, last_date DESC
      LIMIT 150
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
  const escaped = cleanName.replace(/'/g, "''")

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
  const cleanQ = String(query || '').trim().toUpperCase().replace(/'/g, "''")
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
  const escaped = cleanName.replace(/'/g, "''")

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
    gcvw: r.gcvw !== null ? Number(r.gcvw) : null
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

export async function getCarrierInspectionHistory(dotNumber: number, limit = 50): Promise<InspectionRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []

  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const historySource = `'${historyUrl}'`

  try {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const sql = `
      SELECT ${INSPECTION_HISTORY_COLUMNS}
      FROM ${historySource}
      WHERE dot = ${cleanDot}
      ORDER BY date DESC
      LIMIT ${safeLimit}
    `
    const res = await conn.query(sql)
    return res.toArray().map(mapInspectionRow)
  } catch (err) {
    console.warn(`Could not query inspection history for DOT ${cleanDot}:`, err)
    return []
  }
}

/** Rows for one USDOT on one YYYYMMDD. Used when an id search points at an event outside the newest 50. */
export async function getCarrierInspectionsOnDate(dotNumber: number, ymd: number): Promise<InspectionRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  const date = Math.floor(Number(ymd))
  if (!cleanDot || cleanDot <= 0 || !Number.isSafeInteger(date) || date < 19900101 || date > 21001231) return []

  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const historySource = `'${historyUrl}'`
  try {
    const sql = `
      SELECT ${INSPECTION_HISTORY_COLUMNS}
      FROM ${historySource}
      WHERE dot = ${cleanDot} AND date = ${date}
    `
    const res = await conn.query(sql)
    return res.toArray().map(mapInspectionRow)
  } catch (err) {
    console.warn(`Could not query inspections for DOT ${cleanDot} on ${date}:`, err)
    return []
  }
}

export interface SearchFilters {
  /** Single state, or several (multi-select chips). 'ALL'/empty means no state filter. */
  state?: string | string[]
  minTrucks?: number
  maxTrucks?: number
  city?: string
  searchField?: 'all' | 'name' | 'dot' | 'mc' | 'officer' | 'phone' | 'email' | 'vehicle'
  /** Active authority letter on the census filing. Not an operating verdict. */
  authority?: 'any' | 'common' | 'contract' | 'broker'
  /** hazmat_indicator = Y on the census filing. */
  hazmatOnFile?: boolean
  /** An OOS order date is present on the filing. */
  oosOnFile?: boolean
}

/** Normalise the state filter to a list of codes, or [] when unfiltered. */
function stateList(state: SearchFilters['state']): string[] {
  if (!state) return []
  const raw = Array.isArray(state) ? state : [state]
  return raw
    .map(s => String(s).trim().toUpperCase())
    .filter(s => s && s !== 'ALL' && /^[A-Z0-9]{2,4}$/.test(s))
}

/** Build `col IN ('A','B')` (or a single equality) with escaping. */
function stateClause(state: SearchFilters['state'], prefix = ''): string | null {
  const list = stateList(state)
  if (list.length === 0) return null
  const col = `${prefix}st`
  const singleState = list[0]
  if (list.length === 1 && singleState !== undefined) return `${col} = '${singleState.replace(/'/g, "''")}'`
  return `${col} IN (${list.map(s => `'${s.replace(/'/g, "''")}'`).join(', ')})`
}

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
  return cols.has(name) ? `${prefix}.${name}${alias ? ` AS ${alias}` : ''}` : `NULL AS ${alias ?? name}`
}

const DETAIL_COLUMNS: Array<[string, string?]> = [
  ['dot'], ['mc'], ['name'], ['dba'], ['status'], ['street'], ['city'], ['st'], ['zip'], ['country'],
  ['phone'], ['email'], ['officer_1'], ['officer_2'],
  ['power_units', 'trucks'], ['power_units'], ['truck_units'], ['bus_units'], ['carship'], ['business_org_desc'],
  ['drivers'], ['total_cdl'], ['intrastate_drivers'],
  ['mcs150_date'], ['add_date'], ['op_type'],
  ['safety_rating'], ['safety_rating_date'], ['review_date'], ['review_type'],
  ['hazmat_indicator'], ['general_freight'],
  ['common_authority_status', 'common_auth'], ['contract_authority_status', 'contract_auth'], ['broker_authority_status', 'broker_auth'],
  ['bipd_insurance_on_file', 'bipd_on_file'], ['bipd_insurance_required', 'bipd_required'], ['bipd_required_amount'],
  ['bond_insurance_on_file', 'bond_on_file'], ['bond_insurance_required', 'bond_required'],
  ['cargo_insurance_on_file', 'cargo_on_file'], ['cargo_insurance_required', 'cargo_required'],
  ['allowed_to_operate'], ['mcs150_outdated'], ['oos_date'], ['oos_reason'], ['oos_rescinded_date'], ['auth_revocations'],
  ['phone_carrier_count'], ['email_carrier_count'], ['address_carrier_count'],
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
  ['insp_total'], ['viol_total'], ['crash_total'], ['crash_fatal'], ['crash_injury'], ['crash_tow'],
  ['last_crash_date'], ['last_insp_date']
]

/**
 * Column sort requested by the results table. `key` is the UI sort column; the
 * expression is resolved against the joined row, so safety columns are allowed.
 */
export interface SortSpec {
  key: 'carrier' | 'dot' | 'mc' | 'fleet' | 'drivers' | 'crash' | 'safety' | 'allowed'
  direction: 'asc' | 'desc'
}

/**
 * SQL expression for a UI sort column, on the joined row (details c + safety s).
 * `allowed_to_operate` is NULL across bulk data, so "allowed" sorts by whether a
 * live QCMobile verification exists — which lives in the browser, not in SQL — and
 * therefore falls back to power_units here.
 */
function sortExpression(sort: SortSpec, scope: 'details' | 'joined' = 'details'): string {
  // In the details scope the row is aliased c (and safety s). After the safety join
  // the combined row is aliased `joined`, where safety columns are bare names.
  const d = scope === 'joined' ? 'joined' : 'c'
  switch (sort.key) {
    case 'carrier': return `${d}.name`
    case 'dot': return `${d}.dot`
    case 'mc': return `coalesce(${d}.mc, 0)`
    case 'fleet': return `coalesce(${d}.power_units, 0)`
    case 'drivers': return `coalesce(${d}.drivers, 0)`
    case 'crash': return `coalesce(${scope === 'joined' ? '' : 's.'}crash_total, 0)`
    case 'safety': return `coalesce(${scope === 'joined' ? '' : 's.'}insp_total, 0)`
    default: return `coalesce(${d}.power_units, 0)`
  }
}

/** True when the sort needs the safety artifact joined before LIMIT can be applied. */
function sortNeedsSafety(sort?: SortSpec | null): boolean {
  return !!sort && (sort.key === 'crash' || sort.key === 'safety')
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
  sort?: SortSpec | null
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
  const detailsSortExpr = sort ? `${sortExpression(sort, 'details')} ${dir}${sort.key === 'dot' ? '' : ', c.dot ASC'}` : ''
  const joinedSortExpr = sort ? `${sortExpression(sort, 'joined')} ${dir}${sort.key === 'dot' ? '' : ', joined.dot ASC'}` : ''

  const pageOrder = sort ? `ORDER BY ${detailsSortExpr}` : orderByClause
  const outerOrder = sort
    ? (sortNeedsSafety(sort) ? `ORDER BY ${joinedSortExpr}` : `ORDER BY ${detailsSortExpr}`)
    : (rankExpr ? `ORDER BY ${rankExpr}` : '')

  // Sorting by a safety column needs the join before LIMIT, so the join moves into a
  // CTE over the filtered matches (still not over all 2.24M rows).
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
      ${DETAIL_COLUMNS.map(([n, a]) => `joined.${n}${a ? ` AS ${a}` : ''}`).join(', ')}${oosColMarker},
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
    mcs150_outdated: String(row.mcs150_outdated || 'N'),
    oos_date: row.oos_date ? String(row.oos_date) : null,
    // Absent column is not "no order": colExpr aliases a missing oos_date to NULL.
    oos_col_present: String(row.oos_col_present ?? 'present') !== 'missing',
    oos_reason: row.oos_reason ? String(row.oos_reason) : null,
    oos_rescinded_date: row.oos_rescinded_date ? String(row.oos_rescinded_date) : null,
    auth_revocations: Number(row.auth_revocations || 0),
    driver_oos: Number(row.driver_oos || 0),
    vehicle_oos: Number(row.vehicle_oos || 0),
    hazmat_oos: Number(row.hazmat_oos || 0),
    driver_insp: Number(row.driver_insp || 0),
    vehicle_insp: Number(row.vehicle_insp || 0),
    hazmat_insp: Number(row.hazmat_insp || 0),
    driver_oos_rate: Number(row.driver_oos_rate || 0),
    vehicle_oos_rate: Number(row.vehicle_oos_rate || 0),
    hazmat_oos_rate: Number(row.hazmat_oos_rate || 0),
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
    crash_total: Number(row.crash_total || 0),
    crash_fatal: Number(row.crash_fatal || 0),
    crash_injury: Number(row.crash_injury || 0),
    crash_tow: Number(row.crash_tow || 0),
    last_crash_date: row.last_crash_date ? String(row.last_crash_date) : null,
    last_insp_date: row.last_insp_date ? String(row.last_insp_date) : null,
    phone_carrier_count: row.phone_carrier_count != null ? Number(row.phone_carrier_count) : null,
    email_carrier_count: row.email_carrier_count != null ? Number(row.email_carrier_count) : null,
    address_carrier_count: row.address_carrier_count != null ? Number(row.address_carrier_count) : null,
    insight_phone_key: row.insight_phone_key ? String(row.insight_phone_key) : null,
    insight_email_key: row.insight_email_key ? String(row.insight_email_key) : null,
    insight_address_key: row.insight_address_key ? String(row.insight_address_key) : null
  }
}

// Fast in-memory query cache for instant (0ms) consecutive and repeated searches
const queryCache = new Map<string, CarrierSearchResult[]>()
const MAX_CACHE_ENTRIES = 100

function hasBrowseFilters(filters: SearchFilters): boolean {
  return Boolean(
    stateList(filters.state).length
    || filters.city?.trim()
    || (typeof filters.minTrucks === 'number' && filters.minTrucks > 0)
    || (typeof filters.maxTrucks === 'number' && filters.maxTrucks > 0)
    || filters.authority
    || filters.hazmatOnFile
    || filters.oosOnFile
  )
}

function scopeClauses(filters: SearchFilters, prefix = ''): string[] {
  const clauses: string[] = []
  const state = stateClause(filters.state, prefix)
  if (state) clauses.push(state)
  if (filters.city?.trim()) {
    const city = filters.city.trim().toUpperCase().replace(/'/g, "''")
    clauses.push(`UPPER(${prefix}city) LIKE '%${city}%'`)
  }
  if (typeof filters.minTrucks === 'number' && Number.isFinite(filters.minTrucks) && filters.minTrucks > 0) {
    clauses.push(`${prefix}power_units >= ${Math.floor(filters.minTrucks)}`)
  }
  if (typeof filters.maxTrucks === 'number' && Number.isFinite(filters.maxTrucks) && filters.maxTrucks > 0) {
    clauses.push(`${prefix}power_units <= ${Math.floor(filters.maxTrucks)}`)
  }
  clauses.push(...filingClauses(filters, prefix))
  return clauses
}

function filingClauses(filters: SearchFilters, prefix = ''): string[] {
  const clauses: string[] = []
  if (filters.authority === 'common') clauses.push(`${prefix}common_authority_status = 'A'`)
  else if (filters.authority === 'contract') clauses.push(`${prefix}contract_authority_status = 'A'`)
  else if (filters.authority === 'broker') clauses.push(`${prefix}broker_authority_status = 'A'`)
  else if (filters.authority === 'any') clauses.push(`(${prefix}common_authority_status = 'A' OR ${prefix}contract_authority_status = 'A' OR ${prefix}broker_authority_status = 'A')`)
  if (filters.hazmatOnFile) clauses.push(`${prefix}hazmat_indicator = 'Y'`)
  if (filters.oosOnFile) clauses.push(`nullif(trim(cast(${prefix}oos_date AS VARCHAR)), '') IS NOT NULL`)
  return clauses
}

function getCacheKey(query: string, filters: SearchFilters, limit: number, offset: number = 0): string {
  return `${query.trim().toUpperCase()}|${filters.searchField || 'all'}|${stateList(filters.state).join(',') || 'ALL'}|${filters.city || ''}|${filters.minTrucks || 0}|${filters.maxTrucks || 0}|${filters.authority || ''}|${filters.hazmatOnFile ? 1 : 0}|${filters.oosOnFile ? 1 : 0}|${limit}|${offset}`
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
  const sc = stateClause(filters.state, 'c.')
  const extra = [sc, ...filingClauses(filters, 'c.')].filter(Boolean).join(' AND ')
  const where = `WHERE c.dot IN (${unique.join(',')})${extra ? ` AND ${extra}` : ''}`
  const sql = buildOptimizedProfileQuery(detailsUrl, safetyUrl, dcols, scols, where, '', limit, offset, false, sort)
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

/** Live fx4q-ay7w row for one inspection_id. The shipped parquet does not store this key. */
async function lookupInspectionId(inspectionId: string): Promise<InspectionSearchHit | null> {
  const cached = inspectionHitCache.get(inspectionId)
  if (cached?.length === 1 && cached[0]?.kind === 'inspection_id') return cached[0]
  const url = `https://data.transportation.gov/resource/fx4q-ay7w.json?${new URLSearchParams({
    inspection_id: inspectionId,
    '$select': 'inspection_id,dot_number,report_number,report_state,insp_date',
    '$limit': '2'
  })}`
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) return null
  const rows = await res.json()
  if (!Array.isArray(rows) || rows.length !== 1) return null
  const row = rows[0] as { inspection_id?: string; dot_number?: string; report_number?: string; report_state?: string; insp_date?: string }
  if (String(row.inspection_id || '') !== inspectionId) return null
  const dot = Number(row.dot_number)
  if (!Number.isSafeInteger(dot) || dot <= 0) return null
  const hit: InspectionSearchHit = {
    query: inspectionId,
    kind: 'inspection_id',
    dot,
    date: inspectionDateToYmd(String(row.insp_date || '')),
    state: String(row.report_state || '').trim().toUpperCase(),
    reportNumber: String(row.report_number || '').trim().toUpperCase(),
    inspectionId
  }
  rememberInspectionHits(inspectionId, [hit])
  return hit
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
    const escaped = addressPhrase.replace(/'/g, "''")
    const withoutCountry = addressPhrase.replace(/\s+US$/, '')
    const escapedShort = withoutCountry.replace(/'/g, "''")
    const detailsSource = `'${detailsUrl.replace(/'/g, "''")}'`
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

  // Inspection keys, only on the open search. A 10-character report number is the
  // state report on the unit index (rbkj-cgst). An 8-digit inspection id is the
  // federal key on the live inspection file (fx4q-ay7w); the shipped history does
  // not store it. Both are tried before a pure number is read as a USDOT, because
  // parseInt would drop the leading zeros on a report number and look up a
  // different carrier. A typed USDOT or MC field keeps the number path below.
  const isReportKey = /^[A-Z0-9]{10}$/.test(compact) && /\d/.test(compact)
  const isInspectionKey = /^\d{8}$/.test(compact)
  if (searchField === 'all' && (isReportKey || isInspectionKey)) {
    try {
      if (isReportKey) {
        const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
        if (idxUrl) {
          const key = compact.replace(/'/g, "''")
          const source = idxUrl.replace(/'/g, "''")
          const idxRes = await conn.query(
            `SELECT DISTINCT dot, upper(trim(CAST(report_state AS VARCHAR))) AS report_state, CAST(insp_date AS VARCHAR) AS insp_date, upper(trim(CAST(report_number AS VARCHAR))) AS report_number FROM '${source}' WHERE upper(trim(report_number)) = '${key}' AND dot IS NOT NULL`
          )
          const idxRows = idxRes.toArray() as Array<{ dot: unknown; report_state: unknown; insp_date: unknown; report_number: unknown }>
          const hits: InspectionSearchHit[] = []
          for (const row of idxRows) {
            const dot = Number(row.dot)
            if (!Number.isSafeInteger(dot) || dot <= 0) continue
            hits.push({
              query: compact,
              kind: 'report_number',
              dot,
              date: inspectionDateToYmd(String(row.insp_date || '')),
              state: String(row.report_state || '').trim().toUpperCase(),
              reportNumber: String(row.report_number || compact).trim().toUpperCase(),
              inspectionId: null
            })
          }
          rememberInspectionHits(compact, hits)
          const dots = hits.map(hit => hit.dot)
          const rows = await carriersForDots(conn, detailsUrl, safetyUrl, dots, filters, limit, offset, totalOut, sort)
          if (rows.length > 0) return rows
        }
        // The token is a report number. Do not continue into the USDOT cast.
        return []
      }
      const inspectionHit = await lookupInspectionId(compact)
      if (inspectionHit) {
        const rows = await carriersForDots(conn, detailsUrl, safetyUrl, [inspectionHit.dot], filters, limit, offset, totalOut, sort)
        if (rows.length > 0) return rows
      }
    } catch {
      // Index missing or the live file unreachable: a report number still must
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

      keyConditions.push(...scopeClauses(filters, 'c.'))

      const dcols = await availableColumns(conn, detailsUrl)
      const scols = await availableColumns(conn, safetyUrl)
      const fastKeySql = buildOptimizedProfileQuery(
        detailsUrl,
        safetyUrl,
        dcols,
        scols,
        `WHERE ${keyConditions.join(' AND ')}`,
        '',
        limit
      )

      try {
        const fastResult = await conn.query(fastKeySql)
        const fastRows = fastResult.toArray().map(mapCarrierRow)
        if (fastRows.length > 0) {
          return fastRows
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
      const key = compact.replace(/'/g, "''")
      const matchCol = isVin ? 'vin_norm' : 'plate_norm'
      try {
        const source = idxUrl.replace(/'/g, "''")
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
    const escaped = q.toUpperCase().replace(/'/g, "''")
    const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => w.replace(/'/g, "''"))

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

  conditions.push(...scopeClauses(filters, 'c.'))

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  let orderByClause = ''
  if (q && searchField === 'officer') {
    const escaped = q.toUpperCase().replace(/'/g, "''")
    const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => w.replace(/'/g, "''"))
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
    const escaped = q.toUpperCase().replace(/'/g, "''")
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
    const escaped = q.toUpperCase().replace(/'/g, "''")
    const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => w.replace(/'/g, "''"))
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
  const withTotal = !!totalOut
  const sql = buildOptimizedProfileQuery(detailsUrl, safetyUrl, dcols, scols, whereClause, orderByClause, limit, offset, withTotal, sort)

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
  if (!q && !filters.state && !filters.city && !filters.minTrucks && !filters.maxTrucks && !filters.authority && !filters.hazmatOnFile && !filters.oosOnFile) return 0
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const searchField = filters.searchField || 'all'
  const escaped = q.toUpperCase().replace(/'/g, "''")
  const digits = q.replace(/\D/g, '')
  const words = q.toUpperCase().split(/\s+/).filter(Boolean).map(w => w.replace(/'/g, "''"))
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

  {
    const sc = stateClause(filters.state)
    if (sc) conditions.push(sc)
  }
  if (filters.city && filters.city.trim()) {
    conditions.push(`UPPER(city) LIKE '%${filters.city.trim().toUpperCase().replace(/'/g, "''")}%'`)
  }
  if (typeof filters.minTrucks === 'number' && Number.isFinite(filters.minTrucks) && filters.minTrucks > 0) {
    conditions.push(`power_units >= ${Math.floor(filters.minTrucks)}`)
  }
  if (typeof filters.maxTrucks === 'number' && Number.isFinite(filters.maxTrucks) && filters.maxTrucks > 0) {
    conditions.push(`power_units <= ${Math.floor(filters.maxTrucks)}`)
  }
  conditions.push(...filingClauses(filters))

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  try {
    const res = await conn.query(`SELECT count(*)::INTEGER FROM '${detailsUrl}' ${where}`)
    return Number(res.toArray()[0]?.['count_star()'] || res.toArray()[0]?.[0] || 0)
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
    conditions.push(`category = '${options.category.replace(/'/g, "''")}'`)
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

  const escaped = queried.replace(/'/g, "''")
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
      .catch(() => null)
  }
  return snapshotPromise
}

export async function getSharedCarrierGroup(
  type: 'phone' | 'email' | 'address',
  key: string,
  offset = 0,
  limit = 50
): Promise<SharedCarrierGroupResult> {
  return withDatasetCacheFallback(() => getSharedCarrierGroupInner(type, key, offset, limit))
}

async function getSharedCarrierGroupInner(
  type: 'phone' | 'email' | 'address',
  key: string,
  offset = 0,
  limit = 50
): Promise<SharedCarrierGroupResult> {
  const colName = ALLOWED_INSIGHT_COLUMNS[type]
  if (!colName) {
    throw new Error(`Invalid shared carrier group type: ${type}`)
  }
  let cleanKey = String(key || '').trim()
  if (!cleanKey) {
    return { total: 0, carriers: [] }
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
  const escapedKey = cleanKey.replace(/'/g, "''")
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

  if (total === 0) {
    return { total: 0, carriers: [] }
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
  return { total, carriers }
}
