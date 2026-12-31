<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Search } from 'lucide-vue-next'
import { snapshotPresetHref, type SnapshotPresetId } from '~/composables/useSnapshotPresets'

export type PulseBoardRow = {
  group: string
  value: string
  label: string
  share?: string
  title: string
  preset?: SnapshotPresetId
}

const props = withDefaults(defineProps<{
  title: string
  titleId: string
  meta?: string
  loading?: boolean
  error?: string
  loadingText?: string
  rows: PulseBoardRow[]
  note?: string
  kpiGroup?: string
}>(), {
  meta: '',
  loading: false,
  error: '',
  loadingText: 'Reading snapshot…',
  note: '',
  kpiGroup: ''
})

const groups = computed(() => [...new Set(props.rows.map(row => row.group))])
const kpiRows = computed(() => props.kpiGroup ? props.rows.filter(row => row.group === props.kpiGroup) : [])
const packedGroups = computed(() => groups.value.filter(group => group !== props.kpiGroup))
const colCount = ref(5)
const packEl = ref<HTMLElement | null>(null)
const measured = ref<Record<string, number>>({})

function rowsFor(group: string) {
  return props.rows.filter(row => row.group === group)
}

function hitTitle(row: PulseBoardRow) {
  return row.preset ? `${row.title} Opens search for these filings.` : row.title
}

function syncCols() {
  const w = window.innerWidth
  const max = w <= 480 ? 1 : w <= 720 ? 2 : w <= 980 ? 3 : w <= 1280 ? 4 : 5
  const groups = packedGroups.value.length
  let n = Math.max(1, Math.min(max, Math.max(groups, 1)))
  if (n >= 4 && groups % n === 1) n -= 1
  colCount.value = n
}

function groupWeight(group: string) {
  return measured.value[group] || (1 + rowsFor(group).length) * 16
}

const packedColumns = computed(() => {
  const n = Math.max(1, colCount.value)
  const cols = Array.from({ length: n }, () => [] as string[])
  const heights = Array.from({ length: n }, () => 0)
  const ordered = [...packedGroups.value].sort((a, b) => groupWeight(b) - groupWeight(a) || packedGroups.value.indexOf(a) - packedGroups.value.indexOf(b))
  for (const group of ordered) {
    let min = 0
    for (let i = 1; i < n; i++) if (heights[i] < heights[min]) min = i
    cols[min].push(group)
    heights[min] += groupWeight(group)
  }
  return cols
})

async function remeasure() {
  await nextTick()
  const next: Record<string, number> = {}
  for (const block of packEl.value?.querySelectorAll<HTMLElement>('.pulse-block') || []) {
    const name = block.querySelector('h3')?.textContent || ''
    if (name) next[name] = Math.round(block.getBoundingClientRect().height)
  }
  const keys = Object.keys(next)
  const changed = keys.length !== Object.keys(measured.value).length || keys.some(key => Math.abs((measured.value[key] || 0) - next[key]) > 2)
  if (changed) measured.value = next
}

onMounted(() => {
  syncCols()
  window.addEventListener('resize', syncCols)
  remeasure()
})
onUnmounted(() => window.removeEventListener('resize', syncCols))
watch([packedGroups, colCount, () => props.rows], () => {
  syncCols()
  remeasure()
})
</script>

<template>
  <section class="pulse-board" :aria-labelledby="titleId">
    <div class="pulse-board-head">
      <h2 :id="titleId">{{ title }}</h2>
      <p v-if="meta">{{ meta }}</p>
    </div>
    <p v-if="loading" class="pulse-board-status" role="status">{{ loadingText }}</p>
    <p v-else-if="error" class="pulse-board-status pulse-board-status--error" role="alert">{{ error }}</p>
    <div v-else-if="rows.length" class="pulse-board-body">
      <div v-if="kpiRows.length" class="pulse-kpis" :aria-label="kpiGroup">
        <template v-for="row in kpiRows" :key="row.label">
          <NuxtLink
            v-if="row.preset"
            class="pulse-kpi is-link"
            :to="snapshotPresetHref(row.preset)"
            :title="hitTitle(row)"
          >
            <span>{{ row.label }}</span>
            <strong>{{ row.value }}</strong>
            <Search class="pulse-go" :size="11" aria-hidden="true" />
          </NuxtLink>
          <div v-else class="pulse-kpi" :title="hitTitle(row)">
            <span>{{ row.label }}</span>
            <strong>{{ row.value }}</strong>
          </div>
        </template>
      </div>

      <div ref="packEl" class="pulse-pack" :style="{ gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` }">
        <div v-for="(col, i) in packedColumns" :key="i" class="pulse-col">
          <section v-for="group in col" :key="group" class="pulse-block">
            <h3>{{ group }}</h3>
            <ul class="pulse-list">
              <li v-for="row in rowsFor(group)" :key="row.label">
                <NuxtLink
                  v-if="row.preset"
                  class="pulse-hit"
                  :to="snapshotPresetHref(row.preset)"
                  :title="hitTitle(row)"
                >
                  <span class="pulse-l">{{ row.label }}</span>
                  <span class="pulse-n">{{ row.value }}</span>
                  <span class="pulse-s">{{ row.share || '' }}</span>
                  <Search class="pulse-go" :size="11" aria-hidden="true" />
                </NuxtLink>
                <span v-else class="pulse-hit is-static" :title="hitTitle(row)">
                  <span class="pulse-l">{{ row.label }}</span>
                  <span class="pulse-n">{{ row.value }}</span>
                  <span class="pulse-s">{{ row.share || '' }}</span>
                </span>
              </li>
            </ul>
          </section>
        </div>
      </div>

      <p v-if="note" class="pulse-board-note">{{ note }}</p>
    </div>
  </section>
</template>

<style scoped>
.pulse-board {
  margin: 8px 0 6px;
  background: var(--omc-surface);
  border: 1px solid var(--omc-line);
  border-radius: 10px;
  padding: 6px 8px 5px;
  box-shadow: 0 2px 8px #17313b05;
}
.pulse-board-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 5px;
}
.pulse-board-head h2 {
  margin: 0;
  font-size: 13px;
  letter-spacing: -0.2px;
  color: #173b44;
}
.pulse-board-head p {
  margin: 0;
  color: #617680;
  font-size: 10px;
}
.pulse-board-status {
  margin: 0 0 4px;
  color: var(--omc-muted);
  font-size: 12px;
}
.pulse-board-status--error { color: #8a3040; }
.pulse-kpis {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0 0 6px;
}
.pulse-kpi {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 24px;
  padding: 2px 16px 2px 6px;
  border: 1px solid #e4eef1;
  border-radius: 6px;
  background: #f7fafb;
  color: inherit;
  text-decoration: none;
}
.pulse-kpi strong {
  font: 600 11px/1.2 ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  color: #173b44;
}
.pulse-kpi span {
  color: #314854;
  font-size: 11px;
  line-height: 1.2;
}
.pulse-kpi.is-link { cursor: pointer; }
.pulse-kpi.is-link:hover,
.pulse-kpi.is-link:focus-visible {
  background: #eef7f3;
  border-color: #c5ddd4;
}
.pulse-pack {
  display: grid;
  gap: 4px 6px;
  align-items: start;
}
.pulse-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.pulse-block {
  min-width: 0;
  padding: 3px 4px 2px;
  border: 1px solid #edf2f4;
  border-radius: 6px;
  background: #fcfdfe;
}
.pulse-block h3 {
  margin: 0 0 1px;
  color: #617680;
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.07em;
  text-transform: uppercase;
}
.pulse-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.pulse-hit {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  column-gap: 4px;
  min-width: 0;
  min-height: 24px;
  padding: 2px 12px 2px 4px;
  border-radius: 3px;
  color: inherit;
  text-decoration: none;
}
.pulse-hit.is-static {
  padding-right: 1px;
  cursor: default;
}
a.pulse-hit:hover,
a.pulse-hit:focus-visible { background: #eef7f3; }
a.pulse-hit:hover .pulse-l,
a.pulse-hit:focus-visible .pulse-l { color: #06685e; }
.pulse-n {
  white-space: nowrap;
  text-align: right;
  font: 550 11px/1.2 ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  color: #3d5562;
}
.pulse-l {
  color: #243844;
  font-size: 11px;
  line-height: 1.25;
  min-width: 0;
  overflow-wrap: anywhere;
}
.pulse-s {
  white-space: nowrap;
  color: #617680;
  font: 500 10px/1.2 ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}
.pulse-s:empty { display: none; }
.pulse-go {
  width: 11px;
  height: 11px;
  color: #0b7a62;
  opacity: 0;
}
.pulse-hit .pulse-go {
  position: absolute;
  top: 50%;
  right: 1px;
  transform: translateY(-50%);
}
.pulse-kpi .pulse-go {
  position: absolute;
  top: 50%;
  right: 4px;
  transform: translateY(-50%);
}
a.pulse-hit:hover .pulse-go,
a.pulse-hit:focus .pulse-go,
a.pulse-hit:focus-visible .pulse-go,
.pulse-kpi.is-link:hover .pulse-go,
.pulse-kpi.is-link:focus .pulse-go,
.pulse-kpi.is-link:focus-visible .pulse-go { opacity: 1; }
.pulse-board-note {
  margin: 5px 0 0;
  color: #617680;
  font-size: 10px;
  line-height: 1.35;
}
@media (max-width: 480px) {
  .pulse-kpis {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .pulse-kpi { padding-right: 14px; }
}
</style>
