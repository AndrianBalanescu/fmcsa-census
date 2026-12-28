<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import StatsBoardModal from '~/components/StatsBoardModal.vue'
import { getFleetStepLeaders, type FleetStepLeader } from '~/composables/useDuckDB'
import { siteHref } from '~/composables/useSiteUrl'

const trucks = ref<FleetStepLeader[]>([])
const cdl = ref<FleetStepLeader[]>([])
const fleetEvents = ref(0)
const loading = ref(true)
const error = ref('')
const modal = ref<'trucks' | 'cdl' | null>(null)
const preview = 10

const shownTrucks = computed(() => trucks.value.slice(0, preview))
const shownCdl = computed(() => cdl.value.slice(0, preview))
const modalRows = computed(() => modal.value === 'cdl' ? cdl.value : trucks.value)
const modalTitle = computed(() => modal.value === 'cdl' ? 'Largest filed CDL increases' : 'Largest filed power-unit increases')

onMounted(async () => {
  try {
    const board = await getFleetStepLeaders(100)
    trucks.value = board.trucks
    cdl.value = board.cdl
    fleetEvents.value = board.fleetEvents
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
})

function observed(value: string | null): string {
  if (!value) return 'date not on file'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value.slice(0, 10)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function href(dot: number): string {
  return siteHref(`?dot=${dot}`)
}

function searchHref(rows: FleetStepLeader[]): string {
  const dots = rows.map(row => row.dot).join(',')
  return siteHref(`?dots=${encodeURIComponent(dots)}`)
}

function rowTitle(row: FleetStepLeader): string {
  const bits = [row.name, `USDOT ${row.dot}`]
  if (row.st) bits.push(row.st)
  bits.push(`${row.old_n.toLocaleString()} → ${row.new_n.toLocaleString()}`)
  bits.push(observed(row.observed_at))
  return bits.join(' · ')
}

function emptyText(kind: 'trucks' | 'cdl'): string {
  if (fleetEvents.value === 0) {
    return kind === 'cdl'
      ? "This generation's ledger has no census fleet comparison. CDL steps show up after a later publish that still has the previous census snapshot."
      : "This generation's ledger has no census fleet comparison. Power-unit steps show up after a later publish that still has the previous census snapshot."
  }
  return kind === 'cdl' ? 'No positive CDL step in the retained window.' : 'No positive power-unit step in the retained window.'
}
</script>

<template>
  <article class="insights-card fleet-step-card" id="insight-power_unit_steps">
    <header>
      <div>
        <p>power-unit increase · 180 days</p>
        <h2>Largest filed power-unit increases</h2>
      </div>
      <button v-if="trucks.length" type="button" :aria-label="'View Top 100: Largest filed power-unit increases'" @click="modal = 'trucks'">Top 100<ArrowUpRight :size="13" /></button>
    </header>
    <p v-if="loading" class="insights-empty">Reading the change ledger…</p>
    <p v-else-if="error" class="insights-empty is-error" role="alert">{{ error }}</p>
    <ol v-else-if="shownTrucks.length" class="insights-list">
      <li v-for="(row, i) in shownTrucks" :key="row.dot" class="insights-rank-row insights-step-row">
        <span class="insights-position" :class="{ podium: i < 3 }">{{ String(i + 1).padStart(2, '0') }}</span>
        <a class="insights-rank-name" :href="href(row.dot)" :title="rowTitle(row)">{{ row.name }}</a>
        <span class="insights-step" :title="rowTitle(row)">
          <span class="was">{{ row.old_n.toLocaleString() }}</span>
          <span class="arrow">→</span>
          <span class="now">{{ row.new_n.toLocaleString() }}</span>
          <b>+{{ row.delta.toLocaleString() }}</b>
        </span>
      </li>
    </ol>
    <p v-else class="insights-empty">{{ emptyText('trucks') }}</p>
    <footer>Top {{ Math.min(preview, trucks.length) }} of {{ trucks.length }} · latest positive step per USDOT <span>All jurisdictions</span></footer>
  </article>

  <article class="insights-card fleet-step-card" id="insight-cdl_steps">
    <header>
      <div>
        <p>CDL increase · 180 days</p>
        <h2>Largest filed CDL increases</h2>
      </div>
      <button v-if="cdl.length" type="button" :aria-label="'View Top 100: Largest filed CDL increases'" @click="modal = 'cdl'">Top 100<ArrowUpRight :size="13" /></button>
    </header>
    <p v-if="loading" class="insights-empty">Reading the change ledger…</p>
    <p v-else-if="error" class="insights-empty is-error" role="alert">{{ error }}</p>
    <ol v-else-if="shownCdl.length" class="insights-list">
      <li v-for="(row, i) in shownCdl" :key="'c'+row.dot" class="insights-rank-row insights-step-row">
        <span class="insights-position" :class="{ podium: i < 3 }">{{ String(i + 1).padStart(2, '0') }}</span>
        <a class="insights-rank-name" :href="href(row.dot)" :title="rowTitle(row)">{{ row.name }}</a>
        <span class="insights-step" :title="rowTitle(row)">
          <span class="was">{{ row.old_n.toLocaleString() }}</span>
          <span class="arrow">→</span>
          <span class="now">{{ row.new_n.toLocaleString() }}</span>
          <b>+{{ row.delta.toLocaleString() }}</b>
        </span>
      </li>
    </ol>
    <p v-else class="insights-empty">{{ emptyText('cdl') }}</p>
    <footer>Top {{ Math.min(preview, cdl.length) }} of {{ cdl.length }} · latest positive step per USDOT <span>All jurisdictions</span></footer>
  </article>

  <StatsBoardModal
    :open="!!modal"
    :title="`Top ${modalRows.length} · ${modalTitle}`"
    eyebrow="Filing change · Snapshot ranking"
    :search-href="searchHref(modalRows)"
    @close="modal = null"
  >
    <ol>
      <li v-for="(row, i) in modalRows" :key="row.change_type + row.dot">
        <span class="rank">{{ i + 1 }}</span>
        <a :href="href(row.dot)" :title="rowTitle(row)">
          <strong>{{ row.name }}</strong>
        </a>
        <span class="step">
          <span class="was">{{ row.old_n.toLocaleString() }}</span>
          <span class="arrow">→</span>
          <span class="now">{{ row.new_n.toLocaleString() }}</span>
          <b>+{{ row.delta.toLocaleString() }}</b>
        </span>
      </li>
    </ol>
  </StatsBoardModal>
</template>

<style scoped>
.fleet-step-card { min-width: 0; background: var(--omc-surface); border: 1px solid var(--omc-line); border-radius: 8px; overflow: hidden; }
.fleet-step-card > header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 8px 6px; border-bottom: 1px solid #edf2f3; }
.fleet-step-card header p { text-transform: uppercase; font-size: 9px; letter-spacing: .07em; color: var(--omc-muted); margin: 0 0 1px; }
.fleet-step-card h2 { font-size: 12.5px; font-weight: 700; letter-spacing: -.2px; line-height: 1.3; margin: 0; color: #173b44; }
.fleet-step-card header button { display: flex; align-items: center; gap: 4px; border: 1px solid #cfe3dd; border-radius: 5px; background: #edf7f2; color: #06685e; white-space: nowrap; font-size: 10px; padding: 2px 6px; min-height: 24px; cursor: pointer; }
.insights-list { list-style: none; margin: 0; padding: 0; }
.insights-step-row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 6px;
  padding: 2px 8px;
  min-height: 20px;
  border-bottom: 1px solid #f1f5f6;
}
.insights-step-row:last-child { border: 0; }
.insights-step-row:hover { background: #f5faf8; }
.insights-position { font: 10px ui-monospace, monospace; color: #6c808a; min-width: 18px; }
.insights-position.podium { color: var(--omc-accent); font-weight: 750; }
.insights-rank-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.25;
  color: #142d3b;
  text-decoration: none;
}
.insights-rank-name:hover { color: var(--omc-accent); }
.insights-step {
  display: flex;
  align-items: baseline;
  gap: 4px;
  font: 650 11px ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: #183d44;
}
.insights-step .was { color: #8aa0ad; font-weight: 500; text-decoration: line-through; }
.insights-step .arrow { color: var(--omc-slate-400); font-weight: 500; }
.insights-step .now { font-weight: 750; }
.insights-step b { color: #065f46; font-weight: 750; }
.fleet-step-card > footer { display: flex; justify-content: space-between; background: #f8fafb; padding: 4px 8px; color: #617680; font-size: 9.5px; border-top: 1px solid #edf2f3; }
.insights-empty { padding: 12px 8px; color: var(--omc-muted); font-size: 12px; margin: 0; }
.insights-empty.is-error { color: #9a3412; }
.step { display: flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; font-size: 12px; white-space: nowrap; }
.was { color: var(--omc-slate-500); text-decoration: line-through; }
.arrow { color: var(--omc-slate-400); }
.now { font-weight: 750; color: var(--omc-ink); }
</style>
