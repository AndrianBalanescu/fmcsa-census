<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useHead } from '#imports'
import { siteUrl } from '~/composables/useSiteUrl'
import { ExternalLink, Database, ShieldCheck, CheckCircle2, RefreshCw } from 'lucide-vue-next'

useHead({
  title: 'Sources — OhMyCarrier',
  meta: [
    { name: 'description', content: 'Public FMCSA datasets behind OhMyCarrier: census, authority, insurance, inspections, crashes, and the snapshot date.' }
  ]
})

const sources = [
  { key: 'census', id: 'az4n-8mr2', name: 'Carrier census', desc: 'Carrier identifiers, names, addresses, contacts, fleet, and registration fields.' },
  { key: 'carrier_awh', id: '6eyk-hxee', name: 'Authority & Insurance', desc: 'Authority statuses and insurance filing fields joined by USDOT.' },
  { key: 'inspections', id: 'fx4q-ay7w', name: 'Safety Inspections', desc: 'Roadside safety inspection events (Levels 1–6), duration, facility type, gross weight, and OOS breakdowns.' },
  { key: 'crashes', id: 'aayw-vxb3', name: 'Reported Crashes', desc: 'Commercial motor vehicle crash reports filed by state police: fatalities, injuries, and tow-aways.' },
  { key: 'oos_orders', id: 'p2mt-9ige', name: 'Out-of-Service orders', desc: 'FMCSA out-of-service orders. Effective status derives from rescind date, not the dataset STATUS field — see the data integrity guide.' },
  { key: 'revocations', id: 'wb4f-neki', name: 'Authority suspensions', desc: 'Operating-authority suspension history (Motus RevokeSuspend, all with history) joined by USDOT.' },
  { key: 'insurance', id: 'c5y8-a4uz', name: 'Motus insurance filings', desc: 'BMC-84/85 filings joined by USDOT: insurer or trust, policy number, and effective date. The snapshot shows the filing row.' },
  { key: 'sms_violations', id: '8mt8-2mdr', name: 'FMCSR Violations Detail', desc: 'Specific roadside safety violations (SMS Input): regulatory citation codes, human-readable descriptions, and Out-Of-Service severity.' }
]

const generatedAt = ref('')
const upstreamUpdated = ref<Record<string, number>>({})

function fmtUtc(epoch: number): string {
  if (!epoch) return ''
  return new Date(epoch * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

onMounted(async () => {
  try {
    const res = await fetch(siteUrl('data/change-feed-meta.json'), { cache: 'no-cache' })
    if (!res.ok) throw new Error(String(res.status))
    const meta = await res.json()
    generatedAt.value = (meta.generated_at || '').slice(0, 16).replace('T', ' ') + ' UTC'
    upstreamUpdated.value = meta.sources || {}
  } catch {
    // Badge stays hidden when the manifest is unavailable (offline / first deploy).
  }
})
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 py-8 space-y-6">
    <div class="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
      <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
        <Database class="w-4 h-4" /> Open source · Open data · Open method
      </div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
        Where this snapshot comes from.
      </h1>
      <p class="text-slate-600 leading-relaxed text-sm sm:text-base">
        OhMyCarrier reads public FMCSA files: census, authority, insurance, inspections, crashes, out-of-service orders, and authority suspensions. Each dossier shows when this copy was cut. The method is in this repository.
      </p>
      <div>
        <NuxtLink to="/" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition">
          <span>Open carrier search</span>
          <span aria-hidden="true">→</span>
        </NuxtLink>
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
      <h2 class="text-lg font-bold text-slate-900">Where the data comes from</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
        <div v-for="s in sources" :key="s.id" class="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
          <a :href="`https://data.transportation.gov/d/${s.id}`" target="_blank" rel="noopener noreferrer" class="font-bold text-emerald-800 hover:underline flex items-center gap-1">
            {{ s.name }} · {{ s.id }} <ExternalLink class="w-3.5 h-3.5" />
          </a>
          <p class="text-slate-600 text-xs">{{ s.desc }}</p>
          <p v-if="upstreamUpdated[s.key]" class="text-[10px] uppercase tracking-wide text-slate-400">
            Snapshot source updated {{ fmtUtc(upstreamUpdated[s.key]) }}
          </p>
        </div>
      </div>
      <div v-if="generatedAt" class="flex items-center gap-1.5 text-xs text-slate-500">
        <RefreshCw class="w-3.5 h-3.5" />
        <span>Snapshot generated {{ generatedAt }} — sources re-checked on every refresh run.</span>
      </div>
      <p class="text-xs text-slate-500">
        Refresh runs daily at 12:17 UTC. Every snapshot ships a <code>meta.json</code> manifest with checksums and row counts.
      </p>
    </div>

    <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-3">
      <h2 class="text-lg font-bold text-slate-900">How the numbers are computed</h2>
      <ul class="text-xs sm:text-sm text-slate-600 space-y-2 list-disc list-inside">
        <li><strong>Carrier profile:</strong> census identifiers, address, and contact fields; authority and insurance filing columns; out-of-service orders and rescind history; MCS-150 recency. Official operating permission (allowed to operate) is verified on demand against the live FMCSA QCMobile API with timestamp — bulk datasets do not carry official operating permission.</li>
        <li><strong>Shipper names:</strong> text recorded on FMCSA inspection rows (fx4q-ay7w) and counted in this snapshot. The count is the file's row count, not a standing national total. A name is not a current customer and not a verified bill of lading.</li>
        <li><strong>Broker filings (BMC-84/85):</strong> surety or trust company, policy number, and effective date from Motus filings (c5y8-a4uz). The page shows the filing. It does not file a claim.</li>
        <li><strong>Safety and inspections:</strong> over a rolling 731-day window — inspection counts, violation counts, out-of-service counts, and reported crashes. Raw counts from the snapshot. No rate is shown as a grade.</li>
        <li><strong>Out-of-service:</strong> the app shows raw counts of inspections that ended out of service, from the federal inspection file. Rates and national averages were removed from the interface: the rate is our arithmetic on federal counts, and the national figures are a fixed 2009–2010 constant, not a value FMCSA publishes with the dataset.</li>
        <li><strong>Per-type inspections &amp; Facilities:</strong> vehicle inspections cover levels 1/2/5/6 (verified against official QCMobile API), with direct deep-linking to physical weigh stations and scale facilities in the Inspection Observatory.</li>
      </ul>
    </div>

    <div class="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-xs sm:text-sm text-amber-900 space-y-2">
      <h2 class="font-bold text-base text-amber-950">Records are leads, not verdicts</h2>
      <p class="leading-relaxed">
        Matching an officer, address or phone can support research but does not prove fraud, common ownership or identity. Verify critical safety, authority and insurance decisions against current official records.
      </p>
    </div>
  </div>
</template>
