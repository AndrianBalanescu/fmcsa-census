<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'About — OhMyCarrier',
  meta: [
    { name: 'description', content: 'OhMyCarrier opens one dated public FMCSA snapshot in the browser: the filing, the fleet, the inspections, the crashes, and the gaps versus the pool.' }
  ]
})
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 py-8 space-y-6">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700">The point of the project</p>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
        One dated public FMCSA snapshot.
      </h1>
      <p class="text-slate-600 text-sm leading-relaxed">
        OhMyCarrier opens that snapshot in the browser: the filing, the fleet, the inspections, the crashes, and the gaps versus the pool. Search runs on the published Parquet files. The driver is the one in the cab, at highway speed, with the freight behind him. The page is the record a dispatcher can reopen.
      </p>
      <p class="text-slate-600 text-sm leading-relaxed">
        The company, the out-of-service order, the authority filing, the fleet, and the inspections sit on that dated copy. Status is the receipt: sizes, row counts, and hashes.
      </p>
      <div>
        <NuxtLink to="/" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition">
          <span>Open carrier search</span>
          <span aria-hidden="true">→</span>
        </NuxtLink>
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-lg font-bold text-slate-900">What the snapshot holds</h2>
      <p class="text-slate-600 text-sm leading-relaxed">
        A dispatcher has a phone number and half a minute. The page opens that company's public record: who filed it, whether an out-of-service order is on the snapshot, what authority is on file, the filed fleet, the 24-month inspection and crash counts, and what changed since the previous extract. A blank safety rating stays Unrated. The record is the filing.
      </p>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
        <h2 class="text-base font-bold text-slate-900">For your daily research</h2>
        <ul class="text-xs sm:text-sm text-slate-600 space-y-2 list-disc list-inside">
          <li>Look up a DOT, MC, name, officer, phone, email, VIN, plate, or report number.</li>
          <li>Open the filing: authority, BIPD, cargo, bond, safety rating, and the out-of-service order.</li>
          <li>Read the filed fleet and drivers, the 24-month inspection and crash counts, the gaps versus the pool, and the inspection list for that DOT, including roadside VIN and plate sightings and shipper names from inspections.</li>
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
        The page shows the public file on the date printed on it. Out of service is an order on that record with no rescind date on this snapshot. It doesn't mean the trucks are parked. Authority is the common, contract, and broker filing.
      </p>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-base font-bold text-slate-900">The code is the cut</h2>
      <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
        The repository is the ingestion and the browser query, so this publication can be inspected. Ten public extracts, checked every five minutes, published as the Parquet the search reads. Status is the receipt. A QCMobile key on an opened record lines the same fields up against the live response.
      </p>
      <div class="pt-2 flex flex-wrap gap-4 text-xs font-semibold">
        <NuxtLink to="/status" class="text-emerald-700 hover:underline">Status &amp; sources →</NuxtLink>
        <a href="https://github.com/AndrianBalanescu/fmcsa-census" target="_blank" rel="noopener noreferrer" class="text-emerald-700 hover:underline">Explore the project on GitHub ↗</a>
      </div>
    </div>
  </div>
</template>
