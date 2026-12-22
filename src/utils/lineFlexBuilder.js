/**
 * src/utils/lineFlexBuilder.js
 * Builds LINE Flex Message JSON payloads with PWA Deep Linking (?openExternalBrowser=1)
 */

import { resolveAppBaseUrl } from './telegram'

const LINE_ALT_TEXT_MAX = 400

export function clipLineAltText(text, max = LINE_ALT_TEXT_MAX) {
  const s = String(text ?? '')
  if (s.length <= max) return s
  const sliced = s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')
  return `${sliced}…`
}

// D1 stores JSON columns as strings — normalize before reading nested fields.
export function ensureJson(val, fallback) {
  if (val === null || val === undefined) return fallback
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val)
      return parsed === null || parsed === undefined ? fallback : parsed
    } catch {
      return fallback
    }
  }
  return val
}

export function buildPWALineUrl(baseUrl, path, queryParams = {}) {
  const cleanBase = resolveAppBaseUrl(baseUrl)
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const params = new URLSearchParams(queryParams)
  // Force external browser intent so Android / iOS launches standalone PWA directly
  params.set('openExternalBrowser', '1')
  return `${cleanBase}${cleanPath}?${params.toString()}`
}

/**
 * Builds Flex Bubble for New Repair Request
 */
export function buildRepairRequestFlexMessage(request = {}, cylinder = {}, appBaseUrl, isEasy = false) {
  const serial = request.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '—'
  const reqNo = request.request_no || (request.id ? `REQ-${String(request.id).slice(0, 8)}` : 'REQ-NEW')
  const machine = request.machine_mc || cylinder?.NewMC || '—'
  const location = request.cylinder_location || cylinder?.Location || '—'
  const design = request.Design || cylinder?.Design || ''
  const ki = (request.KI !== undefined && request.KI !== null && request.KI !== '') ? String(request.KI) : (cylinder?.KI ? String(cylinder.KI) : '')
  const rollNo = request.roll_no || request.RollNo || request.roll_number || ''
  const problem = request.problem_description || 'ไม่มีรายละเอียดอาการเสีย'
  const reporter = request.reported_by || 'เจ้าหน้าที่'
  const easy = isEasy || request.repair_type === 'EASY' || (request.status === 'APPROVED' && request.technician_name)
  
  let timeStr = '—'
  try {
    timeStr = new Date(request.created_at || Date.now()).toLocaleString('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  } catch {
    timeStr = String(request.created_at || '')
  }

  // Deep Links with ?openExternalBrowser=1
  const actionUrl = easy
    ? buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
        req: request.id || request._id || '',
        step: 'view',
      })
    : buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
        req: request.id || request._id || '',
        step: 'approve',
      })
  const dashboardUrl = buildPWALineUrl(appBaseUrl, '/repair-requests')

  return {
    type: 'flex',
    altText: clipLineAltText(
      easy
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
              {
                type: 'text',
                text: 'TextileOps',
                color: '#60a5fa',
                size: 'xs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: easy ? '⚡ มอบหมายช่างแล้ว (งานง่าย)' : '🔴 รอรับงานซ่อม',
                color: easy ? '#34d399' : '#fbbf24',
                size: 'xs',
                align: 'end',
                weight: 'bold',
              },
            ],
          },
          {
            type: 'text',
            text: easy ? '⚡ ใบแจ้งซ่อมทั่วไป (เลือกช่างตรง)' : '🔧 ใบแจ้งซ่อมเครื่องจักร/กระบอก',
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
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขที่แจ้ง:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: reqNo, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เครื่องจักร (M/C):', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: machine, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ซีเรียลกระบอก:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: serial, wrap: true, color: '#2563eb', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
              design ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'Design (ลายผ้า):', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: String(design), wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 7 },
                ],
              } : null,
              ki ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'KI:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: String(ki), wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 7 },
                ],
              } : null,
              rollNo ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขม้วน (Roll):', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: String(rollNo), wrap: true, color: '#2563eb', size: 'xs', weight: 'bold', flex: 7 },
                ],
              } : null,
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ตำแหน่งติดตั้ง:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: location, wrap: true, color: '#334155', size: 'xs', flex: 7 },
                ],
              },
              request.technician_name ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ช่างผู้รับผิดชอบ:', color: '#059669', size: 'xs', weight: 'bold', flex: 3 },
                  { type: 'text', text: request.technician_name, wrap: true, color: '#047857', size: 'xs', weight: 'bold', flex: 7 },
                ],
              } : null,
              // Problem highlight box
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#fef2f2',
                cornerRadius: '8px',
                borderColor: '#fee2e2',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: '⚠️ อาการเสีย / ปัญหา:', color: '#dc2626', size: 'xs', weight: 'bold' },
                  { type: 'text', text: problem, color: '#991b1b', size: 'xs', wrap: true, margin: 'xs', weight: 'bold' },
                ],
              },
              // Reporter & Timestamp
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                margin: 'sm',
                contents: [
                  { type: 'text', text: 'ผู้แจ้ง / เวลา:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: `${reporter} · ${timeStr}`, wrap: true, color: '#64748b', size: 'xs', flex: 7 },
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
            color: easy ? '#059669' : '#2563eb',
            action: {
              type: 'uri',
              label: easy ? '📋 ดูรายละเอียดใบแจ้งซ่อม (PWA App)' : '🚀 เปิดรับงานซ่อม (PWA App)',
              uri: actionUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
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
 * Builds Flex Bubble for Assigned Technician (Step 2)
 */
export function buildTechnicianAssignedFlexMessage(request = {}, appBaseUrl) {
  const serial = request.cylinder_serial || '—'
  const reqNo = request.request_no || (request.id ? `REQ-${String(request.id).slice(0, 8)}` : 'REQ-WORK')
  const machine = request.machine_mc || '—'
  const location = request.cylinder_location || '—'
  const design = request.Design || ''
  const ki = (request.KI !== undefined && request.KI !== null && request.KI !== '') ? String(request.KI) : ''
  const rollNo = request.roll_no || request.RollNo || request.roll_number || ''
  const problem = request.problem_description || 'ไม่มีรายละเอียด'
  const tech = request.technician_name || 'ช่างเทคนิค'
  const notes = request.approval_notes || ''

  const actionUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    req: request.id || request._id || '',
    step: 'complete',
  })
  const dashboardUrl = buildPWALineUrl(appBaseUrl, '/repair-requests')

  return {
    type: 'flex',
    altText: clipLineAltText(`✅ มอบหมายงานซ่อม: ${machine} (${serial}) ให้ ${tech}`),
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
              { type: 'text', text: '🔵 มอบหมายช่างแล้ว', color: '#60a5fa', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: '👷 ใบสั่งงานซ่อม (ได้รับมอบหมาย)',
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
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ช่างผู้รับผิดชอบ:', color: '#0369a1', size: 'sm', weight: 'bold', flex: 4 },
                  { type: 'text', text: tech, wrap: true, color: '#0284c7', size: 'sm', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขที่ใบแจ้ง:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: reqNo, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เครื่องจักร (M/C):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: machine, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ซีเรียลกระบอก:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: serial, wrap: true, color: '#2563eb', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              design ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'Design (ลายผ้า):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: String(design), wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              ki ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'KI:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: String(ki), wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              rollNo ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขม้วน (Roll):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: String(rollNo), wrap: true, color: '#2563eb', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ตำแหน่งติดตั้ง:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: location, wrap: true, color: '#334155', size: 'xs', flex: 6 },
                ],
              },
              // Problem
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#f0f9ff',
                cornerRadius: '8px',
                borderColor: '#e0f2fe',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: '⚠️ อาการเสีย / ปัญหา:', color: '#0284c7', size: 'xs', weight: 'bold' },
                  { type: 'text', text: problem, color: '#0369a1', size: 'xs', wrap: true, margin: 'xs', weight: 'bold' },
                ],
              },
              // Notes if any
              notes ? {
                type: 'box',
                layout: 'vertical',
                margin: 'sm',
                paddingAll: '8px',
                backgroundColor: '#fefce8',
                cornerRadius: '6px',
                borderColor: '#fef08a',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: `📝 หมายเหตุจากหัวหน้า: ${notes}`, color: '#854d0e', size: 'xs', wrap: true },
                ],
              } : null,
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
            color: '#0284c7',
            action: {
              type: 'uri',
              label: '🔧 บันทึกผลการซ่อม (เริ่มนับเวลาแล้ว)',
              uri: actionUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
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
 * Builds Flex Bubble for Completed Repair (Step 3)
 */
export function buildRepairCompletedFlexMessage(request = {}, appBaseUrl) {
  const serial = request.cylinder_serial || '—'
  const reqNo = request.request_no || (request.id ? `REQ-${String(request.id).slice(0, 8)}` : 'REQ-DONE')
  const machine = request.machine_mc || '—'
  const design = request.Design || ''
  const ki = (request.KI !== undefined && request.KI !== null && request.KI !== '') ? String(request.KI) : ''
  const rollNo = request.roll_no || request.RollNo || request.roll_number || ''
  const details = request.repair_details || 'ดำเนินการซ่อมบำรุงเรียบร้อย'
  const parts = request.parts_used || ''
  const tech = request.completed_by || request.technician_name || 'ช่างเทคนิค'

  let completedTimeStr = '—'
  try {
    completedTimeStr = new Date(request.completed_at || Date.now()).toLocaleString('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  } catch {
    completedTimeStr = String(request.completed_at || '')
  }

  const actionUrl = buildPWALineUrl(appBaseUrl, `/repair/${encodeURIComponent(serial)}`, {
    req: request.id || request._id || '',
  })
  const dashboardUrl = buildPWALineUrl(appBaseUrl, '/repair-requests')

  return {
    type: 'flex',
    altText: clipLineAltText(`🎉 ซ่อมเสร็จแล้ว: ${machine} (${serial}) โดย ${tech}`),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#064e3b',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps', color: '#6ee7b7', size: 'xs', weight: 'bold' },
              { type: 'text', text: '🟢 ซ่อมเสร็จสมบูรณ์', color: '#34d399', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: '🎉 รายงานปิดงานซ่อมเสร็จสิ้น',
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
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขที่ใบแจ้ง:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: reqNo, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เครื่องจักร (M/C):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: machine, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ซีเรียลกระบอก:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: serial, wrap: true, color: '#059669', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              design ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'Design (ลายผ้า):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: String(design), wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              ki ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'KI:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: String(ki), wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              rollNo ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขม้วน (Roll):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: String(rollNo), wrap: true, color: '#059669', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              // Action / Repair Details box
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#ecfdf5',
                cornerRadius: '8px',
                borderColor: '#d1fae5',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: '🔧 วิธีแก้ไข / ผลการซ่อม:', color: '#059669', size: 'xs', weight: 'bold' },
                  { type: 'text', text: details, color: '#065f46', size: 'xs', wrap: true, margin: 'xs', weight: 'bold' },
                ],
              },
              // Parts used
              parts ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: '🔩 อะไหล่ที่ใช้:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: parts, wrap: true, color: '#334155', size: 'xs', flex: 6 },
                ],
              } : null,
              // Tech & Completed at
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                margin: 'sm',
                contents: [
                  { type: 'text', text: 'ช่างผู้ซ่อม / เวลา:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: `${tech} · ${completedTimeStr}`, wrap: true, color: '#64748b', size: 'xs', flex: 6 },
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
            color: '#059669',
            action: {
              type: 'uri',
              label: '📋 ดูประวัติงานซ่อม (PWA App)',
              uri: actionUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📊 ดูรายการแจ้งซ่อมทั้งหมด',
              uri: dashboardUrl,
            },
          },
        ],
      },
    },
  }
}

/**
 * Builds Test Flex Message for Settings Page verification
 */
export function buildTestFlexMessage(appBaseUrl) {
  const sampleRequest = {
    id: 'test-demo-pwa',
    request_no: 'REQ-TEST-8888',
    cylinder_serial: 'TEST-CYL-99',
    machine_mc: 'MC-TEST-01',
    cylinder_location: 'โรงทอ 1 (Zone A)',
    problem_description: 'ทดสอบการเชื่อมต่อระบบแจ้งเตือน LINE และ PWA Deep Link สำเร็จเรียบร้อย!',
    reported_by: 'ผู้ดูแลระบบ (Admin)',
    created_at: new Date().toISOString(),
  }

  return buildRepairRequestFlexMessage(sampleRequest, null, appBaseUrl)
}

/**
 * Builds Flex Bubble for Spare Needle Request
 */
export function buildSpareNeedleRequestFlexMessage(snr = {}, cylinder = {}, appBaseUrl) {
  const serial = snr.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '—'
  const reqNo = snr.request_no || snr.id || 'SNR-NEW'
  const machine = snr.machine_mc || cylinder?.Machine || '—'
  const gauge = snr.gauge || cylinder?.Gauge || '—'
  const tech = snr.technician_name || 'ช่าง'
  const shift = snr.shift || 'กะเช้า'
  const comment = snr.request_comment || ''

  const tracks = ensureJson(snr.tracks_requested, {})
  const dial = tracks.dial || {}
  const cyl = tracks.cylinder || {}
  const trackItems = []
  if (dial.single > 0) trackItems.push(`Dial Single: ${dial.single} เล่ม`)
  if (dial.t1 > 0) trackItems.push(`Dial Track 1: ${dial.t1} เล่ม`)
  if (dial.t2 > 0) trackItems.push(`Dial Track 2: ${dial.t2} เล่ม`)
  if (dial.singker > 0 || dial.sinker > 0) trackItems.push(`Dial Singker: ${dial.singker || dial.sinker} เล่ม`)
  if (cyl.t1 > 0) trackItems.push(`Cylinder Track 1: ${cyl.t1} เล่ม`)
  if (cyl.t2 > 0) trackItems.push(`Cylinder Track 2: ${cyl.t2} เล่ม`)
  if (cyl.t3 > 0) trackItems.push(`Cylinder Track 3: ${cyl.t3} เล่ม`)
  if (cyl.t4 > 0) trackItems.push(`Cylinder Track 4: ${cyl.t4} เล่ม`)

  let timeStr = '—'
  try {
    timeStr = new Date(snr.created_at || Date.now()).toLocaleString('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  } catch {
    timeStr = String(snr.created_at || '')
  }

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
              {
                type: 'text',
                text: 'TextileOps • สโตร์เข็ม',
                color: '#a5b4fc',
                size: 'xs',
                weight: 'bold',
              },
              {
                type: 'text',
                text: '⏳ รอจัดเตรียม (รอจ่าย)',
                color: '#fbbf24',
                size: 'xs',
                align: 'end',
                weight: 'bold',
              },
            ],
          },
          {
            type: 'text',
            text: '🪡 ใบขอเบิกเข็ม Spare ประจำเครื่อง',
            weight: 'bold',
            size: 'md',
            color: '#ffffff',
            margin: 'sm',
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
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขที่ใบเบิก:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: reqNo, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เครื่องจักร (M/C):', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: `${machine} (กระบอก: ${serial})`, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เบอร์ Gauge:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: String(gauge), wrap: true, color: '#4338ca', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ช่างผู้ขอเบิก:', color: '#64748b', size: 'xs', flex: 3 },
                  { type: 'text', text: `${tech} (${shift})`, wrap: true, color: '#047857', size: 'xs', weight: 'bold', flex: 7 },
                ],
              },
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
                    ? trackItems.map(item => ({
                        type: 'text',
                        text: `• ${item}`,
                        color: '#1e1b4b',
                        size: 'xs',
                        weight: 'bold',
                        margin: 'xs',
                      }))
                    : [{
                        type: 'text',
                        text: '• ระบุตามหน้างาน',
                        color: '#64748b',
                        size: 'xs',
                        margin: 'xs',
                      }]),
                ],
              },
              comment ? {
                type: 'box',
                layout: 'vertical',
                margin: 'xs',
                paddingAll: '8px',
                backgroundColor: '#f8fafc',
                cornerRadius: '6px',
                contents: [
                  { type: 'text', text: `💬 หมายเหตุ: ${comment}`, color: '#475569', size: 'xs', wrap: true },
                ],
              } : null,
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                margin: 'sm',
                contents: [
                  { type: 'text', text: 'เวลาขอเบิก:', color: '#94a3b8', size: 'xxs', flex: 3 },
                  { type: 'text', text: timeStr, color: '#94a3b8', size: 'xxs', flex: 7 },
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
            action: {
              type: 'uri',
              label: '📦 เปิดจัดเตรียมเข็ม (PWA App)',
              uri: prepareUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📊 ดูสต็อกเข็มทั้งหมด',
              uri: stockUrl,
            },
          },
        ],
      },
    },
  }
}



/**
 * Builds Flex Bubble for Work Order (ใบสั่งงาน) when assigned to technicians
 */
export function buildWorkOrderAssignedFlexMessage(job = {}, assignedTechs = [], appBaseUrl = '') {
  const jobId = job.Job_ID || job['Job ID'] || job.WO_ID || (job.id ? `JOB-${String(job.id).slice(0, 8)}` : 'JOB-NEW')
  const machine = job.MC || job.mc || job.machine || '—'
  const ki = (job.KI !== undefined && job.KI !== null && job.KI !== '') ? String(job.KI) : ''
  const design = job.Design || job.design || ''
  const rollNo = job.RollNo || job.roll_no || job.roll_number || ''
  const jobType = job.JobType || job.job_type || 'REPAIR'
  const rawComment = typeof job.Comment === 'string' ? job.Comment.trim() : ''
  const isJsonComment = rawComment.startsWith('{') && rawComment.endsWith('}')
  const safeComment = isJsonComment ? '' : rawComment
  const problem = safeComment || job.Details || job.details || job.Problem || job.Detail || 'ไม่มีรายละเอียดอาการหรือคำอธิบาย'
  const createdBy = job.CreatedBy || job.created_by || 'เจ้าหน้าที่'
  const status = job.Status || job.status || 'IN_PROGRESS'

  // Normalize technician string
  let techStr = ''
  if (Array.isArray(assignedTechs) && assignedTechs.length > 0) {
    techStr = assignedTechs.join(', ')
  } else if (typeof assignedTechs === 'string' && assignedTechs.trim()) {
    techStr = assignedTechs.trim()
  } else {
    techStr = job.Technicians || job.Tech || 'ช่างเทคนิค'
  }

  // Job Type label in Thai
  const jobTypeLabels = {
    REPAIR: '🔧 แก้ไข (Repair)',
    DESIGN: '🎨 ปรับแบบ (Design)',
    PM: '⚙️ PM / ล้างเครื่อง',
    SETUP: '⚙️ เตรียมเครื่อง (Setup)',
  }
  const jobTypeDisplay = jobTypeLabels[jobType] || jobType

  // Status Badge
  const statusMetaMap = {
    IN_PROGRESS: { text: '🔵 กำลังทำ', color: '#38bdf8' },
    WAITING_TECH: { text: '🟠 รอช่าง', color: '#f97316' },
    WAITING_SUMMARY: { text: '🟣 รอสรุป', color: '#a855f7' },
    WAITING_DYE_TEST: { text: '🧪 รอเทส-ย้อม', color: '#14b8a6' },
    WAITING_PARTS: { text: '🟡 รออะไหล่', color: '#eab308' },
    COMPLETED: { text: '🟢 เสร็จสิ้น', color: '#10b981' },
  }
  const statusBadge = statusMetaMap[status] || { text: '📋 ใบสั่งงาน', color: '#38bdf8' }

  let timeStr = '—'
  try {
    const rawTime = job.StartTimestamp || job.StartTime || job.DateStart || job.created_at || Date.now()
    timeStr = new Date(rawTime).toLocaleString('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  } catch {
    timeStr = String(job.StartTime || job.StartDate || '—')
  }

  const actionUrl = buildPWALineUrl(appBaseUrl, '/workorders', {
    job: jobId,
  })
  const dashboardUrl = buildPWALineUrl(appBaseUrl, '/workorders')

  return {
    type: 'flex',
    altText: clipLineAltText(`📋 ใบสั่งงานใหม่: ${machine} (${jobId}) มอบหมายช่าง: ${techStr}`),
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
              { type: 'text', text: statusBadge.text, color: statusBadge.color, size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: '📋 ใบสั่งงานใหม่ (ได้รับมอบหมาย)',
            weight: 'bold',
            size: 'lg',
            color: '#ffffff',
            margin: 'sm',
          },
          {
            type: 'text',
            text: `เลขที่: ${jobId}`,
            size: 'xs',
            color: '#94a3b8',
            margin: 'xs',
          },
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
            contents: [
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ช่างผู้รับผิดชอบ:', color: '#0369a1', size: 'sm', weight: 'bold', flex: 4 },
                  { type: 'text', text: techStr, wrap: true, color: '#0284c7', size: 'sm', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เครื่องจักร (M/C):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: machine, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              ki ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'รหัสงาน (KI):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: ki, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              design ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'แบบ/ลาย (Design):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: design, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              rollNo ? {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เลขม้วน (Roll No):', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: rollNo, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              } : null,
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ประเภทงาน:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: jobTypeDisplay, wrap: true, color: '#475569', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '10px',
                backgroundColor: '#f1f5f9',
                cornerRadius: '8px',
                contents: [
                  { type: 'text', text: '📝 รายละเอียด / ปัญหา:', color: '#475569', size: 'xxs', weight: 'bold' },
                  { type: 'text', text: problem, color: '#0f172a', size: 'xs', wrap: true, margin: 'xs' },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                margin: 'sm',
                contents: [
                  { type: 'text', text: 'ผู้เปิดงาน:', color: '#94a3b8', size: 'xxs', flex: 4 },
                  { type: 'text', text: createdBy, color: '#64748b', size: 'xxs', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เวลาเปิดงาน:', color: '#94a3b8', size: 'xxs', flex: 4 },
                  { type: 'text', text: timeStr, color: '#94a3b8', size: 'xxs', flex: 6 },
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
            color: '#2563eb',
            action: {
              type: 'uri',
              label: '🚀 เปิดดูใบสั่งงาน (เริ่มนับเวลาแล้ว)',
              uri: actionUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📊 หน้ารวมใบสั่งงานทั้งหมด',
              uri: dashboardUrl,
            },
          },
        ],
      },
    },
  }
}

/**
 * Builds Flex Bubble for Pulled Technician on Job Interruption
 * Sent directly to the technician when pulled from another machine/job.
 */
export function buildInterruptionAssignedFlexMessage({
  job = {},
  logEntry = {},
  techName = '',
  appBaseUrl = '',
}) {
  const machine = job.MC || job.mc || '-'
  const jobId = job.Job_ID || job['Job ID'] || job.WO_ID || (job.id ? `JOB-${String(job.id).slice(0, 8)}` : 'JOB-MAIN')
  const taskName = logEntry.task_name || 'งานแทรกด่วน'
  const createdBy = logEntry.created_by || 'หัวหน้าช่าง'
  const logId = logEntry.id || ''
  const targetJobId = job.id || job.Job_ID || ''
  const targetReqId = logEntry.target_req_id || ''
  const targetSerial = logEntry.target_serial || ''
  const targetMc = logEntry.target_mc || ''
  const targetWorkOrderId = logEntry.target_job_id || ''
  const targetJobType = logEntry.target_job_type || ''

  const acceptUrl = buildPWALineUrl(appBaseUrl, '/workorders', {
    action: 'accept_interrupt',
    jobId: targetJobId,
    logId: logId,
    tech: techName || '',
    ...(targetReqId ? { reqId: targetReqId } : {}),
    ...(targetSerial ? { serial: targetSerial } : {}),
    ...(targetMc ? { targetMc } : {}),
    ...(targetWorkOrderId ? { targetJobId: targetWorkOrderId } : {}),
    ...(targetJobType ? { jobType: targetJobType } : {}),
    openExternalBrowser: 1,
  })

  const dashboardUrl = buildPWALineUrl(appBaseUrl, '/workorders', {
    openExternalBrowser: 1,
  })

  const nowTime = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })

  return {
    type: 'flex',
    altText: clipLineAltText(`⚡ งานแทรกด่วน: ดึงตัวช่าง ${techName || ''} ไปช่วย ${taskName}`),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#7c2d12',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: 'TextileOps CMMS', color: '#fed7aa', size: 'xs', weight: 'bold' },
              { type: 'text', text: '⚡ ดึงตัวแทรกงานด่วน', color: '#fdba74', size: 'xs', align: 'end', weight: 'bold' },
            ],
          },
          {
            type: 'text',
            text: '🚨 แจ้งเตือนงานแทรกด่วน',
            weight: 'bold',
            size: 'lg',
            color: '#ffffff',
            margin: 'sm',
          },
          {
            type: 'text',
            text: `ดึงตัวจากเครื่อง: ${machine} (${jobId})`,
            size: 'xs',
            color: '#ffedd5',
            margin: 'xs',
          },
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
            contents: [
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'ช่างที่ถูกดึงตัว:', color: '#c2410c', size: 'sm', weight: 'bold', flex: 4 },
                  { type: 'text', text: techName || 'ช่างเทคนิค', wrap: true, color: '#9a3412', size: 'sm', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เครื่องจักรเดิม:', color: '#64748b', size: 'xs', flex: 4 },
                  { type: 'text', text: machine, wrap: true, color: '#0f172a', size: 'xs', weight: 'bold', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'vertical',
                margin: 'md',
                paddingAll: '12px',
                backgroundColor: '#fff7ed',
                cornerRadius: '8px',
                borderColor: '#fed7aa',
                borderWidth: '1px',
                contents: [
                  { type: 'text', text: '⚡ งานแทรกที่ต้องไปปฏิบัติ:', color: '#ea580c', size: 'xs', weight: 'bold' },
                  { type: 'text', text: taskName, color: '#9a3412', size: 'sm', wrap: true, margin: 'xs', weight: 'bold' },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                margin: 'sm',
                contents: [
                  { type: 'text', text: 'ผู้สั่งแทรกงาน:', color: '#94a3b8', size: 'xxs', flex: 4 },
                  { type: 'text', text: createdBy, color: '#64748b', size: 'xxs', flex: 6 },
                ],
              },
              {
                type: 'box',
                layout: 'baseline',
                spacing: 'sm',
                contents: [
                  { type: 'text', text: 'เวลาสั่งการ:', color: '#94a3b8', size: 'xxs', flex: 4 },
                  { type: 'text', text: `${nowTime} น.`, color: '#94a3b8', size: 'xxs', flex: 6 },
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
            color: '#ea580c',
            action: {
              type: 'uri',
              label: '⚡ กดรับงานแทรกทันที (เริ่มนับเวลาแล้ว)',
              uri: acceptUrl,
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📊 หน้ารวมใบสั่งงาน',
              uri: dashboardUrl,
            },
          },
        ],
      },
    },
  }
}

