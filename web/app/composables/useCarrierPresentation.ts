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

/** Exact grouped count. A blank stays an em dash. */
export function exactCount(value: number | null | undefined): string {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return Number(value).toLocaleString('en-US')
}

/** Signed file-points gap with one decimal. Zero prints 0.0, a blank stays blank. */
export function signedPoints(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return ''
  if (n === 0) return '0.0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`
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
 * List-cell count. Under one million the grouped digits are the label.
 * One million and above prints millions or billions (`2.1mln`) so the
 * cell stays within about seven characters. The exact count stays on the title.
 */
export function formatFitCount(val: number | null | undefined, emptyVal = '—'): string {
  if (val === null || val === undefined) return emptyVal
  const n = Number(val)
  if (isNaN(n)) return emptyVal
  const sign = n < 0 ? '-' : ''
  const v = Math.abs(n)
  if (v < 1_000_000) return sign + Math.round(v).toLocaleString('en-US')
  const millions = v / 1_000_000
  if (millions < 999.95 && Math.round(millions) < 1000) return sign + fitMagnitude(millions, 'mln')
  return sign + fitMagnitude(v / 1_000_000_000, 'bln')
}

function fitMagnitude(scaled: number, unit: 'mln' | 'bln'): string {
  const tenth = Math.round(scaled * 10) / 10
  const body = scaled < 100 && Math.abs(tenth - Math.round(tenth)) >= 0.05
    ? tenth.toFixed(1)
    : String(Math.round(scaled))
  return body + unit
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

/** Soft cap for trade-name / DBA display. Full census text stays in the title. */
export const TRADE_NAME_LIMIT = 52

/**
 * Truncates a census DBA / trade-name string for list and card headlines.
 * Prefers cutting on an " OR " boundary so multi-name filings stay readable.
 * Does not pick a "primary" brand — the ellipsis is display-only.
 */
export function truncateTradeName(text: string | null | undefined, max = TRADE_NAME_LIMIT): string {
  const raw = String(text ?? '').trim()
  if (!raw || raw.length <= max) return raw
  const cut = raw.slice(0, Math.max(8, max - 1))
  const orAt = cut.lastIndexOf(' OR ')
  if (orAt >= Math.floor(max * 0.4)) return `${cut.slice(0, orAt)}…`
  const word = cut.replace(/\s+\S*$/, '').trimEnd()
  return `${word || cut}…`
}

/**
 * Headline hierarchy: trade name (DBA) leads when present; legal name stays secondary.
 * Absence of DBA keeps the legal name as the only headline. Copy/export still use raw fields.
 */
export function carrierHeadline(
  legal: string | null | undefined,
  dba: string | null | undefined,
  max = TRADE_NAME_LIMIT
): { primary: string; primaryFull: string; legal: string; showLegal: boolean; title: string } {
  const name = String(legal ?? '').trim()
  const trade = String(dba ?? '').trim()
  if (trade) {
    const same = !!name && name.toUpperCase() === trade.toUpperCase()
    return {
      primary: truncateTradeName(trade, max),
      primaryFull: trade,
      legal: name,
      showLegal: !!name && !same,
      title: name ? `DBA: ${trade}\nLegal: ${name}` : `DBA: ${trade}`,
    }
  }
  return {
    primary: name || '(NAME NOT ON FILE)',
    primaryFull: name || '',
    legal: name,
    showLegal: false,
    title: name || 'Legal name not on file',
  }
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
function markHit(text: string): string {
  return `<mark class="omc-hit">${escapeHtml(text)}</mark>`
}

/** A digit query still marks a phone or docket that shows dashes between the digits. */
function highlightDigits(text: string, digits: string): string | null {
  const positions: number[] = []
  for (let i = 0; i < text.length; i++) if (/\d/.test(text[i]!)) positions.push(i)
  const stream = positions.map(i => text[i]).join('')
  const at = stream.indexOf(digits)
  if (at < 0) return null
  const start = positions[at]!
  const end = positions[at + digits.length - 1]!
  return escapeHtml(text.slice(0, start)) + markHit(text.slice(start, end + 1)) + escapeHtml(text.slice(end + 1))
}

export function highlightMatch(
  text: string | number | null | undefined,
  query?: string
): string {
  if (text === null || text === undefined) return ''
  const str = String(text)
  const q = query?.trim()
  if (!q) return escapeHtml(str)

  const tokens = [...new Set(q.split(/\s+/).map(part => part.trim()).filter(part => part.length >= 2))]
    .sort((a, b) => b.length - a.length)
  const digits = q.replace(/\D/g, '')
  if (digits.length >= 3 && !tokens.some(token => str.toLowerCase().includes(token.toLowerCase()))) {
    const loose = highlightDigits(str, digits)
    if (loose) return loose
  }
  if (!tokens.length) return escapeHtml(str)

  const pattern = tokens.map(token => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const regex = new RegExp(`(${pattern})`, 'gi')
  return str.split(regex).map(part => {
    const hit = tokens.some(token => part.toLowerCase() === token.toLowerCase())
    return hit ? markHit(part) : escapeHtml(part)
  }).join('')
}
