<template>
  <div class="paged-table">
    <div class="paged-toolbar">
      <label class="paged-search">
        <input v-model="query" type="search" :placeholder="searchPlaceholder" />
      </label>
      <div class="paged-controls">
        <label v-if="sortableOptions.length > 1" class="paged-control paged-sort">
          <span>Sort</span>
          <select v-model="sortSelect">
            <option v-for="option in sortableOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </label>
        <button
          v-if="sortableOptions.length > 1"
          type="button"
          class="paged-dir"
          :aria-label="sortAsc ? 'Sort ascending' : 'Sort descending'"
          :aria-pressed="sortAsc"
          @click="toggleDir"
        >{{ sortAsc ? '▲' : '▼' }}</button>
        <label class="paged-control">
          <span>Rows</span>
          <select v-model.number="pageSize">
            <option v-for="size in pageSizes" :key="size" :value="size">{{ size }}</option>
          </select>
        </label>
      </div>
    </div>

    <p class="paged-count">{{ countLabel }}</p>

    <ul v-if="paged.length" class="paged-cards">
      <li v-for="row in paged" :key="rowKey(row)">
        <slot name="mobile-card" :row="row" />
      </li>
    </ul>

    <div v-if="paged.length" class="paged-desktop">
      <table class="paged-grid">
        <thead>
          <tr>
            <th
              v-for="column in columns"
              :key="column.key"
              :class="{ num: column.numeric, sortable: isSortable(column) }"
              :aria-sort="ariaSort(column)"
              @click="isSortable(column) && sort(sortKeyOf(column))"
            >
              {{ column.label }}
              <span v-if="isSortable(column)" class="sort-icon">{{ sortIcon(column) }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in paged" :key="rowKey(row)">
            <td v-for="column in columns" :key="column.key" :class="{ num: column.numeric }">
              <slot :name="`cell-${column.key}`" :row="row" :value="row[column.key]">
                {{ row[column.key] }}
              </slot>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-else class="paged-empty">{{ emptyText }}</p>

    <nav v-if="pages > 1" class="paged-footer" aria-label="Pagination">
      <button type="button" :disabled="page === 1" aria-label="First page" @click="go(1)">«</button>
      <button type="button" :disabled="page === 1" aria-label="Previous page" @click="go(page - 1)">‹</button>
      <span>Page {{ page }} of {{ pages }}</span>
      <button type="button" :disabled="page === pages" aria-label="Next page" @click="go(page + 1)">›</button>
      <button type="button" :disabled="page === pages" aria-label="Last page" @click="go(pages)">»</button>
    </nav>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

interface PagedColumn {
  key: string
  label: string
  sortable?: boolean
  numeric?: boolean
  /** Sort by another row field when the displayed cell is derived (tier sorts by its rate). */
  sortKey?: string
}

const props = withDefaults(defineProps<{
  rows: any[]
  columns: PagedColumn[]
  rowKey: (row: any) => string
  searchPlaceholder?: string
  searchExtra?: (row: any) => string
  pageSize?: number
  initialSort?: { key: string; asc: boolean }
  emptyText?: string
}>(), {
  searchPlaceholder: 'Search',
  searchExtra: undefined,
  pageSize: 10,
  initialSort: () => ({ key: '', asc: false }),
  emptyText: 'No rows match that search.',
})

const pageSizes = [10, 25, 50, 100]

const isSortable = (column: PagedColumn) => !!column.sortable
const sortKeyOf = (column: PagedColumn) => column.sortKey || column.key
const isNumericSortKey = (key: string) =>
  props.columns.some(column => sortKeyOf(column) === key && column.numeric)

function defaultSort(): { key: string; asc: boolean } {
  if (props.initialSort.key) return props.initialSort
  const first = props.columns.find(column => column.sortable)
  if (!first) return { key: '', asc: false }
  return { key: sortKeyOf(first), asc: false }
}

const query = ref('')
const initial = defaultSort()
const sortKey = ref(initial.key)
const sortAsc = ref(initial.asc)
const page = ref(1)
const pageSize = ref(props.pageSize)

const sortableOptions = computed(() => {
  const seen = new Set<string>()
  const options: { value: string; label: string }[] = []
  for (const column of props.columns) {
    if (!isSortable(column)) continue
    const value = sortKeyOf(column)
    if (seen.has(value)) continue
    seen.add(value)
    options.push({ value, label: column.label })
  }
  return options
})

const sortSelect = computed({
  get: () => sortKey.value,
  set: (value: string) => {
    sortKey.value = value
    sortAsc.value = !isNumericSortKey(value)
    page.value = 1
  },
})

function haystack(row: any): string {
  const base = Object.values(row ?? {})
    .flatMap(value => Array.isArray(value) ? value : [value])
    .filter(value => value != null && typeof value !== 'object')
    .join(' ')
    .toLowerCase()
  const extra = props.searchExtra ? ` ${props.searchExtra(row)}` : ''
  return `${base} ${extra}`.toLowerCase()
}

function compare(a: unknown, b: unknown, asc: boolean): number {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (typeof a === 'number' && typeof b === 'number') return asc ? a - b : b - a
  const left = Array.isArray(a) ? a.join(', ') : String(a)
  const right = Array.isArray(b) ? b.join(', ') : String(b)
  return asc ? left.localeCompare(right) : right.localeCompare(left)
}

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  let list = props.rows
  if (needle) list = list.filter(row => haystack(row).includes(needle))
  const key = sortKey.value
  if (!key) return list
  const asc = sortAsc.value
  return [...list].sort((a, b) => compare(a[key], b[key], asc))
})

const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))

const paged = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})

const countLabel = computed(() => {
  const total = filtered.value.length
  if (!total) return `0 of ${props.rows.length.toLocaleString('en-US')}`
  const start = (page.value - 1) * pageSize.value + 1
  const end = Math.min(page.value * pageSize.value, total)
  return `Showing ${start.toLocaleString('en-US')}–${end.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`
})

function sort(key: string) {
  if (sortKey.value === key) {
    sortAsc.value = !sortAsc.value
  } else {
    sortKey.value = key
    sortAsc.value = !isNumericSortKey(key)
  }
  page.value = 1
}

function toggleDir() {
  sortAsc.value = !sortAsc.value
  page.value = 1
}

function go(target: number) {
  page.value = Math.min(Math.max(1, target), pages.value)
}

function sortIcon(column: PagedColumn): string {
  if (sortKey.value !== sortKeyOf(column)) return '↕'
  return sortAsc.value ? '▲' : '▼'
}

function ariaSort(column: PagedColumn): 'ascending' | 'descending' | undefined {
  if (!isSortable(column) || sortKey.value !== sortKeyOf(column)) return undefined
  return sortAsc.value ? 'ascending' : 'descending'
}

watch([query, pageSize], () => {
  page.value = 1
})

watch(() => filtered.value.length, (total) => {
  const max = Math.max(1, Math.ceil(total / pageSize.value))
  if (page.value > max) page.value = max
})
</script>

<style scoped>
.paged-table { display: grid; gap: 10px; }
.paged-toolbar { display: grid; gap: 8px; }
.paged-search input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid #d5e2e8;
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 16px;
  background: var(--omc-slate-50, #f5f8fa);
  color: #143140;
}
.paged-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.paged-control {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  font-weight: 750;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: #637d8d;
}
.paged-control select {
  border: 1px solid #d5e2e8;
  border-radius: 7px;
  padding: 4px 6px;
  font-size: 12px;
  background: var(--omc-surface, #fff);
  color: #143140;
}
.paged-count { margin: 0; font-size: 11px; color: #637d8d; font-variant-numeric: tabular-nums; }
.paged-cards { display: grid; gap: 8px; list-style: none; margin: 0; padding: 0; }
.paged-cards li {
  background: var(--omc-surface, #fff);
  border: 1px solid #e1e9ef;
  border-radius: 10px;
  padding: 8px 10px;
  min-width: 0;
}
.paged-cards :deep(.model-name) {
  display: block;
  margin: 5px 0 4px;
  font-size: 13px;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.paged-desktop { display: none; }
.paged-empty { margin: 0; font-size: 12px; color: #637d8d; }
.paged-dir {
  min-width: 32px;
  min-height: 30px;
  border: 1px solid #d5e2e8;
  border-radius: 7px;
  background: var(--omc-surface, #fff);
  color: #143140;
  font-size: 11px;
}
.paged-footer { display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 11px; color: #637d8d; }
.paged-footer button {
  min-width: 32px;
  min-height: 32px;
  border: 1px solid #d5e2e8;
  border-radius: 8px;
  background: var(--omc-surface, #fff);
  color: #143140;
  font-size: 13px;
}
.paged-footer button:disabled { opacity: 0.4; }
.paged-footer span { font-variant-numeric: tabular-nums; }
.sort-icon { font-size: 9px; opacity: 0.7; }

@media (min-width: 721px) {
  .paged-toolbar { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .paged-search input { font-size: 13px; padding: 7px 12px; }
  .paged-sort { display: none; }
  .paged-dir { display: none; }
  .paged-cards { display: none; }
  .paged-desktop { display: block; overflow-x: auto; border: 1px solid #e1e9ef; border-radius: 10px; }
  .paged-grid { width: 100%; min-width: 700px; border-collapse: collapse; font-size: 12.5px; }
  .paged-grid th {
    position: sticky;
    top: 0;
    z-index: 1;
    text-align: left;
    padding: 8px 10px;
    font-size: 10.5px;
    font-weight: 750;
    text-transform: uppercase;
    color: #557181;
    background: #f5f8fa;
    border-bottom: 1px solid #dfe9ef;
    user-select: none;
    white-space: nowrap;
  }
  .paged-grid th.sortable { cursor: pointer; }
  .paged-grid th.sortable:hover { color: #122c39; }
  .paged-grid th.num { text-align: right; }
  .paged-grid td { padding: 8px 10px; border-bottom: 1px solid #e9f0f4; vertical-align: middle; }
  .paged-grid td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .paged-grid tbody tr:last-child td { border-bottom: 0; }
  .paged-footer { justify-content: flex-end; }
}
</style>
