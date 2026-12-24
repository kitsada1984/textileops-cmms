// functions/api/public-action.js
// Dedicated server-side endpoint for Public Action Links on /repair/:serial (ADR-0018).
// Keeps /api/d1/query locked down for anonymous SELECT/UPDATE on repair_requests,
// spare_needle_requests, needle_sets, and needle_history_logs.

import { corsHeaders, jsonResponse } from './_auth.js'
import {
  enforcePublicRepairRateLimit,
  enforcePublicSpareRateLimit,
} from './d1/rateLimit.js'
import {
  dispatchServerRepairNotification,
  dispatchServerSpareNeedleNotification,
} from './line-dispatch.js'

const APPROVED_REPAIR_STATUSES = ['APPROVED', 'IN_PROGRESS', 'WAITING_TECH', 'WAIT_PARTS', 'WAITING_PARTS', 'อนุมัติแล้ว']

function getDb(env) {
  return env?.DB || env?.textileops_db
}

function formatPublicLinkActor(name) {
  const clean = String(name || '').trim().slice(0, 120)
  if (!clean) return ''
  return clean.includes('public_link') ? clean : `${clean} (public_link)`
}

function minimizeRepairRow(row) {
  if (!row) return null
  return {
    id: row.id,
    request_no: row.request_no || row.id,
    cylinder_serial: row.cylinder_serial || '',
    cylinder_location: row.cylinder_location || '',
    cylinder_standard: row.cylinder_standard || '',
    problem_description: row.problem_description || '',
    reported_by: row.reported_by || '',
    status: row.status || '',
    technician_name: row.technician_name || '',
    approval_notes: row.approval_notes || '',
    approved_at: row.approved_at || null,
    approved_by: row.approved_by || '',
    repair_details: row.repair_details || '',
    parts_used: row.parts_used || '',
    completed_at: row.completed_at || null,
    completed_by: row.completed_by || '',
    machine_mc: row.machine_mc || '',
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  }
}

function parseJsonSafe(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function minimizeSpareRow(row) {
  if (!row) return null
  return {
    id: row.id,
    request_no: row.request_no || row.id,
    machine_mc: row.machine_mc || '',
    cylinder_serial: row.cylinder_serial || '',
    gauge: row.gauge || '',
    technician_name: row.technician_name || '',
    shift: row.shift || '',
    tracks_requested: parseJsonSafe(row.tracks_requested, {}),
    request_comment: row.request_comment || '',
    status: row.status || '',
    issued_items: parseJsonSafe(row.issued_items, []),
    issuer_name: row.issuer_name || '',
    issuer_comment: row.issuer_comment || '',
    prepared_at: row.prepared_at || null,
    acknowledged_at: row.acknowledged_at || null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  }
}

function isOffSystemItem(item) {
  return Boolean(
    item?.isOffSystem ||
    item?.sourceType === 'OFF_SYSTEM' ||
    item?.setId === 'OFF_SYSTEM' ||
    item?.isTrackAuto ||
    item?.sourceType === 'TRACK_AUTO' ||
    item?.setId === 'TRACK_AUTO' ||
    !String(item?.setId || item?.set_id || '').trim()
  )
}

async function getAppConfigJson(db, key) {
  try {
    const row = await db.prepare('SELECT value FROM appconfigs WHERE key = ? LIMIT 1').bind(key).first()
    if (!row?.value) return null
    return typeof row.value === 'string' ? JSON.parse(row.value) : row.value
  } catch (err) {
    console.warn(`[public-action] Failed to load appconfig "${key}":`, err?.message || err)
    return null
  }
}

function parseTechNameList(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v?.name || v?.Name || v || '').trim()).filter(Boolean)
  }
  const str = String(raw).trim()
  if (!str) return []
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str)
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v?.name || v?.Name || v || '').trim()).filter(Boolean)
      }
    } catch {}
  }
  return str.split(/[,;/]+/).map((s) => s.trim()).filter(Boolean)
}

function isActiveTechEntry(entry) {
  if (!entry || typeof entry !== 'object') return false
  const st = String(entry.Status || entry.status || 'active').trim().toLowerCase()
  return st !== 'inactive' && st !== 'disabled' && st !== 'resigned' && st !== 'ลาออก' && entry.is_active !== false
}

async function computePublicTechnicians(db, excludeRepairId = '') {
  const names = new Set()
  const addName = (raw) => {
    const clean = String(raw || '').trim()
    if (clean) names.add(clean)
  }

  try {
    const reg = await getAppConfigJson(db, 'technicians')
    if (Array.isArray(reg)) {
      for (const t of reg) {
        if (isActiveTechEntry(t)) addName(t.Name || t.name)
      }
    }
  } catch (err) {
    console.warn('[public-action] Failed to load technicians registry:', err?.message || err)
  }
  for (const cfgKey of ['telegram_settings', 'line_settings']) {
    try {
      const cfg = await getAppConfigJson(db, cfgKey)
      if (Array.isArray(cfg?.technicians)) {
        for (const t of cfg.technicians) addName(t?.name || t?.Name)
      }
    } catch (err) {
      console.warn(`[public-action] Failed to read technicians from "${cfgKey}":`, err?.message || err)
    }
  }

  const busyMap = new Map()
  try {
    const woRes = await db
      .prepare(
        `SELECT id, WO_ID, MC, Tech, Status
         FROM workorders
         WHERE UPPER(TRIM(COALESCE(Status, ''))) NOT IN ('COMPLETED', 'CANCELLED', 'เสร็จสิ้น', 'ยกเลิก', 'DELETED')
         LIMIT 200`
      )
      .all()
    for (const w of Array.isArray(woRes?.results) ? woRes.results : []) {
      const techNames = [...new Set(parseTechNameList(w.Tech))]
      for (const name of techNames) {
        addName(name)
        if (!busyMap.has(name)) {
          busyMap.set(name, {
            isBusy: true,
            machineMc: w.MC || null,
            jobId: w.WO_ID || w.id || null,
            refId: w.id || w.WO_ID || null,
            source: 'WORK_ORDER',
          })
        }
      }
    }
  } catch (err) {
    console.warn('[public-action] Failed to query active workorders:', err?.message || err)
  }

  try {
    const rrRes = await db
      .prepare(
        `SELECT id, request_no, machine_mc, technician_name, status
         FROM repair_requests
         WHERE id != ?
           AND UPPER(TRIM(COALESCE(status, ''))) IN ('APPROVED', 'IN_PROGRESS', 'WAITING_TECH', 'WAIT_PARTS', 'WAITING_PARTS', 'อนุมัติแล้ว')
         LIMIT 200`
      )
      .bind(String(excludeRepairId || ''))
      .all()
    for (const r of Array.isArray(rrRes?.results) ? rrRes.results : []) {
      for (const name of parseTechNameList(r.technician_name)) {
        addName(name)
        if (!busyMap.has(name)) {
          busyMap.set(name, {
            isBusy: true,
            machineMc: r.machine_mc || null,
            jobId: r.request_no || r.id || null,
            refId: r.id || r.request_no || null,
            source: 'REPAIR_REQUEST',
          })
        }
      }
    }
  } catch (err) {
    console.warn('[public-action] Failed to query active repair_requests:', err?.message || err)
  }

  return Array.from(names)
    .map((name) => {
      const info = busyMap.get(name)
      return {
        name,
        chat_id: '',
        isBusy: Boolean(info?.isBusy),
        machineMc: info?.machineMc || null,
        jobId: info?.jobId || null,
        refId: info?.refId || null,
        source: info?.source || null,
      }
    })
    .sort((a, b) => {
      if (a.isBusy && !b.isBusy) return -1
      if (!a.isBusy && b.isBusy) return 1
      return a.name.localeCompare(b.name, 'th')
    })
}

async function resolvePublicActorName(db, role) {
  const lineCfg = await getAppConfigJson(db, 'line_settings')
  if (role === 'needle_keeper') {
    const keeper = lineCfg?.needle_keepers?.find((e) => String(e?.name || '').trim())?.name
    return keeper ? String(keeper).trim() : 'สโตร์เข็ม'
  }
  const sup = lineCfg?.supervisors?.find((e) => String(e?.name || '').trim())?.name
  return sup ? String(sup).trim() : 'หัวหน้าช่าง'
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestGet(context) {
  const { request, env } = context
  const db = getDb(env)
  const jr = (data, status) => jsonResponse(data, status, request)
  if (!db) return jr({ ok: false, error: 'ไม่พบการเชื่อมต่อฐานข้อมูล D1' }, 500)

  const url = new URL(request.url)
  const kind = String(url.searchParams.get('kind') || '').trim().toLowerCase()
  const id = String(url.searchParams.get('id') || '').trim()
  if (!id || (kind !== 'repair' && kind !== 'spare')) {
    return jr({ ok: false, error: 'ต้องระบุ kind (repair/spare) และ id' }, 400)
  }

  const limited = kind === 'repair'
    ? await enforcePublicRepairRateLimit({
        context,
        request,
        env,
        db,
        policy: { scope: 'public_repair_action', limit: 60, windowSeconds: 600 },
      })
    : await enforcePublicSpareRateLimit({
        context,
        request,
        env,
        db,
        policy: { scope: 'public_spare_action', limit: 60, windowSeconds: 600 },
      })
  if (limited) return limited

  if (kind === 'repair') {
    const row = await db
      .prepare('SELECT * FROM repair_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
    if (!row) return jr({ ok: false, error: 'ไม่พบใบแจ้งซ่อมในระบบ' }, 404)
    let technicians = []
    if (String(row.status || '').trim().toUpperCase() === 'PENDING') {
      technicians = await computePublicTechnicians(db, row.id)
    }
    return jr({ ok: true, data: minimizeRepairRow(row), technicians }, 200)
  }

  const row = await db
    .prepare('SELECT * FROM spare_needle_requests WHERE id = ? OR request_no = ? LIMIT 1')
    .bind(id, id)
    .first()
  if (!row) return jr({ ok: false, error: 'ไม่พบใบเบิกเข็มในระบบ' }, 404)

  let needleSets = []
  let trackNeedleConfig = null
  if (String(row.status || '').trim().toUpperCase() === 'PENDING') {
    const setsRes = await db
      .prepare(
        'SELECT id, Set_ID, Machine_Type, Gauge, Brand, Needle_Model, Grade, Status, Quantity, Location FROM needle_sets WHERE COALESCE(Quantity, 0) > 0 ORDER BY Gauge, Brand, Needle_Model'
      )
      .all()
    needleSets = Array.isArray(setsRes?.results) ? setsRes.results : []
    trackNeedleConfig = await getAppConfigJson(db, 'track_needle_config')
  }

  return jr({ ok: true, data: minimizeSpareRow(row), needleSets, trackNeedleConfig }, 200)
}

export async function onRequestPost(context) {
  const { request, env } = context
  const db = getDb(env)
  const jr = (data, status) => jsonResponse(data, status, request)
  if (!db) return jr({ ok: false, error: 'ไม่พบการเชื่อมต่อฐานข้อมูล D1' }, 500)

  let body = {}
  try {
    body = await request.json()
  } catch {
    return jr({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const action = String(body?.action || '').trim().toLowerCase()
  const id = String(body?.id || '').trim()
  let actorName = String(body?.actorName || '').trim()

  if (!action || !id) {
    return jr({ ok: false, error: 'ต้องระบุ action และ id' }, 400)
  }

  const isRepair = action === 'repair_approve' || action === 'repair_reject' || action === 'repair_complete'
  const isSpare = action === 'spare_prepare' || action === 'spare_ack'
  if (!isRepair && !isSpare) {
    return jr({ ok: false, error: 'ไม่รู้จัก action ที่ระบุ' }, 400)
  }

  const actorOptional = action === 'repair_approve' || action === 'repair_reject' || action === 'spare_prepare'
  if (!actorName && !actorOptional) {
    return jr({ ok: false, error: 'กรุณาระบุชื่อผู้ทำรายการก่อนกดบันทึก' }, 400)
  }

  const limited = isRepair
    ? await enforcePublicRepairRateLimit({
        context,
        request,
        env,
        db,
        policy: { scope: 'public_repair_action', limit: 60, windowSeconds: 600 },
      })
    : await enforcePublicSpareRateLimit({
        context,
        request,
        env,
        db,
        policy: { scope: 'public_spare_action', limit: 60, windowSeconds: 600 },
      })
  if (limited) return limited

  if (!actorName) {
    actorName = await resolvePublicActorName(db, action === 'spare_prepare' ? 'needle_keeper' : 'supervisor')
  }

  const nowIso = new Date().toISOString()
  const actorWithChannel = formatPublicLinkActor(actorName)
  const origin = new URL(request.url).origin

  // ── Repair: Reject (PENDING -> REJECTED) ──
  if (action === 'repair_reject') {
    const technicianName = String(body?.technicianName || '').trim().slice(0, 120)
    const approvalNotes = String(body?.approvalNotes || '').trim().slice(0, 1000)

    const existing = await db
      .prepare('SELECT * FROM repair_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
    if (!existing) return jr({ ok: false, error: 'ไม่พบใบแจ้งซ่อมในระบบ' }, 404)

    const upd = await db
      .prepare(
        `UPDATE repair_requests
         SET status = 'REJECTED',
             technician_name = ?,
             approval_notes = ?,
             approved_by = ?,
             approved_at = ?,
             updated_at = ?
         WHERE id = ? AND UPPER(TRIM(COALESCE(status, ''))) = 'PENDING'`
      )
      .bind(technicianName, approvalNotes, actorWithChannel, nowIso, nowIso, existing.id)
      .run()

    if (!upd?.meta?.changes) {
      return jr({ ok: false, error: 'ใบแจ้งซ่อมนี้ถูกอนุมัติหรือดำเนินการไปแล้ว' }, 409)
    }

    const updated = {
      ...existing,
      status: 'REJECTED',
      technician_name: technicianName,
      approval_notes: approvalNotes,
      approved_by: actorWithChannel,
      approved_at: nowIso,
      updated_at: nowIso,
    }
    return jr({ ok: true, data: { ...minimizeRepairRow(updated), server_notified: false } }, 200)
  }

  // ── Repair: Approve (PENDING -> APPROVED) ──
  if (action === 'repair_approve') {
    const technicianName = String(body?.technicianName || '').trim().slice(0, 120)
    const approvalNotes = String(body?.approvalNotes || '').trim().slice(0, 1000)
    if (!technicianName) {
      return jr({ ok: false, error: 'กรุณาเลือกหรือระบุชื่อช่างผู้รับผิดชอบ' }, 400)
    }

    const existing = await db
      .prepare('SELECT * FROM repair_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
    if (!existing) return jr({ ok: false, error: 'ไม่พบใบแจ้งซ่อมในระบบ' }, 404)

    const upd = await db
      .prepare(
        `UPDATE repair_requests
         SET status = 'APPROVED',
             technician_name = ?,
             approval_notes = ?,
             approved_by = ?,
             approved_at = ?,
             updated_at = ?
         WHERE id = ? AND UPPER(TRIM(COALESCE(status, ''))) = 'PENDING'`
      )
      .bind(technicianName, approvalNotes, actorWithChannel, nowIso, nowIso, existing.id)
      .run()

    if (!upd?.meta?.changes) {
      return jr({ ok: false, error: 'ใบแจ้งซ่อมนี้ถูกอนุมัติหรือดำเนินการไปแล้ว' }, 409)
    }

    const updated = {
      ...existing,
      status: 'APPROVED',
      technician_name: technicianName,
      approval_notes: approvalNotes,
      approved_by: actorWithChannel,
      approved_at: nowIso,
      updated_at: nowIso,
    }

    // BH-1: When approving by pulling a busy technician, remove them from their
    // active source job and pause that job as WAITING_TECH ("รอช่าง") automatically
    // if no technicians remain assigned.
    let interrupted = null
    const intInfo = body?.interrupt && typeof body.interrupt === 'object' ? body.interrupt : null
    const intSource = String(intInfo?.source || '').trim().toUpperCase()
    const intTargetId = String(intInfo?.refId || intInfo?.jobId || '').trim()
    if (intTargetId && (intSource === 'WORK_ORDER' || intSource === 'REPAIR_REQUEST')) {
      const taskTitle = `[งานแทรก] ${existing.machine_mc ? `${existing.machine_mc}: ` : ''}แจ้งซ่อม ${existing.request_no || existing.id}`
      if (intSource === 'WORK_ORDER') {
        const liveWo = await db
          .prepare('SELECT id, WO_ID, MC, Tech, Status, Comment FROM workorders WHERE id = ? OR WO_ID = ? LIMIT 1')
          .bind(intTargetId, String(intInfo?.jobId || intTargetId))
          .first()
        const woStatus = String(liveWo?.Status || '').trim().toUpperCase()
        const isWoActive = liveWo && !['COMPLETED', 'CANCELLED', 'เสร็จสิ้น', 'ยกเลิก', 'DELETED'].includes(woStatus)
        if (isWoActive) {
          const originalTechs = parseTechNameList(liveWo.Tech)
          if (originalTechs.includes(technicianName)) {
            const remainingTechs = originalTechs.filter((n) => n !== technicianName)
            const noTechRemaining = remainingTechs.length === 0
            const nextStatus = noTechRemaining ? 'WAITING_TECH' : (liveWo.Status || 'IN_PROGRESS')
            const meta = parseJsonSafe(liveWo.Comment, {})
            const safeMeta = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {}
            const prevLogs = Array.isArray(safeMeta.interruption_logs) ? safeMeta.interruption_logs : []
            const entry = {
              id: `INT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
              task_name: taskTitle,
              technicians: [technicianName],
              pulled_techs: [technicianName],
              original_technicians: originalTechs,
              remaining_technicians: remainingTechs,
              no_tech_remaining: noTechRemaining,
              start_time: nowIso,
              end_time: null,
              is_active: true,
              status: 'PENDING_ACCEPT',
              created_by: actorWithChannel,
              target_req_id: existing.id || existing.request_no || null,
              target_mc: existing.machine_mc || null,
              target_job_type: 'REPAIR',
            }
            const nextComment = JSON.stringify({ ...safeMeta, interruption_logs: [...prevLogs, entry] })
            await db
              .prepare('UPDATE workorders SET Status = ?, Tech = ?, Comment = ?, updated_at = ? WHERE id = ?')
              .bind(nextStatus, remainingTechs.join(', '), nextComment, nowIso, liveWo.id)
              .run()
            interrupted = { source: 'WORK_ORDER', id: liveWo.id, status: nextStatus, no_tech_remaining: noTechRemaining }
          }
        }
      } else {
        const liveRr = await db
          .prepare('SELECT id, request_no, machine_mc, technician_name, status FROM repair_requests WHERE id = ? OR request_no = ? LIMIT 1')
          .bind(intTargetId, String(intInfo?.jobId || intTargetId))
          .first()
        const rrStatus = String(liveRr?.status || '').trim().toUpperCase()
        const isRrActive = liveRr && liveRr.id !== existing.id && !['COMPLETED', 'CANCELLED', 'REJECTED', 'PENDING', 'เสร็จสิ้น', 'ยกเลิก'].includes(rrStatus)
        if (isRrActive) {
          const originalTechs = parseTechNameList(liveRr.technician_name)
          if (originalTechs.includes(technicianName)) {
            const remainingTechs = originalTechs.filter((n) => n !== technicianName)
            const noTechRemaining = remainingTechs.length === 0
            const nextStatus = noTechRemaining ? 'WAITING_TECH' : (liveRr.status || 'APPROVED')
            await db
              .prepare('UPDATE repair_requests SET status = ?, technician_name = ?, updated_at = ? WHERE id = ?')
              .bind(nextStatus, remainingTechs.join(', '), nowIso, liveRr.id)
              .run()
            interrupted = { source: 'REPAIR_REQUEST', id: liveRr.id, status: nextStatus, no_tech_remaining: noTechRemaining }
          }
        }
      }
    }

    let serverNotified = false
    try {
      const notifyRes = await dispatchServerRepairNotification(db, env, 'approve', updated)
      serverNotified = Boolean(notifyRes?.ok)
    } catch (err) {
      console.warn('[public-action] repair_approve LINE notify failed:', err?.message || err)
    }
    return jr({ ok: true, data: { ...minimizeRepairRow(updated), server_notified: serverNotified }, interrupted }, 200)
  }

  // ── Repair: Complete (APPROVED/active -> COMPLETED) ──
  if (action === 'repair_complete') {
    const repairDetails = String(body?.repairDetails || '').trim().slice(0, 2000)
    const partsUsed = String(body?.partsUsed || '').trim().slice(0, 1000)
    if (!repairDetails) {
      return jr({ ok: false, error: 'กรุณาระบุรายละเอียดวิธีแก้ไข' }, 400)
    }

    const existing = await db
      .prepare('SELECT * FROM repair_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
    if (!existing) return jr({ ok: false, error: 'ไม่พบใบแจ้งซ่อมในระบบ' }, 404)

    const placeholders = APPROVED_REPAIR_STATUSES.map(() => '?').join(', ')
    const upd = await db
      .prepare(
        `UPDATE repair_requests
         SET status = 'COMPLETED',
             repair_details = ?,
             parts_used = ?,
             completed_by = ?,
             completed_at = ?,
             updated_at = ?
         WHERE id = ? AND UPPER(TRIM(COALESCE(status, ''))) IN (${placeholders})`
      )
      .bind(repairDetails, partsUsed, actorWithChannel, nowIso, nowIso, existing.id, ...APPROVED_REPAIR_STATUSES)
      .run()

    if (!upd?.meta?.changes) {
      return jr({ ok: false, error: 'ใบแจ้งซ่อมนี้ยังไม่ได้รับอนุมัติหรือปิดงานไปแล้ว' }, 409)
    }

    const updated = {
      ...existing,
      status: 'COMPLETED',
      repair_details: repairDetails,
      parts_used: partsUsed,
      completed_by: actorWithChannel,
      completed_at: nowIso,
      updated_at: nowIso,
    }

    // Automatically close active interruption entries linked to this completed
    // repair and return the pulled technician(s) to the central pool (do NOT
    // re-attach them to the paused source workorder).
    try {
      const targetIds = new Set([existing.id, existing.request_no].filter(Boolean).map((v) => String(v)))
      const woRes = await db
        .prepare("SELECT id, Comment FROM workorders WHERE Comment LIKE '%interruption_logs%' LIMIT 200")
        .all()
      for (const wo of Array.isArray(woRes?.results) ? woRes.results : []) {
        const meta = parseJsonSafe(wo?.Comment, null)
        if (!meta || typeof meta !== 'object' || !Array.isArray(meta.interruption_logs)) continue
        let changed = false
        const nextLogs = meta.interruption_logs.map((entry) => {
          if (!entry || !entry.is_active || entry.end_time) return entry
          if (!entry.target_req_id || !targetIds.has(String(entry.target_req_id))) return entry
          changed = true
          const startMs = Date.parse(entry.start_time || '')
          const endMs = Date.parse(nowIso)
          const durationMinutes = Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(0, Math.round((endMs - startMs) / 60_000))
            : 0
          return {
            ...entry,
            is_active: false,
            end_time: nowIso,
            duration_minutes: durationMinutes,
            duration_hours: Math.round((durationMinutes / 60) * 100) / 100,
            return_mode: 'POOL',
            returned_to_pool: true,
            auto_closed_by_repair: existing.request_no || existing.id,
          }
        })
        if (changed) {
          await db
            .prepare('UPDATE workorders SET Comment = ?, updated_at = ? WHERE id = ?')
            .bind(JSON.stringify({ ...meta, interruption_logs: nextLogs }), nowIso, wo.id)
            .run()
        }
      }
    } catch (err) {
      console.warn('[public-action] auto-close interruption to pool failed:', err?.message || err)
    }

    let serverNotified = false
    try {
      const notifyRes = await dispatchServerRepairNotification(db, env, 'complete', updated)
      serverNotified = Boolean(notifyRes?.ok)
    } catch (err) {
      console.warn('[public-action] repair_complete LINE notify failed:', err?.message || err)
    }
    return jr({ ok: true, data: { ...minimizeRepairRow(updated), server_notified: serverNotified } }, 200)
  }

  // ── Spare Needle: Prepare (PENDING -> PREPARED + atomic stock deduction) ──
  if (action === 'spare_prepare') {
    const rawItems = Array.isArray(body?.issuedItems) ? body.issuedItems : []
    const issuerComment = String(body?.issuerComment || '').trim().slice(0, 1000)
    const issuedItems = rawItems
      .map((item) => ({
        ...item,
        quantity: Number(item?.quantity) || 0,
      }))
      .filter((item) => item.quantity > 0)

    if (issuedItems.length === 0) {
      return jr({ ok: false, error: 'กรุณาระบุรายการเข็มที่จัดเตรียมอย่างน้อย 1 รายการ' }, 400)
    }

    const existing = await db
      .prepare('SELECT * FROM spare_needle_requests WHERE id = ? OR request_no = ? LIMIT 1')
      .bind(id, id)
      .first()
    if (!existing) return jr({ ok: false, error: 'ไม่พบใบเบิกเข็มในระบบ' }, 404)
    if (String(existing.status || '').trim().toUpperCase() !== 'PENDING') {
      return jr({ ok: false, error: 'ใบเบิกเข็มนี้ถูกจัดเตรียมหรือปิดงานไปแล้ว' }, 409)
    }

    const appliedDeductions = []
    const rollbackDeductions = async () => {
      for (const prev of appliedDeductions) {
        await db
          .prepare('UPDATE needle_sets SET Quantity = Quantity + ?, updated_at = ? WHERE id = ?')
          .bind(prev.qty, nowIso, prev.id)
          .run()
      }
    }
    const trackAutoLogs = []
    for (const item of issuedItems) {
      if (isOffSystemItem(item)) {
        if (item?.isTrackAuto || item?.sourceType === 'TRACK_AUTO' || item?.setId === 'TRACK_AUTO') {
          trackAutoLogs.push({
            setId: String(item.needleCode || item.setId || 'TRACK_AUTO'),
            qty: Math.floor(Number(item.quantity) || 0),
            grade: item.grade || 'เกรด B',
            trackLabel: item.trackLabel || 'Spare',
          })
        }
        continue
      }
      const setId = String(item.setId || item.set_id || '').trim()
      const qty = Math.floor(Number(item.quantity) || 0)
      if (!setId || qty <= 0) continue

      const liveSet = await db
        .prepare('SELECT id, Set_ID, Quantity, Grade FROM needle_sets WHERE id = ? OR Set_ID = ? LIMIT 1')
        .bind(setId, setId)
        .first()
      if (!liveSet) {
        await rollbackDeductions()
        return jr({ ok: false, error: `ไม่พบชุดเข็ม ${setId} ในสต็อก` }, 409)
      }

      const deduct = await db
        .prepare(
          `UPDATE needle_sets
           SET Quantity = Quantity - ?, updated_at = ?
           WHERE id = ? AND COALESCE(Quantity, 0) >= ?`
        )
        .bind(qty, nowIso, liveSet.id, qty)
        .run()
      if (!deduct?.meta?.changes) {
        await rollbackDeductions()
        return jr({ ok: false, error: `จำนวนเข็ม ${liveSet.Set_ID || setId} ในสต็อกไม่เพียงพอ` }, 409)
      }
      appliedDeductions.push({ id: liveSet.id, setId: liveSet.Set_ID || liveSet.id, qty, balanceAfter: Number(liveSet.Quantity || 0) - qty, grade: item.grade || liveSet.Grade || '' })
    }

    const issuedJson = JSON.stringify(issuedItems)
    const upd = await db
      .prepare(
        `UPDATE spare_needle_requests
         SET status = 'PREPARED',
             issued_items = ?,
             issuer_name = ?,
             issuer_comment = ?,
             prepared_at = ?,
             updated_at = ?
         WHERE id = ? AND UPPER(TRIM(COALESCE(status, ''))) = 'PENDING'`
      )
      .bind(issuedJson, actorWithChannel, issuerComment, nowIso, nowIso, existing.id)
      .run()

    if (!upd?.meta?.changes) {
      await rollbackDeductions()
      return jr({ ok: false, error: 'ใบเบิกเข็มนี้ถูกจัดเตรียมไปแล้ว' }, 409)
    }

    for (const d of [...appliedDeductions, ...trackAutoLogs.map((t) => ({ ...t, balanceAfter: 0 }))]) {
      const logId = `NL-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
      try {
        await db
          .prepare(
            `INSERT INTO needle_history_logs
             (id, Log_ID, Set_ID, Action_Type, Old_Grade, New_Grade, Quantity, Date_Action, Technician, Remarks, Target_Machine, Qty_Change, Balance_After, Stock_Detail, created_at)
             VALUES (?, ?, ?, 'ISSUE_SPARE', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SPARE', ?)`
          )
          .bind(
            logId,
            logId,
            d.setId,
            d.grade,
            d.grade,
            d.qty,
            nowIso.slice(0, 10),
            actorWithChannel,
            `เบิกเข็ม Spare ใบเบิก ${existing.request_no || existing.id} (public_link)${issuerComment ? ` - ${issuerComment}` : ''}`,
            existing.machine_mc || '',
            `-${d.qty}`,
            d.balanceAfter,
            nowIso
          )
          .run()
      } catch (err) {
        console.warn('[public-action] spare_prepare needle_history_logs insert failed:', err?.message || err)
      }
    }

    const updated = {
      ...existing,
      status: 'PREPARED',
      issued_items: issuedJson,
      issuer_name: actorWithChannel,
      issuer_comment: issuerComment,
      prepared_at: nowIso,
      updated_at: nowIso,
    }
    let serverNotified = false
    try {
      const notifyRes = await dispatchServerSpareNeedleNotification(db, env, 'spare_needle_prepared', updated, origin)
      serverNotified = Boolean(notifyRes?.ok)
    } catch (err) {
      console.warn('[public-action] spare_prepare LINE notify failed:', err?.message || err)
    }
    return jr({ ok: true, data: { ...minimizeSpareRow(updated), server_notified: serverNotified } }, 200)
  }

  // ── Spare Needle: Acknowledge / Receive (PREPARED -> COMPLETED) ──
  const existing = await db
    .prepare('SELECT * FROM spare_needle_requests WHERE id = ? OR request_no = ? LIMIT 1')
    .bind(id, id)
    .first()
  if (!existing) return jr({ ok: false, error: 'ไม่พบใบเบิกเข็มในระบบ' }, 404)

  const upd = await db
    .prepare(
      `UPDATE spare_needle_requests
       SET status = 'COMPLETED',
           acknowledged_at = ?,
           updated_at = ?
       WHERE id = ? AND UPPER(TRIM(COALESCE(status, ''))) = 'PREPARED'`
    )
    .bind(nowIso, nowIso, existing.id)
    .run()

  if (!upd?.meta?.changes) {
    return jr({ ok: false, error: 'ใบเบิกเข็มนี้ยังไม่ได้จัดเตรียมหรือกดรับไปแล้ว' }, 409)
  }

  const updated = {
    ...existing,
    status: 'COMPLETED',
    acknowledged_at: nowIso,
    updated_at: nowIso,
  }
  let serverNotified = false
  try {
    const notifyRes = await dispatchServerSpareNeedleNotification(db, env, 'spare_needle_received', updated, origin)
    serverNotified = Boolean(notifyRes?.ok)
  } catch (err) {
    console.warn('[public-action] spare_ack LINE notify failed:', err?.message || err)
  }
  return jr({ ok: true, data: { ...minimizeSpareRow(updated), server_notified: serverNotified } }, 200)
}
