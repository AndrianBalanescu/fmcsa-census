import { storeToRefs } from 'pinia'
import type { DeskAuthority, DeskSearchField, DeskTypeScale } from '~/stores/deskSettings'
import { useDeskSettingsStore } from '~/stores/deskSettings'

/** The settings store is app-wide; components keep the original ref-based API. */
export function useDeskSettings() {
  const store = useDeskSettingsStore()
  if (import.meta.client) store.load()
  const settings = storeToRefs(store)
  return {
    ...settings,
    setShowInactiveFilings: (value: boolean) => store.set('showInactiveFilings', value),
    setDefaultSearchField: (value: DeskSearchField) => store.set('defaultSearchField', value),
    setDefaultAuthority: (value: DeskAuthority) => store.set('defaultAuthority', value),
    setDefaultHazmatOnFile: (value: boolean) => store.set('defaultHazmatOnFile', value),
    setDefaultOosOnFile: (value: boolean) => store.set('defaultOosOnFile', value),
    setTypeScale: (value: DeskTypeScale) => store.set('typeScale', value),
    setGapLabels: (value: boolean) => store.set('gapLabels', value),
    exportSettings: () => store.exportSettings(),
    importSettings: (file: File) => store.importSettings(file)
  }
}
