// Snapshot counts on /stats that are active-and-pending filing sets.
// A click opens search with the same rule the table used. A missing safety row
// counts as zero inspections, matching the census pulse. Sighting, VIN, and
// outside-profile counts are not presets.

import { carshipHas, sqlLiteral } from './carrierSql'

export const SNAPSHOT_PRESET_IDS = [
  'profile', 'status_a', 'status_p',
  'insp_none', 'insp_any', 'vehicle_0_insp', 'driver_only', 'insp_neither',
  'vehicle_0', 'vehicle_1_4', 'vehicle_5', 'driver_5', 'vehicle_only',
  'power_units_1', 'power_units_0',
  'interstate', 'interstate_insp', 'interstate_100_insp',
  'intrastate_c', 'intrastate_c_none', 'carship_b', 'carship_b_none',
  'carship_c', 'carship_b_letter', 'carship_c_and_b', 'carship_b_only',
  'carship_c_pu_insp', 'carship_b_pu', 'carship_b_insp', 'carship_b_pu_insp',
  'carship_b_truck_insp', 'carship_b_only_pu_insp',
  'unrated', 'crash_any', 'crash_no_insp',
  'history_profile', 'history_no_24', 'no_history_no_24',
  'gap_level_3', 'neither_level_4', 'neither_level_9', 'vehicle_only_level_5',
  'profile_seen', 'profile_unseen',
  'filed_pu_1_9999', 'filed_pu_ge_10000', 'filed_bus', 'filed_bus_seen'
] as const

export type SnapshotPresetId = typeof SNAPSHOT_PRESET_IDS[number]

const PRESET_SET = new Set<string>(SNAPSHOT_PRESET_IDS)

const PRESET_LABEL: Record<SnapshotPresetId, string> = {
  profile: 'Active + pending',
  status_a: 'Active',
  status_p: 'Pending',
  insp_none: 'No inspection',
  insp_any: 'Any inspection',
  vehicle_0_insp: 'Inspected, 0 vehicle',
  driver_only: 'Driver insp., 0 vehicle',
  insp_neither: 'Other level, 0 vehicle',
  vehicle_0: '0 vehicle-level insp.',
  vehicle_1_4: '1–4 vehicle inspections',
  vehicle_5: '5+ vehicle inspections',
  driver_5: '5+ driver inspections',
  vehicle_only: 'Vehicle insp., 0 driver',
  power_units_1: 'One power unit',
  power_units_0: 'Zero power units',
  interstate: 'Interstate',
  interstate_insp: 'Interstate, inspected',
  interstate_100_insp: 'Interstate 100+ inspected',
  intrastate_c: 'Intrastate non-hazmat',
  intrastate_c_none: 'Intrastate C, no inspection',
  carship_b: 'Carship exactly B',
  carship_b_none: 'Carship exactly B, no inspection',
  carship_c: 'Carrier, carship C',
  carship_b_letter: 'Broker, carship B',
  carship_c_and_b: 'Carrier and broker',
  carship_b_only: 'Broker, no carrier letter',
  carship_c_pu_insp: 'Carrier, PU ≥ 1, inspected',
  carship_b_pu: 'Broker, filed PU ≥ 1',
  carship_b_insp: 'Broker, inspected',
  carship_b_pu_insp: 'Broker, PU ≥ 1, inspected',
  carship_b_truck_insp: 'Broker, truck units ≥ 1, inspected',
  carship_b_only_pu_insp: 'Broker only, PU ≥ 1, inspected',
  unrated: 'Unrated',
  crash_any: 'Crash in 24 months',
  crash_no_insp: 'Crash, no inspection',
  history_profile: 'In history file',
  history_no_24: 'History, none in 24 mo',
  no_history_no_24: 'No history row',
  gap_level_3: 'Level 3, driver only',
  neither_level_4: 'Level 4, neither side',
  neither_level_9: 'Level 9, neither side',
  vehicle_only_level_5: 'Level 5, vehicle only',
  profile_seen: 'A+P filings seen',
  profile_unseen: 'A+P filings not seen',
  filed_pu_1_9999: 'Filings with 1–9999 PU',
  filed_pu_ge_10000: 'Filings with PU ≥ 10,000',
  filed_bus: 'Filings with bus units',
  filed_bus_seen: 'Bus filings seen roadside'
}

export interface SnapshotPresetUrls {
  safety: string
  history?: string
  roadside?: string
}

export function isSnapshotPreset(value: string | null | undefined): value is SnapshotPresetId {
  return !!value && PRESET_SET.has(value)
}

export function snapshotPresetLabel(id: string): string {
  return isSnapshotPreset(id) ? PRESET_LABEL[id] : id
}

export function snapshotPresetNeeds(id: SnapshotPresetId): { history: boolean; roadside: boolean } {
  return {
    history: id === 'history_profile' || id === 'history_no_24' || id === 'no_history_no_24'
      || id === 'gap_level_3' || id === 'neither_level_4' || id === 'neither_level_9' || id === 'vehicle_only_level_5',
    roadside: id === 'profile_seen' || id === 'profile_unseen' || id === 'filed_bus_seen'
  }
}

function parquet(url: string): string {
  return `'${sqlLiteral(url)}'`
}

function safetyCount(urls: SnapshotPresetUrls, dot: string, column: string): string {
  return `coalesce((SELECT s.${column} FROM ${parquet(urls.safety)} s WHERE s.dot_number = ${dot}), 0)`
}

function historyWindow(urls: SnapshotPresetUrls): string {
  return `(SELECT min(last_insp_date) FROM ${parquet(urls.safety)} WHERE insp_total > 0 AND last_insp_date IS NOT NULL)`
}

function historyExists(urls: SnapshotPresetUrls, dot: string, extra = ''): string {
  if (!urls.history) throw new Error('This snapshot has no inspections_history file, so that preset cannot run.')
  return `EXISTS (SELECT 1 FROM ${parquet(urls.history)} h WHERE h.dot = ${dot}${extra})`
}

function roadsideExists(urls: SnapshotPresetUrls, dot: string): string {
  if (!urls.roadside) throw new Error('This snapshot has no roadside_units file, so that preset cannot run.')
  return `EXISTS (SELECT 1 FROM ${parquet(urls.roadside)} r WHERE r.dot = ${dot})`
}

/** SQL that is true for the same active and pending filings the /stats row counted. */
export function snapshotPresetSql(id: SnapshotPresetId, dot: string, urls: SnapshotPresetUrls, census: string): string {
  const insp = safetyCount(urls, dot, 'insp_total')
  const vehicle = safetyCount(urls, dot, 'vehicle_insp')
  const driver = safetyCount(urls, dot, 'driver_insp')
  const crash = safetyCount(urls, dot, 'crash_total')
  const col = (name: string) => `${census}${name}`
  switch (id) {
    case 'profile': return 'TRUE'
    case 'status_a': return `${col('status')} = 'A'`
    case 'status_p': return `${col('status')} = 'P'`
    case 'insp_none': return `${insp} = 0`
    case 'insp_any': return `${insp} >= 1`
    case 'vehicle_0_insp': return `${insp} >= 1 AND ${vehicle} = 0`
    case 'driver_only': return `${vehicle} = 0 AND ${driver} >= 1`
    case 'insp_neither': return `${insp} >= 1 AND ${vehicle} = 0 AND ${driver} = 0`
    case 'vehicle_0': return `${vehicle} = 0`
    case 'vehicle_1_4': return `${vehicle} BETWEEN 1 AND 4`
    case 'vehicle_5': return `${vehicle} >= 5`
    case 'driver_5': return `${driver} >= 5`
    case 'vehicle_only': return `${vehicle} >= 1 AND ${driver} = 0`
    case 'power_units_1': return `${col('power_units')} = 1`
    case 'power_units_0': return `${col('power_units')} = 0`
    case 'interstate': return `${col('op_type')} = 'A'`
    case 'interstate_insp': return `${col('op_type')} = 'A' AND ${insp} >= 1`
    case 'interstate_100_insp': return `${col('op_type')} = 'A' AND ${col('power_units')} >= 100 AND ${insp} >= 1`
    case 'intrastate_c': return `${col('op_type')} = 'C'`
    case 'intrastate_c_none': return `${col('op_type')} = 'C' AND ${insp} = 0`
    case 'carship_b': return `${col('carship')} = 'B'`
    case 'carship_b_none': return `${col('carship')} = 'B' AND ${insp} = 0`
    case 'carship_c': return carshipHas(col('carship'), 'C')
    case 'carship_b_letter': return carshipHas(col('carship'), 'B')
    case 'carship_c_and_b': return `${carshipHas(col('carship'), 'C')} AND ${carshipHas(col('carship'), 'B')}`
    case 'carship_b_only': return `${carshipHas(col('carship'), 'B')} AND NOT ${carshipHas(col('carship'), 'C')}`
    case 'carship_c_pu_insp': return `${carshipHas(col('carship'), 'C')} AND ${col('power_units')} >= 1 AND ${insp} >= 1`
    case 'carship_b_pu': return `${carshipHas(col('carship'), 'B')} AND ${col('power_units')} >= 1`
    case 'carship_b_insp': return `${carshipHas(col('carship'), 'B')} AND ${insp} >= 1`
    case 'carship_b_pu_insp': return `${carshipHas(col('carship'), 'B')} AND ${col('power_units')} >= 1 AND ${insp} >= 1`
    case 'carship_b_truck_insp': return `${carshipHas(col('carship'), 'B')} AND ${col('truck_units')} >= 1 AND ${insp} >= 1`
    case 'carship_b_only_pu_insp': return `${carshipHas(col('carship'), 'B')} AND NOT ${carshipHas(col('carship'), 'C')} AND ${col('power_units')} >= 1 AND ${insp} >= 1`
    case 'unrated': return `(${col('safety_rating')} IS NULL OR trim(cast(${col('safety_rating')} AS VARCHAR)) = '')`
    case 'crash_any': return `${crash} > 0`
    case 'crash_no_insp': return `${crash} > 0 AND ${insp} = 0`
    case 'history_profile': return historyExists(urls, dot)
    case 'history_no_24': return `${insp} = 0 AND ${historyExists(urls, dot)}`
    case 'no_history_no_24': return `${insp} = 0 AND NOT ${historyExists(urls, dot)}`
    case 'gap_level_3': return `${driver} >= 1 AND ${vehicle} = 0 AND ${historyExists(urls, dot, ` AND h.lvl = 3 AND h.date >= CAST(${historyWindow(urls)} AS INTEGER)`)}`
    case 'neither_level_4': return `${insp} >= 1 AND ${vehicle} = 0 AND ${driver} = 0 AND ${historyExists(urls, dot, ` AND h.lvl = 4 AND h.date >= CAST(${historyWindow(urls)} AS INTEGER)`)}`
    case 'neither_level_9': return `${insp} >= 1 AND ${vehicle} = 0 AND ${driver} = 0 AND ${historyExists(urls, dot, ` AND h.lvl = 9 AND h.date >= CAST(${historyWindow(urls)} AS INTEGER)`)}`
    case 'vehicle_only_level_5': return `${vehicle} >= 1 AND ${driver} = 0 AND ${historyExists(urls, dot, ` AND h.lvl = 5 AND h.date >= CAST(${historyWindow(urls)} AS INTEGER)`)}`
    case 'profile_seen': return roadsideExists(urls, dot)
    case 'profile_unseen': return `NOT ${roadsideExists(urls, dot)}`
    case 'filed_pu_1_9999': return `${col('power_units')} BETWEEN 1 AND 9999`
    case 'filed_pu_ge_10000': return `${col('power_units')} >= 10000`
    case 'filed_bus': return `${col('bus_units')} > 0`
    case 'filed_bus_seen': return `${col('bus_units')} > 0 AND ${roadsideExists(urls, dot)}`
  }
}

export function snapshotPresetHref(id: SnapshotPresetId): { path: string; query: Record<string, string> } {
  return { path: '/', query: { f: '1', preset: id } }
}
