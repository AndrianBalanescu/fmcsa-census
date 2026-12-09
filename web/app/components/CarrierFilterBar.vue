<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { ChevronDown, X } from 'lucide-vue-next'
import CarrierFilterComposer from '~/components/CarrierFilterComposer.vue'
import {
  FILTER_CATALOG, OP_CHOICES, RATING_CHOICES, SORT_OPTIONS, STATE_CODES, STATUS_CHOICES,
  catalogItem, draftFromPredicate, emptyDraft, predicateCacheKey, predicateFromDraft, predicateLabel, sortToken, upsertPredicate,
  type CarrierPredicate, type CatalogItem, type DeskSort, type FilterDraft
} from '~/composables/useCarrierFilters'

const props = defineProps<{
  predicates: CarrierPredicate[]
  sort: DeskSort | null
  menuOpen: boolean
}>()

const emit = defineEmits<{
  'update:predicates': [list: CarrierPredicate[]]
  'update:sort': [sort: DeskSort | null]
  'open-menu': []
  reset: []
}>()

type Slot = 'deskCount' | 'deskText' | 'moreCount' | 'moreFlag' | 'moreAuth' | 'moreText' | 'date' | 'age'
type MultiKey = 'states' | 'op' | 'rating' | 'status'

const deskCountIds = new Set(['power_units', 'drivers', 'total_cdl', 'insp_total', 'crash_total'])
const deskTextIds = new Set(['city', 'zip'])
const deskFlagIds = new Set(['hazmat_indicator'])
const deskAuthIds = new Set(['common_authority_status'])
const DESK_IDS = new Set([
  'states', 'city', 'zip',
  'power_units', 'drivers', 'total_cdl', 'insp_total', 'crash_total',
  'op', 'any-authority', 'common_authority_status',
  'hazmat_indicator', 'safety_rating', 'status', 'oos'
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

const slotItems: Record<Slot, CatalogItem[]> = {
  deskCount: deskCounts,
  deskText: deskTexts,
  moreCount: moreCounts,
  moreFlag: moreFlags,
  moreAuth: moreAuth,
  moreText: moreTexts,
  date: dateItems,
  age: ageItems
}

const drafts = reactive<Record<string, FilterDraft>>({})
const notes = reactive<Record<Slot, string>>({
  deskCount: '', deskText: '', moreCount: '', moreFlag: '', moreAuth: '', moreText: '', date: '', age: ''
})
const active = reactive<Record<Slot, string>>({
  deskCount: deskCounts[0]?.id ?? 'power_units',
  deskText: deskTexts[0]?.id ?? 'city',
  moreCount: moreCounts[0]?.id ?? 'truck_units',
  moreFlag: moreFlags[0]?.id ?? 'property_chk',
  moreAuth: moreAuth[0]?.id ?? 'contract_authority_status',
  moreText: moreTexts[0]?.id ?? 'country',
  date: dateItems[0]?.id ?? 'add_date',
  age: ageItems[0]?.id ?? 'last_insp_date'
})

let ownKey = ''
const openMenu = ref<MultiKey | null>(null)
const stateQuery = ref('')
const moreOpen = ref(false)
const moreDialog = ref<HTMLDialogElement | null>(null)

const stateMatches = computed(() => {
  const q = stateQuery.value.trim().toUpperCase()
  return STATE_CODES.filter(code => !q || code.includes(q))
})

const setIds = computed(() => props.predicates.map(predicate => predicate.id))
const moreLive = computed(() => props.predicates.filter(predicate => !DESK_IDS.has(predicate.id)).length)

const multiSummary = computed(() => ({
  states: summaryList(drafts.states?.states ?? [], 'Any'),
  op: summaryList((drafts.op?.op ?? []).map(value => value === 'blank' ? '—' : value), 'Any'),
  rating: summaryList((drafts.safety_rating?.rating ?? []).map(value => value === 'unrated' ? 'Unrated' : value), 'Any'),
  status: summaryList(drafts.status?.status ?? [], 'Any')
}))

function summaryList(values: string[], empty: string) {
  if (!values.length) return empty
  if (values.length <= 3) return values.join(', ')
  return `${values.slice(0, 2).join(', ')} +${values.length - 2}`
}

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
  if (!open) {
    moreOpen.value = false
    openMenu.value = null
  }
})

watch(moreOpen, async (open) => {
  await nextTick()
  const dialog = moreDialog.value
  if (!dialog) return
  if (open && !dialog.open) dialog.showModal()
  if (!open && dialog.open) dialog.close()
})

function onDocPointer(event: Event) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest('.fx-multi')) return
  openMenu.value = null
}

watch(openMenu, (open) => {
  if (typeof window === 'undefined') return
  if (open) window.addEventListener('pointerdown', onDocPointer, true)
  else window.removeEventListener('pointerdown', onDocPointer, true)
})

onUnmounted(() => {
  if (typeof window !== 'undefined') window.removeEventListener('pointerdown', onDocPointer, true)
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
    case 'authority': return draft.letter === ''
    case 'flag': return draft.flag === ''
    case 'rating': return draft.rating.length === 0
    case 'status': return draft.status.length === 0
    case 'oos': return draft.oos === ''
    case 'date': return !draft.day.trim()
    case 'age': return false
    default: return false
  }
}

function writeList(list: CarrierPredicate[]) {
  const key = predicateCacheKey(list)
  if (key === predicateCacheKey(props.predicates)) return
  ownKey = key
  emit('update:predicates', list)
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
  if (item.editor === 'flag' || item.editor === 'authority') return 'Choose a value, then Add.'
  return 'Enter a value, then Add.'
}

function focusInput(slot: Slot) {
  nextTick(() => {
    const el = document.getElementById(`fx-${slot}`)
    if (el instanceof HTMLElement) el.focus()
  })
}

function commitIfReady(slot: Slot) {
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

function addSlot(slot: Slot) {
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
  notes[slot] = ''
  writeList(props.predicates.filter(predicate => predicate.id !== item.id))
}

function patchSlot(slot: Slot, patch: Partial<FilterDraft>) {
  const draft = drafts[active[slot]]
  if (!draft) return
  Object.assign(draft, patch)
  notes[slot] = ''
}

function slotFor(id: string): Slot | null {
  for (const slot of Object.keys(slotItems) as Slot[]) {
    if (slotItems[slot].some(item => item.id === id)) return slot
  }
  return null
}

function focusPredicate(predicate: CarrierPredicate) {
  emit('open-menu')
  const slot = slotFor(predicate.id)
  if (!slot) return
  if (slot !== 'deskCount' && slot !== 'deskText') moreOpen.value = true
  pickSlot(slot, predicate.id)
}

function toggleMenu(key: MultiKey) {
  openMenu.value = openMenu.value === key ? null : key
  if (openMenu.value === 'states') stateQuery.value = ''
}

function toggleState(code: string) {
  const draft = drafts.states
  const item = catalogItem('states')
  if (!draft || !item) return
  draft.states = draft.states.includes(code)
    ? draft.states.filter(value => value !== code)
    : [...draft.states, code]
  commitItem(item)
}

function addTypedState() {
  const code = stateMatches.value[0]
  if (!code || drafts.states?.states.includes(code)) {
    stateQuery.value = ''
    return
  }
  toggleState(code)
  stateQuery.value = ''
}

function toggleOp(value: 'A' | 'B' | 'C' | 'blank') {
  const draft = drafts.op
  const item = catalogItem('op')
  if (!draft || !item) return
  draft.op = draft.op.includes(value) ? draft.op.filter(entry => entry !== value) : [...draft.op, value]
  commitItem(item)
}

function toggleRating(value: 'S' | 'C' | 'U' | 'unrated') {
  const draft = drafts.safety_rating
  const item = catalogItem('safety_rating')
  if (!draft || !item) return
  draft.rating = draft.rating.includes(value) ? draft.rating.filter(entry => entry !== value) : [...draft.rating, value]
  commitItem(item)
}

function toggleStatus(value: 'A' | 'P') {
  const draft = drafts.status
  const item = catalogItem('status')
  if (!draft || !item) return
  draft.status = draft.status.includes(value) ? draft.status.filter(entry => entry !== value) : [...draft.status, value]
  commitItem(item)
}

function onSort(event: Event) {
  const token = event.target instanceof HTMLSelectElement ? event.target.value : ''
  emit('update:sort', SORT_OPTIONS.find(option => option.token === token)?.sort ?? null)
}

function onFlagSelect(id: 'hazmat_indicator', event: Event) {
  const item = catalogItem(id)
  const draft = drafts[id]
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (!item || !draft) return
  draft.flag = value === 'Y' || value === 'N' || value === 'blank' ? value : ''
  commitItem(item)
}

function onOos(event: Event) {
  const item = catalogItem('oos')
  const draft = drafts.oos
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (!item || !draft) return
  draft.oos = value === 'present' || value === 'absent' ? value : ''
  commitItem(item)
}

function onCommon(event: Event) {
  const item = catalogItem('common_authority_status')
  const draft = drafts.common_authority_status
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  if (!item || !draft) return
  draft.letter = value === 'A' || value === 'I' || value === 'blank' ? value : ''
  commitItem(item)
}

function onAny(event: Event) {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : ''
  const on = props.predicates.some(predicate => predicate.id === 'any-authority')
  if (value === 'any' && !on) writeList(upsertPredicate(props.predicates, { id: 'any-authority', kind: 'anyAuthority' }))
  if (value !== 'any' && on) writeList(props.predicates.filter(predicate => predicate.id !== 'any-authority'))
}

function closeMore() {
  moreOpen.value = false
}

function onMoreClick(event: MouseEvent) {
  if (event.target === moreDialog.value) closeMore()
}
</script>

<template>
  <div v-if="menuOpen || predicates.length || sort" id="carrier-filters" class="filter-bar">
    <div v-if="predicates.length || (sort && !menuOpen)" class="filter-chips">
      <span v-for="predicate in predicates" :key="predicate.id" class="filter-chip">
        <button type="button" class="filter-chip-label" @click="focusPredicate(predicate)">{{ predicateLabel(predicate) }}</button>
        <button type="button" class="filter-chip-x" :aria-label="`Remove ${predicateLabel(predicate)}`" @click="writeList(predicates.filter(item => item.id !== predicate.id))"><X class="w-3 h-3" /></button>
      </span>
      <label v-if="!menuOpen" class="filter-sort">
        Sort
        <select :value="sortToken(sort)" aria-label="Sort results" @change="onSort">
          <option v-for="option in SORT_OPTIONS" :key="option.token || 'relevance'" :value="option.token">{{ option.label }}</option>
        </select>
      </label>
    </div>

    <div v-if="menuOpen" class="filter-desk" @keydown.enter.prevent>
      <div class="fx-row">
        <label class="fx" :class="{ on: !!sort }">
          <span>Sort</span>
          <select :value="sortToken(sort)" aria-label="Sort results" @change="onSort">
            <option v-for="option in SORT_OPTIONS" :key="option.token || 'relevance'" :value="option.token">{{ option.label }}</option>
          </select>
        </label>

        <div class="fx fx-multi" :class="{ on: !!drafts.states?.states.length }">
          <span>State</span>
          <button type="button" class="fx-btn" :aria-expanded="openMenu === 'states'" aria-haspopup="listbox" :aria-label="`State, ${multiSummary.states}`" @click.stop="toggleMenu('states')">
            <em>{{ multiSummary.states }}</em>
            <ChevronDown class="w-3.5 h-3.5" />
          </button>
          <div v-if="openMenu === 'states'" class="fx-pop fx-pop-states" role="listbox" aria-label="States" aria-multiselectable="true">
            <input v-model="stateQuery" type="text" aria-label="Find a state" placeholder="IL" maxlength="2" @keydown.enter.prevent="addTypedState" />
            <div class="fx-states">
              <button
                v-for="code in stateMatches"
                :key="code"
                type="button"
                role="option"
                :class="{ on: drafts.states?.states.includes(code) }"
                :aria-selected="drafts.states?.states.includes(code)"
                @click="toggleState(code)"
              >{{ code }}</button>
            </div>
          </div>
        </div>

        <div class="fx fx-multi" :class="{ on: !!drafts.op?.op.length }">
          <span>Operation</span>
          <button type="button" class="fx-btn" :aria-expanded="openMenu === 'op'" aria-haspopup="listbox" :aria-label="`Operation, ${multiSummary.op}`" @click.stop="toggleMenu('op')">
            <em>{{ multiSummary.op }}</em>
            <ChevronDown class="w-3.5 h-3.5" />
          </button>
          <div v-if="openMenu === 'op'" class="fx-pop" role="listbox" aria-label="Operation" aria-multiselectable="true">
            <button v-for="choice in OP_CHOICES" :key="choice.value" type="button" role="option" :class="{ on: drafts.op?.op.includes(choice.value) }" :aria-selected="drafts.op?.op.includes(choice.value)" @click="toggleOp(choice.value)">{{ choice.label }}</button>
          </div>
        </div>

        <div class="fx fx-multi" :class="{ on: !!drafts.safety_rating?.rating.length }">
          <span>Rating</span>
          <button type="button" class="fx-btn" :aria-expanded="openMenu === 'rating'" aria-haspopup="listbox" :aria-label="`Rating, ${multiSummary.rating}`" @click.stop="toggleMenu('rating')">
            <em>{{ multiSummary.rating }}</em>
            <ChevronDown class="w-3.5 h-3.5" />
          </button>
          <div v-if="openMenu === 'rating'" class="fx-pop" role="listbox" aria-label="Safety rating" aria-multiselectable="true">
            <button v-for="choice in RATING_CHOICES" :key="choice.value" type="button" role="option" :class="{ on: drafts.safety_rating?.rating.includes(choice.value) }" :aria-selected="drafts.safety_rating?.rating.includes(choice.value)" @click="toggleRating(choice.value)">{{ choice.label }}</button>
          </div>
        </div>

        <div class="fx fx-multi" :class="{ on: !!drafts.status?.status.length }">
          <span>Registration</span>
          <button type="button" class="fx-btn" :aria-expanded="openMenu === 'status'" aria-haspopup="listbox" :aria-label="`Registration, ${multiSummary.status}`" @click.stop="toggleMenu('status')">
            <em>{{ multiSummary.status }}</em>
            <ChevronDown class="w-3.5 h-3.5" />
          </button>
          <div v-if="openMenu === 'status'" class="fx-pop" role="listbox" aria-label="Registration" aria-multiselectable="true">
            <button v-for="choice in STATUS_CHOICES" :key="choice.value" type="button" role="option" :class="{ on: drafts.status?.status.includes(choice.value) }" :aria-selected="drafts.status?.status.includes(choice.value)" @click="toggleStatus(choice.value)">{{ choice.label }}</button>
          </div>
        </div>

        <label class="fx" :class="{ on: !!drafts.hazmat_indicator?.flag }">
          <span>Hazmat</span>
          <select :value="drafts.hazmat_indicator?.flag ?? ''" aria-label="Hazmat" @change="onFlagSelect('hazmat_indicator', $event)">
            <option value="">Any</option>
            <option value="Y">Yes</option>
            <option value="N">No</option>
            <option value="blank">Not on filing</option>
          </select>
        </label>

        <label class="fx" :class="{ on: !!drafts.oos?.oos }">
          <span>OOS order</span>
          <select :value="drafts.oos?.oos ?? ''" aria-label="OOS order date" @change="onOos">
            <option value="">Any</option>
            <option value="present">Date on file</option>
            <option value="absent">Blank</option>
          </select>
        </label>

        <label class="fx" :class="{ on: !!pred('any-authority') }">
          <span>Authority</span>
          <select :value="pred('any-authority') ? 'any' : ''" aria-label="Any active authority" @change="onAny">
            <option value="">Any filing</option>
            <option value="any">Active on file</option>
          </select>
        </label>

        <label class="fx" :class="{ on: !!drafts.common_authority_status?.letter }">
          <span>Common</span>
          <select :value="drafts.common_authority_status?.letter ?? ''" aria-label="Common authority" @change="onCommon">
            <option value="">Any</option>
            <option value="A">Active</option>
            <option value="I">Inactive</option>
            <option value="blank">No filing</option>
          </select>
        </label>

        <button type="button" class="fx-more" :class="{ on: moreLive > 0 }" @click="moreOpen = true">
          More
          <span v-if="moreLive">{{ moreLive }}</span>
        </button>
        <button v-if="predicates.length" type="button" class="filter-reset" @click="emit('reset')">Reset</button>
      </div>

      <CarrierFilterComposer
        kicker="Counts"
        :items="deskCounts"
        kind="range"
        :active-id="active.deskCount"
        :draft="draftOf(active.deskCount)"
        :set-ids="setIds"
        :note="notes.deskCount"
        input-id="fx-deskCount"
        @pick="pickSlot('deskCount', $event)"
        @patch="patchSlot('deskCount', $event)"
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
          <p>Pick a label, set the value, add the chip, then the next label.</p>
        </div>
        <button type="button" class="filter-more-close" @click="closeMore">Close</button>
      </header>
      <div class="filter-more-body">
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
      </div>
    </dialog>
  </div>
</template>
