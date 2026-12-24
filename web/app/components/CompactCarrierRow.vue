<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { useCopyFlash } from '~/composables/useCopyFlash'
import { observeSharedResize } from '~/composables/useSharedResize'
import { getHistoryMix, type CarrierSearchResult, type HistoryMix, type MeanFilePointPlace, type SnapshotOosMarket } from '~/composables/useDuckDB'
import EntityChip from '~/components/EntityChip.vue'
import CarrierOosBadge from '~/components/CarrierOosBadge.vue'
import LastInspPill from '~/components/LastInspPill.vue'
import InspectionPulse from '~/components/InspectionPulse.vue'
import HazmatMark from '~/components/HazmatMark.vue'
import CarrierScoreCompact from '~/components/CarrierScoreCompact.vue'
import StatColumnKey from '~/components/StatColumnKey.vue'
import StatGlyph from '~/components/StatGlyph.vue'
import UnsafeDrivingMark from '~/components/UnsafeDrivingMark.vue'
import HoursOfServiceMark from '~/components/HoursOfServiceMark.vue'
import VehicleMaintenanceMark from '~/components/VehicleMaintenanceMark.vue'
import DrugsMark from '~/components/DrugsMark.vue'
import HazmatGapMark from '~/components/HazmatGapMark.vue'
import DriverFitnessMark from '~/components/DriverFitnessMark.vue'
import { categoryCells } from '~/composables/useCategoryGaps'
import { statLabelsOn } from '~/composables/useStatLabelsFlash'
import { carrierHeadline, formatDate, formatInsurance, highlightMatch } from '~/composables/useCarrierPresentation'
import { flagLabel } from '~/composables/useFieldLabels'
import { ChevronDown, ExternalLink, User } from 'lucide-vue-next'

const { showInactiveFilings, gapLabels } = useDeskSettings()
const props = defineProps<{
  carrier: CarrierSearchResult
  vintage?: string | null
  market?: SnapshotOosMarket | null
  top?: MeanFilePointPlace | null
  open: boolean
  caps?: boolean
  query?: string
  sortColumn?: 'carrier' | 'dot' | 'mc' | 'fleet' | 'drivers' | 'cdl' | 'add_date' | 'mcs150' | 'crash' | 'safety' | 'filepoints' | 'last_insp' | null
  sortDirection?: 'asc' | 'desc'
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'open-top'): void
  (e: 'open-event', payload: { kind: 'inspection' | 'crash'; date: string }): void
  (e: 'sort', col: 'fleet' | 'drivers' | 'cdl' | 'crash' | 'safety' | 'filepoints'): void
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
  return `${parts.join(' and ')} authority is Active on the filing.`
}

function bipdPill(c: CarrierSearchResult): string {
  const raw = c.bipd_on_file
  if (raw == null || String(raw).trim() === '') return ''
  const label = formatInsurance(raw)
  return label === 'Not on filing' ? '' : label
}

const showFilingPills = (c: CarrierSearchResult) =>
  authActive(c.common_auth) || authActive(c.contract_auth) || authActive(c.broker_auth) || !!bipdPill(c) || !!c.oos_date?.trim() || (c.oos_unknown_date_orders ?? 0) > 0 || c.oos_col_present === false

function openPulseEvent(kind: 'inspection' | 'crash') {
  const raw = kind === 'inspection' ? props.carrier.last_insp_date : props.carrier.last_crash_date
  const date = formatDate(raw, '')
  if (!date) return
  emit('open-event', { kind, date })
}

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
const cats = computed(() => categoryCells(props.carrier, props.market))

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

const crowHost = ref<HTMLElement | null>(null)
const toolsHost = ref<HTMLElement | null>(null)
const pulseHost = ref<HTMLElement | null>(null)
const pulseSeen = ref(false)
const expandOnPulse = ref(false)
const expandStyle = ref<Record<string, string> | undefined>(undefined)
let pulseObserver: IntersectionObserver | undefined
let fitStops: Array<() => void> = []

function armPulse(el: HTMLElement | null) {
  pulseObserver?.disconnect()
  pulseObserver = undefined
  if (!el || pulseSeen.value) return
  pulseObserver = new IntersectionObserver((entries) => {
    if (!entries.some(entry => entry.isIntersecting)) return
    pulseSeen.value = true
    pulseObserver?.disconnect()
  }, { rootMargin: '160px' })
  pulseObserver.observe(el)
}

watch(pulseHost, () => armPulse(pulseHost.value))

function toolsNeededWidth(tools: HTMLElement): number {
  const kids = [...tools.children] as HTMLElement[]
  if (!kids.length) return 0
  const style = getComputedStyle(tools)
  const gap = Number.parseFloat(style.columnGap || style.gap || '0') || 0
  const measure = (kid: HTMLElement): number => {
    if (kid.classList.contains('insp-block') || kid.classList.contains('row-tools-left') || kid.classList.contains('row-tools-right')) {
      const last = kid.querySelector('.last-insp')
      const mix = kid.querySelector('.history-mix')
      const inner = [...kid.children] as HTMLElement[]
      const innerGap = Number.parseFloat(getComputedStyle(kid).columnGap || getComputedStyle(kid).gap || '0') || 0
      const innerWidth = inner.reduce((sum, child) => {
        if (child.classList.contains('insp-block')) {
          const childLast = child.querySelector('.last-insp')
          const childMix = child.querySelector('.history-mix')
          return sum + Math.max(childLast?.scrollWidth ?? 0, childMix?.scrollWidth ?? 0)
        }
        return sum + child.offsetWidth
      }, 0) + innerGap * Math.max(0, inner.length - 1)
      return Math.max(innerWidth, Math.max(last?.scrollWidth ?? 0, mix?.scrollWidth ?? 0))
    }
    return kid.offsetWidth
  }
  return kids.reduce((sum, kid) => sum + measure(kid), 0) + gap * (kids.length - 1)
}

function placeExpand() {
  const crow = crowHost.value
  const tools = toolsHost.value
  const pulse = pulseHost.value
  if (!crow || !tools) return
  const fits = toolsNeededWidth(tools) <= tools.clientWidth + 1
  expandOnPulse.value = !fits
  if (fits || !pulse) {
    expandStyle.value = undefined
    return
  }
  const chart = pulse.querySelector('.inspection-pulse') ?? pulse
  const crowBox = crow.getBoundingClientRect()
  const chartBox = chart.getBoundingClientRect()
  expandStyle.value = {
    position: 'absolute',
    left: `${chartBox.left - crowBox.left + chartBox.width / 2}px`,
    top: `${chartBox.top - crowBox.top + chartBox.height / 2}px`,
    transform: 'translate(-50%, -50%)',
    zIndex: '4',
  }
}

function armFit() {
  for (const stop of fitStops) stop()
  fitStops = []
  const crow = crowHost.value
  const tools = toolsHost.value
  if (!crow || !tools) {
    placeExpand()
    return
  }
  const cb = () => { placeExpand() }
  fitStops.push(observeSharedResize(crow, cb))
  fitStops.push(observeSharedResize(tools, cb))
  if (pulseHost.value) fitStops.push(observeSharedResize(pulseHost.value, cb))
  placeExpand()
}

watch([crowHost, toolsHost, pulseHost, pulseSeen, historyMix, () => props.open], () => {
  void nextTick(() => armFit())
})
onBeforeUnmount(() => {
  pulseObserver?.disconnect()
  for (const stop of fitStops) stop()
  fitStops = []
  clearTimeout(copyTimer)
})

const saferUrl = computed(() =>
  `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${props.carrier.dot}`)
const censusUrl = computed(() =>
  `https://data.transportation.gov/resource/az4n-8mr2.json?dot_number=${props.carrier.dot}`)
</script>

<template>
  <div ref="crowHost" class="crow omc-list" :class="{ open, 'expand-on-pulse': expandOnPulse }">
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
          <span v-if="authActive(carrier.broker_auth)" class="pill broker" title="Broker authority is Active on the filing.">Broker</span>
          <span v-if="bipdPill(carrier)" class="pill ins" title="BIPD amount posted on the authority filing.">{{ bipdPill(carrier) }}</span>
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
        <button v-if="shared(carrier.phone_carrier_count, carrier.insight_phone_key)" type="button" class="more" :aria-label="`${carrier.phone_carrier_count} carriers list this phone`" :title="`${carrier.phone_carrier_count} active carriers list this phone on the census filing.`" @click="emit('open-group', { type: 'phone', key: carrier.insight_phone_key! })">×{{ carrier.phone_carrier_count }}<template v-if="showInactiveFilings && carrier.phone_inactive_count != null"> · {{ carrier.phone_inactive_count }} inactive</template></button>
      </span>
      <span v-if="carrier.email" class="cell email">
        <EntityChip kind="email" compact :navigate="false" :value="carrier.email" :query="query" />
        <button v-if="shared(carrier.email_carrier_count, carrier.insight_email_key)" type="button" class="more" :aria-label="`${carrier.email_carrier_count} carriers list this email`" :title="`${carrier.email_carrier_count} active carriers list this email on the census filing.`" @click="emit('open-group', { type: 'email', key: carrier.insight_email_key! })">×{{ carrier.email_carrier_count }}<template v-if="showInactiveFilings && carrier.email_inactive_count != null"> · {{ carrier.email_inactive_count }} inactive</template></button>
      </span>
    </span>
    </div>
    <span class="cell addr" @click.stop>
      <EntityChip v-if="carrier.street || carrier.city" kind="address" compact :navigate="false" :value="addressKey(carrier)" :query="query" />
      <button v-if="shared(carrier.address_carrier_count, carrier.insight_address_key)" type="button" class="more" :aria-label="`${carrier.address_carrier_count} carriers list this address`" :title="`${carrier.address_carrier_count} active carriers list this address on the census filing.`" @click="emit('open-group', { type: 'address', key: carrier.insight_address_key! })">×{{ carrier.address_carrier_count }}<template v-if="showInactiveFilings && carrier.address_inactive_count != null"> · {{ carrier.address_inactive_count }} inactive</template></button>
    </span>
    <span class="omc-counts" @click.stop>
      <span class="counts-swap">
        <CarrierScoreCompact
          class="counts-live"
          :class="{ 'is-away': statLabelsOn }"
          :inert="statLabelsOn || undefined"
          :aria-hidden="statLabelsOn || undefined"
          :carrier="carrier"
          :market="market"
          :top="top"
          :ranks="false"
          @open-top="emit('open-top')"
        />
        <StatColumnKey
          v-if="statLabelsOn"
          class="counts-key"
          :sort-column="sortColumn"
          :sort-direction="sortDirection"
          @sort="emit('sort', $event)"
        />
      </span>
    </span>
    <span ref="pulseHost" class="row-pulse" @click.stop>
      <span class="omc-basics" :class="{ labels: statLabelsOn }" :aria-label="statLabelsOn ? 'Category labels' : gapLabels ? 'Category short labels, counts and gaps' : 'Category counts and gaps'">
        <span v-for="gap in cats" :key="gap.n" class="omc-basic" :class="[gap.tone, { labeled: statLabelsOn }]" :title="gap.title">
          <span v-if="gapLabels" class="omc-basic-short">{{ gap.short }}</span>
          <span v-else class="omc-basic-top">
            <UnsafeDrivingMark v-if="gap.n === 1" />
            <StatGlyph v-else-if="gap.n === 2" kind="crash" />
            <HoursOfServiceMark v-else-if="gap.n === 3" />
            <VehicleMaintenanceMark v-else-if="gap.n === 4" />
            <DrugsMark v-else-if="gap.n === 5" />
            <HazmatGapMark v-else-if="gap.n === 6" />
            <DriverFitnessMark v-else-if="gap.n === 7" />
          </span>
          <span class="omc-basic-n">{{ gap.countText }}</span>
          <span class="omc-basic-gap">{{ gap.text }}</span>
          <span v-if="statLabelsOn" class="omc-basic-label">{{ gap.label }}</span>
        </span>
      </span>
      <InspectionPulse v-if="pulseSeen" compact :tall="caps" :dot="carrier.dot" :last-insp="carrier.last_insp_date" :last-crash="carrier.last_crash_date" @open-event="openPulseEvent" @activate="emit('toggle')" />
    </span>
    <div ref="toolsHost" class="row-tools" @click.stop>
      <div class="row-tools-left">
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
      </div>
      <button
        type="button"
        class="omc-expand"
        :class="{ 'on-pulse': expandOnPulse }"
        :style="expandStyle"
        :aria-expanded="open"
        :aria-label="open ? 'Collapse this carrier record' : 'Open this carrier record'"
        @click="emit('toggle')"
      >
        <ChevronDown class="w-3 h-3 omc-expand-lead" />
        <span>{{ open ? 'Collapse' : 'Expand' }}</span>
        <ChevronDown class="w-3 h-3" />
      </button>
      <div class="row-tools-right">
        <a :href="saferUrl" target="_blank" rel="noopener noreferrer" class="row-link" title="Open official FMCSA SAFER carrier snapshot">SAFER <ExternalLink class="w-2.5 h-2.5" /></a>
        <a :href="censusUrl" target="_blank" rel="noopener noreferrer" class="row-link" title="Raw census JSON for this USDOT">census <ExternalLink class="w-2.5 h-2.5" /></a>
        <slot name="tools" />
      </div>
    </div>
    <slot name="sheet" />
  </div>
</template>

<style scoped>
.crow {
  position: relative;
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
.row-tools {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 2px 10px;
  width: 100%;
  min-width: 0;
  margin-top: 6px;
}
.row-tools-left,
.row-tools-right {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 2px 10px;
  min-width: 0;
}
.row-tools-left { justify-content: flex-start; }
.row-tools-right { justify-content: flex-end; }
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
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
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
.row-tools :deep(button:not(.share-item):not(.omc-expand)) {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; min-width: 22px; min-height: 0;
  padding: 0; border: 0; background: transparent; color: #126c61; cursor: pointer;
  box-shadow: none; flex: none;
}
.row-tools .omc-expand {
  justify-self: center;
  flex: none;
}
.row-tools .omc-expand.on-pulse {
  margin: 0;
}
.row-tools-left :deep(> button:first-child) {
  width: 16px; height: 16px; min-width: 16px; justify-content: flex-start;
}
.row-tools :deep(button:not(.share-item):not(.omc-expand):hover) { background: #e7f3f1; border-radius: 6px; box-shadow: none; }
.row-tools :deep(.share-menu) { position: relative; flex: none; }
.row-tools :deep(.share-pop) {
  position: absolute; left: 0; bottom: calc(100% + 4px); z-index: 6;
  min-width: 168px; margin: 0; padding: 4px;
  background: var(--omc-surface); border: 1px solid var(--omc-line); border-radius: 10px;
  box-shadow: 0 8px 24px rgba(16, 44, 54, 0.16);
}
.row-tools :deep(.share-item) {
  display: flex; align-items: center; gap: 8px;
  width: 100%; height: auto; min-height: 0; padding: 7px 8px;
  border: 0; border-radius: 7px; background: transparent;
  color: var(--omc-ink); font-size: 12px; font-weight: 600; text-align: left; cursor: pointer;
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
.who-copy.copied strong { color: var(--omc-accent-ink); }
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
.officer.copied .officer-name { color: var(--omc-accent-ink); }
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
.who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; font-size: 11px; color: var(--omc-slate-500); }
.who strong { font-size: 13px; color: var(--omc-slate-900); cursor: pointer; }
.pills { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; max-width: 100%; }
.pill { font-size: 10px; font-weight: 750; letter-spacing: 0.01em; line-height: 1.2; padding: 1px 5px; border-radius: 999px; border: 1px solid; white-space: nowrap; }
.pill.carrier { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
.pill.scope { background: #f4f7f8; color: #243b46; border-color: #d5e0e6; }
.pill.scope.inter { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
.pill.broker { background: #eff6ff; color: #1e3a8a; border-color: #bfdbfe; }
.pill.ins { background: var(--omc-slate-50); color: var(--omc-slate-700); border-color: var(--omc-slate-200); font-variant-numeric: tabular-nums; }
.omc-trophy { display: inline-flex; align-items: center; gap: 4px; height: 16px; padding: 0 5px 0 3px; border: 0; border-radius: 999px; background: #d4e06a; color: #24300a; font-size: 9px; font-weight: 750; letter-spacing: 0.04em; line-height: 16px; white-space: nowrap; cursor: pointer; }
.pulse-trophy { flex: none; }
.omc-avg { letter-spacing: 0.02em; }
.omc-trophy :deep(svg) { width: 14px; height: 14px; flex: none; }
.who :deep(.carrier-oos-badge) { padding: 1px 5px; border-radius: 999px; font-size: 10px; gap: 3px; }
.who :deep(.carrier-oos-badge svg) { width: 11px; height: 11px; }
.who :deep(.last-insp) { max-width: none; }
.row-pulse { min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 6px; }
.row-pulse:has(.inspection-pulse) { min-height: 70px; }
.row-pulse :deep(.inspection-pulse) { border-top: 0; background: transparent; padding: 0; }
.pulse-scores { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.counts-swap {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  flex: 1 1 auto;
}
.omc-counts { height: 100%; }
.counts-live { height: 100%; }
.counts-live.is-away {
  visibility: hidden;
  pointer-events: none;
}
.counts-swap :deep(.counts-key.omc-counts),
.counts-swap :deep(.omc-counts.counts-key) {
  position: absolute;
  inset: 0;
  grid-column: auto;
  grid-row: auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  max-width: none;
}
.omc-basics {
  display: flex;
  flex-wrap: nowrap;
  gap: 3px;
  width: 100%;
  min-width: 0;
}
.omc-basic {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.05;
  font-size: 9.5px;
  color: var(--omc-slate-700);
  background: var(--omc-slate-200);
  border-radius: 2px;
  padding: 1px 0;
}
.omc-basic-n,
.omc-basic-gap {
  max-width: 100%;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
  white-space: nowrap;
}
.omc-basic-gap { font-weight: 750; }
.omc-basic.labeled .omc-basic-top,
.omc-basic.labeled .omc-basic-short,
.omc-basic.labeled .omc-basic-n { visibility: hidden; }
.omc-basic-label {
  position: absolute;
  left: 1px;
  right: 1px;
  top: 1px;
  bottom: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 6.5px;
  font-weight: 750;
  line-height: 1.08;
  letter-spacing: -0.04em;
}
.omc-basic-short {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 15px;
  max-width: 100%;
  overflow: hidden;
  font-size: 6.5px;
  font-weight: 780;
  line-height: 1;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  white-space: nowrap;
}
.omc-basic-top { display: flex; align-items: center; gap: 1px; }
.omc-basic-top :deep(svg),
.omc-basic-top :deep(.stat-glyph) { width: 15px; height: 15px; flex: none; }
.omc-basic-top :deep(svg.drugs-pair) { width: 21px; }
.omc-basic.clean { color: #14532d; background: #cfe6b8; }
.omc-basic.marked { color: #9f1239; background: #f6e4e6; }
.omc-basic.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.omc-basic.none { color: var(--omc-slate-500); background: transparent; }
@container desk (max-width: 900px) {
  .omc-basic-top :deep(svg),
  .omc-basic-top :deep(.stat-glyph) { width: 15px; height: 15px; }
}
@container desk (max-width: 480px) {
  .omc-basics { gap: 1px; }
  .omc-basic { font-size: 8.5px; }
  .omc-basic-short { height: 13px; font-size: 6px; letter-spacing: 0.01em; }
  .omc-basic-top :deep(svg),
  .omc-basic-top :deep(.stat-glyph) { width: 13px; height: 13px; }
  .omc-basic-top :deep(svg.drugs-pair) { width: 18px; }
}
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
  .row-tools-left,
  .row-tools-right { flex-wrap: wrap; }
  .insp-block :deep(.last-insp) {
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }
  .history-mix { white-space: normal; }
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
  .facts .cell.email :deep(.ec-chip),
  .facts .cell.phone :deep(.ec-val),
  .facts .cell.email :deep(.ec-val) {
    flex-shrink: 1 !important;
    min-width: 0 !important;
    max-width: 100% !important;
    overflow: hidden !important;
    text-overflow: clip !important;
    white-space: normal !important;
    overflow-wrap: anywhere;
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
