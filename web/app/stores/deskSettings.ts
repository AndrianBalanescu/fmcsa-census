import { defineStore } from 'pinia'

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
export type DeskTypeScale = 'compact' | 'desk' | 'large'

export const TYPE_SCALE_OPTIONS = [
  { value: 'compact', label: 'Compact' },
  { value: 'desk', label: 'Desk' },
  { value: 'large', label: 'Large' }
] as const

const TYPE_SCALE_VALUE: Record<DeskTypeScale, number> = { compact: 0.9, desk: 1, large: 1.15 }
const STORAGE_KEY = 'omc_settings'
const SEARCH_FIELDS = new Set<string>(SEARCH_FIELD_OPTIONS.map(option => option.value))
const AUTHORITIES = new Set<string>(AUTHORITY_OPTIONS.map(option => option.value))
const TYPE_SCALES = new Set<string>(TYPE_SCALE_OPTIONS.map(option => option.value))

export interface DeskSettings {
  showInactiveFilings: boolean
  defaultSearchField: DeskSearchField
  defaultAuthority: DeskAuthority
  defaultHazmatOnFile: boolean
  defaultOosOnFile: boolean
  typeScale: DeskTypeScale
  gapLabels: boolean
}

const DEFAULTS: DeskSettings = {
  showInactiveFilings: false,
  defaultSearchField: 'all',
  defaultAuthority: '',
  defaultHazmatOnFile: false,
  defaultOosOnFile: false,
  typeScale: 'desk',
  gapLabels: false
}

export const useDeskSettingsStore = defineStore('deskSettings', {
  state: () => ({ ...DEFAULTS, loaded: false }),
  actions: {
    applyTypeScale() {
      if (import.meta.client) document.documentElement.style.setProperty('--omc-type-scale', String(TYPE_SCALE_VALUE[this.typeScale]))
    },
    load() {
      if (!import.meta.client || this.loaded) return
      this.loaded = true
      try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw) this.apply(JSON.parse(raw) as Partial<DeskSettings>)
      } catch {
        this.apply({})
      }
      this.applyTypeScale()
    },
    apply(parsed: Partial<DeskSettings>) {
      if (typeof parsed.showInactiveFilings === 'boolean') this.showInactiveFilings = parsed.showInactiveFilings
      if (typeof parsed.defaultSearchField === 'string' && SEARCH_FIELDS.has(parsed.defaultSearchField)) this.defaultSearchField = parsed.defaultSearchField as DeskSearchField
      if (typeof parsed.defaultAuthority === 'string' && AUTHORITIES.has(parsed.defaultAuthority)) this.defaultAuthority = parsed.defaultAuthority as DeskAuthority
      if (typeof parsed.defaultHazmatOnFile === 'boolean') this.defaultHazmatOnFile = parsed.defaultHazmatOnFile
      if (typeof parsed.defaultOosOnFile === 'boolean') this.defaultOosOnFile = parsed.defaultOosOnFile
      if (typeof parsed.typeScale === 'string' && TYPE_SCALES.has(parsed.typeScale)) this.typeScale = parsed.typeScale as DeskTypeScale
      if (typeof parsed.gapLabels === 'boolean') this.gapLabels = parsed.gapLabels
      this.applyTypeScale()
    },
    persist() {
      if (!import.meta.client) return
      const settings: DeskSettings = {
        showInactiveFilings: this.showInactiveFilings,
        defaultSearchField: this.defaultSearchField,
        defaultAuthority: this.defaultAuthority,
        defaultHazmatOnFile: this.defaultHazmatOnFile,
        defaultOosOnFile: this.defaultOosOnFile,
        typeScale: this.typeScale,
        gapLabels: this.gapLabels
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    },
    set<K extends keyof DeskSettings>(key: K, value: DeskSettings[K]) {
      this.$patch({ [key]: value })
      if (key === 'typeScale') this.applyTypeScale()
      this.persist()
    },
    exportSettings() {
      const { loaded: _, ...settings } = this.$state
      const blob = new Blob([JSON.stringify(settings, null, 2) + '\n'], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'ohmycarrier-settings.json'
      link.click()
      URL.revokeObjectURL(url)
    },
    async importSettings(file: File) {
      const parsed = JSON.parse(await file.text()) as Partial<DeskSettings> & { webKey?: unknown }
      const known = (
        typeof parsed.showInactiveFilings === 'boolean'
        || (typeof parsed.defaultSearchField === 'string' && SEARCH_FIELDS.has(parsed.defaultSearchField))
        || (typeof parsed.defaultAuthority === 'string' && AUTHORITIES.has(parsed.defaultAuthority))
        || typeof parsed.defaultHazmatOnFile === 'boolean'
        || typeof parsed.defaultOosOnFile === 'boolean'
        || (typeof parsed.typeScale === 'string' && TYPE_SCALES.has(parsed.typeScale))
        || typeof parsed.gapLabels === 'boolean'
      )
      if (!known) throw new Error('This file has none of the saved search or display choices.')
      this.apply(parsed)
      this.persist()
    }
  }
})
