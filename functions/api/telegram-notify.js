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
import {
  enforcePublicRepairRateLimit,
  enforcePublicSpareRateLimit,
} from './d1/rateLimit.js'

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

const REPAIR_KINDS = new Set(['supervisor', 'technician', 'completed'])
const SPARE_KINDS = new Set(['spare_requested', 'spare_prepared', 'spare_received'])
const APPROVED_REPAIR_STATUSES = new Set(['APPROVED', 'IN_PROGRESS', 'WAITING_TECH', 'WAIT_PARTS', 'WAITING_PARTS', 'อนุมัติแล้ว'])
const COMPLETED_REPAIR_STATUSES = new Set(['COMPLETED', 'เสร็จสิ้น', 'ซ่อมเสร็จ'])

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function formatTelegramTracksSummary(rawTracks) {
  const tracks = parseJsonSafe(rawTracks, {}) || {}
  const dial = tracks.dial || {}
  const cyl = tracks.cylinder || {}
  const lines = []
  const dialParts = []
  if (dial.single > 0) dialParts.push(`Single: <b>${Number(dial.single)}</b> ตัว`)
  if (dial.t1 > 0) dialParts.push(`T1: <b>${Number(dial.t1)}</b> ตัว`)
  if (dial.t2 > 0) dialParts.push(`T2: <b>${Number(dial.t2)}</b> ตัว`)
  if (dial.singker > 0 || dial.sinker > 0) dialParts.push(`Singker: <b>${Number(dial.singker || dial.sinker)}</b> ตัว`)
  if (dialParts.length > 0) lines.push(`🔘 <b>Dial:</b> ${dialParts.join(', ')}`)
  const cylParts = []
  if (cyl.t1 > 0) cylParts.push(`T1: <b>${Number(cyl.t1)}</b> ตัว`)
  if (cyl.t2 > 0) cylParts.push(`T2: <b>${Number(cyl.t2)}</b> ตัว`)
  if (cyl.t3 > 0) cylParts.push(`T3: <b>${Number(cyl.t3)}</b> ตัว`)
  if (cyl.t4 > 0) cylParts.push(`T4: <b>${Number(cyl.t4)}</b> ตัว`)
  if (cylParts.length > 0) lines.push(`⚙️ <b>Cylinder:</b> ${cylParts.join(', ')}`)
  return lines.length > 0 ? lines.join('\n') : '— ไม่ได้ระบุ Track —'
}

function buildRepairTelegramText(kind, row) {
  const baseLines = [
    `📋 เลขที่: <b>${escapeHtml(row.request_no || row.id)}</b>`,
    row.machine_mc ? `🏭 เครื่องจักร: <b>${escapeHtml(row.machine_mc)}</b>` : null,
    row.cylinder_serial ? `🔩 กระบอก: <b>${escapeHtml(row.cylinder_serial)}</b>` : null,
    row.problem_description ? `⚠️ ปัญหา: ${escapeHtml(row.problem_description)}` : null,
    row.reported_by ? `👤 ผู้แจ้ง: ${escapeHtml(row.reported_by)}` : null,
  ].filter(Boolean)

  if (kind === 'supervisor') {
    return [
      row.status === 'APPROVED' && row.technician_name
        ? `⚡ <b>แจ้งซ่อมทั่วไป (เลือกช่างตรง)</b>`
        : `🔧 <b>แจ้งซ่อมกระบอก (รองานอนุมัติ)</b>`,
      ``,
      ...baseLines,
      row.technician_name ? `👷 ช่างผู้รับผิดชอบ: <b>${escapeHtml(row.technician_name)}</b>` : null,
    ].filter((l) => l !== null).join('\n')
  }

  if (kind === 'technician') {
    return [
      `✅ <b>ได้รับมอบหมายงานซ่อม</b>`,
      ``,
      ...baseLines,
      row.approval_notes ? `📝 หมายเหตุจาก Supervisor: ${escapeHtml(row.approval_notes)}` : null,
    ].filter((l) => l !== null).join('\n')
  }

  return [
    `🎉 <b>ซ่อมเสร็จแล้ว</b>`,
    ``,
    ...baseLines,
    ``,
    row.repair_details ? `🔧 วิธีแก้ไข: ${escapeHtml(row.repair_details)}` : null,
    row.parts_used ? `🔩 อะไหล่ที่ใช้: ${escapeHtml(row.parts_used)}` : null,
    `👷 ช่าง: ${escapeHtml(row.completed_by || row.technician_name || '—')}`,
    row.completed_at ? `⏰ เสร็จ: ${escapeHtml(new Date(row.completed_at).toLocaleString('th-TH'))}` : null,
  ].filter((l) => l !== null).join('\n')
}

function buildSpareTelegramText(kind, row) {
  if (kind === 'spare_requested') {
    return [
      `🪡 <b>[ขอเบิกเข็ม Spare] ประจำเครื่องจักร</b>`,
      ``,
      `📋 เลขที่ใบเบิก: <b>${escapeHtml(row.request_no || row.id)}</b>`,
      `🏭 เครื่องจักร (MC): <b>${escapeHtml(row.machine_mc || '—')}</b>`,
      `🔩 กระบอก (Serial): <b>${escapeHtml(row.cylinder_serial || '—')}</b>`,
      `📐 Gauge: <b>${escapeHtml(row.gauge || '—')}</b>`,
      `👷 ช่างผู้ขอเบิก: <b>${escapeHtml(row.technician_name || 'ช่างประจำกะ')}</b> (${escapeHtml(row.shift || 'กะเช้า')})`,
      ``,
      `📌 <b>รายการ Track ที่ต้องการ:</b>`,
      formatTelegramTracksSummary(row.tracks_requested),
      row.request_comment ? `💬 หมายเหตุ: <i>${escapeHtml(row.request_comment)}</i>` : null,
    ].filter((l) => l !== null).join('\n')
  }

  if (kind === 'spare_prepared') {
    const items = parseJsonSafe(row.issued_items, [])
    const issuedList = (Array.isArray(items) ? items : []).map((item) => {
      const isOff = item?.isOffSystem || item?.sourceType === 'OFF_SYSTEM' || item?.setId === 'OFF_SYSTEM'
      const offTag = isOff ? ' [เข็มนอกระบบ]' : ''
      return `• ${escapeHtml(item?.needleModel || item?.setId || 'เข็ม')}${offTag}: <b>${Number(item?.quantity) || 0}</b> ตัว (${escapeHtml(item?.grade || 'เกรด B')})`
    }).join('\n')
    return [
      `📦 <b>[เข็ม Spare จัดเตรียมเรียบร้อยแล้ว]</b>`,
      ``,
      `📋 เลขที่ใบเบิก: <b>${escapeHtml(row.request_no || row.id)}</b>`,
      `🏭 เครื่องจักร: <b>${escapeHtml(row.machine_mc || '—')}</b>`,
      `👷 ช่างผู้ขอเบิก: <b>${escapeHtml(row.technician_name || '—')}</b>`,
      `👨‍💼 ผู้จ่ายเข็ม/สโตร์: <b>${escapeHtml(row.issuer_name || 'สโตร์เข็ม')}</b>`,
      ``,
      `🎯 <b>รายการเข็มที่จัดเตรียมพร้อมจ่าย:</b>`,
      issuedList || '— จัดเตรียมตามรายการที่ขอ —',
      row.issuer_comment ? `💬 หมายเหตุผู้จ่าย: <i>${escapeHtml(row.issuer_comment)}</i>` : null,
    ].filter((l) => l !== null).join('\n')
  }

  return [
    `🎉 <b>[รับเข็ม Spare เรียบร้อย - ปิดงาน]</b>`,
    ``,
    `📋 เลขที่ใบเบิก: <b>${escapeHtml(row.request_no || row.id)}</b>`,
    `🏭 เครื่องจักร: <b>${escapeHtml(row.machine_mc || '—')}</b>`,
    `👷 ผู้รับเข็ม: <b>${escapeHtml(row.technician_name || '—')}</b>`,
    `✅ สถานะ: <b>ปิดงานเบิกเข็ม Spare สมบูรณ์</b>`,
  ].join('\n')
}

async function resolveRecordForTelegramKind(db, kind, recordId) {
  const id = String(recordId || '').trim()
  if (!id) return null
  if (REPAIR_KINDS.has(kind)) {
    return db
      .prepare('SELECT * FROM repair_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
  }
  if (SPARE_KINDS.has(kind)) {
    return db
      .prepare('SELECT * FROM spare_needle_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
  }
  return null
}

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
  if (auth?._inactive) {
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

  const isEventKind = REPAIR_KINDS.has(kind) || SPARE_KINDS.has(kind)
  if (!auth) {
    // Allow unauthenticated callers ONLY for D1-verified repair/spare event notifications
    // (rate-limited, live row required, status matched, server-rebuilt text only).
    if (!isEventKind) {
      return jr({ ok: false, error: 'Unauthorized: missing, invalid, or inactive token' }, 401)
    }
    const limited = REPAIR_KINDS.has(kind)
      ? await enforcePublicRepairRateLimit({
          context,
          request,
          env,
          db,
          policy: { scope: 'public_repair_notify', limit: 30, windowSeconds: 600 },
        })
      : await enforcePublicSpareRateLimit({ context, request, env, db })
    if (limited) return limited
  } else if (!isAuthorizedForTelegramKind(auth, kind)) {
    // Crash alerts are best-effort for every signed-in role (a viewer screen can
    // fail too); all other notification kinds require the matching menu write permission.
    return jr({ ok: false, error: 'Forbidden: insufficient permission for notification kind' }, 403)
  }

  let text = String(body?.text || '')
  let technicianName = body?.technicianName
  if (kind === 'crash') {
    if (!body?.details || typeof body.details !== 'object' || Array.isArray(body.details)) {
      return jr({ ok: false, error: 'ต้องระบุรายละเอียด crash' }, 400)
    }
    text = buildCrashText(body.details)
  } else if (kind === 'test' && auth.role !== 'admin') {
    text = FIXED_TEST_MESSAGE
  } else if ((!auth || auth.role !== 'admin') && isEventKind) {
    // A21 Option 1: never trust client-supplied HTML/text or technicianName for
    // unauthenticated or non-admin relays. Rebuild the message strictly from the live D1 record.
    const recordId = String(body?.recordId || '').trim()
    if (!recordId) {
      return jr({ ok: false, error: 'ต้องระบุ recordId สำหรับการแจ้งเตือน' }, 400)
    }
    const row = await resolveRecordForTelegramKind(db, kind, recordId)
    if (!row) {
      return jr({ ok: false, error: 'ไม่พบข้อมูลอ้างอิงสำหรับการแจ้งเตือน' }, 404)
    }
    if (!auth) {
      const rawStatus = String(row.status || '').trim()
      const upperStatus = rawStatus.toUpperCase()
      if (kind === 'completed' && !COMPLETED_REPAIR_STATUSES.has(upperStatus) && !COMPLETED_REPAIR_STATUSES.has(rawStatus)) {
        return jr({ ok: false, error: 'ใบแจ้งซ่อมยังไม่เสร็จสิ้น' }, 400)
      }
      if (kind === 'technician' && !APPROVED_REPAIR_STATUSES.has(upperStatus) && !APPROVED_REPAIR_STATUSES.has(rawStatus)) {
        return jr({ ok: false, error: 'ใบแจ้งซ่อมยังไม่อยู่ในสถานะที่อนุมัติได้' }, 400)
      }
      if (kind === 'spare_prepared' && upperStatus !== 'PREPARED') {
        return jr({ ok: false, error: 'ใบเบิกเข็มยังไม่อยู่ในสถานะจัดเตรียมเสร็จสิ้น' }, 400)
      }
      if (kind === 'spare_received' && upperStatus !== 'COMPLETED') {
        return jr({ ok: false, error: 'ใบเบิกเข็มยังไม่อยู่ในสถานะรับเข็มเสร็จสิ้น' }, 400)
      }
    }
    technicianName = row.technician_name || ''
    text = REPAIR_KINDS.has(kind)
      ? buildRepairTelegramText(kind, row)
      : buildSpareTelegramText(kind, row)
  } else if (!text.trim()) {
    return jr({ ok: false, error: 'ต้องระบุ kind และ text' }, 400)
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return jr({ ok: false, error: 'ข้อความแจ้งเตือนยาวเกินกำหนด' }, 400)
  }

  const cfg = await getConfigValue(db, 'telegram_settings') || {}
  const token = String(cfg?.bot_token || '').trim()
  if (!token) return jr({ ok: false, error: 'ยังไม่ได้ตั้งค่า Telegram Bot Token' }, 503)

  const registry = await getConfigValue(db, 'technicians')
  const targets = targetIdsForKind(kind, cfg, registry, technicianName)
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
