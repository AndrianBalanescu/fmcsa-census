<script setup lang="ts">
import { formatSearchDuration, useTabMeters } from '~/composables/useTabMeters'

defineProps<{ footer?: boolean }>()
const { searchCount, searchLastMs, searchAverageMs, searchTotalMs } = useTabMeters()
const scope = 'Completed main searches in this tab, including URL/filter searches and zero matches. A scoped retry counts once. Failed or superseded searches, lists, pagination and exports are excluded. Time includes initialization, queueing and retries, not rendering. Average = total time / completed searches. Resets on reload.'
</script>

<template>
  <div class="search-meters" :class="{ 'search-meters--footer': footer }" :title="scope" aria-label="Search statistics for this tab">
    <span>This tab · Searches <b>{{ searchCount.toLocaleString() }}</b></span>
    <span>Last <b>{{ formatSearchDuration(searchLastMs) }}</b></span>
    <span>Avg <b>{{ formatSearchDuration(searchAverageMs) }}</b></span>
    <span>Total <b>{{ formatSearchDuration(searchTotalMs) }}</b></span>
  </div>
</template>

<style scoped>
.search-meters { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; color: #5d7682; font-size: 11px; line-height: 1.4; font-variant-numeric: tabular-nums; }
.search-meters span { white-space: nowrap; }
.search-meters b { color: #34515c; font-weight: 750; }
.search-meters--footer { justify-content: flex-end; color: #d5e3e8; }
.search-meters--footer b { color: var(--omc-mark); }
</style>
