/** File points: points cleaner than this safety file's pooled out-of-service share.
 *  One row is the vehicle inspections. The other row is the driver inspections.
 *  Mean file points is the average of those two rows. A row with no inspections
 *  is left out, and the mean exists only when both rows exist.
 *  Below five inspections, ten inspections at the file's pooled share are included
 *  before the comparison, so one stop cannot read as 0 or 100.
 *  This is not a safety rating and it does not decide who may haul a load. */

export const FILE_POINTS_FLOOR = 5
export const FILE_POINTS_PRIOR = 10
/** A green whole-market score past this line is the desk's holy cow. Not a rating. */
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
  const share = n < FILE_POINTS_FLOOR
    ? (100 * (oos + FILE_POINTS_PRIOR * (pooledRate / 100))) / (n + FILE_POINTS_PRIOR)
    : Number(rate)
  if (!Number.isFinite(share)) return null
  return Math.round((pooledRate - share) * 10) / 10
}

export function meanFilePoints(
  vehicle: number | null,
  driver: number | null,
): number | null {
  if (vehicle == null || driver == null) return null
  return Math.round(((vehicle + driver) / 2) * 10) / 10
}
