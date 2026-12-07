/**
 * TransparentDOT — Carrier Fleet DNA & Tractor VIN Intelligence (rbkj-cgst)
 * Fetches and decodes real roadside equipment records by DOT number or 17-character VIN.
 */

export interface FleetMakeBreakdown {
  make: string
  count: number
  percent: number
  color: string
}

export interface FleetModelBreakdown {
  make: string
  model: string
  /** Four characters of the VIN, positions 4–7, when the label came from that code. */
  series: string
  count: number
  percent: number
}

export interface FleetVintageBreakdown {
  year: number
  count: number
  percent: number
}

export interface RoadsideTractorRecord {
  vin: string
  make: string
  /** Federal `unit_make` text, unchanged. It is a 10-character field and can differ across stops of one VIN. */
  recordedMake: string
  model: string
  year: number | null
  yearCode: string
  license: string
  licenseState: string
  reportState: string
  reportNumber: string
  inspDate: string
  trailerMake?: string
  trailerVin?: string
  vehicleOos: number
  driverOos: number
  violations: number
  violationCategories: ViolationCategory[]
}

export interface ViolationCategory {
  key: string
  label: string
  count: number
}

export interface FleetUnitCard {
  slot: 'power' | 'second'
  vin: string
  make: string
  recordedMake: string
  model: string
  year: number | null
  sightings: number
  latest: string
  states: string[]
}

export interface CarrierFleetDNA {
  dot: number
  totalUnitsInspected: number
  distinctVins: number
  makes: FleetMakeBreakdown[]
  models: FleetModelBreakdown[]
  vintage: FleetVintageBreakdown[]
  records: RoadsideTractorRecord[]
  /** Power-unit VINs in this fetch, one card per VIN. Counts are stops, not owned trucks. */
  units: FleetUnitCard[]
  /** vin2 on the same stop. A sighting under this USDOT, not a trailer the carrier owns. */
  seconds: FleetUnitCard[]
}

const NORM_MAP: Record<string, string> = {
  FRHT: 'Freightliner', FREIGHTLIN: 'Freightliner', FREIG: 'Freightliner', FRTL: 'Freightliner', FRTV: 'Freightliner',
  KW: 'Kenworth', KENWORTH: 'Kenworth', 'KENWORTH M': 'Kenworth',
  PTRB: 'Peterbilt', PETERBILT: 'Peterbilt', PETER: 'Peterbilt',
  VOLVO: 'Volvo', VOLV: 'Volvo', VOLK: 'Volvo',
  INTERNATIO: 'International', INTL: 'International', ITNL: 'International', INTE: 'International', NAVISTAR: 'International',
  MACK: 'Mack', MCK: 'Mack',
  'WESTERN ST': 'Western Star', WSTR: 'Western Star', WST: 'Western Star', WEST: 'Western Star',
  FORD: 'Ford', DODGE: 'Dodge / Ram', RAM: 'Dodge / Ram', DODG: 'Dodge / Ram'
}

const YEAR_MAP: Record<string, number> = {
  S: 2025, R: 2024, P: 2023, N: 2022, M: 2021, L: 2020,
  K: 2019, J: 2018, H: 2017, G: 2016, F: 2015, E: 2014,
  D: 2013, C: 2012, B: 2011, A: 2010, '9': 2009, '8': 2008,
  '7': 2007, '6': 2006, '5': 2005, '4': 2004, '3': 2003, '2': 2002,
  '1': 2001, Y: 2000, X: 1999, V: 1997
}

// World Manufacturer Identifier, VIN positions 1–3. Used when the 10-character
// unit_make text is not one of the known abbreviations. The same VIN was
// recorded as INTERNATIO on some stops and CUSTOM SCO on another.
const WMI_MAKE: Record<string, string> = {
  '1FU': 'Freightliner', '1FV': 'Freightliner', '3AK': 'Freightliner', '3AL': 'Freightliner',
  '1XK': 'Kenworth', '1NK': 'Kenworth', '3WK': 'Kenworth',
  '1XP': 'Peterbilt', '1NP': 'Peterbilt', '2XP': 'Peterbilt',
  '4V1': 'Volvo', '4V2': 'Volvo', '4V4': 'Volvo', '4V5': 'Volvo', '4VG': 'Volvo', '4VH': 'Volvo',
  '1HS': 'International', '1HT': 'International', '2HS': 'International', '3HS': 'International', '3HT': 'International',
  '1M1': 'Mack', '1M2': 'Mack',
  '5KJ': 'Western Star', '5KK': 'Western Star'
}

const VDS_BY_LABEL: Record<string, string> = {}

function seriesCode(model: string): string {
  if (model.startsWith('Series ')) {
    const code = model.slice('Series '.length).trim().toUpperCase()
    return /^[A-Z0-9]{4}$/.test(code) ? code : ''
  }
  return VDS_BY_LABEL[model] || ''
}

const VDS_MAP: Record<string, string> = {
  JHHD: 'Cascadia 126 DD15',
  JGLD: 'Cascadia 125 Evolution',
  JHLD: 'Cascadia Daycab',
  JA6C: 'Columbia / Century',
  NC9E: 'VNL 760/860 D13',
  WC9E: 'VNL 300 Daycab',
  NC9T: 'VNL Gen 1',
  YD49: 'T680 Aero',
  YDP9: 'T680 NextGen',
  YAD9: 'W900 Long Hood',
  BD49: 'Model 579 UltraLoft',
  BDP9: 'Model 579 NextGen',
  '5DB9': 'Model 579 Daycab',
  XD49: 'Model 389 Extended Hood',
  DZAP: 'LT625 Sleeper',
  DJAP: 'ProStar / RH',
  AN4G: 'Anthem 70" Sleeper',
  AN07: 'Anthem Regional'
}

for (const [code, label] of Object.entries(VDS_MAP)) VDS_BY_LABEL[label] = code

export function getBrandColor(make: string): string {
  switch (make) {
    case 'Freightliner': return '#0284c7'
    case 'Kenworth': return '#dc2626'
    case 'Peterbilt': return '#7c3aed'
    case 'Volvo': return '#0d9488'
    case 'International': return '#ea580c'
    case 'Mack': return '#b45309'
    case 'Western Star': return '#475569'
    default: return '#64748b'
  }
}

// Federal BASIC violation categories per inspected unit (rbkj-cgst).
const VIOLATION_CATEGORY_FIELDS: { key: string; field: string; label: string }[] = [
  { key: 'unsafe', field: 'unsafe_viol', label: 'Unsafe Driving' },
  { key: 'fatigued', field: 'fatigued_viol', label: 'Hours-of-Service' },
  { key: 'fitness', field: 'dr_fitness_viol', label: 'Driver Fitness' },
  { key: 'alcohol', field: 'subt_alcohol_viol', label: 'Drugs / Alcohol' },
  { key: 'maintenance', field: 'vh_maint_viol', label: 'Vehicle Maintenance' },
  { key: 'hazmat', field: 'hm_viol', label: 'Hazmat' }
]

const FLEET_PAGE_SIZE = 200
// Hard ceiling so a runaway carrier cannot loop forever. A carrier with more than
// this many roadside unit records is truncated, and the caller is told so.
const FLEET_MAX_ROWS = 5000

const RBKJ_MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
}
const RBKJ_MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

// rbkj-cgst insp_date is DD-MON-YY text; Socrata orders such text
// lexicographically ("31-OCT-25" sorts above "31-OCT-26"), so parse to YYYYMMDD
// and order client-side instead.
function parseInspDateKey(raw: string | undefined): string {
  const m = /^(\d{2})-([A-Z]{3})-(\d{2})$/.exec((raw || '').trim().toUpperCase())
  const month = m ? RBKJ_MONTHS[m[2]!] : undefined
  if (!m || !month) return ''
  return `20${m[3]}${month}${m[1]}`
}

// rbkj-cgst returns rows in no guaranteed order, so one capped request silently
// drops records. Page until a short page signals the end of the carrier's rows.
// Scope the fetch to the 24-month window by year suffix so the aggregates match
// the card's "24-month window" claim and the docket's newest rows fall inside
// the fetched join window; sort newest-first so FLEET_MAX_ROWS truncation drops
// the oldest rows, not arbitrary ones.
async function fetchAllFleetRows(dot: number): Promise<any[]> {
  const yy = new Date().getFullYear() % 100
  const suffixes = [yy, (yy + 99) % 100, (yy + 98) % 100].map(n => String(n).padStart(2, '0'))
  const where = encodeURIComponent(`dot_number = '${dot}' AND (${suffixes.map(s => `insp_date like '%-${s}'`).join(' or ')})`)
  const rows: any[] = []
  for (let offset = 0; offset < FLEET_MAX_ROWS; offset += FLEET_PAGE_SIZE) {
    // :id DESC = newest rows first; offset paging without an order walks an
    // arbitrary server-side slice (observed: a 5,000-row fetch missed the
    // docket's newest dates entirely). :id must be URL-encoded (%3Aid).
    const url = `https://data.transportation.gov/resource/rbkj-cgst.json?$limit=${FLEET_PAGE_SIZE}&$offset=${offset}&$where=${where}&$order=%3Aid%20DESC`
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`rbkj-cgst HTTP ${res.status}`)
    const page = await res.json()
    if (!Array.isArray(page)) throw new Error('rbkj-cgst returned a non-array payload')
    if (page.some(row => Number(row.dot_number) !== dot)) {
      throw new Error(`rbkj-cgst returned records outside USDOT ${dot}`)
    }
    rows.push(...page)
    if (page.length < FLEET_PAGE_SIZE) break
  }
  rows.sort((a, b) => parseInspDateKey(b.insp_date).localeCompare(parseInspDateKey(a.insp_date)))
  return rows
}

// One rbkj-cgst row → RoadsideTractorRecord (shared by the fleet-DNA builder
// and the docket's date-targeted tractor fetch).
function decodeVin(vin: string, recorded: string): { make: string; model: string; year: number | null; yearCode: string } {
  const raw = recorded.trim().toUpperCase()
  const fromWmi = vin.length === 17 ? WMI_MAKE[vin.slice(0, 3)] : undefined
  const make = fromWmi || NORM_MAP[raw] || (raw ? (raw.charAt(0) + raw.slice(1).toLowerCase()) : 'Other')
  let model = ''
  let year: number | null = null
  let yearCode = ''
  if (vin.length === 17) {
    const vds = vin.substring(3, 7)
    yearCode = vin.substring(9, 10)
    year = YEAR_MAP[yearCode] || null
    model = VDS_MAP[vds] || `Series ${vds}`
  }
  return { make, model, year, yearCode }
}

function mapFleetRow(r: any): RoadsideTractorRecord {
  const rawMake = String(r.unit_make || '').trim().toUpperCase()
  const vin = String(r.vin || '').trim().toUpperCase()
  const decoded = decodeVin(vin, rawMake)
  const make = decoded.make
  const model = decoded.model || 'Chassis'
  const year = decoded.year
  const yearCode = decoded.yearCode
  return {
    vin: vin || '—',
    make,
    recordedMake: rawMake,
    model,
    year,
    yearCode,
    license: r.unit_license || '',
    licenseState: r.unit_license_state || '',
    reportState: r.report_state || '',
    reportNumber: r.report_number || '',
    inspDate: r.insp_date || '',
    trailerMake: r.unit_make2 || '',
    trailerVin: r.vin2 || '',
    vehicleOos: Number(r.vehicle_oos_total || 0),
    driverOos: Number(r.driver_oos_total || 0),
    violations: Number(r.basic_viol || 0),
    violationCategories: VIOLATION_CATEGORY_FIELDS
      .map(f => ({ key: f.key, label: f.label, count: Number(r[f.field] || 0) }))
      .filter(c => c.count > 0)
  }
}

function groupFleetUnits(records: RoadsideTractorRecord[], slot: 'power' | 'second'): FleetUnitCard[] {
  const grouped = new Map<string, FleetUnitCard>()
  for (const row of records) {
    const rawVin = (slot === 'power' ? row.vin : row.trailerVin || '').trim().toUpperCase()
    if (slot === 'second' && rawVin.length !== 17) continue
    const key = rawVin.length === 17 ? rawVin : `${row.recordedMake}|${row.license}|${row.licenseState}`
    if (!key || key === '—') continue
    const recorded = slot === 'power' ? row.recordedMake : (row.trailerMake || '')
    const decoded = rawVin.length === 17 ? decodeVin(rawVin, recorded) : { make: recorded || 'Other', model: '', year: null as number | null, yearCode: '' }
    let card = grouped.get(key)
    if (!card) {
      card = {
        slot,
        vin: rawVin.length === 17 ? rawVin : '—',
        make: slot === 'power' ? row.make : decoded.make,
        recordedMake: recorded,
        model: slot === 'power' ? row.model : decoded.model,
        year: slot === 'power' ? row.year : decoded.year,
        sightings: 0,
        latest: '',
        states: []
      }
      grouped.set(key, card)
    }
    card.sightings += 1
    if (parseInspDateKey(row.inspDate) > parseInspDateKey(card.latest)) card.latest = row.inspDate
    const state = row.reportState.trim().toUpperCase()
    if (state && !card.states.includes(state)) card.states.push(state)
  }
  return [...grouped.values()].sort((a, b) => b.sightings - a.sightings || a.vin.localeCompare(b.vin))
}

// YYYYMMDD (docket key) → DD-MON-YY (rbkj-cgst insp_date).
export function ymdToFederal(ymd: string): string {
  const s = String(ymd)
  if (!/^\d{8}$/.test(s)) return ''
  const mon = RBKJ_MONTH_ABBR[Number(s.slice(4, 6)) - 1]
  return mon ? `${s.slice(6, 8)}-${mon}-${s.slice(2, 4)}` : ''
}

const SOCRATA = 'https://data.transportation.gov/resource'
const DOCKET_PAGE = 200
const DOCKET_MAX = 2000

async function socrataPages(resource: string, where: string, select: string, dot: number): Promise<any[]> {
  const rows: any[] = []
  for (let offset = 0; offset < DOCKET_MAX; offset += DOCKET_PAGE) {
    const params = new URLSearchParams({
      '$where': where,
      '$select': select,
      '$limit': String(DOCKET_PAGE),
      '$offset': String(offset),
      '$order': ':id DESC'
    })
    const res = await fetch(`${SOCRATA}/${resource}.json?${params}`, { headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`${resource} HTTP ${res.status}`)
    const page = await res.json()
    if (!Array.isArray(page)) throw new Error(`${resource} returned a non-array payload`)
    if (page.some(row => Number(row.dot_number) !== dot)) {
      throw new Error(`${resource} returned records outside USDOT ${dot}`)
    }
    rows.push(...page)
    if (page.length < DOCKET_PAGE) break
  }
  return rows
}

// The docket joins tractors to specific inspection dates. No row sampling can
// guarantee coverage (observed 2026-11-25: a newest-5,000 slice of ~11k
// in-window rows missed the docket's top dates entirely), so fetch exactly the
// dates the docket holds and page until the date set is exhausted.
export async function fetchTractorsForDates(dotNumber: number, ymdDates: string[]): Promise<RoadsideTractorRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  const dates = [...new Set(ymdDates.map(d => String(d)))].map(ymdToFederal).filter(Boolean)
  if (!cleanDot || !dates.length) return []
  const where = `dot_number = '${cleanDot}' AND insp_date in(${dates.map(d => `'${d}'`).join(',')})`
  try {
    const rows = await socrataPages('rbkj-cgst', where, 'dot_number,unit_make,vin,unit_license,unit_license_state,report_state,report_number,insp_date,unit_make2,vin2,vehicle_oos_total,driver_oos_total,basic_viol,unsafe_viol,fatigued_viol,dr_fitness_viol,subt_alcohol_viol,vh_maint_viol,hm_viol', cleanDot)
    return rows.map(mapFleetRow)
  } catch (err) {
    console.warn(`Could not fetch docket tractors for DOT ${cleanDot}:`, err)
    return []
  }
}

export interface DocketInspectionReport {
  report: string
  st: string
  date: number
  loc: string
  lvl: number | null
  gcvw: number | null
  viol: number | null
  shipper: string | null
}

// Live fx4q-ay7w rows for the docket dates. The history artifact currently has
// no report number, so two stops that share a date, state, place, level, and
// weight cannot be told apart from the Parquet alone.
export async function fetchInspectionReports(dotNumber: number, ymdDates: string[]): Promise<DocketInspectionReport[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  const dates = [...new Set(ymdDates.map(d => String(d)))].filter(d => /^\d{8}$/.test(d))
  if (!cleanDot || !dates.length) return []
  const where = `dot_number = '${cleanDot}' AND insp_date in(${dates.map(d => `'${d}'`).join(',')})`
  try {
    const rows = await socrataPages('fx4q-ay7w', where, 'dot_number,report_number,report_state,insp_date,location_desc,insp_level_id,gross_comb_veh_wt,viol_total,shipper_name', cleanDot)
    return rows.map(r => ({
      report: String(r.report_number || '').trim(),
      st: String(r.report_state || '').trim().toUpperCase(),
      date: Number(r.insp_date),
      loc: String(r.location_desc || '').trim(),
      lvl: r.insp_level_id == null || r.insp_level_id === '' ? null : Number(r.insp_level_id),
      gcvw: r.gross_comb_veh_wt == null || r.gross_comb_veh_wt === '' ? null : Number(r.gross_comb_veh_wt),
      viol: r.viol_total == null || r.viol_total === '' ? null : Number(r.viol_total),
      shipper: r.shipper_name ? String(r.shipper_name).trim().toUpperCase() : null
    })).filter(r => r.report && r.st && Number.isInteger(r.date))
  } catch (err) {
    console.warn(`Could not fetch inspection reports for DOT ${cleanDot}:`, err)
    return []
  }
}

export interface InspectionUnitMatch {
  units: RoadsideTractorRecord[]
  /** True when one report, or one unit on that date and state, is the row. */
  assigned: boolean
  shippers: string[]
}

function sameReport(unit: RoadsideTractorRecord, report: string, state: string): boolean {
  return unit.reportState.trim().toUpperCase() === state
    && unit.reportNumber.trim().toUpperCase() === report.trim().toUpperCase()
}

// Attach roadside units by report number. A date-and-state bucket is used only
// when it contains one unit. Several units are returned unassigned so the row
// does not display a truck from a different stop.
export function matchInspectionUnits(
  insp: { date: number; st: string; loc?: string | null; lvl?: number; gcvw?: number | null; viol?: number; report?: string | null },
  units: RoadsideTractorRecord[],
  reports: DocketInspectionReport[] = []
): InspectionUnitMatch {
  const state = insp.st.trim().toUpperCase()
  const none: InspectionUnitMatch = { units: [], assigned: true, shippers: [] }
  const byReport = (report: string) => units.filter(unit => sameReport(unit, report, state))
  const shippersOf = (rows: DocketInspectionReport[]) => [...new Set(rows.map(r => r.shipper).filter((s): s is string => Boolean(s)))]

  if (insp.report) {
    const exact = byReport(insp.report)
    const named = reports.filter(r => r.report.toUpperCase() === insp.report!.trim().toUpperCase() && r.st === state)
    if (exact.length) return { units: exact, assigned: exact.length === 1, shippers: shippersOf(named) }
  }

  const dayReports = reports.filter(r => r.date === Number(insp.date) && r.st === state)
  const loc = (insp.loc || '').trim().toUpperCase()
  let pool = dayReports
  if (loc) {
    const located = dayReports.filter(r => r.loc.trim().toUpperCase() === loc)
    if (located.length) pool = located
  }
  const narrowed = pool.filter(r =>
    (insp.lvl == null || r.lvl == null || r.lvl === insp.lvl)
    && (insp.gcvw == null || r.gcvw == null || r.gcvw === insp.gcvw)
    && (insp.viol == null || r.viol == null || r.viol === insp.viol)
  )
  const chosen = narrowed.length ? narrowed : pool
  if (chosen.length) {
    const seen = new Set<string>()
    const hits = chosen.flatMap(r => byReport(r.report)).filter(unit => {
      const key = `${unit.reportNumber}|${unit.vin}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (hits.length === 1) return { units: hits, assigned: true, shippers: shippersOf(chosen) }
    if (hits.length > 1) return { units: hits, assigned: false, shippers: shippersOf(chosen) }
  }

  const day = units.filter(unit => parseInspDateKey(unit.inspDate) === String(insp.date) && unit.reportState.trim().toUpperCase() === state)
  if (day.length === 1) return { units: day, assigned: true, shippers: [] }
  if (day.length > 1) return { units: [], assigned: false, shippers: [] }
  return none
}

// Light one-page model sample for instant card display: the newest 150 unit
// records only (one request, no paging). Honest scope — call sites must label
// the result a recent sample, not a full fleet census (use fetchCarrierFleetDNA
// for the windowed aggregates).
export async function fetchTopTractorModels(dotNumber: number, limit = 3): Promise<FleetModelBreakdown[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []
  const url = `https://data.transportation.gov/resource/rbkj-cgst.json?dot_number=${cleanDot}&$limit=150&$select=unit_make,vin&$order=%3Aid%20DESC`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`rbkj-cgst HTTP ${res.status}`)
    const rows = await res.json()
    if (!Array.isArray(rows) || !rows.length) return []
    const counts = new Map<string, { make: string; model: string; count: number }>()
    for (const r of rows) {
      const rec = mapFleetRow(r)
      const key = `${rec.make}::${rec.model}`
      const b = counts.get(key)
      if (b) b.count++
      else counts.set(key, { make: rec.make, model: rec.model, count: 1 })
    }
    return [...counts.values()]
      .map(m => ({ ...m, series: seriesCode(m.model), percent: Math.round((m.count / rows.length) * 100) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
  } catch (err) {
    console.warn(`Could not fetch top tractor models for DOT ${cleanDot}:`, err)
    return []
  }
}

export interface SeriesCarrierHit {
  dot: number
  sightings: number
}

/** Roadside rows in rbkj-cgst whose VIN positions 4–7 match. A repeated stop on one VIN counts again. Not a count of trucks held. */
export async function carriersForVinSeries(series: string): Promise<SeriesCarrierHit[]> {
  const code = series.trim().toUpperCase()
  if (!/^[A-Z0-9]{4}$/.test(code)) return []
  const params = new URLSearchParams({
    '$select': 'dot_number,count(*) as n',
    '$where': `upper(vin) like '___${code}%'`,
    '$group': 'dot_number',
    '$order': 'n DESC',
    '$limit': '100'
  })
  const res = await fetch(`${SOCRATA}/rbkj-cgst.json?${params}`, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`rbkj-cgst HTTP ${res.status}`)
  const rows = await res.json()
  if (!Array.isArray(rows)) throw new Error('rbkj-cgst returned a non-array payload')
  return rows.map((row: { dot_number?: string; n?: string }) => ({
    dot: Number(row.dot_number),
    sightings: Number(row.n)
  })).filter(row => Number.isSafeInteger(row.dot) && row.dot > 0 && Number.isFinite(row.sightings))
}

export async function fetchCarrierFleetDNA(dotNumber: number): Promise<CarrierFleetDNA | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null

  try {
    const data = await fetchAllFleetRows(dot)
    if (!data.length) return null

    const makeCounts: Record<string, number> = {}
    const modelCounts: Record<string, { make: string; model: string; count: number }> = {}
    const yearCounts: Record<string, number> = {}
    const distinctVins = new Set<string>()
    const records: RoadsideTractorRecord[] = []

    for (const r of data) {
      const rec = mapFleetRow(r)
      makeCounts[rec.make] = (makeCounts[rec.make] || 0) + 1
      if (rec.vin.length === 17) distinctVins.add(rec.vin)
      if (rec.year) yearCounts[String(rec.year)] = (yearCounts[String(rec.year)] || 0) + 1
      const modelKey = `${rec.make}::${rec.model}`
      if (!modelCounts[modelKey]) {
        modelCounts[modelKey] = { make: rec.make, model: rec.model, count: 0 }
      }
      modelCounts[modelKey].count++
      records.push(rec)
    }

    const total = data.length
    const makes: FleetMakeBreakdown[] = Object.entries(makeCounts)
      .map(([m, cnt]) => ({
        make: m,
        count: cnt,
        percent: Math.round((cnt / total) * 100),
        color: getBrandColor(m)
      }))
      .sort((a, b) => b.count - a.count)

    const models: FleetModelBreakdown[] = Object.values(modelCounts)
      .map(m => ({
        make: m.make,
        model: m.model,
        series: seriesCode(m.model),
        count: m.count,
        percent: Math.round((m.count / total) * 100)
      }))
      .sort((a, b) => b.count - a.count)

    const vintage: FleetVintageBreakdown[] = Object.entries(yearCounts)
      .map(([yr, cnt]) => ({
        year: Number(yr),
        count: cnt,
        percent: Math.round((cnt / total) * 100)
      }))
      .sort((a, b) => b.year - a.year)

    return {
      dot,
      totalUnitsInspected: total,
      distinctVins: distinctVins.size,
      makes,
      models,
      vintage,
      records,
      units: groupFleetUnits(records, 'power'),
      seconds: groupFleetUnits(records, 'second')
    }
  } catch (err) {
    console.warn(`Could not fetch fleet DNA for DOT ${dot}:`, err)
    return null
  }
}
