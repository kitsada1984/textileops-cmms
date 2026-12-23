// functions/api/line-notify.js
// Cloudflare Pages Function: LINE Notification Relay Proxy (Zero CORS, Edge Execution)

import {
  dispatchServerRepairNotification,
  dispatchServerPMNotification,
  dispatchServerSpareNeedleNotification,
} from './line-dispatch.js'
import { corsHeaders, verifyAuthToken, getBearerToken, resolveLiveAuthUser, hasMenuWritePermission } from './_auth.js'
import { enforcePublicRepairRateLimit, enforcePublicSpareRateLimit } from './d1/rateLimit.js'

function sanitizeLineNotifyResult(res) {
  if (!res || typeof res !== 'object') return res
  const out = { ...res }
  delete out.sent_to
  if (Array.isArray(out.errors)) {
    out.errors = out.errors.map((err) => {
      if (!err || typeof err !== 'object') return err
      const { targetId, ...safe } = err
      return safe
    })
  }
  return out
}

function collectLineTargetsFromSettings(settings = {}) {
  const ids = new Set()
  const add = (value) => {
    const id = String(value || '').trim()
    if (/^[UCR][A-Za-z0-9_-]{8,}$/.test(id)) ids.add(id)
  }
  const addEntries = (entries) => {
    if (!Array.isArray(entries)) return
    entries.forEach((entry) => {
      if (!entry) return
      if (typeof entry === 'string') add(entry)
      else {
        add(entry.user_id)
        add(entry.userId)
        add(entry.chat_id)
        add(entry.chatId)
        add(entry.group_id)
        add(entry.groupId)
        add(entry.Line_ID)
        add(entry.line_user_id)
      }
    })
  }
  add(settings.target_group_id)
  add(settings.group_id)
  add(settings.supervisor_group_id)
  add(settings.technician_group_id)
  add(settings.needle_keeper_group_id)
  add(settings.needle_keeper_user_id)
  addEntries(settings.supervisors)
  addEntries(settings.technicians)
  addEntries(settings.needle_keepers)
  addEntries(settings.admins)
  addEntries(settings.groups)
  return ids
}

async function resolveAllowedLineTargets(db) {
  const ids = new Set()
  if (!db?.prepare) return ids
  try {
    const settingsRow = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
    if (settingsRow?.value) {
      const settings = JSON.parse(settingsRow.value)
      collectLineTargetsFromSettings(settings).forEach((id) => ids.add(id))
    }
  } catch {}
  try {
    const techRow = await db.prepare("SELECT value FROM appconfigs WHERE key = 'technicians' LIMIT 1").first()
    if (techRow?.value) {
      const techs = JSON.parse(techRow.value)
      if (Array.isArray(techs)) collectLineTargetsFromSettings({ technicians: techs }).forEach((id) => ids.add(id))
    }
  } catch {}
  try {
    const users = await db.prepare("SELECT line_user_id FROM users WHERE line_user_id IS NOT NULL AND line_user_id != ''").all()
    ;(Array.isArray(users?.results) ? users.results : []).forEach((row) => {
      const id = String(row?.line_user_id || '').trim()
      if (/^[UCR][A-Za-z0-9_-]{8,}$/.test(id)) ids.add(id)
    })
  } catch {}
  return ids
}

async function resolveRepairRecord(db, record = {}) {
  if (!db?.prepare) return null
  const id = record?.id
  const requestNo = record?.request_no
  if (id !== undefined && id !== null && String(id).trim()) {
    return db.prepare('SELECT * FROM "repair_requests" WHERE "id" = ? LIMIT 1').bind(id).first()
  }
  if (requestNo !== undefined && requestNo !== null && String(requestNo).trim()) {
    return db.prepare('SELECT * FROM "repair_requests" WHERE "request_no" = ? LIMIT 1').bind(requestNo).first()
  }
  return null
}

async function resolvePmRecord(db, record = {}, type = '') {
  if (!db?.prepare) return null
  const id = String(record?.id || '').trim()
  const docNo = String(record?.doc_no || '').trim()
  const lookup = async (sql, value) => {
    try {
      return await db.prepare(sql).bind(value).first()
    } catch {
      return null
    }
  }
  if (id) {
    const byId = await lookup('SELECT * FROM center_checks WHERE "id" = ? LIMIT 1', id)
    if (byId) return byId
  }
  if (docNo) {
    const byDoc = await lookup('SELECT * FROM center_checks WHERE "doc_no" = ? LIMIT 1', docNo)
    if (byDoc) return byDoc
  }
  if (type === 'pm_report' && id) {
    const planById = await lookup('SELECT * FROM pmplans WHERE "id" = ? LIMIT 1', id)
    if (planById) return planById
  }
  return null
}

async function resolveCylinderForRepair(db, record = {}) {
  if (!db?.prepare) return null
  const serial = String(record?.cylinder_serial || '').trim()
  if (!serial) return null
  try {
    return await db
      .prepare('SELECT * FROM cylinders WHERE Serial_NOW = ? OR Serial_OLD = ? LIMIT 1')
      .bind(serial, serial)
      .first()
  } catch {
    return null
  }
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context?.request),
  })
}

export async function onRequestGet(context) {
  return new Response(
    JSON.stringify({
      ok: true,
      service: 'textileops-line-notify-proxy',
      version: '1.0.0',
      platform: 'cloudflare-pages',
      status: 'active',
      timestamp: new Date().toISOString(),
    }),
    {
      status: 200,
      headers: {
        ...corsHeaders(context?.request),
        'Content-Type': 'application/json',
      },
    }
  )
}

export async function onRequestPost(context) {
  const { request, env } = context
  const jsonHeaders = {
    ...corsHeaders(request),
    'Content-Type': 'application/json',
  }

  try {
    let body = {}
    try {
      body = await request.json()
    } catch {
      body = {}
    }

    const db = env?.DB || env?.textileops_db

    if (
      body.type === 'spare_needle_new' ||
      body.type === 'spare_needle_prepared' ||
      body.type === 'spare_needle_received'
    ) {
      let auth = await verifyAuthToken(env, getBearerToken(request))
      if (auth) auth = await resolveLiveAuthUser(db, auth)
      if (auth?._inactive) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }), {
          status: 401,
          headers: jsonHeaders,
        })
      }
      if (!auth) {
        if (db) {
          const limited = await enforcePublicSpareRateLimit({ context, request, env, db })
          if (limited) return limited
        }
      } else if (auth.role === 'viewer') {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden: viewer role cannot send notifications' }), {
          status: 403,
          headers: jsonHeaders,
        })
      } else if (auth && !hasMenuWritePermission(auth, ['needlestock', 'workorders'])) {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden: spare-needle write permission required' }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
      const res = await dispatchServerSpareNeedleNotification(
        db,
        env,
        body.type,
        body.request || body.record,
        new URL(request.url).origin
      )
      return new Response(JSON.stringify(sanitizeLineNotifyResult(res)), {
        status: res.ok ? 200 : (res.skipped ? 200 : (res.status || 400)),
        headers: jsonHeaders,
      })
    }

    // ── Mode 0: Server-Side Automated Repair Notifications ──
    if (body.type === 'repair_new') {
      let targetRecord = body.request || body.record || null
      let auth = await verifyAuthToken(env, getBearerToken(request))
      if (auth) auth = await resolveLiveAuthUser(db, auth)
      if (auth?._inactive) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: user not found or inactive' }), {
          status: 401,
          headers: jsonHeaders,
        })
      }
      if (!auth) {
        // Public anonymous QR flow: rate limit + verify against an open D1 repair_requests row to prevent spoofed/replay pushes
        if (db) {
          const limited = await enforcePublicRepairRateLimit({
            context,
            request,
            env,
            db,
            policy: { scope: 'public_repair_notify', limit: 30, windowSeconds: 600 },
          })
          if (limited) return limited
        }
        const reqId = targetRecord?.id
        const reqNo = targetRecord?.request_no
        if (!db || (!reqId && !reqNo)) {
          return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }), {
            status: 401,
            headers: jsonHeaders,
          })
        }
        const verified = reqId
          ? await db.prepare('SELECT * FROM "repair_requests" WHERE "id" = ? LIMIT 1').bind(reqId).first()
          : await db.prepare('SELECT * FROM "repair_requests" WHERE "request_no" = ? LIMIT 1').bind(reqNo).first()
        if (!verified) {
          return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: repair record not found' }), {
            status: 401,
            headers: jsonHeaders,
          })
        }
        const verifiedStatus = String(verified.status || '').trim().toUpperCase()
        if (verifiedStatus === 'COMPLETED' || verifiedStatus === 'CANCELLED' || verifiedStatus === 'REJECTED' || verified.completed_at) {
          return new Response(JSON.stringify({ ok: false, error: 'Repair request is already closed' }), {
            status: 400,
            headers: jsonHeaders,
          })
        }
        targetRecord = verified
      } else if (auth.role === 'viewer') {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden: viewer role cannot send notifications' }), {
          status: 403,
          headers: jsonHeaders,
        })
      } else {
        // Authenticated relay: never trust client-supplied content. Resolve the
        // repair row from D1 and dispatch that row, exactly like the public
        // path, so a technician cannot push arbitrary text to supervisors.
        const reqId = targetRecord?.id
        const reqNo = targetRecord?.request_no
        if (!db || (!reqId && !reqNo)) {
          return new Response(JSON.stringify({ ok: false, error: 'Repair record id is required' }), {
            status: 400,
            headers: jsonHeaders,
          })
        }
        const verified = reqId
          ? await db.prepare('SELECT * FROM "repair_requests" WHERE "id" = ? LIMIT 1').bind(reqId).first()
          : await db.prepare('SELECT * FROM "repair_requests" WHERE "request_no" = ? LIMIT 1').bind(reqNo).first()
        if (!verified) {
          return new Response(JSON.stringify({ ok: false, error: 'ไม่พบใบแจ้งซ่อมในระบบ' }), {
            status: 404,
            headers: jsonHeaders,
          })
        }
        if (!hasMenuWritePermission(auth, ['workorders'])) {
          return new Response(JSON.stringify({ ok: false, error: 'Forbidden: work-order write permission required' }), {
            status: 403,
            headers: jsonHeaders,
          })
        }
        targetRecord = verified
      }
      const trustedCylinder = await resolveCylinderForRepair(db, targetRecord)
      const res = await dispatchServerRepairNotification(db, env, 'new_repair', targetRecord, trustedCylinder)
      return new Response(JSON.stringify(sanitizeLineNotifyResult(res)), {
        status: res.ok ? 200 : (res.skipped ? 200 : 400),
        headers: jsonHeaders,
      })
    }

    if (body.type === 'repair_approve' || body.type === 'repair_complete') {
      let auth = await verifyAuthToken(env, getBearerToken(request))
      if (auth) auth = await resolveLiveAuthUser(db, auth)
      if (auth?._inactive) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }), {
          status: 401,
          headers: jsonHeaders,
        })
      }
      if (!auth) {
        if (db) {
          const limited = await enforcePublicRepairRateLimit({
            context,
            request,
            env,
            db,
            policy: { scope: 'public_repair_notify', limit: 30, windowSeconds: 600 },
          })
          if (limited) return limited
        }
      } else if (auth.role === 'viewer') {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden: viewer role cannot send notifications' }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
      const verifiedRecord = await resolveRepairRecord(db, body.request || body.record)
      if (!verifiedRecord) {
        return new Response(JSON.stringify({ ok: false, error: 'ไม่พบใบแจ้งซ่อมในระบบ' }), {
          status: 404,
          headers: jsonHeaders,
        })
      }
      const rawStatus = String(verifiedRecord.status || '').trim()
      const status = rawStatus.toUpperCase()
      const approvedStatuses = new Set(['APPROVED', 'IN_PROGRESS', 'WAITING_TECH', 'WAIT_PARTS', 'WAITING_PARTS', 'อนุมัติแล้ว'])
      const completedStatuses = new Set(['COMPLETED', 'เสร็จสิ้น', 'ซ่อมเสร็จ'])
      if (body.type === 'repair_complete' && !completedStatuses.has(status) && !completedStatuses.has(rawStatus)) {
        return new Response(JSON.stringify({ ok: false, error: 'ใบแจ้งซ่อมยังไม่เสร็จสิ้น' }), {
          status: 400,
          headers: jsonHeaders,
        })
      }
      if (body.type === 'repair_approve' && !approvedStatuses.has(status)) {
        return new Response(JSON.stringify({ ok: false, error: 'ใบแจ้งซ่อมยังไม่อยู่ในสถานะที่อนุมัติได้' }), {
          status: 400,
          headers: jsonHeaders,
        })
      }
      if (auth && !hasMenuWritePermission(auth, ['workorders'])) {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden: work-order write permission required' }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
      const res = await dispatchServerRepairNotification(
        db,
        env,
        body.type === 'repair_approve' ? 'approve' : 'complete',
        verifiedRecord
      )
      return new Response(JSON.stringify(sanitizeLineNotifyResult(res)), {
        status: res.ok ? 200 : (res.skipped ? 200 : 400),
        headers: jsonHeaders,
      })
    }

    // All internal notification modes require an authenticated non-viewer token
    let auth = await verifyAuthToken(env, getBearerToken(request))
    if (auth) {
      auth = await resolveLiveAuthUser(db, auth)
    }
    if (!auth || auth._inactive) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }), {
        status: 401,
        headers: jsonHeaders,
      })
    }
    if (auth.role === 'viewer') {
      return new Response(JSON.stringify({ ok: false, error: 'Forbidden: viewer role cannot send notifications' }), {
        status: 403,
        headers: jsonHeaders,
      })
    }

    if (body.type === 'pm_report' || body.type === 'center_check') {
      const pmActions = Array.isArray(auth.permissions?.pm) ? auth.permissions.pm : []
      const canSendPm = auth.role === 'admin' || pmActions.includes('add') || pmActions.includes('edit')
      if (!canSendPm) {
        return new Response(JSON.stringify({ ok: false, error: 'Forbidden: PM write permission required' }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
      const verifiedPmRecord = await resolvePmRecord(db, body.record || body.request || body.data || {}, body.type)
      if (!verifiedPmRecord) {
        return new Response(JSON.stringify({ ok: false, error: 'ไม่พบข้อมูล PM ในระบบ' }), {
          status: 404,
          headers: jsonHeaders,
        })
      }
      const res = await dispatchServerPMNotification(db, env, verifiedPmRecord)
      return new Response(JSON.stringify(sanitizeLineNotifyResult(res)), {
        status: res.ok ? 200 : (res.skipped ? 200 : 400),
        headers: jsonHeaders,
      })
    }

    const {
      token,         // LINE Channel Access Token
      targetId,      // Group ID, Room ID, or User ID
      messages,      // Array of LINE Message Objects (Flex / Text)
      type = 'flex', // 'flex' | 'text' | 'notify'
      notifyToken,   // For legacy LINE Notify fallback
      textMessage,   // Text string for LINE Notify or simple message
    } = body
    let effectiveNotifyText = textMessage

    if (['flex', 'messaging', 'text'].includes(type) && auth.role !== 'admin') {
      // A21 Option 1: block arbitrary client-supplied LINE content for non-admins;
      // non-admin flows must use server-validated event types.
      return new Response(JSON.stringify({
        ok: false,
        error: 'Forbidden: arbitrary LINE content relay requires admin role',
      }), {
        status: 403,
        headers: jsonHeaders,
      })
    }

    // The org LINE Notify token is server-side only. Non-admins may use
    // `notify` with their own token. Without a token, only a server-validated
    // work-order assignment event may use the org token, and the text is built
    // from the live workorders row (never from client-supplied text).
    if (type === 'notify' && auth.role !== 'admin' && !String(notifyToken || '').trim()) {
      const event = String(body.event || '').trim()
      const jobId = String(body.jobId || '').trim()
      const isAssignmentEvent = event === 'workorder_assigned' || event === 'interruption_assigned'
      if (!isAssignmentEvent || !jobId) {
        return new Response(JSON.stringify({
          ok: false,
          error: 'Forbidden: LINE Notify with the organization token requires admin, an explicit token, or a validated assignment event',
        }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
      if (!db) {
        return new Response(JSON.stringify({ ok: false, error: 'D1 Database binding not configured' }), {
          status: 500,
          headers: jsonHeaders,
        })
      }
      const job = await db
        .prepare('SELECT * FROM workorders WHERE id = ? OR WO_ID = ? LIMIT 1')
        .bind(jobId, jobId)
        .first()
      if (!job) {
        return new Response(JSON.stringify({ ok: false, error: 'ไม่พบใบสั่งงานในระบบ' }), {
          status: 404,
          headers: jsonHeaders,
        })
      }
      const workorderActions = Array.isArray(auth.permissions?.workorders) ? auth.permissions.workorders : []
      const canNotifyWorkorder = workorderActions.includes('add') || workorderActions.includes('edit')
      if (!canNotifyWorkorder) {
        return new Response(JSON.stringify({
          ok: false,
          error: 'Forbidden: work-order write permission required',
        }), {
          status: 403,
          headers: jsonHeaders,
        })
      }
      effectiveNotifyText = [
        '📋 [ใบสั่งงานใหม่ - ได้รับมอบหมาย]',
        `เลขที่: ${job.WO_ID || job.id || jobId}`,
        `เครื่อง: ${job.MC || '-'}`,
        `ช่างผู้รับผิดชอบ: ${job.Tech || '-'}`,
        `รายละเอียด: ${String(job.Problem || job.Detail || '').slice(0, 500)}`,
      ].join('\n')
    }

    let activeToken = token || env.LINE_CHANNEL_ACCESS_TOKEN
    let activeNotifyToken = notifyToken || env.LINE_NOTIFY_TOKEN

    // Fallback: Read token from D1 appconfigs ('line_settings') if not passed by client or env
    if ((!activeToken && (type === 'flex' || type === 'messaging' || type === 'text')) || (!activeNotifyToken && type === 'notify')) {
      const db = env?.DB || env?.textileops_db
      if (db) {
        try {
          const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
          if (row?.value) {
            const parsed = JSON.parse(row.value)
            if (!activeToken && parsed.channel_access_token) {
              activeToken = parsed.channel_access_token
            }
            if (!activeNotifyToken && parsed.notify_token) {
              activeNotifyToken = parsed.notify_token
            }
          }
        } catch {}
      }
    }

    // ── Mode 1: LINE Messaging API (Flex Message & Text to Group/User) ──
    if (type === 'flex' || type === 'messaging' || type === 'text') {
      if (!activeToken) {
        return new Response(
          JSON.stringify({ ok: false, error: 'ยังไม่ได้ระบุ LINE Channel Access Token' }),
          { status: 400, headers: jsonHeaders }
        )
      }
      if (!targetId) {
        return new Response(
          JSON.stringify({ ok: false, error: 'ยังไม่ได้ระบุ LINE Target ID (Group ID หรือ User ID)' }),
          { status: 400, headers: jsonHeaders }
        )
      }

      let payloadMessages = []
      if (Array.isArray(messages) && messages.length > 0) {
        payloadMessages = messages
      } else if (messages && typeof messages === 'object') {
        payloadMessages = [messages]
      } else if (textMessage) {
        payloadMessages = [{ type: 'text', text: textMessage }]
      } else {
        return new Response(
          JSON.stringify({ ok: false, error: 'ไม่มีเนื้อหาข้อความสำหรับส่ง (Empty message)' }),
          { status: 400, headers: jsonHeaders }
        )
      }

      const payload = {
        to: targetId,
        messages: payloadMessages,
      }

      const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${activeToken.trim()}`,
        },
        body: JSON.stringify(payload),
      })

      const responseText = await lineRes.text()
      let lineJson = {}
      try {
        lineJson = JSON.parse(responseText)
      } catch {}

      if (!lineRes.ok) {
        const errorMsg =
          lineJson.message ||
          lineJson.details?.[0]?.message ||
          responseText ||
          'LINE Push API Failed'
        return new Response(
          JSON.stringify({
            ok: false,
            error: errorMsg,
            details: lineJson,
          }),
          { status: lineRes.status, headers: jsonHeaders }
        )
      }

      return new Response(
        JSON.stringify({
          ok: true,
          provider: 'line_messaging_api',
          sentAt: new Date().toISOString(),
          details: lineJson,
        }),
        { status: 200, headers: jsonHeaders }
      )
    }

    // ── Mode 2: LINE Notify (Fallback) ──
    if (type === 'notify') {
      if (!activeNotifyToken) {
        return new Response(
          JSON.stringify({ ok: false, error: 'ยังไม่ได้ระบุ LINE Notify Token' }),
          { status: 400, headers: jsonHeaders }
        )
      }

      const params = new URLSearchParams()
      params.append('message', effectiveNotifyText || '🔔 แจ้งเตือนจาก TextileOps CMMS')

      const notifyRes = await fetch('https://notify-api.line.me/api/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Authorization': `Bearer ${activeNotifyToken.trim()}`,
        },
        body: params.toString(),
      })

      const nJson = await notifyRes.json().catch(() => ({}))
      if (!notifyRes.ok) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: nJson.message || 'LINE Notify API Failed',
            details: nJson,
          }),
          { status: notifyRes.status, headers: jsonHeaders }
        )
      }

      return new Response(
        JSON.stringify({
          ok: true,
          provider: 'line_notify',
          sentAt: new Date().toISOString(),
          details: nJson,
        }),
        { status: 200, headers: jsonHeaders }
      )
    }

    return new Response(
      JSON.stringify({ ok: false, error: 'ประเภทการแจ้งเตือนไม่ถูกต้อง (Invalid notification type)' }),
      { status: 400, headers: jsonHeaders }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ ok: false, error: error.message || 'Internal Cloudflare Pages Function Error' }),
      { status: 500, headers: jsonHeaders }
    )
  }
}
