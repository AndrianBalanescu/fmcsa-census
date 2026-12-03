<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'About — OhMyCarrier',
  meta: [
    { name: 'description', content: 'Look up a carrier by DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date. In your browser.' }
  ]
})
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 py-8 space-y-6">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
        The public carrier record, open in your browser.
      </h1>
      <p class="text-slate-600 text-sm leading-relaxed">
        One dated FMCSA snapshot. The company, the out-of-service order, the authority filing, the fleet, and the inspections, without sending the search to a server.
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
        A dispatcher has a phone number and half a minute. OhMyCarrier opens that company's public record: who filed it, whether an out-of-service order is on the snapshot, what authority is on file, and what changed since the previous extract. A blank safety rating stays Unrated.
      </p>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
        <h2 class="text-base font-bold text-slate-900">For your daily research</h2>
        <ul class="text-xs sm:text-sm text-slate-600 space-y-2 list-disc list-inside">
          <li>Look up a DOT, MC, name, officer, phone, email, VIN, plate, or report number.</li>
          <li>Open the filing: authority, BIPD, cargo, bond, safety rating, and the out-of-service order.</li>
          <li>Read the filed fleet and drivers, the 24-month inspection and crash counts, and the inspection list for that DOT, including roadside VIN and plate sightings and shipper names from inspections.</li>
          <li>Open other DOTs that share the same phone, email, or address.</li>
          <li>Save several DOTs on a list and share the link. Embed one DOT.</li>
          <li>Census fleet steps appear when the change ledger has a previous census snapshot to compare.</li>
        </ul>
      </div>

      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
        <h2 class="text-base font-bold text-slate-900">The file stays in your browser</h2>
        <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
          Search runs on the published Parquet files in this browser. There is no account and no carrier-search server on the query path.
        </p>
        <p class="text-xs text-slate-500 leading-relaxed">
          Downloads, browser resources, and network conditions affect performance.
        </p>
      </div>
    </div>

    <div class="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-xs sm:text-sm text-amber-900 space-y-2">
      <h2 class="font-bold text-base text-amber-950">Public snapshot. Confirm the load.</h2>
      <p class="leading-relaxed">
        The page shows the public file on the date printed on it. Out of service is the order. Authority is the common, contract, and broker filing. Each publication day we ask FMCSA's live API about 40 carriers and record whether their allowed-to-operate flag matches that order. FMCSA does not publish a daily quota, so 40 is our ceiling, and an HTTP 429 stops the day. The key stays on the publisher. The count stays in that ledger.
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
