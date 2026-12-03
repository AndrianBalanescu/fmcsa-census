<script setup lang="ts">
import { useHead } from '#imports'
import { siteUrl } from '~/composables/useSiteUrl'
import { ExternalLink, Code2 } from 'lucide-vue-next'

useHead({
  title: 'Machine API & Parquet Reference — TransparentDOT',
  meta: [
    { name: 'description', content: 'JSON query parameters for each published column, plus the static Parquet file downloads.' }
  ]
})
</script>

<template>
  <div class="w-full flex-1 flex flex-col h-[calc(100vh-64px)] min-h-[600px]">
    <div class="bg-slate-900 border-b border-slate-800 px-4 py-2.5 flex items-center justify-between text-xs text-slate-300">
      <div class="flex items-center gap-2">
        <Code2 class="w-4 h-4 text-emerald-400" />
        <span class="font-bold text-white">Machine API &amp; Parquet Reference</span>
        <span class="hidden sm:inline text-slate-400">· JSON query service and static Parquet files</span>
      </div>
      <div class="flex items-center gap-3">
        <a
          :href="siteUrl('openapi.json')"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 hover:underline"
        >
          <span>openapi.json</span>
          <ExternalLink class="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
    <iframe
      :src="siteUrl('api-docs/scalar.html')"
      class="w-full flex-1 border-0 bg-[#0b171c]"
      title="TransparentDOT API Reference"
    />
  </div>
</template>
