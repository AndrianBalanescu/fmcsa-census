import type { CarrierPredicate } from './useCarrierFilters'
import { MAX_AGE_DAYS, missingPredicateColumns, missingVehicleColumns, predicateUsesSafety, vehicleListColumn, vehicleRangeColumn } from './useCarrierFilters'

// Pure SQL text builders for carrier search filters. No connection or module state:
// each function takes its inputs and returns SQL text. useDuckDB.ts runs the text.

function stateList(state: string[] | undefined): string[] {
  if (!state) return []
  return state
    .map(s => String(s).trim().toUpperCase())
    .filter(s => s && s !== 'ALL' && /^[A-Z0-9]{2,4}$/.test(s))
}

/** Build `col IN ('A','B')` (or a single equality) with escaping. */
export function stateClause(state: string[] | undefined, prefix = ''): string | null {
  const list = stateList(state)
  if (list.length === 0) return null
  const col = `${prefix}st`
  const singleState = list[0]
  if (list.length === 1 && singleState !== undefined) return `${col} = '${sqlLiteral(singleState)}'`
  return `${col} IN (${list.map(s => `'${sqlLiteral(s)}'`).join(', ')})`
}

// Queries here are SQL text. A value inside '...' writes an apostrophe as ''.
// City, name, and address text can contain one (O'FALLON). One quote would end
// the string and leave the rest as broken SQL. Report numbers, VINs, plates,
// and file paths go through this same function so the rule lives in one place.
export function sqlLiteral(value: string): string {
  return value.replace(/'/g, "''")
}

function qcol(prefix: string, name: string): string {
  return `${prefix}${name}`
}

function blankColumn(column: string): string {
  return `nullif(trim(cast(${column} AS VARCHAR)), '') IS NULL`
}

function flagYes(column: string): string {
  return `upper(trim(cast(${column} AS VARCHAR))) IN ('Y', 'X')`
}

function flagNo(column: string): string {
  return `upper(trim(cast(${column} AS VARCHAR))) = 'N'`
}

function flagBlank(column: string): string {
  return `upper(trim(coalesce(cast(${column} AS VARCHAR), ''))) NOT IN ('Y', 'X', 'N')`
}

function ymdColumn(column: string): string {
  return `replace(substr(trim(cast(${column} AS VARCHAR)), 1, 10), '-', '')`
}

function boundClause(column: string, min?: number, max?: number): string[] {
  const clauses: string[] = []
  if (typeof min === 'number' && Number.isFinite(min) && min >= 0) clauses.push(`${column} >= ${Math.trunc(min)}`)
  if (typeof max === 'number' && Number.isFinite(max) && max >= 0) clauses.push(`${column} <= ${Math.trunc(max)}`)
  return clauses
}

/** UTC calendar day minus `days`. DuckDB-WASM rejects DATE minus INTERVAL or INTEGER. */
function utcDaysAgo(days: number): string {
  const now = new Date()
  const utc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days)
  return new Date(utc).toISOString().slice(0, 10)
}

function ageClause(column: string, op: 'within' | 'older' | 'none', days?: number): string {
  // last_insp_date / last_crash_date are VARCHAR YYYYMMDD. try_strptime yields TIMESTAMP.
  // Compare the parsed DATE to a DATE literal. WASM 1.33 fails both
  // `current_date - INTERVAL 90 DAY` and `current_date - 90`.
  const parsed = `CAST(try_strptime(nullif(trim(cast(${column} AS VARCHAR)), ''), '%Y%m%d') AS DATE)`
  if (op === 'none') return `${parsed} IS NULL`
  const n = Math.min(Math.trunc(days ?? NaN), MAX_AGE_DAYS)
  if (!Number.isFinite(n) || n < 0) return 'FALSE'
  const cutoff = utcDaysAgo(n)
  if (op === 'within') return `${parsed} >= DATE '${cutoff}'`
  return `${parsed} < DATE '${cutoff}'`
}

export function carshipHas(column: string, letter: string): string {
  if (!/^[A-Z]$/.test(letter)) throw new Error(`Invalid carship letter: ${letter}`)
  return `(';' || upper(trim(cast(${column} AS VARCHAR))) || ';') LIKE '%;${sqlLiteral(letter)};%'`
}

export function censusClauses(predicates: CarrierPredicate[], prefix: string): string[] {
  const clauses: string[] = []
  for (const predicate of predicates) {
    if (predicate.kind === 'states') {
      const state = stateClause(predicate.values, prefix)
      if (state) clauses.push(state)
    } else if (predicate.kind === 'text') {
      const column = qcol(prefix, predicate.id)
      const value = sqlLiteral(predicate.value.toUpperCase())
      if (predicate.id === 'city' || predicate.id === 'business_org_desc') clauses.push(`UPPER(${column}) LIKE '%${value}%'`)
      else if (predicate.id === 'zip') clauses.push(`UPPER(trim(cast(${column} AS VARCHAR))) LIKE '${sqlLiteral(predicate.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}%'`)
      else if (predicate.id === 'country') clauses.push(`UPPER(trim(cast(${column} AS VARCHAR))) = '${sqlLiteral(predicate.value.toUpperCase())}'`)
    } else if (predicate.kind === 'range' && !predicateUsesSafety(predicate)) {
      clauses.push(...boundClause(qcol(prefix, predicate.field), predicate.min, predicate.max))
      if (predicate.field === 'mcs150_mileage' && (predicate.yearMin != null || predicate.yearMax != null)) {
        const year = `try_cast(nullif(trim(cast(${qcol(prefix, 'mcs150_mileage_year')} AS VARCHAR)), '') AS INTEGER)`
        clauses.push(...boundClause(year, predicate.yearMin, predicate.yearMax))
      }
    } else if (predicate.kind === 'carship') {
      const column = qcol(prefix, 'carship')
      const letters = predicate.values.filter(value => value !== 'blank')
      const parts: string[] = []
      for (const letter of letters) parts.push(carshipHas(column, letter))
      if (predicate.values.includes('blank')) parts.push(blankColumn(column))
      if (parts.length) clauses.push(parts.length === 1 ? parts[0]! : `(${parts.join(' OR ')})`)
    } else if (predicate.kind === 'op') {
      const column = qcol(prefix, 'op_type')
      const letters = predicate.values.filter(value => value !== 'blank').map(value => `'${sqlLiteral(value)}'`)
      const parts: string[] = []
      if (letters.length === 1) parts.push(`upper(trim(cast(${column} AS VARCHAR))) = ${letters[0]}`)
      else if (letters.length > 1) parts.push(`upper(trim(cast(${column} AS VARCHAR))) IN (${letters.join(', ')})`)
      if (predicate.values.includes('blank')) parts.push(blankColumn(column))
      if (parts.length) clauses.push(parts.length === 1 ? parts[0]! : `(${parts.join(' OR ')})`)
    } else if (predicate.kind === 'authority') {
      const column = qcol(prefix, predicate.field)
      if (predicate.value === 'blank') clauses.push(blankColumn(column))
      else clauses.push(`upper(trim(cast(${column} AS VARCHAR))) = '${sqlLiteral(predicate.value)}'`)
    } else if (predicate.kind === 'anyAuthority') {
      clauses.push(`(${qcol(prefix, 'common_authority_status')} = 'A' OR ${qcol(prefix, 'contract_authority_status')} = 'A' OR ${qcol(prefix, 'broker_authority_status')} = 'A')`)
    } else if (predicate.kind === 'flag') {
      const column = qcol(prefix, predicate.field)
      if (predicate.value === 'Y') clauses.push(flagYes(column))
      else if (predicate.value === 'N') clauses.push(flagNo(column))
      else clauses.push(flagBlank(column))
    } else if (predicate.kind === 'rating') {
      const column = qcol(prefix, 'safety_rating')
      const letters = predicate.values.filter(value => value !== 'unrated').map(value => `'${sqlLiteral(value)}'`)
      const parts: string[] = []
      if (letters.length === 1) parts.push(`upper(trim(cast(${column} AS VARCHAR))) = ${letters[0]}`)
      else if (letters.length > 1) parts.push(`upper(trim(cast(${column} AS VARCHAR))) IN (${letters.join(', ')})`)
      if (predicate.values.includes('unrated')) parts.push(`upper(trim(coalesce(cast(${column} AS VARCHAR), ''))) IN ('', 'NONE')`)
      if (parts.length) clauses.push(parts.length === 1 ? parts[0]! : `(${parts.join(' OR ')})`)
    } else if (predicate.kind === 'status') {
      const column = qcol(prefix, 'status')
      const letters = predicate.values.map(value => `'${sqlLiteral(value)}'`)
      clauses.push(letters.length === 1
        ? `upper(trim(cast(${column} AS VARCHAR))) = ${letters[0]}`
        : `upper(trim(cast(${column} AS VARCHAR))) IN (${letters.join(', ')})`)
    } else if (predicate.kind === 'oos') {
      const column = qcol(prefix, 'oos_date')
      clauses.push(predicate.value === 'present' ? `NOT (${blankColumn(column)})` : blankColumn(column))
    } else if (predicate.kind === 'date') {
      if (!/^\d{8}$/.test(predicate.day)) throw new Error(`Invalid date filter day: ${predicate.day}`)
      const normalized = ymdColumn(qcol(prefix, predicate.field))
      const cmp = predicate.op === 'before' ? '<=' : '>='
      clauses.push(`(regexp_matches(${normalized}, '^[0-9]{8}$') AND ${normalized} ${cmp} '${predicate.day}')`)
    }
  }
  return clauses
}

export function safetyClauses(predicates: CarrierPredicate[], prefix: string): string[] {
  const clauses: string[] = []
  for (const predicate of predicates) {
    if (predicate.kind === 'range' && predicateUsesSafety(predicate)) {
      clauses.push(...boundClause(qcol(prefix, predicate.field), predicate.min, predicate.max))
    } else if (predicate.kind === 'age') {
      clauses.push(ageClause(qcol(prefix, predicate.field), predicate.op, predicate.days))
    }
  }
  return clauses
}

// Vehicle attributes live in carrier_vehicles.parquet: one row per USDOT with list
// columns built from the roadside VINs and the NHTSA vPIC decode. A predicate becomes
// a USDOT membership test, never a join. The source is the resolved file URL, already
// escaped by the caller, or a registered cache name.
export function vehicleClauses(predicates: CarrierPredicate[], dotExpr: string, vehicleSource: string): string[] {
  const clauses: string[] = []
  for (const predicate of predicates) {
    if (predicate.kind === 'vehicleList') {
      const column = vehicleListColumn(predicate.field)
      const values = predicate.values.map(value => `'${sqlLiteral(value)}'`)
      if (!values.length) continue
      const list = values.length === 1 ? `[${values[0]}]` : `[${values.join(', ')}]`
      clauses.push(`${dotExpr} IN (SELECT dot FROM ${vehicleSource} WHERE list_has_any(${column}, ${list}))`)
    } else if (predicate.kind === 'vehicleRange') {
      const column = vehicleRangeColumn(predicate.field)
      const min = predicate.min
      const max = predicate.max
      const bounds: string[] = []
      if (typeof min === 'number' && Number.isFinite(min)) bounds.push(`list_max(${column}) >= ${Math.trunc(min)}`)
      if (typeof max === 'number' && Number.isFinite(max)) {
        const edge = Math.trunc(max) + 1
        if (edge >= 1 && edge <= 4000) bounds.push(`list_min(${column}) < ${edge}`)
      }
      if (!bounds.length) continue
      clauses.push(`${dotExpr} IN (SELECT dot FROM ${vehicleSource} WHERE ${column} IS NOT NULL AND ${bounds.join(' AND ')})`)
    }
  }
  return clauses
}

export function assertVehicleColumns(predicates: CarrierPredicate[], vehicles: Set<string>) {
  const missing = missingVehicleColumns(predicates, vehicles)
  if (missing.length) {
    throw new Error(`This snapshot has no ${missing.join(', ')} column, so that filter cannot run.`)
  }
}

export function assertPredicateColumns(predicates: CarrierPredicate[], census: Set<string>, safety: Set<string>) {
  const missing = missingPredicateColumns(predicates, census, safety)
  if (missing.length) {
    throw new Error(`This snapshot has no ${missing.join(', ')} column, so that filter cannot run.`)
  }
}
