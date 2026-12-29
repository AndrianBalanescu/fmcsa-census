import { ref } from 'vue'
import {
  getCategoryHits,
  getCategoryPool,
  getPublishedCategoryInputs,
  type CarrierSearchResult,
  type CategoryStopCounts,
  type PublishedCategoryInputs,
  type SnapshotOosMarket,
} from './useDuckDB'
import { FILE_POINTS_FLOOR, shrunkShare } from './useFilePoints'
import { formatFitCount, signedPoints } from './useCarrierPresentation'
import { vinSeenCount } from './useVinSeen'

/** Poster order. The chip prints the count; the icon is the category mark. */
export const CATEGORY_GAPS = [
  { n: 1, key: 'unsafe', label: 'Unsafe Driving', short: 'Driving' },
  { n: 2, key: 'crash', label: 'Crash', short: 'Crash' },
  { n: 3, key: 'hos', label: 'Hours-of-Service', short: 'Hours' },
  { n: 4, key: 'maint', label: 'Vehicle Maintenance', short: 'Maint' },
  { n: 5, key: 'drugs', label: 'Drugs / Alcohol', short: 'Drugs' },
  { n: 6, key: 'hazmat', label: 'Hazmat', short: 'Hazmat' },
  { n: 7, key: 'fitness', label: 'Driver Fitness', short: 'Fitness' },
] as const

export type CategoryGapKey = (typeof CATEGORY_GAPS)[number]['key']

export const categoryPool = ref<CategoryStopCounts | null | undefined>(undefined)
export const categoryHits = ref(new Map<number, CategoryStopCounts>())
const publishedInputs = ref(new Map<number, PublishedCategoryInputs>())

let hitsToken = 0
const dotTokens = new Map<number, number>()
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
  const run = () => {
    const token = ++hitsToken
    for (const dot of ids) dotTokens.set(dot, token)
    void (async () => {
      let published: Map<number, PublishedCategoryInputs>
      try {
        published = await getPublishedCategoryInputs(ids)
      } catch (err) {
        console.warn('Published category inputs unavailable; using legacy reads:', err)
        published = new Map()
      }
      const nextPublished = new Map(publishedInputs.value)
      const next = new Map(categoryHits.value)
      for (const dot of ids) {
        if (dotTokens.get(dot) === token && !published.has(dot)) nextPublished.delete(dot)
      }
      for (const [dot, inputs] of published) {
        if (dotTokens.get(dot) !== token) continue
        nextPublished.set(dot, inputs)
        if (inputs.stops) next.set(dot, inputs.stops)
        else next.delete(dot)
      }
      publishedInputs.value = nextPublished
      categoryHits.value = next
      const missing = ids.filter(dot => dotTokens.get(dot) === token && !published.has(dot))
      if (!missing.length) return
      const loadLegacy = () => {
        ensureCategoryPool()
        void getCategoryHits(missing).then(map => {
          const legacy = new Map(categoryHits.value)
          for (const [dot, counts] of map) if (dotTokens.get(dot) === token) legacy.set(dot, counts)
          categoryHits.value = legacy
        }).catch(err => console.warn('Category hits read failed:', err))
      }
      if (opts?.urgent) loadLegacy()
      else whenIdle(loadLegacy, 2000)
    })().catch(err => {
      // A failed query is not "no records": leave the cells as they were.
      console.warn('Category hits read failed:', err)
    })
  }
  run()
}

/** Same pair the size boards use: 100 or more power units, VINs under 1 percent, vehicle inspections under 10 percent. */
export function filingUnconfirmed(
  powerUnits: number | null | undefined,
  vehicleInsp: number | null | undefined,
  vinSeen: number | null | undefined,
): boolean {
  const filed = powerUnits ?? 0
  const seen = vehicleInsp ?? 0
  if (filed < 100 || seen * 10 >= filed) return false
  if (vinSeen == null) return true
  return vinSeen * 100 < filed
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
  short: string
  text: string
  countText: string
  tone: 'clean' | 'marked' | 'same' | 'none'
  title: string
}

function cell(n: number, label: string, gap: number | null, title: string, countText: string): CategoryCell {
  const short = CATEGORY_GAPS[n - 1]?.short ?? label
  if (gap == null) return { n, label, short, text: '—', countText, tone: 'none', title }
  return {
    n,
    label,
    short,
    text: signedPoints(gap),
    countText,
    tone: gap > 0 ? 'clean' : gap < 0 ? 'marked' : 'same',
    title: `${title} ${signedPoints(gap)} points versus the pool.`,
  }
}

function stopRate(counts: CategoryStopCounts | null | undefined, key: Exclude<CategoryGapKey, 'crash'>): number | null {
  if (!counts || counts.stops < 1) return null
  return (100 * counts[key]) / counts.stops
}

function computeCategoryCells(
  carrier: CarrierSearchResult,
  market: SnapshotOosMarket | null | undefined,
  vinSeen: number | null,
  hits: Map<number, CategoryStopCounts>,
  pool: CategoryStopCounts | null | undefined,
  published: PublishedCategoryInputs | undefined,
): CategoryCell[] {
  const filed = carrier.power_units ?? 0
  const vehicleInsp = carrier.vehicle_insp ?? 0
  const stops = hits.get(carrier.dot) ?? null
  const crashCount = formatFitCount(carrier.crash_total)
  const countOf = (key: Exclude<CategoryGapKey, 'crash'>) => stops == null ? '—' : formatFitCount(stops[key])
  const computed = published?.computed
  const matchesPublishedRow = computed != null
    && computed.powerUnits === (carrier.power_units ?? null)
    && computed.vehicleInsp === (carrier.vehicle_insp ?? null)
    && computed.inspTotal === (carrier.insp_total ?? null)
    && computed.crashTotal === (carrier.crash_total ?? null)
  if (filingUnconfirmed(carrier.power_units, carrier.vehicle_insp, vinSeen)) {
    const title = vinSeen == null
      ? `Filed power units ${filed}. Vehicle inspections in the 24-month file ${vehicleInsp}. Distinct VIN count is still loading, so these gaps stay blank.`
      : `Filed power units ${filed}. Distinct VINs seen ${vinSeen}. Vehicle inspections in the 24-month file ${vehicleInsp}. VINs under 1 percent and vehicle inspections under 10 percent, so these gaps stay blank.`
    return CATEGORY_GAPS.map(item => cell(item.n, item.label, null, title, item.key === 'crash' ? crashCount : countOf(item.key)))
  }
  return CATEGORY_GAPS.map(item => {
    if (item.key === 'crash') {
      const inspections = carrier.insp_total ?? 0
      const crashes = carrier.crash_total ?? 0
      const gap = matchesPublishedRow && (market?.crashRate ?? null) === computed.crashRate
        ? computed.gaps.crash : carrier.crash_total == null ? null : categoryGap(inspections, crashes, market?.crashRate)
      const poolText = market?.crashRate == null ? 'not loaded' : `${market.crashRate.toFixed(1)} crashes per 100 inspections`
      const base = inspections < 1
        ? `Crash. ${crashCount} crash rows in the 24-month file. No inspections in that file, so the gap stays blank.`
        : inspections < FILE_POINTS_FLOOR
          ? `Crash. ${crashes.toLocaleString('en-US')} crash rows and ${inspections.toLocaleString('en-US')} inspections in the 24-month file. ${FILE_POINTS_FLOOR - inspections} ${FILE_POINTS_FLOOR - inspections === 1 ? 'inspection' : 'inspections'} at the pool rate are added so the denominator is ${FILE_POINTS_FLOOR}. The pool is ${poolText}.`
          : `Crash. ${crashes.toLocaleString('en-US')} crash rows per ${inspections.toLocaleString('en-US')} inspections in the 24-month file. The pool is ${poolText}.`
      return cell(item.n, item.label, gap, base, crashCount)
    }
    const key = item.key
    const countText = countOf(key)
    if (pool === undefined) {
      return cell(item.n, item.label, null, `${item.label}. Count ${countText}. The roadside pool is still loading.`, countText)
    }
    if (pool == null) {
      return cell(item.n, item.label, null, `${item.label}. Count ${countText}. The roadside unit file is not in this snapshot.`, countText)
    }
    const inspections = stops?.stops ?? 0
    const hits = stops?.[key] ?? 0
    const gap = matchesPublishedRow ? computed.gaps[key] : stops == null ? null : categoryGap(inspections, hits, stopRate(pool, key))
    const poolShare = stopRate(pool, key)?.toFixed(1) ?? '—'
    const base = stops == null
      ? `${item.label}. The roadside stop count is not loaded, or this USDOT has no roadside row.`
      : inspections < 1
        ? `${item.label}. No roadside stops in the file, so the gap stays blank.`
        : inspections < FILE_POINTS_FLOOR
          ? `${item.label}. ${hits.toLocaleString('en-US')} of ${inspections.toLocaleString('en-US')} roadside stops had this violation. ${FILE_POINTS_FLOOR - inspections} ${FILE_POINTS_FLOOR - inspections === 1 ? 'stop' : 'stops'} at the pool share ${poolShare}% are added so the denominator is ${FILE_POINTS_FLOOR}.`
          : `${item.label}. ${hits.toLocaleString('en-US')} of ${inspections.toLocaleString('en-US')} roadside stops had this violation. The pool share is ${poolShare}%.`
    return cell(item.n, item.label, gap, base, countText)
  })
}

export interface CategoryCellLookup {
  list: CategoryCell[]
  byN: Map<number, CategoryCell>
}

interface CellMemo {
  carrier: CarrierSearchResult
  market: SnapshotOosMarket | null | undefined
  hits: Map<number, CategoryStopCounts>
  pool: CategoryStopCounts | null | undefined
  vinSeen: number | null
  published: PublishedCategoryInputs | undefined
  lookup: CategoryCellLookup
}

const cellMemo = new Map<number, CellMemo>()

/** The seven gap cells for one carrier, computed once per signal change.
 *  Reads the reactive signals first so a component computed re-runs when they change. */
export function categoryCellMap(
  carrier: CarrierSearchResult,
  market: SnapshotOosMarket | null | undefined,
): CategoryCellLookup {
  const hits = categoryHits.value
  const pool = categoryPool.value
  const published = publishedInputs.value.get(carrier.dot)
  const vinSeen = published ? published.vinSeen : vinSeenCount(carrier.dot)
  const memo = cellMemo.get(carrier.dot)
  if (memo && memo.carrier === carrier && memo.market === market && memo.hits === hits && memo.pool === pool && memo.vinSeen === vinSeen && memo.published === published) {
    return memo.lookup
  }
  const list = computeCategoryCells(carrier, market, vinSeen, hits, published ? published.pool : pool, published)
  const lookup: CategoryCellLookup = { list, byN: new Map(list.map(item => [item.n, item])) }
  // A long session can search many USDOTs; the memo is a per-signal cache, not a store.
  if (cellMemo.size >= 2000 && !cellMemo.has(carrier.dot)) cellMemo.clear()
  cellMemo.set(carrier.dot, { carrier, market, hits, pool, vinSeen, published, lookup })
  return lookup
}

export function categoryCells(
  carrier: CarrierSearchResult,
  market: SnapshotOosMarket | null | undefined,
): CategoryCell[] {
  return categoryCellMap(carrier, market).list
}
