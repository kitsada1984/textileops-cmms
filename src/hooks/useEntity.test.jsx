import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import useEntity from './useEntity'
import { getDataLoadErrors, resetDataLoadErrors } from '../stores/dataLoadErrors'

describe('useEntity optimistic save rollback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDataLoadErrors()
  })

  it('publishes a failed list read and clears it after a successful retry', async () => {
    const api = {
      tableName: 'workorders',
      list: vi.fn().mockRejectedValueOnce(new Error('network down')).mockResolvedValue([]),
      update: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    }

    const { result } = renderHook(() => useEntity(api))

    await waitFor(() => expect(result.current.error).toBe('network down'))
    expect(getDataLoadErrors()).toEqual([
      expect.objectContaining({
        key: 'workorders',
        label: 'ใบสั่งงาน',
        message: 'network down',
        retry: expect.any(Function),
      }),
    ])

    await act(async () => {
      await result.current.load()
    })

    expect(result.current.error).toBeNull()
    expect(getDataLoadErrors()).toHaveLength(0)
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

  it('keeps peer rows that arrived while a failed save was in flight', async () => {
    const initialRows = [
      { id: '1', name: 'Original Machine', status: 'RUNNING' },
      { id: '2', name: 'Backup Machine', status: 'IDLE' },
    ]
    let rejectUpdate
    const api = {
      list: vi.fn().mockResolvedValue(initialRows),
      update: vi.fn().mockImplementation(() => new Promise((_, reject) => { rejectUpdate = reject })),
      create: vi.fn(),
      delete: vi.fn(),
    }

    const { result } = renderHook(() => useEntity(api))
    await waitFor(() => expect(result.current.data).toHaveLength(2))

    let savePromise
    act(() => {
      savePromise = result.current.save({ id: '1', name: 'Tampered Machine', status: 'BREAKDOWN' })
    })

    // A peer row arrives via realtime while the save is pending.
    api.list.mockResolvedValueOnce([
      { id: '1', name: 'Tampered Machine', status: 'BREAKDOWN' },
      { id: '2', name: 'Backup Machine', status: 'IDLE' },
      { id: '3', name: 'Peer Machine', status: 'RUNNING' },
    ])
    await act(async () => {
      await result.current.load({ silent: true })
    })
    expect(result.current.data).toHaveLength(3)

    await act(async () => {
      rejectUpdate(new Error('403 Forbidden'))
      await expect(savePromise).rejects.toThrow('403 Forbidden')
    })

    // Row 1 is restored; the peer row is not dropped by the rollback.
    expect(result.current.data.map((r) => r.id)).toEqual(['1', '2', '3'])
    expect(result.current.data[0]).toEqual(initialRows[0])
  })

  it('AO-11 regression: rollback preserves a newer realtime edit to the same row', async () => {
    const initialRows = [
      { id: '1', name: 'Original Machine', status: 'RUNNING' },
      { id: '2', name: 'Backup Machine', status: 'IDLE' },
    ]
    let rejectUpdate
    const api = {
      list: vi.fn().mockResolvedValue(initialRows),
      update: vi.fn().mockImplementation(() => new Promise((_, reject) => { rejectUpdate = reject })),
      create: vi.fn(),
      delete: vi.fn(),
    }

    const { result } = renderHook(() => useEntity(api))
    await waitFor(() => expect(result.current.data).toHaveLength(2))

    let savePromise
    act(() => {
      // Only change `name`; another device changes `status` while the save is pending.
      savePromise = result.current.save({ id: '1', name: 'Tampered Machine' })
    })

    api.list.mockResolvedValueOnce([
      { id: '1', name: 'Original Machine', status: 'BROKEN' },
      { id: '2', name: 'Backup Machine', status: 'IDLE' },
    ])
    await act(async () => {
      await result.current.load({ silent: true })
    })
    expect(result.current.data[0]).toEqual({
      id: '1',
      name: 'Original Machine',
      status: 'BROKEN',
    })

    await act(async () => {
      rejectUpdate(new Error('403 Forbidden'))
      await expect(savePromise).rejects.toThrow('403 Forbidden')
    })

    expect(result.current.data[0]).toEqual({
      id: '1',
      name: 'Original Machine',
      status: 'BROKEN',
    })
  })

  it('keeps a row removed by a realtime delete out of the rollback', async () => {
    const initialRows = [
      { id: '1', name: 'Original Machine', status: 'RUNNING' },
      { id: '2', name: 'Backup Machine', status: 'IDLE' },
    ]
    let rejectUpdate
    const api = {
      list: vi.fn().mockResolvedValue(initialRows),
      update: vi.fn().mockImplementation(() => new Promise((_, reject) => { rejectUpdate = reject })),
      create: vi.fn(),
      delete: vi.fn(),
    }

    const { result } = renderHook(() => useEntity(api))
    await waitFor(() => expect(result.current.data).toHaveLength(2))

    let savePromise
    act(() => {
      savePromise = result.current.save({ id: '1', name: 'Tampered Machine', status: 'BREAKDOWN' })
    })

    // Another device deletes row 1 while this save is in flight.
    api.list.mockResolvedValueOnce([initialRows[1]])
    await act(async () => {
      await result.current.load({ silent: true })
    })
    expect(result.current.data.map((r) => r.id)).toEqual(['2'])

    await act(async () => {
      rejectUpdate(Object.assign(new Error('missing'), { code: 'PGRST116' }))
      await expect(savePromise).rejects.toThrow('missing')
    })

    // The delete won: the rollback must not resurrect the ghost row.
    expect(result.current.data.map((r) => r.id)).toEqual(['2'])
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

  it('BUG-051: remove updates dataRef so a failed reload and failed save cannot resurrect the deleted row', async () => {
    const initialRows = [
      { id: '1', name: 'Deleted Machine', status: 'RUNNING' },
      { id: '2', name: 'Other Machine', status: 'IDLE' },
    ]
    const api = {
      list: vi.fn()
        .mockResolvedValueOnce(initialRows)
        .mockRejectedValueOnce(new Error('reload failed')),
      update: vi.fn().mockRejectedValue(new Error('save failed')),
      create: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    }

    const { result } = renderHook(() => useEntity(api))
    await waitFor(() => expect(result.current.data).toHaveLength(2))

    await act(async () => {
      await result.current.remove('1')
    })
    expect(result.current.data.map((r) => r.id)).toEqual(['2'])

    await expect(
      act(async () => {
        await result.current.save({ id: '2', name: 'Edited Machine', status: 'IDLE' })
      })
    ).rejects.toThrow('save failed')

    expect(result.current.data.map((r) => r.id)).toEqual(['2'])
  })
})
