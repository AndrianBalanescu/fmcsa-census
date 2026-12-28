// Shared by the three lab pulse views only. Deleting this folder and pages/testpulse.vue removes them.
import type { InspectionPulseDay } from '~/composables/useInspectionPulse'

export interface PulseSum { inspections: number; oos: number }

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const yearOf = (date: number) => Math.floor(date / 10000)
export const monthOf = (date: number) => Math.floor(date / 100) % 100
export const dayOf = (date: number) => date % 100
export const ymd = (year: number, month: number, day: number) => year * 10000 + month * 100 + day

export function todayYmd() {
  const now = new Date()
  return ymd(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate())
}

export function isoDate(date: number) {
  const text = String(date)
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
}

/** Every calendar year from the first history row through the newest one or today, newest first. */
export function yearsOf(days: InspectionPulseDay[]) {
  if (!days.length) return [] as number[]
  const first = yearOf(days[0]!.date)
  const last = Math.max(yearOf(days[days.length - 1]!.date), yearOf(todayYmd()))
  return Array.from({ length: last - first + 1 }, (_, i) => last - i)
}

export function sumOf(days: InspectionPulseDay[]): PulseSum {
  return days.reduce((sum, d) => ({ inspections: sum.inspections + d.inspections, oos: sum.oos + d.oosEvents }), { inspections: 0, oos: 0 })
}

export function sumText(sum: PulseSum) {
  return `${sum.inspections.toLocaleString('en-US')} history rows · ${sum.oos.toLocaleString('en-US')} with recorded OOS`
}
