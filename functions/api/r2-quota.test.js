import { describe, it, expect, vi } from 'vitest'
import { createAuthToken } from './_auth.js'
import { onRequestGet } from './r2-quota.js'

const ENV = { AUTH_SECRET: 'test-r2-quota-secret' }

function makeRequest(token) {
  return new Request('https://cmms.example.com/api/r2-quota', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
}

function makeBucket(pages) {
  let callIdx = 0
  return {
    list: vi.fn(async () => {
      const page = pages[callIdx] || { objects: [], truncated: false }
      callIdx += 1
      return page
    }),
  }
}

describe('GET /api/r2-quota', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const res = await onRequestGet({
      request: makeRequest(null),
      env: { ...ENV, MEDIA_BUCKET: makeBucket([]) },
    })
    expect(res.status).toBe(401)
  })

  it('rejects non-admin users without settings view permission with 403', async () => {
    const token = await createAuthToken(ENV, {
      uid: 'u-view',
      role: 'viewer',
      permissions: { dashboard: ['view'] },
    })
    const res = await onRequestGet({
      request: makeRequest(token),
      env: { ...ENV, MEDIA_BUCKET: makeBucket([]) },
    })
    expect(res.status).toBe(403)
  })

  it('returns not_configured when MEDIA_BUCKET is missing', async () => {
    const token = await createAuthToken(ENV, { uid: 'u-admin', role: 'admin' })
    const res = await onRequestGet({
      request: makeRequest(token),
      env: ENV,
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: false, not_configured: true })
  })

  it('paginates MEDIA_BUCKET.list() and computes total bytes, percent, level, and folder breakdown', async () => {
    const token = await createAuthToken(ENV, {
      uid: 'u-settings',
      role: 'technician',
      permissions: { settings: ['view'] },
    })
    const bucket = makeBucket([
      {
        objects: [
          { key: 'legacy/spare-parts/a.jpg', size: 1024 * 1024 },
          { key: 'spare-parts/2026/12/b.jpg', size: 2 * 1024 * 1024 },
        ],
        truncated: true,
        cursor: 'cur-1',
      },
      {
        objects: [
          { key: 'legacy/machines/c.jpg', size: 3 * 1024 * 1024 },
          { key: 'single.png', size: 512 },
        ],
        truncated: false,
      },
    ])

    const res = await onRequestGet({
      request: makeRequest(token),
      env: { ...ENV, MEDIA_BUCKET: bucket },
    })
    expect(res.status).toBe(200)
    expect(bucket.list).toHaveBeenCalledTimes(2)
    expect(bucket.list.mock.calls[1][0]).toMatchObject({ cursor: 'cur-1' })

    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.objectCount).toBe(4)
    expect(json.totalBytes).toBe(6 * 1024 * 1024 + 512)
    expect(json.limitBytes).toBe(10 * 1024 * 1024 * 1024)
    expect(json.level).toBe('ok')
    expect(json.truncated).toBe(false)
    expect(json.folders).toEqual([
      { folder: 'legacy/machines', count: 1, bytes: 3 * 1024 * 1024 },
      { folder: 'spare-parts', count: 1, bytes: 2 * 1024 * 1024 },
      { folder: 'legacy/spare-parts', count: 1, bytes: 1024 * 1024 },
      { folder: 'root', count: 1, bytes: 512 },
    ])
  })

  it('sets warning (>=75%) and critical (>=90%) levels based on free tier limit', async () => {
    const token = await createAuthToken(ENV, { uid: 'u-admin', role: 'admin' })

    const warnBucket = makeBucket([
      { objects: [{ key: 'a/1.bin', size: 8 * 1024 * 1024 * 1024 }], truncated: false },
    ])
    const warnJson = await (await onRequestGet({
      request: makeRequest(token),
      env: { ...ENV, MEDIA_BUCKET: warnBucket },
    })).json()
    expect(warnJson.level).toBe('warning')
    expect(warnJson.percent).toBeCloseTo(80, 1)

    const critBucket = makeBucket([
      { objects: [{ key: 'a/1.bin', size: 9.5 * 1024 * 1024 * 1024 }], truncated: false },
    ])
    const critJson = await (await onRequestGet({
      request: makeRequest(token),
      env: { ...ENV, MEDIA_BUCKET: critBucket },
    })).json()
    expect(critJson.level).toBe('critical')
    expect(critJson.percent).toBeCloseTo(95, 1)
  })
})
