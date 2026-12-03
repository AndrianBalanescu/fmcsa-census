<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import type { CarrierSearchResult, InspectionRecord } from '~/composables/useDuckDB'
import { getCarrierInspectionHistory } from '~/composables/useDuckDB'
import { fetchCarrierFleetDNA, type CarrierFleetDNA, type RoadsideTractorRecord } from '~/composables/useCarrierFleet'
import type { DatasetMeta } from '~/composables/useDatasetSync'
import { useQcMobile, createBenchmarkDiff, type QcCompareResult } from '~/composables/useQcMobile'
import {
  formatInsurance,
  formatTimestamp,
  formatDate,
  formatRate,
  formatCityState,
  highlightMatch
} from '~/composables/useCarrierPresentation'
import {
  operationLabel,
  safetyRatingLabel,
  authorityLabel,
  flagLabel
} from '~/composables/useFieldLabels'
import CarrierField from '~/components/CarrierField.vue'
import CarrierSection from '~/components/CarrierSection.vue'
import CarrierOperatingStatus from '~/components/CarrierOperatingStatus.vue'
import EntityChip from '~/components/EntityChip.vue'
import QcKeyGuide from '~/components/QcKeyGuide.vue'
import QcLiveDiffModal from '~/components/QcLiveDiffModal.vue'
import {
  Building2, ExternalLink, MapPin, Phone, Mail, User, Truck,
  ShieldCheck, RefreshCw, AlertCircle, Scale, ChevronDown, ChevronUp, AlertTriangle
} from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  carrier: CarrierSearchResult
  datasetMeta?: DatasetMeta | null
  highlightQuery?: string
  hasKey?: boolean
  qcKeyInput?: string
  qcRemember?: boolean
  qcSaveError?: string | null
  qcCompareError?: string | null
  qcCompareLoading?: number | null
  qcCompare?: { dot: number; result: QcCompareResult } | null
  copiedJson?: number | null
}>(), {
  datasetMeta: null,
  highlightQuery: '',
  hasKey: false,
  qcKeyInput: '',
  qcRemember: false,
  qcSaveError: null,
  qcCompareError: null,
  qcCompareLoading: null,
  qcCompare: null,
  copiedJson: null
})

const emit = defineEmits<{
  (e: 'open-changes'): void
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'copy-json'): void
  (e: 'copy-share'): void
  (e: 'save-qc-key'): void
  (e: 'forget-qc-key'): void
  (e: 'run-qc-compare'): void
  (e: 'select-state', state: string): void
  (e: 'update:qcKeyInput', val: string): void
  (e: 'update:qcRemember', val: boolean): void
}>()

const { getVerification } = useQcMobile()

const showDiffModal = ref(false)
const showSqlReceipt = ref(false)
const benchmarkResult = ref<QcCompareResult | null>(null)

const activeCompareResult = computed(() => {
  if (props.qcCompare?.dot === props.carrier.dot) {
    return props.qcCompare.result
  }
  return benchmarkResult.value
})

function openBenchmarkDiff() {
  benchmarkResult.value = createBenchmarkDiff(props.carrier)
  showDiffModal.value = true
}

const verifiedStatus = computed(() => getVerification(props.carrier.dot))

const sourceVintageLabel = computed(() => {
  if (!props.datasetMeta?.generated_at) return null
  const formatted = formatTimestamp(props.datasetMeta.generated_at)
  if (props.datasetMeta.dataset_version) {
    return `${formatted} (v${props.datasetMeta.dataset_version})`
  }
  return formatted
})

function oosInspectionText(oosCount: number, inspCount: number, rate: number): string {
  if (!inspCount || inspCount <= 0) {
    return `${oosCount || 0} OOS · 0 insp`
  }
  return `${oosCount || 0} / ${inspCount} (${formatRate(rate)})`
}

// Live Roadside Inspection Timeline (DuckDB WASM range query on inspections_history.parquet)
const showInspectionTimeline = ref(false)
const inspectionHistory = ref<InspectionRecord[]>([])
const loadingInspections = ref(false)
const inspectionsLoaded = ref(false)

// Fleet DNA: Tractor makes, models & VINs (rbkj-cgst)
const fleetDNA = ref<CarrierFleetDNA | null>(null)
const loadingFleetDNA = ref(false)
const fleetDNALoaded = ref(false)

async function loadFleetDNA() {
  if (fleetDNALoaded.value || loadingFleetDNA.value) return
  loadingFleetDNA.value = true
  try {
    fleetDNA.value = await fetchCarrierFleetDNA(props.carrier.dot)
    fleetDNALoaded.value = true
  } catch (err) {
    console.warn('Could not load fleet DNA:', err)
  } finally {
    loadingFleetDNA.value = false
  }
}

// Auto-reveal Tractor Fleet DNA immediately when carrier details card is opened
onMounted(() => {
  if (props.carrier.dot) {
    void loadFleetDNA()
  }
})

async function toggleInspectionTimeline() {
  showInspectionTimeline.value = !showInspectionTimeline.value
  if (showInspectionTimeline.value && !inspectionsLoaded.value && !loadingInspections.value) {
    loadingInspections.value = true
    try {
      inspectionHistory.value = await getCarrierInspectionHistory(props.carrier.dot, 50)
      inspectionsLoaded.value = true
    } catch (e) {
      console.warn('Could not load inspection timeline:', e)
    } finally {
      loadingInspections.value = false
    }
  }
}

function formatInspDate(d: number): string {
  const s = String(d)
  if (s.length !== 8) return s
  return `${s.substring(0, 4)}-${s.substring(4, 6)}-${s.substring(6, 8)}`
}

const MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
}

// rbkj-cgst reports dates as DD-MON-YY (e.g. "31-OCT-24"); the docket keys on
// YYYYMMDD. Unparseable values return '' so they can never match a docket row.
function federalDateToYmd(raw: string): string {
  const m = /^(\d{2})-([A-Z]{3})-(\d{2})$/.exec(raw.trim().toUpperCase())
  const month = m ? MONTHS[m[2]!] : undefined
  if (!m || !month) return ''
  return `20${m[3]}${month}${m[1]}`
}

function getLevelLabel(lvl: number): string {
  switch (lvl) {
    case 1: return 'L1 Full Standard'
    case 2: return 'L2 Walk-Around'
    case 3: return 'L3 Driver-Only'
    case 4: return 'L4 Special Study'
    case 5: return 'L5 Vehicle-Only'
    case 6: return 'L6 Hazmat/Rad'
    default: return `L${lvl}`
  }
}

// The docket query carries no VIN, so tractor identity is joined from the live
// rbkj-cgst records (Fleet DNA) on inspection date + state. Multiple units on the
// same day and state are all listed; no unit is guessed.
const tractorIndex = computed(() => {
  const index = new Map<string, RoadsideTractorRecord[]>()
  for (const r of fleetDNA.value?.records ?? []) {
    const key = `${federalDateToYmd(r.inspDate)}|${r.reportState}`
    const bucket = index.get(key)
    if (bucket) bucket.push(r)
    else index.set(key, [r])
  }
  return index
})

function tractorsFor(insp: InspectionRecord): RoadsideTractorRecord[] {
  return tractorIndex.value.get(`${insp.date}|${insp.st}`) ?? []
}

// Unit filter: keep only docket rows whose matched tractor matches the query.
// Matches on VIN, plate, or the state report number. Plates and report numbers
// are normalized (upper-case, spaces stripped). A plate is one inspection's
// reading, not a fixed identity, so it is matched as typed and never used to infer a VIN.
const unitQuery = ref('')

function normalizePlate(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase()
}

function toggleVinFilter(vin: string) {
  unitQuery.value = unitQuery.value === vin ? '' : vin
}

function unitMatches(t: RoadsideTractorRecord, query: string): boolean {
  const q = query.trim()
  if (!q) return true
  const upper = q.toUpperCase()
  if (t.vin.toUpperCase() === upper) return true
  if (normalizePlate(t.license) === normalizePlate(q)) return true
  return Boolean(t.reportNumber) && normalizePlate(t.reportNumber) === normalizePlate(q)
}

const visibleInspections = computed(() => {
  const q = unitQuery.value.trim()
  if (!q) return inspectionHistory.value
  return inspectionHistory.value.filter(insp =>
    tractorsFor(insp).some(t => unitMatches(t, q))
  )
})

function tractorLabel(r: RoadsideTractorRecord): string {
  return [r.year, r.make, r.model].filter(Boolean).join(' ')
}

type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'muted'
interface SafetyStat {
  label: string
  value: string
  tone: StatTone
}

const STAT_TONE_CLASS: Record<StatTone, string> = {
  default: 'text-slate-700',
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-rose-700',
  muted: 'text-slate-400'
}

const safetyStats = computed<SafetyStat[]>(() => {
  const c = props.carrier
  const rating = c.safety_rating
  return [
    { label: 'Safety rating', value: safetyRatingLabel(rating), tone: rating === 'S' ? 'success' : rating === 'U' ? 'danger' : rating === 'C' ? 'warning' : 'muted' },
    { label: 'Rating date', value: formatDate(c.safety_rating_date), tone: 'default' },
    { label: 'Compliance review', value: c.review_date ? `${formatDate(c.review_date)}${c.review_type ? ' (' + c.review_type + ')' : ''}` : 'None on file', tone: 'default' },
    { label: 'Last inspection', value: formatDate(c.last_insp_date), tone: 'default' },
    { label: 'Inspections 24M', value: String(c.insp_total ?? 0), tone: 'default' },
    { label: 'Violations', value: String(c.viol_total ?? 0), tone: 'default' },
    { label: 'Hazmat carrier', value: flagLabel(c.hazmat_indicator), tone: 'default' },
    { label: 'General freight', value: flagLabel(c.general_freight), tone: 'default' },
    { label: 'Driver OOS', value: oosInspectionText(c.driver_oos, c.driver_insp, c.driver_oos_rate), tone: 'default' },
    { label: 'Vehicle OOS', value: oosInspectionText(c.vehicle_oos, c.vehicle_insp, c.vehicle_oos_rate), tone: 'default' },
    { label: 'Hazmat OOS', value: oosInspectionText(c.hazmat_oos, c.hazmat_insp, c.hazmat_oos_rate), tone: 'default' }
  ]
})
</script>

<template>
  <div class="carrier-details-dossier text-xs space-y-2.5">
    <!-- TOP COMPACT ADJACENT 3-COLUMN / 2-COLUMN GRID -->
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 items-start">
      <!-- COLUMN 1: Identity & Legal Registration + Physical Location -->
      <div class="space-y-2.5">
        <!-- Identity & Legal Registration -->
        <CarrierSection
          title="Identity & Registration"
          :icon="Building2"
          :badge="carrier.status === 'A' ? 'Active' : carrier.status === 'I' ? 'Inactive' : carrier.status === 'P' ? 'Pending' : 'Not on file'"
          :badge-variant="carrier.status === 'A' ? 'emerald' : carrier.status === 'I' ? 'amber' : 'default'"
          :columns="2"
          dense
        >
          <template #actions>
            <a
              :href="`https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${carrier.dot}`"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-[10.5px] text-emerald-700 hover:text-emerald-800 font-semibold hover:underline"
              title="Open official FMCSA SAFER Company Snapshot in new tab"
            >
              <span>SAFER Snapshot</span>
              <ExternalLink class="w-3 h-3" />
            </a>
          </template>

          <CarrierField
            label="USDOT Number"
            :value="carrier.dot"
            mono
            bold
            copyable
            tooltip="Federal Motor Carrier Safety Administration USDOT Identification Number"
          >
            <div class="flex items-center gap-1">
              <EntityChip kind="dot" :value="carrier.dot" compact />
            </div>
          </CarrierField>

          <CarrierField
            label="MC / Docket"
            :value="carrier.mc || null"
            empty-label="None filed"
            mono
            bold
            copyable
            tooltip="Operating Authority Docket Number (FMCSA 6eyk-hxee)"
          >
            <EntityChip v-if="carrier.mc" kind="mc" :value="carrier.mc" :dot="carrier.dot" compact />
            <span v-else class="text-slate-400 italic">None filed</span>
          </CarrierField>

          <CarrierField
            label="Legal Business Name"
            :value="carrier.name"
            bold
            copyable
            :highlight-query="highlightQuery"
            class="col-span-full"
          />

          <CarrierField
            label="DBA / Trade Name"
            :value="carrier.dba"
            empty-label="None filed"
            :highlight-query="highlightQuery"
            class="col-span-full"
          />

          <CarrierField
            label="Business Structure"
            :value="carrier.business_org_desc"
            empty-label="Not on filing"
          />

          <CarrierField
            label="Operation Classification"
            :value="operationLabel(carrier.op_type)"
            tooltip="CARRIER_OPERATION code in az4n-8mr2: Interstate, Intrastate Hazmat, or Non-Hazmat"
          />

          <CarrierField
            label="Carrier / shipper flags"
            :value="carrier.carship"
            empty-label="Not on filing"
            mono
            tooltip="Raw classification flags from the census; not a permission decision."
          />

          <CarrierField
            label="Census Add Date"
            :value="formatDate(carrier.add_date)"
            mono
            tooltip="Date record was first created in FMCSA census"
          />

          <CarrierField
            label="QCMobile allowedToOperate"
            tooltip="Live, identity-matched value returned by official FMCSA QCMobile. Not the Census registration or SAFER operation-specific authority field."
          >
            <CarrierOperatingStatus
              :status="verifiedStatus?.allowedToOperate"
              :fetched-at="verifiedStatus?.fetchedAt"
              size="xs"
            />
          </CarrierField>
        </CarrierSection>

        <!-- Physical Location & Contact -->
        <CarrierSection
          title="Location & Contact"
          :icon="MapPin"
          :columns="1"
          dense
        >
          <CarrierField
            label="Principal Physical Address"
            :value="[carrier.street, carrier.city, carrier.st, carrier.zip, carrier.country].filter(Boolean).join(', ') || null"
            empty-label="Not on filing"
            copyable
          >
            <div class="text-slate-800 leading-snug">
              <div>{{ carrier.street || '—' }}</div>
              <div class="font-medium text-slate-600 flex items-center gap-1.5 flex-wrap mt-0.5">
                <span>{{ formatCityState(carrier.city, carrier.st, carrier.zip, carrier.country) }}</span>
                <EntityChip
                  v-if="carrier.st"
                  kind="state"
                  :value="carrier.st"
                  compact
                  @select-state="emit('select-state', $event)"
                />
              </div>
            </div>
          </CarrierField>

          <div v-if="carrier.insight_address_key && carrier.address_carrier_count && carrier.address_carrier_count > 1" class="pt-0.5">
            <button
              type="button"
              class="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded cursor-pointer hover:bg-slate-200 transition"
              @click="emit('open-group', { type: 'address', key: carrier.insight_address_key })"
            >
              <span>Shared address with {{ carrier.address_carrier_count }} active carriers ↗</span>
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-100">
            <CarrierField
              label="Telephone on File"
              :value="carrier.phone"
              empty-label="Not on filing"
              mono
              :copyable="Boolean(carrier.phone)"
            >
              <div v-if="carrier.phone" class="flex items-center justify-between gap-1 flex-wrap">
                <EntityChip kind="phone" :value="carrier.phone" compact />
                <button
                  v-if="carrier.insight_phone_key && carrier.phone_carrier_count && carrier.phone_carrier_count > 1"
                  type="button"
                  class="text-[9.5px] text-slate-600 bg-slate-100 border border-slate-200 px-1 py-0.2 rounded hover:bg-slate-200 cursor-pointer font-sans"
                  @click="emit('open-group', { type: 'phone', key: carrier.insight_phone_key })"
                >
                  {{ carrier.phone_carrier_count }} shared
                </button>
              </div>
              <span v-else class="text-slate-400 italic">Not on filing</span>
            </CarrierField>

            <CarrierField
              label="Email Endpoint"
              :value="carrier.email"
              empty-label="Not on filing"
              :copyable="Boolean(carrier.email)"
            >
              <div v-if="carrier.email" class="flex items-center justify-between gap-1 flex-wrap">
                <EntityChip kind="email" :value="carrier.email" compact />
                <button
                  v-if="carrier.insight_email_key && carrier.email_carrier_count && carrier.email_carrier_count > 1"
                  type="button"
                  class="text-[9.5px] text-slate-600 bg-slate-100 border border-slate-200 px-1 py-0.2 rounded hover:bg-slate-200 cursor-pointer font-sans"
                  @click="emit('open-group', { type: 'email', key: carrier.insight_email_key })"
                >
                  {{ carrier.email_carrier_count }} shared
                </button>
              </div>
              <span v-else class="text-slate-400 italic">Not on filing</span>
            </CarrierField>
          </div>

          <CarrierField
            label="Company Officers"
            empty-label="None listed on filing"
            class="pt-1 border-t border-slate-100"
          >
            <div class="text-slate-700 text-xs space-y-0.5">
              <div v-if="carrier.officer_1" class="font-medium text-slate-800">{{ carrier.officer_1 }}</div>
              <div v-if="carrier.officer_2" class="text-slate-600">{{ carrier.officer_2 }}</div>
              <div v-if="!carrier.officer_1 && !carrier.officer_2" class="text-slate-400 italic">None listed on filing</div>
            </div>
          </CarrierField>
        </CarrierSection>
      </div>

      <!-- COLUMN 2: Operating Authority & Orders + Insurance Filings -->
      <div class="space-y-2.5">
        <!-- Operating Authority & Orders -->
        <CarrierSection
          title="Authority & Orders"
          :icon="ShieldCheck"
          :columns="2"
          dense
        >
          <CarrierField
            label="Common Authority"
            :value="authorityLabel(carrier.common_auth)"
            :variant="carrier.common_auth === 'A' ? 'accent' : carrier.common_auth === 'I' ? 'warning' : 'muted'"
            tooltip="Motor Carrier of Property Common Authority (6eyk-hxee)"
          />

          <CarrierField
            label="Contract Authority"
            :value="authorityLabel(carrier.contract_auth)"
            :variant="carrier.contract_auth === 'A' ? 'accent' : carrier.contract_auth === 'I' ? 'warning' : 'muted'"
            tooltip="Contract Carrier Authority filing status"
          />

          <CarrierField
            label="Broker Authority"
            :value="authorityLabel(carrier.broker_auth)"
            :variant="carrier.broker_auth === 'A' ? 'accent' : carrier.broker_auth === 'I' ? 'warning' : 'muted'"
            tooltip="Property Freight Broker Authority filing status"
          />

          <CarrierField
            label="Revocation Orders"
            :value="carrier.auth_revocations > 0 ? `${carrier.auth_revocations} order${carrier.auth_revocations > 1 ? 's' : ''} in history` : '0 historical orders'"
            mono
            tooltip="Historical authority revocation orders recorded in FMCSA wb4f-neki"
          />

          <CarrierField
            label="Out-of-Service Order"
            :value="carrier.oos_date ? `⛔ OOS ${carrier.oos_date}` : 'None on filing'"
            :variant="carrier.oos_date ? 'danger' : 'muted'"
            :subtext="carrier.oos_reason ? `Reason: ${carrier.oos_reason}` : undefined"
            tooltip="Official Federal Out of Service Orders (p2mt-9ige)"
            class="col-span-full"
          />

          <template v-if="carrier.oos_rescinded_date" #footer>
            <div class="text-[10px] text-emerald-700 bg-emerald-50/80 p-1 rounded border border-emerald-200">
              ✓ Out of Service order was rescinded on {{ carrier.oos_rescinded_date }}.
            </div>
          </template>
        </CarrierSection>

        <!-- Insurance Filings & Requirements -->
        <CarrierSection
          title="Insurance Filings"
          :icon="Scale"
          :columns="2"
          dense
        >
          <CarrierField
            label="BIPD on File"
            :value="formatInsurance(carrier.bipd_on_file)"
            bold
            mono
            :variant="carrier.bipd_on_file ? 'accent' : 'muted'"
            tooltip="Bodily Injury & Property Damage liability insurance amount on file with FMCSA"
          />

          <CarrierField
            label="BIPD Required"
            :value="flagLabel(carrier.bipd_required)"
            mono
            tooltip="Statutory requirement flag for BIPD liability insurance filing (Yes / No / Not on filing)"
          />

          <CarrierField
            label="BIPD Min. Amount"
            :value="formatInsurance(carrier.bipd_required_amount)"
            mono
            tooltip="Statutory minimum liability insurance required amount for this operation type"
          />

          <CarrierField
            label="Cargo Insurance"
            :value="flagLabel(carrier.cargo_on_file)"
            mono
            tooltip="Form BMC-34 cargo insurance on file flag (Yes / No / Not on filing)"
          />

          <CarrierField
            label="Cargo Required"
            :value="flagLabel(carrier.cargo_required)"
            mono
            tooltip="Statutory requirement flag for cargo insurance filing"
          />

          <CarrierField
            label="Bond / Trust"
            :value="flagLabel(carrier.bond_on_file)"
            mono
            tooltip="Form BMC-84 bond or BMC-85 trust fund filing flag (Yes / No / Not on filing)"
          />

          <CarrierField
            label="Bond Required"
            :value="flagLabel(carrier.bond_required)"
            mono
            tooltip="Statutory freight broker financial security requirement flag"
          />

          <template #footer>
            <div class="text-[10px] text-slate-400">
              Filing amounts reflect federal registry postings, not proof of policy payment.
            </div>
          </template>
        </CarrierSection>
      </div>

      <!-- COLUMN 3: Fleet & Drivers + Official QCMobile API Check -->
      <div class="space-y-2.5">
        <!-- Fleet & Drivers -->
        <CarrierSection
          title="Fleet & drivers"
          :icon="Truck"
          :badge="`${carrier.power_units ?? '—'} PU`"
          :columns="2"
          dense
        >
          <CarrierField
            label="Power Units"
            :value="carrier.power_units !== null && carrier.power_units !== undefined ? carrier.power_units : null"
            empty-label="Not on filing"
            mono
            bold
            tooltip="Total powered motor vehicle units operated"
          />

          <CarrierField
            label="Straight Trucks"
            :value="carrier.truck_units !== null && carrier.truck_units !== undefined ? carrier.truck_units : null"
            empty-label="Not on filing"
            mono
            tooltip="Straight single-frame commercial trucks"
          />

          <CarrierField
            label="Bus Units"
            :value="carrier.bus_units !== null && carrier.bus_units !== undefined ? carrier.bus_units : null"
            empty-label="Not on filing"
            mono
          />

          <CarrierField
            label="Total Drivers"
            :value="carrier.drivers !== null && carrier.drivers !== undefined ? carrier.drivers : null"
            empty-label="Not on filing"
            mono
            bold
            tooltip="Reported commercial and local drivers"
          />

          <CarrierField
            label="Total CDL Drivers"
            :value="carrier.total_cdl !== null && carrier.total_cdl !== undefined ? carrier.total_cdl : null"
            empty-label="Not on filing"
            mono
            bold
            tooltip="Licensed Commercial Driver License holders"
          />

          <CarrierField
            label="Intrastate Drivers"
            :value="carrier.intrastate_drivers !== null && carrier.intrastate_drivers !== undefined ? carrier.intrastate_drivers : null"
            empty-label="Not on filing"
            mono
          />

          <CarrierField
            label="MCS-150 Date"
            :value="formatDate(carrier.mcs150_date, 'Not on filing')"
            mono
            tooltip="Last biennial update filed with FMCSA"
          />

          <CarrierField
            label="Biennial Status"
            :value="carrier.mcs150_outdated === 'Y' ? 'Filing >24M old' : carrier.mcs150_date ? 'Current (≤24M)' : 'Not on filing'"
            :variant="carrier.mcs150_outdated === 'Y' ? 'warning' : carrier.mcs150_date ? 'success' : 'muted'"
            tooltip="Federal regulation requires biennial MCS-150 filing updates"
          />

          <template #footer>
            <div class="pt-2 border-t border-slate-100 space-y-2">
              <div v-if="carrier.mcs150_outdated === 'Y'" class="flex items-center gap-1 text-amber-800 bg-amber-50/80 p-1 rounded border border-amber-200 text-[10px]">
                <AlertTriangle class="w-3 h-3 text-amber-600 shrink-0" />
                <span>MCS-150 filed >24 months ago: contact & fleet may be stale.</span>
              </div>

              <!-- Fleet Equipment DNA (rbkj-cgst) -->
              <div>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2 py-0.5 rounded cursor-pointer transition"
                  @click="loadFleetDNA"
                >
                  <Truck class="w-3 h-3 text-slate-500" />
                  <span>{{ fleetDNALoaded ? 'Historical tractor observations (rbkj-cgst)' : 'Reveal historical tractor observations (rbkj-cgst)' }}</span>
                  <span v-if="loadingFleetDNA" class="text-[9px] text-emerald-600 animate-pulse font-mono">Loading…</span>
                </button>

                <!-- Loaded Fleet DNA Breakdown -->
                <div v-if="fleetDNA" class="mt-2 p-2 bg-slate-50 rounded-lg border border-slate-200 space-y-2 text-[11px]">
                  <div class="flex items-center justify-between text-[10.5px]">
                    <span class="font-bold text-slate-800">
                      {{ fleetDNA.distinctVins }} distinct VIN{{ fleetDNA.distinctVins !== 1 ? 's' : '' }} · {{ fleetDNA.totalUnitsInspected }} roadside sighting{{ fleetDNA.totalUnitsInspected !== 1 ? 's' : '' }}
                    </span>
                    <span class="text-slate-500 font-mono text-[10px]">MCMIS rbkj-cgst</span>
                  </div>

                  <p class="text-[10px] text-slate-500">USDOT {{ fleetDNA.dot }} · historical inspection records from the current and previous two calendar years, up to 5,000 observations. Not current fleet size, ownership, or verified tractors. Earlier results could include other carriers because date-filter OR clauses were not grouped with the USDOT filter; corrected here.</p>

                  <!-- Stacked Bar for Makes -->
                  <div v-if="fleetDNA.makes.length" class="space-y-1">
                    <div class="flex h-3.5 rounded overflow-hidden shadow-2xs">
                      <div
                        v-for="m in fleetDNA.makes"
                        :key="m.make"
                        :style="{ width: `${m.percent}%`, backgroundColor: m.color }"
                        :title="`${m.make}: ${m.percent}% (${m.count} sighting${m.count > 1 ? 's' : ''}; same VIN counted at each stop)`"
                      ></div>
                    </div>
                    <div class="flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] text-slate-700 font-medium">
                      <span v-for="m in fleetDNA.makes.slice(0, 4)" :key="`leg-${m.make}`" class="inline-flex items-center gap-1">
                        <i class="w-2 h-2 rounded-full" :style="{ backgroundColor: m.color }"></i>
                        <span>{{ m.make }} <strong>{{ m.percent }}%</strong> ({{ m.count }} sightings)</span>
                      </span>
                    </div>
                  </div>

                  <!-- Top Flagship Models -->
                  <div v-if="fleetDNA.models.length" class="pt-1 border-t border-slate-200/80">
                    <div class="flex items-center justify-between text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1">
                      <span>Top Tractor Powertrains</span>
                      <span class="normal-case font-normal text-[9.5px] text-slate-400">Share of sightings, not of the fleet</span>
                    </div>
                    <div class="grid grid-cols-1 gap-1 text-[10.5px]">
                      <div
                        v-for="mod in fleetDNA.models.slice(0, 3)"
                        :key="`${mod.make}-${mod.model}`"
                        class="flex items-center justify-between bg-white px-2 py-0.5 rounded border border-slate-200/70"
                      >
                        <span class="font-medium text-slate-800 truncate">{{ mod.make }} {{ mod.model }}</span>
                        <span class="font-mono text-slate-600 text-[10px] shrink-0 ml-1"><strong>{{ mod.count }}</strong> sightings ({{ mod.percent }}%)</span>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Empty state when no tractors found in rbkj-cgst -->
                <div v-else-if="fleetDNALoaded && !fleetDNA" class="mt-2 p-2 bg-slate-50/80 rounded border border-slate-200 text-slate-500 text-[11px]">
                  No Class-8 tractors recorded at roadside inspections for this carrier in the 24-month federal SMS window (rbkj-cgst).
                </div>
              </div>
            </div>
          </template>
        </CarrierSection>

        <!-- Official Live API Check (QCMobile) -->
        <CarrierSection
          title="Live QCMobile Check"
          :icon="ShieldCheck"
          :columns="1"
          dense
        >
          <div class="leading-snug">
            <template v-if="!hasKey">
              <div class="text-slate-600 mb-1.5 text-[11px]">
                Verify “Allowed to operate” live from official FMCSA infrastructure (requires free web key).
              </div>
              <QcKeyGuide />
              <input
                :value="qcKeyInput"
                @input="emit('update:qcKeyInput', ($event.target as HTMLInputElement).value)"
                type="password"
                placeholder="Paste QCMobile web key..."
                class="qc-key-input w-full my-1 p-1 text-[11px] border border-slate-300 rounded focus:ring-1 focus:ring-emerald-500 font-mono"
                autocomplete="off"
                @keyup.enter="emit('save-qc-key')"
              />
              <div class="flex items-center justify-between flex-wrap gap-1.5 mt-1">
                <label class="flex items-center gap-1 text-[10.5px] text-slate-600 cursor-pointer select-none">
                  <input
                    :checked="qcRemember"
                    @change="emit('update:qcRemember', ($event.target as HTMLInputElement).checked)"
                    type="checkbox"
                    class="rounded text-emerald-600"
                  />
                  <span>Save in browser</span>
                </label>

                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-semibold cursor-pointer transition"
                    @click="emit('save-qc-key')"
                  >
                    Save key
                  </button>
                  <button
                    type="button"
                    class="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-semibold transition flex items-center gap-1 cursor-pointer border border-slate-300"
                    @click="openBenchmarkDiff"
                  >
                    <ShieldCheck class="w-3 h-3 text-emerald-600" />
                    <span>Demo Diff</span>
                  </button>
                </div>
              </div>
              <div v-if="qcSaveError" class="text-rose-700 text-[10.5px] mt-1">{{ qcSaveError }}</div>
            </template>

            <template v-else>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  class="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-semibold cursor-pointer transition shadow-2xs"
                  :disabled="qcCompareLoading === carrier.dot"
                  @click="emit('run-qc-compare')"
                >
                  {{ qcCompareLoading === carrier.dot ? 'Comparing…' : 'Compare with official API' }}
                </button>
                <button
                  type="button"
                  class="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[10.5px] text-slate-600 transition cursor-pointer"
                  @click="emit('forget-qc-key')"
                >
                  Forget
                </button>
                <button
                  type="button"
                  class="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-semibold transition flex items-center gap-1 cursor-pointer border border-slate-300 ml-auto"
                  @click="openBenchmarkDiff"
                >
                  <ShieldCheck class="w-3 h-3 text-emerald-600" />
                  <span>Benchmark</span>
                </button>
              </div>

              <div v-if="qcCompareError" class="text-rose-700 text-[10.5px] mt-1.5">{{ qcCompareError }}</div>

              <!-- Comparison preview summary -->
              <template v-if="qcCompare && qcCompare.dot === carrier.dot">
                <div class="mt-2 p-1.5 bg-slate-50 rounded border border-slate-200 space-y-1">
                  <div class="flex items-center justify-between">
                    <span class="text-[10.5px] font-bold text-slate-800">
                      {{ qcCompare.result.matchCount }}/{{ qcCompare.result.comparedCount }} fields match
                    </span>
                    <button
                      type="button"
                      class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[9.5px] font-bold transition flex items-center gap-1 cursor-pointer"
                      @click="showDiffModal = true"
                    >
                      <span>42-Field Diff</span>
                      <ExternalLink class="w-2.5 h-2.5" />
                    </button>
                  </div>
                  <div class="qc-diff-list text-[9.5px]">
                    <div v-for="d in qcCompare.result.diffs.slice(0, 3)" :key="d.field" class="qc-diff-row">
                      <span class="qc-diff-mark">{{ d.status === 'match' ? '✓' : d.status === 'differs' ? '✗' : '－' }}</span>
                      <span class="qc-diff-field">{{ d.field }}</span>
                      <span class="qc-diff-val">{{ d.ours }}</span>
                      <span class="qc-diff-val qc-diff-official">{{ d.official }}</span>
                    </div>
                  </div>
                </div>
              </template>
            </template>
          </div>
        </CarrierSection>
      </div>
    </div>

    <!-- FULL-WIDTH SECTION: Safety Evaluations & 24-Month Inspections Matrix -->
    <CarrierSection
      title="Safety & Inspections (24M)"
      :icon="RefreshCw"
      :badge="`${carrier.insp_total ?? 0} Inspections`"
      :columns="1"
      dense
    >
      <!-- Compact stat strip: light labels, tight values, no per-field tooltips in the grid -->
      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-4 gap-y-2.5">
        <div
          v-for="stat in safetyStats"
          :key="stat.label"
          class="min-w-0"
        >
          <div class="text-[9.5px] leading-none text-slate-400 truncate">{{ stat.label }}</div>
          <div class="mt-1 text-[12px] font-mono font-medium tabular-nums leading-tight truncate" :class="STAT_TONE_CLASS[stat.tone]" :title="stat.value">{{ stat.value }}</div>
        </div>
      </div>

      <!-- Interactive Inspection History Timeline Toggle & Table -->
      <template #footer>
        <div class="pt-2 border-t border-slate-100">
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition cursor-pointer"
              @click="toggleInspectionTimeline"
            >
              <RefreshCw :size="12" :class="{ 'animate-spin': loadingInspections }" />
              <span>{{ showInspectionTimeline ? 'Hide Roadside Docket' : 'View Recorded Inspection Events (36M)' }}</span>
              <span class="text-[10px] text-slate-500 font-mono">({{ carrier.insp_total ?? 0 }})</span>
            </button>
            <span v-if="inspectionsLoaded" class="text-[10.5px] text-slate-500 inline-flex items-center gap-2">
              <template v-if="unitQuery.trim()">
                Showing {{ visibleInspections.length }} of {{ inspectionHistory.length }} events for
                <span class="font-mono text-slate-700">{{ unitQuery.trim() }}</span>
                <button type="button" class="text-emerald-700 hover:underline cursor-pointer" @click="unitQuery = ''">Clear</button>
              </template>
              <template v-else>
                Queried {{ inspectionHistory.length }} recorded event{{ inspectionHistory.length !== 1 ? 's' : '' }} from federal MCMIS
              </template>
            </span>
          </div>

          <!-- Inspection Timeline Drawer -->
          <div v-if="showInspectionTimeline" class="mt-2.5">
            <div class="flex items-center gap-2 mb-2">
              <input
                v-model="unitQuery"
                type="search"
                placeholder="VIN, plate, or report number"
                class="w-full max-w-md px-2 py-1 text-[11px] font-mono border border-slate-300 rounded focus:ring-1 focus:ring-emerald-500"
                aria-label="Filter inspections by tractor VIN, plate, or report number"
              />
            </div>
            <div v-if="loadingInspections" class="p-3 text-center text-slate-500 text-xs">
              Loading official inspection events via DuckDB...
            </div>
            <div v-else-if="!inspectionHistory.length" class="p-3 text-center text-slate-400 italic text-xs bg-slate-50 rounded">
              No recorded roadside inspection records on file for USDOT #{{ carrier.dot }}.
            </div>
            <div v-else class="border border-slate-200 rounded-lg overflow-x-auto bg-white">
              <table class="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr class="bg-slate-50 text-slate-600 border-b border-slate-200 font-medium">
                    <th class="p-1.5 pl-2.5">Date</th>
                    <th class="p-1.5">State</th>
                    <th class="p-1.5">Tractor (rbkj-cgst)</th>
                    <th class="p-1.5">Location / Facility</th>
                    <th class="p-1.5">Level</th>
                    <th class="p-1.5">Duration</th>
                    <th class="p-1.5">Gross Weight</th>
                    <th class="p-1.5 text-right pr-2.5">Outcome</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-for="(insp, idx) in visibleInspections" :key="idx" class="hover:bg-slate-50/70">
                    <td class="p-1.5 pl-2.5 font-mono font-medium text-slate-800 whitespace-nowrap">
                      {{ formatInspDate(insp.date) }}
                    </td>
                    <td class="p-1.5">
                      <span class="px-1.5 py-0.5 rounded bg-slate-100 font-mono font-bold text-[10px] text-slate-700">
                        {{ insp.st }}
                      </span>
                    </td>
                    <td class="p-1.5 whitespace-nowrap text-[10.5px]">
                      <template v-if="tractorsFor(insp).length">
                        <button
                          type="button"
                          class="inline-flex items-baseline gap-1 rounded px-1 -mx-1 hover:bg-slate-100 cursor-pointer"
                          :title="`Filter docket to VIN ${tractorsFor(insp)[0].vin}`"
                          @click="toggleVinFilter(tractorsFor(insp)[0].vin)"
                        >
                          <span class="text-slate-700">{{ tractorLabel(tractorsFor(insp)[0]) }}</span>
                          <span class="font-mono text-[10px] text-slate-400">{{ tractorsFor(insp)[0].vin }}</span>
                          <span v-if="tractorsFor(insp)[0].license" class="font-mono text-[10px] text-slate-500">{{ tractorsFor(insp)[0].licenseState }} {{ tractorsFor(insp)[0].license }}</span>
                        </button>
                        <span v-if="tractorsFor(insp).length > 1" class="text-slate-400 ml-1">+{{ tractorsFor(insp).length - 1 }}</span>
                      </template>
                      <span v-else class="text-slate-300">—</span>
                    </td>
                    <td class="p-1.5 text-slate-700 max-w-[200px] truncate" :title="insp.loc || 'Roadside Patrol'">
                      <span class="font-medium">{{ insp.loc || 'Roadside Patrol' }}</span>
                      <small class="text-slate-400 ml-1">({{ insp.fac === 'F' ? 'Scale' : 'Road' }})</small>
                    </td>
                    <td class="p-1.5 text-slate-600 whitespace-nowrap">
                      {{ getLevelLabel(insp.lvl) }}
                    </td>
                    <td class="p-1.5 text-slate-600 whitespace-nowrap font-mono">
                      {{ insp.dur_min ? `${insp.dur_min} min` : '—' }}
                    </td>
                    <td class="p-1.5 text-slate-600 whitespace-nowrap font-mono">
                      {{ insp.gcvw ? `${insp.gcvw.toLocaleString()} lbs` : '—' }}
                    </td>
                    <td class="p-1.5 text-right pr-2.5 whitespace-nowrap">
                      <span
                        v-if="insp.oos > 0"
                        class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold text-[10px]"
                        :title="`${insp.v_oos} vehicle OOS, ${insp.d_oos} driver OOS`"
                      >
                        ⛔ {{ insp.oos }} OOS
                      </span>
                      <span
                        v-else-if="insp.viol > 0"
                        class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-medium text-[10px]"
                      >
                        ⚠️ {{ insp.viol }} viol
                      </span>
                      <span
                        v-else
                        class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold text-[10px]"
                      >
                        ✓ Clean Pass
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </template>
    </CarrierSection>

    <!-- FULL-WIDTH SECTION: Crash Involvements (24M) — Neutral counts, non-additive severity note -->
    <CarrierSection
      title="Crashes (24M)"
      :icon="AlertCircle"
      :badge="`${carrier.crash_total ?? 0} Reported`"
      :columns="4"
      dense
    >
      <CarrierField
        label="Total Reported"
        :value="carrier.crash_total !== null && carrier.crash_total !== undefined ? carrier.crash_total : null"
        empty-label="0"
        mono
        bold
        tooltip="Total state-reported crash involvements on public highways (aayw-vxb3)"
      />

      <CarrierField
        label="Fatal Involvements"
        :value="carrier.crash_fatal !== null && carrier.crash_fatal !== undefined ? carrier.crash_fatal : null"
        empty-label="0"
        mono
        tooltip="Crashes involving at least one fatality"
      />

      <CarrierField
        label="Injury Involvements"
        :value="carrier.crash_injury !== null && carrier.crash_injury !== undefined ? carrier.crash_injury : null"
        empty-label="0"
        mono
        tooltip="Crashes involving non-fatal personal injury"
      />

      <CarrierField
        label="Tow-away Involvements"
        :value="carrier.crash_tow !== null && carrier.crash_tow !== undefined ? carrier.crash_tow : null"
        empty-label="0"
        mono
        tooltip="Crashes requiring vehicle to be towed from the scene"
      />

      <template #footer>
        <div class="flex items-center justify-between text-[10px] text-slate-400 flex-wrap gap-1">
          <span>Reported involvements on public highways without fault determination. Severity categories are non-mutually exclusive.</span>
          <span v-if="carrier.last_crash_date">Last: {{ formatDate(carrier.last_crash_date) }}</span>
        </div>
      </template>
    </CarrierSection>

    <!-- FULL-WIDTH SECTION: Sources & Snapshot -->
    <CarrierSection
      title="Sources & snapshot"
      :icon="Scale"
      badge="az4n-8mr2 · fx4q-ay7w · aayw-vxb3"
      :columns="1"
      dense
    >
      <div class="space-y-2">
        <!-- Socrata Dataset Provenance Grid -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
          <div class="bg-slate-50 p-2 rounded border border-slate-200">
            <div class="text-[10px] text-slate-500 font-semibold uppercase">Census &amp; Authority</div>
            <div class="font-mono font-bold text-slate-800 mt-0.5 flex items-center justify-between">
              <span>az4n-8mr2</span>
              <a
                :href="`https://data.transportation.gov/resource/az4n-8mr2.json?dot_number=${carrier.dot}`"
                target="_blank"
                rel="noopener noreferrer"
                class="text-emerald-600 hover:underline text-[10px]"
              >Raw JSON ↗</a>
            </div>
            <div class="text-[10px] text-slate-500 mt-0.5">FMCSA Motor Carrier Census</div>
          </div>

          <div class="bg-slate-50 p-2 rounded border border-slate-200">
            <div class="text-[10px] text-slate-500 font-semibold uppercase">Safety &amp; Inspections</div>
            <div class="font-mono font-bold text-slate-800 mt-0.5 flex items-center justify-between">
              <span>fx4q-ay7w</span>
              <a
                :href="`https://data.transportation.gov/resource/fx4q-ay7w.json?dot_number=${carrier.dot}&$limit=5`"
                target="_blank"
                rel="noopener noreferrer"
                class="text-emerald-600 hover:underline text-[10px]"
              >Raw JSON ↗</a>
            </div>
            <div class="text-[10px] text-slate-500 mt-0.5">24-Month Inspection Events</div>
          </div>

          <div class="bg-slate-50 p-2 rounded border border-slate-200">
            <div class="text-[10px] text-slate-500 font-semibold uppercase">Crash Records</div>
            <div class="font-mono font-bold text-slate-800 mt-0.5 flex items-center justify-between">
              <span>aayw-vxb3</span>
              <a
                :href="`https://data.transportation.gov/resource/aayw-vxb3.json?dot_number=${carrier.dot}&$limit=5`"
                target="_blank"
                rel="noopener noreferrer"
                class="text-emerald-600 hover:underline text-[10px]"
              >Raw JSON ↗</a>
            </div>
            <div class="text-[10px] text-slate-500 mt-0.5">Crash Involvements</div>
          </div>
        </div>

        <!-- Toggleable DuckDB SQL Query Receipt -->
        <div class="pt-1 border-t border-slate-100 flex items-center justify-between text-[10px]">
          <button
            type="button"
            class="text-emerald-700 hover:text-emerald-800 font-medium flex items-center gap-1 cursor-pointer"
            @click="showSqlReceipt = !showSqlReceipt"
          >
            <span>{{ showSqlReceipt ? 'Hide example SQL' : 'Example carrier lookup SQL' }}</span>
            <ChevronDown v-if="!showSqlReceipt" class="w-3 h-3" />
            <ChevronUp v-else class="w-3 h-3" />
          </button>

          <div class="flex items-center gap-2 text-slate-400 font-mono">
            <span v-if="sourceVintageLabel">Vintage: {{ sourceVintageLabel }}</span>
            <span>Derived locally via DuckDB-WASM</span>
          </div>
        </div>

        <div
          v-if="showSqlReceipt"
          class="mt-1.5 p-2 bg-slate-900 rounded-lg text-slate-200 font-mono text-[10px] overflow-x-auto space-y-1"
        >
          <div class="text-slate-400">// Illustrative in-browser SQL query against Parquet artifacts:</div>
          <div class="text-slate-500">// (actual search queries execute dynamic column projections and filters)</div>
          <div class="text-emerald-400 whitespace-pre">
SELECT c.*, s.*
FROM read_parquet('carriers_details.parquet') c
LEFT JOIN read_parquet('safety.parquet') s ON c.dot = s.dot_number
WHERE c.dot = {{ carrier.dot }};
          </div>
          <div class="text-slate-500 pt-1 border-t border-slate-800">
            // Artifact provenance manifests and published release signatures: registry/manifests/
          </div>
        </div>
      </div>
    </CarrierSection>

    <!-- Milestone B2 Modal -->
    <QcLiveDiffModal
      v-if="showDiffModal"
      :carrier="carrier"
      :compare-result="activeCompareResult"
      :loading="qcCompareLoading === carrier.dot"
      :error="qcCompareError"
      @close="showDiffModal = false"
      @refresh="emit('run-qc-compare')"
    />
  </div>
</template>

<style scoped>
.qc-diff-row {
  display: grid;
  grid-template-columns: 14px 80px 1fr 1fr;
  gap: 4px;
  align-items: center;
  padding: 1px 0;
}
.qc-diff-mark {
  font-weight: bold;
}
.qc-diff-field {
  color: #64748b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qc-diff-val {
  font-family: monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qc-diff-official {
  color: #047857;
  font-weight: 600;
}
</style>
