<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Chart, ChartConfiguration } from 'chart.js'
import { destroyChart, mountChart } from '~/composables/useChartCanvas'

export type LabView = { id: string; label: string }

const props = defineProps<{
  title: string
  eyebrow?: string
  note?: string
  candidate?: string
  views: LabView[]
  initial?: string
  height?: number
  bare?: boolean
  fill?: boolean
  build: (viewId: string) => ChartConfiguration | null
}>()

const view = ref(
  props.initial && props.views.some(v => v.id === props.initial)
    ? props.initial
    : (props.views[0]?.id ?? ''),
)
const canvas = ref<HTMLCanvasElement | null>(null)
let chart: Chart | null = null

function paint() {
  destroyChart(chart)
  chart = null
  if (!canvas.value || !view.value) return
  const config = props.build(view.value)
  if (!config) return
  chart = mountChart(canvas.value, config)
}

watch(view, async () => {
  await nextTick()
  paint()
})

watch(() => props.build, async () => {
  await nextTick()
  paint()
})

onMounted(async () => {
  await nextTick()
  paint()
})

onUnmounted(() => {
  destroyChart(chart)
  chart = null
})

defineExpose({ repaint: paint })
</script>

<template>
  <article class="lab-card" :class="{ bare, fill }">
    <header v-if="!bare" class="lab-head">
      <div class="lab-titles">
        <span v-if="$slots.mark" class="lab-mark"><slot name="mark" /></span>
        <h2>{{ title }}</h2>
      </div>
      <div v-if="views.length > 1" class="lab-views" role="group" :aria-label="`${title} chart views`">
        <button
          v-for="v in views"
          :key="v.id"
          type="button"
          :class="{ on: view === v.id }"
          @click="view = v.id"
        >{{ v.label }}</button>
      </div>
    </header>
    <div class="lab-frame" :class="{ fill }" :style="fill ? undefined : (height ? { height: `${height}px` } : undefined)" role="img" :aria-label="title">
      <canvas ref="canvas" />
    </div>
    <p v-if="note && !bare" class="lab-note">{{ note }}</p>
    <p v-if="candidate" class="lab-vote"><span>Candidate</span> {{ candidate }}</p>
  </article>
</template>

<style scoped>
.lab-card {
  background: var(--omc-surface);
  border: 1px solid #d5e2ea;
  border-radius: 8px;
  padding: 4px 4px 2px;
  box-shadow: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.lab-card.fill { height: 100%; }
.lab-card.bare, .lab-card.fill {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
}
.lab-head {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  justify-content: space-between;
}
.lab-titles { display: flex; align-items: center; gap: 6px; min-width: 0; }
.lab-mark { display: inline-flex; align-items: center; gap: 3px; }
.lab-mark :deep(svg) { width: 14px; height: 14px; }
.lab-eye {
  margin: 0 0 2px;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #0c5d56;
}
h2 {
  margin: 0;
  font-size: 15px;
  letter-spacing: -0.02em;
  color: var(--omc-ink);
}
.lab-views {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.lab-views button {
  border: 1px solid #d5e2ea;
  background: #f7fbfc;
  color: var(--omc-muted);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 650;
  cursor: pointer;
}
.lab-views button.on {
  background: var(--omc-ink);
  border-color: var(--omc-ink);
  color: var(--omc-surface);
}
.lab-frame {
  position: relative;
  width: 100%;
  height: 188px;
  min-height: 0;
}
.lab-frame.fill { flex: 1; height: auto; min-height: 0; }
@media (max-width: 700px) {
  .lab-frame { height: 188px; }
  .lab-frame.fill { height: auto; min-height: 0; }
}
.lab-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--omc-muted);
}
.lab-vote {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--omc-ink);
  background: #eef7f2;
  border: 1px solid #cfe3dd;
  border-radius: 8px;
  padding: 8px 10px;
}
.lab-vote span {
  display: inline-block;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #086b5f;
  margin-right: 6px;
}
</style>
