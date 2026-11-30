<script setup lang="ts">
import { HelpCircle } from 'lucide-vue-next'

withDefaults(defineProps<{
  title?: string
  text: string
  meta?: string
  align?: 'left' | 'center' | 'right'
  position?: 'top' | 'bottom'
  label?: string
}>(), {
  title: '',
  meta: '',
  align: 'center',
  position: 'bottom',
  label: ''
})
</script>

<template>
  <span
    class="tdot-tip-wrap"
    :class="[`align-${align}`, `pos-${position}`]"
    tabindex="0"
    role="note"
    :aria-label="`${title ? title + ': ' : ''}${text}`"
  >
    <slot>
      <span class="tdot-tip-trigger">
        <HelpCircle :size="12" />
        <span v-if="label" class="tdot-tip-label">{{ label }}</span>
      </span>
    </slot>
    <span class="tdot-tip-bubble" role="tooltip">
      <strong v-if="title" class="tdot-tip-title">{{ title }}</strong>
      <span class="tdot-tip-body">{{ text }}</span>
      <small v-if="meta" class="tdot-tip-meta">{{ meta }}</small>
    </span>
  </span>
</template>

<style scoped>
.tdot-tip-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  vertical-align: middle;
  cursor: help;
  outline: none;
  white-space: nowrap;
}
.tdot-tip-trigger {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: #5b7685;
  background: #edf4f7;
  border: 1px solid #d3e2e8;
  border-radius: 999px;
  padding: 1px 5px;
  font-size: 10.5px;
  font-weight: 650;
  line-height: 1.2;
  transition: all 0.14s ease;
}
.tdot-tip-wrap:hover .tdot-tip-trigger,
.tdot-tip-wrap:focus-visible .tdot-tip-trigger {
  color: #095e54;
  background: #dff2ee;
  border-color: #99d5c9;
}
.tdot-tip-label {
  font-size: 10px;
  letter-spacing: 0.02em;
}

/* Tooltip Bubble: interactive, hoverable, selectable with bridge */
.tdot-tip-bubble {
  pointer-events: auto;
  user-select: text;
  opacity: 0;
  visibility: hidden;
  position: absolute;
  z-index: 99999;
  width: max-content;
  max-width: 290px;
  background: #0f222d;
  color: #f1f7fa;
  border: 1px solid #274454;
  border-radius: 9px;
  padding: 8px 11px;
  box-shadow: 0 14px 32px rgba(8, 22, 31, 0.45);
  font-size: 11.5px;
  font-weight: 450;
  line-height: 1.4;
  text-align: left;
  text-transform: none;
  letter-spacing: normal;
  white-space: normal;
  transition: opacity 0.14s ease, transform 0.14s ease, visibility 0.14s;
}

/* Hover bridge: transparent pseudo-element covers the gap so mouse movement never loses hover */
.tdot-tip-bubble::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 12px;
}

.tdot-tip-wrap.pos-top .tdot-tip-bubble {
  bottom: calc(100% + 5px);
  transform: translateY(4px);
}
.tdot-tip-wrap.pos-top .tdot-tip-bubble::before {
  top: 100%;
}

.tdot-tip-wrap.pos-bottom .tdot-tip-bubble {
  top: calc(100% + 5px);
  transform: translateY(-4px);
}
.tdot-tip-wrap.pos-bottom .tdot-tip-bubble::before {
  bottom: 100%;
}

.tdot-tip-wrap.align-center .tdot-tip-bubble {
  left: 50%;
  transform: translateX(-50%) translateY(4px);
}
.tdot-tip-wrap.pos-bottom.align-center .tdot-tip-bubble {
  transform: translateX(-50%) translateY(-4px);
}
.tdot-tip-wrap.align-left .tdot-tip-bubble {
  left: 0;
}
.tdot-tip-wrap.align-right .tdot-tip-bubble {
  right: 0;
}

.tdot-tip-wrap:hover .tdot-tip-bubble,
.tdot-tip-wrap:focus-visible .tdot-tip-bubble,
.tdot-tip-bubble:hover {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}
.tdot-tip-wrap.align-center:hover .tdot-tip-bubble,
.tdot-tip-wrap.align-center:focus-visible .tdot-tip-bubble,
.tdot-tip-wrap.align-center .tdot-tip-bubble:hover {
  transform: translateX(-50%) translateY(0);
}

.tdot-tip-title {
  display: block;
  font-size: 11px;
  font-weight: 700;
  color: #5eead4;
  margin-bottom: 3px;
}
.tdot-tip-body {
  display: block;
  color: #e2eef4;
}
.tdot-tip-meta {
  display: block;
  margin-top: 5px;
  padding-top: 4px;
  border-top: 1px solid rgba(148, 184, 201, 0.2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  color: #94b8c9;
}
</style>
