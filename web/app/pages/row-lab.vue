<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { searchCarriersWithTotal, getCarrierInspectionHistory, withFocusedInspection, type InspectionRecord, type CarrierSearchResult } from '~/composables/useDuckDB'
import { fetchCarrierFleetDNA, type CarrierFleetDNA } from '~/composables/useCarrierFleet'
import { siteUrl } from '~/composables/useSiteUrl'
import SemanticCarrierRow from '~/components/lab/SemanticCarrierRow.vue'

definePageMeta({ layout: false })
useHead({ title: 'Carrier row lab — real Condor results', meta: [{ name: 'robots', content: 'noindex,nofollow' }] })
const route = useRoute()
const query = ref(typeof route.query.q === 'string' ? route.query.q : 'Condor')
const rows = ref<CarrierSearchResult[]>([])
const total = ref<number | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const pageSize = 20
const loadedQuery = ref('')
const vintage = ref<string | null>(null)
const metadataError = ref<string | null>(null)
const fleets = ref<Record<number, CarrierFleetDNA | null>>({})
const fleetLoading = ref<Record<number, boolean>>({})
const fleetErrors = ref<Record<number, string | null>>({})
const inspections = ref<Record<number, InspectionRecord[]>>({})
const inspectionLoading = ref<Record<number, boolean>>({})
const inspectionErrors = ref<Record<number, string | null>>({})
const density = ref<'compact' | 'comfortable'>('compact')
let searchSequence = 0
const hasMore = computed(() => total.value !== null && rows.value.length < total.value)
async function search(more = false) {
  if (!query.value.trim()) { error.value = 'Enter a company name, USDOT or MC number.'; return }
  const seq = ++searchSequence
  loading.value = true
  error.value = null
  if (!more) { rows.value = []; total.value = null }
  try {
    const result = await searchCarriersWithTotal(query.value.trim(), { searchField: 'all' }, pageSize, more ? rows.value.length : 0)
    if (seq !== searchSequence) return
    rows.value = more ? [...rows.value, ...result.rows] : result.rows
    total.value = result.total
    loadedQuery.value = query.value.trim()
    // Match the main search: same public query, projection, safety join and default sort.
    // Equipment is fetched separately, scoped to its own carrier and dated federal source.
    for (const carrier of result.rows) void loadInspections(carrier.dot)
    for (const carrier of result.rows.slice(0, 3)) void loadFleet(carrier.dot)
  } catch (err) {
    if (seq === searchSequence) error.value = err instanceof Error ? err.message : String(err)
  } finally { if (seq === searchSequence) loading.value = false }
}
async function loadInspections(dot: number) {
  if (inspectionLoading.value[dot] || Object.prototype.hasOwnProperty.call(inspections.value, dot)) return
  inspectionLoading.value[dot] = true
  inspectionErrors.value[dot] = null
  try {
    const history = await getCarrierInspectionHistory(dot, 50)
    inspections.value[dot] = await withFocusedInspection(dot, history, loadedQuery.value)
  }
  catch (err) { inspectionErrors.value[dot] = err instanceof Error ? err.message : String(err) }
  finally { inspectionLoading.value[dot] = false }
}
async function loadFleet(dot: number) {
  if (fleetLoading.value[dot] || Object.prototype.hasOwnProperty.call(fleets.value, dot)) return
  fleetLoading.value[dot] = true
  fleetErrors.value[dot] = null
  try { fleets.value[dot] = await fetchCarrierFleetDNA(dot) }
  catch (err) { fleetErrors.value[dot] = err instanceof Error ? err.message : String(err) }
  finally { fleetLoading.value[dot] = false }
}
async function loadMetadata() {
  try {
    const response = await fetch(siteUrl('data/meta.json'), { cache: 'no-store' })
    if (!response.ok) throw new Error(`Dataset metadata HTTP ${response.status}`)
    const data = await response.json()
    vintage.value = data.generated_at || data.dataset_version || null
    if (!vintage.value) metadataError.value = 'Source did not publish a dataset timestamp.'
  } catch (err) { metadataError.value = err instanceof Error ? err.message : String(err) }
}
function exportRows() {
  const blob = new Blob([JSON.stringify({ query: loadedQuery.value, source: 'Same searchCarriersWithTotal interface as the current carrier page', dataset_vintage: vintage.value, captured_at: new Date().toISOString(), total: total.value, loaded: rows.value.length, rows: rows.value, historical_equipment: fleets.value }, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a'); link.href = url; link.download = 'carrier-row-query.json'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
onMounted(() => { void loadMetadata(); void search() })
</script>

<template>
  <main class="row-lab" :class="density">
    <header class="lab-head">
      <div><span class="eyebrow">DESIGN STUDY / THE CARRIER ROW</span><h1>Less columns. More context.</h1><p>Actual search results. Related facts live together—not scattered across a table.</p></div>
      <NuxtLink :to="{ path: '/', query: { q: loadedQuery || query } }" class="original-link">Original carrier view ↗</NuxtLink>
    </header>
    <section class="lab-tools" aria-label="Real carrier query">
      <form @submit.prevent="search(false)"><label for="row-query">Search the actual dataset</label><div class="query-box"><input id="row-query" v-model="query" placeholder="Company, USDOT, MC, VIN, inspection id, report number…" type="search" /><button :disabled="loading" type="submit">{{ loading ? 'Querying…' : 'Search' }}</button></div></form>
      <div class="query-status" aria-live="polite"><strong>{{ total === null ? '—' : total.toLocaleString() }}</strong><span>matches <template v-if="loadedQuery">for “{{ loadedQuery }}”</template><br>{{ rows.length }} loaded · not mock data</span></div>
      <div class="tool-actions"><button type="button" @click="density = density === 'compact' ? 'comfortable' : 'compact'">{{ density === 'compact' ? 'Compact' : 'Comfortable' }} spacing</button><button type="button" :disabled="!rows.length" @click="exportRows">Export actual records</button></div>
    </section>
    <p class="source-line">Same search function and dataset as the original page · Snapshot <strong>{{ vintage || 'timestamp unavailable' }}</strong> · Equipment fetched separately from rbkj-cgst, historical observations—not current owned fleet.</p>
    <p v-if="metadataError" class="notice">Metadata: {{ metadataError }}</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <div v-if="loading && !rows.length" class="loading" role="status">Loading the real query through DuckDB… No sample records will be substituted.</div>
    <div v-else-if="!loading && !rows.length && !error" class="loading">No carriers match this query.</div>
    <section class="carrier-stack" aria-label="Semantically grouped carrier rows">
      <SemanticCarrierRow v-for="carrier in rows" :key="carrier.dot" :carrier="carrier" :inspections="inspections[carrier.dot] || []" :inspections-loading="inspectionLoading[carrier.dot] || false" :inspections-error="inspectionErrors[carrier.dot] || null" :fleet="fleets[carrier.dot] ?? null" :fleet-loaded="Object.prototype.hasOwnProperty.call(fleets, carrier.dot)" :fleet-loading="fleetLoading[carrier.dot] || false" :fleet-error="fleetErrors[carrier.dot] || null" :vintage="vintage" :focus-query="loadedQuery" @load-fleet="loadFleet(carrier.dot)" />
    </section>
    <button v-if="hasMore" class="load-more" :disabled="loading" @click="search(true)">{{ loading ? 'Loading…' : `Load next ${Math.min(pageSize, (total || 0) - rows.length)} results` }}</button>
    <footer>Isolated row study. Your current carrier design is unchanged. Missing data stays missing; failed access is shown separately.</footer>
  </main>
</template>

<style scoped>
.row-lab{max-width:1760px;margin:0 auto;padding:24px 22px 50px;background:#f4f6f8;color:#18232d;min-height:100vh;font-family:var(--omc-font,ui-sans-serif,system-ui,sans-serif)}.lab-head{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-bottom:22px}.eyebrow{font-size:11px;font-weight:800;letter-spacing:.14em;color:#527065}h1{font-size:29px;letter-spacing:-.045em;margin:5px 0 6px;font-weight:750}.lab-head p{font-size:13px;color:#526471;margin:0}.original-link{font-size:12px;font-weight:650;color:#176847;text-decoration:none;white-space:nowrap}.lab-tools{display:flex;gap:24px;align-items:flex-end;padding:14px 16px;background:var(--omc-surface);border:1px solid #d8e0e5;border-radius:10px}.lab-tools form{flex:1;max-width:500px}.lab-tools label{display:block;font-size:11px;font-weight:700;color:#576872;margin-bottom:6px}.query-box{display:flex;gap:6px}.query-box input{width:100%;min-width:0;border:1px solid #bdcbd2;border-radius:6px;padding:9px 11px;font-size:14px;background:var(--omc-surface);color:#18232d}button{font:600 12px ui-sans-serif,system-ui;cursor:pointer;border:1px solid #bdcbd2;background:var(--omc-surface);color:#26463b;padding:9px 12px;border-radius:6px}button:disabled{cursor:default;opacity:.55}.query-box button{background:#146748;border-color:#146748;color:var(--omc-surface)}.query-status{display:flex;gap:10px;align-items:center}.query-status strong{font-size:27px;font-variant-numeric:tabular-nums;letter-spacing:-.05em}.query-status span{font-size:11px;line-height:1.6;color:#526471}.tool-actions{margin-left:auto;display:flex;gap:6px}.source-line{font-size:11px;color:#53636f;line-height:1.6;margin:10px 2px 18px}.source-line strong{color:#314b40}.carrier-stack{display:grid;gap:10px}.comfortable .carrier-stack{gap:18px}.comfortable :deep(.scr-row){padding-top:18px;padding-bottom:18px}.notice,.error{padding:12px;border:1px solid #cc9256;background:#fff8ec;font-size:12px;border-radius:6px}.error{color:#8c2424;border-color:#d6abab;background:#fff5f5}.loading{padding:35px;text-align:center;border:1px dashed #acbbc5;color:#53636f;font-size:13px}.load-more{display:block;margin:20px auto}footer{font-size:11px;color:#60717b;margin-top:24px}button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #137c59;outline-offset:3px}@media(max-width:900px){.lab-tools{flex-wrap:wrap;gap:14px}.lab-tools form{max-width:none;flex-basis:100%}.tool-actions{margin-left:auto}.lab-head{align-items:start}.lab-head h1{font-size:24px}}@media(max-width:540px){.row-lab{padding:16px 10px}.lab-head{flex-direction:column;gap:12px}.lab-tools{padding:12px}.tool-actions{margin:0;flex-wrap:wrap}.source-line{font-size:11px}}
</style>
