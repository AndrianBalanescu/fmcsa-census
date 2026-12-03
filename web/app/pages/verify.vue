<script setup lang="ts">
import { ref } from 'vue'
import { useHead } from '#imports'
import { siteUrl } from '~/composables/useSiteUrl'
import { KeyRound, ExternalLink, ShieldCheck, AlertCircle, CheckCircle2, MailCheck } from 'lucide-vue-next'
import OpenDocketAuditor from '~/components/OpenDocketAuditor.vue'

useHead({
  title: 'Experimental — carrier records and bounded email checks — OhMyCarrier',
  meta: [
    { name: 'description', content: 'Step-by-step guide to free FMCSA QCMobile verification and in-browser RFC 6376 WebCrypto DKIM email docket auditing in your browser.' }
  ]
})

const activeTab = ref<'fmcsa-key' | 'docket-auditor'>('docket-auditor')

// All official URLs below were opened and confirmed on 2026-10-26.
const steps = [
  {
    title: 'Create a free FMCSA developer account (Login.gov)',
    body: 'FMCSA’s QCMobile API requires a developer account authenticated through Login.gov. It is free; you need an email address and a phone number for Login.gov verification.',
    link: { href: 'https://mobile.fmcsa.dot.gov/QCdevsite/logingovInfo', label: 'Create developer account' }
  },
  {
    title: 'Log in to the QCDevsite developer portal',
    body: 'Use the same Login.gov identity you just created.',
    link: { href: 'https://mobile.fmcsa.dot.gov/QCDevsite/login', label: 'QCDevsite login' }
  },
  {
    title: 'Generate the web key',
    body: 'Open “My WebKeys”, click “Get a new WebKey”, fill in the short form, and submit. FMCSA displays the new key on screen — copy it immediately.',
    link: { href: 'https://mobile.fmcsa.dot.gov/QCDevsite/docs/apiAccess', label: 'API access documentation' }
  },
  {
    title: 'Paste the key in TransparentDOT',
    body: 'Open any carrier, expand it, and paste the key into the “Official API check” box. Choose “keep in this browser” only if you are on a device you control.',
    link: { href: siteUrl(''), label: 'Open carrier search' }
  }
]

const endpoints = [
  { url: 'GET /carriers/{usdot}?webKey=…', desc: 'Official snapshot for one USDOT number. Requested identifier is checked against the returned dotNumber. This matches a record, not the person operating a mailbox.' },
  { url: 'GET /carriers/docket-number/{mc}?webKey=…', desc: 'MC docket lookup, used only when the USDOT lookup returns no record. Never mixed with the USDOT endpoint.' }
]
</script>

<template>
  <div class="max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-7 space-y-5">
    <!-- Verification Method Header & Switcher -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-xs">
      <div>
        <h1 class="text-lg sm:text-xl font-black text-slate-900 tracking-tight flex items-center gap-2 flex-wrap">
          <ShieldCheck class="w-5 h-5 text-emerald-600 shrink-0" />
          <span>Carrier Channel &amp; Docket Verification Workbench</span>
          <span class="text-[10px] font-bold tracking-[0.08em] uppercase text-amber-900 bg-amber-100 border border-amber-300 rounded px-1.5 py-0.5">Experimental</span>
        </h1>
        <p class="text-xs text-slate-500 mt-0.5">
          Off the main menu. Deterministic in-browser RFC 6376 WebCrypto verification, live DoH DNS records, and official FMCSA QCMobile audit. Still experimental.
        </p>
      </div>

      <div class="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl shrink-0">
        <button
          type="button"
          @click="activeTab = 'docket-auditor'"
          class="py-1.5 px-3 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5"
          :class="activeTab === 'docket-auditor' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'"
        >
          <MailCheck class="w-4 h-4 text-sky-600" />
          <span>.eml Docket &amp; DKIM Audit</span>
        </button>
        <button
          type="button"
          @click="activeTab = 'fmcsa-key'"
          class="py-1.5 px-3 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5"
          :class="activeTab === 'fmcsa-key' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'"
        >
          <KeyRound class="w-4 h-4 text-emerald-600" />
          <span>Official FMCSA Key</span>
        </button>
      </div>
    </div>

    <!-- Tab 1: Cryptographic .eml Docket Verifier Workbench -->
    <div v-if="activeTab === 'docket-auditor'">
      <OpenDocketAuditor />
    </div>

    <!-- Tab 2: FMCSA QCMobile Web Key Guide -->
    <div v-else class="space-y-5">
      <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
        <KeyRound class="w-4 h-4" /> Own key · your browser · official answer
      </div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
        Verify “Allowed to operate” against FMCSA — with your own free key.
      </h1>
      <p class="text-slate-600 leading-relaxed text-sm sm:text-base">
        Bulk FMCSA datasets publish no operating permission, so this site shows
        <strong class="text-slate-800">Unverified</strong> until an official answer exists. Bring your own free
        FMCSA QCMobile web key and the record is compared field-by-field against the live API — identity-matched,
        with a timestamp. The key never touches our servers; there are none in the request path.
      </p>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
      <h2 class="text-lg font-bold text-slate-900">Get the key — 4 steps</h2>
      <ol class="space-y-3">
        <li v-for="(s, i) in steps" :key="s.title" class="flex gap-3">
          <span class="flex-none w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center mt-0.5">{{ i + 1 }}</span>
          <div class="min-w-0">
            <div class="font-semibold text-slate-900 text-sm">{{ s.title }}</div>
            <p class="text-xs sm:text-sm text-slate-600 leading-relaxed mt-0.5">{{ s.body }}</p>
            <a
              :href="s.link.href"
              target="_blank" rel="noopener noreferrer"
              class="inline-flex items-center gap-1 mt-1 text-xs font-semibold text-emerald-700 hover:underline"
            >
              {{ s.link.label }} <ExternalLink class="w-3 h-3" />
            </a>
          </div>
        </li>
      </ol>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-2">
        <h2 class="text-base font-bold text-slate-900 flex items-center gap-1.5"><ShieldCheck class="w-4 h-4 text-emerald-600" /> What the key can do</h2>
        <ul class="text-xs sm:text-sm text-slate-600 space-y-1.5 list-disc list-inside">
          <li>Read one carrier's official snapshot at a time, exactly as FMCSA serves it.</li>
          <li>Fill in <code>allowedToOperate</code> (Y/N) plus <code>oosDate</code> for that USDOT.</li>
          <li>Cross-check the profile and safety fields the API returns against the live record.</li>
        </ul>
      </div>
      <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-2">
        <h2 class="text-base font-bold text-slate-900 flex items-center gap-1.5"><AlertCircle class="w-4 h-4 text-amber-600" /> What it cannot do</h2>
        <ul class="text-xs sm:text-sm text-slate-600 space-y-1.5 list-disc list-inside">
          <li>No bulk verification: QCMobile is rate-limited and paginated at 50 records.</li>
          <li>No EIN, no credit, no bond amount, no officer history — FMCSA does not publish those here.</li>
          <li>A Y/N is a snapshot at fetch time, not a continuous monitoring service.</li>
        </ul>
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-base font-bold text-slate-900">Endpoints used</h2>
      <div v-for="e in endpoints" :key="e.url" class="text-xs sm:text-sm">
        <code class="text-slate-800 font-semibold">{{ e.url }}</code>
        <p class="text-slate-600 leading-relaxed mt-0.5">{{ e.desc }}</p>
      </div>
      <p class="text-xs text-slate-500">
        Official reference:
        <a href="https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">QCMobile API</a>
        ·
        <a href="https://mobile.fmcsa.dot.gov/QCDevsite/docs/apiAccess" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">API access</a>
        ·
        <a href="https://mobile.fmcsa.dot.gov/QCDevsite/docs/apiElements" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-semibold hover:underline">Response elements</a>
      </p>
    </div>

    <div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-xs sm:text-sm text-emerald-950 space-y-2">
      <h2 class="font-bold text-base flex items-center gap-1.5"><CheckCircle2 class="w-4 h-4" /> What you see after a check</h2>
      <p class="leading-relaxed">
        <strong>Unverified</strong> → <strong>Allowed (Official)</strong> or <strong>Not Allowed (Official)</strong>,
        with the exact fetch timestamp in the tooltip and in the expanded Status box. Only an identity-matched answer —
        official <code>dotNumber</code> equal to the requested USDOT and a value of exactly <code>Y</code> or <code>N</code> —
        replaces Unverified. Anything else stays Unverified.
      </p>
      <p class="text-emerald-900/80">
        Storage: <code>sessionStorage</code> by default (cleared when the tab closes) or <code>localStorage</code> only if you tick
        “keep in this browser”. “Forget key” wipes both immediately.
      </p>
    </div>
    </div>

    <div class="text-xs">
      <NuxtLink to="/" class="text-emerald-700 font-semibold hover:underline">← Back to carrier search</NuxtLink>
    </div>
  </div>
</template>
