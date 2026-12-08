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
  document.addEventListener('pointerdown', (event) => {
    const gate = gateOf(event.target)
    releaseOthers(gate)
    if (gate) gate.classList.add('scroll-armed')
  }, true)

  document.addEventListener('wheel', (event) => {
    const gate = gateOf(event.target)
    if (!gate || event.deltaY === 0) return
    const armed = gate.classList.contains('scroll-armed')
    const max = gate.scrollHeight - gate.clientHeight
    const atTop = gate.scrollTop <= 0 && event.deltaY < 0
    const atBottom = gate.scrollTop >= max - 1 && event.deltaY > 0
    if (!armed || max <= 1 || atTop || atBottom) {
      event.preventDefault()
      window.scrollBy(0, event.deltaY)
    }
  }, { capture: true, passive: false })
})
