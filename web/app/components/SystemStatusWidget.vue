<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { classifyDataset, datasetStatusLabel, type DatasetMeta } from '~/composables/useDatasetSync'
import { Activity, Database, CheckCircle, ExternalLink } from 'lucide-vue-next'

const meta = ref<DatasetMeta | null>(null)
const loading = ref(true)

const freshness = computed(() => {
  if (!meta.value) return { status: 'unknown', label: 'Checking...' }
  const st = classifyDataset(meta.value)
  return {
    status: st,
    label: datasetStatusLabel(st)
  }
})

const carrierCountFormatted = computed(() => {
  const count = meta.value?.row_counts?.carriers_details
  if (!count) return '2.24M'
  return (count / 1e6).toFixed(2) + 'M'
})

onMounted(async () => {
  try {
    const res = await fetch(siteUrl('data/meta.json'), { cache: 'no-store' })
    if (res.ok) {
      meta.value = await res.json()
    }
  } catch {
    // Non-blocking pill
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <NuxtLink
    to="/status"
    class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/5 hover:bg-slate-900/10 border border-slate-300/60 text-slate-700 text-xs font-medium transition group"
    title="View live dataset checksums, Socrata upstream URLs, and pipeline status"
  >
    <span class="relative flex h-2 w-2">
      <span
        v-if="freshness.status === 'current'"
        class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"
      ></span>
      <span
        class="relative inline-flex rounded-full h-2 w-2"
        :class="{
          'bg-emerald-500': freshness.status === 'current',
          'bg-amber-500': freshness.status === 'aging',
          'bg-rose-500': freshness.status === 'stale',
          'bg-slate-400': freshness.status === 'offline' || freshness.status === 'unknown'
        }"
      ></span>
    </span>

    <span class="font-mono text-[11px] text-slate-600">
      {{ carrierCountFormatted }} carriers
    </span>

    <span class="text-slate-300">·</span>

    <span class="text-slate-500 text-[11px] group-hover:text-slate-800 transition">
      FMCSA Synced: {{ meta?.dataset_version || '2026-10-28' }}
    </span>

    <ExternalLink class="w-3 h-3 text-slate-400 group-hover:text-slate-700 transition ml-0.5" />
  </NuxtLink>
</template>
