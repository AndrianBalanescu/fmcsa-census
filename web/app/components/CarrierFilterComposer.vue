<script setup lang="ts">
import { computed } from 'vue'
import {
  AGE_CHOICES, FLAG_CHOICES, LETTER_CHOICES,
  type CatalogItem, type FilterDraft
} from '~/composables/useCarrierFilters'

const props = defineProps<{
  kicker: string
  items: CatalogItem[]
  kind: 'range' | 'text' | 'flag' | 'authority' | 'date' | 'age'
  activeId: string
  draft: FilterDraft
  setIds: string[]
  note: string
  inputId: string
}>()

const emit = defineEmits<{
  pick: [id: string]
  patch: [patch: Partial<FilterDraft>]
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

function onFlag(event: Event) {
  const value = textOf(event)
  if (value === 'Y' || value === 'N' || value === 'blank' || value === '') emit('patch', { flag: value })
}

function onLetter(event: Event) {
  const value = textOf(event)
  if (value === 'A' || value === 'I' || value === 'blank' || value === '') emit('patch', { letter: value })
}

function onDateOp(event: Event) {
  const value = textOf(event)
  if (value === 'before' || value === 'after') emit('patch', { dateOp: value })
}

function onDay(event: Event) {
  emit('patch', { day: textOf(event) })
}

function onAgeOp(event: Event) {
  const value = textOf(event)
  if (value === 'within' || value === 'older' || value === 'none') emit('patch', { ageOp: value })
}

function onDays(event: Event) {
  emit('patch', { days: textOf(event) })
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
      </template>

      <label v-else-if="kind === 'text'" class="fx fx-field fx-grow">
        <span>{{ activeItem.label }}</span>
        <input :id="inputId" :value="draft.text" type="text" autocomplete="off" :maxlength="activeItem.id === 'country' ? 2 : 80" :placeholder="activeItem.id === 'city' ? 'City' : activeItem.id === 'zip' ? 'ZIP' : activeItem.id === 'country' ? 'US' : 'contains'" :aria-label="activeItem.label" @input="onText" @keydown.enter.prevent.stop="emit('add')" />
      </label>

      <label v-else-if="kind === 'flag'" class="fx fx-field">
        <span>{{ activeItem.label }}</span>
        <select :id="inputId" :value="draft.flag" :aria-label="activeItem.label" @change="onFlag">
          <option value="">Choose</option>
          <option v-for="choice in FLAG_CHOICES" :key="choice.value" :value="choice.value">{{ choice.label }}</option>
        </select>
      </label>

      <label v-else-if="kind === 'authority'" class="fx fx-field">
        <span>{{ activeItem.label }}</span>
        <select :id="inputId" :value="draft.letter" :aria-label="activeItem.label" @change="onLetter">
          <option value="">Choose</option>
          <option v-for="choice in LETTER_CHOICES" :key="choice.value" :value="choice.value">{{ choice.label }}</option>
        </select>
      </label>

      <template v-else-if="kind === 'date'">
        <label class="fx fx-field">
          <span>{{ activeItem.label }}</span>
          <select :id="inputId" :value="draft.dateOp" :aria-label="`${activeItem.label} bound`" @change="onDateOp">
            <option value="before">on or before</option>
            <option value="after">on or after</option>
          </select>
        </label>
        <label class="fx fx-field">
          <span>Day</span>
          <input :value="draft.day" type="date" :aria-label="activeItem.label" @input="onDay" @keydown.enter.prevent.stop="emit('add')" />
        </label>
      </template>

      <template v-else-if="kind === 'age'">
        <label class="fx fx-field">
          <span>{{ activeItem.label }}</span>
          <select :id="inputId" :value="draft.ageOp" :aria-label="activeItem.label" @change="onAgeOp">
            <option v-for="choice in AGE_CHOICES" :key="choice.value" :value="choice.value">{{ choice.label }}</option>
          </select>
        </label>
        <label v-if="draft.ageOp !== 'none'" class="fx fx-field">
          <span>Days</span>
          <input :value="draft.days" type="text" inputmode="numeric" autocomplete="off" placeholder="90" :aria-label="`${activeItem.label} days`" @input="onDays" @keydown.enter.prevent.stop="emit('add')" />
        </label>
      </template>

      <button type="button" class="composer-add" @click="emit('add')">Add</button>
      <button v-if="activeSet" type="button" class="composer-clear" @click="emit('clear')">Clear</button>
    </div>
    <p class="composer-hint">{{ activeItem.hint }}</p>
    <p v-if="note" class="composer-note" role="status">{{ note }}</p>
  </section>
</template>
