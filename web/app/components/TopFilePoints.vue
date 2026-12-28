<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import StatsBoardModal from '~/components/StatsBoardModal.vue'
import { getMeanFilePointsBoard, type StreakBoardRow } from '~/composables/useDuckDB'
import { siteHref } from '~/composables/useSiteUrl'

const props = defineProps<{
  fromPlace?: number | null
  highlightDot?: number | null
}>()

const emit = defineEmits<{ close: [] }>()

const LIMIT = 50
const rows = ref<StreakBoardRow[] | null>(null)
const loading = ref(true)
const failed = ref(false)

const shown = computed(() => (rows.value || []).slice(0, LIMIT))
const searchHref = computed(() => {
  if (!shown.value.length) return ''
  return siteHref(`?dots=${encodeURIComponent(shown.value.map(row => row.dot).join(','))}`)
})

function href(dot: number): string {
  return siteHref(`?dot=${dot}`)
}

function pointsText(value: number): string {
  const n = Math.round(value * 10) / 10
  if (n === 0) return '0.0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`
}

onMounted(async () => {
  try {
    const board = await getMeanFilePointsBoard()
    if (!board) failed.value = true
    else rows.value = board
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <StatsBoardModal
    :open="true"
    :title="`Top ${LIMIT} · AVG`"
    eyebrow="Safety file · Snapshot ranking"
    :search-href="searchHref"
    @close="emit('close')"
  >
    <p>
      Places 1 through {{ LIMIT }} on this safety file, highest AVG first. AVG is the average of the vehicle row and the driver row. A tie breaks on USDOT.
      <template v-if="fromPlace"> Opened from place {{ fromPlace.toLocaleString('en-US') }}.</template>
      Both rows have at least one inspection.
    </p>
    <p v-if="loading">Ranking AVG on this safety file…</p>
    <p v-else-if="failed" class="is-error" role="alert">The AVG ranking failed.</p>
    <p v-else-if="shown.length === 0">No carrier on this file has both a vehicle row and a driver row.</p>
    <ol v-else>
      <li v-for="row in shown" :key="row.dot" :class="{ 'is-here': row.dot === highlightDot }">
        <span class="rank">{{ row.rank.toLocaleString('en-US') }}</span>
        <a :href="href(row.dot)" @click="emit('close')">
          <strong>{{ row.name }}</strong>
          <small>{{ row.subtext }}</small>
        </a>
        <span class="step"><b :class="{ marked: row.value < 0 }">{{ pointsText(row.value) }}</b></span>
      </li>
    </ol>
  </StatsBoardModal>
</template>

<style scoped>
li.is-here { background: #fff8df; }
</style>
