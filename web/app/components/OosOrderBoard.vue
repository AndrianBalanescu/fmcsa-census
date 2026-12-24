<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'

interface OosRecentRow {
  dot: number
  name: string | null
  dba: string | null
  oos_date: string | null
  oos_on: string | null
  reason: string | null
  status: string | null
  rescind_date: string | null
  rescind_on: string | null
}

interface OosRecentDay {
  day: string
  orders: number
  orders_unrescinded: number
  rescinds: number
}

interface OosRescindHorizon {
  days: number
  eligible: number
  rescinded_within: number
  still_open: number
}

interface OosRescindPace {
  as_of: string
  kept_rows: number
  in_effect: number
  rescinded: number
  rescind_before_order: number
  duration_rows: number
  duration_days: {
    p25: number | null
    median: number | null
    p75: number | null
    p90: number | null
  }
  horizons: OosRescindHorizon[]
}

interface OosRecentFile {
  source: string
  generated_at: string
  dataset_version: string
  source_rows: number
  kept_rows: number
  shifted_excluded: number
  max_oos_on: string | null
  max_rescind_on: string | null
  window_start: string
  window_end: string
  days: OosRecentDay[]
  orders: OosRecentRow[]
  rescinds: OosRecentRow[]
  rescind_pace?: OosRescindPace | null
  note: string
}

const loading = ref(true)
const missing = ref(false)
const error = ref('')
const file = ref<OosRecentFile | null>(null)
const windowDays = ref<2 | 7>(7)
const listKind = ref<'orders' | 'rescinds'>('orders')

function dayOffset(end: string, days: number): string {
  const stamp = Date.parse(`${end}T00:00:00Z`)
  if (!Number.isFinite(stamp)) return end
  return new Date(stamp - (days - 1) * 86400000).toISOString().slice(0, 10)
}

const windowStart = computed(() => {
  if (!file.value) return ''
  return windowDays.value === 7 ? file.value.window_start : dayOffset(file.value.window_end, 2)
})

const days = computed(() => {
  if (!file.value) return []
  return file.value.days.filter(row => row.day >= windowStart.value && row.day <= file.value!.window_end)
})

const orders = computed(() => {
  if (!file.value) return []
  return file.value.orders.filter(row => (row.oos_on || '') >= windowStart.value && (row.oos_on || '') <= file.value!.window_end)
})

const rescinds = computed(() => {
  if (!file.value) return []
  return file.value.rescinds.filter(row => (row.rescind_on || '') >= windowStart.value && (row.rescind_on || '') <= file.value!.window_end)
})

const rows = computed(() => listKind.value === 'orders' ? orders.value : rescinds.value)

const orderTotal = computed(() => days.value.reduce((sum, row) => sum + row.orders, 0))
const rescindTotal = computed(() => days.value.reduce((sum, row) => sum + row.rescinds, 0))
const pace = computed(() => file.value?.rescind_pace || null)

function display(value: string | null | undefined): string {
  return value && value.trim() ? value : '—'
}

function share(part: number, whole: number): string {
  if (!whole) return '—'
  return `${((part / whole) * 100).toFixed(1)}%`
}

function daysLabel(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

async function load() {
  loading.value = true
  missing.value = false
  error.value = ''
  file.value = null
  try {
    const res = await fetch(siteUrl('data/oos_recent.json'), { cache: 'no-cache' })
    if (res.status === 404) {
      missing.value = true
      return
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json() as OosRecentFile
    if (!body || !Array.isArray(body.orders) || !Array.isArray(body.rescinds) || !Array.isArray(body.days)) {
      throw new Error('oos_recent.json is not the order list')
    }
    file.value = body
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'OOS order list could not be read'
  } finally {
    loading.value = false
  }
}

onMounted(() => { void load() })
</script>

<template>
  <section class="oos-board">
    <header class="oos-head">
      <div>
        <p class="oos-kicker">Company orders · p2mt-9ige</p>
        <h2>Out-of-service orders and rescinds</h2>
        <p class="oos-note">
          Snapshot rows from the order file. STATUS is the registration letter.
          An order stays in effect when the rescind date is blank or after the UTC date.
        </p>
      </div>
      <div class="oos-windows" role="group" aria-label="Order window">
        <button type="button" :class="{ selected: windowDays === 2 }" @click="windowDays = 2">2 days</button>
        <button type="button" :class="{ selected: windowDays === 7 }" @click="windowDays = 7">7 days</button>
      </div>
    </header>

    <p v-if="loading" class="oos-state" role="status">Reading the snapshot order lists…</p>
    <p v-else-if="missing" class="oos-state" role="status">This generation does not include <code>oos_recent.json</code>. The lists appear after a harvest that writes the order file.</p>
    <p v-else-if="error" class="oos-state oos-error" role="alert">The order lists could not be read. {{ error }} <button type="button" @click="load">Try again</button></p>

    <template v-else-if="file">
      <p class="oos-meta">
        Harvest date {{ file.dataset_version }} · file ends {{ display(file.max_oos_on) }} ·
        {{ file.kept_rows.toLocaleString('en-US') }} kept rows from {{ file.source_rows.toLocaleString('en-US') }} source rows
        <span v-if="file.shifted_excluded"> · {{ file.shifted_excluded.toLocaleString('en-US') }} shifted rows excluded</span>
        · window {{ windowStart }} through {{ file.window_end }} UTC
      </p>

      <div class="oos-kpis">
        <div><span>Orders in window</span><strong>{{ orderTotal.toLocaleString('en-US') }}</strong></div>
        <div><span>Rescinds in window</span><strong>{{ rescindTotal.toLocaleString('en-US') }}</strong></div>
        <div><span>Newest order date</span><strong>{{ display(file.max_oos_on) }}</strong></div>
        <div><span>Newest rescind date</span><strong>{{ display(file.max_rescind_on) }}</strong></div>
      </div>

      <table class="oos-days">
        <thead>
          <tr>
            <th>UTC day</th>
            <th class="num">Orders</th>
            <th class="num">Still unrescinded</th>
            <th class="num">Rescinds</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in days" :key="row.day">
            <td>{{ row.day }}</td>
            <td class="num">{{ row.orders.toLocaleString('en-US') }}</td>
            <td class="num">{{ row.orders_unrescinded.toLocaleString('en-US') }}</td>
            <td class="num">{{ row.rescinds.toLocaleString('en-US') }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="file.max_oos_on && file.max_oos_on < file.window_end" class="oos-lag">
        The newest order date in this snapshot is {{ file.max_oos_on }}. Days after that date stay 0 until FMCSA publishes a newer <code>p2mt-9ige</code> file.
      </p>

      <section v-if="pace" class="oos-pace">
        <h3>How many orders are rescinded, and how quickly</h3>
        <p class="oos-note">
          These are order rows in this snapshot, not distinct carriers. A rescind lifts the out-of-service order.
          It is not a registration change. A horizon only counts orders issued at least that many days before {{ pace.as_of }}.
        </p>
        <div class="oos-kpis">
          <div><span>Rescinded by {{ pace.as_of }}</span><strong>{{ share(pace.rescinded, pace.kept_rows) }}</strong><small>{{ pace.rescinded.toLocaleString('en-US') }} of {{ pace.kept_rows.toLocaleString('en-US') }}</small></div>
          <div><span>Still in effect</span><strong>{{ share(pace.in_effect, pace.kept_rows) }}</strong><small>{{ pace.in_effect.toLocaleString('en-US') }} of {{ pace.kept_rows.toLocaleString('en-US') }}</small></div>
          <div><span>Median days to rescind</span><strong>{{ daysLabel(pace.duration_days.median) }}</strong><small>{{ pace.duration_rows.toLocaleString('en-US') }} rows</small></div>
          <div><span>Middle half of spans</span><strong>{{ daysLabel(pace.duration_days.p25) }}–{{ daysLabel(pace.duration_days.p75) }}d</strong><small>p90 {{ daysLabel(pace.duration_days.p90) }}d</small></div>
        </div>
        <table class="oos-days">
          <thead>
            <tr>
              <th>Horizon</th>
              <th class="num">Orders old enough</th>
              <th class="num">Rescinded within horizon</th>
              <th class="num">Share</th>
              <th class="num">Still in effect today</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in pace.horizons" :key="row.days">
              <td>{{ row.days }} days</td>
              <td class="num">{{ row.eligible.toLocaleString('en-US') }}</td>
              <td class="num">{{ row.rescinded_within.toLocaleString('en-US') }}</td>
              <td class="num">{{ share(row.rescinded_within, row.eligible) }}</td>
              <td class="num">{{ row.still_open.toLocaleString('en-US') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="pace.rescind_before_order" class="oos-lag">
          {{ pace.rescind_before_order.toLocaleString('en-US') }} rows have a rescind date before the order date. They stay in the file and are left out of the duration figures.
        </p>
      </section>

      <div class="oos-list-tabs" role="tablist" aria-label="Order lists">
        <button type="button" role="tab" :aria-selected="listKind === 'orders'" :class="{ selected: listKind === 'orders' }" @click="listKind = 'orders'">
          Received an order · {{ orders.length.toLocaleString('en-US') }}
        </button>
        <button type="button" role="tab" :aria-selected="listKind === 'rescinds'" :class="{ selected: listKind === 'rescinds' }" @click="listKind = 'rescinds'">
          Received a rescind · {{ rescinds.length.toLocaleString('en-US') }}
        </button>
      </div>

      <p v-if="!rows.length" class="oos-state">No {{ listKind === 'orders' ? 'order' : 'rescind' }} rows in this window on this snapshot.</p>
      <table v-else class="oos-list">
        <thead>
          <tr>
            <th>USDOT</th>
            <th>Name</th>
            <th>Order date</th>
            <th>Reason</th>
            <th>Registration on file</th>
            <th>Rescind date</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="`${listKind}-${row.dot}-${row.oos_date}-${row.rescind_date}`">
            <td><NuxtLink :to="{ path: '/', query: { dot: String(row.dot) } }">{{ row.dot }}</NuxtLink></td>
            <td>
              {{ display(row.name) }}
              <small v-if="row.dba">{{ row.dba }}</small>
            </td>
            <td>{{ display(row.oos_date) }}</td>
            <td>{{ display(row.reason) }}</td>
            <td>{{ display(row.status) }}</td>
            <td>{{ display(row.rescind_date) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </section>
</template>

<style scoped>
.oos-board { background: var(--omc-surface); border: 1px solid var(--omc-line); border-radius: 10px; padding: 10px 10px 12px; overflow-x: auto; }
.oos-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.oos-kicker { margin: 0 0 2px; color: var(--omc-accent); font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
.oos-head h2 { margin: 0 0 4px; font-size: 15px; letter-spacing: -.2px; }
.oos-note, .oos-meta, .oos-lag, .oos-state { color: var(--omc-muted); font-size: 12px; line-height: 1.35; }
.oos-note { margin: 0; max-width: 720px; }
.oos-meta, .oos-lag { margin: 6px 0 0; }
.oos-windows, .oos-list-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.oos-windows button, .oos-list-tabs button, .oos-state button { border: 1px solid var(--omc-line); background: var(--omc-surface); border-radius: 999px; padding: 4px 9px; font: inherit; font-size: 12px; font-weight: 650; color: var(--omc-muted); cursor: pointer; }
.oos-windows .selected, .oos-list-tabs .selected { background: var(--omc-sidebar); border-color: var(--omc-sidebar); color: var(--omc-surface); }
.oos-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 14px; margin: 8px 0; }
.oos-kpis div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 2px 8px; padding: 2px 0; }
.oos-kpis span { color: #314854; font-size: 12px; }
.oos-kpis strong { font: 650 12px ui-monospace, monospace; font-variant-numeric: tabular-nums; color: #173b44; white-space: nowrap; }
.oos-kpis small { grid-column: 1 / -1; color: #617680; font-size: 11px; }
.oos-pace { margin-top: 10px; }
.oos-pace h3 { margin: 0 0 4px; font-size: 13px; }
.oos-days, .oos-list { width: 100%; border-collapse: collapse; margin-top: 8px; }
.oos-days th, .oos-list th { text-align: left; font-size: 10px; letter-spacing: .04em; text-transform: uppercase; color: var(--omc-muted); background: #f2f6f7; }
.oos-days th, .oos-days td, .oos-list th, .oos-list td { padding: 4px 6px; border-bottom: 1px solid #edf2f3; font-size: 12px; vertical-align: top; }
.oos-days td:first-child, .oos-list td:nth-child(3), .oos-list td:nth-child(6) { white-space: nowrap; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.oos-list small { display: block; color: #617680; margin-top: 1px; }
.oos-list a { font-weight: 650; color: #06685e; }
.oos-error { color: #9f1239; }
.oos-list-tabs { margin-top: 10px; }
@media (max-width: 640px) {
  .oos-head { display: grid; grid-template-columns: 1fr; gap: 8px; }
  .oos-kpis { grid-template-columns: 1fr; }
}
</style>
