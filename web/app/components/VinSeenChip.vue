<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { VinMark } from '~/composables/useVinSeen'
import StatGlyph from '~/components/StatGlyph.vue'

const props = defineProps<{ mark: VinMark }>()
const lead = computed(() => props.mark.pct
  ? `${props.mark.vinsLabel} distinct 17-character VINs, ${props.mark.pct} of ${props.mark.filedLabel} filed power units.`
  : `${props.mark.vinsLabel} distinct 17-character VINs. Filed power units: ${props.mark.filedLabel}.`)

const open = ref(false)
const below = ref(false)
const btn = ref<HTMLButtonElement | null>(null)
const box = ref({ top: 0, left: 0 })

function place() {
  const el = btn.value
  if (!el) return
  const r = el.getBoundingClientRect()
  below.value = r.top < 108
  const left = Math.min(window.innerWidth - 16, Math.max(16, r.left + r.width / 2))
  box.value = { top: below.value ? r.bottom + 6 : r.top - 6, left }
}

function show() {
  place()
  open.value = true
}

function hide() {
  open.value = false
}

function onScroll() {
  open.value = false
}

onMounted(() => {
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', onScroll)
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', onScroll)
})
</script>

<template>
  <button
    ref="btn"
    type="button"
    class="omc-vin"
    :aria-label="lead"
    @mouseenter="show"
    @mouseleave="hide"
    @focus="show"
    @blur="hide"
  ><span>{{ mark.text }}</span><StatGlyph kind="truck" /><span class="omc-vin-insp"><StatGlyph kind="insp" /><span v-if="mark.pct" class="omc-vin-pct" :class="mark.tone">{{ mark.pct }}</span></span></button>
  <Teleport to="body">
    <div
      v-if="open"
      class="omc-vin-tip"
      :class="{ below }"
      role="tooltip"
      :style="{ top: `${box.top}px`, left: `${box.left}px` }"
    >
      <p>{{ lead }}</p>
      <p>{{ mark.detail }}</p>
    </div>
  </Teleport>
</template>

<style>
.omc-vin-tip {
  position: fixed;
  z-index: 120;
  width: min(280px, calc(100vw - 24px));
  transform: translate(-50%, -100%);
  padding: 8px 10px;
  border-radius: 8px;
  background: #16323c;
  color: #e7f2f4;
  font: 12px/1.35 Inter, ui-sans-serif, system-ui, sans-serif;
  box-shadow: 0 8px 20px #0c242c44;
  pointer-events: none;
  text-align: left;
}
.omc-vin-tip.below { transform: translate(-50%, 0); }
.omc-vin-tip p { margin: 0; }
.omc-vin-tip p + p { margin-top: 4px; color: #c5d7de; }
</style>
