/**
 * One page of a carrier's inspection history, with optional date span, search,
 * and recorded OOS, violation, level, and report-state filters.
 * Counts come from inspections_history.parquet. Search also reads roadside units
 * and MCMIS citation lines for that USDOT.
 */
import {
  availableColumns,
  countCarrierInspections,
  getCarrierInspectionHistory,
  getCarrierInspectionsBetween,
  getDuckDB,
  queryCarrierInspectionsWhere,
  withFocusedInspection,
  type InspectionRecord
} from './useDuckDB'
import { fetchRoadsideUnitsForSearch, type RoadsideTractorRecord } from './useCarrierFleet'
import { remoteParquetAvailable, resolveDataSource } from './useDatasetCache'
import { catalogSmsEntry, fetchViolationCatalog, smsCatalogCode } from './useCarrierViolations'
import { readCarrierDetail } from './useCarrierDetail'
import { mapInspectionRow } from './duckdb/inspectionHistory'

export const DOCKET_PAGE_SIZE = 25

export interface DocketFilters {
  oosOnly?: boolean
  violationsOnly?: boolean
  level?: number | null
  state?: string
}

export interface DocketPageRequest {
  dot: number
  page: number
  pageSize?: number
  start?: number | null
  end?: number | null
  query?: string
  focusQuery?: string
  filters?: DocketFilters
}

export interface DocketPage {
  rows: InspectionRecord[]
  total: number
  page: number
  pageSize: number
}

function compactToken(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function sqlText(value: string): string {
  return value.replace(/'/g, "''")
}

function dateWhere(start?: number | null, end?: number | null): string {
  if (start == null || end == null) return ''
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) return ''
  return `AND date >= ${start} AND date <= ${end}`
}

function filterWhere(filters?: DocketFilters): string {
  if (!filters) return ''
  const parts: string[] = []
  if (filters.oosOnly) parts.push('oos IS NOT NULL AND oos > 0')
  if (filters.violationsOnly) parts.push('viol IS NOT NULL AND viol > 0')
  const level = filters.level
  if (level != null && Number.isInteger(level) && level >= 1 && level <= 6) parts.push(`lvl IS NOT NULL AND lvl = ${level}`)
  const state = (filters.state || '').trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(state)) parts.push(`upper(st) = '${state}'`)
  return parts.length ? `AND ${parts.join(' AND ')}` : ''
}

export function docketFiltersActive(filters?: DocketFilters): boolean {
  return Boolean(filterWhere(filters))
}

/** Distinct report states on this USDOT's history file. */
export async function listCarrierInspectionStates(dotNumber: number): Promise<string[]> {
  const dot = Math.floor(Number(dotNumber))
  if (!dot || dot <= 0) return []
  const detail = await readCarrierDetail(dot)
  if (detail) return detail.history.states
  const { db, conn } = await getDuckDB()

  // Fast path: carrier_signals carries sorted json list of distinct states
  try {
    const signalsUrl = await resolveDataSource(db, 'carrier_signals.parquet')
    if (await remoteParquetAvailable(signalsUrl)) {
      const cols = await availableColumns(conn, signalsUrl)
      if (cols.has('states')) {
        const fromSignals = `'${signalsUrl.replace(/'/g, "''")}'`
        const res = await conn.query(`SELECT states FROM ${fromSignals} WHERE dot = ${dot}`)
        const row = res.toArray()[0] as { states?: unknown } | undefined
        if (row?.states != null) {
          const raw = String(row.states)
          try {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) {
              return parsed.map((s: unknown) => String(s || '').trim().toUpperCase()).filter((s: string) => /^[A-Z]{2}$/.test(s))
            }
          } catch {
            // raw json parsing fallback
          }
        }
      }
    }
  } catch (err) {
    console.warn(`Could not read states from carrier_signals for DOT ${dot}, falling back to history scan:`, err)
  }

  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const from = `'${historyUrl.replace(/'/g, "''")}'`
  const res = await conn.query(`
    SELECT DISTINCT upper(trim(st)) AS st
    FROM ${from}
    WHERE dot = ${dot} AND st IS NOT NULL AND length(trim(st)) = 2
    ORDER BY 1
  `)
  return res.toArray()
    .map((row: { st?: unknown }) => String(row.st || '').trim().toUpperCase())
    .filter((st: string) => /^[A-Z]{2}$/.test(st))
}

function unitHaystack(unit: RoadsideTractorRecord): { text: string; compact: string } {
  const text = [
    unit.vin,
    unit.make,
    unit.recordedMake,
    unit.model,
    unit.year != null ? String(unit.year) : '',
    unit.license,
    unit.licenseState,
    `${unit.licenseState} ${unit.license}`,
    unit.reportNumber,
    [unit.year, unit.make, unit.model].filter(Boolean).join(' ')
  ].filter(Boolean).join(' ').toUpperCase()
  return { text, compact: compactToken(text) }
}

function unitMatchesToken(unit: RoadsideTractorRecord, token: string): boolean {
  const hay = unitHaystack(unit)
  const upper = token.toUpperCase()
  if (hay.text.includes(upper)) return true
  const compact = compactToken(token)
  return compact.length >= 2 && hay.compact.includes(compact)
}

function historyTokenSql(token: string, cols: Set<string>): string {
  const upper = sqlText(token.toUpperCase())
  const compact = compactToken(token)
  const like = `'%${upper}%'`
  const parts = [
    `cast(date AS VARCHAR) LIKE ${like}`,
    `upper(coalesce(st, '')) LIKE ${like}`,
    `upper(coalesce(loc, '')) LIKE ${like}`,
    `('L' || cast(lvl AS VARCHAR)) = '${upper}'`
  ]
  if (cols.has('report_no')) parts.push(`upper(coalesce(report_no, '')) LIKE ${like}`)
  if (cols.has('inspection_id')) parts.push(`upper(coalesce(inspection_id, '')) LIKE ${like}`)
  if (cols.has('shipper')) parts.push(`upper(coalesce(shipper, '')) LIKE ${like}`)
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    parts.push(`cast(date AS VARCHAR) = '${sqlText(token.replaceAll('-', ''))}'`)
  }
  if (compact.length >= 2 && compact !== upper) {
    if (cols.has('report_no')) parts.push(`regexp_replace(upper(coalesce(report_no, '')), '[^A-Z0-9]', '', 'g') LIKE '%${sqlText(compact)}%'`)
    if (cols.has('inspection_id')) parts.push(`regexp_replace(upper(coalesce(inspection_id, '')), '[^A-Z0-9]', '', 'g') LIKE '%${sqlText(compact)}%'`)
  }
  return `(${parts.join(' OR ')})`
}

async function violationTokenSql(dot: number, token: string): Promise<string> {
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'inspection_violations.parquet')
  if (!(await remoteParquetAvailable(url))) return ''
  const source = url.replace(/'/g, "''")
  const upper = sqlText(token.toUpperCase())
  const compact = compactToken(token)
  const clauses = [
    `upper(coalesce(viol_code, '')) LIKE '%${upper}%'`,
    `upper(coalesce(viol_desc, '')) LIKE '%${upper}%'`
  ]
  if (compact.length >= 2) {
    clauses.push(`regexp_replace(upper(coalesce(viol_code, '')), '[^A-Z0-9]', '', 'g') LIKE '%${sqlText(compact)}%'`)
  }
  await fetchViolationCatalog()
  const sms = catalogSmsEntry(token) || catalogSmsEntry(smsCatalogCode(token))
  if (sms?.basicDesc) clauses.push(`upper(coalesce(viol_desc, '')) LIKE '%${sqlText(sms.basicDesc.toUpperCase())}%'`)
  const ids = await conn.query(`
    SELECT DISTINCT inspection_id
    FROM '${source}'
    WHERE dot = ${dot} AND (${clauses.join(' OR ')})
  `)
  const list = ids.toArray()
    .map((row: { inspection_id?: unknown }) => String(row.inspection_id || '').trim())
    .filter((id: string) => /^\d{1,12}$/.test(id))
  if (!list.length) return ''
  return `inspection_id IN (${list.map(id => `'${id}'`).join(', ')})`
}

async function searchWhere(dot: number, query: string, start?: number | null, end?: number | null, filters?: DocketFilters): Promise<string> {
  const tokens = query.trim().split(/\s+/).filter(Boolean)
  const base = `${dateWhere(start, end)} ${filterWhere(filters)}`.trim()
  if (!tokens.length) return base
  const { db, conn } = await getDuckDB()
  const historyUrl = await resolveDataSource(db, 'inspections_history.parquet')
  const cols = await availableColumns(conn, historyUrl)
  const units = await fetchRoadsideUnitsForSearch(dot, start, end)
  const clauses: string[] = []
  for (const token of tokens) {
    const parts = [historyTokenSql(token, cols)]
    const reports = [...new Set(
      units.filter(unit => unitMatchesToken(unit, token)).map(unit => unit.reportNumber.trim()).filter(Boolean)
    )]
    if (reports.length && cols.has('report_no')) {
      parts.push(`upper(trim(coalesce(report_no, ''))) IN (${reports.map(report => `'${sqlText(report.toUpperCase())}'`).join(', ')})`)
    }
    const viol = cols.has('inspection_id') ? await violationTokenSql(dot, token) : ''
    if (viol) parts.push(viol)
    clauses.push(`(${parts.join(' OR ')})`)
  }
  return `${base} AND ${clauses.join(' AND ')}`
}

export async function loadDocketPage(request: DocketPageRequest): Promise<DocketPage> {
  const pageSize = Math.max(1, Math.min(200, Math.floor(request.pageSize || DOCKET_PAGE_SIZE)))
  const page = Math.max(1, Math.floor(request.page || 1))
  const offset = (page - 1) * pageSize
  const query = (request.query || '').trim()
  const start = request.start ?? null
  const end = request.end ?? null
  const ranged = start != null && end != null
  const filters = request.filters
  const defaultFirstPage = page === 1 && pageSize === DOCKET_PAGE_SIZE && !query && start == null && end == null && !docketFiltersActive(filters)
  const detail = defaultFirstPage ? await readCarrierDetail(request.dot) : null
  let rows: InspectionRecord[]
  let total: number
  if (detail) {
    total = detail.history.total
    rows = detail.history.rows.map(row => mapInspectionRow({ dot: request.dot, dur_min: null, gcvw: null, ...row }))
  } else if (query) {
    const extra = await searchWhere(request.dot, query, ranged ? start : null, ranged ? end : null, filters)
    total = await countCarrierInspections(request.dot, extra)
    rows = total ? await queryCarrierInspectionsWhere(request.dot, extra, pageSize, offset) : []
  } else if (ranged || docketFiltersActive(filters)) {
    const extra = `${ranged ? dateWhere(start, end) : ''} ${filterWhere(filters)}`.trim()
    total = await countCarrierInspections(request.dot, extra)
    rows = total ? await queryCarrierInspectionsWhere(request.dot, extra, pageSize, offset) : []
  } else {
    total = await countCarrierInspections(request.dot)
    rows = await getCarrierInspectionHistory(request.dot, pageSize, offset)
  }
  if (request.focusQuery) {
    rows = await withFocusedInspection(request.dot, rows, request.focusQuery)
  }
  const lastPage = Math.max(1, Math.ceil(total / pageSize) || 1)
  return { rows, total, page: Math.min(page, lastPage), pageSize }
}
