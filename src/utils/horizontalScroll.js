// src/utils/horizontalScroll.js
// Utility to enable desktop mouse horizontal scrolling (wheel & drag-to-scroll)
// for containers with overflow-x-auto, .no-scrollbar, .scrollbar-none, .tab-strip, etc.

/**
 * Finds the nearest scrollable horizontal container from a target element.
 * Targets elements that have .no-scrollbar, .scrollbar-none, .tab-strip, or [data-horizontal-scroll],
 * or any container with horizontal overflow where scrollWidth > clientWidth.
 */
export function findHorizontalScrollContainer(target) {
  let curr = target
  while (curr && curr !== document.body && curr !== document.documentElement) {
    // Never hijack inside editable inputs or textareas
    if (curr.tagName === 'INPUT' || curr.tagName === 'TEXTAREA' || curr.tagName === 'SELECT') {
      return null
    }

    const hasScrollClass =
      curr.classList?.contains('no-scrollbar') ||
      curr.classList?.contains('scrollbar-none') ||
      curr.classList?.contains('tab-strip') ||
      curr.hasAttribute?.('data-horizontal-scroll')

    if (hasScrollClass) {
      if (curr.scrollWidth > curr.clientWidth + 1) {
        return curr
      }
    }

    curr = curr.parentElement
  }
  return null
}

/**
 * Attaches global desktop listeners for wheel and drag-to-scroll.
 * Wheel: Translates vertical wheel to horizontal scroll if the container can scroll.
 * When at edges, allows normal vertical page scroll.
 * Drag: Allows left-click drag to scroll like on mobile/touch, without breaking normal button clicks.
 */
export function setupDesktopHorizontalScroll(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return () => {}

  // 1. Wheel listener
  const handleWheel = (e) => {
    // If Shift key is pressed, native browser handles horizontal scroll already
    if (e.shiftKey) return

    // Only convert vertical delta to horizontal if deltaY is primary
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return

    const container = findHorizontalScrollContainer(e.target)
    if (!container) return

    const maxScroll = container.scrollWidth - container.clientWidth
    if (maxScroll <= 0) return

    const delta = e.deltaY
    const currentScroll = container.scrollLeft

    // If scrolling right (delta > 0)
    if (delta > 0 && currentScroll < maxScroll - 1) {
      container.scrollLeft = Math.min(maxScroll, currentScroll + delta)
      e.preventDefault()
    }
    // If scrolling left (delta < 0)
    else if (delta < 0 && currentScroll > 1) {
      container.scrollLeft = Math.max(0, currentScroll + delta)
      e.preventDefault()
    }
    // Otherwise at boundary -> do NOT preventDefault, let page scroll vertically!
  }

  // 2. Drag-to-scroll listener
  let isPointerDown = false
  let isDragging = false
  let startX = 0
  let startScrollLeft = 0
  let activeContainer = null

  const handleMouseDown = (e) => {
    // Only primary (left) button
    if (e.button !== 0) return
    // Ignore if clicking interactive inputs
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
      return
    }

    const container = findHorizontalScrollContainer(e.target)
    if (!container) return

    isPointerDown = true
    isDragging = false
    startX = e.clientX
    startScrollLeft = container.scrollLeft
    activeContainer = container
  }

  const handleMouseMove = (e) => {
    if (!isPointerDown || !activeContainer) return

    const deltaX = e.clientX - startX
    if (!isDragging && Math.abs(deltaX) > 5) {
      isDragging = true
      activeContainer.classList.add('select-none')
    }

    if (isDragging) {
      activeContainer.scrollLeft = startScrollLeft - deltaX
      e.preventDefault()
    }
  }

  // Capture and swallow the next click event so buttons underneath don't fire.
  // The safety timer must be cleared on unmount and must never assume the
  // window still exists when it fires (test teardown / hot reload).
  let captureClickTimer = null
  let activeCaptureClick = null

  const clearCaptureClick = () => {
    if (captureClickTimer !== null) {
      clearTimeout(captureClickTimer)
      captureClickTimer = null
    }
    if (activeCaptureClick && typeof win?.removeEventListener === 'function') {
      win.removeEventListener('click', activeCaptureClick, true)
    }
    activeCaptureClick = null
  }

  const handleMouseUp = () => {
    if (isDragging && activeContainer) {
      activeContainer.classList.remove('select-none')

      clearCaptureClick()
      const captureClick = (e) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        clearCaptureClick()
      }
      activeCaptureClick = captureClick
      win.addEventListener('click', captureClick, true)
      // Safety timeout to clean up capture listener in case click never fires
      captureClickTimer = setTimeout(clearCaptureClick, 50)
    }

    isPointerDown = false
    isDragging = false
    activeContainer = null
  }

  win.addEventListener('wheel', handleWheel, { passive: false })
  win.addEventListener('mousedown', handleMouseDown)
  win.addEventListener('mousemove', handleMouseMove, { passive: false })
  win.addEventListener('mouseup', handleMouseUp)

  return () => {
    clearCaptureClick()
    win.removeEventListener('wheel', handleWheel)
    win.removeEventListener('mousedown', handleMouseDown)
    win.removeEventListener('mousemove', handleMouseMove)
    win.removeEventListener('mouseup', handleMouseUp)
  }
}
