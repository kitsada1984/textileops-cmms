import { describe, it, expect, vi } from 'vitest'
import { onRequestGet, onRequestHead } from './[[key]].js'

function makeRequest(url, headers = {}) {
  return {
    url,
    headers: {
      get: (k) => headers[String(k).toLowerCase()] ?? null,
    },
  }
}

describe('GET /api/media/[[key]]', () => {
  it('streams object from R2 with immutable cache and nosniff headers', async () => {
    const body = new TextEncoder().encode('image-bytes')
    const bucket = {
      get: vi.fn(async () => ({
        body,
        size: body.byteLength,
        httpEtag: '"etag-123"',
        httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' },
      })),
    }

    const res = await onRequestGet({
      request: makeRequest('https://cmms.example.com/api/media/spare-parts/2026/12/a.jpg'),
      params: { key: ['spare-parts', '2026', '12', 'a.jpg'] },
      env: { MEDIA_BUCKET: bucket },
    })

    expect(res.status).toBe(200)
    expect(bucket.get).toHaveBeenCalledWith('spare-parts/2026/12/a.jpg')
    expect(res.headers.get('Content-Type')).toBe('image/jpeg')
    expect(res.headers.get('Cache-Control')).toContain('immutable')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('ETag')).toBe('"etag-123"')
    expect(await res.text()).toBe('image-bytes')
  })

  it('returns 304 when If-None-Match matches ETag', async () => {
    const bucket = {
      get: vi.fn(async () => ({
        body: new Uint8Array([1, 2, 3]),
        size: 3,
        httpEtag: '"etag-abc"',
        httpMetadata: { contentType: 'image/png' },
      })),
    }

    const res = await onRequestGet({
      request: makeRequest('https://cmms.example.com/api/media/cylinders/2026/12/c.png', {
        'if-none-match': '"etag-abc"',
      }),
      params: { key: ['cylinders', '2026', '12', 'c.png'] },
      env: { MEDIA_BUCKET: bucket },
    })

    expect(res.status).toBe(304)
  })

  it('returns 404 when object does not exist', async () => {
    const bucket = { get: vi.fn(async () => null) }
    const res = await onRequestGet({
      request: makeRequest('https://cmms.example.com/api/media/missing.jpg'),
      params: { key: ['missing.jpg'] },
      env: { MEDIA_BUCKET: bucket },
    })
    expect(res.status).toBe(404)
  })

  it('rejects path traversal keys with 400', async () => {
    const bucket = { get: vi.fn() }
    const res = await onRequestGet({
      request: makeRequest('https://cmms.example.com/api/media/../secret'),
      params: { key: ['..', 'secret'] },
      env: { MEDIA_BUCKET: bucket },
    })
    expect(res.status).toBe(400)
    expect(bucket.get).not.toHaveBeenCalled()
  })

  it('supports HEAD using bucket.head', async () => {
    const bucket = {
      head: vi.fn(async () => ({
        size: 42,
        httpEtag: '"etag-head"',
        httpMetadata: { contentType: 'image/webp' },
      })),
    }
    const res = await onRequestHead({
      request: makeRequest('https://cmms.example.com/api/media/spare-parts/2026/12/a.webp'),
      params: { key: ['spare-parts', '2026', '12', 'a.webp'] },
      env: { MEDIA_BUCKET: bucket },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/webp')
    expect(res.headers.get('Content-Length')).toBe('42')
  })
})
