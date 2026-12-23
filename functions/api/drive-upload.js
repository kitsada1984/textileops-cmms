// functions/api/drive-upload.js
// Cloudflare Pages Function: Media Upload Proxy (Cloudflare R2 primary, Google Drive webhook fallback)

import { corsHeaders, CORS_HEADERS, jsonResponse, verifyAuthToken, getBearerToken, resolveLiveAuthUser, hasAnyMenuWritePermission } from './_auth.js'
import {
  MAX_UPLOAD_BYTES,
  buildPublicMediaUrl,
  buildR2ObjectKey,
  decodeBase64Payload,
  sanitizeFolderSlug,
  validateAllowedMimeType,
} from './_r2Media.js'

const DEFAULT_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbwRwXwdCgnFZ6CU7L1IxK7aLD7K4VX_L-w4UD1LkyO5bICzhhRAHZpxN7OlJWxdmWdG/exec'

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

function isDriveFallbackEnabled(env) {
  return String(env?.ENABLE_DRIVE_FALLBACK ?? 'true').trim().toLowerCase() !== 'false'
}

function resolveMaxUploadBytes(env) {
  const parsed = Number(env?.R2_MAX_UPLOAD_BYTES)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : MAX_UPLOAD_BYTES
}

function normalizeUploadResponse(json) {
  const imageUrl = json?.webViewLink || json?.webContentLink || json?.url || ''
  if (!imageUrl) throw new Error('Webhook ไม่ได้ส่งลิงก์ไฟล์กลับมา')
  return {
    ok: true,
    fileId: json?.fileId || json?.id || '',
    folderId: json?.folderId || '',
    name: json?.name || '',
    webViewLink: imageUrl,
    webContentLink: json?.webContentLink || imageUrl,
    mimeType: json?.mimeType || '',
    size: json?.size || '',
  }
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestGet({ env }) {
  const hasR2 = Boolean(env?.MEDIA_BUCKET)
  const webhook = (env?.GOOGLE_DRIVE_UPLOAD_WEBHOOK || env?.VITE_DRIVE_UPLOAD_WEBHOOK || DEFAULT_WEBHOOK_URL).trim()
  const fallbackEnabled = isDriveFallbackEnabled(env)
  return new Response(
    JSON.stringify({
      ok: true,
      service: 'drive-upload',
      provider: hasR2 ? 'r2' : fallbackEnabled ? 'webhook' : 'unconfigured',
      hasR2,
      hasPublicBaseUrl: Boolean(String(env?.R2_PUBLIC_BASE_URL || '').trim()),
      hasWebhook: Boolean(webhook),
      hasFolderId: Boolean(env?.GOOGLE_DRIVE_FOLDER_ID),
    }),
    { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
  )
}

export async function onRequestPost({ request, env }) {
  const jsonHeaders = { ...corsHeaders(request), 'Content-Type': 'application/json' }
  // Uploads cost storage quota — require a logged-in user token like /api/d1/*.
  // (GET health check stays public.)
  const db = env?.DB || env?.textileops_db
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth) auth = await resolveLiveAuthUser(db, auth)
  if (!auth || auth._inactive) {
    return jsonResponse({ ok: false, error: 'Unauthorized: missing or invalid token' }, 401, request)
  }
  if (auth.role === 'viewer') {
    return jsonResponse({ ok: false, error: 'Forbidden: viewer role cannot upload files' }, 403, request)
  }
  if (!hasAnyMenuWritePermission(auth)) {
    return jsonResponse({ ok: false, error: 'Forbidden: upload requires an editable menu permission' }, 403, request)
  }

  const bucket = env?.MEDIA_BUCKET
  try {
    const body = await request.json().catch(() => ({}))
    const { filename, mimeType, base64, folderName } = body
    if (!base64) {
      return new Response(JSON.stringify({ ok: false, error: 'base64 is required' }), {
        status: 400,
        headers: jsonHeaders,
      })
    }

    if (bucket) {
      const mimeCheck = validateAllowedMimeType(mimeType || 'image/jpeg')
      if (!mimeCheck.ok) {
        return jsonResponse(
          { ok: false, error: `Unsupported media type: ${mimeType || 'unknown'}` },
          415,
          request
        )
      }

      const maxBytes = resolveMaxUploadBytes(env)
      let bytes
      try {
        bytes = decodeBase64Payload(base64, maxBytes)
      } catch (decodeErr) {
        return jsonResponse(
          { ok: false, error: decodeErr.message || 'Invalid base64 payload' },
          decodeErr.status || 400,
          request
        )
      }

      const folderSlug = sanitizeFolderSlug(folderName)
      const key = buildR2ObjectKey({ folderName, filename, mimeType: mimeCheck.mimeType })
      const safeName = key.split('/').pop() || filename || 'file'

      await bucket.put(key, bytes, {
        httpMetadata: {
          contentType: mimeCheck.mimeType,
          cacheControl: IMMUTABLE_CACHE_CONTROL,
        },
        customMetadata: {
          uploadedBy: String(auth.uid || ''),
          folderName: String(folderName || '').slice(0, 120),
        },
      })

      const publicUrl = buildPublicMediaUrl({ key, env, request })
      return new Response(
        JSON.stringify({
          ok: true,
          provider: 'r2',
          key,
          fileId: key,
          folderId: folderSlug,
          name: safeName,
          webViewLink: publicUrl,
          webContentLink: publicUrl,
          mimeType: mimeCheck.mimeType,
          size: bytes.byteLength,
        }),
        { status: 200, headers: jsonHeaders }
      )
    }

    if (!isDriveFallbackEnabled(env)) {
      return jsonResponse(
        { ok: false, error: 'R2 storage (MEDIA_BUCKET) is not configured' },
        503,
        request
      )
    }

    const webhook = (env?.GOOGLE_DRIVE_UPLOAD_WEBHOOK || env?.VITE_DRIVE_UPLOAD_WEBHOOK || DEFAULT_WEBHOOK_URL).trim()
    const webhookSecret = String(env?.GOOGLE_WEBHOOK_SECRET || '').trim()
    const headers = { 'Content-Type': 'application/json' }
    if (webhookSecret) headers['x-webhook-secret'] = webhookSecret
    const payload = {
      filename,
      mimeType,
      base64,
      folderName,
      ...(webhookSecret ? { webhookSecret } : {}),
    }
    const response = await fetch(webhook, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })

    const text = await response.text()
    let json = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {}

    if (!response.ok || json?.ok === false) {
      throw new Error(json?.error || text || 'Google Drive webhook upload failed')
    }

    const result = normalizeUploadResponse(json)
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: jsonHeaders,
    })
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message || 'Upload failed' }), {
      status: 500,
      headers: jsonHeaders,
    })
  }
}
