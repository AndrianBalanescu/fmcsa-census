<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getCarrierInspectionPulse, type InspectionPulseDay } from '~/composables/useInspectionPulse'
const props = defineProps<{ dot: number }>()
const days = ref<InspectionPulseDay[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const activeDay = ref<{start:number;end:number;inspections:number;oosEvents:number;withoutOos:number} | null>(null)
const totals = computed(() => days.value.reduce((a,d) => ({ inspections:a.inspections+d.inspections, oos:a.oos+d.oosEvents }),{inspections:0,oos:0}))
const maxDay = computed(() => Math.max(1,...days.value.map(d=>d.inspections)))
// Bucket the full calendar span so the x-axis is time, not "active days". Each bucket is
// one flex column that fills the row width; empty buckets stay visible as gaps.
const BUCKETS = 120
function toDateNum(v:number){const s=String(v);return Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6,8))}
function todayUtc(){const n=new Date();return Date.UTC(n.getUTCFullYear(),n.getUTCMonth(),n.getUTCDate())}
// Right edge is today, not the last inspection. A quiet stretch stays empty.
const axis = computed(() => {
  if (!days.value.length) return null
  const t0 = toDateNum(days.value[0]!.date)
  const last = toDateNum(days.value[days.value.length - 1]!.date)
  const t1 = Math.max(last, todayUtc())
  return { t0, last, t1, span: Math.max(1, t1 - t0) }
})
const buckets = computed(() => {
  if (!axis.value) return [] as {start:number;end:number;inspections:number;oosEvents:number;withoutOos:number}[]
  const { t0, t1, span } = axis.value
  const step = span / BUCKETS
  const out = Array.from({length:BUCKETS}, (_,i)=>({start:t0+i*step,end:i===BUCKETS-1?t1:t0+(i+1)*step,inspections:0,oosEvents:0,withoutOos:0}))
  for (const d of days.value) {
    const t = toDateNum(d.date)
    const i = Math.min(BUCKETS-1, Math.max(0, Math.floor((t - t0) / step)))
    out[i]!.inspections += d.inspections; out[i]!.oosEvents += d.oosEvents; out[i]!.withoutOos += d.withoutOos
  }
  return out
})
const yearMarks = computed(() => {
  if (!axis.value) return [] as {label:string;pct:number}[]
  const { t0, t1, span } = axis.value
  const marks: {label:string;pct:number}[] = []
  for (let y = new Date(t0).getUTCFullYear(); y <= new Date(t1).getUTCFullYear(); y++) {
    const t = Date.UTC(y, 0, 1)
    marks.push({ label: String(y).slice(2), pct: t <= t0 ? 0 : ((t - t0) / span) * 100 })
  }
  return marks
})
const maxBucket = computed(() => Math.max(1,...buckets.value.map(b=>b.inspections)))
function bucketLabel(b:{start:number;end:number}){const f=(t:number)=>new Date(t).toISOString().slice(0,10);return `${f(b.start)} → ${f(b.end)}`}
function bucketDescription(b:{start:number;end:number;inspections:number;withoutOos:number;oosEvents:number}){return `${bucketLabel(b)}: ${b.inspections} inspections · ${b.withoutOos} without recorded OOS · ${b.oosEvents} with recorded OOS`}
function dateLabel(value:number){const s=String(value);return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`}
function description(d:InspectionPulseDay){return `${dateLabel(d.date)}: ${d.inspections} inspections · ${d.withoutOos} without recorded OOS · ${d.oosEvents} with recorded OOS`}
onMounted(async()=>{try{days.value=await getCarrierInspectionPulse(props.dot)}catch(e){error.value=e instanceof Error?e.message:String(e)}finally{loading.value=false}})
</script>
<template>
  <section class="inspection-pulse" aria-label="Inspection outcome pulse">
    <header><span class="pulse-title">Inspection pulse <b>{{ loading ? '…' : totals.inspections.toLocaleString() }}</b></span><span class="pulse-legend"><i class="green"/>No recorded OOS <i class="red"/>Recorded OOS <b v-if="!loading">{{ totals.oos }}</b></span></header>
    <p v-if="loading" role="status">Loading inspection history…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!days.length">No inspection events returned from this snapshot.</p>
    <template v-else>
      <div class="pulse-candles" role="list" aria-label="Inspections over calendar time, oldest to newest">
        <div v-for="(b,i) in buckets" :key="i" class="candle" role="listitem" tabindex="0" :aria-label="bucketDescription(b)" :title="bucketDescription(b)" @mouseenter="activeDay = b" @mouseleave="activeDay = null" @focus="activeDay = b" @blur="activeDay = null">
          <span class="bar" :style="{height:`${b.inspections ? Math.max(3, b.inspections/maxBucket*40) : 0}px`}">
            <span v-if="b.oosEvents" class="red" :style="{flex:b.oosEvents}"/><span v-if="b.withoutOos" class="green" :style="{flex:b.withoutOos}"/>
          </span>
        </div>
      </div>
      <div class="pulse-readout" aria-live="polite">{{ activeDay ? bucketDescription(activeDay) : 'Hover or focus a bar for its date range and recorded outcomes.' }}</div>
      <div class="years" aria-hidden="true"><span v-for="y in yearMarks" :key="y.label" :style="{left:`${y.pct}%`}">{{ y.label }}</span></div>
      <footer><span>{{ dateLabel(days[0]!.date) }}</span><span>Last inspection {{ axis ? new Date(axis.last).toISOString().slice(0,10) : '' }} · axis through today · empty is no inspection in this file · not a safety score</span><span>today</span></footer>
    </template>
  </section>
</template>
<style scoped>
.inspection-pulse{padding:8px 10px 6px;border-top:1px solid #e2e8f0;background:linear-gradient(180deg,#f9fbfc,#fff)}header{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.pulse-title{font-size:11px;color:#687a86}.pulse-title b{font-size:15px;color:#263c48;margin-left:5px;font-variant-numeric:tabular-nums}.pulse-legend{display:flex;gap:5px;align-items:center;font-size:10px;color:#71808a}.pulse-legend i{width:6px;height:6px;border-radius:2px}.green{background:#6fbf9d}.red{background:#d97885}.pulse-candles{display:flex;align-items:flex-end;gap:1px;height:44px;width:100%;padding:2px 0 3px}.candle{position:relative;display:flex;flex-direction:column;justify-content:flex-end;flex:1 1 0;min-width:0;height:100%;border-radius:2px;outline-offset:2px;cursor:help;transition:filter .12s}.bar{display:flex;flex-direction:column;width:100%;border-radius:2px;overflow:hidden}.bar>span{min-height:2px}.candle:hover,.candle:focus-visible{filter:brightness(.9);outline:1px solid #456371}.pulse-tooltip{display:none}.pulse-readout{font-size:10px;color:#586e7c;min-height:14px;margin:2px 0 3px}.years{position:relative;height:12px;margin:0 0 2px}.years span{position:absolute;top:0;font-size:9px;color:#8b9aa3;transform:translateX(-50%)}.years span:first-child{transform:none}footer{display:flex;justify-content:space-between;gap:8px;color:#7a8793;font-size:10px}footer span:nth-child(2){text-align:center}p{font-size:11px;color:#6b7e89;margin:8px 0}@media(max-width:600px){footer{flex-wrap:wrap}footer span:nth-child(2){order:3;flex-basis:100%}.pulse-legend{font-size:10px}}
</style>
