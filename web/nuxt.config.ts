import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defineNuxtConfig } from 'nuxt/config'

// GitHub Pages serves this repo as a project site. The deploy workflow passes
// NUXT_APP_BASE_URL so assets, router and links resolve under the subpath;
// local dev keeps the root base.
const baseURL = process.env.NUXT_APP_BASE_URL || '/'
const devServer = process.env.npm_lifecycle_event === 'dev' || process.argv.includes('dev')

// `nuxt dev` would otherwise serve web/public/data, which is an older copy.
// The browser cannot read the live generation directly: that host does not
// allow a localhost origin. The dev server fetches it and answers on /data.
function devDataProxy(): { origin: string; prefix: string } | null {
  if (!devServer || process.env.NUXT_DEV_DATA === 'local') return null
  const pinned = (process.env.NUXT_PUBLIC_DATA_BASE_URL || '').trim()
  const base = pinned || liveGenerationBase()
  if (!base) return null
  const proxy = generationProxy(base)
  if (!proxy) {
    console.warn(`Dev data URL is not an https /generations/<id> base: ${base}`)
    return null
  }
  console.log(`Dev data: ${proxy.origin}${proxy.prefix}/data/`)
  return proxy
}

function liveGenerationBase(): string {
  const selector = process.env.NUXT_DEV_GENERATION_URL || 'https://ohmycarrier.com/data/generation.json'
  try {
    const raw = execFileSync('curl', ['-fsS', '--max-time', '15', selector], { encoding: 'utf8' })
    const parsed = JSON.parse(raw) as { data_base_url?: string }
    return String(parsed.data_base_url || '').trim()
  } catch (err) {
    console.warn(`Dev data stayed on public/data. Could not read ${selector}: ${err instanceof Error ? err.message : err}`)
    return ''
  }
}

function generationProxy(base: string): { origin: string; prefix: string } | null {
  let url: URL
  try { url = new URL(base) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.search || url.hash) return null
  const prefix = url.pathname.replace(/\/$/, '')
  if (!/^\/generations\/[^/]+$/.test(prefix)) return null
  return { origin: url.origin, prefix }
}

const dataProxy = devDataProxy()

// Published generations still carry the thin catalog. A local harvest bite in
// web/dev-bites lets the dev server answer those two files without the proxy.
function localDevBite(url: string | undefined): string | null {
  const path = (url || '').split('?')[0]
  const name = path === '/data/violation_codes.json' || path === '/data/violation_code_tops.json' || path === '/data/oos_recent.json'
    ? path.slice('/data/'.length)
    : ''
  if (!name) return null
  const file = join(process.cwd(), 'dev-bites', name)
  return existsSync(file) && statSync(file).isFile() ? file : null
}

export default defineNuxtConfig({
  compatibilityDate: '2026-10-22',
  runtimeConfig: {
    public: {
      // During dev the proxy keeps every data URL on localhost. A cross-origin
      // base here would skip the proxy and fail the browser's origin check.
      dataBaseUrl: dataProxy ? '' : (process.env.NUXT_PUBLIC_DATA_BASE_URL || '')
    }
  },
  vite: dataProxy
    ? {
        plugins: [{
          name: 'local-violation-bites',
          configureServer(server) {
            server.middlewares.use((req, res, next) => {
              const file = localDevBite(req.url)
              if (!file) {
                next()
                return
              }
              res.statusCode = 200
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.setHeader('Cache-Control', 'no-store')
              createReadStream(file).pipe(res)
            })
          }
        }],
        server: {
          proxy: {
            '/data': {
              target: dataProxy.origin,
              changeOrigin: true,
              secure: true,
              rewrite: (path) => `${dataProxy.prefix}${path}`,
              bypass(req) {
                return localDevBite(req.url) ? req.url : undefined
              }
            }
          }
        }
      }
    : undefined,
  ssr: true,
  css: [
    '~/assets/css/system.css',
    '~/assets/css/dashboard.css'
  ],
  app: {
    baseURL,
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'OhMyCarrier',
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Look up a carrier by DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date. In your browser.' },
        { name: 'theme-color', content: '#102c36' },
        { name: 'robots', content: 'index, follow' },
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: 'OhMyCarrier' },
        { property: 'og:title', content: 'OhMyCarrier' },
        { property: 'og:description', content: 'DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date.' },
        { name: 'twitter:card', content: 'summary' },
        { name: 'twitter:title', content: 'OhMyCarrier' },
        { name: 'twitter:description', content: 'DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date.' }
      ],
      link: [
        { rel: 'manifest', href: `${baseURL}manifest.webmanifest` },
        { rel: 'icon', type: 'image/svg+xml', href: `${baseURL}fish.svg` },
        { rel: 'icon', href: `${baseURL}favicon.ico` },
        { rel: 'apple-touch-icon', href: `${baseURL}icons/icon-192.png` }
      ]
    }
  },
  modules: [
    '@unocss/nuxt'
  ],
  nitro: {
    preset: 'static',
    routeRules: {
      '/': { ssr: true },
      '/**': { ssr: false },
      '/about': { ssr: true },
      '/faq': { ssr: true },
      '/practice': { ssr: true },
      '/sources': { ssr: true },
      '/verify': { ssr: true },
      '/license': { ssr: true },
      '/status': { ssr: false },
      '/stats': { ssr: false },
      '/teststats': { ssr: false }
    },
    prerender: {
      routes: [
        '/',
        '/status',
        '/stats',
        '/teststats',
        '/about',
        '/faq',
        '/practice',
        '/sources',
        '/license',
        '/verify'
      ]
    }
  }
})
