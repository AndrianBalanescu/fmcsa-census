<script setup lang="ts">
/**
 * MixBar — one stacked proportional bar with a compact legend.
 *
 * Used for crash severity mix, fleet make mix and tractor vintages. Honesty
 * contract: proportions are computed against the sum of the segments shown and
 * the caption is rendered always — for crash severities the federal categories
 * are non-mutually-exclusive, so the caption carries that caveat.
 */
export interface MixSegment {
  label: string
  value: number
  color: string
}

withDefaults(defineProps<{
  segments: MixSegment[]
  caption?: string
  legendLimit?: number
}>(), {
  caption: '',
  legendLimit: 4
})

function pctOf(seg: MixSegment, all: MixSegment[]): number {
  const total = all.reduce((acc, s) => acc + (s.value > 0 ? s.value : 0), 0)
  if (!total) return 0
  return Math.round((seg.value / total) * 100)
}
</script>

<template>
  <div class="min-w-0">
    <div v-if="segments.length" class="flex h-2 rounded-full overflow-hidden bg-slate-100">
      <div
        v-for="seg in segments"
        :key="seg.label"
        class="h-full transition-all"
        :style="{ width: `${pctOf(seg, segments)}%`, backgroundColor: seg.color }"
        :title="`${seg.label}: ${seg.value} (${pctOf(seg, segments)}% of shown)`"
      />
    </div>
    <div class="flex flex-wrap gap-x-2.5 gap-y-0.5 mt-1 text-[9.5px] text-slate-600 leading-none">
      <span
        v-for="seg in segments.slice(0, legendLimit)"
        :key="`leg-${seg.label}`"
        class="inline-flex items-center gap-1"
        :title="`${seg.label}: ${seg.value}`"
      >
        <i class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: seg.color }" />
        <span class="truncate max-w-[110px]">{{ seg.label }}</span>
        <strong class="font-mono text-slate-800">{{ seg.value }}</strong>
      </span>
    </div>
    <p v-if="caption" class="text-[9px] text-slate-400 leading-snug mt-0.5">{{ caption }}</p>
  </div>
</template>
