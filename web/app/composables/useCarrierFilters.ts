// Predicate catalog for the carrier desk.
//
// A chip is one predicate on a named column. 0, N, Y, X, and blank stay distinct.
// A 24-month chip reads safety.parquet (731 days). An OOS chip is the order date
// on the filing, never the OOS status letter. allowed_to_operate is not here:
// the bulk profile stores SQL NULL for that column.

import type { DeskAuthority } from '~/stores/deskSettings'
import { carshipLetterLabel } from './useFieldLabels'

export const STATE_CODES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
] as const

export type SortKey =
  | 'carrier' | 'dot' | 'mc' | 'fleet' | 'drivers' | 'cdl'
  | 'add_date' | 'mcs150' | 'safety' | 'crash' | 'filepoints' | 'last_insp'

export interface DeskSort {
  key: SortKey
  direction: 'asc' | 'desc'
}

export const SORT_OPTIONS: { token: string; label: string; sort: DeskSort | null }[] = [
  { token: '', label: 'Relevance', sort: null },
  { token: 'carrier:asc', label: 'Name, A–Z', sort: { key: 'carrier', direction: 'asc' } },
  { token: 'carrier:desc', label: 'Name, Z–A', sort: { key: 'carrier', direction: 'desc' } },
  { token: 'dot:asc', label: 'USDOT, low to high', sort: { key: 'dot', direction: 'asc' } },
  { token: 'dot:desc', label: 'USDOT, high to low', sort: { key: 'dot', direction: 'desc' } },
  { token: 'mc:asc', label: 'MC, low to high', sort: { key: 'mc', direction: 'asc' } },
  { token: 'mc:desc', label: 'MC, high to low', sort: { key: 'mc', direction: 'desc' } },
  { token: 'fleet:desc', label: 'Fleet, largest first', sort: { key: 'fleet', direction: 'desc' } },
  { token: 'fleet:asc', label: 'Fleet, smallest first', sort: { key: 'fleet', direction: 'asc' } },
  { token: 'drivers:desc', label: 'Drivers, most first', sort: { key: 'drivers', direction: 'desc' } },
  { token: 'drivers:asc', label: 'Drivers, fewest first', sort: { key: 'drivers', direction: 'asc' } },
  { token: 'cdl:desc', label: 'CDL, most first', sort: { key: 'cdl', direction: 'desc' } },
  { token: 'cdl:asc', label: 'CDL, fewest first', sort: { key: 'cdl', direction: 'asc' } },
  { token: 'add_date:desc', label: 'Census add date, newest first', sort: { key: 'add_date', direction: 'desc' } },
  { token: 'add_date:asc', label: 'Census add date, oldest first', sort: { key: 'add_date', direction: 'asc' } },
  { token: 'mcs150:desc', label: 'MCS-150 date, newest first', sort: { key: 'mcs150', direction: 'desc' } },
  { token: 'mcs150:asc', label: 'MCS-150 date, oldest first', sort: { key: 'mcs150', direction: 'asc' } },
  { token: 'safety:desc', label: 'Inspections, most first', sort: { key: 'safety', direction: 'desc' } },
  { token: 'safety:asc', label: 'Inspections, fewest first', sort: { key: 'safety', direction: 'asc' } },
  { token: 'crash:desc', label: 'Crashes, most first', sort: { key: 'crash', direction: 'desc' } },
  { token: 'crash:asc', label: 'Crashes, fewest first', sort: { key: 'crash', direction: 'asc' } },
  { token: 'filepoints:desc', label: 'File points, highest first', sort: { key: 'filepoints', direction: 'desc' } },
  { token: 'filepoints:asc', label: 'File points, lowest first', sort: { key: 'filepoints', direction: 'asc' } },
  { token: 'last_insp:desc', label: 'Last inspection, newest first', sort: { key: 'last_insp', direction: 'desc' } },
  { token: 'last_insp:asc', label: 'Last inspection, oldest first', sort: { key: 'last_insp', direction: 'asc' } }
]

const SORT_KEYS = new Set<string>(SORT_OPTIONS.flatMap(option => option.sort ? [option.sort.key] : []))

export function isSortKey(value: string): value is SortKey {
  return SORT_KEYS.has(value)
}

export function sortToken(sort: DeskSort | null): string {
  if (!sort) return ''
  return `${sort.key}:${sort.direction}`
}

export function sortLabel(sort: DeskSort | null): string {
  return SORT_OPTIONS.find(option => option.token === sortToken(sort))?.label ?? 'Relevance'
}

/** Default direction when a column header is clicked onto a new key. */
export function defaultSortDirection(key: SortKey): 'asc' | 'desc' {
  if (key === 'carrier' || key === 'dot' || key === 'mc' || key === 'add_date' || key === 'mcs150') return 'asc'
  return 'desc'
}

export type NumberField =
  | 'power_units' | 'truck_units' | 'bus_units' | 'drivers' | 'total_cdl'
  | 'intrastate_drivers' | 'mcs150_mileage'
  | 'bipd_required_amount' | 'insurance_filings'
  | 'phone_carrier_count' | 'email_carrier_count' | 'address_carrier_count'
  | 'insp_total' | 'driver_insp' | 'vehicle_insp' | 'crash_total' | 'viol_total'

export type FlagField =
  | 'property_chk' | 'passenger_chk' | 'hhg_chk' | 'private_auth_chk' | 'enterprise_chk'
  | 'bipd_insurance_on_file' | 'bond_insurance_on_file' | 'cargo_insurance_on_file'
  | 'hazmat_indicator' | 'general_freight' | 'mcs150_outdated'

export type AuthorityField = 'common_authority_status' | 'contract_authority_status' | 'broker_authority_status'

export type TextField = 'city' | 'zip' | 'country' | 'business_org_desc'

// Vehicle attributes come from carrier_vehicles.parquet: one row per USDOT with
// the NHTSA vPIC values decoded from a VIN seen on that USDOT. A list column on
// that file, not a Census column. Counts are sightings, not fleet units.
export type VehicleListField = 'make' | 'model' | 'trailer_body'
export type VehicleRangeField = 'year' | 'trailer_length'

const VEHICLE_LIST_COLUMN: Record<VehicleListField, string> = {
  make: 'makes',
  model: 'models',
  trailer_body: 'trailer_bodies'
}

const VEHICLE_RANGE_COLUMN: Record<VehicleRangeField, string> = {
  year: 'years',
  trailer_length: 'trailer_lengths'
}

export const TRAILER_LENGTH_MIN = 0
export const TRAILER_LENGTH_MAX = 200

export function vehicleListColumn(field: VehicleListField): string {
  return VEHICLE_LIST_COLUMN[field]
}

export function vehicleRangeColumn(field: VehicleRangeField): string {
  return VEHICLE_RANGE_COLUMN[field]
}

export type CarshipLetter = 'C' | 'S' | 'B' | 'R' | 'F' | 'I' | 'T' | 'blank'

export type CarrierPredicate =
  | { id: 'states'; kind: 'states'; values: string[] }
  | { id: TextField; kind: 'text'; value: string }
  | { id: NumberField; kind: 'range'; field: NumberField; min?: number; max?: number; yearMin?: number; yearMax?: number }
  | { id: 'op'; kind: 'op'; values: Array<'A' | 'B' | 'C' | 'blank'> }
  | { id: 'carship'; kind: 'carship'; values: CarshipLetter[] }
  | { id: AuthorityField; kind: 'authority'; field: AuthorityField; value: 'A' | 'I' | 'blank' }
  | { id: 'any-authority'; kind: 'anyAuthority' }
  | { id: FlagField; kind: 'flag'; field: FlagField; value: 'Y' | 'N' | 'blank' }
  | { id: 'safety_rating'; kind: 'rating'; values: Array<'S' | 'C' | 'U' | 'unrated'> }
  | { id: 'status'; kind: 'status'; values: Array<'A' | 'P'> }
  | { id: 'oos'; kind: 'oos'; value: 'present' | 'absent' }
  | { id: 'add_date' | 'mcs150_date'; kind: 'date'; field: 'add_date' | 'mcs150_date'; op: 'before' | 'after'; day: string }
  | { id: 'last_insp_date' | 'last_crash_date'; kind: 'age'; field: 'last_insp_date' | 'last_crash_date'; op: 'within' | 'older' | 'none'; days?: number }
  | { id: 'vehicle_make' | 'vehicle_model' | 'trailer_body'; kind: 'vehicleList'; field: VehicleListField; values: string[] }
  | { id: 'vehicle_year' | 'trailer_length'; kind: 'vehicleRange'; field: VehicleRangeField; min?: number; max?: number }

export type CatalogEditor =
  | 'states' | 'contains' | 'prefix' | 'exact'
  | 'range' | 'min'
  | 'op' | 'carship' | 'authority' | 'anyAuthority' | 'flag'
  | 'rating' | 'status' | 'oos' | 'date' | 'age'
  | 'vehicle' | 'vehicleRange'

export interface CatalogItem {
  id: CarrierPredicate['id']
  group: string
  label: string
  hint: string
  editor: CatalogEditor
}

export const FILTER_CATALOG: CatalogItem[] = [
  { id: 'states', group: 'Place', label: 'State', hint: 'Census state. One chip, several codes.', editor: 'states' },
  // { id: 'city', group: 'Place', label: 'City', hint: 'City contains this text.', editor: 'contains' },
  // { id: 'zip', group: 'Place', label: 'ZIP', hint: 'ZIP starts with these characters.', editor: 'prefix' },
  // { id: 'country', group: 'Place', label: 'Country', hint: 'Country code, exact.', editor: 'exact' },

  { id: 'power_units', group: 'Fleet on the filing', label: 'Power units', hint: 'Min and max. 0 is a real bound. A blank count stays out.', editor: 'range' },
  { id: 'truck_units', group: 'Fleet on the filing', label: 'Truck units', hint: 'Straight trucks and tractors on the filing. 0 is a real bound.', editor: 'range' },
  { id: 'bus_units', group: 'Fleet on the filing', label: 'Bus units', hint: 'Buses on the filing. 0 is a real bound.', editor: 'range' },
  { id: 'drivers', group: 'Fleet on the filing', label: 'Drivers', hint: 'Total drivers on the filing. 0 is a real bound.', editor: 'range' },
  { id: 'total_cdl', group: 'Fleet on the filing', label: 'CDL', hint: 'CDL drivers on the filing. 0 is a real bound.', editor: 'range' },
  { id: 'intrastate_drivers', group: 'Fleet on the filing', label: 'Intrastate drivers', hint: 'Intrastate drivers on the filing. 0 is a real bound.', editor: 'range' },
  { id: 'mcs150_mileage', group: 'Fleet on the filing', label: 'Reported miles', hint: 'MCS-150 miles for mcs150_mileage_year. Not an odometer. 0 miles stays 0. A year bound uses that stored year. Year 0 is not a calendar year.', editor: 'range' },

  { id: 'op', group: 'Operation', label: 'Operation', hint: 'A interstate. B intrastate hazmat. C intrastate non-hazmat. A blank letter is its own choice.', editor: 'op' },
  { id: 'carship', group: 'Filing', label: 'Company type', hint: 'Census carship letters. A filing can hold several, such as C;B. Match is the letter in that list, not the whole string.', editor: 'carship' },

  { id: 'any-authority', group: 'Authority', label: 'Any active authority', hint: 'Common, contract, or broker letter is A.', editor: 'anyAuthority' },
  { id: 'common_authority_status', group: 'Authority', label: 'Common authority', hint: 'A active, I inactive, or no filing. Blank is not inactive.', editor: 'authority' },
  { id: 'contract_authority_status', group: 'Authority', label: 'Contract authority', hint: 'A active, I inactive, or no filing.', editor: 'authority' },
  { id: 'broker_authority_status', group: 'Authority', label: 'Broker authority', hint: 'A active, I inactive, or no filing.', editor: 'authority' },
  { id: 'property_chk', group: 'Authority', label: 'Property', hint: 'Property checkbox on the authority row. Not a household-goods grant.', editor: 'flag' },
  { id: 'passenger_chk', group: 'Authority', label: 'Passenger', hint: 'Passenger checkbox on the authority row.', editor: 'flag' },
  { id: 'hhg_chk', group: 'Authority', label: 'Household goods', hint: 'Household-goods checkbox. Separate from property.', editor: 'flag' },
  { id: 'private_auth_chk', group: 'Authority', label: 'Private', hint: 'Private-carriage checkbox on the authority row.', editor: 'flag' },
  { id: 'enterprise_chk', group: 'Authority', label: 'Enterprise', hint: 'Enterprise checkbox on the authority row.', editor: 'flag' },

  { id: 'bipd_insurance_on_file', group: 'Insurance', label: 'BIPD on file', hint: 'Yes, No, or not on filing. N is not a blank.', editor: 'flag' },
  { id: 'bond_insurance_on_file', group: 'Insurance', label: 'Bond on file', hint: 'Yes, No, or not on filing.', editor: 'flag' },
  { id: 'cargo_insurance_on_file', group: 'Insurance', label: 'Cargo on file', hint: 'Yes, No, or not on filing.', editor: 'flag' },
  { id: 'bipd_required_amount', group: 'Insurance', label: 'BIPD required amount', hint: 'Minimum dollars on the filing. Blank is not zero.', editor: 'min' },
  { id: 'insurance_filings', group: 'Insurance', label: 'Insurance filings', hint: 'Motus form rows. 0 means the file was read and this DOT has none. Blank means the column is absent.', editor: 'min' },

  { id: 'hazmat_indicator', group: 'Filing', label: 'Hazmat', hint: 'Census hazmat indicator. Yes is Y or X. No is N. Blank stays blank.', editor: 'flag' },
  { id: 'general_freight', group: 'Filing', label: 'General freight', hint: 'Cargo box. Yes is Y or X. No is N.', editor: 'flag' },
  { id: 'safety_rating', group: 'Filing', label: 'Safety rating', hint: 'S satisfactory, C conditional, U unsatisfactory. Unrated is a blank or NONE.', editor: 'rating' },
  { id: 'status', group: 'Filing', label: 'Registration', hint: 'A active or P pending. The profile is already those two.', editor: 'status' },
  { id: 'mcs150_outdated', group: 'Filing', label: 'MCS-150 outdated', hint: 'Yes or No. A missing MCS-150 date is unknown: No excludes it, Not on filing includes it.', editor: 'flag' },
  { id: 'oos', group: 'Filing', label: 'OOS order date', hint: 'An order date is on the filing, or the date is blank. This is not the OOS status letter.', editor: 'oos' },
  { id: 'add_date', group: 'Filing', label: 'Census add date', hint: 'Day the USDOT was added. Not an authority grant.', editor: 'date' },
  { id: 'mcs150_date', group: 'Filing', label: 'MCS-150 date', hint: 'Filing date on or before, or on or after, the chosen day.', editor: 'date' },
  { id: 'business_org_desc', group: 'Filing', label: 'Organization', hint: 'Business organization text contains this.', editor: 'contains' },

  { id: 'insp_total', group: '24-month file', label: 'Inspections', hint: 'Minimum inspections in the 731-day safety file. Within is the newest inspection date.', editor: 'min' },
  { id: 'driver_insp', group: '24-month file', label: 'Driver inspections', hint: 'Levels 1, 2, 3, and 6 in the 731-day file.', editor: 'min' },
  { id: 'vehicle_insp', group: '24-month file', label: 'Vehicle inspections', hint: 'Levels 1, 2, 5, and 6 in the 731-day file.', editor: 'min' },
  { id: 'crash_total', group: '24-month file', label: 'Crashes', hint: 'Minimum crash rows in the 731-day file. Within is the newest crash date.', editor: 'min' },
  { id: 'viol_total', group: '24-month file', label: 'Violations', hint: 'Minimum violation total in the 731-day file.', editor: 'min' },
  { id: 'last_insp_date', group: '24-month file', label: 'Last inspection', hint: 'Newest inspection date in the 731-day file. A missing date is not “older than.”', editor: 'age' },
  { id: 'last_crash_date', group: '24-month file', label: 'Last crash', hint: 'Newest crash date in the 731-day file. A missing date is not “older than.”', editor: 'age' },

  { id: 'phone_carrier_count', group: 'Shared contact', label: 'Shared phone', hint: 'Distinct active DOTs on the same phone. Minimum.', editor: 'min' },
  { id: 'email_carrier_count', group: 'Shared contact', label: 'Shared email', hint: 'Distinct active DOTs on the same email. Minimum.', editor: 'min' },
  { id: 'address_carrier_count', group: 'Shared contact', label: 'Shared address', hint: 'Distinct active DOTs on the same address. Minimum.', editor: 'min' },

  // Vehicle attributes: NHTSA vPIC decode of a VIN seen on the USDOT's roadside rows.
  // A blank means no decoded VIN carried that field, not that the carrier has no such vehicle.
  { id: 'vehicle_make', group: 'Vehicles seen', label: 'Make', hint: 'NHTSA make decoded from a VIN seen on this USDOT. A sighting, not a filed fleet count.', editor: 'vehicle' },
  { id: 'vehicle_model', group: 'Vehicles seen', label: 'Model', hint: 'Make and model from the VIN decode. Pick the make first to shorten the list.', editor: 'vehicle' },
  { id: 'trailer_body', group: 'Vehicles seen', label: 'Trailer body', hint: 'NHTSA trailer body class from the VIN. Dry van is BOX OR VAN ENCLOSED TRAILER, flatbed is FLATBED OR PLATFORM TRAILER. Conestoga is not a class here.', editor: 'vehicle' },
  { id: 'vehicle_year', group: 'Vehicles seen', label: 'Model year', hint: 'Model year decoded from the VIN, 1900 through 2100. A USDOT matches when any decoded VIN falls in the span.', editor: 'vehicleRange' },
  { id: 'trailer_length', group: 'Vehicles seen', label: 'Trailer length', hint: 'Trailer length in feet decoded from the VIN, clamped to 8 through 60. Any trailer on the USDOT in the span matches.', editor: 'vehicleRange' }
]

const CATALOG_BY_ID = new Map(FILTER_CATALOG.map(item => [item.id, item]))

export function catalogItem(id: string): CatalogItem | undefined {
  return CATALOG_BY_ID.get(id as CarrierPredicate['id'])
}

const SAFETY_FIELDS = new Set<string>([
  'insp_total', 'driver_insp', 'vehicle_insp', 'crash_total', 'viol_total',
  'last_insp_date', 'last_crash_date'
])

export function predicateUsesSafety(predicate: CarrierPredicate): boolean {
  if (predicate.kind === 'range') return SAFETY_FIELDS.has(predicate.field)
  if (predicate.kind === 'age') return true
  return false
}

/** True when the predicate reads carrier_vehicles.parquet instead of the census or safety file. */
export function predicateUsesVehicles(predicate: CarrierPredicate): boolean {
  return predicate.kind === 'vehicleList' || predicate.kind === 'vehicleRange'
}

/** Columns the predicate reads. A missing column fails the query instead of matching everyone. */
export function predicateColumns(predicate: CarrierPredicate): { census: string[]; safety: string[]; vehicles: string[] } {
  const none = { census: [] as string[], safety: [] as string[], vehicles: [] as string[] }
  switch (predicate.kind) {
    case 'states': return { census: ['st'], safety: [], vehicles: [] }
    case 'text': return { census: [predicate.id], safety: [], vehicles: [] }
    case 'range': {
      if (predicateUsesSafety(predicate)) return { census: [], safety: [predicate.field], vehicles: [] }
      const census: string[] = []
      if (predicate.min != null || predicate.max != null || predicate.field !== 'mcs150_mileage') census.push(predicate.field)
      if (predicate.field === 'mcs150_mileage' && (predicate.yearMin != null || predicate.yearMax != null)) census.push('mcs150_mileage_year')
      if (!census.length) census.push(predicate.field)
      return { census, safety: [], vehicles: [] }
    }
    case 'op': return { census: ['op_type'], safety: [], vehicles: [] }
    case 'carship': return { census: ['carship'], safety: [], vehicles: [] }
    case 'authority': return { census: [predicate.field], safety: [], vehicles: [] }
    case 'anyAuthority':
      return { census: ['common_authority_status', 'contract_authority_status', 'broker_authority_status'], safety: [], vehicles: [] }
    case 'flag': return { census: [predicate.field], safety: [], vehicles: [] }
    case 'rating': return { census: ['safety_rating'], safety: [], vehicles: [] }
    case 'status': return { census: ['status'], safety: [], vehicles: [] }
    case 'oos': return { census: ['oos_date'], safety: [], vehicles: [] }
    case 'date': return { census: [predicate.field], safety: [], vehicles: [] }
    case 'age': return { census: [], safety: [predicate.field], vehicles: [] }
    case 'vehicleList': return { census: [], safety: [], vehicles: [vehicleListColumn(predicate.field)] }
    case 'vehicleRange': return { census: [], safety: [], vehicles: [vehicleRangeColumn(predicate.field)] }
  }
  return none
}

export function missingPredicateColumns(
  predicates: CarrierPredicate[],
  census: Set<string>,
  safety: Set<string>
): string[] {
  const missing: string[] = []
  for (const predicate of predicates) {
    const need = predicateColumns(predicate)
    for (const column of need.census) if (!census.has(column)) missing.push(column)
    for (const column of need.safety) if (!safety.has(column)) missing.push(column)
  }
  return [...new Set(missing)]
}

/** carrier_vehicles.parquet columns the vehicle predicates read. Missing must fail, never match everyone. */
export function missingVehicleColumns(predicates: CarrierPredicate[], vehicles: Set<string>): string[] {
  const missing: string[] = []
  for (const predicate of predicates) {
    for (const column of predicateColumns(predicate).vehicles) if (!vehicles.has(column)) missing.push(column)
  }
  return [...new Set(missing)]
}

const OP_LABEL: Record<string, string> = {
  A: 'Interstate',
  B: 'Intrastate · Hazmat',
  C: 'Intrastate · Non-Hazmat',
  blank: 'blank letter'
}

const RATING_LABEL: Record<string, string> = {
  S: 'Satisfactory',
  C: 'Conditional',
  U: 'Unsatisfactory',
  unrated: 'Unrated'
}

const FLAG_WORD: Record<string, string> = { Y: 'Yes', N: 'No', blank: 'Not on filing' }
const LETTER_WORD: Record<string, string> = { A: 'Active', I: 'Inactive', blank: 'No filing' }

function catalogLabel(id: string): string {
  return catalogItem(id)?.label ?? id
}

export function predicateLabel(predicate: CarrierPredicate): string {
  switch (predicate.kind) {
    case 'states': return `State ${predicate.values.join(' ')}`
    case 'text': {
      const name = catalogLabel(predicate.id)
      if (predicate.id === 'zip') return `ZIP ${predicate.value}`
      if (predicate.id === 'country') return `Country ${predicate.value}`
      if (predicate.id === 'city') return `City ${predicate.value}`
      return `${name} ${predicate.value}`
    }
    case 'range': {
      const name = catalogLabel(predicate.field)
      const min = predicate.min
      const max = predicate.max
      let miles = name
      if (min != null && max != null) miles = `${name} ${min}–${max}`
      else if (min != null) miles = `${name} ≥ ${min}`
      else if (max != null) miles = `${name} ≤ ${max}`
      else if (predicate.field !== 'mcs150_mileage') miles = name
      else miles = ''
      const years = yearSpan(predicate.yearMin, predicate.yearMax)
      if (miles && years) return `${miles} · year ${years}`
      if (years) return `Reported miles year ${years}`
      return miles || name
    }
    case 'op': {
      const parts = predicate.values.map(value => value === 'blank' ? 'blank' : `${value} · ${OP_LABEL[value]}`)
      return `Op ${parts.join(', ')}`
    }
    case 'carship': {
      const parts = predicate.values.map(value => value === 'blank' ? 'Not on filing' : carshipLetterLabel(value))
      return `Type ${parts.join(', ')}`
    }
    case 'authority': return `${catalogLabel(predicate.field)} · ${LETTER_WORD[predicate.value]}`
    case 'anyAuthority': return 'Any active authority'
    case 'flag': return `${catalogLabel(predicate.field)} · ${FLAG_WORD[predicate.value]}`
    case 'rating': return `Rating ${predicate.values.map(value => RATING_LABEL[value]).join(', ')}`
    case 'status': return `Registration ${predicate.values.join(' ')}`
    case 'oos': return predicate.value === 'present' ? 'OOS order date' : 'No OOS order date'
    case 'date': {
      const name = predicate.field === 'add_date' ? 'Added' : 'MCS-150'
      const iso = `${predicate.day.slice(0, 4)}-${predicate.day.slice(4, 6)}-${predicate.day.slice(6, 8)}`
      return predicate.op === 'before' ? `${name} on or before ${iso}` : `${name} on or after ${iso}`
    }
    case 'age': {
      const name = predicate.field === 'last_insp_date' ? 'Last inspection' : 'Last crash'
      if (predicate.op === 'none') return `${name} none in 24 mo`
      if (predicate.op === 'within') return `${name} within ${predicate.days}d`
      return `${name} older than ${predicate.days}d`
    }
    case 'vehicleList': {
      const name = predicate.field === 'make' ? 'Make' : predicate.field === 'model' ? 'Model' : 'Trailer body'
      const values = predicate.values.map(value => trailerBodyLabel(predicate.field, value))
      return `${name} ${values.join(', ')}`
    }
    case 'vehicleRange': {
      const name = predicate.field === 'year' ? 'Model year' : 'Trailer length'
      const span = yearSpan(predicate.min, predicate.max)
      return predicate.field === 'trailer_length' && span ? `Trailer ${span} ft` : `${name} ${span}`.trim()
    }
  }
}

/** Friendly words for the NHTSA trailer body class. Unknown values stay as they came. */
const TRAILER_BODY_WORD: Record<string, string> = {
  'BOX OR VAN ENCLOSED TRAILER': 'Dry van',
  'FLATBED OR PLATFORM TRAILER': 'Flatbed',
  'TANK TRAILER': 'Tank',
  'GRAIN, CHIP, OR GRAVEL TRAILER': 'Grain, chip, or gravel',
  'INTERMODAL CONTAINER CHASSIS OR TRAILER': 'Intermodal chassis'
}

function trailerBodyLabel(field: VehicleListField, value: string): string {
  return field === 'trailer_body' ? (TRAILER_BODY_WORD[value] ?? value) : value
}

export function trailerBodyWord(value: string): string {
  return TRAILER_BODY_WORD[value] ?? value
}

function yearSpan(min?: number, max?: number): string {
  if (min != null && max != null) return min === max ? String(min) : `${min}–${max}`
  if (min != null) return `≥ ${min}`
  if (max != null) return `≤ ${max}`
  return ''
}

export interface FilterDraft {
  text: string
  states: string[]
  min: string
  max: string
  yearMin: string
  yearMax: string
  op: Array<'A' | 'B' | 'C' | 'blank'>
  carship: CarshipLetter[]
  letter: '' | 'A' | 'I' | 'blank'
  flag: '' | 'Y' | 'N' | 'blank'
  rating: Array<'S' | 'C' | 'U' | 'unrated'>
  status: Array<'A' | 'P'>
  oos: '' | 'present' | 'absent'
  dateOp: 'before' | 'after'
  day: string
  ageOp: 'within' | 'older' | 'none'
  days: string
  vehicleValues: string[]
}

export function emptyDraft(): FilterDraft {
  return {
    text: '',
    states: [],
    min: '',
    max: '',
    yearMin: '',
    yearMax: '',
    op: [],
    carship: [],
    letter: '',
    flag: '',
    rating: [],
    status: [],
    oos: '',
    dateOp: 'before',
    day: '',
    ageOp: 'within',
    days: '90',
    vehicleValues: []
  }
}

export function draftFromPredicate(predicate: CarrierPredicate): FilterDraft {
  const draft = emptyDraft()
  switch (predicate.kind) {
    case 'states':
      draft.states = [...predicate.values]
      break
    case 'text':
      draft.text = predicate.value
      break
    case 'range':
      if (predicate.min != null) draft.min = String(predicate.min)
      if (predicate.max != null) draft.max = String(predicate.max)
      if (predicate.yearMin != null) draft.yearMin = String(predicate.yearMin)
      if (predicate.yearMax != null) draft.yearMax = String(predicate.yearMax)
      break
    case 'op':
      draft.op = [...predicate.values]
      break
    case 'carship':
      draft.carship = [...predicate.values]
      break
    case 'authority':
      draft.letter = predicate.value
      break
    case 'flag':
      draft.flag = predicate.value
      break
    case 'rating':
      draft.rating = [...predicate.values]
      break
    case 'status':
      draft.status = [...predicate.values]
      break
    case 'oos':
      draft.oos = predicate.value
      break
    case 'date':
      draft.dateOp = predicate.op
      draft.day = `${predicate.day.slice(0, 4)}-${predicate.day.slice(4, 6)}-${predicate.day.slice(6, 8)}`
      break
    case 'age':
      draft.ageOp = predicate.op
      if (predicate.days != null) draft.days = String(predicate.days)
      break
    case 'anyAuthority':
      break
    case 'vehicleList':
      draft.vehicleValues = [...predicate.values]
      break
    case 'vehicleRange':
      if (predicate.min != null) draft.min = String(predicate.min)
      if (predicate.max != null) draft.max = String(predicate.max)
      break
  }
  return draft
}

/** Blank is unset. A 4-digit year from 1900 through 2100 is a bound. Anything else is invalid. */
function parseYear(raw: string): number | undefined | null {
  const text = raw.trim()
  if (!text) return undefined
  if (!/^\d{4}$/.test(text)) return null
  const year = Number(text)
  if (year < 1900 || year > 2100) return null
  return year
}

function parseBound(raw: string): number | undefined {
  const text = raw.trim()
  if (!text) return undefined
  const value = Number(text)
  if (!Number.isFinite(value)) return undefined
  const whole = Math.trunc(value)
  if (!Number.isSafeInteger(whole) || whole < 0) return undefined
  return whole
}

/** "Within N days" is capped at 100 years. A larger shared-link value would move the UTC cutoff outside the JavaScript date range and throw instead of filtering. A huge within is truthfully every row, so the cap reads it as 100 years rather than rejecting the link. */
export const MAX_AGE_DAYS = 36500

function parseAgeDays(raw: string): number | undefined {
  const days = parseBound(raw)
  return days == null ? undefined : Math.min(days, MAX_AGE_DAYS)
}

function parseDay(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return null
  return `${match[1]}${match[2]}${match[3]}`
}

function cleanText(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 80)
}

/** A decoded make, model, or body class is uppercase as NHTSA writes it. Blank is dropped, never a wildcard. */
function cleanVehicleValue(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 80)
}

// Pipe is the list separator in the desk URL. It is absent from every decoded make,
// model, and body class in the published generation; a comma is not (TIMPTE, INC).
export const VEHICLE_PARAM_SEP = '|'

function splitVehicleValues(raw: string): string[] {
  return [...new Set(raw.split(VEHICLE_PARAM_SEP).map(value => cleanVehicleValue(value)).filter(Boolean))].slice(0, 50)
}

export function predicateFromDraft(item: CatalogItem, draft: FilterDraft): CarrierPredicate | null {
  switch (item.editor) {
    case 'states': {
      const values = draft.states.filter((code): code is typeof STATE_CODES[number] =>
        (STATE_CODES as readonly string[]).includes(code))
      if (!values.length) return null
      return { id: 'states', kind: 'states', values }
    }
    case 'contains':
    case 'prefix':
    case 'exact': {
      let value = cleanText(draft.text)
      if (item.id === 'zip') value = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
      if (item.id === 'country') value = value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2)
      if (!value) return null
      if (item.id !== 'city' && item.id !== 'zip' && item.id !== 'country' && item.id !== 'business_org_desc') return null
      return { id: item.id, kind: 'text', value }
    }
    case 'range':
    case 'min': {
      const min = parseBound(draft.min)
      const max = parseBound(draft.max)
      if (min != null && max != null && min > max) return null
      const field = item.id as NumberField
      if (field !== 'mcs150_mileage') {
        if (min == null && max == null) return null
        return { id: field, kind: 'range', field, min, max }
      }
      const yearMin = parseYear(draft.yearMin)
      const yearMax = parseYear(draft.yearMax)
      if (yearMin === null || yearMax === null) return null
      if (yearMin != null && yearMax != null && yearMin > yearMax) return null
      if (min == null && max == null && yearMin == null && yearMax == null) return null
      return { id: field, kind: 'range', field, min, max, yearMin, yearMax }
    }
    case 'op': {
      const values = draft.op.filter((value): value is 'A' | 'B' | 'C' | 'blank' =>
        value === 'A' || value === 'B' || value === 'C' || value === 'blank')
      if (!values.length) return null
      return { id: 'op', kind: 'op', values }
    }
    case 'carship': {
      const allowed: CarshipLetter[] = ['C', 'S', 'B', 'R', 'F', 'I', 'T', 'blank']
      const values = draft.carship.filter((value): value is CarshipLetter => allowed.includes(value))
      if (!values.length) return null
      return { id: 'carship', kind: 'carship', values }
    }
    case 'authority': {
      if (draft.letter !== 'A' && draft.letter !== 'I' && draft.letter !== 'blank') return null
      const field = item.id as AuthorityField
      return { id: field, kind: 'authority', field, value: draft.letter }
    }
    case 'anyAuthority':
      return { id: 'any-authority', kind: 'anyAuthority' }
    case 'flag': {
      if (draft.flag !== 'Y' && draft.flag !== 'N' && draft.flag !== 'blank') return null
      const field = item.id as FlagField
      return { id: field, kind: 'flag', field, value: draft.flag }
    }
    case 'rating': {
      const values = draft.rating.filter((value): value is 'S' | 'C' | 'U' | 'unrated' =>
        value === 'S' || value === 'C' || value === 'U' || value === 'unrated')
      if (!values.length) return null
      return { id: 'safety_rating', kind: 'rating', values }
    }
    case 'status': {
      const values = draft.status.filter((value): value is 'A' | 'P' => value === 'A' || value === 'P')
      if (!values.length) return null
      return { id: 'status', kind: 'status', values }
    }
    case 'oos':
      if (draft.oos !== 'present' && draft.oos !== 'absent') return null
      return { id: 'oos', kind: 'oos', value: draft.oos }
    case 'date': {
      const day = parseDay(draft.day)
      if (!day) return null
      if (item.id !== 'add_date' && item.id !== 'mcs150_date') return null
      return { id: item.id, kind: 'date', field: item.id, op: draft.dateOp, day }
    }
    case 'age': {
      if (item.id !== 'last_insp_date' && item.id !== 'last_crash_date') return null
      if (draft.ageOp === 'none') return { id: item.id, kind: 'age', field: item.id, op: 'none' }
      const days = parseAgeDays(draft.days)
      if (days == null) return null
      return { id: item.id, kind: 'age', field: item.id, op: draft.ageOp, days }
    }
    case 'vehicle': {
      const field = item.id === 'trailer_body' ? 'trailer_body' : item.id === 'vehicle_model' ? 'model' : 'make'
      const values = [...new Set(draft.vehicleValues.map(value => cleanVehicleValue(value)).filter(Boolean))].slice(0, 50)
      if (!values.length) return null
      const id = field === 'make' ? 'vehicle_make' : field === 'model' ? 'vehicle_model' : 'trailer_body'
      return { id, kind: 'vehicleList', field, values }
    }
    case 'vehicleRange': {
      const field = item.id === 'trailer_length' ? 'trailer_length' : 'year'
      const min = parseBound(draft.min)
      const max = parseBound(draft.max)
      if (min != null && max != null && min > max) return null
      if (field === 'year') {
        if ((min != null && (min < 1900 || min > 2100)) || (max != null && (max < 1900 || max > 2100))) return null
        if (min == null && max == null) return null
        return { id: 'vehicle_year', kind: 'vehicleRange', field: 'year', min, max }
      }
      const bound = (value: number | undefined) => value == null ? undefined : Math.min(value, TRAILER_LENGTH_MAX)
      const low = bound(min)
      const high = bound(max)
      if (low == null && high == null) return null
      if (low != null && high != null && low > high) return null
      return { id: 'trailer_length', kind: 'vehicleRange', field: 'trailer_length', min: low, max: high }
    }
  }
}

export function upsertPredicate(list: CarrierPredicate[], next: CarrierPredicate): CarrierPredicate[] {
  const without = list.filter(predicate => predicate.id !== next.id)
  return [...without, next]
}

export function defaultPredicates(settings: {
  authority: DeskAuthority
  hazmat: boolean
  oos: boolean
}): CarrierPredicate[] {
  const list: CarrierPredicate[] = []
  if (settings.authority === 'any') list.push({ id: 'any-authority', kind: 'anyAuthority' })
  else if (settings.authority === 'common') list.push({ id: 'common_authority_status', kind: 'authority', field: 'common_authority_status', value: 'A' })
  else if (settings.authority === 'contract') list.push({ id: 'contract_authority_status', kind: 'authority', field: 'contract_authority_status', value: 'A' })
  else if (settings.authority === 'broker') list.push({ id: 'broker_authority_status', kind: 'authority', field: 'broker_authority_status', value: 'A' })
  if (settings.hazmat) list.push({ id: 'hazmat_indicator', kind: 'flag', field: 'hazmat_indicator', value: 'Y' })
  if (settings.oos) list.push({ id: 'oos', kind: 'oos', value: 'present' })
  return list
}

const PARAM_ROOTS = new Set<string>([
  'st', 'city', 'zip', 'country', 'business_org_desc',
  'power_units', 'truck_units', 'bus_units', 'drivers', 'total_cdl', 'intrastate_drivers', 'mcs150_mileage', 'mcs150_mileage_year',
  'op_type', 'carship', 'authority',
  'common_authority_status', 'contract_authority_status', 'broker_authority_status',
  'property_chk', 'passenger_chk', 'hhg_chk', 'private_auth_chk', 'enterprise_chk',
  'bipd_insurance_on_file', 'bond_insurance_on_file', 'cargo_insurance_on_file',
  'bipd_required_amount', 'insurance_filings',
  'hazmat_indicator', 'general_freight', 'safety_rating', 'status', 'mcs150_outdated',
  'oos_date', 'add_date', 'mcs150_date',
  'insp_total', 'driver_insp', 'vehicle_insp', 'crash_total', 'viol_total',
  'last_insp', 'last_crash',
  'phone_carrier_count', 'email_carrier_count', 'address_carrier_count',
  'vehicle_make', 'vehicle_model', 'trailer_body', 'vehicle_year', 'trailer_length'
])

export function isDeskFilterParam(name: string): boolean {
  if (name === 'f' || name === 'sort' || name === 'order' || name === 'preset' || name === 'avg' || name === 'gap' || name === 'gapv' || name === 'run' || name === 'runv') return true
  const root = name.split('.')[0]
  return !!root && PARAM_ROOTS.has(root) && name !== root || PARAM_ROOTS.has(name)
}

function setParam(params: Record<string, string>, key: string, value: string) {
  params[key] = value
}

function encodeNumber(params: Record<string, string>, field: string, min?: number, max?: number) {
  if (min != null) params[`${field}.gte`] = String(min)
  if (max != null) params[`${field}.lte`] = String(max)
}

export function encodeDeskQuery(predicates: CarrierPredicate[], sort: DeskSort | null): Record<string, string> {
  const params: Record<string, string> = { f: predicates.length ? '1' : '0' }
  for (const predicate of predicates) {
    switch (predicate.kind) {
      case 'states':
        setParam(params, 'st.in', predicate.values.join(','))
        break
      case 'text':
        if (predicate.id === 'city') params['city.contains'] = predicate.value
        else if (predicate.id === 'zip') params['zip.prefix'] = predicate.value
        else if (predicate.id === 'country') params['country.ieq'] = predicate.value
        else params['business_org_desc.contains'] = predicate.value
        break
      case 'range':
        encodeNumber(params, predicate.field, predicate.min, predicate.max)
        if (predicate.field === 'mcs150_mileage') encodeNumber(params, 'mcs150_mileage_year', predicate.yearMin, predicate.yearMax)
        break
      case 'op': {
        const letters = predicate.values.filter(value => value !== 'blank')
        if (letters.length) params['op_type.in'] = letters.join(',')
        if (predicate.values.includes('blank')) params['op_type.null'] = 'true'
        break
      }
      case 'carship': {
        const letters = predicate.values.filter(value => value !== 'blank')
        if (letters.length) params['carship.has'] = letters.join(',')
        if (predicate.values.includes('blank')) params['carship.null'] = 'true'
        break
      }
      case 'authority':
        if (predicate.value === 'blank') params[`${predicate.field}.null`] = 'true'
        else params[predicate.field] = predicate.value
        break
      case 'anyAuthority':
        params.authority = 'any'
        break
      case 'flag':
        if (predicate.value === 'blank') params[`${predicate.field}.null`] = 'true'
        else params[predicate.field] = predicate.value
        break
      case 'rating': {
        const letters = predicate.values.filter(value => value !== 'unrated')
        if (letters.length) params['safety_rating.in'] = letters.join(',')
        if (predicate.values.includes('unrated')) params['safety_rating.null'] = 'true'
        break
      }
      case 'status':
        params['status.in'] = predicate.values.join(',')
        break
      case 'oos':
        if (predicate.value === 'present') params['oos_date.present'] = '1'
        else params['oos_date.null'] = 'true'
        break
      case 'date':
        params[`${predicate.field}.${predicate.op}`] = predicate.day
        break
      case 'age': {
        const root = predicate.field === 'last_insp_date' ? 'last_insp' : 'last_crash'
        if (predicate.op === 'none') params[`${root}.none`] = '1'
        else params[`${root}.${predicate.op}`] = String(predicate.days ?? 0)
        break
      }
      case 'vehicleList': {
        const root = predicate.field === 'make' ? 'vehicle_make' : predicate.field === 'model' ? 'vehicle_model' : 'trailer_body'
        params[`${root}.in`] = predicate.values.join(VEHICLE_PARAM_SEP)
        break
      }
      case 'vehicleRange': {
        const root = predicate.field === 'year' ? 'vehicle_year' : 'trailer_length'
        encodeNumber(params, root, predicate.min, predicate.max)
        break
      }
    }
  }
  if (sort) {
    params.sort = sort.key
    params.order = sort.direction
  }
  return params
}

export function predicateCacheKey(predicates: CarrierPredicate[]): string {
  const params = encodeDeskQuery(predicates, null)
  return Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('&')
}

function param(params: URLSearchParams, name: string): string {
  return (params.get(name) || '').trim()
}

function numberParam(params: URLSearchParams, name: string): number | undefined {
  const raw = param(params, name)
  if (!raw) return undefined
  return parseBound(raw)
}

function ageDaysParam(params: URLSearchParams, name: string): number | undefined {
  const raw = param(params, name)
  if (!raw) return undefined
  return parseAgeDays(raw)
}

function decodeRange(params: URLSearchParams, field: NumberField): CarrierPredicate | null {
  const min = numberParam(params, `${field}.gte`)
  const max = numberParam(params, `${field}.lte`)
  if (min == null && max == null) return null
  if (min != null && max != null && min > max) return null
  return { id: field, kind: 'range', field, min, max }
}

function decodeYearParam(params: URLSearchParams, name: string): number | undefined {
  const raw = param(params, name)
  if (!raw) return undefined
  const year = parseYear(raw)
  return year == null ? undefined : year
}

function decodeMileage(params: URLSearchParams): CarrierPredicate | null {
  const min = numberParam(params, 'mcs150_mileage.gte')
  const max = numberParam(params, 'mcs150_mileage.lte')
  const yearMin = decodeYearParam(params, 'mcs150_mileage_year.gte')
  const yearMax = decodeYearParam(params, 'mcs150_mileage_year.lte')
  if (min == null && max == null && yearMin == null && yearMax == null) return null
  if (min != null && max != null && min > max) return null
  if (yearMin != null && yearMax != null && yearMin > yearMax) return null
  return { id: 'mcs150_mileage', kind: 'range', field: 'mcs150_mileage', min, max, yearMin, yearMax }
}

const NUMBER_FIELDS: NumberField[] = [
  'power_units', 'truck_units', 'bus_units', 'drivers', 'total_cdl', 'intrastate_drivers', 'mcs150_mileage',
  'bipd_required_amount', 'insurance_filings',
  'phone_carrier_count', 'email_carrier_count', 'address_carrier_count',
  'insp_total', 'driver_insp', 'vehicle_insp', 'crash_total', 'viol_total'
]

const FLAG_FIELDS: FlagField[] = [
  'property_chk', 'passenger_chk', 'hhg_chk', 'private_auth_chk', 'enterprise_chk',
  'bipd_insurance_on_file', 'bond_insurance_on_file', 'cargo_insurance_on_file',
  'hazmat_indicator', 'general_freight', 'mcs150_outdated'
]

const AUTHORITY_FIELDS: AuthorityField[] = [
  'common_authority_status', 'contract_authority_status', 'broker_authority_status'
]

export function decodePredicates(params: URLSearchParams): CarrierPredicate[] {
  const list: CarrierPredicate[] = []
  const states = param(params, 'st.in').toUpperCase().split(',').map(code => code.trim()).filter((code): code is typeof STATE_CODES[number] =>
    (STATE_CODES as readonly string[]).includes(code))
  if (states.length) list.push({ id: 'states', kind: 'states', values: states })

  const city = cleanText(param(params, 'city.contains'))
  if (city) list.push({ id: 'city', kind: 'text', value: city })
  const zip = cleanText(param(params, 'zip.prefix')).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (zip) list.push({ id: 'zip', kind: 'text', value: zip })
  const country = cleanText(param(params, 'country.ieq')).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2)
  if (country) list.push({ id: 'country', kind: 'text', value: country })
  const org = cleanText(param(params, 'business_org_desc.contains'))
  if (org) list.push({ id: 'business_org_desc', kind: 'text', value: org })

  for (const field of NUMBER_FIELDS) {
    if (field === 'mcs150_mileage') {
      const mileage = decodeMileage(params)
      if (mileage) list.push(mileage)
      continue
    }
    const range = decodeRange(params, field)
    if (range) list.push(range)
  }

  const opLetters = param(params, 'op_type.in').toUpperCase().split(',').map(value => value.trim()).filter((value): value is 'A' | 'B' | 'C' =>
    value === 'A' || value === 'B' || value === 'C')
  const opValues: Array<'A' | 'B' | 'C' | 'blank'> = [...opLetters]
  if (param(params, 'op_type.null') === 'true') opValues.push('blank')
  if (opValues.length) list.push({ id: 'op', kind: 'op', values: opValues })

  const carshipLetters = param(params, 'carship.has').toUpperCase().split(',').map(value => value.trim()).filter((value): value is Exclude<CarshipLetter, 'blank'> =>
    value === 'C' || value === 'S' || value === 'B' || value === 'R' || value === 'F' || value === 'I' || value === 'T')
  const carshipValues: CarshipLetter[] = [...carshipLetters]
  if (param(params, 'carship.null') === 'true') carshipValues.push('blank')
  if (carshipValues.length) list.push({ id: 'carship', kind: 'carship', values: carshipValues })

  if (param(params, 'authority') === 'any') list.push({ id: 'any-authority', kind: 'anyAuthority' })
  for (const field of AUTHORITY_FIELDS) {
    if (param(params, `${field}.null`) === 'true') list.push({ id: field, kind: 'authority', field, value: 'blank' })
    else if (param(params, field) === 'A' || param(params, field) === 'I') {
      list.push({ id: field, kind: 'authority', field, value: param(params, field) as 'A' | 'I' })
    }
  }
  for (const field of FLAG_FIELDS) {
    if (param(params, `${field}.null`) === 'true') list.push({ id: field, kind: 'flag', field, value: 'blank' })
    else if (param(params, field) === 'Y' || param(params, field) === 'N') {
      list.push({ id: field, kind: 'flag', field, value: param(params, field) as 'Y' | 'N' })
    }
  }

  const ratings = param(params, 'safety_rating.in').toUpperCase().split(',').map(value => value.trim()).filter((value): value is 'S' | 'C' | 'U' =>
    value === 'S' || value === 'C' || value === 'U')
  const ratingValues: Array<'S' | 'C' | 'U' | 'unrated'> = [...ratings]
  if (param(params, 'safety_rating.null') === 'true') ratingValues.push('unrated')
  if (ratingValues.length) list.push({ id: 'safety_rating', kind: 'rating', values: ratingValues })

  const statuses = param(params, 'status.in').toUpperCase().split(',').map(value => value.trim()).filter((value): value is 'A' | 'P' =>
    value === 'A' || value === 'P')
  if (statuses.length) list.push({ id: 'status', kind: 'status', values: statuses })

  if (param(params, 'oos_date.present') === '1') list.push({ id: 'oos', kind: 'oos', value: 'present' })
  else if (param(params, 'oos_date.null') === 'true') list.push({ id: 'oos', kind: 'oos', value: 'absent' })

  for (const field of ['add_date', 'mcs150_date'] as const) {
    const before = param(params, `${field}.before`)
    const after = param(params, `${field}.after`)
    const day = /^\d{8}$/.test(before) ? before : (/^\d{8}$/.test(after) ? after : '')
    if (!day) continue
    list.push({ id: field, kind: 'date', field, op: /^\d{8}$/.test(before) ? 'before' : 'after', day })
  }

  for (const field of ['last_insp_date', 'last_crash_date'] as const) {
    const root = field === 'last_insp_date' ? 'last_insp' : 'last_crash'
    if (param(params, `${root}.none`) === '1') {
      list.push({ id: field, kind: 'age', field, op: 'none' })
      continue
    }
    const within = ageDaysParam(params, `${root}.within`)
    if (within != null) {
      list.push({ id: field, kind: 'age', field, op: 'within', days: within })
      continue
    }
    const older = ageDaysParam(params, `${root}.older`)
    if (older != null) list.push({ id: field, kind: 'age', field, op: 'older', days: older })
  }

  const make = splitVehicleValues(param(params, 'vehicle_make.in'))
  if (make.length) list.push({ id: 'vehicle_make', kind: 'vehicleList', field: 'make', values: make })
  const model = splitVehicleValues(param(params, 'vehicle_model.in'))
  if (model.length) list.push({ id: 'vehicle_model', kind: 'vehicleList', field: 'model', values: model })
  const bodies = splitVehicleValues(param(params, 'trailer_body.in'))
  if (bodies.length) list.push({ id: 'trailer_body', kind: 'vehicleList', field: 'trailer_body', values: bodies })

  const yearMin = decodeYearParam(params, 'vehicle_year.gte')
  const yearMax = decodeYearParam(params, 'vehicle_year.lte')
  if ((yearMin != null || yearMax != null) && !(yearMin != null && yearMax != null && yearMin > yearMax)) {
    list.push({ id: 'vehicle_year', kind: 'vehicleRange', field: 'year', min: yearMin, max: yearMax })
  }
  const lenMin = numberParam(params, 'trailer_length.gte')
  const lenMax = numberParam(params, 'trailer_length.lte')
  const clampLen = (value: number | undefined) => value == null ? undefined : Math.min(value, TRAILER_LENGTH_MAX)
  const lowLen = clampLen(lenMin)
  const highLen = clampLen(lenMax)
  if ((lowLen != null || highLen != null) && !(lowLen != null && highLen != null && lowLen > highLen)) {
    list.push({ id: 'trailer_length', kind: 'vehicleRange', field: 'trailer_length', min: lowLen, max: highLen })
  }

  return list
}

export function decodeSort(params: URLSearchParams): DeskSort | null {
  const key = param(params, 'sort')
  if (!isSortKey(key)) return null
  return { key, direction: param(params, 'order') === 'asc' ? 'asc' : 'desc' }
}

export const CARSHIP_CHOICES = [
  { value: 'C' as const, label: 'Carrier' },
  { value: 'B' as const, label: 'Broker' },
  { value: 'S' as const, label: 'Shipper' },
  { value: 'F' as const, label: 'Freight forwarder' },
  { value: 'I' as const, label: 'Intermodal equipment' },
  { value: 'T' as const, label: 'Cargo tank' },
  { value: 'R' as const, label: 'Registrant' },
  { value: 'blank' as const, label: 'Not on filing' }
]

export const OP_CHOICES = [
  { value: 'A' as const, label: 'A · Interstate' },
  { value: 'B' as const, label: 'B · Intrastate hazmat' },
  { value: 'C' as const, label: 'C · Intrastate non-hazmat' },
  { value: 'blank' as const, label: 'Blank letter' }
]

export const FLAG_CHOICES = [
  { value: 'Y' as const, label: 'Yes' },
  { value: 'N' as const, label: 'No' },
  { value: 'blank' as const, label: 'Not on filing' }
]

export const LETTER_CHOICES = [
  { value: 'A' as const, label: 'Active' },
  { value: 'I' as const, label: 'Inactive' },
  { value: 'blank' as const, label: 'No filing' }
]

export const RATING_CHOICES = [
  { value: 'S' as const, label: 'Satisfactory' },
  { value: 'C' as const, label: 'Conditional' },
  { value: 'U' as const, label: 'Unsatisfactory' },
  { value: 'unrated' as const, label: 'Unrated' }
]

export const STATUS_CHOICES = [
  { value: 'A' as const, label: 'A · Active' },
  { value: 'P' as const, label: 'P · Pending' }
]

export const AGE_CHOICES = [
  { value: 'within' as const, label: 'Within' },
  { value: 'older' as const, label: 'Older than' },
  { value: 'none' as const, label: 'None in 24 mo' }
]
