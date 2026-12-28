<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { formatBytes, useTabMeters } from '~/composables/useTabMeters'
import { useLoadBudget } from '~/composables/useLoadBudget'

const { netBytes, netResponses } = useTabMeters()
const { openSheet } = useLoadBudget()
const mounted = ref(false)
onMounted(() => { mounted.value = true })

const netLabel = computed(() => formatBytes(mounted.value ? netBytes.value : 0))
const netTitle = computed(() => `Network bytes transferred for this page since it loaded (${(mounted.value ? netResponses.value : 0).toLocaleString()} responses). Cached and OPFS reads count as zero. Click for the load budget: which file started, and the widget → file gate.`)
</script>

<template>
  <div class="run-line">
    <p>
      <span>Trucks run on diesel <i class="up" title="The diesel chart is just above.">↑</i></span>
      <span>Data runs on
        <button type="button" class="net" :title="netTitle" @click="openSheet">
          <WifiGlyph />{{ netLabel }}
        </button>
      </span>
      <span>Unsleepy Joe runs on coffee.</span>
    </p>
  </div>
</template>

<style scoped>
.run-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px solid #e2ebf0;
}

.run-line p {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 12px;
  margin: 0;
  color: var(--omc-muted);
  font-size: 13.5px;
  line-height: 1.35;
}

.run-line b {
  color: var(--omc-ink);
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  cursor: help;
}

.run-line button.net {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  gap: 0.28em;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--omc-ink);
  font: inherit;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.run-line button.net:hover { color: #0f766e; }

.up {
  color: var(--omc-accent);
  font-style: normal;
  font-weight: 800;
  cursor: help;
}
</style>
