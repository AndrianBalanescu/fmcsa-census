<script setup lang="ts">
import { computed } from 'vue'
import { useCopyFlash } from '~/composables/useCopyFlash'
import {
  Building2,
  Check,
  Compass,
  AlertTriangle,
  Copy,
  Gauge,
  Mail,
  Phone,
  Scale
} from 'lucide-vue-next'
import MapsMark from '~/components/MapsMark.vue'
import { siteHref } from '~/composables/useSiteUrl'
import { navigateTo } from '#imports'
import { googleMapsSearchUrl } from '~/utils/googleLinks'
import { highlightMatch } from '~/composables/useCarrierPresentation'

const props = withDefaults(defineProps<{
  kind: 'dot' | 'mc' | 'company' | 'phone' | 'email' | 'address' | 'state' | 'facility' | 'level' | 'office'
  value: string | number
  dot?: number | null
  mc?: number | null
  state?: string | null
  href?: string | null
  tooltip?: string
  subtext?: string
  compact?: boolean
  interactive?: boolean
  /** When false the chip stays put. Copy still works. A group search is a separate control. */
  navigate?: boolean
  query?: string
}>(), {
  dot: null,
  mc: null,
  state: null,
  href: null,
  tooltip: '',
  subtext: '',
  compact: false,
  interactive: true,
  navigate: true,
  query: ''
})

const emit = defineEmits<{
  (e: 'select-state', state: string): void
}>()

const { copied, copyError, copy: copyToClipboard, label: flashLabel, title: flashTitle } = useCopyFlash()

const LEVEL_INFO: Record<string, { short: string; full: string }> = {
  '1': { short: 'L1 Full', full: 'Level 1: North American Standard Full Inspection (Vehicle + Driver + Brakes)' },
  '2': { short: 'L2 Walk', full: 'Level 2: Walk-Around Driver & Vehicle Inspection' },
  '3': { short: 'L3 Driver', full: 'Level 3: Driver-Only Credential & ELD Inspection' },
  '4': { short: 'L4 Study', full: 'Level 4: Special Study / One-Time Examination' },
  '5': { short: 'L5 Vehicle', full: 'Level 5: Vehicle-Only Inspection (terminal/site)' },
  '6': { short: 'L6 Rad', full: 'Level 6: Enhanced NAS Radioactive Hazmat Inspection' }
}

const parsedAddress = computed(() => {
  if (props.kind !== 'address') return null
  const raw = String(props.value || '').trim()
  if (raw.includes('|')) {
    const parts = raw.split('|').map(s => s.trim())
    const city = parts[1] || ''
    const stateZip = [parts[2], parts[3]].filter(Boolean).join(' ')
    const locality = [city, stateZip].filter(Boolean).join(', ')
    return {
      street: parts[0] || '',
      cityStateZip: [locality, parts[4] || ''].filter(Boolean).join(' · '),
      fullQuery: parts.filter(Boolean).join(', ')
    }
  }
  if (raw.includes(',')) {
    const parts = raw.split(',').map(s => s.trim())
    return {
      street: parts[0] || '',
      cityStateZip: parts.slice(1).join(', '),
      fullQuery: raw
    }
  }
  return { street: raw, cityStateZip: '', fullQuery: raw }
})

const gmapsUrl = computed(() => {
  if (props.kind !== 'address' || !parsedAddress.value) return null
  return googleMapsSearchUrl(parsedAddress.value.fullQuery || String(props.value))
})

const resolvedHref = computed(() => {
  if (!props.interactive || !props.navigate) return null
  if (props.href) return props.href
  if (props.kind === 'dot') return siteHref(`?dot=${props.value}`)
  if (props.kind === 'mc') {
    return props.dot ? siteHref(`?dot=${props.dot}`) : siteHref(`?mc=${props.value}`)
  }
  if (props.kind === 'company' && props.dot) return siteHref(`?dot=${props.dot}`)
  if (props.kind === 'phone') {
    const digits = String(props.value).replace(/\D/g, '')
    const cleanDigits = (digits.length === 11 && digits.startsWith('1')) ? digits.slice(1) : digits
    return siteHref(`?group=phone&key=${encodeURIComponent(cleanDigits)}`)
  }
  if (props.kind === 'email') return siteHref(`?group=email&key=${encodeURIComponent(String(props.value).trim().toLowerCase())}`)
  if (props.kind === 'address') return siteHref(`?group=address&key=${encodeURIComponent(String(props.value).trim().toUpperCase())}`)
  return null
})

const addressHref = computed(() => {
  if (props.kind !== 'address') return null
  return resolvedHref.value || gmapsUrl.value
})

const addressOpensMaps = computed(() => props.kind === 'address' && !resolvedHref.value && !!gmapsUrl.value)

const resolvedTooltip = computed(() => {
  if (props.tooltip) return props.tooltip
  const valStr = String(props.value)
  switch (props.kind) {
    case 'dot':
      return `USDOT #${valStr} (Federal MCMIS az4n-8mr2)`
    case 'mc':
      return `MC-${valStr} (FMCSA Operating Authority 6eyk-hxee)`
    case 'company':
      return `${valStr}${props.dot ? ` · USDOT ${props.dot}` : ''}${props.mc ? ` · MC-${props.mc}` : ''}${props.subtext ? ` · ${props.subtext}` : ''}`
    case 'phone':
      return `Shared phone ${valStr} · Click to filter carriers`
    case 'email':
      return 'Shared email · Click to filter carriers'
    case 'address':
      return `Shared address: ${valStr} · Click to filter carriers`
    case 'state':
      return `State / Jurisdiction ${valStr}`
    case 'facility':
      return valStr === 'F'
        ? 'Fixed Scale / Weigh Station (INSP_FACILITY = F)'
        : valStr === 'R'
          ? 'Roadside Patrol (INSP_FACILITY = R)'
          : `Facility: ${valStr}`
    case 'level':
      return LEVEL_INFO[valStr]?.full || `Inspection Level ${valStr}`
    case 'office':
      return `FMCSA Source Office ${valStr}${props.subtext ? ` · ${props.subtext}` : ''}`
    default:
      return valStr
  }
})

function phoneLabel(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`
  if (digits.length === 11 && digits.startsWith('1')) {
    return `${digits[0]}-${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`
  }
  return raw
}

const displayLabel = computed(() => {
  const v = String(props.value)
  if (props.kind === 'phone') return phoneLabel(v)
  if (props.kind === 'facility') {
    return props.compact ? v : (v === 'F' ? 'Scale (F)' : v === 'R' ? 'Roadside (R)' : v)
  }
  if (props.kind === 'level') {
    return props.compact ? `L${v}` : (LEVEL_INFO[v]?.short || `L${v}`)
  }
  return v
})

function onStateClick() {
  if (props.kind === 'state' && props.interactive) {
    emit('select-state', String(props.value))
  }
}

function onAddressClick(e: MouseEvent) {
  if (addressOpensMaps.value) return
  handleLinkClick(e)
}

function handleLinkClick(e: MouseEvent) {
  if (!props.interactive) return
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  if (resolvedHref.value) {
    e.preventDefault()
    try {
      const u = new URL(resolvedHref.value, 'http://localhost')
      const query: Record<string, string> = {}
      u.searchParams.forEach((v, k) => { query[k] = v })
      void navigateTo({ path: '/', query })
    } catch {
      window.location.href = resolvedHref.value
    }
  }
}

const chipCopies = computed(() => (props.kind === 'phone' || props.kind === 'email' || props.kind === 'dot' || props.kind === 'mc') && !resolvedHref.value)

function onContactClick(e: MouseEvent) {
  if (chipCopies.value) {
    copyToClipboard(String(props.value), e)
    return
  }
  handleLinkClick(e)
}

const contactText = computed(() => flashLabel(displayLabel.value))

const contactTitle = computed(() => {
  if (props.kind === 'email') return 'Click to copy shared email address'
  if (!chipCopies.value) return resolvedTooltip.value
  return flashTitle(`Click to copy ${props.value}`)
})
</script>

<template>
  <!-- Interactive State Button -->
  <button
    v-if="kind === 'state' && interactive"
    type="button"
    class="ec-chip ec-state"
    :class="{ 'ec-compact': compact }"
    :title="resolvedTooltip"
    @click.stop="onStateClick"
  >
    <MapsMark class="ec-icon" />
    <span class="ec-val">{{ displayLabel }}</span>
  </button>

  <!-- Big Bold Number Chips (USDOT & MC) - NEUMORPHIC SHADOW, NO HARSH BORDER -->
  <component
    :is="resolvedHref ? 'a' : 'button'"
    v-else-if="kind === 'dot' || kind === 'mc'"
    :href="resolvedHref || undefined"
    :type="resolvedHref ? undefined : 'button'"
    class="ec-num-badge"
    :class="[`ec-${kind}`, { 'ec-compact': compact, 'ec-clickable': !!resolvedHref, 'ec-copyable': chipCopies }]"
    :title="chipCopies ? contactTitle : resolvedTooltip"
    :aria-label="chipCopies ? contactTitle : undefined"
    @click="chipCopies ? onContactClick($event) : handleLinkClick($event)"
  >
    <span class="ec-vlabel" aria-hidden="true">
      <template v-if="kind === 'dot'">
        <span>D</span>
        <span>O</span>
        <span>T</span>
      </template>
      <template v-else>
        <span>M</span>
        <span>C</span>
      </template>
    </span>
    <span class="ec-num-val" v-html="highlightMatch(chipCopies ? contactText : displayLabel, copied || copyError ? '' : query)" />
  </component>

  <!-- Street on the first line. Other views keep street and locality on one line; the list stacks them. -->
  <div
    v-else-if="kind === 'address' && parsedAddress"
    class="ec-addr-card"
    :class="{ 'ec-compact': compact }"
    :title="resolvedTooltip"
  >
    <div class="ec-addr-rail">
      <a
        v-if="gmapsUrl"
        :href="gmapsUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="ec-addr-maps"
        title="Open in Google Maps"
        aria-label="Open in Google Maps"
        @click.stop
      >
        <MapsMark class="ec-pin" />
      </a>
    </div>
    <component
      :is="addressHref ? 'a' : 'div'"
      :href="addressHref || undefined"
      :target="addressOpensMaps ? '_blank' : undefined"
      :rel="addressOpensMaps ? 'noopener noreferrer' : undefined"
      class="ec-addr-main-link"
      :title="addressOpensMaps ? 'Open in Google Maps' : undefined"
      @click="onAddressClick"
    >
      <span class="ec-addr-text">
        <span class="ec-addr-street" v-html="highlightMatch(parsedAddress.street, query)" />
        <span v-if="parsedAddress.cityStateZip" class="ec-addr-locality" v-html="highlightMatch(parsedAddress.cityStateZip, query)" />
      </span>
    </component>
  </div>

  <!-- Phone and email. The whole chip copies the raw value. A linked chip still opens its search. -->
  <div
    v-else-if="(resolvedHref || !navigate) && (kind === 'phone' || kind === 'email')"
    class="ec-chip-wrapper"
  >
    <component
      :is="resolvedHref ? 'a' : 'button'"
      :href="resolvedHref || undefined"
      :type="resolvedHref ? undefined : 'button'"
      class="ec-chip"
      :class="[`ec-${kind}`, { 'ec-compact': compact, 'ec-copyable': chipCopies }]"
      :title="contactTitle"
      :aria-label="chipCopies ? contactTitle : undefined"
      @click="onContactClick"
    >
      <Phone v-if="kind === 'phone'" :size="compact ? 11.5 : 15" class="ec-icon" />
      <Mail v-else-if="kind === 'email'" :size="compact ? 11.5 : 15" class="ec-icon" />
      <ClientOnly v-if="kind === 'email'">
        <span class="ec-val" v-html="highlightMatch(contactText, copied || copyError ? '' : query)" />
        <template #fallback><span class="ec-val">Shared email</span></template>
      </ClientOnly>
      <span v-else class="ec-val" v-html="highlightMatch(contactText, copied || copyError ? '' : query)" />
    </component>

    <button
      v-if="!chipCopies"
      type="button"
      class="ec-action-btn ec-copy-btn"
      :title="copied ? 'Copied!' : (kind === 'phone' ? `Copy ${value}` : `Copy ${kind}`)"
      @click.stop="copyToClipboard(String(value), $event)"
    >
      <Check v-if="copied" :size="10" class="text-emerald" />
      <AlertTriangle v-else-if="copyError" :size="10" class="ec-copy-err" />
      <Copy v-else :size="9" />
      <span v-if="copyError" class="ec-sr-only" role="status">Copy to clipboard failed</span>
    </button>
  </div>

  <!-- Linkable Generic Entity Chip (Company, etc.) -->
  <a
    v-else-if="resolvedHref"
    :href="resolvedHref"
    class="ec-chip"
    :class="[`ec-${kind}`, { 'ec-compact': compact }]"
    :title="resolvedTooltip"
    @click="handleLinkClick"
  >
    <span class="ec-val">{{ displayLabel }}</span>
  </a>

  <!-- Non-link semantic badge (Facility, Level, Office, State) -->
  <span
    v-else
    class="ec-chip"
    :class="[
      `ec-${kind}`,
      kind === 'facility' ? (String(value) === 'F' ? 'ec-fac-fixed' : 'ec-fac-road') : '',
      kind === 'level' ? `ec-lvl-${value}` : '',
      { 'ec-compact': compact }
    ]"
    :title="resolvedTooltip"
  >
    <Scale v-if="kind === 'facility' && String(value) === 'F'" :size="11" class="ec-icon" />
    <Compass v-else-if="kind === 'facility'" :size="11" class="ec-icon" />
    <Gauge v-else-if="kind === 'level'" :size="11" class="ec-icon" />
    <Building2 v-else-if="kind === 'office'" :size="11" class="ec-icon" />
    <MapsMark v-else-if="kind === 'state'" class="ec-icon" />
    <span class="ec-val">{{ displayLabel }}</span>
  </span>
</template>

<style scoped>
/* Standard Chip - BORDERLESS WITH SUBTLE NEU-SHADOW */
.ec-chip-wrapper {
  display: inline-flex !important;
  align-items: center !important;
  gap: 3px !important;
  max-width: 100% !important;
}

.ec-chip {
  display: inline-flex !important;
  flex-direction: row !important;
  align-items: center !important;
  gap: 5px !important;
  border-radius: 6px !important;
  padding: 2.5px 8px !important;
  font-size: 12px !important;
  font-weight: 650 !important;
  line-height: 1 !important;
  text-decoration: none !important;
  white-space: nowrap !important;
  vertical-align: middle !important;
  border: 0 !important; /* No harsh borders */
  box-shadow: 0 1px 3px rgba(18, 38, 52, 0.06), 0 0.5px 1px rgba(0, 0, 0, 0.04) !important;
  transition: all 0.12s ease !important;
  box-sizing: border-box !important;
  height: 25px !important;
  flex-shrink: 0 !important;
}
.ec-chip.ec-compact {
  padding: 1.5px 6px !important;
  font-size: 11px !important;
  gap: 3.5px !important;
  height: 22px !important;
  border-radius: 5px !important;
}
.ec-icon {
  display: inline-block !important;
  flex-shrink: 0 !important;
  opacity: 0.8 !important;
  margin: 0 !important;
}
.ec-val {
  display: inline-block !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
  line-height: 1 !important;
}

/* Post sign: the DOT/MC tab is the post, a little taller than the number plate. */
.ec-num-badge {
  --ec-tab-h: 28px;
  --ec-plate-h: 24px;
  --ec-num-size: 15px;
  --ec-num-track: 0.05em;
  --ec-dot-letter: 9px;
  --ec-mc-letter: 12px;
  display: inline-flex !important;
  flex-direction: row !important;
  align-items: center !important;
  flex-shrink: 0 !important;
  border-radius: 0 !important;
  overflow: visible !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace !important;
  font-variant-numeric: tabular-nums !important;
  line-height: 1 !important;
  text-decoration: none !important;
  white-space: nowrap !important;
  vertical-align: middle !important;
  border: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  filter: drop-shadow(0 1px 1.5px rgba(15, 35, 48, 0.12));
  transition: filter 0.14s cubic-bezier(0.16, 1, 0.3, 1), transform 0.14s cubic-bezier(0.16, 1, 0.3, 1) !important;
  height: auto !important;
  box-sizing: border-box !important;
}
.ec-num-badge.ec-compact {
  --ec-tab-h: 26px;
  --ec-plate-h: 22px;
  --ec-num-size: 14.5px;
  --ec-dot-letter: 8.5px;
  --ec-mc-letter: 11px;
}

/* Vertical post. Letters fill it; the plate sits shorter, centered. */
.ec-vlabel {
  display: inline-flex !important;
  flex-direction: column !important;
  justify-content: center !important;
  align-items: center !important;
  align-self: center !important;
  padding: 1px 2px !important;
  font-weight: 850 !important;
  letter-spacing: 0 !important;
  line-height: 0.9 !important;
  text-transform: uppercase !important;
  user-select: none !important;
  flex-shrink: 0 !important;
  height: var(--ec-tab-h) !important;
  min-height: var(--ec-tab-h) !important;
  border-radius: 4px 0 0 4px !important;
  box-sizing: border-box !important;
}
.ec-vlabel > span {
  display: block !important;
  line-height: 0.9 !important;
  font-size: var(--ec-dot-letter) !important;
  margin: 0 !important;
  padding: 0 !important;
}
.ec-mc .ec-vlabel > span {
  font-size: var(--ec-mc-letter) !important;
  line-height: 0.9 !important;
}

/* Number plate — shorter than the post, digits opened up so they read. */
.ec-num-val {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  align-self: center !important;
  font-size: var(--ec-num-size) !important;
  font-weight: 800 !important;
  letter-spacing: var(--ec-num-track) !important;
  padding: 0 6px !important;
  white-space: nowrap !important;
  line-height: 1.1 !important;
  height: var(--ec-plate-h) !important;
  min-height: var(--ec-plate-h) !important;
  border-radius: 0 5px 5px 0 !important;
  box-sizing: border-box !important;
}

@media (min-width: 960px) {
  .ec-num-badge {
    --ec-tab-h: 32px;
    --ec-plate-h: 28px;
    --ec-num-size: 16px;
    --ec-num-track: 0.06em;
    --ec-dot-letter: 10px;
    --ec-mc-letter: 13.5px;
  }
  .ec-num-badge.ec-compact {
    --ec-tab-h: 30px;
    --ec-plate-h: 26px;
    --ec-num-size: 15.5px;
    --ec-num-track: 0.055em;
    --ec-dot-letter: 9.5px;
    --ec-mc-letter: 12.5px;
  }
  .ec-num-val {
    padding: 0 7px !important;
  }
}
@media (max-width: 640px) {
  .ec-num-badge,
  .ec-num-badge.ec-compact {
    --ec-tab-h: 24px;
    --ec-plate-h: 20px;
    --ec-num-size: 13.5px;
    --ec-num-track: 0.03em;
    --ec-dot-letter: 8px;
    --ec-mc-letter: 10px;
  }
  .ec-vlabel {
    padding: 1px 2px !important;
  }
  .ec-num-val {
    padding: 0 5px !important;
  }
}

/* USDOT — soft mint. Color lives on the post and the plate, not a shared slab. */
.ec-dot {
  color: #114238 !important;
}
.ec-dot .ec-vlabel {
  background: #d4ebe3 !important;
  color: #0b5043 !important;
}
.ec-dot .ec-num-val {
  background: #f2f9f6 !important;
}
.ec-dot.ec-clickable:hover {
  color: #08382f !important;
  filter: drop-shadow(0 3px 6px rgba(11, 80, 67, 0.16));
  transform: translateY(-1px) !important;
}
.ec-dot.ec-clickable:hover .ec-num-val {
  background: #e5f4ee !important;
}
.ec-dot.ec-clickable:hover .ec-vlabel {
  background: #c5e3d8 !important;
}

/* MC — soft periwinkle. */
.ec-mc {
  color: #242e58 !important;
}
.ec-mc .ec-vlabel {
  background: #d7def2 !important;
  color: #2c3866 !important;
}
.ec-mc .ec-num-val {
  background: #f4f6fc !important;
}
.ec-mc.ec-clickable:hover {
  color: #1a2244 !important;
  filter: drop-shadow(0 3px 6px rgba(36, 46, 88, 0.16));
  transform: translateY(-1px) !important;
}
.ec-mc.ec-clickable:hover .ec-num-val {
  background: #e8ecf8 !important;
}
.ec-mc.ec-clickable:hover .ec-vlabel {
  background: #c9d2ee !important;
}

/* Address reads as one line: street, then locality, actions at the end. */
.ec-addr-rail {
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 2px !important;
  flex: none !important;
}
.ec-addr-maps,
.ec-addr-copy {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 24px !important;
  height: 24px !important;
  min-width: 24px !important;
  min-height: 24px !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 4px !important;
  background: transparent !important;
  box-shadow: none !important;
  cursor: pointer !important;
  text-decoration: none !important;
  line-height: 0 !important;
}
.ec-pin { display: block; width: 15px; height: 15px; color: #7a9086; transition: transform 0.12s ease; }
.ec-addr-card:hover {
  background: #e7f6f2 !important;
  border-radius: 6px !important;
}
.ec-addr-card:hover .ec-addr-maps { background: transparent !important; }
.ec-addr-card:hover .ec-pin { color: #065f46; }
.ec-addr-card:hover .ec-addr-street,
.ec-addr-card:hover .ec-addr-locality { color: #065f46 !important; }
.ec-addr-card {
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  gap: 6px !important;
  width: 100% !important;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  border-radius: 0 !important;
  padding: 1px 0 !important;
  text-decoration: none !important;
  max-width: 100% !important;
  box-sizing: border-box !important;
}
.ec-addr-main-link {
  display: flex !important;
  align-items: flex-start !important;
  gap: 6px !important;
  flex: 1 1 auto !important;
  min-width: 0 !important;
  text-decoration: none !important;
  color: inherit !important;
  cursor: pointer !important;
}
.ec-addr-main-link:hover .ec-addr-street,
.ec-addr-main-link:hover .ec-addr-locality {
  color: #065f46 !important;
}
.ec-addr-card .ec-icon {
  color: #3b716b !important;
  opacity: 1 !important;
  margin-top: 2px !important;
}
.ec-addr-text {
  display: block !important;
  min-width: 0 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
}
.ec-addr-street {
  font-size: 14.5px !important;
  font-weight: 650 !important;
  color: #182633 !important;
  line-height: 1.35 !important;
}
.ec-addr-locality::before { content: ', '; }
.ec-addr-card.ec-compact .ec-addr-street { font-size: 13px !important; }

/* Micro Action Buttons (Copy, GMaps) */
.ec-action-group {
  display: inline-flex !important;
  align-items: center !important;
  gap: 2px !important;
  flex-shrink: 0 !important;
}
.ec-action-btn {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 14px !important;
  height: 14px !important;
  border-radius: 0 !important;
  border: 0 !important;
  background: transparent !important;
  color: var(--omc-slate-500) !important;
  cursor: pointer !important;
  padding: 0 !important;
  opacity: 0 !important;
  box-shadow: none !important;
}
.ec-chip-wrapper:hover .ec-action-btn,
.ec-addr-card:hover .ec-action-btn,
.ec-chip-wrapper:focus-within .ec-action-btn,
.ec-addr-card:focus-within .ec-action-btn {
  opacity: 1 !important;
}
.ec-action-btn:hover {
  background: transparent !important;
  color: var(--omc-slate-900) !important;
}
.ec-gmaps-btn:hover {
  background: transparent !important;
  color: #1e40af !important;
}
button.ec-num-badge {
  padding: 0 !important;
  min-width: 0 !important;
  min-height: 0 !important;
  color: inherit !important;
  cursor: pointer !important;
  font: inherit !important;
}
.ec-chip.ec-copyable, .ec-num-badge.ec-copyable { cursor: pointer !important; }
.ec-chip.ec-copyable:hover { filter: brightness(0.97); }
.text-emerald {
  color: #059669 !important;
}
.ec-copy-err {
  color: #c2703c !important;
}
.ec-copy-error {
  color: #c2703c !important;
}
.ec-sr-only {
  position: absolute !important;
  width: 1px !important;
  height: 1px !important;
  padding: 0 !important;
  margin: -1px !important;
  overflow: hidden !important;
  clip: rect(0, 0, 0, 0) !important;
  white-space: nowrap !important;
  border: 0 !important;
}

/* Company / Carrier Identity */
.ec-company {
  background: var(--omc-slate-50) !important;
  color: #122836 !important;
  font-weight: 700 !important;
}
a.ec-company:hover {
  background: #f1f5f9 !important;
  color: var(--omc-accent) !important;
  box-shadow: 0 2px 6px rgba(18, 40, 54, 0.08) !important;
}

/* Shared Phone — Muted Warm Sand Tint, No Yellow Border */
.ec-phone {
  background: #fcf9f2 !important;
  color: #6d4b19 !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
}
a.ec-phone:hover {
  background: #f7f0e1 !important;
  color: #523710 !important;
  box-shadow: 0 2px 6px rgba(109, 75, 25, 0.10) !important;
}

/* Shared Email — Soft Mist Blue Tint, No Blue Border */
.ec-email {
  background: #f3f7fa !important;
  color: #204b6b !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
}
a.ec-email:hover {
  background: #e8eff5 !important;
  color: #13344d !important;
  box-shadow: 0 2px 6px rgba(32, 75, 107, 0.10) !important;
}

/* State / Jurisdiction Pill — Clean Soft Gray/Teal Tint */
.ec-state {
  background: #f1f6f7 !important;
  color: #1b3d49 !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-weight: 750 !important;
  cursor: default !important;
}
button.ec-state {
  cursor: pointer !important;
}
button.ec-state:hover {
  background: var(--omc-accent) !important;
  color: var(--omc-surface) !important;
  box-shadow: 0 2px 6px rgba(8, 117, 104, 0.20) !important;
}

/* Facility Badges */
.ec-fac-fixed {
  background: #eef8f5 !important;
  color: #0a584e !important;
}
.ec-fac-road {
  background: #f1f5fd !important;
  color: #233e8b !important;
}

/* Level Badges */
.ec-level {
  background: #1e293b !important;
  color: var(--omc-surface) !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
}
.ec-lvl-1 { background: #0c5750 !important; }
.ec-lvl-2 { background: #2563eb !important; }
.ec-lvl-3 { background: #4f46e5 !important; }
.ec-lvl-5 { background: #0d9488 !important; }
.ec-lvl-6 { background: #d97706 !important; }

/* Phone tap targets: the compact chip and the address link keep a 24 px hit height. */
.ec-chip.ec-compact {
  min-height: 24px !important;
}
.ec-addr-main-link {
  min-height: 24px !important;
}

/* Source Office */
.ec-office {
  background: var(--omc-slate-50) !important;
  color: #1e293b !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-weight: 700 !important;
}
</style>
