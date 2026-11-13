// functions/api/supabase/auth/login.js
// Cloudflare Pages Function: server-side Supabase password verification.
// The browser must never compare password hashes client-side: it POSTs
// { username, password } here, the server hashes and queries Supabase via
// REST, and only non-secret profile columns are returned.

import { corsHeaders } from '../../_auth.js'

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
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

  const hash = await sha256Hex(password)
  const url =
    `${base.replace(/\/$/, '')}/rest/v1/users` +
    `?username=eq.${encodeURIComponent(username)}` +
    `&password_hash=eq.${encodeURIComponent(hash)}` +
    `&select=${encodeURIComponent('id,username,full_name,role,status,permissions')}`
  let rows = null
  try {
    const res = await fetch(url, {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    })
    if (!res.ok) throw new Error(`Supabase responded ${res.status}`)
    rows = await res.json()
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: 'Login service unavailable' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }

  const user = Array.isArray(rows) && rows.length > 0 ? rows[0] : null
  if (!user) {
    return new Response(JSON.stringify({ ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
    })
  }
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
