<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { X } from 'lucide-vue-next'
import { useLoadBudget, datasetDisplayName } from '~/composables/useLoadBudget'

const { sheetOpen, fileRows, gateRows, measuredTotal, publishedStarted, latestTransfers, closeSheet, formatBytes, gateLabel } = useLoadBudget()

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') closeSheet()
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))

function startedLabel(ms: number | null): string {
  if (ms == null) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

function transferStateLabel(state: string): string {
  if (state === 'running') return 'running'
  if (state === 'done') return 'done'
  return 'failed'
}
</script>

<template>
  <Teleport to="body">
    <div v-if="sheetOpen" class="lb-back" @click.self="closeSheet">
      <div class="lb-sheet" role="dialog" aria-modal="true" aria-labelledby="load-budget-title">
        <header>
          <div>
            <p>Desk</p>
            <h2 id="load-budget-title">Load budget</h2>
          </div>
          <button type="button" aria-label="Close load budget" @click="closeSheet"><X class="w-4 h-4" /></button>
        </header>
        <div class="lb-body">
          <section>
            <p>
              This tab has measured <b>{{ formatBytes(measuredTotal) }}</b> with Timing-Allow-Origin.
              Files already resolved sum to <b>{{ formatBytes(publishedStarted) }}</b> of published size (upper bound if DuckDB range-reads less).
              Cached and OPFS reads often show as zero transfer. Cross-origin files without Timing-Allow-Origin also show zero measured bytes.
            </p>
          </section>

          <section>
            <h3>This tab — live downloads</h3>
            <p v-if="!latestTransfers.length" class="lb-empty">No dataset transfer observed yet.</p>
            <table v-else class="lb-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Source</th>
                  <th>State</th>
                  <th>Received</th>
                  <th>Published</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in latestTransfers" :key="`${row.file}-${row.source}`">
                  <td><code :title="row.file">{{ datasetDisplayName(row.file) }}</code></td>
                  <td>{{ row.source }}</td>
                  <td>{{ transferStateLabel(row.state) }}</td>
                  <td>{{ formatBytes(row.loadedBytes) }}</td>
                  <td>{{ row.totalBytes != null ? formatBytes(row.totalBytes) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <h3>This session — files started</h3>
            <p v-if="!fileRows.length" class="lb-empty">No dataset resolve or data Resource Timing entry yet.</p>
            <table v-else class="lb-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Started</th>
                  <th>Resolves</th>
                  <th>Measured</th>
                  <th>Published</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in fileRows" :key="row.file">
                  <td><code :title="row.file">{{ datasetDisplayName(row.file) }}</code></td>
                  <td>{{ startedLabel(row.startedAt) }}</td>
                  <td>{{ row.resolveCount || '—' }}</td>
                  <td>{{ row.measuredHits ? formatBytes(row.measuredBytes) : '—' }}</td>
                  <td>{{ row.publishedBytes != null ? formatBytes(row.publishedBytes) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <h3>Gate — widget → file → size</h3>
            <p>Read this before adding another desk widget. Heavy means a national companion Parquet, not a few rows for one USDOT.</p>
            <table class="lb-table">
              <thead>
                <tr>
                  <th>Widget</th>
                  <th>File</th>
                  <th>When</th>
                  <th>Gate</th>
                  <th>Published</th>
                  <th>This tab</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in gateRows" :key="`${row.widget}-${row.file}`" :class="{ on: row.started }">
                  <td>{{ row.widget }}</td>
                  <td><code :title="row.file">{{ datasetDisplayName(row.file) }}</code></td>
                  <td>{{ row.when }}</td>
                  <td><span class="lb-gate" :class="row.gate">{{ gateLabel(row.gate) }}</span></td>
                  <td>{{ row.publishedBytes != null ? formatBytes(row.publishedBytes) : '—' }}</td>
                  <td>{{ row.started ? 'started' : '—' }}</td>
                </tr>
              </tbody>
            </table>
            <p class="lb-note">A new desk widget that needs a heavy file must either ship a tiny JSON (like category_pool) or stay behind expand/idle. Do not hang it on every list row.</p>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.lb-back {
  position: fixed;
  inset: 0;
  z-index: 210;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 8px;
  background: #102c3680;
}
.lb-sheet {
  width: min(920px, 100%);
  max-height: min(88dvh, 900px);
  display: flex;
  flex-direction: column;
  background: var(--omc-surface);
  border-radius: 14px 14px 8px 8px;
  box-shadow: 0 18px 48px #0b1c2433;
  overflow: hidden;
}
header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 10px;
  border-bottom: 1px solid #e2ebf0;
}
header p {
  margin: 0;
  color: var(--omc-slate-500);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
header h2 {
  margin: 2px 0 0;
  color: var(--omc-slate-900);
  font-size: 20px;
  font-weight: 750;
  line-height: 1.2;
}
header button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: var(--omc-bg);
  color: var(--omc-slate-700);
  cursor: pointer;
}
.lb-body {
  overflow: auto;
  padding: 12px 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.lb-body section p {
  margin: 0 0 8px;
  color: var(--omc-slate-700);
  font-size: 13.5px;
  line-height: 1.45;
}
.lb-body h3 {
  margin: 0 0 8px;
  color: var(--omc-slate-900);
  font-size: 14px;
  font-weight: 750;
}
.lb-empty, .lb-note {
  color: var(--omc-slate-500);
  font-size: 12.5px;
}
.lb-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  line-height: 1.35;
}
.lb-table th,
.lb-table td {
  padding: 5px 6px;
  border-bottom: 1px solid #e8eef2;
  text-align: left;
  vertical-align: top;
}
.lb-table th {
  color: var(--omc-slate-500);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.lb-table code {
  font: 650 11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--omc-slate-900);
}
.lb-table tr.on td {
  background: #f0fdf8;
}
.lb-gate {
  display: inline-block;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}
.lb-gate.cheap { background: #dcfce7; color: #166534; }
.lb-gate.medium { background: #fef9c3; color: #854d0e; }
.lb-gate.heavy { background: #fee2e2; color: #9f1239; }
.lb-gate.required { background: #e0e7ff; color: #3730a3; }
@media (max-width: 720px) {
  .lb-table { font-size: 11px; }
  .lb-table th:nth-child(3),
  .lb-table td:nth-child(3) { display: none; }
}
</style>
