<script setup lang="ts">
/**
 * StatCell — the atomic dense statistic tile.
 *
 * One number, one micro-label, optional sub-line and tooltip. Replaces the old
 * two-row CarrierField "label above boxed value" chrome: the label shrinks to
 * 9px uppercase and the explanation moves into the tooltip, so a grid of cells
 * reads like a dashboard, not a form.
 *
 * Honesty contract: `value` is rendered verbatim. Callers pass '—' or
 * 'Not on filing' — this component never invents a default.
 */
import { computed } from 'vue'
import { HelpCircle } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  label: string
  value: string | number | null | undefined
  sub?: string
  tooltip?: string
  tone?: 'default' | 'ok' | 'warn' | 'bad' | 'muted'
  mono?: boolean
  emphasis?: boolean
}>(), {
  sub: '',
  tooltip: '',
  tone: 'default',
  mono: true,
  emphasis: false
})

const toneClass = computed(() => {
  switch (props.tone) {
    case 'ok': return 'text-emerald-700'
    case 'warn': return 'text-amber-700'
    case 'bad': return 'text-rose-700'
    case 'muted': return 'text-slate-400'
    default: return 'text-slate-800'
  }
})
</script>

<template>
  <div class="stat-cell min-w-0">
    <div class="flex items-center gap-1 min-w-0">
      <span class="text-[9px] uppercase tracking-wider text-slate-400 font-semibold leading-none truncate">{{ label }}</span>
      <span
        v-if="tooltip"
        class="stat-cell-tip-wrap shrink-0"
        tabindex="0"
        role="note"
        :aria-label="`${label}: ${tooltip}`"
      >
        <HelpCircle :size="10" class="stat-cell-tip-icon" />
        <span class="stat-cell-tip-bubble" role="tooltip">{{ tooltip }}</span>
      </span>
    </div>
    <div
      class="mt-1 leading-tight truncate tabular-nums"
      :class="[toneClass, mono ? 'font-mono' : '', emphasis ? 'text-[15px] font-bold' : 'text-[12.5px] font-semibold']"
      :title="String(value ?? '')"
    >
      {{ value ?? '—' }}
    </div>
    <div v-if="sub" class="text-[9px] text-slate-400 truncate leading-tight mt-px" :title="sub">{{ sub }}</div>
  </div>
</template>

<style scoped>
.stat-cell-tip-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: help;
  outline: none;
}
.stat-cell-tip-icon {
  color: var(--omc-slate-400);
}
.stat-cell-tip-wrap:hover .stat-cell-tip-icon,
.stat-cell-tip-wrap:focus-visible .stat-cell-tip-icon {
  color: #0d9488;
}
.stat-cell-tip-bubble {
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
  font-weight: 450;
  line-height: 1.45;
  text-transform: none;
  letter-spacing: normal;
  white-space: normal;
  text-align: left;
  transition: opacity 0.13s ease, transform 0.13s ease, visibility 0.13s;
}
.stat-cell-tip-wrap:hover .stat-cell-tip-bubble,
.stat-cell-tip-wrap:focus-visible .stat-cell-tip-bubble {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}
</style>
