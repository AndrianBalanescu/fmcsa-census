<script setup lang="ts">
import { ref, computed } from 'vue'
import { Copy, Check, AlertCircle } from 'lucide-vue-next'
import InfoTooltip from '~/components/InfoTooltip.vue'
import { highlightMatch } from '~/composables/useCarrierPresentation'

const props = withDefaults(defineProps<{
  label: string
  value?: string | number | null
  tooltip?: string
  tooltipTitle?: string
  mono?: boolean
  bold?: boolean
  emptyLabel?: string
  variant?: 'default' | 'accent' | 'warning' | 'danger' | 'success' | 'muted'
  layout?: 'stacked' | 'row'
  copyable?: boolean
  highlightQuery?: string
  subtext?: string
  badge?: string
  badgeVariant?: 'default' | 'emerald' | 'amber' | 'rose' | 'blue'
}>(), {
  value: undefined,
  tooltip: '',
  tooltipTitle: '',
  mono: false,
  bold: false,
  emptyLabel: '—',
  variant: 'default',
  layout: 'stacked',
  copyable: false,
  highlightQuery: '',
  subtext: '',
  badge: '',
  badgeVariant: 'default'
})

const copied = ref(false)
const copyError = ref(false)

const isValuePresent = computed(() => {
  return props.value !== undefined && props.value !== null && String(props.value).trim() !== ''
})

const displayValue = computed(() => {
  if (!isValuePresent.value) return props.emptyLabel
  return String(props.value)
})

const highlightedHtml = computed(() => {
  if (!isValuePresent.value) return ''
  return highlightMatch(displayValue.value, props.highlightQuery)
})

const valueColorClass = computed(() => {
  if (!isValuePresent.value) return 'text-slate-400 italic'
  switch (props.variant) {
    case 'accent':
      return 'text-emerald-700'
    case 'success':
      return 'text-emerald-600'
    case 'warning':
      return 'text-amber-700 font-semibold'
    case 'danger':
      return 'text-rose-700 font-bold'
    case 'muted':
      return 'text-slate-500'
    default:
      return 'text-slate-800'
  }
})

const badgeClass = computed(() => {
  switch (props.badgeVariant) {
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    case 'amber':
      return 'bg-amber-50 text-amber-700 border-amber-200'
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200'
    case 'blue':
      return 'bg-blue-50 text-blue-700 border-blue-200'
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200'
  }
})

async function copyValue() {
  if (!isValuePresent.value) return
  try {
    await navigator.clipboard.writeText(String(props.value))
    copied.value = true
    copyError.value = false
    setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    copyError.value = true
    copied.value = false
    setTimeout(() => {
      copyError.value = false
    }, 2000)
  }
}
</script>

<template>
  <div
    class="carrier-field group text-xs min-w-0"
    :class="[
      layout === 'row' ? 'flex items-baseline justify-between gap-2 py-0.5' : 'flex flex-col gap-0.5'
    ]"
  >
    <!-- Label Header -->
    <div class="flex items-center gap-1 min-w-0 flex-wrap">
      <slot name="icon" />
      <span class="text-[10px] uppercase font-semibold tracking-wide text-slate-400 select-none truncate">
        <slot name="label">{{ label }}</slot>
      </span>

      <!-- Optional Badge -->
      <span
        v-if="badge"
        class="text-[9px] font-semibold px-1 py-0.2 rounded border uppercase font-mono tracking-normal leading-none"
        :class="badgeClass"
      >
        {{ badge }}
      </span>

      <!-- Info Tooltip (Never clipped by contain: content) -->
      <InfoTooltip
        v-if="tooltip"
        :text="tooltip"
        :title="tooltipTitle || label"
        align="left"
        class="shrink-0"
      />
    </div>

    <!-- Value Display Area -->
    <div
      class="min-w-0 flex items-center gap-1.5 leading-snug"
      :class="[
        layout === 'row' ? 'text-right justify-end' : '',
        valueColorClass,
        mono ? 'font-mono' : '',
        bold ? 'font-bold' : 'font-medium'
      ]"
    >
      <slot>
        <span
          v-if="highlightQuery && isValuePresent"
          class="break-words"
          v-html="highlightedHtml"
        />
        <span v-else class="break-words">
          {{ displayValue }}
        </span>
      </slot>

      <!-- Quick Copy Button (only when copyable & value present) -->
      <button
        v-if="copyable && isValuePresent"
        type="button"
        class="inline-flex items-center justify-center p-0.5 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer shrink-0"
        :title="copyError ? 'Copy failed' : `Copy ${label}`"
        :aria-label="copyError ? 'Copy failed' : `Copy ${label}`"
        @click.stop="copyValue"
      >
        <Check v-if="copied" class="w-3 h-3 text-emerald-600" />
        <AlertCircle v-else-if="copyError" class="w-3 h-3 text-rose-600" />
        <Copy v-else class="w-3 h-3" />
      </button>

      <span v-if="copyError" class="text-[10px] text-rose-600 font-normal">Copy failed</span>

      <slot name="actions" />
    </div>

    <!-- Subtext note if present -->
    <div v-if="subtext" class="text-[10px] text-slate-400 leading-tight mt-0.5">
      {{ subtext }}
    </div>
  </div>
</template>
