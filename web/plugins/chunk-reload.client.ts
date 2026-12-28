// After a new Cloudflare Pages deploy, tabs holding the previous HTML can request
// superseded /_nuxt/*.js chunks and fail navigation. Reload once from the live
// deployment instead of leaving a broken route.
export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter()
  const key = 'tdot-chunk-reload-at'
  router.onError((error) => {
    const message = String(error?.message || error || '')
    if (!/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .* failed/i.test(message)) return
    try {
      const last = Number(sessionStorage.getItem(key) || 0)
      if (Date.now() - last < 30_000) return
      sessionStorage.setItem(key, String(Date.now()))
    } catch {
      // Private mode without sessionStorage: still reload once per error.
    }
    window.location.reload()
  })
})
