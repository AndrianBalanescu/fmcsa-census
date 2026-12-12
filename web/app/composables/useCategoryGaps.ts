import { ref } from 'vue'
import {
  getCategoryHits,
  getCategoryPool,
  type CarrierSearchResult,
  type CategoryStopCounts,
  type SnapshotOosMarket,
} from './useDuckDB'
import { FILE_POINTS_FLOOR, shrunkShare } from './useFilePoints'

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

export const categoryPool = ref<CategoryStopCounts | null | undefined>(undefined)
export const categoryHits = ref(new Map<number, CategoryStopCounts>())

let hitsToken = 0
let poolScheduled = false
let idleHandle: number | null = null

function whenIdle(fn: () => void, timeout = 2500) {
  if (typeof requestIdleCallback === 'function') {
    idleHandle = requestIdleCallback(() => fn(), { timeout }) as unknown as number
    return
  }
  idleHandle = setTimeout(fn, Math.min(timeout, 800)) as unknown as number
}

function ensureCategoryPool() {
  if (categoryPool.value !== undefined || poolScheduled) return
  poolScheduled = true
  // Full roadside_units scan (~145MB). Never start it on the critical open path.
  whenIdle(() => {
    void getCategoryPool().then(pool => { categoryPool.value = pool }).catch(err => {
      console.warn('Category pool read failed:', err)
      poolScheduled = false
    })
  }, 4000)
}

/** Stops for the rows that need gap cells. Pool waits for idle so inspections paint first. */
export function refreshCategoryHits(dots: number[], opts?: { urgent?: boolean }) {
  const ids = [...new Set(dots.map(dot => Math.floor(Number(dot))).filter(dot => dot > 0))]
  if (!ids.length) return
  ensureCategoryPool()
  const run = () => {
    const token = ++hitsToken
    void getCategoryHits(ids).then(map => {
      if (token !== hitsToken) return
      const next = new Map(categoryHits.value)
      for (const [dot, counts] of map) next.set(dot, counts)
      categoryHits.value = next
    }).catch(err => {
      // A failed query is not "no records": leave the cells as they were.
      console.warn('Category hits read failed:', err)
    })
  }
  if (opts?.urgent) run()
  else whenIdle(run, 2000)
}

/** A large filing with almost no vehicle inspections does not get a gap. */
export function filingUnconfirmed(powerUnits: number | null | undefined, vehicleInsp: number | null | undefined): boolean {
  const filed = powerUnits ?? 0
  const seen = vehicleInsp ?? 0
  return filed >= 100 && seen < filed * 0.1
}

/** Pool share minus this company's share, in points. Zero stays blank. From 1 to 4, the missing count up to 5 sits at the pool share. */
export function categoryGap(inspections: number, hits: number, poolRate: number | null | undefined): number | null {
  if (poolRate == null || !Number.isFinite(poolRate)) return null
  if (inspections < 1) return null
  const share = shrunkShare(inspections, hits, poolRate)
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
      const poolText = market?.crashRate == null ? 'not loaded' : `${market.crashRate.toFixed(1)} crashes per 100 inspections`
      const base = inspections < 1
        ? `Crash. No inspections in the 24-month file, so the cell stays blank.`
        : inspections < FILE_POINTS_FLOOR
          ? `Crash. ${crashes.toLocaleString('en-US')} crash rows and ${inspections.toLocaleString('en-US')} inspections in the 24-month file. ${FILE_POINTS_FLOOR - inspections} ${FILE_POINTS_FLOOR - inspections === 1 ? 'inspection' : 'inspections'} at the pool rate are added so the denominator is ${FILE_POINTS_FLOOR}. The pool is ${poolText}.`
          : `Crash. ${crashes.toLocaleString('en-US')} crash rows per ${inspections.toLocaleString('en-US')} inspections in the 24-month file. The pool is ${poolText}.`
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
    const poolShare = stopRate(pool, key)?.toFixed(1) ?? '—'
    const base = inspections < 1
      ? `${item.label}. No roadside stops in the file, so the cell stays blank.`
      : inspections < FILE_POINTS_FLOOR
        ? `${item.label}. ${hits.toLocaleString('en-US')} of ${inspections.toLocaleString('en-US')} roadside stops had this violation. ${FILE_POINTS_FLOOR - inspections} ${FILE_POINTS_FLOOR - inspections === 1 ? 'stop' : 'stops'} at the pool share ${poolShare}% are added so the denominator is ${FILE_POINTS_FLOOR}.`
        : `${item.label}. ${hits.toLocaleString('en-US')} of ${inspections.toLocaleString('en-US')} roadside stops had this violation. The pool share is ${poolShare}%.`
    return cell(item.n, item.label, gap, base)
  })
}
