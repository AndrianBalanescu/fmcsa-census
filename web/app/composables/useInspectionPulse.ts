import { getDuckDB } from './useDuckDB'
import { resolveDataSource, withDatasetCacheFallback } from './useDatasetCache'

export interface InspectionPulseDay {
  date: number
  inspections: number
  oosEvents: number
  withoutOos: number
}

/** Full shipped history for this carrier, aggregated by day; no docket LIMIT. */
export async function getCarrierInspectionPulse(dot: number): Promise<InspectionPulseDay[]> {
  if (!Number.isSafeInteger(dot) || dot <= 0) throw new Error('A valid USDOT is required')
  return withDatasetCacheFallback(async () => {
    const { db, conn } = await getDuckDB()
    const source = await resolveDataSource(db, 'inspections_history.parquet')
    const result = await conn.query(`
      SELECT date::INTEGER AS date, count(*)::INTEGER AS inspections,
        count(*) FILTER (WHERE coalesce(oos,0)>0 OR coalesce(v_oos,0)>0 OR coalesce(d_oos,0)>0)::INTEGER AS oos_events
      FROM '${source.replace(/'/g, "''")}' WHERE dot = ${dot}
      GROUP BY date ORDER BY date ASC
    `)
    return result.toArray().map((row: any) => ({
      date: Number(row.date), inspections: Number(row.inspections),
      oosEvents: Number(row.oos_events), withoutOos: Number(row.inspections) - Number(row.oos_events)
    }))
  })
}
