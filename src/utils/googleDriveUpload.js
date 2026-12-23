import { checkLoopGuard } from './loopGuard'

const DRIVE_UPLOAD_WEBHOOK = import.meta.env.VITE_DRIVE_UPLOAD_WEBHOOK || '/api/drive-upload'
const AUTH_TOKEN_KEY = 'textileops_auth_token'
let uploadConfigPromise = null

function authHeader() {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_KEY) || ''
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch {
    return {}
  }
}

async function compressImageInBrowser(file, options = {}) {
  if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof document === 'undefined') return null
  const { normalizeImageFile } = await import('./imageFileProcessor')
  return normalizeImageFile(file, options.maxDimension || 1600, options.quality || 0.82)
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const raw = String(reader.result || '')
      const base64 = raw.includes(',') ? raw.split(',')[1] : raw
      resolve(base64)
    }
    reader.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'))
    reader.readAsDataURL(file)
  })
}

async function getUploadConfig() {
  if (DRIVE_UPLOAD_WEBHOOK !== '/api/drive-upload') {
    return { ok: true, provider: 'external-webhook' }
  }

  if (!uploadConfigPromise) {
    uploadConfigPromise = fetch('/api/drive-upload', { method: 'GET' })
      .then((res) => res.json().catch(() => ({})))
      .catch(() => ({}))
  }

  return uploadConfigPromise
}

export function __resetGoogleDriveUploadCache() {
  uploadConfigPromise = null
}

export async function uploadImageToGoogleDrive(file, options = {}) {
  if (!file) throw new Error('ไม่พบไฟล์รูป')

  let processedFile = file
  let processedBase64 = null

  // In browser runtime (skip in test environment), auto-compress large images or iPhone HEIC/HEIF
  const isTestEnv = Boolean(import.meta.env?.TEST || (typeof process !== 'undefined' && process.env?.VITEST))
  const fileName = (file.name || '').toLowerCase()
  const isHeic =
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    fileName.endsWith('.heic') ||
    fileName.endsWith('.heif')
  const isLarge = file.size > 200 * 1024

  if (!isTestEnv && typeof window !== 'undefined' && typeof document !== 'undefined' && (isLarge || isHeic)) {
    try {
      const normalized = await Promise.race([
        compressImageInBrowser(file, options),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
      ])
      if (normalized?.file) {
        processedFile = normalized.file
        if (normalized.dataUrl && normalized.dataUrl.includes(',')) {
          processedBase64 = normalized.dataUrl.split(',')[1]
        }
      }
    } catch (e) {
      console.warn('Auto compression bypassed:', e)
    }
  }

  const base64 = processedBase64 || (await fileToBase64(processedFile))
  const folderName = String(options.folderName || '').trim()

  const config = await getUploadConfig()
  if (config?.ok && config?.provider === 'unconfigured') {
    throw new Error(
      'Google Drive upload ยังไม่ได้ตั้งค่า: กรุณาใส่ GOOGLE_DRIVE_UPLOAD_WEBHOOK ' +
      'หรือ GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_DRIVE_FOLDER_ID'
    )
  }

  const payload = {
    filename: options.fileName || options.filename || processedFile.name || file.name,
    mimeType: processedFile.type || file.type || 'image/jpeg',
    base64,
    ...(folderName ? { folderName } : {}),
  }

  const guardResult = checkLoopGuard('r2:upload:media', 'upload')
  if (!guardResult.allowed) {
    throw new Error(guardResult.message)
  }

  let res = null
  let networkError = null

  try {
    res = await fetch(DRIVE_UPLOAD_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    networkError = err
  }

  if (!res && networkError) {
    throw new Error(`การเชื่อมต่อล้มเหลว: ${networkError.message || 'Network error'}`)
  }

  const json = await res?.json().catch(() => ({}))
  if (!res?.ok || json?.ok === false) {
    if (res?.status === 413) {
      throw new Error('ไฟล์รูปภาพมีขนาดใหญ่เกินขีดจำกัด กรุณาลดขนาดภาพหรือลองใหม่อีกครั้ง')
    }
    if (res?.status === 401) {
      throw new Error('เซสชันหมดอายุ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่ก่อนอัปโหลดรูป')
    }
    throw new Error(json?.error || 'อัปโหลด Google Drive ไม่สำเร็จ')
  }

  const imageUrl = json?.webViewLink || json?.webContentLink || json?.url || ''
  if (!imageUrl) throw new Error('Webhook ไม่ได้ส่งลิงก์ไฟล์กลับมา')

  const result = {
    imageUrl,
    fileId: json?.fileId || json?.id || '',
    folderId: json?.folderId || '',
  }
  if (json?.provider) result.provider = json.provider
  if (json?.key) result.key = json.key
  return result
}

// Re-exported from deep media module
export { uploadMedia, uploadMediaBatch } from '../modules/media/mediaUploader'

