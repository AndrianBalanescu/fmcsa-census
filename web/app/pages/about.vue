<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'About — OhMyCarrier',
  meta: [
    { name: 'description', content: 'No software prevents the fraud for you. The leak is the person on the other end of the message. The tool is a dated public FMCSA snapshot.' }
  ]
})
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 py-8 space-y-6">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700">The point of the project</p>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
        No software prevents the fraud for you.
      </h1>
      <p class="text-slate-600 text-sm leading-relaxed">
        I started this project disgusted by the products on the market. Each one stays under review until the leak in the pipe is found. The leak is the person on the other end of the message. You match the filing, then you call the number you looked up. The driver is the one in the cab, at highway speed, with the freight behind him. The office holds the email. He holds the truck, and he is the one who cannot buy diesel when a wrong report freezes the week.
      </p>
      <p class="text-slate-600 text-sm leading-relaxed">
        The tool under that is one dated FMCSA snapshot, open in your browser: the company, the out-of-service order, the authority filing, the fleet, and the inspections.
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
        A dispatcher has a phone number and half a minute. The page opens that company's public record: who filed it, whether an out-of-service order is on the snapshot, what authority is on file, and what changed since the previous extract. A blank safety rating stays Unrated. The record is the filing. The person still makes the call.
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
        The page shows the public file on the date printed on it. Out of service is an order on that record with no rescind date on this snapshot. It doesn't mean the trucks are parked. Authority is the common, contract, and broker filing.
      </p>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-base font-bold text-slate-900">Open implementation, explicit limits</h2>
      <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
        The repository exposes the ingestion and browser-query code so its behavior can be inspected. Data is selected, normalized, and aggregated; this is not a complete mirror of every FMCSA system or API.
      </p>
      <div class="pt-2 flex flex-wrap gap-4 text-xs font-semibold">
        <NuxtLink to="/status" class="text-emerald-700 hover:underline">Status &amp; sources →</NuxtLink>
        <a href="https://github.com/AndrianBalanescu/fmcsa-census" target="_blank" rel="noopener noreferrer" class="text-emerald-700 hover:underline">Explore the project on GitHub ↗</a>
      </div>
    </div>
  </div>
</template>
