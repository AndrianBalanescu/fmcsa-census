<script setup lang="ts">
import { computed } from 'vue'
import { formatBytes, useTabMeters } from '~/composables/useTabMeters'

const { netBytes, netResponses } = useTabMeters()

const netLabel = computed(() => formatBytes(netBytes.value))
const netTitle = computed(() => `Network bytes transferred for this page since it loaded (${netResponses.value.toLocaleString()} responses). Cached and OPFS reads count as zero.`)
</script>

<template>
  <div class="run-line">
    <p>
      <span>Trucks run on diesel <i class="up" title="The diesel chart is just above.">↑</i></span>
      <span>Data runs on <b class="net" :title="netTitle"><WifiGlyph />{{ netLabel }}</b></span>
      <span>Unsleepy Joe runs on coffee.</span>
    </p>
    <CoffeeAsk />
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
  color: #526777;
  font-size: 13.5px;
  line-height: 1.35;
}

.run-line b {
  color: #172b3a;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  cursor: help;
}

.run-line b.net {
  display: inline-flex;
  align-items: center;
  gap: 0.28em;
}

.up {
  color: #008938;
  font-style: normal;
  font-weight: 800;
  cursor: help;
}
</style>
