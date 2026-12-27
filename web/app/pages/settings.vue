<script setup lang="ts">
import { ref } from 'vue'
import { useHead } from '#imports'
import DeskSelect from '~/components/DeskSelect.vue'
import QcKeyGuide from '~/components/QcKeyGuide.vue'
import { AUTHORITY_OPTIONS, SEARCH_FIELD_OPTIONS, TYPE_SCALE_OPTIONS, type DeskAuthority, type DeskSearchField, type DeskTypeScale } from '~/stores/deskSettings'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { useQcMobile } from '~/composables/useQcMobile'

useHead({
  title: 'Settings — OhMyCarrier',
  meta: [
        { name: 'description', content: 'Browser settings: the six search files stored on this browser, your FMCSA QCMobile web key, the search field and filters that open with the page, the type scale, and the inactive-filing display.' }
  ]
})

const {
  showInactiveFilings,
  defaultSearchField,
  defaultAuthority,
  defaultHazmatOnFile,
  defaultOosOnFile,
  typeScale,
  setShowInactiveFilings,
  setDefaultSearchField,
  setDefaultAuthority,
  setDefaultHazmatOnFile,
  setDefaultOosOnFile,
  setTypeScale,
  exportSettings,
  importSettings
} = useDeskSettings()

const { hasKey, qcPersistent, saveQcKey, forgetQcKey } = useQcMobile()
const keyDraft = ref('')
// Persisting a credential survives the tab, so it is an explicit choice.
const rememberKey = ref(false)
const keyError = ref<string | null>(null)
const importError = ref<string | null>(null)
const historyNote = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

function saveKey() {
  const clean = keyDraft.value.trim()
  if (!clean) {
    keyError.value = 'Paste your QCMobile web key first.'
    return
  }
  keyError.value = null
  saveQcKey(clean, rememberKey.value)
  keyDraft.value = ''
}

function forgetKey() {
  const stored = forgetQcKey()
  keyDraft.value = ''
  keyError.value = stored
    ? null
    : 'The key is cleared from this tab, but this browser blocked removal of the stored copy. Clear site data for this site in your browser settings.'
}

function clearSearchHistory() {
  historyNote.value = ''
  try {
    localStorage.removeItem('omc_history')
  } catch {
    historyNote.value = 'This browser blocked access to stored data, so search history could not be cleared here.'
    return
  }
  if (localStorage.getItem('omc_history') !== null) {
    historyNote.value = 'Search history is still present after the clear attempt. Clear site data for this site in your browser settings.'
    return
  }
  historyNote.value = 'Saved search terms were cleared. Cached pages and any downloaded files are separate; clear site data or your browser downloads to remove those.'
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  importError.value = null
  if (!file) return
  try {
    await importSettings(file)
  } catch (err: any) {
    importError.value = err?.message || String(err)
  }
}
</script>

<template>
  <div class="max-w-3xl mx-auto px-4 py-8 space-y-4">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-2">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700">This browser</p>
      <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">Settings</h1>
      <p class="text-sm text-slate-600 leading-relaxed">
        These choices stay on this browser. A shared search link still uses the query in that link. The JSON file below is the search and display choices. It does not contain the QCMobile web key.
      </p>
    </div>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <h2 class="text-lg font-bold text-slate-900">FMCSA QCMobile web key</h2>
      <p class="text-sm text-slate-600 leading-relaxed">
        This is your key from FMCSA. The browser sends it only to mobile.fmcsa.dot.gov when you compare one carrier. The compare confirms this cut against the live response, and shows what that call returns beside the filing already on the page.
      </p>
      <QcKeyGuide />
      <p v-if="hasKey" class="text-sm font-semibold text-emerald-800">
        {{ qcPersistent ? 'A key is saved in this browser.' : 'A key is saved for this tab.' }} The value is not shown again.
      </p>
      <label for="qcmobile-web-key" class="block text-sm font-semibold text-slate-800">QCMobile web key</label>
      <input
        id="qcmobile-web-key"
        v-model="keyDraft"
        type="password"
        autocomplete="off"
        placeholder="Paste QCMobile web key"
        class="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
        @keyup.enter="saveKey"
      >
      <label class="flex items-center gap-2 text-sm text-slate-700">
        <input v-model="rememberKey" type="checkbox">
        <span>Keep the key in this browser after the tab closes</span>
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold" @click="saveKey">Save key</button>
        <button v-if="hasKey" type="button" class="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold" @click="forgetKey">Forget key</button>
      </div>
      <p v-if="keyError" class="text-xs text-rose-700">{{ keyError }}</p>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <h2 class="text-lg font-bold text-slate-900">Search opens on</h2>
      <p class="text-sm text-slate-600 leading-relaxed">
        These are the starting choices on a blank search. Clearing the search box returns to them. A link that already names a USDOT, an MC number, or a text query uses that link.
      </p>
      <label class="block text-sm font-semibold text-slate-800">
        Search field
        <DeskSelect
          class="mt-1 w-full"
          :model-value="defaultSearchField"
          :options="[...SEARCH_FIELD_OPTIONS]"
          aria-label="Search field"
          @update:model-value="setDefaultSearchField((Array.isArray($event) ? $event[0] : $event) as DeskSearchField)"
        />
      </label>
      <label class="block text-sm font-semibold text-slate-800">
        Authority letter
        <DeskSelect
          class="mt-1 w-full"
          :model-value="defaultAuthority"
          :options="AUTHORITY_OPTIONS.map(option => ({ value: option.value, label: option.label }))"
          aria-label="Authority letter"
          @update:model-value="setDefaultAuthority((Array.isArray($event) ? $event[0] : $event) as DeskAuthority)"
        />
      </label>
      <label class="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <input type="checkbox" class="mt-1" :checked="defaultHazmatOnFile" @change="setDefaultHazmatOnFile(($event.target as HTMLInputElement).checked)">
        <span>
          <span class="block text-sm font-semibold text-slate-900">Start with hazmat on the filing</span>
          <span class="block text-xs text-slate-600 mt-1">Limits a new search to rows whose census hazmat indicator is on file.</span>
        </span>
      </label>
      <label class="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <input type="checkbox" class="mt-1" :checked="defaultOosOnFile" @change="setDefaultOosOnFile(($event.target as HTMLInputElement).checked)">
        <span>
          <span class="block text-sm font-semibold text-slate-900">Start with a company out-of-service order on file</span>
          <span class="block text-xs text-slate-600 mt-1">Limits a new search to rows that have an unrescinded company order date. This is the order file, not a roadside out-of-service mark.</span>
        </span>
      </label>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <h2 class="text-lg font-bold text-slate-900">Type scale</h2>
      <p class="text-sm text-slate-600 leading-relaxed">
        Compact, desk, or large. The choice stays on this browser and scales the counts, the category chips, and the opened record.
      </p>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Type scale">
        <button
          v-for="option in TYPE_SCALE_OPTIONS"
          :key="option.value"
          type="button"
          class="px-3 py-2 rounded-lg text-xs font-semibold border"
          :class="typeScale === option.value ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-300 text-slate-800'"
          :aria-pressed="typeScale === option.value"
          @click="setTypeScale(option.value as DeskTypeScale)"
        >{{ option.label }}</button>
      </div>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <h2 class="text-lg font-bold text-slate-900">Shared phone, email, and address</h2>
      <label class="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <input
          type="checkbox"
          class="mt-1"
          :checked="showInactiveFilings"
          @change="setShowInactiveFilings(($event.target as HTMLInputElement).checked)"
        >
        <span>
          <span class="block text-sm font-semibold text-slate-900">Show inactive filings on a shared key</span>
          <span class="block text-xs text-slate-600 mt-1 leading-relaxed">
            The harvest already counts census status I rows that use the same phone, email, or address as an active registration. With this on, that count sits beside the active count, and opening one key also lists those inactive filings, each marked Inactive. The switch does not rescan the census.
          </span>
        </span>
      </label>
    </section>

    <BrowserDatasetPanel />

    <section class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-3">
      <h2 class="text-lg font-bold text-slate-900">Saved on this browser</h2>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold" @click="exportSettings">Export JSON</button>
        <button type="button" class="px-3 py-2 rounded-lg border border-slate-300 text-slate-800 text-xs font-semibold" @click="fileInput?.click()">Import JSON</button>
        <button type="button" class="px-3 py-2 rounded-lg border border-slate-300 text-slate-800 text-xs font-semibold" @click="clearSearchHistory">Clear search history</button>
        <input ref="fileInput" type="file" accept="application/json,.json" class="hidden" aria-label="Import settings JSON" @change="onFile">
      </div>
      <p v-if="importError" class="text-xs text-rose-700">{{ importError }}</p>
      <p v-if="historyNote" class="text-xs text-slate-600">{{ historyNote }}</p>
    </section>
  </div>
</template>
