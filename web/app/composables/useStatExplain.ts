import { ref } from 'vue'

/** Shared receipt sheet for the compact counts and the seven category chips. */
export const statExplainOpen = ref(false)
export const statExplainDot = ref<number | null>(null)
export const statExplainFocus = ref<string | null>(null)

export function openStatExplain(dot?: number | null, focus?: string | null) {
  statExplainDot.value = dot ?? null
  statExplainFocus.value = focus ?? null
  statExplainOpen.value = true
}

export function closeStatExplain() {
  statExplainOpen.value = false
  statExplainFocus.value = null
}
