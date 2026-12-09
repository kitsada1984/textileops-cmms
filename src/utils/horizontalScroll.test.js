import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  findHorizontalScrollContainer,
  setupDesktopHorizontalScroll,
} from './horizontalScroll'

describe('horizontalScroll utility', () => {
  let container
  let childBtn
  let cleanup

  beforeEach(() => {
    // Setup DOM tree
    container = document.createElement('div')
    container.className = 'no-scrollbar'
    // Mock scroll dimensions
    Object.defineProperty(container, 'scrollWidth', { value: 500, configurable: true })
    Object.defineProperty(container, 'clientWidth', { value: 200, configurable: true })
    container.scrollLeft = 0

    childBtn = document.createElement('button')
    childBtn.textContent = 'Action'
    container.appendChild(childBtn)
    document.body.appendChild(container)
  })

  afterEach(() => {
    if (cleanup) cleanup()
    vi.useRealTimers()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  describe('findHorizontalScrollContainer', () => {
    it('finds ancestor container with no-scrollbar when overflowing', () => {
      const found = findHorizontalScrollContainer(childBtn)
      expect(found).toBe(container)
    })

    it('returns null if target is an INPUT or TEXTAREA', () => {
      const input = document.createElement('input')
      container.appendChild(input)
      expect(findHorizontalScrollContainer(input)).toBeNull()
    })

    it('returns null if container does not overflow', () => {
      const nonOverflow = document.createElement('div')
      nonOverflow.className = 'no-scrollbar'
      Object.defineProperty(nonOverflow, 'scrollWidth', { value: 200, configurable: true })
      Object.defineProperty(nonOverflow, 'clientWidth', { value: 200, configurable: true })
      document.body.appendChild(nonOverflow)
      const btn = document.createElement('button')
      nonOverflow.appendChild(btn)

      expect(findHorizontalScrollContainer(btn)).toBeNull()
    })
  })

  describe('setupDesktopHorizontalScroll wheel conversion', () => {
    it('scrolls horizontally and calls preventDefault when rolling down', () => {
      cleanup = setupDesktopHorizontalScroll(window)

      const event = new Event('wheel', { bubbles: true, cancelable: true })
      event.deltaY = 50
      event.deltaX = 0
      const preventSpy = vi.spyOn(event, 'preventDefault')

      childBtn.dispatchEvent(event)

      expect(container.scrollLeft).toBe(50)
      expect(preventSpy).toHaveBeenCalled()
    })

    it('does not call preventDefault when already at the end (allows page vertical scroll)', () => {
      cleanup = setupDesktopHorizontalScroll(window)

      // Set to max scroll: 500 - 200 = 300
      container.scrollLeft = 300

      const event = new Event('wheel', { bubbles: true, cancelable: true })
      event.deltaY = 50
      event.deltaX = 0
      const preventSpy = vi.spyOn(event, 'preventDefault')

      childBtn.dispatchEvent(event)

      expect(container.scrollLeft).toBe(300)
      expect(preventSpy).not.toHaveBeenCalled()
    })

    it('does not call preventDefault when already at the beginning and scrolling up', () => {
      cleanup = setupDesktopHorizontalScroll(window)

      container.scrollLeft = 0

      const event = new Event('wheel', { bubbles: true, cancelable: true })
      event.deltaY = -50
      event.deltaX = 0
      const preventSpy = vi.spyOn(event, 'preventDefault')

      childBtn.dispatchEvent(event)

      expect(container.scrollLeft).toBe(0)
      expect(preventSpy).not.toHaveBeenCalled()
    })

    it('ignores wheel when shiftKey is true (lets browser handle native shift-wheel)', () => {
      cleanup = setupDesktopHorizontalScroll(window)

      const event = new Event('wheel', { bubbles: true, cancelable: true })
      event.deltaY = 50
      event.shiftKey = true
      const preventSpy = vi.spyOn(event, 'preventDefault')

      childBtn.dispatchEvent(event)

      expect(container.scrollLeft).toBe(0)
      expect(preventSpy).not.toHaveBeenCalled()
    })
  })

  describe('setupDesktopHorizontalScroll drag to scroll', () => {
    it('drags horizontally when mouse moves > 5px and cancels button click', () => {
      cleanup = setupDesktopHorizontalScroll(window)

      let buttonClicked = false
      childBtn.addEventListener('click', () => {
        buttonClicked = true
      })

      // Mousedown
      childBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100 }))

      // Mousemove > 5px (drag left by 40px)
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 60 }))
      expect(container.scrollLeft).toBe(40)

      // Mouseup
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 60 }))

      // Simulated click event after drag should be intercepted
      const clickEvt = new MouseEvent('click', { bubbles: true, cancelable: true })
      childBtn.dispatchEvent(clickEvt)

      expect(buttonClicked).toBe(false)
    })

    it('clears the click-capture safety timer when unmounted after a drag', () => {
      vi.useFakeTimers()
      cleanup = setupDesktopHorizontalScroll(window)

      childBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100 }))
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 60 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 60 }))

      const removeSpy = vi.spyOn(window, 'removeEventListener')
      cleanup()
      cleanup = null
      removeSpy.mockClear()

      // A stale 50ms timer firing after unmount used to call removeEventListener
      // on a torn-down window and crash the whole test run.
      vi.runOnlyPendingTimers()
      expect(removeSpy).not.toHaveBeenCalledWith('click', expect.any(Function), true)
    })

    it('allows normal click when movement is <= 5px (not a drag)', () => {
      cleanup = setupDesktopHorizontalScroll(window)

      let buttonClicked = false
      childBtn.addEventListener('click', () => {
        buttonClicked = true
      })

      // Mousedown
      childBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100 }))

      // Mousemove only 2px
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 102 }))

      // Mouseup
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 102 }))

      // Click event fires normally
      childBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

      expect(buttonClicked).toBe(true)
    })
  })
})
