import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

vi.mock('./sparePartCategories', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchSparePartCategories: vi.fn(),
    saveSparePartCategories: vi.fn(),
  }
})

import { useSparePartCategories, CATEGORY_LOAD_WAIT_TIMEOUT_MS } from './useSparePartCategories'
import { fetchSparePartCategories, saveSparePartCategories } from './sparePartCategories'

const STORED = ['อะไหล่', 'สายพาน']

describe('useSparePartCategories persistence failures', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchSparePartCategories.mockResolvedValue([...STORED])
    saveSparePartCategories.mockResolvedValue([...STORED])
  })

  const renderLoaded = async () => {
    const view = renderHook(() => useSparePartCategories([]))
    await waitFor(() => expect(view.result.current.loading).toBe(false))
    return view
  }

  it('addCategory rolls the optimistic list back and reports failure', async () => {
    const view = await renderLoaded()
    saveSparePartCategories.mockRejectedValueOnce(new Error('network down'))

    let result
    await act(async () => {
      result = await view.result.current.addCategory('ลูกปืน')
    })

    expect(result).toMatchObject({ success: false })
    expect(result.error).toContain('network down')
    expect(view.result.current.storedCategories).toEqual(STORED)
    expect(view.result.current.categories).not.toContain('ลูกปืน')
  })

  it('editCategory keeps the old name when the save fails', async () => {
    const view = await renderLoaded()
    saveSparePartCategories.mockRejectedValueOnce(new Error('quota exceeded'))

    let result
    await act(async () => {
      result = await view.result.current.editCategory('สายพาน', 'สายพานใหม่')
    })

    expect(result).toMatchObject({ success: false })
    expect(view.result.current.storedCategories).toEqual(STORED)
    expect(view.result.current.categories).toContain('สายพาน')
    expect(view.result.current.categories).not.toContain('สายพานใหม่')
  })

  it('deleteCategory keeps the category when the save fails', async () => {
    const view = await renderLoaded()
    saveSparePartCategories.mockRejectedValueOnce(new Error('forbidden'))

    let result
    await act(async () => {
      result = await view.result.current.deleteCategory('สายพาน')
    })

    expect(result).toMatchObject({ success: false })
    expect(view.result.current.storedCategories).toEqual(STORED)
    expect(view.result.current.categories).toContain('สายพาน')
  })

  it('BUG-030: blocks add/edit/delete/reset when initial category load failed', async () => {
    fetchSparePartCategories.mockRejectedValueOnce(new Error('D1 read timeout'))
    const view = await renderLoaded()

    expect(view.result.current.loadError).toBeTruthy()
    expect(view.result.current.loading).toBe(false)

    let addRes
    await act(async () => {
      addRes = await view.result.current.addCategory('ลูกปืน')
    })
    expect(addRes).toMatchObject({ success: false })

    let editRes
    await act(async () => {
      editRes = await view.result.current.editCategory('สายพาน', 'สายพานใหม่')
    })
    expect(editRes).toMatchObject({ success: false })

    let deleteRes
    await act(async () => {
      deleteRes = await view.result.current.deleteCategory('สายพาน')
    })
    expect(deleteRes).toMatchObject({ success: false })

    await act(async () => {
      await expect(view.result.current.resetToDefaults()).rejects.toThrow(/โหลดหมวดหมู่/)
    })
    expect(saveSparePartCategories).not.toHaveBeenCalled()
  })

  it('keeps a configured empty list instead of re-adding defaults', async () => {
    fetchSparePartCategories.mockResolvedValueOnce([])

    const view = await renderLoaded()

    expect(view.result.current.categories).toEqual([])
    expect(view.result.current.storedCategories).toEqual([])
  })

  it('resetToDefaults rejects and restores the previous list when the save fails', async () => {
    const view = await renderLoaded()
    saveSparePartCategories.mockRejectedValueOnce(new Error('offline'))

    await act(async () => {
      await expect(view.result.current.resetToDefaults()).rejects.toThrow('offline')
    })

    expect(view.result.current.storedCategories).toEqual(STORED)
  })

  it('AO-12 regression: blocks all mutations while the initial category load is pending', async () => {
    let resolveFetch
    fetchSparePartCategories.mockImplementationOnce(
      () => new Promise((resolve) => { resolveFetch = resolve })
    )
    const view = renderHook(() => useSparePartCategories([]))
    expect(view.result.current.loading).toBe(true)

    let addRes, editRes, deleteRes, resetErr
    await act(async () => {
      addRes = await view.result.current.addCategory('ลูกปืน')
      editRes = await view.result.current.editCategory('สายพาน', 'สายพานใหม่')
      deleteRes = await view.result.current.deleteCategory('สายพาน')
      try {
        await view.result.current.resetToDefaults()
      } catch (err) {
        resetErr = err
      }
    })

    expect(addRes).toMatchObject({ success: false })
    expect(editRes).toMatchObject({ success: false })
    expect(deleteRes).toMatchObject({ success: false })
    expect(resetErr).toBeTruthy()
    expect(saveSparePartCategories).not.toHaveBeenCalled()

    await act(async () => {
      resolveFetch([...STORED])
    })
    await waitFor(() => expect(view.result.current.loading).toBe(false))
    expect(view.result.current.storedCategories).toEqual(STORED)
  })

  it('AO-12 regression: a late initial fetch cannot drop a category after loading completes normally', async () => {
    const view = await renderLoaded()

    await act(async () => {
      await view.result.current.addCategory('ลูกปืน')
    })
    expect(view.result.current.storedCategories).toContain('ลูกปืน')
    expect(fetchSparePartCategories).toHaveBeenCalledTimes(1)
  })

  it('AO-12 residual: addCategoryWhenReady waits for pending initial load before persisting', async () => {
    let resolveFetch
    fetchSparePartCategories.mockImplementationOnce(
      () => new Promise((resolve) => { resolveFetch = resolve })
    )
    const view = renderHook(() => useSparePartCategories([]))
    expect(view.result.current.loading).toBe(true)

    let addPromise
    act(() => {
      addPromise = view.result.current.addCategoryWhenReady('ลูกปืน')
    })
    await act(async () => {
      resolveFetch([...STORED])
      await Promise.resolve()
    })

    let result
    await act(async () => {
      result = await addPromise
    })
    expect(result).toMatchObject({ success: true, name: 'ลูกปืน' })
    expect(view.result.current.storedCategories).toEqual(expect.arrayContaining(['ลูกปืน']))
    expect(saveSparePartCategories).toHaveBeenCalledWith(expect.arrayContaining(['ลูกปืน']))
  })

  it('C-1: addCategoryWhenReady times out instead of hanging forever on a stuck initial load', async () => {
    vi.useFakeTimers()
    try {
      let resolveFetch
      fetchSparePartCategories.mockImplementationOnce(
        () => new Promise((resolve) => { resolveFetch = resolve })
      )
      const view = renderHook(() => useSparePartCategories([]))
      expect(view.result.current.loading).toBe(true)

      let result = null
      act(() => {
        view.result.current.addCategoryWhenReady('ลูกปืน').then((res) => {
          result = res
        })
      })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(CATEGORY_LOAD_WAIT_TIMEOUT_MS)
      })
      expect(result).toMatchObject({ success: false })
      expect(result.error).toMatch(/หมดเวลา|นาน/)
      expect(saveSparePartCategories).not.toHaveBeenCalled()

      await act(async () => {
        resolveFetch([...STORED])
        await Promise.resolve()
      })
      expect(saveSparePartCategories).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
