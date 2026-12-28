<script setup lang="ts">
import { onMounted, ref } from 'vue'
import InspectionPulse from '~/components/InspectionPulse.vue'
import PulseCalendar from '~/components/lab/pulse/PulseCalendar.vue'
import PulseDots from '~/components/lab/pulse/PulseDots.vue'
import PulseYears from '~/components/lab/pulse/PulseYears.vue'
import { sumOf, sumText } from '~/components/lab/pulse/pulseDays'
import { getCarrierInspectionPulse, type InspectionPulseDay } from '~/composables/useInspectionPulse'
import { searchCarriersWithTotal } from '~/composables/useDuckDB'
import { readDatasetMeta } from '~/composables/usePublishedArtifact'

definePageMeta({ layout: false })
useHead({
  title: 'Pulse lab — /testpulse',
  meta: [{ name: 'robots', content: 'noindex,nofollow' }],
})

const VIEWS = [
  { id: 'calendar', label: '1 · Calendar squares', component: PulseCalendar },
  { id: 'dots', label: '2 · Numbered dots', component: PulseDots },
  { id: 'years', label: '3 · Year × month', component: PulseYears },
  { id: 'candles', label: 'Current candles', component: null },
]

const route = useRoute()
const view = ref(VIEWS.find(v => v.id === route.query.view)?.id || 'calendar')
const input = ref('')
const dot = ref<number | null>(null)
const name = ref('')
const days = ref<InspectionPulseDay[]>([])
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')
const snapshot = ref('')
let request = 0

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
      <InspectionPulse v-else-if="view === 'candles'" :key="dot" :dot="dot" />
      <component :is="VIEWS.find(v => v.id === view)!.component" v-else :key="`${view}-${dot}`" :days="days" />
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
</style>
