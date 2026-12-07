import { ref } from 'vue'

const STORAGE_KEY = 'omc_settings'

export const SEARCH_FIELD_OPTIONS = [
  { value: 'all', label: 'All fields' },
  { value: 'name', label: 'Company / DBA' },
  { value: 'dot', label: 'USDOT number' },
  { value: 'mc', label: 'MC number' },
  { value: 'officer', label: 'Owner / officer' },
  { value: 'phone', label: 'Phone number' },
  { value: 'email', label: 'Email' },
  { value: 'vehicle', label: 'VIN / plate' }
] as const

export const AUTHORITY_OPTIONS = [
  { value: '', label: 'No authority filter' },
  { value: 'any', label: 'Any authority letter on file' },
  { value: 'common', label: 'Common authority' },
  { value: 'contract', label: 'Contract authority' },
  { value: 'broker', label: 'Broker authority' }
] as const

export type DeskSearchField = typeof SEARCH_FIELD_OPTIONS[number]['value']
export type DeskAuthority = typeof AUTHORITY_OPTIONS[number]['value']

export interface DeskSettings {
  showInactiveFilings: boolean
  defaultSearchField: DeskSearchField
  defaultAuthority: DeskAuthority
  defaultHazmatOnFile: boolean
  defaultOosOnFile: boolean
}

const SEARCH_FIELDS = new Set<string>(SEARCH_FIELD_OPTIONS.map(option => option.value))
const AUTHORITIES = new Set<string>(AUTHORITY_OPTIONS.map(option => option.value))

const showInactiveFilings = ref(false)
const defaultSearchField = ref<DeskSearchField>('all')
const defaultAuthority = ref<DeskAuthority>('')
const defaultHazmatOnFile = ref(false)
const defaultOosOnFile = ref(false)
let loaded = false

function current(): DeskSettings {
  return {
    showInactiveFilings: showInactiveFilings.value,
    defaultSearchField: defaultSearchField.value,
    defaultAuthority: defaultAuthority.value,
    defaultHazmatOnFile: defaultHazmatOnFile.value,
    defaultOosOnFile: defaultOosOnFile.value
  }
}

function apply(parsed: Partial<DeskSettings>) {
  if (typeof parsed.showInactiveFilings === 'boolean') showInactiveFilings.value = parsed.showInactiveFilings
  if (typeof parsed.defaultSearchField === 'string' && SEARCH_FIELDS.has(parsed.defaultSearchField)) {
    defaultSearchField.value = parsed.defaultSearchField as DeskSearchField
  }
  if (typeof parsed.defaultAuthority === 'string' && AUTHORITIES.has(parsed.defaultAuthority)) {
    defaultAuthority.value = parsed.defaultAuthority as DeskAuthority
  }
  if (typeof parsed.defaultHazmatOnFile === 'boolean') defaultHazmatOnFile.value = parsed.defaultHazmatOnFile
  if (typeof parsed.defaultOosOnFile === 'boolean') defaultOosOnFile.value = parsed.defaultOosOnFile
}

function readStored() {
  if (!import.meta.client || loaded) return
  loaded = true
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    apply(JSON.parse(raw) as Partial<DeskSettings>)
  } catch {
    apply({})
  }
}

function writeStored() {
  if (!import.meta.client) return
  localStorage.setItem(STORAGE_KEY, JSON.stringify(current()))
}

export function useDeskSettings() {
  readStored()

  function setShowInactiveFilings(value: boolean) {
    showInactiveFilings.value = value
    writeStored()
  }

  function setDefaultSearchField(value: DeskSearchField) {
    defaultSearchField.value = value
    writeStored()
  }

  function setDefaultAuthority(value: DeskAuthority) {
    defaultAuthority.value = value
    writeStored()
  }

  function setDefaultHazmatOnFile(value: boolean) {
    defaultHazmatOnFile.value = value
    writeStored()
  }

  function setDefaultOosOnFile(value: boolean) {
    defaultOosOnFile.value = value
    writeStored()
  }

  function exportSettings() {
    const blob = new Blob([JSON.stringify(current(), null, 2) + '\n'], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'ohmycarrier-settings.json'
    link.click()
    URL.revokeObjectURL(url)
  }

  async function importSettings(file: File) {
    const parsed = JSON.parse(await file.text()) as Partial<DeskSettings> & { webKey?: unknown }
    const known = (
      typeof parsed.showInactiveFilings === 'boolean'
      || (typeof parsed.defaultSearchField === 'string' && SEARCH_FIELDS.has(parsed.defaultSearchField))
      || (typeof parsed.defaultAuthority === 'string' && AUTHORITIES.has(parsed.defaultAuthority))
      || typeof parsed.defaultHazmatOnFile === 'boolean'
      || typeof parsed.defaultOosOnFile === 'boolean'
    )
    if (!known) throw new Error('This file has none of the saved search or display choices.')
    apply(parsed)
    writeStored()
  }

  return {
    showInactiveFilings,
    defaultSearchField,
    defaultAuthority,
    defaultHazmatOnFile,
    defaultOosOnFile,
    setShowInactiveFilings,
    setDefaultSearchField,
    setDefaultAuthority,
    setDefaultHazmatOnFile,
    setDefaultOosOnFile,
    exportSettings,
    importSettings
  }
}
