<script setup lang="ts">
import type { CarrierSearchResult } from '~/composables/useDuckDB'
import EntityChip from '~/components/EntityChip.vue'
import CarrierOosBadge from '~/components/CarrierOosBadge.vue'

defineProps<{
  carrier: CarrierSearchResult
  vintage?: string | null
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
}>()

function shared(count: number | null | undefined, key: string | null | undefined): string | null {
  if (!key || (count ?? 0) < 2) return null
  return key
}

function addressKey(c: CarrierSearchResult): string {
  return [c.street, c.city, c.st, c.zip, c.country].map(part => part || '').join('|')
}
</script>

<template>
  <div class="crow omc-list" :class="{ open }">
    <button type="button" class="who" :aria-expanded="open" @click="emit('toggle')">
      <strong>{{ carrier.name }}</strong>
      <CarrierOosBadge :date="carrier.oos_date" :reason="carrier.oos_reason" :vintage="vintage" :oos-load-failed="carrier.oos_col_present === false" />
      <small>{{ carrier.officer_1 || 'Officer not on file' }}</small>
    </button>
    <span class="cell" @click.stop><EntityChip kind="dot" compact :navigate="false" :value="carrier.dot" /></span>
    <span class="cell" @click.stop><EntityChip v-if="carrier.mc" kind="mc" compact :navigate="false" :value="carrier.mc" :dot="carrier.dot" /></span>
    <span class="cell" @click.stop>
      <EntityChip v-if="carrier.phone" kind="phone" compact :navigate="false" :value="carrier.phone" />
      <button v-if="shared(carrier.phone_carrier_count, carrier.insight_phone_key)" type="button" class="more" @click="emit('open-group', { type: 'phone', key: carrier.insight_phone_key! })">{{ carrier.phone_carrier_count }}</button>
    </span>
    <span class="cell" @click.stop>
      <EntityChip v-if="carrier.email" kind="email" compact :navigate="false" :value="carrier.email" />
      <button v-if="shared(carrier.email_carrier_count, carrier.insight_email_key)" type="button" class="more" @click="emit('open-group', { type: 'email', key: carrier.insight_email_key! })">{{ carrier.email_carrier_count }}</button>
    </span>
    <span class="cell" @click.stop>
      <EntityChip v-if="carrier.street || carrier.city" kind="address" compact :navigate="false" :value="addressKey(carrier)" />
      <button v-if="shared(carrier.address_carrier_count, carrier.insight_address_key)" type="button" class="more" @click="emit('open-group', { type: 'address', key: carrier.insight_address_key! })">{{ carrier.address_carrier_count }}</button>
    </span>
    <b class="num">{{ carrier.power_units }}</b>
    <b class="num">{{ carrier.drivers }}</b>
    <b class="num">{{ carrier.total_cdl }}</b>
    <b class="num">{{ carrier.crash_total }}</b>
    <b class="num">{{ carrier.insp_total }}</b>
  </div>
</template>

<style scoped>
.crow {
  width: 100%;
  min-height: 52px;
  padding: 6px 8px;
  border: 0;
  border-bottom: 1px solid var(--omc-line);
  background: var(--omc-surface);
  text-align: left;
}
.crow.open { background: #f0fdf8; }
.who {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
  text-align: left;
}
.who strong, .who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.who strong { font-size: 13px; color: #0f172a; }
.who small { font-size: 11px; color: #64748b; }
.cell { overflow: hidden; display: flex; align-items: center; gap: 4px; }
.cell :deep(.ec-addr-street) { white-space: nowrap !important; overflow: hidden; text-overflow: ellipsis; display: block; }
.more { border: 0; background: transparent; color: #087f73; font-size: 10px; font-weight: 750; cursor: pointer; padding: 0; }
.cell :deep(.ec-chip), .cell :deep(.ec-addr-card) { max-width: 100%; }
.num { font-size: 13px; color: #0f172a; font-variant-numeric: tabular-nums; text-align: right; }
</style>
