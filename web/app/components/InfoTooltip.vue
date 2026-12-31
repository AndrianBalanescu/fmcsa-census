<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { HelpCircle } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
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

const wrap = ref<HTMLElement | null>(null)
const bubble = ref<HTMLElement | null>(null)
let open = false

function place() {
  const host = wrap.value
  const el = bubble.value
  if (!host || !el) return
  const margin = 8
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(290, vw - margin * 2)
  const maxHeight = vh - margin * 2
  el.style.width = `${width}px`
  el.style.maxHeight = `${maxHeight}px`
  const trigger = host.getBoundingClientRect()
  const boxWidth = el.offsetWidth
  const boxHeight = Math.min(el.scrollHeight, maxHeight)
  let left = trigger.left
  if (props.align === 'right') left = trigger.right - boxWidth
  if (props.align === 'center') left = trigger.left + trigger.width / 2 - boxWidth / 2
  left = Math.min(Math.max(margin, left), Math.max(margin, vw - boxWidth - margin))
  const below = trigger.bottom + 6
  const above = trigger.top - boxHeight - 6
  let top = props.position === 'top' ? above : below
  if (top + boxHeight > vh - margin) top = above
  if (top < margin) top = margin
  el.style.left = `${left}px`
  el.style.top = `${top}px`
}

function onOpen() {
  open = true
  place()
}

function onScroll() {
  if (open) place()
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', onScroll)
  window.addEventListener('scroll', onScroll, true)
}

onBeforeUnmount(() => {
  window.removeEventListener('resize', onScroll)
  window.removeEventListener('scroll', onScroll, true)
})
</script>

<template>
  <span
    ref="wrap"
    class="tdot-tip-wrap"
    :class="[`align-${align}`, `pos-${position}`]"
    tabindex="0"
    role="note"
    :aria-label="`${title ? title + ': ' : ''}${text}`"
    @mouseenter="onOpen"
    @focus="onOpen"
    @mouseleave="open = false"
    @blur="open = false"
  >
    <slot>
      <span class="tdot-tip-trigger">
        <HelpCircle :size="12" />
        <span v-if="label" class="tdot-tip-label">{{ label }}</span>
      </span>
    </slot>
    <span ref="bubble" class="tdot-tip-bubble is-placed" role="tooltip">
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
  color: #526777;
  background: #edf4f7;
  border: 1px solid #d3e2e8;
  border-radius: 999px;
  padding: 5px 6px;
  min-height: 24px;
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
  overflow: auto;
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
.tdot-tip-bubble.is-placed,
.tdot-tip-wrap:hover .tdot-tip-bubble.is-placed,
.tdot-tip-wrap:focus-visible .tdot-tip-bubble.is-placed,
.tdot-tip-bubble.is-placed:hover,
.tdot-tip-wrap.align-center:hover .tdot-tip-bubble.is-placed,
.tdot-tip-wrap.align-center:focus-visible .tdot-tip-bubble.is-placed,
.tdot-tip-wrap.align-center .tdot-tip-bubble.is-placed:hover {
  position: fixed;
  right: auto;
  bottom: auto;
  transform: none;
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
