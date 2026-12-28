// Column-flexible dataset reads: the ETL may add/drop projection fields; a
// hard-coded SELECT list breaks with Binder Errors (e.g. oos_date only lands
// when the OOS sub-resource is ingested). We resolve the real column surface
// once per dataset and alias missing columns to NULL.
import { queryDuckDB } from './connection'

const columnCache = new Map<string, Set<string>>()
const columnTasks = new Map<string, Promise<Set<string>>>()
// DESCRIBE types per returned column set, keyed by set identity so colExpr()
// can tell an integer column from a text one without a second round trip.
const columnTypes = new WeakMap<Set<string>, Map<string, string>>()

/** DuckDB type family: integers carry the PlainSkip workaround, text does not. */
function isIntegerType(type: string | undefined): boolean {
  return !!type && /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|INT\d+|UINT\d+)/i.test(type.trim())
}

export async function availableColumns(conn: any, url: string): Promise<Set<string>> {
  const hit = columnCache.get(url)
  if (hit) return hit
  const running = columnTasks.get(url)
  if (running) return running
  const fromClause = url.startsWith('omc_cache_') ? `'${url}'` : `'${url}'`
  const task = queryDuckDB(`DESCRIBE SELECT * FROM ${fromClause}`).then((res: any) => {
    const rows = res.toArray() as Array<{ column_name?: string; column_type?: string }>
    const cols = new Set<string>(rows.map(r => String(r.column_name)))
    const types = new Map<string, string>()
    for (const row of rows) types.set(String(row.column_name), String(row.column_type ?? ''))
    columnTypes.set(cols, types)
    columnCache.set(url, cols)
    return cols
  }).finally(() => columnTasks.delete(url))
  columnTasks.set(url, task)
  return task
}

export function colExpr(prefix: string, cols: Set<string>, name: string, alias?: string): string {
  const as = alias ?? name
  if (!cols.has(name)) return `NULL AS ${as}`
  const qual = prefix ? `${prefix}.` : ''
  // DuckDB-WASM throws "PlainSkip not implemented" when a filter skips rows of a
  // PLAIN INT32 bipd_insurance_required. Adding zero makes the scan materialize
  // the page. NULL + 0 is still NULL, and a stored integer is unchanged. The
  // workaround only applies to an integer column: when the artifact stores this
  // as VARCHAR, `+ 0` is a Binder Error that kills the whole profile query.
  if (name === 'bipd_insurance_required' && isIntegerType(columnTypes.get(cols)?.get(name))) {
    return `(${qual}${name} + 0) AS ${as}`
  }
  return alias ? `${qual}${name} AS ${alias}` : `${qual}${name}`
}
