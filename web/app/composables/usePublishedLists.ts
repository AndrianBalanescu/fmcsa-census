import { loadStatsScope, type StatLeaderItem } from '~/composables/useStats'
import {
  getChangeTypeCarrierPage,
  getFilingChangeCarrierPage,
  getInsightKeyCarrierPage,
  getStreakBoards,
  type StreakBoardRow
} from '~/composables/useDuckDB'
import {
  CENSUS_CARGO_KEYS,
  CENSUS_CONTACT_EXTRA_KEYS,
  CENSUS_DRIVER_EXTRA_KEYS,
  CENSUS_EQUIPMENT_KEYS,
  CENSUS_IDENTITY_EXTRA_KEYS
} from '~/composables/useCensusCompanyFields'

export interface PublishedList {
  id: string
  title: string
  detail: string
}

/** Hash ids a visitor can pass around. The hash selects the list. */
export const PUBLISHED_LISTS: PublishedList[] = [
  {
    id: 'fill_changes',
    title: 'Filing changes',
    detail: 'Carriers with a filing-change row in the 24 hours before the latest time in the change ledger. The total is distinct USDOTs, not change rows. A USDOT with no active census row is counted and may be absent from the table.'
  },
  {
    id: 'fleet_count_changes',
    title: 'Fleet count changes',
    detail: 'Active-profile carriers with a power-unit, straight-truck, or bus-unit step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'driver_count_changes',
    title: 'Driver count changes',
    detail: 'Active-profile carriers with a driver, CDL, intrastate-driver, or driver-radius count step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'mileage_changes',
    title: 'Reported mileage changes',
    detail: 'Active-profile carriers with a reported-miles or mileage-year step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'mcs150_date_changes',
    title: 'MCS-150 date changes',
    detail: 'Active-profile carriers with an MCS-150 date step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'operation_changes',
    title: 'Operation and hazmat changes',
    detail: 'Active-profile carriers with an operation, hazmat, or general-freight step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'rating_changes',
    title: 'Safety rating changes',
    detail: 'Active-profile carriers with a safety-rating step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'authority_check_changes',
    title: 'Authority check changes',
    detail: 'Active-profile carriers with a property, passenger, household-goods, private, or enterprise check step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'registration_status_changes',
    title: 'Registration status changes',
    detail: 'Active-profile carriers with a status step or a return from inactive in the retained change ledger. Newest observation first. The total is distinct USDOTs. A carrier that left the active file is not on this list.'
  },
  {
    id: 'company_identity_changes',
    title: 'Company identity changes',
    detail: 'Active-profile carriers with a legal name, DBA, officer, MC, organization, carrier/shipper, classification, DUNS, extra docket, or prior-revoke step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'contact_changes',
    title: 'Contact and address changes',
    detail: 'Active-profile carriers with a physical or mailing address, county, phone, fax, cell, email, or undeliverable-flag step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'cargo_type_changes',
    title: 'Cargo type changes',
    detail: 'Active-profile carriers with a census cargo-type flag or other-cargo description step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'equipment_count_changes',
    title: 'Owned and leased equipment changes',
    detail: 'Active-profile carriers with an owned, term-leased, or trip-leased equipment count step in the retained change ledger. Newest observation first. The total is distinct USDOTs.'
  },
  {
    id: 'largest_fleets',
    title: 'Largest fleets',
    detail: 'Top 100 by reported power units in the compiled insights. The figure is the filed MCS-150 count.'
  },
  {
    id: 'largest_drivers',
    title: 'Largest driver counts',
    detail: 'Top 100 by reported driver count in the compiled insights. The figure is the filed MCS-150 count.'
  },
  {
    id: 'largest_trucks',
    title: 'Largest straight-truck fleets',
    detail: 'Top 100 by reported straight trucks in the compiled insights. The figure is the filed MCS-150 count.'
  },
  {
    id: 'largest_cdl',
    title: 'Largest CDL counts',
    detail: 'Top 100 by reported CDL count in the compiled insights. The figure is the filed MCS-150 count.'
  },
  {
    id: 'most_inspections',
    title: 'Most inspections',
    detail: 'Top 100 by inspection rows in the 24-month safety file.'
  },
  {
    id: 'most_violations',
    title: 'Most violations',
    detail: 'Top 100 by violation rows in the 24-month safety file.'
  },
  {
    id: 'most_crashes',
    title: 'Most crashes',
    detail: 'Top 100 by crash rows in the 24-month safety file.'
  },
  {
    id: 'most_hazmat',
    title: 'Most hazmat inspections',
    detail: 'Top 100 by hazmat inspection rows in the 24-month safety file.'
  },
  {
    id: 'largest_clean_run',
    title: 'Longest clean inspection run',
    detail: 'Top 100 longest runs of consecutive clean inspections in the inspection history file. The value is a run length.'
  },
  {
    id: 'longest_viol_run',
    title: 'Longest violation run',
    detail: 'Top 100 longest runs of consecutive inspections that recorded a violation. The value is a run length.'
  },
  {
    id: 'shared_contact_phone_values',
    title: 'Shared phones',
    detail: 'Distinct active-profile carriers whose phone matches one of the top 100 shared phone values. A carrier on two of those phones is counted once. The total is not the sum of the board counts.'
  },
  {
    id: 'shared_registered_address_values',
    title: 'Shared addresses',
    detail: 'Distinct active-profile carriers whose registered address matches one of the top 100 shared address values. A carrier on two of those addresses is counted once. The total is not the sum of the board counts.'
  },
  {
    id: 'shared_contact_email_values',
    title: 'Shared emails',
    detail: 'Distinct active-profile carriers whose email matches one of the top 100 shared email values. A carrier on two of those emails is counted once. The total is not the sum of the board counts.'
  }
]

const RANKED: Record<string, string> = {
  largest_fleets: 'fleets',
  largest_drivers: 'drivers',
  largest_trucks: 'trucks',
  largest_cdl: 'cdl',
  most_inspections: 'inspections',
  most_violations: 'violations',
  most_crashes: 'crashes',
  most_hazmat: 'hazmat'
}

const SHARED: Record<string, 'insight_phone_key' | 'insight_email_key' | 'insight_address_key'> = {
  shared_contact_phone_values: 'insight_phone_key',
  shared_registered_address_values: 'insight_address_key',
  shared_contact_email_values: 'insight_email_key'
}

const rankedDots = new Map<string, number[]>()
const sharedKeys = new Map<string, string[]>()
let scopeLoaded: Promise<void> | null = null
let streaksLoaded: Promise<void> | null = null

/** Ten list shortcuts for the search-history dialog. Opening one loads that list on the main page. */
const HISTORY_QUICK_IDS = [
  'fill_changes',
  'fleet_count_changes',
  'driver_count_changes',
  'mileage_changes',
  'mcs150_date_changes',
  'operation_changes',
  'rating_changes',
  'authority_check_changes',
  'registration_status_changes',
  'company_identity_changes',
  'contact_changes',
  'cargo_type_changes',
  'equipment_count_changes',
  'largest_fleets',
  'largest_cdl',
  'most_inspections',
  'most_violations',
  'most_crashes',
  'largest_clean_run',
  'longest_viol_run',
  'shared_contact_phone_values',
  'shared_registered_address_values'
]

const CHANGE_TYPE_LISTS: Record<string, string[]> = {
  fleet_count_changes: ['power_units_changed', 'truck_units_changed', 'bus_units_changed'],
  driver_count_changes: ['drivers_changed', 'cdl_drivers_changed', 'intrastate_drivers_changed', ...CENSUS_DRIVER_EXTRA_KEYS.map(key => `${key}_changed`)],
  mileage_changes: ['mcs150_mileage_changed', 'mcs150_mileage_year_changed'],
  mcs150_date_changes: ['mcs150_date_changed'],
  operation_changes: ['op_type_changed', 'hazmat_indicator_changed', 'general_freight_changed'],
  rating_changes: ['safety_rating_changed'],
  authority_check_changes: ['property_chk_changed', 'passenger_chk_changed', 'hhg_chk_changed', 'private_auth_chk_changed', 'enterprise_chk_changed'],
  registration_status_changes: ['status_changed', 'carrier_reactivated'],
  company_identity_changes: ['name_changed', 'dba_changed', 'officer_1_changed', 'officer_2_changed', 'mc_changed', 'business_org_desc_changed', 'carship_changed', ...CENSUS_IDENTITY_EXTRA_KEYS.map(key => `${key}_changed`)],
  contact_changes: ['street_changed', 'city_changed', 'st_changed', 'zip_changed', 'country_changed', 'phone_changed', 'fax_changed', 'cell_phone_changed', 'email_changed', 'mail_street_changed', 'mail_city_changed', 'mail_st_changed', 'mail_zip_changed', 'mail_country_changed', ...CENSUS_CONTACT_EXTRA_KEYS.map(key => `${key}_changed`)],
  cargo_type_changes: CENSUS_CARGO_KEYS.map(key => `${key}_changed`),
  equipment_count_changes: CENSUS_EQUIPMENT_KEYS.map(key => `${key}_changed`)
}

export const HISTORY_QUICK_LISTS: PublishedList[] = HISTORY_QUICK_IDS.map(id => {
  const list = PUBLISHED_LISTS.find(item => item.id === id)
  if (!list) throw new Error(`Missing published list ${id}`)
  return list
})

export function publishedList(id: string): PublishedList | null {
  return PUBLISHED_LISTS.find(list => list.id === id) || null
}

export function publishedListFromHash(hash: string): PublishedList | null {
  const id = decodeURIComponent(hash.replace(/^#/, '').trim())
  return publishedList(id)
}

function dotsOf(rows: Array<StatLeaderItem | StreakBoardRow> | undefined): number[] {
  const dots: number[] = []
  for (const row of rows || []) {
    if (typeof row.dot === 'number' && Number.isSafeInteger(row.dot) && row.dot > 0 && !dots.includes(row.dot)) dots.push(row.dot)
  }
  return dots
}

function loadScope(): Promise<void> {
  if (!scopeLoaded) {
    scopeLoaded = loadStatsScope('ALL').then(scope => {
      for (const [id, key] of Object.entries(RANKED)) rankedDots.set(id, dotsOf(scope[key]))
      for (const id of Object.keys(SHARED)) {
        const board = id.includes('phone') ? 'phones' : id.includes('address') ? 'addresses' : 'emails'
        sharedKeys.set(id, (scope[board] || []).map(row => row.key?.trim() || '').filter(Boolean).slice(0, 100))
      }
    }).catch(err => {
      scopeLoaded = null
      throw err
    })
  }
  return scopeLoaded
}

function loadStreaks(): Promise<void> {
  if (!streaksLoaded) {
    streaksLoaded = getStreakBoards().then(boards => {
      rankedDots.set('largest_clean_run', dotsOf(boards?.clean))
      rankedDots.set('longest_viol_run', dotsOf(boards?.violation))
    }).catch(err => {
      streaksLoaded = null
      throw err
    })
  }
  return streaksLoaded
}

export async function publishedListPage(id: string, offset: number, limit: number): Promise<{ total: number; dots: number[] }> {
  const list = publishedList(id)
  if (!list) throw new Error('Unknown list')
  if (id === 'fill_changes') return getFilingChangeCarrierPage(offset, limit, 1)
  if (CHANGE_TYPE_LISTS[id]) return getChangeTypeCarrierPage(CHANGE_TYPE_LISTS[id], offset, limit)
  if (id === 'largest_clean_run' || id === 'longest_viol_run') {
    await loadStreaks()
    const dots = rankedDots.get(id) || []
    return { total: dots.length, dots: dots.slice(offset, offset + limit) }
  }
  if (SHARED[id]) {
    await loadScope()
    return getInsightKeyCarrierPage(SHARED[id], sharedKeys.get(id) || [], offset, limit)
  }
  await loadScope()
  const dots = rankedDots.get(id) || []
  return { total: dots.length, dots: dots.slice(offset, offset + limit) }
}
