<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { type DatasetMeta } from '~/composables/useDatasetSync'

const meta = ref<DatasetMeta | null>(null)

const carrierCount = computed(() => {
  const count = meta.value?.row_counts?.carriers_details
  if (!count) return ''
  return `${(count / 1e6).toFixed(2)}M carriers`
})

const fileDate = computed(() => {
  const version = meta.value?.dataset_version
  if (!version || !/^\d{4}-\d{2}-\d{2}$/.test(version)) return ''
  const [year, month, day] = version.split('-').map(Number)
  const name = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1]
  return name ? `${name} ${day}, ${year}` : ''
})

onMounted(async () => {
  try {
    const res = await fetch(siteUrl('data/meta.json'), { cache: 'no-store' })
    if (!res.ok) return
    const data = await res.json() as DatasetMeta
    if (data?.dataset_version && data?.row_counts?.carriers_details) meta.value = data
  } catch {
    meta.value = null
  }
})
</script>

<template>
  <NuxtLink v-if="carrierCount && fileDate" to="/status" class="tdot-footer-file">
    {{ carrierCount }} · {{ fileDate }}
  </NuxtLink>
</template>

<style scoped>
.tdot-footer-file {
  width: fit-content;
  color: var(--omc-muted, #526777);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-decoration: none;
}
.tdot-footer-file:hover { color: var(--omc-accent, #087f73); }
</style>
