<script setup lang="ts">
import { computed } from 'vue'
import StatGlyph from '~/components/StatGlyph.vue'
import SkeuoTrophy from '~/components/SkeuoTrophy.vue'
import { splitRate, useCarrierScore } from '~/composables/useCarrierScore'
import { signedPoints } from '~/composables/useCarrierPresentation'
import type { CarrierSearchResult, MeanFilePointPlace, SnapshotOosMarket } from '~/composables/useDuckDB'

const props = defineProps<{
  carrier: CarrierSearchResult
  market?: SnapshotOosMarket | null
  top?: MeanFilePointPlace | null
}>()

const emit = defineEmits<{
  (e: 'open-top'): void
}>()

const { groups } = useCarrierScore(
  () => props.carrier,
  () => props.market ?? null,
)

const topLabel = computed(() => {
  const place = props.top?.place
  if (place == null || place > 1000) return ''
  return `TOP ${place.toLocaleString('en-US')}`
})

const topTitle = computed(() => {
  const top = props.top
  if (!top || !topLabel.value) return ''
  const tie = top.tied > 1 ? ` ${top.tied.toLocaleString('en-US')} carriers share this place.` : ''
  return `Place ${top.place.toLocaleString('en-US')} of ${top.carriers.toLocaleString('en-US')} by AVG on this safety file.${tie} AVG is ${signedPoints(top.points)}, the average of the vehicle row and the driver row. It exists only when both rows have at least one inspection. Click to open places 1 through 50.`
})
</script>

<template>
  <div class="score-board" aria-label="Named fleet and driver columns">
    <div class="pane">
      <h4>Fleet</h4>
      <div class="named">
        <div class="head"><span /><span>Count</span><span>Rate</span><span>vs file</span></div>
        <div v-for="row in groups.fleet" :key="row.id" class="nrow" :class="'hue-' + row.hue">
          <span class="nm"><StatGlyph :kind="row.glyph" />{{ row.name }}</span>
          <span class="num" :title="row.title"><i>Count</i>{{ row.count }}</span>
          <span class="rate" :class="{ blank: !row.rate }" :title="row.title"><i>Rate</i><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template><template v-else>—</template></span>
          <span class="chip" :class="row.gap ? row.tone : 'none'" :title="row.title"><i>vs file</i>{{ row.gap || '—' }}</span>
        </div>
      </div>
    </div>
    <div class="pane">
      <h4>Driver</h4>
      <div class="named">
        <div class="head"><span /><span>Count</span><span>Rate</span><span>vs file</span></div>
        <div v-for="row in groups.driver" :key="row.id" class="nrow" :class="'hue-' + row.hue">
          <span class="nm"><StatGlyph :kind="row.glyph" />{{ row.name }}</span>
          <span class="num" :title="row.title"><i>Count</i>{{ row.count }}</span>
          <span class="rate" :class="{ blank: !row.rate }" :title="row.title"><i>Rate</i><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template><template v-else>—</template></span>
          <span class="chip" :class="row.gap ? row.tone : 'none'" :title="row.title"><i>vs file</i>{{ row.gap || '—' }}</span>
        </div>
      </div>
    </div>
    <div class="named rest">
      <div v-for="row in groups.rest" :key="row.id" class="nrow" :class="'hue-' + row.hue">
        <span class="nm"><b v-if="row.id === 'avg'" class="o">Ø</b><StatGlyph v-else :kind="row.glyph" />{{ row.name }}</span>
        <span class="num" :title="row.title"><i>Count</i>{{ row.count || '—' }}</span>
        <span class="rate" :class="{ blank: !row.rate }" :title="row.title"><i>Rate</i><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template><template v-else>—</template></span>
        <button
          v-if="row.id === 'avg' && topLabel"
          type="button"
          class="chip avg-top"
          :class="row.tone"
          :title="topTitle"
          :aria-label="`${topLabel}, AVG ${row.gap}, open the top 50`"
          @click="emit('open-top')"
        ><SkeuoTrophy />{{ topLabel }}</button>
        <span v-else class="chip" :class="row.gap && row.gap !== '—' ? row.tone : 'none'" :title="row.title"><i>vs file</i>{{ row.gap || '—' }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.score-board {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 14px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 6px;
  border: 1px solid var(--omc-line);
  border-radius: 8px;
  background: var(--omc-surface);
  container-type: inline-size;
  container-name: score-board;
  font-variant-numeric: tabular-nums;
}
.pane { min-width: 0; }
.rest { grid-column: 1 / -1; }
h4 { margin: 0 0 2px; font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #527065; }
.named { display: grid; grid-template-columns: minmax(0, 1fr) minmax(3.8em, max-content) minmax(3.8em, max-content) minmax(2.8em, max-content); column-gap: 0; row-gap: 2px; align-items: baseline; }
.named .head, .nrow { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; }
.named .head { font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.named .head span:nth-child(3) { color: #0b6f84; }
.named .nm { display: flex; align-items: center; gap: 3px; margin: 0; min-width: 0; font-size: 11px; font-weight: 650; color: var(--omc-slate-500); }
.named .nm :deep(.stat-glyph) { width: 12px; height: 12px; flex: none; }
.named .num, .named .rate, .named .chip, .named .head span:nth-child(n+2) { justify-content: flex-end; text-align: right; white-space: nowrap; }
.named .num, .named .head span:nth-child(2) { font-size: 12px; padding-right: 6px; border-right: 1px solid #d5e0e6; }
.named .head span:nth-child(2) { font-size: 9px; }
.named .num { font-size: 13px; font-weight: 750; }
.rate { display: inline-flex; justify-content: flex-end; align-items: baseline; gap: 1px; min-width: 3.4em; padding: 0 6px; border-right: 1px solid #d5e0e6; color: #0b6f84; font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 11px; font-weight: 600; }
.rate b { font: inherit; font-weight: 650; color: inherit; }
.rate small { font-size: 9px; font-weight: 750; color: #3d8ea0; letter-spacing: 0.02em; }
.rate.blank { color: var(--omc-slate-300); border-right-color: var(--omc-bg); }
.chip { display: inline-flex; justify-content: flex-end; align-items: center; gap: 3px; min-height: 16px; margin-left: 6px; padding: 0 4px; border-radius: 3px; font-size: 12px; font-weight: 750; }
.chip.clean { color: #14532d; background: #cfe6b8; }
.chip.marked { color: #9f1239; background: #f6e4e6; }
.chip.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.chip.none { color: var(--omc-slate-400); background: transparent; }
.named i { display: none; font-style: normal; }
.nrow { min-height: 18px; padding: 2px 0; }
.hue-driver { color: var(--omc-num-drivers); }
.hue-crash { color: var(--omc-num-crash); }
.hue-fleet, .hue-plain { color: var(--omc-num); }
.o { font-size: 10px; }
.avg-top { appearance: none; border: 0; cursor: pointer; font: inherit; }
.avg-top :deep(svg) { width: 12px; height: 12px; flex: none; }
@media (max-width: 640px) {
  .score-board { grid-template-columns: 1fr; }
}
@container score-board (max-width: 180px) {
  .named { display: block; }
  .named .head { display: none; }
  .nrow { display: flex; flex-wrap: wrap; grid-column: auto; gap: 1px 8px; border-top: 1px solid var(--omc-bg); padding: 3px 0; }
  .named i { display: block; font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
  .named .num, .named .rate, .named .chip { display: flex; flex-direction: column; align-items: flex-end; }
  .named .num, .named .rate { border: 0; padding-left: 0; padding-right: 0; }
}
</style>
