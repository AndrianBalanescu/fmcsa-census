// Pure Google Maps / Google Images link builders.
//
// Rules these helpers obey (AGENTS.md honesty charter):
// - Pure functions: no window/document access, safe to import in SSR code paths.
// - A label is navigation, not proof: nothing here asserts that a carrier
//   currently owns the make/model being searched — callers must present the
//   link as a search shortcut only.
// - Missing data returns `null` (absence is not a negative; F5): callers
//   render nothing rather than a generic "open maps" link over a blank query.

const MAPS_SEARCH_URL = 'https://www.google.com/maps/search/'
const IMAGES_SEARCH_URL = 'https://www.google.com/search'

export interface StructuredAddress {
  street?: string | number | null
  city?: string | number | null
  /** Literal value, passed through verbatim — no normalization, no country guessing. */
  state?: string | number | null
  zip?: string | number | null
  /** Literal country (e.g. "USA", "Canada"), placed after zip, before extra. */
  country?: string | number | null
  /** Optional additional qualifier (county, suite, route). */
  extra?: string | number | null
}

export type MapsAddressInput = string | StructuredAddress | null | undefined

function normalizePart(v: string | number | null | undefined): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s ? s : null
}

// ZIP handling policy (corrected after review): the helper does NOT attempt
// to recover leading zeros. A caller passing a numeric ZIP already lost the
// leading zero at parse time; padding an integer to 5 digits is a
// US-specific guess. Strings pass verbatim.

/**
 * Build the standard Google Maps search URL for an address.
 *
 * Accepts either:
 *  - a raw string address (pipe- or comma-delimited is fine; pipes are
 *    normalized to comma-space so the query reads naturally in Maps)
 *  - a structured address object (street → city → state → zip → country →
 *    extra; every field is a literal, passed through verbatim).
 *
 * ZIP and country values are never normalized or guessed: a leading-zero
 * ZIP must be supplied by the caller as a string ("01234"); numeric 1234 is
 * sent as "1234" — no US-specific padding is invented here. `state` keeps
 * its literal value with no "USA" rewriting or detection.
 *
 * Returns `null` for null/blank input or when a structured address yields
 * no query parts, so callers can drop the link instead of showing an
 * empty map search.
 */
export function googleMapsSearchUrl(address: MapsAddressInput): string | null {
  let query: string | null = null

  if (typeof address === 'string') {
    const raw = address.trim()
    if (!raw) return null
    query = raw.includes('|') ? raw.split('|').map(s => s.trim()).filter(Boolean).join(', ') : raw
    query = query.trim() || null
  } else if (address && typeof address === 'object') {
    const parts = [
      normalizePart(address.street),
      normalizePart(address.city),
      normalizePart(address.state),
      normalizePart(address.zip),
      normalizePart(address.country),
      normalizePart(address.extra)
    ].filter((p): p is string => p !== null)
    query = parts.join(', ') || null
  }

  if (!query) return null
  const params = new URLSearchParams()
  params.set('api', '1')
  params.set('query', query)
  return `${MAPS_SEARCH_URL}?${params.toString()}`
}

/**
 * Build a Google Images search URL for a tractor make/model label, for
 * callers that want a "What does this look like?" visual lookup.
 *
 * Placeholder-only labels (e.g. `Chassis`, `Series`, `Unknown`, `N/A` —
 * matched case-insensitively as whole values, never substrings) are
 * filtered out rather than turned into a meaningless query; legitimate
 * model names pass through untouched.
 *
 * This is a search shortcut. It carries no claim that the searched
 * entity owns the vehicle.
 */
export const IMAGE_LABEL_PLACEHOLDERS: ReadonlySet<string> = new Set([
  'chassis',
  'series',
  'unknown',
  'n/a',
  'na',
  'none',
  'null',
  'not specified',
  'not available',
  'other',
  '-'
])

export function googleImagesSearchUrl(
  make?: string | number | null,
  model?: string | number | null
): string | null {
  const terms: string[] = []
  for (const v of [make, model]) {
    const p = normalizePart(v)
    // "Series BD49" is an unmapped VIN fragment, not a model name.
    if (p !== null && !IMAGE_LABEL_PLACEHOLDERS.has(p.toLowerCase()) && !/^series\s+[a-z0-9]+$/i.test(p)) {
      terms.push(p)
    }
  }
  if (terms.length === 0) return null
  if (terms.length === 1) terms.push('truck')
  const params = new URLSearchParams()
  params.set('q', terms.join(' '))
  params.set('udm', '2')
  return `${IMAGES_SEARCH_URL}?${params.toString()}`
}

/**
 * Anchor attributes for opening a link in a new tab with a noopener
 * relationship. Anchors are the preferred mechanism for callers; use
 * this so `rel="noopener noreferrer"` is never mistyped.
 */
export interface NewTabAnchorAttrs {
  target: '_blank'
  rel: 'noopener noreferrer'
}

export function newTabAnchorAttrs(): NewTabAnchorAttrs {
  return { target: '_blank', rel: 'noopener noreferrer' }
}

/**
 * Programmatic new-tab opener, browser-only safe: on the server
 * (or any non-browser environment) it is a no-op returning `false`
 * instead of throwing. Opening is disabled until the popup gains an
 * `opener`; setting `opener = null` belt-and-braces the noopener
 * guarantee for engines that ignore feature strings.
 */
export function openInNewTab(url: string): boolean {
  if (typeof window === 'undefined' || typeof window.open !== 'function') return false
  const popup = window.open(url, '_blank', 'noopener,noreferrer')
  if (popup) {
    try {
      popup.opener = null
    } catch {
      // Cross-origin popups can refuse property writes; noopener was
      // already requested via window.open features.
    }
  }
  return popup !== null
}
