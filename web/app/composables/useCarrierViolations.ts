/**
 * TransparentDOT — Carrier Roadside Violations Intelligence (MCMIS 8mt8-2mdr)
 * Fetches real FMCSR violation descriptions (Brakes, HOS/ELD, Tires, Medical) for any DOT.
 */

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

const VIOLATIONS_PAGE_SIZE = 1000
const VIOLATIONS_MAX_ROWS = 5000

export async function fetchCarrierViolations(dotNumber: number): Promise<CarrierViolationRecord[]> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return []

  try {
    const records: CarrierViolationRecord[] = []
    for (let offset = 0; offset < VIOLATIONS_MAX_ROWS; offset += VIOLATIONS_PAGE_SIZE) {
      const url = `https://data.transportation.gov/resource/8mt8-2mdr.json?dot_number=${dot}&$limit=${VIOLATIONS_PAGE_SIZE}&$offset=${offset}`
      const res = await fetch(url, { headers: { Accept: 'application/json' } })
      if (!res.ok) {
        console.warn(`8mt8-2mdr SODA HTTP ${res.status} for DOT ${dot}`)
        break
      }
      const data = await res.json()
      if (!Array.isArray(data) || !data.length) break

      for (const r of data) {
        records.push({
          uniqueId: String(r.unique_id || ''),
          inspDate: String(r.insp_date || ''),
          violCode: String(r.viol_code || ''),
          basicDesc: String(r.basic_desc || ''),
          groupDesc: String(r.group_desc || ''),
          sectionDesc: String(r.section_desc || ''),
          oos: String(r.oos_indicator || '').toLowerCase() === 'true',
          severityWeight: Number(r.severity_weight || 0)
        })
      }

      if (data.length < VIOLATIONS_PAGE_SIZE) break
    }

    return records
  } catch (err) {
    console.warn(`Could not fetch violations for DOT ${dot}:`, err)
    return []
  }
}

const SMS_VIOLATIONS = 'https://data.transportation.gov/resource/8mt8-2mdr.json'
const SMS_VIEW = 'https://data.transportation.gov/api/views/8mt8-2mdr.json'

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
  /** Publisher rowsUpdatedAt on 8mt8-2mdr, ISO date, or empty when the view metadata did not parse. */
  updated: string
}

const prevalenceCache = new Map<string, ViolationPrevalence>()
let fileCensus: ViolationFileCensus | null = null
let fileCensusTask: Promise<ViolationFileCensus | null> | null = null
let commonCodes: ViolationCodeStat[] | null = null
let commonTask: Promise<ViolationCodeStat[] | null> | null = null

function violationCode(value: string): string {
  const code = value.trim().toUpperCase()
  return /^[A-Z0-9]{2,20}$/.test(code) ? code : ''
}

function soda(params: Record<string, string>): string {
  return `${SMS_VIOLATIONS}?${new URLSearchParams(params)}`
}

export function cachedViolationPrevalence(code: string): ViolationPrevalence | null {
  const key = violationCode(code)
  return key ? prevalenceCache.get(key) ?? null : null
}

export interface CitedSection {
  section: string
  cites: number
}

/** The section text with the most citation rows for this USDOT on 8mt8-2mdr.
 *  Null means the request failed. An empty section means the file returned no section text. */
export async function fetchTopCitedSection(dotNumber: number): Promise<CitedSection | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  try {
    const params = new URLSearchParams({
      $select: 'section_desc,count(*) as n',
      $where: `dot_number='${dot}' AND section_desc IS NOT NULL`,
      $group: 'section_desc',
      $order: 'n DESC',
      $limit: '1',
    })
    const res = await fetch(`${SMS_VIOLATIONS}?${params}`, { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = await res.json()
    const row = Array.isArray(data) ? data[0] as { section_desc?: string; n?: string } | undefined : undefined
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
  if (fileCensus) return fileCensus
  if (fileCensusTask) return fileCensusTask
  fileCensusTask = (async () => {
    try {
      const [countRes, viewRes] = await Promise.all([
        fetch(soda({ '$select': 'count(*) as rows,count(distinct dot_number) as carriers,count(distinct viol_code) as codes', '$limit': '1' }), { headers: { Accept: 'application/json' } }),
        fetch(SMS_VIEW, { headers: { Accept: 'application/json' } })
      ])
      if (!countRes.ok) return null
      const count = await countRes.json()
      const row = Array.isArray(count) ? count[0] : null
      const rows = Number(row?.rows)
      const carriers = Number(row?.carriers)
      const codes = Number(row?.codes)
      if (!Number.isFinite(rows) || !Number.isFinite(carriers) || !Number.isFinite(codes)) return null
      let updated = ''
      if (viewRes.ok) {
        const view = await viewRes.json()
        const stamp = Number(view?.rowsUpdatedAt)
        if (Number.isFinite(stamp) && stamp > 0) updated = new Date(stamp * 1000).toISOString().slice(0, 10)
      }
      fileCensus = { rows, carriers, codes, updated }
      return fileCensus
    } catch (err) {
      console.warn('8mt8-2mdr file census failed:', err)
      return null
    } finally {
      fileCensusTask = null
    }
  })()
  return fileCensusTask
}

export async function fetchViolationPrevalence(codes: string[]): Promise<Map<string, ViolationPrevalence>> {
  const wanted = [...new Set(codes.map(violationCode).filter(Boolean))].filter(code => !prevalenceCache.has(code)).slice(0, 40)
  if (!wanted.length) return prevalenceCache
  const list = wanted.map(code => `'${code}'`).join(',')
  try {
    const res = await fetch(soda({
      '$select': 'viol_code,count(*) as cites,count(distinct dot_number) as carriers',
      '$where': `viol_code in(${list})`,
      '$group': 'viol_code'
    }), { headers: { Accept: 'application/json' } })
    if (!res.ok) return prevalenceCache
    const data = await res.json()
    if (!Array.isArray(data)) return prevalenceCache
    const seen = new Set<string>()
    for (const row of data) {
      const code = violationCode(String(row.viol_code || ''))
      const cites = Number(row.cites)
      const carriers = Number(row.carriers)
      if (!code || !Number.isFinite(cites) || !Number.isFinite(carriers)) continue
      prevalenceCache.set(code, { cites, carriers })
      seen.add(code)
    }
    for (const code of wanted) {
      if (!seen.has(code)) prevalenceCache.set(code, { cites: 0, carriers: 0 })
    }
  } catch (err) {
    console.warn('8mt8-2mdr prevalence failed:', err)
  }
  return prevalenceCache
}

export async function fetchCommonViolations(limit = 8): Promise<ViolationCodeStat[] | null> {
  if (commonCodes) return commonCodes
  if (commonTask) return commonTask
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)))
  commonTask = (async () => {
    try {
      const res = await fetch(soda({
        '$select': 'viol_code,basic_desc,count(*) as cites,count(distinct dot_number) as carriers',
        '$group': 'viol_code,basic_desc',
        '$order': 'cites DESC',
        '$limit': String(safeLimit)
      }), { headers: { Accept: 'application/json' } })
      if (!res.ok) return null
      const data = await res.json()
      if (!Array.isArray(data)) return null
      const rows: ViolationCodeStat[] = []
      for (const row of data) {
        const violCode = violationCode(String(row.viol_code || ''))
        const cites = Number(row.cites)
        const carriers = Number(row.carriers)
        if (!violCode || !Number.isFinite(cites) || !Number.isFinite(carriers)) continue
        prevalenceCache.set(violCode, { cites, carriers })
        rows.push({ violCode, basicDesc: String(row.basic_desc || ''), cites, carriers })
      }
      commonCodes = rows
      return rows
    } catch (err) {
      console.warn('8mt8-2mdr common codes failed:', err)
      return null
    } finally {
      commonTask = null
    }
  })()
  return commonTask
}

export async function fetchCarriersForViolation(code: string, limit = 12): Promise<Array<{ dot: number; cites: number }>> {
  const key = violationCode(code)
  if (!key) return []
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit)))
  try {
    const res = await fetch(soda({
      '$select': 'dot_number,count(*) as cites',
      '$where': `viol_code='${key}'`,
      '$group': 'dot_number',
      '$order': 'cites DESC',
      '$limit': String(safeLimit)
    }), { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = await res.json()
    if (!Array.isArray(data)) return []
    return data.flatMap(row => {
      const dot = Number(row.dot_number)
      const cites = Number(row.cites)
      if (!Number.isSafeInteger(dot) || dot <= 0 || !Number.isFinite(cites)) return []
      return [{ dot, cites }]
    })
  } catch (err) {
    console.warn(`8mt8-2mdr carriers for ${key} failed:`, err)
    return []
  }
}
