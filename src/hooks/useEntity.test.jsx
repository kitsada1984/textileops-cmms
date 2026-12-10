import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import useEntity from './useEntity'

describe('useEntity optimistic save rollback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reverts optimistic state and rethrows when api.update fails', async () => {
    const initialRows = [
      { id: '1', name: 'Original Machine', status: 'RUNNING' },
      { id: '2', name: 'Backup Machine', status: 'IDLE' },
    ]
    const api = {
      list: vi.fn().mockResolvedValue(initialRows),
      update: vi.fn().mockRejectedValue(new Error('403 Forbidden')),
      create: vi.fn(),
      delete: vi.fn(),
    }

    const { result } = renderHook(() => useEntity(api))

    await waitFor(() => {
      expect(result.current.data).toHaveLength(2)
    })

    await expect(
      act(async () => {
        await result.current.save({ id: '1', name: 'Tampered Machine', status: 'BREAKDOWN' })
      })
    ).rejects.toThrow('403 Forbidden')

    expect(result.current.data).toEqual(initialRows)
  })

  it('clears loading state when a silent reload overlaps an active visible load', async () => {
    let resolveVisibleLoad
    let resolveSilentLoad
    let callCount = 0

    const api = {
      list: vi.fn().mockImplementation(() => {
        callCount += 1
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveVisibleLoad = resolve
          })
        }
        return new Promise((resolve) => {
          resolveSilentLoad = resolve
        })
      }),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    }

    const { result } = renderHook(() => useEntity(api))

    await waitFor(() => {
      expect(api.list).toHaveBeenCalledTimes(1)
    })
    expect(result.current.loading).toBe(true)

    let silentPromise
    act(() => {
      silentPromise = result.current.load({ silent: true })
    })

    await waitFor(() => {
      expect(api.list).toHaveBeenCalledTimes(2)
    })

    // Visible load finishes first (stale sequence), then silent reload finishes latest
    await act(async () => {
      resolveVisibleLoad([{ id: 'old' }])
      resolveSilentLoad([{ id: 'latest' }])
      await silentPromise
    })

    expect(result.current.data).toEqual([{ id: 'latest' }])
    expect(result.current.loading).toBe(false)
  })

  it('uses the compare-and-set update when a row version is supplied', async () => {
    const rows = [{ id: '1', name: 'Machine', updated_at: 'U1' }]
    const api = {
      list: vi.fn().mockResolvedValue(rows),
      update: vi.fn().mockResolvedValue(rows[0]),
      updateCas: vi.fn().mockResolvedValue({ id: '1', name: 'Renamed', updated_at: 'U2' }),
      create: vi.fn(),
      delete: vi.fn(),
    }
    const { result } = renderHook(() => useEntity(api))
    await waitFor(() => expect(result.current.data).toHaveLength(1))

    await act(async () => {
      await result.current.save({ id: '1', name: 'Renamed' }, { expectedUpdatedAt: 'U1' })
    })

    expect(api.updateCas).toHaveBeenCalledWith('1', { id: '1', name: 'Renamed' }, {
      expectedUpdatedAt: 'U1',
      conflictCode: 'RECORD_CONFLICT',
    })
    expect(api.update).not.toHaveBeenCalled()
  })

  it('reverts the optimistic row and rethrows when the compare-and-set conflicts', async () => {
    const rows = [{ id: '1', name: 'Machine', updated_at: 'U1' }]
    const api = {
      list: vi.fn().mockResolvedValue(rows),
      update: vi.fn(),
      updateCas: vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' })),
      create: vi.fn(),
      delete: vi.fn(),
    }
    const { result } = renderHook(() => useEntity(api))
    await waitFor(() => expect(result.current.data).toHaveLength(1))

    await expect(
      act(async () => {
        await result.current.save({ id: '1', name: 'Stale edit' }, { expectedUpdatedAt: 'U1' })
      })
    ).rejects.toMatchObject({ code: 'RECORD_CONFLICT' })

    expect(result.current.data).toEqual(rows)
  })
})
