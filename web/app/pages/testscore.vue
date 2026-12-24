<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import ScoreBoards from '~/components/lab/ScoreBoards.vue'
import ScoreRanks from '~/components/lab/ScoreRanks.vue'
import { refreshCategoryHits } from '~/composables/useCategoryGaps'
import type { CarrierPredicate } from '~/composables/useCarrierFilters'
import { searchCarriersWithTotal, getSnapshotOosMarket, type CarrierSearchResult, type SnapshotOosMarket, type SortSpec } from '~/composables/useDuckDB'

definePageMeta({ layout: false })
useHead({
  title: 'Score lab — /testscore',
  meta: [{ name: 'robots', content: 'noindex,nofollow' }],
})

interface Slot {
  label: string
  state: 'loading' | 'ready' | 'empty' | 'error'
  detail: string
  carrier: CarrierSearchResult | null
}

const width = ref(228)
const widths = [170, 228, 280, 360]
const market = ref<SnapshotOosMarket | null>(null)
const marketState = ref<'loading' | 'ready' | 'error'>('loading')
const marketError = ref('')
const query = ref('')
const slots = ref<Slot[]>([])
const searchState = ref<'idle' | 'loading' | 'empty' | 'error'>('idle')
const searchError = ref('')

const poolLine = computed(() => {
  const m = market.value
  if (marketState.value === 'loading') return 'Loading this file’s pooled shares.'
  if (marketState.value === 'error' || !m) return marketError.value || 'The pooled rates did not load. A failed read is not zero, so the gaps stay blank.'
  const pct = (n: number | null) => n == null ? '—' : `${n.toFixed(1)}%`
  const crash = m.crashRate == null ? '—' : `${m.crashRate.toFixed(1)} per 100`
  return `Vehicle pool ${pct(m.vehicleRate)} on ${m.vehicleInsp.toLocaleString('en-US')} inspections. Driver pool ${pct(m.driverRate)} on ${m.driverInsp.toLocaleString('en-US')}. Crash pool ${crash}. Citations per inspection have no pool on this file.`
})

async function one(label: string, predicates: CarrierPredicate[], sort: SortSpec): Promise<Slot> {
  try {
    const result = await searchCarriersWithTotal('', { predicates }, 1, 0, undefined, sort)
    const carrier = result.rows[0] ?? null
    if (!carrier) return { label, state: 'empty', detail: 'The query finished and returned no row.', carrier: null }
    return {
      label,
      state: 'ready',
      detail: `${result.total.toLocaleString('en-US')} matched. Showing one.`,
      carrier,
    }
  } catch (err) {
    return { label, state: 'error', detail: err instanceof Error ? err.message : String(err), carrier: null }
  }
}

async function loadSpread() {
  const pending: Slot[] = [
    { label: 'Largest filing', state: 'loading', detail: '', carrier: null },
    { label: 'Most inspections', state: 'loading', detail: '', carrier: null },
    { label: '1–4 inspections', state: 'loading', detail: '', carrier: null },
    { label: 'No inspections, 8+ power units', state: 'loading', detail: '', carrier: null },
  ]
  slots.value = pending
  const [big, busy, few, none] = await Promise.all([
    one('Largest filing', [{ id: 'power_units', kind: 'range', field: 'power_units', min: 1 }], { key: 'fleet', direction: 'desc' }),
    one('Most inspections', [{ id: 'insp_total', kind: 'range', field: 'insp_total', min: 1 }], { key: 'safety', direction: 'desc' }),
    one('1–4 inspections', [{ id: 'insp_total', kind: 'range', field: 'insp_total', min: 1, max: 4 }], { key: 'safety', direction: 'asc' }),
    one('No inspections, 8+ power units', [
      { id: 'insp_total', kind: 'range', field: 'insp_total', max: 0 },
      { id: 'power_units', kind: 'range', field: 'power_units', min: 8 },
    ], { key: 'fleet', direction: 'desc' }),
  ])
  slots.value = [big!, busy!, few!, none!]
}

async function search() {
  const q = query.value.trim()
  if (!q) { searchError.value = 'Enter a company, USDOT, or MC.'; searchState.value = 'error'; return }
  searchState.value = 'loading'
  searchError.value = ''
  try {
    const result = await searchCarriersWithTotal(q, {}, 3)
    if (!result.rows.length) {
      searchState.value = 'empty'
      return
    }
    const extra: Slot[] = result.rows.map(carrier => ({
      label: `Search “${q}”`,
      state: 'ready',
      detail: `${result.total.toLocaleString('en-US')} matched. Showing ${result.rows.length}.`,
      carrier,
    }))
    slots.value = [...slots.value.filter(slot => !slot.label.startsWith('Search')), ...extra]
    searchState.value = 'idle'
  } catch (err) {
    searchState.value = 'error'
    searchError.value = err instanceof Error ? err.message : String(err)
  }
}

watch(slots, rows => {
  const dots = rows.map(row => row.carrier?.dot).filter((dot): dot is number => !!dot)
  if (dots.length) refreshCategoryHits(dots, { urgent: true })
})

onMounted(() => {
  void loadSpread()
  void getSnapshotOosMarket().then(value => {
    market.value = value
    marketState.value = value ? 'ready' : 'error'
    if (!value) marketError.value = 'The pooled-rate query returned nothing.'
  }).catch(err => {
    marketState.value = 'error'
    marketError.value = err instanceof Error ? err.message : String(err)
  })
})
</script>

<template>
  <main class="lab">
    <header>
      <p class="eyebrow">Score lab · not the live list</p>
      <h1>Twenty-four score components, plus 24.b through 24.h</h1>
      <p class="lede">Designs 1 through 15 stay as they were. Designs 16 through 18 rebuild one-line wrap, the gap ledger, and named columns, and place the seven category ranks under Fleet or Driver. Designs 19 through 22 put those seven labels beside AVG. Design 23 is the shipped card with the same seven labels beside Fleet and Driver. Design 24 keeps the named columns from 18 and places Fleet beside Driver. Those two panes stack on a narrow screen. Insp. VINs is a separate row: the count is distinct VINs on inspections, and the seen percent is that count divided by power units filed. Designs 24.b and 24.c are the list-row forms: icons in place of the repeated labels, sized to the pulse column. 24.b sits above the pulse. 24.c sits below it. Designs 24.d through 24.g keep the live list icons and gap colors. Trailers, CDL, and inspection VINs sit under the fleet row and above the driver row. Crash, citations, and AVG share the last counts row. The seven ranks use short labels under fleet and driver. Design 24.h is 24.d at the same counts width. The driver row sits on top, and the seven ranks sit under that row, above the fleet counts. On 24.h, detected VINs sit on the fleet row and the vehicle gap sits on the trailers row. The live compact list uses 24.h for the counts, and the seven ranks sit on the pulse column above the pulse. The opened carrier row uses that same compact row. A plus on an out-of-service gap is this file’s pooled share minus the company’s share. Citation counts divided by inspections can be above 1, and that is not the share of inspections that had a violation.</p>
      <p class="pool" role="status">{{ poolLine }}</p>
    </header>

    <form class="tools" @submit.prevent="search">
      <label for="score-q">Try another record</label>
      <div class="q">
        <input id="score-q" v-model="query" type="search" placeholder="Company, USDOT, MC" />
        <button type="submit" :disabled="searchState === 'loading'">{{ searchState === 'loading' ? 'Querying…' : 'Search' }}</button>
      </div>
      <div class="widths" role="group" aria-label="Counts column width">
        <button v-for="n in widths" :key="n" type="button" :class="{ on: width === n }" @click="width = n">{{ n }}px</button>
        <input v-model.number="width" type="range" min="148" max="420" aria-label="Column width" />
        <b>{{ width }}px</b>
      </div>
    </form>
    <p v-if="searchState === 'error'" class="err" role="alert">{{ searchError }}</p>
    <p v-else-if="searchState === 'empty'" class="err">No carrier matched that search.</p>

    <section v-for="(slot, i) in slots" :key="slot.label + i" class="slot">
      <h2>{{ slot.label }}</h2>
      <p v-if="slot.state === 'loading'" class="state">Reading the snapshot…</p>
      <p v-else-if="slot.state === 'empty'" class="state">{{ slot.detail }}</p>
      <p v-else-if="slot.state === 'error'" class="err" role="alert">{{ slot.detail }}</p>
      <template v-else-if="slot.carrier">
        <ScoreBoards :carrier="slot.carrier" :market="market" :width="width" />
        <ScoreRanks :carrier="slot.carrier" :market="market" :width="width" />
      </template>
    </section>
  </main>
</template>

<style scoped>
.lab { max-width: 1440px; margin: 0 auto; padding: 20px 16px 48px; color: var(--omc-ink); font-family: var(--omc-font); }
.eyebrow { margin: 0; font-size: 11px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #527065; }
h1 { margin: 4px 0 8px; font-size: 28px; letter-spacing: -0.04em; }
.lede, .pool { margin: 0 0 8px; font-size: 14px; line-height: 1.5; color: var(--omc-slate-700); max-width: 78ch; }
.pool { font-size: 13px; color: #3d5564; }
.tools { display: flex; flex-wrap: wrap; gap: 12px 18px; align-items: end; margin: 14px 0; }
.tools label { display: block; font-size: 11px; font-weight: 700; color: #576872; margin-bottom: 4px; }
.q { display: flex; gap: 6px; }
.q input { width: min(360px, 70vw); border: 1px solid #bdcbd2; border-radius: 6px; padding: 8px 10px; font: inherit; }
button { font: 600 12px var(--omc-font); border: 1px solid #bdcbd2; background: var(--omc-surface); color: #26463b; padding: 8px 10px; border-radius: 6px; cursor: pointer; }
.q button { background: #146748; border-color: #146748; color: var(--omc-surface); }
.widths { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.widths button.on { background: #e7f6ee; border-color: #146748; }
.widths input { width: 140px; }
.widths b { font-variant-numeric: tabular-nums; font-size: 12px; }
.slot { margin-top: 22px; }
.slot h2 { margin: 0 0 8px; font-size: 15px; }
.state, .err { font-size: 13px; color: #526471; }
.err { color: #8c2424; }
@media (max-width: 640px) {
  h1 { font-size: 22px; }
  .lab { padding: 14px 10px 36px; }
  .q { width: 100%; }
  .q input { width: 100%; min-width: 0; }
}
</style>
