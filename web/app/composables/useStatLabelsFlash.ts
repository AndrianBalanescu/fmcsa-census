import { ref } from 'vue'

/** Shared across the list: Explain swaps every compact counts block and the seven ranks for labels. */
export const statLabelsOn = ref(false)

let hideTimer: ReturnType<typeof setTimeout> | undefined

export function flashStatLabels(ms = 3000) {
  statLabelsOn.value = true
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    statLabelsOn.value = false
    hideTimer = undefined
  }, ms)
}
