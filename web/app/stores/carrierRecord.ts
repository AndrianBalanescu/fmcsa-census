import { defineStore } from 'pinia'
import { markRaw } from 'vue'

/**
 * Small opened-carrier read cache. DuckDB/OPFS remain the owners of connections
 * and large Parquet files. Keys include the resolved artifact URL or generation.
 * In-flight work is deliberately non-reactive and shared by all row instances.
 */
const pending = new Map<string, Promise<unknown>>()
const epochs = new Map<string, number>()

export const useCarrierRecordStore = defineStore('carrierRecord', {
  state: () => ({
    generationId: null as string | null,
    values: {} as Record<string, unknown>,
    errors: {} as Record<string, string>
  }),
  actions: {
    setGeneration(gen: string | null) {
      if (this.generationId !== gen && (this.generationId !== null || gen === null)) {
        this.clear()
      }
      this.generationId = gen
    },
    async cached<T>(key: string, loader: () => Promise<T>, limit = 32): Promise<T> {
      const scopedKey = this.generationId ? `${this.generationId}:${key}` : key
      if (Object.prototype.hasOwnProperty.call(this.values, scopedKey)) return this.values[scopedKey] as T
      const running = pending.get(scopedKey) as Promise<T> | undefined
      if (running) return running
      const startGen = this.generationId
      const startEpoch = epochs.get(this.$id) ?? 0
      const task = loader().then(value => {
        const currentEpoch = epochs.get(this.$id) ?? 0
        if (currentEpoch === startEpoch && this.generationId === startGen) {
          const keys = Object.keys(this.values)
          if (keys.length >= limit) delete this.values[keys[0]!]
          this.values[scopedKey] = markRaw(value as object) as T
          delete this.errors[scopedKey]
        }
        return value
      }).catch(error => {
        const currentEpoch = epochs.get(this.$id) ?? 0
        if (currentEpoch === startEpoch && this.generationId === startGen) {
          this.errors[scopedKey] = error instanceof Error ? error.message : String(error)
        }
        throw error
      }).finally(() => {
        if (pending.get(scopedKey) === task) pending.delete(scopedKey)
      })
      pending.set(scopedKey, markRaw(task))
      return task
    },
    clear(keyPrefix?: string) {
      if (keyPrefix) {
        const scopedPrefix = this.generationId ? `${this.generationId}:${keyPrefix}` : keyPrefix
        for (const key of pending.keys()) {
          if (key === scopedPrefix || key.startsWith(scopedPrefix)) pending.delete(key)
        }
        for (const key of Object.keys(this.values)) {
          if (key === scopedPrefix || key.startsWith(scopedPrefix)) delete this.values[key]
        }
        for (const key of Object.keys(this.errors)) {
          if (key === scopedPrefix || key.startsWith(scopedPrefix)) delete this.errors[key]
        }
        return
      }
      epochs.set(this.$id, (epochs.get(this.$id) ?? 0) + 1)
      pending.clear()
      this.values = {}
      this.errors = {}
    }
  }
})
