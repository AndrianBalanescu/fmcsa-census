<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import CarrierFilterComposer from '~/components/CarrierFilterComposer.vue'
import DeskSelect from '~/components/DeskSelect.vue'
import { getVehicleVocabulary } from '~/composables/useDuckDB'
import {
  CARSHIP_CHOICES, FILTER_CATALOG, FLAG_CHOICES, LETTER_CHOICES, OP_CHOICES, RATING_CHOICES, SORT_OPTIONS, STATE_CODES, STATUS_CHOICES,
  catalogItem, draftFromPredicate, emptyDraft, predicateCacheKey, predicateFromDraft, predicateLabel, sortToken, trailerBodyWord, upsertPredicate,
  type CarrierPredicate, type CarshipLetter, type CatalogItem, type DeskSort, type FilterDraft
} from '~/composables/useCarrierFilters'

const props = defineProps<{
  predicates: CarrierPredicate[]
  presetLabel?: string
  sort: DeskSort | null
  menuOpen: boolean
}>()

const emit = defineEmits<{
  'update:predicates': [list: CarrierPredicate[]]
  'update:sort': [sort: DeskSort | null]
  'open-menu': []
  'clear-preset': []
  reset: []
}>()

type Slot = 'deskCount' | 'deskText' | 'moreCount' | 'moreFlag' | 'moreAuth' | 'moreText' | 'date' | 'age' | 'vehicle' | 'vehicleRange'

const deskCountIds = new Set(['power_units', 'drivers', 'total_cdl', 'insp_total', 'crash_total'])
const deskTextIds = new Set(['city', 'zip'])
const deskFlagIds = new Set(['hazmat_indicator'])
const deskAuthIds = new Set(['common_authority_status'])
const DESK_IDS = new Set([
  'states', 'city', 'zip',
  'power_units', 'drivers', 'total_cdl', 'insp_total', 'crash_total',
  'op', 'carship',
  'hazmat_indicator', 'oos',
  'last_insp_date', 'last_crash_date',
  'vehicle_make'
])

function byEditor(editor: CatalogItem['editor'] | CatalogItem['editor'][], skip: Set<string>) {
  const editors = Array.isArray(editor) ? editor : [editor]
  return FILTER_CATALOG.filter(item => editors.includes(item.editor) && !skip.has(item.id))
}

const deskCounts = FILTER_CATALOG.filter(item => deskCountIds.has(item.id))
const deskTexts = FILTER_CATALOG.filter(item => deskTextIds.has(item.id))
const moreCounts = byEditor(['range', 'min'], deskCountIds)
const moreFlags = byEditor('flag', deskFlagIds)
const moreAuth = byEditor('authority', deskAuthIds)
const moreTexts = byEditor(['contains', 'prefix', 'exact'], deskTextIds)
const dateItems = byEditor('date', new Set())
const ageItems = byEditor('age', new Set())
const vehicleItems = byEditor('vehicle', new Set())
const vehicleRangeItems = byEditor('vehicleRange', new Set())
const vehicleMakeItem = vehicleItems.find(item => item.id === 'vehicle_make')

const slotItems: Record<Slot, CatalogItem[]> = {
  deskCount: deskCounts,
  deskText: deskTexts,
  moreCount: moreCounts,
  moreFlag: moreFlags,
  moreAuth: moreAuth,
  moreText: moreTexts,
  date: dateItems,
  age: ageItems,
  vehicle: vehicleItems,
  vehicleRange: vehicleRangeItems
}

const drafts = reactive<Record<string, FilterDraft>>({})
const notes = reactive<Record<Slot, string>>({
  deskCount: '', deskText: '', moreCount: '', moreFlag: '', moreAuth: '', moreText: '', date: '', age: '', vehicle: '', vehicleRange: ''
})
const active = reactive<Record<Slot, string>>({
  deskCount: deskCounts[0]?.id ?? 'power_units',
  deskText: deskTexts[0]?.id ?? 'city',
  moreCount: moreCounts[0]?.id ?? 'truck_units',
  moreFlag: moreFlags[0]?.id ?? 'property_chk',
  moreAuth: moreAuth[0]?.id ?? 'contract_authority_status',
  moreText: moreTexts[0]?.id ?? 'country',
  date: dateItems[0]?.id ?? 'add_date',
  age: ageItems[0]?.id ?? 'last_insp_date',
  vehicle: vehicleItems[0]?.id ?? 'vehicle_make',
  vehicleRange: vehicleRangeItems[0]?.id ?? 'vehicle_year'
})

let ownKey = ''
const moreOpen = ref(false)
const moreDialog = ref<HTMLDialogElement | null>(null)

const setIds = computed(() => props.predicates.map(predicate => predicate.id))
const deskCountSetIds = computed(() => {
  const ids = [...setIds.value]
  if (ids.includes('last_insp_date') && !ids.includes('insp_total')) ids.push('insp_total')
  if (ids.includes('last_crash_date') && !ids.includes('crash_total')) ids.push('crash_total')
  return ids
})
const deskAgeId = computed(() => {
  if (active.deskCount === 'insp_total') return 'last_insp_date'
  if (active.deskCount === 'crash_total') return 'last_crash_date'
  return ''
})
const deskAgeLabel = computed(() => deskAgeId.value === 'last_insp_date' ? 'Last inspection' : deskAgeId.value === 'last_crash_date' ? 'Last crash' : '')
const moreLive = computed(() => props.predicates.filter(predicate => !DESK_IDS.has(predicate.id)).length)

const sortOptions = SORT_OPTIONS.map(option => ({ value: option.token, label: option.label }))
const stateOptions = STATE_CODES.map(code => ({ value: code, label: code }))
const hazmatOptions = [{ value: '', label: 'Any' }, ...FLAG_CHOICES]
const oosOptions = [
  { value: '', label: 'Any' },
  { value: 'present', label: 'Date on file' },
  { value: 'absent', label: 'Blank' }
]
const authorityOptions = [
  { value: '', label: 'Any filing' },
  { value: 'any', label: 'Active on file' }
]
const commonOptions = [{ value: '', label: 'Any' }, ...LETTER_CHOICES]
const ratingOptions = RATING_CHOICES
const statusOptions = STATUS_CHOICES
const opOptions = OP_CHOICES
const typeOptions = CARSHIP_CHOICES

// The make list comes from carrier_vehicles.parquet, not an embedded list: 3,506 values.
const vehicleVocab = ref<{ makes: { value: string; label: string; count: number }[]; models: { value: string; label: string; count: number }[]; trailerBodies: { value: string; label: string; count: number }[] } | null>(null)
const vehicleLoading = ref(false)
const makeOptions = computed(() => (vehicleVocab.value?.makes ?? []).map(row => ({ value: row.value, label: row.label })))

const vehicleComposerOptions = computed(() => {
  const activeId = active.vehicle
  if (activeId === 'vehicle_model') {
    const make = drafts.vehicle_make?.vehicleValues ?? []
    const makes = new Set(make)
    return (vehicleVocab.value?.models ?? [])
      .filter(row => !makes.size || [...makes].some(prefix => row.value.startsWith(`${prefix} `)))
      .map(row => ({ value: row.value, label: row.label }))
  }
  if (activeId === 'trailer_body') {
    return (vehicleVocab.value?.trailerBodies ?? []).map(row => ({ value: row.value, label: trailerBodyWord(row.value) }))
  }
  return makeOptions.value
})

async function loadVehicleVocab() {
  if (vehicleVocab.value || vehicleLoading.value) return
  vehicleLoading.value = true
  try {
    vehicleVocab.value = await getVehicleVocabulary()
  } finally {
    vehicleLoading.value = false
  }
}

const carshipValues = computed(() => drafts.carship?.carship ?? [])
const hasCarrier = computed(() => carshipValues.value.includes('C'))
const hasBroker = computed(() => carshipValues.value.includes('B'))

const scope = computed<'any' | 'interstate' | 'intrastate'>(() => {
  const values = drafts.op?.op ?? []
  if (values.length === 1 && values[0] === 'A') return 'interstate'
  if (values.length && values.every(value => value === 'B' || value === 'C')) return 'intrastate'
  return 'any'
})

function syncDrafts() {
  for (const item of FILTER_CATALOG) {
    const found = props.predicates.find(predicate => predicate.id === item.id)
    const next = found ? draftFromPredicate(found) : emptyDraft()
    if (item.editor === 'age' && !found) next.days = ''
    drafts[item.id] = next
  }
}

watch(() => predicateCacheKey(props.predicates), (key) => {
  if (key === ownKey) return
  ownKey = key
  syncDrafts()
}, { immediate: true })

watch(() => props.menuOpen, (open) => {
  if (!open) moreOpen.value = false
})

watch(moreOpen, async (open) => {
  if (open) void loadVehicleVocab()
  await nextTick()
  const dialog = moreDialog.value
  if (!dialog) return
  if (open && !dialog.open) dialog.showModal()
  if (!open && dialog.open) dialog.close()
})

function pred(id: string): CarrierPredicate | undefined {
  return props.predicates.find(predicate => predicate.id === id)
}

function draftOf(id: string): FilterDraft {
  return drafts[id] ?? emptyDraft()
}

function cleared(item: CatalogItem): boolean {
  const draft = drafts[item.id]
  if (!draft) return false
  switch (item.editor) {
    case 'states': return draft.states.length === 0
    case 'contains':
    case 'prefix':
    case 'exact': return !draft.text.trim()
    case 'range':
    case 'min': return !draft.min.trim() && !draft.max.trim() && !draft.yearMin.trim() && !draft.yearMax.trim()
    case 'op': return draft.op.length === 0
    case 'carship': return draft.carship.length === 0
    case 'authority': return draft.letter === ''
    case 'flag': return draft.flag === ''
    case 'rating': return draft.rating.length === 0
    case 'status': return draft.status.length === 0
    case 'oos': return draft.oos === ''
    case 'date': return !draft.day.trim()
    case 'age': return false
    case 'vehicle': return draft.vehicleValues.length === 0
    case 'vehicleRange': return !draft.min.trim() && !draft.max.trim()
    default: return false
  }
}

function writeList(list: CarrierPredicate[]) {
  const key = predicateCacheKey(list)
  if (key === predicateCacheKey(props.predicates)) return
  ownKey = key
  emit('update:predicates', list)
}

/** Chip removal bypasses the editors, so the watch that rebuilds drafts is
 *  skipped on purpose (ownKey). Clear this item's draft here, or its select
 *  keeps showing the value the chip just dropped. */
function removePredicate(id: string) {
  const list = props.predicates.filter(item => item.id !== id)
  if (predicateCacheKey(list) === predicateCacheKey(props.predicates)) return
  const item = FILTER_CATALOG.find(entry => entry.id === id)
  if (item) drafts[item.id] = emptyDraft()
  writeList(list)
}

function commitItem(item: CatalogItem) {
  const draft = drafts[item.id]
  if (!draft) return
  const next = predicateFromDraft(item, draft)
  if (!next && !cleared(item)) return
  const list = next
    ? upsertPredicate(props.predicates, next)
    : props.predicates.filter(predicate => predicate.id !== item.id)
  writeList(list)
}

function noteFor(item: CatalogItem): string {
  if (item.id === 'mcs150_mileage') return 'Miles are a whole number, 0 or more. Year is four digits, 1900 through 2100. Each min stays at or below its max.'
  if (item.editor === 'range' || item.editor === 'min') return 'Use a whole number, 0 or more. Min stays at or below max.'
  if (item.editor === 'date') return 'Pick a day.'
  if (item.editor === 'age') return 'Enter the number of days, or choose None in 24 mo.'
  if (item.editor === 'vehicle') return 'Pick one or more values, then Add.'
  if (item.editor === 'vehicleRange') return 'Use a whole number. Min stays at or below max.'
  if (item.editor === 'flag' || item.editor === 'authority') return 'Choose a value, then Add.'
  return 'Enter a value, then Add.'
}

function focusInput(slot: Slot) {
  nextTick(() => {
    const el = document.getElementById(`fx-${slot}`)
    if (el instanceof HTMLElement) el.focus()
  })
}

function applyDeskCount(slot: Slot, quiet: boolean): boolean {
  const item = catalogItem(active[slot])
  const draft = item ? drafts[item.id] : undefined
  if (!item || !draft) return false
  const next = predicateFromDraft(item, draft)
  const ageId = companionAgeId(slot)
  const ageItem = ageId ? catalogItem(ageId) : undefined
  const ageDraft = ageId ? drafts[ageId] : undefined
  if (ageDraft) ageDraft.ageOp = 'within'
  const ageReady = !!ageDraft?.days.trim()
  const ageNext = ageItem && ageDraft && ageReady ? predicateFromDraft(ageItem, ageDraft) : null
  if (!next && !cleared(item)) {
    if (!quiet) notes[slot] = noteFor(item)
    return false
  }
  if (ageReady && !ageNext) {
    if (!quiet) notes[slot] = 'Enter the number of days, or leave Within blank.'
    return false
  }
  if (!next && !pred(item.id) && !ageReady && !(ageId && pred(ageId))) {
    if (!quiet) notes[slot] = ''
    return true
  }
  let list = props.predicates
  if (next) list = upsertPredicate(list, next)
  else if (cleared(item)) list = list.filter(predicate => predicate.id !== item.id)
  if (ageId) {
    if (ageNext) list = upsertPredicate(list, ageNext)
    else if (!ageReady) list = list.filter(predicate => predicate.id !== ageId)
  }
  notes[slot] = ''
  writeList(list)
  return true
}

function commitIfReady(slot: Slot) {
  if (slot === 'deskCount') {
    applyDeskCount(slot, true)
    return
  }
  const item = catalogItem(active[slot])
  const draft = item ? drafts[item.id] : undefined
  if (!item || !draft) return
  const next = predicateFromDraft(item, draft)
  if (!next && !cleared(item)) return
  if (!next && !pred(item.id)) return
  commitItem(item)
}

function pickSlot(slot: Slot, id: string) {
  if (active[slot] !== id) commitIfReady(slot)
  active[slot] = id
  notes[slot] = ''
  focusInput(slot)
}

function advance(slot: Slot) {
  const items = slotItems[slot]
  const index = items.findIndex(item => item.id === active[slot])
  const next = items[(index + 1) % items.length]
  if (!next || next.id === active[slot]) return
  active[slot] = next.id
  focusInput(slot)
}

function companionAgeId(slot: Slot): string {
  if (slot !== 'deskCount') return ''
  if (active.deskCount === 'insp_total') return 'last_insp_date'
  if (active.deskCount === 'crash_total') return 'last_crash_date'
  return ''
}

function addSlot(slot: Slot) {
  if (slot === 'deskCount') {
    if (!applyDeskCount(slot, false)) return
    advance(slot)
    return
  }
  const item = catalogItem(active[slot])
  const draft = item ? drafts[item.id] : undefined
  if (!item || !draft) return
  const next = predicateFromDraft(item, draft)
  if (!next && !cleared(item)) {
    notes[slot] = noteFor(item)
    return
  }
  if (!next && !pred(item.id)) {
    notes[slot] = ''
    return
  }
  notes[slot] = ''
  commitItem(item)
  advance(slot)
}

function clearSlot(slot: Slot) {
  const item = catalogItem(active[slot])
  if (!item) return
  const fresh = emptyDraft()
  if (item.editor === 'age') fresh.days = ''
  drafts[item.id] = fresh
  const ageId = companionAgeId(slot)
  if (ageId) {
    const ageFresh = emptyDraft()
    ageFresh.days = ''
    drafts[ageId] = ageFresh
  }
  notes[slot] = ''
  writeList(props.predicates.filter(predicate => predicate.id !== item.id && predicate.id !== ageId))
}

function patchSlot(slot: Slot, patch: Partial<FilterDraft>) {
  const draft = drafts[active[slot]]
  if (!draft) return
  Object.assign(draft, patch)
  notes[slot] = ''
}

function patchDeskAge(patch: Partial<FilterDraft>) {
  const ageId = deskAgeId.value
  const draft = ageId ? drafts[ageId] : undefined
  if (!draft) return
  Object.assign(draft, patch)
  notes.deskCount = ''
}

function slotFor(id: string): Slot | null {
  for (const slot of Object.keys(slotItems) as Slot[]) {
    if (slotItems[slot].some(item => item.id === id)) return slot
  }
  return null
}

function focusPredicate(predicate: CarrierPredicate) {
  emit('open-menu')
  if (!DESK_IDS.has(predicate.id)) moreOpen.value = true
  const slot = slotFor(predicate.id)
  if (!slot) return
  if (slot !== 'deskCount' && slot !== 'deskText' && predicate.id !== 'vehicle_make') moreOpen.value = true
  pickSlot(slot, predicate.id)
}

function onSort(token: string | string[]) {
  const value = Array.isArray(token) ? token[0] ?? '' : token
  emit('update:sort', SORT_OPTIONS.find(option => option.token === value)?.sort ?? null)
}

function onStates(values: string | string[]) {
  const draft = drafts.states
  const item = catalogItem('states')
  if (!draft || !item) return
  draft.states = Array.isArray(values) ? values : []
  commitItem(item)
}

function onMake(values: string | string[]) {
  const draft = drafts.vehicle_make
  const item = vehicleMakeItem
  if (!draft || !item) return
  draft.vehicleValues = Array.isArray(values) ? [...values] : []
  commitItem(item)
}

function onCarship(values: string | string[]) {
  const draft = drafts.carship
  const item = catalogItem('carship')
  if (!draft || !item) return
  const allowed: CarshipLetter[] = ['C', 'S', 'B', 'R', 'F', 'I', 'T', 'blank']
  draft.carship = (Array.isArray(values) ? values : []).filter((value): value is CarshipLetter => allowed.includes(value as CarshipLetter))
  commitItem(item)
}

function toggleCarship(letter: 'C' | 'B') {
  const current = [...carshipValues.value]
  const next = current.includes(letter) ? current.filter(value => value !== letter) : [...current, letter]
  onCarship(next)
}

function onOp(values: string | string[]) {
  const draft = drafts.op
  const item = catalogItem('op')
  if (!draft || !item) return
  draft.op = (Array.isArray(values) ? values : []).filter((value): value is 'A' | 'B' | 'C' | 'blank' =>
    value === 'A' || value === 'B' || value === 'C' || value === 'blank')
  commitItem(item)
}

function setScope(next: 'any' | 'interstate' | 'intrastate') {
  if (next === 'any') onOp([])
  else if (next === 'interstate') onOp(['A'])
  else onOp(['B', 'C'])
}

function onHazmat(value: string | string[]) {
  const item = catalogItem('hazmat_indicator')
  const draft = drafts.hazmat_indicator
  const next = Array.isArray(value) ? value[0] ?? '' : value
  if (!item || !draft) return
  draft.flag = next === 'Y' || next === 'N' || next === 'blank' ? next : ''
  commitItem(item)
}

function onOos(value: string | string[]) {
  const item = catalogItem('oos')
  const draft = drafts.oos
  const next = Array.isArray(value) ? value[0] ?? '' : value
  if (!item || !draft) return
  draft.oos = next === 'present' || next === 'absent' ? next : ''
  commitItem(item)
}

function onRating(values: string | string[]) {
  const draft = drafts.safety_rating
  const item = catalogItem('safety_rating')
  if (!draft || !item) return
  draft.rating = (Array.isArray(values) ? values : []).filter((value): value is 'S' | 'C' | 'U' | 'unrated' =>
    value === 'S' || value === 'C' || value === 'U' || value === 'unrated')
  commitItem(item)
}

function onStatus(values: string | string[]) {
  const draft = drafts.status
  const item = catalogItem('status')
  if (!draft || !item) return
  draft.status = (Array.isArray(values) ? values : []).filter((value): value is 'A' | 'P' => value === 'A' || value === 'P')
  commitItem(item)
}

function onCommon(value: string | string[]) {
  const item = catalogItem('common_authority_status')
  const draft = drafts.common_authority_status
  const next = Array.isArray(value) ? value[0] ?? '' : value
  if (!item || !draft) return
  draft.letter = next === 'A' || next === 'I' || next === 'blank' ? next : ''
  commitItem(item)
}

function onAny(value: string | string[]) {
  const next = Array.isArray(value) ? value[0] ?? '' : value
  const on = props.predicates.some(predicate => predicate.id === 'any-authority')
  if (next === 'any' && !on) writeList(upsertPredicate(props.predicates, { id: 'any-authority', kind: 'anyAuthority' }))
  if (next !== 'any' && on) writeList(props.predicates.filter(predicate => predicate.id !== 'any-authority'))
}

function closeMore() {
  moreOpen.value = false
}

function onMoreClick(event: MouseEvent) {
  if (event.target === moreDialog.value) closeMore()
}
</script>

<template>
  <div v-if="menuOpen || predicates.length || presetLabel || sort" id="carrier-filters" class="filter-bar">
    <div v-if="predicates.length || presetLabel || (sort && !menuOpen)" class="filter-chips">
      <span v-if="presetLabel" class="filter-chip">
        <span class="filter-chip-label">{{ presetLabel }}</span>
        <button type="button" class="filter-chip-x" :aria-label="`Remove ${presetLabel}`" @click="emit('clear-preset')"><X class="w-3 h-3" /></button>
      </span>
      <span v-for="predicate in predicates" :key="predicate.id" class="filter-chip">
        <button type="button" class="filter-chip-label" @click="focusPredicate(predicate)">{{ predicateLabel(predicate) }}</button>
        <button type="button" class="filter-chip-x" :aria-label="`Remove ${predicateLabel(predicate)}`" @click="removePredicate(predicate.id)"><X class="w-3 h-3" /></button>
      </span>
      <DeskSelect
        v-if="!menuOpen"
        dense
        label="Sort"
        :model-value="sortToken(sort)"
        :options="sortOptions"
        aria-label="Sort results"
        @update:model-value="onSort"
      />
    </div>

    <div v-if="menuOpen" class="filter-desk" @keydown.enter.prevent>
      <div class="fx-row">
        <DeskSelect
          dense
          label="Sort"
          :model-value="sortToken(sort)"
          :options="sortOptions"
          aria-label="Sort results"
          @update:model-value="onSort"
        />

        <DeskSelect
          dense
          multiple
          searchable
          layout="grid"
          label="State"
          :model-value="drafts.states?.states ?? []"
          :options="stateOptions"
          placeholder="Any"
          aria-label="State"
          @update:model-value="onStates"
        />

        <div class="fx-scope" role="group" aria-label="Interstate or intrastate">
          <button type="button" :class="{ on: scope === 'any' }" :aria-pressed="scope === 'any'" @click="setScope('any')">Any</button>
          <button type="button" :class="{ on: scope === 'interstate' }" :aria-pressed="scope === 'interstate'" title="Census operation letter A" @click="setScope('interstate')">Interstate</button>
          <button type="button" :class="{ on: scope === 'intrastate' }" :aria-pressed="scope === 'intrastate'" title="Census operation letter B or C" @click="setScope('intrastate')">Intrastate</button>
        </div>

        <button type="button" class="fx-check" :class="{ on: hasCarrier }" :aria-pressed="hasCarrier" title="Census carship letter C, including C;B" @click="toggleCarship('C')">Carrier</button>
        <button type="button" class="fx-check" :class="{ on: hasBroker }" :aria-pressed="hasBroker" title="Census carship letter B, including C;B" @click="toggleCarship('B')">Broker</button>

        <DeskSelect
          dense
          multiple
          label="Type"
          :model-value="carshipValues"
          :options="typeOptions"
          placeholder="Any"
          aria-label="Company type"
          @update:model-value="onCarship"
        />

        <DeskSelect
          dense
          label="Hazmat"
          :model-value="drafts.hazmat_indicator?.flag ?? ''"
          :options="hazmatOptions"
          aria-label="Hazmat"
          @update:model-value="onHazmat"
        />

        <DeskSelect
          dense
          label="OOS order"
          :model-value="drafts.oos?.oos ?? ''"
          :options="oosOptions"
          aria-label="OOS order date"
          @update:model-value="onOos"
        />

        <DeskSelect
          dense
          multiple
          searchable
          :max-options="60"
          label="Make"
          :model-value="drafts.vehicle_make?.vehicleValues ?? []"
          :options="makeOptions"
          :placeholder="vehicleLoading ? 'Loading…' : 'Any'"
          aria-label="Vehicle make"
          @update:model-value="onMake"
          @open="loadVehicleVocab"
        />

        <button type="button" class="fx-more" :class="{ on: moreLive > 0 }" @click="moreOpen = true">
          More
          <span v-if="moreLive">{{ moreLive }}</span>
        </button>
        <button v-if="predicates.length || presetLabel" type="button" class="filter-reset" @click="emit('reset')">Reset</button>
      </div>

      <CarrierFilterComposer
        kicker="Counts"
        :items="deskCounts"
        kind="range"
        :active-id="active.deskCount"
        :draft="draftOf(active.deskCount)"
        :set-ids="deskCountSetIds"
        :note="notes.deskCount"
        input-id="fx-deskCount"
        :age-draft="deskAgeId ? draftOf(deskAgeId) : undefined"
        :age-label="deskAgeLabel"
        @pick="pickSlot('deskCount', $event)"
        @patch="patchSlot('deskCount', $event)"
        @patch-age="patchDeskAge"
        @add="addSlot('deskCount')"
        @clear="clearSlot('deskCount')"
      />
      <CarrierFilterComposer
        kicker="Place"
        :items="deskTexts"
        kind="text"
        :active-id="active.deskText"
        :draft="draftOf(active.deskText)"
        :set-ids="setIds"
        :note="notes.deskText"
        input-id="fx-deskText"
        @pick="pickSlot('deskText', $event)"
        @patch="patchSlot('deskText', $event)"
        @add="addSlot('deskText')"
        @clear="clearSlot('deskText')"
      />
    </div>

    <dialog ref="moreDialog" class="filter-more" aria-labelledby="filter-more-title" @close="moreOpen = false" @click="onMoreClick">
      <header class="filter-more-head">
        <div>
          <h2 id="filter-more-title">More filters</h2>
          <p>Rating, registration, authority, and the rest of the filing.</p>
        </div>
        <button type="button" class="filter-more-close" @click="closeMore">Close</button>
      </header>
      <div class="filter-more-body">
        <div class="fx-row">
          <DeskSelect
            multiple
            label="Rating"
            :model-value="drafts.safety_rating?.rating ?? []"
            :options="ratingOptions"
            placeholder="Any"
            aria-label="Safety rating"
            @update:model-value="onRating"
          />
          <DeskSelect
            multiple
            label="Registration"
            :model-value="drafts.status?.status ?? []"
            :options="statusOptions"
            placeholder="Any"
            aria-label="Registration"
            @update:model-value="onStatus"
          />
          <DeskSelect
            label="Authority"
            :model-value="pred('any-authority') ? 'any' : ''"
            :options="authorityOptions"
            aria-label="Any active authority"
            @update:model-value="onAny"
          />
          <DeskSelect
            label="Common"
            :model-value="drafts.common_authority_status?.letter ?? ''"
            :options="commonOptions"
            aria-label="Common authority"
            @update:model-value="onCommon"
          />
          <DeskSelect
            multiple
            label="Operation"
            :model-value="drafts.op?.op ?? []"
            :options="opOptions"
            placeholder="Any"
            aria-label="Operation letter"
            @update:model-value="onOp"
          />
        </div>
        <CarrierFilterComposer
          kicker="Other counts"
          :items="moreCounts"
          kind="range"
          :active-id="active.moreCount"
          :draft="draftOf(active.moreCount)"
          :set-ids="setIds"
          :note="notes.moreCount"
          input-id="fx-moreCount"
          @pick="pickSlot('moreCount', $event)"
          @patch="patchSlot('moreCount', $event)"
          @add="addSlot('moreCount')"
          @clear="clearSlot('moreCount')"
        />
        <CarrierFilterComposer
          kicker="Yes, no, or not on the filing"
          :items="moreFlags"
          kind="flag"
          :active-id="active.moreFlag"
          :draft="draftOf(active.moreFlag)"
          :set-ids="setIds"
          :note="notes.moreFlag"
          input-id="fx-moreFlag"
          @pick="pickSlot('moreFlag', $event)"
          @patch="patchSlot('moreFlag', $event)"
          @add="addSlot('moreFlag')"
          @clear="clearSlot('moreFlag')"
        />
        <CarrierFilterComposer
          kicker="Authority letter"
          :items="moreAuth"
          kind="authority"
          :active-id="active.moreAuth"
          :draft="draftOf(active.moreAuth)"
          :set-ids="setIds"
          :note="notes.moreAuth"
          input-id="fx-moreAuth"
          @pick="pickSlot('moreAuth', $event)"
          @patch="patchSlot('moreAuth', $event)"
          @add="addSlot('moreAuth')"
          @clear="clearSlot('moreAuth')"
        />
        <CarrierFilterComposer
          kicker="Place text"
          :items="moreTexts"
          kind="text"
          :active-id="active.moreText"
          :draft="draftOf(active.moreText)"
          :set-ids="setIds"
          :note="notes.moreText"
          input-id="fx-moreText"
          @pick="pickSlot('moreText', $event)"
          @patch="patchSlot('moreText', $event)"
          @add="addSlot('moreText')"
          @clear="clearSlot('moreText')"
        />
        <CarrierFilterComposer
          kicker="Filing dates"
          :items="dateItems"
          kind="date"
          :active-id="active.date"
          :draft="draftOf(active.date)"
          :set-ids="setIds"
          :note="notes.date"
          input-id="fx-date"
          @pick="pickSlot('date', $event)"
          @patch="patchSlot('date', $event)"
          @add="addSlot('date')"
          @clear="clearSlot('date')"
        />
        <CarrierFilterComposer
          kicker="24-month file"
          :items="ageItems"
          kind="age"
          :active-id="active.age"
          :draft="draftOf(active.age)"
          :set-ids="setIds"
          :note="notes.age"
          input-id="fx-age"
          @pick="pickSlot('age', $event)"
          @patch="patchSlot('age', $event)"
          @add="addSlot('age')"
          @clear="clearSlot('age')"
        />
        <CarrierFilterComposer
          kicker="Vehicles seen on the roadside row (VIN decoded)"
          :items="vehicleItems"
          kind="vehicle"
          :active-id="active.vehicle"
          :draft="draftOf(active.vehicle)"
          :set-ids="setIds"
          :note="notes.vehicle"
          :vehicle-options="vehicleComposerOptions"
          :vehicle-loading="vehicleLoading"
          input-id="fx-vehicle"
          @pick="pickSlot('vehicle', $event)"
          @patch="patchSlot('vehicle', $event)"
          @add="addSlot('vehicle')"
          @clear="clearSlot('vehicle')"
        />
        <CarrierFilterComposer
          kicker="Vehicle year and trailer length"
          :items="vehicleRangeItems"
          kind="vehicleRange"
          :active-id="active.vehicleRange"
          :draft="draftOf(active.vehicleRange)"
          :set-ids="setIds"
          :note="notes.vehicleRange"
          input-id="fx-vehicleRange"
          @pick="pickSlot('vehicleRange', $event)"
          @patch="patchSlot('vehicleRange', $event)"
          @add="addSlot('vehicleRange')"
          @clear="clearSlot('vehicleRange')"
        />
      </div>
    </dialog>
  </div>
</template>
