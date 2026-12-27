import { siteUrl } from './useSiteUrl'
import { onPublishedArtifactGenerationChange, readPublishedJson } from './usePublishedArtifact'

export interface StatLeaderItem {
  rank?: number
  dot?: number
  name: string
  subtext?: string
  value: number | string
  metricLabel: string
  st?: string
  /** Carriers that share this distinct AVG, gap, or run step. */
  tied?: number
  key?: string
  /** Census status I filings on this key. Present on shared phone, email, and address boards. */
  inactiveCount?: number
}
export interface MonthlyInspectionPoint {
  month: string
  state: string
  total: number
  with_violations: number
  with_oos: number
  zero_recorded_violations: number
  unknown_outcome: number
  driver_oos_inspections: number
  vehicle_oos_inspections: number
}
export interface MonthlyCrashPoint {
  month: string
  state: string
  total: number
  fatal_crashes: number
  injury_crashes: number
  tow_away: number
  fatalities: number
  injuries: number
}
export interface InspectionScopeSummary {
  total: number
  with_violations: number
  with_oos: number
  driver_oos: number
  vehicle_oos: number
  hazmat_oos: number
  median_duration_min: number
  avg_duration_min: number
  valid_duration_count: number
  roadside_count: number
  roadside_oos: number
  fixed_scale_count: number
  fixed_scale_oos: number
  post_accident_count: number
  post_accident_oos: number
  traffic_enf_count: number
  traffic_enf_oos: number
  size_weight_count: number
  size_weight_oos: number
  alcohol_sub_count: number
  drug_search_count: number
  drug_arrests_total: number
  hazmat_placard_count: number
  cargo_tank_count: number
  median_upload_lag_days: number
}
export interface InspectionHourPoint {
  hour: number
  total: number
  with_violations: number
  with_oos: number
  avg_duration_min: number
}
export interface InspectionDowPoint {
  dow: number
  day: string
  total: number
  with_violations: number
  with_oos: number
  avg_duration_min: number
}
export interface InspectionDayHourCell {
  dow: number
  day: string
  hour: number
  total: number
  with_oos: number
  avg_duration_min: number
}
export interface InspectionLevelPoint {
  level: string
  description: string
  total: number
  with_violations: number
  with_oos: number
  driver_oos: number
  vehicle_oos: number
  median_duration_min: number
  avg_duration_min: number
}
export interface InspectionLocationItem {
  state: string
  location_desc: string
  location_code: string
  facility: string
  total: number
  with_violations: number
  with_oos: number
  driver_oos: number
  vehicle_oos: number
  median_duration_min: number
  avg_duration_min: number
  level1_count: number
  level2_count: number
  level3_count: number
  top_dot?: number | null
  top_mc?: number | null
  top_carrier_name?: string | null
  top_carrier_count?: number | null
}
/**
 * One scale (F) in `station_lookup`, keyed `STATE|NORMALIZED LOCATION_DESC`.
 * Positional to keep the published payload compact:
 * [location_code, total, with_violations, with_oos, median_duration_min,
 *  top_dot, top_carrier_name, top_carrier_count].
 * Scale-only: road rows are not in this map.
 */
export type StationLookupRow = [
  string, number, number, number, number,
  number | null, string | null, number | null
]
/**
 * The key both sides must agree on — a byte-exact mirror of the producer's
 * `regexp_replace(upper(trim(loc_desc)), '\s+', ' ', 'g')`:
 * 1. trim edges like DuckDB `trim()`: space and nbsp only — NOT tab/newline
 *    (JS `.trim()` strips those and would drop edge tabs the producer keeps),
 * 2. collapse `[ \t\n\f\r]+` runs to one space — DuckDB's `\s` class, which
 *    does NOT match VT or nbsp (JS `\s` does and would rewrite them),
 * 3. uppercase last (whitespace is unaffected, order is equivalent).
 * Probed against DuckDB 2.0.0: all nine edge/collapse cases match; the old
 * `.trim().replace(/\s+/g, ' ')` failed 4 of 9 (edge tabs, nbsp, VT).
 * 113,999 raw rows differ from trim alone, all whitespace-only — this is the
 * function that merges them onto one station key.
 */
export function normalizeStationText(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/^[ \u00a0]+|[ \u00a0]+$/g, '')
    .replace(/[ \t\n\f\r]+/g, ' ')
    .toUpperCase()
}
export interface InspectionOfficeItem {
  state: string
  office: string
  service_center: string
  total: number
  with_violations: number
  with_oos: number
  avg_duration_min: number
  median_upload_lag_days: number
}
export interface InspectionWeightBracket {
  id: string
  label: string
  total: number
  with_oos: number
  avg_duration_min: number
}
export interface InspectionAnalytics {
  schema_version: number
  generated_at: string
  window: {
    source_id: string
    source_name: string
    min_date: string
    max_date: string
    total_records: number
    valid_duration_records: number
    duration_rule: string
    privacy_note: string
  }
  summary_by_scope: Record<string, InspectionScopeSummary>
  hourly_by_scope: Record<string, InspectionHourPoint[]>
  dow_by_scope: Record<string, InspectionDowPoint[]>
  day_hour_matrix: InspectionDayHourCell[]
  levels_by_scope: Record<string, InspectionLevelPoint[]>
  locations_by_scope: Record<string, InspectionLocationItem[]>
  offices_by_scope: Record<string, InspectionOfficeItem[]>
  weights_by_scope: Record<string, InspectionWeightBracket[]>
  /**
   * Scale (F) stations with 25+ recorded inspections, keyed
   * `STATE|NORMALIZED LOCATION_DESC`. Optional so an older generation that
   * predates it still passes validation; a docket row then shows no detail.
   */
  station_lookup?: Record<string, StationLookupRow>
  dot_mc_map?: Record<string, number>
}
export interface CompiledStats {
  schema_version: number
  generated_at: string
  population: { total_records?: number; active_records?: number; scopes_count?: number }
  methodology: Record<string, unknown>
  scopes: Record<string, Record<string, StatLeaderItem[]>>
  time_series?: {
    inspections?: MonthlyInspectionPoint[]
    inspection_levels?: Array<{ level: string; total: number }>
    inspection_statuses?: Array<{ status: string; total: number }>
    crashes?: MonthlyCrashPoint[]
  }
  inspection_analytics?: InspectionAnalytics
}

export interface StatScopePointer { file: string; sha256: string; bytes: number }
export interface CompiledStatsIndex {
  schema_version: number
  generated_at: string
  population: { total_records?: number; active_records?: number; scopes_count?: number }
  methodology: Record<string, unknown>
  scopes: Record<string, StatScopePointer>
  time_series?: {
    inspections?: MonthlyInspectionPoint[]
    inspection_levels?: Array<{ level: string; total: number }>
    inspection_statuses?: Array<{ status: string; total: number }>
    crashes?: MonthlyCrashPoint[]
  }
  inspection_analytics?: InspectionAnalytics
}
const STATS_CACHE = 'tdot-stats-scope-v1'
let statsIndexPromise: Promise<CompiledStatsIndex> | null = null
let inspectionAnalyticsPromise: Promise<InspectionAnalytics | null> | null = null
const scopeCache = new Map<string, Record<string, StatLeaderItem[]>>()

onPublishedArtifactGenerationChange(() => {
  statsIndexPromise = null
  inspectionAnalyticsPromise = null
  scopeCache.clear()
})
export async function loadCompiledStatsIndex(refresh = false): Promise<CompiledStatsIndex> {
  if (refresh) statsIndexPromise = null
  if (!statsIndexPromise) {
    statsIndexPromise = readPublishedJson<CompiledStatsIndex>('stats/index.json', {
      cacheMode: 'revalidate',
      refresh,
      validate: (value): value is CompiledStatsIndex => {
        const idx = value as CompiledStatsIndex | null
        return Boolean(idx && typeof idx === 'object' && idx.schema_version === 1 && idx.scopes?.ALL)
      }
    }).then(result => {
      if (result.status === 'ok' || result.status === 'empty') return result.data
      statsIndexPromise = null
      if (result.status === 'absent') throw new Error(result.message)
      throw new Error(result.message || 'Unsupported compiled stats index')
    }).catch(error => { statsIndexPromise = null; throw error })
  }
  return statsIndexPromise
}
export async function loadInspectionAnalytics(refresh = false): Promise<InspectionAnalytics | null> {
  if (refresh) inspectionAnalyticsPromise = null
  if (!inspectionAnalyticsPromise) {
    inspectionAnalyticsPromise = (async () => {
      try {
        const index = await loadCompiledStatsIndex(refresh)
        if (index.inspection_analytics?.summary_by_scope?.ALL) {
          return index.inspection_analytics
        }
      } catch {
        // Proceed to same-origin / R2 standalone artifact
      }
      let lastError: string | null = null
      for (const path of ['inspection_analytics.json'] as const) {
        const result = await readPublishedJson<InspectionAnalytics>(path, {
          cacheMode: 'revalidate',
          refresh,
          validate: (value): value is InspectionAnalytics => {
            const p = value as InspectionAnalytics | null
            return Boolean(p && typeof p === 'object' && p.summary_by_scope?.ALL)
          }
        })
        if (result.status === 'ok' || result.status === 'empty') return result.data
        if (result.status === 'error') lastError = result.message
      }
      if (lastError) console.warn('Inspection analytics read failed:', lastError)
      return null
    })()
  }
  return inspectionAnalyticsPromise
}
export async function loadStatsScope(scope: string, refresh = false): Promise<Record<string, StatLeaderItem[]>> {
  const index = await loadCompiledStatsIndex(refresh)
  // No silent substitution of the national scope for a missing one.
  //
  // This used to read `index.scopes[scope] || index.scopes.ALL`. Every page
  // then renders these rows under the SELECTED jurisdiction's heading, so a
  // missing/renamed scope file served national leaderboards labelled with a
  // state code — facts from one scope presented as another (DATA-TRAPS trap 3,
  // "two days make two numbers", in its scope form). Only ALL may fall back to
  // ALL; anything else must fail so the UI shows an error instead of the wrong
  // state's carriers.
  const pointer = index.scopes[scope]
  if (!pointer) throw new Error(`No compiled insights exist for ${scope}`)
  const key = pointer.sha256
  if (!refresh && scopeCache.has(key)) return scopeCache.get(key)!
  let cache: Cache | null = null
  try { if (typeof caches !== 'undefined' && globalThis.crypto?.subtle) cache = await caches.open(STATS_CACHE) } catch { /* Storage can be disabled; online stats still work. */ }
  const url = siteUrl(`data/stats/${pointer.file}`)
  let response = !refresh && cache ? await cache.match(url) : undefined
  if (!response) {
    response = await fetch(url, { cache: refresh ? 'reload' : 'default' })
    if (!response.ok) throw new Error(`Insights for ${scope} unavailable (HTTP ${response.status})`)
    const bytes = await response.clone().arrayBuffer()
    if (bytes.byteLength !== pointer.bytes) throw new Error(`Insights size mismatch for ${scope}`)
    if (globalThis.crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const actual = Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, '0')).join('')
      if (actual !== pointer.sha256) throw new Error(`Insights integrity check failed for ${scope}`)
      try { await cache?.put(url, response.clone()) } catch { /* Quota denial must not break online insights. */ }
    }
    // Plain HTTP previews lack Web Crypto. They remain online-only (no trusted persistent cache).
  }
  const payload = await response.json() as Record<string, StatLeaderItem[]>
  if (scopeCache.size >= 3) scopeCache.delete(scopeCache.keys().next().value!)
  scopeCache.set(key, payload)
  return payload
}
export async function loadCompiledStats(refresh = false): Promise<CompiledStats> {
  const index = await loadCompiledStatsIndex(refresh)
  const scopes: CompiledStats['scopes'] = { ALL: await loadStatsScope('ALL', refresh) }
  return { ...index, scopes }
}

export const INSIGHT_CATEGORIES = [
  { id: 'fleets', title: 'Largest reported power-unit fleets', label: 'power units', group: 'scale' },
  { id: 'drivers', title: 'Largest reported driver counts', label: 'drivers', group: 'scale' },
  { id: 'trucks', title: 'Largest reported straight-truck fleets', label: 'straight trucks', group: 'scale' },
  { id: 'cdl', title: 'Largest reported CDL counts', label: 'CDL drivers', group: 'scale' },
  { id: 'reported_miles', title: 'Largest reported mileage', label: 'reported miles', group: 'scale' },
  { id: 'left_off', title: 'Filed counts left off the size boards', label: 'filed count', group: 'scale' },
  { id: 'inspections', title: 'Most recorded inspections', label: 'inspections · 24M', group: 'safety' },
  { id: 'violations', title: 'Most recorded violations', label: 'violations · 24M', group: 'safety' },
  { id: 'crashes', title: 'Most reported crashes', label: 'crashes · 24M', group: 'safety' },
  { id: 'hazmat', title: 'Most hazmat inspection activity', label: 'inspections · 24M', group: 'safety' },
  { id: 'addresses', title: 'Shared registered-address values', label: 'active USDOTs', group: 'shared' },
  { id: 'phones', title: 'Shared contact-phone values', label: 'active USDOTs', group: 'shared' },
  { id: 'emails', title: 'Shared contact-email values', label: 'active USDOTs', group: 'shared' },
  { id: 'cities', title: 'Registration counts by city', label: 'active USDOTs', group: 'geography' },
  { id: 'states', title: 'Registration counts by jurisdiction', label: 'active USDOTs', group: 'geography' }
] as const
