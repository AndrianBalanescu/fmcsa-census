<script setup lang="ts">
/**
 * QcPanel — live FMCSA QCMobile check + 42-field benchmark diff entry point.
 *
 * Ports the QC block of the old CarrierDetails (key guide, save/forget, compare,
 * demo diff) plus the QcLiveDiffModal into one self-contained panel so the
 * dashboard shell carries zero QC state beyond the props contract shared with
 * the page (index.vue / CarrierCard.vue own the key persistence).
 */
import { ref, computed } from 'vue'
import { ShieldCheck, ExternalLink } from 'lucide-vue-next'
import type { CarrierSearchResult } from '~/composables/useDuckDB'
import { createBenchmarkDiff, type QcCompareResult } from '~/composables/useQcMobile'
import QcKeyGuide from '~/components/QcKeyGuide.vue'
import QcLiveDiffModal from '~/components/QcLiveDiffModal.vue'

const props = withDefaults(defineProps<{
  carrier: CarrierSearchResult
  hasKey?: boolean
  qcKeyInput?: string
  qcRemember?: boolean
  qcSaveError?: string | null
  qcCompareError?: string | null
  qcCompareLoading?: number | null
  qcCompare?: { dot: number; result: QcCompareResult } | null
}>(), {
  hasKey: false,
  qcKeyInput: '',
  qcRemember: false,
  qcSaveError: null,
  qcCompareError: null,
  qcCompareLoading: null,
  qcCompare: null
})

const emit = defineEmits<{
  (e: 'save-qc-key'): void
  (e: 'forget-qc-key'): void
  (e: 'run-qc-compare'): void
  (e: 'update:qcKeyInput', val: string): void
  (e: 'update:qcRemember', val: boolean): void
}>()

const showDiffModal = ref(false)
const benchmarkResult = ref<QcCompareResult | null>(null)

const activeCompareResult = computed(() => {
  if (props.qcCompare?.dot === props.carrier.dot) return props.qcCompare.result
  return benchmarkResult.value
})

function openBenchmarkDiff() {
  benchmarkResult.value = createBenchmarkDiff(props.carrier)
  showDiffModal.value = true
}
</script>

<template>
  <div class="leading-snug">
    <template v-if="!hasKey">
      <div class="text-slate-600 mb-1.5 text-[10.5px]">
        Verify “Allowed to operate” live from official FMCSA infrastructure (free web key).
      </div>
      <QcKeyGuide />
      <input
        :value="qcKeyInput"
        type="password"
        placeholder="Paste QCMobile web key…"
        class="qc-key-input w-full my-1 p-1 text-[10.5px] border border-slate-300 rounded focus:ring-1 focus:ring-emerald-500 font-mono"
        autocomplete="off"
        @input="emit('update:qcKeyInput', ($event.target as HTMLInputElement).value)"
        @keyup.enter="emit('save-qc-key')"
      />
      <div class="flex items-center justify-between flex-wrap gap-1.5 mt-1">
        <label class="flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer select-none">
          <input
            :checked="qcRemember"
            type="checkbox"
            class="rounded text-emerald-600"
            @change="emit('update:qcRemember', ($event.target as HTMLInputElement).checked)"
          />
          <span>Save in browser</span>
        </label>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold cursor-pointer transition"
            @click="emit('save-qc-key')"
          >
            Save key
          </button>
          <button
            type="button"
            class="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold transition flex items-center gap-1 cursor-pointer border border-slate-300"
            @click="openBenchmarkDiff"
          >
            <ShieldCheck class="w-3 h-3 text-emerald-600" />
            <span>Demo Diff</span>
          </button>
        </div>
      </div>
      <div v-if="qcSaveError" class="text-rose-700 text-[10px] mt-1">{{ qcSaveError }}</div>
    </template>

    <template v-else>
      <div class="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          class="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold cursor-pointer transition shadow-2xs"
          :disabled="qcCompareLoading === carrier.dot"
          @click="emit('run-qc-compare')"
        >
          {{ qcCompareLoading === carrier.dot ? 'Comparing…' : 'Compare with official API' }}
        </button>
        <button
          type="button"
          class="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[10px] text-slate-600 transition cursor-pointer"
          @click="emit('forget-qc-key')"
        >
          Forget
        </button>
        <button
          type="button"
          class="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold transition flex items-center gap-1 cursor-pointer border border-slate-300 ml-auto"
          @click="openBenchmarkDiff"
        >
          <ShieldCheck class="w-3 h-3 text-emerald-600" />
          <span>Benchmark</span>
        </button>
      </div>

      <div v-if="qcCompareError" class="text-rose-700 text-[10px] mt-1.5">{{ qcCompareError }}</div>

      <!-- Comparison preview summary -->
      <template v-if="qcCompare && qcCompare.dot === carrier.dot">
        <div class="mt-2 p-1.5 bg-slate-50 rounded border border-slate-200 space-y-1">
          <div class="flex items-center justify-between">
            <span class="text-[10px] font-bold text-slate-800">
              {{ qcCompare.result.matchCount }}/{{ qcCompare.result.comparedCount }} fields match
            </span>
            <button
              type="button"
              class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold transition flex items-center gap-1 cursor-pointer"
              @click="showDiffModal = true"
            >
              <span>42-Field Diff</span>
              <ExternalLink class="w-2.5 h-2.5" />
            </button>
          </div>
          <div class="qc-diff-list text-[9px]">
            <div v-for="d in qcCompare.result.diffs.slice(0, 3)" :key="d.field" class="qc-diff-row">
              <span class="qc-diff-mark">{{ d.status === 'match' ? '✓' : d.status === 'differs' ? '✗' : '－' }}</span>
              <span class="qc-diff-field">{{ d.field }}</span>
              <span class="qc-diff-val">{{ d.ours }}</span>
              <span class="qc-diff-val qc-diff-official">{{ d.official }}</span>
            </div>
          </div>
        </div>
      </template>
    </template>

    <!-- Benchmark diff modal -->
    <QcLiveDiffModal
      v-if="showDiffModal"
      :carrier="carrier"
      :compare-result="activeCompareResult"
      :loading="qcCompareLoading === carrier.dot"
      :error="qcCompareError"
      @close="showDiffModal = false"
      @refresh="emit('run-qc-compare')"
    />
  </div>
</template>

<style scoped>
.qc-diff-row {
  display: grid;
  grid-template-columns: 14px 80px 1fr 1fr;
  gap: 4px;
  align-items: center;
  padding: 1px 0;
}
.qc-diff-mark {
  font-weight: bold;
}
.qc-diff-field {
  color: #64748b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qc-diff-val {
  font-family: monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qc-diff-official {
  color: #047857;
  font-weight: 600;
}
</style>
