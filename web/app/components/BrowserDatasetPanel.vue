<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { datasetDisplayName } from '~/composables/useLoadBudget'
import {
  downloadDatasetForOffline,
  formatDatasetBytes,
  listBrowserDatasetCopies,
  purgeDatasetCache,
  type BrowserDatasetInventory
} from '~/composables/useDatasetCache'

const LABELS: Record<string, string> = {
  'carriers_details.parquet': 'Active and pending profiles. A search reads this file.',
  'safety.parquet': '731-day inspection and crash counts for those profiles.',
  'changes.parquet': 'Filing steps kept on the change ledger.',
  'inspections_history.parquet': 'Inspection rows opened from a carrier record.',
  'carrier_shippers.parquet': 'Shipper text counted on those inspections.',
  'broker_bonds.parquet': 'BMC-84 and BMC-85 rows.'
}

const inventory = ref<BrowserDatasetInventory | null>(null)
const loadError = ref<string | null>(null)
const note = ref('')
const busy = ref(false)

const storedCount = computed(() => inventory.value?.copies.filter(copy => copy.matchesPublication).length ?? 0)
const needsDownload = computed(() => {
  const copies = inventory.value?.copies
  if (!copies?.length) return false
  return copies.some(copy => !copy.matchesPublication)
})

function when(iso: string | null): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

function size(bytes: number | null): string {
  if (bytes == null) return '—'
  return formatDatasetBytes(bytes)
}

async function refresh() {
  loadError.value = null
  try {
    inventory.value = await listBrowserDatasetCopies()
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  }
}

async function download() {
  if (busy.value) return
  busy.value = true
  note.value = 'Checking which of the six files this browser still needs…'
  try {
    await downloadDatasetForOffline((progress) => { note.value = progress.message })
    await refresh()
  } catch (err) {
    note.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function removeCopies() {
  if (busy.value) return
  busy.value = true
  note.value = 'Removing the files stored in this browser…'
  try {
    await purgeDatasetCache()
    note.value = 'This browser has no stored copy. The next search reads the publication over the network.'
    await refresh()
  } catch (err) {
    note.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

onMounted(refresh)
</script>

<template>
  <section id="browser-files" class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
    <div class="space-y-2">
      <h2 class="text-lg font-bold text-slate-900">Files kept on this browser</h2>
      <p class="text-sm text-slate-600 leading-relaxed">
        A search reads the profile file inside this tab and does not save it. Other tabs each start their own read.
        The button writes six files into this browser’s private storage. Later searches on this browser read those copies, including in other tabs.
        A new publication with a different hash is downloaded again.
        <template v-if="inventory?.publishedFileCount">
          This publication has {{ inventory.publishedFileCount }} files. These six are the ones a search and an opened record keep locally. The rest are read when a card asks for one USDOT.
        </template>
      </p>
      <p v-if="inventory?.datasetVersion" class="text-xs text-slate-500">
        Publication {{ inventory.datasetVersion }}
        <template v-if="when(inventory.generatedAt)"> · cut {{ when(inventory.generatedAt) }}</template>
      </p>
    </div>

    <p v-if="loadError" class="text-xs text-rose-700">{{ loadError }}</p>
    <p v-else-if="inventory?.storage === 'unavailable'" class="text-sm text-slate-700">
      This browser does not offer private file storage. Search still works. It reads each file from the publication for that tab.
    </p>

    <ul v-if="inventory" class="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
      <li v-for="copy in inventory.copies" :key="copy.filename" class="px-4 py-3 bg-slate-50">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <strong class="text-[13px] text-slate-900" :title="copy.filename">{{ datasetDisplayName(copy.filename) }}</strong>
          <span class="text-[11px] font-semibold uppercase tracking-wide" :class="copy.matchesPublication ? 'text-emerald-800' : 'text-slate-500'">
            {{ copy.matchesPublication ? 'Matches this publication' : (copy.localBytes != null ? 'Different from this publication' : 'Not stored here') }}
          </span>
        </div>
        <p class="mt-1 text-xs text-slate-600">{{ LABELS[copy.filename] ?? 'Published file in this generation.' }}</p>
        <p class="mt-1 text-xs text-slate-500 tabular-nums">
          Published {{ size(copy.publishedBytes) }}
          <template v-if="copy.publishedRows != null"> · {{ copy.publishedRows.toLocaleString() }} rows</template>
          <template v-if="copy.localBytes != null"> · stored {{ size(copy.localBytes) }}</template>
          <template v-if="when(copy.savedAt)"> · written here {{ when(copy.savedAt) }}</template>
        </p>
      </li>
    </ul>

    <p v-if="inventory && inventory.storage === 'available'" class="text-xs text-slate-500">
      {{ storedCount }} of 6 match this publication. The written time is this computer’s clock, converted to UTC. It is not the snapshot time.
    </p>

    <div v-if="inventory?.storage === 'available'" class="flex flex-wrap gap-2">
      <button
        type="button"
        class="px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
        :disabled="busy || !needsDownload"
        @click="download"
      >
        {{ busy ? 'Working…' : (needsDownload ? 'Download the six files' : 'The six files match this publication') }}
      </button>
      <button
        v-if="inventory.copies.some(copy => copy.localBytes != null)"
        type="button"
        class="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
        :disabled="busy"
        @click="removeCopies"
      >
        Remove stored copies
      </button>
    </div>
    <p v-if="note" class="text-xs text-slate-700" role="status">{{ note }}</p>
  </section>
</template>
