<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'About OhMyCarrier — Public carrier data, easier to inspect',
  meta: [
    { name: 'description', content: 'Why OhMyCarrier makes public FMCSA carrier records easier to search, inspect and export. Learn what the tool does and what it does not verify.' }
  ]
})
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 py-8 space-y-6">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Public records. Practical tools.</div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
        Carrier research without the unnecessary friction.
      </h1>
      <p class="text-slate-600 leading-relaxed text-sm sm:text-base">
        OhMyCarrier brings public FMCSA carrier records into a searchable workspace for people who need to inspect the details.
      </p>
      <div>
        <NuxtLink to="/" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition">
          <span>Open carrier search</span>
          <span aria-hidden="true">→</span>
        </NuxtLink>
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-lg font-bold text-slate-900">Why this exists</h2>
      <p class="text-slate-600 text-sm leading-relaxed">
        Public transportation records should be easier to explore. OhMyCarrier combines carrier profiles, authority and insurance fields, safety summaries, and observed changes in one interface. The goal is straightforward access to the underlying information, with clear explanations of its limits.
      </p>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
        <h2 class="text-base font-bold text-slate-900">For your daily research</h2>
        <ul class="text-xs sm:text-sm text-slate-600 space-y-2 list-disc list-inside">
          <li>Look up carriers by USDOT, MC, company name, and contact fields.</li>
          <li>Inspect fleet, authority, insurance, and safety information.</li>
          <li>Use bulk lookup, CSV export, and a browser-local watchlist.</li>
          <li>Open a carrier's Changes action to review its observed history.</li>
        </ul>
      </div>

      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
        <h2 class="text-base font-bold text-slate-900">Built around browser-side queries</h2>
        <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
          The dashboard uses DuckDB-WASM to query published Parquet datasets directly in your browser. It does not require a carrier-search database server for each query.
        </p>
        <p class="text-xs text-slate-500 leading-relaxed">
          Downloads, browser resources, and network conditions affect performance.
        </p>
      </div>
    </div>

    <div class="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-xs sm:text-sm text-amber-900 space-y-2">
      <h2 class="font-bold text-base text-amber-950">Research support — not a clearance certificate</h2>
      <p class="leading-relaxed">
        OhMyCarrier is independent of FMCSA and the U.S. Department of Transportation. A record match does not verify the identity of a caller, prove insurance coverage is current, or establish that a carrier is safe or fraudulent. Confirm material decisions with official records, the carrier, and the insurer as appropriate.
      </p>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-base font-bold text-slate-900">Open implementation, explicit limits</h2>
      <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
        The repository exposes the ingestion and browser-query code so its behavior can be inspected. Data is selected, normalized, and aggregated; this is not a complete mirror of every FMCSA system or API.
      </p>
      <div class="pt-2 flex flex-wrap gap-4 text-xs font-semibold">
        <NuxtLink to="/sources" class="text-emerald-700 hover:underline">Read the sources &amp; methodology →</NuxtLink>
        <a href="https://github.com/AndrianBalanescu/fmcsa-census" target="_blank" rel="noopener noreferrer" class="text-emerald-700 hover:underline">Explore the project on GitHub ↗</a>
      </div>
    </div>
  </div>
</template>
