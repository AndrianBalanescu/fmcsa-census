<script setup lang="ts">
import { computed } from 'vue'
import type { CarrierSearchResult } from '~/composables/useDuckDB'
import type { DatasetMeta } from '~/composables/useDatasetSync'
import { useQcMobile, type QcCompareResult } from '~/composables/useQcMobile'
import {
  formatInsurance,
  highlightMatch
} from '~/composables/useCarrierPresentation'
import { safetyRatingLabel } from '~/composables/useFieldLabels'
import CarrierIdentity from '~/components/CarrierIdentity.vue'
import EntityChip from '~/components/EntityChip.vue'
import CarrierInsightChips from '~/components/CarrierInsightChips.vue'
import CarrierOperatingStatus from '~/components/CarrierOperatingStatus.vue'
import CarrierDetails from '~/components/CarrierDetails.vue'
import {
  Star, ChevronDown, ChevronUp, History, Copy, Check, Share2
} from 'lucide-vue-next'

const props = defineProps<{
  carrier: CarrierSearchResult
  isFavorite: boolean
  isExpanded: boolean
  datasetMeta?: DatasetMeta | null
  highlightQuery?: string
  hasKey?: boolean
  qcKeyInput?: string
  qcRemember?: boolean
  qcSaveError?: string | null
  qcCompareError?: string | null
  qcCompareLoading?: number | null
  qcCompare?: { dot: number; result: QcCompareResult } | null
  copiedJson?: number | null
}>()

const emit = defineEmits<{
  (e: 'toggle-favorite'): void
  (e: 'toggle-expand'): void
  (e: 'open-changes'): void
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
  (e: 'copy-json'): void
  (e: 'copy-share'): void
  (e: 'save-qc-key'): void
  (e: 'forget-qc-key'): void
  (e: 'run-qc-compare'): void
  (e: 'select-state', state: string): void
  (e: 'update:qcKeyInput', val: string): void
  (e: 'update:qcRemember', val: boolean): void
}>()

const { getVerification } = useQcMobile()

const verifiedStatus = computed(() => getVerification(props.carrier.dot))
</script>

<template>
  <div
    class="carrier-mobile-card p-3 sm:p-4 bg-white border border-slate-200 rounded-xl shadow-xs transition select-text"
    :class="isExpanded ? 'ring-2 ring-emerald-500/50 bg-slate-50/40' : ''"
  >
    <!-- Card Top Header with Standardized CarrierIdentity -->
    <div class="flex items-start justify-between gap-2.5">
      <div class="min-w-0 flex-1 cursor-pointer" @click="emit('toggle-expand')">
        <CarrierIdentity
          :name="carrier.name"
          :dot="carrier.dot"
          :mc="carrier.mc"
          :dba="carrier.dba"
          :city="carrier.city"
          :st="carrier.st"
          :zip="carrier.zip"
          :link-name="false"
          :show-badges="false"
          :interactive-state="true"
          :highlight-query="highlightQuery"
          @select-state="emit('select-state', $event)"
          @click-name="emit('toggle-expand')"
        />
      </div>

      <!-- Star Button (Minimum 32x32px for touch accessibility) -->
      <button
        type="button"
        :title="isFavorite ? 'Remove from Watchlist' : 'Add to Watchlist'"
        :aria-label="isFavorite ? 'Remove from Watchlist' : 'Add to Watchlist'"
        @click.stop="emit('toggle-favorite')"
        class="inline-flex items-center justify-center w-8 h-8 rounded-lg transition cursor-pointer border shrink-0"
        :class="isFavorite
          ? 'bg-amber-50 border-amber-300 text-amber-500 shadow-xs'
          : 'bg-white border-slate-200 text-slate-400 hover:text-amber-500 hover:border-amber-200'"
      >
        <Star
          class="w-4 h-4 transition transform active:scale-125"
          :class="isFavorite ? 'fill-amber-400 text-amber-500' : ''"
        />
      </button>
    </div>

    <!-- Badges Row -->
    <div class="flex flex-wrap items-center gap-1.5 mt-2.5 cursor-pointer" @click="emit('toggle-expand')">
      <!-- USDOT -->
      <EntityChip kind="dot" :value="carrier.dot" compact />

      <!-- MC -->
      <EntityChip v-if="carrier.mc" kind="mc" :value="carrier.mc" :dot="carrier.dot" compact />

      <!-- Allowed to Operate (Standardized CarrierOperatingStatus primitive) -->
      <CarrierOperatingStatus
        :status="verifiedStatus?.allowedToOperate"
        :fetched-at="verifiedStatus?.fetchedAt"
        size="xs"
      />

      <!-- Insurance BIPD -->
      <span
        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-xs font-bold"
        :class="carrier.bipd_on_file
          ? 'bg-slate-50 text-slate-800 border border-slate-200'
          : 'bg-slate-50 text-slate-500 border border-slate-200'"
      >
        BIPD: {{ formatInsurance(carrier.bipd_on_file) }}
      </span>

      <!-- Common Auth -->
      <span
        v-if="carrier.common_auth === 'A'"
        class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200"
        title="Active Motor Carrier Authority"
      >
        Carrier
      </span>
      <span
        v-else-if="carrier.common_auth === 'I'"
        class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
        title="Inactive Carrier Authority"
      >
        Carrier: Inactive
      </span>

      <!-- Broker Auth -->
      <span
        v-if="carrier.broker_auth === 'A'"
        class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200"
        title="Active Freight Broker Authority"
      >
        Broker
      </span>
      <span
        v-else-if="carrier.broker_auth === 'I'"
        class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
        title="Inactive Broker Authority"
      >
        Broker: Inactive
      </span>
    </div>

    <!-- Insight Chips -->
    <CarrierInsightChips :carrier="carrier" @open-group="emit('open-group', $event)" class="mt-2" />

    <!-- Compact 3-Column Metrics Bar — raw federal values, no colour verdicts -->
    <div class="grid grid-cols-3 gap-2 mt-2.5 p-2 bg-slate-50 border border-slate-200/80 rounded-lg text-xs cursor-pointer" @click="emit('toggle-expand')">
      <div>
        <div class="text-[10px] uppercase font-bold text-slate-500">Fleet &amp; CDL</div>
        <div class="font-mono font-bold text-slate-900">{{ carrier.power_units || 0 }} <span class="font-normal text-[10px] text-slate-500 font-sans">PU</span></div>
        <div class="text-[10px] text-slate-500">{{ carrier.drivers || 0 }} drv · {{ carrier.total_cdl || 0 }} CDL</div>
      </div>
      <div>
        <div class="text-[10px] uppercase font-bold text-slate-500">Out of service</div>
        <div class="font-mono text-xs text-slate-700">{{ carrier.driver_oos || 0 }} driver</div>
        <div class="font-mono text-xs text-slate-700">{{ carrier.vehicle_oos || 0 }} vehicle</div>
      </div>
      <div>
        <div class="text-[10px] uppercase font-bold text-slate-500">Crashes / Rating</div>
        <div class="font-mono text-xs text-slate-700">{{ carrier.crash_total || 0 }} reported</div>
        <div class="text-[10px] text-slate-500 truncate">{{ safetyRatingLabel(carrier.safety_rating) }}</div>
      </div>
    </div>

    <!-- Card Action Buttons Row -->
    <div class="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-100">
      <div class="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          @click="emit('open-changes')"
          class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition cursor-pointer"
          title="View 30-day FMCSA snapshot changes for this carrier"
        >
          <History class="w-3.5 h-3.5 text-emerald-600" />
          <span>Changes</span>
        </button>

        <button
          type="button"
          @click="emit('copy-json')"
          class="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition cursor-pointer"
          title="Copy raw carrier JSON"
        >
          <Check v-if="copiedJson === carrier.dot" class="w-3.5 h-3.5 text-emerald-600" />
          <Copy v-else class="w-3.5 h-3.5 text-slate-400" />
          <span>{{ copiedJson === carrier.dot ? 'Copied' : 'JSON' }}</span>
        </button>

        <button
          type="button"
          @click="emit('copy-share')"
          class="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition cursor-pointer"
          title="Share direct link to carrier"
        >
          <Share2 class="w-3.5 h-3.5 text-slate-400" />
          <span>Share</span>
        </button>
      </div>

      <!-- Expand / Collapse 70 Fields Toggle -->
      <button
        type="button"
        @click="emit('toggle-expand')"
        :aria-expanded="isExpanded"
        :aria-label="`${isExpanded ? 'Collapse' : 'Expand'} ${carrier.name} details`"
        class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer shrink-0"
        :class="isExpanded ? 'bg-emerald-600 text-white shadow-xs' : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'"
      >
        <span>{{ isExpanded ? 'Hide details' : 'All details' }}</span>
        <ChevronUp v-if="isExpanded" class="w-3.5 h-3.5" />
        <ChevronDown v-else class="w-3.5 h-3.5" />
      </button>
    </div>

    <!-- Extracted Expanded Dossier (CarrierDetails) -->
    <div v-if="isExpanded" class="carrier-expanded-wrap mt-3 pt-3 border-t border-slate-200">
      <CarrierDetails
        :carrier="carrier"
        :dataset-meta="datasetMeta"
        :highlight-query="highlightQuery"
        :has-key="hasKey"
        :qc-key-input="qcKeyInput"
        :qc-remember="qcRemember"
        :qc-save-error="qcSaveError"
        :qc-compare-error="qcCompareError"
        :qc-compare-loading="qcCompareLoading"
        :qc-compare="qcCompare"
        :copied-json="copiedJson"
        @open-changes="emit('open-changes')"
        @open-group="emit('open-group', $event)"
        @copy-json="emit('copy-json')"
        @copy-share="emit('copy-share')"
        @save-qc-key="emit('save-qc-key')"
        @forget-qc-key="emit('forget-qc-key')"
        @run-qc-compare="emit('run-qc-compare')"
        @select-state="emit('select-state', $event)"
        @update:qc-key-input="emit('update:qcKeyInput', $event)"
        @update:qc-remember="emit('update:qcRemember', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.carrier-mobile-card {
  contain: none;
}
</style>
