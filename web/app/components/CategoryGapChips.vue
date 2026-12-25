<script setup lang="ts">
import { computed } from 'vue'
import StatGlyph from '~/components/StatGlyph.vue'
import UnsafeDrivingMark from '~/components/UnsafeDrivingMark.vue'
import HoursOfServiceMark from '~/components/HoursOfServiceMark.vue'
import VehicleMaintenanceMark from '~/components/VehicleMaintenanceMark.vue'
import DrugsMark from '~/components/DrugsMark.vue'
import HazmatGapMark from '~/components/HazmatGapMark.vue'
import DriverFitnessMark from '~/components/DriverFitnessMark.vue'
import { categoryCells } from '~/composables/useCategoryGaps'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { openStatExplain } from '~/composables/useStatExplain'
import type { CarrierSearchResult, SnapshotOosMarket } from '~/composables/useDuckDB'

const props = withDefaults(defineProps<{
  carrier: CarrierSearchResult
  market?: SnapshotOosMarket | null
  size?: 'compact' | 'expanded'
}>(), {
  market: null,
  size: 'compact',
})

const { gapLabels } = useDeskSettings()
const cats = computed(() => categoryCells(props.carrier, props.market))
const compact = computed(() => props.size === 'compact')
</script>

<template>
  <div
    v-if="compact"
    class="category-gaps category-gaps--compact"
    :aria-label="gapLabels ? 'Category short labels, counts and gaps' : 'Category counts and gaps'"
    title="What these category counts mean"
    @click.stop="openStatExplain(carrier.dot)"
  >
    <span
      v-for="gap in cats"
      :key="gap.n"
      class="category-gap"
      :class="gap.tone"
      :title="gap.title"
      :aria-label="`${gap.label}. Count ${gap.countText}. Gap ${gap.text} points versus the pool.`"
      @click.stop="openStatExplain(carrier.dot, `category:${gap.label}`)"
    >
      <span v-if="gapLabels" class="category-gap-short">{{ gap.short }}</span>
      <span v-else class="category-gap-mark">
        <UnsafeDrivingMark v-if="gap.n === 1" />
        <StatGlyph v-else-if="gap.n === 2" kind="crash" />
        <HoursOfServiceMark v-else-if="gap.n === 3" />
        <VehicleMaintenanceMark v-else-if="gap.n === 4" />
        <DrugsMark v-else-if="gap.n === 5" />
        <HazmatGapMark v-else-if="gap.n === 6" />
        <DriverFitnessMark v-else-if="gap.n === 7" />
      </span>
      <span class="category-gap-count">{{ gap.countText }}</span>
      <span class="category-gap-signed">{{ gap.text }}</span>
    </span>
  </div>
  <div
    v-else
    class="category-gaps category-gaps--expanded"
    aria-label="Seven roadside category counts and gaps versus the pool"
    title="Open the category receipts"
    @click.stop="openStatExplain(carrier.dot)"
  >
    <span
      v-for="gap in cats"
      :key="gap.n"
      class="category-gap"
      :class="gap.tone"
      :title="gap.title"
      @click.stop="openStatExplain(carrier.dot, `category:${gap.label}`)"
    >
      <span class="category-gap-mark" aria-hidden="true">
        <UnsafeDrivingMark v-if="gap.n === 1" />
        <StatGlyph v-else-if="gap.n === 2" kind="crash" />
        <HoursOfServiceMark v-else-if="gap.n === 3" />
        <VehicleMaintenanceMark v-else-if="gap.n === 4" />
        <DrugsMark v-else-if="gap.n === 5" />
        <HazmatGapMark v-else-if="gap.n === 6" />
        <DriverFitnessMark v-else-if="gap.n === 7" />
      </span>
      <b class="category-gap-count">{{ gap.countText }}</b>
      <span class="category-gap-name">{{ gap.label }}</span>
      <strong class="category-gap-signed">{{ gap.text }}</strong>
    </span>
  </div>
</template>

<style scoped>
.category-gaps--compact {
  cursor: pointer;
  display: flex;
  flex-wrap: nowrap;
  gap: 3px;
  width: 100%;
  min-width: 0;
}
.category-gaps--compact .category-gap {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.05;
  font-size: 9.5px;
  color: var(--omc-slate-700);
  background: var(--omc-slate-200);
  border-radius: 2px;
  padding: 1px 0;
}
.category-gaps--compact .category-gap-count,
.category-gaps--compact .category-gap-signed {
  max-width: 100%;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
  white-space: nowrap;
}
.category-gaps--compact .category-gap-signed { font-weight: 750; }
.category-gaps--compact .category-gap.labeled .category-gap-mark,
.category-gaps--compact .category-gap.labeled .category-gap-short,
.category-gaps--compact .category-gap.labeled .category-gap-count { visibility: hidden; }
.category-gaps--compact .category-gap-label {
  position: absolute;
  left: 1px;
  right: 1px;
  top: 1px;
  bottom: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 6.5px;
  font-weight: 750;
  line-height: 1.08;
  letter-spacing: -0.04em;
}
.category-gaps--compact .category-gap-short {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 15px;
  max-width: 100%;
  overflow: hidden;
  font-size: 6.5px;
  font-weight: 780;
  line-height: 1;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  white-space: nowrap;
}
.category-gaps--compact .category-gap-mark { display: flex; align-items: center; gap: 1px; }
.category-gaps--compact .category-gap-mark :deep(svg),
.category-gaps--compact .category-gap-mark :deep(.stat-glyph) { width: 15px; height: 15px; flex: none; }
.category-gaps--compact .category-gap-mark :deep(svg.drugs-pair) { width: 21px; }
.category-gaps--compact .category-gap.clean { color: #14532d; background: #cfe6b8; }
.category-gaps--compact .category-gap.marked { color: #9f1239; background: #f6e4e6; }
.category-gaps--compact .category-gap.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.category-gaps--compact .category-gap.none { color: var(--omc-slate-500); background: transparent; }
@container desk (max-width: 900px) {
  .category-gaps--compact .category-gap-mark :deep(svg),
  .category-gaps--compact .category-gap-mark :deep(.stat-glyph) { width: 15px; height: 15px; }
}
@container desk (max-width: 480px) {
  .category-gaps--compact { gap: 1px; }
  .category-gaps--compact .category-gap { font-size: 8.5px; }
  .category-gaps--compact .category-gap-short { height: 13px; font-size: 6px; letter-spacing: 0.01em; }
  .category-gaps--compact .category-gap-mark :deep(svg),
  .category-gaps--compact .category-gap-mark :deep(.stat-glyph) { width: 13px; height: 13px; }
  .category-gaps--compact .category-gap-mark :deep(svg.drugs-pair) { width: 18px; }
}

.category-gaps--expanded {
  cursor: pointer;
  grid-column: 1 / -1;
  width: 100%;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
  gap: 4px;
  margin: 0 0 8px;
}
.category-gaps--expanded .category-gap {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas:
    "name name name"
    "mark count signed";
  align-items: center;
  gap: 2px 4px;
  min-width: 0;
  padding: 4px 6px;
  border-radius: 5px;
  background: var(--omc-slate-200);
  color: var(--omc-slate-700);
  font-size: 10px;
  line-height: 1.15;
}
.category-gaps--expanded .category-gap-mark { grid-area: mark; display: flex; align-items: center; }
.category-gaps--expanded .category-gap-mark :deep(svg),
.category-gaps--expanded .category-gap-mark :deep(.stat-glyph) { width: 13px; height: 13px; flex: none; }
.category-gaps--expanded .category-gap-mark :deep(svg.drugs-pair) { width: 18px; }
.category-gaps--expanded .category-gap-count {
  grid-area: count;
  justify-self: start;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.category-gaps--expanded .category-gap-name {
  grid-area: name;
  min-width: 0;
  text-align: left;
  white-space: nowrap;
}
.category-gaps--expanded .category-gap-signed {
  grid-area: signed;
  justify-self: end;
  font-variant-numeric: tabular-nums;
}
.category-gaps--expanded .category-gap.clean { background: #cfe6b8; color: #14532d; }
.category-gaps--expanded .category-gap.marked { background: #f6e4e6; color: #9f1239; }
.category-gaps--expanded .category-gap.same { background: var(--omc-slate-200); color: var(--omc-slate-700); }
.category-gaps--expanded .category-gap.none { background: #f1f5f9; color: var(--omc-slate-500); }
@container scr (max-width: 560px) {
  .category-gaps--expanded { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .category-gaps--expanded .category-gap { padding: 4px 6px; font-size: 10px; }
}
</style>
