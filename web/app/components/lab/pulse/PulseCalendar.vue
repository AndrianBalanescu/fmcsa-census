<script setup lang="ts">
import { computed, ref } from 'vue'
import type { InspectionPulseDay } from '~/composables/useInspectionPulse'
import { MONTHS, WEEKDAYS, isoDate, sumOf, sumText, todayYmd, yearOf, yearsOf, ymd } from './pulseDays'

const props = defineProps<{ days: InspectionPulseDay[] }>()

const years = computed(() => yearsOf(props.days))
const byDate = computed(() => new Map(props.days.map(d => [d.date, d])))
const chosen = ref<number | null>(null)
const picked = ref<number | null>(null)
const year = computed(() => chosen.value ?? (props.days.length ? yearOf(props.days[props.days.length - 1]!.date) : years.value[0]!))
const total = computed(() => sumOf(props.days.filter(d => yearOf(d.date) === year.value)))

// Columns are weeks, rows are Sunday through Saturday. A day with no row is zero-filled.
const grid = computed(() => {
  const first = new Date(Date.UTC(year.value, 0, 1))
  const lead = first.getUTCDay()
  const today = todayYmd()
  const cells: { date: number; col: number; row: number; month: number; row_: InspectionPulseDay | undefined; future: boolean }[] = []
  for (let i = 0; ; i++) {
    const at = new Date(Date.UTC(year.value, 0, 1 + i))
    if (at.getUTCFullYear() !== year.value) break
    const date = ymd(year.value, at.getUTCMonth() + 1, at.getUTCDate())
    cells.push({ date, col: Math.floor((i + lead) / 7) + 2, row: at.getUTCDay() + 2, month: at.getUTCMonth(), row_: byDate.value.get(date), future: date > today })
  }
  return cells
})
const monthLabels = computed(() => grid.value.filter(c => c.date % 100 === 1).map(c => ({ col: c.col, label: MONTHS[c.month]! })))

const level = (n: number) => n >= 4 ? 4 : n
function text(date: number) {
  const row = byDate.value.get(date)
  const day = `${WEEKDAYS[new Date(`${isoDate(date)}T00:00:00Z`).getUTCDay()]} ${isoDate(date)}`
  return row ? `${day}: ${row.inspections} history rows · ${row.oosEvents} with recorded OOS` : `${day}: no inspection row`
}
</script>

<template>
  <div class="cal">
    <div class="cal-years">
      <button v-for="y in years" :key="y" type="button" :aria-pressed="y === year" @click="chosen = y; picked = null">{{ y }}</button>
    </div>
    <p class="cal-total"><b>{{ year }}</b> · {{ sumText(total) }}</p>
    <div class="cal-scroll">
      <div class="cal-grid">
        <span v-for="m in monthLabels" :key="m.label" class="cal-month" :style="{ gridColumn: m.col, gridRow: 1 }">{{ m.label }}</span>
        <span v-for="(w, i) in WEEKDAYS" :key="w" class="cal-weekday" :style="{ gridColumn: 1, gridRow: i + 2 }">{{ i % 2 ? w : '' }}</span>
        <button
          v-for="c in grid" :key="c.date" type="button" class="cal-day"
          :class="[c.row_ ? `l${level(c.row_.inspections)}` : 'none', { oos: c.row_?.oosEvents, future: c.future, on: picked === c.date }]"
          :style="{ gridColumn: c.col, gridRow: c.row }"
          :disabled="c.future" :title="text(c.date)" :aria-label="text(c.date)" @click="picked = c.date"
        >{{ c.row_ && c.row_.inspections > 1 ? c.row_.inspections : '' }}</button>
      </div>
    </div>
    <p class="cal-read" aria-live="polite">{{ picked ? text(picked) : 'Click a day to read it.' }}</p>
    <p class="cal-key">
      <i class="cal-day none" /> no row
      <i class="cal-day l1" /> 1 <i class="cal-day l2" /> 2 <i class="cal-day l3" /> 3 <i class="cal-day l4" /> 4+
      <i class="cal-day l2 oos" /> recorded OOS that day
    </p>
  </div>
</template>

<style scoped>
.cal-years { display: flex; flex-wrap: wrap; gap: 6px; }
.cal-years button { padding: 4px 12px; border: 1px solid #d6e2e6; border-radius: 6px; background: #fff; font-size: 13px; cursor: pointer; }
.cal-years button[aria-pressed="true"] { background: #0f766e; border-color: #0f766e; color: #fff; }
.cal-total, .cal-read { margin: 10px 0; font-size: 14px; color: #263c48; }
.cal-scroll { overflow-x: auto; padding-bottom: 6px; }
.cal-grid { display: grid; grid-template-columns: 30px repeat(54, 17px); grid-template-rows: 16px repeat(7, 17px); gap: 3px; width: max-content; }
.cal-month, .cal-weekday { font-size: 11px; line-height: 16px; color: #687a86; white-space: nowrap; }
.cal-day { display: inline-block; box-sizing: border-box; width: 17px; height: 17px; min-width: 0; min-height: 0; margin: 0; padding: 0; border: 0; border-radius: 4px; font-size: 10px; font-weight: 700; line-height: 17px; color: #0b3d2c; cursor: pointer; }
.cal-day.none { background: #eaeff1; }
.cal-day.l1 { background: #bfe5d3; }
.cal-day.l2 { background: #86cdaf; }
.cal-day.l3 { background: #4fae8a; color: #fff; }
.cal-day.l4 { background: #1f7a5a; color: #fff; }
.cal-day.oos { background: #c94b5d; color: #fff; }
.cal-day.future { background: transparent; box-shadow: inset 0 0 0 1px #eaeff1; cursor: default; }
.cal-day.on { outline: 2px solid #142830; outline-offset: 1px; }
.cal-key { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: #687a86; }
</style>
