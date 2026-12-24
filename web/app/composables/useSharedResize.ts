/** One ResizeObserver for every list row that needs a fit decision.
 *  Fifty rows mount together, so fifty observers would register fifty watches
 *  on the same layout. Each row registers its elements and gets its own callback. */

const callbacks = new Map<Element, () => void>()
let observer: ResizeObserver | null = null

export function observeSharedResize(el: Element, cb: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  if (!observer) {
    observer = new ResizeObserver((entries) => {
      for (const entry of entries) callbacks.get(entry.target)?.()
    })
  }
  callbacks.set(el, cb)
  observer.observe(el)
  return () => {
    callbacks.delete(el)
    observer?.unobserve(el)
  }
}
