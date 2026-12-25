import { onScopeDispose } from 'vue'

const GATE = '.obs-scroll-gate, .model-scroll, .side-scroll'

function gateOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const found = target.closest(GATE)
  return found instanceof HTMLElement ? found : null
}

function releaseOthers(keep: HTMLElement | null) {
  document.querySelectorAll('.scroll-armed').forEach(node => {
    if (node !== keep) node.classList.remove('scroll-armed')
  })
}

export default defineNuxtPlugin(() => {
  let active = true

  const onPointerDown = (event: PointerEvent) => {
    const gate = gateOf(event.target)
    releaseOthers(gate)
    if (gate) gate.classList.add('scroll-armed')
  }

  const onWheel = (event: WheelEvent) => {
    if (event.deltaY === 0 || event.ctrlKey || event.metaKey) return
    const gate = gateOf(event.target)
    if (!gate) return
    if (!gate.classList.contains('scroll-armed')) return
    const max = gate.scrollHeight - gate.clientHeight
    const atTop = gate.scrollTop <= 0 && event.deltaY < 0
    const atBottom = gate.scrollTop >= max - 1 && event.deltaY > 0
    if (max <= 1 || atTop || atBottom) {
      // Release the armed inner scroll so native page scrolling (and trackpad inertia) takes over.
      gate.classList.remove('scroll-armed')
    }
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('wheel', onWheel, { capture: true, passive: true })

  const cleanup = () => {
    if (!active) return
    active = false
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('wheel', onWheel, true)
  }

  onScopeDispose(cleanup)
  if (import.meta.hot) import.meta.hot.dispose(cleanup)
})
