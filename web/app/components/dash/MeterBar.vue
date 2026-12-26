<script setup lang="ts">
/**
 * MeterBar — a rate against its national benchmark in one line of pixels.
 *
 * Replaces "Driver OOS: 4 / 12 (33.3%)" label:value rows with a proportional
 * bar plus a benchmark tick. Honesty contract:
 *  - value is a rate in percent; null renders "no rate" (never 0%).
 *  - benchmark (national average) is optional: when the artifact lacks the
 *    column the tick is omitted and the caption says so — no fabricated
 *    fallback constant (see mapCarrierRow / FORMULAS F1).
 *  - the bar is a picture of the numbers shown, not a verdict color.
 */
import { computed } from 'vue'
import { HelpCircle } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  label: string
  value: number | null
  benchmark?: number | null
  caption?: string
  tooltip?: string
}>(), {
  benchmark: null,
  caption: '',
  tooltip: ''
})

const hasValue = computed(() => props.value !== null && props.value !== undefined && !isNaN(Number(props.value)))
const fillPct = computed(() => Math.max(0, Math.min(100, Number(props.value ?? 0))))
const benchPct = computed(() => {
  if (props.benchmark === null || props.benchmark === undefined || isNaN(Number(props.benchmark))) return null
  return Math.max(0, Math.min(100, Number(props.benchmark)))
})

const delta = computed(() => {
  if (!hasValue.value || benchPct.value === null) return null
  const d = Number(props.value) - benchPct.value
  return d
})

const deltaLabel = computed(() => {
  if (delta.value === null) return ''
  const d = Math.round(delta.value * 10) / 10
  return `${d > 0 ? '+' : ''}${d.toFixed(1)} pt vs nat. avg`
})

const barTone = computed(() => {
  if (delta.value === null) return { fill: 'bg-slate-500', text: 'text-slate-600' }
  if (delta.value > 2) return { fill: 'bg-rose-500', text: 'text-rose-600' }
  if (delta.value > 0.5) return { fill: 'bg-amber-500', text: 'text-amber-600' }
  return { fill: 'bg-emerald-500', text: 'text-emerald-600' }
})
</script>

<template>
  <div class="min-w-0">
    <div class="flex items-baseline justify-between gap-2">
      <div class="flex items-center gap-1 min-w-0">
        <span class="text-[9px] uppercase tracking-wider text-slate-400 font-semibold truncate">{{ label }}</span>
        <span
          v-if="tooltip"
          class="relative inline-flex cursor-help"
          tabindex="0"
          role="note"
          :aria-label="`${label}: ${tooltip}`"
        >
          <HelpCircle :size="10" class="text-slate-300 hover:text-teal-600 transition-colors" />
          <span class="meter-tip" role="tooltip">{{ tooltip }}</span>
        </span>
      </div>
      <div class="flex items-baseline justify-end gap-x-1.5 gap-y-0.5 flex-wrap min-w-0">
        <span v-if="hasValue" class="font-mono text-[12px] font-bold text-slate-800 tabular-nums">{{ Number(value).toFixed(1) }}%</span>
        <span v-else class="text-[10px] text-slate-400 italic">no rate</span>
        <span v-if="caption" class="text-[9px] text-slate-500 font-mono truncate">{{ caption }}</span>
      </div>
    </div>

    <!-- Track with benchmark tick -->
    <div class="relative mt-1 h-1.5 rounded-full bg-slate-100 overflow-visible">
      <div
        class="h-full rounded-full transition-all"
        :class="barTone.fill"
        :style="{ width: hasValue ? `${fillPct}%` : '0%' }"
      />
      <div
        v-if="benchPct !== null"
        class="absolute top-1/2 -translate-y-1/2 w-0.5 h-3 rounded-full bg-slate-700/70"
        :style="{ left: `calc(${benchPct}% - 1px)` }"
        :title="`National average: ${benchPct}%`"
      />
    </div>

    <div class="mt-0.5 text-[9px] leading-none" :class="delta !== null ? barTone.text : 'text-slate-400'">
      <template v-if="delta !== null">{{ deltaLabel }}</template>
      <template v-else-if="benchPct === null">national benchmark not in artifact</template>
    </div>
  </div>
</template>

<style scoped>
.meter-tip {
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  position: absolute;
  left: 50%;
  top: calc(100% + 6px);
  transform: translateX(-50%) translateY(-3px);
  z-index: 99999;
  width: max-content;
  max-width: 250px;
  background: #0f222d;
  color: #e2eef4;
  border: 1px solid #274454;
  border-radius: 8px;
  padding: 6px 9px;
  box-shadow: 0 12px 28px rgba(8, 22, 31, 0.4);
  font-size: 10.5px;
  line-height: 1.45;
  text-transform: none;
  letter-spacing: normal;
  white-space: normal;
  text-align: left;
  transition: opacity 0.13s ease, transform 0.13s ease, visibility 0.13s;
}
.meter-tip::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  height: 8px;
}
span:hover > .meter-tip,
span:focus-visible > .meter-tip {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}
</style>
