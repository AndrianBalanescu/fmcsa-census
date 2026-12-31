<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, watch } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'

export interface DeskSelectOption {
  value: string
  label: string
}

const props = withDefaults(defineProps<{
  modelValue: string | string[]
  options: DeskSelectOption[]
  label?: string
  placeholder?: string
  multiple?: boolean
  searchable?: boolean
  dense?: boolean
  disabled?: boolean
  ariaLabel?: string
  layout?: 'list' | 'grid'
  emptyValue?: string
  inputId?: string
  maxOptions?: number
}>(), {
  placeholder: 'Any',
  multiple: false,
  searchable: false,
  dense: false,
  disabled: false,
  layout: 'list',
  emptyValue: '',
  maxOptions: 0
})

const emit = defineEmits<{
  'update:modelValue': [value: string | string[]]
  open: []
}>()

const open = ref(false)
const query = ref('')
const root = ref<HTMLElement | null>(null)
const pop = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const activeIndex = ref(0)
const listId = useId()
const popStyle = ref<Record<string, string>>({})
const teleportTo = ref<string | HTMLElement>('body')

const selected = computed(() => {
  if (props.multiple) return Array.isArray(props.modelValue) ? props.modelValue : []
  return typeof props.modelValue === 'string' ? props.modelValue : ''
})

const selectedSet = computed(() => new Set(props.multiple ? selected.value as string[] : [selected.value as string].filter(Boolean)))

const matched = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.options
  return props.options.filter(option => option.label.toLowerCase().includes(q) || option.value.toLowerCase().includes(q))
})

// A long vocabulary (3,506 makes) renders a capped list. The count line says how
// many are hidden; a search narrows it. Keyboard navigation only reaches the shown rows.
const hiddenCount = computed(() => props.maxOptions > 0 ? Math.max(0, matched.value.length - props.maxOptions) : 0)
const filtered = computed(() => props.maxOptions > 0 ? matched.value.slice(0, props.maxOptions) : matched.value)

const summary = computed(() => {
  if (props.multiple) {
    const values = selected.value as string[]
    if (!values.length) return props.placeholder
    const labels = values.map(value => props.options.find(option => option.value === value)?.label ?? value)
    if (labels.length <= 2) return labels.join(', ')
    return `${labels.slice(0, 2).join(', ')} +${labels.length - 2}`
  }
  const value = selected.value as string
  if (!value || value === props.emptyValue) {
    const empty = props.options.find(option => option.value === props.emptyValue)
    return empty?.label ?? props.placeholder
  }
  return props.options.find(option => option.value === value)?.label ?? value
})

const live = computed(() => {
  if (props.multiple) return (selected.value as string[]).length > 0
  const value = selected.value as string
  return !!value && value !== props.emptyValue
})

function isOn(value: string) {
  return selectedSet.value.has(value)
}

function close() {
  open.value = false
  query.value = ''
}

function toggle() {
  if (props.disabled) return
  if (!open.value) teleportTo.value = root.value?.closest('dialog') ?? 'body'
  open.value = !open.value
}

function choose(value: string) {
  if (props.multiple) {
    const current = [...(selected.value as string[])]
    const next = current.includes(value) ? current.filter(entry => entry !== value) : [...current, value]
    emit('update:modelValue', next)
    return
  }
  emit('update:modelValue', value)
  close()
}

function placePop() {
  const box = root.value?.getBoundingClientRect()
  if (!box) return
  const width = Math.max(box.width, props.layout === 'grid' ? 292 : 196)
  const left = Math.min(box.left, window.innerWidth - width - 8)
  const below = window.innerHeight - box.bottom
  const openUp = below < 220 && box.top > below
  popStyle.value = {
    position: 'fixed',
    left: `${Math.max(8, left)}px`,
    width: `${width}px`,
    top: openUp ? 'auto' : `${box.bottom + 6}px`,
    bottom: openUp ? `${window.innerHeight - box.top + 6}px` : 'auto',
    zIndex: '90'
  }
}

function onDocPointer(event: Event) {
  const target = event.target
  if (!(target instanceof Node)) return
  if (root.value?.contains(target) || pop.value?.contains(target)) return
  close()
}

function onWin() {
  if (open.value) placePop()
}

function onKey(event: KeyboardEvent) {
  if (!open.value) {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      teleportTo.value = root.value?.closest('dialog') ?? 'body'
      open.value = true
    }
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = Math.min(filtered.value.length - 1, activeIndex.value + 1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = Math.max(0, activeIndex.value - 1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    const option = filtered.value[activeIndex.value]
    if (option) choose(option.value)
  }
}

watch(open, async (isOpen) => {
  if (typeof window === 'undefined') return
  if (isOpen) {
    emit('open')
    window.addEventListener('pointerdown', onDocPointer, true)
    window.addEventListener('resize', onWin)
    window.addEventListener('scroll', onWin, true)
    activeIndex.value = Math.max(0, filtered.value.findIndex(option => isOn(option.value)))
    await nextTick()
    placePop()
    searchEl.value?.focus()
  } else {
    window.removeEventListener('pointerdown', onDocPointer, true)
    window.removeEventListener('resize', onWin)
    window.removeEventListener('scroll', onWin, true)
  }
})

watch(filtered, () => {
  if (activeIndex.value >= filtered.value.length) activeIndex.value = Math.max(0, filtered.value.length - 1)
})

onUnmounted(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointerdown', onDocPointer, true)
  window.removeEventListener('resize', onWin)
  window.removeEventListener('scroll', onWin, true)
})
</script>

<template>
  <div
    ref="root"
    class="desk-select"
    :class="{ on: live, open, dense, disabled }"
  >
    <span v-if="label" class="desk-select-label">{{ label }}</span>
    <button
      :id="inputId"
      type="button"
      class="desk-select-btn"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :aria-controls="listId"
      :aria-label="ariaLabel || `${label || 'Select'}, ${summary}`"
      @click.stop="toggle"
      @keydown="onKey"
    >
      <em>{{ summary }}</em>
      <ChevronDown class="desk-select-caret" />
    </button>
    <Teleport :to="teleportTo">
    <div
      v-if="open"
      :id="listId"
      ref="pop"
      class="desk-select-pop"
      :class="{ grid: layout === 'grid' }"
      :style="popStyle"
      role="listbox"
      :aria-label="ariaLabel || label || 'Options'"
      :aria-multiselectable="multiple || undefined"
      @keydown="onKey"
    >
      <input
        v-if="searchable"
        ref="searchEl"
        v-model="query"
        type="text"
        class="desk-select-search"
        :aria-label="`Find ${label || 'option'}`"
        placeholder="Find"
        @keydown.enter.prevent="filtered[0] && choose(filtered[0].value)"
      />
      <button
        v-for="(option, index) in filtered"
        :key="option.value || 'empty'"
        type="button"
        role="option"
        class="desk-select-option"
        :class="{ on: isOn(option.value), active: index === activeIndex }"
        :aria-selected="isOn(option.value)"
        @click="choose(option.value)"
        @mouseenter="activeIndex = index"
      >
        <Check v-if="multiple" class="desk-select-check" :class="{ hide: !isOn(option.value) }" />
        <span>{{ option.label }}</span>
      </button>
      <p v-if="!filtered.length" class="desk-select-empty">No match</p>
      <p v-else-if="hiddenCount > 0" class="desk-select-empty">{{ hiddenCount }} more — type to narrow</p>
    </div>
    </Teleport>
  </div>
</template>

<style scoped>
.desk-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  margin: 0;
  padding: 0 6px 0 10px;
  border: 1px solid #d5e3e8;
  border-radius: 10px;
  background: var(--omc-surface);
  box-shadow: 0 1px 0 #183a4408;
  min-width: 0;
}
.desk-select.on { border-color: #8ebfb2; background: #f4fbf8; }
.desk-select.dense {
  height: 28px;
  padding: 0 4px 0 8px;
  border-radius: 7px;
  gap: 6px;
}
.desk-select.disabled { opacity: .55; }
.desk-select.w-full { display: flex; width: 100%; }
.desk-select.w-full .desk-select-btn { flex: 1 1 auto; justify-content: space-between; }
.desk-select.w-full .desk-select-btn em { max-width: none; }
.desk-select-label {
  flex: none;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: .01em;
  color: #5a717b;
}
.desk-select.dense .desk-select-label { font-size: 10px; }
.desk-select-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  min-width: 56px;
  width: auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: #17323c;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: none;
}
.desk-select.dense .desk-select-btn { height: 26px; font-size: 12px; min-width: 48px; }
.desk-select:not(.on) .desk-select-btn em { color: #5a717b; }
.desk-select-btn em {
  font-style: normal;
  max-width: 148px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desk-select.dense .desk-select-btn em { max-width: 108px; }
.desk-select-caret { width: 14px; height: 14px; color: #5d7380; flex: none; }
.desk-select.dense .desk-select-caret { width: 12px; height: 12px; }
.desk-select-pop {
  position: fixed;
  z-index: 90;
  min-width: 196px;
  max-height: 280px;
  overflow: auto;
  display: grid;
  gap: 2px;
  padding: 6px;
  border: 1px solid #d5e3e8;
  border-radius: 12px;
  background: var(--omc-surface);
  box-shadow: 0 16px 40px #102c3624;
}
.desk-select-pop.grid {
  width: 292px;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.desk-select-search {
  grid-column: 1 / -1;
  width: 100%;
  min-width: 0;
  height: 32px;
  margin: 0 0 4px;
  padding: 0 8px;
  border: 1px solid #d5e3e8;
  border-radius: 8px;
  background: #f8fafb;
  font-size: 13px;
}
.desk-select-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  height: auto;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #243b46;
  font-size: 13px;
  font-weight: 650;
  text-align: left;
  cursor: pointer;
  box-shadow: none;
}
.desk-select-pop.grid .desk-select-option {
  justify-content: center;
  min-height: 28px;
  padding: 0;
  border: 1px solid #e1ebef;
  border-radius: 7px;
  font-family: ui-monospace, monospace;
  font-size: 11px;
  font-weight: 750;
}
.desk-select-option.active { background: #f4f8f9; }
.desk-select-option.on { background: #e7f6f2; color: var(--omc-accent-ink); }
.desk-select-pop.grid .desk-select-option.on {
  border-color: var(--omc-accent-ink);
  background: var(--omc-accent-ink);
  color: var(--omc-surface);
}
.desk-select-check { width: 14px; height: 14px; flex: none; }
.desk-select-check.hide { opacity: 0; }
.desk-select-empty { margin: 0; padding: 8px; font-size: 12px; color: #5a717b; grid-column: 1 / -1; }
</style>
