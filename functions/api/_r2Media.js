// functions/api/_r2Media.js
// Shared pure helpers for Cloudflare R2 media uploads & serving.

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 // 10 MB

export const ALLOWED_MIME_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'application/pdf': 'pdf',
}

const FOLDER_SLUG_MAP = {
  'รูปกระบอก': 'cylinders',
  'รูปอะไหล่': 'spare-parts',
  'ประวัติเช็คศูนย์': 'center-check',
  'สภาพเข็ม': 'needle-condition',
  'stock-เข็ม': 'needle-stock',
  'จัดซื้อ': 'purchasing',
  'แท็กเครื่องจักร': 'machines',
  'designbom-ใบปะหน้า': 'designbom-cover',
  'designbom-ใบapp': 'designbom-app',
  'master': 'designbom-master',
}

function normalizeMimeType(rawMime = '') {
  return String(rawMime || '').split(';')[0].trim().toLowerCase()
}

export function validateAllowedMimeType(rawMime = '') {
  const mimeType = normalizeMimeType(rawMime)
  const canonical = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType
  if (!canonical || !Object.prototype.hasOwnProperty.call(ALLOWED_MIME_EXTENSIONS, mimeType)) {
    return { ok: false, mimeType: canonical || '' }
  }
  return { ok: true, mimeType: canonical }
}

export function sanitizeFolderSlug(folderName = '') {
  const trimmed = String(folderName || '').trim()
  if (!trimmed) return 'general'

  const mapped = FOLDER_SLUG_MAP[trimmed.toLowerCase()]
  if (mapped) return mapped

  const slug = trimmed
    .replace(/\.\.+/g, '')
    .replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()

  return slug || 'general'
}

export function sanitizeFilename(filename = '', mimeType = 'image/jpeg') {
  const baseName = String(filename || '')
    .replace(/\0/g, '')
    .replace(/^.*[\\/]/, '')
    .trim()

  const fallbackExt = ALLOWED_MIME_EXTENSIONS[normalizeMimeType(mimeType)] || 'bin'
  const dotIdx = baseName.lastIndexOf('.')
  const rawStem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName
  const rawExt = dotIdx > 0 ? baseName.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : ''

  const stem = rawStem
    .replace(/\.\.+/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'file'

  const ext = rawExt && rawExt.length <= 5 ? rawExt : fallbackExt
  return `${stem.slice(0, 80)}.${ext}`
}

export function isSafeObjectKey(key = '') {
  if (typeof key !== 'string' || !key.trim()) return false
  if (key.startsWith('/') || key.includes('\\') || key.includes('\0')) return false
  const parts = key.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) return false
  return true
}

function generateObjectId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  }
  return Math.random().toString(36).slice(2, 14)
}

export function buildR2ObjectKey({ folderName = '', filename = '', mimeType = 'image/jpeg', now = new Date(), id = '' } = {}) {
  const folderSlug = sanitizeFolderSlug(folderName)
  const safeName = sanitizeFilename(filename, mimeType)
  const date = now instanceof Date ? now : new Date(now)
  const year = String(date.getUTCFullYear())
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const suffix = String(id || generateObjectId()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'obj'
  return `${folderSlug}/${year}/${month}/${suffix}-${safeName}`
}

export function decodeBase64Payload(base64 = '', maxBytes = MAX_UPLOAD_BYTES) {
  const raw = String(base64 || '').trim()
  if (!raw) {
    const err = new Error('base64 is required')
    err.status = 400
    throw err
  }
  const clean = (raw.includes(',') ? raw.split(',')[1] : raw).replace(/\s+/g, '')
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) {
    const err = new Error('Invalid base64 payload')
    err.status = 400
    throw err
  }

  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  const estimatedBytes = Math.floor((clean.length * 3) / 4) - padding
  if (Number.isFinite(maxBytes) && maxBytes > 0 && estimatedBytes > maxBytes) {
    const err = new Error('ไฟล์รูปภาพมีขนาดใหญ่เกินขีดจำกัด')
    err.status = 413
    throw err
  }

  let binary
  try {
    binary = atob(clean)
  } catch {
    const err = new Error('Invalid base64 payload')
    err.status = 400
    throw err
  }

  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  if (Number.isFinite(maxBytes) && maxBytes > 0 && bytes.byteLength > maxBytes) {
    const err = new Error('ไฟล์รูปภาพมีขนาดใหญ่เกินขีดจำกัด')
    err.status = 413
    throw err
  }
  return bytes
}

export function encodeKeyPath(key = '') {
  return String(key || '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export function buildPublicMediaUrl({ key, env, request }) {
  const encodedKey = encodeKeyPath(key)
  const publicBase = String(env?.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '')
  if (publicBase) {
    return `${publicBase}/${encodedKey}`
  }
  const origin = request?.url ? new URL(request.url).origin : ''
  return `${origin}/api/media/${encodedKey}`
}
