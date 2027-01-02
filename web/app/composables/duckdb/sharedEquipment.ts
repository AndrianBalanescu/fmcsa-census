// Other USDOTs that recorded the same VIN string, from vin_plate_index.parquet.
import { getDuckDB, queryDuckDB } from './connection'
import { availableColumns } from './datasetSchema'
import { sqlLiteral } from '../carrierSql'
import { ddMonYyToDateSql } from '../federalDates'
import { resolveDataSource } from '../useDatasetCache'
import { readCarrierNames } from '../useCarrierDetail'

export interface SharedEquipmentHit {
  vin: string
  dot: number
  name: string | null
  rows: number
  firstDate: string
  lastDate: string
  /** Other USDOTs on this same VIN string. A wide count is a burned or pooled string. */
  otherCarriers: number
}

/** Other USDOTs that recorded the same VIN string. Not a company link and not a risk grade. */
export async function getSharedEquipment(dot: number, vins: string[], signal?: AbortSignal): Promise<SharedEquipmentHit[]> {
  const cleanDot = Math.floor(dot)
  const keys = [...new Set(vins.map(v => v.trim().toUpperCase().replace(/\s/g, '')).filter(v => /^[A-HJ-NPR-Z0-9]{17}$/.test(v) && !/^(.)\1{16}$/.test(v)))].slice(0, 40)
  if (!keys.length || !Number.isSafeInteger(cleanDot) || cleanDot <= 0) return []
  const { db, conn } = await getDuckDB()
  const idxUrl = await resolveDataSource(db, 'vin_plate_index.parquet').catch(() => null)
  if (!idxUrl) return []
  const list = keys.map(v => `'${sqlLiteral(v)}'`).join(',')
  const source = sqlLiteral(idxUrl)
  const idxCols = await availableColumns(conn, idxUrl)
  const dateExpr = idxCols.has('insp_date')
    ? `strftime(min(${ddMonYyToDateSql('insp_date')}), '%Y-%m-%d') AS first_date,
        strftime(max(${ddMonYyToDateSql('insp_date')}), '%Y-%m-%d') AS last_date`
    : `CAST(NULL AS VARCHAR) AS first_date, CAST(NULL AS VARCHAR) AS last_date`
  const res = await queryDuckDB(`
    WITH hits AS (
      SELECT vin_norm, dot, count(*)::INTEGER AS n,
        ${dateExpr}
      FROM '${source}'
      WHERE vin_norm IN (${list}) AND dot IS NOT NULL AND dot <> ${cleanDot}
      GROUP BY vin_norm, dot
    ), wide AS (
      SELECT vin_norm, count(*)::INTEGER AS carriers FROM hits GROUP BY vin_norm
    )
    SELECT h.vin_norm, h.dot, h.n, h.first_date, h.last_date, w.carriers
    FROM hits h JOIN wide w USING (vin_norm)
    WHERE w.carriers <= 30
    ORDER BY w.carriers DESC, h.n DESC
    LIMIT 40
  `, { signal })
  const raw = res.toArray() as Array<Record<string, unknown>>
  if (!idxCols.has('insp_date') && raw.length) {
    const roadUrl = await resolveDataSource(db, 'roadside_units.parquet').catch(() => null)
    if (roadUrl) {
      const roadCols = await availableColumns(conn, roadUrl)
      if (roadCols.has('ymd') && roadCols.has('vin')) {
        const dotsForDates = [...new Set(raw.map(row => Number(row.dot)).filter(n => Number.isSafeInteger(n) && n > 0))]
        if (dotsForDates.length) {
          const dated = await queryDuckDB(`
            SELECT upper(regexp_replace(vin, '\\s', '', 'g')) AS vin_norm, dot,
              strftime(try_strptime(printf('%08d', min(ymd)), '%Y%m%d'), '%Y-%m-%d') AS first_date,
              strftime(try_strptime(printf('%08d', max(ymd)), '%Y%m%d'), '%Y-%m-%d') AS last_date
            FROM '${sqlLiteral(roadUrl)}'
            WHERE dot IN (${dotsForDates.join(',')})
              AND upper(regexp_replace(vin, '\\s', '', 'g')) IN (${list})
              AND ymd IS NOT NULL
            GROUP BY 1, 2
          `, { signal })
          const dates = new Map<string, { first: string; last: string }>()
          for (const row of dated.toArray() as Array<Record<string, unknown>>) {
            dates.set(`${row.vin_norm}|${row.dot}`, {
              first: String(row.first_date || ''),
              last: String(row.last_date || '')
            })
          }
          for (const row of raw) {
            const span = dates.get(`${row.vin_norm}|${row.dot}`)
            if (!span) continue
            row.first_date = span.first
            row.last_date = span.last
          }
        }
      }
    }
  }
  const dots = [...new Set(raw.map(r => Number(r.dot)).filter(n => Number.isSafeInteger(n) && n > 0))]
  const names = new Map<number, string>()
  if (dots.length) {
    // The opened card used to read the whole 202 MB national profile file just to
    // name the other carriers that recorded the same VIN. The shared query server
    // answers the same names; the local read stays for a generation without the
    // file or a server that does not answer.
    const served = await readCarrierNames(dots)
    if (served) {
      for (const [dot, name] of served) names.set(dot, name)
    } else {
      const detailsUrl = await resolveDataSource(db, 'carriers_details.parquet')
      const details = sqlLiteral(detailsUrl)
      const named = await queryDuckDB(`SELECT dot, name FROM '${details}' WHERE dot IN (${dots.join(',')})`, { signal })
      for (const row of named.toArray() as Array<Record<string, unknown>>) names.set(Number(row.dot), String(row.name || ''))
    }
  }
  return raw.map(row => ({
    vin: String(row.vin_norm || ''),
    dot: Number(row.dot),
    name: names.get(Number(row.dot)) || null,
    rows: Number(row.n || 0),
    firstDate: String(row.first_date || ''),
    lastDate: String(row.last_date || ''),
    otherCarriers: Number(row.carriers || 0)
  }))
}
