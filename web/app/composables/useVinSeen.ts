import { reactive } from 'vue'
import { ddMonYyToDateSql } from './federalDates'
import { availableColumns, getDuckDB, getRoadsideWindow, getVinSeenCounts } from './useDuckDB'
import { readCarrierSignalRows } from './useCarrierDetail'
import { resolveDataSource } from './useDatasetCache'

/** Distinct 17-character VINs on roadside unit rows, keyed by USDOT.
 *  A missing key means the lookup has not finished. Zero is a finished empty set. */
const byDot = reactive<Record<string, number>>({})
const trailersByDot = reactive<Record<string, { trailers: number; shared: number }>>({})
const windowTick = reactive({ text: '' })

let builtUrl = ''
const queue = new Set<number>()
let flushWait: Promise<void> | null = null

export interface VinMark {
  /** Distinct 17-character unit VINs seen for this USDOT. */
  text: string
  /** Share of filed power units. Empty when the filing is blank or zero. */
  pct: string
  tone: 'plus' | 'minus' | 'even'
  title: string
  vinsLabel: string
  filedLabel: string
  detail: string
}

export interface TrailerMark {
  text: string
  title: string
}

function quote(url: string) {
  return url.replace(/'/g, "''")
}

async function ensureIndex() {
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'vin_plate_index.parquet')
  if (builtUrl === url) return conn
  const src = quote(url)
  await conn.query(`
    CREATE OR REPLACE TEMP TABLE vin_seen_17 AS
    SELECT dot, count(DISTINCT vin_norm)::INTEGER AS vins
    FROM read_parquet('${src}')
    WHERE length(vin_norm) = 17
    GROUP BY dot
  `)
  const cols = await availableColumns(conn, url)
  let span: { toArray: () => Array<{ a?: string; b?: string }> } | null = null
  if (cols.has('insp_date')) {
    span = await conn.query(`
      SELECT strftime(min(d), '%Y-%m-%d') AS a, strftime(max(d), '%Y-%m-%d') AS b
      FROM (
        SELECT ${ddMonYyToDateSql('insp_date')} AS d
        FROM read_parquet('${src}')
      )
      WHERE d IS NOT NULL
    `)
  } else {
    windowTick.text = await getRoadsideWindow()
  }
  const row = span?.toArray()[0]
  if (row?.a && row?.b) windowTick.text = `${row.a} through ${row.b}`
  builtUrl = url
  return conn
}

async function flush() {
  const dots = [...queue]
  queue.clear()
  if (!dots.length) return
  try {
    // Harvest-computed counts first: one narrow read instead of a 140MB scan.
    const published = await getVinSeenCounts(dots)
    if (published) {
      const window = await getRoadsideWindow()
      if (window) windowTick.text = window
      for (const dot of dots) byDot[String(dot)] = published.get(dot) ?? 0
    } else {
      const conn = await ensureIndex()
      const res = await conn.query(`
        SELECT dot, vins FROM vin_seen_17 WHERE dot IN (${dots.join(',')})
      `)
      const found = new Set<number>()
      for (const row of res.toArray() as Array<{ dot?: number; vins?: number }>) {
        const dot = Number(row.dot)
        if (!dot) continue
        byDot[String(dot)] = Number(row.vins || 0)
        found.add(dot)
      }
      for (const dot of dots) {
        if (!found.has(dot)) byDot[String(dot)] = 0
      }
    }
    const { conn } = await getDuckDB()
    await attachTrailers(conn, dots)
  } catch (err) {
    console.warn('Could not count distinct VINs:', err)
  }
}

async function attachTrailers(conn: { query: (sql: string) => Promise<{ toArray: () => Array<{ dot?: number; trailers?: number; shared?: number }> }> }, dots: number[]) {
  try {
    // The query server answers the same columns for these USDOTs, so a list of rows no
    // longer downloads the whole national trailer file. A generation whose server cannot
    // answer keeps the local read; a confirmed miss is zero, not "unknown".
    const served = await readCarrierSignalRows(dots)
    if (served?.trailersPresent) {
      for (const dot of dots) trailersByDot[String(dot)] = served.trailers.get(dot) ?? { trailers: 0, shared: 0 }
      return
    }
    const { db } = await getDuckDB()
    const url = await resolveDataSource(db, 'trailer_seen.parquet')
    const src = quote(url)
    const res = await conn.query(`
      SELECT dot, trailers, shared
      FROM read_parquet('${src}')
      WHERE dot IN (${dots.join(',')})
    `)
    const found = new Set<number>()
    for (const row of res.toArray() as Array<{ dot?: number; trailers?: number; shared?: number }>) {
      const dot = Number(row.dot)
      if (!dot) continue
      trailersByDot[String(dot)] = { trailers: Number(row.trailers || 0), shared: Number(row.shared || 0) }
      found.add(dot)
    }
    for (const dot of dots) {
      if (!found.has(dot)) trailersByDot[String(dot)] = { trailers: 0, shared: 0 }
    }
  } catch (err) {
    console.warn('Could not count trailer VINs:', err)
  }
}

/** Queue one USDOT. Rows mounted together share one read of the roadside file. */
export function requestVinSeen(dot: number) {
  const n = Math.floor(Number(dot))
  if (!Number.isSafeInteger(n) || n < 1 || String(n) in byDot) return
  queue.add(n)
  if (!flushWait) {
    flushWait = Promise.resolve().then(flush).finally(() => {
      flushWait = null
      if (queue.size) requestVinSeen([...queue][0]!)
    })
  }
}

/** Distinct 17-character unit VINs seen for this USDOT. Null until the lookup finishes. Zero is a finished empty set. */
export function vinSeenCount(dot: number): number | null {
  const key = String(Math.floor(Number(dot)))
  if (!(key in byDot)) return null
  return byDot[key] ?? 0
}

/** Distinct 17-character unit VINs seen for this USDOT. Null until the lookup finishes. */
export function vinSeenMark(dot: number, powerUnits: number | null | undefined): VinMark | null {
  const key = String(Math.floor(Number(dot)))
  if (!(key in byDot)) return null
  const vins = byDot[key] ?? 0
  const filed = powerUnits == null || Number.isNaN(Number(powerUnits)) ? null : Number(powerUnits)
  if (vins === 0 && (filed == null || filed <= 0)) return null
  const vinsLabel = vins.toLocaleString('en-US')
  const filedWords = filed == null ? 'not on file' : filed.toLocaleString('en-US')
  const baseline = filed != null && filed > 0 ? filed : null
  const share = baseline == null ? null : (vins / baseline) * 100
  const pct = share == null || !Number.isFinite(share)
    ? ''
    : share > 0 && share < 10
      ? `${share.toFixed(1)}%`
      : `${Math.round(share).toLocaleString('en-US')}%`
  const tone: VinMark['tone'] = baseline == null || share == null ? 'even' : share > 100 ? 'plus' : share < 100 ? 'minus' : 'even'
  const when = windowTick.text ? `, ${windowTick.text}` : ''
  const detail = [
    windowTick.text ? `Roadside unit rows dated ${windowTick.text}.` : 'Roadside unit rows in the published VIN file.',
    'The index keeps the unit VIN. It has no unit type, so a trailer in that column counts and a second unit on the stop does not.',
    'A truck with no row is absent. The count is distinct VINs in the index.',
  ].join(' ')
  const compared = pct ? `${vinsLabel} distinct 17-character VINs, ${pct} of ${filedWords} filed power units` : `${vinsLabel} distinct 17-character VINs. Filed power units: ${filedWords}`
  return {
    text: vinsLabel,
    pct,
    tone,
    vinsLabel,
    filedLabel: filedWords,
    detail,
    title: `${compared}${when}. The index stores the unit VIN and has no unit type, so a trailer in that column counts and a second unit on the stop does not. A truck with no row is absent. The count is distinct VINs in the index.`
  }
}

/** Distinct trailer VINs seen on this USDOT. Null until that file has been read. */
export function trailerSeenMark(dot: number): TrailerMark | null {
  const key = String(Math.floor(Number(dot)))
  const row = trailersByDot[key]
  if (!row || row.trailers <= 0) return null
  const text = row.trailers.toLocaleString('en-US')
  const shared = row.shared.toLocaleString('en-US')
  return {
    text,
    title: `${text} distinct trailer VINs on roadside rows for this USDOT. ${shared} of them also appear on another USDOT. The hitch unit counts when its recorded type says trailer or chassis. There is no filed trailer count to subtract.`
  }
}
