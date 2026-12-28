<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import InspectionPulse from '~/components/InspectionPulse.vue'
import PulseCalendar from '~/components/lab/pulse/PulseCalendar.vue'
import PulseDots from '~/components/lab/pulse/PulseDots.vue'
import PulseYears from '~/components/lab/pulse/PulseYears.vue'
import PulseBigMonth from '~/components/lab/pulse/PulseBigMonth.vue'
import PulseThick from '~/components/lab/pulse/PulseThick.vue'
import { isoDate, sumOf, sumText } from '~/components/lab/pulse/pulseDays'
import { getPulseWindowRows, type PulseHistoryRow } from '~/components/lab/pulse/usePulseBreakdown'
import { getCarrierInspectionPulse, type InspectionPulseDay } from '~/composables/useInspectionPulse'
import { searchCarriersWithTotal } from '~/composables/useDuckDB'
import { readDatasetMeta } from '~/composables/usePublishedArtifact'

definePageMeta({ layout: false })
useHead({
  title: 'Pulse lab — /testpulse',
  meta: [{ name: 'robots', content: 'noindex,nofollow' }],
})

const VIEWS = [
  { id: 'thick', label: '0 · Thick candles', component: null },
  { id: 'big', label: '0 · Period rows (days/weeks/months)', component: PulseBigMonth },
  { id: 'calendar', label: '1 · Calendar squares', component: PulseCalendar },
  { id: 'dots', label: '2 · Numbered dots', component: PulseDots },
  { id: 'years', label: '3 · Year × month', component: PulseYears },
  { id: 'candles', label: 'Current candles', component: null },
]

const route = useRoute()
const view = ref(VIEWS.find(v => v.id === route.query.view)?.id || 'thick')
const input = ref('')
const dot = ref<number | null>(null)
const name = ref('')
const days = ref<InspectionPulseDay[]>([])
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')
const snapshot = ref('')
const window_ = ref<{ start: number; end: number } | null>(null)
const rows = ref<PulseHistoryRow[] | null>(null)
const rowsState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const rowsError = ref('')
let request = 0
let rowsReq = 0

watch(window_, async (range) => {
  const mine = ++rowsReq
  rows.value = null
  rowsError.value = ''
  if (!range || !dot.value) { rowsState.value = 'idle'; return }
  rowsState.value = 'loading'
  try {
    const found = await getPulseWindowRows(dot.value, range.start, range.end)
    if (mine !== rowsReq) return
    rows.value = found
    rowsState.value = 'ready'
  } catch (err) {
    if (mine !== rowsReq) return
    rowsError.value = err instanceof Error ? err.message : String(err)
    rowsState.value = 'error'
  }
})
watch(dot, () => { window_.value = null })

async function load(wanted?: number) {
  const mine = ++request
  state.value = 'loading'
  error.value = ''
  try {
    // No USDOT asked for: take one filing with a mid-sized inspection count from the file.
    const found = wanted
      ? await searchCarriersWithTotal(String(wanted), {}, 5)
      : await searchCarriersWithTotal('', { predicates: [{ id: 'insp_total', kind: 'range', field: 'insp_total', min: 60, max: 120 }] }, 1)
    const carrier = wanted ? found.rows.find(row => row.dot === wanted) : found.rows[0]
    const usdot = wanted ?? carrier?.dot
    if (!usdot) throw new Error('The sample search returned no carrier. Enter a USDOT.')
    const rows = await getCarrierInspectionPulse(usdot)
    if (mine !== request) return
    dot.value = usdot
    input.value = String(usdot)
    name.value = carrier?.name || 'No census name for this USDOT'
    days.value = rows
    state.value = 'ready'
  } catch (err) {
    if (mine !== request) return
    state.value = 'error'
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function submit() {
  const wanted = Number(input.value.trim())
  if (!Number.isSafeInteger(wanted) || wanted <= 0) {
    state.value = 'error'
    error.value = 'Enter a USDOT number.'
    return
  }
  void load(wanted)
}

onMounted(() => {
  const asked = Number(route.query.dot)
  void load(Number.isSafeInteger(asked) && asked > 0 ? asked : undefined)
  void readDatasetMeta().then(result => {
    if (result.status === 'ok' || result.status === 'empty') snapshot.value = String(result.data.generated_at || '')
  })
})
</script>

<template>
  <main class="lab">
    <h1>Inspection pulse lab</h1>
    <form @submit.prevent="submit">
      <input v-model="input" inputmode="numeric" aria-label="USDOT number" placeholder="USDOT">
      <button type="submit">Show</button>
    </form>
    <nav aria-label="Pulse views">
      <button v-for="v in VIEWS" :key="v.id" type="button" :aria-pressed="view === v.id" @click="view = v.id">{{ v.label }}</button>
    </nav>
    <p v-if="state === 'loading'" role="status">Loading inspection history…</p>
    <p v-else-if="state === 'error'" role="alert">{{ error }}</p>
    <template v-else-if="dot">
      <h2>{{ name }} · USDOT {{ dot }}</h2>
      <p class="receipt">inspections_history.parquet · snapshot {{ snapshot || 'date not read' }} · all dates in the file, not the 24-month safety window<br>{{ sumText(sumOf(days)) }}</p>
      <p v-if="!days.length">No inspection events in this snapshot.</p>
      <PulseThick v-else-if="view === 'thick'" :key="`thick-${dot}`" :dot="dot" @select-window="window_ = $event" />
      <InspectionPulse v-else-if="view === 'candles'" :key="dot" :dot="dot" />
      <PulseBigMonth v-else-if="view === 'big'" :key="`big-${dot}`" :dot="dot" @select-window="window_ = $event" />
      <component :is="VIEWS.find(v => v.id === view)!.component" v-else :key="`${view}-${dot}`" :days="days" />
      <section v-if="(view === 'thick' || view === 'big') && window_" class="win" aria-label="History rows in the selected window">
        <header>
          <b>{{ isoDate(window_.start) === isoDate(window_.end) ? isoDate(window_.start) : `${isoDate(window_.start)} → ${isoDate(window_.end)}` }}</b>
          <button type="button" @click="window_ = null">Clear</button>
        </header>
        <p v-if="rowsState === 'loading'" role="status">Loading history rows…</p>
        <p v-else-if="rowsState === 'error'" role="alert">{{ rowsError }}</p>
        <p v-else-if="rowsState === 'ready' && !rows?.length">No history rows in this window.</p>
        <template v-else-if="rowsState === 'ready' && rows">
          <p v-if="rows.length >= 200" class="win-note">First 200 rows shown (newest first).</p>
          <table>
            <thead><tr><th>Date</th><th>State</th><th>Level</th><th>Viol</th><th>OOS</th><th>Truck</th><th>Driver</th><th>Place</th><th>Report</th></tr></thead>
            <tbody>
              <tr v-for="(r, i) in rows" :key="`${r.date}-${r.reportNo}-${r.inspectionId}-${i}`">
                <td>{{ isoDate(r.date) }}</td><td>{{ r.st || '—' }}</td><td>{{ r.lvl ?? '—' }}</td>
                <td>{{ r.viol ?? '—' }}</td><td>{{ r.oos ?? '—' }}</td><td>{{ r.vOos ?? '—' }}</td><td>{{ r.dOos ?? '—' }}</td>
                <td>{{ [r.loc, r.fac].filter(Boolean).join(' · ') || '—' }}</td><td>{{ r.reportNo || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </section>
    </template>
  </main>
</template>

<style scoped>
.lab { max-width: 1240px; margin: 0 auto; padding: 24px 16px; }
h1 { font-size: 22px; }
h2 { font-size: 16px; margin: 18px 0 4px; }
form, nav { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
input, button { padding: 6px 12px; border: 1px solid #d6e2e6; border-radius: 6px; background: #fff; font-size: 14px; }
button { cursor: pointer; }
nav button[aria-pressed="true"] { background: #142830; color: #fff; }
.receipt { font-size: 12px; color: #687a86; }
.win { margin-top: 14px; border: 1px solid #e3eaed; border-radius: 8px; padding: 10px; overflow-x: auto; }
.win header { display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
.win-note { font-size: 11px; color: #687a86; }
.win table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
.win th, .win td { padding: 4px 6px; border-bottom: 1px solid #eef2f4; text-align: left; white-space: nowrap; }
.win th { color: #687a86; font-weight: 600; }
</style>
