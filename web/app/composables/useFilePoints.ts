/** Gap: this safety file's pooled out-of-service share minus the company's share.
 *  One row is the vehicle inspections. The other row is the driver inspections.
 *  AVG is the average of those two rows. A row with no inspections
 *  is left out, and the average exists only when both rows exist.
 *  From 1 to 4 inspections, pool-rate inspections are added until the
 *  denominator is 5, so one stop cannot read as 0 or 100.
 *  The signed number is this file's pooled share minus the company's share. */

export const FILE_POINTS_FLOOR = 5

/** Round to one decimal the way DuckDB `round(x, 1)` does: half away from zero.
 *  Math.round(-2.5) is -2, while SQL round(-0.25, 1) is -0.3; the two paths must
 *  print the same signed gap. */
export function round1(value: number): number {
  const scaled = value * 10
  return (Math.sign(scaled) * Math.round(Math.abs(scaled))) / 10
}

/** Share in percent. From 1 to the floor, the missing inspections sit at `pooledRate`. */
export function shrunkShare(inspections: number, hits: number, pooledRate: number): number {
  if (inspections >= FILE_POINTS_FLOOR) return (100 * hits) / inspections
  const missing = FILE_POINTS_FLOOR - inspections
  return (100 * (hits + missing * (pooledRate / 100))) / FILE_POINTS_FLOOR
}
/** A green AVG past this line is named on the desk. */
export const HOLY_COW_POINTS = 12.9
export const HEAVY_COUNT_LEADERS = 100

export function filePoints(
  inspections: number | null | undefined,
  oosCount: number | null | undefined,
  rate: number | null | undefined,
  pooledRate: number | null | undefined,
): number | null {
  if (pooledRate == null || !Number.isFinite(pooledRate)) return null
  const n = inspections ?? 0
  if (n < 1) return null
  const oos = oosCount == null ? (Number(rate) / 100) * n : Number(oosCount)
  if (!Number.isFinite(oos)) return null
  if (n >= FILE_POINTS_FLOOR && (rate == null || !Number.isFinite(Number(rate)))) return null
  const share = n < FILE_POINTS_FLOOR ? shrunkShare(n, oos, pooledRate) : Number(rate)
  if (!Number.isFinite(share)) return null
  return round1(pooledRate - share)
}

export function meanFilePoints(
  vehicle: number | null,
  driver: number | null,
): number | null {
  if (vehicle == null || driver == null) return null
  return round1((vehicle + driver) / 2)
}
