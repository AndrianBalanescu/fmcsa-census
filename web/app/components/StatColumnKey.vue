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
    <button type="button" class="omc-k omc-n-trucks" title="Power units on the MCS-150 filing, including tractors, straight trucks, and buses. The seen-VIN row sits so its inspection mark lines up with the inspection column. The count is left of that row's fleet mark. The percent of the filing is right of its inspection mark. Under the filing is a muted red. Over it is a muted green. It is not a safety rating. The trailer row under CDL is distinct trailer VINs seen on roadside rows. It is a count, not a filed number." @click="emit('sort', 'fleet')"><StatGlyph kind="truck" /><span class="omc-fig">Fleet<span v-if="sortColumn === 'fleet'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
    <button type="button" class="omc-k omc-n-vinsp" title="Sort by all 24-month inspections. This column is vehicle inspections, levels 1, 2, 5, and 6." @click="emit('sort', 'safety')"><StatGlyph kind="insp" /><span class="omc-fig">Insp<span v-if="sortColumn === 'safety'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
    <button type="button" class="omc-k omc-n-drivers" @click="emit('sort', 'drivers')"><StatGlyph kind="driver" /><span class="omc-fig">Drivers<span v-if="sortColumn === 'drivers'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
    <span class="omc-k omc-n-dinsp" title="Driver inspections, levels 1, 2, 3, and 6."><StatGlyph kind="insp" /><span class="omc-fig">Insp</span></span>
    <button type="button" class="omc-k omc-n-cdl" title="CDL drivers on the MCS-150 filing." @click="emit('sort', 'cdl')"><StatGlyph kind="cdl" /><span class="omc-fig">CDL<span v-if="sortColumn === 'cdl'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
    <button type="button" class="omc-k omc-n-crash" @click="emit('sort', 'crash')"><StatGlyph kind="crash" /><span class="omc-fig">Crash<span v-if="sortColumn === 'crash'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></span></button>
    <button type="button" class="omc-k omc-n-vmkt" title="Vehicle row. This file's pooled vehicle out-of-service share minus this company's share. The sort is AVG, the average of the vehicle row and the driver row, and it exists only when both rows have an inspection. It is not a safety rating." aria-label="Sort by AVG, vehicle row" @click="emit('sort', 'filepoints')"><StatGlyph kind="truck" /><span v-if="sortColumn === 'filepoints'" class="omc-fig">{{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
    <button type="button" class="omc-k omc-n-dmkt" title="Driver row. This file's pooled driver out-of-service share minus this company's share. The sort is AVG, the average of the driver row and the vehicle row, and it exists only when both rows have an inspection. It is not a safety rating." aria-label="Sort by AVG, driver row" @click="emit('sort', 'filepoints')"><StatGlyph kind="driver" /><span v-if="sortColumn === 'filepoints'" class="omc-fig">{{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
    <span class="omc-k omc-n-viol" title="Violation counts in the 24-month inspection file. One inspection can carry several."><StatGlyph kind="viol" /><span class="omc-fig">Viol</span></span>
  </span>
</template>
