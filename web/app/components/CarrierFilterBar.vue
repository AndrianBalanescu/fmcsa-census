<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import {
  AGE_CHOICES, FILTER_CATALOG, FLAG_CHOICES, LETTER_CHOICES, OP_CHOICES, RATING_CHOICES,
  SORT_OPTIONS, STATE_CODES, STATUS_CHOICES,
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

const drafts = reactive<Record<string, FilterDraft>>({})
let ownKey = ''
const statesOpen = ref(false)
const stateQuery = ref('')
const CHOICE_EDITORS = new Set(['op', 'anyAuthority', 'authority', 'flag', 'rating', 'status', 'oos'])
const bands = [
  { id: 'place', items: FILTER_CATALOG.filter(item => item.editor === 'contains' || item.editor === 'prefix' || item.editor === 'exact') },
  { id: 'count', items: FILTER_CATALOG.filter(item => item.editor === 'range' || item.editor === 'min') },
  { id: 'choice', items: FILTER_CATALOG.filter(item => CHOICE_EDITORS.has(item.editor)) },
  { id: 'when', items: FILTER_CATALOG.filter(item => item.editor === 'date' || item.editor === 'age') }
]

const stateMatches = computed(() => {
  const q = stateQuery.value.trim().toUpperCase()
  return STATE_CODES.filter(code => !q || code.includes(q))
})

const stateButtonLabel = computed(() => {
  const picked = drafts.states?.states ?? []
  if (!picked.length) return 'Any'
  if (picked.length <= 3) return picked.join(', ')
  return `${picked.slice(0, 2).join(', ')} +${picked.length - 2}`
})

function onStateDocClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest('.filter-states')) return
  statesOpen.value = false
}

watch(statesOpen, (open) => {
  if (typeof window === 'undefined') return
  if (open) window.addEventListener('click', onStateDocClick, true)
  else window.removeEventListener('click', onStateDocClick, true)
})

onUnmounted(() => {
  if (typeof window !== 'undefined') window.removeEventListener('click', onStateDocClick, true)
})

function addTypedState() {
  const code = stateMatches.value[0]
  if (!code || drafts.states?.states.includes(code)) {
    stateQuery.value = ''
    return
  }
  toggleState(code)
  stateQuery.value = ''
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

function pred(id: string): CarrierPredicate | undefined {
  return props.predicates.find(predicate => predicate.id === id)
}

function isFlag(id: string, value: 'Y' | 'N' | 'blank') {
  const current = pred(id)
  return current?.kind === 'flag' && current.value === value
}

function isLetter(id: string, value: 'A' | 'I' | 'blank') {
  const current = pred(id)
  return current?.kind === 'authority' && current.value === value
}

function isOos(value: 'present' | 'absent') {
  const current = pred('oos')
  return current?.kind === 'oos' && current.value === value
}

function isAge(id: string, value: 'within' | 'older' | 'none') {
  const current = pred(id)
  return current?.kind === 'age' && current.op === value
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
    case 'min': return !draft.min.trim() && !draft.max.trim()
    case 'op': return draft.op.length === 0
    case 'authority': return draft.letter === ''
    case 'flag': return draft.flag === ''
    case 'rating': return draft.rating.length === 0
    case 'status': return draft.status.length === 0
    case 'oos': return draft.oos === ''
    case 'date': return !draft.day.trim()
    default: return false
  }
}

function commitItem(item: CatalogItem) {
  const draft = drafts[item.id]
  if (!draft) return
  const next = predicateFromDraft(item, draft)
  if (!next && !cleared(item)) return
  const list = next
    ? upsertPredicate(props.predicates, next)
    : props.predicates.filter(predicate => predicate.id !== item.id)
  const key = predicateCacheKey(list)
  if (key === predicateCacheKey(props.predicates)) return
  ownKey = key
  emit('update:predicates', list)
}

function writeList(list: CarrierPredicate[]) {
  const key = predicateCacheKey(list)
  if (key === predicateCacheKey(props.predicates)) return
  ownKey = key
  emit('update:predicates', list)
}

function toggleState(code: string) {
  const draft = drafts.states
  if (!draft) return
  draft.states = draft.states.includes(code)
    ? draft.states.filter(value => value !== code)
    : [...draft.states, code]
  const item = catalogItem('states')
  if (item) commitItem(item)
}

function toggleAny() {
  const on = props.predicates.some(predicate => predicate.id === 'any-authority')
  const list = on
    ? props.predicates.filter(predicate => predicate.id !== 'any-authority')
    : upsertPredicate(props.predicates, { id: 'any-authority', kind: 'anyAuthority' })
  writeList(list)
}

function pickFlag(item: CatalogItem, value: 'Y' | 'N' | 'blank') {
  const draft = drafts[item.id]
  if (!draft) return
  const current = pred(item.id)
  draft.flag = current?.kind === 'flag' && current.value === value ? '' : value
  commitItem(item)
}

function pickLetter(item: CatalogItem, value: 'A' | 'I' | 'blank') {
  const draft = drafts[item.id]
  if (!draft) return
  const current = pred(item.id)
  draft.letter = current?.kind === 'authority' && current.value === value ? '' : value
  commitItem(item)
}

function pickOos(value: 'present' | 'absent') {
  const item = catalogItem('oos')
  const draft = drafts.oos
  if (!item || !draft) return
  const current = pred('oos')
  draft.oos = current?.kind === 'oos' && current.value === value ? '' : value
  commitItem(item)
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

function pickAge(item: CatalogItem, value: 'within' | 'older' | 'none') {
  const draft = drafts[item.id]
  if (!draft) return
  const current = pred(item.id)
  if (current?.kind === 'age' && current.op === value) {
    draft.ageOp = 'within'
    draft.days = ''
    writeList(props.predicates.filter(predicate => predicate.id !== item.id))
    return
  }
  draft.ageOp = value
  if (value !== 'none' && !draft.days.trim()) draft.days = '90'
  commitItem(item)
}

function onText(item: CatalogItem, event: Event) {
  const draft = drafts[item.id]
  if (!(event.target instanceof HTMLInputElement) || !draft) return
  draft.text = event.target.value
  commitItem(item)
}

function onBound(item: CatalogItem, side: 'min' | 'max', event: Event) {
  const draft = drafts[item.id]
  if (!(event.target instanceof HTMLInputElement) || !draft) return
  draft[side] = event.target.value
  commitItem(item)
}

function onDays(item: CatalogItem, event: Event) {
  const draft = drafts[item.id]
  if (!(event.target instanceof HTMLInputElement) || !draft) return
  draft.days = event.target.value
  commitItem(item)
}

function onDay(item: CatalogItem, event: Event) {
  const draft = drafts[item.id]
  if (!(event.target instanceof HTMLInputElement) || !draft) return
  draft.day = event.target.value
  commitItem(item)
}

function onSort(event: Event) {
  const token = event.target instanceof HTMLSelectElement ? event.target.value : ''
  emit('update:sort', SORT_OPTIONS.find(option => option.token === token)?.sort ?? null)
}
</script>

<template>
  <div v-if="menuOpen || predicates.length || sort" id="carrier-filters" class="filter-bar">
    <div v-if="!menuOpen" class="filter-chips">
      <span v-for="predicate in predicates" :key="predicate.id" class="filter-chip">
        <button type="button" class="filter-chip-label" @click="emit('open-menu')">{{ predicateLabel(predicate) }}</button>
        <button type="button" class="filter-chip-x" :aria-label="`Remove ${predicateLabel(predicate)}`" @click="writeList(predicates.filter(item => item.id !== predicate.id))"><X class="w-3 h-3" /></button>
      </span>
      <label class="filter-sort">
        Sort
        <select :value="sortToken(sort)" aria-label="Sort results" @change="onSort">
          <option v-for="option in SORT_OPTIONS" :key="option.token || 'relevance'" :value="option.token">{{ option.label }}</option>
        </select>
      </label>
    </div>

    <div v-if="menuOpen" class="filter-board">
      <section v-for="band in bands" :key="band.id" class="filter-band" :class="`filter-band-${band.id}`">
        <template v-if="band.id === 'place'">
          <div class="filter-field">
            <span class="filter-cell-label">Sort</span>
            <select class="filter-sort-select" :value="sortToken(sort)" aria-label="Sort results" @change="onSort">
              <option v-for="option in SORT_OPTIONS" :key="option.token || 'relevance'" :value="option.token">{{ option.label }}</option>
            </select>
          </div>
          <div class="filter-field">
            <span class="filter-cell-label">State</span>
            <div class="filter-states">
              <button type="button" class="filter-states-btn" :class="{ on: !!drafts.states?.states.length }" :aria-expanded="statesOpen" @click="statesOpen = !statesOpen">{{ stateButtonLabel }}</button>
              <div v-if="statesOpen" class="filter-states-pop" role="dialog" aria-label="States">
                <input v-model="stateQuery" type="text" aria-label="Find a state" placeholder="IL" maxlength="2" @keydown.enter.prevent="addTypedState" />
                <div class="state-picks">
                  <button
                    v-for="code in stateMatches"
                    :key="code"
                    type="button"
                    :class="{ on: drafts.states?.states.includes(code) }"
                    :aria-pressed="drafts.states?.states.includes(code)"
                    @click="toggleState(code)"
                  >{{ code }}</button>
                </div>
              </div>
            </div>
          </div>
        </template>

        <div
          v-for="item in band.items"
          :key="item.id"
          class="filter-field"
          :class="{ on: !!pred(item.id) }"
          :title="item.hint"
        >
          <span class="filter-cell-label">{{ item.label }}</span>
          <div class="filter-control">
            <input
              v-if="item.editor === 'contains' || item.editor === 'prefix' || item.editor === 'exact'"
              :value="drafts[item.id]?.text ?? ''"
              type="text"
              :aria-label="item.label"
              :placeholder="item.id === 'city' ? 'City' : item.id === 'zip' ? 'ZIP' : item.id === 'country' ? 'US' : ''"
              :maxlength="item.id === 'country' ? 2 : 80"
              @change="onText(item, $event)"
              @keydown.enter.prevent="onText(item, $event)"
            />

            <div v-else-if="item.editor === 'range' || item.editor === 'min'" class="filter-pair" :class="{ solo: item.editor === 'min' }">
              <input :value="drafts[item.id]?.min ?? ''" type="text" inputmode="numeric" placeholder="min" :aria-label="`${item.label} minimum`" @change="onBound(item, 'min', $event)" @keydown.enter.prevent="onBound(item, 'min', $event)" />
              <input v-if="item.editor === 'range'" :value="drafts[item.id]?.max ?? ''" type="text" inputmode="numeric" placeholder="max" :aria-label="`${item.label} maximum`" @change="onBound(item, 'max', $event)" @keydown.enter.prevent="onBound(item, 'max', $event)" />
            </div>

            <div v-else-if="item.editor === 'op'" class="filter-hits" role="group" aria-label="Operation letter">
              <button v-for="choice in OP_CHOICES" :key="choice.value" type="button" :class="{ on: drafts.op?.op.includes(choice.value) }" :aria-pressed="drafts.op?.op.includes(choice.value)" :title="choice.label" @click="toggleOp(choice.value)">{{ choice.value === 'blank' ? '—' : choice.value }}</button>
            </div>

            <div v-else-if="item.editor === 'anyAuthority'" class="filter-hits">
              <button type="button" :class="{ on: !!pred('any-authority') }" :aria-pressed="!!pred('any-authority')" title="Common, contract, or broker letter is A" @click="toggleAny">Any A</button>
            </div>

            <div v-else-if="item.editor === 'authority'" class="filter-hits" role="group" :aria-label="item.label">
              <button v-for="choice in LETTER_CHOICES" :key="choice.value" type="button" :class="{ on: isLetter(item.id, choice.value) }" :aria-pressed="isLetter(item.id, choice.value)" :title="choice.label" @click="pickLetter(item, choice.value)">{{ choice.value === 'blank' ? '—' : choice.value }}</button>
            </div>

            <div v-else-if="item.editor === 'flag'" class="filter-hits" role="group" :aria-label="item.label">
              <button v-for="choice in FLAG_CHOICES" :key="choice.value" type="button" :class="{ on: isFlag(item.id, choice.value) }" :aria-pressed="isFlag(item.id, choice.value)" :title="choice.label" @click="pickFlag(item, choice.value)">{{ choice.value === 'Y' ? 'Yes' : choice.value === 'N' ? 'No' : '—' }}</button>
            </div>

            <div v-else-if="item.editor === 'rating'" class="filter-hits" role="group" aria-label="Safety rating">
              <button v-for="choice in RATING_CHOICES" :key="choice.value" type="button" :class="{ on: drafts.safety_rating?.rating.includes(choice.value) }" :aria-pressed="drafts.safety_rating?.rating.includes(choice.value)" :title="choice.label" @click="toggleRating(choice.value)">{{ choice.value === 'unrated' ? 'Unrated' : choice.value }}</button>
            </div>

            <div v-else-if="item.editor === 'status'" class="filter-hits" role="group" aria-label="Registration">
              <button v-for="choice in STATUS_CHOICES" :key="choice.value" type="button" :class="{ on: drafts.status?.status.includes(choice.value) }" :aria-pressed="drafts.status?.status.includes(choice.value)" :title="choice.label" @click="toggleStatus(choice.value)">{{ choice.value }}</button>
            </div>

            <div v-else-if="item.editor === 'oos'" class="filter-hits" role="group" aria-label="OOS order date">
              <button type="button" :class="{ on: isOos('present') }" :aria-pressed="isOos('present')" title="Order date is on the filing" @click="pickOos('present')">Date</button>
              <button type="button" :class="{ on: isOos('absent') }" :aria-pressed="isOos('absent')" title="Order date is blank" @click="pickOos('absent')">Blank</button>
            </div>

            <div v-else-if="item.editor === 'date'" class="filter-pair">
              <select v-model="drafts[item.id].dateOp" :aria-label="`${item.label} bound`" @change="commitItem(item)">
                <option value="before">before</option>
                <option value="after">after</option>
              </select>
              <input :value="drafts[item.id]?.day ?? ''" type="date" :aria-label="item.label" @change="onDay(item, $event)" />
            </div>

            <div v-else-if="item.editor === 'age'" class="filter-age">
              <div class="filter-hits" role="group" :aria-label="item.label">
                <button v-for="choice in AGE_CHOICES" :key="choice.value" type="button" :class="{ on: isAge(item.id, choice.value) }" :aria-pressed="isAge(item.id, choice.value)" @click="pickAge(item, choice.value)">{{ choice.value === 'within' ? 'Within' : choice.value === 'older' ? 'Older' : 'None' }}</button>
              </div>
              <input :value="drafts[item.id]?.days ?? ''" type="text" inputmode="numeric" placeholder="days" :aria-label="`${item.label} days`" @change="onDays(item, $event)" @keydown.enter.prevent="onDays(item, $event)" />
            </div>
          </div>
        </div>

        <div v-if="band.id === 'place' && predicates.length" class="filter-field">
          <span class="filter-cell-label" aria-hidden="true">&nbsp;</span>
          <button type="button" class="filter-reset" @click="emit('reset')">Reset</button>
        </div>
      </section>
    </div>
  </div>
</template>
