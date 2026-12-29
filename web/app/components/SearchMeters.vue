<script setup lang="ts">
import { formatSearchDuration, useTabMeters } from '~/composables/useTabMeters'

defineProps<{ footer?: boolean }>()
const { searchCount, searchLastMs, searchAverageMs, searchTotalMs, searchFirstMs, searchDetailCount, avgEngineMs, avgDatasetMs, avgQueryMs, serverSearchCount, localSearchCount } = useTabMeters()
const scope = 'Completed main searches in this tab, including URL/filter searches and zero matches. A scoped retry counts once. Failed or superseded searches, lists, pagination and exports are excluded. Time includes initialization, queueing and retries, not rendering. Average = total time / completed searches. Resets on reload.'
</script>

<template>
  <div class="search-meters" :class="{ 'search-meters--footer': footer }" :title="scope" aria-label="Search statistics for this tab">
    <span class="sm-item"><span class="sm-label">Searches</span><b>{{ searchCount.toLocaleString() }}</b></span>
    <span v-if="searchCount > 0" class="sm-item"><span class="sm-label">First</span><b>{{ formatSearchDuration(searchFirstMs) }}</b></span>
    <span class="sm-item"><span class="sm-label">Last</span><b>{{ formatSearchDuration(searchLastMs) }}</b></span>
    <span class="sm-item"><span class="sm-label">Avg</span><b>{{ formatSearchDuration(searchAverageMs) }}</b></span>
    <span v-if="searchDetailCount > 0" class="sm-item sm-item--split"><span class="sm-label">Setup · Files · Query</span><b>{{ formatSearchDuration(avgEngineMs) }} · {{ formatSearchDuration(avgDatasetMs) }} · {{ formatSearchDuration(avgQueryMs) }}</b></span>
    <span class="sm-item"><span class="sm-label">Total</span><b>{{ formatSearchDuration(searchTotalMs) }}</b></span>
    <span v-if="searchCount > 0" class="sm-item sm-item--kind"><span class="sm-label">Server · Browser</span><b>{{ serverSearchCount }} · {{ localSearchCount }}</b></span>
  </div>
</template>

<style scoped>
.search-meters { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; color: #5d7682; font-size: 11px; line-height: 1.4; font-variant-numeric: tabular-nums; }
.search-meters .sm-item { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.search-meters b { color: #34515c; font-weight: 750; }
.search-meters--footer { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); justify-content: stretch; gap: 1px 8px; color: #a9c6cc; font-size: 9.5px; line-height: 1.15; text-align: right; }
.search-meters--footer .sm-item { flex-direction: column; align-items: flex-end; gap: 0; min-width: 0; white-space: normal; }
.search-meters--footer .sm-label { color: #84a7ae; font-size: 8px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; line-height: 1.1; }
.search-meters--footer b { color: var(--omc-mark); font-size: 10.5px; font-weight: 750; letter-spacing: 0; white-space: nowrap; }
.search-meters--footer .sm-item--split { grid-column: span 2; }
.search-meters--footer .sm-item--kind { grid-column: span 2; }
.search-meters--footer .sm-item--kind b { white-space: nowrap; }
.search-meters--footer .sm-item--split b { font-size: 10px; }
.search-meters--footer .sm-item--split .sm-label { white-space: nowrap; }
</style>
