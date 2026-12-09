/**
 * Citation rows from violations.parquet and the code census in violation_codes.json.
 * Both are written by the harvest from 8mt8-2mdr. A card reads one USDOT.
 */
import { getDuckDB } from './useDuckDB'
import { remoteParquetAvailable, resolveDataSource } from './useDatasetCache'
import { siteUrl } from './useSiteUrl'

export interface CarrierViolationRecord {
  uniqueId: string
  inspDate: string
  violCode: string
  basicDesc: string
  groupDesc: string
  sectionDesc: string
  oos: boolean
  severityWeight: number
}

const VIOLATIONS_MAX_ROWS = 5000

function mapViolation(r: Record<string, unknown>): CarrierViolationRecord {
  return {
    uniqueId: String(r.unique_id || ''),
    inspDate: String(r.insp_date || ''),
    violCode: String(r.viol_code || ''),
    basicDesc: String(r.basic_desc || ''),
    groupDesc: String(r.group_desc || ''),
    sectionDesc: String(r.section_desc || ''),
    oos: r.oos === true || String(r.oos || '').toLowerCase() === 'true',
    severityWeight: Number(r.severity_weight || 0)
  }
}

async function violationSource(): Promise<{ conn: any; source: string } | null> {
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'violations.parquet')
  if (!(await remoteParquetAvailable(url))) return null
  return { conn, source: url.replace(/'/g, "''") }
}

export async function fetchCarrierViolations(dotNumber: number): Promise<CarrierViolationRecord[]> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return []
  const located = await violationSource()
  if (!located) return []
  const { conn, source } = located
  const res = await conn.query(`
    SELECT unique_id, insp_date, viol_code, basic_desc, group_desc, section_desc, oos, severity_weight
    FROM '${source}'
    WHERE dot = ${dot}
    ORDER BY ymd DESC, viol_code
    LIMIT ${VIOLATIONS_MAX_ROWS}
  `)
  return res.toArray().map(mapViolation)
}

export interface MonthCountRow {
  /** YYYYMM from the citation's parsed inspection date. */
  month: number
  key: string
  n: number
}

/** Citation rows for one USDOT, by the group written on the violation file and by month.
 *  Null means the read failed. An empty list means the file returned no dated groups. */
export async function fetchCarrierGroupMonths(dotNumber: number): Promise<MonthCountRow[] | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return []
  try {
    const located = await violationSource()
    if (!located) return null
    const { conn, source } = located
    const cols = await conn.query(`DESCRIBE SELECT * FROM '${source}'`)
    const names = new Set(cols.toArray().map((row: { column_name?: string }) => String(row.column_name)))
    if (!names.has('ymd') || !names.has('group_desc')) return null
    const res = await conn.query(`
      SELECT (ymd / 100)::INTEGER AS month,
             coalesce(nullif(trim(group_desc), ''), 'Not grouped') AS key,
             count(*)::INTEGER AS n
      FROM '${source}'
      WHERE dot = ${dot} AND ymd IS NOT NULL
      GROUP BY 1, 2
      ORDER BY 1, 2
    `)
    return res.toArray().map((row: { month?: number; key?: string; n?: number }) => ({
      month: Number(row.month || 0),
      key: String(row.key || 'Not grouped'),
      n: Number(row.n || 0)
    })).filter((row: MonthCountRow) => row.month >= 190001 && row.n > 0)
  } catch (err) {
    console.warn(`Could not group citations for DOT ${dot}:`, err)
    return null
  }
}

export interface ViolationPrevalence {
  cites: number
  carriers: number
}

export interface ViolationCodeStat extends ViolationPrevalence {
  violCode: string
  basicDesc: string
}

export interface ViolationFileCensus {
  rows: number
  carriers: number
  codes: number
  /** Publisher rowsUpdatedAt date written into violation_codes.json, or empty. */
  updated: string
}

const prevalenceCache = new Map<string, ViolationPrevalence>()
let fileCensus: ViolationFileCensus | null = null
let commonCodes: ViolationCodeStat[] | null = null

function violationCode(value: string): string {
  const code = value.trim().toUpperCase()
  return /^[A-Z0-9]{2,20}$/.test(code) ? code : ''
}

interface ViolationCodeBook extends ViolationFileCensus {
  items: ViolationCodeStat[]
}

let codeBook: ViolationCodeBook | null = null
let codeBookTask: Promise<ViolationCodeBook | null> | null = null

async function loadCodeBook(): Promise<ViolationCodeBook | null> {
  if (codeBook) return codeBook
  if (codeBookTask) return codeBookTask
  codeBookTask = (async () => {
    try {
      const res = await fetch(siteUrl('data/violation_codes.json'), { cache: 'no-cache' })
      if (!res.ok) return null
      const data = await res.json() as Partial<ViolationCodeBook>
      const rows = Number(data.rows)
      const carriers = Number(data.carriers)
      const codes = Number(data.codes)
      if (!Number.isFinite(rows) || !Number.isFinite(carriers) || !Number.isFinite(codes)) return null
      const items: ViolationCodeStat[] = []
      if (Array.isArray(data.items)) {
        for (const row of data.items) {
          const violCode = violationCode(String(row?.violCode || ''))
          const cites = Number(row?.cites)
          const rowCarriers = Number(row?.carriers)
          if (!violCode || !Number.isFinite(cites) || !Number.isFinite(rowCarriers)) continue
          items.push({ violCode, basicDesc: String(row?.basicDesc || ''), cites, carriers: rowCarriers })
          prevalenceCache.set(violCode, { cites, carriers: rowCarriers })
        }
      }
      codeBook = { rows, carriers, codes, updated: String(data.updated || ''), items }
      fileCensus = codeBook
      commonCodes = items.slice(0, 8)
      return codeBook
    } catch (err) {
      console.warn('violation_codes.json failed:', err)
      return null
    } finally {
      codeBookTask = null
    }
  })()
  return codeBookTask
}

export function cachedViolationPrevalence(code: string): ViolationPrevalence | null {
  const key = violationCode(code)
  return key ? prevalenceCache.get(key) ?? null : null
}

export interface CitedSection {
  section: string
  cites: number
}

/** The section text with the most citation rows for this USDOT.
 *  Null means the read failed. An empty section means the file returned no section text. */
export async function fetchTopCitedSection(dotNumber: number): Promise<CitedSection | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  try {
    const located = await violationSource()
    if (!located) return null
    const { conn, source } = located
    const res = await conn.query(`
      SELECT section_desc, count(*)::INTEGER AS n
      FROM '${source}'
      WHERE dot = ${dot} AND section_desc IS NOT NULL AND section_desc <> ''
      GROUP BY section_desc
      ORDER BY n DESC
      LIMIT 1
    `)
    const row = res.toArray()[0] as { section_desc?: string; n?: number } | undefined
    const section = String(row?.section_desc || '').trim()
    const cites = Number(row?.n || 0)
    if (!section || !cites) return null
    return { section, cites }
  } catch (err) {
    console.warn(`Could not read the top cited section for DOT ${dot}:`, err)
    return null
  }
}

export function cachedViolationFile(): ViolationFileCensus | null {
  return fileCensus
}

export function cachedCommonViolations(): ViolationCodeStat[] | null {
  return commonCodes
}

export async function fetchViolationFile(): Promise<ViolationFileCensus | null> {
  const book = await loadCodeBook()
  return book ? { rows: book.rows, carriers: book.carriers, codes: book.codes, updated: book.updated } : null
}

export async function fetchViolationPrevalence(codes: string[]): Promise<Map<string, ViolationPrevalence>> {
  const wanted = [...new Set(codes.map(violationCode).filter(Boolean))].filter(code => !prevalenceCache.has(code)).slice(0, 40)
  if (!wanted.length) return prevalenceCache
  const book = await loadCodeBook()
  if (!book) return prevalenceCache
  for (const code of wanted) {
    if (!prevalenceCache.has(code)) prevalenceCache.set(code, { cites: 0, carriers: 0 })
  }
  return prevalenceCache
}

export async function fetchCommonViolations(limit = 8): Promise<ViolationCodeStat[] | null> {
  const book = await loadCodeBook()
  if (!book) return null
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)))
  return book.items.slice(0, safeLimit)
}

export async function fetchCarriersForViolation(code: string, limit = 12): Promise<Array<{ dot: number; cites: number }>> {
  const key = violationCode(code)
  if (!key) return []
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit)))
  try {
    const located = await violationSource()
    if (!located) return []
    const { conn, source } = located
    const res = await conn.query(`
      SELECT dot, count(*)::INTEGER AS cites
      FROM '${source}'
      WHERE viol_code = '${key}'
      GROUP BY dot
      ORDER BY cites DESC
      LIMIT ${safeLimit}
    `)
    return res.toArray().flatMap((row: { dot?: number; cites?: number }) => {
      const dot = Number(row.dot)
      const cites = Number(row.cites)
      if (!Number.isSafeInteger(dot) || dot <= 0 || !Number.isFinite(cites)) return []
      return [{ dot, cites }]
    })
  } catch (err) {
    console.warn(`violation carriers for ${key} failed:`, err)
    return []
  }
}
