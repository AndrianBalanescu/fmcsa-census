// Filing-change ledger reads: carrier changes, change-type pages, filing-change
// pages, insight-key pages, per-carrier change summaries, and feed metadata.
import { getDuckDB, queryDuckDB } from './connection'
import { availableColumns } from './datasetSchema'
import { sqlLiteral } from '../carrierSql'
import { siteUrl } from '../useSiteUrl'
import { resolveDataSource, withDatasetCacheFallback } from '../useDatasetCache'
import { readCarrierChanges } from '../useCarrierDetail'
import { CENSUS_COMPANY_CHANGE_TYPES } from '../useCensusCompanyFields'

export interface CarrierChange {
  change_id: string
  dot: number
  category: string
  change_type: string
  title: string
  description: string
  source_updated_at: string | null
  event_date: string | null
  old_value: string | null
  new_value: string | null
  first_observed_at: string | null
  source_dataset: string
  carrier_name: string
  st: string | null
}

export interface ChangeFeedMetadata {
  sources?: Record<string, number | string>
  generated_at?: string
  change_feed_window_days?: number
}

export function normalizeChangeTimestamp(value: any): string {
  if (typeof value === 'string') return value
  if (value instanceof Date) return value.toISOString()
  const milliseconds = Number(value?.epochMilliseconds ?? value)
  return new Date(milliseconds).toISOString()
}

function getParquetUrl(path: string) {
  // Resolve under the deployment base path (root domain or project subpath).
  return siteUrl(path)
}

/** Snapshot diffs only. Inspections and crashes already render on the carrier row. */
const FILING_CHANGE_CATEGORIES = ['carrier_status', 'authority', 'insurance', 'fleet', 'safety_rating', 'operations', 'registration', 'identity', 'contact'] as const
const FILING_CHANGE_SQL = FILING_CHANGE_CATEGORIES.map(category => `'${category}'`).join(',')

export async function getCarrierChanges(options: {
  windowDays?: number | null
  category?: string
  limit?: number
  offset?: number
  dot?: number
} = {}): Promise<CarrierChange[]> {
  return withDatasetCacheFallback(() => getCarrierChangesInner(options))
}

async function getCarrierChangesInner(options: {
  windowDays?: number | null
  category?: string
  limit?: number
  offset?: number
  dot?: number
} = {}): Promise<CarrierChange[]> {
  if (options.windowDays !== undefined && options.windowDays !== null &&
      (!Number.isSafeInteger(options.windowDays) || options.windowDays <= 0)) {
    throw new Error('Invalid change-feed window')
  }
  if (options.category !== undefined && options.category !== 'all' &&
      !FILING_CHANGE_CATEGORIES.includes(options.category as typeof FILING_CHANGE_CATEGORIES[number])) {
    throw new Error('Invalid change-feed category')
  }
  if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit <= 0)) {
    throw new Error('Invalid change-feed limit')
  }
  if (options.offset !== undefined && (!Number.isSafeInteger(options.offset) || options.offset < 0 || options.offset > 9007199254740991)) {
    throw new Error('Invalid change-feed offset')
  }
  // The record's "Filing changes" block asks for one USDOT with no window, no category
  // filter and no offset. The shared query server answers those rows together with the
  // legal name, so the card no longer downloads the national ledger (9 MB) and the
  // national profile file (202 MB) it joined for that name. Anything else, a server
  // that cannot answer and a generation without the file keep the local read.
  const unfiltered = options.category === undefined || options.category === 'all'
  if (options.dot !== undefined && options.windowDays == null && unfiltered &&
      (options.offset ?? 0) === 0 && (options.limit ?? 500) <= 500) {
    const page = await readCarrierChanges(options.dot, options.limit ?? 500)
    if (page?.changesPresent && page.rows) {
      return page.rows.map(row => ({
        change_id: String(row.change_id),
        dot: Number(row.dot),
        category: String(row.category),
        change_type: String(row.change_type),
        title: String(row.title ?? ''),
        description: String(row.description ?? ''),
        source_updated_at: row.source_updated_at == null ? null : normalizeChangeTimestamp(row.source_updated_at),
        event_date: row.event_date == null ? null : normalizeChangeTimestamp(row.event_date),
        old_value: row.old_value == null ? null : String(row.old_value),
        new_value: row.new_value == null ? null : String(row.new_value),
        first_observed_at: row.first_observed_at == null ? null : normalizeChangeTimestamp(row.first_observed_at),
        source_dataset: String(row.source_dataset ?? ''),
        carrier_name: String(row.carrier_name || '(Carrier name unavailable)'),
        st: row.st == null ? null : String(row.st),
      }))
    }
  }
  if (options.dot !== undefined && (!Number.isSafeInteger(options.dot) || options.dot <= 0 || options.dot > 4294967295)) {
    throw new Error('Invalid carrier USDOT')
  }
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const conditions: string[] = []
  if (typeof options.windowDays === 'number') {
    conditions.push(`epoch(coalesce(ch.source_updated_at, ch.first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - ${Math.floor(options.windowDays) * 86400} FROM '${changesUrl}')`)
  }
  if (options.category && options.category !== 'all') {
    conditions.push(`category = '${sqlLiteral(options.category)}'`)
  } else {
    conditions.push(`category IN (${FILING_CHANGE_SQL})`)
  }
  if (options.dot !== undefined) {
    conditions.push(`ch.dot = ${options.dot}`)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  // 5000 covers a single USDOT in the current ledger (largest measured slice: 1,037
  // rows for USDOT 86876 on the 2026-10-28 changes.parquet). A truncated read
  // must be labeled; do not raise this to pull the whole multi-carrier feed.
  const limit = Math.min(5000, options.limit ?? 500)
  const offset = options.offset ?? 0
  const sql = `
    SELECT ch.change_id, ch.dot, ch.category, ch.change_type, ch.title, ch.description,
      ch.source_updated_at, ch.event_date, ch.old_value, ch.new_value, ch.first_observed_at,
      ch.source_dataset, c.name AS carrier_name, coalesce(ch.st, c.st) AS st
    FROM '${changesUrl}' ch
    LEFT JOIN (SELECT DISTINCT dot, name, st FROM '${detailsUrl}') c ON ch.dot = c.dot
    ${where}
    ORDER BY coalesce(ch.source_updated_at, ch.first_observed_at) DESC NULLS LAST,
      ch.first_observed_at DESC NULLS LAST, ch.change_id ASC
    LIMIT ${limit} OFFSET ${offset}
  `

  try {
    const result = await conn.query(sql)
    return result.toArray().map((row: any) => ({
      change_id: String(row.change_id),
      dot: Number(row.dot),
      category: String(row.category),
      change_type: String(row.change_type),
      title: String(row.title),
      description: String(row.description),
      source_updated_at: row.source_updated_at ? normalizeChangeTimestamp(row.source_updated_at) : null,
      event_date: row.event_date ? normalizeChangeTimestamp(row.event_date) : null,
      old_value: row.old_value == null ? null : String(row.old_value),
      new_value: row.new_value == null ? null : String(row.new_value),
      first_observed_at: row.first_observed_at ? normalizeChangeTimestamp(row.first_observed_at) : null,
      source_dataset: String(row.source_dataset),
      carrier_name: String(row.carrier_name || '(Carrier name unavailable)'),
      st: row.st ? String(row.st) : null,
    }))
  } catch (error) {
    console.error('DuckDB query error in getCarrierChanges:', error)
    throw error
  }
}

const FILING_CHANGE_TYPES = new Set([
  'status_changed', 'carrier_deactivated', 'carrier_reactivated',
  'op_type_changed', 'mcs150_date_changed', 'hazmat_indicator_changed', 'general_freight_changed',
  'common_auth_changed', 'contract_auth_changed', 'broker_auth_changed',
  'property_chk_changed', 'passenger_chk_changed', 'hhg_chk_changed',
  'private_auth_chk_changed', 'enterprise_chk_changed',
  'bipd_on_file_changed', 'bond_on_file_changed', 'cargo_file_changed', 'bipd_required_amount_changed',
  'bond_required_changed', 'cargo_required_changed',
  'power_units_changed', 'truck_units_changed', 'bus_units_changed', 'drivers_changed', 'cdl_drivers_changed',
  'intrastate_drivers_changed',
  'mcs150_mileage_changed', 'mcs150_mileage_year_changed', 'safety_rating_changed',
  'safety_rating_date_changed', 'review_date_changed', 'review_type_changed', 'add_date_changed',
  'name_changed', 'dba_changed', 'officer_1_changed', 'officer_2_changed', 'mc_changed',
  'business_org_desc_changed', 'carship_changed',
  'street_changed', 'city_changed', 'st_changed', 'zip_changed', 'country_changed',
  'phone_changed', 'fax_changed', 'cell_phone_changed', 'email_changed',
  'mail_street_changed', 'mail_city_changed', 'mail_st_changed', 'mail_zip_changed', 'mail_country_changed',
  ...CENSUS_COMPANY_CHANGE_TYPES
])

/** Distinct active-profile USDOTs with one of these filing change types in the retained ledger.
 *  Newest observation first. The total is distinct USDOTs, not change rows. */
export async function getChangeTypeCarrierPage(changeTypes: string[], offset = 0, limit = 50): Promise<{ total: number; dots: number[] }> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid change-feed offset')
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) throw new Error('Invalid change-feed limit')
  const types = [...new Set(changeTypes.map(type => type.trim()).filter(type => FILING_CHANGE_TYPES.has(type)))]
  if (!types.length) throw new Error('Invalid change type')
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const src = `'${sqlLiteral(changesUrl)}'`
  const details = `'${sqlLiteral(detailsUrl)}'`
  const typeSql = types.map(type => `'${sqlLiteral(type)}'`).join(',')
  const where = `ch.change_type IN (${typeSql})`
  const countRes = await queryDuckDB(`
    SELECT count(DISTINCT ch.dot)::INTEGER AS total
    FROM ${src} ch
    JOIN (SELECT DISTINCT dot FROM ${details}) c ON c.dot = ch.dot
    WHERE ${where}
  `)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await queryDuckDB(`
    SELECT ch.dot
    FROM ${src} ch
    JOIN (SELECT DISTINCT dot FROM ${details}) c ON c.dot = ch.dot
    WHERE ${where}
    GROUP BY ch.dot
    ORDER BY max(epoch(coalesce(ch.source_updated_at, ch.first_observed_at))) DESC, ch.dot ASC
    LIMIT ${limit} OFFSET ${offset}
  `)
  return { total, dots: page.toArray().map((row: { dot: unknown }) => Number(row.dot)).filter(dot => Number.isSafeInteger(dot) && dot > 0) }
}

/** Distinct USDOTs with a filing-change row in the ledger window.
 *  The window matches the change ledger: days before the latest ledger time, not the wall clock.
 *  `total` is distinct USDOTs. It is not the number of change rows. */
export async function getFilingChangeCarrierPage(offset = 0, limit = 50, windowDays = 1): Promise<{ total: number; dots: number[] }> {
  if (!Number.isSafeInteger(windowDays) || windowDays <= 0) throw new Error('Invalid change-feed window')
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid change-feed offset')
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) throw new Error('Invalid change-feed limit')
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const src = `'${sqlLiteral(changesUrl)}'`
  const where = `category IN (${FILING_CHANGE_SQL}) AND epoch(coalesce(source_updated_at, first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - ${Math.floor(windowDays) * 86400} FROM ${src})`
  const countRes = await queryDuckDB(`SELECT count(DISTINCT dot)::INTEGER AS total FROM ${src} WHERE ${where}`)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await queryDuckDB(`
    SELECT dot
    FROM ${src}
    WHERE ${where}
    GROUP BY dot
    ORDER BY max(epoch(coalesce(source_updated_at, first_observed_at))) DESC, dot ASC
    LIMIT ${limit} OFFSET ${offset}
  `)
  return { total, dots: page.toArray().map((row: { dot: unknown }) => Number(row.dot)).filter(dot => Number.isSafeInteger(dot) && dot > 0) }
}

/** Distinct profile USDOTs whose insight key is one of the published shared values.
 *  A carrier on two of those values counts once. The total is not the sum of the board counts. */
export async function getInsightKeyCarrierPage(
  column: 'insight_phone_key' | 'insight_email_key' | 'insight_address_key',
  keys: string[],
  offset = 0,
  limit = 50
): Promise<{ total: number; dots: number[] }> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid list offset')
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100) throw new Error('Invalid list limit')
  const usable = keys.map(key => key.trim()).filter(Boolean).slice(0, 100)
  if (!usable.length) return { total: 0, dots: [] }
  const { db, conn } = await getDuckDB()
  const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
  const cols = await availableColumns(conn, detailsUrl)
  if (!cols.has(column)) throw new Error(`This snapshot has no ${column}`)
  const src = `'${sqlLiteral(detailsUrl)}'`
  const list = usable.map(key => `'${sqlLiteral(key)}'`).join(',')
  const where = `${column} IN (${list})`
  const countRes = await queryDuckDB(`SELECT count(DISTINCT dot)::INTEGER AS total FROM ${src} WHERE ${where}`)
  const total = Number(countRes.toArray()[0]?.total ?? 0)
  const page = await queryDuckDB(`
    SELECT DISTINCT dot
    FROM ${src}
    WHERE ${where}
    ORDER BY dot
    LIMIT ${limit} OFFSET ${offset}
  `)
  return { total, dots: page.toArray().map((row: { dot: unknown }) => Number(row.dot)).filter(dot => Number.isSafeInteger(dot) && dot > 0) }
}

export async function getCarrierChangeSummary(windowDays: number | null = 1, dot?: number) {
  return withDatasetCacheFallback(() => getCarrierChangeSummaryInner(windowDays, dot))
}

async function getCarrierChangeSummaryInner(windowDays: number | null = 1, dot?: number) {
  const { db, conn } = await getDuckDB()
  const changesUrl = await resolveDataSource(db, 'changes.parquet')
  const conditions: string[] = []
  if (typeof windowDays === 'number' && windowDays > 0) {
    conditions.push(`epoch(coalesce(source_updated_at, first_observed_at)) >= (SELECT max(epoch(coalesce(source_updated_at, first_observed_at))) - ${Math.floor(windowDays) * 86400} FROM '${changesUrl}')`)
  }
  if (dot !== undefined) {
    if (!Number.isSafeInteger(dot) || dot <= 0) throw new Error('Invalid carrier USDOT')
    conditions.push(`dot = ${dot}`)
  }
  conditions.push(`category IN (${FILING_CHANGE_SQL})`)
  const timeCondition = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const result = await queryDuckDB(`
    SELECT category, count(*)::INTEGER AS change_count
    FROM '${changesUrl}' ${timeCondition}
    GROUP BY category
  `)
  return result.toArray().map((row: any) => ({ category: String(row.category), count: Number(row.change_count) }))
}

export async function getChangeFeedMetadata(): Promise<ChangeFeedMetadata> {
  const response = await fetch(getParquetUrl('data/change-feed-meta.json'), { cache: 'no-cache' })
  if (!response.ok) throw new Error(`Change-feed metadata unavailable (HTTP ${response.status})`)
  return await response.json() as ChangeFeedMetadata
}
