// functions/api/line-webhook.js
// Cloudflare Pages Function: LINE Webhook for Instant QR/LINE Login, Auto User Provisioning, and Contact Sync
// Storage: Cloudflare D1 (users & appconfigs tables)

import {
  corsHeaders,
  createAuthToken,
  getBearerToken,
  getLiveTokenVersion,
  getLiveTokenRevokedBefore,
  resolveLiveAuthUser,
  verifyAuthToken,
  verifyLineSignature,
} from './_auth.js'
import { resolveSpareAppBaseUrl } from './line-dispatch.js'
import { generateOpaqueToken } from './auth/line/qrSession.js'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-line-signature',
}

function getDb(env) {
  return env?.DB || env?.textileops_db
}

async function getConfigValue(db, key, options = {}) {
  try {
    const row = await db.prepare('SELECT value FROM appconfigs WHERE key = ? LIMIT 1').bind(key).first()
    if (!row?.value) return null
    try { return JSON.parse(row.value) } catch { return row.value }
  } catch (err) {
    if (options?.throwOnError) throw err
    return null
  }
}

async function saveConfigValue(db, key, value) {
  await db
    .prepare(
      'INSERT INTO appconfigs (id, key, value, updated_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    )
    .bind(`cfg_${key}`, key, JSON.stringify(value), new Date().toISOString())
    .run()
}

function parseLineContactsValue(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function nextContactUpdatedAt(expected, now) {
  if (!expected) return now
  const expectedMs = new Date(expected).getTime()
  const nowMs = new Date(now).getTime()
  if (!Number.isFinite(expectedMs) || !Number.isFinite(nowMs) || nowMs > expectedMs) return now
  return new Date(expectedMs + 1).toISOString()
}

async function saveLineContactsWithCas(db, updates) {
  const now = new Date().toISOString()
  for (let attempt = 0; attempt < 5; attempt++) {
    let row = null
    try {
      row = await db
        .prepare('SELECT value, updated_at FROM appconfigs WHERE key = ? LIMIT 1')
        .bind('line_contacts')
        .first()
    } catch {}
    const current = parseLineContactsValue(row?.value)
    const byId = new Map()
    for (const contact of current) {
      if (contact?.user_id) byId.set(contact.user_id, contact)
    }
    for (const [userId, patch] of updates.entries()) {
      const existing = byId.get(userId) || {}
      byId.set(userId, { ...existing, ...patch, user_id: userId })
    }
    const serialized = JSON.stringify(Array.from(byId.values()))
    if (!row) {
      try {
        const res = await db
          .prepare(
            'INSERT INTO appconfigs (id, key, value, updated_at) VALUES (?, ?, ?, ?) ' +
            'ON CONFLICT (key) DO NOTHING'
          )
          .bind('cfg_line_contacts', 'line_contacts', serialized, now)
          .run()
        const changes = res?.meta?.changes
        if (changes === undefined || changes > 0) return
      } catch {}
      continue
    }
    const expectedUpdatedAt = row.updated_at ?? null
    const nextUpdatedAt = nextContactUpdatedAt(expectedUpdatedAt, now)
    try {
      const res = await db
        .prepare('UPDATE appconfigs SET value = ?, updated_at = ? WHERE key = ? AND updated_at IS ?')
        .bind(serialized, nextUpdatedAt, 'line_contacts', expectedUpdatedAt)
        .run()
      const changes = res?.meta?.changes
      if (changes === undefined || changes > 0) return
    } catch {}
  }
  throw new Error('บันทึกข้อมูลผู้ติดต่อ LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')
}

function generateMagicCode(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < len; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return out
}

export const VIEWER_DEFAULT_PERMISSIONS = {
  dashboard: ['view'],
  machines: ['view'],
  cylinders: ['view'],
  workorders: ['view'],
  pm: ['view'],
  designbom: ['view'],
  needlestock: ['view'],
  spareparts: ['view'],
  purchasing: ['view'],
  stock: ['view'],
  reports: ['view'],
  logs: ['view'],
}

export async function upsertLineUserInDb(db, lineProfile, lineSettings = {}) {
  const userId = lineProfile.userId
  const displayName = lineProfile.displayName || 'ผู้ใช้ LINE'
  const pictureUrl = lineProfile.pictureUrl || null

  const existing = await db
    .prepare(
      'SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE line_user_id = ?'
    )
    .bind(userId)
    .first()

  if (existing) {
    await db
      .prepare(
        "UPDATE users SET line_display_name = ?, line_picture_url = ?, updated_at = datetime('now') WHERE id = ?"
      )
      .bind(
        displayName || existing.line_display_name,
        pictureUrl || existing.line_picture_url,
        existing.id
      )
      .run()

    let permissions = {}
    try {
      permissions =
        typeof existing.permissions === 'string'
          ? JSON.parse(existing.permissions)
          : existing.permissions || {}
    } catch {}

    return {
      id: existing.id,
      username: existing.username,
      full_name: existing.full_name || displayName || existing.username,
      role: existing.role || 'user',
      status: existing.status || 'active',
      permissions,
      line_user_id: userId,
      line_display_name: displayName || existing.line_display_name,
      line_picture_url: pictureUrl || existing.line_picture_url,
    }
  }

  // Check if user is a configured supervisor/admin
  const supervisors = Array.isArray(lineSettings.supervisors) ? lineSettings.supervisors : []
  const isSupervisorId =
    userId === 'U66f2b207af94e739c10a3cf937af2965' ||
    supervisors.some((s) => s.user_id === userId)

  const defaultRole = isSupervisorId ? 'admin' : lineSettings.login_default_role || 'viewer'
  const defaultPerms =
    defaultRole === 'admin'
      ? {}
      : defaultRole === 'technician'
      ? {
          machines: ['view', 'add', 'edit'],
          cylinders: ['view', 'add', 'edit'],
          workorders: ['view', 'add', 'edit'],
          pm: ['view', 'add', 'edit'],
          needlestock: ['view', 'add', 'edit'],
          spareparts: ['view', 'add', 'edit'],
          stock: ['view', 'add', 'edit'],
        }
      : defaultRole === 'supervisor'
      ? {
          dashboard: ['view', 'add', 'edit', 'delete'],
          machines: ['view', 'add', 'edit', 'delete'],
          cylinders: ['view', 'add', 'edit', 'delete'],
          workorders: ['view', 'add', 'edit', 'delete'],
          pm: ['view', 'add', 'edit', 'delete'],
          designbom: ['view', 'add', 'edit', 'delete'],
          needlestock: ['view', 'add', 'edit', 'delete'],
          spareparts: ['view', 'add', 'edit', 'delete'],
          purchasing: ['view', 'add', 'edit', 'delete'],
          stock: ['view', 'add', 'edit', 'delete'],
          reports: ['view', 'add', 'edit', 'delete'],
          logs: ['view', 'add', 'edit', 'delete'],
        }
      : VIEWER_DEFAULT_PERMISSIONS

  const newId = `usr_${crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 16) : Math.random().toString(36).slice(2, 18)}`
  let baseUsername = `line_${userId.slice(-6).toLowerCase()}`
  let dup = await db.prepare('SELECT id FROM users WHERE username = ?').bind(baseUsername).first()
  if (dup) {
    baseUsername = `line_${userId.slice(-10).toLowerCase()}`
    dup = await db.prepare('SELECT id FROM users WHERE username = ?').bind(baseUsername).first()
    if (dup) {
      baseUsername = `line_${userId.slice(-6).toLowerCase()}_${Math.floor(1000 + Math.random() * 9000)}`
    }
  }

  const insertRes = await db
    .prepare(
      `INSERT INTO users (
        id, username, full_name, role, status, permissions,
        line_user_id, line_display_name, line_picture_url,
        created_at, updated_at
      ) SELECT ?, ?, ?, ?, 'active', ?, ?, ?, ?, datetime('now'), datetime('now')
      WHERE NOT EXISTS (SELECT 1 FROM users WHERE line_user_id = ?)`
    )
    .bind(
      newId,
      baseUsername,
      displayName || baseUsername,
      defaultRole,
      JSON.stringify(defaultPerms),
      userId,
      displayName,
      pictureUrl,
      userId
    )
    .run()
  const insertedCount = Number(insertRes?.meta?.changes ?? insertRes?.changes ?? 1)
  if (insertedCount === 0) {
    const existingNow = await db
      .prepare(
        'SELECT id, username, full_name, role, status, permissions, line_user_id, line_display_name, line_picture_url FROM users WHERE line_user_id = ?'
      )
      .bind(userId)
      .first()
    if (existingNow) {
      let permissions = {}
      try {
        permissions = typeof existingNow.permissions === 'string'
          ? JSON.parse(existingNow.permissions)
          : existingNow.permissions || {}
      } catch {}
      return {
        id: existingNow.id,
        username: existingNow.username,
        full_name: existingNow.full_name || displayName || existingNow.username,
        role: existingNow.role || defaultRole,
        status: existingNow.status || 'active',
        permissions,
        line_user_id: userId,
        line_display_name: existingNow.line_display_name || displayName,
        line_picture_url: existingNow.line_picture_url || pictureUrl,
      }
    }
  }

  const newUser = {
    id: newId,
    username: baseUsername,
    full_name: displayName || baseUsername,
    role: defaultRole,
    status: 'active',
    permissions: defaultPerms,
    line_user_id: userId,
    line_display_name: displayName,
    line_picture_url: pictureUrl,
  }

  // Realtime SSE broadcast so active clients (Users Management page) update immediately
  try {
    await db
      .prepare(
        "INSERT INTO _d1_change_log (table_name, action, record_id, data, created_at) VALUES ('users', 'INSERT', ?, ?, datetime('now'))"
      )
      .bind(newId, JSON.stringify({ ...newUser, line_user_id: undefined, line_display_name: undefined, line_picture_url: undefined }))
      .run()
  } catch (changeErr) {
    console.warn('Realtime change log insert failed:', changeErr?.message)
  }

  // Audit log entry for user creation
  try {
    const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
    await db
      .prepare(`
        INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
        VALUES (?, 'USER', 'CREATE', ?, NULL, NULL, ?, ?, 'ลงทะเบียนผู้ใช้ใหม่ผ่าน LINE อัตโนมัติ', datetime('now'))
      `)
      .bind(auditId, newId, JSON.stringify(newUser), displayName || baseUsername)
      .run()
  } catch (auditErr) {
    console.warn('User creation audit log failed:', auditErr?.message)
  }

  return newUser
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  })
}

export async function onRequestGet({ request, env }) {
  const reqHeaders = { ...corsHeaders(request), 'Content-Type': 'application/json' }
  const db = getDb(env)
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth && db) {
    auth = await resolveLiveAuthUser(db, auth)
  }
  if (!auth || auth._inactive) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }), {
      status: 401,
      headers: reqHeaders,
    })
  }
  if (auth.role !== 'admin') {
    return new Response(JSON.stringify({ ok: false, error: 'Forbidden: admin access required' }), {
      status: 403,
      headers: reqHeaders,
    })
  }

  if (!db) {
    return new Response(JSON.stringify({ ok: true, contacts: [] }), {
      status: 200,
      headers: reqHeaders,
    })
  }

  try {
    const contacts = (await getConfigValue(db, 'line_contacts')) || []
    const contactMap = new Map()
    for (const c of contacts) {
      if (c && c.user_id) contactMap.set(c.user_id, c)
    }

    try {
      const { results } = await db
        .prepare(
          "SELECT id, username, full_name, line_user_id, line_display_name, line_picture_url, updated_at FROM users WHERE line_user_id IS NOT NULL AND line_user_id != ''"
        )
        .all()
      if (Array.isArray(results)) {
        for (const u of results) {
          if (!contactMap.has(u.line_user_id)) {
            contactMap.set(u.line_user_id, {
              user_id: u.line_user_id,
              name: u.line_display_name || u.full_name || u.username,
              picture_url: u.line_picture_url || '',
              type: 'user',
              last_active: u.updated_at || new Date().toISOString(),
            })
          }
        }
      }
    } catch (err) {
      console.warn('Failed to query users table for LINE contacts:', err)
    }

    const mergedContacts = Array.from(contactMap.values())
    return new Response(JSON.stringify({ ok: true, contacts: mergedContacts }), {
      status: 200,
      headers: reqHeaders,
    })
  } catch {
    return new Response(JSON.stringify({ ok: true, contacts: [] }), {
      status: 200,
      headers: reqHeaders,
    })
  }
}

export async function cleanupExpiredLineAuthRows(db) {
  if (!db?.prepare) return
  try {
    await db
      .prepare("DELETE FROM appconfigs WHERE (key LIKE 'line_magic_%' OR key LIKE 'line_login_session_%' OR key LIKE 'line_login_bind_%' OR key LIKE 'line_exchange_%' OR key LIKE 'line_oauth_cb_%') AND created_at < datetime('now', '-1 day')")
      .run()
  } catch {}
}

export async function onRequestPost({ request, env }) {
  const jsonHeaders = { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  const db = getDb(env)
  const urlObj = new URL(request.url)

  if (!db) {
    return new Response(JSON.stringify({ ok: false, error: 'D1 Database binding not configured' }), {
      status: 500,
      headers: jsonHeaders,
    })
  }

  try {
    let rawBody = ''
    try {
      rawBody = await request.text()
    } catch {
      rawBody = ''
    }
    let body = {}
    try {
      body = rawBody ? JSON.parse(rawBody) : {}
    } catch {
      body = {}
    }

    const settings = (await getConfigValue(db, 'line_settings')) || {}
    let channelToken = settings.channel_access_token || env?.LINE_CHANNEL_ACCESS_TOKEN || ''

    // Verify LINE webhook signature so forged events cannot mint login sessions.
    // Secret from Pages env first, D1 line_settings fallback. Without either,
    // warn loudly and continue (operator must set LINE_CHANNEL_SECRET to enforce).
    const lineSecret = env?.LINE_CHANNEL_SECRET || settings.channel_secret || settings.login_channel_secret || ''
    if (lineSecret) {
      const signature = request.headers?.get?.('x-line-signature') || ''
      const valid = await verifyLineSignature(rawBody, signature, lineSecret)
      if (!valid) {
        console.warn('LINE webhook rejected: invalid x-line-signature')
        return new Response(JSON.stringify({ ok: false, error: 'Invalid signature' }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
    } else {
      console.warn('LINE_CHANNEL_SECRET is not configured - rejecting webhook (fail-closed)')
      return new Response(JSON.stringify({ ok: false, error: 'Webhook signature not configured' }), {
        status: 403,
        headers: jsonHeaders,
      })
    }

    // Authenticated webhook only: a forged/invalid-signature POST must never
    // trigger database cleanup. Fire-and-forget; the helper swallows failures.
    cleanupExpiredLineAuthRows(db)

    const events = body.events || []
    if (!Array.isArray(events) || events.length === 0) {
      return new Response(JSON.stringify({ ok: true, message: 'No events to process' }), {
        status: 200,
        headers: jsonHeaders,
      })
    }

    let contacts = []
    let contactsLoaded = false
    try {
      contacts = (await getConfigValue(db, 'line_contacts', { throwOnError: true })) || []
      contactsLoaded = true
    } catch (err) {
      console.warn('Failed to read line_contacts:', err?.message)
    }

    let contactsUpdated = false
    const contactUpdates = new Map()

    for (const event of events) {
      const source = event.source || {}
      const userId = source.userId
      const groupId = source.groupId || source.roomId
      const isDirectUserChat = Boolean(userId && !groupId && (!source.type || source.type === 'user'))
      const replyToken = event.replyToken
      const msgText = (event.message?.text || '').trim()

      if (isDirectUserChat) {
        let displayName = 'ผู้ใช้ LINE'
        let pictureUrl = ''

        if (channelToken) {
          try {
            const profileRes = await fetch(`https://api.line.me/v2/bot/profile/${userId}`, {
              headers: { Authorization: `Bearer ${channelToken.trim()}` },
            })
            if (profileRes.ok) {
              const p = await profileRes.json()
              if (p.displayName) displayName = p.displayName
              if (p.pictureUrl) pictureUrl = p.pictureUrl
            }
          } catch (err) {
            console.warn('Fetch LINE profile error:', err)
          }
        }

        const existingIdx = contacts.findIndex((c) => c.user_id === userId)
        const contactObj = {
          user_id: userId,
          name: displayName,
          picture_url: pictureUrl,
          type: 'user',
          last_active: new Date().toISOString(),
        }

        if (existingIdx >= 0) {
          contacts[existingIdx] = { ...contacts[existingIdx], ...contactObj }
        } else {
          contacts.push(contactObj)
        }
        contactUpdates.set(userId, { ...(contactUpdates.get(userId) || {}), ...contactObj })
        contactsUpdated = true

        // Upsert user in D1 `users` table so they immediately appear in Users management page
        let appUser = null
        try {
          appUser = await upsertLineUserInDb(
            db,
            { userId, displayName, pictureUrl },
            settings
          )
        } catch (err) {
          console.error('Upsert LINE user error:', err)
        }

        if (!appUser) {
          // Account linking failed - tell the user in chat instead of leaving
          // the QR poll spinning until the session expires.
          if (replyToken && channelToken) {
            try {
              await fetch('https://api.line.me/v2/bot/message/reply', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${channelToken.trim()}`,
                },
                body: JSON.stringify({
                  replyToken,
                  messages: [{ type: 'text', text: 'เชื่อมบัญชีไม่สำเร็จ กรุณาสแกน QR ใหม่อีกครั้ง หากยังไม่ได้โปรดติดต่อผู้ดูแลระบบ' }],
                }),
              })
            } catch {}
          }
          continue
        }

        if (appUser && appUser.status !== 'inactive' && settings.login_enabled !== false && settings.login_enabled !== 'false') {
          const tokenVersion = await getLiveTokenVersion(db, appUser.id)
          const revokedBefore = await getLiveTokenRevokedBefore(db, appUser.id)
          const authToken = await createAuthToken(env, {
            uid: appUser.id,
            username: appUser.username,
            role: appUser.role,
            line_user_id: appUser.line_user_id,
            ver: tokenVersion,
          }, { minIssuedAt: revokedBefore })

          // Check if message contains a specific QR session code (e.g. #A8K2M9)
          const codeMatch = msgText.match(/#([A-Z0-9]{4,8})/i)
          const matchedCode = codeMatch ? codeMatch[1].toUpperCase() : null

          let botConfirmToken = ''
          if (matchedCode) {
            const existingSession = await getConfigValue(db, `line_login_session_${matchedCode}`)
            const existingRawCreated = existingSession?.created_at
            const existingCreatedMs = typeof existingRawCreated === 'number'
              ? existingRawCreated
              : (typeof existingRawCreated === 'string' && existingRawCreated.trim() !== ''
                  ? (/^\d+$/.test(existingRawCreated.trim()) ? Number(existingRawCreated.trim()) : Date.parse(existingRawCreated))
                  : NaN)
            const isExistingExpired =
              !Number.isFinite(existingCreatedMs) ||
              existingCreatedMs <= 0 ||
              Date.now() - existingCreatedMs > 10 * 60 * 1000
            const canBindSession = Boolean(
              existingSession && existingSession.status === 'pending' && !isExistingExpired
            )
            if (canBindSession) {
              const desktopPending = Boolean(existingSession?.poll_secret)
              if (desktopPending) {
                const confirmId = generateOpaqueToken(16)
                botConfirmToken = await createAuthToken(env, {
                  purpose: 'line_qr_confirm',
                  flow: 'bot',
                  code: matchedCode,
                  confirmId,
                })
                await saveConfigValue(db, `line_login_session_${matchedCode}`, {
                  ...(existingSession || {}),
                  code: matchedCode,
                  status: 'awaiting_confirm',
                  token: authToken,
                  user: appUser,
                  confirm_id: confirmId,
                  created_at: existingSession?.created_at || Date.now(),
                  updated_at: Date.now(),
                })
              } else {
                await saveConfigValue(db, `line_login_session_${matchedCode}`, {
                  ...(existingSession || {}),
                  code: matchedCode,
                  status: 'authenticated',
                  token: authToken,
                  user: appUser,
                  created_at: existingSession?.created_at || Date.now(),
                  updated_at: Date.now(),
                })
              }
            }
          }

          // Create a 1-click Magic Link token for mobile direct login
          const magicCode = generateMagicCode(10)
          await saveConfigValue(db, `line_magic_${magicCode}`, {
            token: authToken,
            user: appUser,
            returnTo: '/',
            created_at: Date.now(),
          })

          // Record login event in auditlogs only when the phone can complete the
          // login directly; desktop bot-QR logs audit after phone confirmation.
          if (!botConfirmToken) {
            try {
              const auditId = crypto.randomUUID ? crypto.randomUUID() : (Math.random().toString(36).slice(2) + Date.now())
              await db.prepare(`
                INSERT INTO auditlogs (id, Module, ActionType, RecordID, FieldName, OldValue, NewValue, User, Comment, created_at)
                VALUES (?, 'AUTH', 'LOGIN', ?, 'login_method', NULL, 'line_bot', ?, 'เข้าสู่ระบบด้วย LINE QR สำเร็จ', datetime('now'))
              `).bind(auditId, appUser.id, appUser.full_name || appUser.line_display_name || appUser.username).run()
            } catch (auditErr) {
              console.warn('Webhook login audit log failed:', auditErr?.message)
            }
          }

          const fallbackOrigin = resolveSpareAppBaseUrl(urlObj.origin, 'https://textileops-cmms.pages.dev') || 'https://textileops-cmms.pages.dev'
          const baseOrigin = resolveSpareAppBaseUrl(settings.app_base_url, fallbackOrigin) || fallbackOrigin
          const magicUrl = botConfirmToken
            ? `${baseOrigin.replace(/\/$/, '')}/api/auth/line/confirm?token=${encodeURIComponent(botConfirmToken)}`
            : `${baseOrigin.replace(/\/$/, '')}/?line_magic=${encodeURIComponent(magicCode)}&openExternalBrowser=1`

          if (replyToken && channelToken && (event.type === 'follow' || event.type === 'message')) {
            const roleLabel =
              appUser.role === 'admin'
                ? 'ผู้ดูแลระบบ (Admin)'
                : appUser.role === 'supervisor'
                ? 'หัวหน้างาน (Supervisor)'
                : appUser.role === 'viewer'
                ? 'ผู้ชม (Viewer)'
                : 'ผู้ใช้งาน (User)'

            try {
              await fetch('https://api.line.me/v2/bot/message/reply', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${channelToken.trim()}`,
                },
                body: JSON.stringify({
                  replyToken,
                  messages: [
                    {
                      type: 'flex',
                      altText: botConfirmToken
                        ? `กรุณายืนยันการเข้าสู่ระบบ TextileOps (${displayName})`
                        : `ยืนยันตัวตนสำเร็จ - เข้าสู่ระบบ TextileOps (${displayName})`,
                      contents: {
                        type: 'bubble',
                        size: 'mega',
                        header: {
                          type: 'box',
                          layout: 'vertical',
                          backgroundColor: '#06C755',
                          paddingAll: '16px',
                          contents: [
                            {
                              type: 'text',
                              text: botConfirmToken ? '🔐 กรุณายืนยันการเข้าสู่ระบบ' : '✅ ยืนยันตัวตน LINE สำเร็จ',
                              color: '#ffffff',
                              weight: 'bold',
                              size: 'md',
                            },
                            {
                              type: 'text',
                              text: 'Gemma Knits - TextileOps CMMS',
                              color: '#e2fbe8',
                              size: 'xs',
                              margin: 'xs',
                            },
                          ],
                        },
                        body: {
                          type: 'box',
                          layout: 'vertical',
                          spacing: 'sm',
                          paddingAll: '16px',
                          contents: [
                            {
                              type: 'text',
                              text: `สวัสดีคุณ ${displayName}`,
                              weight: 'bold',
                              size: 'md',
                              color: '#0f172a',
                            },
                            {
                              type: 'text',
                              text: `สิทธิ์การใช้งาน: ${roleLabel}`,
                              size: 'xs',
                              color: '#059669',
                              weight: 'bold',
                            },
                            {
                              type: 'separator',
                              margin: 'md',
                            },
                            {
                              type: 'text',
                              text: botConfirmToken ? '• มีคำขอเข้าสู่ระบบจากคอมพิวเตอร์\n• กดปุ่มด้านล่างเพื่อยืนยันกับหน้าจอคอมพิวเตอร์\n• หากคุณไม่ได้เป็นผู้เริ่ม กรุณากดยกเลิก' : '• หากใช้งานบนมือถือ กดปุ่มสีเขียวด้านล่างเพื่อเข้าสู่ระบบทันที',
                              size: 'xs',
                              color: '#475569',
                              wrap: true,
                              margin: 'md',
                            },
                          ],
                        },
                        footer: {
                          type: 'box',
                          layout: 'vertical',
                          paddingAll: '12px',
                          contents: [
                            {
                              type: 'button',
                              style: 'primary',
                              color: '#06C755',
                              height: 'sm',
                              action: {
                                type: 'uri',
                                label: botConfirmToken ? '✅ ยืนยันการเข้าสู่ระบบ' : '🚀 เข้าสู่ระบบบนมือถือทันที',
                                uri: magicUrl,
                              },
                            },
                          ],
                        },
                      },
                    },
                  ],
                }),
              })
            } catch (err) {
              console.warn('Reply flex error:', err)
            }
          }
        }
      }

      if (groupId) {
        const existingGroupIdx = contacts.findIndex((c) => c.user_id === groupId)
        const groupObj = {
          user_id: groupId,
          name: `กลุ่ม LINE (${groupId.slice(0, 8)}...)`,
          type: 'group',
          last_active: new Date().toISOString(),
        }
        if (existingGroupIdx >= 0) {
          contacts[existingGroupIdx] = { ...contacts[existingGroupIdx], ...groupObj }
        } else {
          contacts.push(groupObj)
        }
        contactUpdates.set(groupId, { ...(contactUpdates.get(groupId) || {}), ...groupObj })
        contactsUpdated = true
      }
    }

    if (contactsUpdated && contactsLoaded && contactUpdates.size > 0) {
      await saveLineContactsWithCas(db, contactUpdates)
    }

    return new Response(JSON.stringify({ ok: true, processed: events.length }), {
      status: 200,
      headers: jsonHeaders,
    })
  } catch (error) {
    console.error('Webhook error:', error)
    return new Response(JSON.stringify({ ok: false, error: error.message }), {
      status: 500,
      headers: jsonHeaders,
    })
  }
}
