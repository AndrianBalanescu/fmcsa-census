<script lang="ts">
interface HourPoint {
  hour: number
  total: number
  with_oos: number
  avg_duration_min: number
}

interface DayPoint {
  day: string
  total: number
  with_oos: number
  avg_duration_min: number
}

interface ClockFile {
  generated_at: string
  source_id: string
  min_date: string
  max_date: string
  hours: HourPoint[]
  days: DayPoint[]
}

let clockCache: ClockFile | null = null
let clockLoad: Promise<ClockFile | null> | null = null

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0
}

export function preloadInspectionClocks(url: string): Promise<ClockFile | null> {
  if (clockCache) return Promise.resolve(clockCache)
  if (!clockLoad) {
    clockLoad = fetch(url, { cache: 'no-cache' })
      .then(res => res.ok ? res.json() : null)
      .then(payload => {
        const hours = payload?.hourly_by_scope?.ALL
        const days = payload?.dow_by_scope?.ALL
        const window = payload?.window
        if (!Array.isArray(hours) || !Array.isArray(days) || !window?.source_id || !window?.min_date || !window?.max_date) return null
        const cleanHours = hours.filter((row: HourPoint) => finite(row?.hour) && row.hour >= 0 && row.hour <= 23 && finite(row.total))
        const cleanDays = days.filter((row: DayPoint) => typeof row?.day === 'string' && row.day && finite(row.total))
        if (cleanHours.length < 24 || cleanDays.length < 7) return null
        clockCache = {
          generated_at: String(payload.generated_at || ''),
          source_id: window.source_id,
          min_date: window.min_date,
          max_date: window.max_date,
          hours: cleanHours,
          days: cleanDays
        }
        return clockCache
      })
      .catch(() => null)
  }
  return clockLoad
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'

const emit = defineEmits<{ unavailable: [] }>()
const clocks = ref<ClockFile | null>(clockCache)

const hours = computed(() => {
  const rows = clocks.value?.hours ?? []
  const byHour = new Map(rows.map(row => [row.hour, row]))
  return Array.from({ length: 24 }, (_, hour) => byHour.get(hour) || { hour, total: 0, with_oos: 0, avg_duration_min: 0 })
})

const maxHour = computed(() => Math.max(1, ...hours.value.map(row => row.total)))
const maxDay = computed(() => Math.max(1, ...(clocks.value?.days ?? []).map(row => row.total)))

const rhythm = computed(() => {
  const days = clocks.value?.days ?? []
  const total = (name: string) => days.find(row => row.day === name)?.total ?? 0
  const sunday = total('Sun')
  const tuesday = total('Tue')
  const wednesday = total('Wed')
  if (!sunday || !tuesday || !wednesday) return ''
  return `Tuesday is ${(tuesday / sunday).toFixed(1)}× Sunday's inspection count. Wednesday is ${(wednesday / sunday).toFixed(1)}×.`
})

onMounted(async () => {
  clocks.value = await preloadInspectionClocks(siteUrl('data/inspection_analytics.json'))
  if (!clocks.value) emit('unavailable')
})

function count(n: number) {
  return Math.round(n).toLocaleString('en-US')
}

function hourLabel(hour: number) {
  return `${String(hour).padStart(2, '0')}:00`
}
</script>

<template>
  <div v-if="clocks" class="clocks" aria-label="Inspection start hour and weekday">
    <article>
      <header>
        <p>Reported INSP_START_TIME (00:00–23:00 local)</p>
        <h2>24-Hour Inspection Clock (National)</h2>
      </header>
      <div class="bars hours">
        <div v-for="row in hours" :key="row.hour" class="bar">
          <span>{{ hourLabel(row.hour) }}</span>
          <i><b :style="{ width: `${(row.total / maxHour) * 100}%` }" /></i>
          <strong>{{ count(row.total) }}</strong>
        </div>
      </div>
    </article>
    <article>
      <header>
        <p>ISO day of week (INSP_DATE)</p>
        <h2>Weekday vs. Weekend Enforcement Rhythm</h2>
      </header>
      <div class="bars">
        <div v-for="row in clocks.days" :key="row.day" class="bar">
          <span>{{ row.day }}</span>
          <i><b :style="{ width: `${(row.total / maxDay) * 100}%` }" /></i>
          <strong>{{ count(row.total) }}</strong>
        </div>
      </div>
      <p v-if="rhythm" class="note">{{ rhythm }}</p>
    </article>
    <p class="src">{{ clocks.source_id }} · {{ clocks.min_date }} – {{ clocks.max_date }}</p>
  </div>
</template>

<style scoped>
.clocks { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 8px; text-align: left; container-type: inline-size; }
article { background: #f8fbfc; border: 1px solid #dfeaeef0; border-radius: 8px; min-width: 0; }
header { padding: 8px 10px 0; }
header p { margin: 0; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #526b7a; }
header h2 { margin: 2px 0 0; font-size: 13px; letter-spacing: -0.02em; color: #122936; }
.bars { padding: 6px 10px 8px; }
.hours { max-height: 280px; overflow: auto; }
.bar { display: grid; grid-template-columns: 42px 1fr 64px; gap: 8px; align-items: center; margin: 3px 0; }
.bar span, .bar strong { font-size: 10.5px; color: #526b7a; font-variant-numeric: tabular-nums; }
.bar strong { text-align: right; color: #24434d; font-weight: 700; }
.bar i { display: block; height: 7px; background: #e7eef2; border-radius: 99px; overflow: hidden; }
.bar b { display: block; height: 100%; background: var(--omc-accent); border-radius: inherit; }
.note, .src { margin: 0; font-size: 11px; line-height: 1.4; color: #58707e; }
.note { margin: 0 10px 8px; padding: 8px; background: #f4f9f8; border: 1px solid #d2e7e3; border-radius: 8px; }
.src { grid-column: 1 / -1; text-align: right; }
@container (max-width: 720px) {
  .clocks { grid-template-columns: 1fr; }
}
</style>
