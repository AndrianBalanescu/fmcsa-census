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
const live = ref<{ a: number, p: number, i: number } | null>(null)

function millions(count: number) {
  return `${(count / 1e6).toFixed(2)}M`
}

const profileCount = computed(() => meta.value?.row_counts?.carriers_details || 0)

const carrierCount = computed(() => profileCount.value ? millions(profileCount.value) : '')

const sameVintage = computed(() => {
  if (!live.value || !profileCount.value) return false
  return live.value.a + live.value.p === profileCount.value
})

const inactiveCount = computed(() => live.value ? millions(live.value.i) : '')

const fileTitle = computed(() => {
  if (!profileCount.value) return ''
  const profile = `${profileCount.value.toLocaleString('en-US')} rows in carriers_details, census status A and P, snapshot ${meta.value?.dataset_version}.`
  if (!live.value) return `${profile} Status I is not in this search file.`
  const census = `Live census az4n-8mr2 on this page load: ${live.value.a.toLocaleString('en-US')} active, ${live.value.p.toLocaleString('en-US')} pending, ${live.value.i.toLocaleString('en-US')} inactive.`
  const vintage = sameVintage.value
    ? 'Active plus pending equals this snapshot.'
    : 'Active plus pending does not equal this snapshot, so the inactive figure is the live census, not the snapshot.'
  return `${profile} ${census} ${vintage} Inactive rows are not in the search file.`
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
  try {
    const res = await fetch('https://data.transportation.gov/resource/az4n-8mr2.json?$select=status_code,count(*)%20as%20n&$group=status_code')
    if (!res.ok) return
    const rows = await res.json() as { status_code?: string, n?: string }[]
    const pick = (code: string) => {
      const row = rows.find(item => item.status_code === code)
      const count = Number(row?.n)
      return Number.isSafeInteger(count) && count >= 0 ? count : null
    }
    const a = pick('A')
    const p = pick('P')
    const i = pick('I')
    if (a == null || p == null || i == null) return
    live.value = { a, p, i }
  } catch {
    live.value = null
  }
})
</script>

<template>
  <NuxtLink v-if="carrierCount && fileDate" to="/status" class="tdot-footer-file" :class="{ 'is-stack': stacked }" :title="fileTitle">
    <span class="tdot-census-line"><span class="tdot-census-n">{{ carrierCount }}</span> active + pending · {{ fileDate }}</span>
    <span v-if="inactiveCount" class="tdot-census-line"><span class="tdot-census-n">{{ inactiveCount }}</span> inactive<template v-if="!sameVintage"> live</template></span>
  </NuxtLink>
</template>

<style scoped>
.tdot-footer-file {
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
  font-size: 12px;
  font-weight: 400;
  line-height: 1.25;
  text-align: right;
}
.tdot-footer-file.is-stack .tdot-census-n { font-weight: 400; }
.tdot-footer-file:hover { color: var(--omc-accent, #008938); }
</style>
