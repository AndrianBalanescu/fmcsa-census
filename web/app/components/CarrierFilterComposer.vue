<script setup lang="ts">
import { computed } from 'vue'
import DeskSelect, { type DeskSelectOption } from '~/components/DeskSelect.vue'
import {
  AGE_CHOICES, FLAG_CHOICES, LETTER_CHOICES,
  type CatalogItem, type FilterDraft
} from '~/composables/useCarrierFilters'

const props = defineProps<{
  kicker: string
  items: CatalogItem[]
  kind: 'range' | 'text' | 'flag' | 'authority' | 'date' | 'age' | 'vehicle' | 'vehicleRange'
  activeId: string
  draft: FilterDraft
  setIds: string[]
  note: string
  inputId: string
  ageDraft?: FilterDraft
  ageLabel?: string
  vehicleOptions?: DeskSelectOption[]
  vehicleLoading?: boolean
}>()

const emit = defineEmits<{
  pick: [id: string]
  patch: [patch: Partial<FilterDraft>]
  patchAge: [patch: Partial<FilterDraft>]
  add: []
  clear: []
}>()

const activeItem = computed(() => props.items.find(item => item.id === props.activeId) ?? props.items[0])
const activeSet = computed(() => props.setIds.includes(props.activeId))

function textOf(event: Event): string {
  const target = event.target
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement ? target.value : ''
}

function onText(event: Event) {
  emit('patch', { text: textOf(event) })
}

function onBound(side: 'min' | 'max' | 'yearMin' | 'yearMax', event: Event) {
  emit('patch', { [side]: textOf(event) })
}

function asText(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? '' : value
}

function onFlag(value: string | string[]) {
  const next = asText(value)
  if (next === 'Y' || next === 'N' || next === 'blank' || next === '') emit('patch', { flag: next })
}

function onLetter(value: string | string[]) {
  const next = asText(value)
  if (next === 'A' || next === 'I' || next === 'blank' || next === '') emit('patch', { letter: next })
}

function onDateOp(value: string | string[]) {
  const next = asText(value)
  if (next === 'before' || next === 'after') emit('patch', { dateOp: next })
}

function onDay(event: Event) {
  emit('patch', { day: textOf(event) })
}

function onAgeOp(value: string | string[]) {
  const next = asText(value)
  if (next === 'within' || next === 'older' || next === 'none') emit('patch', { ageOp: next })
}

function onDays(event: Event) {
  emit('patch', { days: textOf(event) })
}

function onAgeDays(event: Event) {
  emit('patchAge', { ageOp: 'within', days: textOf(event) })
}

function onVehicleValues(values: string | string[]) {
  emit('patch', { vehicleValues: Array.isArray(values) ? values : [] })
}
</script>

<template>
  <section v-if="activeItem" class="composer">
    <p class="composer-kicker">{{ kicker }}</p>
    <div class="composer-labels" role="listbox" :aria-label="kicker">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="composer-label"
        role="option"
        :class="{ on: item.id === activeId, set: setIds.includes(item.id) }"
        :aria-selected="item.id === activeId"
        :title="item.hint"
        @click="emit('pick', item.id)"
      >{{ item.label }}</button>
    </div>
    <div class="composer-row">
      <template v-if="kind === 'range'">
        <label class="fx fx-field">
          <span>{{ activeItem.label }} min</span>
          <input :id="inputId" :value="draft.min" type="text" inputmode="numeric" autocomplete="off" :aria-label="`${activeItem.label} minimum`" @input="onBound('min', $event)" @keydown.enter.prevent.stop="emit('add')" />
        </label>
        <label class="fx fx-field">
          <span>max</span>
          <input :value="draft.max" type="text" inputmode="numeric" autocomplete="off" placeholder="any" :aria-label="`${activeItem.label} maximum`" @input="onBound('max', $event)" @keydown.enter.prevent.stop="emit('add')" />
        </label>
        <template v-if="activeItem.id === 'mcs150_mileage'">
          <label class="fx fx-field">
            <span>Year from</span>
            <input :value="draft.yearMin" type="text" inputmode="numeric" autocomplete="off" placeholder="any" maxlength="4" aria-label="Reported miles year from" @input="onBound('yearMin', $event)" @keydown.enter.prevent.stop="emit('add')" />
          </label>
          <label class="fx fx-field">
            <span>Year to</span>
            <input :value="draft.yearMax" type="text" inputmode="numeric" autocomplete="off" placeholder="any" maxlength="4" aria-label="Reported miles year to" @input="onBound('yearMax', $event)" @keydown.enter.prevent.stop="emit('add')" />
          </label>
        </template>
        <label v-if="ageDraft && ageLabel" class="fx fx-field">
          <span>{{ ageLabel }} within</span>
          <input :value="ageDraft.days" type="text" inputmode="numeric" autocomplete="off" placeholder="90" :aria-label="`${ageLabel} within days`" @input="onAgeDays" @keydown.enter.prevent.stop="emit('add')" />
        </label>
        <span v-if="ageDraft && ageLabel" class="composer-days">days</span>
      </template>

      <label v-else-if="kind === 'text'" class="fx fx-field fx-grow">
        <span>{{ activeItem.label }}</span>
        <input :id="inputId" :value="draft.text" type="text" autocomplete="off" :maxlength="activeItem.id === 'country' ? 2 : 80" :placeholder="activeItem.id === 'city' ? 'City' : activeItem.id === 'zip' ? 'ZIP' : activeItem.id === 'country' ? 'US' : 'contains'" :aria-label="activeItem.label" @input="onText" @keydown.enter.prevent.stop="emit('add')" />
      </label>

      <DeskSelect
        v-else-if="kind === 'flag'"
        :input-id="inputId"
        :label="activeItem.label"
        :model-value="draft.flag"
        :options="[{ value: '', label: 'Choose' }, ...FLAG_CHOICES]"
        :aria-label="activeItem.label"
        @update:model-value="onFlag"
      />

      <DeskSelect
        v-else-if="kind === 'authority'"
        :input-id="inputId"
        :label="activeItem.label"
        :model-value="draft.letter"
        :options="[{ value: '', label: 'Choose' }, ...LETTER_CHOICES]"
        :aria-label="activeItem.label"
        @update:model-value="onLetter"
      />

      <template v-else-if="kind === 'date'">
        <DeskSelect
          :input-id="inputId"
          :label="activeItem.label"
          :model-value="draft.dateOp"
          :options="[{ value: 'before', label: 'on or before' }, { value: 'after', label: 'on or after' }]"
          :aria-label="`${activeItem.label} bound`"
          @update:model-value="onDateOp"
        />
        <label class="fx fx-field">
          <span>Day</span>
          <input :value="draft.day" type="date" :aria-label="activeItem.label" @input="onDay" @keydown.enter.prevent.stop="emit('add')" />
        </label>
      </template>

      <template v-else-if="kind === 'age'">
        <DeskSelect
          :input-id="inputId"
          :label="activeItem.label"
          :model-value="draft.ageOp"
          :options="AGE_CHOICES"
          :aria-label="activeItem.label"
          @update:model-value="onAgeOp"
        />
        <label v-if="draft.ageOp !== 'none'" class="fx fx-field">
          <span>Days</span>
          <input :value="draft.days" type="text" inputmode="numeric" autocomplete="off" placeholder="90" :aria-label="`${activeItem.label} days`" @input="onDays" @keydown.enter.prevent.stop="emit('add')" />
        </label>
      </template>

      <template v-else-if="kind === 'vehicle'">
        <DeskSelect
          :input-id="inputId"
          multiple
          searchable
          :max-options="80"
          :label="activeItem.label"
          :model-value="draft.vehicleValues"
          :options="vehicleOptions ?? []"
          :placeholder="vehicleLoading ? 'Loading…' : 'Any'"
          :aria-label="activeItem.label"
          @update:model-value="onVehicleValues"
        />
      </template>

      <template v-else-if="kind === 'vehicleRange'">
        <label class="fx fx-field">
          <span>{{ activeItem.id === 'trailer_length' ? 'From (ft)' : 'Year from' }}</span>
          <input :id="inputId" :value="draft.min" type="text" inputmode="numeric" autocomplete="off" :maxlength="activeItem.id === 'trailer_length' ? 3 : 4" :aria-label="`${activeItem.label} minimum`" @input="onBound('min', $event)" @keydown.enter.prevent.stop="emit('add')" />
        </label>
        <label class="fx fx-field">
          <span>{{ activeItem.id === 'trailer_length' ? 'To (ft)' : 'Year to' }}</span>
          <input :value="draft.max" type="text" inputmode="numeric" autocomplete="off" placeholder="any" :maxlength="activeItem.id === 'trailer_length' ? 3 : 4" :aria-label="`${activeItem.label} maximum`" @input="onBound('max', $event)" @keydown.enter.prevent.stop="emit('add')" />
        </label>
      </template>

      <button type="button" class="composer-add" @click="emit('add')">Add</button>
      <button v-if="activeSet" type="button" class="composer-clear" @click="emit('clear')">Clear</button>
    </div>
    <p class="composer-hint">{{ activeItem.hint }}</p>
    <p v-if="note" class="composer-note" role="status">{{ note }}</p>
  </section>
</template>
