<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from 'vue'
import {
  searchCarriers, searchCarriersWithTotal, batchLookupCarriers, type SortSpec,
  getSharedCarrierGroup, getShipperCarrierGroup,
  type CarrierSearchResult, type SearchFilters, type ShipperCarrierItem
} from '~/composables/useDuckDB'
import { formatInsurance, highlightMatch as highlightCarrierText } from '~/composables/useCarrierPresentation'
import {
  readCarrierLists, writeCarrierLists, parseCarrierListFile, createCarrierList,
  MAX_CARRIER_LIST_IMPORT_BYTES, MAX_CARRIER_LISTS, MAX_DOTS_PER_LIST, type CarrierListFile
} from '~/composables/useCarrierLists'
import CarrierChangesTimeline from '~/components/CarrierChangesTimeline.vue'
import CarrierRecordRow from '~/components/CarrierRecordRow.vue'
import CompactCarrierRow from '~/components/CompactCarrierRow.vue'
import CarrierIdentity from '~/components/CarrierIdentity.vue'
import CarrierOperatingStatus from '~/components/CarrierOperatingStatus.vue'
import CarrierInsightChips from '~/components/CarrierInsightChips.vue'
import QcKeyGuide from '~/components/QcKeyGuide.vue'
import { useDatasetSync } from '~/composables/useDatasetSync'
import { useQcMobile, fetchQcCarrier, diffAgainstOfficial, type QcCompareResult } from '~/composables/useQcMobile'
import { siteUrl } from '~/composables/useSiteUrl'
import { operationLabel, safetyRatingLabel, authorityLabel, flagRaw, flagLabel } from '~/composables/useFieldLabels'
import {
  Search, Truck, ShieldCheck, MapPin, ExternalLink, Zap, Phone, Mail,
  User, AlertCircle, CheckCircle2, XCircle, Star, History, SlidersHorizontal,
  Download, Copy, Check, Share2, Trash2, X, ClipboardList, UploadCloud, FileSpreadsheet,
  AlertTriangle, ShieldAlert, Award, ChevronDown, ChevronUp, Eye, Building2,
  ChevronRight, RefreshCw, FileText, ArrowUpDown, ArrowUp, ArrowDown,
  List, LayoutGrid, FolderOpen, Rows3, FlaskConical
} from 'lucide-vue-next'

// Dataset freshness badge (reads the data/meta.json manifest)
const { meta: datasetMeta, startDatasetWatch } = useDatasetSync()


// Official QCMobile verification (user-supplied web key, browser-only)
const { qcKey, hasKey, saveQcKey, forgetQcKey, getVerification, recordVerification } = useQcMobile()
const qcKeyInput = ref('')
const qcRemember = ref(false)
const qcCompareLoading = ref<number | null>(null)
const qcCompare = ref<{ dot: number; result: QcCompareResult } | null>(null)
const qcCompareError = ref<string | null>(null)
const qcSaveError = ref<string | null>(null)

function handleSaveQcKey() {
  const clean = qcKeyInput.value.trim()
  if (!clean) {
    qcSaveError.value = 'Paste your QCMobile web key first — the input was empty.'
    return
  }
  qcSaveError.value = null
  saveQcKey(clean, qcRemember.value)
  qcKeyInput.value = ''
}

async function runQcCompare(c: CarrierSearchResult) {
  if (!qcKey.value) return
  qcCompareLoading.value = c.dot
  qcCompareError.value = null
  qcCompare.value = null
  try {
    const official = await fetchQcCarrier(c.dot, qcKey.value)
    const diff = diffAgainstOfficial(c, official)
    qcCompare.value = { dot: c.dot, result: diff }
    recordVerification(c.dot, diff)
  } catch (err: any) {
    qcCompareError.value = err?.message || String(err)
  } finally {
    qcCompareLoading.value = null
  }
}

// Query & State
const query = ref('')
const loading = ref(false)
const results = ref<CarrierSearchResult[]>([])
const searched = ref(false)
const expandedDot = ref<number | null>(null)
const errorMessage = ref<string | null>(null)
const isJsonMode = ref(false)
const searchTimeMs = ref<number | null>(null)
const totalMatchCount = ref<number | null>(null)
/** Field that returned nothing before this search continued across all fields. */
const searchWidenedFrom = ref<string | null>(null)
const loadingMore = ref(false)
const hasMoreResults = ref(false)
const currentOffset = ref(0)
const PAGE_SIZE = 50

// Interactive Table Column Sorting State
// Sortable columns are real, comparable federal values only. Operating permission is
// not sortable: it is unknown for every bulk row, so a sort would be a fake ordering.
type SortField = 'carrier' | 'dot' | 'mc' | 'fleet' | 'drivers' | 'crash' | 'safety'
const sortColumn = ref<SortField | null>(null)
const sortDirection = ref<'asc' | 'desc'>('desc')

// Sorting runs in SQL over the WHOLE matched set, not over the 50 rows already
// loaded. Sorting client-side meant "sort by crashes" ordered only the current
// page — the top crash carrier overall could be on page 6 and never appear.
function currentSort(): SortSpec | null {
  return sortColumn.value ? { key: sortColumn.value, direction: sortDirection.value } : null
}

const SORT_FIELDS: { key: SortField; label: string; hint: string }[] = [
  { key: 'carrier', label: 'Name', hint: 'Sort by legal name — SQL over the whole match set' },
  { key: 'dot', label: 'USDOT', hint: 'Sort by USDOT number' },
  { key: 'mc', label: 'MC', hint: 'Sort by MC docket number' },
  { key: 'fleet', label: 'Fleet', hint: 'Sort by power units' },
  { key: 'drivers', label: 'Drivers', hint: 'Sort by reported driver count' },
  { key: 'crash', label: 'Crashes', hint: 'Sort by crash involvements (24M)' },
  { key: 'safety', label: 'Inspections', hint: 'Sort by the 24-month inspection count on the safety file' }
]

function toggleSort(col: SortField) {
  if (sortColumn.value === col) {
    if (sortDirection.value === 'desc') {
      sortDirection.value = 'asc'
    } else {
      sortColumn.value = null
      sortDirection.value = 'desc'
    }
  } else {
    sortColumn.value = col
    sortDirection.value = (col === 'carrier' || col === 'dot' || col === 'mc') ? 'asc' : 'desc'
  }
  // Re-run the query so the new ordering applies to every match, then restart paging.
  // The watchlist is browser-local: it client-sorts via displayedCarriers instead.
  if (searched.value && query.value.trim() && activeTab.value !== 'favorites') {
    void handleSearch(undefined, true)
  }
}

// Advanced Filters
const showFilters = ref(false)
const searchField = ref<'all' | 'name' | 'dot' | 'mc' | 'officer' | 'phone' | 'email' | 'vehicle'>('all')
const selectedStates = ref<string[]>([])
const selectedCity = ref('')
const minTrucks = ref<number | undefined>(undefined)
const maxTrucks = ref<number | undefined>(undefined)
const authorityFilter = ref<'' | 'any' | 'common' | 'contract' | 'broker'>('')
const hazmatOnFile = ref(false)
const oosOnFile = ref(false)
const floatSearch = ref(false)
const floatBox = ref({ left: '16px', width: 'calc(100% - 32px)' })
const stackHeight = ref(0)

// Custom Modern Dropdown State for Search Field
const showFieldMenu = ref(false)
const fieldOptions = [
  { value: 'all', label: 'All Fields', icon: Search, hint: 'Email, USDOT, MC, name, officer, phone, VIN, plate, 8-digit inspection id, or 10-character report number' },
  { value: 'name', label: 'Company / DBA', icon: Building2, hint: 'Search strictly by legal name or DBA' },
  { value: 'dot', label: 'USDOT Number', icon: ShieldCheck, hint: 'Exact or prefix match by USDOT' },
  { value: 'mc', label: 'MC Number', icon: Truck, hint: 'Search by ICC / MC Docket Number' },
  { value: 'officer', label: 'Owner / Officer', icon: User, hint: 'Search by registered principal officer' },
  { value: 'phone', label: 'Phone Number', icon: Phone, hint: 'Search by 10-digit contact phone' },
  { value: 'email', label: 'Email', icon: Mail, hint: 'Search the email published on the census filing' },
  { value: 'vehicle', label: 'VIN / Plate', icon: FlaskConical, hint: 'Experimental. Exact 17-character VIN, or a plate of 5–9 letters and digits, from the inspection index.' },
] as const

const currentFieldOption = computed(() => {
  return fieldOptions.find(o => o.value === searchField.value) || fieldOptions[0]
})

function fieldLabel(value: string): string {
  return fieldOptions.find(o => o.value === value)?.label ?? value
}

function selectSearchField(val: 'all' | 'name' | 'dot' | 'mc' | 'officer' | 'phone' | 'email' | 'vehicle') {
  searchField.value = val
  showFieldMenu.value = false
  if (query.value.trim()) {
    handleSearch(undefined, false)
  }
}

// Bulk Paste & Import Modal
const showBulkModal = ref(false)
const bulkInputText = ref('')
const bulkLoading = ref(false)

// Shared Carrier Group Drilldown State
const showSharedGroupModal = ref(false)
const sharedGroupType = ref<'phone' | 'email' | 'address'>('phone')
const sharedGroupKey = ref('')
const sharedGroupCarriers = ref<CarrierSearchResult[]>([])
const sharedGroupTotal = ref(0)
const sharedGroupLoading = ref(false)
const sharedGroupLoadingMore = ref(false)
const sharedGroupError = ref<string | null>(null)
const sharedGroupOffset = ref(0)
const SHARED_PAGE_SIZE = 50

async function openSharedGroup(type: 'phone' | 'email' | 'address', key: string) {
  sharedGroupType.value = type
  sharedGroupKey.value = key
  sharedGroupCarriers.value = []
  sharedGroupTotal.value = 0
  sharedGroupOffset.value = 0
  sharedGroupError.value = null
  showSharedGroupModal.value = true
  // Give Vue one paint frame so direct links immediately show a loading modal.
  await nextTick()
  sharedGroupLoading.value = true

  try {
    const res = await getSharedCarrierGroup(type, key, 0, SHARED_PAGE_SIZE)
    sharedGroupCarriers.value = res.carriers
    sharedGroupTotal.value = res.total
    sharedGroupOffset.value = res.carriers.length
  } catch (err: any) {
    sharedGroupError.value = err?.message || String(err)
  } finally {
    sharedGroupLoading.value = false
  }
}

async function loadNextSharedGroup() {
  if (sharedGroupLoadingMore.value) return
  sharedGroupLoadingMore.value = true
  try {
    const res = await getSharedCarrierGroup(
      sharedGroupType.value,
      sharedGroupKey.value,
      sharedGroupOffset.value,
      SHARED_PAGE_SIZE
    )
    sharedGroupCarriers.value.push(...res.carriers)
    sharedGroupTotal.value = res.total
    sharedGroupOffset.value += res.carriers.length
  } catch (err: any) {
    sharedGroupError.value = err?.message || String(err)
  } finally {
    sharedGroupLoadingMore.value = false
  }
}

// Shipper Network Drilldown Modal State
const showShipperModal = ref(false)
const selectedShipperName = ref('')
const shipperCarriers = ref<ShipperCarrierItem[]>([])
const shipperTotalCarriers = ref(0)
const shipperTotalLoads = ref(0)
const shipperLoading = ref(false)
const shipperError = ref<string | null>(null)

async function openShipperGroup(shipperName: string) {
  selectedShipperName.value = shipperName
  shipperCarriers.value = []
  shipperTotalCarriers.value = 0
  shipperTotalLoads.value = 0
  shipperError.value = null
  showShipperModal.value = true
  await nextTick()
  shipperLoading.value = true

  try {
    const res = await getShipperCarrierGroup(shipperName, 60)
    shipperCarriers.value = res.carriers
    shipperTotalCarriers.value = res.totalCarriers
    shipperTotalLoads.value = res.totalLoads
  } catch (err: any) {
    shipperError.value = err?.message || String(err)
  } finally {
    shipperLoading.value = false
  }
}

function selectShipperFilter(shipperName: string) {
  void openShipperGroup(shipperName)
}

function closeSharedGroupModal() {
  showSharedGroupModal.value = false
  if (!(queryParam('group') || queryParam('key'))) return
  // The group link replaced the search URL. Step back to the company that was on screen.
  if (!queryParam('q') && !queryParam('dot') && !queryParam('dots') && window.history.length > 1) {
    router.back()
    return
  }
  updateUrlParams({ group: null, key: null })
}

function inspectCarrierFromModal(carrier: CarrierSearchResult) {
  showSharedGroupModal.value = false
  query.value = String(carrier.dot)
  searchField.value = 'dot'
  activeTab.value = 'results'
  handleSearch(undefined, true)
}

function searchGroupInMainList() {
  showSharedGroupModal.value = false
  query.value = sharedGroupKey.value
  if (sharedGroupType.value === 'phone') {
    searchField.value = 'phone'
  } else {
    searchField.value = 'all'
  }
  activeTab.value = 'results'
  handleSearch(undefined, true)
}

const US_STATES = [
  'ALL', 'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
]

const STATE_CHIPS = US_STATES.filter((s: string) => s !== 'ALL')

// LocalStorage UX Features
const recentSearches = ref<string[]>([])
const showHistoryModal = ref(false)
const historySearchFilter = ref('')
const isMobileScreen = ref(false)

const visibleRecentSearches = computed(() => {
  // 3-4 items on mobile screens, up to 15 on large screens
  const limit = isMobileScreen.value ? 4 : 15
  return recentSearches.value.slice(0, limit)
})
const listFile = ref<CarrierListFile>(readCarrierLists())
const selectedListId = ref(listFile.value.lists[0]?.id || 'watchlist')
const listCarriers = ref<CarrierSearchResult[]>([])
const listLoading = ref(false)
const newListName = ref('')
const newListDescription = ref('')
const showLists = ref(false)
const compactRows = ref(false)
watch(compactRows, (list) => {
  try { localStorage.setItem('omc_view', list ? 'list' : 'cards') } catch { /* private mode */ }
})
const selectedList = computed(() => listFile.value.lists.find(list => list.id === selectedListId.value) || listFile.value.lists[0])
function persistLists() {
  try {
    writeCarrierLists(listFile.value)
    return true
  } catch (err: any) {
    errorMessage.value = err?.message || 'Could not save carrier lists in this browser.'
    return false
  }
}
async function loadSelectedList() {
  const dots = selectedList.value?.dots || []
  if (!dots.length) {
    listCarriers.value = []
    return
  }
  listLoading.value = true
  try {
    listCarriers.value = await batchLookupCarriers(dots.map(String))
  } catch (err: any) {
    errorMessage.value = err?.message || String(err)
  } finally {
    listLoading.value = false
  }
}
const copiedJson = ref<number | null>(null)
const copiedShareUrl = ref(false)

// Active tab on home view (search results vs favorites vs changes)
const activeTab = ref<'results' | 'favorites' | 'changes'>('results')
const changeCarrier = ref<{ dot: number; name: string } | null>(null)

const route = useRoute()
const router = useRouter()
let lastLookup = ''
watch(() => route.query, () => {
  applyUrlState()
}, { deep: true })

function lookupKey(parts: { group?: string | null; key?: string | null; dots?: string | null; dot?: string | null; mc?: string | null; q?: string | null }) {
  return [parts.group || '', parts.key || '', parts.dots || '', parts.dot || '', parts.mc || '', parts.q || ''].join('\n')
}

function applyTabFromUrl() {
  const tab = queryParam('tab')
  const list = queryParam('list')
  if (list && listFile.value.lists.some(item => item.id === list)) selectedListId.value = list
  if (tab === 'watchlist') activeTab.value = 'favorites'
  else if (tab === 'changes') activeTab.value = 'changes'
  else if (tab === 'results' || queryParam('dots') || queryParam('dot') || queryParam('mc') || queryParam('q')) activeTab.value = 'results'
  if (activeTab.value === 'favorites') void loadSelectedList()
}

function openCarrierChanges(carrier: CarrierSearchResult) {
  changeCarrier.value = { dot: carrier.dot, name: carrier.name }
  activeTab.value = 'changes'
}

async function openDotList(items: string[], showResults = true) {
  loading.value = true
  errorMessage.value = null
  searched.value = true
  if (showResults) activeTab.value = 'results'
  try {
    const matches = await batchLookupCarriers(items)
    results.value = matches
    totalMatchCount.value = matches.length
    hasMoreResults.value = false
    if (matches.length === 0) {
      errorMessage.value = `None of the ${items.length} USDOT numbers were found.`
    }
  } catch (err: any) {
    errorMessage.value = err?.message || String(err)
  } finally {
    loading.value = false
  }
}

function navigateToCarrier(dot: number) {
  query.value = String(dot)
  searchField.value = 'dot'
  activeTab.value = 'results'
  handleSearch(undefined, true)
}

// Restore search state from the URL (initial load and browser Back/Forward).
function queryParam(name: string): string | null {
  if (typeof window !== 'undefined') {
    const live = new URLSearchParams(window.location.search).get(name)
    if (live && live.trim()) return live
  }
  const fromRoute = route.query[name]
  if (typeof fromRoute === 'string' && fromRoute.trim()) return fromRoute
  return null
}

function applyUrlState() {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  const groupParam = queryParam('group')
  const keyParam = queryParam('key')
  const dotsParam = queryParam('dots')
  const dotParam = queryParam('dot')
  const mcParam = queryParam('mc')
  const qParam = queryParam('q')
  const formatParam = queryParam('format')
  isJsonMode.value = formatParam === 'json' || params.get('json') === 'true' || route.query.json === 'true'

  const key = lookupKey({ group: groupParam, key: keyParam, dots: dotsParam, dot: dotParam, mc: mcParam, q: qParam })
  if (key === lastLookup) {
    applyTabFromUrl()
    return
  }
  lastLookup = key

  const hasSearch = Boolean(qParam || dotsParam || (dotParam && /^\d+$/.test(dotParam)) || (mcParam && /^\d+$/.test(mcParam)))
  // A search and a shared-group deep link are different screens. group/key left
  // over from the address modal were winning and reopening it on every search.
  if (hasSearch && (groupParam || keyParam)) {
    showSharedGroupModal.value = false
    updateUrlParams({ group: null, key: null })
    return
  }

  if (groupParam && keyParam && ['phone', 'email', 'address'].includes(groupParam.toLowerCase())) {
    setTimeout(() => void openSharedGroup(groupParam.toLowerCase() as 'phone' | 'email' | 'address', keyParam), 0)
    applyTabFromUrl()
    return
  }

  if (dotsParam) {
    const items = dotsParam.split(/[\s,]+/).map(s => s.trim()).filter(s => /^\d+$/.test(s)).slice(0, 100)
    if (items.length) {
      query.value = items.join(', ')
      searchField.value = 'dot'
      void openDotList(items, queryParam('tab') !== 'watchlist')
      applyTabFromUrl()
      return
    }
  }

  if (dotParam && /^\d+$/.test(dotParam)) {
    query.value = dotParam
    searchField.value = 'dot'
    handleSearch(undefined, true)
  } else if (mcParam && /^\d+$/.test(mcParam)) {
    query.value = mcParam
    searchField.value = 'mc'
    handleSearch(undefined, true)
  } else if (qParam) {
    query.value = qParam
    searchField.value = 'all'
    handleSearch(undefined, true)
  } else if (queryParam('tab') !== 'watchlist' && queryParam('tab') !== 'changes') {
    clearSearch(true)
  }
  applyTabFromUrl()
}

let workspaceListeners: AbortController | undefined
let freshnessTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => {
  workspaceListeners?.abort()
  clearTimeout(freshnessTimer)
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  currentSearchSeq++
})

onMounted(() => {
  workspaceListeners = new AbortController()
  const listenerOptions = { signal: workspaceListeners.signal }
  try {
    const savedHistory = localStorage.getItem('omc_history')
    if (savedHistory) {
      const parsed = JSON.parse(savedHistory)
      if (Array.isArray(parsed)) recentSearches.value = parsed.filter((term): term is string => typeof term === 'string' && !!term.trim()).slice(0, 100)
    }
  } catch (e) {
    console.error('LocalStorage load error:', e)
  }

  if (typeof window !== 'undefined') {
    isMobileScreen.value = window.innerWidth < 768
    window.addEventListener('resize', () => {
      isMobileScreen.value = window.innerWidth < 768
      syncFloatSearch()
    }, { passive: true })
    applyUrlState()
    nextTick(() => applyUrlState())
    const savedView = localStorage.getItem('omc_view')
    if (savedView === 'list') compactRows.value = true
    else if (savedView === 'cards') compactRows.value = false
    window.addEventListener('popstate', () => applyUrlState(), listenerOptions)
    window.addEventListener('scroll', syncFloatSearch, { passive: true, signal: workspaceListeners.signal })
    syncFloatSearch()
  }

  // Let deep-link route state mount before the freshness fetch competes for browser resources.
  freshnessTimer = setTimeout(() => startDatasetWatch(), 0)

  // Close menus on outside click & escape key
  window.addEventListener('click', (e: MouseEvent) => {
    const target = e.target as HTMLElement
    if (!target.closest('.field-dropdown-container')) {
      showFieldMenu.value = false
    }
    if (!target.closest('.workspace-transfer')) document.querySelector('.workspace-transfer')?.removeAttribute('open')
  }, listenerOptions)

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeSharedGroupModal()
      showBulkModal.value = false
      showHistoryModal.value = false
      showShipperModal.value = false
      showFieldMenu.value = false
      document.querySelector('.workspace-transfer')?.removeAttribute('open')
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (showBulkModal.value || showSharedGroupModal.value || showShipperModal.value || showHistoryModal.value || showLists.value || showFieldMenu.value) return
    const field = document.querySelector<HTMLInputElement>('input.search-query')
    if (!field) return
    const editing = e.key === 'Backspace' || e.key === 'Delete'
    if (!editing && e.key.length !== 1) return
    if (editing) {
      e.preventDefault()
      query.value = query.value.slice(0, -1)
    }
    field.focus()
    if (!editing) return
    requestAnimationFrame(() => {
      const end = field.value.length
      field.setSelectionRange(end, end)
    })
  }, listenerOptions)

  if (import.meta.env.PROD && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(siteUrl('sw.js')).catch((err) => console.warn('Service worker registration failed:', err))
  }
})

// Real-time as-you-type search with debouncing and sequence tracking
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null
let currentSearchSeq = 0

watch(query, (newVal) => {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }

  const clean = newVal.trim()
  // A deep link may select a numeric field, but a new text query must not
  // silently search only the numeric column. Explicit numeric scopes still work.
  if ((searchField.value === 'dot' || searchField.value === 'mc') && clean && /[^\d\s]/.test(clean)) {
    searchField.value = 'all'
  }
  if (clean === '') {
    clearSearch()
    return
  }

  // If user has typed at least 2 characters or numbers, trigger real-time search after short 250ms debounce
  if (clean.length >= 2) {
    searchDebounceTimer = setTimeout(() => {
      handleSearch(undefined, true)
    }, 250)
  }
})

function clearSearch(skipUrl = false) {
  currentSearchSeq++
  loading.value = false
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  query.value = ''
  searchField.value = 'all'
  searchWidenedFrom.value = null
  searched.value = false
  results.value = []
  errorMessage.value = null
  if (!skipUrl) {
    lastLookup = lookupKey({})
    updateUrlParams({ q: null, dot: null, dots: null, group: null, key: null, tab: null, list: null })
  }
}

function saveHistory(term: string) {
  const clean = term.trim()
  if (!clean) return
  recentSearches.value = [clean, ...recentSearches.value.filter(s => s.toLowerCase() !== clean.toLowerCase())].slice(0, 100)
  try {
    localStorage.setItem('omc_history', JSON.stringify(recentSearches.value))
  } catch (e) {}
}

function removeSearchHistoryItem(term: string) {
  recentSearches.value = recentSearches.value.filter(s => s.toLowerCase() !== term.toLowerCase())
  try {
    localStorage.setItem('omc_history', JSON.stringify(recentSearches.value))
  } catch (e) {}
}

function clearHistory() {
  recentSearches.value = []
  try { localStorage.removeItem('omc_history') } catch (e) {}
  showHistoryModal.value = false
}

const filteredHistorySearches = computed(() => {
  const q = historySearchFilter.value.trim().toLowerCase()
  if (!q) return recentSearches.value
  return recentSearches.value.filter(s => s.toLowerCase().includes(q))
})

function listHas(dot: number): boolean {
  return !!selectedList.value?.dots.includes(dot)
}

function toggleFavorite(c: CarrierSearchResult) {
  const list = selectedList.value
  if (!list) return
  const previousDots = list.dots
  const nextDots = previousDots.includes(c.dot)
    ? previousDots.filter(dot => dot !== c.dot)
    : [c.dot, ...previousDots]
  if (nextDots.length > MAX_DOTS_PER_LIST) {
    errorMessage.value = `A list can contain at most ${MAX_DOTS_PER_LIST.toLocaleString()} USDOTs.`
    return
  }
  list.dots = nextDots
  if (!persistLists()) list.dots = previousDots
  if (activeTab.value === 'favorites') void loadSelectedList()
}

function addList() {
  if (listFile.value.lists.length >= MAX_CARRIER_LISTS) {
    errorMessage.value = `You can create at most ${MAX_CARRIER_LISTS} lists.`
    return
  }
  const list = createCarrierList(newListName.value, newListDescription.value)
  listFile.value.lists.push(list)
  if (!persistLists()) {
    listFile.value.lists.pop()
    return
  }
  selectedListId.value = list.id
  newListName.value = ''
  newListDescription.value = ''
  void showTab('favorites')
}

function selectList(id: string) {
  selectedListId.value = id
  showLists.value = false
  void showTab('favorites')
}

const activeFiltersCount = computed(() => {
  let count = 0
  if (searchField.value !== 'all') count++
  count += selectedStates.value.length
  if (selectedCity.value.trim()) count++
  if (minTrucks.value && minTrucks.value > 0) count++
  if (maxTrucks.value && maxTrucks.value > 0) count++
  if (authorityFilter.value) count++
  if (hazmatOnFile.value) count++
  if (oosOnFile.value) count++
  return count
})

function currentFilters(): SearchFilters {
  return {
    searchField: searchField.value,
    state: selectedStates.value,
    city: selectedCity.value,
    minTrucks: minTrucks.value,
    maxTrucks: maxTrucks.value,
    authority: authorityFilter.value || undefined,
    hazmatOnFile: hazmatOnFile.value || undefined,
    oosOnFile: oosOnFile.value || undefined
  }
}

function syncFloatSearch() {
  const stack = document.querySelector('.search-stack')
  const workspace = document.querySelector('.carrier-workspace')
  if (stack instanceof HTMLElement && workspace instanceof HTMLElement) {
    workspace.style.setProperty('--search-stack-h', `${Math.ceil(stack.getBoundingClientRect().height)}px`)
  }
  floatSearch.value = false
}

watch(showFilters, () => nextTick(() => syncFloatSearch()))

function toggleState(st: string) {
  const i = selectedStates.value.indexOf(st)
  if (i === -1) selectedStates.value = [...selectedStates.value, st]
  else selectedStates.value = selectedStates.value.filter(s => s !== st)
}
function clearStateSelection() {
  selectedStates.value = []
}

function clearFilters() {
  searchField.value = 'all'
  selectedStates.value = []
  selectedCity.value = ''
  minTrucks.value = undefined
  maxTrucks.value = undefined
  authorityFilter.value = ''
  hazmatOnFile.value = false
  oosOnFile.value = false
  if (searched.value) handleSearch()
}

// Search handler with real-time progressive streaming and stale response prevention
async function handleSearch(overrideQuery?: string, isAuto = false) {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  if (overrideQuery !== undefined) query.value = overrideQuery
  if ((searchField.value === 'dot' || searchField.value === 'mc') && /[^\d\s]/.test(query.value.trim())) {
    searchField.value = 'all'
  }

  const listedDots = query.value.split(/[\s,]+/).map(s => s.trim()).filter(s => /^\d+$/.test(s))
  const queryIsDotList = listedDots.length >= 2 && query.value.trim().split(/[\s,]+/).length === listedDots.length
  if (queryIsDotList) {
    const dots = listedDots.slice(0, 100).join(',')
    lastLookup = lookupKey({ dots })
    showSharedGroupModal.value = false
    updateUrlParams({ q: null, dot: null, dots, group: null, key: null, tab: null, list: null })
    void openDotList(listedDots.slice(0, 100))
    return
  }

  if (!query.value.trim() && activeFiltersCount.value === 0) {
    clearSearch()
    errorMessage.value = 'Type an email, company name, USDOT or MC number to search — or use Bulk Paste for lists.'
    return
  }

  const thisSeq = ++currentSearchSeq
  loading.value = true
  searched.value = true
  activeTab.value = 'results'
  errorMessage.value = null
  searchTimeMs.value = null
  totalMatchCount.value = null
  searchWidenedFrom.value = null
  currentOffset.value = 0
  const startTime = performance.now()
  results.value = []

  showSharedGroupModal.value = false
  if (query.value.trim()) {
    if (!isAuto) saveHistory(query.value)
    lastLookup = lookupKey({ q: query.value })
    const live = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
    const urlAlready = live?.get('q') === query.value && !live.get('group') && !live.get('key') && !live.get('dot') && !live.get('dots')
    if (!urlAlready) updateUrlParams({ q: query.value, dot: null, dots: null, group: null, key: null, tab: null, list: null })
  }

  const filters = currentFilters()

  // One scan returns both the page and the total match count. Previously this ran
  // countMatchingCarriers() and searchCarriers() as two separate full scans of the
  // same seven text columns on every search.
  try {
    const onEarly = (earlyBatch: CarrierSearchResult[]) => {
      if (thisSeq === currentSearchSeq && results.value.length === 0) {
        results.value = earlyBatch
      }
    }
    let outcome = await searchCarriersWithTotal(
      query.value,
      filters,
      PAGE_SIZE,
      0,
      onEarly,
      currentSort()
    )
    // A USDOT/MC/name/phone scope that misses does not keep the query trapped.
    // The same text is searched across all fields. State, city, and fleet filters stay.
    const scopedField = filters.searchField || 'all'
    if (thisSeq === currentSearchSeq && outcome.rows.length === 0 && scopedField !== 'all' && scopedField !== 'vehicle') {
      outcome = await searchCarriersWithTotal(
        query.value,
        { ...filters, searchField: 'all' },
        PAGE_SIZE,
        0,
        onEarly,
        currentSort()
      )
      if (thisSeq === currentSearchSeq) {
        searchWidenedFrom.value = scopedField
        if (outcome.rows.length > 0) searchField.value = 'all'
      }
    }
    if (thisSeq === currentSearchSeq) {
      totalMatchCount.value = outcome.total
      results.value = outcome.rows
      searchTimeMs.value = Math.round(performance.now() - startTime)
      hasMoreResults.value = outcome.rows.length === PAGE_SIZE
    }
  } catch (err: any) {
    if (thisSeq === currentSearchSeq) {
      errorMessage.value = err?.message || String(err)
    }
  } finally {
    if (thisSeq === currentSearchSeq) {
      loading.value = false
    }
  }
}

// Batch Paste Lookup
async function handleBulkImport() {
  if (!bulkInputText.value.trim()) return
  bulkLoading.value = true
  errorMessage.value = null
  try {
    const items = bulkInputText.value
      .split(/[\n,\s]+/)
      .map(s => s.trim())
      .filter(Boolean)

    const matches = await batchLookupCarriers(items)
    results.value = matches
    searched.value = true
    activeTab.value = 'results'
    showBulkModal.value = false
    bulkInputText.value = ''
    if (matches.length === 0) {
      errorMessage.value = `None of the ${items.length} identifiers were found in the database. Ensure you use valid USDOT or MC numbers.`
    }
  } catch (err: any) {
    errorMessage.value = err?.message || String(err)
  } finally {
    bulkLoading.value = false
  }
}

function toggleExpand(dot: number) {
  expandedDot.value = expandedDot.value === dot ? null : dot
}

// Export EVERY carrier matching the current query, not just the rows loaded so far.
// The paged table shows 50 at a time; a broker exporting "the search" expects the
// whole match set. Fetched in pages straight from DuckDB so it stays memory-safe.
const exportAllBusy = ref(false)
const exportAllProgress = ref(0)
async function exportAllMatchesToCsv() {
  if (exportAllBusy.value) return
  exportAllBusy.value = true
  exportAllProgress.value = 0
  try {
    const filters = currentFilters()
    // Hard ceiling on what one export may materialise in the browser.
    // At ~1.3 KB per carrier (53 columns), 100k rows is ~131 MB of live JS objects
    // and 876k (a query like "LLC") would be ~1.1 GB and crash the tab. The cap is
    // explicit and surfaced to the user instead of silently truncating.
    const EXPORT_MAX_ROWS = 50_000
    const wanted = totalMatchCount.value ?? 0
    if (wanted > EXPORT_MAX_ROWS) {
      const ok = window.confirm(
        `${wanted.toLocaleString()} carriers match, but a browser export is capped at ` +
        `${EXPORT_MAX_ROWS.toLocaleString()} rows (~66 MB) to avoid crashing the tab.\n\n` +
        `Export the first ${EXPORT_MAX_ROWS.toLocaleString()}? Narrow the search (state chips, ` +
        `city, power units) to get a complete file.`
      )
      if (!ok) return
    }

    const all: CarrierSearchResult[] = []
    const chunk = 1000
    for (let off = 0; off < EXPORT_MAX_ROWS; off += chunk) {
      const take = Math.min(chunk, EXPORT_MAX_ROWS - all.length)
      const page = await searchCarriers(query.value, filters, take, off, undefined, currentSort())
      all.push(...page)
      if (page.length < take) break
      exportAllProgress.value = all.length
    }
    if (all.length === 0) return
    exportTableToCsv(all, wanted > EXPORT_MAX_ROWS ? 'search-results-first-50k' : 'search-results-all')
  } catch (err: any) {
    errorMessage.value = err?.message || String(err)
  } finally {
    exportAllBusy.value = false
  }
}

// Export Table as CSV
function exportTableToCsv(dataset: CarrierSearchResult[], filename: string) {
  if (dataset.length === 0) return
  const headers = [
    // Identification
    'USDOT', 'MC Number', 'Company Name', 'DBA',
    // Status
    'Operating Status', 'Allowed To Operate', 'MCS-150 Outdated', 'Operation Type',
    'OOS Order Date', 'OOS Reason', 'Past OOS Rescinded', 'Authority Orders (History)',
    // Physical Address
    'Physical Street', 'City', 'State', 'ZIP', 'Country',
    // Contact
    'Phone', 'Email',
    // Officers
    'Officer 1', 'Officer 2',
    // Fleet
    'Power Units (Tractors)', 'Straight Trucks', 'Buses', 'Total Drivers', 'CDL Drivers', 'Intrastate Drivers',
    'Carrier/Shipper Flags', 'Business Org Type',
    // Registration Dates
    'Last MCS150 Date', 'Added Date',
    // Safety Rating & Review
    'Safety Rating', 'Safety Rating Date', 'Review Date', 'Review Type',
    // Cargo Types
    'Hazmat Indicator', 'General Freight',
    // Authority
    'Common Authority', 'Contract Authority', 'Broker Authority',
    // Insurance
    'BIPD On File', 'BIPD Required', 'BIPD Required Amount',
    'Bond On File', 'Bond Required',
    'Cargo On File', 'Cargo Required',
    // 24-Month Safety Activity
    'Inspections (24M)', 'Violations (24M)', 'Driver Inspections', 'Vehicle Inspections', 'Hazmat Inspections',
    'Driver OOS Count', 'Vehicle OOS Count', 'Hazmat OOS Count',
    // Rates are our arithmetic on federal counts; the national-average columns were
    // removed because those figures are a hard-coded 2009-2010 constant, not a
    // federal value in the published dataset.
    'Driver OOS %', 'Vehicle OOS %', 'Hazmat OOS %',
    'Crashes (24M)', 'Fatal Crashes', 'Injury Crashes', 'Towaway Crashes',
    'Last Inspection Date', 'Last Crash Date'
  ]

  const rows = dataset.map(c => [
    c.dot,
    c.mc || '',
    `"${(c.name || '').replace(/"/g, '""')}"`,
    `"${(c.dba || '').replace(/"/g, '""')}"`,
    c.status || '',
    (() => {
      const v = getVerification(c.dot)
      if (v?.allowedToOperate === 'Y') return 'Allowed (Official)'
      if (v?.allowedToOperate === 'N') return 'Not Allowed (Official)'
      return 'Unverified'
    })(),
    c.mcs150_outdated || 'N',
    `"${(c.op_type || '').replace(/"/g, '""')}"`,
    c.oos_date || '',
    `"${(c.oos_reason || '').replace(/"/g, '""')}"`,
    c.oos_rescinded_date || '',
    c.auth_revocations ?? 0,
    `"${(c.street || '').replace(/"/g, '""')}"`,
    `"${(c.city || '').replace(/"/g, '""')}"`,
    c.st || '',
    c.zip || '',
    `"${(c.country || '').replace(/"/g, '""')}"`,
    c.phone || '',
    `"${(c.email || '').replace(/"/g, '""')}"`,
    `"${(c.officer_1 || '').replace(/"/g, '""')}"`,
    `"${(c.officer_2 || '').replace(/"/g, '""')}"`,
    c.power_units || 0,
    c.truck_units || 0,
    c.bus_units ?? '',
    c.drivers || 0,
    c.total_cdl || 0,
    c.intrastate_drivers ?? '',
    `"${(c.carship || '').replace(/"/g, '""')}"`,
    `"${(c.business_org_desc || '').replace(/"/g, '""')}"`,
    c.mcs150_date || '',
    c.add_date || '',
    c.safety_rating || '',
    c.safety_rating_date || '',
    c.review_date || '',
    `"${(c.review_type || '').replace(/"/g, '""')}"`,
    // Raw federal values. A truthiness test here wrote 'Y' for the 2,093,355
    // carriers whose HM_IND is 'N' (the string 'N' is truthy in JS), and turned
    // the 1,100,776 absent CRGO_GENFREIGHT values into a negative 'N'. See
    // flagRaw/flagLabel in useFieldLabels.
    flagRaw(c.hazmat_indicator),
    flagRaw(c.general_freight),
    c.common_auth || '',
    c.contract_auth || '',
    c.broker_auth || '',
    flagRaw(c.bipd_on_file),
    c.bipd_required || '',
    c.bipd_required_amount ? `$${c.bipd_required_amount}k` : 'None',
    flagRaw(c.bond_on_file),
    c.bond_required || '',
    flagRaw(c.cargo_on_file),
    c.cargo_required || '',
    c.insp_total || 0,
    c.viol_total || 0,
    c.driver_insp || 0,
    c.vehicle_insp || 0,
    c.hazmat_insp || 0,
    c.driver_oos || 0,
    c.vehicle_oos || 0,
    c.hazmat_oos || 0,
    // A rate needs a denominator. With zero inspections the pipeline writes 0.0,
    // which is not "no OOS findings" — it is "no inspections to measure". 34,795
    // safety rows have driver_insp = 0 (plus 1,655,175 carriers with no safety
    // row at all, whose fields default to 0 upstream). Exporting `0` told a
    // spreadsheet reader those carriers had a perfect OOS record.
    oosRate(c.driver_oos_rate, c.driver_insp),
    oosRate(c.vehicle_oos_rate, c.vehicle_insp),
    oosRate(c.hazmat_oos_rate, c.hazmat_insp),
    c.crash_total || 0,
    c.crash_fatal || 0,
    c.crash_injury || 0,
    c.crash_tow || 0,
    c.last_insp_date || '',
    c.last_crash_date || ''
  ])

  const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.setAttribute('href', url)
  link.setAttribute('download', `${filename}-${new Date().toISOString().slice(0, 10)}.csv`)
  link.click()
  URL.revokeObjectURL(url)
}

function exportWatchlistJson() {
  const blob = new Blob([JSON.stringify(listFile.value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `transparentdot-watchlist-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  URL.revokeObjectURL(url)
}

function importWatchlistJson(event: Event) {
  const input = event.target as HTMLInputElement
  if (!input.files || input.files.length === 0) return
  const file = input.files[0]
  if (!file) return
  if (file.size > MAX_CARRIER_LIST_IMPORT_BYTES) {
    alert(`List file is too large (maximum ${Math.floor(MAX_CARRIER_LIST_IMPORT_BYTES / 1_000_000)} MB)`)
    input.value = ''
    return
  }
  const reader = new FileReader()
  reader.onload = (e) => {
    try {
      const data = parseCarrierListFile(e.target?.result as string)
      if (data) {
        const ids = new Set(listFile.value.lists.map(list => list.id))
        const freshLists = data.lists.filter(list => !ids.has(list.id))
        if (listFile.value.lists.length + freshLists.length > MAX_CARRIER_LISTS) {
          errorMessage.value = `Import exceeds the ${MAX_CARRIER_LISTS}-list limit.`
          return
        }
        const previous = listFile.value.lists
        listFile.value.lists.push(...freshLists)
        if (!persistLists()) {
          listFile.value.lists = previous
          return
        }
        void loadSelectedList()
      } else {
        alert('Invalid JSON file format or list data')
      }
    } catch (err) {
      alert('Invalid JSON file format')
    }
  }
  reader.readAsText(file)
}

async function copyCarrierJson(c: CarrierSearchResult) {
  copiedJson.value = null
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    await navigator.clipboard.writeText(JSON.stringify(c, null, 2))
    copiedJson.value = c.dot
    setTimeout(() => copiedJson.value = null, 2000)
  } catch (error) {
    errorMessage.value = `Could not copy carrier JSON: ${error instanceof Error ? error.message : String(error)}`
  }
}

async function copyShareLink(dot?: number) {
  if (typeof window === 'undefined') return
  copiedShareUrl.value = false
  try {
    const url = new URL(siteUrl(''))
    if (dot) url.searchParams.set('dot', String(dot))
    else if (query.value) url.searchParams.set('q', query.value)
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    await navigator.clipboard.writeText(url.toString())
    copiedShareUrl.value = true
    setTimeout(() => copiedShareUrl.value = false, 2000)
  } catch (error) {
    errorMessage.value = `Could not copy share link: ${error instanceof Error ? error.message : String(error)}`
  }
}

function updateUrlParams(params: { dot?: string | null; q?: string | null; dots?: string | null; group?: string | null; key?: string | null; tab?: string | null; list?: string | null }) {
  const query: Record<string, string> = {}
  for (const [name, value] of Object.entries(route.query)) {
    if (typeof value === 'string') query[name] = value
  }
  const apply = (name: string, value: string | null | undefined) => {
    if (value === undefined) return
    if (value) query[name] = value
    else delete query[name]
  }
  apply('dot', params.dot)
  apply('q', params.q)
  apply('dots', params.dots)
  apply('group', params.group)
  apply('key', params.key)
  apply('tab', params.tab)
  apply('list', params.list)
  void router.replace({ query })
}

function showTab(tab: 'results' | 'favorites' | 'changes') {
  activeTab.value = tab
  if (tab === 'favorites') void loadSelectedList()
  updateUrlParams({
    tab: tab === 'results' ? null : (tab === 'favorites' ? 'watchlist' : 'changes'),
    list: tab === 'favorites' ? selectedList.value?.id || null : null
  })
}

async function copyResultsJson() {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    await navigator.clipboard.writeText(JSON.stringify(results.value.length === 1 ? results.value[0] : results.value, null, 2))
  } catch (error) {
    errorMessage.value = `Could not copy results: ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * An OOS rate with no denominator is undefined, not zero.
 *
 * The pipeline emits `0.0` when the inspection count is 0 (`pipeline.py`,
 * build_safety_24mo), and carriers with no safety row at all arrive here with
 * every field defaulted to 0. Writing `0` into a spreadsheet asserts "zero
 * out-of-service findings", which is a claim about a carrier the data does not
 * support. An empty cell is the honest render of "not measured".
 */
function oosRate(rate: number | null | undefined, inspCount: number | null | undefined): string {
  if (!inspCount || inspCount <= 0) return ''
  if (rate === null || rate === undefined) return ''
  return String(rate)
}

function highlightMatch(text: string | number | null | undefined): string {
  return highlightCarrierText(text, query.value)
}

// Results arrive already ordered by SQL. The watchlist stays client-sorted because
// it is a browser-local list that never goes through DuckDB.
const displayedCarriers = computed(() => {
  const base = activeTab.value === 'favorites' ? listCarriers.value : results.value
  if (!sortColumn.value || activeTab.value !== 'favorites') return base

  const col = sortColumn.value
  const dir = sortDirection.value === 'asc' ? 1 : -1

  return [...base].sort((a, b) => {
    if (col === 'carrier') {
      return (a.name || '').localeCompare(b.name || '') * dir
    } else if (col === 'dot') {
      return ((a.dot || 0) - (b.dot || 0)) * dir
    } else if (col === 'mc') {
      return ((a.mc || 0) - (b.mc || 0)) * dir
    } else if (col === 'fleet') {
      return ((a.power_units || 0) - (b.power_units || 0)) * dir
    } else if (col === 'drivers') {
      return ((a.drivers || 0) - (b.drivers || 0)) * dir
    } else if (col === 'crash') {
      return ((a.crash_total || 0) - (b.crash_total || 0)) * dir
    }
    return 0
  })
})

async function loadMoreCarriers() {
  if (loadingMore.value || !hasMoreResults.value) return
  loadingMore.value = true
  const nextOffset = currentOffset.value + PAGE_SIZE

  const filters = currentFilters()

  try {
    const moreRows = await searchCarriers(query.value, filters, PAGE_SIZE, nextOffset, undefined, currentSort())
    if (moreRows.length > 0) {
      results.value = [...results.value, ...moreRows]
      currentOffset.value = nextOffset
      hasMoreResults.value = moreRows.length === PAGE_SIZE
    } else {
      hasMoreResults.value = false
    }
  } catch (err: any) {
    console.error('Failed to load more carriers:', err)
  } finally {
    loadingMore.value = false
  }
}

</script>

<template>
  <div class="carrier-workspace text-slate-800 font-sans antialiased">
    <!-- Header -->
    <!-- Direct JSON Viewer Mode (triggered by ?format=json or ?json=true) -->
    <div v-if="isJsonMode" class="max-w-[98%] mx-auto px-3 py-4 space-y-3 font-mono">
      <div class="bg-slate-900 text-slate-100 rounded-2xl p-4 shadow-xl border border-slate-800">
        <div class="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-emerald-500"></span>
            <span class="text-xs font-bold text-slate-300">TransparentDOT Raw JSON Response (DuckDB-Wasm Client)</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-sans">0 servers · $0 cost</span>
          </div>
          <div class="flex items-center gap-2">
            <button
              @click="isJsonMode = false"
              class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-sans font-medium transition cursor-pointer"
            >
              Switch to Table View
            </button>
            <button
              @click="copyResultsJson"
              class="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-sans font-medium transition cursor-pointer"
            >
              Copy JSON
            </button>
          </div>
        </div>
        <div v-if="loading" class="text-xs text-slate-400 animate-pulse py-8 text-center font-sans">
          Querying 2.25M records in browser WebAssembly...
        </div>
        <pre v-else class="text-xs leading-relaxed overflow-x-auto text-emerald-400 max-h-[80vh] p-2 bg-slate-950/60 rounded-xl select-all">{{ JSON.stringify(results.length === 1 ? results[0] : results, null, 2) }}</pre>
      </div>
    </div>

    <main v-else class="max-w-[98%] mx-auto px-3 pt-2 pb-4 space-y-2">
      <!-- Error Message Banner -->
      <div v-if="errorMessage" class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
        <AlertCircle class="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        <div class="flex-1 font-mono">{{ errorMessage }}</div>
        <button @click="errorMessage = null" aria-label="Dismiss search error" class="text-rose-400 hover:text-rose-600 cursor-pointer"><X class="w-4 h-4" /></button>
      </div>

      <!-- BULK PASTE MODAL -->
      <div v-if="showLists" class="fixed inset-0 bg-slate-900/40 flex items-center justify-center z-50 p-4" @click.self="showLists = false">
        <div class="w-full max-w-md bg-white rounded-xl border border-slate-200 p-4 space-y-3" role="dialog" aria-label="Carrier lists">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-bold text-slate-900">Lists</h2>
            <button type="button" class="text-xs text-slate-500" @click="showLists = false">Close</button>
          </div>
          <button v-for="list in listFile.lists" :key="list.id" type="button" class="w-full text-left px-2 py-1.5 rounded border text-xs" :class="list.id === selectedListId ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200'" @click="selectList(list.id)">
            <strong>{{ list.name }}</strong> ({{ list.dots.length }})
            <span v-if="list.description" class="block text-[11px] text-slate-500 font-normal">{{ list.description }}</span>
          </button>
          <form class="flex flex-col gap-1.5" @submit.prevent="addList(); showLists = false">
            <input v-model="newListName" aria-label="New list title" placeholder="List title" class="px-2 py-1.5 text-xs border border-slate-200 rounded" />
            <input v-model="newListDescription" aria-label="New list description" placeholder="What this list is for" class="px-2 py-1.5 text-xs border border-slate-200 rounded" />
            <button type="submit" class="px-2 py-1.5 text-xs rounded bg-emerald-700 text-white font-semibold">Create list</button>
          </form>
        </div>
      </div>
      <div v-if="showBulkModal" @click.self="showBulkModal = false" class="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
        <div class="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full p-5 space-y-4 animate-in fade-in zoom-in-95 duration-100">
          <div class="flex items-center justify-between border-b border-slate-100 pb-3">
            <div class="flex items-center gap-2">
              <ClipboardList class="w-5 h-5 text-emerald-600" />
              <h3 class="font-bold text-slate-900 text-base">Bulk MC / USDOT Inspection</h3>
            </div>
            <button @click="showBulkModal = false" aria-label="Close bulk lookup" class="text-slate-400 hover:text-slate-600 cursor-pointer"><X class="w-5 h-5" /></button>
          </div>

          <p class="text-xs text-slate-500">
            Paste a list of USDOT or MC numbers separated by spaces, commas, or new lines. We resolve all fields directly in browser WebAssembly.
          </p>

          <textarea
            aria-label="USDOT or MC numbers for bulk lookup"
            name="bulk-lookup"
            autocomplete="off"
            spellcheck="false"
            v-model="bulkInputText"
            rows="6"
            placeholder="e.g.&#10;53467&#10;MC138328&#10;2233855&#10;3638846"
            class="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          ></textarea>

            <div class="flex justify-end gap-2 pt-2">
            <button @click="showBulkModal = false" class="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer">Cancel</button>
            <button
              @click="handleBulkImport"
              :disabled="bulkLoading || !bulkInputText.trim()"
              class="px-5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition shadow-xs flex items-center gap-2 cursor-pointer"
            >
              <span v-if="bulkLoading" class="animate-spin inline-block w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full"></span>
              Inspect {{ bulkInputText.split(/[\n,\s]+/).filter(Boolean).length }} Carriers
            </button>
          </div>
        </div>
      </div>

      <!-- RECENT SEARCHES HISTORY MODAL (LAST 100 SEARCHES) -->
      <div
        v-if="showHistoryModal"
        @click.self="showHistoryModal = false"
        class="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center z-50 p-3 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-modal-title"
      >
        <div class="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-xl w-full max-h-[85vh] flex flex-col animate-in fade-in zoom-in-95 duration-100 overflow-hidden">
          <!-- Modal Header -->
          <div class="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/50">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-lg bg-emerald-100/80 text-emerald-800 flex items-center justify-center shrink-0">
                <History class="w-4 h-4" />
              </div>
              <div>
                <h3 id="history-modal-title" class="font-bold text-slate-900 text-sm sm:text-base leading-tight">Search History</h3>
                <p class="text-[11px] text-slate-500">Stored privately in your browser (last {{ recentSearches.length }} queries)</p>
              </div>
            </div>
            <button
              @click="showHistoryModal = false"
              aria-label="Close search history"
              class="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 cursor-pointer transition"
            >
              <X class="w-5 h-5" />
            </button>
          </div>

          <!-- Filter Search in History -->
          <div class="p-3 sm:px-5 border-b border-slate-100 flex items-center gap-2 bg-white">
            <Search class="w-4 h-4 text-slate-400 shrink-0" />
            <input
              v-model="historySearchFilter"
              type="text"
              name="history-filter"
              autocomplete="off"
              placeholder="Filter your recent searches..."
              class="w-full text-xs bg-transparent border-0 focus:outline-none text-slate-800 placeholder-slate-400 py-1"
              autofocus
            />
            <button
              v-if="historySearchFilter"
              @click="historySearchFilter = ''"
              class="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              title="Clear filter"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </div>

          <!-- History Queries List -->
          <div class="flex-1 overflow-y-auto p-3 sm:p-5 space-y-1 divide-y divide-slate-100">
            <div v-if="filteredHistorySearches.length === 0" class="py-8 text-center text-xs text-slate-400">
              No matching search terms found.
            </div>
            <div
              v-for="(term, idx) in filteredHistorySearches"
              :key="term"
              class="pt-1.5 first:pt-0 flex items-center justify-between gap-2 group hover:bg-slate-50/80 px-2.5 py-1.5 rounded-lg transition"
            >
              <button
                type="button"
                @click="handleSearch(term); showHistoryModal = false"
                class="flex-1 text-left text-xs font-medium text-slate-800 hover:text-emerald-700 flex items-center gap-2 truncate cursor-pointer"
                :title="`Search again: ${term}`"
              >
                <span class="text-[10px] font-mono text-slate-400 w-5 shrink-0 text-right">{{ idx + 1 }}.</span>
                <span class="truncate">{{ term }}</span>
              </button>
              <button
                type="button"
                @click="removeSearchHistoryItem(term)"
                class="opacity-0 group-hover:opacity-100 text-slate-300 hover:text-rose-600 transition p-1 rounded cursor-pointer shrink-0"
                title="Remove from history"
                aria-label="Remove item"
              >
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <!-- Modal Footer with Clear All -->
          <div class="p-3 sm:px-5 border-t border-slate-100 flex items-center justify-between text-xs bg-slate-50/50">
            <button
              v-if="recentSearches.length > 0"
              type="button"
              @click="clearHistory"
              class="text-rose-600 hover:text-rose-700 font-semibold flex items-center gap-1.5 cursor-pointer transition text-[11px]"
            >
              <Trash2 class="w-3.5 h-3.5" />
              <span>Clear Entire History</span>
            </button>
            <div v-else></div>
            <button
              type="button"
              @click="showHistoryModal = false"
              class="px-4 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer text-xs transition"
            >
              Close
            </button>
          </div>
        </div>
      </div>

      <!-- SHARED CARRIER GROUP DRILLDOWN MODAL -->
      <div
        v-if="showSharedGroupModal"
        @click.self="closeSharedGroupModal"
        class="shared-insight-overlay fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        style="z-index: 100"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shared-insight-title"
        @keydown.esc.stop="closeSharedGroupModal"
      >
        <div class="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col animate-in fade-in zoom-in-95 duration-100">
          <!-- Modal Header -->
          <div class="p-4 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-3">
            <div>
              <div class="flex items-center gap-2">
                <component
                  :is="sharedGroupType === 'phone' ? Phone : (sharedGroupType === 'email' ? Mail : MapPin)"
                  class="w-5 h-5 text-emerald-600"
                />
                <h2 id="shared-insight-title" class="font-bold text-slate-900 text-base">
                  Shared {{ sharedGroupType === 'phone' ? 'Phone' : (sharedGroupType === 'email' ? 'Email' : 'Address') }} Group
                </h2>
              </div>
              <p class="text-xs font-mono font-medium text-slate-700 mt-1 break-all">
                {{ sharedGroupKey }}
              </p>
              <div class="text-[11px] text-slate-500 mt-1 leading-snug">
                Snapshot count reflects distinct active USDOT registrations sharing this {{ sharedGroupType }}. Shared contact details do not imply affiliation, common ownership, or fraud.
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                @click="searchGroupInMainList"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition cursor-pointer"
                title="Transfer this search query to the main carrier list"
              >
                <Search class="w-3.5 h-3.5" />
                <span>Full Search in Main</span>
              </button>
              <button
                @click="closeSharedGroupModal"
                class="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
                aria-label="Close modal"
              >
                <X class="w-5 h-5" />
              </button>
            </div>
          </div>

          <!-- Modal Body -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5">
            <div v-if="sharedGroupError" class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <div class="font-bold flex items-center gap-1.5">
                <AlertCircle class="w-4 h-4 text-rose-600" /> Error Loading Group
              </div>
              <div class="mt-1">{{ sharedGroupError }}</div>
            </div>

            <div v-else-if="sharedGroupLoading && sharedGroupCarriers.length === 0" class="py-12 text-center text-slate-500 text-xs">
              <RefreshCw class="w-6 h-6 animate-spin mx-auto text-emerald-600 mb-2" />
              Scanning dataset for distinct active registrations…
            </div>

            <div v-else-if="sharedGroupCarriers.length === 0" class="py-10 text-center text-slate-500 text-xs">
              No active carriers found matching this key in the current snapshot.
            </div>

            <div v-else class="border border-slate-200 rounded-xl overflow-hidden">
              <table class="w-full text-left text-xs border-collapse">
                <thead class="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600 text-[11px] uppercase tracking-wider">
                  <tr>
                    <th class="py-2 px-3">Carrier Name</th>
                    <th class="py-2 px-3 font-mono">USDOT</th>
                    <th class="py-2 px-2.5">State</th>
                    <th class="py-2 px-3 text-right">Links</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr
                    v-for="car in sharedGroupCarriers"
                    :key="car.dot"
                    class="hover:bg-slate-50 transition"
                  >
                    <td class="py-2 px-3 max-w-[220px]">
                      <div class="font-bold text-slate-900 truncate" :title="car.name">{{ car.name }}</div>
                      <div v-if="car.dba" class="text-[10px] text-slate-500 italic truncate" :title="car.dba">DBA: {{ car.dba }}</div>
                    </td>
                    <td class="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                      {{ car.dot }}
                    </td>
                    <td class="py-2 px-2.5 whitespace-nowrap">
                      <span class="font-semibold text-slate-700">{{ car.st || 'US' }}</span>
                    </td>
                    <td class="py-2 px-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        @click="inspectCarrierFromModal(car)"
                        class="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 no-underline cursor-pointer"
                        title="Inspect main details in search table"
                      >
                        <Search class="w-3 h-3" /> Detail
                      </button>
                      <a
                        :href="`https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=${car.dot}`"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 no-underline"
                        title="Open authoritative SAFER record on FMCSA"
                      >
                        <ExternalLink class="w-3 h-3" /> SAFER
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- Modal Footer: Total count and Load next 50 -->
          <div class="p-3 sm:p-4 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div class="text-slate-600 font-medium">
              Showing <strong class="text-slate-900 font-mono">{{ sharedGroupCarriers.length }}</strong> of
              <strong class="text-slate-900 font-mono">{{ sharedGroupTotal }}</strong> active USDOT registrations
            </div>
            <div>
              <button
                v-if="sharedGroupCarriers.length < sharedGroupTotal"
                type="button"
                :disabled="sharedGroupLoadingMore"
                @click="loadNextSharedGroup"
                class="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs disabled:opacity-50 transition cursor-pointer flex items-center gap-1.5"
              >
                <RefreshCw v-if="sharedGroupLoadingMore" class="w-3 h-3 animate-spin" />
                <span>{{ sharedGroupLoadingMore ? 'Loading next 50...' : 'Load Next 50' }}</span>
              </button>
              <span v-else-if="sharedGroupCarriers.length > 0" class="text-slate-400 italic text-[11px]">
                All group records loaded
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- OBSERVED SHIPPER NETWORK DRILLDOWN MODAL -->
      <div
        v-if="showShipperModal"
        @click.self="showShipperModal = false"
        class="shared-insight-overlay fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        style="z-index: 100"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shipper-modal-title"
        @keydown.esc.stop="showShipperModal = false"
      >
        <div class="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col animate-in fade-in zoom-in-95 duration-100">
          <!-- Modal Header -->
          <div class="p-4 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-3 bg-slate-50/50">
            <div>
              <div class="flex items-center gap-2">
                <Building2 class="w-5 h-5 text-indigo-600" />
                <h2 id="shipper-modal-title" class="font-bold text-slate-900 text-base">
                  Carriers Hauling for {{ selectedShipperName }}
                </h2>
              </div>
              <div class="text-[11px] text-slate-500 mt-1 leading-snug">
                Verified from <strong>{{ shipperTotalLoads.toLocaleString() }}</strong> bills of lading recorded during state roadside inspections (MCMIS fx4q). Shows distinct motor carriers carrying commercial freight for this shipper.
              </div>
            </div>
            <button
              @click="showShipperModal = false"
              class="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              aria-label="Close modal"
            >
              <X class="w-5 h-5" />
            </button>
          </div>

          <!-- Modal Body -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5">
            <div v-if="shipperError" class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <div class="font-bold flex items-center gap-1.5">
                <AlertCircle class="w-4 h-4 text-rose-600" /> Error Loading Shipper Carriers
              </div>
              <div class="mt-1">{{ shipperError }}</div>
            </div>

            <div v-else-if="shipperLoading" class="py-12 text-center text-slate-500 text-xs font-mono">
              <RefreshCw class="w-6 h-6 animate-spin mx-auto text-indigo-600 mb-2" />
              Scanning 2.85M roadside freight records for {{ selectedShipperName }}…
            </div>

            <div v-else-if="shipperCarriers.length === 0" class="py-10 text-center text-slate-500 text-xs">
              No verified carrier inspections found for this shipper.
            </div>

            <div v-else class="border border-slate-200 rounded-xl overflow-hidden">
              <table class="w-full text-left text-xs border-collapse">
                <thead class="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600 text-[11px] uppercase tracking-wider">
                  <tr>
                    <th class="py-2 px-3">Carrier</th>
                    <th class="py-2 px-3 font-mono">USDOT</th>
                    <th class="py-2 px-2.5">Location</th>
                    <th class="py-2 px-2.5 font-mono text-center">Fleet</th>
                    <th class="py-2 px-3 text-right">Documented Loads</th>
                    <th class="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr
                    v-for="car in shipperCarriers"
                    :key="car.dot"
                    class="hover:bg-slate-50 transition"
                  >
                    <td class="py-2 px-3 max-w-[200px]">
                      <div class="font-bold text-slate-900 truncate" :title="car.name">{{ car.name }}</div>
                      <div v-if="car.dba" class="text-[10px] text-slate-500 italic truncate" :title="car.dba">DBA: {{ car.dba }}</div>
                    </td>
                    <td class="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                      {{ car.dot }}
                      <span v-if="car.mc" class="text-[10px] font-normal text-slate-500 block">MC {{ car.mc }}</span>
                    </td>
                    <td class="py-2 px-2.5 whitespace-nowrap text-slate-700">
                      {{ car.city ? `${car.city}, ` : '' }}<strong>{{ car.st || 'US' }}</strong>
                    </td>
                    <td class="py-2 px-2.5 font-mono text-center whitespace-nowrap text-slate-800 font-medium">
                      {{ car.power_units }} PU
                    </td>
                    <td class="py-2 px-3 text-right whitespace-nowrap">
                      <span class="inline-flex items-center gap-1 font-mono font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200/80 text-[11px]">
                        {{ car.loads }} BOL{{ car.loads > 1 ? 's' : '' }}
                      </span>
                    </td>
                    <td class="py-2 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        @click="showShipperModal = false; navigateToCarrier(car.dot)"
                        class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold text-[11px] border border-emerald-200 cursor-pointer transition"
                        title="Inspect this carrier's full safety and fleet dossier"
                      >
                        <Search class="w-3 h-3 text-emerald-600" /> Inspect
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- Modal Footer -->
          <div class="p-3 sm:p-4 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div class="text-slate-600 font-medium">
              Showing top <strong class="text-slate-900 font-mono">{{ shipperCarriers.length }}</strong> of
              <strong class="text-slate-900 font-mono">{{ shipperTotalCarriers.toLocaleString() }}</strong> distinct motor carriers
            </div>
            <button
              type="button"
              @click="showShipperModal = false"
              class="px-4 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer text-xs transition"
            >
              Close
            </button>
          </div>
        </div>
      </div>

      <!-- Search bar, filters, and the results / watchlist / changes row. Stuck together after a long scroll. -->
      <div
        class="search-stack"
        :class="{ 'is-stuck': floatSearch }"
        :style="floatSearch ? { left: floatBox.left, width: floatBox.width } : undefined"
      >
      <div class="search-dock bg-white rounded-xl shadow-xs border border-slate-200/90 p-1.5">
        <form @submit.prevent="handleSearch()" class="search-toolbar">
          <!-- Unified High-Contrast Search Input Bar -->
          <div class="search-control">
            
            <!-- Custom Modern Dropdown Component -->
            <div class="relative field-dropdown-container shrink-0">
              <button
                type="button"
                @click="showFieldMenu = !showFieldMenu"
                class="flex items-center gap-1.5 px-2.5 py-1.5 h-8 rounded-lg border border-slate-200/90 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition cursor-pointer select-none shadow-xs"
                :title="currentFieldOption.label"
                aria-label="Select search field"
                :aria-expanded="showFieldMenu"
              >
                <component :is="currentFieldOption.icon" class="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <ChevronDown class="w-3 h-3 text-slate-400 shrink-0" />
              </button>

              <!-- Dropdown Menu Popover -->
              <div
                v-if="showFieldMenu"
                class="absolute left-0 top-full mt-2 w-64 bg-white rounded-xl border border-slate-200 shadow-xl z-50 py-1.5 space-y-0.5 animate-in fade-in zoom-in-95 duration-100"
              >
                <div class="px-3 py-1 text-[10px] font-bold uppercase text-slate-400 tracking-wider">Search Target Field</div>
                <button
                  v-for="opt in fieldOptions"
                  :key="opt.value"
                  type="button"
                  @click="selectSearchField(opt.value)"
                  class="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 transition cursor-pointer min-h-[36px]"
                  :class="searchField === opt.value ? 'bg-emerald-50 text-emerald-900 font-bold' : 'text-slate-700'"
                >
                  <component :is="opt.icon" class="w-4 h-4 mt-0.5 shrink-0" :class="searchField === opt.value ? 'text-emerald-600' : 'text-slate-400'" />
                  <div class="flex-1">
                    <div class="text-xs">{{ opt.label }}<span v-if="opt.value === 'vehicle'" class="ml-1.5 text-[9px] font-bold uppercase tracking-wide text-amber-700">Experimental</span></div>
                    <div class="text-[10px] text-slate-500 font-normal leading-tight">{{ opt.hint }}</div>
                  </div>
                  <Check v-if="searchField === opt.value" class="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                </button>
              </div>
            </div>

            <!-- Vertical Divider -->
            <div class="w-px h-5 bg-slate-200/80 shrink-0 hidden sm:block"></div>

            <!-- Search Icon & Real Input -->
            <div class="relative flex-1 flex items-center min-w-0">
              <input
                v-model="query"
                type="text"
                name="carrier-search"
                autocomplete="off"
                spellcheck="false"
                aria-label="Search carriers by anything: DOT, name, phone, VIN, plate, email, MC, officer, or inspection id"
                :placeholder="searchField === 'officer' ? 'Officer name' : (searchField === 'phone' ? 'Phone' : (searchField === 'email' ? 'Email on the census filing' : (searchField === 'dot' ? 'USDOT number' : (searchField === 'mc' ? 'MC number' : (searchField === 'vehicle' ? 'VIN or plate — experimental' : 'Search by anything — DOT, name, phone, VIN, plate')))))"
                class="search-query"
                autofocus
                @keydown.enter.prevent="handleSearch()"
              />
              <span
                v-if="searchTimeMs !== null && !loading && activeTab === 'results' && results.length > 0"
                class="search-hit-count"
                :title="totalMatchCount !== null && totalMatchCount > results.length ? `${results.length.toLocaleString()} shown of ${totalMatchCount.toLocaleString()} matching carriers` : `${results.length.toLocaleString()} matching carriers`"
              >
                {{ results.length.toLocaleString() }}<template v-if="totalMatchCount !== null && totalMatchCount > results.length"> / {{ totalMatchCount.toLocaleString() }}</template>
              </span>
              <span
                v-if="searchTimeMs !== null && !loading"
                class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-medium shrink-0 transition"
                :class="searchTimeMs < 500 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80' : 'bg-slate-100 text-slate-600 border border-slate-200'"
                title="DuckDB-Wasm in-browser query execution time"
              >
                ⚡ {{ searchTimeMs < 1000 ? `${searchTimeMs}ms` : `${(searchTimeMs / 1000).toFixed(2)}s` }}
              </span>

              <button
                v-if="query"
                type="button"
                @click="clearSearch()"
                class="search-clear"
                title="Clear search"
                aria-label="Clear search query"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <!-- Action buttons row on mobile / inline on desktop -->
          <div class="search-actions">
            <!-- Filter Toggle Button -->
            <button
              type="button"
              @click="showFilters = !showFilters"
              class="px-3 py-2 h-10 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
              :class="activeFiltersCount > 0 ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'"
              aria-label="Toggle advanced filters"
              :aria-expanded="showFilters"
              aria-controls="carrier-filters"
              title="Narrow results by state, city or fleet size"
            >
              <SlidersHorizontal class="w-3.5 h-3.5" />
              <span v-if="activeFiltersCount > 0" class="cmd-count">
                {{ activeFiltersCount }}
              </span>
            </button>

            <!-- Search Submit Button -->
            <button
              type="submit"
              :disabled="loading"
              class="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold px-4 py-2 h-10 rounded-xl transition shadow-xs text-xs cursor-pointer flex items-center gap-1.5 select-none"
              title="Search"
              aria-label="Search"
            >
              <span v-if="loading" class="animate-spin inline-block w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full"></span>
              <Search v-else class="w-3.5 h-3.5" />
            </button>
          </div>
        </form>


        <!-- Drawer Filters with Modern Select & Inputs -->
        <div v-if="showFilters" id="carrier-filters" class="filter-bar">
          <div class="state-picks" role="group" aria-label="State or region filter">
            <button type="button" :aria-pressed="selectedStates.length === 0" :class="{ on: selectedStates.length === 0 }" @click="clearStateSelection()">All</button>
            <button v-for="st in STATE_CHIPS" :key="st" type="button" :aria-pressed="selectedStates.includes(st)" :class="{ on: selectedStates.includes(st) }" @click="toggleState(st)">{{ st }}</button>
          </div>
          <label>City
            <input aria-label="City name" v-model="selectedCity" type="text" name="city-filter" autocomplete="off" placeholder="Chicago" />
          </label>
          <label>Min trucks
            <input aria-label="Minimum power units" v-model.number="minTrucks" type="number" min="0" placeholder="5" />
          </label>
          <label>Max trucks
            <input aria-label="Maximum power units" v-model.number="maxTrucks" type="number" min="0" placeholder="100" />
          </label>
          <label>Authority
            <select aria-label="Authority on the census filing" v-model="authorityFilter">
              <option value="">Any</option>
              <option value="any">Any active</option>
              <option value="common">Common</option>
              <option value="contract">Contract</option>
              <option value="broker">Broker</option>
            </select>
          </label>
          <button type="button" class="filter-flag" :class="{ on: hazmatOnFile }" :aria-pressed="hazmatOnFile" @click="hazmatOnFile = !hazmatOnFile">Hazmat</button>
          <button type="button" class="filter-flag" :class="{ on: oosOnFile }" :aria-pressed="oosOnFile" @click="oosOnFile = !oosOnFile">OOS date</button>
          <button type="button" class="filter-reset" @click="clearFilters">Reset</button>
        </div>
      </div>

      <!-- Tab & Action Controls (Export CSV, JSON, Import) -->
      <div class="workspace-viewbar flex items-center justify-between border-b border-slate-200 pb-1 text-xs font-semibold">
        <div class="flex items-center gap-4">
          <button
            type="button"
            @click="showTab('results')"
            :aria-pressed="activeTab === 'results'"
            :title="searched ? `Results · ${results.length}` : 'Results'"
            class="cmd-icon"
            :class="{ on: activeTab === 'results' }"
          >
            <Rows3 class="w-3.5 h-3.5" />
            <span v-if="searched" class="cmd-count">{{ results.length }}</span>
          </button>
          <button
            type="button"
            @click="showTab('favorites')"
            :aria-pressed="activeTab === 'favorites'"
            :title="`${selectedList?.name || 'Watchlist'} · ${selectedList?.dots.length || 0}`"
            class="cmd-icon"
            :class="{ on: activeTab === 'favorites' }"
          >
            <Star class="w-3.5 h-3.5" :class="(selectedList?.dots.length || 0) > 0 ? 'text-amber-500 fill-amber-500' : ''" />
            <span v-if="selectedList?.dots.length" class="cmd-count">{{ selectedList.dots.length }}</span>
          </button>
          <button type="button" class="cmd-icon" title="Lists" @click="showLists = true"><FolderOpen class="w-3.5 h-3.5" /></button>
          <button
            type="button"
            @click="showTab('changes')"
            :aria-pressed="activeTab === 'changes'"
            class="cmd-icon"
            :class="{ on: activeTab === 'changes' }"
            title="Changes · filing diffs in the retained window"
          >
            <History class="w-3.5 h-3.5" />
          </button>
        </div>
        <div class="view-switch" role="group" aria-label="Result view">
          <button type="button" :aria-pressed="compactRows" title="List" :class="{ on: compactRows }" @click="compactRows = true"><List class="w-3.5 h-3.5" /></button>
          <button type="button" :aria-pressed="!compactRows" title="Cards" :class="{ on: !compactRows }" @click="compactRows = false"><LayoutGrid class="w-3.5 h-3.5" /></button>
        </div>

        <div class="dock-side">
        <button
          type="button"
          title="Look up a list of USDOT or MC numbers at once"
          class="dock-util"
          @click="showBulkModal = true"
        >
          <ClipboardList class="w-3.5 h-3.5" />
        </button>
        <!-- Table Actions (Export CSV, Download JSON, Import) -->
        <details v-if="activeTab !== 'changes'" class="workspace-transfer">
          <summary title="Import / export"><Download class="w-3.5 h-3.5" /></summary>
          <div class="workspace-transfer-panel">
          <p v-if="!displayedCarriers.length">Search for carriers to export rows.</p>
          <!-- Export Table CSV -->
          <button
            v-if="displayedCarriers.length > 0"
            @click="exportTableToCsv(displayedCarriers, activeTab === 'favorites' ? 'watchlist' : 'search-results')"
            class="flex items-center gap-1 px-2.5 py-1 min-h-[28px] rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
            title="Export displayed rows as CSV — 67 columns. Operating permission is included and reads Unverified unless you have run a live QCMobile check."
          >
            <FileSpreadsheet class="w-3.5 h-3.5 text-emerald-600" />
            <span class="hidden sm:inline">Export CSV ({{ displayedCarriers.length }})</span>
            <span class="sm:hidden">CSV ({{ displayedCarriers.length }})</span>
          </button>
          <button
            v-if="activeTab === 'results' && totalMatchCount !== null && totalMatchCount > displayedCarriers.length"
            :disabled="exportAllBusy"
            @click="exportAllMatchesToCsv"
            class="flex items-center gap-1 px-2.5 py-1 min-h-[28px] rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer disabled:opacity-50"
            :title="`Export all ${totalMatchCount.toLocaleString()} matching carriers as CSV — not just the ${displayedCarriers.length} loaded rows`"
          >
            <FileSpreadsheet class="w-3.5 h-3.5 text-emerald-600" />
            <span>{{ exportAllBusy ? `Exporting ${exportAllProgress.toLocaleString()}…` : (totalMatchCount > 50000 ? 'Export first 50,000' : `Export all ${totalMatchCount.toLocaleString()}`) }}</span>
          </button>
          <p v-if="activeTab === 'results' && totalMatchCount !== null && totalMatchCount > displayedCarriers.length"
             class="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            The table shows {{ displayedCarriers.length }} of {{ totalMatchCount.toLocaleString() }}.
            "Export CSV ({{ displayedCarriers.length }})" exports only the loaded rows.
          </p>

          <!-- Watchlist JSON backup & restore -->
          <template v-if="activeTab === 'favorites'">
            <button
              :disabled="!selectedList?.dots.length"
              @click="exportWatchlistJson"
              class="flex items-center gap-1 px-2 py-1 min-h-[28px] rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
              title="Backup Watchlist as JSON"
            >
              <Download class="w-3 h-3 text-slate-500" />
              <span>Backup JSON</span>
            </button>

            <label class="flex items-center gap-1 px-2 py-1 min-h-[28px] rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer">
              <UploadCloud class="w-3 h-3 text-slate-500" />
              <span>Import JSON</span>
              <input type="file" accept=".json" @change="importWatchlistJson" aria-label="Import watchlist JSON file" />
            </label>
          </template>
          </div>
        </details>
        </div>
      </div>
      </div>
      <div v-show="floatSearch" class="search-stack-spacer" :style="{ height: `${stackHeight}px` }" aria-hidden="true"></div>

      <!-- Recent chips with responsive count and History Modal trigger -->
      <div v-if="recentSearches.length > 0 && activeTab === 'results'" class="recent-searches flex flex-wrap items-center gap-1.5 text-xs text-slate-600" aria-label="Recent searches">
        <span class="flex items-center gap-1 font-semibold text-slate-500 text-[11px]"><History class="w-3 h-3" /> Recent:</span>
        <button v-for="s in visibleRecentSearches" :key="s" @click="handleSearch(s)" :title="`Search again: ${s}`" class="recent-search-chip">{{ s }}</button>
        <button
          v-if="recentSearches.length > visibleRecentSearches.length"
          type="button"
          @click="showHistoryModal = true"
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-semibold transition cursor-pointer shadow-2xs"
          title="Browse all recent searches"
        >
          <span>+{{ recentSearches.length - visibleRecentSearches.length }} more</span>
        </button>
        <button
          v-else-if="recentSearches.length > 5"
          type="button"
          @click="showHistoryModal = true"
          class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-slate-500 hover:text-slate-800 transition cursor-pointer"
          title="Open search history"
        >
          All ({{ recentSearches.length }})
        </button>
        <button @click="clearHistory" class="text-slate-400 hover:text-slate-700 ml-1 cursor-pointer min-h-[26px] min-w-[26px] flex items-center justify-center transition" title="Clear all search history" aria-label="Clear recent searches history"><Trash2 class="w-3 h-3" /></button>
      </div>

      <p v-if="searchWidenedFrom && activeTab === 'results'" class="text-[12px] text-slate-600" role="status">
        No match in {{ fieldLabel(searchWidenedFrom) }}.
        <template v-if="results.length">Showing all-fields results. The selector is now All Fields.</template>
        <template v-else>All fields was checked too. Nothing matched.</template>
      </p>

      <!-- Rich Date-Grouped Timeline Carrier Changes Ledger -->
      <CarrierChangesTimeline
        v-if="activeTab === 'changes'"
        :initial-carrier="changeCarrier"
        @select-carrier="(c) => { changeCarrier = c }"
        @clear-carrier="changeCarrier = null"
        @navigate-carrier="navigateToCarrier"
      />

      <!-- DENSE LOGISTICS TABLE WITH ALL FIELDS & TOOLTIPS -->
      <div v-else class="bg-white rounded-xl border border-slate-200 shadow-xs">
        <!-- Empty / Loading States -->
        <CensusWindshield
          v-if="loading || (listLoading && displayedCarriers.length === 0)"
          :label="activeTab === 'favorites' ? 'Loading the USDOTs on this list…' : 'Reading the census file…'"
          :census-rows="datasetMeta?.row_counts?.carriers_details"
          :inspection-rows="datasetMeta?.row_counts?.inspections_history"
        />

        <div v-else-if="displayedCarriers.length === 0" class="p-12 text-center text-slate-500">
          <div v-if="activeTab === 'favorites'">
            <Star class="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p class="font-bold text-slate-700 text-sm">{{ selectedList?.name || 'This list' }} is empty</p>
            <p class="text-xs text-slate-600 mt-1">{{ listLoading ? 'Loading the USDOTs on this list…' : 'Use Share on a carrier to put a USDOT on this list.' }}</p>
          </div>
          <div v-else-if="searched">
            <p class="font-bold text-slate-700 text-sm">No Carriers Found</p>
            <p v-if="searchWidenedFrom" class="text-xs text-slate-500 mt-1">{{ fieldLabel(searchWidenedFrom) }} and all fields were both checked. Clear a state or fleet filter if one is still on.</p>
            <p v-else class="text-xs text-slate-500 mt-1">Try a different term, or clear a state or fleet filter.</p>
          </div>
          <div v-else class="text-xs text-slate-500 py-4 max-w-lg mx-auto space-y-3">
            <p class="font-medium text-slate-700">Search 2.25M carriers across any field in your browser:</p>
            <div class="flex flex-wrap items-center justify-center gap-1.5 pt-1">
              <button type="button" @click="handleSearch('Werner')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 transition cursor-pointer font-mono">"Werner"</button>
              <button type="button" @click="handleSearch('53467')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 transition cursor-pointer font-mono">DOT 53467</button>
              <button type="button" @click="handleSearch('MC138328')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 transition cursor-pointer font-mono">MC 138328</button>
              <button type="button" @click="handleSearch('Logistics Chicago')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 transition cursor-pointer font-mono">"Logistics Chicago"</button>
            </div>
            <p class="text-[11px] text-slate-400">Search by name, USDOT, MC docket, officer, phone, or paste hundreds of DOTs with Bulk Paste.</p>
          </div>
        </div>

        <!-- The Dense Complete Table -->
        <div v-else>
          <div v-if="compactRows" class="crow-head">
            <button type="button" @click="toggleSort('carrier')">Name<span v-if="sortColumn === 'carrier'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
            <button type="button" @click="toggleSort('dot')">USDOT<span v-if="sortColumn === 'dot'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
            <button type="button" @click="toggleSort('mc')">MC<span v-if="sortColumn === 'mc'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
            <span>Phone</span>
            <span>Email</span>
            <span>Address</span>
            <button type="button" @click="toggleSort('fleet')">Trucks<span v-if="sortColumn === 'fleet'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
            <button type="button" @click="toggleSort('drivers')">Drivers<span v-if="sortColumn === 'drivers'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
            <span>CDL</span>
            <button type="button" @click="toggleSort('crash')">Crashes<span v-if="sortColumn === 'crash'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
            <button type="button" @click="toggleSort('safety')">Insp<span v-if="sortColumn === 'safety'"> {{ sortDirection === 'asc' ? '↑' : '↓' }}</span></button>
          </div>
          <div :class="compactRows ? 'bg-white' : 'space-y-3 p-2 sm:p-3 bg-slate-50'">
            <div v-for="c in displayedCarriers" :key="c.dot">
              <CompactCarrierRow v-if="compactRows" :carrier="c" :open="expandedDot === c.dot" @toggle="toggleExpand(c.dot)" @open-group="openSharedGroup($event.type, $event.key)" />
              <CarrierRecordRow v-if="!compactRows || expandedDot === c.dot" :carrier="c" :vintage="datasetMeta?.generated_at || null" :focus-query="query" @open-group="openSharedGroup($event.type, $event.key)" @open-shipper="openShipperGroup($event)">
                <template #watch>
                  <button type="button" class="scr-watch" :aria-pressed="listHas(c.dot)" :title="listHas(c.dot) ? `USDOT ${c.dot} is on ${selectedList?.name || 'the list'}` : `Add USDOT ${c.dot} to ${selectedList?.name || 'the list'}`" @click="toggleFavorite(c)"><Star class="w-4 h-4" :class="listHas(c.dot) ? 'fill-amber-400 text-amber-500' : 'text-slate-400'" /></button>
                </template>
                <template #tools>
                  <button type="button" title="Changes" @click="openCarrierChanges(c)"><History class="w-3.5 h-3.5" /></button>
                  <button type="button" :title="copiedJson === c.dot ? 'Copied' : 'Copy JSON'" @click="copyCarrierJson(c)"><Check v-if="copiedJson === c.dot" class="w-3.5 h-3.5" /><Copy v-else class="w-3.5 h-3.5" /></button>
                  <button type="button" :title="copiedShareUrl ? 'Link copied' : 'Copy link to this USDOT'" @click="copyShareLink(c.dot)"><Check v-if="copiedShareUrl" class="w-3.5 h-3.5" /><Share2 v-else class="w-3.5 h-3.5" /></button>
                </template>
              </CarrierRecordRow>
            </div>
          </div>

          <!-- MODERN PAGINATION & VOLUME FOOTER -->
          <div v-if="results.length > 0 && activeTab === 'results'" class="p-3 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div class="text-slate-600 font-medium">
              Showing <strong class="text-slate-900 font-mono">{{ results.length }}</strong>
              <span v-if="totalMatchCount !== null && totalMatchCount > results.length"> of <strong class="text-slate-900 font-mono">{{ totalMatchCount.toLocaleString() }}</strong> matching carriers</span>
              <span v-if="sortColumn" class="ml-2 px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px]">
                Sorted by {{ sortColumn }} ({{ sortDirection === 'asc' ? 'Ascending ↑' : 'Descending ↓' }})
              </span>
            </div>

            <div class="flex items-center gap-2">
              <button
                v-if="hasMoreResults"
                type="button"
                :disabled="loadingMore"
                @click="loadMoreCarriers"
                class="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-xs disabled:opacity-50 transition cursor-pointer flex items-center gap-1.5"
              >
                <RefreshCw v-if="loadingMore" class="w-3.5 h-3.5 animate-spin" />
                <span>{{ loadingMore ? 'Loading next 50...' : 'Load Next 50 Carriers' }}</span>
              </button>
              <!-- "All matching records loaded" was wrong whenever the page came back short
                   for a reason other than exhausted results (e.g. a capped or failed query).
                   Only claim completeness when the loaded count equals the known total. -->
              <span v-else-if="results.length >= 50 && (totalMatchCount === null || results.length >= totalMatchCount)" class="text-slate-400 italic text-[11px]">
                All {{ results.length.toLocaleString() }} matching records loaded
              </span>
              <span v-else-if="results.length >= 50" class="text-amber-700 italic text-[11px]">
                Stopped at {{ results.length.toLocaleString() }} of {{ (totalMatchCount ?? 0).toLocaleString() }} — narrow the search to see the rest
              </span>
            </div>
          </div>
        </div>
      </div>

    </main>
  </div>
</template>

<style scoped>
.crow-head {
  display: grid;
  grid-template-columns: minmax(148px, 190px) 104px 92px 128px minmax(120px, 180px) minmax(140px, 1fr) 58px 62px 52px 62px 58px;
  gap: 6px;
  align-items: center;
  position: sticky;
  top: var(--search-stack-h, 48px);
  z-index: 30;
  padding: 4px 8px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
  box-shadow: 0 1px 0 #e2e8f0;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .03em;
  text-transform: uppercase;
  color: #64748b;
}
.crow-head button {
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.crow-head button:nth-child(n + 7), .crow-head span:nth-child(n + 7) { text-align: right; }
</style>
