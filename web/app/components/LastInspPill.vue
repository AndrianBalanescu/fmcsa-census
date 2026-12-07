<script setup lang="ts">
import { computed } from 'vue'
import { formatDate } from '~/composables/useCarrierPresentation'

const props = defineProps<{ date?: string | null }>()

/** Calendar days from newest 24-month inspection date through today. Null = no date in file. */
const FILE_DAYS = 731

/** Hue stops: recent green, ~4 mo yellow, ~9 mo orange-red, file-old / none red. Not an activity verdict. */
const HUE_STOPS: ReadonlyArray<readonly [number, number]> = [
  [0, 142],
  [60, 110],
  [120, 55],
  [270, 22],
  [FILE_DAYS, 8],
]

const shown = computed(() => formatDate(props.date, ''))

function daysBeforeToday(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return null
  const then = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const now = new Date()
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today - then) / 86_400_000)
  return Number.isFinite(days) ? days : null
}

function hueForDays(days: number): number {
  const age = Math.min(FILE_DAYS, Math.max(0, days))
  for (let i = 1; i < HUE_STOPS.length; i++) {
    const [prevDay, prevHue] = HUE_STOPS[i - 1]!
    const [nextDay, nextHue] = HUE_STOPS[i]!
    if (age <= nextDay) {
      const t = (age - prevDay) / (nextDay - prevDay)
      return prevHue + (nextHue - prevHue) * t
    }
  }
  return HUE_STOPS[HUE_STOPS.length - 1]![1]
}

/** Soft green→amber→red for the policeman + label. Missing date uses the red end of the same ramp. */
function toneForDays(days: number | null): string {
  const age = days == null ? FILE_DAYS : Math.min(FILE_DAYS, Math.max(0, days))
  const t = age / FILE_DAYS
  const hue = hueForDays(age)
  const sat = 46 + t * 14
  const lit = 40 - t * 4
  return `hsl(${hue.toFixed(1)} ${sat.toFixed(1)}% ${lit.toFixed(1)}%)`
}

const days = computed(() => shown.value ? daysBeforeToday(shown.value) : null)
const label = computed(() => {
  const n = days.value
  if (!shown.value || n == null) return 'Last inspection: none in 24 mo'
  if (n === 0) return 'Last inspection today'
  if (n === 1) return 'Last inspection 1 day ago'
  if (n > 1) return `Last inspection ${n.toLocaleString('en-US')} days ago`
  return `Last inspection dated ${shown.value}`
})
const title = computed(() => shown.value
  ? `Newest inspection date in the published 24-month safety file: ${shown.value}. Roadside inspections in that file are reported by FMCSA and by state partners. The date is not a stamp from this site and it is not an operating verdict. Green-to-red on this line is only how recent that date is in the file.`
  : `No inspection date in the 24-month safety file. Absence is not an out-of-service order and not a finding that the carrier stopped operating. The red tone marks a missing date in that file, not a score.`)
const tone = computed(() => toneForDays(days.value))
</script>

<template>
  <span class="last-insp" :title="title" :style="{ color: tone }"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M10 24h2v6h-2z" /><path fill="currentColor" d="M21 20H7a3.003 3.003 0 0 1-3-3V6H2v11a5.006 5.006 0 0 0 5 5h14a4.9 4.9 0 0 1 2.105.481L17 28.586L18.414 30l6.307-6.307A4.96 4.96 0 0 1 26 27v3h2v-3a7.01 7.01 0 0 0-7-7" /><path fill="currentColor" d="m25.275 4.039l-7-2a1 1 0 0 0-.55 0l-7 2a1 1 0 0 0-.695 1.203L11 9.123V11a7 7 0 1 0 14 0V9.123l.97-3.88a1 1 0 0 0-.695-1.204M18 4.04l5.795 1.656L23.22 8H19V6h-2v2h-4.219l-.576-2.304ZM18 16a5.006 5.006 0 0 1-5-5v-1h10v1a5.006 5.006 0 0 1-5 5" /></svg>{{ label }}</span>
</template>

<style scoped>
.last-insp {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 100%;
}
.last-insp svg { width: 1em; height: 1em; flex: none; }
.last-insp {
  padding: 0;
  border: 0;
  background: none;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  letter-spacing: 0;
  white-space: nowrap;
}
</style>
