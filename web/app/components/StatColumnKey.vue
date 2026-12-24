<script setup lang="ts">
import StatGlyph from '~/components/StatGlyph.vue'

defineProps<{
  sortColumn?: 'carrier' | 'dot' | 'mc' | 'fleet' | 'drivers' | 'cdl' | 'add_date' | 'mcs150' | 'crash' | 'safety' | 'filepoints' | 'last_insp' | null
  sortDirection?: 'asc' | 'desc'
  width?: number | null
}>()

const emit = defineEmits<{
  sort: [col: 'fleet' | 'drivers' | 'cdl' | 'crash' | 'safety' | 'filepoints']
}>()
</script>

<template>
  <span class="omc-counts" aria-label="Stat columns" :style="width ? { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` } : undefined">
    <span class="score-key">
      <span class="band-row">
        <span class="vlabel drv" aria-hidden="true"><span>D</span><span>R</span><span>V</span></span>
        <span class="cells">
          <button type="button" class="k hue-driver" title="Total drivers on the MCS-150 filing." @click="emit('sort', 'drivers')"><span>Drivers<span v-if="sortColumn === 'drivers'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span><StatGlyph kind="driver" /></button>
          <button type="button" class="k hue-driver insp" title="Sort by all 24-month inspections. This column is driver inspections, levels 1, 2, 3, and 6. Under the count: driver violations, then driver out-of-service." @click="emit('sort', 'safety')"><span class="k-top"><span>Insp<span v-if="sortColumn === 'safety'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span><StatGlyph kind="insp" /></span><small class="sub"><StatGlyph kind="viol" />OOS</small></button>
          <button type="button" class="k" title="Driver row. This file's pooled driver out-of-service share minus this company's share. The sort is AVG, the average of the vehicle row and the driver row." aria-label="Sort by AVG, driver row" @click="emit('sort', 'filepoints')"><span>vs file<span v-if="sortColumn === 'filepoints'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
        </span>
      </span>
      <span class="fleet-block">
        <span class="vlabel fleet" aria-hidden="true"><span>F</span><span>L</span><span>E</span><span>E</span><span>T</span></span>
        <span class="cells fleet-grid">
          <button type="button" class="k hue-fleet" title="Power units on the MCS-150 filing, including tractors, straight trucks, and buses." @click="emit('sort', 'fleet')"><span>Fleet<span v-if="sortColumn === 'fleet'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span><StatGlyph kind="truck" /></button>
          <span class="k hue-fleet insp" title="Vehicle inspections, levels 1, 2, 5, and 6. Under the count: vehicle violations, then vehicle out-of-service."><span class="k-top"><span>Insp</span><StatGlyph kind="insp" /></span><small class="sub"><StatGlyph kind="viol" />OOS</small></span>
          <span class="k seen" title="Distinct VINs seen on inspections, divided by filed power units. Not an out-of-service rate."><span class="k-top"><span>VINs</span><StatGlyph kind="vin" /></span><small>seen</small></span>
          <span class="k faint" title="Distinct trailer VINs seen on roadside rows. A count, not a filed number."><span>Trailers</span><StatGlyph kind="trailer" /></span>
          <button type="button" class="k hue-driver" title="CDL drivers on the MCS-150 filing." @click="emit('sort', 'cdl')"><span>CDL<span v-if="sortColumn === 'cdl'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span><StatGlyph kind="cdl" /></button>
          <button type="button" class="k" title="Vehicle row. This file's pooled vehicle out-of-service share minus this company's share. The sort is AVG." aria-label="Sort by AVG, vehicle row" @click="emit('sort', 'filepoints')"><span>vs file<span v-if="sortColumn === 'filepoints'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
          <button type="button" class="k hue-crash" title="Reported crash involvements in the 24-month file." @click="emit('sort', 'crash')"><span>Crash<span v-if="sortColumn === 'crash'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span><StatGlyph kind="crash" /></button>
          <span class="k" title="Violation counts in the 24-month inspection file. One inspection can carry several."><span>Viol</span><StatGlyph kind="viol" /></span>
          <button type="button" class="k" title="AVG is the average of the vehicle row and the driver row. It exists only when both rows have an inspection." aria-label="Sort by AVG" @click="emit('sort', 'filepoints')"><span>AVG<span v-if="sortColumn === 'filepoints'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
        </span>
      </span>
    </span>
  </span>
</template>

<style scoped>
.omc-counts {
  height: 100%;
}
.score-key {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  height: 100%;
}
.fleet-block { flex: 1 1 auto; }
.band-row,
.fleet-block {
  display: grid;
  grid-template-columns: 15px minmax(0, 1fr);
  gap: 3px;
  align-items: stretch;
}
.cells {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px 5px;
  min-width: 0;
  height: 100%;
}
.fleet-grid { grid-template-rows: repeat(3, minmax(24px, 1fr)); align-content: space-between; }
.vlabel {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: 1px 0;
  font-weight: 850;
  line-height: 0.9;
  text-transform: uppercase;
  user-select: none;
  border-radius: 3px 0 0 3px;
}
.vlabel span { display: block; font-size: 8.5px; line-height: 0.95; }
.vlabel.drv { background: #d7e6f6; color: var(--omc-num-drivers); }
.vlabel.fleet { background: #e4ebf0; color: #3d5564; }
.k {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  min-width: 0;
  min-height: 22px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 10.5px;
  font-weight: 650;
  line-height: 15px;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: none;
  overflow: hidden;
}
.k > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: clip;
}
span.k { cursor: default; }
.k :deep(.stat-glyph) { width: 13px; height: 13px; flex: none; }
.k :deep(.stat-glyph-driver),
.k :deep(.stat-glyph-trailer),
.k :deep(.stat-glyph-crash),
.k :deep(.stat-glyph-insp) { width: 15px; height: 15px; }
.k :deep(.stat-glyph-trailer) { width: 16px; height: 16px; }
.k :deep(.stat-glyph-vin) { width: 16px; height: 12px; }
.k.seen {
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 0;
  min-height: 30px;
  line-height: 1;
}
.k.seen small {
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  font-style: italic;
  font-size: 8px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #5d7380;
}
.k.insp {
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 0;
  min-height: 30px;
  line-height: 1;
}
.k-top { display: flex; align-items: center; justify-content: flex-end; gap: 3px; max-width: 100%; }
.k.insp small {
  font-size: 7.5px;
  font-weight: 750;
  letter-spacing: 0.02em;
  color: #9f1239;
}
.k.insp small.sub {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}
.k.insp small.sub :deep(.stat-glyph) { width: 8px; height: 8px; color: var(--omc-slate-500); }
@container (max-width: 200px) {
  .k { font-size: 8.5px; gap: 1px; }
  .k :deep(.stat-glyph) { width: 12px; height: 12px; }
  .k :deep(.stat-glyph-driver),
  .k :deep(.stat-glyph-trailer),
  .k :deep(.stat-glyph-crash),
  .k :deep(.stat-glyph-insp) { width: 13.5px; height: 13.5px; }
  .k :deep(.stat-glyph-vin) { width: 15px; height: 11px; }
}
@container (max-width: 176px) {
  .k :deep(.stat-glyph) { display: none; }
}
.hue-driver { color: var(--omc-num-drivers); }
.hue-crash { color: var(--omc-num-crash); }
.hue-fleet { color: var(--omc-num); }
.faint { color: #3d5c73; }
</style>
