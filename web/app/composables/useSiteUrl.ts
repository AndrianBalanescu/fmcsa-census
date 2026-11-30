import { useRuntimeConfig } from '#imports'

// Shared base-URL resolution so links and data files work on any host path:
// root domains, GitHub Pages project sites (e.g. /transparentdot/), local preview.
let cachedBase: string | null = null

// Optional external artifact origin is supplied through Nuxt public runtime config.
// Without one, data stays same-origin; never silently route to another deployment.

// Datasets larger than the 25 MiB limit of static hosts (Cloudflare Pages, GitHub Pages)
// are served from the public R2 bucket when on the production Pages domain.
// Can be overridden via NUXT_PUBLIC_DATA_BASE_URL.
const R2_FALLBACK_BASE = 'https://pub-366a076ee6bc4251ae69923c1c69c802.r2.dev/'

function resolveBase(): string {
  if (cachedBase) return cachedBase
  let base = '/'
  if (typeof document !== 'undefined') {
    // Nuxt emits entry scripts under <base>/_nuxt/ - the most reliable base marker.
    const entry = document.querySelector('script[src*="_nuxt/"]') as HTMLScriptElement | null
    if (entry?.src && entry.src.includes('_nuxt/')) {
      base = entry.src.split('_nuxt/')[0] || '/'
    } else {
      base = window.location.href.replace(/[?#].*$/, '').replace(/\/?$/, '/')
    }
  }
  cachedBase = base.endsWith('/') ? base : `${base}/`
  return cachedBase
}

export function siteBase(): string {
  return resolveBase()
}

export function siteUrl(path = ''): string {
  const clean = path.replace(/^\/+/, '')
  if (clean.startsWith('data/')) {
    const configuredBase = useRuntimeConfig().public.dataBaseUrl
    if (configuredBase) return `${String(configuredBase).replace(/\/?$/, '/')}${clean}`

    // When deployed on Cloudflare Pages (or custom domain), large parquet partitions
    // (>25MB) live on R2 because Cloudflare Pages caps static assets at 25MB.
    if (typeof window !== 'undefined' && window.location.hostname.includes('pages.dev')) {
      return `${R2_FALLBACK_BASE}${clean}`
    }
  }
  if (import.meta.server) {
    const base = useRuntimeConfig().app.baseURL
    return `${base.replace(/\/?$/, '/')}${clean}`
  }
  return new URL(clean, resolveBase()).href
}
