<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { getSnapshotOosMarket, type SnapshotOosMarket } from '~/composables/useDuckDB'
import BaselineBattle from '~/components/stats/charts/BaselineBattle.vue'

const market = ref<SnapshotOosMarket | null>(null)
const loading = ref(true)
const error = ref('')

onMounted(async () => {
  try {
    market.value = await getSnapshotOosMarket()
    if (!market.value) error.value = 'The safety file could not be pooled.'
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="baseline-wrap">
    <p v-if="loading" class="msg" role="status">Pooling the safety file…</p>
    <p v-else-if="error" class="msg bad" role="alert">{{ error }}</p>
    <BaselineBattle
      v-else-if="market"
      :driver-rate="market.driverRate"
      :vehicle-rate="market.vehicleRate"
      :hazmat-rate="market.hazmatRate"
      :insp-total="market.inspTotal"
      :crash-total="market.crashTotal"
      now-label="This snapshot"
      then-year="2009–2010"
      :height="200"
    />
  </div>
</template>

<style scoped>
.baseline-wrap { margin: 0 0 14px; }
.msg {
  margin: 0;
  padding: 12px 14px;
  border: 1px solid #d5e2ea;
  border-radius: 12px;
  background: #fff;
  font-size: 13px;
  color: #526777;
}
.msg.bad { color: #8a5344; }
</style>
