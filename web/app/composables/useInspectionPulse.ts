import { getDuckDB } from './useDuckDB'
import { pulseSource } from './duckdb/inspectionHistory'
import { withDatasetCacheFallback } from './useDatasetCache'
import { readCarrierPulseBatch } from './useCarrierDetail'

export interface InspectionPulseDay {
  date: number
  inspections: number
  oosEvents: number
  withoutOos: number
}

const pulseCache = new Map<number, InspectionPulseDay[]>()
const pulseWaiters = new Map<number, Array<{ resolve: (days: InspectionPulseDay[]) => void; reject: (err: unknown) => void }>>()
let pulseTimer: ReturnType<typeof setTimeout> | null = null
let pulseFlush: Promise<void> = Promise.resolve()

function schedulePulseFlush() {
  if (pulseTimer) return
  pulseTimer = setTimeout(() => {
    pulseTimer = null
    pulseFlush = pulseFlush.then(flushPulses, flushPulses)
  }, 40)
}

async function readPulses(dots: number[]): Promise<Map<number, InspectionPulseDay[]>> {
  const out = new Map<number, InspectionPulseDay[]>()
  for (const dot of dots) out.set(dot, [])
  if (!dots.length) return out
  return withDatasetCacheFallback(async () => {
    const { db, conn } = await getDuckDB()
    const { url: source } = await pulseSource(db, conn)
    const result = await conn.queryBackground(`
      SELECT dot::INTEGER AS dot, date::INTEGER AS date, count(*)::INTEGER AS inspections,
        sum(CASE WHEN coalesce(oos,0)>0 OR coalesce(v_oos,0)>0 OR coalesce(d_oos,0)>0 THEN 1 ELSE 0 END)::INTEGER AS oos_events
      FROM '${source.replace(/'/g, "''")}'
      WHERE dot IN (${dots.join(',')})
      GROUP BY dot, date
      ORDER BY dot, date ASC
    `)
    for (const row of result.toArray() as Array<{ dot?: number; date?: number; inspections?: number; oos_events?: number }>) {
      const dot = Number(row.dot)
      const days = out.get(dot)
      if (!days) continue
      const inspections = Number(row.inspections)
      const oosEvents = Number(row.oos_events)
      days.push({
        date: Number(row.date),
        inspections,
        oosEvents,
        withoutOos: inspections - oosEvents
      })
    }
    return out
  })
}

function withoutOosDays(rows: Array<{ date: number; inspections: number; oosEvents: number }>): InspectionPulseDay[] {
  return rows.map(row => ({ ...row, withoutOos: row.inspections - row.oosEvents }))
}

async function flushPulses() {
  const waiters = new Map(pulseWaiters)
  pulseWaiters.clear()
  const dots = [...waiters.keys()]
  if (!dots.length) return
  try {
    // One server request covers every row that asked in this tick. Null (no server,
    // mismatch, timeout) keeps the national pulse Parquet as the local path.
    const served = await readCarrierPulseBatch(dots)
    const found = served ? new Map(dots.map(dot => [dot, withoutOosDays(served.get(dot) ?? [])] as const)) : await readPulses(dots)
    for (const dot of dots) {
      const days = found.get(dot) || []
      pulseCache.set(dot, days)
      for (const waiter of waiters.get(dot) || []) waiter.resolve(days)
    }
  } catch (err) {
    for (const dot of dots) {
      for (const waiter of waiters.get(dot) || []) waiter.reject(err)
    }
  }
}

/** Full shipped history for this carrier, aggregated by day; no docket LIMIT.
 *  Visible list rows that ask together share one history read. */
export async function getCarrierInspectionPulse(dot: number): Promise<InspectionPulseDay[]> {
  if (!Number.isSafeInteger(dot) || dot <= 0) throw new Error('A valid USDOT is required')
  const cached = pulseCache.get(dot)
  if (cached) return cached
  return new Promise((resolve, reject) => {
    const list = pulseWaiters.get(dot) || []
    list.push({ resolve, reject })
    pulseWaiters.set(dot, list)
    schedulePulseFlush()
  })
}
