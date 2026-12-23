import { describe, it, expect } from 'vitest'
import {
  sanitizeFolderSlug,
  sanitizeFilename,
  buildR2ObjectKey,
  decodeBase64Payload,
  validateAllowedMimeType,
  buildPublicMediaUrl,
  isSafeObjectKey,
  MAX_UPLOAD_BYTES,
} from './_r2Media.js'

describe('_r2Media pure helpers', () => {
  it('maps known Thai and English folder names to clean slugs', () => {
    expect(sanitizeFolderSlug('รูปกระบอก')).toBe('cylinders')
    expect(sanitizeFolderSlug('รูปอะไหล่')).toBe('spare-parts')
    expect(sanitizeFolderSlug('ประวัติเช็คศูนย์')).toBe('center-check')
    expect(sanitizeFolderSlug('สภาพเข็ม')).toBe('needle-condition')
    expect(sanitizeFolderSlug('Stock-เข็ม')).toBe('needle-stock')
    expect(sanitizeFolderSlug('จัดซื้อ')).toBe('purchasing')
    expect(sanitizeFolderSlug('แท็กเครื่องจักร')).toBe('machines')
    expect(sanitizeFolderSlug('DesignBOM-ใบปะหน้า')).toBe('designbom-cover')
    expect(sanitizeFolderSlug('DesignBOM-ใบApp')).toBe('designbom-app')
    expect(sanitizeFolderSlug('Master')).toBe('designbom-master')
  })

  it('neutralizes path traversal and empty folder names', () => {
    expect(sanitizeFolderSlug('')).toBe('general')
    expect(sanitizeFolderSlug('../../etc/passwd')).not.toContain('..')
    expect(sanitizeFolderSlug('../../etc/passwd')).not.toContain('/')
    expect(sanitizeFolderSlug('a\\b\\c')).not.toContain('\\')
  })

  it('sanitizes filenames and preserves or infers safe extensions', () => {
    expect(sanitizeFilename('Belt X-01.JPG', 'image/jpeg')).toBe('belt-x-01.jpg')
    expect(sanitizeFilename('../../secret.png', 'image/png')).toBe('secret.png')
    expect(sanitizeFilename('photo', 'image/webp')).toBe('photo.webp')
    expect(sanitizeFilename('', 'application/pdf')).toBe('file.pdf')
    expect(sanitizeFilename('รูปอะไหล่ 01.png', 'image/png')).toBe('01.png')
  })

  it('builds deterministic date-partitioned R2 object keys', () => {
    const key = buildR2ObjectKey({
      folderName: 'รูปอะไหล่',
      filename: 'Belt X-01.JPG',
      mimeType: 'image/jpeg',
      now: new Date('2026-12-22T10:00:00Z'),
      id: 'abc12345',
    })
    expect(key).toBe('spare-parts/2026/12/abc12345-belt-x-01.jpg')
    expect(isSafeObjectKey(key)).toBe(true)
  })

  it('rejects unsafe object keys', () => {
    expect(isSafeObjectKey('')).toBe(false)
    expect(isSafeObjectKey('../secret.jpg')).toBe(false)
    expect(isSafeObjectKey('spare-parts/../../secret.jpg')).toBe(false)
    expect(isSafeObjectKey('/leading-slash.jpg')).toBe(false)
    expect(isSafeObjectKey('a\\b.jpg')).toBe(false)
    expect(isSafeObjectKey('null\0byte.jpg')).toBe(false)
  })

  it('validates allowed MIME types and rejects XSS-prone types', () => {
    expect(validateAllowedMimeType('image/jpeg')).toEqual({ ok: true, mimeType: 'image/jpeg' })
    expect(validateAllowedMimeType('image/PNG; charset=utf-8')).toEqual({ ok: true, mimeType: 'image/png' })
    expect(validateAllowedMimeType('image/webp')).toEqual({ ok: true, mimeType: 'image/webp' })
    expect(validateAllowedMimeType('application/pdf')).toEqual({ ok: true, mimeType: 'application/pdf' })
    expect(validateAllowedMimeType('image/heic')).toEqual({ ok: true, mimeType: 'image/heic' })
    expect(validateAllowedMimeType('image/heif')).toEqual({ ok: true, mimeType: 'image/heif' })
    expect(validateAllowedMimeType('image/svg+xml').ok).toBe(false)
    expect(validateAllowedMimeType('text/html').ok).toBe(false)
    expect(validateAllowedMimeType('application/javascript').ok).toBe(false)
  })

  it('decodes raw base64 and data URIs and enforces maxBytes', () => {
    const raw = decodeBase64Payload(btoa('hello'))
    expect(new TextDecoder().decode(raw)).toBe('hello')

    const dataUri = decodeBase64Payload(`data:image/jpeg;base64,${btoa('world')}`)
    expect(new TextDecoder().decode(dataUri)).toBe('world')

    expect(() => decodeBase64Payload(btoa('1234567890'), 5)).toThrow(/ขนาดใหญ่เกิน/)
    expect(() => decodeBase64Payload('', MAX_UPLOAD_BYTES)).toThrow(/base64/)
    expect(() => decodeBase64Payload('!!!not-base64!!!', MAX_UPLOAD_BYTES)).toThrow(/base64/i)
  })

  it('builds public URL from R2_PUBLIC_BASE_URL or falls back to /api/media/<key>', () => {
    expect(
      buildPublicMediaUrl({
        key: 'spare-parts/2026/12/abc-belt.jpg',
        env: { R2_PUBLIC_BASE_URL: 'https://media.example.com/' },
        request: { url: 'https://cmms.example.com/api/drive-upload' },
      })
    ).toBe('https://media.example.com/spare-parts/2026/12/abc-belt.jpg')

    expect(
      buildPublicMediaUrl({
        key: 'spare-parts/2026/12/abc-belt.jpg',
        env: {},
        request: { url: 'https://cmms.example.com/api/drive-upload' },
      })
    ).toBe('https://cmms.example.com/api/media/spare-parts/2026/12/abc-belt.jpg')
  })
})
