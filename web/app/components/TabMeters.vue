<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { formatBytes, readHeapBytes, startTabMeters, useTabMeters } from '~/composables/useTabMeters'

const SAMPLE_MS = 1500

const { netBytes, netResponses } = useTabMeters()
const heapBytes = ref<number | null>(null)
const threadPct = ref<number | null>(null)
const ready = ref(false)

const heapLabel = computed(() => !ready.value ? '…' : heapBytes.value == null ? 'n/a' : formatBytes(heapBytes.value))
const threadLabel = computed(() => !ready.value ? '…' : threadPct.value == null ? 'n/a' : `${threadPct.value}%`)
const netLabel = computed(() => !ready.value ? '…' : formatBytes(netBytes.value))

const heapTitle = 'JavaScript heap of this page, from Chromium performance.memory. It is not the operating-system RAM of the tab. The DuckDB worker and its WASM memory sit outside this number. Other browsers do not publish a heap reading.'
const threadTitle = 'Share of the last 1.5 seconds spent in main-thread tasks of 50 ms or longer (Long Tasks API). It is not an operating-system CPU reading. DuckDB work on its worker is outside this figure.'
const netTitle = computed(() => `Bytes transferred for this page since it loaded (${(ready.value ? netResponses.value : 0).toLocaleString()} responses in Resource Timing). Cached and OPFS reads count as zero. A cross-origin file without Timing-Allow-Origin also counts as zero.`)

let timer = 0
let busyMs = 0
let windowStart = 0
let threadSupported = false
let longTasks: PerformanceObserver | null = null

function drainLongTasks() {
  if (!longTasks) return
  for (const entry of longTasks.takeRecords()) busyMs += entry.duration
}

function sampleThread() {
  const now = performance.now()
  const elapsed = Math.max(1, now - windowStart)
  windowStart = now
  drainLongTasks()
  if (!threadSupported) {
    threadPct.value = null
    busyMs = 0
    return
  }
  threadPct.value = Math.min(100, Math.round((busyMs / elapsed) * 100))
  busyMs = 0
}

function sample() {
  heapBytes.value = readHeapBytes()
  sampleThread()
  ready.value = true
}

function startTimer() {
  if (timer) return
  busyMs = 0
  windowStart = performance.now()
  timer = window.setInterval(sample, SAMPLE_MS)
}

function stopTimer() {
  if (!timer) return
  window.clearInterval(timer)
  timer = 0
  busyMs = 0
}

function onVisibility() {
  if (document.hidden) stopTimer()
  else startTimer()
}

onMounted(() => {
  startTabMeters()

  try {
    longTasks = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) busyMs += entry.duration
    })
    longTasks.observe({ type: 'longtask' })
    threadSupported = true
  } catch {
    threadSupported = false
  }

  heapBytes.value = readHeapBytes()
  threadPct.value = threadSupported ? 0 : null
  ready.value = true
  startTimer()
  document.addEventListener('visibilitychange', onVisibility)
})

onUnmounted(() => {
  stopTimer()
  longTasks?.disconnect()
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <div class="tab-meters" :data-ready="ready ? 'yes' : 'no'">
    <span :title="heapTitle">Heap <b>{{ heapLabel }}</b></span>
    <span :title="threadTitle">CPU <b>{{ threadLabel }}</b></span>
    <span :title="netTitle">Net <b>{{ netLabel }}</b></span>
    <SearchMeters footer class="search-summary" />
  </div>
</template>

<style scoped>
.tab-meters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, auto));
  justify-content: end;
  align-items: baseline;
  gap: 1px 8px;
  max-width: 320px;
  font-variant-numeric: tabular-nums;
}

.tab-meters > span {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  color: #d5e3e8;
  font-size: 9.5px;
  font-weight: 750;
  letter-spacing: 0.06em;
  line-height: 1.2;
  text-transform: uppercase;
  white-space: nowrap;
  cursor: help;
}

.tab-meters > span b {
  color: var(--omc-mark);
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0;
  text-transform: none;
}
.search-summary { grid-column: 1 / -1; width: 100%; }
</style>
