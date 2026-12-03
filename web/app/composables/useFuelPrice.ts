import { ref, computed } from 'vue'
import { siteUrl } from './useSiteUrl'

export interface FuelBenchmarkData {
  source: string
  series: string
  release_date: string
  national_average: number
  regions: Record<string, number>
  currency: string
  unit: string
  status: string
  fetched_at: string
}

// Correction (2026-11-22): an October price used to survive every fetch failure
// while labelled verified. No price is available until a real artifact loads.
const fuelBenchmark = ref<FuelBenchmarkData | null>(null)
const fuelHistory = ref<FuelHistoryData | null>(null)
const historyLoadError = ref<string | null>(null)
const loadError = ref<string | null>(null)
let pendingLoad: Promise<void> | null = null
let pendingHistoryLoad: Promise<void> | null = null

export interface FuelMonthlyAverage {
  month: string
  avg_price: number
  weeks: number
}

export interface FuelWeek {
  date: string
  price: number
}

export interface FuelHistoryData {
  source: string
  series: string
  release_date: string
  history_url: string
  unit: string
  weekly_count: number
  weekly_min_date: string
  weekly_max_date: string
  latest_price: number
  series_min_price: number
  series_max_price: number
  monthly_averages: FuelMonthlyAverage[]
  recent_weeks?: FuelWeek[]
  fetched_at: string
}

export function useFuelPrice() {
  async function loadFuelPrice(): Promise<void> {
    if (pendingLoad) return pendingLoad
    pendingLoad = (async () => {
      try {
        loadError.value = null
        const res = await fetch(siteUrl('data/fuel_latest.json'), { cache: 'no-cache' })
        if (!res.ok) throw new Error(`Fuel benchmark unavailable (HTTP ${res.status})`)
        const data = await res.json() as FuelBenchmarkData
        if (!data || !Number.isFinite(data.national_average) || data.national_average <= 0
          || !data.source || !data.series || !data.release_date || !data.fetched_at
          || data.currency !== 'USD' || data.unit !== 'gallon'
          || !data.regions || typeof data.regions !== 'object' || Array.isArray(data.regions)
          || Object.values(data.regions).some(value => !Number.isFinite(value) || value <= 0)) {
          throw new Error('Fuel benchmark has missing provenance, units or invalid prices')
        }
        fuelBenchmark.value = data
      } catch (error) {
        fuelBenchmark.value = null
        loadError.value = error instanceof Error ? error.message : 'Fuel benchmark loading failed'
        throw error
      } finally {
        pendingLoad = null
      }
    })()
    return pendingLoad
  }

  // Enrichment: monthly averages over the full EIA weekly series. Absence of
  // history degrades gracefully — snapshot remains the load-bearing price.
  async function loadFuelHistory(): Promise<void> {
    if (pendingHistoryLoad) return pendingHistoryLoad
    pendingHistoryLoad = (async () => {
      try {
        historyLoadError.value = null
        const res = await fetch(siteUrl('data/fuel_history.json'), { cache: 'no-cache' })
        if (res.status === 404) {
          fuelHistory.value = null
          historyLoadError.value = null // optional artifact; absence is not failure
          return
        }
        if (!res.ok) throw new Error(`Fuel history unavailable (HTTP ${res.status})`)
        const data = await res.json() as FuelHistoryData
        if (!data || !data.source || !data.series || !data.release_date || !data.fetched_at
          || !Array.isArray(data.monthly_averages) || data.monthly_averages.length < 12
          || data.monthly_averages.some(m => !m.month || !Number.isFinite(m.avg_price) || m.avg_price <= 0
            || !Number.isFinite(m.weeks) || m.weeks < 2)) {
          throw new Error('Fuel history has missing provenance or invalid monthly averages')
        }
        if (Array.isArray(data.recent_weeks)) {
          const weeks = data.recent_weeks.filter(week =>
            typeof week?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(week.date)
            && Number.isFinite(week.price) && week.price > 0
          )
          data.recent_weeks = weeks.length >= 8 ? weeks : undefined
        }
        fuelHistory.value = data
      } catch (error) {
        fuelHistory.value = null
        historyLoadError.value = error instanceof Error ? error.message : 'Fuel history loading failed'
      } finally {
        pendingHistoryLoad = null
      }
    })()
    return pendingHistoryLoad
  }

  // Auto-loading reports its error through state. Explicit callers receive rejection.
  if (import.meta.client && !fuelBenchmark.value && !pendingLoad) {
    void loadFuelPrice().catch(() => { /* loadError records the failure; no fallback price. */ })
  }
  if (import.meta.client && !fuelHistory.value && !pendingHistoryLoad) {
    void loadFuelHistory().catch(() => { /* historyLoadError records it; snapshot unaffected. */ })
  }

  return {
    fuelBenchmark,
    loadError,
    nationalAverage: computed(() => fuelBenchmark.value?.national_average ?? null),
    releaseDate: computed(() => fuelBenchmark.value?.release_date ?? null),
    sourceName: computed(() => fuelBenchmark.value?.source ?? null),
    regions: computed(() => fuelBenchmark.value?.regions ?? {}),
    loadFuelPrice,
    fuelHistory,
    historyLoadError,
    monthlyAverages: computed(() => fuelHistory.value?.monthly_averages ?? []),
    recentWeeks: computed(() => fuelHistory.value?.recent_weeks ?? []),
    historyReleaseDate: computed(() => fuelHistory.value?.release_date ?? null),
    historyFetchedAt: computed(() => fuelHistory.value?.fetched_at ?? null),
    loadFuelHistory
  }
}
