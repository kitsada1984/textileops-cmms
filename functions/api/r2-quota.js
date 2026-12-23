// functions/api/r2-quota.js
// Zero-setup Cloudflare R2 Storage Usage & Free Tier Quota endpoint.
// Uses env.MEDIA_BUCKET.list() pagination — no extra API tokens required.

import { corsHeaders, jsonResponse, verifyAuthToken, getBearerToken, resolveLiveAuthUser } from './_auth.js'

const FREE_TIER_LIMIT_BYTES = 10 * 1024 * 1024 * 1024 // 10 GB
const PAGE_LIMIT = 1000
const MAX_PAGES = 20 // safety cap: up to 20,000 objects per check

function canReadSettings(auth) {
  if (!auth || auth._inactive) return false
  if (auth.role === 'admin') return true
  const perms = auth.permissions && typeof auth.permissions === 'object' ? auth.permissions : {}
  const settingsActions = Array.isArray(perms.settings) ? perms.settings : []
  return settingsActions.includes('view') || settingsActions.includes('edit')
}

function resolveFolderGroup(key = '') {
  const parts = String(key || '').split('/').filter(Boolean)
  if (parts.length <= 1) return 'root'
  if (parts[0] === 'legacy' && parts.length >= 3) {
    return `legacy/${parts[1]}`
  }
  return parts[0]
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestGet({ request, env }) {
  const db = env?.DB || env?.textileops_db
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth) auth = await resolveLiveAuthUser(db, auth)
  if (!auth || auth._inactive) {
    return jsonResponse({ ok: false, error: 'Unauthorized: missing or invalid token' }, 401, request)
  }
  if (!canReadSettings(auth)) {
    return jsonResponse({ ok: false, error: 'Forbidden: settings view permission required' }, 403, request)
  }

  const bucket = env?.MEDIA_BUCKET
  if (!bucket) {
    return jsonResponse(
      { ok: false, not_configured: true, error: 'ยังไม่ได้ผูก R2 bucket (MEDIA_BUCKET)' },
      200,
      request
    )
  }

  try {
    let cursor = undefined
    let totalBytes = 0
    let objectCount = 0
    let truncated = false
    const folderMap = new Map()

    for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
      const options = cursor ? { limit: PAGE_LIMIT, cursor } : { limit: PAGE_LIMIT }
      const page = await bucket.list(options)
      const objects = Array.isArray(page?.objects) ? page.objects : []
      for (const obj of objects) {
        const size = Number.isFinite(Number(obj?.size)) ? Number(obj.size) : 0
        totalBytes += size
        objectCount += 1
        const folder = resolveFolderGroup(obj?.key)
        const prev = folderMap.get(folder) || { folder, count: 0, bytes: 0 }
        prev.count += 1
        prev.bytes += size
        folderMap.set(folder, prev)
      }
      if (!page?.truncated || !page?.cursor) {
        truncated = false
        break
      }
      cursor = page.cursor
      truncated = true
    }

    const percent = Number(((totalBytes / FREE_TIER_LIMIT_BYTES) * 100).toFixed(2))
    const level = percent >= 90 ? 'critical' : percent >= 75 ? 'warning' : 'ok'
    const folders = [...folderMap.values()].sort((a, b) => b.bytes - a.bytes)

    return jsonResponse(
      {
        ok: true,
        totalBytes,
        limitBytes: FREE_TIER_LIMIT_BYTES,
        percent,
        objectCount,
        level,
        truncated,
        folders,
        checkedAt: new Date().toISOString(),
      },
      200,
      request
    )
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err?.message || 'ไม่สามารถตรวจสอบโควต้า R2 ได้' },
      500,
      request
    )
  }
}
