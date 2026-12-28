// Reading rows of inspections_history.parquet for one USDOT. The shared run order
// and row projection live here so history reads and run counting use one definition.
import { getDuckDB } from './connection'
import { availableColumns, colExpr } from './datasetSchema'
import { resolveDataSource } from '../useDatasetCache'
import { readDatasetMeta } from '../usePublishedArtifact'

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

export function mapInspectionRow(r: any): InspectionRecord {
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

// Run counting needs a reproducible row order. The five keys the browser always
// used (date, st, lvl, fac, loc) tie on real rows that differ on the outcome, so
// run lengths depended on scan order. The harvest adds the identifier and
// measurement columns the file carries; the outcome columns are never a key,
// because ordering by them would group clean rows together and inflate runs.
// Keep this list in step with RUN_TIEBREAK_COLUMNS in build_desk_signals.py.
const RUN_OUTCOME_COLUMNS = new Set(['viol', 'oos', 'd_oos', 'v_oos'])
const RUN_TIEBREAK_COLUMNS = ['report_no', 'inspection_id', 'gcvw', 'dur_min']
const runOrderCache = new Map<string, Promise<string>>()

export function runOrder(conn: any, historyUrl: string): Promise<string> {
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
export async function runOrderNewestFirst(conn: any, historyUrl: string): Promise<string> {
  const order = await runOrder(conn, historyUrl)
  return order.split(', ').map(key => `${key} DESC`).join(', ')
}

/** Where list rows read dates and outcomes. `inspection_pulse.parquet` is the
 *  narrow copy; a generation without it, or a saved offline history, uses the
 *  full history file and its run order. */
export async function pulseSource(db: any, conn: any): Promise<{ url: string; order: string; newest: string }> {
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const meta = await readDatasetMeta({ cacheMode: 'revalidate', revalidateTtlMs: 60_000 })
  const published = (meta.status === 'ok' || meta.status === 'empty')
    && !!(meta.data as { sha256?: Record<string, string> }).sha256?.inspection_pulse
  if (published && !historyUrl.startsWith('omc_cache_')) {
    return { url: await resolveDataSource(db, 'inspection_pulse.parquet'), order: 'ord', newest: 'newest' }
  }
  return { url: historyUrl, order: await runOrder(conn, historyUrl), newest: await runOrderNewestFirst(conn, historyUrl) }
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

export async function inspectionHistorySql(conn: any, historyUrl: string, where: string, order: string, limit?: number, offset = 0): Promise<string> {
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

/** History rows for one USDOT whose date is inside an inclusive YYYYMMDD span. */
export async function getCarrierInspectionsBetween(dotNumber: number, start: number, end: number, limit = 200, offset = 0): Promise<InspectionRecord[]> {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 19000101 || end > 21001231 || start > end) return []
  return queryCarrierInspections(dotNumber, limit, `AND date >= ${start} AND date <= ${end}`, offset)
}

export async function queryCarrierInspectionsWhere(dotNumber: number, extraWhere: string, limit: number, offset = 0): Promise<InspectionRecord[]> {
  return queryCarrierInspections(dotNumber, limit, extraWhere, offset)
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
