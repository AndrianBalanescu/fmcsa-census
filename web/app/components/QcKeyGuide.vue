<script setup lang="ts">
// Compact, reusable "how to get a webKey" explainer.
// Every link here was fetched and confirmed on 2026-10-26:
//   /QCdevsite/logingovInfo — "create an account first"
//   /QCDevsite/login        — "Log in with Login.gov"
//   /QCdevsite/docs/apiAccess — My WebKeys -> Get a new WebKey -> key displayed on screen
</script>

<template>
  <details class="qc-key-guide mb-1.5 text-[11px] text-slate-600 rounded-md border border-slate-200 bg-slate-50/70">
    <summary class="cursor-pointer select-none px-2 py-1.5 font-semibold text-slate-700">
      How do I get a free FMCSA web key? (4 steps)
    </summary>
    <div class="px-2 pb-2 pt-0.5 space-y-1.5 leading-snug">
      <ol class="list-decimal list-inside space-y-1">
        <li>
          Create a free FMCSA developer account with Login.gov —
          <a href="https://mobile.fmcsa.dot.gov/QCdevsite/logingovInfo" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">create account ↗</a>
        </li>
        <li>
          Log in —
          <a href="https://mobile.fmcsa.dot.gov/QCDevsite/login" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">QCDevsite login ↗</a>
        </li>
        <li>
          Open <em>My WebKeys</em> → <em>Get a new WebKey</em> and submit the form.
        </li>
        <li>
          Copy the key displayed on screen and paste it below, or save it on
          <NuxtLink to="/settings" class="text-emerald-700 font-semibold hover:underline">Settings</NuxtLink>.
          <NuxtLink to="/verify" class="text-emerald-700 font-semibold hover:underline">Full guide (experimental) ↗</NuxtLink>
        </li>
      </ol>
      <div class="text-[10px] text-slate-500">
        Official sources:
        <a href="https://mobile.fmcsa.dot.gov/QCDevsite/docs/apiAccess" target="_blank" rel="noopener noreferrer" class="underline">API access</a>
        ·
        <a href="https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi" target="_blank" rel="noopener noreferrer" class="underline">QCMobile API docs</a>.
        The key stays in this browser and is sent only to mobile.fmcsa.dot.gov.
      </div>
    </div>
  </details>
</template>
