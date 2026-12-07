import { onBeforeUnmount, ref } from 'vue'

/** Clipboard write plus the in-chip "Copied" / "Copy failed" text phone and email already use. */
export function useCopyFlash(ms = 1600) {
  const copied = ref(false)
  const copyError = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  function armTimer() {
    clearTimer()
    timer = setTimeout(() => {
      copied.value = false
      copyError.value = false
      timer = null
    }, ms)
  }

  function copyViaTextarea(text: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.top = '0'
      ta.style.left = '-9999px'
      document.body.appendChild(ta)
      ta.focus()
      ta.select()
      let ok = false
      try {
        ok = document.execCommand('copy')
      } catch (err) {
        document.body.removeChild(ta)
        reject(err)
        return
      }
      document.body.removeChild(ta)
      if (ok) resolve()
      else reject(new Error('copy failed'))
    })
  }

  function copy(text: string, e?: MouseEvent) {
    const value = text.trim()
    if (!value) return
    if (e) e.stopPropagation()
    copyError.value = false
    const write = navigator?.clipboard?.writeText
      ? navigator.clipboard.writeText(value).catch(() => copyViaTextarea(value))
      : copyViaTextarea(value)
    write.then(() => {
      copied.value = true
      armTimer()
    }).catch(() => {
      copyError.value = true
      armTimer()
    })
  }

  function label(value: string) {
    if (copied.value) return 'Copied'
    if (copyError.value) return 'Copy failed'
    return value
  }

  function title(idle: string) {
    if (copied.value) return 'Copied'
    if (copyError.value) return 'Copy failed'
    return idle
  }

  onBeforeUnmount(clearTimer)

  return { copied, copyError, copy, label, title }
}
