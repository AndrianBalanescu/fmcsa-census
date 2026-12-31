<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import type { InspectionLevelPoint } from '~/composables/useStats'

// Level cards from inspection_analytics. The stats page passes the selected
// scope. With no props, the search footer reads the national ALL copy in
// footer_stats.json and does not open the census parquet.

const NOTES: Record<string, string> = {
  '1': 'North American Standard. The officer checks the driver (license, medical card, hours) and the vehicle.',
  '2': 'Walk-around. Driver credentials plus a vehicle check that does not go under the truck.',
  '3': 'Driver only. License, medical certificate, and hours. The vehicle is not inspected.',
  '4': 'One-time special study. A focused look at one component, not a full inspection.',
  '5': 'Vehicle only. No driver present, so there is no driver out-of-service result.',
  '6': 'Enhanced inspection for radioactive hazardous materials. Small count, longer time on the scale.'
}

const props = defineProps<{
  levels?: InspectionLevelPoint[]
  total?: number
}>()

let cachedRows: InspectionLevelPoint[] | null = null
let cachedTotal: number | null = null
let cachedCaption = ''

const loaded = ref<InspectionLevelPoint[] | null>(cachedRows)
const loadedTotal = ref<number | null>(cachedTotal)
const caption = ref(cachedCaption)

const rows = computed(() => props.levels ?? loaded.value ?? [])
const whole = computed(() => {
  if (props.levels) return props.total ?? 0
  return loadedTotal.value ?? 0
})

onMounted(() => {
  if (props.levels) return
  void loadFooter()
})

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0
}

function keep(levels: InspectionLevelPoint[] | undefined, total: number | undefined, line: string) {
  if (!Array.isArray(levels) || !finite(total) || total <= 0) return false
  const clean = levels.filter(row =>
    typeof row?.level === 'string'
    && typeof row.description === 'string'
    && finite(row.total)
    && finite(row.with_violations)
    && finite(row.with_oos)
    && finite(row.driver_oos)
    && finite(row.vehicle_oos)
    && finite(row.median_duration_min)
    && finite(row.avg_duration_min)
  )
  if (!clean.length) return false
  cachedRows = clean
  cachedTotal = total
  cachedCaption = line
  loaded.value = cachedRows
  loadedTotal.value = cachedTotal
  caption.value = cachedCaption
  return true
}

async function readJson(url: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) return null
  const data = await res.json()
  return data && typeof data === 'object' ? data as Record<string, unknown> : null
}

async function loadFooter() {
  try {
    const footer = await readJson(siteUrl('data/footer_stats.json'))
    const inspections = footer?.inspections as { total?: number; source_id?: string; window_start?: string; window_end?: string } | undefined
    const line = inspections?.source_id && inspections.window_start && inspections.window_end
      ? `${inspections.source_id} · ${inspections.window_start} – ${inspections.window_end}`
      : ''
    if (keep(footer?.levels as InspectionLevelPoint[] | undefined, inspections?.total, line)) return
    // A generation published before `levels` was copied into footer_stats.json
    // still has the same rows on the analytics file.
    const analytics = await readJson(siteUrl('data/inspection_analytics.json'))
    const byScope = analytics?.levels_by_scope as Record<string, InspectionLevelPoint[]> | undefined
    const summary = analytics?.summary_by_scope as Record<string, { total?: number }> | undefined
    const window = analytics?.window as { source_id?: string; min_date?: string; max_date?: string } | undefined
    const analyticsLine = window?.source_id && window.min_date && window.max_date
      ? `${window.source_id} · ${window.min_date} – ${window.max_date}`
      : ''
    keep(byScope?.ALL, summary?.ALL?.total, analyticsLine)
  } catch {
    loaded.value = cachedRows
  }
}

function number(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

function pct(num: number, den: number): string {
  if (!den) return '—'
  return `${((num / den) * 100).toFixed(1)}%`
}

function minutes(n: number): string {
  return `${Number.isInteger(n) ? n.toFixed(0) : n}m`
}
</script>

<template>
  <div v-if="rows.length" class="level-cards">
    <div class="level-grid">
      <article v-for="lvl in rows" :key="lvl.level" class="level-card">
        <div class="level-top">
          <div class="level-title">
            <span class="level-pill">Level {{ lvl.level }}</span>
            <InfoTooltip
              :title="`Level ${lvl.level}`"
              :text="NOTES[String(lvl.level)] || lvl.description"
              :meta="lvl.description"
              align="left"
              position="bottom"
            />
          </div>
          <div class="level-count-block">
            <strong class="level-count">{{ number(lvl.total) }}</strong>
            <small>inspections</small>
          </div>
        </div>
        <h3>{{ lvl.description }}</h3>
        <div class="level-share">
          <div class="level-share-label">
            <span>Share of inspections</span>
            <strong>{{ pct(lvl.total, whole) }}</strong>
          </div>
          <div
            class="level-bar"
            :title="`${number(lvl.total)} of ${number(whole)} inspections in this scope were Level ${lvl.level}`"
          >
            <i :style="{ width: `${Math.max(1.5, (lvl.total / Math.max(1, whole)) * 100)}%` }" />
          </div>
        </div>
        <dl class="level-facts">
          <div>
            <dt>Median time</dt>
            <dd>{{ minutes(lvl.median_duration_min) }}</dd>
          </div>
          <div>
            <dt>Average time</dt>
            <dd>{{ minutes(lvl.avg_duration_min) }}</dd>
          </div>
          <div :title="`${number(lvl.with_violations)} inspections recorded at least one violation`">
            <dt>Violations</dt>
            <dd>{{ pct(lvl.with_violations, lvl.total) }}</dd>
          </div>
          <div :title="`${number(lvl.with_oos)} inspections put the vehicle, the driver, or both out of service`">
            <dt>Out of service</dt>
            <dd>{{ pct(lvl.with_oos, lvl.total) }}</dd>
          </div>
          <div :title="`${number(lvl.vehicle_oos)} vehicle out-of-service orders`">
            <dt>Vehicle OOS</dt>
            <dd>{{ number(lvl.vehicle_oos) }}</dd>
          </div>
          <div :title="`${number(lvl.driver_oos)} driver out-of-service orders`">
            <dt>Driver OOS</dt>
            <dd>{{ number(lvl.driver_oos) }}</dd>
          </div>
        </dl>
      </article>
    </div>
    <NuxtLink v-if="caption" to="/stats" class="level-src">{{ caption }}</NuxtLink>
  </div>
</template>

<style scoped>
.level-cards { display: flex; flex-direction: column; gap: 6px; }
.level-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.level-card { border: 1px solid #dae5eb; border-radius: 14px; padding: 12px 12px 10px; background: var(--omc-surface); display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.level-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.level-title { display: flex; align-items: center; gap: 4px; }
.level-pill { display: inline-block; background: #0c5d56; color: var(--omc-surface); font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 6px; white-space: nowrap; }
.level-card h3 { margin: 0; font-size: 12.5px; font-weight: 650; color: #3d5564; line-height: 1.35; min-height: 2.7em; }
.level-count-block { text-align: right; }
.level-count-block small { display: block; font-size: 10px; color: #6b8492; font-weight: 600; }
.level-count { font-size: 18px; font-weight: 800; color: #0f2938; font-variant-numeric: tabular-nums; line-height: 1; }
.level-share-label { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: #5c7482; margin-bottom: 4px; }
.level-share-label strong { color: #14303c; font-variant-numeric: tabular-nums; }
.level-bar { height: 8px; background: #e6eff2; border-radius: 999px; overflow: hidden; }
.level-bar i { display: block; height: 100%; background: #0c7a6b; border-radius: 999px; }
.level-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; margin: 2px 0 0; }
.level-facts div { min-width: 0; }
.level-facts dt { font-size: 10.5px; color: #6a8290; font-weight: 650; }
.level-facts dd { margin: 0; font-size: 13px; font-weight: 750; color: #173040; font-variant-numeric: tabular-nums; }
/* Right-aligned under the cards, so keep the flex alignment and give the
 * 10px text a 24px box; inline-flex centres it instead of stretching. */
.level-src { align-self: flex-end; display: inline-flex; align-items: center; min-height: 24px; font-size: 10px; color: var(--omc-faint); text-decoration: none; font-variant-numeric: tabular-nums; }
.level-src:hover { color: #087365; }
@media (max-width: 720px) {
  .level-grid { grid-template-columns: 1fr; }
}
</style>
