<script setup lang="ts">
import { ref, watch, onMounted } from 'vue'
import {
  History,
  Calendar,
  Filter,
  RefreshCw,
  Search,
  X,
  ChevronDown,
  ChevronUp,
  Database,
  Clock,
  ArrowLeft
} from 'lucide-vue-next'
import {
  useCarrierChanges,
  CHANGE_CATEGORIES,
  CHANGE_WINDOWS
} from '~/composables/useCarrierChanges'
import CarrierChangeCard from '~/components/CarrierChangeCard.vue'
import CarrierChangeBrief from '~/components/CarrierChangeBrief.vue'
import CarrierIdentity from '~/components/CarrierIdentity.vue'

const props = withDefaults(defineProps<{
  initialCarrier?: { dot: number; name: string } | null
  /** One USDOT, already chosen. Hides the control that widens the feed to every carrier. */
  locked?: boolean
}>(), {
  initialCarrier: null,
  locked: false
})

const emit = defineEmits<{
  (e: 'select-carrier', carrier: { dot: number; name: string }): void
  (e: 'clear-carrier'): void
  (e: 'navigate-carrier', dot: number): void
}>()

const {
  changes,
  filteredChanges,
  loading,
  error,
  metaError,
  summaryError,
  windowDays,
  category,
  carrier,
  meta,
  summary,
  summaryTotal,
  hasMore,
  filterQuery,
  groupedByDate,
  groupedByCarrier,
  loadChanges,
  loadMore,
  setWindow,
  setCategory,
  filterByCarrier,
  clearCarrier,
  formatChangeDate,
  windowLabel
} = useCarrierChanges()

const viewMode = ref<'timeline' | 'carrier'>('timeline')
const showProvenanceMeta = ref(false)

// Watch initialCarrier prop (non-immediate to avoid double load with onMounted)
watch(() => props.initialCarrier, (newCarrier) => {
  if (newCarrier && newCarrier.dot !== carrier.value?.dot) {
    filterByCarrier(newCarrier)
  } else if (!newCarrier && carrier.value) {
    clearCarrier()
  }
})

onMounted(() => {
  if (props.initialCarrier) {
    filterByCarrier(props.initialCarrier)
  } else if (!changes.value.length) {
    loadChanges(true)
  }
})

function handleFocusCarrier(targetCarrier: { dot: number; name: string }) {
  filterByCarrier(targetCarrier)
  emit('select-carrier', targetCarrier)
}

function handleClearCarrier() {
  clearCarrier()
  emit('clear-carrier')
}

function handleViewCarrier(dot: number) {
  emit('navigate-carrier', dot)
}

function getCategoryCount(catValue: string): number {
  if (catValue === 'all') return summaryTotal.value
  const found = summary.value.find(s => s.category === catValue)
  return found ? found.count : 0
}
</script>

<template>
  <section class="carrier-changes-timeline space-y-4" :class="{ 'is-locked': locked }">
    <!-- 1. Top Scope & Header Banner -->
    <div class="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <!-- Scope Title -->
        <div v-if="!locked" class="flex items-start sm:items-center gap-2.5 min-w-0">
          <div class="p-2 rounded-lg bg-emerald-50 text-emerald-700 shrink-0 border border-emerald-200/80">
            <History class="w-5 h-5" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h2 class="text-base sm:text-lg font-bold text-slate-900 tracking-tight truncate">
                {{ carrier ? carrier.name : 'FMCSA Carrier Change Ledger' }}
              </h2>
              <span
                v-if="carrier"
                class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-mono font-bold border border-emerald-200"
              >
                USDOT {{ carrier.dot }}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Filing diffs from successive FMCSA snapshots: status, authority, insurance, fleet counts, safety rating, MCS-150. Inspections and crashes stay on the carrier row. Each fleet row is the latest step still inside this window, not a multi-year trend.
            </p>
          </div>
        </div>

        <!-- Scope Controls (Show all carriers back button & Refresh) -->
        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="carrier && !locked"
            type="button"
            @click="handleClearCarrier"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition cursor-pointer"
          >
            <ArrowLeft class="w-3.5 h-3.5 text-slate-500" />
            <span>All carriers</span>
          </button>

          <button
            type="button"
            @click="loadChanges(true)"
            :disabled="loading"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-200 text-slate-700 text-xs font-medium transition cursor-pointer disabled:opacity-50"
            aria-label="Refresh change ledger"
          >
            <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin text-emerald-600' : 'text-slate-500'" />
            <span class="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      <!-- 2. Interactive Period & Category Filter Toolbar -->
      <div class="mt-4 pt-3.5 border-t border-slate-100 space-y-3">
        <!-- Period Window Pills & View Mode Switcher -->
        <div class="flex flex-wrap items-center justify-between gap-2.5">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span
              class="text-[11px] font-bold text-slate-500 uppercase tracking-wider mr-1 select-none flex items-center gap-1"
              title="Window is anchored relative to latest retained change timestamp in DuckDB, not client wall clock"
            >
              <Clock class="w-3 h-3 text-slate-400" />
              <span>Period (relative to latest change):</span>
            </span>
            <button
              v-for="w in CHANGE_WINDOWS"
              :key="w.label"
              type="button"
              @click="setWindow(w.days)"
              class="px-2.5 py-1 rounded-md text-xs font-medium border transition cursor-pointer"
              :class="windowDays === w.days
                ? 'bg-emerald-700 text-white border-emerald-700 font-semibold shadow-2xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'"
              :aria-pressed="windowDays === w.days"
            >
              {{ w.label }}
            </button>
          </div>

          <!-- View Mode Toggle & In-feed Search Input -->
          <div v-if="!carrier" class="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            <!-- Fast in-feed search filter (clearly labeled for loaded changes) -->
            <div class="relative min-w-[170px] sm:w-52">
              <Search class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                v-model="filterQuery"
                type="text"
                name="changes-filter"
                autocomplete="off"
                placeholder="Search loaded changes…"
                title="Filters the currently loaded changes in browser memory"
                aria-label="Search loaded changes"
                class="w-full pl-8 pr-7 py-1 text-xs rounded-md border border-slate-200 bg-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
              >
              <button
                v-if="filterQuery"
                type="button"
                @click="filterQuery = ''"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                aria-label="Clear filter"
              >
                <X class="w-3 h-3" />
              </button>
            </div>

            <!-- View Mode Switch -->
            <div class="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                @click="viewMode = 'timeline'"
                class="px-2 py-0.5 rounded transition font-medium"
                :class="viewMode === 'timeline'
                  ? 'bg-white text-emerald-800 font-bold shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'"
                title="Date-grouped timeline view"
                :aria-pressed="viewMode === 'timeline'"
              >
                Timeline
              </button>
              <button
                type="button"
                @click="viewMode = 'carrier'"
                class="px-2 py-0.5 rounded transition font-medium"
                :class="viewMode === 'carrier'
                  ? 'bg-white text-emerald-800 font-bold shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'"
                title="Carrier-grouped view"
                :aria-pressed="viewMode === 'carrier'"
              >
                By Carrier
              </button>
            </div>
          </div>
        </div>

        <!-- Category Filter Tabs with Exact Verified Counts -->
        <div v-if="!carrier" class="flex items-center gap-1.5 overflow-x-auto pb-1 pt-0.5 text-xs no-scrollbar">
          <span class="text-[11px] font-bold text-slate-500 uppercase tracking-wider mr-1 select-none shrink-0 flex items-center gap-1">
            <Filter class="w-3 h-3 text-slate-400" />
            <span>Category:</span>
          </span>

          <button
            v-for="cat in CHANGE_CATEGORIES"
            :key="cat.value"
            type="button"
            @click="setCategory(cat.value)"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border shrink-0 transition cursor-pointer"
            :class="category === cat.value
              ? 'bg-emerald-50 text-emerald-900 border-emerald-400 font-bold shadow-2xs'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'"
            :aria-pressed="category === cat.value"
          >
            <span>{{ cat.shortLabel }}</span>
            <span
              v-if="getCategoryCount(cat.value) > 0"
              class="px-1.5 py-0.2 rounded-full font-mono text-[10px]"
              :class="category === cat.value
                ? 'bg-emerald-700 text-white font-bold'
                : 'bg-slate-100 text-slate-600'"
            >
              {{ getCategoryCount(cat.value) }}
            </span>
          </button>
        </div>

        <!-- Source Freshness & Provenance Metadata Ribbon -->
        <div class="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div class="flex items-center gap-2">
            <span class="font-bold text-slate-700">
              {{ summaryTotal.toLocaleString() }} changes
            </span>
            <span>in {{ windowLabel(windowDays) }}</span>
            <span v-if="filteredChanges.length !== changes.length" class="text-amber-700 font-semibold">
              ({{ filteredChanges.length }} matching filter)
            </span>
          </div>

          <button
            type="button"
            @click="showProvenanceMeta = !showProvenanceMeta"
            class="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-medium hover:underline cursor-pointer"
          >
            <Database class="w-3.5 h-3.5 text-emerald-600" />
            <span>Source freshness &amp; retention</span>
            <ChevronDown v-if="!showProvenanceMeta" class="w-3 h-3" />
            <ChevronUp v-else class="w-3 h-3" />
          </button>
        </div>

        <!-- Collapsible Source Freshness Ledger -->
        <div
          v-if="showProvenanceMeta"
          class="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2 select-text"
        >
          <div class="flex items-center justify-between border-b border-slate-200/80 pb-1.5">
            <span class="font-bold text-slate-900">Federal Dataset Ingestion Timestamps</span>
            <span class="font-mono text-[11px] text-slate-500">Retained window: {{ meta?.change_feed_window_days || 30 }} days</span>
          </div>
          <p class="text-[11.5px] text-slate-600">
            <strong>Honesty Invariant:</strong> Source update time is distinct from physical incident date. Crash and inspection dates represent when the physical event occurred on the road; source update dates represent when the federal MCMIS database modified the filing.
          </p>

          <div v-if="metaError" class="text-rose-700 text-xs font-medium">
            Could not load change feed metadata: {{ metaError }}
          </div>
          <div v-else-if="meta?.sources" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
            <div
              v-for="(stamp, source) in meta.sources"
              :key="source"
              class="p-2 rounded bg-white border border-slate-200/90"
            >
              <div class="text-slate-500 text-[10px] font-sans font-semibold uppercase">{{ source }}</div>
              <div class="text-slate-800 font-bold truncate">{{ formatChangeDate(String(stamp)) }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <p v-if="summaryError" role="alert" class="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs">
      Category totals unavailable: {{ summaryError }}. Loaded events remain available.
    </p>

    <!-- 3. Initial Load Error (Only shown when no rows loaded) -->
    <div
      v-if="error && changes.length === 0"
      role="alert"
      class="p-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-900 text-xs sm:text-sm flex items-start justify-between gap-3"
    >
      <div class="space-y-1">
        <strong class="font-bold">Failed to load change ledger:</strong>
        <p class="font-mono text-xs">{{ error }}</p>
      </div>
      <button
        type="button"
        @click="loadChanges(true)"
        class="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition cursor-pointer shrink-0"
      >
        Retry
      </button>
    </div>

    <!-- 4. Loading Skeleton State (Honest Pulse) -->
    <div v-else-if="loading && changes.length === 0" class="space-y-3">
      <div class="p-8 text-center text-slate-500 bg-white rounded-xl border border-slate-200 shadow-2xs">
        <div class="animate-pulse flex flex-col items-center justify-center gap-2">
          <RefreshCw class="w-6 h-6 animate-spin text-emerald-600" />
          <p class="font-medium text-slate-700 text-sm">Querying DuckDB change ledger…</p>
          <p class="text-xs text-slate-400">Scanning parquet events and field snapshot diffs in browser memory</p>
        </div>
      </div>
    </div>

    <!-- 5. Empty State -->
    <div
      v-else-if="changes.length === 0"
      class="text-center bg-white rounded-xl border border-slate-200 shadow-2xs space-y-3"
      :class="locked ? 'p-4' : 'p-8 sm:p-12'"
    >
      <div class="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
        <History class="w-6 h-6" />
      </div>
      <div class="space-y-1 max-w-md mx-auto">
        <h3 class="font-bold text-slate-800 text-sm sm:text-base">
          No changes recorded in {{ windowLabel(windowDays) }}
        </h3>
        <p class="text-xs text-slate-500 leading-relaxed">
          No status, authority, insurance, fleet, safety-rating, or MCS-150 diff in this window. Inspections and crashes are on the carrier row. Widen the window to see older filing steps still retained (30 days).
        </p>
      </div>
      <div class="flex items-center justify-center gap-2 pt-1">
        <button
          type="button"
          @click="setWindow(30)"
          class="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold transition cursor-pointer"
        >
          View 30 days
        </button>
        <button
          type="button"
          @click="setWindow(null)"
          class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-medium transition cursor-pointer"
        >
          View all retained
        </button>
        <button
          v-if="category !== 'all'"
          type="button"
          @click="setCategory('all')"
          class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-medium transition cursor-pointer"
        >
          All categories
        </button>
      </div>
    </div>

    <!-- A local search with no matches is distinct from an empty source window. -->
    <div v-else-if="filteredChanges.length === 0" class="p-5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700" role="status">
      <p>No loaded changes match “{{ filterQuery }}”. This searches {{ changes.length }} loaded records, not the full ledger.</p>
      <div class="flex flex-wrap gap-2 mt-3">
        <button type="button" @click="filterQuery = ''" class="px-3 py-1.5 border border-slate-200 rounded-lg">Clear search</button>
        <button v-if="hasMore" type="button" @click="loadMore" :disabled="loading" class="px-3 py-1.5 border border-slate-200 rounded-lg">{{ loading ? 'Loading…' : 'Search more loaded records' }}</button>
      </div>
    </div>

    <!-- One carrier: filing diffs. Inspections and crashes stay on the carrier row. -->
    <CarrierChangeBrief
      v-else-if="carrier"
      :changes="filteredChanges"
      :loaded-count="changes.length"
      :summary-total="summaryTotal"
      :truncated="hasMore"
    />

    <!-- 6. Timeline View Mode (Date-Grouped Cards) -->
    <div v-else-if="viewMode === 'timeline'" class="space-y-2">
      <div
        v-for="group in groupedByDate"
        :key="group.dateKey"
        class="change-board"
      >
        <div class="change-day">
          <h3>
            {{ group.dateLabel }}
            <span v-if="group.relativeLabel">{{ group.relativeLabel }}</span>
          </h3>
          <span>{{ group.count }}</span>
        </div>
        <CarrierChangeCard
          v-for="change in group.items"
          :key="change.change_id"
          dense
          :change="change"
          :highlight-query="filterQuery"
          @focus-carrier="handleFocusCarrier"
          @view-carrier="handleViewCarrier"
        />
      </div>

      <!-- Pagination Error (Keep existing rows visible) -->
      <div
        v-if="error && changes.length > 0"
        role="alert"
        class="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-900 text-xs flex items-center justify-between gap-2"
      >
        <span class="truncate"><strong>Failed to load additional changes:</strong> {{ error }}</span>
        <button
          type="button"
          @click="loadMore"
          class="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition shrink-0 cursor-pointer"
        >
          Retry
        </button>
      </div>

      <!-- Load More Button -->
      <div v-if="hasMore" class="pt-4 text-center">
        <button
          type="button"
          @click="loadMore"
          :disabled="loading"
          class="px-5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-emerald-800 text-xs font-bold shadow-2xs hover:shadow-xs transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw v-if="loading" class="w-3.5 h-3.5 animate-spin text-emerald-600" />
          <span>Load more changes</span>
        </button>
      </div>
    </div>

    <!-- 7. Carrier Grouped View Mode -->
    <div v-else-if="viewMode === 'carrier'" class="space-y-4">
      <div
        v-for="cGroup in groupedByCarrier"
        :key="cGroup.dot"
        class="bg-white rounded-xl border border-slate-200/90 shadow-2xs p-3.5 space-y-3"
      >
        <!-- Carrier Group Header -->
        <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <CarrierIdentity
            :name="cGroup.carrier_name"
            :dot="cGroup.dot"
            :st="cGroup.st"
            :highlight-query="filterQuery"
            compact
            @click-name="handleViewCarrier(cGroup.dot)"
          />

          <div class="flex items-center gap-2 shrink-0">
            <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-xs">
              {{ cGroup.count }} change{{ cGroup.count === 1 ? '' : 's' }}
            </span>
            <button
              type="button"
              @click="handleFocusCarrier({ dot: cGroup.dot, name: cGroup.carrier_name })"
              class="text-xs text-emerald-700 hover:text-emerald-800 font-semibold hover:underline"
            >
              Focus
            </button>
          </div>
        </div>

        <div class="change-board">
          <CarrierChangeCard
            v-for="item in cGroup.items"
            :key="item.change_id"
            dense
            :change="item"
            :show-carrier-header="false"
            :highlight-query="filterQuery"
            compact
            @focus-carrier="handleFocusCarrier"
            @view-carrier="handleViewCarrier"
          />
        </div>
      </div>

      <!-- Pagination Error (Keep existing rows visible) -->
      <div
        v-if="error && changes.length > 0"
        role="alert"
        class="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-900 text-xs flex items-center justify-between gap-2"
      >
        <span class="truncate"><strong>Failed to load additional changes:</strong> {{ error }}</span>
        <button
          type="button"
          @click="loadMore"
          class="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition shrink-0 cursor-pointer"
        >
          Retry
        </button>
      </div>

      <!-- Load More Button -->
      <div v-if="hasMore" class="pt-4 text-center">
        <button
          type="button"
          @click="loadMore"
          :disabled="loading"
          class="px-5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-emerald-800 text-xs font-bold shadow-2xs hover:shadow-xs transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw v-if="loading" class="w-3.5 h-3.5 animate-spin text-emerald-600" />
          <span>Load more changes</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
.carrier-changes-timeline { container-type: inline-size; }
.change-board {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.change-day {
  grid-column: 1 / -1;
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
  padding: 0 8px;
  background: var(--omc-bg);
  border: 1px solid var(--omc-line);
  border-radius: var(--omc-radius);
}
.change-day h3 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 750;
  color: var(--omc-ink);
}
.change-day h3 span { margin-left: 6px; color: var(--omc-accent-ink); }
.change-day > span { font-size: 11px; font-weight: 750; color: var(--omc-muted); font-variant-numeric: tabular-nums; }
@container (min-width: 720px) {
  .change-board { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
</style>
