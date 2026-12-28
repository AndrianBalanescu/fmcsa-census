<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { type DatasetMeta } from '~/composables/useDatasetSync'

withDefaults(defineProps<{
  /** Top bar. Active on one line, inactive under it. */
  stacked?: boolean
}>(), {
  stacked: false
})

const meta = ref<DatasetMeta | null>(null)
const census = ref<{ a: number, p: number, i: number } | null>(null)

function millions(count: number) {
  return `${(count / 1e6).toFixed(2)}M`
}

const profileCount = computed(() => meta.value?.row_counts?.carriers_details || 0)

const carrierCount = computed(() => profileCount.value ? millions(profileCount.value) : '')

const sameVintage = computed(() => {
  if (!census.value || !profileCount.value) return false
  return census.value.a + census.value.p === profileCount.value
})

const inactiveCount = computed(() => census.value ? millions(census.value.i) : '')

const fileTitle = computed(() => {
  if (!profileCount.value) return ''
  const profile = `${profileCount.value.toLocaleString('en-US')} rows in carriers_details, census status A and P, snapshot ${meta.value?.dataset_version}.`
  if (!census.value) return `${profile} Status I is not in this search file.`
  const counted = `Census file on this snapshot: ${census.value.a.toLocaleString('en-US')} active, ${census.value.p.toLocaleString('en-US')} pending, ${census.value.i.toLocaleString('en-US')} inactive.`
  const vintage = sameVintage.value
    ? 'Active plus pending equals the profile row count.'
    : 'Active plus pending in the census file does not equal the profile row count.'
  return `${profile} ${counted} ${vintage} Inactive rows are not in the search file.`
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
    const counted = data?.census_status
    if (!counted) return
    const a = counted.A
    const p = counted.P
    const i = counted.I
    if (![a, p, i].every(count => Number.isSafeInteger(count) && count >= 0)) return
    census.value = { a, p, i }
  } catch {
    meta.value = null
  }
})
</script>

<template>
  <NuxtLink v-if="carrierCount && fileDate" to="/status" class="tdot-footer-file" :class="{ 'is-stack': stacked }" :title="fileTitle">
    <span class="tdot-census-line"><span class="tdot-census-n">{{ carrierCount }}</span><span class="tdot-census-rest"> active<span class="tdot-census-pending"> + pending</span><span class="tdot-census-when"> · {{ fileDate }}</span></span></span>
    <span v-if="inactiveCount" class="tdot-census-line"><span class="tdot-census-n">{{ inactiveCount }}</span><span class="tdot-census-rest"> inactive</span></span>
  </NuxtLink>
</template>

<style scoped>
.tdot-footer-file {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  width: fit-content;
  color: inherit;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-decoration: none;
}
.tdot-footer-file:not(.is-stack) .tdot-census-line { display: inline; }
.tdot-footer-file:not(.is-stack) .tdot-census-line + .tdot-census-line::before { content: " / "; }
.tdot-footer-file:not(.is-stack) .tdot-census-n { font-weight: 750; }
.tdot-footer-file.is-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  max-width: 100%;
  min-width: 0;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.25;
  text-align: right;
}
.tdot-footer-file.is-stack .tdot-census-n { font-weight: 400; }
.tdot-footer-file:hover { color: var(--omc-accent, var(--omc-accent)); }

@container road (max-width: 720px) {
  .tdot-footer-file.is-stack {
    font-size: 10px;
    line-height: 1.15;
  }
}

@container road (max-width: 520px) {
  .tdot-footer-file.is-stack {
    font-size: 8px;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .tdot-footer-file.is-stack .tdot-census-pending,
  .tdot-footer-file.is-stack .tdot-census-live { display: none; }
}

@container road (max-width: 400px) {
  .tdot-footer-file.is-stack { font-size: 7.5px; }
}

@container road (max-width: 360px) {
  .tdot-footer-file.is-stack .tdot-census-when { display: none; }
}
</style>
