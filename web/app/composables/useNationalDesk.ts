import { useState } from '#imports'

export type DeskPhase = 'idle' | 'busy' | 'results'

export function useNationalDesk() {
  const phase = useState<DeskPhase>('national-desk-phase', () => 'idle')
  const shown = useState<boolean>('national-desk-shown', () => false)
  return { phase, shown }
}
