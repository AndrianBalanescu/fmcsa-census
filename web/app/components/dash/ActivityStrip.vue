<script setup lang="ts">
/**
 * ActivityStrip — a per-month activity heatmap in 24 tiny cells.
 *
 * New stat surface: turns the inspection docket rows into a scannable rhythm
 * (gaps, bursts, recent activity) instead of forcing the reader to count table
 * rows. Honesty contract: it visualizes exactly the events passed in; the
 * caption states the sample scope (loaded federal events), never "all history".
 */
export interface ActivityPoint {
  key: string      // YYYYMM
  label: string    // e.g. "Mar 2025"
  count: number
  oos?: number     // out-of-service events in that month
}

const props = withDefaults(defineProps<{
  points: ActivityPoint[]
  caption?: string
}>(), {
  caption: ''
})

function cellTone(p: ActivityPoint): string {
  if (!p.count) return 'bg-slate-100'
  if (p.oos && p.oos > 0) {
    if (p.count >= 3) return 'bg-rose-400'
    return 'bg-rose-300'
  }
  if (p.count >= 4) return 'bg-emerald-500'
  if (p.count >= 2) return 'bg-emerald-400'
  return 'bg-emerald-200'
}

function cellTitle(p: ActivityPoint): string {
  const insp = `${p.count} inspection${p.count === 1 ? '' : 's'}`
  const oos = p.oos ? ` · ${p.oos} with OOS` : ''
  return `${p.label}: ${insp}${oos}`
}
</script>

<template>
  <div class="min-w-0">
    <div class="flex items-end gap-[3px] h-8">
      <div
        v-for="p in points"
        :key="p.key"
        class="flex-1 rounded-[2px] transition-all cursor-help"
        :class="cellTone(p)"
        :style="{ height: p.count ? `${Math.min(100, 30 + p.count * 22)}%` : '18%' }"
        :title="cellTitle(p)"
      />
    </div>
    <div class="flex items-center justify-between mt-1 text-[8.5px] text-slate-400 leading-none">
      <span>{{ points[0]?.label ?? '' }}</span>
      <span class="flex items-center gap-1">
        <i class="w-1.5 h-1.5 rounded-full bg-emerald-200" /> 1
        <i class="w-1.5 h-1.5 rounded-full bg-emerald-500 ml-1" /> 4+
        <i class="w-1.5 h-1.5 rounded-full bg-rose-400 ml-1" /> OOS
      </span>
      <span>{{ points[points.length - 1]?.label ?? '' }}</span>
    </div>
    <p v-if="caption" class="text-[9px] text-slate-400 leading-snug mt-0.5">{{ caption }}</p>
  </div>
</template>
