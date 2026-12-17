import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateResult: { data: null, error: null },
  selectResult: { data: null, error: null },
  updatePayload: null,
  eqCalls: [],
  getSystemConfig: vi.fn((_key, options) => Promise.resolve(options?.defaultValue)),
  saveSystemConfig: vi.fn(() => Promise.resolve(true)),
}))

vi.mock('./dbClient', () => {
  const makeSpareRequestBuilder = () => {
    let mode = 'select'
    const builder = {
      update: vi.fn((payload) => {
        mode = 'update'
        mocks.updatePayload = payload
        return builder
      }),
      select: vi.fn((columns) => {
        if (columns === '*') mode = 'select'
        return builder
      }),
      eq: vi.fn((column, value) => {
        mocks.eqCalls.push([column, value])
        return builder
      }),
      maybeSingle: vi.fn(() => Promise.resolve(mode === 'update' ? mocks.updateResult : mocks.selectResult)),
    }
    return builder
  }
  return {
    db: { from: vi.fn(() => makeSpareRequestBuilder()) },
    getActiveDbProvider: vi.fn(() => 'supabase'),
  }
})

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: mocks.getSystemConfig,
  saveSystemConfig: mocks.saveSystemConfig,
  saveSystemConfigVersioned: vi.fn(() => Promise.resolve(true)),
  deleteSystemConfig: vi.fn(() => Promise.resolve(true)),
}))

import { SpareNeedleRequestAPI } from './entities'

describe('SpareNeedleRequestAPI optimistic claim', () => {
  beforeEach(() => {
    mocks.updateResult = { data: null, error: null }
    mocks.selectResult = { data: null, error: null }
    mocks.updatePayload = null
    mocks.eqCalls = []
    mocks.getSystemConfig.mockReset()
    mocks.getSystemConfig.mockImplementation((_key, options) => Promise.resolve(options?.defaultValue))
    mocks.saveSystemConfig.mockClear()
  })

  it('rejects with SPARE_REQUEST_CLAIM_CONFLICT when the versioned update matches no row', async () => {
    mocks.updateResult = { data: null, error: null }

    await expect(
      SpareNeedleRequestAPI.update('req-1', { expectedUpdatedAt: 'V1' })
    ).rejects.toMatchObject({
      code: 'SPARE_REQUEST_CLAIM_CONFLICT',
      message: expect.stringContaining('ถูกแก้ไขหรือลบโดยผู้ใช้อื่น'),
    })

    expect(mocks.eqCalls).toContainEqual(['id', 'req-1'])
    expect(mocks.eqCalls).toContainEqual(['updated_at', 'V1'])
  })

  it('writes a fresh updated_at, filters on the expected version, and never writes the token', async () => {
    mocks.updateResult = {
      data: { id: 'req-1', request_no: 'SNR-1', status: 'PREPARED', updated_at: 'V2' },
      error: null,
    }

    const updated = await SpareNeedleRequestAPI.update('req-1', {
      status: 'PREPARED',
      expectedUpdatedAt: 'V1',
      __expectedUpdatedAt: 'V1',
    })

    expect(updated.id).toBe('req-1')
    expect(mocks.updatePayload).toEqual(expect.objectContaining({ status: 'PREPARED' }))
    expect(mocks.updatePayload.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(mocks.updatePayload).not.toHaveProperty('expectedUpdatedAt')
    expect(mocks.updatePayload).not.toHaveProperty('__expectedUpdatedAt')
    expect(mocks.eqCalls).toContainEqual(['id', 'req-1'])
    expect(mocks.eqCalls).toContainEqual(['updated_at', 'V1'])
  })

  it('does not filter on updated_at for existing callers without a version', async () => {
    mocks.updateResult = {
      data: { id: 'req-1', request_no: 'SNR-1', status: 'PREPARED' },
      error: null,
    }

    await SpareNeedleRequestAPI.update('req-1', { status: 'PREPARED', expectedStatus: 'PENDING' })

    expect(mocks.eqCalls).toContainEqual(['status', 'PENDING'])
    expect(mocks.eqCalls.some(([column]) => column === 'updated_at')).toBe(false)
    expect(mocks.updatePayload).not.toHaveProperty('expectedStatus')
  })

  it('returns the raw stored version alongside the record when withMeta is requested', async () => {
    mocks.selectResult = {
      data: { id: 'req-1', request_no: 'SNR-1', status: 'PREPARED', updated_at: 'V1' },
      error: null,
    }

    const result = await SpareNeedleRequestAPI.getById('req-1', { withMeta: true })

    expect(result.storedUpdatedAt).toBe('V1')
    expect(result.record).toEqual(
      expect.objectContaining({ id: 'req-1', request_no: 'SNR-1', updated_at: 'V1' })
    )
  })

  it('reports storedUpdatedAt null for a legacy row while the plain call keeps the record shape', async () => {
    const legacyRow = { id: 'req-legacy', request_no: 'SNR-LEGACY', status: 'PENDING', updated_at: null }
    mocks.selectResult = { data: legacyRow, error: null }

    const meta = await SpareNeedleRequestAPI.getById('req-legacy', { withMeta: true })
    expect(meta.storedUpdatedAt).toBeNull()
    // normalize() fabricates a display timestamp; the stored version stays null
    expect(meta.record.updated_at).toEqual(expect.any(String))

    mocks.selectResult = { data: legacyRow, error: null }
    const plain = await SpareNeedleRequestAPI.getById('req-legacy')
    expect(plain.record).toBeUndefined()
    expect(plain).toEqual(expect.objectContaining({ id: 'req-legacy', request_no: 'SNR-LEGACY' }))
    expect(mocks.getSystemConfig).not.toHaveBeenCalled()
  })

  it('returns null on a clean missing-row answer instead of reading a stale sys-config blob', async () => {
    mocks.selectResult = { data: null, error: null }
    mocks.getSystemConfig.mockResolvedValue([
      { id: 'req-1', request_no: 'SNR-1', status: 'PREPARED', updated_at: 'V1' },
    ])

    await expect(SpareNeedleRequestAPI.getById('req-1')).resolves.toBeNull()
    expect(mocks.getSystemConfig).not.toHaveBeenCalled()
  })

  it('falls back to the raw sys-config row only when the table query errors', async () => {
    const tableMissing = { message: 'relation "spare_needle_requests" does not exist' }
    mocks.selectResult = { data: null, error: tableMissing }
    mocks.getSystemConfig.mockResolvedValue([
      { id: 'req-legacy', request_no: 'SNR-LEGACY', status: 'PENDING', updated_at: 'V1' },
    ])

    const plain = await SpareNeedleRequestAPI.getById('req-legacy')
    expect(plain).toEqual(expect.objectContaining({ id: 'req-legacy', request_no: 'SNR-LEGACY' }))
    expect(mocks.getSystemConfig).toHaveBeenCalled()

    mocks.selectResult = { data: null, error: tableMissing }
    const meta = await SpareNeedleRequestAPI.getById('req-legacy', { withMeta: true })
    expect(meta.record.id).toBe('req-legacy')
    expect(meta.storedUpdatedAt).toBe('V1')
  })

  it('enforces the claim on the sys-config fallback and saves only when the stored version matches', async () => {
    const tableMissing = { message: 'relation "spare_needle_requests" does not exist' }
    mocks.updateResult = { data: null, error: tableMissing }
    mocks.getSystemConfig.mockResolvedValue([
      { id: 'req-1', request_no: 'SNR-1', status: 'PREPARED', updated_at: 'V1' },
    ])

    await expect(
      SpareNeedleRequestAPI.update('req-1', { expectedUpdatedAt: 'V2' })
    ).rejects.toMatchObject({ code: 'SPARE_REQUEST_CLAIM_CONFLICT' })
    expect(mocks.saveSystemConfig).not.toHaveBeenCalled()

    mocks.updateResult = { data: null, error: tableMissing }
    await expect(
      SpareNeedleRequestAPI.update('req-1', { expectedUpdatedAt: 'V1' })
    ).resolves.toEqual(expect.objectContaining({ id: 'req-1', request_no: 'SNR-1' }))
    expect(mocks.saveSystemConfig).toHaveBeenCalledTimes(1)
  })

  it('rejects a version-read-failed prepare flag before touching the database', async () => {
    await expect(
      SpareNeedleRequestAPI.update('req-1', {
        status: 'PREPARED',
        expectedStatus: 'PENDING',
        __versionReadFailed: true,
      })
    ).rejects.toThrow(/โหลดเวอร์ชันใบเบิกไม่สำเร็จ/)

    expect(mocks.updatePayload).toBeNull()
    expect(mocks.eqCalls).toHaveLength(0)
    expect(mocks.saveSystemConfig).not.toHaveBeenCalled()
  })
})
