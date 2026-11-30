<script setup lang="ts">
import { computed } from 'vue'
import { Fuel, ExternalLink } from 'lucide-vue-next'
import { useFuelPrice } from '~/composables/useFuelPrice'

// Diesel benchmark snapshot + full-series monthly averages, both sourced from
// the U.S. EIA weekly ULSD release. No fabricated numbers: absence renders as
// an explicit state, never a colored zero (AGENTS.md §2 Rule 2).
const {
  fuelBenchmark,
  loadError,
  releaseDate,
  nationalAverage,
  monthlyAverages,
  historyLoadError,
  historyFetchedAt
} = useFuelPrice()

const last12Months = computed(() => monthlyAverages.value.slice(-12))
const maxAvg = computed(() => Math.max(...last12Months.value.map(m => m.avg_price), 0.01))
const minAvg = computed(() => Math.min(...last12Months.value.map(m => m.avg_price)))

const monthLabel = (ym: string): string => {
  const [y, m] = ym.split('-')
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${names[Number(m) - 1] ?? '?'} ${y.slice(2)}`
}

const formatPrice = (p: number | null | undefined): string =>
  p != null && Number.isFinite(p) ? `$${p.toFixed(3)}` : '—'
</script>

<template>
  <section class="bg-white rounded-xl border border-slate-200 shadow-2xs p-4 space-y-3" aria-label="EIA diesel price benchmark and monthly history">
    <header class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <Fuel class="w-4 h-4 text-amber-600 shrink-0" />
        <h2 class="text-sm font-bold text-slate-900">Diesel Benchmark — U.S. EIA (Weekly ULSD)</h2>
      </div>
      <a
        href="https://www.eia.gov/petroleum/gasdiesel/"
        target="_blank" rel="noopener noreferrer"
        class="flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-800 transition font-mono"
        title="Official EIA On-Highway Diesel page"
      >
        EIA <ExternalLink class="w-3 h-3" />
      </a>
    </header>

    <div v-if="loadError" class="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
      Benchmark unavailable — no price is displayed rather than a stale one. ({{ loadError }})
    </div>

    <template v-else-if="fuelBenchmark">
      <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div class="text-2xl font-bold font-mono text-slate-900">{{ formatPrice(nationalAverage) }}<span class="text-xs font-sans font-normal text-slate-400">/gal</span></div>
        <div class="text-[11px] text-slate-500">
          National avg · released <span class="font-semibold text-slate-700">{{ releaseDate }}</span>
        </div>
      </div>

      <!-- 12-month monthly averages: bar per month, height = avg price. -->
      <div v-if="last12Months.length >= 6" class="pt-1">
        <div class="flex items-end gap-1 h-20" role="img" :aria-label="`Monthly average diesel price, last ${last12Months.length} months`">
          <div
            v-for="m in last12Months"
            :key="m.month"
            class="flex-1 flex flex-col items-center gap-0.5 min-w-0"
            :title="`${monthLabel(m.month)} — avg $${m.avg_price.toFixed(3)}/gal (${m.weeks} weekly readings)`"
          >
            <div
              class="w-full rounded-t bg-amber-500/70 hover:bg-amber-500 transition"
              :style="{ height: `${Math.max(6, (m.avg_price / maxAvg) * 62)}px` }"
            />
            <span class="text-[8px] text-slate-400 truncate w-full text-center">{{ monthLabel(m.month).split(' ')[0] }}</span>
          </div>
        </div>
        <div class="flex items-center justify-between text-[10px] text-slate-500 pt-1">
          <span>12-mo low <span class="font-mono font-semibold">{{ formatPrice(minAvg) }}</span></span>
          <span class="text-slate-400">monthly averages of weekly readings</span>
          <span>high <span class="font-mono font-semibold">{{ formatPrice(maxAvg) }}</span></span>
        </div>
      </div>
      <div v-else-if="historyLoadError" class="text-[10px] text-slate-400">
        Monthly history unavailable ({{ historyLoadError }}) — snapshot remains the priced source.
      </div>

      <footer class="text-[10px] text-slate-400 border-t border-slate-100 pt-2 flex flex-wrap gap-x-3 gap-y-0.5">
        <span>Series: Weekly Retail On-Highway Diesel (ULSD 0-15 ppm)</span>
        <span v-if="historyFetchedAt">History built: {{ historyFetchedAt.slice(0, 10) }}</span>
      </footer>
    </template>
  </section>
</template>
