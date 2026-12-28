<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'

// National inspection cards for the empty desk. One small JSON file.
// The census parquet is not opened.

interface DeskInspections {
  scope: string
  total: number
  with_oos: number
  with_violations: number
  vehicle_oos: number
  driver_oos: number
  hazmat_oos: number
  median_duration_min: number
  avg_duration_min: number
  valid_duration_count: number
  fixed_scale_count: number
  fixed_scale_oos: number
  roadside_count: number
  roadside_oos: number
  post_accident_count: number
  post_accident_oos: number
  traffic_enf_count: number
  traffic_enf_oos: number
  size_weight_count: number
  size_weight_oos: number
  drug_search_count: number
  drug_arrests_total: number
  alcohol_sub_count: number
  hazmat_placard_count: number
  cargo_tank_count: number
  median_upload_lag_days: number
  window_start: string
  window_end: string
  source_id: string
}

interface Slice { color: string; dash: string; offset: number }

let cached: DeskInspections | null = null
let pending: Promise<DeskInspections | null> | null = null

const inspections = ref<DeskInspections | null>(cached)

function donut(parts: { value: number; color: string }[]): Slice[] {
  const clean = parts.map(part => ({ ...part, value: Math.max(0, part.value || 0) }))
  const total = clean.reduce((sum, part) => sum + part.value, 0)
  const circ = 2 * Math.PI * 15.5
  let cursor = 0
  return clean.filter(part => part.value > 0).map(part => {
    const len = total > 0 ? (part.value / total) * circ : 0
    const slice = { color: part.color, dash: `${len} ${circ - len}`, offset: -cursor }
    cursor += len
    return slice
  })
}

const oosSlices = computed(() => {
  const row = inspections.value
  if (!row) return []
  return donut([
    { value: row.with_oos, color: '#be5061' },
    { value: Math.max(0, row.total - row.with_oos), color: '#d5e4ea' }
  ])
})

const placeSlices = computed(() => {
  const row = inspections.value
  if (!row) return []
  return donut([
    { value: row.fixed_scale_count, color: '#008938' },
    { value: row.roadside_count, color: '#c4843a' },
    { value: Math.max(0, row.total - row.fixed_scale_count - row.roadside_count), color: '#8aa0ab' }
  ])
})

const triggers = computed(() => {
  const row = inspections.value
  if (!row) return []
  const items = [
    { label: 'Post-crash', value: row.post_accident_count, oos: row.post_accident_oos, color: '#be5061' },
    { label: 'Traffic stop', value: row.traffic_enf_count, oos: row.traffic_enf_oos, color: '#3d6f8a' },
    { label: 'Size & weight', value: row.size_weight_count, oos: row.size_weight_oos, color: '#008938' }
  ]
  const max = Math.max(1, ...items.map(item => item.value))
  return items.map(item => ({ ...item, width: `${(item.value / max) * 100}%` }))
})

const windowLine = computed(() => {
  const row = inspections.value
  if (!row) return ''
  return `${row.source_id} · ${row.window_start} – ${row.window_end}`
})

async function loadDesk(): Promise<DeskInspections | null> {
  if (cached) return cached
  if (pending) return pending
  pending = (async () => {
    try {
      const res = await fetch(siteUrl('data/footer_stats.json'), { cache: 'no-cache' })
      if (!res.ok) return null
      const data = await res.json() as { inspections?: Partial<DeskInspections> }
      const row = data?.inspections
      if (!row || row.scope !== 'ALL') return null
      const nums = [
        row.total, row.with_oos, row.with_violations, row.vehicle_oos, row.driver_oos, row.hazmat_oos,
        row.median_duration_min, row.avg_duration_min, row.valid_duration_count,
        row.fixed_scale_count, row.fixed_scale_oos, row.roadside_count, row.roadside_oos,
        row.post_accident_count, row.post_accident_oos, row.traffic_enf_count, row.traffic_enf_oos,
        row.size_weight_count, row.size_weight_oos, row.drug_search_count, row.drug_arrests_total,
        row.alcohol_sub_count, row.hazmat_placard_count, row.cargo_tank_count, row.median_upload_lag_days
      ]
      if (nums.some(n => typeof n !== 'number' || !Number.isFinite(n) || n < 0) || !row.total) return null
      if (!row.window_start || !row.window_end || !row.source_id) return null
      cached = row as DeskInspections
      return cached
    } catch {
      return null
    } finally {
      pending = null
    }
  })()
  return pending
}

onMounted(async () => {
  inspections.value = await loadDesk()
})

function share(part: number, whole: number): string {
  if (!whole) return '—'
  return `${(100 * part / whole).toFixed(1)}%`
}

function number(n: number): string {
  return Math.round(n).toLocaleString('en-US')
}

function minutes(n: number): string {
  return Number.isInteger(n) ? n.toFixed(0) : n.toFixed(1)
}
</script>

<template>
  <section v-if="inspections" class="obs-desk" aria-label="National inspection figures">
    <div class="obs-desk-grid">
      <article class="obs-desk-pair">
        <div>
          <span>36M inspections</span>
          <strong>{{ number(inspections.total) }}</strong>
          <small>{{ share(inspections.with_violations, inspections.total) }} with violations ({{ number(inspections.with_violations) }})</small>
        </div>
        <div>
          <span>Out-of-service</span>
          <div class="obs-desk-split obs-desk-oos">
            <div class="obs-desk-donut">
              <svg viewBox="0 0 42 42" aria-hidden="true">
                <circle v-for="(slice, index) in oosSlices" :key="index" cx="21" cy="21" r="15.5" fill="none" :stroke="slice.color" stroke-width="6" :stroke-dasharray="slice.dash" :stroke-dashoffset="slice.offset" transform="rotate(-90 21 21)" />
              </svg>
              <b>{{ share(inspections.with_oos, inspections.total) }}</b>
            </div>
            <ul>
              <li><i class="oos" /> Any OOS <b>{{ number(inspections.with_oos) }}</b></li>
              <li><i class="rest" /> No OOS <b>{{ number(inspections.total - inspections.with_oos) }}</b></li>
              <li class="note">Vehicle {{ number(inspections.vehicle_oos) }} · Driver {{ number(inspections.driver_oos) }} · Hazmat {{ number(inspections.hazmat_oos) }}</li>
            </ul>
          </div>
        </div>
      </article>

      <article class="obs-desk-pair">
        <div>
          <span>Scale stopwatch</span>
          <strong>{{ minutes(inspections.median_duration_min) }}m <em>median</em></strong>
          <small>Average: {{ minutes(inspections.avg_duration_min) }}m · {{ number(inspections.valid_duration_count) }} timed</small>
        </div>
        <div>
          <span>Where it happened</span>
          <div class="obs-desk-split">
            <div class="obs-desk-donut" aria-hidden="true">
              <svg viewBox="0 0 42 42">
                <circle v-for="(slice, index) in placeSlices" :key="index" cx="21" cy="21" r="15.5" fill="none" :stroke="slice.color" stroke-width="6" :stroke-dasharray="slice.dash" :stroke-dashoffset="slice.offset" transform="rotate(-90 21 21)" />
              </svg>
            </div>
            <ul>
              <li><i class="scale" /> Scale <b>{{ share(inspections.fixed_scale_count, inspections.total) }}</b></li>
              <li><i class="road" /> Road <b>{{ share(inspections.roadside_count, inspections.total) }}</b></li>
              <li class="note">Scale {{ share(inspections.fixed_scale_oos, inspections.fixed_scale_count) }} OOS · Road {{ share(inspections.roadside_oos, inspections.roadside_count) }} OOS</li>
            </ul>
          </div>
        </div>
      </article>

      <article class="obs-desk-card">
        <span>How it started</span>
        <ul class="obs-desk-bars">
          <li v-for="row in triggers" :key="row.label">
            <span>{{ row.label }}</span>
            <i :style="{ width: row.width, background: row.color }" />
            <b>{{ number(row.value) }}</b>
            <small>{{ share(row.value, inspections.total) }} · {{ share(row.oos, row.value) }} OOS</small>
          </li>
        </ul>
      </article>

      <article class="obs-desk-card">
        <span>Searches &amp; lag</span>
        <ul class="obs-desk-lines">
          <li><span>Drug searches</span><b>{{ number(inspections.drug_search_count) }}</b></li>
          <li><span>Arrests</span><b>{{ number(inspections.drug_arrests_total) }}</b><small>{{ share(inspections.drug_arrests_total, inspections.drug_search_count) }} of searches</small></li>
          <li><span>Alcohol checks</span><b>{{ number(inspections.alcohol_sub_count) }}</b></li>
          <li><span>Hazmat placard</span><b>{{ number(inspections.hazmat_placard_count) }}</b></li>
          <li><span>Cargo tank</span><b>{{ number(inspections.cargo_tank_count) }}</b></li>
          <li><span>Upload lag</span><b>{{ minutes(inspections.median_upload_lag_days) }}d</b><small>median</small></li>
        </ul>
      </article>
    </div>
    <NuxtLink v-if="windowLine" to="/stats" class="obs-desk-src">{{ windowLine }}</NuxtLink>
  </section>
</template>

<style scoped>
.obs-desk { display: flex; flex-direction: column; gap: 6px; text-align: left; container-type: inline-size; }
.obs-desk-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.obs-desk-pair, .obs-desk-card { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 8px; min-width: 0; }
.obs-desk-pair { display: grid; grid-template-columns: 1fr 1.15fr; }
.obs-desk-pair > div { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; min-width: 0; }
.obs-desk-pair > div + div { border-left: 1px solid var(--omc-chart-grid); }
.obs-desk-card { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; }
.obs-desk-pair > div > span, .obs-desk-card > span { font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #526b7a; }
.obs-desk strong { display: block; font-size: 16px; font-weight: 750; letter-spacing: -0.03em; color: #122936; font-variant-numeric: tabular-nums; }
.obs-desk strong em { margin-left: 6px; font-style: normal; font-size: 12px; font-weight: 650; color: var(--omc-accent); }
.obs-desk small { display: block; font-size: 11px; line-height: 1.35; color: #58707e; }
.obs-desk-split { display: flex; align-items: flex-start; justify-content: flex-start; gap: 8px; text-align: left; }
.obs-desk-oos { align-items: flex-start; }
.obs-desk-oos ul { flex: 1; }
.obs-desk-donut { position: relative; width: 44px; height: 44px; flex: none; }
.obs-desk-donut svg { width: 44px; height: 44px; display: block; }
.obs-desk-donut b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 750; color: #122936; }
.obs-desk ul { list-style: none; margin: 0; padding: 0; min-width: 0; }
.obs-desk li { display: flex; align-items: baseline; gap: 5px; margin: 2px 0; font-size: 11.5px; color: #24434d; white-space: nowrap; }
.obs-desk-split li { white-space: normal; }
.obs-desk li i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.obs-desk li b { font-size: 11.5px; font-weight: 700; }
.obs-desk li small { display: inline; font-size: 10.5px; }
.obs-desk li.note { display: block; margin-top: 4px; color: #57707e; font-size: 10.5px; white-space: normal; }
.obs-desk .oos { background: #be5061; }
.obs-desk .rest { background: #d5e4ea; }
.obs-desk .scale { background: var(--omc-accent); }
.obs-desk .road { background: #c4843a; }
.obs-desk-bars li { display: grid; grid-template-columns: 86px 1fr auto; grid-template-rows: auto auto; column-gap: 8px; align-items: center; }
.obs-desk-bars li > span { grid-row: 1 / span 2; text-transform: none; letter-spacing: 0; font-size: 11.5px; font-weight: 600; color: #24434d; }
.obs-desk-bars i { display: block; height: 8px; border-radius: 99px; }
.obs-desk-bars small { grid-column: 2 / span 2; }
.obs-desk-lines li { justify-content: space-between; padding: 2px 0; border-bottom: 1px solid #e7eef2; }
.obs-desk-lines li:last-child { border-bottom: 0; }
.obs-desk-lines b { margin-left: auto; }
.obs-desk-lines small { color: var(--omc-accent); font-weight: 650; }
.obs-desk-src { align-self: flex-end; display: inline-flex; align-items: center; min-height: 24px; font-size: 10px; color: var(--omc-faint); text-decoration: none; font-variant-numeric: tabular-nums; }
@container (max-width: 720px) {
  .obs-desk-grid, .obs-desk-pair { grid-template-columns: 1fr; }
  .obs-desk-pair > div + div { border-left: 0; border-top: 1px solid var(--omc-chart-grid); }
}
</style>
