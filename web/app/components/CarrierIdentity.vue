<script setup lang="ts">
import { computed } from 'vue'
import { carrierHeadline, highlightMatch } from '~/composables/useCarrierPresentation'
import EntityChip from '~/components/EntityChip.vue'

export interface CarrierIdentityProps {
  name?: string | null
  dot?: number | string | null
  mc?: number | string | null
  city?: string | null
  state?: string | null
  st?: string | null
  zip?: string | null
  location?: string | null
  dba?: string | null
  compact?: boolean
  href?: string | null
  linkName?: boolean
  showBadges?: boolean
  showLocation?: boolean
  interactiveState?: boolean
  highlightQuery?: string
  extraCount?: number | string | null
}

const props = withDefaults(defineProps<CarrierIdentityProps>(), {
  name: '',
  dot: null,
  mc: null,
  city: '',
  state: '',
  st: '',
  zip: '',
  location: '',
  dba: '',
  compact: false,
  href: null,
  linkName: true,
  showBadges: true,
  showLocation: true,
  interactiveState: false,
  highlightQuery: '',
  extraCount: null
})

const emit = defineEmits<{
  (e: 'select-state', state: string): void
  (e: 'click-name', event: MouseEvent): void
}>()

const resolvedState = computed(() => {
  const s = props.state || props.st || ''
  return s.trim().toUpperCase()
})

const headline = computed(() => carrierHeadline(props.name, props.dba))

const displayName = computed(() => {
  if (headline.value.primary) return headline.value.primary
  if (props.dot) return `USDOT #${props.dot}`
  return ''
})

const toDestination = computed(() => {
  if (props.href) return props.href
  if (props.dot) {
    return { path: '/', query: { dot: String(props.dot) } }
  }
  return null
})

const rawLocationTooltip = computed(() => {
  if (props.location && props.location.trim()) return props.location.trim()
  const locParts: string[] = []
  if (props.city && props.city.trim()) locParts.push(props.city.trim())
  if (resolvedState.value) locParts.push(resolvedState.value)
  if (props.zip && props.zip.trim()) locParts.push(props.zip.trim())
  return locParts.join(', ')
})

const displayLocationText = computed(() => {
  if (props.location && props.location.trim()) {
    let loc = props.location.trim()
    if (resolvedState.value) {
      loc = loc.replace(new RegExp(`[,·\\s]+${resolvedState.value}$`, 'i'), '').trim()
      loc = loc.replace(new RegExp(`^${resolvedState.value}[,·\\s]+`, 'i'), '').trim()
    }
    return loc
  }
  return ''
})

const hasLocation = computed(() => {
  return Boolean(
    resolvedState.value ||
    displayLocationText.value ||
    (props.city && props.city.trim()) ||
    (props.zip && props.zip.trim())
  )
})

const nameTitle = computed(() => {
  const parts: string[] = []
  if (headline.value.title) parts.push(headline.value.title.replace(/\n/g, ' · '))
  if (props.dot) parts.push(`USDOT #${props.dot}`)
  if (props.mc) parts.push(`MC-${props.mc}`)
  if (rawLocationTooltip.value) parts.push(rawLocationTooltip.value)
  return parts.join(' · ')
})
</script>

<template>
  <div class="carrier-identity" :class="{ 'carrier-identity-compact': compact }">
    <!-- Line 1: Header (prefix slot, name, extraCount, suffix slot) -->
    <div class="carrier-headline">
      <slot name="prefix" />

      <NuxtLink
        v-if="toDestination && linkName"
        :to="toDestination"
        class="carrier-name carrier-name-link"
        :title="nameTitle"
        @click="emit('click-name', $event)"
        v-html="highlightMatch(displayName, highlightQuery)"
      />
      <span
        v-else-if="displayName"
        class="carrier-name"
        :title="nameTitle"
        v-html="highlightMatch(displayName, highlightQuery)"
      />

      <span
        v-if="extraCount"
        class="carrier-extra-count"
        :title="`${extraCount} inspections at this facility`"
      >
        ×{{ extraCount }}
      </span>

      <slot name="suffix" />
    </div>

    <!-- Line 2: legal name when DBA leads the headline -->
    <div
      v-if="headline.showLegal"
      class="carrier-dba"
      :title="'Legal name on the census filing: ' + headline.legal"
    >
      Legal: <span v-html="highlightMatch(headline.legal, highlightQuery)" />
    </div>

    <!-- Line 3: Location & Badges row -->
    <div
      v-if="(showLocation && hasLocation) || (showBadges && (dot || mc || $slots.badges))"
      class="carrier-meta-row"
    >
      <!-- Badges (USDOT & MC) -->
      <div v-if="showBadges && (dot || mc || $slots.badges)" class="carrier-badges">
        <EntityChip v-if="dot" kind="dot" :value="dot" :compact="compact" />
        <EntityChip v-if="mc" kind="mc" :value="mc" :dot="dot ? Number(dot) : undefined" :compact="compact" />
        <slot name="badges" />
      </div>

      <!-- Clean Location Info -->
      <div v-if="showLocation && hasLocation" class="carrier-location" :title="rawLocationTooltip">
        <EntityChip
          v-if="resolvedState"
          kind="state"
          :value="resolvedState"
          :compact="true"
          :interactive="interactiveState"
          @select-state="emit('select-state', $event)"
        />
        <span v-if="displayLocationText" class="carrier-loc-text">
          {{ displayLocationText }}
        </span>
        <span
          v-else-if="city && city.trim()"
          class="carrier-city"
          v-html="highlightMatch(city.trim(), highlightQuery)"
        />
        <span v-if="zip && zip.trim() && !displayLocationText" class="carrier-zip">
          ({{ zip.trim() }})
        </span>
      </div>
    </div>

    <!-- Subline Slot (e.g. for CarrierInsightChips or custom additions) -->
    <slot name="subline" />
  </div>
</template>

<style scoped>
.carrier-identity {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  max-width: 100%;
}
.carrier-identity.carrier-identity-compact {
  gap: 2px;
}

.carrier-headline {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  line-height: 1.25;
}

.carrier-name {
  font-weight: 750;
  color: var(--omc-slate-900);
  font-size: 13.5px;
  line-height: 1.25;
  letter-spacing: -0.01em;
  word-break: break-word;
  transition: color 0.12s ease;
}
.carrier-identity-compact .carrier-name {
  font-size: 12.5px;
  font-weight: 700;
}

.carrier-name-link {
  text-decoration: none;
  cursor: pointer;
}
.carrier-name-link:hover {
  color: #047857;
  text-decoration: underline;
  text-decoration-color: #10b981;
  text-underline-offset: 2px;
}

.carrier-extra-count {
  display: inline-flex;
  align-items: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 750;
  color: #065f46;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  padding: 0.5px 4.5px;
  border-radius: 4px;
  line-height: 1.2;
}

.carrier-dba {
  font-size: 11px;
  color: var(--omc-slate-500);
  font-style: italic;
  line-height: 1.2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.carrier-identity-compact .carrier-dba {
  font-size: 10.5px;
}

.carrier-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 11.5px;
  line-height: 1.2;
}
.carrier-identity-compact .carrier-meta-row {
  gap: 5px;
  font-size: 11px;
}

.carrier-location {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--omc-slate-600);
  min-width: 0;
  flex-shrink: 1;
}

.carrier-loc-text,
.carrier-city {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--omc-slate-600);
}

.carrier-zip {
  color: var(--omc-slate-400);
  font-size: 10.5px;
}

.carrier-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
</style>
