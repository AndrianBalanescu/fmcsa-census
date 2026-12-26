<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'Privacy & browser storage — OhMyCarrier',
  meta: [
    {
      name: 'description',
      content: 'What OhMyCarrier keeps in this browser, what leaves it, how long it stays, and how to clear it. Independent view of a public FMCSA snapshot; no accounts and no advertising tracking.'
    }
  ]
})

const STORED = [
  { key: 'omc_history', what: 'Recent search terms you submitted', life: 'Until you clear it (Settings → Clear search history) or clear site data', who: 'This browser only' },
  { key: 'omc_lists, omc_favorites', what: 'Watchlists and named lists of USDOTs', life: 'Until you delete them or clear site data', who: 'This browser only' },
  { key: 'omc_settings', what: 'Search field, authority, type scale, display choices', life: 'Until you change or clear them', who: 'This browser only' },
  { key: 'omc_dataset_meta', what: 'Last snapshot manifest used for the freshness badge', life: 'Overwritten on each snapshot check', who: 'This browser only' },
  { key: 'omc_sidebar_collapsed', what: 'Whether the sidebar is collapsed', life: 'Until you clear site data', who: 'This browser only' },
  { key: 'QCMobile key (sessionStorage)', what: 'Your FMCSA web key, tab only', life: 'Until the tab closes or you press Forget', who: 'This browser only' },
  { key: 'QCMobile key (localStorage)', what: 'Your FMCSA web key kept between tabs', life: 'Only if you tick “Keep the key…” and press Save; removed by Forget', who: 'This browser only' },
  { key: 'OPFS tdot-cache', what: 'Six dataset files, only if you press Download in Settings', life: 'Until you press Remove stored copies', who: 'This browser only' },
  { key: 'Cache Storage tdot-shell-v1 / tdot-stats-scope-v1', what: 'Cached page shell and verified statistics responses', life: 'Managed by the site; clear with site data', who: 'This browser only' }
]
</script>

<template>
  <div class="max-w-3xl mx-auto px-4 py-8 space-y-4 text-slate-700">
    <header class="space-y-2">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700">This browser</p>
      <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">Privacy &amp; browser storage</h1>
      <p class="text-sm leading-relaxed">
        OhMyCarrier is an independent view of a dated public FMCSA snapshot. It is not an FMCSA service and does not
        act on FMCSA’s behalf. This page describes what stays in your browser, what leaves it, and how to remove it.
        It is not a legal notice for every jurisdiction; the operator’s contact route is on
        <NuxtLink to="/report" class="text-emerald-700 font-semibold hover:underline">Report &amp; corrections</NuxtLink>.
      </p>
    </header>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
      <h2 class="text-lg font-bold text-slate-900">No advertising, no tracking pixels, no account</h2>
      <p class="text-sm leading-relaxed">
        The search runs in your browser over published files. There is no login, no advertising network, and no
        analytics script in this app. Search timing counters shown on screen stay in memory for this tab and are
        never sent anywhere. The site does load its database engine from a public CDN and calls FMCSA’s official API
        only when you choose to compare a record with your own key.
      </p>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
      <h2 class="text-lg font-bold text-slate-900">What leaves your browser</h2>
      <ul class="list-disc pl-5 text-sm space-y-1.5">
        <li>Opening or reloading a link that carries a search in its address (for example <code>?q=…</code>, <code>?dot=…</code>, or a shared list) sends that address to the host and CDN as part of the page request. Typing and searching without reloading does not.</li>
        <li>Reading a dataset file fetches it from the data host. The file request does not contain your search term.</li>
        <li>Comparing with FMCSA sends your key and that one USDOT to <code>mobile.fmcsa.dot.gov</code> over HTTPS. The key appears in that request’s URL; it is never placed in this site’s share links.</li>
        <li>Following a Google Maps link sends the address to Google. That is your browser’s request, not this site’s.</li>
        <li>The host and CDN keep ordinary server logs. Their retention and any optional edge features are set by the operator, not by this page. Request that detail through <NuxtLink to="/report" class="text-emerald-700 font-semibold hover:underline">Report &amp; corrections</NuxtLink> if you need it.</li>
      </ul>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
      <h2 class="text-lg font-bold text-slate-900">What this browser stores</h2>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <tr class="text-slate-500 uppercase tracking-wide text-[10px]">
              <th class="py-1.5 pr-3 font-semibold">Item</th>
              <th class="py-1.5 pr-3 font-semibold">What</th>
              <th class="py-1.5 pr-3 font-semibold">Lifetime</th>
              <th class="py-1.5 font-semibold">Where</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in STORED" :key="row.key" class="border-t border-slate-100 align-top">
              <td class="py-1.5 pr-3 font-mono text-[11px] text-slate-800">{{ row.key }}</td>
              <td class="py-1.5 pr-3">{{ row.what }}</td>
              <td class="py-1.5 pr-3 text-slate-600">{{ row.life }}</td>
              <td class="py-1.5 text-slate-600">{{ row.who }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-xs text-slate-500">
        None of these are advertising identifiers. Clearing your browser’s site data removes all of them at once.
        A downloaded CSV or JSON file is saved by your browser outside this storage and must be deleted separately.
      </p>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
      <h2 class="text-lg font-bold text-slate-900">Control it</h2>
      <p class="text-sm leading-relaxed">
        <NuxtLink to="/settings" class="text-emerald-700 font-semibold hover:underline">Settings</NuxtLink> has Clear
        search history, Forget key, and Remove stored copies. Those buttons report whether the removal actually
        happened. Search history is kept by default so you can repeat a lookup; there is no time limit on it.
      </p>
      <p class="text-sm leading-relaxed">
        A shared link or a copied list can still be opened by someone else. A search that appears in a URL may also
        be recorded by the network that carried it. If you are on a shared computer, clear site data when you finish.
      </p>
    </section>

    <nav class="text-sm flex flex-wrap gap-3" aria-label="Related pages">
      <NuxtLink to="/faq" class="text-emerald-700 font-semibold hover:underline">FAQ</NuxtLink>
      <NuxtLink to="/report" class="text-emerald-700 font-semibold hover:underline">Report &amp; corrections</NuxtLink>
      <NuxtLink to="/license" class="text-emerald-700 font-semibold hover:underline">License</NuxtLink>
      <NuxtLink to="/status" class="text-emerald-700 font-semibold hover:underline">Status</NuxtLink>
    </nav>
  </div>
</template>
