import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { join, resolve } from 'node:path'
import { defineNuxtConfig } from 'nuxt/config'

// GitHub Pages serves this repo as a project site. The deploy workflow passes
// NUXT_APP_BASE_URL so assets, router and links resolve under the subpath;
// local dev keeps the root base.
const baseURL = process.env.NUXT_APP_BASE_URL || '/'
const devServer = process.env.npm_lifecycle_event === 'dev' || process.argv.includes('dev')

// `nuxt dev` would otherwise serve web/public/data, which is an older copy.
// The browser cannot read the live generation directly: that host does not
// allow a localhost origin. The dev server fetches it and answers on /data.
function devDataProxy(): { selector: string; base: string } | null {
  if (!devServer || process.env.NUXT_DEV_DATA === 'local') return null
  const pinned = (process.env.NUXT_PUBLIC_DATA_BASE_URL || '').trim()
  const selector = process.env.NUXT_DEV_GENERATION_URL || 'https://ohmycarrier.com/data/generation.json'
  const base = pinned || liveGenerationBase(selector)
  if (!base) return null
  const proxy = generationProxy(base)
  if (!proxy) {
    console.warn(`Dev data URL is not an https /generations/<id> base: ${base}`)
    return null
  }
  console.log(`Dev data: ${proxy.origin}${proxy.prefix}/data/ (generation re-resolved from ${selector})`)
  return { selector, base }
}

function liveGenerationBase(selector: string): string {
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

function devDataPlugin(config: { selector: string; base: string }) {
  return {
    name: 'local-dev-data-proxy',
    configureServer(server: any) {
      // Resolve the live generation pointer per request (short TTL), so a
      // long-running dev server follows a publication without a restart.
      let cachedBase = config.base
      let cachedAt = 0
      function currentBase(): string {
        const pinned = (process.env.NUXT_PUBLIC_DATA_BASE_URL || '').trim()
        if (pinned) return pinned
        if (Date.now() - cachedAt < 15_000) return cachedBase
        const next = liveGenerationBase(config.selector)
        if (generationProxy(next)) cachedBase = next
        cachedAt = Date.now()
        return cachedBase
      }
      server.middlewares.use((req: any, res: any, next: () => void) => {
        const file = localDevBite(req.url)
        if (file) {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          createReadStream(file).pipe(res)
          return
        }
        const url = req.url || ''
        if (!url.startsWith('/data/')) {
          next()
          return
        }
        const proxy = generationProxy(currentBase())
        if (!proxy) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end('{"error":"Dev data generation base is invalid"}')
          return
        }
        // data/harvest-status.json is a mutable pointer at the data host root,
        // beside data/generation.json, not a file under generations/<id>.
        const target = url.split('?')[0] === '/data/harvest-status.json'
          ? new URL('/data/harvest-status.json', proxy.origin)
          : new URL(proxy.prefix + url, proxy.origin)
        const headers: Record<string, string> = {}
        for (const name of ['range', 'accept', 'if-none-match', 'if-modified-since']) {
          const value = req.headers[name]
          if (typeof value === 'string') headers[name] = value
        }
        headers['user-agent'] = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'curl/8.5.0'
        const upstream = httpsRequest(target, { method: req.method, headers }, (response) => {
          res.statusCode = response.statusCode || 502
          for (const [key, value] of Object.entries(response.headers)) {
            if (value === undefined || key === 'transfer-encoding' || key === 'connection') continue
            res.setHeader(key, value)
          }
          if (url.split('?')[0] === '/data/generation.json' || url.split('?')[0] === '/data/harvest-status.json') res.setHeader('Cache-Control', 'no-store')
          response.pipe(res)
        })
        upstream.on('error', (error: Error) => {
          if (res.headersSent) {
            res.destroy()
            return
          }
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: `Dev data proxy failed: ${error.message}` }))
        })
        req.pipe(upstream)
      })
    }
  }
}

export default defineNuxtConfig({
  compatibilityDate: '2026-10-22',
  runtimeConfig: {
    public: {
      // During dev the proxy keeps every data URL on localhost. A cross-origin
      // base here would skip the proxy and fail the browser's origin check.
      dataBaseUrl: dataProxy ? '' : (process.env.NUXT_PUBLIC_DATA_BASE_URL || ''),
      // Optional shared DuckDB query server (scripts/query_api.py). Empty means
      // every search runs in the browser, exactly as before.
      serverSearchUrl: (process.env.NUXT_PUBLIC_SERVER_SEARCH_URL || '').trim()
    }
  },
  vite: {
    build: {
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/chart.js') || id.includes('node_modules/@kurkle/color')) {
              return 'vendor-charts'
            }
          }
        }
      }
    },
    ...(dataProxy ? { plugins: [devDataPlugin(dataProxy)] } : {})
  },
  ssr: true,
  experimental: {
    // Static hosts resolve /_payload.json as a directory. Keep the small Nuxt
    // payload in the HTML instead of requesting a path that redirects to HTML.
    payloadExtraction: false
  },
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
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'description', content: 'Look up a carrier by DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date. In your browser.' },
        { name: 'theme-color', content: '#102c36' },
        { name: 'robots', content: 'index, follow' },
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: 'OhMyCarrier' },
        { property: 'og:title', content: 'OhMyCarrier' },
        { property: 'og:description', content: 'DOT, MC, name, phone, email, VIN, or plate. Authority, insurance, inspections, and the snapshot date.' },
        { property: 'og:image', content: 'https://ohmycarrier.com/og-image.png' },
        { property: 'og:image:width', content: '1200' },
        { property: 'og:image:height', content: '630' },
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:image', content: 'https://ohmycarrier.com/og-image.png' },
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
    '@unocss/nuxt',
    '@pinia/nuxt'
  ],
  hooks: {
    'nitro:build:public-assets'(nitro) {
      const dir = resolve(nitro.options.output.publicDir)
      mkdirSync(dir, { recursive: true })
      const redirectsPath = resolve(dir, '_redirects')
      const existingRedirects = existsSync(redirectsPath) ? readFileSync(redirectsPath, 'utf8').trimEnd() : ''
      writeFileSync(redirectsPath, `${existingRedirects}${existingRedirects ? '\n' : ''}${baseURL}embed/*  ${baseURL}embed/0/  200\n${baseURL}verify  ${baseURL}settings/  301\n${baseURL}verify/  ${baseURL}settings/  301\n`)
      const headersPath = resolve(dir, '_headers')
      const embedHeaderBlock = [
        `${baseURL}embed/*`,
        '  ! X-Frame-Options',
        '  ! Cross-Origin-Opener-Policy',
        '  ! Cross-Origin-Resource-Policy',
        '  Content-Security-Policy: frame-ancestors *',
        ''
      ].join('\n')
      if (existsSync(headersPath)) {
        const existing = readFileSync(headersPath, 'utf8')
        if (!existing.includes(`${baseURL}embed/*`)) {
          writeFileSync(headersPath, `${existing.trimEnd()}\n\n${embedHeaderBlock}`)
        }
      } else {
        writeFileSync(headersPath, `/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n\n${embedHeaderBlock}`)
      }
      const notFoundPath = resolve(dir, '404.html')
      if (existsSync(notFoundPath)) {
        let html = readFileSync(notFoundPath, 'utf8')
        html = html.replace(/<title>[^<]*<\/title>/, '<title>Page not found — OhMyCarrier</title>')
        if (!html.includes('name="robots"')) {
          html = html.replace('</head>', '<meta name="robots" content="noindex"></head>')
        } else {
          html = html.replace(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="noindex">')
        }
        writeFileSync(notFoundPath, html)
      }
    }
  },
  nitro: {
    preset: 'static',
    routeRules: {
      '/': { ssr: true },
      '/**': { ssr: false },
      '/faq': { ssr: true },
      '/privacy': { ssr: true },
      '/report': { ssr: true },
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
        '/embed/0',
        '/faq',
        '/privacy',
        '/report',
        '/license'
      ]
    }
  }
})
