<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { X } from 'lucide-vue-next'
import StatGlyph from '~/components/StatGlyph.vue'
import StatColumnKey from '~/components/StatColumnKey.vue'
import { FILE_POINTS_FLOOR, FILE_POINTS_PRIOR, HOLY_COW_POINTS, filePoints } from '~/composables/useFilePoints'
import type { SnapshotOosMarket, HeavyCountGreens } from '~/composables/useDuckDB'

const props = defineProps<{
  generatedAt?: string | null
  market?: SnapshotOosMarket | null
  heavy?: HeavyCountGreens | null
  sortColumn?: 'carrier' | 'dot' | 'mc' | 'fleet' | 'drivers' | 'cdl' | 'add_date' | 'mcs150' | 'crash' | 'safety' | 'filepoints' | 'last_insp' | null
  sortDirection?: 'asc' | 'desc'
}>()

const vehicleRate = computed(() => props.market?.vehicleRate ?? null)
const cleanPoints = computed(() => filePoints(100, 10, 10, vehicleRate.value))
const markedPoints = computed(() => filePoints(100, 30, 30, vehicleRate.value))

function rateText(rate: number | null | undefined): string | null {
  if (rate == null || !Number.isFinite(rate)) return null
  return (Math.round(rate * 10) / 10).toFixed(1)
}

function holyLine(count: number): string {
  if (count <= 0) return `None of them is past ${HOLY_COW_POINTS}.`
  if (count === 1) return `One of them is past ${HOLY_COW_POINTS}, close to a holy cow.`
  return `${count.toLocaleString('en-US')} of them are past ${HOLY_COW_POINTS}, close to a holy cow.`
}

function pointText(points: number | null): string | null {
  if (points == null) return null
  if (points > HOLY_COW_POINTS) return `${points.toFixed(1)} points cleaner than the snapshot. Green bull. Getting close to a holy cow.`
  if (points > 0) return `${points.toFixed(1)} points cleaner than the snapshot. Green bull.`
  if (points < 0) return `${Math.abs(points).toFixed(1)} points worse than the snapshot. Red bull.`
  return 'The same as the snapshot.'
}

const emit = defineEmits<{ close: [] }>()

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
  <div class="dex-back" @click.self="emit('close')">
    <div class="dex-sheet" role="dialog" aria-modal="true" aria-labelledby="desk-dex-title">
      <header>
        <div>
          <p>Desk</p>
          <h2 id="desk-dex-title">The marks</h2>
        </div>
        <button type="button" aria-label="Close the marks" @click="emit('close')"><X class="w-4 h-4" /></button>
      </header>
      <div class="dex-body">
        <section>
          <p>The driver comes first. Eighty tons of steel, and a human being behind the wheel. That is the skin in the game. Next is the owner who put their name on that equipment. Then the person who does the paperwork straight: a phone that is theirs, an email that is theirs, a name that answers. A blank stays blank.</p>
          <p>Eight gigabytes of government records, packed into 400 megabytes of Parquet. A dozen searches on this page stay under a megabyte. We print the published snapshot, and the date on it.</p>
          <p v-if="generatedAt">File dated {{ generatedAt }} UTC.</p>
        </section>

        <section class="dex-key" inert>
          <StatColumnKey :sort-column="sortColumn" :sort-direction="sortDirection" />
        </section>

        <section>
          <p>Any truck is a fleet. Any driver,operator, or company is people. Any wreck is wrecks. If you need a paragraph for that, pull over.</p>
          <p><b class="person">Blue</b> is a person on the filing. Officer names, the driver count, the CDL count, and the driver-inspection count.</p>
          <p>Two Insp marks. The truck row is vehicle inspections, levels 1, 2, 5, and 6. The driver row is driver inspections, levels 1, 2, 3, and 6. Both are the 24-month file.</p>
        </section>

        <section>
          <h3>The score</h3>
          <template v-if="market && rateText(vehicleRate)">
            <p>The snapshot has {{ market.vehicleInsp.toLocaleString('en-US') }} vehicle inspections. {{ rateText(vehicleRate) }}% of those inspections were put out of service.</p>
            <p>A company with 100 vehicle inspections and 10 put out of service is at 10%. {{ rateText(vehicleRate) }} minus 10 is {{ pointText(cleanPoints) }}</p>
            <p>Same 100 inspections, 30 put out of service. {{ rateText(vehicleRate) }} minus 30 is {{ pointText(markedPoints) }} The company is an example. The inspection count is the snapshot.</p>
            <p v-if="rateText(market.driverRate)">Driver inspections are a separate count. The snapshot has {{ market.driverInsp.toLocaleString('en-US') }}. {{ rateText(market.driverRate) }}% were put out of service. Same subtraction.</p>
          </template>
          <p v-else>The snapshot's inspection count is not loaded, so there is no example yet.</p>
          <p>At {{ FILE_POINTS_FLOOR }} or more inspections, the snapshot's share minus the company's. From 1 to {{ FILE_POINTS_FLOOR - 1 }}, we add {{ FILE_POINTS_PRIOR }} inspections at the snapshot's share first, so one inspection cannot read as 0 or 100. Zero inspections, we leave it blank.</p>
          <p>MKT + is the truck row. MKT − is the driver row. On the company, the bull follows the number.</p>
          <ul>
            <li><span class="swatch clean"><StatGlyph kind="mkt" /></span> Cleaner than the snapshot. Past {{ HOLY_COW_POINTS }}, that green bull is getting close to a holy cow.</li>
            <li><span class="swatch marked"><StatGlyph kind="mkt" /></span> Worse than the snapshot.</li>
            <li><b class="top">TOP 739</b> is the average of the two bulls, and only when both rows have an inspection. Highest first. A tie breaks on the USDOT. Places 1 through 1,000 get a chip. Click it for places 1 through 50.</li>
          </ul>
          <p>Crashes and violations stay counts. The paper does not say fault, and one inspection can hold several. Fleet, drivers, and CDL are the filing, not the score. No miles in the snapshot, so no per-mile rate. This is not a safety rating, and it does not decide who may haul.</p>
          <p>A big fleet gets more inspections, so it also stacks more crashes and more violations. The count is the size. The bull is the rate.<template v-if="heavy"> Of the {{ heavy.leaders }} companies with the most crashes, {{ heavy.crashGreen.toLocaleString('en-US') }} still sit cleaner than the snapshot on the whole market score. {{ holyLine(heavy.crashHoly) }} Of the {{ heavy.leaders }} with the most violations, {{ heavy.violGreen.toLocaleString('en-US') }} still sit cleaner. {{ holyLine(heavy.violHoly) }}</template> We don't sell fear, a fraud alarm, or a machine that decides who is dangerous.</p>
          <p>This is a research bench. Public files. The subtraction is on this page. If the math is wrong, the page is wrong.</p>
        </section>
      </div>
    </div>
  </div>
  </Teleport>
</template>

<style scoped>
.dex-back {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 8px;
  background: #102c3680;
}
.dex-sheet {
  width: min(720px, 100%);
  max-height: min(86dvh, 820px);
  display: flex;
  flex-direction: column;
  background: #fff;
  border: 1px solid #d6e2e6;
  border-radius: 16px;
  box-shadow: 0 18px 50px #102c3630;
  color: #172b3a;
}
header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 10px;
  border-bottom: 1px solid #e2eaee;
}
header p {
  margin: 0;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #0b5f55;
}
header h2 { margin: 2px 0 0; font-size: 1.15rem; letter-spacing: -0.03em; }
header button {
  border: 1px solid #d6e2e6;
  background: #fff;
  color: #344f5c;
  border-radius: 8px;
  width: 32px;
  height: 32px;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.dex-body { overflow: auto; padding: 8px 16px 18px; }
section { padding: 12px 0; border-bottom: 1px solid #eef3f6; }
section:last-child { border-bottom: 0; }
h3 { margin: 0 0 6px; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase; color: #526777; }
p, li { margin: 0; font-size: 13.5px; line-height: 1.45; color: #243b46; }
p + p, p + ul, ul + p { margin-top: 8px; }
ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; }
li { display: flex; align-items: flex-start; gap: 8px; }
.person { color: var(--omc-num-drivers); }
.dex-key {
  display: flex;
  justify-content: center;
}
.dex-key :deep(.omc-counts) { width: min(100%, 214px); }
.dex-key :deep(.omc-counts)::before { display: none; }
.dex-key :deep(.omc-k) {
  min-width: 0;
  height: auto;
  padding: 0;
  font-size: 9px;
  font-weight: 500;
  line-height: 13px;
}
.swatch {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  font-size: 20px;
}
.swatch.clean { color: #14532d; background: #cfe6b8; }
.swatch.marked { color: #9f1239; background: #f6e4e6; }
b.top { color: #24300a; background: #d4e06a; padding: 0 4px; border-radius: 999px; }
@media (min-width: 640px) {
  .dex-back { align-items: center; padding: 24px; }
}
</style>
