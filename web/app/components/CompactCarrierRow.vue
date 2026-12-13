<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { requestVinSeen, trailerSeenMark, vinSeenMark } from '~/composables/useVinSeen'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { useCopyFlash } from '~/composables/useCopyFlash'
import { getHistoryMix, type CarrierSearchResult, type HistoryMix, type MeanFilePointPlace, type SnapshotOosMarket } from '~/composables/useDuckDB'
import EntityChip from '~/components/EntityChip.vue'
import CarrierOosBadge from '~/components/CarrierOosBadge.vue'
import LastInspPill from '~/components/LastInspPill.vue'
import InspectionPulse from '~/components/InspectionPulse.vue'
import HazmatMark from '~/components/HazmatMark.vue'
import { carrierHeadline, formatDate, formatFitCount, formatInsurance, highlightMatch } from '~/composables/useCarrierPresentation'
import { FILE_POINTS_FLOOR, filePoints, shrunkShare } from '~/composables/useFilePoints'
import { categoryCells } from '~/composables/useCategoryGaps'
import { flagLabel } from '~/composables/useFieldLabels'
import { ChevronDown, ExternalLink, User } from 'lucide-vue-next'
import SkeuoTrophy from '~/components/SkeuoTrophy.vue'

const { showInactiveFilings } = useDeskSettings()
const props = defineProps<{
  carrier: CarrierSearchResult
  vintage?: string | null
  market?: SnapshotOosMarket | null
  top?: MeanFilePointPlace | null
  open: boolean
  wide?: boolean
  caps?: boolean
  query?: string
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-top'): void
  (e: 'open-event', payload: { kind: 'inspection' | 'crash'; date: string }): void
}>()

function shared(count: number | null | undefined, key: string | null | undefined): string | null {
  if (!key || (count ?? 0) < 2) return null
  return key
}

function addressKey(c: CarrierSearchResult): string {
  return [c.street, c.city, c.st, c.zip, c.country].map(part => part || '').join('|')
}

function authActive(raw: string | null | undefined): boolean {
  return String(raw ?? '').trim().toUpperCase() === 'A'
}

function carrierTip(c: CarrierSearchResult): string {
  const parts = [
    authActive(c.common_auth) ? 'Common' : '',
    authActive(c.contract_auth) ? 'Contract' : '',
  ].filter(Boolean)
  return `${parts.join(' and ')} authority is Active on the filing. This is not an operating verdict.`
}

function bipdPill(c: CarrierSearchResult): string {
  const raw = c.bipd_on_file
  if (raw == null || String(raw).trim() === '') return ''
  const label = formatInsurance(raw)
  return label === 'Not on filing' ? '' : label
}

const showFilingPills = (c: CarrierSearchResult) =>
  authActive(c.common_auth) || authActive(c.contract_auth) || authActive(c.broker_auth) || !!bipdPill(c) || !!c.oos_date?.trim() || (c.oos_unknown_date_orders ?? 0) > 0 || c.oos_col_present === false

function count(value: number | null | undefined): string {
  return formatFitCount(value)
}

function exactCount(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—'
  return Number(value).toLocaleString('en-US')
}

function openPulseEvent(kind: 'inspection' | 'crash') {
  const raw = kind === 'inspection' ? props.carrier.last_insp_date : props.carrier.last_crash_date
  const date = formatDate(raw, '')
  if (!date) return
  emit('open-event', { kind, date })
}

function figChars(text: string): Record<string, string> {
  return { '--ch': String(Math.max(1, text.length)) }
}

watch(() => props.carrier.dot, dot => { if (dot) requestVinSeen(dot) }, { immediate: true })
const vinMark = computed(() => vinSeenMark(props.carrier.dot, props.carrier.power_units))
const trailerMark = computed(() => trailerSeenMark(props.carrier.dot))

/** History mix under Last inspection — only while this row is open so closed list rows stay cheap. */
const historyMix = ref<HistoryMix | null>(null)
watch(
  () => [props.open, props.carrier.dot] as const,
  ([open, dot]) => {
    historyMix.value = null
    if (!open || !dot) return
    void getHistoryMix(dot).then(v => {
      if (props.open && props.carrier.dot === dot) historyMix.value = v
    })
  },
  { immediate: true }
)

const topLabel = computed(() => {
  const place = props.top?.place
  if (place == null || place > 1000) return ''
  return `TOP ${place.toLocaleString('en-US')}`
})

function signedPoints(n: number): string {
  if (n === 0) return '0.0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`
}

const avgLabel = computed(() => {
  const top = props.top
  if (!top || !topLabel.value) return ''
  return `AVG ${signedPoints(top.points)}`
})

const topTitle = computed(() => {
  const top = props.top
  if (!top || !topLabel.value) return ''
  const tie = top.tied > 1 ? ` ${top.tied.toLocaleString('en-US')} carriers share this place.` : ''
  return `Place ${top.place.toLocaleString('en-US')} of ${top.carriers.toLocaleString('en-US')} by AVG on this safety file.${tie} AVG is ${signedPoints(top.points)}, the average of the vehicle row and the driver row. It exists only when both rows have at least one inspection. Click to open places 1 through 50. It is not a safety rating.`
})

function marketDelta(kind: 'vehicle' | 'driver'): { text: string; tone: 'clean' | 'marked' | 'same' | 'none'; title: string } {
  const market = props.market
  const inspections = kind === 'driver' ? props.carrier.driver_insp : props.carrier.vehicle_insp
  const rate = kind === 'driver' ? props.carrier.driver_oos_rate : props.carrier.vehicle_oos_rate
  const marketRate = kind === 'driver' ? market?.driverRate : market?.vehicleRate
  const base = kind === 'driver' ? market?.driverInsp : market?.vehicleInsp
  const label = kind === 'driver' ? 'Driver' : 'Vehicle'
  if (!market || marketRate == null) {
    return { text: '—', tone: 'none', title: 'The pooled rate for this safety file is not loaded.' }
  }
  const n = inspections ?? 0
  if (n < 1) {
    return { text: '—', tone: 'none', title: `No ${kind} inspections in this safety file. There is no share to compare.` }
  }
  const oosField = kind === 'driver' ? props.carrier.driver_oos : props.carrier.vehicle_oos
  const oosCount = oosField == null ? (Number(rate) / 100) * n : Number(oosField)
  const small = n < FILE_POINTS_FLOOR
  const share = small ? shrunkShare(n, oosCount, marketRate) : Number(rate)
  const cleanPoints = filePoints(n, oosCount, rate, marketRate)
  if (cleanPoints == null) {
    return { text: '—', tone: 'none', title: 'File points need a pooled share and a finite recorded share.' }
  }
  const text = cleanPoints === 0 ? '0.0' : `${cleanPoints > 0 ? '+' : '−'}${Math.abs(cleanPoints).toFixed(1)}`
  const tone = cleanPoints > 0 ? 'clean' : cleanPoints < 0 ? 'marked' : 'same'
  const who = kind === 'driver' ? "this company's driver inspections" : "this company's vehicle inspections"
  const cleanOf = kind === 'driver' ? 'a driver out-of-service mark' : 'a vehicle out-of-service mark'
  const direction = cleanPoints > 0
    ? `More of ${who} were clean of ${cleanOf} than the file in this 24-month window.`
    : cleanPoints < 0
      ? `Fewer of ${who} were clean of ${cleanOf} than the file in this 24-month window.`
      : `About the same share of ${who} were clean of ${cleanOf} as the file in this window.`
  const method = small
    ? `Fewer than ${FILE_POINTS_FLOOR} inspections, so ${FILE_POINTS_FLOOR - n} ${FILE_POINTS_FLOOR - n === 1 ? 'inspection' : 'inspections'} at this file's pooled share are included and the denominator is ${FILE_POINTS_FLOOR}. The adjusted share is ${share.toFixed(1)}%.`
    : `The recorded share is ${Number(rate).toFixed(1)}%.`
  return {
    text,
    tone,
    title: `${label} row. ${oosCount.toLocaleString('en-US')} with the mark, ${n.toLocaleString('en-US')} inspections. This file's pooled share is ${marketRate.toFixed(1)}% across ${(base ?? 0).toLocaleString('en-US')} inspections. ${method} The signed number is this file's pooled share minus the company's share: ${text}. ${direction} AVG averages this row with the other inspection row. It is not a safety rating.`,
  }
}

const gaps = computed(() => categoryCells(props.carrier, props.market))

function showHazmat(c: CarrierSearchResult): boolean {
  return flagLabel(c.hazmat_indicator) === 'Yes' || (c.hazmat_insp ?? 0) > 0 || (c.hazmat_oos ?? 0) > 0
}

/** Letter A is the only interstate. B and C are both intrastate. A blank letter stays off the row. */
const scopeChip = computed(() => {
  const code = String(props.carrier.op_type ?? '').trim().toUpperCase()
  if (code === 'A') return { text: 'interstate', tone: 'inter', title: 'Census CARRIER_OPERATION A. Interstate.' }
  if (code === 'B') return { text: 'intrastate', tone: 'intra', title: 'Census CARRIER_OPERATION B. Intrastate hazmat. The hazmat word is a separate flag.' }
  if (code === 'C') return { text: 'intrastate', tone: 'intra', title: 'Census CARRIER_OPERATION C. Intrastate, non-hazmat.' }
  return null
})

const { copied: nameCopied, copyError: nameCopyError, copy: copyNameText, label: nameLabel, title: nameTitle } = useCopyFlash()
const officerCopied = ref<1 | 2 | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | undefined

async function copyOfficer(slot: 1 | 2, name: string) {
  const value = name.trim()
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    officerCopied.value = slot
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { officerCopied.value = null }, 1600)
  } catch {
    officerCopied.value = null
  }
}

const headline = computed(() => carrierHeadline(props.carrier.name, props.carrier.dba))

function copyName() {
  copyNameText(headline.value.primaryFull || props.carrier.name || '')
}

const officers = computed(() => {
  const first = props.carrier.officer_1?.trim() || ''
  const second = props.carrier.officer_2?.trim() || ''
  const rows: { slot: 1 | 2; name: string }[] = []
  if (first) rows.push({ slot: 1, name: first })
  if (second && second.toUpperCase() !== first.toUpperCase()) rows.push({ slot: 2, name: second })
  return rows
})

const pulseHost = ref<HTMLElement | null>(null)
const pulseSeen = ref(false)
let pulseObserver: IntersectionObserver | undefined

function armPulse(el: HTMLElement | null) {
  pulseObserver?.disconnect()
  pulseObserver = undefined
  if (!el || pulseSeen.value || !props.wide) return
  pulseObserver = new IntersectionObserver((entries) => {
    if (!entries.some(entry => entry.isIntersecting)) return
    pulseSeen.value = true
    pulseObserver?.disconnect()
  }, { rootMargin: '160px' })
  pulseObserver.observe(el)
}

watch([pulseHost, () => props.wide], () => armPulse(pulseHost.value))
onBeforeUnmount(() => {
  pulseObserver?.disconnect()
  clearTimeout(copyTimer)
})

const saferUrl = computed(() =>
  `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${props.carrier.dot}`)
const censusUrl = computed(() =>
  `https://data.transportation.gov/resource/az4n-8mr2.json?dot_number=${props.carrier.dot}`)
</script>

<template>
  <div class="crow omc-list" :class="{ open }">
    <div class="who-wrap">
      <div class="who">
        <span class="who-name">
          <svg class="rail-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M3.2 21.9V3.86A1.76 1.76 0 0 1 4.96 2.1h7.48a1.76 1.76 0 0 1 1.76 1.76V21.9" /><path d="M14.2 10.35h4.84a1.76 1.76 0 0 1 1.76 1.76v9.79m-17.6 0h17.6M5.68 6.5h1.64m2.75 0h1.66m-6.05 3.85h1.64m2.75 0h1.66m4.67 3.85h2.2m-2.2 3.85h2.2" /><path d="M6.5 21.9v-7.15h4.4v7.15" opacity=".5" /></g></svg>
          <span class="who-names">
            <button
              type="button"
              class="who-copy"
              :class="{ copied: nameCopied }"
              :title="nameTitle(headline.title + '\nClick to copy the trade name when present, else the legal name.')"
              :aria-label="nameTitle(`Copy ${headline.primaryFull || carrier.name || 'name'}`)"
              @click="copyName"
            ><strong v-html="highlightMatch(nameLabel(headline.primary), nameCopied || nameCopyError ? '' : query)" /></button>
            <small v-if="headline.showLegal" class="who-legal" :title="`Legal name on the census filing: ${headline.legal}`">{{ headline.legal }}</small>
          </span>
          <button type="button" class="who-icon who-open" :aria-expanded="open" :aria-label="open ? 'Collapse this carrier record' : 'Open this carrier record'" @click="emit('toggle')"><ChevronDown class="w-3.5 h-3.5" /></button>
        </span>
        <span v-if="carrier.status === 'I'" class="pill" title="Census status I. This USDOT registration is inactive. It is not an out-of-service order and it is not a revoked authority.">Inactive</span>
        <span v-if="scopeChip || showFilingPills(carrier) || showHazmat(carrier)" class="pills">
          <span v-if="scopeChip" class="pill scope" :class="scopeChip.tone" :title="scopeChip.title">{{ scopeChip.text }}</span>
          <span v-if="authActive(carrier.common_auth) || authActive(carrier.contract_auth)" class="pill carrier" :title="carrierTip(carrier)">Carrier</span>
          <span v-if="authActive(carrier.broker_auth)" class="pill broker" title="Broker authority is Active on the filing. This is not an operating verdict.">Broker</span>
          <span v-if="bipdPill(carrier)" class="pill ins" title="BIPD amount on the authority filing. Not a coverage opinion.">{{ bipdPill(carrier) }}</span>
          <HazmatMark v-if="showHazmat(carrier)" :indicator="carrier.hazmat_indicator" :inspections="carrier.hazmat_insp" :oos="carrier.hazmat_oos" />
          <CarrierOosBadge :date="carrier.oos_date" :reason="carrier.oos_reason" :vintage="vintage" :unknown-date-orders="carrier.oos_unknown_date_orders" :oos-load-failed="carrier.oos_col_present === false" />
        </span>
        <span v-if="officers.length" class="officers">
          <button
            v-for="officer in officers"
            :key="officer.slot"
            type="button"
            class="officer"
            :class="{ copied: officerCopied === officer.slot }"
            :title="officerCopied === officer.slot ? 'Copied' : `Officer ${officer.slot} on the census filing. Click to copy ${officer.name}`"
            @click="copyOfficer(officer.slot, officer.name)"
          >
            <User class="rail-icon" aria-hidden="true" />
            <span class="officer-n">{{ officer.slot }}</span>
            <span class="officer-name" v-html="highlightMatch(officer.name, query)" />
          </button>
        </span>
        <small v-else>Officer not on file</small>
      </div>
    </div>
    <div class="facts">
    <span class="stack" @click.stop>
      <span class="cell"><EntityChip kind="dot" compact :navigate="false" :value="carrier.dot" :query="query" /></span>
      <span v-if="carrier.mc" class="cell"><EntityChip kind="mc" compact :navigate="false" :value="carrier.mc" :dot="carrier.dot" :query="query" /></span>
    </span>
    <span class="stack contact" @click.stop>
      <span v-if="carrier.phone" class="cell phone">
        <EntityChip kind="phone" compact :navigate="false" :value="carrier.phone" :query="query" />
        <button v-if="shared(carrier.phone_carrier_count, carrier.insight_phone_key)" type="button" class="more" :aria-label="`${carrier.phone_carrier_count} carriers list this phone`" :title="`${carrier.phone_carrier_count} active carriers list this phone. A shared phone is not affiliation.`" @click="emit('open-group', { type: 'phone', key: carrier.insight_phone_key! })">×{{ carrier.phone_carrier_count }}<template v-if="showInactiveFilings && carrier.phone_inactive_count != null"> · {{ carrier.phone_inactive_count }} inactive</template></button>
      </span>
      <span v-if="carrier.email" class="cell email">
        <EntityChip kind="email" compact :navigate="false" :value="carrier.email" :query="query" />
        <button v-if="shared(carrier.email_carrier_count, carrier.insight_email_key)" type="button" class="more" :aria-label="`${carrier.email_carrier_count} carriers list this email`" :title="`${carrier.email_carrier_count} active carriers list this email. A shared email is not affiliation.`" @click="emit('open-group', { type: 'email', key: carrier.insight_email_key! })">×{{ carrier.email_carrier_count }}<template v-if="showInactiveFilings && carrier.email_inactive_count != null"> · {{ carrier.email_inactive_count }} inactive</template></button>
      </span>
    </span>
    </div>
    <span class="cell addr" @click.stop>
      <EntityChip v-if="carrier.street || carrier.city" kind="address" compact :navigate="false" :value="addressKey(carrier)" :query="query" />
      <button v-if="shared(carrier.address_carrier_count, carrier.insight_address_key)" type="button" class="more" :aria-label="`${carrier.address_carrier_count} carriers list this address`" :title="`${carrier.address_carrier_count} active carriers list this address. A shared address is not affiliation.`" @click="emit('open-group', { type: 'address', key: carrier.insight_address_key! })">×{{ carrier.address_carrier_count }}<template v-if="showInactiveFilings && carrier.address_inactive_count != null"> · {{ carrier.address_inactive_count }} inactive</template></button>
    </span>
    <span class="omc-counts" @click.stop>
      <span class="omc-n omc-n-trucks"><span v-if="caps" class="omc-cap"><StatGlyph kind="truck" />Fleet</span><span class="omc-fleet"><VinSeenChip v-if="vinMark" :mark="vinMark" /><span class="omc-pair"><StatGlyph kind="truck" /><span class="omc-fig" :style="figChars(count(carrier.power_units))" :title="`Fleet. Power units on the MCS-150 filing, including tractors, straight trucks, and buses. ${exactCount(carrier.power_units)}`">{{ count(carrier.power_units) }}</span></span></span></span>
      <span class="omc-n omc-n-drivers" :title="`Total drivers on the MCS-150 filing. ${exactCount(carrier.drivers)}`"><span v-if="caps" class="omc-cap"><StatGlyph kind="driver" />Drivers</span><span class="omc-pair"><StatGlyph kind="driver" /><span class="omc-fig" :style="figChars(count(carrier.drivers))">{{ count(carrier.drivers) }}</span></span></span>
      <span class="omc-n omc-n-cdl" :title="`CDL holders on the MCS-150 filing. ${exactCount(carrier.total_cdl)}`"><span v-if="caps" class="omc-cap"><StatGlyph kind="cdl" />CDL</span><span class="omc-pair"><StatGlyph kind="cdl" /><span class="omc-fig" :style="figChars(count(carrier.total_cdl))">{{ count(carrier.total_cdl) }}</span></span></span>
      <span class="omc-n omc-n-trl" :title="trailerMark?.title"><span v-if="trailerMark" class="omc-pair"><StatGlyph kind="trailer" /><span class="omc-fig">{{ trailerMark.text }}</span></span></span>
      <span class="omc-n omc-n-vinsp" :title="`Vehicle inspections (levels 1, 2, 5, 6): ${exactCount(carrier.vehicle_insp)}. Vehicle out-of-service results: ${exactCount(carrier.vehicle_oos)}.`"><span v-if="caps" class="omc-cap"><StatGlyph kind="insp" />Insp</span><span class="omc-pair"><StatGlyph kind="insp" /><span class="omc-fig" :style="figChars(count(carrier.vehicle_insp))">{{ count(carrier.vehicle_insp) }}</span></span></span>
      <span class="omc-n omc-n-dinsp" :title="`Driver inspections (levels 1, 2, 3, 6): ${exactCount(carrier.driver_insp)}. Driver out-of-service results: ${exactCount(carrier.driver_oos)}.`"><span v-if="caps" class="omc-cap"><StatGlyph kind="insp" />Insp</span><span class="omc-pair"><StatGlyph kind="insp" /><span class="omc-fig" :style="figChars(count(carrier.driver_insp))">{{ count(carrier.driver_insp) }}</span></span></span>
      <span class="omc-n omc-n-crash" :title="`Reported crash involvements. No fault determination. ${exactCount(carrier.crash_total)}`"><span v-if="caps" class="omc-cap"><StatGlyph kind="crash" />Crash</span><span class="omc-pair"><StatGlyph kind="crash" /><span class="omc-fig" :style="figChars(count(carrier.crash_total))">{{ count(carrier.crash_total) }}</span></span></span>
      <span class="omc-n omc-n-viol" :title="`All violation counts in the 24-month inspection file. One inspection can carry several violations. ${exactCount(carrier.viol_total)}`"><span v-if="caps" class="omc-cap"><StatGlyph kind="viol" />Viol</span><span class="omc-pair"><StatGlyph kind="viol" /><span class="omc-fig" :style="figChars(count(carrier.viol_total))">{{ count(carrier.viol_total) }}</span></span></span>
      <span class="omc-expand-wrap">
        <button type="button" class="omc-expand" :aria-expanded="open" :aria-label="open ? 'Collapse this carrier record' : 'Open this carrier record'" @click="emit('toggle')">
          <span>{{ open ? 'Collapse' : 'Expand' }}</span>
          <ChevronDown class="w-3 h-3" />
        </button>
        <slot name="sheet" />
      </span>
    </span>
    <span ref="pulseHost" class="row-pulse" @click.stop>
      <div v-if="wide" class="pulse-scores">
        <div class="pulse-market">
          <button v-if="topLabel" type="button" class="omc-trophy pulse-trophy" :title="topTitle" :aria-label="`${topLabel}, ${avgLabel}, open the top 50`" @click="emit('open-top')"><SkeuoTrophy />{{ topLabel }}<span class="omc-avg">{{ avgLabel }}</span></button>
          <span class="omc-n omc-n-vmkt" :class="marketDelta('vehicle').tone" :title="marketDelta('vehicle').title"><span class="omc-pair"><StatGlyph kind="truck" /><span class="omc-fig" :style="figChars(marketDelta('vehicle').text)">{{ marketDelta('vehicle').text }}</span></span></span>
          <span class="omc-n omc-n-dmkt" :class="marketDelta('driver').tone" :title="marketDelta('driver').title"><span class="omc-pair"><StatGlyph kind="driver" /><span class="omc-fig" :style="figChars(marketDelta('driver').text)">{{ marketDelta('driver').text }}</span></span></span>
        </div>
        <span class="omc-basics" aria-label="Category gaps versus the pool">
          <span v-for="gap in gaps" :key="gap.n" class="omc-basic" :class="gap.tone" :title="gap.title"><span class="omc-basic-top"><UnsafeDrivingMark v-if="gap.n === 1" /><StatGlyph v-else-if="gap.n === 2" kind="crash" /><HoursOfServiceMark v-else-if="gap.n === 3" /><VehicleMaintenanceMark v-else-if="gap.n === 4" /><DrugsMark v-else-if="gap.n === 5" /><HazmatGapMark v-else-if="gap.n === 6" /><DriverFitnessMark v-else-if="gap.n === 7" /><b>{{ gap.n }}</b></span><span>{{ gap.text }}</span></span>
        </span>
      </div>
      <InspectionPulse v-if="wide && pulseSeen" compact :tall="caps" :dot="carrier.dot" :last-insp="carrier.last_insp_date" :last-crash="carrier.last_crash_date" @open-event="openPulseEvent" />
    </span>
    <div class="row-tools" @click.stop>
      <slot name="watch" />
      <div class="insp-block">
        <LastInspPill :date="carrier.last_insp_date" />
        <p
          v-if="historyMix && historyMix.rows"
          class="history-mix"
          :title="`Inspection history rows for this USDOT. F is a scale. R is the roadside. A row with another facility code is in the row count and not in those two figures.`"
        >
          History file: <b>{{ historyMix.states.toLocaleString('en-US') }}</b> states · <b>{{ historyMix.scaleRows.toLocaleString('en-US') }}</b> scale · <b>{{ historyMix.roadRows.toLocaleString('en-US') }}</b> roadside.
        </p>
      </div>
      <a :href="saferUrl" target="_blank" rel="noopener noreferrer" class="row-link" title="Open official FMCSA SAFER carrier snapshot">SAFER <ExternalLink class="w-2.5 h-2.5" /></a>
      <a :href="censusUrl" target="_blank" rel="noopener noreferrer" class="row-link" title="Raw census JSON for this USDOT">census <ExternalLink class="w-2.5 h-2.5" /></a>
      <slot name="tools" />
    </div>
  </div>
</template>

<style scoped>
.crow {
  width: 100%;
  min-height: 52px;
  padding: 2px 8px 6px;
  border: 0;
  border-bottom: 1px solid var(--omc-line);
  background: var(--omc-surface);
  text-align: left;
  align-items: center;
}
.crow.open { background: #f0fdf8; }
.who-wrap { display: flex; flex-direction: column; align-items: stretch; gap: 3px; min-width: 0; max-width: 100%; overflow: hidden; }
.row-tools { display: flex; flex-wrap: nowrap; align-items: center; gap: 2px 10px; width: 100%; min-width: 0; }
.insp-block {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  min-width: 0;
  flex: 1 1 auto;
}
.insp-block :deep(.last-insp) {
  margin-top: -2px;
  line-height: 1.05;
}
.history-mix {
  margin: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  font-weight: 450;
  line-height: 1.2;
  color: #7a8793;
}
.history-mix b {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #5a6a76;
}
.row-link {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11px; font-weight: 650; color: #059669; text-decoration: none; line-height: 1.2;
}
.row-link:hover { text-decoration: underline; }
.row-tools :deep(button:not(.share-item)) {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; min-width: 22px; min-height: 0;
  padding: 0; border: 0; background: transparent; color: #126c61; cursor: pointer;
  box-shadow: none; flex: none;
}
.row-tools :deep(> button:first-child) {
  width: 16px; height: 16px; min-width: 16px; justify-content: flex-start;
}
.row-tools :deep(button:not(.share-item):hover) { background: #e7f3f1; border-radius: 6px; box-shadow: none; }
.row-tools :deep(.share-menu) { position: relative; flex: none; }
.row-tools :deep(.share-pop) {
  position: absolute; left: 0; bottom: calc(100% + 4px); z-index: 6;
  min-width: 168px; margin: 0; padding: 4px;
  background: #fff; border: 1px solid var(--omc-line); border-radius: 10px;
  box-shadow: 0 8px 24px rgba(16, 44, 54, 0.16);
}
.row-tools :deep(.share-item) {
  display: flex; align-items: center; gap: 8px;
  width: 100%; height: auto; min-height: 0; padding: 7px 8px;
  border: 0; border-radius: 7px; background: transparent;
  color: #172b3a; font-size: 12px; font-weight: 600; text-align: left; cursor: pointer;
  box-shadow: none;
}
.row-tools :deep(.share-item:hover) { background: #e7f3f1; }
.who-name { display: flex; align-items: center; gap: 6px; width: 100%; max-width: 100%; min-width: 0; }
.rail-icon { width: 16px; height: 16px; flex: none; color: #5d7380; }
.who-name .who-open { margin-left: -4px; }
.who-names {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  flex: 1 1 0%;
  min-width: 0;
  max-width: 100%;
}
.who-copy {
  display: block;
  width: 100%;
  min-width: 0; max-width: 100%; padding: 0; border: 0; background: transparent;
  color: inherit; text-align: left; cursor: pointer;
}
.who-copy strong {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  white-space: normal;
  overflow-wrap: break-word;
  line-height: 1.25;
  cursor: pointer;
}
.who-copy:hover strong { color: #126c61; }
.who-copy.copied strong { color: #007c38; }
.who-legal {
  display: block;
  max-width: min(42rem, 100%);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #7a8793;
  font-size: 10.5px;
  font-weight: 500;
  font-style: normal;
  line-height: 1.2;
  letter-spacing: 0.01em;
}
.officers { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; max-width: 100%; min-width: 0; }
.officer {
  display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%;
  padding: 0; border: 0; background: transparent; color: #3d5564; cursor: pointer; text-align: left;
}
.officer .rail-icon { color: var(--omc-num-drivers); }
.officer-n {
  flex: none; min-width: 14px; height: 14px; border-radius: 999px;
  background: #e7f0fa; color: var(--omc-num-drivers); font-size: 9px; font-weight: 750; line-height: 14px; text-align: center;
}
.officer-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 650; color: var(--omc-num-drivers); }
.officer:hover .officer-name,
.officer:hover .rail-icon { color: #143f96; }
.officer.copied .officer-name { color: #007c38; }
.who-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; min-width: 22px; min-height: 0; flex: none;
  padding: 0; border: 0; border-radius: 6px; background: transparent; color: #3d5564; cursor: pointer;
}
.who-icon:hover { background: #e7f3f1; color: #126c61; }
.who-open svg { transition: transform .15s ease; }
.crow.open .who-open svg { transform: rotate(180deg); }
.who {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin-top: 1px;
  overflow: hidden;
  user-select: text;
  background: none;
  border: 0;
  padding: 0;
  cursor: text;
  text-align: left;
}
.who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; font-size: 11px; color: #64748b; }
.who strong { font-size: 13px; color: #0f172a; cursor: pointer; }
.pills { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; max-width: 100%; }
.pill { font-size: 10px; font-weight: 750; letter-spacing: 0.01em; line-height: 1.2; padding: 1px 5px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
.pill.carrier { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
.pill.scope { background: #f4f7f8; color: #243b46; border-color: #d5e0e6; }
.pill.scope.inter { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
.pill.broker { background: #eff6ff; color: #1e3a8a; border-color: #bfdbfe; }
.pill.ins { background: #f8fafc; color: #334155; border-color: #e2e8f0; font-variant-numeric: tabular-nums; }
.omc-trophy { display: inline-flex; align-items: center; gap: 4px; height: 16px; padding: 0 5px 0 3px; border: 0; border-radius: 999px; background: #d4e06a; color: #24300a; font-size: 9px; font-weight: 750; letter-spacing: 0.04em; line-height: 16px; white-space: nowrap; cursor: pointer; }
.pulse-trophy { flex: none; }
.omc-avg { letter-spacing: 0.02em; }
.omc-trophy :deep(svg) { width: 14px; height: 14px; flex: none; }
.who :deep(.carrier-oos-badge) { padding: 1px 5px; border-radius: 999px; font-size: 10px; gap: 3px; }
.who :deep(.carrier-oos-badge svg) { width: 11px; height: 11px; }
.who :deep(.last-insp) { max-width: none; }
.row-pulse { min-width: 0; min-height: 70px; display: flex; flex-direction: column; gap: 4px; }
.row-pulse :deep(.inspection-pulse) { border-top: 0; background: transparent; padding: 0; }
.pulse-scores { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.pulse-market {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
}
.pulse-market .omc-n {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  font-size: 12px;
  font-weight: 750;
  line-height: 16px;
  padding: 0 3px;
  border-radius: 4px;
}
.pulse-market .omc-n.clean { color: #14532d; background: #cfe6b8; }
.pulse-market .omc-n.marked { color: #9f1239; background: #f6e4e6; }
.pulse-market .omc-n.same { color: #334155; background: #e2e8f0; }
.pulse-market .omc-n.none { color: #64748b; background: transparent; }
.pulse-market .omc-pair { display: inline-flex; align-items: center; gap: 2px; }
.pulse-market .omc-fig { font-variant-numeric: tabular-nums; }
.row-pulse .omc-basics {
  display: flex;
  gap: 2px;
  width: 100%;
  min-width: 0;
}
.row-pulse .omc-basic {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.05;
  font-size: 9px;
  color: #334155;
  background: #e2e8f0;
  border-radius: 2px;
  padding: 1px 0;
}
.row-pulse .omc-basic b { font-weight: 650; font-size: 8px; }
.row-pulse .omc-basic-top { display: flex; align-items: center; gap: 1px; }
.row-pulse .omc-basic-top :deep(svg),
.row-pulse .omc-basic-top :deep(.stat-glyph) { width: 14px; height: 14px; flex: none; }
.row-pulse .omc-basic.clean { color: #14532d; background: #cfe6b8; }
.row-pulse .omc-basic.marked { color: #9f1239; background: #f6e4e6; }
.row-pulse .omc-basic.same { color: #334155; background: #e2e8f0; }
.row-pulse .omc-basic.none { color: #64748b; background: transparent; }
.stack { display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 3px; min-width: 0; }
.cell { overflow: hidden; display: flex; align-items: center; gap: 4px; min-width: 0; }
.cell :deep(.ec-addr-text) {
  display: flex !important;
  flex-direction: column !important;
  white-space: normal !important;
  overflow: hidden !important;
  text-overflow: clip !important;
  gap: 1px;
}
.cell :deep(.ec-addr-street),
.cell :deep(.ec-addr-locality) {
  display: block !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  line-height: 1.25 !important;
}
.cell :deep(.ec-addr-locality) {
  font-size: 12px !important;
  font-weight: 600 !important;
  color: #3d5562 !important;
}
.cell :deep(.ec-addr-locality)::before { content: none !important; }
@container desk (max-width: 720px) {
  .facts .cell.phone :deep(.ec-chip-wrapper),
  .facts .cell.email :deep(.ec-chip-wrapper),
  .facts .cell.phone :deep(.ec-chip),
  .facts .cell.email :deep(.ec-chip),
  .facts .cell.phone :deep(.ec-val),
  .facts .cell.email :deep(.ec-val) {
    flex-shrink: 0 !important;
    min-width: max-content !important;
    max-width: none !important;
    overflow: visible !important;
    text-overflow: clip !important;
  }
}
@container desk (max-width: 480px) {
  .who strong { font-size: 12px; line-height: 1.25; }
  .officer-name { white-space: normal; overflow: visible; text-overflow: clip; }
  .facts .cell.phone,
  .facts .cell.email {
    flex: 1 1 100%;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
  .facts .cell.phone :deep(.ec-chip-wrapper),
  .facts .cell.email :deep(.ec-chip-wrapper),
  .facts .cell.phone :deep(.ec-chip),
  .facts .cell.email :deep(.ec-chip) {
    flex-shrink: 1 !important;
    min-width: 0 !important;
    max-width: 100% !important;
    height: auto !important;
    white-space: normal !important;
    overflow: hidden !important;
  }
  .facts .cell.phone :deep(.ec-val),
  .facts .cell.email :deep(.ec-val) {
    font-size: 11px !important;
    white-space: normal !important;
    overflow-wrap: anywhere;
    text-overflow: clip !important;
    line-height: 1.3 !important;
  }
}
.stack :deep(.ec-phone) { height: 24px !important; font-size: 13.5px !important; }
.stack :deep(.ec-phone .ec-val) { font-size: 13.5px !important; letter-spacing: 0.01em; }
.cell :deep(.ec-chip-wrapper),
.cell :deep(.ec-addr-card) {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
  width: auto !important;
  max-width: 100%;
}
.cell:has(.more) :deep(.ec-chip-wrapper),
.cell:has(.more) :deep(.ec-addr-card) { max-width: calc(100% - 26px); }
.cell :deep(.ec-chip) { flex-shrink: 1 !important; min-width: 0; max-width: 100%; }
.cell :deep(.ec-action-btn),
.cell :deep(.ec-action-group) {
  position: absolute;
  right: 1px;
  top: 50%;
  margin-top: -7px;
  min-width: 0 !important;
  width: auto !important;
}
.cell :deep(.ec-action-btn) { width: 14px !important; height: 14px !important; }
.cell :deep(.ec-action-group .ec-action-btn) { position: static; margin-top: 0; }
.more {
  border: 1px solid var(--omc-warn-line);
  background: var(--omc-warn-bg);
  color: var(--omc-warn);
  font-size: 10px;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  cursor: pointer;
  height: 16px;
  min-width: 0;
  padding: 0 4px;
  border-radius: 999px;
  white-space: nowrap;
  flex: none;
}
</style>
