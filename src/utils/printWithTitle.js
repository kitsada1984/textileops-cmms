/**
 * Runs window.print() with a temporary document.title so browsers suggest the
 * expected PDF filename, restoring the previous title on afterprint (clearing
 * the fallback timer) or after a 60s fallback if afterprint never fires.
 */
export function printWithDocumentTitle(filename, { fallbackMs = 60000 } = {}) {
  if (typeof window === 'undefined') return
  const hasDocument = typeof document !== 'undefined'
  const prevTitle = hasDocument ? document.title : ''
  if (hasDocument && filename) {
    document.title = filename
  }
  let restored = false
  const restoreTitle = () => {
    if (restored) return
    restored = true
    if (hasDocument) {
      document.title = prevTitle
    }
  }
  const timerId = setTimeout(restoreTitle, fallbackMs)
  window.addEventListener('afterprint', () => {
    clearTimeout(timerId)
    restoreTitle()
  }, { once: true })
  window.print()
}
