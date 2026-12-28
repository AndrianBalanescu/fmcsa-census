// Lab-only per-day clean / violation-without-OOS / OOS counts. Uses the shared DuckDB connection; cached per USDOT.
import { getDuckDB } from '~/composables/useDuckDB'
import { resolveDataSource, withDatasetCacheFallback } from '~/composables/useDatasetCache'

export interface PulseDayCounts {
  date: number
  rows: number
  withoutOos: number
  oos: number
  vOos: number
  dOos: number
  /** viol, oos, d_oos and v_oos all present and 0. */
  clean: number
  /** viol above 0 and no OOS total above 0. */
  violOnly: number
  /** Rows outside the three buckets above: a blank violation or blank OOS value without a positive OOS. */
  other: number
}
export type ThickDay = PulseDayCounts
const cache = new Map<number, ThickDay[]>()

export async function getPulseDayCounts(dot: number): Promise<ThickDay[]> {
  if (!Number.isSafeInteger(dot) || dot <= 0) throw new Error('A valid USDOT is required')
  const cached = cache.get(dot)
  if (cached) return cached
  const out = await withDatasetCacheFallback(async () => {
    const { db, conn } = await getDuckDB()
    const source = await resolveDataSource(db, 'inspections_history.parquet')
    const res = await conn.query(`
      SELECT date::INTEGER AS date, count(*)::INTEGER AS rows,
        sum(CASE WHEN coalesce(oos,0)=0 AND coalesce(v_oos,0)=0 AND coalesce(d_oos,0)=0 THEN 1 ELSE 0 END)::INTEGER AS without_oos,
        sum(CASE WHEN coalesce(oos,0)>0 OR coalesce(v_oos,0)>0 OR coalesce(d_oos,0)>0 THEN 1 ELSE 0 END)::INTEGER AS oos,
        sum(CASE WHEN coalesce(v_oos,0)>0 THEN 1 ELSE 0 END)::INTEGER AS v_oos,
        sum(CASE WHEN coalesce(d_oos,0)>0 THEN 1 ELSE 0 END)::INTEGER AS d_oos,
        sum(CASE WHEN viol=0 AND oos=0 AND d_oos=0 AND v_oos=0 THEN 1 ELSE 0 END)::INTEGER AS clean,
        sum(CASE WHEN coalesce(viol,0)>0 AND coalesce(oos,0)=0 AND coalesce(v_oos,0)=0 AND coalesce(d_oos,0)=0 THEN 1 ELSE 0 END)::INTEGER AS viol_only
      FROM '${source.replace(/'/g, "''")}'
      WHERE dot = ${Math.trunc(dot)}
      GROUP BY date
      ORDER BY date
    `)
    return (res.toArray() as Record<string, unknown>[]).map(r => {
      const rows = Number(r.rows)
      const clean = Number(r.clean)
      const violOnly = Number(r.viol_only)
      const oos = Number(r.oos)
      return {
        date: Number(r.date), rows, withoutOos: Number(r.without_oos),
        oos, vOos: Number(r.v_oos), dOos: Number(r.d_oos),
        clean, violOnly, other: Math.max(0, rows - clean - violOnly - oos),
      }
    })
  })
  cache.set(dot, out)
  return out
}

export interface PulseHistoryRow {
  date: number
  st: string
  lvl: number | null
  fac: string
  loc: string
  viol: number | null
  oos: number | null
  dOos: number | null
  vOos: number | null
  reportNo: string
  inspectionId: string
}

/** History rows for one USDOT between two inclusive YYYYMMDD dates. Capped at 200 for the lab list. */
export async function getPulseWindowRows(dot: number, start: number, end: number): Promise<PulseHistoryRow[]> {
  if (!Number.isSafeInteger(dot) || dot <= 0) throw new Error('A valid USDOT is required')
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) throw new Error('A valid date span is required')
  return withDatasetCacheFallback(async () => {
    const { db, conn } = await getDuckDB()
    const source = await resolveDataSource(db, 'inspections_history.parquet')
    const res = await conn.query(`
      SELECT date::INTEGER AS date, st, lvl, fac, loc, viol, oos, d_oos, v_oos, report_no, inspection_id
      FROM '${source.replace(/'/g, "''")}'
      WHERE dot = ${Math.trunc(dot)} AND date BETWEEN ${Math.trunc(start)} AND ${Math.trunc(end)}
      ORDER BY date DESC, st, report_no
      LIMIT 200
    `)
    return (res.toArray() as Record<string, unknown>[]).map(r => ({
      date: Number(r.date), st: String(r.st || ''), lvl: r.lvl == null ? null : Number(r.lvl),
      fac: String(r.fac || ''), loc: String(r.loc || ''),
      viol: r.viol == null ? null : Number(r.viol), oos: r.oos == null ? null : Number(r.oos),
      dOos: r.d_oos == null ? null : Number(r.d_oos), vOos: r.v_oos == null ? null : Number(r.v_oos),
      reportNo: String(r.report_no || ''), inspectionId: String(r.inspection_id || ''),
    }))
  })
}
