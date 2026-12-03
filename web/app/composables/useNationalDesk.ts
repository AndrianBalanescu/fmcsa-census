import { ref } from 'vue'

export type DeskPhase = 'idle' | 'busy' | 'results'

const phase = ref<DeskPhase>('idle')
const shown = ref(false)

export function useNationalDesk() {
  return { phase, shown }
}
