// functions/api/gemini-proxy.js
// Server-side Gemini proxy. Non-admin clients receive redacted gemini_settings,
// so AI calls are authenticated here and the API key never leaves the server.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
} from './_auth.js'

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models'
const MODEL_RE = /^[A-Za-z0-9._-]+$/

function getDb(env) {
  return env?.DB || env?.textileops_db
}

async function getGeminiSettings(db) {
  if (!db) return null
  try {
    const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'gemini_settings' LIMIT 1").first()
    if (!row?.value) return null
    try { return JSON.parse(row.value) } catch { return null }
  } catch {
    return null
  }
}

async function requireAuth(context) {
  const { request, env } = context
  const db = getDb(env)
  if (!db) return { error: jsonResponse({ ok: false, error: 'ไม่พบการเชื่อมต่อฐานข้อมูล D1' }, 500, request) }
  const auth = await resolveLiveAuthUser(db, await verifyAuthToken(env, getBearerToken(request)))
  if (!auth || auth._inactive) {
    return { error: jsonResponse({ ok: false, error: 'Unauthorized: missing, invalid, or inactive token' }, 401, request) }
  }
  // AI usage spends the organization's Gemini quota, so read-only accounts
  // (viewer) must not use the server key as a general-purpose LLM relay.
  if (auth.role === 'viewer') {
    return { error: jsonResponse({ ok: false, error: 'Forbidden: view-only account' }, 403, request) }
  }
  return { db, auth }
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request } = context
  const jr = (data, status) => jsonResponse(data, status, request)
  const authResult = await requireAuth(context)
  if (authResult.error) return authResult.error

  const cfg = await getGeminiSettings(authResult.db)
  const apiKey = String(cfg?.apiKey || '').trim()
  if (!apiKey || cfg?.isEnabled === false) {
    return jr({ ok: false, error: 'ยังไม่ได้เปิดใช้งาน Gemini AI' }, 400)
  }

  let body = {}
  try {
    body = await request.json()
  } catch {
    return jr({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const action = String(body?.action || '').trim()
  if (action === 'models') {
    try {
      const res = await fetch(`${GEMINI_API_BASE_URL}?key=${encodeURIComponent(apiKey)}`, { method: 'GET' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        return jr({ ok: false, error: json?.error?.message || 'ไม่สามารถดึงรายการโมเดล Gemini ได้' }, 502)
      }
      return jr({ ok: true, models: Array.isArray(json?.models) ? json.models : [] }, 200)
    } catch {
      return jr({ ok: false, error: 'เชื่อมต่อ Gemini ไม่สำเร็จ' }, 502)
    }
  }

  if (action !== 'generateContent') {
    return jr({ ok: false, error: 'Unsupported Gemini action' }, 400)
  }

  const model = String(body?.model || cfg?.model || 'gemini-3.1-flash-lite').trim()
  if (!MODEL_RE.test(model)) return jr({ ok: false, error: 'Invalid Gemini model' }, 400)
  if (!body?.body || typeof body.body !== 'object' || Array.isArray(body.body)) {
    return jr({ ok: false, error: 'Invalid Gemini request body' }, 400)
  }

  try {
    const res = await fetch(
      `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body.body),
      }
    )
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      return jr({
        ok: false,
        status: res.status,
        error: json?.error?.message || 'ไม่สามารถเชื่อมต่อกับ Gemini API',
      }, 502)
    }
    return jr({ ok: true, data: json, modelUsed: model }, 200)
  } catch {
    return jr({ ok: false, error: 'เชื่อมต่อ Gemini API ไม่สำเร็จ' }, 502)
  }
}
