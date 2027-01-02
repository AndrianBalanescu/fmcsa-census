<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick, defineAsyncComponent } from 'vue'
import { useHead, useRequestURL } from '#imports'
import {
  searchCarriers, searchCarriersWithTotal, batchLookupCarriers, getSnapshotOosMarket, getMeanFilePointTop, getHeavyCountGreens, type SortSpec,
  type MeanFilePointPlace, type SnapshotOosMarket, type HeavyCountGreens,
  getSharedCarrierGroup, getShipperCarrierGroup,
  type CarrierSearchResult, type SearchFilters, type ShipperCarrierItem
} from '~/composables/useDuckDB'
import { formatInsurance, highlightMatch as highlightCarrierText } from '~/composables/useCarrierPresentation'
import { filePoints, meanFilePoints } from '~/composables/useFilePoints'
import { prewarmDuckDB } from '~/composables/duckdb/connection'
import { signalSearchIntent } from '~/composables/useDatasetCache'
// Typing prefetches the 191 MB carrier file for a browser search. When the
// shared server is configured the server answers first, so the prefetch only
// fires if the search actually falls back locally (see resolveDataSource).
function onSearchIntent() {
  // serverConfigured only flips on the first searchServerFirst call, so read
  // the build config directly here; otherwise the first keystroke on a
  // server-configured build still kicked off the 191 MB prefetch.
  if (!serverSearchConfigured()) signalSearchIntent()
}
import { refreshCategoryHits } from '~/composables/useCategoryGaps'
import { HISTORY_QUICK_LISTS, publishedList, publishedListFromHash, publishedListPage } from '~/composables/usePublishedLists'
import { DESK_MIX, DESK_MIX_NOTE, isDeskMix } from '~/data/desk-mix'
import {
  readCarrierLists, writeCarrierLists, parseCarrierListFile, createCarrierList,
  MAX_CARRIER_LIST_IMPORT_BYTES, MAX_CARRIER_LISTS, MAX_DOTS_PER_LIST, type CarrierListFile
} from '~/composables/useCarrierLists'
const CarrierChangesTimeline = defineAsyncComponent(() => import('~/components/CarrierChangesTimeline.vue'))
const FilingAuthorityModal = defineAsyncComponent(() => import('~/components/FilingAuthorityModal.vue'))
const DeskDex = defineAsyncComponent(() => import('~/components/DeskDex.vue'))
const StatExplainModal = defineAsyncComponent(() => import('~/components/StatExplainModal.vue'))
import { openStatExplain, statExplainDot, statExplainOpen } from '~/composables/useStatExplain'
import { topLayerOwnsEscape } from '~/composables/useEscapeLayer'
const TopFilePoints = defineAsyncComponent(() => import('~/components/TopFilePoints.vue'))
import CarrierRecordPanel from '~/components/CarrierRecordPanel.vue'
import CompactCarrierRow from '~/components/CompactCarrierRow.vue'
import MapsMark from '~/components/MapsMark.vue'
import CarrierIdentity from '~/components/CarrierIdentity.vue'
import CarrierOperatingStatus from '~/components/CarrierOperatingStatus.vue'
import CarrierInsightChips from '~/components/CarrierInsightChips.vue'
const QcKeyGuide = defineAsyncComponent(() => import('~/components/QcKeyGuide.vue'))
import { useDatasetSync } from '~/composables/useDatasetSync'
import { useQcMobile, fetchQcCarrier, diffAgainstOfficial, type QcCompareResult } from '~/composables/useQcMobile'
import { useNationalDesk } from '~/composables/useNationalDesk'
import { siteUrl } from '~/composables/useSiteUrl'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { searchServerFirst, serverConfigured, serverSearchConfigured, serverLoad, serverFallbackReason, fetchServerLoad, type SearchSource } from '~/composables/useServerSearch'
import { beginMainSearch, cancelMainSearch, finishMainSearch, recordSearchDuration } from '~/composables/useTabMeters'
import { expireWorkerTransfers, resetTransferHighWater } from '~/composables/useLoadBudget'
import { operationLabel, safetyRatingLabel, authorityLabel, flagRaw, flagLabel } from '~/composables/useFieldLabels'
import { CENSUS_COMPANY_FIELDS } from '~/composables/useCensusCompanyFields'
import CarrierFilterBar from '~/components/CarrierFilterBar.vue'
import {
  decodePredicates, decodeSort, defaultPredicates, defaultSortDirection, encodeDeskQuery,
  isDeskFilterParam, predicateCacheKey, sortLabel,
  type CarrierPredicate, type DeskSort, type SortKey
} from '~/composables/useCarrierFilters'
import { isSnapshotPreset, snapshotPresetLabel, type SnapshotPresetId } from '~/composables/useSnapshotPresets'
import { boardStepCacheKey, boardStepLabel, boardStepQuery, parseBoardStep, type BoardStep } from '~/composables/useBoardStep'
import {
  Search, Truck, ShieldCheck, ExternalLink, Zap, Phone, Mail, BookOpen, Info,
  Server, Laptop,
  User, AlertCircle, CheckCircle2, XCircle, Star, History, SlidersHorizontal,
  Check, Code2, Share2, Trash2, X, ClipboardList,
  AlertTriangle, ShieldAlert, Award, ChevronDown, ChevronUp, Eye, Building2,
  ChevronRight, RefreshCw, FileText, ArrowUpDown, ArrowUp, ArrowDown,
  FlaskConical, Shuffle
} from 'lucide-vue-next'

// Dataset freshness badge (reads the data/meta.json manifest)
const { meta: datasetMeta, startDatasetWatch } = useDatasetSync()
const carrierCountLabel = computed(() => {
  const count = datasetMeta.value?.row_counts?.carriers_details ?? datasetMeta.value?.email_coverage?.total_carriers
  return Number.isSafeInteger(count) && count! > 0 ? count!.toLocaleString() : null
})

// Carrier records come from the browser's Parquet query, never from SSR. The
// static head below describes search; this reactive head names a returned row.
const requestUrl = useRequestURL()
const headCarrier = ref<CarrierSearchResult | null>(null)
const headCanonical = computed(() => {
  // Prerendering has no public request origin. Emit this link in the browser,
  // where the origin is real, rather than baking a localhost URL into HTML.
  if (import.meta.server) return undefined
  const url = new URL(requestUrl.href)
  url.search = ''
  url.hash = ''
  if (headCarrier.value) url.searchParams.set('dot', String(headCarrier.value.dot))
  return url.href
})
useHead({
  title: computed(() => headCarrier.value
    ? `${headCarrier.value.name} · USDOT ${headCarrier.value.dot} — OhMyCarrier`
    : 'FMCSA carrier search — OhMyCarrier'),
  meta: [
    { name: 'description', content: computed(() => headCarrier.value
      ? `USDOT ${headCarrier.value.dot}, ${headCarrier.value.name}. Filing details from the dated FMCSA snapshot, loaded by this browser.`
      : 'Search the dated FMCSA carrier snapshot by DOT, MC, name, phone, email, VIN, or plate. Carrier details load in your browser.') }
  ],
  link: [{ rel: 'canonical', href: headCanonical }]
})
const oosMarket = ref<SnapshotOosMarket | null>(null)
const heavyGreens = ref<HeavyCountGreens | null>(null)
const filePointTop = ref<Map<number, MeanFilePointPlace> | null>(null)
function topOf(dot: number): MeanFilePointPlace | null {
  return filePointTop.value?.get(dot) ?? null
}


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
/** True while the shared server is being asked; suppresses local parquet progress text. */
const serverPending = ref(false)
const results = ref<CarrierSearchResult[]>([])
const searched = ref(false)
const expandedDot = ref<number | null>(null)
const recordUserOpened = ref(false)
const errorMessage = ref<string | null>(null)
/** Which engine answered the last search: the shared server or local DuckDB-WASM. */
const searchSource = ref<SearchSource | null>(null)
/** Set when the server was configured but could not answer, so the desk explains the local run. */
const searchFallbackNote = ref<string | null>(null)
const isJsonMode = ref(false)
const searchTimeMs = ref<number | null>(null)
const totalMatchCount = ref<number | null>(null)
/** Field that returned nothing before this search continued across all fields. */
const searchWidenedFrom = ref<string | null>(null)
const loadingMore = ref(false)
const hasMoreResults = ref(false)
const currentOffset = ref(0)
const PAGE_SIZE = 50

// Sorting runs in SQL over the whole matched set. The watchlist sorts the loaded rows.
// Operating permission is not a sort: the bulk column is NULL on every row.
const sortColumn = ref<SortKey | null>(null)
const sortDirection = ref<'asc' | 'desc'>('desc')
const bootSort = typeof window !== 'undefined' ? decodeSort(new URLSearchParams(window.location.search)) : null
if (bootSort && new URLSearchParams(window.location.search).has('sort')) {
  sortColumn.value = bootSort.key
  sortDirection.value = bootSort.direction
}

function currentSort(): SortSpec | null {
  return sortColumn.value ? { key: sortColumn.value, direction: sortDirection.value } : null
}

function resortIfSearching() {
  if (searched.value && activeTab.value !== 'favorites' && (query.value.trim() || predicates.value.length)) {
    void handleSearch(undefined, true)
  }
}

function applySort(next: DeskSort | null) {
  sortColumn.value = next?.key ?? null
  sortDirection.value = next?.direction ?? 'desc'
  resortIfSearching()
}

function toggleSort(col: SortKey) {
  if (sortColumn.value === col) {
    if (sortDirection.value === 'desc') sortDirection.value = 'asc'
    else {
      sortColumn.value = null
      sortDirection.value = 'desc'
    }
  } else {
    sortColumn.value = col
    sortDirection.value = defaultSortDirection(col)
  }
  resortIfSearching()
}

const showFilters = ref(false)
const searchField = ref<'all' | 'name' | 'dot' | 'mc' | 'officer' | 'phone' | 'email' | 'vehicle'>('all')
const floatSearch = ref(false)
const floatBox = ref({ left: '16px', width: 'calc(100% - 32px)' })
const stackHeight = ref(0)

// Custom Modern Dropdown State for Search Field
const showFieldMenu = ref(false)
const fieldOptions = [
  { value: 'all', label: 'All Fields', short: 'All fields', icon: Search, hint: 'Email, USDOT, MC, name, officer, phone, VIN, plate, 8-digit inspection id, or 10-character report number' },
  { value: 'name', label: 'Company / DBA', short: 'Name', icon: Building2, hint: 'Search strictly by legal name or DBA' },
  { value: 'dot', label: 'USDOT Number', short: 'USDOT', icon: ShieldCheck, hint: 'Exact or prefix match by USDOT' },
  { value: 'mc', label: 'MC Number', short: 'MC', icon: Truck, hint: 'Search by ICC / MC Docket Number' },
  { value: 'officer', label: 'Owner / Officer', short: 'Officer', icon: User, hint: 'Search by registered principal officer' },
  { value: 'phone', label: 'Phone Number', short: 'Phone', icon: Phone, hint: 'Search by 10-digit contact phone' },
  { value: 'email', label: 'Email', short: 'Email', icon: Mail, hint: 'Search the email published on the census filing' },
  { value: 'vehicle', label: 'VIN / Plate', short: 'VIN / plate', icon: FlaskConical, hint: 'Experimental. Exact 17-character VIN, or a plate of 5–9 letters and digits, from the inspection index.' },
] as const

/** Clickable values from the Werner filing, USDOT 53467, on the public snapshot. */
const DESK_EXAMPLES: { kind: string; label: string; query: string }[] = [
  { kind: 'Officer', label: 'Jaime Hamm', query: 'Jaime Hamm' },
  { kind: 'VIN', label: '3AKJHHDR1PSUP9927', query: '3AKJHHDR1PSUP9927' },
  { kind: 'Plate', label: 'W41190', query: 'W41190' },
  { kind: 'Report', label: '2516003407', query: '2516003407' },
  { kind: 'Inspection id', label: '89695554', query: '89695554' }
]

function runDeskExample(example: string) {
  searchField.value = 'all'
  void handleSearch(example)
}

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
const sharedGroupInactive = ref<CarrierSearchResult[]>([])
const sharedGroupInactiveTotal = ref<number | null>(null)
const sharedGroupInactiveMissing = ref(false)
const { showInactiveFilings, defaultSearchField, defaultAuthority, defaultHazmatOnFile, defaultOosOnFile, gapLabels, setGapLabels } = useDeskSettings()
searchField.value = defaultSearchField.value

function deskDefaults(): CarrierPredicate[] {
  return defaultPredicates({
    authority: defaultAuthority.value,
    hazmat: defaultHazmatOnFile.value,
    oos: defaultOosOnFile.value
  })
}

const bootFilters = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
const bootStep = parseBoardStep(bootFilters)
const predicates = ref<CarrierPredicate[]>(bootFilters?.has('f') || bootStep ? decodePredicates(bootFilters || new URLSearchParams()) : deskDefaults())
const snapshotPreset = ref<SnapshotPresetId | null>(isSnapshotPreset(bootFilters?.get('preset')) ? bootFilters!.get('preset') as SnapshotPresetId : null)
const boardStep = ref<BoardStep | null>(bootStep)
watch([defaultSearchField, defaultAuthority, defaultHazmatOnFile, defaultOosOnFile], () => {
  if (query.value.trim() || searched.value) return
  searchField.value = defaultSearchField.value
  if (typeof window !== 'undefined') {
    const live = urlSearchParams()
    if (live.has('f') || parseBoardStep(live)) return
  }
  predicates.value = deskDefaults()
})
const SHARED_PAGE_SIZE = 50

async function openSharedGroup(type: 'phone' | 'email' | 'address', key: string) {
  sharedGroupType.value = type
  sharedGroupKey.value = key
  sharedGroupCarriers.value = []
  sharedGroupTotal.value = 0
  sharedGroupOffset.value = 0
  sharedGroupInactive.value = []
  sharedGroupInactiveTotal.value = null
  sharedGroupInactiveMissing.value = false
  sharedGroupError.value = null
  showSharedGroupModal.value = true
  // Give Vue one paint frame so direct links immediately show a loading modal.
  await nextTick()
  sharedGroupLoading.value = true

  try {
    const res = await getSharedCarrierGroup(type, key, 0, SHARED_PAGE_SIZE, showInactiveFilings.value)
    sharedGroupCarriers.value = res.carriers
    sharedGroupTotal.value = res.total
    sharedGroupOffset.value = res.carriers.length
    sharedGroupInactive.value = res.inactiveCarriers
    sharedGroupInactiveTotal.value = res.inactiveTotal
    sharedGroupInactiveMissing.value = res.inactiveMissing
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

// LocalStorage UX Features
const SEARCH_HISTORY_LIMIT = 100
const recentSearches = ref<string[]>([])
const showHistoryModal = ref(false)
const showDex = ref(false)
const showTopBoard = ref(false)
const topBoardDot = ref<number | null>(null)

function openTopBoard(dot: number) {
  topBoardDot.value = dot
  showTopBoard.value = true
}

const recordJump = ref<{ dot: number; kind: 'inspection' | 'crash'; date: string; token: number } | null>(null)
let recordJumpSeq = 0
function openRecordAt(dot: number, event: { kind: 'inspection' | 'crash'; date: string }) {
  recordUserOpened.value = true
  expandedDot.value = dot
  recordJump.value = { dot, kind: event.kind, date: event.date, token: ++recordJumpSeq }
}
const historySearchFilter = ref('')
const listScroll = ref<HTMLElement | null>(null)
let listObserver: ResizeObserver | undefined

function watchListWidth(el: HTMLElement | null) {
  listObserver?.disconnect()
  listObserver = undefined
  if (!el || typeof ResizeObserver === 'undefined') return
  listObserver = new ResizeObserver(() => {
    placeStatsKey()
  })
  listObserver.observe(el)
  placeStatsKey()
}

watch(listScroll, watchListWidth)

const statsKeyInset = ref(0)
const statsKeyRow = ref(false)
function placeStatsKey() {
  const host = document.querySelector('.stats-key-host')
  const counts = [...document.querySelectorAll('.omc-list-scroll .omc-counts')].find(el => !el.closest('.stats-key-host'))
  if (!(host instanceof HTMLElement) || !(counts instanceof HTMLElement)) return
  const countsBox = counts.getBoundingClientRect()
  const dex = host.querySelector('.desk-dex')
  const dexWidth = dex instanceof HTMLElement ? dex.getBoundingClientRect().width : 0
  const dexGap = dexWidth ? 4 : 0
  const applied = parseFloat(host.style.marginLeft) || 0
  const naturalLeft = host.getBoundingClientRect().left - applied
  const rowEl = host.parentElement
  const rowLeft = rowEl instanceof HTMLElement ? rowEl.getBoundingClientRect().left : naturalLeft
  const room = countsBox.left - dexWidth - dexGap - naturalLeft
  const row = room < 0
  statsKeyRow.value = row
  // On a phone-sized screen the counts column sits far to the right of a
  // horizontally scrolled list row. Aligning to it pushed the marks buttons
  // past the viewport (627 px on a 390 px phone). Keep the row layout flush
  // with the viewport instead, and never let the inset exceed the viewport.
  const viewport = document.documentElement.clientWidth || window.innerWidth || 0
  // On a phone the tools, tabs and marks buttons together are wider than the
  // row: any inset lands the host off-screen (627 px right edge measured at
  // 390 px). Drop the alignment and let the row wrap instead.
  if (viewport > 0 && viewport <= 720) {
    statsKeyRow.value = true
    statsKeyInset.value = 0
    return
  }
  const hostWidth = host.getBoundingClientRect().width
  const maxInset = viewport > 0 ? Math.max(0, Math.floor(viewport - hostWidth - rowLeft)) : Infinity
  const origin = row ? rowLeft : naturalLeft
  const inset = Math.max(0, Math.round(countsBox.left - dexWidth - dexGap - origin))
  statsKeyInset.value = Math.min(inset, maxInset)
}

const listFile = ref<CarrierListFile>(readCarrierLists())
const selectedListId = ref(listFile.value.lists[0]?.id || 'watchlist')
const listCarriers = ref<CarrierSearchResult[]>([])
const listLoading = ref(false)
const newListName = ref('')
const addingList = ref(false)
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
const copiedEmbed = ref<number | null>(null)
const copiedShareUrl = ref<number | null>(null)
const shareMenuDot = ref<number | null>(null)

// Active tab on home view (search results vs favorites vs changes)
const activeTab = ref<'results' | 'favorites'>('results')
const changeCarrier = ref<{ dot: number; name: string } | null>(null)
const filingCarrier = ref<CarrierSearchResult | null>(null)
function openFiling(carrier: CarrierSearchResult) {
  shareMenuDot.value = null
  filingCarrier.value = carrier
}
const changeClose = ref<HTMLButtonElement | null>(null)
const changeFrame = ref({ left: 0, width: 0 })
let changePaneObserver: ResizeObserver | undefined
function placeChangePane() {
  const box = document.querySelector('.tdot-main-wrap')?.getBoundingClientRect()
  changeFrame.value = { left: box?.left ?? 0, width: box?.width ?? 0 }
}
watch(changeCarrier, (carrier) => {
  changePaneObserver?.disconnect()
  changePaneObserver = undefined
  if (!carrier) return
  nextTick(() => {
    placeChangePane()
    changeClose.value?.focus()
    const main = document.querySelector('.tdot-main-wrap')
    if (main && typeof ResizeObserver !== 'undefined') {
      changePaneObserver = new ResizeObserver(() => placeChangePane())
      changePaneObserver.observe(main)
    }
  })
})

const route = useRoute()
const router = useRouter()

// The router can momentarily replace the URL with the prerendered path while
// hydrating, so the live location may lack the query the app is still loading
// from. Fall back to the router query in that window instead of reading an
// empty query and rewriting the desk filter away.
function urlSearchParams(): URLSearchParams {
  const live = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()
  if (live.toString()) return live
  const fromRoute = new URLSearchParams()
  for (const [name, value] of Object.entries(route.query)) {
    if (typeof value === 'string') fromRoute.set(name, value)
  }
  return fromRoute
}
let lastLookup = ''
watch(() => [route.query, route.hash], () => {
  applyUrlState()
}, { deep: true })

function lookupKey(parts: { group?: string | null; key?: string | null; dots?: string | null; dot?: string | null; mc?: string | null; q?: string | null; view?: string | null }) {
  const sort = currentSort()
  return [parts.group || '', parts.key || '', parts.dots || '', parts.dot || '', parts.mc || '', parts.q || '', parts.view || '', predicateCacheKey(predicates.value), snapshotPreset.value || '', boardStepCacheKey(boardStep.value), sort ? `${sort.key}:${sort.direction}` : ''].join('\n')
}

function currentViewId(): string | null {
  const hash = typeof window !== 'undefined' && window.location.hash ? window.location.hash : route.hash
  return publishedListFromHash(hash || '')?.id || null
}

function rowsInDotOrder(rows: CarrierSearchResult[], dots: number[]): CarrierSearchResult[] {
  const byDot = new Map(rows.map(row => [row.dot, row]))
  return dots.flatMap(dot => {
    const row = byDot.get(dot)
    return row ? [row] : []
  })
}

function applyTabFromUrl() {
  const tab = queryParam('tab')
  if (tab === 'changes') {
    void router.replace({ path: '/stats', query: { tab: 'changes' } })
    return
  }
  const list = queryParam('list')
  if (list && listFile.value.lists.some(item => item.id === list)) selectedListId.value = list
  if (tab === 'watchlist') activeTab.value = 'favorites'
  else if (tab === 'results' || queryParam('dots') || queryParam('dot') || queryParam('mc') || queryParam('q')) activeTab.value = 'results'
  if (activeTab.value === 'favorites') void loadSelectedList()
}

function openCarrierChanges(carrier: CarrierSearchResult) {
  changeCarrier.value = { dot: carrier.dot, name: carrier.name }
}

const activeViewId = ref<string | null>(null)
const pagedDots = ref<number[] | null>(null)
const mixBanner = ref('')
const activeView = computed(() => activeViewId.value ? publishedList(activeViewId.value) : null)
const viewLinkCopied = ref(false)
const watchlistLinkNote = ref('')
const listLinkCopied = ref(false)
let viewSeq = 0

async function openDotList(items: string[], showResults = true) {
  const dots = items.map(item => Number(item)).filter(dot => Number.isSafeInteger(dot) && dot > 0)
  viewSeq++
  activeViewId.value = null
  pagedDots.value = dots
  loading.value = true
  errorMessage.value = null
  searched.value = true
  currentOffset.value = 0
  if (showResults) activeTab.value = 'results'
  mixBanner.value = ''
  try {
    const page = dots.slice(0, PAGE_SIZE)
    const matches = rowsInDotOrder(await batchLookupCarriers(page), page)
    results.value = matches
    totalMatchCount.value = dots.length
    hasMoreResults.value = dots.length > PAGE_SIZE
    if (matches.length === 0) {
      errorMessage.value = `None of the ${dots.length} USDOT numbers were found.`
    }
    mixBanner.value = isDeskMix(dots) ? DESK_MIX_NOTE : ''
  } catch (err: any) {
    errorMessage.value = err?.message || String(err)
  } finally {
    loading.value = false
  }
}

async function openDeskMix() {
  const rows = [...DESK_MIX]
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const swap = rows[i]!
    rows[i] = rows[j]!
    rows[j] = swap
  }
  const items = rows.map(row => String(row.dot))
  query.value = ''
  lastLookup = lookupKey({ dots: items.join(',') })
  updateUrlParams({ q: null, dot: null, dots: items.join(','), group: null, key: null, tab: null, list: null, hash: null })
  await openDotList(items)
}

async function loadView(id: string, offset = 0) {
  const list = publishedList(id)
  if (!list) return
  mixBanner.value = ''
  const seq = ++viewSeq
  currentSearchSeq++
  activeViewId.value = id
  pagedDots.value = null
  if (offset === 0) {
    loading.value = true
    searched.value = true
    activeTab.value = 'results'
    results.value = []
    errorMessage.value = null
    query.value = ''
    currentOffset.value = 0
    totalMatchCount.value = null
    hasMoreResults.value = false
  } else {
    loadingMore.value = true
  }
  try {
    const page = await publishedListPage(id, offset, PAGE_SIZE)
    if (seq !== viewSeq) return
    const rows = rowsInDotOrder(await batchLookupCarriers(page.dots), page.dots)
    if (seq !== viewSeq) return
    results.value = offset === 0 ? rows : [...results.value, ...rows]
    totalMatchCount.value = page.total
    currentOffset.value = offset
    hasMoreResults.value = offset + page.dots.length < page.total
    if (offset === 0 && rows.length === 0 && page.total === 0) {
      errorMessage.value = `${list.title} has no carriers in this snapshot.`
    }
  } catch (err: any) {
    if (seq !== viewSeq) return
    errorMessage.value = err?.message || String(err)
    hasMoreResults.value = false
  } finally {
    if (seq === viewSeq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function openPublishedList(id: string) {
  if (!publishedList(id)) return
  showHistoryModal.value = false
  lastLookup = lookupKey({ view: id })
  updateUrlParams({ q: null, dot: null, dots: null, group: null, key: null, tab: null, list: null, hash: id })
  void loadView(id)
}

function navigateToCarrier(dot: number) {
  query.value = String(dot)
  searchField.value = 'dot'
  activeTab.value = 'results'
  handleSearch(undefined, true)
}

// Restore search state from the URL (initial load and browser Back/Forward).
function queryParam(name: string): string | null {
  const live = urlSearchParams().get(name)
  if (live && live.trim()) return live
  const fromRoute = route.query[name]
  if (typeof fromRoute === 'string' && fromRoute.trim()) return fromRoute
  return null
}

function applyUrlState() {
  if (typeof window === 'undefined') return
  const params = urlSearchParams()
  snapshotPreset.value = isSnapshotPreset(params.get('preset')) ? params.get('preset') as SnapshotPresetId : null
  boardStep.value = parseBoardStep(params)
  if (params.has('f') || params.has('sort') || params.has('order') || snapshotPreset.value || boardStep.value) {
    if (params.has('f')) predicates.value = decodePredicates(params)
    else if (boardStep.value) predicates.value = []
    if (params.has('sort')) {
      const next = decodeSort(params)
      sortColumn.value = next?.key ?? null
      sortDirection.value = next?.direction ?? 'desc'
    } else if (params.has('f')) {
      sortColumn.value = null
      sortDirection.value = 'desc'
    }
  }
  const groupParam = queryParam('group')
  const keyParam = queryParam('key')
  const dotsParam = queryParam('dots')
  const dotParam = queryParam('dot')
  const mcParam = queryParam('mc')
  const qParam = queryParam('q')
  const formatParam = queryParam('format')
  isJsonMode.value = formatParam === 'json' || params.get('json') === 'true' || route.query.json === 'true'
  const viewParam = currentViewId()
  const invalidDot = dotParam !== null && !/^\d+$/.test(dotParam)
  const invalidMc = mcParam !== null && !/^\d+$/.test(mcParam)
  const hasSearch = Boolean(qParam || dotsParam || (dotParam && /^\d+$/.test(dotParam)) || (mcParam && /^\d+$/.test(mcParam)))

  const key = lookupKey({ group: groupParam, key: keyParam, dots: dotsParam, dot: dotParam, mc: mcParam, q: qParam, view: hasSearch ? '' : viewParam })
  if (key === lastLookup) {
    applyTabFromUrl()
    return
  }
  lastLookup = key

  if (invalidDot || invalidMc) {
    clearSearch(true)
    query.value = invalidDot ? dotParam! : mcParam!
    searchField.value = invalidDot ? 'dot' : 'mc'
    errorMessage.value = `Invalid ${invalidDot ? 'USDOT' : 'MC'} number in this link: “${query.value}”. Use digits only.`
    applyTabFromUrl()
    return
  }

  // A search and a shared-group deep link are different screens. group/key left
  // over from the address modal were winning and reopening it on every search.
  if (hasSearch && viewParam) updateUrlParams({ hash: null })
  if (hasSearch && (groupParam || keyParam)) {
    showSharedGroupModal.value = false
    updateUrlParams({ group: null, key: null })
    return
  }

  if (!hasSearch && viewParam) {
    showSharedGroupModal.value = false
    void loadView(viewParam)
    applyTabFromUrl()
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
  } else if ((params.has('f') && predicates.value.length) || snapshotPreset.value || boardStep.value) {
    query.value = ''
    handleSearch(undefined, true)
  } else if (queryParam('tab') === 'changes') {
    applyTabFromUrl()
    return
  } else if (queryParam('tab') !== 'watchlist') {
    clearSearch(true)
  }
  applyTabFromUrl()
}

let workspaceListeners: AbortController | undefined
let freshnessTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => {
  clearInterval(loadTimer)
  changePaneObserver?.disconnect()
  listObserver?.disconnect()
  workspaceListeners?.abort()
  searchAbort?.abort()
  searchAbort = null
  clearTimeout(freshnessTimer)
  currentSearchSeq++
})

onMounted(() => {
  prewarmDuckDB()
  workspaceListeners = new AbortController()
  const listenerOptions = { signal: workspaceListeners.signal }
  try {
    const savedHistory = localStorage.getItem('omc_history')
    if (savedHistory) {
      const parsed = JSON.parse(savedHistory)
      if (Array.isArray(parsed)) {
        const terms = parsed.filter((term): term is string => typeof term === 'string' && !!term.trim()).slice(0, SEARCH_HISTORY_LIMIT)
        recentSearches.value = terms
        if (terms.length !== parsed.length) localStorage.setItem('omc_history', JSON.stringify(terms))
      }
    }
  } catch (e) {
    console.error('LocalStorage load error:', e)
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => {
      syncFloatSearch()
    }, { passive: true, signal: workspaceListeners.signal })
    applyUrlState()
    nextTick(() => applyUrlState())
    window.addEventListener('popstate', () => applyUrlState(), listenerOptions)
    window.addEventListener('click', (event: MouseEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.share-menu')) return
      shareMenuDot.value = null
    }, { capture: true, signal: workspaceListeners.signal })
    window.addEventListener('scroll', syncFloatSearch, { passive: true, signal: workspaceListeners.signal })
    syncFloatSearch()
  }

  // Let deep-link route state mount before the freshness fetch competes for browser resources.
  freshnessTimer = setTimeout(() => startDatasetWatch(), 0)
  getSnapshotOosMarket().then(market => { oosMarket.value = market })
  // Desk boards scan safety.parquet. Defer so an opened carrier's history/violations get the HTTP slots first.
  const deferDesk = typeof requestIdleCallback === 'function'
    ? (fn: () => void) => requestIdleCallback(fn, { timeout: 5000 })
    : (fn: () => void) => setTimeout(fn, 1500)
  deferDesk(() => {
    getHeavyCountGreens().then(heavy => { heavyGreens.value = heavy })
    getMeanFilePointTop().then(rows => { filePointTop.value = rows })
  })

  // Close menus on outside click & escape key
  window.addEventListener('click', (e: MouseEvent) => {
    const target = e.target as HTMLElement
    if (!target.closest('.field-dropdown-container')) {
      showFieldMenu.value = false
    }
    if (!target.closest('.workspace-tools')) document.querySelector('.workspace-tools')?.removeAttribute('open')
  }, listenerOptions)

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (filingCarrier.value) {
        filingCarrier.value = null
        return
      }
      if (changeCarrier.value) {
        changeCarrier.value = null
        return
      }
      const pageSheetOpen = showSharedGroupModal.value || showBulkModal.value || showHistoryModal.value
        || showShipperModal.value || showFieldMenu.value || shareMenuDot.value !== null
      closeSharedGroupModal()
      showBulkModal.value = false
      showHistoryModal.value = false
      showShipperModal.value = false
      cancelAddList()
      showFieldMenu.value = false
      shareMenuDot.value = null
      if (pageSheetOpen || topLayerOwnsEscape()) return
      expandedDot.value = null
      recordUserOpened.value = false
      document.querySelector('.workspace-tools')?.removeAttribute('open')
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (filingCarrier.value || changeCarrier.value || showBulkModal.value || showSharedGroupModal.value || showShipperModal.value || showHistoryModal.value || addingList.value || showFieldMenu.value) return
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
  // Read the shared query server's load once so the pill is not empty before
  // the first search, then refresh it while the tab is open. Unconfigured, both
  // calls resolve to null and the pill stays hidden.
  fetchServerLoad()
  loadTimer = setInterval(() => {
    if (serverConfigured.value) fetchServerLoad()
  }, 60_000)
})

let loadTimer: ReturnType<typeof setInterval> | undefined

// Searches run on submit (Enter or the Search button), not on every keystroke.
let currentSearchSeq = 0
let searchAbort: AbortController | null = null

function clearSearch(skipUrl = false) {
  currentSearchSeq++
  searchAbort?.abort()
  searchAbort = null
  cancelMainSearch()
  loading.value = false
  query.value = ''
  searchField.value = defaultSearchField.value
  searchWidenedFrom.value = null
  searchSource.value = null
  searchFallbackNote.value = null
  searched.value = false
  results.value = []
  headCarrier.value = null
  errorMessage.value = null
  activeViewId.value = null
  pagedDots.value = null
  mixBanner.value = ''
  viewSeq++
  if (!skipUrl) {
    lastLookup = lookupKey({})
    updateUrlParams({ q: null, dot: null, dots: null, group: null, key: null, tab: null, list: null, hash: null })
  }
}

function saveHistory(term: string) {
  const clean = term.trim()
  if (!clean) return
  recentSearches.value = [clean, ...recentSearches.value.filter(s => s.toLowerCase() !== clean.toLowerCase())].slice(0, SEARCH_HISTORY_LIMIT)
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

function startAddList() {
  addingList.value = true
  newListName.value = ''
  void nextTick(() => {
    document.querySelector<HTMLInputElement>('.list-add-input')?.focus()
  })
}

function cancelAddList() {
  addingList.value = false
  newListName.value = ''
}

function addList() {
  const name = newListName.value.trim()
  if (!name) return
  if (listFile.value.lists.length >= MAX_CARRIER_LISTS) {
    errorMessage.value = `You can create at most ${MAX_CARRIER_LISTS} lists.`
    return
  }
  const list = createCarrierList(name)
  listFile.value.lists.push(list)
  if (!persistLists()) {
    listFile.value.lists.pop()
    return
  }
  selectedListId.value = list.id
  newListName.value = ''
  addingList.value = false
  void showTab('favorites')
}

function selectList(id: string) {
  if (id === selectedListId.value && activeTab.value === 'favorites') return
  watchlistLinkNote.value = ''
  listLinkCopied.value = false
  selectedListId.value = id
  void showTab('favorites')
}

const activeFiltersCount = computed(() => predicates.value.length + (snapshotPreset.value ? 1 : 0) + (boardStep.value ? 1 : 0))
const narrowFiltersCount = computed(() => predicates.value.length + (snapshotPreset.value ? 1 : 0) + (boardStep.value ? 1 : 0))

const searchMeter = computed(() => {
  if (activeTab.value !== 'results') return ''
  if (loading.value) return 'Searching'
  if (!searched.value || searchTimeMs.value === null) return ''
  const shown = results.value.length
  const total = totalMatchCount.value
  const count = total !== null && total > shown
    ? `${shown.toLocaleString()} shown of ${total.toLocaleString()}`
    : shown === 1 ? '1 carrier' : `${shown.toLocaleString()} carriers`
  const time = searchTimeMs.value < 1000 ? `${searchTimeMs.value}ms` : `${(searchTimeMs.value / 1000).toFixed(2)}s`
  return `${count} · ${time}`
})

/** Live capacity of the shared query server. Text lives only in the tooltip;
 * the input shows a small state dot so it does not crowd the search box. */
const serverLoadState = computed(() => {
  if (!serverConfigured.value || !serverLoad.value) return ''
  const load = serverLoad.value
  if (!load.accepting || load.level === 'high') return 'high'
  if (load.level === 'medium') return 'medium'
  return 'low'
})

const serverLoadTitle = computed(() => {
  const load = serverLoad.value
  if (!load) return 'No answer from the shared query server yet.'
  const state = load.accepting && load.level !== 'high'
    ? (load.level === 'medium' ? 'Shared server busy' : 'Shared server ready')
    : 'Shared server at capacity'
  return `${state}. ${load.active} of ${load.max_active} query slots busy, ${load.queued} waiting. Above the limit a search runs in this browser.`
})

/** Which engine answered the current result, shown as an icon in the input. */
const searchEngineLabel = computed(() => {
  if (searchSource.value === 'server') return 'Answered by the shared server'
  if (searchSource.value === 'local') return 'Answered in this browser'
  return ''
})

const searchStatusTitle = computed(() => {
  const bits = ['Loaded rows are the carriers on this page. The larger number is the match count for this query.']
  const meta = datasetMeta.value
  if (meta?.dataset_version) bits.push(`Dataset version ${meta.dataset_version}.`)
  if (meta?.generated_at) bits.push(`Generated ${meta.generated_at} UTC.`)
  if (searchTimeMs.value !== null) bits.push('Elapsed time in this tab includes initialization, queueing and any scoped retry, but not rendering.')
  return bits.join(' ')
})

const resultsTabCount = computed(() => {
  if (!searched.value) return null
  return totalMatchCount.value ?? results.value.length
})

function closeWorkspaceTools() {
  if (typeof document === 'undefined') return
  document.querySelector('.workspace-tools')?.removeAttribute('open')
}

function currentFilters(): SearchFilters {
  return {
    searchField: searchField.value,
    predicates: predicates.value,
    preset: snapshotPreset.value,
    step: boardStep.value
  }
}

function clearSnapshotPreset() {
  snapshotPreset.value = null
  boardStep.value = null
  if (!query.value.trim() && predicates.value.length === 0) {
    results.value = []
    searched.value = false
    totalMatchCount.value = null
    hasMoreResults.value = false
    errorMessage.value = null
    lastLookup = lookupKey({ q: null })
    updateUrlParams({ q: null, dot: null, dots: null, group: null, key: null, tab: null, list: null, hash: null })
    return
  }
  void handleSearch(undefined, true)
}

function syncFloatSearch() {
  const stack = document.querySelector('.search-stack')
  const road = document.querySelector('.tdot-road--top')
  const workspace = document.querySelector('.carrier-workspace')
  if (workspace instanceof HTMLElement) {
    if (stack instanceof HTMLElement) {
      workspace.style.setProperty('--search-stack-h', `${Math.ceil(stack.getBoundingClientRect().height)}px`)
    }
    if (road instanceof HTMLElement) {
      workspace.style.setProperty('--omc-road-h', `${Math.ceil(road.getBoundingClientRect().height)}px`)
    }
  }
  floatSearch.value = false
}

watch(showFilters, () => nextTick(() => syncFloatSearch()))

function onPredicates(next: CarrierPredicate[]) {
  predicates.value = next
  if (!query.value.trim() && next.length === 0 && !snapshotPreset.value && !boardStep.value) {
    results.value = []
    searched.value = false
    totalMatchCount.value = null
    hasMoreResults.value = false
    errorMessage.value = null
    lastLookup = lookupKey({ q: null })
    updateUrlParams({ q: null, dot: null, dots: null, group: null, key: null, tab: null, list: null, hash: null })
    return
  }
  void handleSearch(undefined, true)
}

function onResetFilters() {
  predicates.value = deskDefaults()
  snapshotPreset.value = null
  boardStep.value = null
  if (!query.value.trim() && predicates.value.length === 0) {
    results.value = []
    searched.value = false
    totalMatchCount.value = null
    hasMoreResults.value = false
    lastLookup = lookupKey({ q: null })
    updateUrlParams({ q: null, dot: null, dots: null, group: null, key: null, tab: null, list: null, hash: null })
    return
  }
  void handleSearch(undefined, true)
}

// Search handler with real-time progressive streaming and stale response prevention
async function handleSearch(overrideQuery?: string, isAuto = false) {
  activeViewId.value = null
  pagedDots.value = null
  mixBanner.value = ''
  viewSeq++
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
    updateUrlParams({ q: null, dot: null, dots, group: null, key: null, tab: null, list: null, hash: null })
    void openDotList(listedDots.slice(0, 100))
    return
  }

  if (!query.value.trim() && activeFiltersCount.value === 0) {
    clearSearch()
    errorMessage.value = 'Type an email, company name, USDOT or MC number, or add a filter.'
    return
  }

  const thisSeq = ++currentSearchSeq
  searchAbort?.abort()
  const searchController = new AbortController()
  searchAbort = searchController
  const searchSignal = searchController.signal
  loading.value = true
  searched.value = true
  activeTab.value = 'results'
  errorMessage.value = null
  searchTimeMs.value = null
  totalMatchCount.value = null
  searchWidenedFrom.value = null
  currentOffset.value = 0
  const startTime = performance.now()
  beginMainSearch(startTime, searchSignal)
  resetTransferHighWater()
  results.value = []
  serverPending.value = serverSearchConfigured()

  showSharedGroupModal.value = false
  if (query.value.trim() && !isAuto) saveHistory(query.value)
  lastLookup = lookupKey({ q: query.value.trim() || null })
  const live = typeof window !== 'undefined' ? urlSearchParams() : null
  const deskSort = currentSort()
  const urlAlready = !!live
    && live.has('f')
    && (live.get('q') || '') === query.value.trim()
    && !live.get('group') && !live.get('key') && !live.get('dot') && !live.get('dots')
    && predicateCacheKey(predicates.value) === predicateCacheKey(decodePredicates(live))
    && (live.get('preset') || '') === (snapshotPreset.value || '')
    && boardStepCacheKey(parseBoardStep(live)) === boardStepCacheKey(boardStep.value)
    && (live.get('sort') || '') === (deskSort?.key || '')
    && ((live.get('order') || '') === (deskSort?.direction || '') || (!deskSort && !live.get('order')))
  if (!urlAlready) updateUrlParams({ q: query.value.trim() || null, dot: null, dots: null, group: null, key: null, tab: null, list: null, hash: null })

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
    const serverAnswer = await searchServerFirst({
      query: query.value,
      filters,
      limit: PAGE_SIZE,
      offset: 0,
      sort: currentSort(),
      signal: searchSignal,
    })
    // A superseded search (another handleSearch aborted this one) must stop
    // here. searchServerFirst returns null on abort, and without this check
    // the local branch below would start resolving the large Parquet files
    // for a search whose answer nobody will render.
    if (searchSignal.aborted || thisSeq !== currentSearchSeq) return
    if (thisSeq === currentSearchSeq) {
      searchSource.value = serverAnswer ? 'server' : (serverConfigured.value ? 'local' : null)
      searchFallbackNote.value = serverAnswer || !serverConfigured.value ? null : serverFallbackReason.value
      serverPending.value = false
      if (serverAnswer) fetchServerLoad()
    }
    let outcome: { rows: CarrierSearchResult[]; total: number } | null = serverAnswer
      ? { rows: serverAnswer.rows as CarrierSearchResult[], total: serverAnswer.total }
      : null
    const servedByServer = !!outcome
    if (!outcome) outcome = await searchCarriersWithTotal(
      query.value,
      filters,
      PAGE_SIZE,
      0,
      onEarly,
      currentSort(),
      searchSignal
    )
    // A USDOT/MC/name/phone scope that misses does not keep the query trapped.
    // The same text is searched across all fields. State, city, and fleet filters stay.
    const scopedField = filters.searchField || 'all'
    if (thisSeq === currentSearchSeq && outcome.rows.length === 0 && scopedField !== 'all' && scopedField !== 'vehicle') {
      const widerFilters = { ...filters, searchField: 'all' as const }
      const widerServer = servedByServer
        ? await searchServerFirst({
            query: query.value,
            filters: widerFilters,
            limit: PAGE_SIZE,
            offset: 0,
            sort: currentSort(),
            signal: searchSignal,
          })
        : null
      outcome = widerServer
        ? { rows: widerServer.rows as CarrierSearchResult[], total: widerServer.total }
        : await searchCarriersWithTotal(
            query.value,
            widerFilters,
            PAGE_SIZE,
            0,
            onEarly,
            currentSort(),
            searchSignal
          )
      if (thisSeq === currentSearchSeq) {
        if (servedByServer && !widerServer) {
          searchSource.value = 'local'
          searchFallbackNote.value = serverFallbackReason.value
            || 'Shared server dataset does not match this page’s generation — this search ran in your browser.'
        }
        searchWidenedFrom.value = scopedField
        if (outcome.rows.length > 0) searchField.value = 'all'
      }
    }
    if (thisSeq === currentSearchSeq) {
      totalMatchCount.value = outcome.total
      results.value = outcome.rows
      headCarrier.value = outcome.rows.length === 1 && ['dot', 'mc'].includes(scopedField) ? outcome.rows[0]! : null
      const done = finishMainSearch()
      expireWorkerTransfers()
      searchTimeMs.value = Math.round(done.elapsedMs)
      // The browser breakdown (setup, files, query) belongs to local searches.
      // Server answers record only the total time and the server kind.
      recordSearchDuration(
        done.elapsedMs,
        searchSource.value === 'server' ? undefined : done.detail,
        searchSource.value === 'server' ? 'server' : 'local'
      )
      hasMoreResults.value = outcome.rows.length === PAGE_SIZE
    }
  } catch (err: any) {
    if (thisSeq === currentSearchSeq) {
      serverPending.value = false
      cancelMainSearch()
      expireWorkerTransfers()
    }
    if (err?.name === 'AbortError' || searchSignal.aborted) return
    if (thisSeq === currentSearchSeq) {
      errorMessage.value = err?.message || String(err)
    }
  } finally {
    if (searchAbort === searchController) searchAbort = null
    if (thisSeq === currentSearchSeq) {
      serverPending.value = false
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
  if (expandedDot.value === dot) {
    expandedDot.value = null
    recordUserOpened.value = false
  } else {
    expandedDot.value = dot
    recordUserOpened.value = true
  }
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
    if (activeViewId.value) {
      const id = activeViewId.value
      for (let off = 0; off < Math.min(wanted || EXPORT_MAX_ROWS, EXPORT_MAX_ROWS); off += 100) {
        const page = await publishedListPage(id, off, 100)
        all.push(...rowsInDotOrder(await batchLookupCarriers(page.dots), page.dots))
        exportAllProgress.value = all.length
        if (!page.dots.length || off + page.dots.length >= page.total) break
      }
      if (all.length) exportTableToCsv(all, id)
      return
    }
    if (pagedDots.value) {
      for (let off = 0; off < pagedDots.value.length && all.length < EXPORT_MAX_ROWS; off += 100) {
        const slice = pagedDots.value.slice(off, off + 100)
        all.push(...rowsInDotOrder(await batchLookupCarriers(slice), slice))
        exportAllProgress.value = all.length
      }
      if (all.length) exportTableToCsv(all, 'dot-list')
      return
    }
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
/**
 * One spreadsheet cell. Wrapped in quotes, embedded quotes doubled, and a
 * leading =, +, -, @, tab or CR prefixed with an apostrophe. Quoting alone does
 * not stop a spreadsheet from evaluating a fetched value as a formula.
 */
function csvCell(value: string | number): string {
  const text = String(value ?? '')
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${guarded.replace(/"/g, '""')}"`
}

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
    'Mailing Street', 'Mailing City', 'Mailing State', 'Mailing ZIP', 'Mailing Country',
    // Contact
    'Phone', 'Fax', 'Cell phone', 'Email',
    'Phone Active Matches', 'Phone Inactive Filings',
    'Email Active Matches', 'Email Inactive Filings',
    'Address Active Matches', 'Address Inactive Filings',
    // Officers
    'Officer 1', 'Officer 2',
    // Fleet
    'Power Units (Tractors)', 'Straight Trucks', 'Buses', 'Reported Miles', 'Mileage Year', 'Total Drivers', 'CDL Drivers', 'Intrastate Drivers',
    'Carrier/Shipper Flags', 'Business Org Type',
    // Registration Dates
    'Last MCS150 Date', 'Added Date',
    // Safety Rating & Review
    'Safety Rating', 'Safety Rating Date', 'Review Date', 'Review Type',
    // Cargo Types
    'Hazmat Indicator', 'General Freight',
    ...CENSUS_COMPANY_FIELDS.map(field => field.label),
    // Authority
    'Common Authority', 'Contract Authority', 'Broker Authority',
    'Property', 'Passenger', 'Household Goods', 'Private Authority', 'Enterprise',
    // Insurance
    'BIPD On File', 'BIPD Min Amount', 'Insurance Filings',
    'Bond On File', 'Bond Required',
    'Cargo On File', 'Cargo Required',
    // 24-Month Safety Activity
    'Inspections (24M)', 'Violations (24M)', 'Driver Violations (24M)', 'Vehicle Violations (24M)', 'Hazmat Violations (24M)', 'Driver Inspections', 'Vehicle Inspections', 'Hazmat Inspections',
    'Driver OOS Count', 'Vehicle OOS Count', 'Hazmat OOS Count',
    // Rates are our arithmetic on federal counts; the national-average columns were
    // removed because those figures are a hard-coded 2009-2010 constant, not a
    // federal value in the published dataset.
    'Driver OOS %', 'Vehicle OOS %', 'Hazmat OOS %',
    'Crashes (24M)', 'Fatal Crashes', 'Injury Crashes', 'Towaway Crashes', 'Crashes Older Than 24M',
    'Last Inspection Date', 'Last Crash Date',
    // Receipt travels with the file: a detached CSV must say which snapshot and
    // when it was taken, or its numbers cannot be reproduced.
    'Dataset Generation', 'Snapshot Generated (UTC)', 'Exported (UTC)', 'Source'
  ]

  const generation = datasetMeta.value?.dataset_version || ''
  const snapshotAt = datasetMeta.value?.generated_at || ''
  const exportedAt = new Date().toISOString()
  const receipt = [csvCell(generation), csvCell(snapshotAt), csvCell(exportedAt), csvCell('public FMCSA snapshot via OhMyCarrier')]

  const rows = dataset.map(c => [
    c.dot,
    c.mc || '',
    csvCell(c.name || ''),
    csvCell(c.dba || ''),
    c.status || '',
    (() => {
      const v = getVerification(c.dot)
      if (v?.allowedToOperate === 'Y') return 'Allowed (Official)'
      if (v?.allowedToOperate === 'N') return 'Not Allowed (Official)'
      return ''
    })(),
    flagRaw(c.mcs150_outdated),
    csvCell(c.op_type || ''),
    c.oos_date || '',
    csvCell(c.oos_reason || ''),
    c.oos_rescinded_date || '',
    c.auth_revocations ?? 0,
    csvCell(c.street || ''),
    csvCell(c.city || ''),
    c.st || '',
    c.zip || '',
    csvCell(c.country || ''),
    csvCell(c.mail_street || ''),
    csvCell(c.mail_city || ''),
    c.mail_st || '',
    c.mail_zip || '',
    csvCell(c.mail_country || ''),
    c.phone || '',
    c.fax || '',
    c.cell_phone || '',
    csvCell(c.email || ''),
    c.phone_carrier_count ?? '',
    c.phone_inactive_count ?? '',
    c.email_carrier_count ?? '',
    c.email_inactive_count ?? '',
    c.address_carrier_count ?? '',
    c.address_inactive_count ?? '',
    csvCell(c.officer_1 || ''),
    csvCell(c.officer_2 || ''),
    c.power_units || 0,
    c.truck_units || 0,
    c.bus_units ?? '',
    c.mcs150_mileage ?? '',
    c.mcs150_mileage_year || '',
    c.drivers || 0,
    c.total_cdl || 0,
    c.intrastate_drivers ?? '',
    csvCell(c.carship || ''),
    csvCell(c.business_org_desc || ''),
    c.mcs150_date || '',
    c.add_date || '',
    c.safety_rating || '',
    c.safety_rating_date || '',
    c.review_date || '',
    csvCell(c.review_type || ''),
    // Raw federal values. A truthiness test here wrote 'Y' for the 2,093,355
    // carriers whose HM_IND is 'N' (the string 'N' is truthy in JS), and turned
    // the 1,100,776 absent CRGO_GENFREIGHT values into a negative 'N'. See
    // flagRaw/flagLabel in useFieldLabels.
    flagRaw(c.hazmat_indicator),
    flagRaw(c.general_freight),
    ...CENSUS_COMPANY_FIELDS.map(field => {
      if (c.census_profile_cols_present === false) return ''
      const value = c[field.key]
      if (field.kind !== 'text') return value == null ? '' : value
      if (field.key.startsWith('crgo_') && field.key !== 'crgo_cargoothr_desc') return flagRaw(value == null ? null : String(value))
      return csvCell(value == null ? '' : String(value))
    }),
    c.common_auth || '',
    c.contract_auth || '',
    c.broker_auth || '',
    flagRaw(c.property_chk),
    flagRaw(c.passenger_chk),
    flagRaw(c.hhg_chk),
    flagRaw(c.private_auth_chk),
    flagRaw(c.enterprise_chk),
    flagRaw(c.bipd_on_file),
    // A blank required amount is "not on this filing", not a $0 requirement.
    c.bipd_required_amount == null ? '' : `$${c.bipd_required_amount}k`,
    c.insurance_filings ?? '',
    flagRaw(c.bond_on_file),
    c.bond_required || '',
    flagRaw(c.cargo_on_file),
    c.cargo_required || '',
    c.insp_total || 0,
    c.viol_total || 0,
    c.driver_viol_total == null ? '' : c.driver_viol_total,
    c.vehicle_viol_total == null ? '' : c.vehicle_viol_total,
    c.hazmat_viol_total == null ? '' : c.hazmat_viol_total,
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
    c.crash_older ?? '',
    c.last_insp_date || '',
    c.last_crash_date || '',
    ...receipt
  ])

  const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.setAttribute('href', url)
  const stamp = (snapshotAt ? snapshotAt.slice(0, 10) : exportedAt.slice(0, 10))
  link.setAttribute('download', `${filename}-${stamp}.csv`)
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

async function copyEmbedSnippet(dot: number) {
  copiedEmbed.value = null
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    const src = siteUrl(`embed/${dot}`)
    const html = `<iframe src="${src}" title="USDOT ${dot} public filing" width="720" height="480" style="border:0;max-width:100%" loading="lazy"></iframe>`
    await navigator.clipboard.writeText(html)
    copiedEmbed.value = dot
    setTimeout(() => { if (copiedEmbed.value === dot) copiedEmbed.value = null }, 2000)
  } catch (error) {
    errorMessage.value = `Could not copy the embed: ${error instanceof Error ? error.message : String(error)}`
  }
}

function toggleShareMenu(dot: number) {
  shareMenuDot.value = shareMenuDot.value === dot ? null : dot
}

async function copyWatchlistLink() {
  const dots = selectedList.value?.dots || []
  if (!dots.length || typeof window === 'undefined') return
  const cap = 100
  watchlistLinkNote.value = ''
  try {
    const url = new URL(siteUrl(''))
    url.search = ''
    url.hash = ''
    url.searchParams.set('dots', dots.slice(0, cap).join(','))
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    await navigator.clipboard.writeText(url.toString())
    listLinkCopied.value = true
    setTimeout(() => { listLinkCopied.value = false }, 2000)
    watchlistLinkNote.value = dots.length > cap
      ? `Link has the first ${cap} of ${dots.length} USDOTs. The rest stay in this browser.`
      : `Link has all ${dots.length} USDOTs on ${selectedList.value?.name || 'this list'}.`
  } catch (error) {
    errorMessage.value = `Could not copy the list link: ${error instanceof Error ? error.message : String(error)}`
  }
}

async function copyViewLink() {
  if (!activeViewId.value || typeof window === 'undefined') return
  viewLinkCopied.value = false
  try {
    const url = new URL(siteUrl(''))
    url.search = ''
    url.hash = activeViewId.value
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    await navigator.clipboard.writeText(url.toString())
    viewLinkCopied.value = true
    setTimeout(() => { viewLinkCopied.value = false }, 2000)
  } catch (error) {
    errorMessage.value = `Could not copy the list link: ${error instanceof Error ? error.message : String(error)}`
  }
}

async function copyShareLink(dot?: number) {
  if (typeof window === 'undefined') return
  copiedShareUrl.value = null
  try {
    const url = new URL(siteUrl(''))
    if (dot) url.searchParams.set('dot', String(dot))
    else if (query.value) url.searchParams.set('q', query.value)
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    await navigator.clipboard.writeText(url.toString())
    copiedShareUrl.value = dot ?? 0
    setTimeout(() => { if (copiedShareUrl.value === (dot ?? 0)) copiedShareUrl.value = null }, 2000)
  } catch (error) {
    errorMessage.value = `Could not copy share link: ${error instanceof Error ? error.message : String(error)}`
  }
}

function updateUrlParams(params: { dot?: string | null; q?: string | null; dots?: string | null; group?: string | null; key?: string | null; tab?: string | null; list?: string | null; hash?: string | null }) {
  const query: Record<string, string> = {}
  for (const [name, value] of Object.entries(route.query)) {
    if (typeof value === 'string' && !isDeskFilterParam(name)) query[name] = value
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
  Object.assign(query, encodeDeskQuery(predicates.value, currentSort()))
  if (snapshotPreset.value) {
    query.f = '1'
    query.preset = snapshotPreset.value
  } else {
    delete query.preset
  }
  delete query.avg
  delete query.gap
  delete query.gapv
  delete query.run
  delete query.runv
  if (boardStep.value) {
    Object.assign(query, boardStepQuery(boardStep.value))
  }
  const hash = params.hash === undefined ? undefined : (params.hash ? `#${params.hash.replace(/^#/, '')}` : '')
  void router.replace(hash === undefined ? { query } : { query, hash })
}

function showTab(tab: 'results' | 'favorites') {
  activeTab.value = tab
  if (tab === 'favorites') void loadSelectedList()
  updateUrlParams({
    tab: tab === 'results' ? null : 'watchlist',
    list: tab === 'favorites' ? selectedList.value?.id || null : null
  })
}

async function copyResultsJson() {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard access requires a secure browser context.')
    // Carry the receipt with the rows: a pasted copy must name its snapshot.
    const payload = {
      dataset_generation: datasetMeta.value?.dataset_version || null,
      snapshot_generated_at: datasetMeta.value?.generated_at || null,
      exported_at: new Date().toISOString(),
      source: 'public FMCSA snapshot via OhMyCarrier',
      rows: results.value.length === 1 ? results.value[0] : results.value
    }
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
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
    } else if (col === 'cdl') {
      return ((a.total_cdl || 0) - (b.total_cdl || 0)) * dir
    } else if (col === 'safety') {
      return ((a.insp_total || 0) - (b.insp_total || 0)) * dir
    } else if (col === 'add_date' || col === 'mcs150' || col === 'last_insp') {
      const raw = (row: CarrierSearchResult) => col === 'add_date' ? row.add_date : col === 'mcs150' ? row.mcs150_date : row.last_insp_date
      const ymd = (value: string | null) => {
        if (!value) return null
        const digits = value.replace(/\D/g, '')
        if (digits.length < 8) return null
        const n = Number(digits.slice(0, 8))
        return Number.isFinite(n) ? n : null
      }
      const av = ymd(raw(a))
      const bv = ymd(raw(b))
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return (av - bv) * dir
    } else if (col === 'crash') {
      return ((a.crash_total || 0) - (b.crash_total || 0)) * dir
    } else if (col === 'filepoints') {
      const points = (row: CarrierSearchResult) => meanFilePoints(
        filePoints(row.vehicle_insp, row.vehicle_oos, row.vehicle_oos_rate, oosMarket.value?.vehicleRate),
        filePoints(row.driver_insp, row.driver_oos, row.driver_oos_rate, oosMarket.value?.driverRate),
      )
      const av = points(a)
      const bv = points(b)
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return (av - bv) * dir
    }
    return 0
  })
})

// Only the open USDOT needs gap cells on the critical path. The rest of the list waits for idle
// so roadside_units (~145MB pool scan) does not queue behind the docket.
watch(expandedDot, dot => {
  if (dot) refreshCategoryHits([dot], { urgent: true })
}, { immediate: true })
watch(displayedCarriers, rows => {
  const open = expandedDot.value
  const rest = rows.map(row => row.dot).filter(dot => dot !== open)
  if (rest.length) refreshCategoryHits(rest)
}, { immediate: true })

const panelCarrier = computed(() => displayedCarriers.value.find(row => row.dot === expandedDot.value) ?? null)
const explainCarrier = computed(() => {
  const dot = statExplainDot.value
  if (dot == null) return panelCarrier.value
  return displayedCarriers.value.find(row => row.dot === dot) ?? panelCarrier.value
})

const singleMatch = computed(() => {
  if (displayedCarriers.value.length !== 1) return false
  if (activeTab.value === 'favorites') return !listLoading.value
  if (loading.value) return false
  const total = totalMatchCount.value
  return total == null || total <= 1
})
watch(
  () => (singleMatch.value ? displayedCarriers.value[0]?.dot ?? null : null),
  (dot, prev) => {
    if (dot != null && dot !== prev) {
      if (expandedDot.value !== dot) recordUserOpened.value = false
      expandedDot.value = dot
    }
  }
)

const deskPhase = computed<'idle' | 'busy' | 'results'>(() => {
  if (loading.value || (listLoading.value && displayedCarriers.value.length === 0)) return 'busy'
  if (displayedCarriers.value.length === 0) return 'idle'
  return 'results'
})

const nationalDesk = useNationalDesk()
watch(deskPhase, value => { nationalDesk.phase.value = value }, { immediate: true })
watch(activeTab, tab => { nationalDesk.shown.value = tab !== 'favorites' }, { immediate: true })
onUnmounted(() => { nationalDesk.shown.value = false })

async function loadMoreCarriers() {
  if (loadingMore.value || !hasMoreResults.value) return
  if (activeViewId.value) {
    await loadView(activeViewId.value, currentOffset.value + PAGE_SIZE)
    return
  }
  if (pagedDots.value) {
    loadingMore.value = true
    const nextOffset = currentOffset.value + PAGE_SIZE
    try {
      const page = pagedDots.value.slice(nextOffset, nextOffset + PAGE_SIZE)
      const moreRows = rowsInDotOrder(await batchLookupCarriers(page), page)
      if (moreRows.length) results.value = [...results.value, ...moreRows]
      currentOffset.value = nextOffset
      hasMoreResults.value = nextOffset + page.length < pagedDots.value.length
    } catch (err: any) {
      errorMessage.value = err?.message || String(err)
      hasMoreResults.value = false
    } finally {
      loadingMore.value = false
    }
    return
  }
  loadingMore.value = true
  const nextOffset = currentOffset.value + PAGE_SIZE

  const filters = currentFilters()

  try {
    const serverPage = searchSource.value === 'server'
      ? await searchServerFirst({
          query: query.value,
          filters,
          limit: PAGE_SIZE,
          offset: nextOffset,
          sort: currentSort(),
        })
      : null
    if (searchSource.value === 'server' && !serverPage) {
      searchSource.value = 'local'
      searchFallbackNote.value = serverFallbackReason.value
        || 'Shared server did not return the same dataset generation — the next page ran in your browser.'
    }
    const moreRows = serverPage
      ? serverPage.rows as CarrierSearchResult[]
      : await searchCarriers(query.value, filters, PAGE_SIZE, nextOffset, undefined, currentSort())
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
            <span class="text-xs font-bold text-slate-300">Browser JSON view</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-sans">Filled in this browser after the Parquet load. The HTTP response is HTML.</span>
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
          Querying {{ carrierCountLabel || 'the snapshot’s' }} carrier records in browser WebAssembly...
        </div>
        <pre v-else class="text-xs leading-relaxed overflow-x-auto text-emerald-400 max-h-[80vh] p-2 bg-slate-950/60 rounded-xl select-all">{{ JSON.stringify(results.length === 1 ? results[0] : results, null, 2) }}</pre>
      </div>
    </div>

    <main v-else class="omc-page w-full space-y-2">
      <h1 class="sr-only">{{ headCarrier ? `${headCarrier.name} · USDOT ${headCarrier.dot}` : 'FMCSA carrier search' }}</h1>
      <!-- Error Message Banner -->
      <div v-if="errorMessage" class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
        <AlertCircle class="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        <div class="flex-1 font-mono">{{ errorMessage }}</div>
        <button @click="errorMessage = null" aria-label="Dismiss search error" class="text-rose-400 hover:text-rose-600 cursor-pointer"><X class="w-4 h-4" /></button>
      </div>

      <div v-if="showBulkModal" @click.self="showBulkModal = false" class="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
        <div class="omc-sheet bg-white border border-slate-200 shadow-xl p-3 space-y-3 animate-in fade-in zoom-in-95 duration-100">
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

      <DeskDex
        v-if="showDex"
        :generated-at="datasetMeta?.generated_at || null"
        :market="oosMarket"
        :heavy="heavyGreens"
        :sort-column="sortColumn"
        :sort-direction="sortDirection"
        @close="showDex = false"
      />
      <StatExplainModal
        v-if="statExplainOpen"
        :carrier="explainCarrier"
        :market="oosMarket"
      />
      <TopFilePoints
        v-if="showTopBoard"
        :from-place="topBoardDot == null ? null : topOf(topBoardDot)?.place"
        :highlight-dot="topBoardDot"
        @close="showTopBoard = false"
      />

      <!-- RECENT SEARCHES HISTORY MODAL (LAST 100 SEARCHES) -->
      <div
        v-if="showHistoryModal"
        @click.self="showHistoryModal = false"
        class="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-2 sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-modal-title"
      >
        <div class="history-sheet omc-sheet bg-white border border-slate-200 shadow-2xl flex flex-col animate-in fade-in zoom-in-95 duration-100 overflow-hidden">
          <!-- Modal Header -->
          <div class="shrink-0 p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/50">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-lg bg-emerald-100/80 text-emerald-800 flex items-center justify-center shrink-0">
                <History class="w-4 h-4" />
              </div>
              <div>
                <h3 id="history-modal-title" class="font-bold text-slate-900 text-sm sm:text-base leading-tight">Search History</h3>
                <p class="text-[11px] text-slate-500">Stored privately in your browser ({{ recentSearches.length }} of {{ SEARCH_HISTORY_LIMIT }})</p>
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

          <section class="shrink-0 px-4 sm:px-6 py-3 border-b border-slate-100" aria-label="Published lists">
            <p class="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-1.5">Open a list</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-0.5">
              <button
                v-for="list in HISTORY_QUICK_LISTS"
                :key="list.id"
                type="button"
                class="history-pick block w-full text-left text-slate-800 cursor-pointer hover:text-emerald-700"
                :title="list.detail"
                @click="openPublishedList(list.id)"
              >{{ list.title }}</button>
            </div>
          </section>

          <!-- Filter Search in History -->
          <div class="shrink-0 p-3 sm:px-5 border-b border-slate-100 flex items-center gap-2 bg-white">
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
          <div class="history-scroll flex-1 p-3 sm:p-5 space-y-1 divide-y divide-slate-100">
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
                <span class="text-[10px] font-mono text-slate-400 w-8 shrink-0 text-right">{{ idx + 1 }}.</span>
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
          <div class="shrink-0 p-3 sm:px-5 border-t border-slate-100 flex items-center justify-between text-xs bg-slate-50/50">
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
        <div class="omc-sheet bg-white border border-slate-200 shadow-2xl flex flex-col animate-in fade-in zoom-in-95 duration-100">
          <!-- Modal Header -->
          <div class="p-4 border-b border-slate-100 flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2">
                <component
                  :is="sharedGroupType === 'phone' ? Phone : (sharedGroupType === 'email' ? Mail : MapsMark)"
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

            <div v-if="sharedGroupInactiveMissing" class="mt-4 text-xs text-slate-600">
              This snapshot has no inactive contact file. The active list above is the published status A set.
            </div>
            <div v-else-if="sharedGroupInactiveTotal != null" class="mt-4 space-y-2">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Inactive filings on this key
                <span class="font-mono text-slate-700">{{ sharedGroupInactiveTotal }}</span>
              </p>
              <p class="text-[11px] text-slate-500 leading-relaxed">
                Census status I. A missed MCS-150 update or a carrier that told FMCSA it stopped. This is not an out-of-service order and not a revoked authority. The census row does not print the reason.
              </p>
              <div v-if="sharedGroupInactive.length" class="border border-slate-200 rounded-xl overflow-hidden">
                <table class="w-full text-left text-xs border-collapse">
                  <tbody class="divide-y divide-slate-100">
                    <tr v-for="car in sharedGroupInactive" :key="`inactive-${car.dot}`">
                      <td class="py-2 px-3 max-w-[220px]">
                        <div class="font-bold text-slate-900 truncate">{{ car.name }} <span class="ml-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Inactive</span></div>
                      </td>
                      <td class="py-2 px-3 font-mono font-bold text-slate-800">{{ car.dot }}</td>
                      <td class="py-2 px-2.5">{{ car.st || 'US' }}</td>
                      <td class="py-2 px-3 text-right">
                        <button type="button" class="text-[11px] font-semibold text-blue-700" @click="inspectCarrierFromModal(car)">Detail</button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-if="sharedGroupInactiveTotal > sharedGroupInactive.length" class="text-[11px] text-slate-500">
                Showing {{ sharedGroupInactive.length }} of {{ sharedGroupInactiveTotal }} inactive filings on this key.
              </p>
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
        <div class="omc-sheet bg-white border border-slate-200 shadow-2xl flex flex-col animate-in fade-in zoom-in-95 duration-100" style="--omc-sheet-w: min(100%, 40rem)">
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
              Searching shipper observations for {{ selectedShipperName }}…
            </div>

            <div v-else-if="shipperCarriers.length === 0" class="py-10 text-center text-slate-500 text-xs">
              No inspection rows in this snapshot name this shipper.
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
      <div class="search-dock">
        <form @submit.prevent="handleSearch()" class="search-toolbar">
          <div class="search-control">
            <div class="relative field-dropdown-container shrink-0">
              <button
                type="button"
                @click="showFieldMenu = !showFieldMenu"
                class="field-trigger"
                :title="currentFieldOption.label"
                :aria-label="`Search field: ${currentFieldOption.short}`"
                :aria-expanded="showFieldMenu"
              >
                <span>{{ currentFieldOption.short }}</span>
                <ChevronDown class="w-3.5 h-3.5 shrink-0" />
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
                :placeholder="searchField === 'officer' ? 'Officer name' : (searchField === 'phone' ? 'Phone' : (searchField === 'email' ? 'Email on filing' : (searchField === 'dot' ? 'USDOT number' : (searchField === 'mc' ? 'MC number' : (searchField === 'vehicle' ? 'VIN or plate' : 'USDOT, MC, name, phone…')))))"
                class="search-query"
                autofocus
                @input="onSearchIntent()"
                @pointerdown="onSearchIntent()"
                @keydown.enter.prevent="handleSearch()"
              />
              <span v-if="searchMeter" class="search-meter" role="status" :title="searchStatusTitle">{{ searchMeter }}</span>
              <span
                v-if="serverLoadState"
                class="server-state"
                :data-level="serverLoadState"
                role="status"
                :aria-label="serverLoadTitle"
                :title="serverLoadTitle"
              ></span>
              <span
                v-if="searchEngineLabel"
                class="search-engine"
                :data-source="searchSource"
                role="status"
                :aria-label="searchEngineLabel"
                :title="searchEngineLabel"
              >
                <Server v-if="searchSource === 'server'" class="w-3.5 h-3.5" aria-hidden="true" />
                <Laptop v-else class="w-3.5 h-3.5" aria-hidden="true" />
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
            <button
              type="submit"
              :disabled="loading"
              class="search-submit"
              title="Search"
              aria-label="Search"
            >
              <span v-if="loading" class="animate-spin inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full"></span>
              <Search v-else class="w-4 h-4" />
            </button>
          </div>
        </form>


        <CarrierFilterBar
          :predicates="predicates"
          :preset-label="snapshotPreset ? snapshotPresetLabel(snapshotPreset) : (boardStep ? boardStepLabel(boardStep) : '')"
          :sort="currentSort()"
          :menu-open="showFilters"
          @update:predicates="onPredicates"
          @update:sort="applySort"
          @open-menu="showFilters = true"
          @clear-preset="clearSnapshotPreset"
          @reset="onResetFilters"
        />
      </div>

      <div class="workspace-viewbar">
        <div class="view-row">
        <div class="search-tools">
          <button
            type="button"
            class="search-filter"
            title="Search history stored in this browser"
            aria-label="Search history"
            @click="showHistoryModal = true"
          >
            <History class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="search-filter"
            :class="{ on: !!mixBanner }"
            title="Shuffle the filing mix: filing shapes plus carriers with recent ledger steps"
            aria-label="Filing mix"
            @click="openDeskMix"
          >
            <Shuffle class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="search-filter"
            :class="{ on: narrowFiltersCount > 0 }"
            @click="showFilters = !showFilters"
            :aria-label="narrowFiltersCount > 0 ? `Filters, ${narrowFiltersCount} on` : 'Filters'"
            data-filter-toggle
            :aria-expanded="showFilters"
            aria-controls="carrier-filters"
            title="Filter by place, fleet, authority, insurance, filing, or the 24-month file"
          >
            <SlidersHorizontal class="w-4 h-4" />
            <span v-if="narrowFiltersCount > 0" class="search-filter-count">{{ narrowFiltersCount }}</span>
          </button>
        </div>
        <div class="desk-tabs" role="tablist" aria-label="Workspace">
          <button
            type="button"
            role="tab"
            @click="showTab('results')"
            :aria-selected="activeTab === 'results'"
            :title="resultsTabCount !== null && totalMatchCount !== null && totalMatchCount > results.length ? `${results.length.toLocaleString()} loaded of ${totalMatchCount.toLocaleString()} matching carriers` : 'Results'"
            aria-label="Results"
            class="desk-tab"
            :class="{ on: activeTab === 'results' }"
          >
            <Search class="w-3.5 h-3.5" aria-hidden="true" />
            <span v-if="resultsTabCount !== null && !loading" class="desk-tab-count">{{ resultsTabCount.toLocaleString() }}</span>
          </button>
        </div>
        <div class="desk-tabs">
          <button
            type="button"
            role="tab"
            @click="showTab('favorites')"
            :aria-selected="activeTab === 'favorites'"
            :title="`Watchlist, ${selectedList?.dots.length || 0} USDOTs on ${selectedList?.name || 'this list'}`"
            aria-label="Watchlist"
            class="desk-tab"
            :class="{ on: activeTab === 'favorites' }"
          >
            <Star class="w-3.5 h-3.5" aria-hidden="true" />
            <span v-if="selectedList?.dots.length" class="desk-tab-count">{{ selectedList.dots.length.toLocaleString() }}</span>
          </button>
        </div>

        <details class="workspace-tools">
          <summary aria-label="More" title="More">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" d="M15.5 6.5a3.5 3.5 0 1 1-7 0a3.5 3.5 0 0 1 7 0Zm6.5 11a3.5 3.5 0 1 1-7 0a3.5 3.5 0 0 1 7 0Zm-13 0a3.5 3.5 0 1 1-7 0a3.5 3.5 0 0 1 7 0Z" /></svg>
          </summary>
          <div class="workspace-tools-panel">
            <button type="button" @click="closeWorkspaceTools(); showBulkModal = true">Bulk lookup</button>
              <p v-if="!displayedCarriers.length" class="tool-note">Search for carriers to export rows.</p>
              <button
                v-if="displayedCarriers.length > 0"
                type="button"
                @click="exportTableToCsv(displayedCarriers, activeTab === 'favorites' ? 'watchlist' : 'search-results')"
                title="Export displayed rows as CSV — 200 columns, including the census company fields. Allowed To Operate stays blank until that row has been compared with your QCMobile key. Blank match counts mean this snapshot did not publish them."
              >
                Export CSV ({{ displayedCarriers.length }})
              </button>
              <button
                v-if="activeTab === 'results' && totalMatchCount !== null && totalMatchCount > displayedCarriers.length"
                type="button"
                :disabled="exportAllBusy"
                @click="exportAllMatchesToCsv"
                :title="`Export all ${totalMatchCount.toLocaleString()} matching carriers as CSV — not just the ${displayedCarriers.length} loaded rows`"
              >
                {{ exportAllBusy ? `Exporting ${exportAllProgress.toLocaleString()}…` : (totalMatchCount > 50000 ? 'Export first 50,000' : `Export all ${totalMatchCount.toLocaleString()}`) }}
              </button>
              <p v-if="activeTab === 'results' && totalMatchCount !== null && totalMatchCount > displayedCarriers.length" class="tool-note">
                The table shows {{ displayedCarriers.length }} of {{ totalMatchCount.toLocaleString() }}. Export CSV exports only the loaded rows.
              </p>
                <button type="button" :disabled="!selectedList?.dots.length" @click="copyWatchlistLink">Copy list link</button>
                <p v-if="watchlistLinkNote" class="tool-note">{{ watchlistLinkNote }}</p>
                <template v-if="activeTab === 'favorites'">
                <button type="button" :disabled="!selectedList?.dots.length" @click="exportWatchlistJson">Backup JSON</button>
                <label class="tool-import">
                  Import JSON
                  <input type="file" accept=".json" @change="importWatchlistJson" aria-label="Import watchlist JSON file" />
                </label>
              </template>
          </div>
        </details>
        <button
          v-if="!displayedCarriers.length"
          type="button"
          class="desk-dex"
          title="The marks"
          aria-label="Open the marks"
          @click="showDex = true"
        >
          <BookOpen class="w-4 h-4" />
        </button>
        <div
          v-if="displayedCarriers.length"
          class="stats-key-host stats-key"
          :class="{ 'is-row': statsKeyRow }"
          :style="{ marginLeft: `${statsKeyInset}px` }"
        >
          <button
            type="button"
            class="desk-dex"
            title="The marks"
            aria-label="Open the marks"
            @click="showDex = true"
          >
            <BookOpen class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="desk-dex"
            title="What the counts mean"
            aria-label="What the counts mean"
            @click="openStatExplain(expandedDot)"
          >
            <Info class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="desk-dex desk-label-switch"
            :class="{ on: gapLabels }"
            role="switch"
            :aria-checked="gapLabels"
            title="Show short category names on the seven chips in place of the icons"
            aria-label="Show short category names on the seven chips"
            @click="setGapLabels(!gapLabels)"
          >
            <span class="label-switch-track" aria-hidden="true"><span class="label-switch-knob" /></span>
            <span>Labels</span>
          </button>
        </div>
        </div>
      </div>
      </div>
      <div v-show="floatSearch" class="search-stack-spacer" :style="{ height: `${stackHeight}px` }" aria-hidden="true"></div>

      <p v-if="searchFallbackNote && activeTab === 'results'" class="text-[12px] text-slate-600" role="status">
        {{ searchFallbackNote }}
      </p>

      <p v-if="searchWidenedFrom && activeTab === 'results'" class="text-[12px] text-slate-600" role="status">
        No match in {{ fieldLabel(searchWidenedFrom) }}.
        <template v-if="results.length">Showing all-fields results. The selector is now All Fields.</template>
        <template v-else>Nothing in this snapshot for that. Try the MC or the phone.</template>
      </p>

      <FilingAuthorityModal v-if="filingCarrier" :carrier="filingCarrier" :vintage="datasetMeta?.generated_at || null" @close="filingCarrier = null" />

      <div
        v-if="changeCarrier"
        class="change-modal"
        role="dialog"
        aria-modal="false"
        aria-labelledby="carrier-change-title"
        :style="{ left: `${changeFrame.left}px`, width: changeFrame.width ? `${changeFrame.width}px` : '100%' }"
      >
        <div class="change-sheet">
          <div class="change-sheet-bar">
            <h2 id="carrier-change-title">Filing changes for USDOT {{ changeCarrier.dot }}</h2>
            <button ref="changeClose" type="button" @click="changeCarrier = null">Close</button>
          </div>
          <CarrierChangesTimeline
            locked
            :initial-carrier="changeCarrier"
            @navigate-carrier="(dot) => { changeCarrier = null; navigateToCarrier(dot) }"
          />
        </div>
      </div>

      <!-- DENSE LOGISTICS TABLE WITH ALL FIELDS & TOOLTIPS -->
      <div class="bg-white rounded-xl border border-slate-200 shadow-xs">
        <div v-if="activeTab === 'favorites'" class="list-chips" role="tablist" aria-label="Your lists">
          <button
            v-for="list in listFile.lists"
            :key="list.id"
            type="button"
            role="tab"
            class="list-chip"
            :class="{ on: list.id === selectedListId }"
            :aria-selected="list.id === selectedListId"
            :title="list.description || `${list.dots.length} USDOTs on ${list.name}`"
            @click="selectList(list.id)"
          >
            {{ list.name }}
            <span class="list-chip-count">{{ list.dots.length.toLocaleString() }}</span>
          </button>
          <form v-if="addingList" class="list-add" @submit.prevent="addList">
            <input v-model="newListName" class="list-add-input" aria-label="New list name" placeholder="List name" maxlength="80" @keydown.esc.prevent="cancelAddList" />
            <button type="submit">Add</button>
            <button type="button" @click="cancelAddList">Cancel</button>
          </form>
          <button v-else type="button" class="list-add-open" @click="startAddList">Add list</button>
          <button
            type="button"
            class="list-share"
            :disabled="!selectedList?.dots.length"
            :title="selectedList?.dots.length ? `Copy a link to the USDOTs on ${selectedList.name}. The link holds at most 100.` : 'This list has no USDOTs to share.'"
            @click="copyWatchlistLink"
          >
            <Check v-if="listLinkCopied" class="w-3.5 h-3.5" aria-hidden="true" />
            <Share2 v-else class="w-3.5 h-3.5" aria-hidden="true" />
            {{ listLinkCopied ? 'Copied' : 'Share' }}
          </button>
          <p v-if="watchlistLinkNote" class="list-share-note">{{ watchlistLinkNote }}</p>
        </div>
        <div v-if="activeTab === 'results' && (activeView || mixBanner)" class="list-banner">
          <div class="min-w-0">
            <strong>{{ activeView?.title || 'Filing mix' }}</strong>
            <p>{{ activeView?.detail || mixBanner }}</p>
          </div>
          <button type="button" @click="copyViewLink">{{ viewLinkCopied ? 'Copied' : 'Copy link' }}</button>
        </div>
        <!-- Empty / Loading States -->
        <div v-if="loading || (listLoading && displayedCarriers.length === 0)" class="desk-wait">
          <CensusWindshield
            :label="activeTab === 'favorites' ? 'Loading the USDOTs on this list…' : 'Reading the census file…'"
            :census-rows="datasetMeta?.row_counts?.carriers_details"
            :inspection-rows="datasetMeta?.row_counts?.inspections_history"
            :server-pending="serverPending"
          />
        </div>

        <div v-else-if="displayedCarriers.length === 0" :class="activeTab === 'favorites' || searched ? 'p-12 text-center text-slate-500' : 'empty-desk-wrap'">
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
          <div v-else class="empty-desk">
            <p class="empty-desk-title">Work records all day.</p>
            <p class="empty-desk-lead">Each example is a value on the Werner filing, USDOT 53467.</p>
            <button type="button" class="empty-desk-mix" @click="openDeskMix">Open the filing mix</button>
            <div class="empty-desk-chips">
              <div class="empty-desk-address">
              <EntityChip kind="address" compact value="14507 Frontier Road" />
            </div>
              <EntityChip kind="dot" compact :value="53467" />
              <EntityChip kind="mc" compact :value="138328" />
              <EntityChip kind="company" compact value="Werner" :dot="53467" />
      
              <EntityChip kind="phone" compact value="402-895-6640" />
              <EntityChip kind="email" compact value="jaime.hamm@werner.com" />
 
              <button
                v-for="example in DESK_EXAMPLES"
                :key="example.kind"
                type="button"
                class="empty-desk-card"
                @click="runDeskExample(example.query)"
              >
                <span class="empty-desk-kind">{{ example.kind }}</span>
                <span class="empty-desk-sample">{{ example.label }}</span>
              </button>
            </div>

            <p class="empty-desk-section">Lists on this snapshot</p>
            <div class="empty-desk-hashes">
              <button
                v-for="list in HISTORY_QUICK_LISTS"
                :key="list.id"
                type="button"
                class="empty-desk-hash"
                :title="`${list.title}. ${list.detail}`"
                :aria-label="list.title"
                @click="openPublishedList(list.id)"
              >#{{ list.id }}</button>
            </div>
          </div>
        </div>

        <!-- The Dense Complete Table -->
        <div v-else>
          <div ref="listScroll" class="omc-list-scroll">
            <div v-for="c in displayedCarriers" :key="c.dot">
              <CompactCarrierRow :carrier="c" :vintage="datasetMeta?.generated_at || null" :market="oosMarket" :top="topOf(c.dot)" :query="query" :open="expandedDot === c.dot" :details-enabled="expandedDot === c.dot && !recordUserOpened ? false : undefined" :sort-column="sortColumn" :sort-direction="sortDirection" @toggle="toggleExpand(c.dot)" @open-group="openSharedGroup($event.type, $event.key)" @open-top="openTopBoard(c.dot)" @open-event="openRecordAt(c.dot, $event)" @sort="toggleSort">
                <template #watch>
                  <button type="button" :aria-pressed="listHas(c.dot)" :aria-label="listHas(c.dot) ? `USDOT ${c.dot} is on ${selectedList?.name || 'the list'}` : `Add USDOT ${c.dot} to ${selectedList?.name || 'the list'}`" :title="listHas(c.dot) ? `USDOT ${c.dot} is on ${selectedList?.name || 'the list'}` : `Add USDOT ${c.dot} to ${selectedList?.name || 'the list'}`" @click="toggleFavorite(c)"><Star class="w-4 h-4" :class="listHas(c.dot) ? 'fill-amber-400 text-amber-500' : 'text-slate-400'" /></button>
                </template>
                <template #tools>
                  <button type="button" title="Changes" aria-label="Filing changes" @click="openCarrierChanges(c)"><History class="w-3.5 h-3.5" /></button>
                  <button type="button" title="Filing & authority" aria-label="Filing and authority" @click="openFiling(c)"><Building2 class="w-3.5 h-3.5" /></button>
                  <div class="share-menu">
                    <button type="button" title="Share this USDOT" aria-label="Share this USDOT" aria-haspopup="menu" :aria-expanded="shareMenuDot === c.dot" @click="toggleShareMenu(c.dot)"><Check v-if="copiedEmbed === c.dot || copiedShareUrl === c.dot" class="w-3.5 h-3.5" /><Share2 v-else class="w-3.5 h-3.5" /></button>
                    <div v-if="shareMenuDot === c.dot" class="share-pop" role="menu">
                      <button type="button" class="share-item" role="menuitem" @click="shareMenuDot = null; copyShareLink(c.dot)">Copy link</button>
                      <button type="button" class="share-item" role="menuitem" @click="shareMenuDot = null; copyEmbedSnippet(c.dot)">Copy as HTML</button>
                    </div>
                  </div>
                </template>
              </CompactCarrierRow>
            </div>
            <CarrierRecordPanel
              v-if="panelCarrier"
              :carrier="panelCarrier"
              :vintage="datasetMeta?.generated_at || null"
              :market="oosMarket"
              :top="topOf(panelCarrier.dot)"
              :focus-query="query"
              :user-opened="recordUserOpened"
              :split="!!changeCarrier"
              @close="expandedDot = null; recordUserOpened = false"
              @open-group="openSharedGroup($event.type, $event.key)"
              @open-shipper="openShipperGroup($event)"
              :jump="recordJump && recordJump.dot === panelCarrier.dot ? recordJump : null"
              @open-top="openTopBoard(panelCarrier.dot)"
              @open-event="openRecordAt(panelCarrier.dot, $event)"
            >
              <template #watch>
                <button type="button" :aria-pressed="listHas(panelCarrier.dot)" :aria-label="listHas(panelCarrier.dot) ? `USDOT ${panelCarrier.dot} is on ${selectedList?.name || 'the list'}` : `Add USDOT ${panelCarrier.dot} to ${selectedList?.name || 'the list'}`" :title="listHas(panelCarrier.dot) ? `USDOT ${panelCarrier.dot} is on ${selectedList?.name || 'the list'}` : `Add USDOT ${panelCarrier.dot} to ${selectedList?.name || 'the list'}`" @click="toggleFavorite(panelCarrier)"><Star class="w-4 h-4" :class="listHas(panelCarrier.dot) ? 'fill-amber-400 text-amber-500' : 'text-slate-400'" /></button>
              </template>
              <template #tools>
                <button type="button" title="Changes" aria-label="Filing changes" @click="openCarrierChanges(panelCarrier)"><History class="w-3.5 h-3.5" /></button>
                <button type="button" title="Filing & authority" aria-label="Filing and authority" @click="openFiling(panelCarrier)"><Building2 class="w-3.5 h-3.5" /></button>
                <div class="share-menu">
                  <button type="button" title="Share this USDOT" aria-label="Share this USDOT" aria-haspopup="menu" :aria-expanded="shareMenuDot === panelCarrier.dot" @click="toggleShareMenu(panelCarrier.dot)"><Check v-if="copiedEmbed === panelCarrier.dot || copiedShareUrl === panelCarrier.dot" class="w-3.5 h-3.5" /><Share2 v-else class="w-3.5 h-3.5" /></button>
                  <div v-if="shareMenuDot === panelCarrier.dot" class="share-pop" role="menu">
                    <button type="button" class="share-item" role="menuitem" @click="shareMenuDot = null; copyShareLink(panelCarrier.dot)">Copy link</button>
                    <button type="button" class="share-item" role="menuitem" @click="shareMenuDot = null; copyEmbedSnippet(panelCarrier.dot)">Copy as HTML</button>
                  </div>
                </div>
              </template>
            </CarrierRecordPanel>
          </div>

          <!-- MODERN PAGINATION & VOLUME FOOTER -->
          <div v-if="results.length > 0 && activeTab === 'results'" class="p-3 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div class="text-slate-600 font-medium">
              Showing <strong class="text-slate-900 font-mono">{{ results.length }}</strong>
              <span v-if="totalMatchCount !== null && totalMatchCount > results.length"> of <strong class="text-slate-900 font-mono">{{ totalMatchCount.toLocaleString() }}</strong> {{ activeView || pagedDots ? 'on this list' : 'matching carriers' }}</span>
              <span v-if="sortColumn" class="ml-2 px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[11px]">
                {{ sortLabel(currentSort()) }}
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
.history-sheet {
  width: 100%;
  height: calc(100dvh - 1rem);
  max-height: calc(100dvh - 1rem);
  min-height: 0;
  overflow: hidden;
}
.history-scroll {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
@media (min-width: 640px) {
  .history-sheet {
    width: 72vw;
    height: 70vh;
    max-height: 84vh;
  }
}
.history-sheet .history-pick {
  min-height: 0;
  min-width: 0;
  height: auto;
  padding: 0.28rem 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.35;
  white-space: normal;
}
.list-banner { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--omc-slate-200); background: var(--omc-slate-50); }
.list-banner strong { display: block; font-size: 12px; color: var(--omc-slate-900); }
.list-banner p { margin: 2px 0 0; font-size: 11px; line-height: 1.35; color: var(--omc-slate-500); }
.list-banner button { flex: none; min-height: 0; height: auto; padding: 4px 8px; border: 1px solid var(--omc-slate-200); border-radius: 8px; background: var(--omc-surface); font-size: 11px; font-weight: 700; color: var(--omc-slate-700); }
.stats-key :deep(.omc-counts .omc-n-trucks),
.stats-key :deep(.omc-counts .omc-n-vinsp),
.stats-key :deep(.omc-counts .omc-n-viol) { color: var(--omc-num); }
.stats-key :deep(.omc-counts .omc-n-drivers),
.stats-key :deep(.omc-counts .omc-n-dinsp) { color: var(--omc-num-drivers); }
.stats-key :deep(.omc-counts .omc-n-cdl) { color: var(--omc-num-cdl); }
.stats-key :deep(.omc-counts .omc-n-crash) { color: var(--omc-num-crash); }
.change-sheet-bar button {
  margin-top: 8px;
  border: 1px solid var(--omc-accent);
  background: var(--omc-accent);
  color: var(--omc-surface);
  border-radius: var(--omc-radius);
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.change-modal {
  position: fixed;
  z-index: 61;
  top: 50vh;
  bottom: 0;
  display: flex;
  flex-direction: column;
  background: #f4f7f8;
  border-top: 1px solid var(--omc-line);
  box-shadow: 0 -10px 28px rgba(16, 44, 54, 0.14);
  overflow: hidden;
}
.change-sheet {
  width: 100%;
  min-height: 0;
  flex: 1 1 auto;
  margin: 0;
  padding: 8px 12px 12px;
  overflow: auto;
  background: transparent;
  border: 0;
  border-radius: 0;
  font-size: 0.75rem;
}
.change-sheet-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.change-sheet-bar h2 {
  margin: 0;
  font-size: 0.9rem;
  color: var(--omc-ink);
}
.change-sheet-bar button { margin-top: 0; background: var(--omc-surface); color: var(--omc-ink); border-color: var(--omc-line); }
</style>
