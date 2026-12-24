/**
 * NHTSA vPIC decode cache written at harvest. One row is VIN positions 1-8
 * plus position 10. A blank NHTSA field stays blank.
 */
import { getDuckDB } from './useDuckDB'
import { remoteParquetAvailable, resolveDataSource } from './useDatasetCache'

export interface VinDecodeHit {
  pattern: string
  sampleVin: string
  make: string
  model: string
  year: number | null
  trim: string
  series: string
  vehicleType: string
  bodyClass: string
  gvwr: string
  engineModel: string
  fuel: string
  driveType: string
  trailerType: string
  trailerBody: string
  trailerLength: string
  axles: string
  plantCity: string
  plantCountry: string
  errorCode: string
  errorText: string
  decoded: boolean
  partial: boolean
}

export function vinPattern(vin: string): string {
  const raw = vin.trim().toUpperCase()
  return raw.length === 17 ? raw.slice(0, 8) + raw.slice(9, 10) : ''
}

function text(value: unknown): string {
  return value == null ? '' : String(value).trim()
}

function yearOf(value: unknown): number | null {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1980 && n <= 2039 ? n : null
}

function mapHit(row: Record<string, unknown>): VinDecodeHit {
  const make = text(row.make)
  const model = text(row.model)
  return {
    pattern: text(row.pattern),
    sampleVin: text(row.sample_vin),
    make,
    model,
    year: yearOf(row.model_year),
    trim: text(row.trim),
    series: text(row.series),
    vehicleType: text(row.vehicle_type),
    bodyClass: text(row.body_class),
    gvwr: text(row.gvwr),
    engineModel: text(row.engine_model),
    fuel: text(row.fuel),
    driveType: text(row.drive_type),
    trailerType: text(row.trailer_type),
    trailerBody: text(row.trailer_body),
    trailerLength: text(row.trailer_length),
    axles: text(row.axles),
    plantCity: text(row.plant_city),
    plantCountry: text(row.plant_country),
    errorCode: text(row.error_code),
    errorText: text(row.error_text),
    decoded: Boolean(make),
    partial: Boolean(make) && !model
  }
}

async function decodeSource(): Promise<{ conn: { query: (sql: string) => Promise<{ toArray: () => Array<Record<string, unknown>> }> }; source: string } | null> {
  const { db, conn } = await getDuckDB()
  const url = await resolveDataSource(db, 'vin_decode.parquet')
  if (!(await remoteParquetAvailable(url))) return null
  return { conn, source: url.replace(/'/g, "''") }
}

export async function lookupVinDecode(vins: string[]): Promise<Map<string, VinDecodeHit>> {
  const patterns = [...new Set(vins.map(vinPattern).filter(Boolean))]
  const found = new Map<string, VinDecodeHit>()
  if (!patterns.length) return found
  const located = await decodeSource()
  if (!located) return found
  const list = patterns.map(pattern => `'${pattern.replace(/'/g, "''")}'`).join(',')
  const res = await located.conn.query(`
    SELECT pattern, sample_vin, make, model, model_year, trim, series, vehicle_type,
           body_class, gvwr, engine_model, fuel, drive_type, trailer_type, trailer_body,
           trailer_length, axles, plant_city, plant_country, error_code, error_text,
           decoded, partial
    FROM '${located.source}'
    WHERE pattern IN (${list})
  `)
  for (const row of res.toArray()) {
    const hit = mapHit(row)
    if (hit.pattern) found.set(hit.pattern, hit)
  }
  return found
}

export async function lookupOneVin(vin: string): Promise<VinDecodeHit | null> {
  const pattern = vinPattern(vin)
  if (!pattern) return null
  const found = await lookupVinDecode([vin])
  return found.get(pattern) || null
}
