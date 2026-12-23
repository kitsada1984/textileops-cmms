import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAuthToken } from './_auth.js'
import { onRequestGet, onRequestPost } from './drive-upload.js'

const BASE_ENV = {
  AUTH_SECRET: 'test-r2-secret',
}

function makeRequest(body, token, url = 'https://cmms.example.com/api/drive-upload') {
  return {
    json: () => Promise.resolve(body),
    url,
    headers: {
      get: (k) => {
        const key = String(k).toLowerCase()
        if (key === 'authorization' && token) return `Bearer ${token}`
        if (key === 'content-type') return 'application/json'
        return null
      },
    },
  }
}

function makeBucket() {
  return {
    put: vi.fn(async () => undefined),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('drive-upload with Cloudflare R2', () => {
  it('GET health check reports provider=r2 when MEDIA_BUCKET is bound', async () => {
    const res = await onRequestGet({
      env: { ...BASE_ENV, MEDIA_BUCKET: makeBucket(), R2_PUBLIC_BASE_URL: 'https://media.example.com' },
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({
      ok: true,
      service: 'drive-upload',
      provider: 'r2',
      hasR2: true,
      hasPublicBaseUrl: true,
    })
  })

  it('uploads valid image to MEDIA_BUCKET and returns R2 URL without calling Apps Script', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const bucket = makeBucket()
    const token = await createAuthToken(BASE_ENV, {
      uid: 'u-editor',
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest(
        {
          filename: 'Belt X-01.jpg',
          mimeType: 'image/jpeg',
          base64: btoa('fake-jpeg-bytes'),
          folderName: 'รูปอะไหล่',
        },
        token
      ),
      env: {
        ...BASE_ENV,
        MEDIA_BUCKET: bucket,
        R2_PUBLIC_BASE_URL: 'https://media.example.com',
      },
    })

    expect(res.status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(bucket.put).toHaveBeenCalledTimes(1)

    const [key, bytes, options] = bucket.put.mock.calls[0]
    expect(key).toMatch(/^spare-parts\/\d{4}\/\d{2}\/[a-f0-9-]+-belt-x-01\.jpg$/i)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(new TextDecoder().decode(bytes)).toBe('fake-jpeg-bytes')
    expect(options.httpMetadata.contentType).toBe('image/jpeg')
    expect(options.httpMetadata.cacheControl).toContain('immutable')
    expect(options.customMetadata.uploadedBy).toBe('u-editor')

    const json = await res.json()
    expect(json).toMatchObject({
      ok: true,
      provider: 'r2',
      key,
      fileId: key,
      folderId: 'spare-parts',
      mimeType: 'image/jpeg',
      webViewLink: `https://media.example.com/${key}`,
      webContentLink: `https://media.example.com/${key}`,
      size: 15,
    })
  })

  it('uses /api/media/<key> proxy URL when R2_PUBLIC_BASE_URL is not configured', async () => {
    const bucket = makeBucket()
    const token = await createAuthToken(BASE_ENV, {
      uid: 'u-editor',
      role: 'admin',
      permissions: { workorders: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest(
        {
          filename: 'check.png',
          mimeType: 'image/png',
          base64: btoa('png-data'),
          folderName: 'ประวัติเช็คศูนย์',
        },
        token
      ),
      env: { ...BASE_ENV, MEDIA_BUCKET: bucket },
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.provider).toBe('r2')
    expect(json.webViewLink).toBe(`https://cmms.example.com/api/media/${json.key}`)
  })

  it('rejects disallowed MIME types (e.g. SVG / HTML) with 415', async () => {
    const bucket = makeBucket()
    const token = await createAuthToken(BASE_ENV, {
      uid: 'u-editor',
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })

    for (const mimeType of ['image/svg+xml', 'text/html']) {
      const res = await onRequestPost({
        request: makeRequest(
          { filename: 'xss.svg', mimeType, base64: btoa('<svg/>'), folderName: 'รูปอะไหล่' },
          token
        ),
        env: { ...BASE_ENV, MEDIA_BUCKET: bucket },
      })
      expect(res.status).toBe(415)
    }
    expect(bucket.put).not.toHaveBeenCalled()
  })

  it('rejects oversized payloads with 413', async () => {
    const bucket = makeBucket()
    const token = await createAuthToken(BASE_ENV, {
      uid: 'u-editor',
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest(
        { filename: 'huge.jpg', mimeType: 'image/jpeg', base64: btoa('0123456789abcdef'), folderName: 'รูปอะไหล่' },
        token
      ),
      env: { ...BASE_ENV, MEDIA_BUCKET: bucket, R2_MAX_UPLOAD_BYTES: '8' },
    })

    expect(res.status).toBe(413)
    expect(bucket.put).not.toHaveBeenCalled()
  })

  it('returns 503 when MEDIA_BUCKET is missing and ENABLE_DRIVE_FALLBACK=false', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const token = await createAuthToken(BASE_ENV, {
      uid: 'u-editor',
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest(
        { filename: 'a.jpg', mimeType: 'image/jpeg', base64: btoa('abc') },
        token
      ),
      env: { ...BASE_ENV, ENABLE_DRIVE_FALLBACK: 'false' },
    })

    expect(res.status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('still blocks unauthenticated and viewer requests with 401/403 when MEDIA_BUCKET is bound', async () => {
    const bucket = makeBucket()
    const viewerToken = await createAuthToken(BASE_ENV, { uid: 'u-view', role: 'viewer' })

    const noAuth = await onRequestPost({
      request: makeRequest({ base64: btoa('abc'), filename: 'a.jpg', mimeType: 'image/jpeg' }, null),
      env: { ...BASE_ENV, MEDIA_BUCKET: bucket },
    })
    expect(noAuth.status).toBe(401)

    const viewer = await onRequestPost({
      request: makeRequest({ base64: btoa('abc'), filename: 'a.jpg', mimeType: 'image/jpeg' }, viewerToken),
      env: { ...BASE_ENV, MEDIA_BUCKET: bucket },
    })
    expect(viewer.status).toBe(403)
    expect(bucket.put).not.toHaveBeenCalled()
  })
})
