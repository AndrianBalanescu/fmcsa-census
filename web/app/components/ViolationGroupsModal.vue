<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import CategoryMonthChart from '~/components/CategoryMonthChart.vue'
import { fetchCarrierGroupMonths, type MonthCountRow } from '~/composables/useCarrierViolations'

const props = defineProps<{ open: boolean; dot: number }>()
const emit = defineEmits<{ close: [] }>()

const rows = ref<MonthCountRow[] | null>(null)
const loading = ref(false)
const error = ref('')
const loadedDot = ref(0)
let request = 0

const note = 'Experimental. These rows are the monthly SMS input for this USDOT, counted by the group written on that file and by the inspection month. The BASIC under By BASIC, and under each group, is the category on that same row. This file has six of those categories. The inspection list uses the MCMIS violation file, which is a different set of rows. Crash, the second of the seven cells above the pulse, is not in this file. Those seven cells compare this company with the pool. They are not these citation counts. A citation is not an inspection.'

async function load(dot: number) {
  if (loadedDot.value === dot && rows.value) return
  const token = ++request
  loading.value = true
  error.value = ''
  if (loadedDot.value !== dot) rows.value = null
  const next = await fetchCarrierGroupMonths(dot)
  if (token !== request) return
  loading.value = false
  if (!next) {
    rows.value = null
    error.value = 'This snapshot does not include the citation file.'
    return
  }
  rows.value = next
  loadedDot.value = dot
}

watch(() => [props.open, props.dot] as const, ([open, dot]) => {
  if (open) void load(dot)
})

function onKey(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-if="open" class="groups-modal" @click.self="emit('close')">
    <div class="groups-card" role="dialog" aria-modal="true" aria-label="Violation groups">
      <header>
        <h3>Violation groups</h3>
        <button type="button" @click="emit('close')">Close</button>
      </header>
      <CategoryMonthChart
        embedded
        title="Violation groups"
        :note="note"
        unit="citations"
        :loading="loading"
        :error="error"
        :rows="rows"
      />
    </div>
  </div>
</template>

<style scoped>
.groups-modal {
  position: fixed;
  inset: 0;
  z-index: 210;
  background: rgba(15, 23, 42, .45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.groups-card {
  width: min(960px, 100%);
  max-height: min(86vh, 820px);
  overflow: auto;
  background: var(--omc-surface);
  border-radius: 14px;
  padding: 12px 14px 8px;
  color: var(--omc-ink);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  position: sticky;
  top: 0;
  background: var(--omc-surface);
  padding-bottom: 8px;
  z-index: 1;
}
h3 { margin: 0; font-size: 16px; }
header button {
  border: 1px solid #d6e2e6;
  background: var(--omc-surface);
  color: var(--omc-accent);
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
</style>
