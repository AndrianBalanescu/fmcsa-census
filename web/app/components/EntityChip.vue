<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  Building2,
  Check,
  Compass,
  AlertTriangle,
  Copy,
  ExternalLink,
  Gauge,
  Mail,
  MapPin,
  Phone,
  Scale
} from 'lucide-vue-next'
import { siteUrl } from '~/composables/useSiteUrl'
import { navigateTo } from '#imports'
import { googleMapsSearchUrl } from '~/utils/googleLinks'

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
}>(), {
  dot: null,
  mc: null,
  state: null,
  href: null,
  tooltip: '',
  subtext: '',
  compact: false,
  interactive: true,
  navigate: true
})

const emit = defineEmits<{
  (e: 'select-state', state: string): void
}>()

const copied = ref(false)
const copyError = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

function clearCopyTimer() {
  if (copyTimer !== null) {
    clearTimeout(copyTimer)
    copyTimer = null
  }
}

function armCopyTimer() {
  clearCopyTimer()
  copyTimer = setTimeout(() => {
    copied.value = false
    copyError.value = false
    copyTimer = null
  }, 1600)
}

onBeforeUnmount(() => {
  clearCopyTimer()
})

function copyToClipboard(text: string, e?: MouseEvent) {
  if (e) e.stopPropagation()
  copyError.value = false
  if (!navigator?.clipboard) {
    copyError.value = true
    armCopyTimer()
    return
  }
  navigator.clipboard.writeText(text).then(() => {
    copied.value = true
    armCopyTimer()
  }).catch(() => {
    copyError.value = true
    armCopyTimer()
  })
}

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
  if (props.kind === 'dot') return siteUrl(`?dot=${props.value}`)
  if (props.kind === 'mc') {
    return props.dot ? siteUrl(`?dot=${props.dot}`) : siteUrl(`?mc=${props.value}`)
  }
  if (props.kind === 'company' && props.dot) return siteUrl(`?dot=${props.dot}`)
  if (props.kind === 'phone') {
    const digits = String(props.value).replace(/\D/g, '')
    const cleanDigits = (digits.length === 11 && digits.startsWith('1')) ? digits.slice(1) : digits
    return siteUrl(`?group=phone&key=${encodeURIComponent(cleanDigits)}`)
  }
  if (props.kind === 'email') return siteUrl(`?group=email&key=${encodeURIComponent(String(props.value).trim().toLowerCase())}`)
  if (props.kind === 'address') return siteUrl(`?group=address&key=${encodeURIComponent(String(props.value).trim().toUpperCase())}`)
  return null
})

const resolvedTooltip = computed(() => {
  if (props.tooltip) return props.tooltip
  const valStr = String(props.value)
  switch (props.kind) {
    case 'dot':
      return `USDOT #${valStr} (Federal MCMIS az4n-8mr2) · Click to view carrier details`
    case 'mc':
      return `MC-${valStr} (FMCSA Operating Authority 6eyk-hxee) · Click to view carrier details`
    case 'company':
      return `${valStr}${props.dot ? ` · USDOT ${props.dot}` : ''}${props.mc ? ` · MC-${props.mc}` : ''}${props.subtext ? ` · ${props.subtext}` : ''}`
    case 'phone':
      return `Shared phone ${valStr} · Click to filter carriers`
    case 'email':
      return `Shared email ${valStr} · Click to filter carriers`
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

const displayLabel = computed(() => {
  const v = String(props.value)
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
    <MapPin :size="10.5" class="ec-icon" />
    <span class="ec-val">{{ displayLabel }}</span>
  </button>

  <!-- Big Bold Number Chips (USDOT & MC) - NEUMORPHIC SHADOW, NO HARSH BORDER -->
  <component
    :is="resolvedHref ? 'a' : 'span'"
    v-else-if="kind === 'dot' || kind === 'mc'"
    :href="resolvedHref || undefined"
    class="ec-num-badge"
    :class="[`ec-${kind}`, { 'ec-compact': compact, 'ec-clickable': !!resolvedHref }]"
    :title="resolvedTooltip"
    @click="handleLinkClick"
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
    <span class="ec-num-val">{{ displayLabel }}</span>
  </component>

  <!-- One-line address: street and locality read together; copy and maps stay at the end -->
  <div
    v-else-if="kind === 'address' && parsedAddress"
    class="ec-addr-card"
    :class="{ 'ec-compact': compact }"
    :title="resolvedTooltip"
  >
    <component
      :is="resolvedHref ? 'a' : 'div'"
      :href="resolvedHref || undefined"
      class="ec-addr-main-link"
      @click="handleLinkClick"
    >
      <MapPin :size="14" class="ec-icon" />
      <span class="ec-addr-street">{{ parsedAddress.street }}<template v-if="parsedAddress.cityStateZip">, {{ parsedAddress.cityStateZip }}</template></span>
    </component>

    <div class="ec-action-group">
        <!-- Copy Full Address -->
        <button
          type="button"
          class="ec-action-btn"
          :title="copied ? 'Copied address!' : 'Copy address to clipboard'"
          @click.stop="copyToClipboard(parsedAddress.fullQuery, $event)"
        >
          <Check v-if="copied" :size="10.5" class="text-emerald" />
          <AlertTriangle v-else-if="copyError" :size="10.5" class="ec-copy-error" />
          <Copy v-else :size="9" />
        </button>
        <span v-if="copyError" class="ec-sr-only" role="status">Copy to clipboard failed</span>

        <!-- Google Maps Quicklink -->
        <a
          v-if="gmapsUrl"
          :href="gmapsUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="ec-action-btn ec-gmaps-btn"
          title="Open address in Google Maps"
          @click.stop
        >
          <ExternalLink :size="9" />
        </a>
    </div>
  </div>

  <!-- Linkable Entity Chip (Shared Phone/Email) with inline Micro-Copy Button -->
  <div
    v-else-if="(resolvedHref || !navigate) && (kind === 'phone' || kind === 'email')"
    class="ec-chip-wrapper"
  >
    <component
      :is="resolvedHref ? 'a' : 'span'"
      :href="resolvedHref || undefined"
      class="ec-chip"
      :class="[`ec-${kind}`, { 'ec-compact': compact }]"
      :title="resolvedTooltip"
      @click="handleLinkClick"
    >
      <Phone v-if="kind === 'phone'" :size="compact ? 11.5 : 15" class="ec-icon" />
      <Mail v-else-if="kind === 'email'" :size="compact ? 11.5 : 15" class="ec-icon" />
      <span class="ec-val">{{ displayLabel }}</span>
    </component>

    <!-- Quick Copy Action Button -->
    <button
      type="button"
      class="ec-action-btn ec-copy-btn"
      :title="copied ? 'Copied!' : `Copy ${kind}`"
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
    <MapPin v-else-if="kind === 'state'" :size="10.5" class="ec-icon" />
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

/* BIG BOLD NUMBER BADGE WITH VERTICAL RIBBON LABEL - NEUMORPHIC SHADOW, NO HARSH BORDER */
.ec-num-badge {
  display: inline-flex !important;
  flex-direction: row !important;
  align-items: stretch !important;
  flex-shrink: 0 !important;
  border-radius: 6px !important;
  overflow: hidden !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace !important;
  font-variant-numeric: tabular-nums !important;
  line-height: 1 !important;
  text-decoration: none !important;
  white-space: nowrap !important;
  vertical-align: middle !important;
  border: 0 !important; /* Borderless */
  box-shadow: 0 1px 3px rgba(15, 35, 48, 0.07), 0 0.5px 1.5px rgba(0, 0, 0, 0.04) !important;
  transition: all 0.14s cubic-bezier(0.16, 1, 0.3, 1) !important;
  height: 26px !important;
  box-sizing: border-box !important;
}
.ec-num-badge.ec-compact {
  border-radius: 5px !important;
  height: 22px !important;
}

/* Vertical ribbon cap on the left */
.ec-vlabel {
  display: inline-flex !important;
  flex-direction: column !important;
  justify-content: center !important;
  align-items: center !important;
  padding: 2px 4.5px !important;
  font-size: 8px !important;
  font-weight: 850 !important;
  letter-spacing: -0.02em !important;
  line-height: 0.95 !important;
  text-transform: uppercase !important;
  user-select: none !important;
  flex-shrink: 0 !important;
  height: 100% !important;
  box-sizing: border-box !important;
}
.ec-vlabel > span {
  display: block !important;
  line-height: 0.95 !important;
  font-size: 7.5px !important;
  margin: 0 !important;
  padding: 0 !important;
}
.ec-num-badge.ec-compact .ec-vlabel {
  font-size: 7px !important;
  padding: 1px 3.5px !important;
}
.ec-num-badge.ec-compact .ec-vlabel > span {
  font-size: 7px !important;
}

/* Big, centered horizontal number */
.ec-num-val {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  font-size: 14px !important;
  font-weight: 800 !important;
  letter-spacing: -0.01em !important;
  padding: 2px 7.5px !important;
  white-space: nowrap !important;
  line-height: 1 !important;
  height: 100% !important;
  box-sizing: border-box !important;
}
.ec-num-badge.ec-compact .ec-num-val {
  font-size: 12.5px !important;
  font-weight: 800 !important;
  padding: 1.5px 6px !important;
}

/* USDOT Number — Soft Mint Low-Res Tint */
.ec-dot {
  background: #f2f9f6 !important;
  color: #114238 !important;
}
.ec-dot .ec-vlabel {
  background: #d8ece4 !important;
  color: #0b5043 !important;
}
.ec-dot.ec-clickable:hover {
  background: #e5f4ee !important;
  color: #08382f !important;
  box-shadow: 0 3px 8px rgba(11, 80, 67, 0.12) !important;
  transform: translateY(-1px) !important;
}

/* MC Number — Soft Periwinkle / Slate Tint */
.ec-mc {
  background: #f4f6fc !important;
  color: #242e58 !important;
}
.ec-mc .ec-vlabel {
  background: #dfe4f5 !important;
  color: #2c3866 !important;
}
.ec-mc.ec-clickable:hover {
  background: #e8ecf8 !important;
  color: #1a2244 !important;
  box-shadow: 0 3px 8px rgba(36, 46, 88, 0.12) !important;
  transform: translateY(-1px) !important;
}

/* Address reads as one line: street, then locality, actions at the end. */
.ec-addr-card {
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  gap: 8px !important;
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
.ec-addr-main-link:hover .ec-addr-street {
  color: #087568 !important;
}
.ec-addr-card .ec-icon {
  color: #3b716b !important;
  opacity: 1 !important;
  margin-top: 2px !important;
}
.ec-addr-street {
  font-size: 14.5px !important;
  font-weight: 650 !important;
  color: #182633 !important;
  line-height: 1.35 !important;
  white-space: normal !important;
}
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
  color: #64748b !important;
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
  color: #0f172a !important;
}
.ec-gmaps-btn:hover {
  background: transparent !important;
  color: #1e40af !important;
}
.ec-copy-btn {
  width: 14px !important;
  height: 14px !important;
}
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
  background: #f8fafc !important;
  color: #122836 !important;
  font-weight: 700 !important;
}
a.ec-company:hover {
  background: #f1f5f9 !important;
  color: #087568 !important;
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
  background: #087568 !important;
  color: #ffffff !important;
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
  color: #ffffff !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
}
.ec-lvl-1 { background: #0c5750 !important; }
.ec-lvl-2 { background: #2563eb !important; }
.ec-lvl-3 { background: #4f46e5 !important; }
.ec-lvl-5 { background: #0d9488 !important; }
.ec-lvl-6 { background: #d97706 !important; }

/* Source Office */
.ec-office {
  background: #f8fafc !important;
  color: #1e293b !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
  font-weight: 700 !important;
}
</style>
