<script setup lang="ts">
import { computed } from 'vue'
import StatGlyph from '~/components/StatGlyph.vue'
import SkeuoTrophy from '~/components/SkeuoTrophy.vue'
import { SHORT_CAT, fitCh, useCarrierScore } from '~/composables/useCarrierScore'
import { signedPoints } from '~/composables/useCarrierPresentation'
import type { CarrierSearchResult, MeanFilePointPlace, SnapshotOosMarket } from '~/composables/useDuckDB'

const props = withDefaults(defineProps<{
  carrier: CarrierSearchResult
  market?: SnapshotOosMarket | null
  top?: MeanFilePointPlace | null
  ranks?: boolean
}>(), { ranks: true })

const emit = defineEmits<{
  (e: 'open-top'): void
  (e: 'explain', focus: string): void
}>()

function explain(focus: string) {
  emit('explain', focus)
}

const { shipped, cats, fleetReceipts, driverReceipts, crashReceipt, violReceipt, avgReceipt } = useCarrierScore(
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
  <div class="score-compact" aria-label="Fleet and driver counts">
    <div class="band-row">
      <span class="vlabel drv" title="Driver filing and driver inspections"><span>D</span><span>R</span><span>V</span></span>
      <div class="cells">
        <span class="cell hue-driver band" :title="driverReceipts[0]?.title" @click.stop="explain('Drivers')"><b>{{ shipped.drivers }}</b><StatGlyph kind="driver" /></span>
        <span class="cell hue-driver band insp" :title="shipped.dinspTitle" @click.stop="explain('Driver inspections')"><span class="insp-top"><b>{{ shipped.dinsp }}</b><StatGlyph kind="insp" /></span><span class="insp-sub"><em class="viol">{{ shipped.dinspViol }}</em><StatGlyph kind="viol" /><em class="oos" :class="{ hit: shipped.dinspOosHit }">{{ shipped.dinspOos }}</em></span></span>
        <span class="cell gap" :class="shipped.drvTone" :title="driverReceipts[2]?.title" @click.stop="explain('Driver vs file')"><b>{{ shipped.drvGap }}</b><StatGlyph kind="driver" /></span>
      </div>
    </div>
    <div v-if="ranks" class="rankline">
      <span v-for="cell in cats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
        <small>{{ SHORT_CAT[cell.n - 1] }}</small><b>{{ cell.text }}</b>
      </span>
    </div>
    <div class="fleet-block">
      <span class="vlabel fleet" title="Fleet filing, vehicle inspections, and seen VINs"><span>F</span><span>L</span><span>E</span><span>E</span><span>T</span></span>
      <div class="cells fleet-grid">
        <span class="cell hue-fleet" :title="fleetReceipts[0]?.title" @click.stop="explain('Fleet')"><b>{{ shipped.fleet }}</b><StatGlyph kind="truck" /></span>
        <span class="cell hue-fleet insp" :title="shipped.vinspTitle" @click.stop="explain('Vehicle inspections')"><span class="insp-top"><b>{{ shipped.vinsp }}</b><StatGlyph kind="insp" /></span><span class="insp-sub"><em class="viol">{{ shipped.vinspViol }}</em><StatGlyph kind="viol" /><em class="oos" :class="{ hit: shipped.vinspOosHit }">{{ shipped.vinspOos }}</em></span></span>
        <span class="cell seen" :title="shipped.seenTitle" :style="fitCh(shipped.seenText)" @click.stop="explain('VINs seen')"><span class="seen-top"><b>{{ shipped.seenText }}</b><StatGlyph kind="vin" /></span><em :class="shipped.seenTone">{{ shipped.seenPct }}</em></span>
        <span class="cell faint" :title="shipped.trailerTitle" @click.stop="explain('Trailers')"><b>{{ shipped.trailers }}</b><StatGlyph kind="trailer" /></span>
        <span class="cell hue-driver" :title="driverReceipts[1]?.title" @click.stop="explain('CDL')"><b>{{ shipped.cdl }}</b><StatGlyph kind="cdl" /></span>
        <span class="cell gap" :class="shipped.vehTone" :title="fleetReceipts[2]?.title" @click.stop="explain('Vehicle vs file')"><b>{{ shipped.vehGap }}</b><StatGlyph kind="truck" /></span>
        <span class="cell hue-crash" :title="crashReceipt.title" @click.stop="explain('Crash')"><b>{{ shipped.crash }}</b><StatGlyph kind="crash" /></span>
        <span class="cell" :title="violReceipt.title" @click.stop="explain('Viol')"><b>{{ shipped.viol }}</b><StatGlyph kind="viol" /></span>
        <button
          v-if="topLabel"
          type="button"
          class="cell gap avg-top"
          :class="shipped.avgTone"
          :title="topTitle"
          :aria-label="`${topLabel}, AVG ${shipped.avg}, open the top 50`"
          @click.stop="emit('open-top')"
        ><SkeuoTrophy /><b>{{ topLabel }}</b></button>
        <span v-else class="cell gap" :class="shipped.avgTone" :title="avgReceipt.title" @click.stop="explain('AVG')"><b class="o">Ø</b><b>{{ shipped.avg }}</b></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.score-compact {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  height: 100%;
  min-width: 0;
  box-sizing: border-box;
  container-type: inline-size;
  container-name: score-compact;
  font-variant-numeric: tabular-nums;
}
.band-row,
.fleet-block {
  display: grid;
  grid-template-columns: 15px minmax(0, 1fr);
  gap: 3px;
  align-items: stretch;
}
.fleet-block { flex: 1 1 auto; min-height: 0; }
.cells {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px 5px;
  min-width: 0;
}
.fleet-grid {
  height: 100%;
  align-content: space-between;
  grid-template-rows: repeat(3, minmax(24px, 1fr));
}
.vlabel {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: 1px 0;
  font-weight: 850;
  letter-spacing: 0;
  line-height: 0.9;
  text-transform: uppercase;
  user-select: none;
  border-radius: 3px 0 0 3px;
}
.vlabel span {
  display: block;
  font-size: 8.5px;
  line-height: 0.95;
}
.vlabel.drv { background: #d7e6f6; color: var(--omc-num-drivers); }
.vlabel.fleet { background: #e4ebf0; color: #3d5564; }
.cell {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 2px;
  min-width: 0;
  min-height: 22px;
  font-size: calc(13.5px * var(--omc-type-scale, 1));
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
}
.cell b {
  flex: none;
  font-size: calc(clamp(9.5px, calc(((100cqi - 36px) / 3 - 18px) / 7.2 / 0.62), 13.5px) * var(--omc-type-scale, 1));
  font-variant-numeric: tabular-nums;
}
.cell :deep(.stat-glyph) { width: 13px; height: 13px; flex: none; }
.cell :deep(.stat-glyph-driver),
.cell :deep(.stat-glyph-trailer),
.cell :deep(.stat-glyph-crash),
.cell :deep(.stat-glyph-insp) { width: 15px; height: 15px; }
.cell :deep(.stat-glyph-trailer) { width: 16px; height: 16px; }
.cell.faint { color: #3d5c73; background: var(--omc-bg); border-radius: 3px; padding: 0 2px; }
.cell.band { background: #e7f0fa; border-radius: 3px; }
.cell.insp {
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 0;
  min-height: 30px;
  padding: 2px 3px;
}
.insp-top,
.insp-sub {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 1px;
  width: 100%;
  min-width: 0;
}
.insp-top { gap: 3px; }
.cell.insp em.viol,
.cell.insp em.oos {
  flex: none;
  font-style: normal;
  font-size: 7.5px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: -0.04em;
}
.cell.insp em.viol { color: var(--omc-slate-600); }
.cell.insp em.oos { color: var(--omc-slate-500); }
.cell.insp em.oos.hit { color: #9f1239; }
.cell.insp .insp-sub :deep(.stat-glyph) {
  width: 8px;
  height: 8px;
  color: var(--omc-slate-500);
}
.cell.gap { border-radius: 3px; padding: 0 3px; }
.cell.gap.clean { color: #14532d; background: #cfe6b8; }
.cell.gap.marked { color: #9f1239; background: #f6e4e6; }
.cell.gap.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.cell.gap.none { color: var(--omc-slate-500); }
.cell.seen {
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 0;
  min-height: 30px;
  padding: 2px 3px;
  border-radius: 3px;
  background: #f3f6f8;
  color: #3d5564;
}
.seen-top { display: flex; align-items: center; justify-content: flex-end; gap: 3px; max-width: 100%; }
.cell.seen b { font-size: calc(clamp(8.5px, calc(((100cqi - 38px) / 3 - 16px) / (var(--ch) + 1.6) / 0.58), 11.5px) * var(--omc-type-scale, 1)); font-weight: 750; letter-spacing: -0.03em; color: #3d5564; }
.cell.seen :deep(.stat-glyph) { width: 13px; height: 13px; color: #5d7380; }
.cell.seen :deep(.stat-glyph-vin) { width: 16px; height: 12px; }
.cell.seen em { font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; font-style: italic; font-size: 10.5px; font-weight: 700; line-height: 1; letter-spacing: -0.02em; }
.cell.seen em.plus { color: #2f7a4d; }
.cell.seen em.minus { color: #9a534e; }
.cell.seen em.even { color: #5d7380; }
.hue-driver { color: var(--omc-num-drivers); }
.hue-crash { color: var(--omc-num-crash); }
.hue-fleet { color: var(--omc-num); }
.o { font-size: 12px; }
.rankline {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  margin: 3px 0;
  min-width: 0;
  width: 100%;
}
.rankchip {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2px 0;
  border-radius: 4px;
  background: var(--omc-bg);
  overflow: hidden;
}
.rankchip small {
  display: block;
  max-width: 100%;
  overflow: hidden;
  font-size: clamp(6px, 3.15cqi, 7px);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.03em;
  white-space: nowrap;
}
.rankchip b { font-size: 9px; font-weight: 750; font-variant-numeric: tabular-nums; }
.rankchip.clean { background: #cfe6b8; color: #14532d; }
.rankchip.marked { background: #f6e4e6; color: #9f1239; }
.rankchip.same { background: var(--omc-slate-200); color: var(--omc-slate-700); }
.rankchip.none { color: var(--omc-slate-400); }
.avg-top {
  appearance: none;
  border: 0;
  cursor: pointer;
  font: inherit;
  justify-content: flex-end;
}
.avg-top :deep(svg) { width: 14px; height: 14px; flex: none; }
@container score-compact (max-width: 220px) {
  .rankchip { flex: 1 1 calc(25% - 2px); }
}
@container score-compact (max-width: 180px) {
  .cell:not(.seen):not(.insp) > :deep(.stat-glyph),
  .cell.insp .insp-top :deep(.stat-glyph) { display: none; }
  .cell b { font-size: calc(clamp(9.5px, calc((100cqi - 36px) / 3 / 7.2 / 0.62), 13.5px) * var(--omc-type-scale, 1)); }
}
</style>
