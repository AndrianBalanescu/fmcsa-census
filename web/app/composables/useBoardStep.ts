/** Shared AVG, category-gap, and inspection-run steps opened from /stats. */

export const BOARD_GAP_KEYS = ['unsafe', 'crash', 'hos', 'maint', 'drugs', 'hazmat', 'fitness'] as const
export const BOARD_RUN_KEYS = ['clean', 'violation', 'vclear', 'dclear'] as const

export type BoardGapKey = typeof BOARD_GAP_KEYS[number]
export type BoardRunKey = typeof BOARD_RUN_KEYS[number]

export type BoardStep =
  | { kind: 'avg'; value: number }
  | { kind: 'gap'; key: BoardGapKey; value: number }
  | { kind: 'run'; key: BoardRunKey; value: number }

const GAP_SET = new Set<string>(BOARD_GAP_KEYS)
const RUN_SET = new Set<string>(BOARD_RUN_KEYS)

const GAP_LABEL: Record<BoardGapKey, string> = {
  unsafe: 'Unsafe Driving gap',
  crash: 'Crash gap',
  hos: 'Hours-of-Service gap',
  maint: 'Vehicle Maintenance gap',
  drugs: 'Drugs / Alcohol gap',
  hazmat: 'Hazmat gap',
  fitness: 'Driver Fitness gap'
}

const RUN_LABEL: Record<BoardRunKey, string> = {
  clean: 'clean inspection run',
  violation: 'violation run',
  vclear: 'run without vehicle OOS',
  dclear: 'run without driver OOS'
}

const CATEGORY_STEP: Record<string, BoardStep['kind'] | BoardGapKey | BoardRunKey> = {
  file_points: 'avg',
  gap_unsafe: 'unsafe',
  gap_crash: 'crash',
  gap_hos: 'hos',
  gap_maint: 'maint',
  gap_drugs: 'drugs',
  gap_hazmat: 'hazmat',
  gap_fitness: 'fitness',
  clean_run: 'clean',
  viol_run: 'violation',
  vclear_run: 'vclear',
  dclear_run: 'dclear'
}

function finiteStep(raw: string | null): number | null {
  if (raw == null || raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

export function parseBoardStep(params: URLSearchParams | null | undefined): BoardStep | null {
  if (!params) return null
  const avg = finiteStep(params.get('avg'))
  if (avg != null) return { kind: 'avg', value: avg }
  const gap = params.get('gap')
  const gapValue = finiteStep(params.get('gapv'))
  if (gap && GAP_SET.has(gap) && gapValue != null) return { kind: 'gap', key: gap as BoardGapKey, value: gapValue }
  const run = params.get('run')
  const runValue = finiteStep(params.get('runv'))
  if (run && RUN_SET.has(run) && runValue != null) return { kind: 'run', key: run as BoardRunKey, value: runValue }
  return null
}

export function boardStepFromCategory(category: string, value: number): BoardStep | null {
  if (!Number.isFinite(value)) return null
  const mapped = CATEGORY_STEP[category]
  if (!mapped) return null
  if (mapped === 'avg') return { kind: 'avg', value }
  if (GAP_SET.has(mapped)) return { kind: 'gap', key: mapped as BoardGapKey, value }
  if (RUN_SET.has(mapped)) return { kind: 'run', key: mapped as BoardRunKey, value }
  return null
}

export function boardStepQuery(step: BoardStep): Record<string, string> {
  if (step.kind === 'avg') return { f: '1', avg: String(step.value) }
  if (step.kind === 'gap') return { f: '1', gap: step.key, gapv: String(step.value) }
  return { f: '1', run: step.key, runv: String(step.value) }
}

export function boardStepHref(step: BoardStep): { path: string; query: Record<string, string> } {
  return { path: '/', query: boardStepQuery(step) }
}

export function boardStepLabel(step: BoardStep): string {
  if (step.kind === 'avg') return `AVG ${step.value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
  if (step.kind === 'gap') {
    const signed = step.value === 0 ? '0.0' : `${step.value > 0 ? '+' : '−'}${Math.abs(step.value).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
    return `${GAP_LABEL[step.key]} ${signed}`
  }
  return `${step.value.toLocaleString('en-US')} ${RUN_LABEL[step.key]}`
}

export function boardStepShareText(step: BoardStep, tied: number): string {
  const count = tied.toLocaleString('en-US')
  if (step.kind === 'avg') return `${count} carriers share this AVG`
  if (step.kind === 'gap') return `${count} carriers share this ${GAP_LABEL[step.key]}`
  return `${count} carriers share this ${RUN_LABEL[step.key]}`
}

export function boardStepCacheKey(step: BoardStep | null | undefined): string {
  if (!step) return ''
  if (step.kind === 'avg') return `avg:${step.value}`
  if (step.kind === 'gap') return `gap:${step.key}:${step.value}`
  return `run:${step.key}:${step.value}`
}
