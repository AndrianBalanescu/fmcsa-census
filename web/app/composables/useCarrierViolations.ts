/**
 * Citation rows from violations.parquet and the code census in violation_codes.json.
 * Both are written by the harvest from 8mt8-2mdr. A card reads one USDOT.
 */
import { getDuckDB, lookupCarrierNames } from './useDuckDB'
import { remoteParquetAvailable, resolveDataSource } from './useDatasetCache'
import { siteUrl } from './useSiteUrl'

export interface CarrierViolationRecord {
  uniqueId: string
  inspDate: string
  /** MCMIS inspection id. Empty on a row that came from the SMS extract. */
  inspectionId: string
  violCode: string
  basicDesc: string
  groupDesc: string
  sectionDesc: string
  oos: boolean
  /** Null when the source row has no severity weight. */
  severityWeight: number | null
}

/** One MCMIS citation line from inspection_violations.parquet.
 *  The file has the punctuated code, the citation text, the unit token, and the OOS flag.
 *  BASIC and group are not on this file. */
export interface InspectionViolationRecord {
  uniqueId: string
  inspDate: string
  inspectionId: string
  violCode: string
  violDesc: string
  unit: string
  oos: boolean
}

const VIOLATIONS_MAX_ROWS = 5000

function mapViolation(r: Record<string, unknown>): CarrierViolationRecord {
  const severity = r.severity_weight
  return {
    uniqueId: String(r.unique_id || ''),
    inspDate: String(r.insp_date || ''),
    inspectionId: String(r.inspection_id || ''),
    violCode: String(r.viol_code || ''),
    basicDesc: String(r.basic_desc || ''),
    groupDesc: String(r.group_desc || ''),
    sectionDesc: String(r.section_desc || ''),
    oos: r.oos === true || String(r.oos || '').toLowerCase() === 'true',
    severityWeight: severity == null || severity === '' ? null : Number(severity)
  }
}

function mapInspectionViolation(r: Record<string, unknown>): InspectionViolationRecord {
  return {
    uniqueId: String(r.violation_id || ''),
    inspDate: r.ymd == null ? '' : String(r.ymd),
    inspectionId: String(r.inspection_id || ''),
    violCode: String(r.viol_code || ''),
    violDesc: String(r.viol_desc || ''),
    unit: String(r.unit || ''),
    oos: r.oos === true || String(r.oos || '').toLowerCase() === 'true'
  }
}

/** MCMIS violation lines for the inspections on one card.
 *  Null means this generation has no inspection_violations.parquet, or the read failed.
 *  An empty list means the file was read and those inspection ids have no line. */
export async function fetchInspectionViolations(dotNumber: number, inspectionIds: string[]): Promise<InspectionViolationRecord[] | null> {
  const dot = Math.floor(Number(dotNumber))
  const ids = [...new Set(inspectionIds.map(id => String(id || '').trim()).filter(id => /^\d{1,12}$/.test(id)))]
  if (!dot || dot <= 0) return []
  if (!ids.length) return []
  try {
    const { db, conn } = await getDuckDB()
    const url = await resolveDataSource(db, 'inspection_violations.parquet')
    if (!(await remoteParquetAvailable(url))) return null
    const source = url.replace(/'/g, "''")
    const list = ids.map(id => `'${id}'`).join(', ')
    const res = await conn.query(`
      SELECT violation_id, inspection_id, viol_code, viol_desc, oos, unit, ymd
      FROM '${source}'
      WHERE dot = ${dot} AND inspection_id IN (${list})
      ORDER BY ymd DESC NULLS LAST, inspection_id, seq_no, violation_id
    `)
    return res.toArray().map(row => mapInspectionViolation(row as Record<string, unknown>))
  } catch (err) {
    console.warn(`Could not read inspection violations for DOT ${dot}:`, err)
    return null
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
  /** BASIC written on those citation rows. Blank stays "No BASIC on the row". */
  basic: string
}

/** The violation file writes a zero-width space into one BASIC as the characters &#8203;. */
export function cleanBasicLabel(value: string): string {
  const text = value.split('&#8203;').join('').split('\u200b').join('').trim()
  return text || 'No BASIC on the row'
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
    const basicSql = names.has('basic_desc')
      ? `coalesce(nullif(trim(basic_desc), ''), 'No BASIC on the row')`
      : `'No BASIC on the row'`
    const res = await conn.query(`
      SELECT (ymd / 100)::INTEGER AS month,
             coalesce(nullif(trim(group_desc), ''), 'Not grouped') AS key,
             ${basicSql} AS basic,
             count(*)::INTEGER AS n
      FROM '${source}'
      WHERE dot = ${dot} AND ymd IS NOT NULL
      GROUP BY 1, 2, 3
      ORDER BY 1, 2, 3
    `)
    return res.toArray().map((row: { month?: number; key?: string; basic?: string; n?: number }) => ({
      month: Number(row.month || 0),
      key: String(row.key || 'Not grouped'),
      basic: cleanBasicLabel(String(row.basic || '')),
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

export interface ViolationLabelCount {
  text: string
  cites: number
}

export interface ViolationSeverityCount {
  weight: number
  cites: number
}

export interface ViolationCodeStat extends ViolationPrevalence {
  violCode: string
  basicDesc: string
  /** Empty on a generation whose census was written before group_desc was copied in. */
  groupDesc: string
  sectionDesc: string
  /** Present when the harvest wrote the page bite. Null severity means the file had none. */
  oos: number | null
  week: number | null
  month: number | null
  year: number | null
  lastYmd: number
  /** Highest severity weight written on this code. */
  severity: number | null
  /** Lowest severity weight when the file wrote more than one. */
  severityMin: number | null
  basicTexts: ViolationLabelCount[]
  groupTexts: ViolationLabelCount[]
  sectionTexts: ViolationLabelCount[]
  severityWeights: ViolationSeverityCount[]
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
  // One published code ends in %. It stays a literal inside the quoted SQL predicate.
  return /^[A-Z0-9%]{2,20}$/.test(code) ? code : ''
}

/** Inspection lines keep the section punctuation. The SMS catalog writes the same code without it.
 *  A stripped form that is not in the catalog stays unused. This does not pick a nearby code. */
export function smsCatalogCode(value: string): string {
  return violationCode(String(value || '').trim().toUpperCase().replace(/[^A-Z0-9%]/g, ''))
}

/** Six SMS names on the citation file, in the same order as the seven cells. Crash is not a violation code. */
export const VIOLATION_BASICS = [
  'Unsafe Driving',
  'Hours-of-Service Compliance',
  'Vehicle Maintenance',
  'Controlled Substances/Alcohol',
  'Hazardous Materials Compliance',
  'Driver Fitness'
] as const

export interface ViolationCodeBook extends ViolationFileCensus {
  items: ViolationCodeStat[]
  latest: number
  weekFrom: number
  monthFrom: number
  yearFrom: number
  /** True when every listed code carries the compiled window counts. */
  compiled: boolean
}

let codeBook: ViolationCodeBook | null = null
let codeBookTask: Promise<ViolationCodeBook | null> | null = null
let catalogCodes = new Set<string>()
let catalogByCode = new Map<string, ViolationCodeStat>()

function labelCounts(value: unknown): ViolationLabelCount[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((row) => {
    const text = String((row as { text?: unknown })?.text || '').trim()
    const cites = Number((row as { cites?: unknown })?.cites)
    if (!text || !Number.isFinite(cites) || cites <= 0) return []
    return [{ text, cites }]
  })
}

function severityCounts(value: unknown): ViolationSeverityCount[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((row) => {
    const weight = Number((row as { weight?: unknown })?.weight)
    const cites = Number((row as { cites?: unknown })?.cites)
    if (!Number.isFinite(weight) || !Number.isFinite(cites) || cites <= 0) return []
    return [{ weight, cites }]
  })
}

async function loadCodeBook(): Promise<ViolationCodeBook | null> {
  if (codeBook) return codeBook
  if (codeBookTask) return codeBookTask
  codeBookTask = (async () => {
    try {
      const res = await fetch(siteUrl('data/violation_codes.json'), { cache: 'no-cache' })
      if (!res.ok) return null
      const data = await res.json() as Partial<ViolationCodeBook> & { items?: Array<Record<string, unknown>> }
      const rows = Number(data.rows)
      const carriers = Number(data.carriers)
      const codes = Number(data.codes)
      if (!Number.isFinite(rows) || !Number.isFinite(carriers) || !Number.isFinite(codes)) return null
      const items: ViolationCodeStat[] = []
      let compiled = Array.isArray(data.items) && data.items.length > 0
      if (Array.isArray(data.items)) {
        for (const row of data.items) {
          const violCode = violationCode(String(row?.violCode || ''))
          const cites = Number(row?.cites)
          const rowCarriers = Number(row?.carriers)
          if (!violCode || !Number.isFinite(cites) || !Number.isFinite(rowCarriers)) continue
          const week = row?.week
          const month = row?.month
          const year = row?.year
          const oos = row?.oos
          const lastYmd = Number(row?.lastYmd || 0)
          const rawSeverity = row?.severity
          const severity = rawSeverity == null ? null : Number(rawSeverity)
          const rawSeverityMin = row?.severityMin
          const severityMin = rawSeverityMin == null ? null : Number(rawSeverityMin)
          const hasWindows = Number.isFinite(Number(week)) && Number.isFinite(Number(month)) && Number.isFinite(Number(year)) && Number.isFinite(Number(oos))
          const hasGroup = Object.prototype.hasOwnProperty.call(row || {}, 'groupDesc')
          if (!hasWindows || !hasGroup) compiled = false
          items.push({
            violCode,
            basicDesc: cleanBasicLabel(String(row?.basicDesc || '')),
            groupDesc: String(row?.groupDesc || '').trim(),
            sectionDesc: String(row?.sectionDesc || '').trim(),
            cites,
            carriers: rowCarriers,
            oos: hasWindows ? Number(oos) : null,
            week: hasWindows ? Number(week) : null,
            month: hasWindows ? Number(month) : null,
            year: hasWindows ? Number(year) : null,
            lastYmd: Number.isFinite(lastYmd) ? lastYmd : 0,
            severity: severity != null && Number.isFinite(severity) ? severity : null,
            severityMin: severityMin != null && Number.isFinite(severityMin) ? severityMin : null,
            basicTexts: labelCounts(row?.basicTexts),
            groupTexts: labelCounts(row?.groupTexts),
            sectionTexts: labelCounts(row?.sectionTexts),
            severityWeights: severityCounts(row?.severityWeights)
          })
          prevalenceCache.set(violCode, { cites, carriers: rowCarriers })
        }
      }
      const latest = Number(data.latest || 0)
      codeBook = {
        rows,
        carriers,
        codes,
        updated: String(data.updated || ''),
        items,
        latest: Number.isFinite(latest) ? latest : 0,
        weekFrom: Number(data.weekFrom || 0),
        monthFrom: Number(data.monthFrom || 0),
        yearFrom: Number(data.yearFrom || 0),
        compiled: compiled && latest >= 19900101
      }
      fileCensus = codeBook
      commonCodes = items.slice(0, 8)
      catalogCodes = new Set(items.map(item => item.violCode))
      catalogByCode = new Map(items.map(item => [item.violCode, item]))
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
  const key = smsCatalogCode(code)
  return key ? prevalenceCache.get(key) ?? null : null
}

/** True only after the catalog loaded and this stripped code is one of its rows. */
export function catalogHasSmsCode(value: string): boolean {
  const key = smsCatalogCode(value)
  return Boolean(key && catalogCodes.has(key))
}

/** SMS catalog row for an inspection code, after punctuation is stripped.
 *  Null when the catalog has not loaded or that stripped code is absent. */
export function catalogSmsEntry(value: string): ViolationCodeStat | null {
  const key = smsCatalogCode(value)
  return key ? catalogByCode.get(key) ?? null : null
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
  const wanted = [...new Set(codes.map(smsCatalogCode).filter(Boolean))].filter(code => !prevalenceCache.has(code)).slice(0, 40)
  if (!wanted.length) return prevalenceCache
  const book = await loadCodeBook()
  if (!book) return prevalenceCache
  for (const code of wanted) {
    if (!prevalenceCache.has(code)) prevalenceCache.set(code, { cites: 0, carriers: 0 })
  }
  return prevalenceCache
}

export async function fetchViolationCatalog(): Promise<ViolationCodeBook | null> {
  return loadCodeBook()
}

export async function fetchCommonViolations(limit = 8): Promise<ViolationCodeStat[] | null> {
  const book = await loadCodeBook()
  if (!book) return null
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)))
  return book.items.slice(0, safeLimit)
}

interface ViolationTopsBook {
  names: Record<string, string>
  codes: Record<string, Partial<Record<'all' | '7' | '30' | '365', number[][]>>>
}

let topsBook: ViolationTopsBook | null = null
let topsTask: Promise<ViolationTopsBook | null> | null = null
let topsMissing = false

async function loadViolationTops(): Promise<ViolationTopsBook | null> {
  if (topsBook) return topsBook
  if (topsMissing) return null
  if (topsTask) return topsTask
  topsTask = (async () => {
    try {
      const res = await fetch(siteUrl('data/violation_code_tops.json'), { cache: 'no-cache' })
      if (res.status === 404) {
        topsMissing = true
        return null
      }
      if (!res.ok) return null
      const data = await res.json() as Partial<ViolationTopsBook>
      if (!data.codes || typeof data.codes !== 'object') return null
      topsBook = {
        names: data.names && typeof data.names === 'object' ? data.names : {},
        codes: data.codes
      }
      return topsBook
    } catch (err) {
      console.warn('violation_code_tops.json failed:', err)
      return null
    } finally {
      topsTask = null
    }
  })()
  return topsTask
}

function topsWindow(fromYmd: number, book: ViolationCodeBook | null): 'all' | '7' | '30' | '365' | '' {
  if (!fromYmd) return 'all'
  if (!book) return ''
  if (fromYmd === book.weekFrom) return '7'
  if (fromYmd === book.monthFrom) return '30'
  if (fromYmd === book.yearFrom) return '365'
  return ''
}

function hitsFromTops(book: ViolationTopsBook, code: string, window: 'all' | '7' | '30' | '365', limit: number): ViolationCompanyHit[] {
  const rows = book.codes[code]?.[window] || []
  return rows.slice(0, limit).flatMap((row) => {
    const dot = Number(row?.[0])
    const cites = Number(row?.[1])
    if (!Number.isSafeInteger(dot) || dot <= 0 || !Number.isFinite(cites)) return []
    return [{
      dot,
      cites,
      oos: Number(row?.[2] || 0),
      lastYmd: Number(row?.[3] || 0),
      name: String(book.names[String(dot)] || '')
    }]
  })
}

export function compiledViolationWindows(book: ViolationCodeBook): ViolationCodeWindow[] | null {
  if (!book.compiled) return null
  return book.items.map(item => ({
    violCode: item.violCode,
    basic: item.basicDesc || 'No BASIC on the row',
    group: item.groupDesc || 'Not grouped',
    section: item.sectionDesc,
    cites: item.cites,
    carriers: item.carriers,
    oos: item.oos ?? 0,
    week: item.week ?? 0,
    month: item.month ?? 0,
    year: item.year ?? 0,
    lastYmd: item.lastYmd,
    severity: item.severity,
    severityMin: item.severityMin,
    sectionTexts: item.sectionTexts,
    severityWeights: item.severityWeights,
    latest: book.latest,
    weekFrom: book.weekFrom,
    monthFrom: book.monthFrom,
    yearFrom: book.yearFrom
  }))
}

export async function fetchCarriersForViolation(code: string, limit = 12): Promise<Array<{ dot: number; cites: number; name?: string }>> {
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit)))
  const hits = await fetchViolationCompanies(code, 0, safeLimit)
  if (!hits) throw new Error('The citation file could not be read.')
  return hits.map(hit => ({ dot: hit.dot, cites: hit.cites, name: hit.name }))
}

export interface ViolationWindowCut {
  latest: number
  weekFrom: number
  monthFrom: number
  yearFrom: number
}

export interface ViolationCodeWindow extends ViolationWindowCut {
  violCode: string
  basic: string
  group: string
  section: string
  cites: number
  carriers: number
  oos: number
  week: number
  month: number
  year: number
  lastYmd: number
  /** Highest severity weight written on this code. Null when the file has none. */
  severity: number | null
  severityMin: number | null
  sectionTexts: ViolationLabelCount[]
  severityWeights: ViolationSeverityCount[]
}

export interface ViolationCompanyHit {
  dot: number
  name: string
  cites: number
  oos: number
  lastYmd: number
}

let windowScan: ViolationCodeWindow[] | null = null
let windowTask: Promise<ViolationCodeWindow[] | null> | null = null
let violationQueue: Promise<void> = Promise.resolve()

function queued<T>(job: () => Promise<T>): Promise<T> {
  const run = violationQueue.then(job, job)
  violationQueue = run.then(() => undefined, () => undefined)
  return run
}

/** One pass over the citation file. Dates are inspection dates through the newest ymd in that file. */
export function scanViolationWindows(): Promise<ViolationCodeWindow[] | null> {
  if (windowScan) return Promise.resolve(windowScan)
  if (windowTask) return windowTask
  windowTask = queued(async () => {
    try {
      const located = await violationSource()
      if (!located) return null
      const { conn, source } = located
      const res = await conn.query(`
        WITH bounds AS (
          SELECT
            max(ymd)::INTEGER AS latest,
            cast(strftime(try_strptime(cast(max(ymd) AS VARCHAR), '%Y%m%d') - INTERVAL 7 DAY, '%Y%m%d') AS INTEGER) AS week_from,
            cast(strftime(try_strptime(cast(max(ymd) AS VARCHAR), '%Y%m%d') - INTERVAL 30 DAY, '%Y%m%d') AS INTEGER) AS month_from,
            cast(strftime(try_strptime(cast(max(ymd) AS VARCHAR), '%Y%m%d') - INTERVAL 365 DAY, '%Y%m%d') AS INTEGER) AS year_from
          FROM '${source}'
          WHERE ymd BETWEEN 19900101 AND 21001231
        )
        SELECT
          v.viol_code,
          any_value(v.basic_desc) AS basic,
          any_value(v.group_desc) AS grp,
          any_value(v.section_desc) AS section,
          count(*)::INTEGER AS cites,
          count(DISTINCT v.dot)::INTEGER AS carriers,
          sum(CASE WHEN v.oos THEN 1 ELSE 0 END)::INTEGER AS oos_n,
          sum(CASE WHEN v.ymd >= b.week_from THEN 1 ELSE 0 END)::INTEGER AS week_n,
          sum(CASE WHEN v.ymd >= b.month_from THEN 1 ELSE 0 END)::INTEGER AS month_n,
          sum(CASE WHEN v.ymd >= b.year_from THEN 1 ELSE 0 END)::INTEGER AS year_n,
          max(v.ymd)::INTEGER AS last_ymd,
          min(v.severity_weight) AS severity_min,
          max(v.severity_weight) AS severity,
          any_value(b.latest) AS latest,
          any_value(b.week_from) AS week_from,
          any_value(b.month_from) AS month_from,
          any_value(b.year_from) AS year_from
        FROM '${source}' v, bounds b
        WHERE v.viol_code IS NOT NULL AND v.viol_code <> ''
        GROUP BY v.viol_code
      `)
      const rows: ViolationCodeWindow[] = []
      for (const row of res.toArray() as Array<Record<string, unknown>>) {
        const violCode = violationCode(String(row.viol_code || ''))
        const latest = Number(row.latest || 0)
        if (!violCode || latest < 19900101) continue
        const rawSeverity = row.severity
        const severity = rawSeverity == null || rawSeverity === '' ? null : Number(rawSeverity)
        const rawSeverityMin = row.severity_min
        const severityMin = rawSeverityMin == null || rawSeverityMin === '' ? null : Number(rawSeverityMin)
        rows.push({
          violCode,
          basic: cleanBasicLabel(String(row.basic || '')),
          group: String(row.grp || '').trim() || 'Not grouped',
          section: String(row.section || '').trim(),
          cites: Number(row.cites || 0),
          carriers: Number(row.carriers || 0),
          oos: Number(row.oos_n || 0),
          week: Number(row.week_n || 0),
          month: Number(row.month_n || 0),
          year: Number(row.year_n || 0),
          lastYmd: Number(row.last_ymd || 0),
          severity: severity != null && Number.isFinite(severity) ? severity : null,
          severityMin: severityMin != null && Number.isFinite(severityMin) ? severityMin : null,
          sectionTexts: [],
          severityWeights: [],
          latest,
          weekFrom: Number(row.week_from || 0),
          monthFrom: Number(row.month_from || 0),
          yearFrom: Number(row.year_from || 0)
        })
      }
      windowScan = rows
      return rows
    } catch (err) {
      console.warn('violation window scan failed:', err)
      return null
    } finally {
      windowTask = null
    }
  })
  return windowTask
}

/** Up to 100 USDOTs with the most citation rows for one code. fromYmd 0 is the whole file. */
export function fetchViolationCompanies(code: string, fromYmd = 0, limit = 100): Promise<ViolationCompanyHit[] | null> {
  const key = smsCatalogCode(code)
  const from = Math.floor(Number(fromYmd))
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
  if (!key || !Number.isSafeInteger(from) || from < 0) return Promise.resolve([])
  return queued(async () => {
    const tops = await loadViolationTops()
    const window = topsWindow(from, codeBook)
    if (tops && window) return hitsFromTops(tops, key, window, safeLimit)
    try {
      const located = await violationSource()
      if (!located) return null
      const { conn, source } = located
      const dateSql = from > 0 ? `AND ymd >= ${from}` : ''
      const res = await conn.query(`
        SELECT dot, count(*)::INTEGER AS cites,
          sum(CASE WHEN oos THEN 1 ELSE 0 END)::INTEGER AS oos_n,
          max(ymd)::INTEGER AS last_ymd
        FROM '${source}'
        WHERE viol_code = '${key}' ${dateSql}
        GROUP BY dot
        ORDER BY cites DESC, dot
        LIMIT ${safeLimit}
      `)
      const hits: ViolationCompanyHit[] = res.toArray().flatMap((row: { dot?: number; cites?: number; oos_n?: number; last_ymd?: number }) => {
        const dot = Number(row.dot)
        const cites = Number(row.cites)
        if (!Number.isSafeInteger(dot) || dot <= 0 || !Number.isFinite(cites)) return []
        return [{ dot, cites, oos: Number(row.oos_n || 0), lastYmd: Number(row.last_ymd || 0), name: '' }]
      })
      const names = await lookupCarrierNames(hits.map(hit => hit.dot))
      return hits.map(hit => ({ ...hit, name: names.get(hit.dot) || '' }))
    } catch (err) {
      console.warn(`violation companies for ${key} failed:`, err)
      return null
    }
  })
}
