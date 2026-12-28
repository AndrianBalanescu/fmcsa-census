<script setup lang="ts">
import { computed, ref } from 'vue'
import type { InspectionPulseDay } from '~/composables/useInspectionPulse'
import { MONTHS, isoDate, sumOf, sumText, todayYmd, yearOf, yearsOf } from './pulseDays'

const props = defineProps<{ days: InspectionPulseDay[] }>()
const picked = ref<number | null>(null) // yyyymm

const monthDays = computed(() => {
  const map = new Map<number, InspectionPulseDay[]>()
  for (const d of props.days) {
    const key = Math.floor(d.date / 100)
    const list = map.get(key)
    if (list) list.push(d)
    else map.set(key, [d])
  }
  return map
})
const peak = computed(() => Math.max(1, ...[...monthDays.value.values()].map(list => sumOf(list).inspections)))

const rows = computed(() => {
  // A month before the first history row or after today is outside the file, not zero.
  const first = props.days.length ? Math.floor(props.days[0]!.date / 100) : 0
  const now = Math.floor(todayYmd() / 100)
  return yearsOf(props.days).map(year => ({
    year,
    sum: sumOf(props.days.filter(d => yearOf(d.date) === year)),
    cells: MONTHS.map((name, i) => {
      const key = year * 100 + i + 1
      const sum = sumOf(monthDays.value.get(key) || [])
      const outside = !sum.inspections && (key < first || key > now)
      return { key, name, sum, outside }
    }),
  }))
})
const detail = computed(() => picked.value == null ? [] : monthDays.value.get(picked.value) || [])
const title = (name: string, year: number, sum: { inspections: number; oos: number }) => `${name} ${year}: ${sumText(sum)}`
</script>

<template>
  <div>
    <p class="yr-key">Big number: history rows that month. Red line: rows with recorded OOS. Darker means more rows. Click a month to see its days.</p>
    <div class="yr-scroll">
      <table>
        <thead><tr><th>Year</th><th v-for="m in MONTHS" :key="m">{{ m }}</th><th>Total</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.year">
            <th>{{ row.year }}</th>
            <td v-for="c in row.cells" :key="c.key">
              <button
                v-if="c.sum.inspections" type="button" :class="{ oos: c.sum.oos }" :aria-pressed="picked === c.key"
                :style="{ backgroundColor: `rgba(31,122,90,${0.12 + 0.5 * c.sum.inspections / peak})` }"
                :title="title(c.name, row.year, c.sum)" :aria-label="title(c.name, row.year, c.sum)"
                @click="picked = picked === c.key ? null : c.key"
              ><b>{{ c.sum.inspections }}</b><small v-if="c.sum.oos">{{ c.sum.oos }} OOS</small></button>
              <span v-else :title="c.outside ? 'Outside the dates of this history file' : `${c.name} ${row.year}: no inspection row`">{{ c.outside ? '' : '·' }}</span>
            </td>
            <td class="yr-total"><b>{{ row.sum.inspections.toLocaleString('en-US') }}</b><small>{{ row.sum.oos.toLocaleString('en-US') }} OOS</small></td>
          </tr>
        </tbody>
      </table>
    </div>
    <ul v-if="detail.length" class="yr-detail" aria-live="polite">
      <li v-for="d in detail" :key="d.date" :class="{ oos: d.oosEvents }">
        <b>{{ isoDate(d.date) }}</b> {{ d.inspections }} history rows · {{ d.oosEvents }} with recorded OOS
      </li>
    </ul>
  </div>
</template>

<style scoped>
.yr-key { font-size: 12px; color: #687a86; }
.yr-scroll { overflow-x: auto; }
table { width: 100%; min-width: 760px; border-collapse: separate; border-spacing: 4px; }
th { font-size: 12px; font-weight: 650; color: #687a86; text-align: center; }
td { height: 48px; text-align: center; color: #9aa8b0; }
td button { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; height: 48px; padding: 0; border: 2px solid transparent; border-radius: 8px; color: #0b2b20; cursor: pointer; }
td button.oos { border-bottom-color: #c94b5d; }
td button[aria-pressed="true"] { outline: 2px solid #142830; }
td b { font-size: 17px; font-variant-numeric: tabular-nums; }
td small { font-size: 10px; font-weight: 700; color: #8f1d33; }
.yr-total { color: #263c48; }
.yr-total small { display: block; }
.yr-detail { margin: 10px 0 0; padding: 0; list-style: none; font-size: 13px; color: #263c48; }
.yr-detail li { padding: 4px 8px; border-left: 4px solid #86cdaf; margin-bottom: 4px; }
.yr-detail li.oos { border-left-color: #c94b5d; }
</style>
