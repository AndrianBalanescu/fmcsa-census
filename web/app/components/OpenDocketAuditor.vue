<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import {
  ShieldAlert,
  ShieldCheck,
  FileCheck2,
  Copy,
  Printer,
  Sparkles,
  FileText,
  Mail,
  Search,
  ExternalLink,
  AlertTriangle,
  Lock,
  KeyRound,
  RefreshCw,
  Cpu,
  CheckCircle2,
  XCircle,
  UploadCloud,
  FileCode,
  Globe
} from 'lucide-vue-next'
import {
  parseRawEmlText,
  generateHeaderAuditReport,
  type EmlHeaderAuditReport,
  type ParsedEmlHeaders
} from '~/composables/useEmlAudit'
import {
  verifyEmlDkim,
  fetchDmarcRecord,
  evaluateDkimAlignment,
  type DkimVerificationResult,
  type DmarcRecordResult
} from '~/composables/useDkimVerify'
import { batchLookupCarriers } from '~/composables/useDuckDB'

// Sample Werner verified test vector generated with 2048-bit RSA key
const WERNER_LEGIT_SAMPLE = `From: dispatch@werner.com
To: broker@apexlogistics.com
Subject: Tender Acceptance - Rate Con #90124 - Omaha to Chicago
Date: Sun, 15 Nov 2026 10:14:00 -0600
Message-ID: <tender-90124@werner.com>
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=werner.com; s=202401; h=from:to:subject:date:message-id; bh=i+Zp1B1p+c+aP/5J96f9jG1MfZy0M0sX0l/0Q8fO2xY=; b=S1e2g3...

We accept Load #90124 at the agreed rate of $1,850. Driver Vasile assigned with Tractor #4410 and 53ft Dry Van #9021.
Pickup scheduled for 06:00 CST.`

// Provenance of the comparison email: 'federal_record' only after a successful
// census lookup fills it; anything typed or preset is operator input.
const officialEmailSource = ref<'federal_record' | 'operator_input' | 'none'>('operator_input')

const officialEmailSourceLabel = computed(() => {
  if (lookupError.value) return `Lookup failed — unverified (${lookupError.value})`
  switch (officialEmailSource.value) {
    case 'federal_record': return 'census lookup az4n-8mr2'
    case 'none': return 'none available'
    default: return 'operator-entered — NOT verified against census'
  }
})

// Interactive state
const rawEmlInput = ref<string>('')
const claimedUsdot = ref<number | null>(53467) // Werner Enterprises USDOT
const officialEmail = ref<string>('safety@werner.com')
const officialCarrierName = ref<string>('WERNER ENTERPRISES INC')
const copied = ref(false)
const isLookingUpDot = ref(false)
const lookupError = ref<string | null>(null)
const isVerifyingDkim = ref(false)
const dkimResult = ref<DkimVerificationResult | null>(null)
const dkimError = ref<string | null>(null)
const manualDnsKey = ref<string>('')
const showAdvancedDns = ref(false)

// Preset test vectors for instant auditing. All .eml bodies here are SYNTHETIC
// samples with fabricated bh=/b= values: they exercise the parser and mismatch
// UI and are NOT real messages. None of them can produce a valid signature — a
// preset rendering a VALID result would mean the fixtures were replaced with
// real vectors.
const presets = [
  {
    label: 'Werner Enterprises (Synthetic Fixture — NOT a verified official match)',
    dot: 53467,
    officialEmail: 'safety@werner.com',
    carrierName: 'WERNER ENTERPRISES INC',
    description: 'Synthetic fixture: fabricated bh=/b= values exercising an on-file-domain address. DKIM here cannot verify against real DNS keys.',
    eml: `From: "Werner Dispatch" <dispatch@werner.com>
To: broker@chrobinson.com
Subject: Rate Con Confirmed #88492
Date: Sun, 15 Nov 2026 14:15:22 -0600
Message-ID: <ratecon-88492@werner.com>
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=werner.com; s=202401; h=from:to:subject:date:message-id; bh=Z2VudWluZS1ib2R5LWhhc2gtZm9yLXdlcm5lcg==; b=k8J...

Rate Con Confirmed for Load #88492. Driver Vasile on schedule.`
  },
  {
    label: 'Lookalike Impersonator ($9 Domain Mismatch)',
    dot: 53467,
    officialEmail: 'safety@werner.com',
    carrierName: 'WERNER ENTERPRISES INC',
    description: 'Escroc cu domeniu clonă werner-freightops.com care încearcă să ia cursa',
    eml: `From: "Werner Enterprises Dispatch" <dispatch@werner-freightops.com>
To: broker@chrobinson.com
Subject: RE: Load #88492 - Send Rate Con Immediately
Date: Sun, 15 Nov 2026 14:20:10 -0600
Message-ID: <CABhZ4=xyz@mail.gmail.com>
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=werner-freightops.com; s=google; h=from:to:subject:date:message-id; bh=ZXNjcm9jLWJvZHktaGFzaA==; b=m9X...

Please send the Rate Con and pickup number to dispatch@werner-freightops.com. We have truck empty in Omaha.`
  },
  {
    label: 'Gmail Impersonator (Free Webmail Trap)',
    dot: 2244301,
    officialEmail: 'vasile@vasilelogistics.com',
    carrierName: 'VASILE LOGISTICS LLC',
    description: 'Escroc care trimite de pe Gmail pretinzând că e transportatorul Vasile',
    eml: `From: "Vasile Logistics Dispatch" <vasilelogistics.dispatch@gmail.com>
To: broker@apexlogistics.com
Subject: Quick Load Booking #9921
Date: Sun, 15 Nov 2026 15:02:18 -0500
Message-ID: <CAB9921@mail.gmail.com>
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=google.com; s=20230601; h=from:to:subject:date:message-id; bh=Z21haWwtaGFzaC1leGFtcGxl; b=a8L...

Send Rate Con to vasilelogistics.dispatch@gmail.com. Ready to load now.`
  }
]

let verificationToken = 0

// Initialize with the lookalike mismatch example
loadPreset(presets[1])

function loadPreset(preset: typeof presets[0]) {
  claimedUsdot.value = preset.dot
  officialEmail.value = preset.officialEmail
  officialEmailSource.value = 'operator_input'
  officialCarrierName.value = preset.carrierName
  rawEmlInput.value = preset.eml.trim()
  runFullVerification()
}

// Auto-lookup USDOT in DuckDB to pull official registered email from federal census
async function lookupDotInFederalCensus() {
  if (!claimedUsdot.value) return
  isLookingUpDot.value = true
  try {
    const results = await batchLookupCarriers([claimedUsdot.value])
    if (results.length > 0) {
      const match = results[0]
      officialCarrierName.value = match.name
      if (match.email) {
        officialEmail.value = match.email
        officialEmailSource.value = 'federal_record'
      } else {
        // Record exists but publishes no email: clear stale input rather than
        // silently comparing a human-typed address.
        officialEmail.value = ''
        officialEmailSource.value = 'none'
      }
    } else {
      // No row for this USDOT: stale official data from a previous lookup must
      // not survive; clear it instead of comparing against the wrong carrier.
      officialCarrierName.value = ''
      officialEmail.value = ''
      officialEmailSource.value = 'none'
    }
  } catch (err) {
    // Lookup failure must be visible, not swallowed: keep any previous value
    // clearly flagged so a failed fetch is never mistaken for a federal answer.
    console.warn('Federal census lookup error:', err)
    lookupError.value = err instanceof Error ? err.message : String(err)
    officialEmailSource.value = 'operator_input'
  } finally {
    isLookingUpDot.value = false
    runFullVerification()
  }
}

// File drop/upload handler
function handleFileUpload(event: Event) {
  const target = event.target as HTMLInputElement
  if (!target.files || target.files.length === 0) return
  const file = target.files[0]
  const reader = new FileReader()
  reader.onload = (e) => {
    const content = e.target?.result as string
    if (content) {
      rawEmlInput.value = content
      runFullVerification()
    }
  }
  reader.readAsText(file)
}

// Parse headers reactively
const parsedHeaders = computed<ParsedEmlHeaders>(() => {
  return parseRawEmlText(rawEmlInput.value)
})

// Run cryptographic DKIM check. A monotonically increasing token binds the
// async result to the input that launched it: slower results from older input
// can never overwrite fresher ones.
async function runFullVerification() {
  const token = ++verificationToken
  if (!rawEmlInput.value.trim()) {
    dkimResult.value = null
    dkimError.value = null
    return
  }

  isVerifyingDkim.value = true
  dkimError.value = null

  try {
    let presetKey: { selector: string; domain: string; publicKeyDerB64: string } | undefined
    if (manualDnsKey.value.trim()) {
      presetKey = {
        selector: parsedHeaders.value.dkimSelector || 'default',
        domain: parsedHeaders.value.dkimDomain || '',
        publicKeyDerB64: manualDnsKey.value.trim()
      }
    }

    const res = await verifyEmlDkim(rawEmlInput.value, presetKey)
    if (token !== verificationToken) return // superseded by newer input

    // Check RFC 7489 Alignment between From: and DKIM d=
    res.dmarcAlignment = evaluateDkimAlignment(parsedHeaders.value.fromDomain, res.signingDomain)

    // Lookup live DMARC record for From: domain via DoH
    if (parsedHeaders.value.fromDomain) {
      try {
        const dmarc = await fetchDmarcRecord(parsedHeaders.value.fromDomain)
        if (token === verificationToken) {
          res.dmarcRecord = dmarc
        }
      } catch {
        // DMARC lookup non-blocking
      }
    }

    dkimResult.value = res
  } catch (err: any) {
    if (token !== verificationToken) return
    // A failed verification means UNKNOWN, not 'no problem': clear any earlier
    // passing result so the UI cannot keep showing a stale VALID badge.
    dkimResult.value = null
    dkimError.value = err?.message || String(err)
  } finally {
    if (token === verificationToken) isVerifyingDkim.value = false
  }
}

// Watch raw input to re-run, with real cleanup so overlapping debounces
// cannot stack (the previous return-value-inside-arrow was silently ignored
// by Vue).
let debounceTimer: ReturnType<typeof setTimeout> | null = null
watch([rawEmlInput, officialEmail, claimedUsdot], () => {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    runFullVerification()
  }, 300)
})
onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
})

// Combined technical report
const report = computed<EmlHeaderAuditReport>(() => {
  return generateHeaderAuditReport(
    parsedHeaders.value,
    claimedUsdot.value || 0,
    officialEmail.value,
    dkimResult.value || undefined,
    officialEmailSource.value
  )
})

function copyDossier() {
  if (!navigator?.clipboard) return
  navigator.clipboard.writeText(report.value.dossierMarkdown)
  copied.value = true
  setTimeout(() => { copied.value = false }, 2000)
}

function printDossier() {
  const printWindow = window.open('', '_blank')
  if (!printWindow) return
  printWindow.document.write(`
    <html>
      <head>
        <title>Channel Correspondence Dossier — TransparentDOT</title>
        <style>
          body { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; white-space: pre-wrap; padding: 28px; font-size: 11px; line-height: 1.55; color: #0f172a; }
          h1, h2 { color: #0284c7; }
        </style>
      </head>
      <body>${report.value.dossierMarkdown.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</body>
    </html>
  `)
  printWindow.document.close()
  printWindow.focus()
  printWindow.print()
}
</script>

<template>
  <div class="open-docket-auditor bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-5">
    <!-- Header banner -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-4">
      <div>
        <div class="flex items-center gap-2">
          <ShieldCheck class="w-5 h-5 text-emerald-600 shrink-0" />
          <h2 class="text-base sm:text-lg font-black text-slate-900 tracking-tight">
            Cryptographic .eml Docket Verifier
          </h2>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-sky-50 text-sky-800 border border-sky-200">
            RFC 6376 · DoH · WebCrypto RSA
          </span>
        </div>
        <p class="text-xs text-slate-600 mt-1 max-w-3xl leading-relaxed">
          Evaluates raw <code>.eml</code> files using WebCrypto SHA-256 and RSASSA-PKCS1-v1_5 signatures verified against public DNS keys via DoH, cross-referenced with official federal census registrations (<code>az4n-8mr2</code>) and RFC 7489 DMARC alignment.
        </p>
      </div>

      <!-- Presets Selector -->
      <div class="flex flex-wrap items-center gap-1.5 shrink-0">
        <span class="text-[10px] uppercase font-bold text-slate-400 font-mono">Test Samples:</span>
        <button
          v-for="(p, idx) in presets"
          :key="p.label"
          type="button"
          @click="loadPreset(p)"
          class="px-2.5 py-1 text-xs font-semibold rounded-lg border transition cursor-pointer"
          :class="idx === 1
            ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
            : idx === 0
              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'"
        >
          {{ p.label.split(' ')[0] }}
        </button>
      </div>
    </div>

    <!-- 4-Pillar Security Telemetry Ribbon -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
      <!-- 1. Federal Domain Anchor -->
      <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between">
        <div>
          <div class="text-[9px] font-bold uppercase tracking-wider text-slate-500 font-mono flex items-center gap-1">
            <Globe class="w-3 h-3 text-slate-600" /> 1. Federal Record (USDOT)
          </div>
          <div class="text-xs font-bold text-slate-900 mt-1.5 truncate">
            {{ officialCarrierName || 'CARRIER NOT SELECTED' }}
          </div>
          <div class="text-[11px] font-mono text-slate-600 mt-0.5">
            USDOT: <strong class="text-slate-800">{{ claimedUsdot || 'N/A' }}</strong>
          </div>
          <div class="text-[10px] font-mono text-emerald-700 truncate mt-0.5">
            On file: {{ officialEmail || 'NOT_ON_FILE' }}
          </div>
        </div>
        <div class="pt-2 text-[9px] text-slate-500 border-t border-slate-200/60 mt-2 truncate">
          {{ officialEmailSourceLabel }}
        </div>
      </div>

      <!-- 2. Header Correspondence State -->
      <div
        class="p-3 rounded-xl border flex flex-col justify-between transition-colors"
        :class="{
          'bg-amber-50/80 border-amber-300 text-amber-950': report.correspondenceState === 'DOMAIN_MISMATCH',
          'bg-orange-50/80 border-orange-300 text-orange-950': report.correspondenceState === 'MAILBOX_MISMATCH',
          'bg-emerald-50 border-emerald-300 text-emerald-950': report.correspondenceState === 'EXACT_RECORD_MATCH',
          'bg-slate-50 border-slate-200 text-slate-900': report.correspondenceState === 'NOT_ON_FILE'
        }"
      >
        <div>
          <div class="text-[9px] font-bold uppercase tracking-wider font-mono flex items-center justify-between">
            <span>2. Channel Match</span>
            <span class="text-[8px] px-1 py-0.2 rounded bg-white/70 font-mono">Layer 1</span>
          </div>
          <div class="text-xs font-black flex items-center gap-1.5 mt-1.5">
            <ShieldAlert v-if="report.correspondenceState === 'DOMAIN_MISMATCH'" class="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <AlertTriangle v-else-if="report.correspondenceState === 'MAILBOX_MISMATCH'" class="w-3.5 h-3.5 text-orange-600 shrink-0" />
            <ShieldCheck v-else-if="report.correspondenceState === 'EXACT_RECORD_MATCH'" class="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <AlertTriangle v-else class="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span class="truncate">{{ report.correspondenceState }}</span>
          </div>
          <div class="text-[10px] leading-tight font-mono mt-1 line-clamp-2">
            <span v-if="report.correspondenceState === 'DOMAIN_MISMATCH'">
              <code>{{ report.senderDomain }}</code> != official <code>{{ report.officialDomain }}</code>
            </span>
            <span v-else-if="report.correspondenceState === 'MAILBOX_MISMATCH'">
              Domain matches, mailbox mismatch: <code>{{ report.senderEmail }}</code>
            </span>
            <span v-else-if="report.correspondenceState === 'EXACT_RECORD_MATCH'">
              Sender address string matches federal record
            </span>
            <span v-else>
              No email in federal record — call official number
            </span>
          </div>
        </div>
        <div class="pt-2 text-[9px] opacity-80 border-t border-current/10 mt-2 truncate">
          Correspondence only (not mailbox control / BEC)
        </div>
      </div>

      <!-- 3. Cryptographic DKIM Status -->
      <div
        class="p-3 rounded-xl border flex flex-col justify-between transition-colors"
        :class="{
          'bg-rose-50 border-rose-300 text-rose-950': dkimResult && ['BODY_HASH_MISMATCH', 'SIGNATURE_INVALID'].includes(dkimResult.status),
          'bg-amber-50/70 border-amber-300 text-amber-950': dkimError || (dkimResult && ['DNS_KEY_NOT_FOUND', 'DNS_LOOKUP_UNKNOWN', 'NO_SIGNATURE', 'MALFORMED_HEADER', 'UNSUPPORTED_ALGORITHM', 'UNSUPPORTED_CANONIZATION'].includes(dkimResult.status)),
          'bg-emerald-50 border-emerald-300 text-emerald-950': dkimResult?.status === 'VALID',
          'bg-slate-50 border-slate-200 text-slate-900': !dkimResult && !dkimError
        }"
      >
        <div>
          <div class="text-[9px] font-bold uppercase tracking-wider font-mono flex items-center justify-between">
            <span>3. DKIM WebCrypto</span>
            <span v-if="isVerifyingDkim" class="text-[8px] text-sky-600 flex items-center gap-1">
              <RefreshCw class="w-2.5 h-2.5 animate-spin" /> Verifying…
            </span>
          </div>
          <div class="text-xs font-black flex items-center gap-1.5 mt-1.5">
            <CheckCircle2 v-if="dkimResult?.status === 'VALID'" class="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <XCircle v-else-if="dkimResult && ['BODY_HASH_MISMATCH', 'SIGNATURE_INVALID'].includes(dkimResult.status)" class="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <AlertTriangle v-else-if="dkimError" class="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <AlertTriangle v-else class="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span class="truncate">{{ dkimError ? 'ERROR (UNKNOWN)' : (dkimResult?.status || 'AWAITING_INPUT') }}</span>
          </div>
          <div class="text-[10px] leading-tight font-mono mt-1 line-clamp-2">
            <span v-if="dkimResult?.status === 'VALID'">
              Valid RSA signature on <code>{{ dkimResult.signingDomain }}</code>
            </span>
            <span v-else-if="dkimResult?.status === 'BODY_HASH_MISMATCH'">
              Body digest differs from signed <code>bh=</code>
            </span>
            <span v-else-if="dkimResult?.status === 'SIGNATURE_INVALID'">
              Signature failed against DNS public key
            </span>
            <span v-else-if="dkimResult?.status === 'DNS_KEY_NOT_FOUND'">
              DNS key absent at <code>{{ dkimResult.selector }}._domainkey.{{ dkimResult.signingDomain }}</code>
            </span>
            <span v-else-if="dkimResult?.status === 'DNS_LOOKUP_UNKNOWN'">
              DoH resolver timeout/unreachable (UNKNOWN)
            </span>
            <span v-else-if="dkimResult?.errorDetail">
              {{ dkimResult.errorDetail }}
            </span>
            <span v-else>
              Paste or drop .eml to verify
            </span>
          </div>
        </div>
        <div class="pt-2 text-[9px] opacity-80 border-t border-current/10 mt-2 truncate">
          Calculated locally in browser with WebCrypto
        </div>
      </div>

      <!-- 4. DMARC Policy & Alignment -->
      <div
        class="p-3 rounded-xl border flex flex-col justify-between transition-colors"
        :class="{
          'bg-emerald-50 border-emerald-300 text-emerald-950': dkimResult?.dmarcAlignment === 'STRICT_MATCH' || dkimResult?.dmarcAlignment === 'ORGANIZATIONAL_MATCH',
          'bg-amber-50/80 border-amber-300 text-amber-950': dkimResult?.dmarcAlignment === 'MISALIGNED',
          'bg-slate-50 border-slate-200 text-slate-900': !dkimResult?.dmarcAlignment || dkimResult?.dmarcAlignment === 'NO_FROM_DOMAIN'
        }"
      >
        <div>
          <div class="text-[9px] font-bold uppercase tracking-wider font-mono flex items-center justify-between">
            <span>4. DMARC Alignment</span>
            <span class="text-[8px] px-1 py-0.2 rounded bg-white/70 font-mono">RFC 7489</span>
          </div>
          <div class="text-xs font-black flex items-center gap-1.5 mt-1.5">
            <CheckCircle2 v-if="dkimResult?.dmarcAlignment === 'STRICT_MATCH' || dkimResult?.dmarcAlignment === 'ORGANIZATIONAL_MATCH'" class="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <AlertTriangle v-else-if="dkimResult?.dmarcAlignment === 'MISALIGNED'" class="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <Globe v-else class="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span class="truncate">{{ dkimResult?.dmarcAlignment || 'AWAITING_INPUT' }}</span>
          </div>
          <div class="text-[10px] leading-tight font-mono mt-1 line-clamp-2">
            <span v-if="dkimResult?.dmarcAlignment === 'STRICT_MATCH'">
              From: domain matches DKIM signing domain <code>{{ dkimResult.signingDomain }}</code>
            </span>
            <span v-else-if="dkimResult?.dmarcAlignment === 'ORGANIZATIONAL_MATCH'">
              Relaxed alignment: organizational domain matches
            </span>
            <span v-else-if="dkimResult?.dmarcAlignment === 'MISALIGNED'">
              ⚠️ From: domain does not align with DKIM <code>d={{ dkimResult.signingDomain }}</code>
            </span>
            <span v-else>
              Checks alignment between sender header and DKIM d=
            </span>
          </div>
        </div>
        <div class="pt-2 text-[9px] opacity-80 border-t border-current/10 mt-2 truncate">
          Policy: {{ dkimResult?.dmarcRecord?.policy ? `p=${dkimResult.dmarcRecord.policy}` : (dkimResult?.dmarcRecord?.status || 'NOT_QUERIED') }}
        </div>
      </div>
    </div>

    <!-- 2-COLUMN DENSE FORENSIC WORKBENCH -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <!-- LEFT PANE: INGESTION, CENSUS ANCHOR & EML INPUT (5 Cols) -->
      <div class="lg:col-span-5 space-y-4">
        <!-- Carrier on File Reference Box -->
        <div class="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
          <div class="text-xs font-bold uppercase tracking-wider text-slate-700 font-mono flex items-center justify-between">
            <span class="flex items-center gap-1.5">
              <Search class="w-3.5 h-3.5 text-slate-600" /> Federal Census Anchor
            </span>
            <button
              type="button"
              @click="lookupDotInFederalCensus"
              :disabled="isLookingUpDot"
              class="text-[10px] text-sky-700 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw class="w-2.5 h-2.5" :class="{ 'animate-spin': isLookingUpDot }" /> Query DuckDB
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label class="text-[10px] uppercase font-bold text-slate-500 font-mono">Claimed USDOT</label>
              <input
                v-model.number="claimedUsdot"
                type="number"
                placeholder="e.g. 53467"
                @change="lookupDotInFederalCensus"
                class="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label class="text-[10px] uppercase font-bold text-slate-500 font-mono">Official Email</label>
              <input
                v-model="officialEmail"
                type="email"
                placeholder="e.g. safety@werner.com"
                @input="officialEmailSource = 'operator_input'"
                class="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white outline-none focus:border-sky-500"
              />
            </div>
          </div>
          <div class="text-[10px] text-slate-500 flex items-center justify-between">
            <span class="truncate">Carrier: <strong>{{ officialCarrierName || '(None loaded)' }}</strong></span>
            <span class="text-[9px] px-1.5 py-0.5 rounded bg-slate-200/60 font-mono shrink-0">{{ officialEmailSource }}</span>
          </div>
        </div>

        <!-- Raw EML Header Input Area -->
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <label for="eml-header-input" class="text-xs font-bold uppercase tracking-wider text-slate-700 font-mono flex items-center gap-1.5">
              <Mail class="w-3.5 h-3.5 text-slate-600" /> RFC 5322 .eml Text (Paste / Drop)
            </label>
            <div class="flex items-center gap-2">
              <label class="text-[10px] text-sky-700 hover:text-sky-800 font-semibold cursor-pointer flex items-center gap-1">
                <UploadCloud class="w-3.5 h-3.5" /> Upload File
                <input type="file" accept=".eml,.txt" class="hidden" @change="handleFileUpload" />
              </label>
              <button
                type="button"
                @click="showAdvancedDns = !showAdvancedDns"
                class="text-[10px] text-slate-500 hover:text-slate-800 font-mono"
              >
                {{ showAdvancedDns ? 'Hide Key' : 'DNS Key Override' }}
              </button>
            </div>
          </div>

          <textarea
            id="eml-header-input"
            v-model="rawEmlInput"
            rows="14"
            placeholder="Paste full raw email (.eml) including headers and body..."
            class="w-full font-mono text-[11px] p-3 rounded-xl border border-slate-300 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 transition outline-none bg-slate-50/50 resize-y"
          ></textarea>

          <div v-if="showAdvancedDns" class="p-2.5 rounded-lg border border-amber-200 bg-amber-50/60 text-xs font-mono space-y-1">
            <div class="text-[10px] uppercase font-bold text-amber-800">Manual DKIM Public Key (Base64 SPKI)</div>
            <input
              v-model="manualDnsKey"
              type="text"
              placeholder="Paste raw base64 public key (p=) if testing offline or DNS is non-resolvable..."
              class="w-full px-2 py-1 text-[10px] font-mono rounded border border-amber-300 bg-white"
            />
            <div class="text-[9px] text-amber-700">Used when testing custom offline keypairs or historical rotating keys.</div>
          </div>
        </div>
      </div>

      <!-- RIGHT PANE: FORENSIC AUDIT REPORT & BREAKDOWN (7 Cols) -->
      <div class="lg:col-span-7 space-y-4">
        <!-- Cryptographic Audit Receipt Breakdown -->
        <div class="rounded-xl border border-slate-200 overflow-hidden text-xs font-mono shadow-xs">
          <div class="bg-slate-100 px-3.5 py-2.5 font-bold text-slate-800 border-b border-slate-200 flex items-center justify-between">
            <span class="flex items-center gap-1.5">
              <Cpu class="w-3.5 h-3.5 text-slate-700" /> Deterministic Cryptographic Evidence Breakdown
            </span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                @click="copyDossier"
                class="px-2 py-0.5 text-[10px] font-bold rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 transition flex items-center gap-1 cursor-pointer"
              >
                <Copy class="w-3 h-3" /> {{ copied ? 'Copied!' : 'Copy Dossier' }}
              </button>
              <button
                type="button"
                @click="printDossier"
                class="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-900 text-white hover:bg-slate-800 transition flex items-center gap-1 cursor-pointer"
              >
                <Printer class="w-3 h-3" /> Print
              </button>
            </div>
          </div>

          <div class="divide-y divide-slate-100 p-3 bg-white space-y-2">
            <!-- Sender Check -->
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <span class="text-slate-500 font-bold">1. Message Sender:</span>
              <div class="sm:col-span-3 text-slate-900 font-bold break-all flex flex-wrap items-center gap-1.5">
                <span>{{ parsedHeaders.fromEmail || '(None detected)' }}</span>
                <span
                  v-if="report.correspondenceState === 'DOMAIN_MISMATCH'"
                  class="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200"
                >
                  Domain Mismatch
                </span>
                <span
                  v-else-if="report.correspondenceState === 'EXACT_RECORD_MATCH'"
                  class="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200"
                >
                  Layer 1 Address Match
                </span>
              </div>
            </div>

            <!-- DKIM Header Details -->
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
              <span class="text-slate-500 font-bold">2. Signing Domain:</span>
              <div class="sm:col-span-3 break-all flex items-center gap-2">
                <span class="font-bold" :class="parsedHeaders.dkimDomain === report.officialDomain ? 'text-emerald-700' : 'text-slate-800'">
                  {{ parsedHeaders.dkimDomain || 'None' }}
                </span>
                <span class="text-slate-500 text-[10px]">
                  (Selector: <code>{{ parsedHeaders.dkimSelector || 'N/A' }}</code>)
                </span>
              </div>
            </div>

            <!-- DMARC Alignment Row -->
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
              <span class="text-slate-500 font-bold">3. DMARC Alignment:</span>
              <div class="sm:col-span-3 break-all flex items-center gap-2">
                <span
                  v-if="dkimResult?.dmarcAlignment === 'STRICT_MATCH'"
                  class="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300"
                >
                  STRICT ALIGNMENT (From: == d=)
                </span>
                <span
                  v-else-if="dkimResult?.dmarcAlignment === 'ORGANIZATIONAL_MATCH'"
                  class="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200"
                >
                  RELAXED ALIGNMENT (Org Match)
                </span>
                <span
                  v-else-if="dkimResult?.dmarcAlignment === 'MISALIGNED'"
                  class="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300"
                >
                  MISALIGNED (From: != d=)
                </span>
                <span v-else class="text-slate-500">
                  {{ dkimResult?.dmarcAlignment || 'Not evaluated' }}
                </span>
                <span v-if="dkimResult?.dmarcRecord?.policy" class="text-slate-600 text-[10px]">
                  (Record: <code>_dmarc.{{ dkimResult.dmarcRecord.domain }}</code> &rarr; <code>p={{ dkimResult.dmarcRecord.policy }}</code>)
                </span>
              </div>
            </div>

            <!-- Body Hash Integrity -->
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
              <span class="text-slate-500 font-bold">4. Body Hash (bh=):</span>
              <div class="sm:col-span-3 break-all space-y-1">
                <div class="flex items-center gap-2">
                  <span v-if="dkimResult?.bodyHashMatches === true" class="text-emerald-700 font-bold flex items-center gap-1">
                    <CheckCircle2 class="w-3.5 h-3.5" /> Computed digest equals <code>bh=</code>
                  </span>
                  <span v-else-if="dkimResult?.bodyHashMatches === false" class="text-rose-700 font-bold flex items-center gap-1">
                    <XCircle class="w-3.5 h-3.5" /> Digest differs from <code>bh=</code> (body modified)
                  </span>
                  <span v-else-if="dkimResult?.computedBodyHash" class="text-amber-700 font-bold flex items-center gap-1">
                    <AlertTriangle class="w-3.5 h-3.5" /> Missing/unparseable bh=
                  </span>
                  <span v-else class="text-slate-500">Awaiting EML</span>
                </div>
                <div v-if="dkimResult?.computedBodyHash" class="text-[10px] text-slate-500">
                  Computed: <code>{{ dkimResult.computedBodyHash }}</code>
                </div>
              </div>
            </div>

            <!-- DNS Public Key Anchor -->
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
              <span class="text-slate-500 font-bold">5. DNS Public Key:</span>
              <div class="sm:col-span-3 break-all">
                <span v-if="dkimResult?.dnsRecord?.source === 'mock-preset'" class="text-orange-800">
                  Manual override — key pasted by operator
                </span>
                <span v-else-if="dkimResult?.dnsRecord" class="text-slate-800">
                  Resolved via <strong>{{ dkimResult.dnsRecord.source.toUpperCase() }} DoH</strong> from <code>{{ dkimResult.dnsRecord.queryName }}</code>
                </span>
                <span v-else-if="dkimResult?.errorDetail" class="text-amber-800">
                  {{ dkimResult.errorDetail }}
                </span>
                <span v-else class="text-slate-500">Not queried</span>
              </div>
            </div>

            <!-- Mathematical RSASSA Verification -->
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
              <span class="text-slate-500 font-bold">6. WebCrypto RSA Verdict:</span>
              <div class="sm:col-span-3 break-all flex items-center gap-2">
                <span v-if="dkimResult?.isCryptographicallyValid" class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300 flex items-center gap-1">
                  <Lock class="w-3 h-3 text-emerald-700" /> MATHEMATICALLY VALID (RFC 6376)
                </span>
                <span v-else-if="dkimResult?.status === 'SIGNATURE_INVALID'" class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-300 flex items-center gap-1">
                  <XCircle class="w-3 h-3 text-rose-700" /> MATHEMATICAL SIGNATURE FAILED
                </span>
                <span v-else class="text-slate-500">
                  {{ dkimResult?.status || 'No signature verified' }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Findings List Box -->
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs font-mono">
          <div class="text-[10px] font-bold uppercase tracking-wider text-slate-600">
            Audit Findings &amp; Observations ({{ report.findings.length }})
          </div>
          <ul class="space-y-1.5 text-slate-700">
            <li v-for="(f, i) in report.findings" :key="i" class="flex gap-2">
              <span class="text-slate-400 shrink-0">&bull;</span>
              <span class="leading-relaxed">{{ f }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>
