<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Truck, Users } from 'lucide-vue-next'
import { getFleetStepLeaders, type FleetStepLeader } from '~/composables/useDuckDB'
import { siteUrl } from '~/composables/useSiteUrl'

const trucks = ref<FleetStepLeader[]>([])
const cdl = ref<FleetStepLeader[]>([])
const fleetEvents = ref(0)
const loading = ref(true)
const error = ref('')
const modal = ref<'trucks' | 'cdl' | null>(null)
const preview = 8

const shownTrucks = computed(() => trucks.value.slice(0, preview))
const shownCdl = computed(() => cdl.value.slice(0, preview))
const modalRows = computed(() => modal.value === 'cdl' ? cdl.value : trucks.value)
const modalTitle = computed(() => modal.value === 'cdl' ? 'CDL drivers' : 'Power units')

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
  return siteUrl(`/?dot=${dot}`)
}

function searchHref(rows: FleetStepLeader[]): string {
  const dots = rows.map(row => row.dot).join(',')
  return siteUrl(`/?dots=${encodeURIComponent(dots)}`)
}
</script>

<template>
  <section class="fleet-board" aria-label="Largest filed fleet increases">
    <header class="fleet-board-head">
      <div>
        <p class="fleet-kicker">Census snapshot diff · retained 30 days</p>
        <h2>Largest filed increases</h2>
      </div>
      <p class="fleet-note">
        One step per USDOT: the latest power-unit or CDL count that went up between two FMCSA snapshots.
        These are MCS-150 filings, not trucks we counted. A jump of thousands can be a corrected filing.
        This is not a 6-month or 2-year growth rate.
      </p>
    </header>

    <p v-if="loading" class="fleet-status">Reading the change ledger…</p>
    <p v-else-if="error" class="fleet-status is-error">{{ error }}</p>
    <div v-else class="fleet-cols">
      <article>
        <h3>
          <Truck :size="15" /> Power units
          <button v-if="trucks.length > preview" type="button" @click="modal = 'trucks'">Top {{ trucks.length }}</button>
          <a v-if="trucks.length" :href="searchHref(trucks)">Open in search</a>
        </h3>
        <ol v-if="shownTrucks.length">
          <li v-for="(row, i) in shownTrucks" :key="row.dot">
            <span class="rank">{{ i + 1 }}</span>
            <a :href="href(row.dot)">
              <strong>{{ row.name }}</strong>
              <small>USDOT {{ row.dot }}<template v-if="row.st"> · {{ row.st }}</template> · {{ observed(row.observed_at) }}</small>
            </a>
            <span class="step">
              <span class="was">{{ row.old_n.toLocaleString() }}</span>
              <span class="arrow">→</span>
              <span class="now">{{ row.new_n.toLocaleString() }}</span>
              <b>+{{ row.delta.toLocaleString() }}</b>
            </span>
          </li>
        </ol>
        <p v-else-if="fleetEvents === 0" class="fleet-status">This generation's ledger has no census fleet comparison. Power-unit steps show up after a later publish that still has the previous census snapshot.</p>
        <p v-else class="fleet-status">No positive power-unit step in the retained window.</p>
      </article>
      <article>
        <h3>
          <Users :size="15" /> CDL drivers
          <button v-if="cdl.length > preview" type="button" @click="modal = 'cdl'">Top {{ cdl.length }}</button>
          <a v-if="cdl.length" :href="searchHref(cdl)">Open in search</a>
        </h3>
        <ol v-if="shownCdl.length">
          <li v-for="(row, i) in shownCdl" :key="'c'+row.dot">
            <span class="rank">{{ i + 1 }}</span>
            <a :href="href(row.dot)">
              <strong>{{ row.name }}</strong>
              <small>USDOT {{ row.dot }}<template v-if="row.st"> · {{ row.st }}</template> · {{ observed(row.observed_at) }}</small>
            </a>
            <span class="step">
              <span class="was">{{ row.old_n.toLocaleString() }}</span>
              <span class="arrow">→</span>
              <span class="now">{{ row.new_n.toLocaleString() }}</span>
              <b>+{{ row.delta.toLocaleString() }}</b>
            </span>
          </li>
        </ol>
        <p v-else-if="fleetEvents === 0" class="fleet-status">This generation's ledger has no census fleet comparison. CDL steps show up after a later publish that still has the previous census snapshot.</p>
        <p v-else class="fleet-status">No positive CDL step in the retained window.</p>
      </article>
    </div>

    <div v-if="modal" class="fleet-modal" role="dialog" aria-modal="true" :aria-label="`Top ${modalTitle}`">
      <div class="fleet-modal-card">
        <header>
          <h3>Top {{ modalRows.length }} · {{ modalTitle }}</h3>
          <div>
            <a :href="searchHref(modalRows)">Open all in search</a>
            <button type="button" @click="modal = null">Close</button>
          </div>
        </header>
        <ol>
          <li v-for="(row, i) in modalRows" :key="row.change_type + row.dot">
            <span class="rank">{{ i + 1 }}</span>
            <a :href="href(row.dot)">
              <strong>{{ row.name }}</strong>
              <small>USDOT {{ row.dot }}<template v-if="row.st"> · {{ row.st }}</template> · {{ observed(row.observed_at) }}</small>
            </a>
            <span class="step">
              <span class="was">{{ row.old_n.toLocaleString() }}</span>
              <span class="arrow">→</span>
              <span class="now">{{ row.new_n.toLocaleString() }}</span>
              <b>+{{ row.delta.toLocaleString() }}</b>
            </span>
          </li>
        </ol>
      </div>
    </div>
  </section>
</template>

<style scoped>
.fleet-board {
  background: #fff;
  border: 1px solid #dce5eb;
  border-radius: 14px;
  padding: 14px 16px 8px;
  margin: 0 0 14px;
}
.fleet-board-head { display: flex; justify-content: space-between; gap: 18px; align-items: flex-end; margin-bottom: 10px; }
.fleet-kicker { margin: 0 0 2px; font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #087f73; }
.fleet-board h2 { margin: 0; font-size: 18px; letter-spacing: -.3px; color: #172b3a; }
.fleet-note { margin: 0; max-width: 520px; font-size: 12px; line-height: 1.45; color: #5b7280; }
.fleet-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.fleet-cols article { min-width: 0; }
.fleet-cols h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 13px; color: #172b3a; }
.fleet-cols h3 button, .fleet-cols h3 a, .fleet-modal header a, .fleet-modal header button {
  margin-left: auto; border: 1px solid #d6e2e6; background: #fff; color: #087f73;
  border-radius: 999px; padding: 2px 8px; font-size: 11px; font-weight: 700; cursor: pointer; text-decoration: none;
}
.fleet-cols h3 a { margin-left: 0; }
.fleet-modal { position: fixed; inset: 0; z-index: 40; background: rgba(15, 23, 42, .45); display: flex; align-items: center; justify-content: center; padding: 24px; }
.fleet-modal-card { width: min(760px, 100%); max-height: min(80vh, 720px); overflow: auto; background: #fff; border-radius: 14px; padding: 12px 14px 8px; }
.fleet-modal header { display: flex; align-items: center; justify-content: space-between; gap: 8px; position: sticky; top: 0; background: #fff; padding-bottom: 8px; }
.fleet-modal h3 { margin: 0; font-size: 16px; }
.fleet-modal header div { display: flex; gap: 6px; }
ol { list-style: none; margin: 0; padding: 0; }
li { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 7px 0; border-top: 1px solid #eef3f6; }
.rank { font-variant-numeric: tabular-nums; font-size: 12px; font-weight: 750; color: #8aa0ad; }
a { min-width: 0; color: inherit; text-decoration: none; }
a strong { display: block; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
a small { display: block; color: #64748b; font-size: 11px; }
a:hover strong { color: #087f73; }
.step { display: flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; font-size: 12px; white-space: nowrap; }
.was { color: #64748b; text-decoration: line-through; }
.arrow { color: #94a3b8; }
.now { font-weight: 750; color: #172b3a; }
.step b { padding: 2px 6px; border-radius: 999px; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; font-size: 12px; }
.fleet-status { margin: 8px 0 12px; font-size: 12px; color: #64748b; }
.fleet-status.is-error { color: #9a3412; }
@media (max-width: 860px) {
  .fleet-board-head, .fleet-cols { display: block; }
  .fleet-note { margin-top: 6px; }
  .fleet-cols article + article { margin-top: 12px; }
}
</style>
