<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { formatBytes, formatSearchDuration, useTabMeters } from '~/composables/useTabMeters'
import { useLoadBudget, datasetDisplayName } from '~/composables/useLoadBudget'

const props = defineProps<{
  label: string
  censusRows?: number | null
  inspectionRows?: number | null
  serverPending?: boolean
}>()

const {
  searchPhase,
  searchStartedAt,
  searchCount,
  searchFirstMs,
  searchAverageMs,
  searchLastDetail,
} = useTabMeters()
const { downloadProgress, latestTransfers, openSheet } = useLoadBudget()

const now = ref(0)
let timer = 0

onMounted(() => {
  now.value = performance.now()
  timer = window.setInterval(() => {
    const at = performance.now()
    const transfer = currentTransfer.value
    const previous = rateSample.value
    if (!transfer && searchStartedAt.value == null) return
    if (transfer && transfer.file === previous.file && at > previous.at && transfer.loadedBytes >= previous.loaded) {
      const instant = ((transfer.loadedBytes - previous.loaded) * 1000) / (at - previous.at)
      rateSample.value = {
        file: transfer.file,
        at,
        loaded: transfer.loadedBytes,
        bps: previous.bps == null ? instant : previous.bps * 0.6 + instant * 0.4,
      }
    } else if (transfer) {
      rateSample.value = { file: transfer.file, at, loaded: transfer.loadedBytes, bps: null }
    }
    now.value = at
  }, 250)
})

onUnmounted(() => {
  if (timer) window.clearInterval(timer)
})

function friendlyFile(file: string): string {
  return datasetDisplayName(file)
}

const elapsedMs = computed(() => {
  if (searchStartedAt.value == null) return null
  return Math.max(0, now.value - searchStartedAt.value)
})

const currentTransfer = computed(() =>
  downloadProgress.value?.files[0]
  ?? latestTransfers.value.find(row => row.state === 'running')
  ?? latestTransfers.value[0]
  ?? null,
)

const phaseLabel = computed(() => {
  if (props.serverPending) return 'Asking the shared server…'
  if (searchStartedAt.value == null) return props.label
  const transfer = downloadProgress.value?.files[0]
  if (searchPhase.value === 'dataset' || (searchPhase.value === 'engine' && transfer)) {
    if (!transfer) return 'Resolving the dataset files'
    return `Reading the ${friendlyFile(transfer.file)} file`
  }
  if (searchPhase.value === 'engine') return 'Starting the database engine'
  if (searchPhase.value === 'query') return 'Scanning the census rows'
  return props.label
})

const rateSample = ref<{ file: string; at: number; loaded: number; bps: number | null }>({ file: '', at: 0, loaded: 0, bps: null })

const progressLoaded = computed(() => currentTransfer.value?.loadedBytes ?? 0)
const progressTotal = computed(() => {
  const total = currentTransfer.value?.totalBytes
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : null
})
const progressPercent = computed(() => {
  if (progressTotal.value == null || progressTotal.value <= 0) return null
  return Math.min(100, Math.round((progressLoaded.value / progressTotal.value) * 100))
})
const hasProgress = computed(() => !props.serverPending && currentTransfer.value != null && (downloadProgress.value?.files.length ?? 0) > 0)

const progressDetail = computed(() => {
  if (!hasProgress.value) return ''
  const loaded = formatBytes(progressLoaded.value)
  if (progressTotal.value && progressTotal.value > 0) {
    const pct = progressPercent.value != null ? ` · ${progressPercent.value}%` : ''
    return `${loaded} of ${formatBytes(progressTotal.value)}${pct}`
  }
  return `${loaded} received`
})

// Instantaneous rate from the change since the previous 250 ms sample of the same file.
const downloadRateLabel = computed(() => {
  const transfer = currentTransfer.value
  const sample = rateSample.value
  if (!transfer || !sample.bps || sample.file !== transfer.file) return ''
  return `${formatBytes(sample.bps)}/s`
})

const lastBreakdown = computed(() => {
  const detail = searchLastDetail.value
  if (!detail) return ''
  const parts: string[] = []
  if (detail.engineMs > 0) parts.push(`setup ${formatSearchDuration(detail.engineMs)}`)
  if (detail.datasetMs > 0) parts.push(`files ${formatSearchDuration(detail.datasetMs)}`)
  if (detail.queryMs > 0) parts.push(`query ${formatSearchDuration(detail.queryMs)}`)
  return parts.join(' · ')
})
</script>

<template>
  <div class="search-load">
    <div class="load-head">
      <div class="load-signal" :data-phase="searchPhase" aria-hidden="true">
        <span />
      </div>
      <div class="load-copy">
        <p class="load-phase" role="status" aria-live="polite">{{ phaseLabel }}</p>
        <p v-if="elapsedMs != null" class="load-time">
          {{ formatSearchDuration(elapsedMs) }}
          <span v-if="downloadRateLabel">· {{ downloadRateLabel }}</span>
        </p>
        <p v-else-if="censusRows || inspectionRows" class="load-facts">
          <span v-if="censusRows">{{ censusRows.toLocaleString() }} census rows</span>
          <span v-if="inspectionRows">{{ inspectionRows.toLocaleString() }} inspection rows</span>
        </p>
      </div>
    </div>

    <div v-if="hasProgress" class="load-progress" aria-label="Dataset download progress">
      <div class="bar" :class="{ known: progressPercent != null }" role="progressbar"
        :aria-valuemin="0" :aria-valuemax="100" :aria-valuenow="progressPercent ?? undefined">
        <span :style="progressPercent != null ? { width: `${progressPercent}%` } : undefined" />
      </div>
      <div class="progress-copy">
        <span>{{ friendlyFile(currentTransfer?.file || '') }} · {{ progressDetail }}</span>
        <button type="button" @click="openSheet">Load details</button>
      </div>
    </div>
    <div v-else-if="searchPhase !== 'idle' || label" class="load-progress subtle">
      <div class="bar indeterminate" role="progressbar" aria-label="Search in progress"><span /></div>
      <div class="progress-copy">
        <span>{{ props.serverPending ? 'Checking the shared query server first' : (searchPhase === 'query' ? 'No active download — scanning locally in DuckDB' : 'Working on the request') }}</span>
      </div>
    </div>

    <div v-if="searchCount" class="search-receipt" :title="'Completed main searches in this tab. First is the first completed main search after reload.'">
      <span>{{ searchCount.toLocaleString() }} {{ searchCount === 1 ? 'search' : 'searches' }} this tab</span>
      <span>First <b>{{ formatSearchDuration(searchFirstMs) }}</b></span>
      <span>Avg <b>{{ formatSearchDuration(searchAverageMs) }}</b></span>
      <span v-if="lastBreakdown" class="breakdown">Last · {{ lastBreakdown }}</span>
    </div>
  </div>
</template>

<style scoped>
.search-load { display: grid; gap: 14px; width: min(560px, 100%); margin: 0 auto; padding: 40px 16px 32px; }
.load-head { display: flex; align-items: center; gap: 14px; justify-content: center; text-align: left; }
.load-signal { display: grid; place-items: center; width: 42px; height: 42px; flex: none; border-radius: 50%; background: #e7f4f1; color: #087365; }
.load-signal span { width: 16px; height: 16px; border: 2px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: spin 0.9s linear infinite; }
.load-signal[data-phase="query"] span { border-radius: 4px; border-top-color: currentColor; border-left-color: transparent; animation-duration: 1.3s; }
.load-signal[data-phase="dataset"] span { border-style: dashed; animation-duration: 2s; }
.load-copy { min-width: 0; }
.load-phase { margin: 0; color: #1c333c; font-size: 15px; font-weight: 700; line-height: 1.25; }
.load-time, .load-facts { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 3px 0 0; color: #5d7682; font-size: 12px; font-weight: 550; font-variant-numeric: tabular-nums; }
.load-progress { display: grid; gap: 7px; }
.load-progress.subtle { opacity: 0.86; }
.bar { position: relative; height: 7px; overflow: hidden; border-radius: 999px; background: #dfe9ec; }
.bar span { display: block; height: 100%; width: 0; border-radius: inherit; background: linear-gradient(90deg, #087365, #1fa08c); transition: width 0.25s ease; }
.bar:not(.known) span { width: 38%; animation: slide 1.4s ease-in-out infinite; }
.bar.indeterminate span { animation: slide 1.4s ease-in-out infinite; }
.progress-copy { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; color: #4f6874; font-size: 12px; font-variant-numeric: tabular-nums; }
.progress-copy button { padding: 0; border: 0; background: transparent; color: #087365; font: inherit; font-weight: 700; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.search-receipt { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; padding-top: 10px; border-top: 1px solid #e2ebed; color: #5d7682; font-size: 11px; font-variant-numeric: tabular-nums; }
.search-receipt b { color: #34515c; font-weight: 750; }
.search-receipt .breakdown { flex-basis: 100%; text-align: center; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes slide { 0% { transform: translateX(-110%); } 50% { transform: translateX(120%); } 100% { transform: translateX(-110%); } }
</style>
