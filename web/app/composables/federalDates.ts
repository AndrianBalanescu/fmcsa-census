/** DD-MON-YY → YYYYMMDD. The year is 20xx, the same rule as ingest/federal_dates.py.
 *  DuckDB strptime '%y' is not this rule. */
const MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
}

export function ddMonYyToYmd(raw: string | null | undefined): number {
  const text = (raw || '').trim().toUpperCase()
  const match = /^(\d{2})-([A-Z]{3})-(\d{2})$/.exec(text)
  const month = match ? MONTHS[match[2]!] : undefined
  if (!match || !month) return 0
  return Number(`20${match[3]}${month}${match[1]}`)
}

/** DuckDB DATE expression. ``column`` is a SQL expression the caller controls. */
export function ddMonYyToDateSql(column: string): string {
  const col = `upper(trim(${column}))`
  const month = `substr(${col}, 4, 3)`
  const arms = Object.entries(MONTHS).map(([name, num]) => `WHEN '${name}' THEN '${num}'`).join(' ')
  const ymd = `CASE WHEN regexp_matches(${col}, '^[0-9][0-9]-[A-Z][A-Z][A-Z]-[0-9][0-9]$') THEN try_cast('20' || substr(${col}, 8, 2) || CASE ${month} ${arms} ELSE NULL END || substr(${col}, 1, 2) AS INTEGER) ELSE NULL END`
  return `try_strptime(printf('%08d', ${ymd}), '%Y%m%d')`
}
