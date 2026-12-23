// functions/api/telegram-notify.js
// Server-side Telegram relay. Non-admin clients cannot read the bot token
// (appconfigs redaction), so their notification calls send the rendered text
// here and the server resolves recipients from the stored configuration.

import {
  corsHeaders,
  jsonResponse,
  verifyAuthToken,
  getBearerToken,
  resolveLiveAuthUser,
  hasMenuWritePermission,
} from './_auth.js'

const TELEGRAM_API = 'https://api.telegram.org'
const MAX_TEXT_LENGTH = 4096

// BUG-004 (A21): map each notification kind to the menu write permissions
// that legitimately trigger it (mirroring line-notify.js).
const REQUIRED_MENUS_BY_KIND = {
  supervisor: ['workorders'],
  completed: ['workorders'],
  technician: ['workorders'],
  spare_requested: ['needlestock', 'workorders'],
  spare_prepared: ['needlestock', 'workorders'],
  spare_received: ['needlestock', 'workorders'],
  test: ['settings'],
}

const FIXED_TEST_MESSAGE = '✅ ทดสอบการเชื่อมต่อ Telegram จากระบบ TextileOps CMMS'

function isAuthorizedForTelegramKind(auth, kind) {
  if (kind === 'crash') return true
  if (auth?.role === 'admin') return true
  if (auth?.role === 'viewer') return false
  const requiredMenus = REQUIRED_MENUS_BY_KIND[kind]
  if (!requiredMenus) return false
  return hasMenuWritePermission(auth, requiredMenus)
}

function getDb(env) {
  return env?.DB || env?.textileops_db
}

async function getConfigValue(db, key) {
  if (!db) return null
  try {
    const row = await db.prepare('SELECT value FROM appconfigs WHERE key = ? LIMIT 1').bind(key).first()
    if (!row?.value) return null
    try { return JSON.parse(row.value) } catch { return row.value }
  } catch {
    return null
  }
}

function normalizeChatId(value) {
  return String(value ?? '').trim()
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function clip(value, max) {
  return String(value ?? '').slice(0, max)
}

// Crash details are rendered here so a viewer session can report a failure
// without being able to post arbitrary HTML into admin chats.
function buildCrashText(details = {}) {
  const stack = clip(details?.stack, 2000)
  const userName = clip(details?.userName, 200)
  const lines = [
    `🚨 <b>[TextileOps CMMS] ตรวจพบข้อผิดพลาดของระบบ</b>`,
    ``,
    `🏷️ <b>เวอร์ชัน:</b> <code>${escapeHtml(clip(details?.version, 100) || 'v1.3.150')}</code>`,
    `⏰ <b>เวลา:</b> ${escapeHtml(new Date().toISOString())}`,
    `📍 <b>หน้าจอ/URL:</b> <code>${escapeHtml(clip(details?.path, 500) || '—')}</code>`,
    userName ? `👤 <b>ผู้ใช้:</b> ${escapeHtml(userName)} (${escapeHtml(clip(details?.userRole, 50) || 'user')})` : null,
    ``,
    `⚠️ <b>ข้อผิดพลาด (Error):</b>`,
    `<code>${escapeHtml(clip(details?.message, 1000))}</code>`,
    stack ? `\n📌 <b>ตำแหน่ง Stack:</b>\n<pre>${escapeHtml(stack)}</pre>` : null,
  ]
  return lines.filter(Boolean).join('\n')
}

function supervisorIds(cfg) {
  if (Array.isArray(cfg?.supervisors) && cfg.supervisors.length > 0) {
    return cfg.supervisors.map((entry) => normalizeChatId(entry?.chat_id)).filter(Boolean)
  }
  if (cfg?.supervisor_chat_id) return [normalizeChatId(cfg.supervisor_chat_id)]
  return []
}

function keeperIds(cfg) {
  if (Array.isArray(cfg?.needle_keepers) && cfg.needle_keepers.length > 0) {
    const ids = cfg.needle_keepers.map((entry) => normalizeChatId(entry?.chat_id)).filter(Boolean)
    if (ids.length > 0) return ids
  }
  return supervisorIds(cfg)
}

function adminIds(cfg) {
  if (Array.isArray(cfg?.admins) && cfg.admins.length > 0) {
    const ids = cfg.admins.map((entry) => normalizeChatId(entry?.chat_id)).filter(Boolean)
    if (ids.length > 0) return ids
  }
  return supervisorIds(cfg)
}

function technicianChatId(cfg, registry, technicianName) {
  const norm = (value) => String(value || '').trim().toLowerCase()
  const target = norm(technicianName)
  if (!target) return normalizeChatId(cfg?.technician_chat_id)
  // B14/B17/B18: prefer the live technicians registry over cfg.technicians when it has
  // a non-empty Telegram_ID. Respect explicit Telegram_ID_Cleared tombstones (B18),
  // while still falling back to legacy cfg.technicians for unmigrated blank rows (B17).
  const registered = (Array.isArray(registry) ? registry : [])
    .find((entry) => norm(entry?.Name || entry?.name) === target)
  const registeredId = registered?.Telegram_ID || registered?.telegram_id || registered?.chat_id
  if (registeredId) return normalizeChatId(registeredId)
  if (registered?.Telegram_ID_Cleared === true) return ''
  const configured = (Array.isArray(cfg?.technicians) ? cfg.technicians : [])
    .find((entry) => norm(entry?.name) === target)
  if (configured?.chat_id) return normalizeChatId(configured.chat_id)
  return normalizeChatId(cfg?.technician_chat_id)
}

function targetIdsForKind(kind, cfg, registry, technicianName) {
  const supervisors = supervisorIds(cfg)
  const keepers = keeperIds(cfg)
  switch (kind) {
    case 'supervisor':
    case 'completed':
    case 'test':
      return supervisors
    case 'technician': {
      const id = technicianChatId(cfg, registry, technicianName)
      return id ? [id] : []
    }
    case 'spare_requested':
      return keepers
    case 'spare_prepared':
      return Array.from(new Set([
        technicianChatId(cfg, registry, technicianName),
        ...supervisors,
        ...keepers,
      ].filter(Boolean)))
    case 'spare_received':
      return Array.from(new Set([...supervisors, ...keepers]))
    case 'crash':
      return adminIds(cfg)
    default:
      return []
  }
}

async function sendMessage(token, chatId, text) {
  try {
    const res = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.description || `Telegram HTTP ${res.status}` }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err?.message || 'Telegram network error' }
  }
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestPost(context) {
  const { request, env } = context
  const db = getDb(env)
  const jr = (data, status) => jsonResponse(data, status, request)
  if (!db) return jr({ ok: false, error: 'ไม่พบการเชื่อมต่อฐานข้อมูล D1' }, 500)

  const auth = await resolveLiveAuthUser(db, await verifyAuthToken(env, getBearerToken(request)))
  if (!auth || auth._inactive) {
    return jr({ ok: false, error: 'Unauthorized: missing, invalid, or inactive token' }, 401)
  }

  let body = {}
  try {
    body = await request.json()
  } catch {
    return jr({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const kind = String(body?.kind || '').trim()
  if (!kind) {
    return jr({ ok: false, error: 'ต้องระบุ kind และ text' }, 400)
  }
  let text = String(body?.text || '')
  if (kind === 'crash') {
    if (!body?.details || typeof body.details !== 'object' || Array.isArray(body.details)) {
      return jr({ ok: false, error: 'ต้องระบุรายละเอียด crash' }, 400)
    }
    text = buildCrashText(body.details)
  } else if (kind === 'test' && auth.role !== 'admin') {
    text = FIXED_TEST_MESSAGE
  } else if (!text.trim()) {
    return jr({ ok: false, error: 'ต้องระบุ kind และ text' }, 400)
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return jr({ ok: false, error: 'ข้อความแจ้งเตือนยาวเกินกำหนด' }, 400)
  }
  // Crash alerts are best-effort for every signed-in role (a viewer screen can
  // fail too); all other notification kinds require the matching menu write permission.
  if (!isAuthorizedForTelegramKind(auth, kind)) {
    return jr({ ok: false, error: 'Forbidden: insufficient permission for notification kind' }, 403)
  }

  const cfg = await getConfigValue(db, 'telegram_settings') || {}
  const token = String(cfg?.bot_token || '').trim()
  if (!token) return jr({ ok: false, error: 'ยังไม่ได้ตั้งค่า Telegram Bot Token' }, 503)

  const registry = await getConfigValue(db, 'technicians')
  const targets = targetIdsForKind(kind, cfg, registry, body?.technicianName)
  if (targets.length === 0) {
    return jr({ ok: false, error: 'ไม่พบผู้รับการแจ้งเตือน Telegram' }, 400)
  }

  const results = await Promise.all(targets.map((chatId) => sendMessage(token, chatId, text)))
  const sent = results.filter((result) => result.ok).length
  const failed = results.length - sent
  if (sent === 0) {
    return jr({ ok: false, sent, failed, error: 'ส่งการแจ้งเตือน Telegram ไม่สำเร็จ' }, 502)
  }
  return jr({ ok: true, sent, failed }, 200)
}
