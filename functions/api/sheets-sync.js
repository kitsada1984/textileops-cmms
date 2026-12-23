// functions/api/sheets-sync.js
// Cloudflare Pages Function: Google Sheets Webhook Proxy

import { corsHeaders, verifyAuthToken, getBearerToken, resolveLiveAuthUser, hasAnyMenuWritePermission } from './_auth.js'

const DEFAULT_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbwRwXwdCgnFZ6CU7L1IxK7aLD7K4VX_L-w4UD1LkyO5bICzhhRAHZpxN7OlJWxdmWdG/exec'

function normalizeSheetName(name = '') {
  return (
    String(name || 'Data')
      .replace(/[\[\]\*\/\\?:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90) || 'Data'
  )
}

function normalizeCell(value) {
  if (value === null || value === undefined) return ''
  let out
  if (Array.isArray(value)) out = value.join(', ')
  else if (value instanceof Date) out = value.toISOString()
  else if (typeof value === 'object') out = JSON.stringify(value)
  else out = value
  if (typeof out === 'string' && /^[=+\-@\t\r]/.test(out)) return `'${out}`
  return out
}

function normalizePayload(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('ข้อมูลสำหรับอัปเดต Google Sheet ไม่ถูกต้อง'), { status: 400 })
  }
  const sheetName = normalizeSheetName(body.sheetName)
  const columns = Array.isArray(body.columns) ? body.columns : []
  const rows = Array.isArray(body.rows) ? body.rows : []

  if (!columns.length) {
    throw Object.assign(new Error('ไม่มีคอลัมน์สำหรับอัปเดต Google Sheet'), { status: 400 })
  }

  const normalizedColumns = columns
    .map((col) => ({
      key: String(col?.key || col?.field || '').trim(),
      label: String(col?.label || col?.key || col?.field || '').trim(),
    }))
    .filter((col) => col.key)

  if (!normalizedColumns.length) {
    throw Object.assign(new Error('คอลัมน์ Google Sheet ไม่ถูกต้อง'), { status: 400 })
  }

  const values = [
    normalizedColumns.map((col) => normalizeCell(col.label || col.key)),
    ...rows.map((row) => normalizedColumns.map((col) => normalizeCell(row?.[col.key]))),
  ]

  return { sheetName, values, rowCount: rows.length, columnCount: normalizedColumns.length }
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestGet({ request, env }) {
  const webhook = (env?.GOOGLE_SHEETS_SYNC_WEBHOOK || env?.VITE_SHEETS_SYNC_WEBHOOK || DEFAULT_WEBHOOK_URL).trim()
  return new Response(
    JSON.stringify({
      ok: true,
      service: 'sheets-sync',
      provider: 'webhook',
      configured: Boolean(webhook),
      hasWebhook: Boolean(webhook),
    }),
    { status: 200, headers: { ...corsHeaders(request), 'Content-Type': 'application/json' } }
  )
}

export async function onRequestPost({ request, env }) {
  const jsonHeaders = { ...corsHeaders(request), 'Content-Type': 'application/json' }
  // Sync burns Apps Script quota and writes to a shared Sheet — require login like /api/d1/*.
  const db = env?.DB || env?.textileops_db
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth) auth = await resolveLiveAuthUser(db, auth)
  if (!auth || auth._inactive) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }), {
      status: 401,
      headers: jsonHeaders,
    })
  }
  if (auth.role === 'viewer') {
    return new Response(JSON.stringify({ ok: false, error: 'Forbidden: viewer role cannot sync sheets' }), {
      status: 403,
      headers: jsonHeaders,
    })
  }
  if (!hasAnyMenuWritePermission(auth)) {
    return new Response(JSON.stringify({ ok: false, error: 'Forbidden: sheet sync requires an editable menu permission' }), {
      status: 403,
      headers: jsonHeaders,
    })
  }
  const webhook = (env?.GOOGLE_SHEETS_SYNC_WEBHOOK || env?.VITE_SHEETS_SYNC_WEBHOOK || DEFAULT_WEBHOOK_URL).trim()
  const webhookSecret = String(env?.GOOGLE_WEBHOOK_SECRET || '').trim()

  try {
    const body = await request.json().catch(() => ({}))
    const payload = normalizePayload(body)

    const headers = { 'Content-Type': 'application/json' }
    if (webhookSecret) headers['x-webhook-secret'] = webhookSecret
    const response = await fetch(webhook, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sheetName: payload.sheetName,
        values: payload.values,
        rowCount: payload.rowCount,
        columnCount: payload.columnCount,
        ...(webhookSecret ? { webhookSecret } : {}),
      }),
    })
    const text = await response.text()
    let json = null
    if (text) {
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
    }

    if (!response.ok || json === null || typeof json !== 'object') {
      const msg = (json && json.error) || (text ? String(text).slice(0, 200) : '') || 'Google Sheets webhook sync failed'
      return new Response(JSON.stringify({ ok: false, error: msg }), {
        status: 502,
        headers: jsonHeaders,
      })
    }

    if (json.ok === false || json.status === 'error' || json.error) {
      return new Response(JSON.stringify({ ok: false, error: json.error || 'Google Sheets webhook rejected update' }), {
        status: 502,
        headers: jsonHeaders,
      })
    }

    return new Response(JSON.stringify({ ...payload, ...json, ok: true }), {
      status: 200,
      headers: jsonHeaders,
    })
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: error.message || 'Google Sheets sync failed' }), {
      status: error?.status === 400 ? 400 : 500,
      headers: jsonHeaders,
    })
  }
}
