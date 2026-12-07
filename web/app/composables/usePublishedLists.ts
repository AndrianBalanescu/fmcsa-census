import { loadStatsScope, type StatLeaderItem } from '~/composables/useStats'
import {
  getFilingChangeCarrierPage,
  getInsightKeyCarrierPage,
  getStreakBoards,
  type StreakBoardRow
} from '~/composables/useDuckDB'

export interface PublishedList {
  id: string
  title: string
  detail: string
}

/** Hash ids a visitor can pass around. The hash selects the list. It does not score a carrier. */
export const PUBLISHED_LISTS: PublishedList[] = [
  {
    id: 'fill_changes',
    title: 'Filing changes',
    detail: 'Carriers with a filing-change row in the 24 hours before the latest time in the change ledger. The total is distinct USDOTs, not change rows. A USDOT with no active census row is counted and may be absent from the table.'
  },
  {
    id: 'largest_fleets',
    title: 'Largest fleets',
    detail: 'Top 100 by reported power units in the compiled insights. The figure is the filed count, not a rating.'
  },
  {
    id: 'largest_drivers',
    title: 'Largest driver counts',
    detail: 'Top 100 by reported driver count in the compiled insights. The figure is the filed count, not a rating.'
  },
  {
    id: 'largest_trucks',
    title: 'Largest straight-truck fleets',
    detail: 'Top 100 by reported straight trucks in the compiled insights. The figure is the filed count, not a rating.'
  },
  {
    id: 'largest_cdl',
    title: 'Largest CDL counts',
    detail: 'Top 100 by reported CDL count in the compiled insights. The figure is the filed count, not a rating.'
  },
  {
    id: 'most_inspections',
    title: 'Most inspections',
    detail: 'Top 100 by inspection rows in the 24-month safety file. A count, not a rating.'
  },
  {
    id: 'most_violations',
    title: 'Most violations',
    detail: 'Top 100 by violation rows in the 24-month safety file. A count, not a rating.'
  },
  {
    id: 'most_crashes',
    title: 'Most crashes',
    detail: 'Top 100 by crash rows in the 24-month safety file. A count, not a rating.'
  },
  {
    id: 'most_hazmat',
    title: 'Most hazmat inspections',
    detail: 'Top 100 by hazmat inspection rows in the 24-month safety file. A count, not a rating.'
  },
  {
    id: 'largest_clean_run',
    title: 'Longest clean inspection run',
    detail: 'Top 100 longest runs of consecutive clean inspections in the inspection history file. The value is a run length, not a safety rating.'
  },
  {
    id: 'longest_viol_run',
    title: 'Longest violation run',
    detail: 'Top 100 longest runs of consecutive inspections that recorded a violation. The value is a run length, not a safety rating.'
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
