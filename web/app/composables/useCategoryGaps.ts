import { ref } from 'vue'
import {
  getCategoryHits,
  getCategoryPool,
  type CarrierSearchResult,
  type CategoryStopCounts,
  type SnapshotOosMarket,
} from './useDuckDB'

/** Poster order. Numbers stand in until the icons arrive. */
export const CATEGORY_GAPS = [
  { n: 1, key: 'unsafe', label: 'Unsafe Driving' },
  { n: 2, key: 'crash', label: 'Crash' },
  { n: 3, key: 'hos', label: 'Hours-of-Service' },
  { n: 4, key: 'maint', label: 'Vehicle Maintenance' },
  { n: 5, key: 'drugs', label: 'Drugs / Alcohol' },
  { n: 6, key: 'hazmat', label: 'Hazmat' },
  { n: 7, key: 'fitness', label: 'Driver Fitness' },
] as const

export type CategoryGapKey = (typeof CATEGORY_GAPS)[number]['key']

const FLOOR = 5

export const categoryPool = ref<CategoryStopCounts | null | undefined>(undefined)
export const categoryHits = ref(new Map<number, CategoryStopCounts>())

let hitsToken = 0

/** Pool once, then the stops for the rows on screen. */
export function refreshCategoryHits(dots: number[]) {
  if (!dots.length) return
  if (categoryPool.value === undefined) {
    void getCategoryPool().then(pool => { categoryPool.value = pool })
  }
  const token = ++hitsToken
  void getCategoryHits(dots).then(map => {
    if (token === hitsToken) categoryHits.value = map
  })
}

/** A large filing with almost no vehicle inspections does not get a gap. */
export function filingUnconfirmed(powerUnits: number | null | undefined, vehicleInsp: number | null | undefined): boolean {
  const filed = powerUnits ?? 0
  const seen = vehicleInsp ?? 0
  return filed >= 100 && seen < filed * 0.1
}

/** Pool share minus this company's share, in points. Blank under five inspections. */
export function categoryGap(inspections: number, hits: number, poolRate: number | null | undefined): number | null {
  if (poolRate == null || !Number.isFinite(poolRate)) return null
  if (inspections < FLOOR) return null
  const share = (100 * hits) / inspections
  if (!Number.isFinite(share)) return null
  return Math.round((poolRate - share) * 10) / 10
}

export interface CategoryCell {
  n: number
  label: string
  text: string
  tone: 'clean' | 'marked' | 'same' | 'none'
  title: string
}

function signed(n: number): string {
  if (n === 0) return '0.0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`
}

function cell(n: number, label: string, gap: number | null, title: string): CategoryCell {
  if (gap == null) return { n, label, text: '—', tone: 'none', title }
  return {
    n,
    label,
    text: signed(gap),
    tone: gap > 0 ? 'clean' : gap < 0 ? 'marked' : 'same',
    title: `${title} ${signed(gap)} points versus the pool.`,
  }
}

function stopRate(counts: CategoryStopCounts | null | undefined, key: Exclude<CategoryGapKey, 'crash'>): number | null {
  if (!counts || counts.stops < 1) return null
  return (100 * counts[key]) / counts.stops
}

export function categoryCells(
  carrier: CarrierSearchResult,
  market: SnapshotOosMarket | null | undefined,
): CategoryCell[] {
  if (filingUnconfirmed(carrier.power_units, carrier.vehicle_insp)) {
    const title = `Filed power units ${carrier.power_units ?? 0}. Vehicle inspections in the 24-month file ${carrier.vehicle_insp ?? 0}. Under 10 percent, so these gaps stay blank.`
    return CATEGORY_GAPS.map(item => cell(item.n, item.label, null, title))
  }
  const stops = categoryHits.value.get(carrier.dot) ?? null
  const pool = categoryPool.value
  return CATEGORY_GAPS.map(item => {
    if (item.key === 'crash') {
      const inspections = carrier.insp_total ?? 0
      const crashes = carrier.crash_total ?? 0
      const gap = categoryGap(inspections, crashes, market?.crashRate)
      const base = inspections < FLOOR
        ? `Crash. ${crashes.toLocaleString('en-US')} crash rows and ${inspections.toLocaleString('en-US')} inspections in the 24-month file. Under ${FLOOR} inspections, the cell stays blank.`
        : `Crash. ${crashes.toLocaleString('en-US')} crash rows per ${inspections.toLocaleString('en-US')} inspections in the 24-month file. The pool is ${market?.crashRate == null ? 'not loaded' : `${market.crashRate.toFixed(1)} crashes per 100 inspections`}.`
      return cell(item.n, item.label, gap, base)
    }
    const key = item.key
    if (pool === undefined) {
      return cell(item.n, item.label, null, `${item.label}. The roadside pool is still loading.`)
    }
    if (pool == null) {
      return cell(item.n, item.label, null, `${item.label}. The roadside unit file is not in this snapshot.`)
    }
    const inspections = stops?.stops ?? 0
    const hits = stops?.[key] ?? 0
    const gap = categoryGap(inspections, hits, stopRate(pool, key))
    const base = inspections < FLOOR
      ? `${item.label}. ${hits.toLocaleString('en-US')} stops with this violation, ${inspections.toLocaleString('en-US')} stops in the roadside file. Under ${FLOOR} stops, the cell stays blank.`
      : `${item.label}. ${hits.toLocaleString('en-US')} of ${inspections.toLocaleString('en-US')} roadside stops had this violation. The pool share is ${stopRate(pool, key)?.toFixed(1) ?? '—'}%.`
    return cell(item.n, item.label, gap, base)
  })
}
