<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2, XCircle, AlertCircle } from 'lucide-vue-next'
import { formatTimestamp } from '~/composables/useCarrierPresentation'

const props = withDefaults(defineProps<{
  status?: string | null
  fetchedAt?: string | null
  source?: string | null
  compact?: boolean
  size?: 'xs' | 'sm' | 'md'
}>(), {
  status: null,
  fetchedAt: null,
  source: 'FMCSA QCMobile API',
  compact: false,
  size: 'sm'
})

const isAllowed = computed(() => props.status === 'Y')
const isNotAllowed = computed(() => props.status === 'N')
const isUnverified = computed(() => !props.status || (props.status !== 'Y' && props.status !== 'N'))

const tooltipText = computed(() => {
  if (isAllowed.value) {
    const timeStr = props.fetchedAt ? ` at ${formatTimestamp(props.fetchedAt)}` : ''
    return `Verified Allowed to Operate by official ${props.source}${timeStr}`
  }
  if (isNotAllowed.value) {
    const timeStr = props.fetchedAt ? ` at ${formatTimestamp(props.fetchedAt)}` : ''
    return `Verified NOT Allowed to Operate by official ${props.source}${timeStr}`
  }
  return 'Operating permission unverified in bulk data. Bulk FMCSA records do not convey official operating status. Verify live via official FMCSA QCMobile API.'
})

const badgeClass = computed(() => {
  if (isAllowed.value) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200'
  }
  if (isNotAllowed.value) {
    return 'bg-rose-50 text-rose-700 border-rose-200'
  }
  return 'bg-slate-100 text-slate-700 border-slate-200'
})

const sizeClass = computed(() => {
  if (props.size === 'xs') return 'text-[10px] px-1.5 py-0.2'
  if (props.size === 'md') return 'text-xs px-2.5 py-1'
  return 'text-[11px] px-2 py-0.5'
})

const iconSizeClass = computed(() => {
  if (props.size === 'xs') return 'w-3 h-3'
  if (props.size === 'md') return 'w-4 h-4'
  return 'w-3.5 h-3.5'
})
</script>

<template>
  <span
    class="carrier-operating-status inline-flex items-center gap-1 rounded-md font-bold border transition select-none"
    :class="[badgeClass, sizeClass]"
    :title="tooltipText"
  >
    <template v-if="isAllowed">
      <CheckCircle2 :class="[iconSizeClass, 'text-emerald-600 shrink-0']" />
      <span>Allowed (Official)</span>
    </template>

    <template v-else-if="isNotAllowed">
      <XCircle :class="[iconSizeClass, 'text-rose-600 shrink-0']" />
      <span>NOT Allowed (Official)</span>
    </template>

    <template v-else>
      <AlertCircle :class="[iconSizeClass, 'text-slate-400 shrink-0']" />
      <span>{{ compact ? 'Unverified' : 'Allowed: Unverified' }}</span>
    </template>
  </span>
</template>
