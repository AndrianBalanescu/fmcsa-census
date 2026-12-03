/**
 * Named USDOT lists. The browser holds the working copy.
 * Save / load JSON is the copy you can move. A list stores numbers, not a frozen census row.
 */

export interface CarrierList {
  id: string
  name: string
  description: string
  dots: number[]
}

export interface CarrierListFile {
  version: 1
  lists: CarrierList[]
}

const STORAGE_KEY = 'omc_lists'
const LEGACY_KEY = 'omc_favorites'
export const MAX_CARRIER_LIST_IMPORT_BYTES = 1_000_000
export const MAX_CARRIER_LISTS = 100
export const MAX_DOTS_PER_LIST = 10000
const MAX_STORED_LIST_BYTES = 4_000_000

function newId(): string {
  return Math.random().toString(36).slice(2, 10)
}

function dotsFromUnknown(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_DOTS_PER_LIST) return null
  const out: number[] = []
  for (const item of value) {
    const raw = typeof item === 'number' || typeof item === 'string'
      ? item
      : (item && typeof item === 'object' && 'dot' in item ? (item as { dot: unknown }).dot : null)
    if (typeof raw !== 'number' && typeof raw !== 'string') return null
    if (typeof raw === 'string' && !/^\d+$/.test(raw.trim())) return null
    const dot = Number(raw)
    if (!Number.isSafeInteger(dot) || dot <= 0 || dot > 4294967295) return null
    if (!out.includes(dot)) out.push(dot)
  }
  return out
}

function normalizeLists(value: unknown): CarrierList[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CARRIER_LISTS) return null
  const lists: CarrierList[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const list = item as Partial<CarrierList>
    if (list.id !== undefined && typeof list.id !== 'string') return null
    if (list.id !== undefined && (list.id.length > 80 || !list.id.trim())) return null
    if (list.name !== undefined && typeof list.name !== 'string') return null
    if (list.description !== undefined && typeof list.description !== 'string') return null
    if ((list.name?.length ?? 0) > 80 || (list.description?.length ?? 0) > 240) return null
    if (list.dots !== undefined && !Array.isArray(list.dots)) return null
    if (Array.isArray(list.dots) && list.dots.length > MAX_DOTS_PER_LIST) return null
    const id = (list.id || newId()).trim()
    if (!id || lists.some(existing => existing.id === id)) return null
    const dots = list.dots === undefined ? [] : dotsFromUnknown(list.dots)
    if (!dots) return null
    lists.push({
      id,
      name: list.name?.trim() || 'Untitled list',
      description: list.description || '',
      dots
    })
  }
  return lists
}

export function emptyListFile(): CarrierListFile {
  return { version: 1, lists: [{ id: 'watchlist', name: 'Watchlist', description: '', dots: [] }] }
}

export function readCarrierLists(): CarrierListFile {
  if (typeof localStorage === 'undefined') return emptyListFile()
  let currentStorageInvalid = false
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const data = parsed as Partial<CarrierListFile>
        const lists = data.version === 1 ? normalizeLists(data.lists) : null
        if (lists) return { version: 1, lists }
      }
      currentStorageInvalid = true
    }
  } catch {
    currentStorageInvalid = true
  }

  if (currentStorageInvalid) {
    console.warn('Stored carrier lists are invalid; preserving stored data and falling back.')
    return emptyListFile()
  }

  const file = emptyListFile()
  try {
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (legacy) {
      const dots = dotsFromUnknown(JSON.parse(legacy))
      const firstList = file.lists[0]
      if (dots && firstList) firstList.dots = dots
      else console.warn('Stored legacy favorites are invalid; leaving them untouched.')
    }
  } catch (error) {
    console.warn('Could not read legacy favorites; leaving them untouched.', error)
  }
  return file
}

export function writeCarrierLists(file: CarrierListFile) {
  const lists = file?.version === 1 ? normalizeLists(file.lists) : null
  if (!lists) throw new Error('Invalid carrier list data')
  const serialized = JSON.stringify({ version: 1, lists })
  if (new TextEncoder().encode(serialized).byteLength > MAX_STORED_LIST_BYTES) {
    throw new Error('Carrier lists exceed the supported storage size')
  }
  localStorage.setItem(STORAGE_KEY, serialized)
}

export function parseCarrierListFile(text: string): CarrierListFile | null {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_CARRIER_LIST_IMPORT_BYTES) return null
  try {
    const data: unknown = JSON.parse(text)
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const parsed = data as Partial<CarrierListFile>
      if (parsed.version === 1) {
        const lists = normalizeLists(parsed.lists)
        return lists ? { version: 1, lists } : null
      }
    }
    const legacyDots = dotsFromUnknown(data)
    if (!legacyDots) return null
    if (!legacyDots.length && !Array.isArray(data)) return null
    return { version: 1, lists: [{ id: 'imported', name: 'Imported', description: '', dots: legacyDots }] }

  } catch {
    return null
  }
}

export function createCarrierList(name: string, description = ''): CarrierList {
  return {
    id: newId(),
    name: name.trim().slice(0, 80) || 'Untitled list',
    description: description.trim().slice(0, 240),
    dots: []
  }
}
