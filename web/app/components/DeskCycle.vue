<script lang="ts">
const FACES = ['levels', 'inspections', 'clocks', 'tractors', 'census'] as const
type Face = (typeof FACES)[number]

interface MakeRow {
  final_make: string
  market_share: number
  total_inspections: number
}

interface TractorFile {
  generated_at: string
  source_dataset: string
  scope: string
  total_tractor_inspections: number
  total_vehicle_oos: number
  national_vehicle_oos_rate: number
  total_driver_oos: number
  national_driver_oos_rate: number
  make_analytics: MakeRow[]
}

interface CensusFile {
  dataset_version: string
  row_counts: { carriers_details: number; changes: number }
  email_coverage: {
    total_carriers: number
    publishing_email: number
    no_email: number
    unique_addresses: number
  }
}

let cursor = 0
let clocksReady = false
let tractorCache: TractorFile | null = null
let censusCache: CensusFile | null = null
let loading: Promise<void> | null = null

const MAKE_COLOR: Record<string, string> = {
  Freightliner: '#2f6fdb',
  Kenworth: '#d23b3b',
  Peterbilt: '#7a3e9d',
  Volvo: '#1f8a6e',
  International: '#e07a2f',
  Mack: '#5c6b76',
  'Western Star': '#2c3a44'
}
</script>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { preloadInspectionClocks } from '~/components/InspectionClocks.vue'

const props = defineProps<{ phase: 'idle' | 'busy' | 'results' }>()

const face = ref<Face>('levels')
const tractors = ref<TractorFile | null>(tractorCache)
const census = ref<CensusFile | null>(censusCache)
const reduced = ref(false)
let timer = 0

const makes = computed(() => {
  const rows = tractors.value?.make_analytics ?? []
  return rows.filter(row => row.market_share > 0).sort((a, b) => b.market_share - a.market_share)
})

const label = computed(() => {
  if (face.value === 'levels') return 'Inspection levels'
  if (face.value === 'clocks') return 'Inspection start hour and weekday'
  if (face.value === 'tractors') return 'Class-8 tractor inspection shares'
  if (face.value === 'census') return 'Census snapshot and change ledger'
  return 'National inspection figures'
})

onMounted(async () => {
  reduced.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  void preloadInspectionClocks(siteUrl('data/inspection_analytics.json')).then(file => {
    clocksReady = !!file
  })
  if (FACES[cursor] === 'levels' || FACES[cursor] === 'inspections') {
    face.value = FACES[cursor]
    void ensureLoaded().then(syncCaches)
  } else {
    await ensureLoaded()
    syncCaches()
    face.value = pickReady(cursor)
  }
  armTimer()
})

watch(() => props.phase, (next, prev) => {
  if (prev && next === 'busy' && prev !== 'busy') advance()
  armTimer()
})

onUnmounted(() => {
  if (timer) window.clearInterval(timer)
})

function armTimer() {
  if (timer) window.clearInterval(timer)
  timer = 0
  if (reduced.value || props.phase === 'busy') return
  timer = window.setInterval(() => {
    if (document.hidden) return
    advance()
  }, 16000)
}

function syncCaches() {
  tractors.value = tractorCache
  census.value = censusCache
}

function advance() {
  cursor = (cursor + 1) % FACES.length
  syncCaches()
  face.value = pickReady(cursor)
}

function pickReady(start: number): Face {
  for (let step = 0; step < FACES.length; step++) {
    const index = (start + step) % FACES.length
    const name = FACES[index]
    if (name === 'levels' || name === 'inspections' || (name === 'clocks' && clocksReady) || (name === 'tractors' && tractorCache) || (name === 'census' && censusCache)) {
      cursor = index
      return name
    }
  }
  cursor = 0
  return 'levels'
}

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0
}

function ensureLoaded() {
  if (tractorCache && censusCache) return Promise.resolve()
  if (!loading) {
    loading = Promise.all([
      fetch(siteUrl('data/processed/truck_analytics.json')).then(res => res.ok ? res.json() as Promise<TractorFile> : null).catch(() => null),
      fetch(siteUrl('data/meta.json')).then(res => res.ok ? res.json() as Promise<CensusFile> : null).catch(() => null)
    ]).then(([truck, meta]) => {
      if (truck) tractorCache = truck
      const email = meta?.email_coverage
      const rows = meta?.row_counts
      if (
        meta?.dataset_version
        && email
        && finite(email.total_carriers)
        && finite(email.publishing_email)
        && finite(email.no_email)
        && finite(email.unique_addresses)
        && finite(rows?.carriers_details)
        && finite(rows?.changes)
      ) censusCache = meta
    })
  }
  return loading
}

function count(n: number) {
  return Math.round(n).toLocaleString('en-US')
}

function day(iso: string) {
  return iso.slice(0, 10)
}

function swatch(make: string) {
  return MAKE_COLOR[make] ?? '#8aa0ab'
}
</script>

<template>
  <section class="desk-cycle" :aria-label="label">
    <header class="desk-aside">
      <strong>National file</strong>
      <span>{{ label }}</span>
      <p>National counts from the published snapshot {{ census?.dataset_version }}.</p>
    </header>
    <InspectionLevelCards v-if="face === 'levels'" />
    <InspectionClocks v-else-if="face === 'clocks'" />
    <InspectionDesk v-else-if="face === 'inspections'" />

    <div v-else-if="face === 'tractors' && tractors" class="desk-face">
      <div class="desk-kpis">
        <div>
          <span>Inspected tractors</span>
          <strong>{{ count(tractors.total_tractor_inspections) }}</strong>
          <small>{{ tractors.scope }}</small>
        </div>
        <div>
          <span>Mechanical OOS</span>
          <strong class="voos">{{ tractors.national_vehicle_oos_rate }}%</strong>
          <small>{{ count(tractors.total_vehicle_oos) }} units grounded</small>
        </div>
        <div>
          <span>Driver OOS</span>
          <strong>{{ tractors.national_driver_oos_rate }}%</strong>
          <small>{{ count(tractors.total_driver_oos) }} driver shutdowns</small>
        </div>
      </div>
      <div class="desk-share" aria-hidden="true">
        <i v-for="row in makes" :key="row.final_make" :style="{ flexGrow: row.market_share, background: swatch(row.final_make) }" />
      </div>
      <ul class="desk-legend">
        <li v-for="row in makes" :key="row.final_make">
          <i :style="{ background: swatch(row.final_make) }" />
          {{ row.final_make }}
          <b>{{ row.market_share.toFixed(2) }}%</b>
        </li>
      </ul>
      <NuxtLink to="/stats" class="desk-src">{{ tractors.source_dataset }} · {{ day(tractors.generated_at) }}</NuxtLink>
    </div>

    <div v-else-if="face === 'census' && census" class="desk-face">
      <div class="desk-kpis">
        <div>
          <span>Carriers</span>
          <strong>{{ count(census.row_counts.carriers_details) }}</strong>
          <small>rows in this census snapshot</small>
        </div>
        <div>
          <span>Publishing an email</span>
          <strong>{{ count(census.email_coverage.publishing_email) }}</strong>
          <small>{{ count(census.email_coverage.no_email) }} census rows with no email</small>
        </div>
        <div>
          <span>Change ledger</span>
          <strong>{{ count(census.row_counts.changes) }}</strong>
          <small>rows in the rolling changes file</small>
        </div>
      </div>
      <p class="desk-note">Snapshot {{ census.dataset_version }}. Each row is one observed field step. Power units, straight trucks, and driver counts are included when those fields differ between snapshots.</p>
    </div>

    <button v-if="reduced" type="button" class="desk-next" @click="advance">Another figure</button>
  </section>
</template>

<style scoped>
.desk-cycle {
  text-align: left;
  padding: 12px 0 0;
  border-top: 1px solid #d5e2e8;
}
.desk-aside { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin-bottom: 8px; }
.desk-aside strong { font-size: 10px; font-weight: 750; letter-spacing: 0.08em; text-transform: uppercase; color: #0b5f55; background: #e7f4f1; border-radius: 999px; padding: 3px 8px; }
.desk-aside span { font-size: 12px; font-weight: 700; color: #173b44; }
.desk-aside p { flex-basis: 100%; margin: 0; font-size: 11px; line-height: 1.4; color: #5c7380; }
.desk-face { display: flex; flex-direction: column; gap: 8px; }
.desk-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.desk-kpis:has(> :only-child) { grid-template-columns: minmax(0, 280px); }
.desk-kpis > div { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 8px; }
.desk-kpis > div { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; min-width: 0; }
.desk-kpis span { font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #526b7a; }
.desk-kpis strong { font-size: 18px; font-weight: 750; letter-spacing: -0.03em; color: #122936; font-variant-numeric: tabular-nums; }
.desk-kpis strong.voos { color: #d97706; }
.desk-kpis small, .desk-src { font-size: 11px; line-height: 1.35; color: #58707e; }
.desk-share { display: flex; height: 10px; border-radius: 99px; overflow: hidden; background: #e7eef2; }
.desk-share i { display: block; min-width: 2px; }
.desk-legend { display: flex; flex-wrap: wrap; gap: 6px 12px; margin: 0; padding: 0; list-style: none; }
.desk-legend { padding: 0; }
.desk-legend li { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: #244653; }
.desk-legend i { width: 8px; height: 8px; border-radius: 2px; }
.desk-legend b { font-variant-numeric: tabular-nums; font-weight: 720; }
.desk-note { margin: 0; font-size: 11px; line-height: 1.4; color: #58707e; }
.desk-src { align-self: flex-end; display: inline-flex; align-items: center; min-height: 24px; text-decoration: none; }
.desk-src:hover { color: #087365; }
.desk-next { margin-top: 8px; height: 28px; padding: 0 10px; border-radius: 8px; border: 1px solid #d6e2e6; background: var(--omc-surface); color: #244653; font-size: 12px; font-weight: 650; cursor: pointer; }
@media (max-width: 720px) {
  .desk-kpis { grid-template-columns: 1fr; }
}
</style>
