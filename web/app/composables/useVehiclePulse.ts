/**
 * National roadside fleet counts for /stats. Harvest writes them into
 * snapshot_stats.json `vehicles`. A generation without that object runs the
 * same SQL on the shared DuckDB connection. A failed read is null, not zero.
 */
import { sqlLiteral } from './carrierSql'
import { getDuckDB, loadSnapshotStats } from './useDuckDB'
import { remoteParquetAvailable, resolveDataSource } from './useDatasetCache'

export interface VehicleMakeCount {
  make: string
  n: number
}

export interface VehiclePulse {
  roadside_rows: number
  roadside_dots: number
  ymd_min: number | null
  ymd_max: number | null
  vin1_17: number
  vin1_blank: number
  vin1_not_17: number
  distinct_vin1_17: number
  vin2_17: number
  distinct_vin2_17: number
  distinct_vin_union: number
  wmi_hit: number
  vds_hit: number
  year_hit: number
  year_t: number
  year_w: number
  vds_mmmm: number
  recorded_norm_hit: number
  recorded_blank: number
  distinct_recorded_makes: number
  wmi_recorded_disagree: number
  profile: number
  profile_seen: number
  profile_unseen: number
  roadside_outside_profile: number
  filed_pu_filings: number
  filed_pu_sum: number
  filed_pu_ge_10000: number
  filed_truck_filings: number
  filed_truck_sum: number
  filed_bus: number
  filed_bus_seen: number
  trailer_dots: number | null
  trailer_pairs: number | null
  trailer_shared_pairs: number | null
  types_present: boolean
  makes: VehicleMakeCount[]
  makes2: VehicleMakeCount[]
  unit1_tractor_rows: number | null
  unit1_straight_rows: number | null
  unit1_school_rows: number | null
  unit1_bus_rows: number | null
  unit1_coach_rows: number | null
  unit1_van_rows: number | null
  unit1_limo_rows: number | null
  unit1_other_rows: number | null
  unit1_blank_type_rows: number | null
  dots_tractor: number | null
  dots_straight: number | null
  dots_tractor_and_straight: number | null
  dots_passenger: number | null
  dots_school: number | null
  dots_bus: number | null
  dots_coach: number | null
  dots_tractor_and_passenger: number | null
  dots_trailer: number | null
  distinct_tractor_vin: number | null
  distinct_straight_vin: number | null
  distinct_passenger_vin: number | null
  distinct_trailer_vin: number | null
  unit2_semi_rows: number | null
  unit2_chassis_rows: number | null
}

const WMI_MAKE: Record<string, string> = {
  '1FU': 'Freightliner', '1FV': 'Freightliner', '3AK': 'Freightliner', '3AL': 'Freightliner',
  '1XK': 'Kenworth', '1NK': 'Kenworth', '3WK': 'Kenworth',
  '1XP': 'Peterbilt', '1NP': 'Peterbilt', '2XP': 'Peterbilt',
  '4V1': 'Volvo', '4V2': 'Volvo', '4V4': 'Volvo', '4V5': 'Volvo', '4VG': 'Volvo', '4VH': 'Volvo',
  '1HS': 'International', '1HT': 'International', '2HS': 'International', '3HS': 'International', '3HT': 'International',
  '1M1': 'Mack', '1M2': 'Mack',
  '5KJ': 'Western Star', '5KK': 'Western Star'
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

const DISPLAY_MAKE: Record<string, string> = {
  ...NORM_MAP,
  FTL: 'Freightliner',
  KENW: 'Kenworth', KENS: 'Kenworth', KNNW: 'Kenworth',
  PETR: 'Peterbilt',
  'MACK TRUCK': 'Mack',
  HINO: 'Hino',
  ISUZU: 'Isuzu', ISU: 'Isuzu',
  CHEVROLET: 'Chevrolet', CHEV: 'Chevrolet',
  GMC: 'GMC',
  THMS: 'Thomas', 'THOMAS BUI': 'Thomas',
  BLUB: 'Blue Bird',
  PREVOST: 'Prevost', PREO: 'Prevost',
  MCI: 'MCI', MCIN: 'MCI',
  ICRP: 'IC Bus',
  'STERLING T': 'Sterling'
}

const VDS_MAP = ['JHHD', 'JGLD', 'JHLD', 'JA6C', 'NC9E', 'WC9E', 'NC9T', 'YD49', 'YDP9', 'YAD9', 'BD49', 'BDP9', '5DB9', 'XD49', 'DZAP', 'DJAP', 'AN4G', 'AN07']
const YEAR_CODES = [...'SRPNMLKJHGFEDCBA987654321YX', 'V']
const PASSENGER = ['BUS', 'SCHOOL BUS', 'MOTOR COACH', 'LIMOUSINE', 'PASSENGER VAN']

const COUNT_KEYS: Array<keyof VehiclePulse> = [
  'roadside_rows', 'roadside_dots', 'vin1_17', 'vin1_blank', 'vin1_not_17', 'distinct_vin1_17',
  'vin2_17', 'distinct_vin2_17', 'distinct_vin_union', 'wmi_hit', 'vds_hit', 'year_hit', 'year_t',
  'year_w', 'vds_mmmm', 'recorded_norm_hit', 'recorded_blank', 'distinct_recorded_makes',
  'wmi_recorded_disagree', 'profile', 'profile_seen', 'profile_unseen', 'roadside_outside_profile',
  'filed_pu_filings', 'filed_pu_sum', 'filed_pu_ge_10000', 'filed_truck_filings', 'filed_truck_sum',
  'filed_bus', 'filed_bus_seen'
]

const TYPE_KEYS: Array<keyof VehiclePulse> = [
  'unit1_tractor_rows', 'unit1_straight_rows', 'unit1_school_rows', 'unit1_bus_rows', 'unit1_coach_rows',
  'unit1_van_rows', 'unit1_limo_rows', 'unit1_other_rows', 'unit1_blank_type_rows', 'dots_tractor',
  'dots_straight', 'dots_tractor_and_straight', 'dots_passenger', 'dots_school', 'dots_bus', 'dots_coach',
  'dots_tractor_and_passenger', 'dots_trailer', 'distinct_tractor_vin', 'distinct_straight_vin',
  'distinct_passenger_vin', 'distinct_trailer_vin', 'unit2_semi_rows', 'unit2_chassis_rows'
]

function sqlIn(values: string[]): string {
  return values.map(value => `'${value.replace(/'/g, "''")}'`).join(', ')
}

function caseMap(expr: string, mapping: Record<string, string>): string {
  const parts = Object.entries(mapping).map(([key, value]) => `WHEN '${key.replace(/'/g, "''")}' THEN '${value.replace(/'/g, "''")}'`)
  return `CASE ${expr} ${parts.join(' ')} END`
}

function asCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

function asMakes(value: unknown): VehicleMakeCount[] | null {
  if (!Array.isArray(value)) return null
  const rows: VehicleMakeCount[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') return null
    const make = (item as { make?: unknown }).make
    const n = asCount((item as { n?: unknown }).n)
    if (typeof make !== 'string' || n == null) return null
    rows.push({ make, n })
  }
  return rows
}

export function asVehiclePulse(value: unknown): VehiclePulse | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  for (const key of COUNT_KEYS) {
    if (asCount(row[key]) == null) return null
  }
  if (typeof row.types_present !== 'boolean') return null
  const makes = asMakes(row.makes)
  const makes2 = asMakes(row.makes2)
  if (!makes || !makes2) return null
  const optionalCount = (key: string) => {
    if (row[key] == null) return null
    return asCount(row[key])
  }
  if (row.types_present) {
    for (const key of TYPE_KEYS) {
      if (asCount(row[key]) == null) return null
    }
  }
  return {
    roadside_rows: Number(row.roadside_rows),
    roadside_dots: Number(row.roadside_dots),
    ymd_min: optionalCount('ymd_min'),
    ymd_max: optionalCount('ymd_max'),
    vin1_17: Number(row.vin1_17),
    vin1_blank: Number(row.vin1_blank),
    vin1_not_17: Number(row.vin1_not_17),
    distinct_vin1_17: Number(row.distinct_vin1_17),
    vin2_17: Number(row.vin2_17),
    distinct_vin2_17: Number(row.distinct_vin2_17),
    distinct_vin_union: Number(row.distinct_vin_union),
    wmi_hit: Number(row.wmi_hit),
    vds_hit: Number(row.vds_hit),
    year_hit: Number(row.year_hit),
    year_t: Number(row.year_t),
    year_w: Number(row.year_w),
    vds_mmmm: Number(row.vds_mmmm),
    recorded_norm_hit: Number(row.recorded_norm_hit),
    recorded_blank: Number(row.recorded_blank),
    distinct_recorded_makes: Number(row.distinct_recorded_makes),
    wmi_recorded_disagree: Number(row.wmi_recorded_disagree),
    profile: Number(row.profile),
    profile_seen: Number(row.profile_seen),
    profile_unseen: Number(row.profile_unseen),
    roadside_outside_profile: Number(row.roadside_outside_profile),
    filed_pu_filings: Number(row.filed_pu_filings),
    filed_pu_sum: Number(row.filed_pu_sum),
    filed_pu_ge_10000: Number(row.filed_pu_ge_10000),
    filed_truck_filings: Number(row.filed_truck_filings),
    filed_truck_sum: Number(row.filed_truck_sum),
    filed_bus: Number(row.filed_bus),
    filed_bus_seen: Number(row.filed_bus_seen),
    trailer_dots: optionalCount('trailer_dots'),
    trailer_pairs: optionalCount('trailer_pairs'),
    trailer_shared_pairs: optionalCount('trailer_shared_pairs'),
    types_present: row.types_present,
    makes,
    makes2,
    unit1_tractor_rows: optionalCount('unit1_tractor_rows'),
    unit1_straight_rows: optionalCount('unit1_straight_rows'),
    unit1_school_rows: optionalCount('unit1_school_rows'),
    unit1_bus_rows: optionalCount('unit1_bus_rows'),
    unit1_coach_rows: optionalCount('unit1_coach_rows'),
    unit1_van_rows: optionalCount('unit1_van_rows'),
    unit1_limo_rows: optionalCount('unit1_limo_rows'),
    unit1_other_rows: optionalCount('unit1_other_rows'),
    unit1_blank_type_rows: optionalCount('unit1_blank_type_rows'),
    dots_tractor: optionalCount('dots_tractor'),
    dots_straight: optionalCount('dots_straight'),
    dots_tractor_and_straight: optionalCount('dots_tractor_and_straight'),
    dots_passenger: optionalCount('dots_passenger'),
    dots_school: optionalCount('dots_school'),
    dots_bus: optionalCount('dots_bus'),
    dots_coach: optionalCount('dots_coach'),
    dots_tractor_and_passenger: optionalCount('dots_tractor_and_passenger'),
    dots_trailer: optionalCount('dots_trailer'),
    distinct_tractor_vin: optionalCount('distinct_tractor_vin'),
    distinct_straight_vin: optionalCount('distinct_straight_vin'),
    distinct_passenger_vin: optionalCount('distinct_passenger_vin'),
    distinct_trailer_vin: optionalCount('distinct_trailer_vin'),
    unit2_semi_rows: optionalCount('unit2_semi_rows'),
    unit2_chassis_rows: optionalCount('unit2_chassis_rows')
  }
}

function n(row: Record<string, unknown> | undefined, key: string): number {
  const value = row?.[key]
  const num = Number(value)
  return Number.isFinite(num) ? num : 0
}

async function roadsideColumns(conn: { query: (sql: string) => Promise<{ toArray: () => unknown[] }> }, source: string): Promise<Set<string>> {
  const rows = (await conn.query(`DESCRIBE SELECT * FROM ${source}`)).toArray() as Array<{ column_name?: string }>
  return new Set(rows.map(row => String(row.column_name || '').toLowerCase()))
}

async function vehiclePulseFromSql(): Promise<VehiclePulse | null> {
  const { db, conn } = await getDuckDB()
  const roadUrl = await resolveDataSource(db, 'roadside_units.parquet')
  if (!(await remoteParquetAvailable(roadUrl))) return null
  const profileUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const road = `'${sqlLiteral(roadUrl)}'`
  const profile = `'${sqlLiteral(profileUrl)}'`
  const cols = await roadsideColumns(conn, road)
  const hasTypes = cols.has('unit_type_desc') && cols.has('unit_type_desc2')
  const vin1 = `upper(regexp_replace(coalesce(vin, ''), '\\s', '', 'g'))`
  const vin2 = `upper(regexp_replace(coalesce(vin2, ''), '\\s', '', 'g'))`
  const recorded = `upper(trim(coalesce(unit_make, '')))`
  const recorded2 = `upper(trim(coalesce(unit_make2, '')))`
  const wmiCase = caseMap(`substr(${vin1}, 1, 3)`, WMI_MAKE)
  const normCase = caseMap(recorded, NORM_MAP)
  const displayCase = caseMap(recorded, DISPLAY_MAKE)

  const base = (await conn.query(`
    SELECT
      count(*)::INTEGER AS roadside_rows,
      count(DISTINCT dot)::INTEGER AS roadside_dots,
      min(ymd) AS ymd_min,
      max(ymd) AS ymd_max,
      count(*) FILTER (WHERE ${vin1} <> '' AND length(${vin1}) = 17)::INTEGER AS vin1_17,
      count(*) FILTER (WHERE vin IS NULL OR trim(vin) = '')::INTEGER AS vin1_blank,
      count(*) FILTER (WHERE vin IS NOT NULL AND trim(vin) <> '' AND length(${vin1}) <> 17)::INTEGER AS vin1_not_17,
      count(DISTINCT ${vin1}) FILTER (WHERE length(${vin1}) = 17)::INTEGER AS distinct_vin1_17,
      count(*) FILTER (WHERE length(${vin2}) = 17)::INTEGER AS vin2_17,
      count(DISTINCT ${vin2}) FILTER (WHERE length(${vin2}) = 17)::INTEGER AS distinct_vin2_17,
      count(*) FILTER (WHERE length(${vin1}) = 17 AND substr(${vin1}, 1, 3) IN (${sqlIn(Object.keys(WMI_MAKE))}))::INTEGER AS wmi_hit,
      count(*) FILTER (WHERE length(${vin1}) = 17 AND substr(${vin1}, 4, 4) IN (${sqlIn(VDS_MAP)}))::INTEGER AS vds_hit,
      count(*) FILTER (WHERE length(${vin1}) = 17 AND substr(${vin1}, 10, 1) IN (${sqlIn(YEAR_CODES)}))::INTEGER AS year_hit,
      count(*) FILTER (WHERE length(${vin1}) = 17 AND substr(${vin1}, 10, 1) = 'T')::INTEGER AS year_t,
      count(*) FILTER (WHERE length(${vin1}) = 17 AND substr(${vin1}, 10, 1) = 'W')::INTEGER AS year_w,
      count(*) FILTER (WHERE length(${vin1}) = 17 AND substr(${vin1}, 4, 4) = 'MMMM')::INTEGER AS vds_mmmm,
      count(*) FILTER (WHERE ${recorded} IN (${sqlIn(Object.keys(NORM_MAP))}))::INTEGER AS recorded_norm_hit,
      count(*) FILTER (WHERE ${recorded} = '')::INTEGER AS recorded_blank,
      count(DISTINCT ${recorded}) FILTER (WHERE ${recorded} <> '')::INTEGER AS distinct_recorded_makes,
      count(*) FILTER (
        WHERE length(${vin1}) = 17
          AND ${wmiCase} IS NOT NULL
          AND ${normCase} IS NOT NULL
          AND ${wmiCase} <> ${normCase}
      )::INTEGER AS wmi_recorded_disagree
    FROM ${road}
  `)).toArray()[0] as Record<string, unknown> | undefined

  const union = (await conn.query(`
    WITH u AS (
      SELECT ${vin1} AS vin FROM ${road} WHERE length(${vin1}) = 17
      UNION
      SELECT ${vin2} FROM ${road} WHERE length(${vin2}) = 17
    )
    SELECT count(*)::INTEGER AS n FROM u
  `)).toArray()[0] as Record<string, unknown> | undefined

  const seen = (await conn.query(`
    WITH profile AS (
      SELECT dot, power_units, truck_units, bus_units
      FROM ${profile}
      WHERE status IN ('A', 'P')
    ),
    roadside AS (
      SELECT DISTINCT dot FROM ${road}
    )
    SELECT
      count(*)::INTEGER AS profile,
      count(*) FILTER (WHERE r.dot IS NOT NULL)::INTEGER AS profile_seen,
      count(*) FILTER (WHERE r.dot IS NULL)::INTEGER AS profile_unseen,
      (SELECT count(*) FROM roadside s LEFT JOIN profile p ON p.dot = s.dot WHERE p.dot IS NULL)::INTEGER AS roadside_outside_profile,
      count(*) FILTER (WHERE power_units BETWEEN 1 AND 9999)::INTEGER AS filed_pu_filings,
      coalesce(sum(power_units) FILTER (WHERE power_units BETWEEN 1 AND 9999), 0)::INTEGER AS filed_pu_sum,
      count(*) FILTER (WHERE power_units >= 10000)::INTEGER AS filed_pu_ge_10000,
      count(*) FILTER (WHERE truck_units BETWEEN 1 AND 9999)::INTEGER AS filed_truck_filings,
      coalesce(sum(truck_units) FILTER (WHERE truck_units BETWEEN 1 AND 9999), 0)::INTEGER AS filed_truck_sum,
      count(*) FILTER (WHERE bus_units > 0)::INTEGER AS filed_bus,
      count(*) FILTER (WHERE bus_units > 0 AND r.dot IS NOT NULL)::INTEGER AS filed_bus_seen
    FROM profile p
    LEFT JOIN roadside r ON r.dot = p.dot
  `)).toArray()[0] as Record<string, unknown> | undefined

  const makes = ((await conn.query(`
    SELECT coalesce(${displayCase}, nullif(${recorded}, ''), 'Blank') AS make, count(*)::INTEGER AS n
    FROM ${road}
    GROUP BY 1
    ORDER BY n DESC, make
    LIMIT 12
  `)).toArray() as Array<Record<string, unknown>>).map(row => ({ make: String(row.make), n: n(row, 'n') }))

  const makes2 = ((await conn.query(`
    SELECT coalesce(nullif(${recorded2}, ''), 'Blank') AS make, count(*)::INTEGER AS n
    FROM ${road}
    GROUP BY 1
    ORDER BY n DESC, make
    LIMIT 10
  `)).toArray() as Array<Record<string, unknown>>).map(row => ({ make: String(row.make), n: n(row, 'n') }))

  let trailer_dots: number | null = null
  let trailer_pairs: number | null = null
  let trailer_shared_pairs: number | null = null
  const trailerUrl = await resolveDataSource(db, 'trailer_seen.parquet')
  if (await remoteParquetAvailable(trailerUrl)) {
    const trail = (await conn.query(`
      SELECT count(*)::INTEGER AS dots, coalesce(sum(trailers), 0)::INTEGER AS pairs, coalesce(sum(shared), 0)::INTEGER AS shared
      FROM '${sqlLiteral(trailerUrl)}'
    `)).toArray()[0] as Record<string, unknown> | undefined
    trailer_dots = n(trail, 'dots')
    trailer_pairs = n(trail, 'pairs')
    trailer_shared_pairs = n(trail, 'shared')
  }

  const pulse: Record<string, unknown> = {
    roadside_rows: n(base, 'roadside_rows'),
    roadside_dots: n(base, 'roadside_dots'),
    ymd_min: base?.ymd_min == null ? null : Number(base.ymd_min),
    ymd_max: base?.ymd_max == null ? null : Number(base.ymd_max),
    vin1_17: n(base, 'vin1_17'),
    vin1_blank: n(base, 'vin1_blank'),
    vin1_not_17: n(base, 'vin1_not_17'),
    distinct_vin1_17: n(base, 'distinct_vin1_17'),
    vin2_17: n(base, 'vin2_17'),
    distinct_vin2_17: n(base, 'distinct_vin2_17'),
    distinct_vin_union: n(union, 'n'),
    wmi_hit: n(base, 'wmi_hit'),
    vds_hit: n(base, 'vds_hit'),
    year_hit: n(base, 'year_hit'),
    year_t: n(base, 'year_t'),
    year_w: n(base, 'year_w'),
    vds_mmmm: n(base, 'vds_mmmm'),
    recorded_norm_hit: n(base, 'recorded_norm_hit'),
    recorded_blank: n(base, 'recorded_blank'),
    distinct_recorded_makes: n(base, 'distinct_recorded_makes'),
    wmi_recorded_disagree: n(base, 'wmi_recorded_disagree'),
    profile: n(seen, 'profile'),
    profile_seen: n(seen, 'profile_seen'),
    profile_unseen: n(seen, 'profile_unseen'),
    roadside_outside_profile: n(seen, 'roadside_outside_profile'),
    filed_pu_filings: n(seen, 'filed_pu_filings'),
    filed_pu_sum: n(seen, 'filed_pu_sum'),
    filed_pu_ge_10000: n(seen, 'filed_pu_ge_10000'),
    filed_truck_filings: n(seen, 'filed_truck_filings'),
    filed_truck_sum: n(seen, 'filed_truck_sum'),
    filed_bus: n(seen, 'filed_bus'),
    filed_bus_seen: n(seen, 'filed_bus_seen'),
    trailer_dots,
    trailer_pairs,
    trailer_shared_pairs,
    types_present: hasTypes,
    makes,
    makes2
  }

  if (hasTypes) {
    const types = (await conn.query(`
      WITH units AS (
        SELECT
          dot,
          upper(trim(coalesce(unit_type_desc, ''))) AS type1,
          upper(trim(coalesce(unit_type_desc2, ''))) AS type2,
          ${vin1} AS vin1,
          ${vin2} AS vin2
        FROM ${road}
      ),
      dots AS (
        SELECT
          dot,
          max(CASE WHEN type1 = 'TRUCK TRACTOR' OR type2 = 'TRUCK TRACTOR' THEN 1 ELSE 0 END) AS tractor,
          max(CASE WHEN type1 = 'STRAIGHT TRUCK' OR type2 = 'STRAIGHT TRUCK' THEN 1 ELSE 0 END) AS straight,
          max(CASE WHEN type1 IN (${sqlIn(PASSENGER)}) OR type2 IN (${sqlIn(PASSENGER)}) THEN 1 ELSE 0 END) AS passenger,
          max(CASE WHEN type1 = 'SCHOOL BUS' OR type2 = 'SCHOOL BUS' THEN 1 ELSE 0 END) AS school,
          max(CASE WHEN type1 = 'BUS' OR type2 = 'BUS' THEN 1 ELSE 0 END) AS bus,
          max(CASE WHEN type1 = 'MOTOR COACH' OR type2 = 'MOTOR COACH' THEN 1 ELSE 0 END) AS coach,
          max(CASE WHEN type1 LIKE '%TRAILER%' OR type1 = 'INTERMODAL CHASSIS' OR type2 LIKE '%TRAILER%' OR type2 = 'INTERMODAL CHASSIS' THEN 1 ELSE 0 END) AS trailer
        FROM units
        GROUP BY dot
      )
      SELECT
        (SELECT count(*) FROM units WHERE type1 = 'TRUCK TRACTOR')::INTEGER AS unit1_tractor_rows,
        (SELECT count(*) FROM units WHERE type1 = 'STRAIGHT TRUCK')::INTEGER AS unit1_straight_rows,
        (SELECT count(*) FROM units WHERE type1 = 'SCHOOL BUS')::INTEGER AS unit1_school_rows,
        (SELECT count(*) FROM units WHERE type1 = 'BUS')::INTEGER AS unit1_bus_rows,
        (SELECT count(*) FROM units WHERE type1 = 'MOTOR COACH')::INTEGER AS unit1_coach_rows,
        (SELECT count(*) FROM units WHERE type1 = 'PASSENGER VAN')::INTEGER AS unit1_van_rows,
        (SELECT count(*) FROM units WHERE type1 = 'LIMOUSINE')::INTEGER AS unit1_limo_rows,
        (SELECT count(*) FROM units WHERE type1 = 'OTHER')::INTEGER AS unit1_other_rows,
        (SELECT count(*) FROM units WHERE type1 = '')::INTEGER AS unit1_blank_type_rows,
        (SELECT count(*) FROM dots WHERE tractor = 1)::INTEGER AS dots_tractor,
        (SELECT count(*) FROM dots WHERE straight = 1)::INTEGER AS dots_straight,
        (SELECT count(*) FROM dots WHERE tractor = 1 AND straight = 1)::INTEGER AS dots_tractor_and_straight,
        (SELECT count(*) FROM dots WHERE passenger = 1)::INTEGER AS dots_passenger,
        (SELECT count(*) FROM dots WHERE school = 1)::INTEGER AS dots_school,
        (SELECT count(*) FROM dots WHERE bus = 1)::INTEGER AS dots_bus,
        (SELECT count(*) FROM dots WHERE coach = 1)::INTEGER AS dots_coach,
        (SELECT count(*) FROM dots WHERE tractor = 1 AND passenger = 1)::INTEGER AS dots_tractor_and_passenger,
        (SELECT count(*) FROM dots WHERE trailer = 1)::INTEGER AS dots_trailer,
        (SELECT count(DISTINCT vin1) FROM units WHERE type1 = 'TRUCK TRACTOR' AND length(vin1) = 17)::INTEGER AS distinct_tractor_vin,
        (SELECT count(DISTINCT vin1) FROM units WHERE type1 = 'STRAIGHT TRUCK' AND length(vin1) = 17)::INTEGER AS distinct_straight_vin,
        (SELECT count(DISTINCT vin1) FROM units WHERE type1 IN (${sqlIn(PASSENGER)}) AND length(vin1) = 17)::INTEGER AS distinct_passenger_vin,
        (SELECT count(*) FROM units WHERE type2 = 'SEMI-TRAILER')::INTEGER AS unit2_semi_rows,
        (SELECT count(*) FROM units WHERE type2 = 'INTERMODAL CHASSIS')::INTEGER AS unit2_chassis_rows
    `)).toArray()[0] as Record<string, unknown> | undefined
    const trailerVins = (await conn.query(`
      WITH units AS (
        SELECT
          upper(trim(coalesce(unit_type_desc, ''))) AS type1,
          upper(trim(coalesce(unit_type_desc2, ''))) AS type2,
          ${vin1} AS vin1,
          ${vin2} AS vin2
        FROM ${road}
      ),
      trail AS (
        SELECT vin1 AS vin FROM units WHERE length(vin1) = 17 AND (type1 LIKE '%TRAILER%' OR type1 = 'INTERMODAL CHASSIS')
        UNION
        SELECT vin2 FROM units WHERE length(vin2) = 17 AND (type2 LIKE '%TRAILER%' OR type2 = 'INTERMODAL CHASSIS')
      )
      SELECT count(*)::INTEGER AS n FROM trail
    `)).toArray()[0] as Record<string, unknown> | undefined
    for (const key of TYPE_KEYS) {
      if (key === 'distinct_trailer_vin') pulse[key] = n(trailerVins, 'n')
      else pulse[key] = n(types, key)
    }
  } else {
    for (const key of TYPE_KEYS) pulse[key] = null
  }

  return asVehiclePulse(pulse)
}

/** Harvest fleet pulse when present; otherwise the same SQL. Null means the read failed. */
export async function getVehiclePulse(): Promise<VehiclePulse | null> {
  const published = asVehiclePulse((await loadSnapshotStats() as { vehicles?: unknown } | null)?.vehicles)
  if (published) return published
  try {
    return await vehiclePulseFromSql()
  } catch (err) {
    console.warn('Could not read fleet coverage:', err)
    return null
  }
}
