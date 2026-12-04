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
})
