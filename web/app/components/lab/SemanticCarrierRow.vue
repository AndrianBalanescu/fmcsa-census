<script setup lang="ts">
/**
 * lab/SemanticCarrierRow.vue — a single dense, semantic carrier row.
 *
 * Honesty invariants (AGENTS.md §2):
 * - Every value is the raw federal field. Null → 'NOT ON FILE' (absence is never
 *   a zero, never a negative verdict).
 * - Inspection/OOS fractions are only rendered when the real denominator
 *   (24-month inspections) is on file. No invented percentages, no scores.
 * - fleet.models are roadside VIN-derived observations over a rolling window —
 *   labeled as such, not current owned fleet. Model labels come from a partial
 *   VDS mapping ('Chassis' / 'Series XXXX' = unmapped), shown as-is.
 * - No dead buttons: every control is a real local details toggle or a real
 *   external federal link.
 */
import { ref, computed, onMounted, watch } from 'vue'
import { googleImagesSearchUrl } from '~/utils/googleLinks'
import InspectionPulse from '~/components/InspectionPulse.vue'
import EntityChip from '~/components/EntityChip.vue'
import CarrierDashboard from '~/components/CarrierDashboard.vue'
import CarrierOosBadge from '~/components/CarrierOosBadge.vue'
import { getCarrierShippers, getCarrierChanges, type CarrierShipperRecord, type CarrierChange } from '~/composables/useDuckDB'
import {
  Building2, MapPin, Phone, Mail, User, Truck, Users,
  AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Copy, Check, ExternalLink,
  FileJson, Siren, PackageCheck, CircleHelp, Clock
} from 'lucide-vue-next'
import type { CarrierSearchResult, InspectionRecord } from '~/composables/useDuckDB'
import type { CarrierFleetDNA } from '~/composables/useCarrierFleet'
import {
  formatInsurance, formatDate, formatRate, formatCount,
  formatPhoneDisplay, formatCityState
} from '~/composables/useCarrierPresentation'
import {
  operationLabel, safetyRatingLabel, authorityLabel, flagLabel
} from '~/composables/useFieldLabels'

const props = withDefaults(defineProps<{
  inspections?: InspectionRecord[]
  inspectionsLoading?: boolean
  inspectionsError?: string | null
  carrier: CarrierSearchResult
  fleet: CarrierFleetDNA | null
  fleetLoading: boolean
  fleetError: string | null
  vintage: string | null
  /** True once the root has finished one fetch for this USDOT (even if it returned no records). */
  fleetLoaded?: boolean
  /** Page search text. An inspection id or report number marks that row in the docket. */
  focusQuery?: string
}>(), {
  inspections: () => [],
  inspectionsLoading: false,
  inspectionsError: null,
  fleetLoaded: false,
  focusQuery: ''
})

const emit = defineEmits<{
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-shipper', name: string): void
  (e: 'load-fleet'): void
}>()

/* ------------------------------------------------------------------ */
/* Local detail controls (all real, all local state)                    */
/* ------------------------------------------------------------------ */
const filingDiffs = ref<CarrierChange[]>([])

function diffRow(changeType: string): CarrierChange | null {
  return filingDiffs.value.find(row => row.change_type === changeType) ?? null
}

function gitClass(row: CarrierChange | null): string {
  if (!row || row.category !== 'fleet') return ''
  const step = filingStep(row)
  if (step.startsWith('+')) return 'up'
  if (step.startsWith('-')) return 'down'
  return ''
}

function gitText(row: CarrierChange | null): string {
  if (!row) return ''
  if (row.category === 'fleet') return filingStep(row)
  return `${filingWas(row.old_value)}→${filingWas(row.new_value)}`
}

function gitTip(row: CarrierChange | null): string {
  if (!row) return ''
  return `${row.title}: ${filingWas(row.old_value)} → ${filingWas(row.new_value)}. Observed ${filingObserved(row.first_observed_at)}. One census snapshot step, retained 30 days.`
}

function filingStep(row: CarrierChange): string {
  if (row.category !== 'fleet') return '—'
  const oldN = Number(row.old_value)
  const newN = Number(row.new_value)
  if (!Number.isFinite(oldN) || !Number.isFinite(newN)) return '—'
  const delta = newN - oldN
  if (delta === 0) return '0'
  return delta > 0 ? `+${delta}` : String(delta)
}

function filingDate(raw: string): string | null {
  const text = raw.trim()
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  const iso = compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : (/^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '')
  if (!iso) return null
  const d = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function filingWas(raw: string | null): string {
  if (raw === null || raw.trim() === '') return '—'
  return filingDate(raw) || raw
}

function filingObserved(value: string | null): string {
  if (!value) return '—'
  return filingDate(value) || value.slice(0, 10)
}

async function loadFilingDiffs(dot: number) {
  try {
    const rows = await getCarrierChanges({ dot, windowDays: null, limit: 12 })
    if (props.carrier.dot !== dot) return
    filingDiffs.value = rows
  } catch {
    if (props.carrier.dot === dot) filingDiffs.value = []
  }
}

const companyExpanded = ref(false)
const rawJsonOpen = ref(false)
const modelsExpanded = ref(false)

function inspectionDate(value: number): string {
  const text = String(value)
  return /^\d{8}$/.test(text) ? `${text.slice(0,4)}-${text.slice(4,6)}-${text.slice(6,8)}` : text
}
const shippers = ref<CarrierShipperRecord[]>([])
const shippersLoading = ref(true)
const shippersError = ref<string | null>(null)
const allShippers = ref(false)
onMounted(async () => {
  void loadFilingDiffs(props.carrier.dot)
  try { shippers.value = await getCarrierShippers(props.carrier.dot, 20) }
  catch (error) { shippersError.value = error instanceof Error ? error.message : String(error) }
  finally { shippersLoading.value = false }
})
watch(() => props.carrier.dot, (dot) => { void loadFilingDiffs(dot) })
const fullAddress = computed(() => [props.carrier.street, props.carrier.city, props.carrier.st, props.carrier.zip, props.carrier.country].map(v => v || '').join('|'))
const rawJson = computed(() => JSON.stringify(props.carrier, null, 2))

/* ------------------------------------------------------------------ */
/* Semantic derivations — exact source values only                      */
/* ------------------------------------------------------------------ */

interface OosFraction {
  oos: number
  insp: number
  rate: number
}

/** Fraction only when the denominator (24M inspections) is on file. */
function oosFraction(oos: number, insp: number, rate: number): OosFraction {
  return { oos: Number(oos ?? 0), insp: Number(insp ?? 0), rate: Number(rate ?? 0) }
}
const vehicleOosF = computed(() => oosFraction(props.carrier.vehicle_oos, props.carrier.vehicle_insp, props.carrier.vehicle_oos_rate))
const driverOosF = computed(() => oosFraction(props.carrier.driver_oos, props.carrier.driver_insp, props.carrier.driver_oos_rate))

/** Provenance line for a field: which federal dataset carries it. */
const PROVENANCE: Record<string, string> = {
  census: 'FMCSA census az4n-8mr2 (Motor Carrier Census)',
  auth: 'FMCSA authority 6eyk-hxee (Operating Authority)',
  insp: 'FMCSA safety fx4q-ay7w (24-month inspection window)',
  crash: 'FMCSA crashes aayw-vxb3',
  oos: 'FMCSA Out of Service Orders p2mt-9ige',
  fleet: 'MCMIS roadside inspections rbkj-cgst (current + previous two calendar years)',
  contact: 'FMCSA census contact fields (az4n-8mr2)'
}

/** Status letter → plain label. Absence stays absence. */
function statusLabel(raw: string | null | undefined): { text: string; tone: 'neutral' | 'active' | 'inactive' | 'pending' } {
  const code = raw == null ? null : String(raw).trim().toUpperCase()
  if (code === 'A') return { text: 'Active', tone: 'active' }
  if (code === 'I') return { text: 'Inactive', tone: 'inactive' }
  if (code === 'P') return { text: 'Pending', tone: 'pending' }
  if (code) return { text: `Code ${code}`, tone: 'neutral' }
  return { text: 'NOT ON FILE', tone: 'neutral' }
}
const status = computed(() => statusLabel(props.carrier.status))

const authorityActive = (raw: string | null | undefined) => String(raw ?? '').trim().toUpperCase() === 'A'
const isCarrierRole = computed(() => authorityActive(props.carrier.common_auth) || authorityActive(props.carrier.contract_auth))
const isBrokerRole = computed(() => authorityActive(props.carrier.broker_auth))
const bipdLabel = computed(() => {
  const raw = props.carrier.bipd_on_file
  if (raw === null || raw === undefined || String(raw).trim() === '') return ''
  const label = formatInsurance(raw)
  return label === 'Not on filing' ? '' : label
})
function sharedCount(count: number | null | undefined, key: string | null | undefined) {
  return (count ?? 0) > 1 && !!key
}

function sharedCarrierLabel(count: number | null | undefined): string | null {
  if (count == null) return null
  if (count <= 1) return 'Only this filing'
  return `${count} filings`
}

const crashCategories = computed(() => {
  const c = props.carrier
  const cats: { key: string; label: string; count: number }[] = [
    { key: 'fatal', label: 'Fatal', count: c.crash_fatal },
    { key: 'injury', label: 'Injury', count: c.crash_injury },
    { key: 'tow', label: 'Tow-away', count: c.crash_tow }
  ]
  return cats
})

const hasCrashData = computed(() =>
  crashCategories.value.some(x => x.count !== null && x.count !== undefined))

const totalModelsCount = computed(() => props.fleet?.models?.length ?? 0)

const visibleModels = computed(() => {
  if (!props.fleet) return []
  return modelsExpanded.value ? props.fleet.models : props.fleet.models.slice(0, 2)
})

/** Inline paired count bar: inspections vs OOS, only meaningful with denominator. */
function barPct(part: number, total: number): number | null {
  if (!total || total <= 0) return null
  return Math.min(100, (part / total) * 100)
}
const vehicleOosPct = computed(() => barPct(vehicleOosF.value.oos, vehicleOosF.value.insp))
const driverOosPct = computed(() => barPct(driverOosF.value.oos, driverOosF.value.insp))

/**
 * Truck/bus counts only shown when PU is on file (real denominator). When PU
 * is null, truck/bus are shown flat without implying they sum to anything.
 */
const puOnFile = computed(() => props.carrier.power_units !== null && props.carrier.power_units !== undefined)

const oosOrderOnFile = computed(() => Boolean(props.carrier.oos_date))
const oosLoadFailed = computed(() => props.carrier.oos_col_present === false)

/** Company identity/contact/authority/insurance expandable details block. */
const detailRows = computed(() => {
  const c = props.carrier
  return [
    { group: 'Registration', rows: [
      { label: 'MC / Docket', value: c.mc != null ? String(c.mc) : null, prov: PROVENANCE.auth, mono: true },
      { label: 'DBA / Trade name', value: c.dba, prov: PROVENANCE.census },
      { label: 'Business structure', value: c.business_org_desc, prov: PROVENANCE.census },
      { label: 'Operation class', value: operationLabel(c.op_type), prov: PROVENANCE.census },
      { label: 'Carrier/shipper flags', value: c.carship, prov: PROVENANCE.census, mono: true },
      { label: 'Census add date', value: formatDate(c.add_date), prov: PROVENANCE.census, mono: true },
      { label: 'MCS-150 filed', value: formatDate(c.mcs150_date), sub: c.mcs150_outdated === 'Y' ? 'Filing >24 months old' : undefined, prov: PROVENANCE.census, mono: true },
      { label: 'Status code', value: c.status, prov: PROVENANCE.census, mono: true }
    ]},
    { group: 'Contact & location', rows: [
      { label: 'Street address', value: c.street, prov: PROVENANCE.contact },
      { label: 'City / state / zip', value: formatCityState(c.city, c.st, c.zip, c.country), prov: PROVENANCE.contact },
      { label: 'Telephone', value: props.carrier.phone ? formatPhoneDisplay(c.phone) : null, prov: PROVENANCE.contact, mono: true },
      { label: 'Email', value: c.email, prov: PROVENANCE.contact, mono: true },
      { label: 'Address shared with carriers', value: sharedCarrierLabel(c.address_carrier_count), prov: 'Build-time count of census filings on the same normalized address. The address itself is the street row above.' },
      { label: 'Phone shared with carriers', value: sharedCarrierLabel(c.phone_carrier_count), prov: 'Build-time count of census filings on the same phone. The number itself is the telephone row above.' },
      { label: 'Email shared with carriers', value: sharedCarrierLabel(c.email_carrier_count), prov: 'Build-time count of census filings on the same email. The address itself is the email row above.' },
      { label: 'Officer 1', value: c.officer_1, prov: PROVENANCE.contact },
      { label: 'Officer 2', value: c.officer_2, prov: PROVENANCE.contact }
    ]},
    { group: 'Authority & orders', rows: [
      { label: 'Common authority', value: authorityLabel(c.common_auth), prov: PROVENANCE.auth },
      { label: 'Contract authority', value: authorityLabel(c.contract_auth), prov: PROVENANCE.auth },
      { label: 'Broker authority', value: authorityLabel(c.broker_auth), prov: PROVENANCE.auth },
      { label: 'Revocation orders (history)', value: formatCount(c.auth_revocations), prov: 'FMCSA wb4f-neki', mono: true },
      { label: 'OOS order date', value: c.oos_date, sub: c.oos_reason ? c.oos_reason : undefined, prov: PROVENANCE.oos, mono: true },
      { label: 'OOS rescinded', value: c.oos_rescinded_date, prov: PROVENANCE.oos, mono: true }
    ]},
    { group: 'Insurance filings', rows: [
      { label: 'BIPD on file', value: formatInsurance(c.bipd_on_file), prov: PROVENANCE.auth },
      { label: 'BIPD required', value: flagLabel(c.bipd_required), prov: PROVENANCE.auth },
      { label: 'BIPD min amount', value: formatInsurance(c.bipd_required_amount), prov: PROVENANCE.auth, mono: true },
      { label: 'Cargo insurance', value: flagLabel(c.cargo_on_file), prov: PROVENANCE.auth },
      { label: 'Cargo required', value: flagLabel(c.cargo_required), prov: PROVENANCE.auth },
      { label: 'Bond / trust', value: flagLabel(c.bond_on_file), prov: PROVENANCE.auth },
      { label: 'Bond required', value: flagLabel(c.bond_required), prov: PROVENANCE.auth }
    ]},
    { group: 'Safety record', rows: [
      { label: 'Safety rating', value: safetyRatingLabel(c.safety_rating), prov: PROVENANCE.insp },
      { label: 'Rating date', value: formatDate(c.safety_rating_date), prov: PROVENANCE.insp, mono: true },
      { label: 'Compliance review', value: c.review_date ? `${formatDate(c.review_date)}${c.review_type ? ` (${c.review_type})` : ''}` : null, prov: PROVENANCE.insp },
      { label: 'Hazmat carrier', value: flagLabel(c.hazmat_indicator), prov: PROVENANCE.census },
      { label: 'General freight', value: flagLabel(c.general_freight), prov: PROVENANCE.census }
    ]}
  ]
})

/* ------------------------------------------------------------------ */
/* External federal links (always real)                                 */
/* ------------------------------------------------------------------ */
const SAFER_URL = computed(() =>
  `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${props.carrier.dot}`)
const CENSUS_JSON_URL = computed(() =>
  `https://data.transportation.gov/resource/az4n-8mr2.json?dot_number=${props.carrier.dot}`)
</script>

<template>
  <article class="scr-row" role="group" :aria-label="`Carrier row ${carrier.name || carrier.dot}`">
    <div class="scr-header">
      <div class="scr-ids">
        <EntityChip class="scr-company-anchor scr-cmp-main-dot" kind="dot" :value="carrier.dot" :dot="carrier.dot" />
        <EntityChip v-if="carrier.mc != null" kind="mc" :value="carrier.mc" :dot="carrier.dot" />
      </div>
      <div class="scr-status-stack">
        <span class="scr-status" :class="`scr-status--${status.tone}`">{{ status.text }}</span>
        <div v-if="isCarrierRole || isBrokerRole || bipdLabel" class="scr-role-chips">
          <span
            v-if="isCarrierRole"
            class="scr-role scr-role--carrier"
            title="Common or contract authority is Active on the authority filing. This is not an operating verdict."
          >Carrier</span>
          <span
            v-if="isBrokerRole"
            class="scr-role scr-role--broker"
            title="Broker authority is Active on the authority filing."
          >Broker</span>
          <span
            v-if="bipdLabel"
            class="scr-role scr-role--bipd"
            title="BIPD amount on the authority filing. Not a coverage opinion."
          >{{ bipdLabel }}</span>
        </div>
      </div>
      <div class="scr-company-heading">
        <h2 class="scr-name">{{ carrier.name }}</h2>
        <CarrierOosBadge :date="carrier.oos_date" :reason="carrier.oos_reason" :vintage="vintage" :oos-load-failed="oosLoadFailed" />
      </div>
      <slot name="watch" />
      <div class="scr-header-side">
        <span v-if="vintage" class="scr-vintage" :title="`Artifact vintage: ${vintage}`">{{ vintage }}</span>
        <a :href="SAFER_URL" target="_blank" rel="noopener noreferrer" class="scr-link" title="Open official FMCSA SAFER carrier snapshot">
          SAFER <ExternalLink class="w-2.5 h-2.5" />
        </a>
        <a :href="CENSUS_JSON_URL" target="_blank" rel="noopener noreferrer" class="scr-link" title="Raw census JSON for this USDOT">
          census <ExternalLink class="w-2.5 h-2.5" />
        </a>
        <slot name="tools" />

      </div>
    </div>

    <!-- ============ SEMANTIC BODY: company column + horizontal inspection regions ============ -->
    <div class="scr-body">
      <!-- ------------------------------------------------ -->
      <!-- REGION 1 — COMPANY (identity / authority / insurance) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--company" aria-label="Company region: identity, contact, authority, insurance">
        <div v-if="carrier.street || carrier.city" class="scr-address-line">
          <EntityChip kind="address" :navigate="false" :value="fullAddress" tooltip="Physical address on the census filing" />
          <button
            v-if="sharedCount(carrier.address_carrier_count, carrier.insight_address_key)"
            type="button"
            class="scr-share"
            :aria-label="`${carrier.address_carrier_count} carriers at this address`"
            :title="`${carrier.address_carrier_count} carriers list this address. A shared address is not affiliation.`"
            @click.stop="emit('open-group', { type: 'address', key: carrier.insight_address_key! })"
          >{{ carrier.address_carrier_count }}</button>
        </div>

        <!-- Contact line — identity and contact live in the company region -->
        <div class="scr-contact-line">
         
          <template v-if="carrier.phone">
            <EntityChip kind="phone" :navigate="false" :value="carrier.phone" tooltip="Phone on the census filing" />
            <button
              v-if="sharedCount(carrier.phone_carrier_count, carrier.insight_phone_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.phone_carrier_count} carriers at this phone`"
              :title="`${carrier.phone_carrier_count} carriers list this phone. A shared phone is not affiliation.`"
              @click.stop="emit('open-group', { type: 'phone', key: carrier.insight_phone_key! })"
            >{{ carrier.phone_carrier_count }}</button>
          </template>
          <span
            v-else
            class="scr-contact-item scr-absent"
            :title="`${PROVENANCE.contact} — telephone is not on this filing`"
          ><Phone class="w-3 h-3" /><span>NOT ON FILE</span></span>
          <template v-if="carrier.email">
            <EntityChip kind="email" :navigate="false" :value="carrier.email" tooltip="Email on the census filing" />
            <button
              v-if="sharedCount(carrier.email_carrier_count, carrier.insight_email_key)"
              type="button"
              class="scr-share"
              :aria-label="`${carrier.email_carrier_count} carriers at this email`"
              :title="`${carrier.email_carrier_count} carriers list this email. A shared email is not affiliation.`"
              @click.stop="emit('open-group', { type: 'email', key: carrier.insight_email_key! })"
            >{{ carrier.email_carrier_count }}</button>
          </template>
          <span
            v-else
            class="scr-contact-item scr-absent"
            :title="`${PROVENANCE.contact} — email is not on this filing`"
          ><Mail class="w-3 h-3" /><span>NOT ON FILE</span></span>
          <span v-if="carrier.officer_1" class="scr-officer" :title="`${PROVENANCE.contact} — company officers on filing`">
            <User class="w-3.5 h-3.5" />
            <span class="scr-officer-name">{{ carrier.officer_1 }}</span>
            <span v-if="carrier.officer_2" class="scr-officer2">{{ carrier.officer_2 }}</span>
          </span>
          <span
            v-else
            class="scr-officer scr-absent"
            :title="`${PROVENANCE.contact} — no company officers listed on this filing`"
          ><User class="w-3.5 h-3.5" /><span>OFFICERS NOT ON FILE</span></span>
          <table v-if="filingDiffs.length" class="scr-diffs" aria-label="Filing changes in the retained window">
            <caption>Filing changes · last 30 days on file</caption>
            <tbody>
              <tr v-for="row in filingDiffs" :key="row.change_id" :title="`${row.description} Observed ${filingObserved(row.first_observed_at)}.`">
                <th>{{ row.title.replace(/ changed$/, '') }}</th>
                <td class="was">{{ filingWas(row.old_value) }}</td>
                <td class="now">{{ filingWas(row.new_value) }}</td>
                <td class="step" :class="{ up: filingStep(row).startsWith('+'), down: filingStep(row).startsWith('-') }">{{ filingStep(row) }}</td>
                <td class="when">{{ filingObserved(row.first_observed_at) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="scr-region-title scr-region-title--company">
          <Building2 class="w-3.5 h-3.5" />
          <span>Filing & authority</span>
        </div>

        <!-- Compact summary: authority + insurance + safety in one glance -->
        <dl class="scr-summary-grid">
          <dt :title="PROVENANCE.auth">Common</dt>
          <dd :class="carrier.common_auth === 'A' ? 'scr-val--accent' : ''">{{ authorityLabel(carrier.common_auth) }}<span v-if="diffRow('common_auth_changed')" class="scr-git" :title="gitTip(diffRow('common_auth_changed'))">{{ gitText(diffRow('common_auth_changed')) }}</span></dd>

          <dt :title="PROVENANCE.auth">Contract</dt>
          <dd :class="carrier.contract_auth === 'A' ? 'scr-val--accent' : ''">{{ authorityLabel(carrier.contract_auth) }}<span v-if="diffRow('contract_auth_changed')" class="scr-git" :title="gitTip(diffRow('contract_auth_changed'))">{{ gitText(diffRow('contract_auth_changed')) }}</span></dd>

          <dt :title="PROVENANCE.auth">Broker</dt>
          <dd :class="carrier.broker_auth === 'A' ? 'scr-val--warn' : ''">{{ authorityLabel(carrier.broker_auth) }}<span v-if="diffRow('broker_auth_changed')" class="scr-git" :title="gitTip(diffRow('broker_auth_changed'))">{{ gitText(diffRow('broker_auth_changed')) }}</span></dd>

          <dt :title="PROVENANCE.insp">Safety rating</dt>
          <dd>{{ safetyRatingLabel(carrier.safety_rating) }}<span v-if="diffRow('safety_rating_changed')" class="scr-git" :title="gitTip(diffRow('safety_rating_changed'))">{{ gitText(diffRow('safety_rating_changed')) }}</span></dd>

          <dt :title="PROVENANCE.auth">BIPD on file</dt>
          <dd class="scr-mono">{{ formatInsurance(carrier.bipd_on_file) }}<span v-if="diffRow('bipd_on_file_changed')" class="scr-git" :title="gitTip(diffRow('bipd_on_file_changed'))">{{ gitText(diffRow('bipd_on_file_changed')) }}</span></dd>

          <dt :title="PROVENANCE.auth">Cargo filing</dt>
          <dd>{{ flagLabel(carrier.cargo_on_file) }}<span v-if="diffRow('cargo_file_changed')" class="scr-git" :title="gitTip(diffRow('cargo_file_changed'))">{{ gitText(diffRow('cargo_file_changed')) }}</span></dd>

          <dt :title="PROVENANCE.auth">Bond / trust</dt>
          <dd>{{ flagLabel(carrier.bond_on_file) }}<span v-if="diffRow('bond_on_file_changed')" class="scr-git" :title="gitTip(diffRow('bond_on_file_changed'))">{{ gitText(diffRow('bond_on_file_changed')) }}</span></dd>

          <dt :title="PROVENANCE.oos">OOS order</dt>
          <dd :class="oosOrderOnFile ? 'scr-val--danger' : 'scr-absent'">
            <template v-if="oosOrderOnFile">{{ carrier.oos_date }}</template>
            <template v-else>None on filing</template>
          </dd>
        </dl>

        <!-- Expand: full company fields -->
        <button
          type="button"
          class="scr-toggle"
          :aria-expanded="companyExpanded"
          @click="companyExpanded = !companyExpanded"
        >
          <component :is="companyExpanded ? ChevronUp : ChevronDown" class="w-3 h-3" />
          <span>{{ companyExpanded ? 'Collapse full company detail' : 'Expand full company detail' }}</span>
        </button>

        <div v-if="companyExpanded" class="scr-detail">
          <div v-for="grp in detailRows" :key="grp.group" class="scr-detail-group">
            <h4 class="scr-detail-group-title">{{ grp.group }}</h4>
            <div
              v-for="row in grp.rows"
              :key="row.label"
              class="scr-detail-row"
              :title="row.prov"
              tabindex="0"
            >
              <span class="scr-detail-label">{{ row.label }}</span>
              <span class="scr-detail-value" :class="[row.mono ? 'scr-mono' : '']">
                <template v-if="row.value != null && row.value !== ''">{{ row.value }}</template>
                <template v-else><span class="scr-absent">NOT ON FILE</span></template>
                <span v-if="row.sub" class="scr-detail-sub">{{ row.sub }}</span>
              </span>
            </div>
          </div>
          <p class="scr-detail-note">Every value is the raw federal field at its snapshot vintage. Shared-contact counts are build-time observations, not verdicts.</p>
        </div>
      </section>

      <!-- ------------------------------------------------ -->
      <!-- REGION 2 — TRUCKS (filed PU + vehicle inspections/OOS + historical makes/models) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--trucks" aria-label="Trucks region: filed fleet, vehicle inspections, historical equipment observations">
        <div class="scr-region-title">
          <Truck class="w-3.5 h-3.5 scr-icon-cyan" />
          <span>Trucks</span>
          
        </div>

        <!-- Big filed power units, breakdown under it -->
        <div class="scr-big" :title="`${PROVENANCE.census} — power_units: filed MCS-150 count`">
          <span class="scr-big-num" :class="puOnFile ? '' : 'scr-absent'">
            <template v-if="puOnFile">{{ formatCount(carrier.power_units) }}</template>
            <template v-else>NOT ON FILE</template>
          </span>
          <span v-if="diffRow('power_units_changed')" class="scr-git" :class="gitClass(diffRow('power_units_changed'))" :title="gitTip(diffRow('power_units_changed'))">{{ gitText(diffRow('power_units_changed')) }}</span>
          <span class="scr-big-label">filed units</span>
          <div class="scr-subcounts">
          <span class="scr-subcount" :title="`${PROVENANCE.census} — truck_units on filing`">
            Truck units <b class="scr-mono">{{ carrier.truck_units ?? 'NOT ON FILE' }}</b>
            <span v-if="diffRow('truck_units_changed')" class="scr-git" :class="gitClass(diffRow('truck_units_changed'))" :title="gitTip(diffRow('truck_units_changed'))">{{ gitText(diffRow('truck_units_changed')) }}</span>
          </span>
          <span class="scr-subcount" :title="`${PROVENANCE.census} — bus_units on filing`">
            Bus units <b class="scr-mono">{{ carrier.bus_units ?? 'NOT ON FILE' }}</b>
          </span>
        </div>
        </div>



        <!-- Vehicle inspections / OOS — directly under the fleet counts -->
        <div class="scr-insp">
          <div class="scr-insp-head">
            <span>Vehicle inspections · 24M</span>
            <b class="scr-mono">{{ formatCount(carrier.vehicle_insp) }}</b>
          </div>
          <div
            v-if="vehicleOosPct !== null"
            class="scr-frac"
            :title="`${vehicleOosF.oos} vehicle OOS results across ${vehicleOosF.insp} 24M inspections (${PROVENANCE.insp}). Federal recorded rate ${formatRate(carrier.vehicle_oos_rate)}.`"
          >
          <span class="scr-oos-count">OOS {{ vehicleOosF.oos }}</span>
            <div class="scr-frac-bar">
              <div class="scr-frac-fill" :style="{ width: vehicleOosPct + '%' }" />
            </div>
            <span class="scr-frac-text">
        
              <span class="scr-oos-rate">{{ formatRate(carrier.vehicle_oos_rate) }}</span>
            </span>
          </div>
          <div v-else class="scr-frac scr-frac--nodata">
            <span>Vehicle OOS {{ formatCount(carrier.vehicle_oos) }} — no inspection denominator on file</span>
          </div>
        </div>

        <!-- Historical equipment observations (live fleet load) -->
        <div class="scr-fleet">
          <button
            v-if="!fleet && !fleetLoading && !fleetLoaded"
            type="button"
            class="scr-fleet-btn"
            :title="`${PROVENANCE.fleet} — fetch historical roadside unit records for USDOT ${carrier.dot}`"
            @click="emit('load-fleet')"
          >
            <RefreshCw class="w-3 h-3" />
            <span>Load historical equipment ({{ PROVENANCE.fleet.split(' ')[0] }})</span>
          </button>
          <span v-else-if="fleetLoading" class="scr-fleet-loading">
            <RefreshCw class="w-3 h-3 scr-spin" />
            <span>Loading…</span>
          </span>

          <div v-if="fleetError" class="scr-fleet-error">
            <AlertTriangle class="w-3 h-3" />
            <span>{{ fleetError }}</span>
          </div>

          <template v-if="fleet">
            <div class="scr-fleet-meta" :title="`${PROVENANCE.fleet} — one row per vehicle written down at a roadside stop. The same VIN counts again at every stop. This is not the 24-month inspection total and not the MCS-150 power-unit count.`">
              <b class="scr-mono">{{ fleet.totalUnitsInspected }}</b> roadside sightings ·
              <b class="scr-mono">{{ fleet.distinctVins }}</b> distinct VINs
            </div>

            <div v-if="fleet.makes.length" class="scr-makes">
              <div class="scr-makes-bar">
                <div
                  v-for="m in fleet.makes"
                  :key="m.make"
                  class="scr-makes-seg"
                  :style="{ width: m.percent + '%', backgroundColor: m.color }"
                  :title="`${m.make}: ${m.count} sightings of ${fleet.totalUnitsInspected} (${m.percent}%). Same VIN counted at each stop.`"
                />
              </div>
              <div class="scr-makes-legend">
                <span
                  v-for="m in fleet.makes.slice(0, 4)"
                  :key="'lg-' + m.make"
                  class="scr-makes-item"
                  :title="`${m.make}: ${m.count} roadside sightings`"
                >
                  <i :style="{ backgroundColor: m.color }" />
                  {{ m.make }} <b>{{ m.count }}</b>
                </span>
              </div>
            </div>

            <!-- Models: VIN-derived labels, first 3 with expand-all -->
            <div v-if="fleet.models.length" class="scr-models">
              <div class="scr-models-head">
                <span class="scr-models-title" :title="`VIN-derived model labels (partial mapping) — ${PROVENANCE.fleet}. Unmapped VINs render as Chassis / Series. These are inspection observations, not the currently owned fleet.`">
                  <CircleHelp class="w-3 h-3" />
                  Models on those sightings
                </span>
                <button
                  v-if="totalModelsCount > 2"
                  type="button"
                  class="scr-toggle-inline"
                  :aria-expanded="modelsExpanded"
                  @click="modelsExpanded = !modelsExpanded"
                >
                  {{ modelsExpanded ? 'Top 2' : `+${totalModelsCount - 2} models` }}
                  <component :is="modelsExpanded ? ChevronUp : ChevronDown" class="w-2.5 h-2.5" />
                </button>
              </div>
              <div class="scr-models-list">
                <a
                  v-for="m in visibleModels"
                  :key="m.make + '--' + m.model"
                  :href="googleImagesSearchUrl(m.make, m.model) || undefined"
                  target="_blank"
                  rel="noopener noreferrer"
                  :aria-label="`Search Google Images for ${m.make} ${m.model}`"
                  class="scr-model-tag"
                  :title="`${m.make} ${m.model}: ${m.count} sighting${m.count === 1 ? '' : 's'} in the ${fleet.totalUnitsInspected}-row window (${m.percent}%). Same VIN counted at each stop. Not the currently owned fleet.`"
                >
                  {{ m.make }} {{ m.model }} <b>{{ m.count }}</b> ↗
                </a>
              </div>
            </div>

            <p class="scr-fleet-note" title="Each sighting is one vehicle row at one stop. Repeat stops on the same VIN add rows. The 24-month vehicle-inspection count above is a different federal rollup. VIN-derived model labels use a partial mapping. Window: current and previous two calendar years.">Same VIN counted at each stop — not the {{ formatCount(carrier.vehicle_insp) }} inspections above, and not the filed fleet <CircleHelp class="w-3 h-3" /></p>
          </template>
          <div v-else-if="fleetLoaded && !fleet && !fleetError" class="scr-fleet-note scr-fleet-note--ok">
            No historical unit records returned for this window.
          </div>
          <div v-else-if="!fleetLoading && !fleet && !fleetLoaded" class="scr-fleet-note scr-absent">
            Live historical equipment not loaded.
          </div>
        </div>
      </section>

      <!-- ------------------------------------------------ -->
      <!-- REGION 3 — DRIVERS (filed count + driver inspections/OOS) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--drivers" aria-label="Drivers region: filed driver counts and driver inspections">
        <div class="scr-region-title">
          <Users class="w-3.5 h-3.5" />
          <span>Drivers</span>
        </div>

        <div class="scr-big" :title="`${PROVENANCE.census} — drivers: filed driver count on MCS-150`">
          <span class="scr-big-num">{{ formatCount(carrier.drivers) }}</span>
          <span v-if="diffRow('drivers_changed')" class="scr-git" :class="gitClass(diffRow('drivers_changed'))" :title="gitTip(diffRow('drivers_changed'))">{{ gitText(diffRow('drivers_changed')) }}</span>
          <span class="scr-big-label">filed drivers</span>
        </div>

        <div class="scr-subcounts">
          <span class="scr-subcount" :title="`${PROVENANCE.census} — total_cdl is a separate MCS-150 field from total drivers. Non-CDL drivers exist, and the two numbers are not required to add up.`">
            CDL holders <b class="scr-mono">{{ formatCount(carrier.total_cdl, 'NOT ON FILE') }}</b>
            <span v-if="diffRow('cdl_drivers_changed')" class="scr-git" :class="gitClass(diffRow('cdl_drivers_changed'))" :title="gitTip(diffRow('cdl_drivers_changed'))">{{ gitText(diffRow('cdl_drivers_changed')) }}</span>
          </span>
          <span class="scr-subcount" :title="`${PROVENANCE.census} — intrastate_drivers on filing`">
            Intrastate <b class="scr-mono">{{ formatCount(carrier.intrastate_drivers, 'NOT ON FILE') }}</b>
          </span>
        </div>

        <!-- Driver inspections / OOS — directly under the driver counts -->
        <div class="scr-insp">
          <div class="scr-insp-head">
            <span>Driver inspections · 24M</span>
            <b class="scr-mono">{{ formatCount(carrier.driver_insp) }}</b>
          </div>
          <div
            v-if="driverOosPct !== null"
            class="scr-frac"
            :title="`${driverOosF.oos} driver OOS results across ${driverOosF.insp} 24M inspections (${PROVENANCE.insp}). Federal recorded rate ${formatRate(carrier.driver_oos_rate)}.`"
          >
          <span class="scr-oos-count">OOS {{ driverOosF.oos }}</span>
            <div class="scr-frac-bar">
              <div class="scr-frac-fill scr-frac-fill--driver" :style="{ width: driverOosPct + '%' }" />
            </div>
            <span class="scr-frac-text">

              <span class="scr-oos-rate">{{ formatRate(carrier.driver_oos_rate) }}</span>
            </span>
          </div>
          <div v-else class="scr-frac scr-frac--nodata">
            <span>Driver OOS {{ formatCount(carrier.driver_oos) }} — no inspection denominator on file</span>
          </div>
        </div>
        <div class="scr-shippers" aria-label="Shipper names observed in bills of lading">
          <span class="scr-models-title" title="Names recorded on historical inspection BOL fields; not verified current customers or a complete commercial network.">BOL shipper observations</span>
          <span v-if="shippersLoading" class="scr-fleet-note">Loading…</span>
          <span v-else-if="shippersError" role="alert" class="scr-fleet-error">{{ shippersError }}</span>
          <div v-else-if="shippers.length" class="scr-shipper-chips">
            <button type="button" @click="emit('open-shipper', shipper.shipper)" v-for="shipper in (allShippers ? shippers : shippers.slice(0, 6))" :key="shipper.shipper" class="scr-shipper-chip" :title="`${shipper.loads} recorded BOL observations · latest ${inspectionDate(shipper.lastDate)} · historical, not a current-customer assertion`">{{ shipper.shipper }} <b>{{ shipper.loads }}</b></button>
            <button v-if="shippers.length > 6" type="button" class="scr-toggle-inline" :aria-expanded="allShippers" @click="allShippers = !allShippers">{{ allShippers ? 'Less' : `+${shippers.length - 6}` }}</button>
          </div>
          <span v-else class="scr-fleet-note">No BOL shipper names returned.</span>
        </div>
      </section>

      <!-- ------------------------------------------------ -->
      <!-- REGION 4 — EVENTS (slim: crashes + hazmat) -->
      <!-- ------------------------------------------------ -->
      <section class="scr-region scr-region--events" aria-label="Events region: crash involvements and hazmat inspections">
        <div class="scr-region-title">
          <Siren class="w-3.5 h-3.5" />
          <span>Events</span>
        </div>

        <div class="scr-big scr-big--slim" :title="`${PROVENANCE.crash} — reported crash involvements on public highways, no fault determination`">
          <span class="scr-big-num">{{ formatCount(carrier.crash_total) }}</span>
          <span class="scr-big-label">reported crashes</span>
        </div>

        <div v-if="hasCrashData" class="scr-crash-cats">
          <span
            v-for="cat in crashCategories"
            :key="cat.key"
            class="scr-crash-cat"
            :title="`${cat.label} involvements — ${PROVENANCE.crash}. Severity categories are non-mutually exclusive.`"
          >
            {{ cat.label }} <b class="scr-mono">{{ formatCount(cat.count, 'NOT ON FILE') }}</b>
          </span>
          <span v-if="carrier.last_crash_date" class="scr-crash-last">
            last {{ formatDate(carrier.last_crash_date) }}
          </span>
        </div>
        <div v-else class="scr-frac scr-frac--nodata">
          <span>Crash severity detail not on file</span>
        </div>

        <!-- Safety summary totals (all-inspection scope) — semantically events, not trucks -->
        <div class="scr-insp scr-insp--totals" :title="`${PROVENANCE.insp} — all recorded inspection events and violations over the window`">
          <div class="scr-insp-head">
            <span>Total inspections</span>
            <b class="scr-mono">{{ formatCount(carrier.insp_total) }}</b>
          </div>
          <div class="scr-insp-head">
            <span>Violations</span>
            <b class="scr-mono">{{ formatCount(carrier.viol_total) }}</b>
          </div>
        </div>

        <!-- Hazmat block -->
        <div class="scr-hazmat" :title="`${PROVENANCE.insp} — hazmat inspection counts over the 24-month window`">
          <div class="scr-hazmat-head">
            <PackageCheck class="w-3 h-3" />
            <span>Hazmat</span>
            <b class="scr-mono">{{ formatCount(carrier.hazmat_insp, 'NOT ON FILE') }}</b>
            <span class="scr-hazmat-sub">insp (24M)</span>
          </div>
          <div class="scr-hazmat-head">
            <span title="Hazmat out-of-service results over the same window">· OOS</span>
            <b class="scr-mono">{{ formatCount(carrier.hazmat_oos, 'NOT ON FILE') }}</b>
            <span
              v-if="carrier.hazmat_insp && carrier.hazmat_oos !== null"
              class="scr-hazmat-rate"
              :title="`Federal recorded rate: ${formatRate(carrier.hazmat_oos_rate)} (source rate, denominator ${carrier.hazmat_insp})`"
            >{{ formatRate(carrier.hazmat_oos_rate) }}</span>
          </div>
          <div class="scr-hazmat-head scr-hazmat-muted">
            <span title="hazmat_indicator flag on the census filing (az4n-8mr2)">Carrier flag</span>
            <span>{{ flagLabel(carrier.hazmat_indicator) }}</span>
          </div>
        </div>

        <!-- Last inspection anchor -->
        <div class="scr-events-foot" :title="`${PROVENANCE.insp}`">
          <Clock class="w-3 h-3" /> last inspection {{ formatDate(carrier.last_insp_date) }}
        </div>
      </section>
    </div>

    <InspectionPulse v-if="!inspectionsLoading" :dot="carrier.dot" />
    <section class="scr-recent" aria-label="Latest five inspections with tractor details">
      <header><span><Clock class="w-3 h-3" /> Latest inspections</span><small>Same inspection docket as the main view · newest five shown</small></header>
      <p v-if="inspectionsError" role="alert">{{ inspectionsError }}</p>
      <CarrierDashboard v-else :carrier="carrier" :inspections="inspections" :insp-loading="inspectionsLoading" :focus-query="focusQuery" />
      <p class="scr-fleet-note">Tractor candidates match inspection date and state; multiple candidates are not a unique event identity.</p>
    </section>
    <!-- ============ FOOTER: raw record + vintage ============ -->
    <footer class="scr-footer">
      <button
        type="button"
        class="scr-toggle"
        :aria-expanded="rawJsonOpen"
        @click="rawJsonOpen = !rawJsonOpen"
      >
        <FileJson class="w-3 h-3" />
        <span>{{ rawJsonOpen ? 'Hide raw record' : 'Raw record (JSON)' }}</span>
        <component :is="rawJsonOpen ? ChevronUp : ChevronDown" class="w-3 h-3" />
      </button>
      <span v-if="vintage" class="scr-footer-vintage" :title="`Artifact vintage of this row's dataset: ${vintage}`">vintage {{ vintage }}</span>
      <span class="scr-footer-src" title="Derived locally via DuckDB from published parquet artifacts">local DuckDB · no backend</span>
      <div v-if="rawJsonOpen" class="scr-rawjson-wrap">
        <pre class="scr-rawjson">{{ rawJson }}</pre>
      </div>
    </footer>
  </article>
</template>

<!-- ======================================================================= -->
<!-- Scoped CSS only — graphite/emerald, dense, no external dependencies      -->
<!-- ======================================================================= -->
<style scoped>
.scr-row {
  --scr-bg: #f8fafc;
  --scr-border: #e2e8f0;
  --scr-text: #1e293b;
  --scr-muted: #64748b;
  --scr-faint: #536575;
  --scr-accent: #059669;
  --scr-accent-soft: #ecfdf5;
  --scr-absent: #a8b3c2;

  background: var(--scr-bg);
  border: 1px solid var(--scr-border);
  border-radius: 10px;
  color: var(--scr-text);
  font-size: 11px;
  line-height: 1.35;
  overflow: hidden;
}
.scr-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
.scr-absent { color: var(--scr-absent); font-size: 11px; letter-spacing: 0.03em; }

/* ---------- header ---------- */
.scr-header {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px; flex-wrap: wrap;
  padding: 7px 10px 5px;
  border-bottom: 1px solid var(--scr-border);
  background: linear-gradient(180deg, #ffffff 0%, #fbfcfd 100%);
}
.scr-header-main { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.scr-company-heading { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; min-width: 0; }
.scr-dot {
  display: inline-flex; align-items: center; gap: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px; font-weight: 700; color: var(--scr-text);
  background: transparent; border: 1px solid var(--scr-border);
  padding: 1px 7px; border-radius: 6px; cursor: pointer;
}
.scr-dot:hover { background: #f1f5f9; }
.scr-dot svg { color: var(--scr-faint); }
.scr-name {
  font-size: 18px; font-weight: 750; letter-spacing: -0.02em;
  color: var(--scr-text); margin: 0; min-width: 0;
  line-height: 1.2; white-space: normal;
  max-width: none;
}
.scr-watch { display: inline-flex; align-items: center; border: 0; background: transparent; padding: 0; cursor: pointer; }
.scr-status {
  font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
  padding: 1px 6px; border-radius: 999px; border: 1px solid var(--scr-border);
  background: #f1f5f9; color: var(--scr-muted); white-space: nowrap;
}
.scr-status--active { background: var(--scr-accent-soft); color: var(--scr-accent); border-color: #a7f3d0; }
.scr-status--inactive { background: #fffbeb; color: #b45309; border-color: #fde68a; }
.scr-status--pending { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
.scr-status-stack { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; flex: 0 0 auto; align-self: center; }
.scr-role-chips { display: flex; flex-wrap: wrap; gap: 3px; }
.scr-role { font-size: 10px; font-weight: 750; letter-spacing: 0.02em; line-height: 1.35; padding: 1px 6px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
.scr-role--carrier { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
.scr-role--broker { background: #eff6ff; color: #1e3a8a; border-color: #bfdbfe; }
.scr-role--bipd { background: #f8fafc; color: #334155; border-color: #e2e8f0; font-variant-numeric: tabular-nums; }
.scr-share {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 22px; height: 22px; min-height: 22px; padding: 0 6px;
  border: 1px solid #f0d48a; border-radius: 999px; background: #fff8e8; color: #8a5a10;
  font-size: 11px; font-weight: 750; font-variant-numeric: tabular-nums; line-height: 1;
  cursor: pointer; flex: 0 0 auto;
}
.scr-share:hover { background: #fff1cc; border-color: #e0b84a; }
.scr-mc {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--scr-muted); white-space: nowrap;
}
.scr-header-side { display: flex; align-items: center; gap: 8px; flex-shrink: 0; margin-left: auto; }
.scr-ids { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; flex: 0 0 auto; }
.scr-header-side :deep(button) { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; background: transparent; color: #126c61; cursor: pointer; }
.scr-header-side :deep(button:hover) { background: #e7f3f1; border-radius: 6px; }
.scr-link {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; font-weight: 600; color: var(--scr-accent);
  text-decoration: none; cursor: pointer;
}
.scr-link:hover { text-decoration: underline; }
.scr-vintage {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--scr-faint); white-space: nowrap;
}

/* ---------- contact line ---------- */
.scr-contact-line {
  display: flex; align-items: center; gap: 4px 14px; flex-wrap: wrap;
  padding: 4px 10px;
  border-bottom: 1px solid var(--scr-border);
  background: #fbfcfd;
  color: var(--scr-muted); font-size: 11px;
}
.scr-contact-item { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.scr-contact-item svg { color: var(--scr-faint); flex-shrink: 0; }
.scr-contact-item .scr-mono { color: #334155; font-size: 11px; }
.scr-shared {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px; font-weight: 700; color: #b45309;
  background: #fffbeb; border: 1px solid #fde68a;
  padding: 0 4px; border-radius: 999px;
}
.scr-officer {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 0 100%;
  margin: 6px 0 2px;
  padding: 4px 0 4px 8px;
  border-left: 3px solid #3b82f6;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.01em;
  color: #1e3a5f;
}
.scr-officer svg { color: #3b82f6; flex-shrink: 0; }
.scr-officer2 { color: #52616f; font-size: 13px; font-weight: 500; }
.scr-contact-item.scr-absent svg { opacity: 0.4; }

/* ---------- body regions ---------- */
.scr-body {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 0.9fr) minmax(0, 0.85fr);
  gap: 1px;
  background: var(--scr-border);
  align-items: start;
}
@media (max-width: 1100px) {
  .scr-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
@media (max-width: 720px) {
  .scr-body { grid-template-columns: 1fr; }
}
.scr-region {
  background: var(--scr-bg);
  padding: 8px 10px 10px;
  min-width: 0;
  display: flex; flex-direction: column; gap: 7px;
}
.scr-region--trucks { border-left: 3px solid #0e7490; }
.scr-region--drivers { border-left: 3px solid var(--scr-accent); }
.scr-region--events { border-left: 3px solid #536575; }
.scr-region-title {
  display: flex; align-items: center; gap: 5px;
  font-size: 11px; font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--scr-muted);
}
.scr-region-title svg { color: var(--scr-faint); }
.scr-icon-cyan { color: #0e7490; }

/* company summary */
.scr-summary-grid {
  display: grid;
  grid-template-columns: auto 1fr auto 1fr;
  gap: 2px 8px;
  margin: 0;
  align-content: start;
}
.scr-summary-grid dt {
  font-size: 11px; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--scr-faint);
  white-space: nowrap;
}
.scr-summary-grid dd {
  margin: 0; font-size: 11px; font-weight: 600; color: var(--scr-text);
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.scr-val--accent { color: var(--scr-accent); }
.scr-val--warn { color: #b45309; }
.scr-val--danger { color: #be123c; }

/* toggles */
.scr-toggle {
  display: inline-flex; align-items: center; gap: 4px;
  align-self: flex-start;
  font-size: 11px; font-weight: 600; color: var(--scr-accent);
  background: transparent; border: none; padding: 0; cursor: pointer;
}
.scr-toggle:hover { text-decoration: underline; }
.scr-toggle-inline {
  display: inline-flex; align-items: center; gap: 2px;
  font-size: 11px; font-weight: 600; color: var(--scr-muted);
  background: #f1f5f9; border: 1px solid var(--scr-border);
  border-radius: 999px; padding: 1px 6px; cursor: pointer;
}
.scr-toggle-inline:hover { background: #e2e8f0; }

/* detail block */
.scr-detail {
  margin-top: 2px; border-top: 1px dashed var(--scr-border);
  padding-top: 6px;
  display: flex; flex-direction: column; gap: 6px;
  max-height: 420px; overflow-y: auto;
}
.scr-detail-group { display: flex; flex-direction: column; gap: 2px; }
.scr-detail-group-title {
  margin: 0; font-size: 11px; font-weight: 700;
  text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--scr-faint);
}
.scr-detail-row {
  display: grid; grid-template-columns: minmax(120px, 40%) 1fr;
  gap: 8px; align-items: baseline;
  border-radius: 4px; padding: 1.5px 4px; margin: 0 -4px;
}
.scr-detail-row:hover, .scr-detail-row:focus { background: #ffffff; outline: none; }
.scr-detail-label {
  font-size: 11px; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.03em; color: var(--scr-muted);
}
.scr-detail-value { font-size: 11px; color: var(--scr-text); min-width: 0; overflow-wrap: anywhere; }
.scr-detail-sub { display: block; font-size: 11px; color: var(--scr-faint); }
.scr-detail-note { margin: 2px 0 0; font-size: 11px; color: var(--scr-faint); }

/* big numbers */
.scr-big { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.scr-big-num {
  font-size: 26px; font-weight: 800; letter-spacing: -0.02em;
  color: var(--scr-text); line-height: 1;
  font-variant-numeric: tabular-nums;
}
.scr-big-num.scr-absent { font-size: 13px; font-weight: 700; }
.scr-big-label { font-size: 11px; color: var(--scr-faint); text-transform: uppercase; letter-spacing: 0.04em; }
.scr-big--slim .scr-big-num { font-size: 22px; }

.scr-subcounts { display: flex; gap: 6px; flex-wrap: wrap; }
.scr-subcount {
  font-size: 11px; color: var(--scr-muted);
  background: #f1f5f9; border: 1px solid var(--scr-border);
  border-radius: 5px; padding: 1.5px 6px; white-space: nowrap;
}
.scr-subcount b { color: var(--scr-text); font-size: 11px; margin-left: 2px; }

/* inspections + fraction bars */
.scr-insp {
  background: #ffffff; border: 1px solid var(--scr-border); border-radius: 7px;
  padding: 5px 7px; display: flex; flex-direction: column; gap: 4px;
}
.scr-insp-head {
  display: flex; justify-content: space-between; align-items: baseline; gap: 6px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-insp-head b { font-size: 11.5px; color: var(--scr-text); }
.scr-frac { display: flex; align-items: center; gap: 6px; }
.scr-frac-bar {
  flex: 1; height: 6px; border-radius: 999px;
  background: #f1f5f9; overflow: hidden; min-width: 40px;
}
.scr-frac-fill {
  height: 100%; border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #d97706);
  transition: width 0.35s ease;
}
.scr-frac-fill--driver { background: linear-gradient(90deg, #10b981a0, #059669); }
.scr-frac-text {
  display: flex; align-items: baseline; gap: 4px; white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.scr-oos-count { font-size: 11px; font-weight: 700; color: #b45309; }
.scr-frac-fill--driver ~ .scr-frac-text .scr-oos-count { color: #047857; }
.scr-oos-rate { font-size: 11px; color: var(--scr-faint); }
.scr-frac--nodata {
  font-size: 11px; color: var(--scr-absent); font-style: italic;
}

/* fleet block */
.scr-fleet { display: flex; flex-direction: column; gap: 5px; }
.scr-fleet-btn {
  display: inline-flex; align-items: center; gap: 5px; align-self: flex-start;
  font-size: 11px; font-weight: 600; color: #0e7490;
  background: #f0f9ff; border: 1px solid #bae6fd;
  border-radius: 6px; padding: 2px 8px; cursor: pointer;
}
.scr-fleet-btn:hover { background: #e0f2fe; }
.scr-fleet-loading {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-fleet-error {
  display: flex; align-items: center; gap: 5px;
  font-size: 11px; color: #be123c;
  background: #fff1f2; border: 1px solid #fecdd3; border-radius: 6px; padding: 3px 7px;
}
.scr-fleet-meta { font-size: 11px; color: var(--scr-muted); }
.scr-fleet-meta b { color: var(--scr-text); }
.scr-fleet-note { margin: 0; font-size: 11px; color: var(--scr-faint); }
.scr-fleet-note--ok { color: var(--scr-muted); font-style: normal; }

.scr-makes { display: flex; flex-direction: column; gap: 3px; }
.scr-makes-bar { display: flex; height: 7px; border-radius: 999px; overflow: hidden; }
.scr-makes-seg { height: 100%; }
.scr-makes-legend { display: flex; gap: 8px; flex-wrap: wrap; }
.scr-makes-item {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-makes-item i { width: 7px; height: 7px; border-radius: 999px; display: inline-block; }
.scr-makes-item b { color: var(--scr-text); }

.scr-models { display: flex; flex-direction: column; gap: 3px; }
.scr-models-head { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
.scr-models-title {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; font-weight: 600; color: var(--scr-faint);
  text-transform: uppercase; letter-spacing: 0.04em;
}
.scr-models-list { display: flex; gap: 4px; flex-wrap: wrap; }
.scr-model-tag {
  display: inline-flex; align-items: baseline; gap: 3px;
  font-size: 11px; color: var(--scr-text);
  background: #ffffff; border: 1px solid var(--scr-border);
  border-radius: 5px; padding: 1.5px 6px;
}
.scr-model-tag b { color: var(--scr-muted); font-size: 11px; }

/* events region */
.scr-crash-cats { display: flex; flex-direction: column; gap: 2px; }
.scr-crash-cat {
  display: flex; justify-content: space-between; align-items: baseline; gap: 6px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-crash-cat b { color: var(--scr-text); }
.scr-crash-last { font-size: 11px; color: var(--scr-faint); font-style: italic; }

.scr-hazmat {
  background: #ffffff; border: 1px solid var(--scr-border); border-radius: 7px;
  padding: 4px 7px; display: flex; flex-direction: column; gap: 2px;
}
.scr-hazmat-head {
  display: flex; align-items: baseline; gap: 5px;
  font-size: 11px; color: var(--scr-muted);
}
.scr-hazmat-head b { color: var(--scr-text); font-size: 11.5px; }
.scr-hazmat-sub { font-size: 11px; color: var(--scr-faint); }
.scr-hazmat-rate { margin-left: auto; font-size: 11px; color: var(--scr-faint); }
.scr-hazmat-muted { border-top: 1px dashed var(--scr-border); padding-top: 2px; }
.scr-hazmat-muted span:last-child { margin-left: auto; font-size: 11px; color: var(--scr-text); }

.scr-events-foot {
  display: flex; align-items: center; gap: 4px;
  font-size: 11px; color: var(--scr-faint);
}

/* footer */
.scr-footer {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 5px 10px;
  border-top: 1px solid var(--scr-border);
  background: #fbfcfd;
}
.scr-toggle svg:first-child { color: var(--scr-accent); }
.scr-footer-vintage, .scr-footer-src {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--scr-faint);
}
.scr-footer-src { margin-left: auto; }
.scr-rawjson-wrap { width: 100%; max-height: 260px; overflow: auto; }
.scr-rawjson {
  margin: 4px 0 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; line-height: 1.45;
  color: #dbe4ee; background: #0f172a;
  border-radius: 6px; padding: 8px 10px;
  white-space: pre; tab-size: 2;
}
/* Values lead; labels remain readable but deliberately secondary. */
.scr-body{background:var(--scr-bg);align-items:stretch;gap:0}
.scr-region{padding:7px 10px;gap:5px}
.scr-region-title{font-size:11px;letter-spacing:.035em;color:#637282;font-weight:600}
.scr-big{gap:5px}.scr-big-num{font-size:28px;letter-spacing:-.05em}.scr-big-label{font-size:11px;text-transform:none;letter-spacing:0;color:#7a8793;font-weight:400}
.scr-summary-grid dt,.scr-detail-label,.scr-subcount,.scr-insp-head>span,.scr-crash-cat,.scr-hazmat-head>span{color:#7a8793;font-weight:400;text-transform:none;letter-spacing:0}
.scr-summary-grid dd,.scr-subcount b,.scr-insp-head b,.scr-crash-cat b,.scr-hazmat-head b{color:#182633;font-weight:750}
.scr-insp{padding:4px 6px;border-radius:5px;gap:3px}.scr-insp-head b{font-size:14px}.scr-oos-count{font-size:12px}.scr-oos-rate{font-size:11px;color:#52616f}
.scr-makes-bar{height:4px}.scr-makes-legend{gap:4px 8px}.scr-models-title{font-size:11px;text-transform:none;letter-spacing:0;font-weight:400}.scr-model-tag{font-size:11px;padding:1px 5px}.scr-models-list{gap:3px}
.scr-fleet-note{font-size:11px;display:flex;gap:4px;align-items:center;color:#7a8793}.scr-fleet-meta{font-size:11px}.scr-fleet-meta b{font-size:12px}
.scr-header{padding:6px 8px;align-items:center;flex-wrap:nowrap}.scr-contact-line{padding:5px 2px 3px;gap:6px 12px;font-size:13.5px;color:#243744}.scr-header-side{flex-wrap:wrap;margin-left:auto}.scr-name{flex:0 1 auto;white-space:normal;font-size:18px;line-height:1.2;max-width:none;letter-spacing:-.02em;font-weight:750;padding:0}.scr-vintage{display:none}
.scr-address-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:1px 2px 0}
.scr-address-line :deep(.ec-addr-card){width:auto!important;flex:1 1 180px;max-width:100%}
.scr-contact-line :deep(.ec-phone),
.scr-contact-line :deep(.ec-email){font-size:14px!important;height:30px!important;padding:4px 11px!important;border-radius:7px!important}
.scr-contact-line :deep(.ec-copy-btn){width:26px!important;height:26px!important}
.scr-contact-item{font-size:13.5px}
.scr-officer{margin-top:8px}
.scr-git{margin-left:4px;font-size:11px;font-weight:750;font-variant-numeric:tabular-nums;color:#64748b;letter-spacing:0}
.scr-git.up{color:#047857}
.scr-git.down{color:#be123c}
.scr-diffs{flex:1 0 100%;width:100%;margin-top:6px;border-collapse:collapse;font-size:11px;line-height:1.3}
.scr-diffs caption{caption-side:top;text-align:left;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#087f73;padding:0 0 3px}
.scr-diffs th,.scr-diffs td{padding:2px 6px 2px 0;text-align:left;font-weight:500;white-space:nowrap}
.scr-diffs th{color:#334155;font-weight:650;max-width:140px;overflow:hidden;text-overflow:ellipsis}
.scr-diffs .was{color:#94a3b8;text-decoration:line-through}
.scr-diffs .now{color:#0f172a;font-weight:700}
.scr-diffs .step{font-variant-numeric:tabular-nums;color:#64748b}
.scr-diffs .step.up{color:#047857}
.scr-diffs .step.down{color:#be123c}
.scr-diffs .when{color:#64748b;font-variant-numeric:tabular-nums}
.scr-footer{padding:3px 10px}.scr-footer-vintage,.scr-footer-src{font-size:10px;color:#778592}.scr-crash-cats{display:flex;flex-direction:row;gap:10px;flex-wrap:wrap}.scr-crash-cat{gap:4px}.scr-crash-last{flex-basis:100%}
.scr-recent{border-top:1px solid var(--scr-border);background:#fff;padding:6px 10px 7px}
.scr-recent header{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px}.scr-recent header>span{display:flex;align-items:center;gap:5px;color:#536371;font-size:11px;font-weight:600}.scr-recent header small{font-size:10px;color:#7a8793}.scr-recent p{font-size:11px;color:#697987;margin:4px 0}
.scr-recent-scroll{overflow-x:auto}.scr-recent table{width:100%;border-collapse:collapse;text-align:left;font-size:11px;font-variant-numeric:tabular-nums}.scr-recent th{font-size:10px;color:#7a8793;font-weight:400;padding:2px 8px 3px;white-space:nowrap}.scr-recent td{padding:3px 8px;border-top:1px solid #eff3f6;color:#253744;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.scr-recent td:nth-child(2){font-family:inherit;max-width:260px;overflow:hidden;text-overflow:ellipsis}.scr-recent td:nth-child(2) span{color:#7a8793}.scr-recent td.scr-inspection-oos{color:#a65516;font-weight:750}.scr-recent th:first-child,.scr-recent td:first-child{padding-left:0}
@media(max-width:720px){.scr-header{flex-wrap:wrap}.scr-region{border-bottom:1px solid var(--scr-border)}.scr-recent table{min-width:610px}}
.scr-shippers{display:grid;gap:5px;border-top:1px solid var(--scr-border);padding-top:7px;margin-top:3px}
.scr-shipper-chips{display:flex;flex-wrap:wrap;gap:4px}.scr-shipper-chip{font-size:10px;line-height:1.5;background:#fff;border:1px solid #dce5e9;border-radius:4px;padding:1px 5px;color:#536371}.scr-shipper-chip b{color:#243c32;margin-left:3px;font-variant-numeric:tabular-nums}
.scr-address-line :deep(.ec-addr-street),
.scr-address-line :deep(.ec-addr-sub){overflow-wrap:anywhere}
/* Company boundary: larger existing DOT badge, top-edge marker, no new identity widget. */
.scr-row{border-top:3px solid #3b716b;border-radius:8px;box-shadow:0 1px 3px #243b4710}
.scr-region--company{padding-top:3px;padding-left:5px}
.scr-header-main{gap:5px 7px;align-items:center}
.scr-company-anchor{margin-left:-2px;margin-top:-2px}
.scr-company-anchor :deep(.ec-num-val){font-size:22px!important;line-height:1.15;letter-spacing:-.055em!important}
.scr-company-anchor :deep(.ec-vlabel){font-size:8px}
.scr-company-anchor :deep(.ec-num-badge){padding:4px 7px}
.scr-shipper-chips{gap:2px;align-items:center}
.scr-shipper-chip{padding:0 4px;font-size:9.5px;line-height:1.35;border-radius:3px;min-height:17px;max-width:145px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:-.015em;background:#f7faf9;border-color:#e0e8e5;cursor:pointer}
.scr-shipper-chip b{margin-left:2px;font-size:10px}.scr-shipper-chip:hover,.scr-shipper-chip:focus-visible{background:#e8f2ee;border-color:#85b4a1;max-width:none}
</style>
