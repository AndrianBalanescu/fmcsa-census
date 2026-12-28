<script setup lang="ts">
import { computed, ref } from 'vue'
import type { InspectionPulseDay } from '~/composables/useInspectionPulse'
import { MONTHS, dayOf, isoDate, monthOf, sumOf, sumText, yearOf } from './pulseDays'

const props = defineProps<{ days: InspectionPulseDay[] }>()

const PAGE = 12
const shown = ref(PAGE)
const oosOnly = ref(false)

// Newest month first. Only months that have a history row get a line.
const months = computed(() => {
  const groups = new Map<number, InspectionPulseDay[]>()
  for (let i = props.days.length - 1; i >= 0; i--) {
    const day = props.days[i]!
    if (oosOnly.value && !day.oosEvents) continue
    const key = Math.floor(day.date / 100)
    const list = groups.get(key)
    if (list) list.unshift(day)
    else groups.set(key, [day])
  }
  return [...groups].map(([key, days]) => ({
    key,
    label: `${MONTHS[monthOf(days[0]!.date) - 1]} ${yearOf(days[0]!.date)}`,
    days,
    // The month total stays the whole month, also when only OOS days are drawn.
    sum: sumOf(props.days.filter(d => Math.floor(d.date / 100) === key)),
  }))
})
const size = (n: number) => `${34 + Math.min(n - 1, 4) * 6}px`
const text = (d: InspectionPulseDay) => `${isoDate(d.date)}: ${d.inspections} history rows · ${d.oosEvents} with recorded OOS`
</script>

<template>
  <div>
    <label class="dots-filter"><input v-model="oosOnly" type="checkbox" @change="shown = PAGE"> Only days with recorded OOS</label>
    <p class="dots-key">The number in a dot is history rows that day. Under it is the day of the month. A red dot has recorded OOS.</p>
    <p v-if="!months.length" class="dots-key">No day with recorded OOS in this history file.</p>
    <ol class="dots-months">
      <li v-for="m in months.slice(0, shown)" :key="m.key">
        <div class="dots-head"><b>{{ m.label }}</b><span>{{ sumText(m.sum) }}</span></div>
        <ul>
          <li v-for="d in m.days" :key="d.date" :title="text(d)" :aria-label="text(d)">
            <span class="dot" :class="{ oos: d.oosEvents }" :style="{ width: size(d.inspections), height: size(d.inspections) }">{{ d.inspections }}</span>
            <small>{{ dayOf(d.date) }}</small>
          </li>
        </ul>
      </li>
    </ol>
    <button v-if="months.length > shown" type="button" class="dots-more" @click="shown += PAGE">Older months ({{ months.length - shown }} more)</button>
  </div>
</template>

<style scoped>
.dots-filter { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; }
.dots-key { font-size: 12px; color: #687a86; }
.dots-months { margin: 0; padding: 0; list-style: none; }
.dots-months > li { display: flex; flex-wrap: wrap; gap: 8px 16px; padding: 10px 0; border-top: 1px solid #e3eaed; }
.dots-head { display: flex; flex-direction: column; width: 190px; font-size: 14px; color: #263c48; }
.dots-head span { font-size: 11px; color: #687a86; }
.dots-months ul { display: flex; flex: 1 1 300px; flex-wrap: wrap; align-items: flex-end; gap: 10px; margin: 0; padding: 0; list-style: none; }
.dots-months ul li { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.dot { display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #bfe5d3; color: #0b3d2c; font-size: 15px; font-weight: 700; }
.dot.oos { background: #c94b5d; color: #fff; }
small { font-size: 11px; color: #687a86; }
.dots-more { margin-top: 10px; padding: 6px 14px; border: 1px solid #d6e2e6; border-radius: 6px; background: #fff; font-size: 13px; cursor: pointer; }
</style>
