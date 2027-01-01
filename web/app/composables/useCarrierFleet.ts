/**
 * Roadside unit rows from roadside_units.parquet. The harvest writes that file
 * from rbkj-cgst. A card reads one USDOT from it.
 */
import { reactive } from 'vue'
import { readCarrierDetail, readCarrierEquipment, type CarrierEquipment } from './useCarrierDetail'
import { availableColumns, getDuckDB } from './useDuckDB'
import { useCarrierRecordStore } from '~/stores/carrierRecord'
import { probeRemoteParquet, remoteParquetAvailable, resolveDataSource } from './useDatasetCache'
import { lookupVinDecode, vinPattern, type VinDecodeHit } from './useVinDecode'
import { getPublishedArtifactGeneration, readDatasetMeta, readPublishedJson } from './usePublishedArtifact'

export interface FleetMakeBreakdown {
  make: string
  /** Roadside sightings for this make in the selected window. One VIN counts at every stop. */
  count: number
  /** Distinct 17-character power-unit VINs seen under this make. Null on a summary written before this field existed, not zero. */
  vins: number | null
  percent: number
  color: string
}

export interface FleetModelBreakdown {
  make: string
  model: string
  /** Four characters of the VIN, positions 4–7, when the label came from that code. */
  series: string
  /** Roadside sightings for this model in the selected window. One VIN counts at every stop. */
  count: number
  /** Distinct 17-character power-unit VINs seen under this model. Null on a summary written before this field existed, not zero. */
  vins: number | null
  percent: number
}

export interface FleetVintageBreakdown {
  year: number
  count: number
  percent: number
}

export interface FleetTypeBreakdown {
  label: string
  /** Nonblank unit-slot sightings carrying this label in the selected window. */
  count: number
  /** Distinct 17-character VINs behind those sightings. Null on a summary written before this field existed, not zero. */
  vins: number | null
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
  /** Federal `unit_type_desc`. Blank stays blank. Absent on a generation without the column. */
  unitType?: string
  trailerType?: string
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
  roadsideTypes?: FleetTypeBreakdown[] | null
  decodedVehicleTypes?: FleetTypeBreakdown[] | null
  decodedBodyClasses?: FleetTypeBreakdown[] | null
  records: RoadsideTractorRecord[]
  /** Power-unit VINs in this fetch, one card per VIN. Counts are stops, not owned trucks. */
  units: FleetUnitCard[]
  /** vin2 on the same stop. A sighting under this USDOT, not a trailer the carrier owns. */
  seconds: FleetUnitCard[]
}

/** Summary-only results have not loaded any roadside drilldown rows. */
export type CarrierFleetSummary = Omit<CarrierFleetDNA, 'records' | 'units' | 'seconds'> & {
  records: null
  units: null
  seconds: null
  roadsideTypes: FleetTypeBreakdown[] | null
  decodedVehicleTypes: FleetTypeBreakdown[] | null
  decodedBodyClasses: FleetTypeBreakdown[] | null
}

export type CarrierFleetSummaryResult =
  | { kind: 'summary'; data: CarrierFleetSummary }
  | { kind: 'empty' }
  /** `server` means the shared query server gave no verified answer for the selected
   *  publication, so the summary was not read from a national file on its own. It is
   *  not the same as this generation lacking a summary file. */
  | { kind: 'unavailable'; reason: 'missing' | 'server' | 'stale' | 'capped' | 'unverified' }

interface PublishedManifestEntry {
  sha256?: unknown
  bytes?: unknown
}

interface PublishedManifest {
  files?: Record<string, PublishedManifestEntry>
}

interface FleetSummaryReceipt {
  roadsideSha256: string
  roadsideBytes: number
  decodeSha256: string
  decodeBytes: number
}

const FLEET_RECEIPT_COLUMNS = ['roadside_sha256', 'roadside_bytes', 'decode_sha256', 'decode_bytes'] as const

function hashText(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^[a-f0-9]{64}$/.test(text) ? text : null
}

function positiveBytes(value: unknown): number | null {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

function fleetRowReceipt(row: Record<string, unknown>): FleetSummaryReceipt | null {
  const roadsideSha256 = hashText(row.roadside_sha256)
  const roadsideBytes = positiveBytes(row.roadside_bytes)
  const decodeSha256 = hashText(row.decode_sha256)
  const decodeBytes = positiveBytes(row.decode_bytes)
  if (!roadsideSha256 || !roadsideBytes || !decodeSha256 || !decodeBytes) return null
  return { roadsideSha256, roadsideBytes, decodeSha256, decodeBytes }
}

function receiptMatchesManifest(receipt: FleetSummaryReceipt, manifest: PublishedManifest): boolean {
  const files = manifest.files
  if (!files || typeof files !== 'object' || Array.isArray(files)) return false
  const roadside = files['roadside_units.parquet']
  const decode = files['vin_decode.parquet']
  return Boolean(
    roadside && decode
    && hashText(roadside.sha256) === receipt.roadsideSha256
    && positiveBytes(roadside.bytes) === receipt.roadsideBytes
    && hashText(decode.sha256) === receipt.decodeSha256
    && positiveBytes(decode.bytes) === receipt.decodeBytes
  )
}

async function readFleetPublicationManifest(): Promise<PublishedManifest | null> {
  const result = await readPublishedJson<PublishedManifest>('publication-manifest.json', {
    cacheMode: 'immutable',
    generation: getPublishedArtifactGeneration()
  })
  if (result.status === 'absent') return null
  if (result.status === 'error') throw new Error(result.message)
  return result.data
}

/* ------------------------------------------------------------------ */
/* Cold-lookup probes: one number per tab, so a summary-only record and a
 * summary-unavailable record can be told apart without guessing. */
/* ------------------------------------------------------------------ */
export interface FleetLookupProbe {
  /** Wall clock of the last summary lookup in this tab, milliseconds. */
  summaryMs: number | null
  /** Wall clock of the last full roadside DNA load in this tab, milliseconds. */
  dnaMs: number | null
  /** Summary-unavailable events in this tab, by reason (missing/stale/capped/unverified). */
  unavailable: Record<string, number>
  /** Full roadside loads in this tab (an explicit drilldown, never an automatic one). */
  fullLoads: number
  /** Full roadside loads that followed an unavailable summary. */
  fullLoadsAfterUnavailable: number
}

const fleetProbeState = reactive<FleetLookupProbe>({ summaryMs: null, dnaMs: null, unavailable: {}, fullLoads: 0, fullLoadsAfterUnavailable: 0 })

/* The counters are read from a browser session, so a tab can show which lookup
 * path a record actually took. The object holds lookup timings and counts only —
 * no record fields. */
if (typeof window !== 'undefined') {
  ;(window as unknown as { __fleetLookupProbe?: FleetLookupProbe }).__fleetLookupProbe = fleetProbeState
}

export function useFleetLookupProbe(): FleetLookupProbe { return fleetProbeState }

function noteFleetUnavailable(reason: string) {
  fleetProbeState.unavailable[reason] = (fleetProbeState.unavailable[reason] || 0) + 1
}

function clockMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
}

/** Called by an explicit drilldown before it loads the full roadside unit set. */
export function noteFleetFullLoad() {
  fleetProbeState.fullLoads += 1
}

/** Called when that drilldown happens for a USDOT whose summary was unavailable. */
export function noteFleetFullLoadAfterUnavailable() {
  fleetProbeState.fullLoadsAfterUnavailable += 1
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

// Newest rows in the three-year window. Older rows of a carrier past this count stay in the file.
const FLEET_MAX_ROWS = 25000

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
/** Cutoff from the selected snapshot's dataset_version, the same rule the harvest uses. Never the wall clock. */
async function fleetYearCutoff(): Promise<number | null> {
  const meta = await readDatasetMeta({ cacheMode: 'revalidate', revalidateTtlMs: 60_000 })
  if (meta.status !== 'ok' && meta.status !== 'empty') return null
  const version = meta.data.dataset_version
  if (typeof version !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(version)) return null
  return (Number(version.slice(0, 4)) - 2) * 10000 + 101
}

async function unitSource(): Promise<{ conn: any; source: string } | null> {
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'roadside_units.parquet')
  if (!(await remoteParquetAvailable(url))) return null
  return { conn, source: url.replace(/'/g, "''") }
}

const UNIT_COLUMNS = `unit_make, vin, unit_license, unit_license_state, report_state, report_number, insp_date, unit_make2, vin2, vehicle_oos_total, driver_oos_total, basic_viol, unsafe_viol, fatigued_viol, dr_fitness_viol, subt_alcohol_viol, vh_maint_viol, hm_viol`

async function unitSelect(conn: { query: (sql: string) => Promise<{ toArray: () => Array<Record<string, unknown>> }> }, source: string): Promise<string> {
  const cols = await availableColumns(conn, source)
  const extra = [
    cols.has('unit_type_desc') ? 'unit_type_desc' : '',
    cols.has('unit_type_desc2') ? 'unit_type_desc2' : ''
  ].filter(Boolean)
  return extra.length ? `${UNIT_COLUMNS}, ${extra.join(', ')}` : UNIT_COLUMNS
}

async function fetchAllFleetRows(dot: number, cutoff: number): Promise<any[] | null> {
  const located = await unitSource()
  if (!located) return null
  const { conn, source } = located
  const columns = await unitSelect(conn, source)
  const all = await availableColumns(conn, source)
  const tie = [
    all.has('report_state') ? 'report_state' : '',
    all.has('report_number') ? 'report_number' : '',
    'vin',
    all.has('vin2') ? 'vin2' : ''
  ].filter(Boolean).join(', ')
  const res = await conn.query(`
    SELECT ${columns}
    FROM '${source}'
    WHERE dot = ${dot} AND ymd >= ${cutoff}
    ORDER BY ymd DESC${tie ? ', ' + tie : ''}
    LIMIT ${FLEET_MAX_ROWS}
  `)
  return res.toArray()
}

function recordedMakeLabel(recorded: string): string {
  const raw = recorded.trim().toUpperCase()
  return NORM_MAP[raw] || (raw ? (raw.charAt(0) + raw.slice(1).toLowerCase()) : '')
}

function applyDecode(vin: string, recorded: string, hit: VinDecodeHit | undefined): { make: string; model: string; year: number | null; yearCode: string } {
  const yearCode = vin.length === 17 ? vin.substring(9, 10) : ''
  if (hit?.make) {
    const model = [hit.model, hit.engineModel || hit.trailerBody || hit.trailerType].filter(Boolean).join(' · ')
    return { make: hit.make, model, year: hit.year, yearCode }
  }
  return { make: recordedMakeLabel(recorded), model: '', year: null, yearCode }
}

async function decodeHitsForRows(rows: Array<{ vin?: unknown; vin2?: unknown; trailerVin?: unknown }>): Promise<Map<string, VinDecodeHit>> {
  const vins: string[] = []
  for (const row of rows) {
    const vin = String(row.vin || '').trim().toUpperCase()
    const vin2 = String(row.vin2 || row.trailerVin || '').trim().toUpperCase()
    if (vin) vins.push(vin)
    if (vin2) vins.push(vin2)
  }
  try {
    return await lookupVinDecode(vins)
  } catch (err) {
    console.warn('Could not read vin_decode.parquet:', err)
    return new Map()
  }
}

function mapFleetRow(r: any, hits: Map<string, VinDecodeHit> = new Map()): RoadsideTractorRecord {
  const rawMake = String(r.unit_make || '').trim().toUpperCase()
  const vin = String(r.vin || '').trim().toUpperCase()
  const decoded = applyDecode(vin, rawMake, hits.get(vinPattern(vin)))
  return {
    vin: vin || '—',
    make: decoded.make,
    recordedMake: rawMake,
    model: decoded.model,
    year: decoded.year,
    yearCode: decoded.yearCode,
    license: r.unit_license || '',
    licenseState: r.unit_license_state || '',
    reportState: r.report_state || '',
    reportNumber: r.report_number || '',
    inspDate: r.insp_date || '',
    trailerMake: r.unit_make2 || '',
    trailerVin: r.vin2 || '',
    unitType: String(r.unit_type_desc || '').trim(),
    trailerType: String(r.unit_type_desc2 || '').trim(),
    vehicleOos: Number(r.vehicle_oos_total || 0),
    driverOos: Number(r.driver_oos_total || 0),
    violations: Number(r.basic_viol || 0),
    violationCategories: VIOLATION_CATEGORY_FIELDS
      .map(f => ({ key: f.key, label: f.label, count: Number(r[f.field] || 0) }))
      .filter(c => c.count > 0)
  }
}

let fleetDecodeHits = new Map<string, VinDecodeHit>()

function groupFleetUnits(records: RoadsideTractorRecord[], slot: 'power' | 'second'): FleetUnitCard[] {
  const grouped = new Map<string, FleetUnitCard>()
  for (const row of records) {
    const rawVin = (slot === 'power' ? row.vin : row.trailerVin || '').trim().toUpperCase()
    if (slot === 'second' && rawVin.length !== 17) continue
    const key = rawVin.length === 17 ? rawVin : `${row.recordedMake}|${row.license}|${row.licenseState}`
    if (!key || key === '—') continue
    const recorded = slot === 'power' ? row.recordedMake : (row.trailerMake || '')
    const decoded = rawVin.length === 17
      ? applyDecode(rawVin, recorded, fleetDecodeHits.get(vinPattern(rawVin)))
      : { make: recordedMakeLabel(recorded), model: '', year: null as number | null, yearCode: '' }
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

/** Roadside units on the docket's own dates. Returns null when the roadside
 *  unit file is absent from this generation — a missing file is not "no units". */
export async function fetchTractorsForDates(dotNumber: number, ymdDates: string[]): Promise<RoadsideTractorRecord[] | null> {
  const cleanDot = Math.floor(Number(dotNumber))
  const dates = [...new Set(ymdDates.map(d => String(d)))].filter(d => /^\d{8}$/.test(d))
  if (!cleanDot || !dates.length) return []
  const located = await unitSource()
  if (!located) return null
  const { conn, source } = located
  const columns = await unitSelect(conn, source)
  const res = await conn.query(`
    SELECT ${columns}
    FROM '${source}'
    WHERE dot = ${cleanDot} AND ymd IN (${dates.join(',')})
  `)
  const rows = res.toArray()
  const hits = await decodeHitsForRows(rows)
  fleetDecodeHits = hits
  return rows.map((row: any) => mapFleetRow(row, hits))
}

export type PageUnitsResult =
  /** The response carried the units written on the returned page's reports. */
  | { state: 'ready'; rows: RoadsideTractorRecord[] }
  /** The server answered and this generation publishes no roadside unit file. */
  | { state: 'absent' }
  /** No verified server answer (or a server that predates the field); the
   *  caller keeps its explicit local read rather than calling this "none". */
  | { state: 'unavailable' }

/** Roadside units carried by the detail response for the returned first page.
 *  This never reads the national roadside file, and it never calls an empty
 *  answer "no units": a missing server answer stays `unavailable`. */
export async function fetchPageTractors(dotNumber: number): Promise<PageUnitsResult> {
  const detail = await readCarrierDetail(Math.floor(Number(dotNumber)))
  if (!detail || detail.pageEquipment === undefined) return { state: 'unavailable' }
  const equipment = detail.pageEquipment
  if (equipment === null) return { state: 'absent' }
  if (!equipment.rows.length) return { state: 'ready', rows: [] }
  const data = equipment.rows.map(row => Object.fromEntries(equipment.columns.map((name, i) => [name, row[i]])))
  return { state: 'ready', rows: data.map(row => mapFleetRow(row, hitsFromEquipment(equipment.decoded))) }
}

/** Roadside units for one USDOT, optionally inside an inclusive YYYYMMDD span.
 *  Docket search uses this so a make token can match the decoded VIN make. */
export async function fetchRoadsideUnitsForSearch(dotNumber: number, start?: number | null, end?: number | null): Promise<RoadsideTractorRecord[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  if (!cleanDot || cleanDot <= 0) return []
  const { db } = await getDuckDB()
  const roadsideUrl = await resolveDataSource(db, 'roadside_units.parquet')
  return useCarrierRecordStore().cached(`roadside:${roadsideUrl}:${cleanDot}:${start ?? ''}:${end ?? ''}`, async () => {
    const located = await unitSource()
    if (!located) return []
    const { conn, source } = located
    const columns = await unitSelect(conn, source)
    const span = start != null && end != null && Number.isInteger(start) && Number.isInteger(end)
      ? ` AND ymd >= ${start} AND ymd <= ${end}`
      : ''
    const res = await conn.query(`
      SELECT ${columns}
      FROM '${source}'
      WHERE dot = ${cleanDot}${span}
    `)
    const rows = res.toArray()
    const hits = await decodeHitsForRows(rows)
    fleetDecodeHits = hits
    return rows.map((row: any) => mapFleetRow(row, hits))
  }, 24)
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

export async function fetchInspectionReports(dotNumber: number, ymdDates: string[]): Promise<DocketInspectionReport[]> {
  const cleanDot = Math.floor(Number(dotNumber))
  const dates = [...new Set(ymdDates.map(d => String(d)))].filter(d => /^\d{8}$/.test(d))
  if (!cleanDot || !dates.length) return []
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'inspections_history.parquet')
  const source = url.replace(/'/g, "''")
  // Older history generations do not carry report_no/shipper columns.
  const cols = await availableColumns(conn, url)
  if (!cols.has('report_no')) return []
  const shipperExpr = cols.has('shipper') ? 'shipper' : 'NULL AS shipper'
  const res = await conn.query(`
    SELECT report_no, st, date, loc, lvl, gcvw, viol, ${shipperExpr}
    FROM '${source}'
    WHERE dot = ${cleanDot} AND date IN (${dates.join(',')})
  `)
  return res.toArray().map((r: Record<string, unknown>) => ({
    report: String(r.report_no || '').trim(),
    st: String(r.st || '').trim().toUpperCase(),
    date: Number(r.date),
    loc: String(r.loc || '').trim(),
    lvl: r.lvl == null || r.lvl === '' ? null : Number(r.lvl),
    gcvw: r.gcvw == null || r.gcvw === '' ? null : Number(r.gcvw),
    viol: r.viol == null || r.viol === '' ? null : Number(r.viol),
    shipper: r.shipper ? String(r.shipper).trim().toUpperCase() : null
  })).filter((r: DocketInspectionReport) => r.report && r.st && Number.isInteger(r.date))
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
  try {
    const located = await unitSource()
    if (!located) return []
    const { conn, source } = located
    const res = await conn.query(`
      SELECT unit_make, vin FROM '${source}'
      WHERE dot = ${cleanDot}
      ORDER BY ymd DESC
      LIMIT 150
    `)
    const rows = res.toArray()
    if (!rows.length) return []
    const hits = await decodeHitsForRows(rows)
    fleetDecodeHits = hits
    const counts = new Map<string, { make: string; model: string; count: number; vins: Set<string> }>()
    for (const r of rows) {
      const rec = mapFleetRow(r, hits)
      const key = `${rec.make}::${rec.model}`
      let b = counts.get(key)
      if (!b) { b = { make: rec.make, model: rec.model, count: 0, vins: new Set() }; counts.set(key, b) }
      b.count++
      if (rec.vin.length === 17) b.vins.add(rec.vin)
    }
    return [...counts.values()]
      .map(m => ({ make: m.make, model: m.model, count: m.count, vins: m.vins.size, series: seriesCode(m.model), percent: Math.round((m.count / rows.length) * 100) }))
      .sort((a, b) => b.vins - a.vins || b.count - a.count)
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

/** VIN positions 4–7 on vin_plate_index. A repeated stop on one VIN counts again. */
export async function carriersForVinSeries(series: string): Promise<SeriesCarrierHit[]> {
  const code = series.trim().toUpperCase()
  if (!/^[A-Z0-9]{4}$/.test(code)) return []
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'vin_plate_index.parquet')
  const source = url.replace(/'/g, "''")
  const res = await conn.query(`
    SELECT dot, count(*)::INTEGER AS n
    FROM '${source}'
    WHERE vin_norm LIKE '___${code}%'
    GROUP BY dot
    ORDER BY n DESC
    LIMIT 100
  `)
  return res.toArray().map((row: { dot?: number; n?: number }) => ({
    dot: Number(row.dot),
    sightings: Number(row.n)
  })).filter((row: SeriesCarrierHit) => Number.isSafeInteger(row.dot) && row.dot > 0 && Number.isFinite(row.sightings))
}

export async function fetchCarrierFleetSummary(dotNumber: number, serverOnly = false): Promise<CarrierFleetSummaryResult> {
  const started = clockMs()
  const result = await readCarrierFleetSummary(dotNumber, serverOnly)
  fleetProbeState.summaryMs = Math.round(clockMs() - started)
  if (result.kind === 'unavailable') noteFleetUnavailable(result.reason)
  return result
}

async function readCarrierFleetSummary(dotNumber: number, serverOnly = false): Promise<CarrierFleetSummaryResult> {
  const dot = Math.floor(Number(dotNumber))
  if (!Number.isSafeInteger(dot) || dot <= 0) return { kind: 'empty' }
  const cutoff = await fleetYearCutoff()
  if (cutoff === null) return { kind: 'unavailable', reason: 'unverified' }
  const generation = getPublishedArtifactGeneration()
  const detail = await readCarrierDetail(dot)
  if (detail) {
    const row = detail.fleet
    // A null row with the file present is a carrier with no fleet; the file
    // being absent stays unavailable so the Equipment control still offers the
    // full roadside drilldown.
    if (row === null) return detail.sections.fleet ? { kind: 'empty' } : { kind: 'unavailable', reason: 'missing' }
    if (!FLEET_RECEIPT_COLUMNS.every(column => column in row)) return { kind: 'unavailable', reason: 'unverified' }
    return useCarrierRecordStore().cached(`fleet-summary:detail:${cutoff}:${generation ?? ''}:${dot}`, async () => {
      return parseSummary(row, await readFleetPublicationManifest())
    }, 32)
  }
  if (serverOnly) return { kind: 'unavailable', reason: 'server' }
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'carrier_fleet_summary.parquet')
  const state = await probeRemoteParquet(url)
  if (state === 'absent') return { kind: 'unavailable', reason: 'missing' }
  if (state === 'unreadable') throw new Error('Could not read the fleet summary file.')
  return useCarrierRecordStore().cached(`fleet-summary:${url}:${cutoff}:${generation ?? ''}:${dot}`, async () => {
    const columns = await availableColumns(conn, url)
    if (!FLEET_RECEIPT_COLUMNS.every(column => columns.has(column))) {
      return { kind: 'unavailable', reason: 'unverified' }
    }
    const manifest = await readFleetPublicationManifest()
    if (!manifest) return { kind: 'unavailable', reason: 'unverified' }
    const rows = (await conn.query(`SELECT * FROM '${url.replace(/'/g, "''")}' WHERE dot = ${dot}`)).toArray()
    if (!rows.length) {
      const metadata = (await conn.query(`SELECT cutoff, roadside_sha256, roadside_bytes, decode_sha256, decode_bytes FROM '${url.replace(/'/g, "''")}' LIMIT 1`)).toArray()
      if (!metadata.length) return { kind: 'unavailable', reason: 'missing' }
      if (Number(metadata[0]!.cutoff) !== cutoff) return { kind: 'unavailable', reason: 'stale' }
      const receipt = fleetRowReceipt(metadata[0]!)
      if (!receipt || !receiptMatchesManifest(receipt, manifest)) return { kind: 'unavailable', reason: 'unverified' }
      return { kind: 'empty' }
    }
    return parseSummary(rows[0]!, manifest)
  }, 32)

  function parseSummary(row: Record<string, unknown>, manifest: PublishedManifest | null): CarrierFleetSummaryResult {
    if (!manifest) return { kind: 'unavailable', reason: 'unverified' }
    if (Number(row.cutoff) !== cutoff) return { kind: 'unavailable', reason: 'stale' }
    const receipt = fleetRowReceipt(row)
    if (!receipt || !receiptMatchesManifest(receipt, manifest)) return { kind: 'unavailable', reason: 'unverified' }
    const total = Number(row.total)
    // A tie on the cutoff date may pick different rows in the two query plans.
    if (total >= FLEET_MAX_ROWS) return { kind: 'unavailable', reason: 'capped' }
    const makes = (JSON.parse(String(row.makes)) as { make: string; count: number; vins?: number }[])
      .map(m => ({ make: m.make, count: Number(m.count), vins: m.vins == null ? null : Number(m.vins), percent: Math.round(Number(m.count) / total * 100), color: getBrandColor(m.make) }))
      .sort((a, b) => (b.vins ?? -1) - (a.vins ?? -1) || b.count - a.count)
    const models = (JSON.parse(String(row.models)) as { make: string; model: string; count: number; vins?: number }[])
      .map(m => ({ make: m.make, model: m.model, series: seriesCode(m.model), count: Number(m.count), vins: m.vins == null ? null : Number(m.vins), percent: Math.round(Number(m.count) / total * 100) }))
      .sort((a, b) => (b.vins ?? -1) - (a.vins ?? -1) || b.count - a.count)
    const vintage = (JSON.parse(String(row.years)) as { year: number; count: number }[])
      .map(y => ({ year: Number(y.year), count: Number(y.count), percent: Math.round(Number(y.count) / total * 100) }))
      .sort((a, b) => b.year - a.year)
    const parseTypes = (value: unknown): FleetTypeBreakdown[] | null => value == null ? null : (JSON.parse(String(value)) as { label: string; count: number; vins?: number }[]).map(item => ({ label: String(item.label), count: Number(item.count), vins: item.vins == null ? null : Number(item.vins) }))
    return { kind: 'summary', data: { dot, totalUnitsInspected: total, distinctVins: Number(row.distinct_vins), makes, models, vintage, roadsideTypes: parseTypes(row.roadside_types), decodedVehicleTypes: parseTypes(row.decoded_vehicle_types), decodedBodyClasses: parseTypes(row.decoded_body_classes), records: null, units: null, seconds: null } }
  }
}

export async function fetchCarrierFleetDNA(dotNumber: number): Promise<CarrierFleetDNA | null> {
  const started = clockMs()
  const result = await readCarrierFleetDNA(dotNumber)
  fleetProbeState.dnaMs = Math.round(clockMs() - started)
  return result
}

/** Build decode hits from the server's equipment payload; the server already joined vin_decode. */
function hitsFromEquipment(decoded: Array<Record<string, unknown>>): Map<string, VinDecodeHit> {
  const found = new Map<string, VinDecodeHit>()
  for (const row of decoded) {
    const pattern = String(row.pattern || '')
    if (!pattern) continue
    const make = String(row.make || '')
    const model = String(row.model || '')
    const rawYear = row.model_year == null ? null : Number(row.model_year)
    found.set(pattern, {
      pattern, sampleVin: '', make, model,
      year: rawYear != null && Number.isInteger(rawYear) && rawYear >= 1980 && rawYear <= 2039 ? rawYear : null,
      trim: '', series: '', vehicleType: String(row.vehicle_type || ''),
      bodyClass: String(row.body_class || ''), gvwr: '', engineModel: String(row.engine_model || ''),
      fuel: '', driveType: '', trailerType: String(row.trailer_type || ''),
      trailerBody: String(row.trailer_body || ''), trailerLength: '', axles: '',
      plantCity: '', plantCountry: '', errorCode: '', errorText: '',
      decoded: !!make, partial: !!make && !model
    })
  }
  return found
}

function buildFleetDNA(dot: number, data: any[], hits: Map<string, VinDecodeHit>): CarrierFleetDNA {
  fleetDecodeHits = hits
    const makeCounts: Record<string, number> = {}
    const makeVins: Record<string, Set<string>> = {}
    const modelCounts: Record<string, { make: string; model: string; count: number }> = {}
    const modelVins: Record<string, Set<string>> = {}
    const yearCounts: Record<string, number> = {}
    const distinctVins = new Set<string>()
    const records: RoadsideTractorRecord[] = []
    const typeCounts: Record<'roadside' | 'vehicle' | 'body', Record<string, number>> = { roadside: {}, vehicle: {}, body: {} }
    const typeVins: Record<'roadside' | 'vehicle' | 'body', Record<string, Set<string>>> = { roadside: {}, vehicle: {}, body: {} }
    const bumpType = (kind: 'roadside' | 'vehicle' | 'body', label: string, vin: string) => {
      const text = label.trim()
      if (!text) return
      typeCounts[kind][text] = (typeCounts[kind][text] || 0) + 1
      const clean = vin.trim().toUpperCase()
      if (clean.length === 17) (typeVins[kind][text] ||= new Set()).add(clean)
    }
    const toTypeList = (kind: 'roadside' | 'vehicle' | 'body'): FleetTypeBreakdown[] =>
      Object.entries(typeCounts[kind])
        .map(([label, count]) => ({ label, count, vins: typeVins[kind][label]?.size ?? 0 }))
        .sort((a, b) => b.vins - a.vins || b.count - a.count || a.label.localeCompare(b.label))

  for (const r of data) {
      const rec = mapFleetRow(r, hits)
      const vin1 = String(r.vin || '').trim().toUpperCase()
      const vin2 = String(r.vin2 || '').trim().toUpperCase()
      bumpType('roadside', String(r.unit_type_desc || ''), vin1)
      bumpType('roadside', String(r.unit_type_desc2 || ''), vin2)
      const hit1 = hits.get(vinPattern(vin1))
      const hit2 = hits.get(vinPattern(vin2))
      for (const [hit, vin] of [[hit1, vin1], [hit2, vin2]] as const) {
        if (!hit) continue
        bumpType('vehicle', hit.vehicleType, vin)
        bumpType('body', hit.bodyClass, vin)
      }
      makeCounts[rec.make] = (makeCounts[rec.make] || 0) + 1
      if (rec.vin.length === 17) {
        distinctVins.add(rec.vin)
        ;(makeVins[rec.make] ||= new Set()).add(rec.vin)
      }
      if (rec.year) yearCounts[String(rec.year)] = (yearCounts[String(rec.year)] || 0) + 1
      const modelKey = `${rec.make}::${rec.model}`
      if (!modelCounts[modelKey]) {
        modelCounts[modelKey] = { make: rec.make, model: rec.model, count: 0 }
      }
      modelCounts[modelKey].count++
      if (rec.vin.length === 17) (modelVins[modelKey] ||= new Set()).add(rec.vin)
      records.push(rec)
    }

    const total = data.length
    const makes: FleetMakeBreakdown[] = Object.entries(makeCounts)
      .map(([m, cnt]) => ({
        make: m,
        count: cnt,
        vins: makeVins[m]?.size ?? 0,
        percent: Math.round((cnt / total) * 100),
        color: getBrandColor(m)
      }))
      .sort((a, b) => b.vins - a.vins || b.count - a.count)

    const models: FleetModelBreakdown[] = Object.entries(modelCounts)
      .map(([key, m]) => ({
        make: m.make,
        model: m.model,
        series: seriesCode(m.model),
        count: m.count,
        vins: modelVins[key]?.size ?? 0,
        percent: Math.round((m.count / total) * 100)
      }))
      .sort((a, b) => b.vins - a.vins || b.count - a.count)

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
      roadsideTypes: toTypeList('roadside'),
      decodedVehicleTypes: toTypeList('vehicle'),
      decodedBodyClasses: toTypeList('body'),
      records,
    units: groupFleetUnits(records, 'power'),
    seconds: groupFleetUnits(records, 'second')
  }
}

async function readCarrierFleetDNA(dotNumber: number): Promise<CarrierFleetDNA | null> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return null
  const equipment = await readCarrierEquipment(dot)
  if (equipment) {
    const columns = equipment.columns
    const data = equipment.rows.map(row => Object.fromEntries(columns.map((name, i) => [name, row[i]])))
    if (!data.length) return null
    const key = `fleet:server:${equipment.cutoff}:${getPublishedArtifactGeneration() ?? ''}:${dot}`
    return useCarrierRecordStore().cached(key, async () => buildFleetDNA(dot, data, hitsFromEquipment(equipment.decoded)), 32)
  }
  const { db } = await getDuckDB()
  const roadsideUrl = await resolveDataSource(db, 'roadside_units.parquet')
  return useCarrierRecordStore().cached(`fleet:${roadsideUrl}:${dot}`, async () => {
    try {
      const cutoff = await fleetYearCutoff()
      if (cutoff === null) throw new Error('The selected snapshot has no readable dataset_version.')
      const data = await fetchAllFleetRows(dot, cutoff)
      if (data === null) throw new Error('This snapshot does not include the roadside unit file.')
      if (!data.length) return null
      return buildFleetDNA(dot, data, await decodeHitsForRows(data))
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err))
    }
  }, 32)
}
