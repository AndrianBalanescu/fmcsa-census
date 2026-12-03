<script setup lang="ts">
/**
 * PillTag — one-tone inline state pill.
 *
 * Dense replacement for stacked "label: value" rows where the value is a state
 * (authority filing, insurance flag, biennial status). Tone is the caller's
 * decision; 'muted' exists so absence ("Not on filing") can be styled as
 * absence — never as a red negative.
 */
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  label: string
  tone?: 'ok' | 'warn' | 'bad' | 'muted' | 'info'
  tooltip?: string
  dot?: boolean
}>(), {
  tone: 'muted',
  tooltip: '',
  dot: false
})

const toneClass = computed(() => {
  switch (props.tone) {
    case 'ok': return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    case 'warn': return 'bg-amber-50 text-amber-700 border-amber-200'
    case 'bad': return 'bg-rose-50 text-rose-700 border-rose-200'
    case 'info': return 'bg-sky-50 text-sky-700 border-sky-200'
    default: return 'bg-slate-100 text-slate-500 border-slate-200'
  }
})

const dotClass = computed(() => {
  switch (props.tone) {
    case 'ok': return 'bg-emerald-500'
    case 'warn': return 'bg-amber-500'
    case 'bad': return 'bg-rose-500'
    case 'info': return 'bg-sky-500'
    default: return 'bg-slate-400'
  }
})
</script>

<template>
  <span
    class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[9.5px] font-semibold leading-none whitespace-nowrap"
    :class="toneClass"
    :title="tooltip || undefined"
  >
    <i v-if="dot" class="w-1.5 h-1.5 rounded-full shrink-0" :class="dotClass" />
    {{ label }}
  </span>
</template>
