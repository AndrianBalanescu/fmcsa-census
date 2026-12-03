/**
 * useCarrierPresentation.ts — Standardized Presentation & Formatting Primitives
 *
 * Centralizes carrier data formatting, raw-field display logic, and honest missing-vs-zero
 * semantics across CarrierCard, CarrierDashboard (dash/* primitives), and Changes views.
 *
 * Enforces the Honesty Charter:
 * - Absence is NEVER rendered as $0 or a negative verdict.
 * - Missing federal fields render as 'Not on filing' or '—' rather than synthetic defaults.
 * - Numbers always reflect raw federal counts without color-verdict bias.
 */

/**
 * Formats BIPD / cargo insurance amounts according to federal filing conventions.
 * Crucial honesty invariant: NULL means the filing is absent in the federal dataset,
 * NOT that coverage is $0. Rendering $0 would invent a number FMCSA never wrote.
 *
 * Avoids lossy rounding (e.g. 1750 becomes $1,750k or $1.75M, never rounded to $1.8M).
 */
export function formatInsurance(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return 'Not on filing'
  const str = String(val).trim()
  if (str === '0' || str === '00000') return '$0'
  const num = parseInt(str, 10)
  if (isNaN(num)) return str

  // If >= 1,000 (thousands), represent as millions or thousands without lossy rounding
  if (num >= 1000) {
    if (num % 1000 === 0) {
      return `$${num / 1000}M`
    }
    if (num % 100 === 0) {
      return `$${(num / 1000).toFixed(1)}M`
    }
    if (num % 10 === 0) {
      return `$${(num / 1000).toFixed(2)}M`
    }
    return `$${num.toLocaleString()}k`
  }
  return `$${num}k`
}

/**
 * Formats ISO timestamp to local readable format with explicit timezone label.
 */
export function formatTimestamp(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  try {
    const d = new Date(isoDate)
    if (isNaN(d.getTime())) return String(isoDate)
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    })
  } catch {
    return String(isoDate)
  }
}

/**
 * Formats calendar date string into readable ISO format (YYYY-MM-DD).
 * Handles:
 * - Standard ISO strings: '2026-10-22' or '2026-10-22T...'
 * - Compact federal dates: '20261022' -> '2026-10-22'
 * - Preserves raw string if unrecognized without timezone drift.
 */
export function formatDate(dateStr: string | null | undefined, emptyLabel = '—'): string {
  if (!dateStr || dateStr === 'null' || dateStr.trim() === '') return emptyLabel
  const trimmed = dateStr.trim()

  // Already clean ISO format YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed
  }

  // Compact federal census date format YYYYMMDD
  if (/^\d{8}$/.test(trimmed)) {
    const y = trimmed.slice(0, 4)
    const m = trimmed.slice(4, 6)
    const d = trimmed.slice(6, 8)
    return `${y}-${m}-${d}`
  }

  // ISO timestamp with time component YYYY-MM-DDTHH:mm:ss...
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return trimmed.slice(0, 10)
  }

  // Fallback for valid date objects without timezone shift
  try {
    const d = new Date(trimmed)
    if (isNaN(d.getTime())) return trimmed
    return d.toISOString().slice(0, 10)
  } catch {
    return trimmed
  }
}

/**
 * Formats rates/percentages (e.g. Out-of-Service rates).
 * Returns '—' for null/undefined to avoid asserting 0.0% when unrecorded.
 */
export function formatRate(rate: number | null | undefined, digits = 1): string {
  if (rate === null || rate === undefined || isNaN(Number(rate))) return '—'
  return `${Number(rate).toFixed(digits)}%`
}

/**
 * Formats raw numeric count, preserving explicit 0 vs missing.
 * Missing or null returns '—' by default (never coercing missing to zero).
 */
export function formatCount(val: number | null | undefined, emptyVal = '—'): string {
  if (val === null || val === undefined) return emptyVal
  const n = Number(val)
  if (isNaN(n)) return emptyVal
  return n.toLocaleString()
}

/**
 * Formats US/international phone number for clean compact display.
 */
export function formatPhoneDisplay(phone: string | null | undefined): string {
  if (!phone) return '—'
  const digits = String(phone).replace(/\D/g, '')
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`
  }
  return String(phone).trim()
}

/**
 * Formats city, state, zip and country into a readable address line.
 */
export function formatCityState(
  city?: string | null,
  st?: string | null,
  zip?: string | null,
  country?: string | null
): string {
  const parts: string[] = []
  if (city) parts.push(city.trim())
  if (st) {
    if (parts.length > 0) parts[parts.length - 1] += `, ${st.trim()}`
    else parts.push(st.trim())
  }
  if (zip) parts.push(zip.trim())
  if (country && country.trim() !== 'US') parts.push(`(${country.trim()})`)
  return parts.join(' ') || '—'
}

/**
 * HTML escaper for safe v-html highlighting.
 */
export function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[m] || m))
}

/**
 * Highlights search matches within text using an accessible, bold highlight tag.
 * Splits on unescaped text first to prevent accidental HTML entity corruption.
 */
export function highlightMatch(
  text: string | number | null | undefined,
  query?: string
): string {
  if (text === null || text === undefined) return ''
  const str = String(text)
  const q = query?.trim()
  if (!q) return escapeHtml(str)

  const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`(${escapedQ})`, 'gi')
  const parts = str.split(regex)

  return parts.map(part => {
    if (part.toLowerCase() === q.toLowerCase()) {
      return `<mark class="bg-amber-100 text-slate-900 font-bold px-0.5 rounded">${escapeHtml(part)}</mark>`
    }
    return escapeHtml(part)
  }).join('')
}
