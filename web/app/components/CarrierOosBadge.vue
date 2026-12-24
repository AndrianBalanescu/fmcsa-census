<script setup lang="ts">
import { computed } from 'vue'
import { OctagonAlert, CircleHelp } from 'lucide-vue-next'

const props = defineProps<{
  date?: string | null
  reason?: string | null
  vintage?: string | null
  oosLoadFailed?: boolean
  unknownDateOrders?: number | null
}>()

const description = computed(() => [
  props.oosLoadFailed
    ? 'FMCSA carrier OOS state could not be read from this snapshot'
    : 'Out of service: an order on this carrier\'s record, no rescind date on this snapshot. It doesn\'t mean the trucks are parked.',
  props.vintage ? `Snapshot: ${props.vintage}` : 'Snapshot date unavailable',
  props.date ? `Order date: ${props.date}` : '',
  !props.date && props.unknownDateOrders ? `Unrescinded order with a date this snapshot cannot read: ${props.unknownDateOrders}` : '',
  props.reason || ''
].filter(Boolean).join(' · '))
</script>

<template>
  <span v-if="oosLoadFailed" class="carrier-oos-badge carrier-oos-badge--unknown" :title="description" :aria-label="`Out of service state unknown. ${description}`">
    <CircleHelp aria-hidden="true" />
    OOS UNKNOWN
  </span>
  <span v-else-if="date?.trim() || (unknownDateOrders ?? 0) > 0" class="carrier-oos-badge" :title="description" :aria-label="description">
    <OctagonAlert aria-hidden="true" />
    {{ date?.trim() ? 'OUT OF SERVICE' : 'OUT OF SERVICE · DATE UNKNOWN' }}
  </span>
</template>

<style scoped>
.carrier-oos-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  padding: 3px 7px;
  border: 1px solid #fda4af;
  border-radius: 5px;
  background: #fff1f2;
  color: #9f1239;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.3;
  white-space: nowrap;
}
.carrier-oos-badge svg { width: 14px; height: 14px; }
.carrier-oos-badge--unknown {
  border-color: var(--omc-slate-300);
  background: #f1f5f9;
  color: var(--omc-slate-600);
}
</style>
