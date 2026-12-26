<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  title: 'Report & corrections — OhMyCarrier',
  meta: [
    {
      name: 'description',
      content: 'How to report a mistake, dispute federal data, or raise a private privacy or safety concern about an OhMyCarrier record.'
    }
  ]
})

const SUBJECT = 'OhMyCarrier correction'
const BODY = [
  'USDOT:',
  'Field or record:',
  'What the page shows:',
  'What it should show:',
  'Snapshot date shown on the page:',
  'Link or page address:',
  ''
].join('\n')
const mailto = `mailto:hi@ohmycarrier.com?subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(BODY)}`
</script>

<template>
  <div class="max-w-3xl mx-auto px-4 py-8 space-y-4 text-slate-700">
    <header class="space-y-2">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700">Contact</p>
      <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">Report &amp; corrections</h1>
      <p class="text-sm leading-relaxed">
        OhMyCarrier is an independent view of a dated public FMCSA snapshot. It is not an FMCSA service and cannot
        change a federal record. Three different problems go three different ways — pick the one that fits.
      </p>
    </header>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-2">
      <h2 class="text-lg font-bold text-slate-900">1. Something on this site is wrong</h2>
      <p class="text-sm leading-relaxed">
        A field mapped incorrectly, a count that does not match the snapshot, a broken page, or an accessibility
        barrier is ours to fix. Send the USDOT or record, the field, what the page shows, what you expected, and the
        snapshot date printed on the page.
      </p>
      <p class="text-sm">
        <a :href="mailto" class="text-emerald-700 font-semibold hover:underline">Email a correction to hi@ohmycarrier.com</a>
      </p>
      <p class="text-xs text-slate-500">
        Public code and issue tracking: <a href="https://github.com/AndrianBalanescu/fmcsa-census/issues" target="_blank" rel="noopener noreferrer" class="text-emerald-700 hover:underline">GitHub issues</a>.
        Do not put personal or private details in a public issue.
      </p>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-2">
      <h2 class="text-lg font-bold text-slate-900">2. The federal data itself is wrong</h2>
      <p class="text-sm leading-relaxed">
        This site republishes FMCSA data and does not edit it. If an inspection, crash, or violation is incorrect,
        FMCSA’s DataQs is the official review path. A registration or filing change is updated through the proper
        FMCSA registration process, not through this site.
      </p>
      <p class="text-sm">
        <a href="https://dataqs.fmcsa.dot.gov/" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">Open FMCSA DataQs ↗</a>
        · <a href="https://safer.fmcsa.dot.gov/CompanySnapshot.aspx" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">Check the official company snapshot ↗</a>
      </p>
      <p class="text-xs text-slate-500">
        DataQs covers federal and state safety data. It is not the route for every address, insurance, or identity
        correction; use the FMCSA form named on the official record for those.
      </p>
    </section>

    <section class="bg-white border border-slate-200 rounded-2xl p-6 space-y-2">
      <h2 class="text-lg font-bold text-slate-900">3. A private privacy, safety, or security concern</h2>
      <p class="text-sm leading-relaxed">
        If a page exposes something that should not be public, or you need a personal-safety or security matter
        handled privately, email the operator directly and say so in the subject. Do not open a public issue for it.
      </p>
      <p class="text-sm">
        <a href="mailto:hi@ohmycarrier.com?subject=Private%20concern" class="text-emerald-700 font-semibold hover:underline">Email a private concern</a>
        · security reports are listed in
        <a href="/.well-known/security.txt" class="text-emerald-700 font-semibold hover:underline">security.txt</a>
      </p>
      <p class="text-xs text-slate-500">
        Send only what is needed to identify the record. Please do not send Social Security numbers, passwords, or
        identity documents. The operator cannot promise that a federal source, a search engine, or a file someone
        already downloaded will delete a copy.
      </p>
    </section>

    <nav class="text-sm flex flex-wrap gap-3" aria-label="Related pages">
      <NuxtLink to="/privacy" class="text-emerald-700 font-semibold hover:underline">Privacy &amp; storage</NuxtLink>
      <NuxtLink to="/faq" class="text-emerald-700 font-semibold hover:underline">FAQ</NuxtLink>
      <NuxtLink to="/status" class="text-emerald-700 font-semibold hover:underline">Status</NuxtLink>
    </nav>
  </div>
</template>
