import { db } from '../api/dbClient'
import { getAuthToken } from '../api/d1Client'
import { mergeChannelListChange } from './technicianRosterMerge'
import { saveAppConfigWithCas } from './appConfigVersionedSave'

const STORAGE_KEY = 'telegram_settings'
const DB_KEY      = 'telegram_settings'
const BASELINE_KEY = 'telegram_settings_baseline_v1'

const rememberTelegramBaseline = (cfg) => {
  try { sessionStorage.setItem(BASELINE_KEY, JSON.stringify(cfg)) } catch {}
}

const rememberTelegramBaselineIfAbsent = (cfg) => {
  try {
    if (!sessionStorage.getItem(BASELINE_KEY)) sessionStorage.setItem(BASELINE_KEY, JSON.stringify(cfg))
  } catch {}
}

const readTelegramBaseline = () => {
  try {
    const raw = sessionStorage.getItem(BASELINE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

const DEFAULTS = {
  bot_token:   '',
  admins:      [{ name: 'กฤษดา (Admin)', chat_id: '6981653027' }],
  supervisors: [{ name: 'กฤษดา', chat_id: '6981653027' }],
  needle_keepers: [],
  technicians: [{ name: 'หนึ่ง',  chat_id: '8207474130' }],
  app_base_url: '',
}

export const loadTelegramSettings = () => {
  let result = { ...DEFAULTS }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    if (saved) {
      result = {
        ...DEFAULTS,
        ...saved,
        admins: Array.isArray(saved.admins) ? saved.admins : (saved.supervisors || DEFAULTS.admins),
      }
    }
  } catch {}
  rememberTelegramBaselineIfAbsent(result)
  return result
}

export const saveTelegramSettings = (cfg) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg))
  } catch {}
  rememberTelegramBaseline(cfg)
}

// Telegram notification sends are side-effecting: fail closed on every cloud
// read error (including 401) instead of sending with stale local credentials.
const TELEGRAM_NOTIFY_LOAD_OPTIONS = { throwOnCloudError: true }

export const loadTelegramSettingsDB = async (options = {}) => {
  const throwOnCloudError = Boolean(options?.throwOnCloudError)
  const fallbackOnUnauthorized = Boolean(options?.fallbackOnUnauthorized)
  const shouldThrowCloudError = (err) =>
    throwOnCloudError && !(fallbackOnUnauthorized && Number(err?.status) === 401)
  try {
    const { data, error } = await db
      .from('appconfigs').select('value').eq('key', DB_KEY).maybeSingle()
    if (error) {
      if (shouldThrowCloudError(error)) {
        throw error instanceof Error ? error : new Error(error.message || 'โหลดการตั้งค่า Telegram ไม่สำเร็จ')
      }
    } else if (data?.value) {
      const parsed = JSON.parse(data.value)
      // Non-admin reads are redacted (bot_token removed). Never overwrite a
      // browser's full cached config with that projection.
      if (Object.prototype.hasOwnProperty.call(parsed || {}, 'bot_token')) {
        try { localStorage.setItem(STORAGE_KEY, data.value) } catch {}
      }
      const result = {
        ...DEFAULTS,
        ...parsed,
        admins: Array.isArray(parsed.admins) ? parsed.admins : (parsed.supervisors || DEFAULTS.admins),
      }
      rememberTelegramBaseline(result)
      return result
    }
  } catch (e) {
    if (shouldThrowCloudError(e)) throw e
    console.warn('Telegram settings DB load warning:', e)
  }
  return loadTelegramSettings()
}

export const saveTelegramSettingsDB = async (cfg) => {
  const localCfg = cfg && typeof cfg === 'object' ? cfg : {}
  const baseCfg = readTelegramBaseline() || loadTelegramSettings()
  const saved = await saveAppConfigWithCas({
    db,
    key: DB_KEY,
    conflictMessage: 'มีการแก้ไขการตั้งค่า Telegram พร้อมกัน กรุณาลองใหม่อีกครั้ง',
    buildNext: ({ liveValue, liveRow }) => {
      if (!liveRow) return localCfg
      const liveCfg = liveValue && typeof liveValue === 'object' && !Array.isArray(liveValue) ? liveValue : {}
      const merged = { ...liveCfg }
      for (const [field, value] of Object.entries(localCfg)) {
        const hasBase = Object.prototype.hasOwnProperty.call(baseCfg, field)
        const baseValue = hasBase ? baseCfg[field] : undefined
        const changed = !hasBase || JSON.stringify(value) !== JSON.stringify(baseValue)
        if (
          Array.isArray(value)
          && ['admins', 'supervisors', 'needle_keepers', 'technicians'].includes(field)
        ) {
          const liveList = Array.isArray(liveCfg[field])
            ? liveCfg[field]
            : (Array.isArray(baseValue) ? baseValue : (Array.isArray(merged[field]) ? merged[field] : []))
          merged[field] = mergeChannelListChange(baseValue, value, liveList)
          continue
        }
        if (changed || !Object.prototype.hasOwnProperty.call(merged, field)) merged[field] = value
      }
      return merged
    },
  })
  const payload = JSON.stringify(saved)
  try {
    localStorage.setItem(STORAGE_KEY, payload)
  } catch {}
  rememberTelegramBaseline(saved)
}

// The old deployment host (Vercel + Supabase era). QR codes and notification
// links must never point there — always resolve to the current origin instead.
const LEGACY_APP_HOST_RE = /textileops-cmms\.vercel\.app/i

export const resolveAppBaseUrl = (configured) => {
  const origin = (typeof window !== 'undefined' && window.location.origin) || 'https://textileops-cmms.pages.dev'
  const clean = String(configured || '').trim().replace(/\/$/, '')
  if (!clean || LEGACY_APP_HOST_RE.test(clean)) return origin.replace(/\/$/, '')
  return clean
}

export const getAppBaseUrl = () => {
  const cfg = loadTelegramSettings()
  return resolveAppBaseUrl(cfg.app_base_url)
}

function formatTelegramName(from, chat) {
  const fullName = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim()
  return fullName || from?.username || chat?.title || `Chat ${chat?.id || from?.id || ''}`.trim()
}

export async function fetchTelegramContacts(token) {
  if (!token) return { ok: false, error: 'ไม่มี Bot Token' }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`)
    const json = await res.json()
    if (!json.ok) return { ok: false, error: json.description || 'Telegram getUpdates failed' }

    const contacts = new Map()
    for (const update of json.result || []) {
      const source = update.message || update.edited_message || update.callback_query?.message
      const from = update.message?.from || update.edited_message?.from || update.callback_query?.from
      const chat = source?.chat
      if (!chat?.id) continue

      const chatId = String(chat.id)
      if (!contacts.has(chatId)) {
        contacts.set(chatId, {
          name: formatTelegramName(from, chat),
          chat_id: chatId,
          username: from?.username || '',
          type: chat.type || 'unknown',
        })
      }
    }

    return { ok: true, contacts: Array.from(contacts.values()) }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

// Resolve list — supports new {supervisors:[{name,chat_id}]} and legacy supervisor_chat_id
function getSupervisorIds(cfg) {
  if (cfg.supervisors?.length) return cfg.supervisors.map(s => s.chat_id).filter(Boolean)
  if (cfg.supervisor_chat_id) return [cfg.supervisor_chat_id]
  return []
}

export function getNeedleKeeperIds(cfg) {
  if (cfg?.needle_keepers?.length) {
    const ids = cfg.needle_keepers.map(k => String(k.chat_id || '').trim()).filter(Boolean)
    if (ids.length > 0) return ids
  }
  return getSupervisorIds(cfg)
}

export function getTechnicianChatId(cfg, technicianName) {
  const norm = (s) => String(s || '').trim().toLowerCase()
  const target = norm(technicianName)
  // B18: check live registry cache first and respect Telegram_ID_Cleared tombstones
  try {
    const stored = JSON.parse(localStorage.getItem('txops_tbl_technicians') || '[]')
    if (Array.isArray(stored)) {
      const reg = stored.find(t => norm(t?.Name) === target || norm(t?.name) === target)
      if (reg?.Telegram_ID || reg?.telegram_id || reg?.chat_id) {
        return reg.Telegram_ID || reg.telegram_id || reg.chat_id
      }
      if (reg?.Telegram_ID_Cleared === true) return null
    }
  } catch {}
  const match = cfg.technicians?.find(t => norm(t.name) === target)
  if (match?.chat_id) return match.chat_id
  if (cfg.technician_chat_id) return cfg.technician_chat_id
  return null
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return ''
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

async function sendTelegramRelay(kind, text, technicianName = '', details = null, recordId = '') {
  try {
    const token = getAuthToken()
    const payload = {
      kind,
      text,
      technicianName,
      ...(details ? { details } : {}),
      ...(recordId ? { recordId: String(recordId) } : {}),
    }
    const res = await fetch('/api/telegram-notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
      ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? { signal: AbortSignal.timeout(10000) }
        : {}),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json?.ok !== true) {
      return { ok: false, error: json?.error || 'ส่งการแจ้งเตือน Telegram ผ่าน server ไม่สำเร็จ' }
    }
    return { ok: true, ...json }
  } catch (err) {
    return { ok: false, error: err?.message || 'Telegram relay network error' }
  }
}

async function sendMessage(token, chatId, text) {
  if (!token || !chatId) return { ok: false, error: 'ไม่มี Bot Token หรือ Chat ID' }
  try {
    const fetchOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: false }),
    }
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
      fetchOptions.signal = AbortSignal.timeout(10000)
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, fetchOptions)
    return await res.json()
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

// Re-exported from domain module for 100% backward compatibility.
// NOTE: imported first (not `export ... from`) so the names are also usable
// locally below — a bare `export { x } from` creates no local binding and
// referencing it throws ReferenceError at runtime.
import { normalizeRepairRecord, encodeRepairProblemDescription } from '../modules/repair/repairNormalizer'
export { normalizeRepairRecord, encodeRepairProblemDescription }

const fv = (v) => (v === null || v === undefined || v === '' ? '—' : escapeHtml(String(v)))

function buildRepairDetailLines(request, cylinder) {
  const norm = normalizeRepairRecord(request)
  const rollNo = norm.roll_no || norm.RollNo || norm.roll_number
  return [
    `📋 เลขที่: <b>${fv(norm.request_no)}</b>`,
    `🔩 Serial: <b>${fv(norm.cylinder_serial)}</b>`,
    `🏭 Current Machine: <b>${fv(norm.machine_mc || cylinder?.NewMC)}</b>`,
    `📍 ตำแหน่ง: ${fv(norm.cylinder_location || cylinder?.Location)}`,
    norm.Design ? `🎨 Design: <b>${escapeHtml(norm.Design)}</b>` : null,
    (norm.KI !== undefined && norm.KI !== null && norm.KI !== '') ? `🧾 KI: <b>${escapeHtml(norm.KI)}</b>` : null,
    rollNo ? `📦 เลขม้วน: <b>${escapeHtml(rollNo)}</b>` : null,
    `📐 Standard: ${fv(norm.cylinder_standard || cylinder?.Standard)}`,
    `⚠️ ปัญหา: ${fv(norm.problem_description)}`,
    `👤 ผู้แจ้ง: ${fv(norm.reported_by)}`,
    `⏰ เวลาแจ้ง: ${new Date(norm.created_at || Date.now()).toLocaleString('th-TH')}`,
  ].filter(Boolean)
}

export async function notifySupervisor(request, cylinder, isEasyRepair = false) {
  const cfg     = await loadTelegramSettingsDB(TELEGRAM_NOTIFY_LOAD_OPTIONS)
  const baseUrl = getAppBaseUrl()
  const serial  = encodeURIComponent(request.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || request.machine_mc || 'unknown')
  const reqId   = encodeURIComponent(request.id || request._id || '')
  const approveLink = `${baseUrl}/repair/${serial}?req=${reqId}&step=approve`
  const viewLink    = `${baseUrl}/repair/${serial}?req=${reqId}&step=view`

  const easy = isEasyRepair || request.repair_type === 'EASY' || (request.status === 'APPROVED' && request.technician_name)

  const text = [
    easy
      ? `⚡ <b>แจ้งซ่อมทั่วไป (เลือกช่างตรง)</b>`
      : `🔧 <b>แจ้งซ่อมกระบอก (รองานอนุมัติ)</b>`,
    ``,
    ...buildRepairDetailLines(request, cylinder),
    request.technician_name ? `👷 ช่างผู้รับผิดชอบ: <b>${escapeHtml(request.technician_name)}</b>` : null,
    easy ? `✅ สถานะ: <b>อนุมัติอัตโนมัติ (งานง่าย)</b>` : null,
    ``,
    easy
      ? `🔗 <a href="${viewLink}">คลิกเพื่อดูรายละเอียดใบแจ้งซ่อม</a>`
      : `🔗 <a href="${approveLink}">คลิกเพื่ออนุมัติและมอบหมายช่าง</a>`,
  ].filter(l => l !== null).join('\n')

  if (!cfg.bot_token) return sendTelegramRelay('supervisor', text, '', null, request.id || request._id || request.request_no || '')
  const ids = getSupervisorIds(cfg)
  if (!ids.length) return { ok: false, error: 'ไม่มี Supervisor Chat ID' }
  const results = await Promise.all(ids.map(id => sendMessage(cfg.bot_token, id, text)))
  return results[0]
}

export async function notifyTechnician(request) {
  const cfg      = await loadTelegramSettingsDB(TELEGRAM_NOTIFY_LOAD_OPTIONS)
  const baseUrl  = getAppBaseUrl()
  const serial   = encodeURIComponent(request.cylinder_serial || request.machine_mc || 'unknown')
  const reqId    = encodeURIComponent(request.id || request._id || '')
  const completeLink = `${baseUrl}/repair/${serial}?req=${reqId}&step=complete`

  const text = [
    `✅ <b>ได้รับมอบหมายงานซ่อม</b>`,
    ``,
    ...buildRepairDetailLines(request),
    request.approval_notes ? `📝 หมายเหตุจาก Supervisor: ${escapeHtml(request.approval_notes)}` : null,
    ``,
    `🔗 <a href="${completeLink}">คลิกเพื่อบันทึกผลการซ่อม</a>`,
  ].filter(l => l !== null).join('\n')

  if (!cfg.bot_token) {
    return sendTelegramRelay('technician', text, request.technician_name, null, request.id || request._id || request.request_no || '')
  }
  const chatId = getTechnicianChatId(cfg, request.technician_name)
  return sendMessage(cfg.bot_token, chatId, text)
}

export async function notifyCompleted(request) {
  const cfg = await loadTelegramSettingsDB(TELEGRAM_NOTIFY_LOAD_OPTIONS)
  const text = [
    `🎉 <b>ซ่อมเสร็จแล้ว</b>`,
    ``,
    ...buildRepairDetailLines(request),
    ``,
    `🔧 วิธีแก้ไข: ${escapeHtml(request.repair_details)}`,
    request.parts_used ? `🔩 อะไหล่ที่ใช้: ${escapeHtml(request.parts_used)}` : null,
    `👷 ช่าง: ${escapeHtml(request.completed_by || request.technician_name)}`,
    `⏰ เสร็จ: ${new Date(request.completed_at || Date.now()).toLocaleString('th-TH')}`,
  ].filter(l => l !== null).join('\n')

  if (!cfg.bot_token) return sendTelegramRelay('completed', text, '', null, request.id || request._id || request.request_no || '')
  const ids = getSupervisorIds(cfg)
  if (!ids.length) return { ok: false, error: 'ไม่มี Supervisor Chat ID' }
  const results = await Promise.all(ids.map(id => sendMessage(cfg.bot_token, id, text)))
  return results[0]
}

export async function testTelegram() {
  const cfg = await loadTelegramSettingsDB({ throwOnCloudError: true })
  const text = '✅ TextileOps CMMS — ทดสอบการเชื่อมต่อ Telegram สำเร็จ!'
  if (!cfg.bot_token) return sendTelegramRelay('test', text)
  const ids = getSupervisorIds(cfg)
  if (!ids.length) return { ok: false, error: 'ไม่มี Supervisor Chat ID' }
  const results = await Promise.all(ids.map(id => sendMessage(cfg.bot_token, id, text)))
  return results[0]
}

/* ── Spare Needle Requisition Telegram Notifications ─────────── */
function formatTracksSummary(tracks = {}) {
  const dial = tracks.dial || {}
  const cyl = tracks.cylinder || {}
  const lines = []

  const dialParts = []
  if (dial.single > 0) dialParts.push(`Single: <b>${dial.single}</b> ตัว`)
  if (dial.t1 > 0) dialParts.push(`T1: <b>${dial.t1}</b> ตัว`)
  if (dial.t2 > 0) dialParts.push(`T2: <b>${dial.t2}</b> ตัว`)
  if (dial.singker > 0 || dial.sinker > 0) dialParts.push(`Singker: <b>${dial.singker || dial.sinker}</b> ตัว`)
  if (dialParts.length > 0) lines.push(`🔘 <b>Dial:</b> ${dialParts.join(', ')}`)

  const cylParts = []
  if (cyl.t1 > 0) cylParts.push(`T1: <b>${cyl.t1}</b> ตัว`)
  if (cyl.t2 > 0) cylParts.push(`T2: <b>${cyl.t2}</b> ตัว`)
  if (cyl.t3 > 0) cylParts.push(`T3: <b>${cyl.t3}</b> ตัว`)
  if (cyl.t4 > 0) cylParts.push(`T4: <b>${cyl.t4}</b> ตัว`)
  if (cylParts.length > 0) lines.push(`⚙️ <b>Cylinder:</b> ${cylParts.join(', ')}`)

  return lines.length > 0 ? lines.join('\n') : '— ไม่ได้ระบุ Track —'
}

export async function notifySpareNeedleRequested(snr, cylinder) {
  const cfg = await loadTelegramSettingsDB(TELEGRAM_NOTIFY_LOAD_OPTIONS)
  const baseUrl = getAppBaseUrl()
  const serial = encodeURIComponent(snr.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '')
  const reqId = encodeURIComponent(snr.id || '')
  const prepareLink = `${baseUrl}/repair/${serial}?needle_req=${reqId}&step=prepare`

  const text = [
    `🪡 <b>[ขอเบิกเข็ม Spare] ประจำเครื่องจักร</b>`,
    ``,
    `📋 เลขที่ใบเบิก: <b>${escapeHtml(snr.request_no || snr.id)}</b>`,
    `🏭 เครื่องจักร (MC): <b>${escapeHtml(snr.machine_mc || cylinder?.Machine || '—')}</b>`,
    `🔩 กระบอก (Serial): <b>${escapeHtml(snr.cylinder_serial || cylinder?.Serial_NOW || '—')}</b>`,
    `📐 Gauge: <b>${escapeHtml(snr.gauge || cylinder?.Gauge || '—')}</b>`,
    `👷 ช่างผู้ขอเบิก: <b>${escapeHtml(snr.technician_name || 'ช่างประจำกะ')}</b> (${escapeHtml(snr.shift || 'กะเช้า')})`,
    `⏰ เวลาที่ขอเบิก: ${new Date(snr.created_at || Date.now()).toLocaleString('th-TH')}`,
    ``,
    `📌 <b>รายการ Track ที่ต้องการ:</b>`,
    formatTracksSummary(snr.tracks_requested),
    snr.request_comment ? `💬 หมายเหตุ: <i>${escapeHtml(snr.request_comment)}</i>` : null,
    ``,
    `🔗 <a href="${prepareLink}">👉 คลิกที่นี่เพื่อจัดเตรียมเข็มและตัดสต็อก</a>`,
  ].filter(l => l !== null).join('\n')

  if (!cfg.bot_token) return sendTelegramRelay('spare_requested', text, '', null, snr.id || snr.request_no || '')
  const ids = getNeedleKeeperIds(cfg)
  if (!ids.length) return { ok: false, error: 'ไม่มี Chat ID สำหรับผู้จ่ายเข็ม/หัวหน้างาน' }
  const results = await Promise.all(ids.map(id => sendMessage(cfg.bot_token, id, text)))
  return results[0]
}

export async function notifySpareNeedlePrepared(snr, cylinder) {
  const cfg = await loadTelegramSettingsDB(TELEGRAM_NOTIFY_LOAD_OPTIONS)
  const baseUrl = getAppBaseUrl()
  const serial = encodeURIComponent(snr.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '')
  const reqId = encodeURIComponent(snr.id || '')
  const ackLink = `${baseUrl}/repair/${serial}?needle_req=${reqId}&step=ack`

  const issuedList = (snr.issued_items || []).map(item => {
    const isOff = item.isOffSystem || item.sourceType === 'OFF_SYSTEM' || item.setId === 'OFF_SYSTEM'
    const offTag = isOff ? ' [เข็มนอกระบบ]' : ''
    return `• ${escapeHtml(item.needleModel || item.setId || 'เข็ม')}${offTag}: <b>${item.quantity || 0}</b> ตัว (${escapeHtml(item.grade || 'เกรด B')})`
  }).join('\n')

  const text = [
    `📦 <b>[เข็ม Spare จัดเตรียมเรียบร้อยแล้ว]</b>`,
    ``,
    `📋 เลขที่ใบเบิก: <b>${escapeHtml(snr.request_no || snr.id)}</b>`,
    `🏭 เครื่องจักร: <b>${escapeHtml(snr.machine_mc || cylinder?.Machine || '—')}</b>`,
    `👷 ช่างผู้ขอเบิก: <b>${escapeHtml(snr.technician_name)}</b>`,
    `👨‍💼 ผู้จ่ายเข็ม/สโตร์: <b>${escapeHtml(snr.issuer_name || 'สโตร์เข็ม')}</b>`,
    `⏰ เวลาที่จัดเตรียม: ${new Date(snr.prepared_at || Date.now()).toLocaleString('th-TH')}`,
    ``,
    `🎯 <b>รายการเข็มที่จัดเตรียมพร้อมจ่าย:</b>`,
    issuedList || '— จัดเตรียมตามรายการที่ขอ —',
    snr.issuer_comment ? `💬 หมายเหตุผู้จ่าย: <i>${escapeHtml(snr.issuer_comment)}</i>` : null,
    ``,
    `🔗 <a href="${ackLink}">👉 คลิกที่นี่เพื่อดูรายการและกดรับทราบ</a>`,
  ].filter(l => l !== null).join('\n')

  if (!cfg.bot_token) {
    return sendTelegramRelay('spare_prepared', text, snr.technician_name, null, snr.id || snr.request_no || '')
  }
  const techChatId = getTechnicianChatId(cfg, snr.technician_name)
  const supervisorIds = getSupervisorIds(cfg)
  const keeperIds = getNeedleKeeperIds(cfg)
  const targetIds = Array.from(new Set([techChatId, ...supervisorIds, ...keeperIds].filter(Boolean)))

  if (!targetIds.length) return { ok: false, error: 'ไม่มี Chat ID ปลายทาง' }
  const results = await Promise.all(targetIds.map(id => sendMessage(cfg.bot_token, id, text)))
  return results[0]
}

export async function notifySpareNeedleReceived(snr, cylinder) {
  const cfg = await loadTelegramSettingsDB(TELEGRAM_NOTIFY_LOAD_OPTIONS)
  const text = [
    `🎉 <b>[รับเข็ม Spare เรียบร้อย - ปิดงาน]</b>`,
    ``,
    `📋 เลขที่ใบเบิก: <b>${escapeHtml(snr.request_no || snr.id)}</b>`,
    `🏭 เครื่องจักร: <b>${escapeHtml(snr.machine_mc || cylinder?.Machine || '—')}</b>`,
    `👷 ผู้รับเข็ม: <b>${escapeHtml(snr.technician_name)}</b>`,
    `⏰ เวลารับเข็ม: ${new Date(snr.acknowledged_at || Date.now()).toLocaleString('th-TH')}`,
    `✅ สถานะ: <b>ปิดงานเบิกเข็ม Spare สมบูรณ์</b>`,
  ].join('\n')

  if (!cfg.bot_token) return sendTelegramRelay('spare_received', text, '', null, snr.id || snr.request_no || '')
  const ids = Array.from(new Set([...getSupervisorIds(cfg), ...getNeedleKeeperIds(cfg)]))
  if (!ids.length) return { ok: false, error: 'ไม่มี Chat ID' }
  const results = await Promise.all(ids.map(id => sendMessage(cfg.bot_token, id, text)))
  return results[0]
}

export function getAdminIds(cfg) {
  if (Array.isArray(cfg?.admins) && cfg.admins.length > 0) {
    const ids = cfg.admins.map(a => a?.chat_id).filter(Boolean)
    if (ids.length > 0) return ids
  }
  return getSupervisorIds(cfg)
}

let lastCrashAlertTime = 0
let lastCrashMessage = ''

export async function notifySystemCrash({ error, path, url, version, user }) {
  try {
    const now = Date.now()
    const errMsg = error?.message || String(error || 'ข้อผิดพลาดไม่ทราบสาเหตุ')

    // Throttle duplicate alerts within 60 seconds
    if (now - lastCrashAlertTime < 60000 && lastCrashMessage === errMsg) {
      return { ok: false, throttled: true }
    }
    lastCrashAlertTime = now
    lastCrashMessage = errMsg

    // Crash reporting is best-effort: keep the offline local-config fallback so
    // an alert can still go out when the cloud settings lookup fails.
    const cfg = await loadTelegramSettingsDB()
    const adminIds = Array.from(new Set(getAdminIds(cfg)))
    if (cfg?.bot_token && !adminIds.length) {
      return { ok: false, error: 'ไม่มี Chat ID ของแอดมินหรือหัวหน้างาน' }
    }

    const timeStr = new Date().toLocaleString('th-TH')
    const stackSnippet = error?.stack
      ? String(error.stack).split('\n').slice(0, 3).map(l => l.trim()).join('\n')
      : ''

    const text = [
      `🚨 <b>[TextileOps CMMS] ตรวจพบข้อผิดพลาดของระบบ</b>`,
      ``,
      `🏷️ <b>เวอร์ชัน:</b> <code>${escapeHtml(version || 'v1.3.150')}</code>`,
      `⏰ <b>เวลา:</b> ${timeStr}`,
      `📍 <b>หน้าจอ/URL:</b> <code>${escapeHtml(path || url || '—')}</code>`,
      user?.username ? `👤 <b>ผู้ใช้:</b> ${escapeHtml(user.full_name || user.username)} (${escapeHtml(user.role || 'user')})` : null,
      ``,
      `⚠️ <b>ข้อผิดพลาด (Error):</b>`,
      `<code>${escapeHtml(errMsg)}</code>`,
      stackSnippet ? `\n📌 <b>ตำแหน่ง Stack:</b>\n<pre>${escapeHtml(stackSnippet)}</pre>` : null,
    ].filter(Boolean).join('\n')

    if (!cfg.bot_token) {
      const relay = await sendTelegramRelay('crash', '', '', {
        message: errMsg,
        path: path || url || '',
        version: version || '',
        userName: user?.full_name || user?.username || '',
        userRole: user?.role || '',
        stack: stackSnippet,
      })
      return relay.ok ? { ok: true, results: [] } : relay
    }
    const results = await Promise.all(adminIds.map(id => sendMessage(cfg.bot_token, id, text)))
    return { ok: true, results }
  } catch (err) {
    console.warn('[Telegram System Crash] Failed to dispatch crash alert:', err)
    return { ok: false, error: err?.message }
  }
}

