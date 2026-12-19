import { describe, expect, it, vi } from 'vitest'
import { conflictVersionOf, loadConflictLiveRow } from './conflictVersion'

describe('loadConflictLiveRow', () => {
  it('fetches the live row only for a RECORD_CONFLICT', async () => {
    const api = { get: vi.fn().mockResolvedValue({ id: 'u1', updated_at: 'V2' }) }

    await expect(loadConflictLiveRow({ api, id: 'u1', error: new Error('boom') })).resolves.toBeNull()
    await expect(loadConflictLiveRow({ api, id: 'u1', error: { code: 'RECORD_CONFLICT' } }))
      .resolves.toEqual({ id: 'u1', updated_at: 'V2' })
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(api.get).toHaveBeenCalledWith('u1')
  })

  it('never hides the original conflict when the recovery read fails', async () => {
    const api = { get: vi.fn().mockRejectedValue(new Error('down')) }
    await expect(loadConflictLiveRow({ api, id: 'u1', error: { code: 'RECORD_CONFLICT' } }))
      .resolves.toBeNull()
  })

  it('normalizes updated_at aliases', () => {
    expect(conflictVersionOf({ updated_at: 'A' })).toBe('A')
    expect(conflictVersionOf({ Updated_At: 'B' })).toBe('B')
    expect(conflictVersionOf({ updatedAt: 'C' })).toBe('C')
    expect(conflictVersionOf(null)).toBeNull()
  })
})
