// functions/api/supabase/auth/login.js
// Cloudflare Pages Function: server-side Supabase password verification.
// The browser must never compare password hashes client-side: it POSTs
// { username, password } here, the server hashes and queries Supabase via
// REST, and only non-secret profile columns are returned.

import { corsHeaders, verifyPasswordHash } from '../../_auth.js'

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request } = context
  return new Response(
    JSON.stringify({ ok: false, error: 'Deprecated legacy Supabase auth endpoint. Use /api/d1/auth/login.' }),
    {
      status: 410,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    },
  )
}

async function _unusedLegacyPost(context) {
  const { request, env } = context
  const base = env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || ''
  const anonKey = env?.SUPABASE_ANON_KEY || env?.VITE_SUPABASE_ANON_KEY || ''
  if (!base || !anonKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Supabase is not configured on the server' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }

  let username = ''
  let password = ''
  try {
    const body = await request.json()
    username = String(body?.username || '').trim().toLowerCase()
    password = String(body?.password || '')
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }
  if (!username || !password) {
    return new Response(JSON.stringify({ ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }

  const baseClean = base.replace(/\/$/, '')
  const baseQuery = `${baseClean}/rest/v1/users?username=eq.${encodeURIComponent(username)}`
  const fullSelect = encodeURIComponent('id,username,full_name,role,status,permissions,password_hash,password_salt')
  const legacySelect = encodeURIComponent('id,username,full_name,role,status,permissions,password_hash')

  let rows = null
  try {
    let res = await fetch(`${baseQuery}&select=${fullSelect}`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    })
    if (res.status === 400) {
      res = await fetch(`${baseQuery}&select=${legacySelect}`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      })
    }
    if (!res.ok) throw new Error(`Supabase responded ${res.status}`)
    rows = await res.json()
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: 'Login service unavailable' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }

  const candidate = Array.isArray(rows) && rows.length > 0 ? rows[0] : null
  const valid = candidate && (await verifyPasswordHash(password, candidate.password_hash, candidate.password_salt))
  if (!valid) {
    return new Response(JSON.stringify({ ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }
  const { password_hash: _ph, password_salt: _ps, ...user } = candidate
  if (user.status === 'inactive') {
    return new Response(JSON.stringify({ ok: false, error: 'บัญชีนี้ถูกปิดใช้งาน' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }
  return new Response(JSON.stringify({ ok: true, user }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
  })
}
