<script setup lang="ts">
import { computed } from 'vue'
import { flagLabel } from '~/composables/useFieldLabels'

const props = defineProps<{
  indicator?: string | null
  inspections?: number | null
  oos?: number | null
}>()

function count(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return Number(value).toLocaleString('en-US')
}

const description = computed(() =>
  `Census hazmat indicator: ${flagLabel(props.indicator)}. Hazmat inspections in the 24-month file: ${count(props.inspections)}. Hazmat out-of-service results: ${count(props.oos)}. Not a safety score.`,
)
</script>

<template>
  <span class="hazmat-chip" :title="description" :aria-label="description">hazmat</span>
</template>

<style scoped>
.hazmat-chip {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 0;
  background: none;
  color: #c98400;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.01em;
  line-height: 1.2;
  white-space: nowrap;
}
</style>
