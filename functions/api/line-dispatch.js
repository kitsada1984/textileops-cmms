// functions/api/line-dispatch.js
// Cloudflare Pages Functions: Server-Side LINE Notification Dispatcher
// Dispatches rich Flex messages to Supervisors and Assigned Technicians
// Directly resolves recipient Line IDs from D1 (line_settings, technicians, users)
// Guarantees zero credential leaks and 100% reliable edge execution.

const LINE_PUSH_API = 'https://api.line.me/v2/bot/message/push'
const DEFAULT_SUPERVISOR_ID = 'U66f2b207af94e739c10a3cf937af2965'
const LINE_ALT_TEXT_MAX = 400

export function clipLineAltText(text, max = LINE_ALT_TEXT_MAX) {
  const s = String(text ?? '')
  if (s.length <= max) return s
  // Avoid splitting a trailing UTF-16 surrogate pair when clipping emoji-heavy text.
  const sliced = s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')
  return `${sliced}…`
}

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
    cleanProblem = probStr
      .replace(/<!--PROD:\{.*?\}-->\n?/, '')
      .replace(/\[ข้อมูลผลิต\s*\|[^\]]*\]\s*\n?/g, '')
      .trim()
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
    altText: clipLineAltText(
      isEasy
        ? `⚡ แจ้งซ่อมทั่วไป (เลือกช่างตรง): ${machine} (${serial}) - ${problem}`
        : `🚨 แจ้งซ่อมใหม่: ${machine} (${serial}) - ${problem}`
    ),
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
    altText: clipLineAltText(altTitle),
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
 * Builds LINE Flex Message for Step 3 (Repair Completed Alert to Supervisors/Group).
 */
export function buildServerRepairCompletedFlexMessage(request = {}, appBaseUrl = '') {
  const meta = extractRepairMetadata(request.problem_description)
  const serial = request.cylinder_serial || '-'
  const machine = request.machine_mc || '-'
  const details = request.repair_details || 'ซ่อมบำรุงเรียบร้อย'
  const parts = request.parts_used || '-'
  const tech = request.completed_by || request.technician_name || 'ช่างเทคนิค'
  const viewUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial || machine || 'unknown')}`, {
    req: request.id || '',
    step: 'view',
  })

  const rows = [
    { label: 'เครื่องจักร (M/C):', value: machine, bold: true },
    { label: 'ซีเรียลกระบอก:', value: serial, bold: true, color: '#2563eb' },
    { label: 'ช่างผู้ซ่อม:', value: tech, bold: true, color: '#059669' },
    { label: 'วิธีแก้ไข:', value: details, wrap: true },
  ]
  if (parts && parts !== '-') rows.push({ label: 'อะไหล่ที่ใช้:', value: parts, wrap: true })
  if (meta.design) rows.push({ label: 'Design:', value: meta.design })
  if (meta.ki) rows.push({ label: 'KI:', value: meta.ki })

  return {
    type: 'flex',
    altText: clipLineAltText(`🎉 ซ่อมเสร็จเรียบร้อย: ${machine} (${serial})`),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#065f46',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps', color: '#a7f3d0', size: 'xs', weight: 'bold' },
              { type: 'text', text: '✅ ซ่อมเสร็จเรียบร้อย', color: '#ecfdf5', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          { type: 'text', text: '🎉 บันทึกปิดงานซ่อมเรียบร้อย', weight: 'bold', size: 'lg', color: '#ffffff', margin: 'sm' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '18px',
        backgroundColor: '#ffffff',
        contents: [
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
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            height: 'sm',
            color: '#059669',
            action: { type: 'uri', label: '👀 ดูประวัติงานซ่อม PWA', uri: viewUrl },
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

  // B14/B17/B18: check live dbTechs registry BEFORE cfg.technicians so non-admin Line_ID
  // updates take effect immediately. Respect explicit Line_ID_Cleared tombstones (B18),
  // while still falling back to legacy cfg.technicians for unmigrated blank rows (B17).
  // 1a. Check dbTechs (exact)
  let lineIdExplicitlyCleared = false
  for (const t of dbTechs) {
    const tName = t?.Name || t?.name
    if (normalizeNameForExact(tName) === normExactTarget) {
      const rawId = t?.Line_ID || t?.line_id || t?.user_id
      if (isValidLineTargetId(rawId)) {
        return rawId.trim()
      }
      if (t?.Line_ID_Cleared === true) {
        lineIdExplicitlyCleared = true
        continue
      }
      const userIdRef = String(t?.User_ID || t?.user_id || '').trim()
      if (userIdRef) {
        const matchById = dbUsers.find((u) => u.id === userIdRef && isValidLineTargetId(u.line_user_id))
        if (matchById) return matchById.line_user_id.trim()
      }
    }
  }

  // 1b. Check cfg.technicians in line_settings (exact legacy fallback unless explicitly cleared)
  if (!lineIdExplicitlyCleared && Array.isArray(cfg.technicians)) {
    for (const t of cfg.technicians) {
      const tName = t?.name || t?.Name
      const raw = t?.user_id || t?.Line_ID || t?.line_id
      if (normalizeNameForExact(tName) === normExactTarget && isValidLineTargetId(raw)) {
        return raw.trim()
      }
    }
  }

  // 1c. Check dbUsers (exact) unless explicitly cleared via Line_ID_Cleared tombstone
  if (!lineIdExplicitlyCleared) {
    for (const u of dbUsers) {
      const isExactUser = [u.full_name, u.username, u.line_display_name].some(
        (n) => normalizeNameForExact(n) === normExactTarget
      )
      if (isExactUser && isValidLineTargetId(u.line_user_id)) {
        return u.line_user_id.trim()
      }
    }
  }

  // -------------------------------------------------------------
  // PASS 2: Fuzzy Match via namesMatch (Fallback if no exact match exists)
  // -------------------------------------------------------------

  // B18: if an exact dbTechs row explicitly cleared its Line_ID, do not fall through
  // to fuzzy-matching a sibling registry/config/user row.
  if (lineIdExplicitlyCleared) return null

  // 2a. Check dbTechs (fuzzy)
  let matchedTechUserId = null
  for (const t of dbTechs) {
    const tName = t?.Name || t?.name
    if (namesMatch(tName, normTech)) {
      const rawId = t?.Line_ID || t?.line_id || t?.user_id
      if (isValidLineTargetId(rawId)) {
        return rawId.trim()
      }
      if (t?.Line_ID_Cleared === true) {
        lineIdExplicitlyCleared = true
        continue
      }
      if (!matchedTechUserId && (t?.User_ID || t?.user_id)) {
        matchedTechUserId = String(t.User_ID || t.user_id).trim()
      }
    }
  }

  // 2b. Check cfg.technicians (fuzzy legacy fallback unless explicitly cleared)
  if (!lineIdExplicitlyCleared && Array.isArray(cfg.technicians)) {
    for (const t of cfg.technicians) {
      const tName = t?.name || t?.Name
      const raw = t?.user_id || t?.Line_ID || t?.line_id
      if (namesMatch(tName, normTech) && isValidLineTargetId(raw)) {
        return raw.trim()
      }
    }
  }

  // 2c. Check dbUsers (fuzzy) unless explicitly cleared via Line_ID_Cleared tombstone
  if (lineIdExplicitlyCleared) return null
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

const LINE_NOTIFY_CLAIM_TTL_DAYS = 30

async function cleanupOldLineNotificationClaims(db) {
  try {
    await db
      .prepare(`DELETE FROM appconfigs WHERE key LIKE 'line_notify:%' AND updated_at < datetime('now', '-${LINE_NOTIFY_CLAIM_TTL_DAYS} days')`)
      .run()
  } catch {}
}

async function claimLineNotificationOnce(db, claimKey) {
  if (!db?.prepare) {
    console.warn('[LINE Dispatch] Notification claim unavailable: missing DB binding')
    return { claimed: false, error: 'Notification claim store unavailable', release: async () => {} }
  }
  try {
    const res = await db
      .prepare("INSERT OR IGNORE INTO appconfigs (id, key, value, updated_at) VALUES (?, ?, '1', datetime('now'))")
      .bind(`cfg_${claimKey}`, claimKey)
      .run()
    const changes = res?.meta?.changes
    if (typeof changes === 'number' && changes <= 0) {
      return { claimed: false, error: null, release: async () => {} }
    }
    await cleanupOldLineNotificationClaims(db)
    return {
      claimed: true,
      error: null,
      release: async () => {
        try {
          await db.prepare('DELETE FROM appconfigs WHERE key = ?').bind(claimKey).run()
        } catch {}
      },
    }
  } catch (err) {
    console.warn('[LINE Dispatch] Notification claim failed:', err?.message || err)
    return { claimed: false, error: String(err?.message || 'Notification claim failed'), release: async () => {} }
  }
}

async function buildLineTargetClaimKey(baseKey, targetId) {
  const raw = String(targetId || '')
  let digest = ''
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
      digest = Array.from(new Uint8Array(buf))
        .slice(0, 12)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    }
  } catch {}
  if (!digest) {
    // Deterministic non-PII fallback when Web Crypto is unavailable.
    let h1 = 0x811c9dc5
    let h2 = 0x9e3779b9
    for (let i = 0; i < raw.length; i++) {
      const c = raw.charCodeAt(i)
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0
      h2 = Math.imul(h2 ^ c, 2246822519) >>> 0
    }
    digest = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
  }
  return `${baseKey}:t:${digest}`
}

/**
 * Per-target claim session for LINE notifications. The event-level claim keeps
 * exact replay idempotency, while each recipient has its own claim key so a
 * partial failure can retry only the failed targets. Successful target claims
 * stay until the 30-day TTL cleanup, preventing duplicate sends.
 */
async function createLineDispatchSession(db, baseKey) {
  const eventClaim = baseKey
    ? await claimLineNotificationOnce(db, baseKey)
    : { claimed: true, release: async () => {} }
  let processed = 0
  let skipped = 0
  let failed = 0
  return {
    claimed: eventClaim.claimed,
    error: eventClaim.error || null,
    get processed() { return processed },
    get skipped() { return skipped },
    get failed() { return failed },
    release: () => eventClaim.release(),
    async send(targetId, sendFn) {
      if (!baseKey) {
        const result = await sendFn()
        processed += 1
        if (!result?.ok) failed += 1
        return { skipped: false, result }
      }
      const targetKey = await buildLineTargetClaimKey(baseKey, targetId)
      const targetClaim = await claimLineNotificationOnce(db, targetKey)
      if (!targetClaim.claimed) {
        if (targetClaim.error) {
          failed += 1
          return { skipped: false, result: { ok: false, error: targetClaim.error } }
        }
        skipped += 1
        return { skipped: true, result: null }
      }
      try {
        const result = await sendFn()
        processed += 1
        if (!result?.ok) {
          failed += 1
          await targetClaim.release()
        }
        return { skipped: false, result }
      } catch (err) {
        await targetClaim.release()
        throw err
      }
    },
  }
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

  const recordKey = String(record.id || record.request_no || '').trim()
  const lifecycleTag = String(
    record.updated_at || record.approved_at || record.completed_at || record.status || ''
  ).trim()
  const claimKey = recordKey
    ? `line_notify:${eventType}:${recordKey}${lifecycleTag ? `:${lifecycleTag}` : ''}`
    : ''
  const session = await createLineDispatchSession(db, claimKey)
  if (!session.claimed) {
    if (session.error) {
      return { ok: false, skipped: false, error: session.error }
    }
    return { ok: true, skipped: true, already_sent: true, reason: 'Already notified' }
  }
  const finalizeRepairDispatch = async (result) => {
    const totalSent = (result?.sent?.supervisors || 0) + (result?.sent?.technician || 0)
    const hasErrors = Array.isArray(result?.errors) && result.errors.length > 0
    if (session.processed === 0 && session.skipped > 0 && !hasErrors) {
      return { ok: true, skipped: true, already_sent: true, reason: 'Already notified' }
    }
    if (session.processed === 0 || totalSent <= 0 || session.failed > 0 || hasErrors) {
      await session.release()
    }
    return result
  }

  try {
    const token = (env?.LINE_CHANNEL_ACCESS_TOKEN || cfg.channel_access_token || '').trim()
    const notifyToken = (env?.LINE_NOTIFY_TOKEN || cfg.notify_token || '').trim()
    const appBaseUrl = resolveSpareAppBaseUrl(
      env?.APP_BASE_URL || cfg.app_base_url,
      'https://textileops-cmms.pages.dev'
    )

    const meta = extractRepairMetadata(record.problem_description)
    const isEasy =
      record.repair_type === 'EASY' ||
      meta.repairType === 'EASY' ||
      record.status === 'APPROVED' ||
      (record.approved_by && String(record.approved_by).includes('งานง่าย')) ||
      (Boolean(record.technician_name) && record.status !== 'PENDING' && record.repair_type !== 'COMPLEX' && meta.repairType !== 'COMPLEX')
    const results = { ok: true, sent: { supervisors: 0, technician: 0 }, errors: [] }

    // Mode 1: LINE Messaging API (Flex Messages)
    if (token) {
      if (eventType === 'new_repair') {
        if (isEasy) {
          // SCENARIO 1: แจ้งซ่อมงานทั่วไป (EASY) พนักงานเลือกช่าง แจ้งซ่อมได้โดยตรง
          // ยิงเข้าช่าง: ยิงตรงเข้า LINE ส่วนตัวช่าง: 1 เป้าหมาย
          // ไม่ยิงเข้าหัวหน้าช่าง/กลุ่มช่าง
          if (record.technician_name && cfg.notify_on_new_request !== false) {
            const techLineId = await resolveTechnicianLineIdServer(db, cfg, record.technician_name)
            if (techLineId) {
              const techFlex = buildServerTechnicianAssignedFlexMessage(record, appBaseUrl, true)
              const outcome = await session.send(techLineId, () => sendLinePush(token, techLineId, techFlex))
              if (!outcome.skipped) {
                const pushRes = outcome.result || {}
                if (pushRes.ok) {
                  results.sent.technician++
                } else {
                  results.errors.push({ target: 'technician', error: pushRes.error })
                  console.warn(`[LINE Dispatch] Push to technician ${techLineId} failed:`, pushRes.error)
                }
              }
            } else {
              console.warn(`[LINE Dispatch] Technician LINE ID not found for: ${record.technician_name}`)
            }
          } else if (cfg.notify_on_new_request !== false) {
            const supervisorTargetId = resolveSupervisorPersonalLineIdServer(cfg)
            if (supervisorTargetId) {
              const supervisorFlex = buildServerRepairFlexMessage(record, cylinder, appBaseUrl, true)
              const outcome = await session.send(supervisorTargetId, () => sendLinePush(token, supervisorTargetId, supervisorFlex))
              if (!outcome.skipped) {
                const pushRes = outcome.result || {}
                if (pushRes.ok) {
                  results.sent.supervisors++
                } else {
                  results.errors.push({ target: 'supervisor', error: pushRes.error })
                }
              }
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
              const outcome = await session.send(supervisorTargetId, () => sendLinePush(token, supervisorTargetId, supervisorFlex))
              if (!outcome.skipped) {
                const pushRes = outcome.result || {}
                if (pushRes.ok) {
                  results.sent.supervisors++
                } else {
                  results.errors.push({ target: 'supervisor', error: pushRes.error })
                  console.warn(`[LINE Dispatch] Push to supervisor ${supervisorTargetId} failed:`, pushRes.error)
                }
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
            const outcome = await session.send(techLineId, () => sendLinePush(token, techLineId, techFlex))
            if (!outcome.skipped) {
              const pushRes = outcome.result || {}
              if (pushRes.ok) {
                results.sent.technician++
              } else {
                results.errors.push({ target: 'technician', error: pushRes.error })
                console.warn(`[LINE Dispatch] Push to technician ${techLineId} failed:`, pushRes.error)
              }
            }
          } else {
            console.warn(`[LINE Dispatch] Technician LINE ID not found for: ${record.technician_name}`)
          }
        }
      } else if (eventType === 'complete') {
        if (cfg.notify_on_complete !== false) {
          const supIds = resolveSupervisorLineIdsServer(cfg)
          const completeFlex = buildServerRepairCompletedFlexMessage(record, appBaseUrl)
          for (const supId of supIds) {
            const outcome = await session.send(supId, () => sendLinePush(token, supId, completeFlex))
            if (outcome.skipped) continue
            const pushRes = outcome.result || {}
            if (pushRes.ok) {
              results.sent.supervisors++
            } else {
              results.errors.push({ target: 'supervisor', error: pushRes.error })
            }
          }
        }
      }
      const totalSent = (results.sent.supervisors || 0) + (results.sent.technician || 0)
      results.ok = totalSent > 0 && results.errors.length === 0
      if (!results.ok && results.errors.length === 0) {
        results.skipped = true
        results.reason = results.reason || 'No LINE recipient or enabled event'
      }
      return finalizeRepairDispatch(results)
    }

    // Mode 2: LINE Notify Fallback
    if (notifyToken) {
      if (cfg.notify_on_complete !== false && eventType === 'complete') {
        const serial = record.cylinder_serial || '-'
        const mc = record.machine_mc || '-'
        const details = record.repair_details || 'ซ่อมบำรุงเรียบร้อย'
        const parts = record.parts_used ? ` (อะไหล่: ${record.parts_used})` : ''
        const tech = record.completed_by || record.technician_name || 'ช่างเทคนิค'
        const link = `${appBaseUrl}/repair/${encodeURIComponent(serial || mc || 'unknown')}?req=${encodeURIComponent(record.id || '')}&openExternalBrowser=1`
        const msg = `\n🎉 [ซ่อมเสร็จเรียบร้อย]\nเครื่อง: ${mc}\nกระบอก: ${serial}\nวิธีแก้ไข: ${details}${parts}\nช่างผู้ซ่อม: ${tech}\n👉 ดูประวัติงานซ่อม: ${link}`
        const outcome = await session.send('notify', () => sendRepairLineNotify(notifyToken, msg))
        applyRepairLineNotifyOutcome(results, outcome)
      } else if (cfg.notify_on_new_request !== false && eventType === 'new_repair') {
        const serial = record.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '-'
        const mc = record.machine_mc || cylinder?.NewMC || '-'
        const prob = record.problem_description || 'ไม่มีรายละเอียด'
        const rep = record.reported_by || 'เจ้าหน้าที่'
        const techPart = (isEasy && record.technician_name) ? `\nช่างผู้รับผิดชอบ: ${record.technician_name}` : ''
        const actionStep = isEasy ? 'view' : 'approve'
        const link = `${appBaseUrl}/repair/${encodeURIComponent(serial)}?req=${encodeURIComponent(record.id || '')}&step=${actionStep}&openExternalBrowser=1`
        const msg = `\n${isEasy ? '⚡ [แจ้งซ่อมทั่วไป - เลือกช่างตรง]' : '🚨 [แจ้งซ่อมใหม่]'}\nเครื่อง: ${mc}\nกระบอก: ${serial}${techPart}\nอาการ: ${prob}\nผู้แจ้ง: ${rep}\n👉 เปิดรับงาน PWA: ${link}`
        const outcome = await session.send('notify', () => sendRepairLineNotify(notifyToken, msg))
        applyRepairLineNotifyOutcome(results, outcome)
      }
      const totalSent = (results.sent.supervisors || 0) + (results.sent.technician || 0)
      results.ok = totalSent > 0 && results.errors.length === 0
      if (!results.ok && results.errors.length === 0) {
        results.skipped = true
        results.reason = results.reason || 'No LINE recipient or enabled event'
      }
      return finalizeRepairDispatch(results)
    }

    return finalizeRepairDispatch({ ok: false, skipped: true, reason: 'No LINE token configured' })
  } catch (err) {
    await session.release()
    throw err
  }
}

/**
 * Spare needle (QR requisition) notifications.
 * Server ports of the client cards (src/utils/lineFlexBuilder.js, src/utils/lineSpareCards.js),
 * so an anonymous QR submission notifies without a client LINE token. The request is re-read
 * from D1 by id: card text, recipients and links are built here, never taken from the body.
 */
const LINE_NOTIFY_API = 'https://notify-api.line.me/api/notify'

async function sendRepairLineNotify(notifyToken, text) {
  try {
    const params = new URLSearchParams()
    params.append('message', text)
    const res = await fetch(LINE_NOTIFY_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Bearer ${notifyToken}`,
      },
      body: params.toString(),
    })
    return res.ok
      ? { ok: true }
      : { ok: false, error: `LINE Notify HTTP ${res.status}` }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

function applyRepairLineNotifyOutcome(results, outcome) {
  if (!outcome || outcome.skipped) return
  if (outcome.result?.ok) results.sent.supervisors++
  else results.errors.push({ target: 'notify', error: outcome.result?.error || 'LINE Notify failed' })
}

const LEGACY_APP_HOST_RE = /textileops-cmms\.vercel\.app/i
const SPARE_NEEDLE_EVENTS = ['spare_needle_new', 'spare_needle_prepared', 'spare_needle_received']
const SPARE_NEEDLE_REQUIRED_STATUS = {
  spare_needle_new: 'PENDING',
  spare_needle_prepared: 'PREPARED',
  spare_needle_received: 'COMPLETED',
}

export function resolveSpareAppBaseUrl(configured = '', origin = '') {
  const clean = String(configured || '').trim().replace(/\/$/, '')
  if (!clean || LEGACY_APP_HOST_RE.test(clean)) return String(origin || '').trim().replace(/\/$/, '')
  return clean
}

function parseSpareJson(value, fallback) {
  if (value === null || value === undefined) return fallback
  if (typeof value !== 'string') return value
  try {
    const parsed = JSON.parse(value)
    return parsed === null || parsed === undefined ? fallback : parsed
  } catch {
    return fallback
  }
}

function formatSpareTime(value) {
  try {
    return new Date(value || Date.now()).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return String(value || '')
  }
}

function spareInfoRow(label, value, { color = '#0f172a' } = {}) {
  return {
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    contents: [
      { type: 'text', text: label, color: '#64748b', size: 'xs', flex: 3 },
      { type: 'text', text: String(value), wrap: true, color, size: 'xs', weight: 'bold', flex: 7 },
    ],
  }
}

function spareIssuedItems(snr) {
  const items = parseSpareJson(snr.issued_items, [])
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const isOff = item.isOffSystem || item.sourceType === 'OFF_SYSTEM' || item.setId === 'OFF_SYSTEM'
      return {
        name: `${item.needleModel || item.setId || 'เข็ม'}${isOff ? ' [เข็มนอกระบบ]' : ''}`,
        qty: item.quantity || 0,
        grade: item.grade || 'เกรด B',
      }
    })
}

function spareTrackItems(tracks) {
  const dial = tracks?.dial || {}
  const cyl = tracks?.cylinder || {}
  const items = []
  if (dial.single > 0) items.push(`Dial Single: ${dial.single} เล่ม`)
  if (dial.t1 > 0) items.push(`Dial Track 1: ${dial.t1} เล่ม`)
  if (dial.t2 > 0) items.push(`Dial Track 2: ${dial.t2} เล่ม`)
  if (dial.singker > 0 || dial.sinker > 0) items.push(`Dial Singker: ${dial.singker || dial.sinker} เล่ม`)
  if (cyl.t1 > 0) items.push(`Cylinder Track 1: ${cyl.t1} เล่ม`)
  if (cyl.t2 > 0) items.push(`Cylinder Track 2: ${cyl.t2} เล่ม`)
  if (cyl.t3 > 0) items.push(`Cylinder Track 3: ${cyl.t3} เล่ม`)
  if (cyl.t4 > 0) items.push(`Cylinder Track 4: ${cyl.t4} เล่ม`)
  return items
}

function spareTrackTextLines(tracks) {
  const dial = tracks?.dial || {}
  const cyl = tracks?.cylinder || {}
  const lines = []
  if (dial.single > 0 || dial.t1 > 0 || dial.t2 > 0 || dial.singker > 0 || dial.sinker > 0) {
    const parts = []
    if (dial.single > 0) parts.push(`Single: ${dial.single} เล่ม`)
    if (dial.t1 > 0) parts.push(`T1: ${dial.t1} เล่ม`)
    if (dial.t2 > 0) parts.push(`T2: ${dial.t2} เล่ม`)
    if (dial.singker > 0 || dial.sinker > 0) parts.push(`Singker: ${dial.singker || dial.sinker} เล่ม`)
    lines.push(`• Dial: ${parts.join(', ')}`)
  }
  if (cyl.t1 > 0 || cyl.t2 > 0 || cyl.t3 > 0 || cyl.t4 > 0) {
    const parts = []
    if (cyl.t1 > 0) parts.push(`T1: ${cyl.t1} เล่ม`)
    if (cyl.t2 > 0) parts.push(`T2: ${cyl.t2} เล่ม`)
    if (cyl.t3 > 0) parts.push(`T3: ${cyl.t3} เล่ม`)
    if (cyl.t4 > 0) parts.push(`T4: ${cyl.t4} เล่ม`)
    lines.push(`• Cylinder: ${parts.join(', ')}`)
  }
  return lines
}

/**
 * Builds the Flex card for a new spare needle requisition (sent to needle keepers).
 */
export function buildServerSpareNeedleRequestFlexMessage(snr = {}, appBaseUrl = '') {
  const serial = snr.cylinder_serial || '—'
  const reqNo = snr.request_no || snr.id || 'SNR-NEW'
  const machine = snr.machine_mc || '—'
  const gauge = snr.gauge || '—'
  const tech = snr.technician_name || 'ช่าง'
  const shift = snr.shift || 'กะเช้า'
  const comment = snr.request_comment || ''
  const trackItems = spareTrackItems(parseSpareJson(snr.tracks_requested, {}))
  const prepareUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    needle_req: snr.id || '',
    step: 'prepare',
  })
  const stockUrl = buildPWALineUrl(appBaseUrl, '/needle-stock')

  return {
    type: 'flex',
    altText: clipLineAltText(`🪡 ขอเบิกเข็ม Spare: เครื่อง ${machine} (${gauge}) โดย ${tech}`),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#312e81',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps • สโตร์เข็ม', color: '#a5b4fc', size: 'xs', weight: 'bold' },
              { type: 'text', text: '⏳ รอจัดเตรียม (รอจ่าย)', color: '#fbbf24', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          { type: 'text', text: '🪡 ใบขอเบิกเข็ม Spare ประจำเครื่อง', weight: 'bold', size: 'md', color: '#ffffff', margin: 'sm' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        backgroundColor: '#ffffff',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            contents: [
              spareInfoRow('เลขที่ใบเบิก:', reqNo),
              spareInfoRow('เครื่องจักร (M/C):', `${machine} (กระบอก: ${serial})`),
              spareInfoRow('เบอร์ Gauge:', gauge, { color: '#4338ca' }),
              spareInfoRow('ช่างผู้ขอเบิก:', `${tech} (${shift})`, { color: '#047857' }),
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#eef2ff',
                cornerRadius: '8px',
                borderColor: '#c7d2fe',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: '📌 Track ที่ขอเบิก:', color: '#4338ca', size: 'xs', weight: 'bold' },
                  ...(trackItems.length > 0
                    ? trackItems.map((item) => ({
                        type: 'text',
                        text: `• ${item}`,
                        color: '#1e1b4b',
                        size: 'xs',
                        weight: 'bold',
                        margin: 'xs',
                      }))
                    : [{ type: 'text', text: '• ระบุตามหน้างาน', color: '#64748b', size: 'xs', margin: 'xs' }]),
                ],
              },
              comment
                ? {
                    type: 'box',
                    layout: 'vertical',
                    margin: 'xs',
                    paddingAll: '8px',
                    backgroundColor: '#f8fafc',
                    cornerRadius: '6px',
                    contents: [{ type: 'text', text: `💬 หมายเหตุ: ${comment}`, color: '#475569', size: 'xs', wrap: true }],
                  }
                : null,
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                margin: 'sm',
                contents: [
                  { type: 'text', text: 'เวลาขอเบิก:', color: '#94a3b8', size: 'xxs', flex: 3 },
                  { type: 'text', text: formatSpareTime(snr.created_at), color: '#94a3b8', size: 'xxs', flex: 7 },
                ],
              },
            ].filter(Boolean),
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        backgroundColor: '#f8fafc',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            height: 'sm',
            color: '#4f46e5',
            action: { type: 'uri', label: '📦 เปิดจัดเตรียมเข็ม (PWA App)', uri: prepareUrl },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: { type: 'uri', label: '📊 ดูสต็อกเข็มทั้งหมด', uri: stockUrl },
          },
        ],
      },
    },
  }
}

/**
 * Builds the Flex card sent when needle stock has been prepared (sent to technician, supervisors, keepers).
 */
export function buildServerSpareNeedlePreparedFlexMessage(snr = {}, appBaseUrl = '') {
  const serial = snr.cylinder_serial || '—'
  const reqNo = snr.request_no || snr.id || 'SNR-NEW'
  const machine = snr.machine_mc || '—'
  const tech = snr.technician_name || 'ช่าง'
  const issuer = snr.issuer_name || 'สโตร์เข็ม'
  const comment = snr.issuer_comment || ''
  const issuedLines = spareIssuedItems(snr).map((line) => `${line.name} × ${line.qty} ตัว (${line.grade})`)
  const readyUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    needle_req: snr.id || '',
    step: 'ack',
  })
  const stockUrl = buildPWALineUrl(appBaseUrl, '/needle-stock')

  return {
    type: 'flex',
    altText: clipLineAltText(`📦 เข็ม Spare จัดเตรียมแล้ว: เครื่อง ${machine} — กรุณากดรับทราบ`),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#065f46',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps • สโตร์เข็ม', color: '#a7f3d0', size: 'xs', weight: 'bold' },
              { type: 'text', text: '📦 จัดเตรียมแล้ว', color: '#fbbf24', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          { type: 'text', text: '🪡 เข็ม Spare จัดเตรียมเรียบร้อย', weight: 'bold', size: 'md', color: '#ffffff', margin: 'sm' },
          { type: 'text', text: 'กรุณาตรวจสอบรายการและกดรับทราบเพื่อปิดงาน', size: 'xxs', color: '#d1fae5', margin: 'xs', wrap: true },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        backgroundColor: '#ffffff',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            contents: [
              spareInfoRow('เลขที่ใบเบิก:', reqNo),
              spareInfoRow('เครื่องจักร (M/C):', `${machine} (กระบอก: ${serial})`),
              spareInfoRow('ผู้ขอเบิก:', tech, { color: '#047857' }),
              spareInfoRow('ผู้จ่ายเข็ม:', issuer),
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#ecfdf5',
                cornerRadius: '8px',
                borderColor: '#a7f3d0',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: '📌 รายการเข็มที่จัดเตรียม:', color: '#047857', size: 'xs', weight: 'bold' },
                  ...(issuedLines.length > 0
                    ? issuedLines.map((line) => ({
                        type: 'text',
                        text: `• ${line}`,
                        color: '#064e3b',
                        size: 'xs',
                        weight: 'bold',
                        margin: 'xs',
                        wrap: true,
                      }))
                    : [{ type: 'text', text: '• ตามรายการที่ขอ', color: '#64748b', size: 'xs', margin: 'xs' }]),
                ],
              },
              comment
                ? {
                    type: 'box',
                    layout: 'vertical',
                    margin: 'xs',
                    paddingAll: '8px',
                    backgroundColor: '#f8fafc',
                    cornerRadius: '6px',
                    contents: [{ type: 'text', text: `💬 หมายเหตุ: ${comment}`, color: '#475569', size: 'xs', wrap: true }],
                  }
                : null,
            ].filter(Boolean),
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        backgroundColor: '#f8fafc',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            height: 'sm',
            color: '#059669',
            action: { type: 'uri', label: '✅ ตรวจสอบและกดรับทราบ (PWA)', uri: readyUrl },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: { type: 'uri', label: '📊 ดูสต็อกเข็มทั้งหมด', uri: stockUrl },
          },
        ],
      },
    },
  }
}

/**
 * Builds the Flex card sent when the technician acknowledges receipt (job closed).
 */
export function buildServerSpareNeedleReceivedFlexMessage(snr = {}, appBaseUrl = '') {
  const serial = snr.cylinder_serial || '—'
  const reqNo = snr.request_no || snr.id || 'SNR-NEW'
  const machine = snr.machine_mc || '—'
  const tech = snr.technician_name || 'ช่าง'
  const detailUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    needle_req: snr.id || '',
    step: 'view',
  })

  return {
    type: 'flex',
    altText: clipLineAltText(`🎉 รับเข็ม Spare เรียบร้อย — ปิดงาน ${reqNo} (เครื่อง ${machine})`),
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
              { type: 'text', text: 'TextileOps • สโตร์เข็ม', color: '#94a3b8', size: 'xs', weight: 'bold' },
              { type: 'text', text: '🎉 ปิดงานแล้ว', color: '#4ade80', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: '✅ รับเข็ม Spare เรียบร้อย — ปิดงานสมบูรณ์',
            weight: 'bold',
            size: 'md',
            color: '#ffffff',
            margin: 'sm',
            wrap: true,
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        backgroundColor: '#ffffff',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            contents: [
              spareInfoRow('เลขที่ใบเบิก:', reqNo),
              spareInfoRow('เครื่องจักร (M/C):', `${machine} (กระบอก: ${serial})`),
              spareInfoRow('ผู้รับเข็ม:', tech, { color: '#047857' }),
              spareInfoRow('เวลารับเข็ม:', formatSpareTime(snr.acknowledged_at)),
              {
                type: 'box',
                layout: 'horizontal',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#f0fdf4',
                cornerRadius: '8px',
                borderColor: '#bbf7d0',
                borderWidth: '1px',
                contents: [
                  {
                    type: 'text',
                    text: '✅ สถานะ: ปิดงานเบิกเข็ม Spare สมบูรณ์',
                    color: '#15803d',
                    size: 'xs',
                    weight: 'bold',
                    wrap: true,
                  },
                ],
              },
            ],
          },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        backgroundColor: '#f8fafc',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            height: 'sm',
            color: '#334155',
            action: { type: 'uri', label: '📋 เปิดดูรายการ (PWA)', uri: detailUrl },
          },
        ],
      },
    },
  }
}

function buildSpareNeedleText(eventType, snr = {}, appBaseUrl = '') {
  const reqNo = snr.request_no || snr.id
  const machine = snr.machine_mc || '-'
  const tech = snr.technician_name || '-'
  if (eventType === 'spare_needle_received') {
    return [
      `\n🎉 [รับเข็ม Spare เรียบร้อย - ปิดงาน]`,
      `📋 เลขที่: ${reqNo}`,
      `🏭 เครื่อง: ${machine}`,
      `👷 ผู้รับเข็ม: ${tech}`,
      `⏰ เวลารับเข็ม: ${new Date(snr.acknowledged_at || Date.now()).toLocaleString('th-TH')}`,
      `✅ สถานะ: ปิดงานเบิกเข็ม Spare สมบูรณ์`,
    ].join('\n')
  }
  const serial = snr.cylinder_serial || ''
  if (eventType === 'spare_needle_prepared') {
    const issuedList = spareIssuedItems(snr)
      .map((line) => `• ${line.name}: ${line.qty} ตัว (${line.grade})`)
      .join('\n')
    const readyUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
      needle_req: snr.id || '',
      step: 'ack',
    })
    return [
      `\n📦 [เข็ม Spare จัดเตรียมเรียบร้อยแล้ว]`,
      `📋 เลขที่: ${reqNo}`,
      `🏭 เครื่อง: ${machine}`,
      `👷 ผู้ขอเบิก: ${tech}`,
      `👨‍💼 ผู้จ่ายเข็ม: ${snr.issuer_name || 'สโตร์เข็ม'}`,
      `🎯 รายการเข็มที่จัดเตรียม:`,
      issuedList || '- ตามรายการที่ขอ -',
      snr.issuer_comment ? `💬 หมายเหตุ: ${snr.issuer_comment}` : '',
      `👉 แตะเพื่อตรวจสอบและกดรับทราบ: ${readyUrl}`,
    ].filter(Boolean).join('\n')
  }
  const directUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    needle_req: snr.id || '',
    step: 'prepare',
  })
  return [
    `\n🪡 [ขอเบิกเข็ม Spare ประจำเครื่อง]`,
    `📋 เลขที่: ${reqNo}`,
    `🏭 เครื่อง: ${machine} (กระบอก: ${serial})`,
    `📐 Gauge: ${snr.gauge || '-'}`,
    `👷 ผู้ขอเบิก: ${tech} (${snr.shift || 'กะเช้า'})`,
    `📌 รายการ Track ที่ต้องการ:`,
    spareTrackTextLines(parseSpareJson(snr.tracks_requested, {})).join('\n') || '- ตามระบุ -',
    snr.request_comment ? `💬 หมายเหตุ: ${snr.request_comment}` : '',
    `👉 แตะเพื่อจัดเตรียมเข็ม: ${directUrl}`,
  ].filter(Boolean).join('\n')
}

function extractSpareTargetId(entry) {
  return String(entry?.user_id || entry?.Line_ID || entry?.line_id || '').trim()
}

function listSpareSupervisorIds(cfg = {}) {
  if (Array.isArray(cfg.supervisors) && cfg.supervisors.length > 0) {
    const supIds = cfg.supervisors.map(extractSpareTargetId).filter((id) => isValidLineTargetId(id))
    if (supIds.length > 0) return supIds
  }
  const group = String(cfg.target_group_id || '').trim()
  if (isValidLineTargetId(group)) return [group]
  return [DEFAULT_SUPERVISOR_ID]
}

function listSpareNeedleKeeperIds(cfg = {}) {
  const ids = []
  const add = (raw) => {
    const id = String(raw || '').trim()
    if (isValidLineTargetId(id) && !ids.includes(id)) ids.push(id)
  }
  add(cfg.needle_keeper_user_id)
  if (Array.isArray(cfg.needle_keepers)) {
    cfg.needle_keepers.forEach((keeper) => add(extractSpareTargetId(keeper)))
  }
  return ids.length > 0 ? ids : listSpareSupervisorIds(cfg)
}

async function pushSpareCard(token, targetId, flex, text) {
  const primary = await sendLinePush(token, targetId, flex)
  if (primary.ok) return { ok: true, targetId }
  const fallback = await sendLinePush(token, targetId, { type: 'text', text })
  return fallback.ok
    ? { ok: true, targetId }
    : { ok: false, targetId, error: fallback.error || primary.error }
}

async function sendSpareLineNotify(notifyToken, text) {
  try {
    const params = new URLSearchParams()
    params.append('message', text)
    const res = await fetch(LINE_NOTIFY_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Bearer ${notifyToken}`,
      },
      body: params.toString(),
    })
    return res.ok
      ? { ok: true, targetId: 'notify' }
      : { ok: false, targetId: 'notify', error: `LINE Notify HTTP ${res.status}` }
  } catch (err) {
    return { ok: false, targetId: 'notify', error: err.message || 'LINE Notify network error' }
  }
}

/**
 * Dispatches spare needle requisition notifications for the QR flow.
 * - spare_needle_new: request card to needle keepers (fallback: supervisors).
 * - spare_needle_prepared: prepared card to technician, supervisors and keepers (request must be PREPARED).
 * - spare_needle_received: closed-job card to supervisors and keepers (request must be COMPLETED).
 */
export async function dispatchServerSpareNeedleNotification(db, env = {}, eventType, record = null, origin = '') {
  const requestId = String(record?.id || '').trim()
  if (!SPARE_NEEDLE_EVENTS.includes(eventType) || !requestId) {
    return { ok: false, status: 400, error: 'Missing spare needle request' }
  }
  if (!db || typeof db.prepare !== 'function') {
    return { ok: false, status: 500, error: 'D1 database not configured' }
  }

  let cfg = {}
  try {
    const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
    if (row?.value) cfg = JSON.parse(row.value)
  } catch (err) {
    console.warn('[LINE Dispatch] Failed to load line_settings from DB:', err?.message)
  }
  if (cfg.is_enabled === false) {
    return { ok: false, skipped: true, reason: 'LINE notification disabled in settings' }
  }

  let snr = null
  try {
    snr = await db.prepare('SELECT * FROM spare_needle_requests WHERE id = ? LIMIT 1').bind(requestId).first()
  } catch (err) {
    console.warn('[LINE Dispatch] Spare needle lookup error:', err?.message)
  }
  if (!snr) return { ok: false, status: 404, error: 'ไม่พบคำขอเบิกเข็ม Spare' }

  const requiredStatus = SPARE_NEEDLE_REQUIRED_STATUS[eventType]
  if (requiredStatus && snr.status !== requiredStatus) {
    return { ok: false, status: 409, error: 'สถานะคำขอเบิกเข็มไม่ตรงกับเหตุการณ์แจ้งเตือน' }
  }

  const spareLifecycleTag = String(
    snr.updated_at || snr.acknowledged_at || snr.status || ''
  ).trim()
  const spareClaimKey = `line_notify:${eventType}:${snr.id}${spareLifecycleTag ? `:${spareLifecycleTag}` : ''}`
  const session = await createLineDispatchSession(db, spareClaimKey)
  if (!session.claimed) {
    if (session.error) {
      return { ok: false, skipped: false, error: session.error }
    }
    return { ok: true, skipped: true, already_sent: true, reason: 'Already notified' }
  }

  try {
    const token = String(env?.LINE_CHANNEL_ACCESS_TOKEN || cfg.channel_access_token || '').trim()
    const notifyToken = String(cfg.needle_keeper_notify_token || cfg.notify_token || '').trim()
    const appBaseUrl = resolveSpareAppBaseUrl(cfg.app_base_url, origin)
    const text = buildSpareNeedleText(eventType, snr, appBaseUrl)
    const supervisorIds = listSpareSupervisorIds(cfg)
    const keeperIds = listSpareNeedleKeeperIds(cfg)

    let flex
    let targetIds
    let pushMode = Boolean(token)
    if (eventType === 'spare_needle_new') {
      flex = buildServerSpareNeedleRequestFlexMessage(snr, appBaseUrl)
      targetIds = keeperIds
    } else if (eventType === 'spare_needle_prepared') {
      const techId = await resolveTechnicianLineIdServer(db, cfg, snr.technician_name)
      flex = buildServerSpareNeedlePreparedFlexMessage(snr, appBaseUrl)
      targetIds = [...new Set([techId, ...supervisorIds, ...keeperIds].filter(Boolean))]
      pushMode = pushMode && (cfg.provider === 'line_oa' || !cfg.notify_token)
    } else {
      flex = buildServerSpareNeedleReceivedFlexMessage(snr, appBaseUrl)
      targetIds = [...new Set([...supervisorIds, ...keeperIds])]
      pushMode = pushMode && (cfg.provider === 'line_oa' || (!cfg.notify_token && !cfg.needle_keeper_notify_token))
    }

    const outcomes = []
    if (pushMode && targetIds.length > 0) {
      const settled = await Promise.allSettled(
        targetIds.map((targetId) =>
          session.send(targetId, () => pushSpareCard(token, targetId, flex, text))
        )
      )
      const rejected = settled.find((entry) => entry.status === 'rejected')
      if (rejected) throw rejected.reason
      for (const entry of settled) {
        if (!entry.value.skipped) outcomes.push(entry.value.result)
      }
    }
    if (notifyToken && (eventType === 'spare_needle_new' || !pushMode)) {
      const outcome = await session.send('notify', () => sendSpareLineNotify(notifyToken, text))
      if (!outcome.skipped) outcomes.push(outcome.result)
    }

    if (outcomes.length === 0) {
      if (session.skipped > 0) {
        return { ok: true, skipped: true, already_sent: true, reason: 'Already notified' }
      }
      await session.release()
      return { ok: false, skipped: true, reason: 'No LINE token or recipients configured' }
    }
    const sent = outcomes.filter((o) => o.ok).length
    const failed = outcomes.length - sent
    if (session.failed > 0 || failed > 0 || sent <= 0) await session.release()
    return sent > 0
      ? { ok: true, sent, failed }
      : { ok: false, sent, failed, error: 'ส่งการแจ้งเตือน LINE ไม่สำเร็จ' }
  } catch (err) {
    await session.release()
    throw err
  }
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
      altText: clipLineAltText(`⚙️ รายงานผลตรวจเช็คศูนย์เข็ม: ${mc} (${serial})`),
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
  const appBaseUrl = resolveSpareAppBaseUrl(
    env?.APP_BASE_URL || cfg.app_base_url,
    'https://textileops-cmms.pages.dev'
  )

  if (!token) {
    return { ok: false, skipped: true, reason: 'No token configured' }
  }

  const supervisorId = resolveSupervisorPersonalLineIdServer(cfg)
  if (!supervisorId) {
    return { ok: false, skipped: true, reason: 'No supervisor LINE ID configured' }
  }

  const pmRecordKey = String(pmRecord.id || pmRecord.doc_no || '').trim()
  const pmLifecycleTag = String(
    pmRecord.updated_at || pmRecord.completed_at || pmRecord.status || ''
  ).trim()
  const pmClaimKey = pmRecordKey
    ? `line_notify:pm:${pmRecordKey}${pmLifecycleTag ? `:${pmLifecycleTag}` : ''}`
    : ''
  const session = await createLineDispatchSession(db, pmClaimKey)
  if (!session.claimed) {
    if (session.error) {
      return { ok: false, skipped: false, error: session.error }
    }
    return { ok: true, skipped: true, already_sent: true, reason: 'Already notified' }
  }

  try {
    const flexMessages = buildServerPMFlexMessage(pmRecord, appBaseUrl)
    const outcome = await session.send(supervisorId, () => sendLinePush(token, supervisorId, flexMessages))
    if (outcome.skipped) {
      return { ok: true, skipped: true, already_sent: true, reason: 'Already notified' }
    }
    const pushRes = outcome.result || { ok: false }
    if (!pushRes.ok) await session.release()

    return {
      ok: pushRes.ok,
      sent_to: supervisorId,
      error: pushRes.error,
    }
  } catch (err) {
    await session.release()
    throw err
  }
}

