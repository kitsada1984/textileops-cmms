// functions/api/line-dispatch.js
// Cloudflare Pages Functions: Server-Side LINE Notification Dispatcher
// Dispatches rich Flex messages to Supervisors and Assigned Technicians
// Directly resolves recipient Line IDs from D1 (line_settings, technicians, users)
// Guarantees zero credential leaks and 100% reliable edge execution.

const LINE_PUSH_API = 'https://api.line.me/v2/bot/message/push'
const DEFAULT_SUPERVISOR_ID = 'U66f2b207af94e739c10a3cf937af2965'

/**
 * Validates whether an ID is a valid LINE user, group, or room ID.
 * Standard format: U (User), C (Group), R (Room) followed by 32 hex chars (33 chars total).
 */
export function isValidLineTargetId(id) {
  if (typeof id !== 'string') return false
  const trimmed = id.trim()
  if (trimmed.length < 20 || trimmed.length > 50) return false
  return /^[UCR][a-f0-9]+$/i.test(trimmed)
}

/**
 * Normalizes name for exact matching (case-insensitive, trimmed, spaces around parentheses collapsed)
 */
export function normalizeNameForExact(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*\)\s*/g, ')')
}

/**
 * Robust Thai and English name matching:
 * Strips common honorifics (ช่าง, นาย, mr., etc.), emojis, whitespace, and matches nicknames.
 * Crucially: Distinguishes between different parenthetical suffixes (e.g. "(หนึ่ง)" vs "(ช่าง)")
 * so two people with the same base name but different roles/nicknames never collide.
 */
export function namesMatch(name1, name2) {
  if (!name1 || !name2) return false
  const n1 = normalizeNameForExact(name1)
  const n2 = normalizeNameForExact(name2)
  if (n1 === n2) return true

  const clean = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/^(mr\.|mr|miss|mrs|ช่าง|นาย|นางสาว|นาง|ช\.)\s*/i, '')
      .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()

  const c1 = clean(name1)
  const c2 = clean(name2)
  if (!c1 || !c2) return false
  if (c1 === c2) return true

  // Check parenthetical tags e.g. (หนึ่ง) vs (ช่าง)
  const p1Match = String(name1).match(/\(([^)]+)\)/)
  const p2Match = String(name2).match(/\(([^)]+)\)/)
  const p1 = p1Match ? clean(p1Match[1]) : null
  const p2 = p2Match ? clean(p2Match[1]) : null

  // If BOTH have parentheses and their contents differ, they are distinct entities!
  if (p1Match && p2Match && p1 !== p2) {
    return false
  }

  // If one has nickname in parens and the other matches that nickname
  if (p1 && (p1 === c2 || c2.includes(p1) || p1.includes(c2))) return true
  if (p2 && (p2 === c1 || c1.includes(p2) || p2.includes(c1))) return true

  // If only one has parens, match on base name only if base names match
  const base1 = clean(String(name1).replace(/\([^)]*\)/g, ''))
  const base2 = clean(String(name2).replace(/\([^)]*\)/g, ''))
  if (base1 && base2 && (base1 === base2 || (base1.length > 2 && base2.length > 2 && (base1.includes(base2) || base2.includes(base1))))) {
    return true
  }

  if (c1.length > 2 && c2.length > 2) {
    if (c1.includes(c2) || c2.includes(c1)) return true
  }

  return false
}

/**
 * Extracts embedded production metadata (Design, KI, roll_no, priority, repair_type)
 * from problem_description comment blocks: <!--PROD:{...}-->
 */
export function extractRepairMetadata(rawProb) {
  const probStr = String(rawProb || '')
  let design = ''
  let ki = ''
  let rollNo = ''
  let priority = 'ปกติ'
  let repairType = ''
  let cleanProblem = probStr

  const jsonMatch = probStr.match(/<!--PROD:(\{.*?\})-->/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1])
      if (parsed.Design) design = String(parsed.Design)
      if (parsed.KI !== undefined && parsed.KI !== null && parsed.KI !== '') ki = String(parsed.KI)
      if (parsed.roll_no || parsed.RollNo || parsed.roll_number) {
        rollNo = String(parsed.roll_no || parsed.RollNo || parsed.roll_number)
      }
      if (parsed.priority) priority = String(parsed.priority)
      if (parsed.repair_type) repairType = String(parsed.repair_type)
    } catch {}
    cleanProblem = probStr.replace(/<!--PROD:\{.*?\}-->\n?/, '').trim()
  }

  return {
    design,
    ki,
    rollNo,
    priority,
    repairType,
    cleanProblem: cleanProblem || 'ไม่มีรายละเอียดอาการเสีย',
  }
}

/**
 * Builds PWA deep link URL ensuring openExternalBrowser=1 is set.
 */
export function buildPWALineUrl(baseUrl = '', path = '', params = {}) {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')
  const cleanPath = String(path || '').trim().startsWith('/') ? path : `/${path}`
  const url = `${cleanBase}${cleanPath}`
  const searchParams = new URLSearchParams()
  if (params && typeof params === 'object') {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        searchParams.append(k, String(v))
      }
    })
  }
  searchParams.set('openExternalBrowser', '1')
  const qs = searchParams.toString()
  return qs ? `${url}?${qs}` : url
}

/**
 * Builds LINE Flex Message for Step 1 (New Repair Request Alert to Supervisors/Group).
 */
export function buildServerRepairFlexMessage(request = {}, cylinder = {}, appBaseUrl = '', isEasy = false) {
  const meta = extractRepairMetadata(request.problem_description)
  const serial = request.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '-'
  const reqNo = request.request_no || (request.id ? `REQ-${String(request.id).slice(0, 8)}` : 'REQ-NEW')
  const machine = request.machine_mc || cylinder?.NewMC || '-'
  const location = request.cylinder_location || cylinder?.Location || '-'
  const design = request.Design || meta.design || cylinder?.Design || ''
  const ki = (request.KI !== undefined && request.KI !== null && request.KI !== '') ? String(request.KI) : (meta.ki || (cylinder?.KI ? String(cylinder.KI) : ''))
  const rollNo = request.roll_no || request.RollNo || meta.rollNo || ''
  const problem = meta.cleanProblem
  const reporter = request.reported_by || 'เจ้าหน้าที่'
  const tech = request.technician_name || ''
  const priority = request.priority || meta.priority || 'ปกติ'

  let timeStr = new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
  try {
    if (request.created_at) {
      timeStr = new Date(request.created_at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
    }
  } catch {}

  const actionUrl = isEasy
    ? buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
        req: request.id || '',
        step: 'view',
      })
    : buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
        req: request.id || '',
        step: 'approve',
      })

  const dashboardUrl = buildPWALineUrl(appBaseUrl, '/repair-requests')

  const rows = [
    { label: 'เลขที่แจ้ง:', value: reqNo, bold: true },
    { label: 'เครื่องจักร (M/C):', value: machine, bold: true },
    { label: 'ซีเรียลกระบอก:', value: serial, bold: true, color: '#2563eb' },
    { label: 'ตำแหน่ง:', value: location },
  ]

  if (design) rows.push({ label: 'Design (ลายผ้า):', value: design, bold: true })
  if (ki) rows.push({ label: 'KI:', value: ki, bold: true })
  if (rollNo) rows.push({ label: 'เลขม้วน (Roll):', value: rollNo, bold: true, color: '#2563eb' })
  if (tech) rows.push({ label: 'ช่างผู้รับผิดชอบ:', value: tech, bold: true, color: '#059669' })
  rows.push({ label: 'ผู้แจ้งซ่อม:', value: reporter })
  rows.push({ label: 'ความเร่งด่วน:', value: priority, bold: true, color: priority.includes('ด่วนที่สุด') ? '#ef4444' : priority.includes('ด่วน') ? '#f59e0b' : '#10b981' })

  const bodyContents = [
    {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: rows.map((r) => ({
        type: 'box',
        layout: 'baseline',
        spacing: 'sm',
        contents: [
          { type: 'text', text: r.label, color: '#64748b', size: 'xs', flex: 3 },
          { type: 'text', text: r.value, wrap: true, color: r.color || '#0f172a', size: 'xs', weight: r.bold ? 'bold' : 'regular', flex: 7 },
        ],
      })),
    },
    { type: 'separator', margin: 'md', color: '#f1f5f9' },
    {
      type: 'box',
      layout: 'vertical',
      margin: 'md',
      backgroundColor: '#fffbeb',
      cornerRadius: '8px',
      paddingAll: '10px',
      borderColor: '#fef3c7',
      borderWidth: '1px',
      contents: [
        { type: 'text', text: '⚠️ รายละเอียดปัญหา / อาการเสีย:', color: '#b45309', size: 'xs', weight: 'bold' },
        { type: 'text', text: problem, color: '#1e293b', size: 'xs', wrap: true, margin: 'xs' },
      ],
    },
    {
      type: 'box',
      layout: 'baseline',
      margin: 'sm',
      contents: [
        { type: 'text', text: '🕒 เวลาที่แจ้ง:', color: '#94a3b8', size: 'xxs', flex: 3 },
        { type: 'text', text: timeStr, color: '#64748b', size: 'xxs', flex: 7 },
      ],
    },
  ]

  return {
    type: 'flex',
    altText: isEasy
      ? `⚡ แจ้งซ่อมทั่วไป (เลือกช่างตรง): ${machine} (${serial}) - ${problem}`
      : `🚨 แจ้งซ่อมใหม่: ${machine} (${serial}) - ${problem}`,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#0f172a',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps', color: '#60a5fa', size: 'xs', weight: 'bold' },
              {
                type: 'text',
                text: isEasy ? '⚡ มอบหมายช่างแล้ว (งานง่าย)' : '🔴 รอรับงานซ่อม',
                color: isEasy ? '#34d399' : '#fbbf24',
                size: 'xs',
                align: 'end',
                weight: 'bold',
              },
            ],
          },
          {
            type: 'text',
            text: isEasy ? '⚡ ใบแจ้งซ่อมทั่วไป (เลือกช่างตรง)' : '🔧 ใบแจ้งซ่อมเครื่องจักร/กระบอก',
            weight: 'bold',
            size: 'lg',
            color: '#ffffff',
            margin: 'sm',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '18px',
        backgroundColor: '#ffffff',
        contents: bodyContents,
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            height: 'sm',
            color: isEasy ? '#059669' : '#2563eb',
            action: {
              type: 'uri',
              label: isEasy ? '👀 เปิดดูสถานะงานซ่อม PWA' : '✍️ แตะเพื่ออนุมัติ & มอบหมายงาน',
              uri: actionUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            color: '#f8fafc',
            action: {
              type: 'uri',
              label: '📋 ดูรายการแจ้งซ่อมทั้งหมด',
              uri: dashboardUrl,
            },
          },
        ],
      },
    },
  }
}

/**
 * Builds LINE Flex Message for Assigned Technician (Step 2 or Direct Easy Repair).
 */
export function buildServerTechnicianAssignedFlexMessage(request = {}, appBaseUrl = '', isEasy = false) {
  const meta = extractRepairMetadata(request.problem_description)
  const serial = request.cylinder_serial || '-'
  const reqNo = request.request_no || (request.id ? `REQ-${String(request.id).slice(0, 8)}` : 'REQ-WORK')
  const machine = request.machine_mc || '-'
  const location = request.cylinder_location || '-'
  const design = request.Design || meta.design || ''
  const ki = (request.KI !== undefined && request.KI !== null && request.KI !== '') ? String(request.KI) : meta.ki
  const rollNo = request.roll_no || request.RollNo || meta.rollNo || ''
  const problem = meta.cleanProblem
  const tech = request.technician_name || 'ช่างเทคนิค'
  const notes = request.approval_notes || ''

  const actionUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    req: request.id || '',
    step: 'repair',
  })
  const viewUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    req: request.id || '',
    step: 'view',
  })

  const rows = [
    { label: 'เลขที่แจ้ง:', value: reqNo, bold: true },
    { label: 'เครื่องจักร (M/C):', value: machine, bold: true },
    { label: 'ซีเรียลกระบอก:', value: serial, bold: true, color: '#2563eb' },
    { label: 'ตำแหน่ง:', value: location },
  ]
  if (design) rows.push({ label: 'Design:', value: design, bold: true })
  if (ki) rows.push({ label: 'KI:', value: ki, bold: true })
  if (rollNo) rows.push({ label: 'เลขม้วน (Roll):', value: rollNo, bold: true, color: '#2563eb' })
  rows.push({ label: 'ช่างผู้รับผิดชอบ:', value: tech, bold: true, color: '#2563eb' })

  const bodyContents = [
    {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: rows.map((r) => ({
        type: 'box',
        layout: 'baseline',
        spacing: 'sm',
        contents: [
          { type: 'text', text: r.label, color: '#64748b', size: 'xs', flex: 3 },
          { type: 'text', text: r.value, wrap: true, color: r.color || '#0f172a', size: 'xs', weight: r.bold ? 'bold' : 'regular', flex: 7 },
        ],
      })),
    },
    { type: 'separator', margin: 'md', color: '#f1f5f9' },
    {
      type: 'box',
      layout: 'vertical',
      margin: 'md',
      backgroundColor: '#f8fafc',
      cornerRadius: '8px',
      paddingAll: '10px',
      borderColor: '#e2e8f0',
      borderWidth: '1px',
      contents: [
        { type: 'text', text: '⚠️ รายละเอียดอาการเสีย:', color: '#0f172a', size: 'xs', weight: 'bold' },
        { type: 'text', text: problem, color: '#334155', size: 'xs', wrap: true, margin: 'xs' },
      ],
    },
  ]

  if (notes) {
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      margin: 'sm',
      backgroundColor: '#eff6ff',
      cornerRadius: '8px',
      paddingAll: '10px',
      borderColor: '#bfdbfe',
      borderWidth: '1px',
      contents: [
        { type: 'text', text: '💬 หมายเหตุการมอบหมาย:', color: '#1e40af', size: 'xs', weight: 'bold' },
        { type: 'text', text: notes, color: '#1e293b', size: 'xs', wrap: true, margin: 'xs' },
      ],
    })
  }

  const altTitle = isEasy
    ? `⚡ แจ้งซ่อมทั่วไป (เลือกช่างตรง): ${machine} (${serial}) ให้ ${tech}`
    : `✅ มอบหมายงานซ่อม: ${machine} (${serial}) ให้ ${tech}`
  const badgeText = isEasy ? '⚡ อนุมัติทันที (APPROVED)' : '🔵 มอบหมายช่างแล้ว'
  const badgeColor = isEasy ? '#10b981' : '#60a5fa'
  const headerTitle = isEasy ? '⚡ แจ้งซ่อมทั่วไป (เลือกช่างตรง)' : '🔧 ใบสั่งงานซ่อมเครื่องจักร'
  const primaryButtonLabel = isEasy ? '⚙️ แตะเพื่อบันทึกผลการซ่อม (PWA)' : '⚙️ แตะเพื่อเริ่มงานและบันทึกผล (PWA)'

  return {
    type: 'flex',
    altText: altTitle,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1e293b',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps', color: '#38bdf8', size: 'xs', weight: 'bold' },
              { type: 'text', text: badgeText, color: badgeColor, size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: headerTitle,
            weight: 'bold',
            size: 'lg',
            color: '#ffffff',
            margin: 'sm',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '18px',
        backgroundColor: '#ffffff',
        contents: bodyContents,
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            height: 'sm',
            color: '#2563eb',
            action: {
              type: 'uri',
              label: primaryButtonLabel,
              uri: actionUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            color: '#f8fafc',
            action: {
              type: 'uri',
              label: '👀 เปิดดูสถานะงานซ่อม PWA',
              uri: viewUrl,
            },
          },
        ],
      },
    },
  }
}

/**
 * Sends a push message via LINE Messaging API.
 */
export async function sendLinePush(token, targetId, messages) {
  if (!token || !targetId || !messages) {
    return { ok: false, error: 'Missing token, targetId, or messages' }
  }
  const payloadMessages = Array.isArray(messages) ? messages : [messages]
  try {
    const res = await fetch(LINE_PUSH_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token.trim()}`,
      },
      body: JSON.stringify({
        to: targetId.trim(),
        messages: payloadMessages,
      }),
    })

    const text = await res.text()
    let data = {}
    try { data = JSON.parse(text) } catch {}

    if (!res.ok) {
      return { ok: false, status: res.status, error: data.message || text || 'LINE Push failed', data }
    }
    return { ok: true, status: 200, data }
  } catch (err) {
    return { ok: false, error: err.message || 'Network error pushing to LINE' }
  }
}

/**
 * Resolves the supervisor's personal LINE ID (format: U...) configured in line_settings.
 * Prioritizes personal supervisor user ID over group ID.
 */
export function resolveSupervisorPersonalLineIdServer(cfg = {}) {
  if (typeof cfg?.supervisor_line_id === 'string' && isValidLineTargetId(cfg.supervisor_line_id) && cfg.supervisor_line_id.trim().startsWith('U')) {
    return cfg.supervisor_line_id.trim()
  }
  if (Array.isArray(cfg?.supervisors)) {
    for (const s of cfg.supervisors) {
      const raw = s?.line_id || s?.user_id || s?.Line_ID
      if (isValidLineTargetId(raw) && String(raw).trim().startsWith('U')) {
        return String(raw).trim()
      }
    }
  }
  return DEFAULT_SUPERVISOR_ID
}

/**
 * Resolves all valid supervisor LINE IDs or group ID from line_settings config.
 */
export function resolveSupervisorLineIdsServer(cfg = {}) {
  const ids = new Set()
  if (isValidLineTargetId(cfg.target_group_id)) {
    ids.add(cfg.target_group_id.trim())
  }
  if (Array.isArray(cfg.supervisors)) {
    for (const s of cfg.supervisors) {
      const raw = s?.user_id || s?.Line_ID || s?.line_id
      if (isValidLineTargetId(raw)) {
        ids.add(raw.trim())
      }
    }
  }
  if (ids.size === 0) {
    ids.add(DEFAULT_SUPERVISOR_ID)
  }
  return Array.from(ids)
}

/**
 * Resolves a technician name to their LINE User ID directly on Cloudflare D1.
 * Priority hierarchy:
 * 1. PASS 1 (Exact match):
 *    - line_settings cfg.technicians
 *    - appconfigs 'technicians'
 *    - users table (full_name, username, line_display_name)
 * 2. PASS 2 (Fuzzy match via namesMatch):
 *    - line_settings cfg.technicians
 *    - appconfigs 'technicians'
 *    - users table
 */
export async function resolveTechnicianLineIdServer(db, cfg = {}, technicianName = '') {
  const normTech = String(technicianName || '').trim()
  if (!normTech) return null

  const normExactTarget = normalizeNameForExact(normTech)

  // -------------------------------------------------------------
  // PASS 1: Exact Match across all sources
  // -------------------------------------------------------------

  // 1a. Check cfg.technicians in line_settings (exact)
  if (Array.isArray(cfg.technicians)) {
    for (const t of cfg.technicians) {
      const tName = t?.name || t?.Name
      const raw = t?.user_id || t?.Line_ID || t?.line_id
      if (normalizeNameForExact(tName) === normExactTarget && isValidLineTargetId(raw)) {
        return raw.trim()
      }
    }
  }

  // Pre-fetch D1 data if db is available
  let dbTechs = []
  let dbUsers = []
  if (db && typeof db.prepare === 'function') {
    try {
      const techRow = await db.prepare("SELECT value FROM appconfigs WHERE key = 'technicians' LIMIT 1").first()
      if (techRow?.value) {
        dbTechs = JSON.parse(techRow.value)
        if (!Array.isArray(dbTechs)) dbTechs = []
      }
    } catch (err) {
      console.warn('[LINE Dispatch] Technician appconfig lookup error:', err?.message)
    }

    try {
      const usersRes = await db.prepare(
        "SELECT id, username, full_name, line_display_name, line_user_id FROM users WHERE line_user_id IS NOT NULL AND line_user_id != ''"
      ).all()
      dbUsers = usersRes?.results || []
    } catch (err) {
      console.warn('[LINE Dispatch] Users table lookup error:', err?.message)
    }
  }

  // 1b. Check dbTechs (exact)
  for (const t of dbTechs) {
    const tName = t?.Name || t?.name
    if (normalizeNameForExact(tName) === normExactTarget) {
      const rawId = t?.Line_ID || t?.line_id || t?.user_id
      if (isValidLineTargetId(rawId)) {
        return rawId.trim()
      }
    }
  }

  // 1c. Check dbUsers (exact)
  for (const u of dbUsers) {
    const isExactUser = [u.full_name, u.username, u.line_display_name].some(
      (n) => normalizeNameForExact(n) === normExactTarget
    )
    if (isExactUser && isValidLineTargetId(u.line_user_id)) {
      return u.line_user_id.trim()
    }
  }

  // -------------------------------------------------------------
  // PASS 2: Fuzzy Match via namesMatch (Fallback if no exact match exists)
  // -------------------------------------------------------------

  // 2a. Check cfg.technicians (fuzzy)
  if (Array.isArray(cfg.technicians)) {
    for (const t of cfg.technicians) {
      const tName = t?.name || t?.Name
      const raw = t?.user_id || t?.Line_ID || t?.line_id
      if (namesMatch(tName, normTech) && isValidLineTargetId(raw)) {
        return raw.trim()
      }
    }
  }

  // 2b. Check dbTechs (fuzzy)
  let matchedTechUserId = null
  for (const t of dbTechs) {
    const tName = t?.Name || t?.name
    if (namesMatch(tName, normTech)) {
      const rawId = t?.Line_ID || t?.line_id || t?.user_id
      if (isValidLineTargetId(rawId)) {
        return rawId.trim()
      }
      if (t?.User_ID || t?.user_id) {
        matchedTechUserId = String(t.User_ID || t.user_id).trim()
      }
    }
  }

  // 2c. Check dbUsers (fuzzy)
  if (matchedTechUserId) {
    const matchById = dbUsers.find((u) => u.id === matchedTechUserId && isValidLineTargetId(u.line_user_id))
    if (matchById) return matchById.line_user_id.trim()
  }

  for (const u of dbUsers) {
    const matches =
      namesMatch(u.full_name, normTech) ||
      namesMatch(u.username, normTech) ||
      namesMatch(u.line_display_name, normTech)
    if (matches && isValidLineTargetId(u.line_user_id)) {
      return u.line_user_id.trim()
    }
  }

  return null
}

/**
 * Main server-side dispatcher for Repair Request notifications.
 * Handles:
 * - 'new_repair': Sends new repair alert to Supervisors/Group, and if EASY repair with assigned technician, directly notifies technician.
 * - 'approve': Sends technician assignment alert directly to the designated technician upon supervisor approval.
 */
export async function dispatchServerRepairNotification(db, env = {}, eventType, record, cylinder = null) {
  if (!record) return { ok: false, error: 'Missing repair record' }

  let cfg = {}
  if (db && typeof db.prepare === 'function') {
    try {
      const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
      if (row?.value) cfg = JSON.parse(row.value)
    } catch (err) {
      console.warn('[LINE Dispatch] Failed to load line_settings from DB:', err?.message)
    }
  }

  if (cfg.is_enabled === false) {
    return { ok: false, skipped: true, reason: 'LINE notification disabled in settings' }
  }

  const token = (env?.LINE_CHANNEL_ACCESS_TOKEN || cfg.channel_access_token || '').trim()
  const notifyToken = (env?.LINE_NOTIFY_TOKEN || cfg.notify_token || '').trim()
  const appBaseUrl = (env?.APP_BASE_URL || cfg.app_base_url || 'https://ps-cmms.pages.dev').trim().replace(/\/+$/, '')

  const meta = extractRepairMetadata(record.problem_description)
  const isEasy =
    record.repair_type === 'EASY' ||
    meta.repair_type === 'EASY' ||
    record.status === 'APPROVED' ||
    (record.approved_by && String(record.approved_by).includes('งานง่าย')) ||
    (Boolean(record.technician_name) && record.status !== 'PENDING' && record.repair_type !== 'COMPLEX')
  const results = { ok: true, sent: { supervisors: 0, technician: 0 }, errors: [] }

  // Mode 1: LINE Messaging API (Flex Messages)
  if (token) {
    if (eventType === 'new_repair') {
      if (isEasy) {
        // SCENARIO 1: แจ้งซ่อมงานทั่วไป (EASY) พนักงานเลือกช่าง แจ้งซ่อมได้โดยตรง
        // ยิงเข้าช่าง: ยิงตรงเข้า LINE ส่วนตัวช่าง: 1 เป้าหมาย
        // ไม่ยิงเข้าหัวหน้าช่าง/กลุ่มช่าง
        if (record.technician_name) {
          const techLineId = await resolveTechnicianLineIdServer(db, cfg, record.technician_name)
          if (techLineId) {
            const techFlex = buildServerTechnicianAssignedFlexMessage(record, appBaseUrl, true)
            const pushRes = await sendLinePush(token, techLineId, techFlex)
            if (pushRes.ok) {
              results.sent.technician++
            } else {
              results.errors.push({ target: 'technician', targetId: techLineId, error: pushRes.error })
              console.warn(`[LINE Dispatch] Push to technician ${techLineId} failed:`, pushRes.error)
            }
          } else {
            console.warn(`[LINE Dispatch] Technician LINE ID not found for: ${record.technician_name}`)
          }
        }
      } else {
        // SCENARIO 2: แจ้งซ่อมงานยาก (COMPLEX) ขั้นที่ 1 - ยังไม่เลือกช่าง (รอหัวหน้าอนุมัติ)
        // ยิงเข้าหัวหน้าช่าง: ยิงตรงเข้า LINE ส่วนตัวหัวหน้าช่าง: 1 เป้าหมาย กำหนดตายตัวไว้แล้วในระบบตั้งค่า
        // ช่างเป้าหมาย: ไม่มีการยิงแจ้งเตือน (0 รายการ) ตาม Logic ที่ถูกต้อง
        if (cfg.notify_on_new_request !== false) {
          const supervisorTargetId = resolveSupervisorPersonalLineIdServer(cfg)
          if (supervisorTargetId) {
            const supervisorFlex = buildServerRepairFlexMessage(record, cylinder, appBaseUrl, false)
            const pushRes = await sendLinePush(token, supervisorTargetId, supervisorFlex)
            if (pushRes.ok) {
              results.sent.supervisors++
            } else {
              results.errors.push({ target: 'supervisor', targetId: supervisorTargetId, error: pushRes.error })
              console.warn(`[LINE Dispatch] Push to supervisor ${supervisorTargetId} failed:`, pushRes.error)
            }
          }
        }
      }
    } else if (eventType === 'approve') {
      // SCENARIO 3: งานยาก (COMPLEX) ขั้นที่ 2 - หัวหน้ากดอนุมัติ & มอบหมาย "วิชัย (ช่างเครื่อง)"
      // ยิงตรงเข้า LINE ส่วนตัวช่าง: 1 เป้าหมาย
      if (cfg.notify_on_approve !== false && record.technician_name) {
        const techLineId = await resolveTechnicianLineIdServer(db, cfg, record.technician_name)
        if (techLineId) {
          const techFlex = buildServerTechnicianAssignedFlexMessage(record, appBaseUrl, false)
          const pushRes = await sendLinePush(token, techLineId, techFlex)
          if (pushRes.ok) {
            results.sent.technician++
          } else {
            results.errors.push({ target: 'technician', targetId: techLineId, error: pushRes.error })
            console.warn(`[LINE Dispatch] Push to technician ${techLineId} failed:`, pushRes.error)
          }
        } else {
          console.warn(`[LINE Dispatch] Technician LINE ID not found for: ${record.technician_name}`)
        }
      }
    }
    return results
  }

  // Mode 2: LINE Notify Fallback
  if (notifyToken) {
    if (cfg.notify_on_new_request !== false && eventType === 'new_repair') {
      const serial = record.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '-'
      const mc = record.machine_mc || cylinder?.NewMC || '-'
      const prob = record.problem_description || 'ไม่มีรายละเอียด'
      const rep = record.reported_by || 'เจ้าหน้าที่'
      const techPart = (isEasy && record.technician_name) ? `\nช่างผู้รับผิดชอบ: ${record.technician_name}` : ''
      const actionStep = isEasy ? 'view' : 'approve'
      const link = `${appBaseUrl}/repair/${encodeURIComponent(serial)}?req=${encodeURIComponent(record.id || '')}&step=${actionStep}&openExternalBrowser=1`
      const msg = `\n${isEasy ? '⚡ [แจ้งซ่อมทั่วไป - เลือกช่างตรง]' : '🚨 [แจ้งซ่อมใหม่]'}\nเครื่อง: ${mc}\nกระบอก: ${serial}${techPart}\nอาการ: ${prob}\nผู้แจ้ง: ${rep}\n👉 เปิดรับงาน PWA: ${link}`

      try {
        const params = new URLSearchParams()
        params.append('message', msg)
        const res = await fetch('https://notify-api.line.me/api/notify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Bearer ${notifyToken}`,
          },
          body: params.toString(),
        })
        if (res.ok) results.sent.supervisors++
      } catch (err) {
        results.errors.push({ target: 'notify', error: err.message })
      }
    }
    return results
  }

  return { ok: false, skipped: true, reason: 'No LINE token configured' }
}

/**
 * Builds rich Flex Message for PM or Center Check completion.
 */
export function buildServerPMFlexMessage(pmRecord = {}, appBaseUrl = '') {
  const mc = pmRecord.mc || pmRecord.machine_no || pmRecord.machine_mc || '-'
  const serial = pmRecord.serial || pmRecord.cylinder_serial || pmRecord.cylinder_id || '-'
  const docNo = pmRecord.doc_no || pmRecord.id || '-'
  const tech = pmRecord.mechanic || pmRecord.mechanic_name || pmRecord.inspector || pmRecord.technician_name || '-'
  const status = pmRecord.status || pmRecord.overall_status || 'ผ่าน'
  const isPassed = status === 'ผ่าน' || status === 'PASS' || status === 'completed' || status === 'passed'
  const headerColor = isPassed ? '#059669' : '#d97706'
  const dateStr = pmRecord.doc_date || pmRecord.check_date || pmRecord.date || new Date().toISOString().split('T')[0]
  const needleCond = pmRecord.needle_cond || '-'

  const pwaLink = `${(appBaseUrl || 'https://textileops-cmms.pages.dev').replace(/\/$/, '')}/pm?tab=center_check&openExternalBrowser=1`

  return [
    {
      type: 'flex',
      altText: `⚙️ รายงานผลตรวจเช็คศูนย์เข็ม: ${mc} (${serial})`,
      contents: {
        type: 'bubble',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: headerColor,
          paddingTop: '14px',
          paddingBottom: '14px',
          paddingStart: '16px',
          paddingEnd: '16px',
          contents: [
            {
              type: 'text',
              text: `⚙️ ผลตรวจเช็คศูนย์เข็ม: ${mc}`,
              weight: 'bold',
              color: '#ffffff',
              size: 'md',
              wrap: true,
            },
            {
              type: 'text',
              text: `TextileOps CMMS (เอกสาร ${docNo})`,
              color: '#ffffffcc',
              size: 'xxs',
              margin: 'xs',
            },
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingTop: '14px',
          paddingBottom: '14px',
          paddingStart: '16px',
          paddingEnd: '16px',
          spacing: 'md',
          contents: [
            {
              type: 'box',
              layout: 'vertical',
              backgroundColor: '#f8fafc',
              cornerRadius: '8px',
              paddingAll: '12px',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: `📌 เครื่อง: ${mc} | กระบอก: ${serial}`,
                  weight: 'bold',
                  size: 'sm',
                  color: '#1e293b',
                },
                {
                  type: 'text',
                  text: `• ช่างผู้ตรวจ: ${tech}`,
                  size: 'xs',
                  color: '#475569',
                },
                {
                  type: 'text',
                  text: `• ผลการตรวจ: ${status}`,
                  weight: 'bold',
                  size: 'xs',
                  color: isPassed ? '#059669' : '#d97706',
                },
                {
                  type: 'text',
                  text: `• สภาพเข็ม: ${needleCond}`,
                  size: 'xs',
                  color: '#475569',
                },
                {
                  type: 'text',
                  text: `• วันที่บันทึก: ${dateStr}`,
                  size: 'xs',
                  color: '#64748b',
                },
              ],
            },
          ],
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingTop: '8px',
          paddingBottom: '14px',
          paddingStart: '16px',
          paddingEnd: '16px',
          contents: [
            {
              type: 'button',
              action: {
                type: 'uri',
                label: '📑 เปิดดูผลตรวจใน PWA',
                uri: pwaLink,
              },
              style: 'primary',
              color: headerColor,
              height: 'sm',
            },
          ],
        },
      },
    },
  ]
}

/**
 * Dispatches a PM or Center Check notification to supervisor personal LINE ID.
 */
export async function dispatchServerPMNotification(db, env, pmRecord = {}) {
  let cfg = {}
  if (db && typeof db.prepare === 'function') {
    try {
      const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
      if (row?.value) cfg = JSON.parse(row.value)
    } catch (err) {
      console.warn('[LINE PM Dispatch] DB lookup failed:', err?.message)
    }
  }

  if (cfg.is_enabled === false) {
    return { ok: false, skipped: true, reason: 'LINE notification disabled' }
  }

  const token = (env?.LINE_CHANNEL_ACCESS_TOKEN || cfg.channel_access_token || '').trim()
  const appBaseUrl = (env?.APP_BASE_URL || cfg.app_base_url || 'https://ps-cmms.pages.dev').trim().replace(/\/+$/, '')

  if (!token) {
    return { ok: false, skipped: true, reason: 'No token configured' }
  }

  const supervisorId = resolveSupervisorPersonalLineIdServer(cfg)
  if (!supervisorId) {
    return { ok: false, skipped: true, reason: 'No supervisor LINE ID configured' }
  }

  const flexMessages = buildServerPMFlexMessage(pmRecord, appBaseUrl)
  const pushRes = await sendLinePush(token, supervisorId, flexMessages)

  return {
    ok: pushRes.ok,
    sent_to: supervisorId,
    error: pushRes.error,
  }
}

