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
