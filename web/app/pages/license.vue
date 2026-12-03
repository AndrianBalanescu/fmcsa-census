<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'License — OhMyCarrier',
  meta: [
    {
      name: 'description',
      content: 'The OhMyCarrier web app and ingestion code are AGPL-3.0-or-later. Public FMCSA records stay in the public domain.'
    }
  ]
})
</script>

<template>
  <div class="max-w-3xl mx-auto px-4 py-8 space-y-6">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700">AGPL-3.0-or-later</div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">License</h1>
      <p class="text-slate-600 text-sm leading-relaxed">
        The application code and the ingestion scripts are licensed under the GNU Affero General Public License, version 3 or later. The text is in <code>LICENSE</code> at the repository root.
      </p>
      <p class="text-slate-600 text-sm leading-relaxed">
        The carrier records this app displays are U.S. government works published by FMCSA. Those records are not covered by the code license.
      </p>
      <p class="text-slate-600 text-sm leading-relaxed">
        A search result is a row from a dated public snapshot. It is not an operating clearance, a safety verdict, or a statement about who controls an email address.
      </p>
    </div>
  </div>
</template>
