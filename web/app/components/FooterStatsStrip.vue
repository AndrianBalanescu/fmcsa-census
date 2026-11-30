<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { useDatasetSync } from '~/composables/useDatasetSync'
import { Fuel, ScanLine, GitCommitHorizontal, Database } from 'lucide-vue-next'

// Footer live-stats strip. Every number is either from a dated static
// artifact or computed at build time — no invented values, no colored zeros.
// Missing artifacts drop their pill entirely (never "0" with a straight face).

interface FuelSnapshot {
  release_date: string
  national_average: number
}

interface FooterStats {
  generated_at: string
  inspections: {
    total_12mo: number | null
    with_oos: number | null
    window_end: string | null
  }
  changes: { count: number | null }
}

const { meta: datasetMeta, status: datasetStatus, tooltip: datasetTooltip, checkDataset } = useDatasetSync()
onMounted(() => { void checkDataset() })
const fuel = ref<FuelSnapshot | null>(null)
const stats = ref<FooterStats | null>(null)
const changesCount = ref<number | null>(null)

onMounted(async () => {
  // footer_stats.json: 556-byte compact pulse (inspections + changes),
  // replaces the previous 987KB inspection_analytics fetch at page load.
  fetch(siteUrl('data/footer_stats.json'), { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .then((f: FooterStats | null) => {
      if (!f?.inspections) return
      stats.value = f
      changesCount.value = f.changes?.count ?? null
    })
    .catch(() => { /* pills drop silently; footer never blocks */ })

  // fuel_latest.json: 716 bytes, dated release inside.
  fetch(siteUrl('data/fuel_latest.json'), { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .then(f => {
      if (f?.national_average > 0 && f?.release_date) fuel.value = f
    })
    .catch(() => { /* pill dropped, not zeroed */ })
})

const fuelPrice = computed(() =>
  fuel.value ? `$${fuel.value.national_average.toFixed(3)}` : null
)
const fuelRelease = computed(() =>
  fuel.value ? fuel.value.release_date.replace(/\s+\d{4}$/, '') : null
)
const oosPct = computed(() =>
  stats.value
    && (stats.value.inspections.total_12mo ?? 0) > 0
    && Number.isFinite(stats.value.inspections.with_oos ?? NaN)
  ? `${(((stats.value.inspections.with_oos ?? 0) / (stats.value.inspections.total_12mo ?? 1)) * 100).toFixed(1)}% OOS`
  : null
)
const oosWindow = computed(() =>
  stats.value?.inspections.window_end ? `FY ending ${stats.value.inspections.window_end}` : null
)
const changesLabel = computed(() =>
  changesCount.value && changesCount.value > 0
    ? `${(changesCount.value / 1e3).toFixed(0)}K changes`
    : null
)
</script>

<template>
  <div class="footer-stats" role="group" aria-label="Live platform statistics">
    <!-- Fuel pill -->
    <NuxtLink
      v-if="fuelPrice"
      to="/status"
      class="footer-pill"
      :title="`U.S. EIA weekly on-highway diesel, released ${fuelRelease}`"
    >
      <Fuel class="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
      <span>Diesel <b>{{ fuelPrice }}</b>/gal</span>
      <span class="footer-pill-meta">EIA · {{ fuelRelease }}</span>
    </NuxtLink>

    <!-- Inspection pulse pill -->
    <NuxtLink
      v-if="stats"
      to="/stats"
      class="footer-pill"
      :title="`Inspections in the 12-month MCMIS window; OOS = order to place vehicle/driver out of service`"
    >
      <ScanLine class="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
      <span>{{ ((stats.inspections.total_12mo ?? 0) / 1e3).toFixed(0) }}K inspections</span>
      <span class="footer-pill-meta">{{ oosPct }} · {{ oosWindow }}</span>
    </NuxtLink>

    <!-- Changes ledger pill -->
    <NuxtLink
      v-if="changesLabel"
      to="/status"
      class="footer-pill"
      :title="`Carrier change ledger events since the snapshot baseline`"
    >
      <GitCommitHorizontal class="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
      <span>{{ changesLabel }}</span>
      <span class="footer-pill-meta">ledger</span>
    </NuxtLink>

    <NuxtLink
      v-if="datasetMeta"
      to="/status"
      class="footer-pill footer-pill-quiet"
      :title="datasetTooltip"
    >
      <Database class="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
      <span>snapshot {{ datasetMeta.dataset_version }}</span>
      <span v-if="datasetStatus === 'aging' || datasetStatus === 'stale'" class="footer-pill-meta">{{ datasetStatus === 'stale' ? 'older than 4 days' : 'older than 36h' }}</span>
    </NuxtLink>
  </div>
</template>

<style scoped>
.footer-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  padding: 0.75rem 0 0.5rem 0;
}
.footer-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.3rem 0.7rem;
  border-radius: 9999px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(148, 163, 184, 0.08);
  font-size: 0.75rem;
  color: #334155;
  transition: background 0.15s ease;
  white-space: nowrap;
}
.footer-pill:hover {
  background: rgba(148, 163, 184, 0.18);
}
.footer-pill b {
  font-weight: 600;
  color: #0f172a;
  font-variant-numeric: tabular-nums;
}
.footer-pill-meta {
  font-size: 0.625rem;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}
.footer-pill-quiet {
  border-color: transparent;
  background: transparent;
  color: #64748b;
}
@media (max-width: 640px) {
  .footer-stats { gap: 0.375rem; }
  .footer-pill { font-size: 0.7rem; padding: 0.25rem 0.6rem; }
}
</style>
