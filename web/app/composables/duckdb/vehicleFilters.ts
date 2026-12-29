import { getDuckDB } from './connection'
import { availableColumns } from './datasetSchema'
import { remoteParquetAvailable, resolveDataSource } from '../useDatasetCache'
import { predicateUsesVehicles, type CarrierPredicate } from '../useCarrierFilters'
import { sqlLiteral, vehicleClauses } from '../carrierSql'

// Vehicle attributes: carrier_vehicles.parquet, one row per USDOT with makes, models,
// years, trailer_bodies, trailer_lengths, and body_classes list columns decoded from
// the roadside VINs. A vehicle filter is a USDOT membership test against this file.
let vehicleSourceTask: Promise<string | null> | null = null

/** Resolved carrier_vehicles.parquet URL, or null when this snapshot has no file. */
function vehicleUrl(): Promise<string | null> {
  if (!vehicleSourceTask) {
    vehicleSourceTask = (async () => {
      const { db } = await getDuckDB()
      const url = await resolveDataSource(db, 'carrier_vehicles.parquet')
      if (!(await remoteParquetAvailable(url))) return null
      return url
    })().catch((err) => {
      vehicleSourceTask = null
      throw err
    })
  }
  return vehicleSourceTask
}

// The columns vehicleClauses reads. A generation that predates a column must fail the
// filter instead of matching every carrier on the empty list.
const VEHICLE_COLUMNS = ['dot', 'makes', 'models', 'years', 'trailer_bodies', 'trailer_lengths']

/** SQL AND-fragment for the vehicle predicates. Empty when none. Throws when the file is missing. */
export async function vehicleClause(
  conn: any,
  predicates: CarrierPredicate[],
  dotExpr: string
): Promise<string> {
  const wanted = predicates.filter(predicateUsesVehicles)
  if (!wanted.length) return ''
  const url = await vehicleUrl()
  if (!url) throw new Error('This snapshot has no carrier_vehicles file, so a vehicle filter cannot run.')
  const columns = await availableColumns(conn, url)
  for (const name of VEHICLE_COLUMNS) {
    if (!columns.has(name)) {
      throw new Error(`carrier_vehicles.parquet is missing ${name}, so a vehicle filter cannot run.`)
    }
  }
  const source = url.startsWith('omc_cache_') ? `'${url}'` : `'${sqlLiteral(url)}'`
  return vehicleClauses(wanted, dotExpr, source).join(' AND ')
}

export interface VehicleVocabulary {
  makes: { value: string; label: string; count: number }[]
  models: { value: string; label: string; count: number }[]
  trailerBodies: { value: string; label: string; count: number }[]
}

let vocabularyTask: Promise<VehicleVocabulary | null> | null = null

/** Distinct values the vehicle filters offer, most seen first. Null when the file is absent. */
export function getVehicleVocabulary(): Promise<VehicleVocabulary | null> {
  if (!vocabularyTask) {
    vocabularyTask = (async () => {
      const { conn } = await getDuckDB()
      const url = await vehicleUrl()
      if (!url) return null
      const source = url.startsWith('omc_cache_') ? `'${url}'` : `'${sqlLiteral(url)}'`
      const read = async (column: string) => {
        const res = await conn.query(
          `SELECT b AS value, count(*)::INTEGER AS n FROM (SELECT unnest(${column}) AS b FROM ${source}) GROUP BY 1 ORDER BY n DESC, value ASC`
        )
        const rows = res.toArray().map((row: any) => ({
          value: String(row.value),
          label: String(row.value),
          count: Number(row.n)
        }))
        return rows
      }
      return {
        makes: await read('makes'),
        models: await read('models'),
        trailerBodies: await read('trailer_bodies')
      }
    })().catch((err) => {
      vocabularyTask = null
      console.warn('Could not read the vehicle vocabulary:', err)
      return null
    })
  }
  return vocabularyTask
}

