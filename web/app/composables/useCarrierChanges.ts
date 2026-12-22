/**
 * useCarrierChanges.ts — Nuxt-safe reactive composable for Carrier Change Ledger
 *
 * Epistemic clarity and Honesty Charter:
 * - Three distinct timestamps:
 *   1. `event_date`: Physical event date (roadside crash/inspection date). Not reported for snapshot diffs.
 *   2. `source_updated_at`: Upstream FMCSA source change date.
 *   3. `first_observed_at`: TransparentDOT pipeline observation timestamp.
 * - Grouping clock matches DuckDB SQL: `coalesce(source_updated_at, first_observed_at)`.
 * - Decoupled scope token: filter scope updates guard summary/metadata independently from pagination requests.
 * - Distinct error channels: summaryError, metaError, and items error are tracked independently.
 */

import { ref, computed, onBeforeUnmount } from 'vue'
import {
  getCarrierChanges,
  getCarrierChangeSummary,
  getChangeFeedMetadata,
  type CarrierChange,
  type CarrierSearchResult,
  type ChangeFeedMetadata
} from '~/composables/useDuckDB'
import { CENSUS_COMPANY_CHANGE_FIELD } from '~/composables/useCensusCompanyFields'

export interface ChangeCategoryMeta {
  value: string
  label: string
  shortLabel: string
  badgeClass: string
  accentBorderClass: string
}

export const CHANGE_CATEGORIES: ChangeCategoryMeta[] = [
  {
    value: 'all',
    label: 'All changes',
    shortLabel: 'All',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
    accentBorderClass: 'border-l-slate-400'
  },
  {
    value: 'carrier_status',
    label: 'Census registration status',
    shortLabel: 'Status',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
    accentBorderClass: 'border-l-purple-500'
  },
  {
    value: 'authority',
    label: 'Authority',
    shortLabel: 'Authority',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    accentBorderClass: 'border-l-blue-500'
  },
  {
    value: 'insurance',
    label: 'Insurance',
    shortLabel: 'Insurance',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    accentBorderClass: 'border-l-emerald-500'
  },
  {
    value: 'fleet',
    label: 'Fleet & drivers',
    shortLabel: 'Fleet',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    accentBorderClass: 'border-l-sky-500'
  },
  {
    value: 'safety_rating',
    label: 'Safety rating',
    shortLabel: 'Safety rating',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    accentBorderClass: 'border-l-amber-500'
  },
  {
    value: 'operations',
    label: 'Operations',
    shortLabel: 'Operations',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    accentBorderClass: 'border-l-teal-500'
  },
  {
    value: 'registration',
    label: 'Registration',
    shortLabel: 'Registration',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
    accentBorderClass: 'border-l-slate-400'
  },
  {
    value: 'identity',
    label: 'Company identity',
    shortLabel: 'Identity',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    accentBorderClass: 'border-l-indigo-500'
  },
  {
    value: 'contact',
    label: 'Contact on the filing',
    shortLabel: 'Contact',
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    accentBorderClass: 'border-l-cyan-500'
  }
]

export const CHANGE_WINDOWS = [
  { label: '24 hours', days: 1 },
  { label: '3 days', days: 3 },
  { label: '7 days', days: 7 },
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: '6 months', days: 180 },
  { label: 'All retained', days: null }
] as const

export const DATASET_REGISTRY: Record<string, { id: string; title: string; provenance: string }> = {
  'aayw-vxb3': {
    id: 'aayw-vxb3',
    title: 'FMCSA MCMIS Crashes',
    provenance: 'Bulk crash report records; change_date supplied by source.'
  },
  'fx4q-ay7w': {
    id: 'fx4q-ay7w',
    title: 'FMCSA MCMIS Inspections',
    provenance: 'Bulk roadside inspection records; change_date supplied by source.'
  },
  'az4n-8mr2': {
    id: 'az4n-8mr2',
    title: 'FMCSA Motor Carrier Census',
    provenance: 'Observed by comparing successive census snapshots.'
  },
  '6eyk-hxee': {
    id: '6eyk-hxee',
    title: 'FMCSA Operating Authority & Insurance (AWH)',
    provenance: 'Observed by comparing successive authority snapshots.'
  },
  'az4n-8mr2+6eyk-hxee': {
    id: 'az4n-8mr2+6eyk-hxee',
    title: 'FMCSA Census & Authority Snapshot Diff',
    provenance: 'Observed by comparing successive census and authority snapshots.'
  },
  'wb4f-neki': {
    id: 'wb4f-neki',
    title: 'FMCSA Revocations (Motus)',
    provenance: 'FMCSA revocation orders from Motus source.'
  },
  'p2mt-9ige': {
    id: 'p2mt-9ige',
    title: 'FMCSA Out-of-Service Orders',
    provenance: 'Federal out-of-service order records.'
  }
}

export function getCategoryMeta(category: string): ChangeCategoryMeta {
  const match = CHANGE_CATEGORIES.find(c => c.value === category)
  if (match) return match
  return {
    value: category,
    label: category.replace(/_/g, ' '),
    shortLabel: category,
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    accentBorderClass: 'border-l-slate-400'
  }
}

export function getDatasetMeta(datasetId: string) {
  const clean = datasetId.trim()
  if (DATASET_REGISTRY[clean]) return DATASET_REGISTRY[clean]
  return {
    id: clean,
    title: `FMCSA source ${clean}`,
    provenance: 'Observed in FMCSA bulk dataset snapshot.'
  }
}

export interface DateGroupedChanges {
  dateKey: string // YYYY-MM-DD
  dateLabel: string // "Today · Nov 16, 2026", "Nov 15, 2026"
  relativeLabel: string // "Today", "Yesterday", "3d ago"
  count: number
  items: CarrierChange[]
}

export interface CarrierGroupedChanges {
  dot: number
  carrier_name: string
  st: string | null
  count: number
  items: CarrierChange[]
  latestDate: string | null
}

export function useCarrierChanges() {
  const changes = ref<CarrierChange[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  const summaryError = ref<string | null>(null)
  const metaError = ref<string | null>(null)
  const windowDays = ref<number | null>(1)
  const category = ref('all')
  const carrier = ref<{ dot: number; name: string } | null>(null)
  const meta = ref<ChangeFeedMetadata | null>(null)
  const summary = ref<Array<{ category: string; count: number }>>([])
  const page = ref(0)
  // The all-carriers feed mounts one card per row, so pages stay small.
  // A single USDOT is rendered as tables, and the largest measured slice is
  // 1,037 rows, so one read can hold that carrier.
  const pageSize = 50
  const carrierPageSize = 5000
  const hasMore = ref(false)
  const filterQuery = ref('')

  // Separate scope token for filters/summary from pagination token
  let currentScopeId = 0
  let currentRequestId = 0

  onBeforeUnmount(() => {
    currentScopeId++
    currentRequestId++
  })

  function formatChangeDate(value: string | number | null): string {
    if (value === null || value === undefined || value === '') return 'Not provided by source'
    const isTimestamp = typeof value === 'number' || /^\d{10,13}$/.test(String(value))
    const numericValue = isTimestamp ? Number(value) : Number.NaN
    const date = isTimestamp
      ? new Date(numericValue < 100000000000 ? numericValue * 1000 : numericValue)
      : new Date(value)
    if (Number.isNaN(date.getTime())) return String(value)
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC'
    }) + ' UTC'
  }

  function formatEventDate(value: string | null): string {
    if (!value || value.trim() === '') return 'Not reported'
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed
    }
    try {
      const d = new Date(trimmed)
      if (Number.isNaN(d.getTime())) return trimmed
      return d.toISOString().slice(0, 10)
    } catch {
      return trimmed
    }
  }

  function windowLabel(days: number | null): string {
    const item = CHANGE_WINDOWS.find(w => w.days === days)
    return item ? item.label : 'custom period'
  }

  async function fetchSummaryAndMeta(scopeId: number, targetWindow: number | null, targetDot?: number) {
    const [summaryResult, metaResult] = await Promise.allSettled([
      getCarrierChangeSummary(targetWindow, targetDot),
      getChangeFeedMetadata()
    ])

    if (scopeId !== currentScopeId) return

    if (summaryResult.status === 'fulfilled') {
      summary.value = summaryResult.value
      summaryError.value = null
    } else {
      summaryError.value = summaryResult.reason?.message || String(summaryResult.reason)
    }

    if (metaResult.status === 'fulfilled') {
      meta.value = metaResult.value
      metaError.value = null
    } else {
      metaError.value = metaResult.reason?.message || String(metaResult.reason)
    }
  }

  async function loadChanges(reset = false) {
    if (reset) {
      currentScopeId++
      page.value = 0
      changes.value = []
      summary.value = []
      summaryError.value = null
      metaError.value = null
    }

    const scopeId = currentScopeId
    const reqId = ++currentRequestId
    const targetPage = page.value
    const targetWindow = windowDays.value
    const targetDot = carrier.value?.dot
    loading.value = true
    error.value = null

    if (reset) {
      void fetchSummaryAndMeta(scopeId, targetWindow, targetDot)
    }

    try {
      const carrierScope = targetDot !== undefined
      const items = await getCarrierChanges({
        windowDays: targetWindow,
        category: category.value,
        dot: targetDot,
        limit: carrierScope ? carrierPageSize : pageSize,
        offset: carrierScope ? 0 : targetPage * pageSize
      })

      if (scopeId !== currentScopeId || reqId !== currentRequestId) return

      hasMore.value = carrierScope ? items.length === carrierPageSize : items.length === pageSize
      changes.value = targetPage === 0 || carrierScope ? items : [...changes.value, ...items]
    } catch (err: any) {
      if (scopeId !== currentScopeId || reqId !== currentRequestId) return
      error.value = err?.message || String(err)
      hasMore.value = false
    } finally {
      if (reqId === currentRequestId) {
        loading.value = false
      }
    }
  }

  async function loadMore() {
    if (!hasMore.value || loading.value) return
    const scopeId = currentScopeId
    const nextPage = page.value + 1
    const reqId = ++currentRequestId
    loading.value = true
    error.value = null

    try {
      const items = await getCarrierChanges({
        windowDays: windowDays.value,
        category: category.value,
        dot: carrier.value?.dot,
        limit: pageSize,
        offset: nextPage * pageSize
      })

      if (scopeId !== currentScopeId || reqId !== currentRequestId) return

      hasMore.value = items.length === pageSize
      page.value = nextPage
      changes.value = [...changes.value, ...items]
    } catch (err: any) {
      if (scopeId !== currentScopeId || reqId !== currentRequestId) return
      error.value = err?.message || String(err)
    } finally {
      if (reqId === currentRequestId) {
        loading.value = false
      }
    }
  }

  function setWindow(days: number | null) {
    windowDays.value = days
    loadChanges(true)
  }

  function setCategory(cat: string) {
    category.value = cat
    loadChanges(true)
  }

  function filterByCarrier(c: { dot: number; name: string } | null) {
    carrier.value = c
    filterQuery.value = ''
    windowDays.value = null
    category.value = 'all'
    loadChanges(true)
  }

  function clearCarrier() {
    carrier.value = null
    filterQuery.value = ''
    category.value = 'all'
    windowDays.value = 1
    loadChanges(true)
  }

  const filteredChanges = computed(() => {
    const q = filterQuery.value.trim().toLowerCase()
    if (!q) return changes.value
    return changes.value.filter(item => {
      return (
        item.carrier_name.toLowerCase().includes(q) ||
        String(item.dot).includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.old_value && item.old_value.toLowerCase().includes(q)) ||
        (item.new_value && item.new_value.toLowerCase().includes(q)) ||
        (item.st && item.st.toLowerCase().includes(q)) ||
        item.source_dataset.toLowerCase().includes(q)
      )
    })
  })

  const groupedByDate = computed<DateGroupedChanges[]>(() => {
    const list = filteredChanges.value
    if (!list.length) return []

    const map = new Map<string, { dateKey: string; items: CarrierChange[] }>()

    const nowUtc = new Date()
    const todayKey = nowUtc.toISOString().slice(0, 10)
    const yesterdayDate = new Date(nowUtc.getTime() - 86400000)
    const yesterdayKey = yesterdayDate.toISOString().slice(0, 10)

    for (const item of list) {
      const rawDate = item.source_updated_at || item.first_observed_at
      let key = 'Undated'
      if (rawDate) {
        const parsed = new Date(rawDate)
        if (!Number.isNaN(parsed.getTime())) {
          key = parsed.toISOString().slice(0, 10)
        }
      }

      let group = map.get(key)
      if (!group) {
        group = { dateKey: key, items: [] }
        map.set(key, group)
      }
      group.items.push(item)
    }

    const sortedKeys = [...map.keys()].sort((a, b) => {
      if (a === 'Undated') return 1
      if (b === 'Undated') return -1
      return b.localeCompare(a)
    })

    return sortedKeys.map(key => {
      const group = map.get(key)!
      let relativeLabel = ''
      let dateLabel = key

      if (key === todayKey) {
        relativeLabel = 'Today'
        dateLabel = `Today · ${formatDateLabel(key)}`
      } else if (key === yesterdayKey) {
        relativeLabel = 'Yesterday'
        dateLabel = `Yesterday · ${formatDateLabel(key)}`
      } else if (key !== 'Undated') {
        const parsedKey = new Date(`${key}T00:00:00Z`).getTime()
        const parsedToday = new Date(`${todayKey}T00:00:00Z`).getTime()
        const daysDiff = Math.round((parsedToday - parsedKey) / 86400000)
        relativeLabel = daysDiff > 0 ? `${daysDiff}d ago` : ''
        dateLabel = formatDateLabel(key)
      } else {
        dateLabel = 'Undated Events'
      }

      return {
        dateKey: key,
        dateLabel,
        relativeLabel,
        count: group.items.length,
        items: group.items
      }
    })
  })

  const groupedByCarrier = computed<CarrierGroupedChanges[]>(() => {
    const list = filteredChanges.value
    if (!list.length) return []
    const map = new Map<number, CarrierGroupedChanges>()

    for (const item of list) {
      let group = map.get(item.dot)
      if (!group) {
        group = {
          dot: item.dot,
          carrier_name: item.carrier_name,
          st: item.st,
          count: 0,
          items: [],
          latestDate: item.source_updated_at || item.first_observed_at
        }
        map.set(item.dot, group)
      }
      group.items.push(item)
      group.count++
    }

    return [...map.values()].sort((a, b) => b.count - a.count)
  })

  const summaryTotal = computed(() => {
    return summary.value.reduce((acc, curr) => acc + curr.count, 0)
  })

  function formatDateLabel(isoDate: string): string {
    try {
      const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)
      if (Number.isNaN(d.getTime())) return isoDate
      return d.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      })
    } catch {
      return isoDate
    }
  }

  return {
    changes,
    filteredChanges,
    loading,
    error,
    summaryError,
    metaError,
    windowDays,
    category,
    carrier,
    meta,
    summary,
    summaryTotal,
    page,
    pageSize,
    hasMore,
    filterQuery,
    groupedByDate,
    groupedByCarrier,
    loadChanges,
    loadMore,
    setWindow,
    setCategory,
    filterByCarrier,
    clearCarrier,
    formatChangeDate,
    formatEventDate,
    windowLabel,
    getCategoryMeta,
    getDatasetMeta
  }
}

const IDENTITY_RE = /email|phone|fax|cell|name|address|street|city|zip|dba|officer|mail_/i
const FILING_CATEGORIES = new Set([
  'carrier_status',
  'authority',
  'insurance',
  'safety_rating',
  'registration',
  'operations',
  'fleet',
  'identity',
  'contact'
])

export function isIdentityChange(change: CarrierChange): boolean {
  return change.category === 'identity' || change.category === 'contact'
    || IDENTITY_RE.test(change.category) || IDENTITY_RE.test(change.change_type) || IDENTITY_RE.test(change.title)
}

export function isFilingChange(change: CarrierChange): boolean {
  return FILING_CATEGORIES.has(change.category)
}

/** Current filing column for a ledger change_type. A mark next to a number uses this. */
export const FILING_CHANGE_FIELD: Record<string, keyof CarrierSearchResult> = {
  status_changed: 'status',
  carrier_deactivated: 'status',
  carrier_reactivated: 'status',
  op_type_changed: 'op_type',
  mcs150_date_changed: 'mcs150_date',
  hazmat_indicator_changed: 'hazmat_indicator',
  general_freight_changed: 'general_freight',
  common_auth_changed: 'common_auth',
  contract_auth_changed: 'contract_auth',
  broker_auth_changed: 'broker_auth',
  property_chk_changed: 'property_chk',
  passenger_chk_changed: 'passenger_chk',
  hhg_chk_changed: 'hhg_chk',
  private_auth_chk_changed: 'private_auth_chk',
  enterprise_chk_changed: 'enterprise_chk',
  bipd_on_file_changed: 'bipd_on_file',
  bond_on_file_changed: 'bond_on_file',
  cargo_file_changed: 'cargo_on_file',
  bipd_required_amount_changed: 'bipd_required_amount',
  bond_required_changed: 'bond_required',
  cargo_required_changed: 'cargo_required',
  power_units_changed: 'power_units',
  truck_units_changed: 'truck_units',
  bus_units_changed: 'bus_units',
  drivers_changed: 'drivers',
  cdl_drivers_changed: 'total_cdl',
  intrastate_drivers_changed: 'intrastate_drivers',
  mcs150_mileage_changed: 'mcs150_mileage',
  mcs150_mileage_year_changed: 'mcs150_mileage_year',
  safety_rating_changed: 'safety_rating',
  safety_rating_date_changed: 'safety_rating_date',
  review_date_changed: 'review_date',
  review_type_changed: 'review_type',
  add_date_changed: 'add_date',
  name_changed: 'name',
  dba_changed: 'dba',
  officer_1_changed: 'officer_1',
  officer_2_changed: 'officer_2',
  mc_changed: 'mc',
  business_org_desc_changed: 'business_org_desc',
  carship_changed: 'carship',
  street_changed: 'street',
  city_changed: 'city',
  st_changed: 'st',
  zip_changed: 'zip',
  country_changed: 'country',
  phone_changed: 'phone',
  fax_changed: 'fax',
  cell_phone_changed: 'cell_phone',
  email_changed: 'email',
  mail_street_changed: 'mail_street',
  mail_city_changed: 'mail_city',
  mail_st_changed: 'mail_st',
  mail_zip_changed: 'mail_zip',
  mail_country_changed: 'mail_country',
  ...CENSUS_COMPANY_CHANGE_FIELD
}

function filingToken(value: unknown): string {
  if (value == null) return ''
  return String(value).trim()
}

function sameFilingValue(current: unknown, recorded: string | null): boolean {
  const left = filingToken(current)
  const right = filingToken(recorded)
  if (left === right) return true
  if (!left || !right) return false
  const a = Number(left)
  const b = Number(right)
  return Number.isFinite(a) && Number.isFinite(b) && a === b
}

/** True when the step's new value is still the value on this filing. A later rebound with no ledger row is not a current mark. */
export function filingStepMatchesCurrent(row: CarrierChange, carrier: CarrierSearchResult): boolean {
  const key = FILING_CHANGE_FIELD[row.change_type]
  if (!key) return true
  return sameFilingValue(carrier[key], row.new_value)
}

function metricNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const n = Number(raw.trim())
  return Number.isFinite(n) ? n : null
}

export interface InspectionChangeFacts {
  level: string
  violations: number | null
  driverOos: number | null
  vehicleOos: number | null
}

export interface CrashChangeFacts {
  fatalities: number | null
  injuries: number | null
  towAway: boolean | null
}

/** Parses the inspection grammar written by ingest/pipeline.py. Unparsed fields stay null. */
export function parseInspectionChange(change: CarrierChange): InspectionChangeFacts {
  const desc = change.description || ''
  const neu = change.new_value || ''
  const level = (desc.match(/Level:\s*([^;]+)/i)?.[1] || neu.match(/Level\s+([^;]+)/i)?.[1] || '').trim()
  return {
    level,
    violations: metricNumber(neu.match(/violations\s+([^;]+)/i)?.[1]),
    driverOos: metricNumber(desc.match(/driver OOS:\s*([^;]+)/i)?.[1]),
    vehicleOos: metricNumber(desc.match(/vehicle OOS:\s*([^;]+)/i)?.[1])
  }
}

/** Parses the crash grammar written by ingest/pipeline.py. */
export function parseCrashChange(change: CarrierChange): CrashChangeFacts {
  const neu = change.new_value || ''
  const tow = (neu.match(/tow-away:\s*([^;]+)/i)?.[1] || '').trim().toUpperCase()
  return {
    fatalities: metricNumber(neu.match(/Fatalities:\s*([^;]+)/i)?.[1]),
    injuries: metricNumber(neu.match(/injuries:\s*([^;]+)/i)?.[1]),
    towAway: tow ? ['Y', 'YES', 'TRUE', '1'].includes(tow) : null
  }
}
