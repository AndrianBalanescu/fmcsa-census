<script setup lang="ts">
/**
 * /embed/[dot] — the live carrier card for embedding on third-party sites.
 *
 * Zero-backend by construction: this page runs entirely in the visitor's
 * browser over the same static FMCSA parquet as the main app — no server
 * renders it. The URL IS the interface: paste it in an <iframe> and the
 * record re-derives on every load from the current published dataset.
 *
 * Honesty contracts (same as the card): facts with receipts, never a score;
 * 'Not on filing' != $0 · Unrated != negative · rates carry denominators ·
 * the footer states the dataset vintage and links to the verifiable source
 * page. This badge must never be readable as an endorsement.
 */
import { ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import {
  batchLookupCarriers,
  getCarrierShippers,
  type CarrierSearchResult,
  type CarrierShipperRecord
} from '~/composables/useDuckDB'
import { fetchTopTractorModels, type FleetModelBreakdown } from '~/composables/useCarrierFleet'
import { formatInsurance, formatDate, formatRate, formatCityState } from '~/composables/useCarrierPresentation'
import { safetyRatingLabel, authorityLabel, flagLabel } from '~/composables/useFieldLabels'
import { siteBase, siteUrl } from '~/composables/useSiteUrl'
import { readDatasetMeta } from '~/composables/usePublishedArtifact'
import StatCell from '~/components/dash/StatCell.vue'
import MeterBar from '~/components/dash/MeterBar.vue'
import MakeIcon from '~/components/dash/MakeIcon.vue'
import { ShieldCheck, Phone, Mail, ExternalLink } from 'lucide-vue-next'
import MapsMark from '~/components/MapsMark.vue'
import { watch } from 'vue'

definePageMeta({ layout: false })

const route = useRoute()
function dotFromLocation(): number {
  if (typeof window === 'undefined') return Number.NaN
  const base = siteBase()
  const path = window.location.pathname.startsWith(base)
    ? window.location.pathname.slice(base.length)
    : window.location.pathname.replace(/^\/+/, '')
  const m = /^embed\/([^/?#]+)/.exec(path)
  return m ? Number(m[1]) : Number.NaN
}
const dot = computed(() => {
  const fromParam = Number(route.params.dot)
  if (Number.isFinite(fromParam) && fromParam > 0) return fromParam
  return dotFromLocation()
})
const validDot = computed(() => (Number.isFinite(dot.value) && dot.value > 0 ? dot.value : null))
const dark = computed(() => route.query.theme === 'dark')

const carrier = ref<CarrierSearchResult | null>(null)
const shippers = ref<CarrierShipperRecord[]>([])
const models = ref<FleetModelBreakdown[]>([])
const generatedAt = ref('')
const loading = ref(true)
const panelsLoading = ref(false)
// Distinguish a real "no record" from a failed read. A rejected request is not
// evidence that the USDOT is absent, and the optional panels must not hide a
// carrier that the core lookup did find.
const loadError = ref('')

const verifyHref = computed(() => siteUrl(`/?dot=${validDot.value ?? ''}`))

async function loadEmbed() {
  loading.value = true
  carrier.value = null
  shippers.value = []
  models.value = []
  loadError.value = ''
  panelsLoading.value = false
  const targetDot = validDot.value
  if (targetDot == null) {
    loading.value = false
    return
  }
  let carrierRow: CarrierSearchResult | null = null
  try {
    // The core lookup decides loading and absence. The optional panels load after
    // the card is shown and keep their own failure inside their own block.
    const [rows, metaResult] = await Promise.all([
      batchLookupCarriers([targetDot]),
      readDatasetMeta().catch(() => null)
    ])
    carrierRow = rows[0] ?? null
    carrier.value = carrierRow
    // readDatasetMeta resolves an ArtifactResult, not the payload itself; the
    // snapshot date lives under `.data` on a successful read.
    const meta = metaResult && (metaResult.status === 'ok' || metaResult.status === 'empty') ? metaResult.data : null
    generatedAt.value = String(meta?.generated_at ?? '')
  } catch (err) {
    console.warn('embed load failed:', err)
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
  if (carrierRow) {
    panelsLoading.value = true
    void Promise.all([
      getCarrierShippers(targetDot, 6).catch(() => [] as CarrierShipperRecord[]),
      fetchTopTractorModels(targetDot, 3).catch(() => [] as FleetModelBreakdown[])
    ]).then(([ship, mod]) => {
      if (carrier.value?.dot !== targetDot) return
      shippers.value = ship
      models.value = mod
      panelsLoading.value = false
    })
  }
}

/** The stored national averages are a fixed historical constant, not today's figure. */
const benchmarkVintage = computed(() => carrier.value?.nat_avg_year ? String(carrier.value.nat_avg_year) : '')

onMounted(() => {
  void loadEmbed()
})
watch(dot, () => { void loadEmbed() })

function oosCountText(oos: number, insp: number, rate: number): string {
  if (!insp || insp <= 0) return `${oos || 0} OOS · 0 insp`
  return `${oos || 0} / ${insp} (${formatRate(rate)})`
}

const cardBg = computed(() => (dark.value ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'))
const softBg = computed(() => (dark.value ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50/80 border-slate-200/70'))
const subTone = computed(() => (dark.value ? 'text-slate-300' : 'text-slate-600'))
</script>

<template>
  <div class="min-h-screen w-full max-w-full overflow-x-hidden p-2" :class="dark ? 'bg-slate-950' : 'bg-slate-100'">
    <div class="rounded-xl border shadow-sm p-2.5 max-w-3xl w-full box-border mx-auto" :class="[cardBg, dark ? 'border-slate-700' : 'border-slate-200']">
      <!-- loading -->
      <div v-if="loading" class="text-[11px] font-mono animate-pulse py-6 text-center" :class="subTone">querying federal records…</div>

      <!-- missing -->
      <div v-else-if="!carrier" class="text-[11px] py-6 text-center" :class="subTone">
        <template v-if="!validDot">Provide a valid USDOT number in the embed URL (for example, /embed/53467).</template>
        <template v-else-if="loadError">Could not read the published dataset for USDOT {{ validDot }} ({{ loadError }}). This is a read error, not a finding that the carrier is absent. <a :href="verifyHref" target="_blank" rel="noopener noreferrer" class="text-emerald-600 hover:underline font-semibold">Try the full record ↗</a></template>
        <template v-else>No federal census record for USDOT {{ validDot }} in the published dataset.</template>
      </div>

      <template v-else>
        <!-- identity -->
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <strong class="text-[13px] leading-tight truncate">{{ carrier.name }}</strong>
              <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[9px] font-semibold"
                :class="carrier.status === 'A' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : dark ? 'bg-slate-800 text-slate-300 border-slate-600' : 'bg-slate-50 text-slate-500 border-slate-200'">
                {{ carrier.status === 'A' ? 'Active' : carrier.status === 'I' ? 'Inactive' : carrier.status === 'P' ? 'Pending' : 'Not on file' }}
              </span>
            </div>
            <div class="flex items-center gap-x-2 gap-y-0.5 flex-wrap mt-0.5 text-[10px]" :class="subTone">
              <span class="inline-flex items-center gap-1"><MapsMark class="w-3 h-3" />{{ formatCityState(carrier.city, carrier.st, carrier.zip, carrier.country) }}</span>
              <span class="font-mono">USDOT {{ carrier.dot }}</span>
              <span v-if="carrier.mc" class="font-mono">MC {{ carrier.mc }}</span>
              <span v-if="carrier.phone" class="inline-flex items-center gap-1"><Phone class="w-3 h-3" />{{ carrier.phone }}</span>
              <span v-if="carrier.email" class="inline-flex items-center gap-1 truncate"><Mail class="w-3 h-3" />{{ carrier.email }}</span>
            </div>
          </div>
          <a :href="verifyHref" target="_blank" rel="noopener noreferrer"
            class="inline-flex items-center gap-1 px-2.5 min-h-[30px] py-1 rounded-lg text-[10px] font-semibold shrink-0 bg-emerald-700 text-white hover:bg-emerald-800"
            title="Open the full record with sources and queries on OhMyCarrier">
            Verify <ExternalLink class="w-3 h-3" />
          </a>
        </div>

        <!-- key:values -->
        <div class="flex items-center gap-x-2 gap-y-1 flex-wrap mt-1.5 text-[9px]">
          <span class="px-1.5 py-0.5 rounded-full border font-semibold"
            :class="carrier.common_auth === 'A' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : dark ? 'bg-slate-800 text-slate-300 border-slate-600' : 'bg-slate-50 text-slate-500 border-slate-200'"
            title="Common Authority filing status">C·{{ authorityLabel(carrier.common_auth) }}</span>
          <span class="px-1.5 py-0.5 rounded-full border font-semibold"
            :class="carrier.contract_auth === 'A' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : dark ? 'bg-slate-800 text-slate-300 border-slate-600' : 'bg-slate-50 text-slate-500 border-slate-200'"
            title="Contract Authority filing status">K·{{ authorityLabel(carrier.contract_auth) }}</span>
          <span class="px-1.5 py-0.5 rounded-full border font-semibold"
            :class="carrier.broker_auth === 'A' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : dark ? 'bg-slate-800 text-slate-300 border-slate-600' : 'bg-slate-50 text-slate-500 border-slate-200'"
            title="Broker Authority filing status">B·{{ authorityLabel(carrier.broker_auth) }}</span>
          <span :class="subTone" title="BIPD liability insurance on file — registry posting, not proof of payment">BIPD <strong :class="dark ? 'text-slate-100' : 'text-slate-800'">{{ formatInsurance(carrier.bipd_on_file) }}</strong> min {{ formatInsurance(carrier.bipd_required_amount) }}</span>
          <span :class="subTone" title="Form BMC-34 cargo insurance on file">Cargo <strong>{{ flagLabel(carrier.cargo_on_file) }}</strong></span>
          <span :class="subTone" title="Form BMC-84 bond / BMC-85 trust fund on file">Bond <strong>{{ flagLabel(carrier.bond_on_file) }}</strong></span>
          <span :class="subTone" title="Compliance review date on federal filing">Review <span class="font-mono">{{ carrier.review_date ? formatDate(carrier.review_date) : 'none' }}</span></span>
        </div>

        <!-- KPI -->
        <div class="mt-1.5 p-1.5 rounded-lg border" :class="softBg">
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1.5">
            <StatCell label="Power Units" :value="carrier.power_units ?? '—'" :sub="`${carrier.truck_units ?? 0} st · ${carrier.bus_units ?? 0} bus`" tooltip="Powered motor vehicle units on the federal census filing." />
            <StatCell label="Drivers" :value="carrier.drivers ?? '—'" :sub="`${carrier.total_cdl ?? 0} CDL`" tooltip="Reported drivers on the census filing." />
            <StatCell label="Inspections 24M" :value="carrier.insp_total ?? 0" :sub="carrier.last_insp_date ? `last ${formatDate(carrier.last_insp_date)}` : 'no date'" tooltip="Roadside inspection events in the federal 24-month safety window." />
            <StatCell label="Violations 24M" :value="carrier.viol_total ?? 0" :sub="carrier.insp_total ? `${Math.round((carrier.viol_total / carrier.insp_total) * 100) / 100} /insp` : 'no insp to divide'" tooltip="Total roadside violations in the 24-month file. Per-inspection is that count divided by inspections." />
            <StatCell label="Crashes 24M" :value="carrier.crash_total ?? 0" :sub="`${carrier.crash_fatal ?? 0}f · ${carrier.crash_injury ?? 0}i · ${carrier.crash_tow ?? 0}t`" :tone="carrier.crash_fatal ? 'bad' : 'default'" tooltip="State-reported crash involvements in the 24-month file. Severity categories overlap." />
            <StatCell label="Safety Rating" :value="safetyRatingLabel(carrier.safety_rating)" :sub="carrier.safety_rating_date ? `rated ${formatDate(carrier.safety_rating_date)}` : 'no rating date'" :mono="false" tooltip="Census safety rating after an FMCSA review: Satisfactory, Conditional, or Unsatisfactory. Unrated means no published review rating." />
            <StatCell label="Revocations" :value="carrier.auth_revocations" :sub="carrier.auth_revocations > 0 ? 'historical' : 'none historical'" :tone="carrier.auth_revocations > 0 ? 'warn' : 'default'" tooltip="Historical authority revocation orders — a historical order is not a current verdict." />
            <StatCell label="MCS-150" :value="formatDate(carrier.mcs150_date)" :sub="carrier.mcs150_outdated === 'Y' ? '>24M old' : carrier.mcs150_date ? 'Current' : 'Not on filing'" tooltip="Last biennial MCS-150 update. Stale filing = data may be old, not non-compliance." />
          </div>
        </div>

        <!-- pulse + fleet + shippers -->
        <div class="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-1.5 min-w-0">
          <div class="p-1.5 rounded-lg border min-w-0 overflow-hidden" :class="softBg">
            <span class="text-[8.5px] uppercase tracking-wider font-semibold" :class="dark ? 'text-slate-300' : 'text-slate-600'">Safety pulse · 24M <span class="font-mono normal-case">vs nat.avg<template v-if="benchmarkVintage"> {{ benchmarkVintage }}</template></span></span>
            <div class="mt-0.5 space-y-0.5 min-w-0">
              <MeterBar label="Drv OOS" :value="carrier.driver_insp > 0 ? carrier.driver_oos_rate ?? null : null" :benchmark="carrier.nat_driver_oos_avg ?? null" :caption="oosCountText(carrier.driver_oos, carrier.driver_insp, carrier.driver_oos_rate)" />
              <MeterBar label="Veh OOS" :value="carrier.vehicle_insp > 0 ? carrier.vehicle_oos_rate ?? null : null" :benchmark="carrier.nat_vehicle_oos_avg ?? null" :caption="oosCountText(carrier.vehicle_oos, carrier.vehicle_insp, carrier.vehicle_oos_rate)" />
              <MeterBar label="Haz OOS" :value="carrier.hazmat_insp > 0 ? carrier.hazmat_oos_rate ?? null : null" :benchmark="carrier.nat_hazmat_oos_avg ?? null" :caption="oosCountText(carrier.hazmat_oos, carrier.hazmat_insp, carrier.hazmat_oos_rate)" />
            </div>
          </div>
          <div class="p-1.5 rounded-lg border min-w-0 overflow-hidden" :class="softBg">
            <span class="text-[8px] uppercase tracking-wider font-semibold" :class="subTone">Tractor fleet <span class="normal-case font-mono">· sample</span></span>
            <p v-if="panelsLoading" class="text-[8.5px] italic mt-0.5" :class="subTone">Loading tractor records…</p>
            <div v-else-if="models.length" class="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span v-for="m in models" :key="`${m.make}-${m.model}`" class="inline-flex items-center gap-1 text-[9px]" :title="`${m.make} ${m.model}: ${m.count} unit record(s) in the recent sample`">
                <MakeIcon :make="m.make" :size="18" />
                <span class="font-medium truncate max-w-[92px]">{{ m.model }}</span>
                <span class="font-mono" :class="subTone">×{{ m.count }}</span>
              </span>
              <span class="text-[7px]" :class="subTone" title="newest ≤150 unit records — recent sample, not census">recent sample, not census</span>
            </div>
            <p v-else class="text-[8.5px] italic mt-0.5" :class="subTone">No tractor records in the recent sample.</p>
          </div>
          <div class="p-1.5 rounded-lg border min-w-0 overflow-hidden" :class="softBg">
            <span class="text-[8.5px] uppercase tracking-wider font-semibold" :class="dark ? 'text-slate-300' : 'text-slate-600'">Observed shippers <span class="normal-case font-mono">· fx4q BOLs</span></span>
            <p v-if="panelsLoading" class="text-[8.5px] italic mt-0.5" :class="subTone">Loading shipper records…</p>
            <div v-else-if="shippers.length" class="mt-0.5 flex flex-wrap gap-0.5">
              <span v-for="s in shippers" :key="s.shipper"
                class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border text-[8.5px] font-medium"
                :class="dark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'"
                :title="`${s.shipper}: ${s.loads} shipper-text row${s.loads > 1 ? 's' : ''} on roadside inspections`">
                <span class="truncate max-w-[80px]">{{ s.shipper }}</span>
                <span class="font-mono text-[7.5px] font-bold text-indigo-500">{{ s.loads }}</span>
              </span>
            </div>
            <p v-else class="text-[8.5px] italic mt-0.5" :class="subTone">No shipper names on roadside sheets.</p>
          </div>
        </div>

        <!-- honesty footer -->
        <div class="mt-2 pt-1.5 border-t flex items-center gap-x-2 gap-y-0.5 flex-wrap min-w-0 text-[8.5px]" :class="dark ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'">
          <span class="inline-flex items-center gap-1"><ShieldCheck class="w-3 h-3 text-emerald-500" /> Facts from public FMCSA datasets on this snapshot.</span>
          <span>Dataset as of <span class="font-mono">{{ generatedAt || 'date unavailable' }}</span>.</span>
          <span v-if="benchmarkVintage">National averages are the {{ benchmarkVintage }} constant.</span>
          <a :href="verifyHref" target="_blank" rel="noopener noreferrer" class="text-emerald-600 hover:underline font-semibold">Verify this record ↗</a>
          <span>· OhMyCarrier · AGPL-3.0</span>
        </div>
      </template>
    </div>
  </div>
</template>
