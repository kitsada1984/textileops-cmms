import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  provider: 'd1',
  token: 'tok-1',
}))

vi.mock('./dbClient', () => ({
  getActiveDbProvider: () => mocks.provider,
  db: { from: () => ({}) },
}))

vi.mock('./d1Client', () => ({
  getAuthToken: () => mocks.token,
}))

import { AuditLogAPI } from './entities'

describe('AuditLogAPI D1 append route', () => {
  beforeEach(() => {
    mocks.provider = 'd1'
    mocks.token = 'tok-1'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts D1 client audit entries to the sanitized append endpoint with the bearer token', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: { id: 'audit-1', User: 'tech1' }, error: null }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await AuditLogAPI.create({
      Module: 'PM',
      ActionType: 'CHECK_PLAN',
      RecordID: 'MC-01',
      User: 'forged',
    })

    expect(fetchMock).toHaveBeenCalledWith('/api/d1/audit-log', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer tok-1' }),
    }))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      Module: 'PM',
      ActionType: 'CHECK_PLAN',
      RecordID: 'MC-01',
    })
    expect(res).toMatchObject({ id: 'audit-1', User: 'tech1' })
  })

  it('throws when the audit append endpoint rejects the entry', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({
      ok: false,
      status: 403,
      json: () => Promise.resolve({ data: null, error: 'Forbidden' }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(AuditLogAPI.create({ Module: 'PM', ActionType: 'CHECK_PLAN' }))
      .rejects.toThrow('Forbidden')
  })
})
