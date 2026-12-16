import { isDeletedRecord, parseAssignedTechList } from './workOrderNormalize'
import { isFinishedStatusValue } from '../../modules/repair/statusHistory'

/**
 * workOrderPendingMachines.js
 * Helper utilities for extracting, filtering, and normalizing pending tasks across all types
 * (Work Orders, Repair Requests, PM Plans) and managing technician pulling & pause logic.
 */

/**
 * Extracts and normalizes a single work order if pending; returns null if completed/cancelled/deleted.
 */
export function extractSingleWorkOrderPending(wo, excludeJobId = null) {
  if (!wo || isDeletedRecord(wo)) return null
  const id = String(wo.Job_ID || wo['Job ID'] || wo.id || '').trim()
  if (excludeJobId && id === String(excludeJobId).trim()) return null

  if (isFinishedStatusValue(wo.Status || wo.status)) return null

  const mc = String(wo.MC || wo.Machine_MC || wo.mc || '').trim()
  if (!mc) return null

  return {
    id: `wo-${id || Math.random().toString(36).slice(2)}`,
    refId: id || 'WO',
    source: 'WORK_ORDER',
    sourceLabel: 'ใบสั่งงาน',
    mc,
    ki: wo.KI || wo.ki || '',
    jobType: String(wo.JobType || wo.Job_Type || wo.job_type || 'REPAIR').toUpperCase(),
    status: wo.Status || wo.status || 'IN_PROGRESS',
    details: String(wo.Problem || wo.ProblemCause || wo.Details || wo.Comment || wo.comment || '').trim(),
    technicians: String(wo.Technicians || wo.Technician || wo.AssignedTech || wo.technician || wo.Tech || '').trim(),
    createdAt: wo.created_at || wo.StartDate || wo.DateStart || '',
    priority: wo.Priority || wo.priority || 'NORMAL',
    woId: wo.id || id,
    raw: wo,
  }
}

/**
 * Extracts and normalizes a single repair request if pending; returns null if completed/cancelled.
 */
export function extractSingleRepairRequestPending(req) {
  if (!req) return null
  const id = String(req.request_no || req.id || '').trim()
  if (isFinishedStatusValue(req.status || req.Status)) return null

  const mc = String(req.machine_mc || req.MC || '').trim()
  if (!mc) return null

  return {
    id: `req-${id || Math.random().toString(36).slice(2)}`,
    refId: id || 'REQ',
    source: 'REPAIR_REQUEST',
    sourceLabel: 'ใบแจ้งซ่อม',
    mc,
    ki: req.KI || req.ki || '',
    jobType: 'REPAIR',
    status: req.status || 'PENDING',
    details: String(req.problem_description || req.repair_details || '').trim(),
    technicians: String(req.technician_name || '').trim(),
    createdAt: req.created_at || '',
    priority: req.priority || 'NORMAL',
    reqId: req.id || req.request_no || id,
    cylinder_serial: req.cylinder_serial || '',
    raw: req,
  }
}

/**
 * Normalizes and extracts pending tasks from work orders and repair requests.
 * Excludes completed, cancelled, or deleted records, and optionally excludes the current job.
 */
export function extractPendingTasks({
  workOrders = [],
  repairRequests = [],
  excludeJobId = null,
} = {}) {
  const pendingItems = []
  const linkedRepairNoSet = new Set()
  const linkedRepairIdSet = new Set()

  if (Array.isArray(workOrders)) {
    workOrders.forEach((wo) => {
      if (!wo || isDeletedRecord(wo)) return
      const item = extractSingleWorkOrderPending(wo, excludeJobId)
      // A pending WO excluded only because it is the current job still owns its
      // linked repair request; finished WOs must not hide a pending RR.
      const pendingForLinks = item || (excludeJobId ? extractSingleWorkOrderPending(wo, null) : null)
      if (pendingForLinks) {
        const woIdRaw = String(wo.WO_ID || wo.Job_ID || wo['Job ID'] || '').toUpperCase()
        if (woIdRaw.startsWith('WO-RR')) {
          linkedRepairNoSet.add(woIdRaw.slice(3))
        }
        const commentStr = typeof wo.Comment === 'string' ? wo.Comment.trim() : ''
        if (commentStr.startsWith('{')) {
          try {
            const meta = JSON.parse(commentStr)
            if (meta?.request_no) linkedRepairNoSet.add(String(meta.request_no).trim().toUpperCase())
            if (meta?.req_id != null) linkedRepairIdSet.add(String(meta.req_id).trim())
          } catch {
            // Ignore parse errors
          }
        }
        if (item) pendingItems.push(item)
      }
    })
  }

  if (Array.isArray(repairRequests)) {
    repairRequests.forEach((req) => {
      const reqNo = String(req.request_no || '').trim().toUpperCase()
      const reqId = req.id != null ? String(req.id).trim() : ''
      if ((reqNo && linkedRepairNoSet.has(reqNo)) || (reqId && linkedRepairIdSet.has(reqId))) {
        // Skip duplicate pending ticket already accounted for by synced work order
        return
      }
      const item = extractSingleRepairRequestPending(req)
      if (item) pendingItems.push(item)
    })
  }

  // Sort by newest first
  return pendingItems.sort((a, b) => {
    const msA = Date.parse(a.createdAt || '')
    const msB = Date.parse(b.createdAt || '')
    return (Number.isFinite(msB) ? msB : 0) - (Number.isFinite(msA) ? msA : 0)
  })
}

/**
 * Filters pending tasks by search keyword and category/type filter.
 */
export function filterPendingTasks(tasks = [], search = '', typeFilter = 'ALL') {
  if (!Array.isArray(tasks)) return []
  const q = String(search || '').trim().toLowerCase()
  const tf = String(typeFilter || 'ALL').toUpperCase()

  return tasks.filter((item) => {
    // Type filter
    if (tf !== 'ALL') {
      if (tf === 'REPAIR' && item.jobType !== 'REPAIR') return false
      if (tf === 'PM' && item.jobType !== 'PM') return false
      if (tf === 'DESIGN' && item.jobType !== 'DESIGN') return false
      if (tf === 'SETUP' && item.jobType !== 'SETUP') return false
      if (tf === 'WAIT_PARTS') {
        const s = String(item.status || '').toUpperCase()
        if (!s.includes('PARTS') && !s.includes('อะไหล่')) return false
      }
    }

    // Search query matching machine, refId, details, technician
    if (!q) return true
    return (
      item.mc.toLowerCase().includes(q) ||
      item.refId.toLowerCase().includes(q) ||
      item.details.toLowerCase().includes(q) ||
      item.technicians.toLowerCase().includes(q) ||
      item.sourceLabel.toLowerCase().includes(q)
    )
  })
}

/**
 * Unwraps a pending repair task wrapper (`{ id: 'req-…', reqId, raw }`) into
 * the real repair row/identifier used by live reads and approve/update calls.
 * Raw repair rows pass through unchanged.
 */
export function resolvePendingRepairTarget(task) {
  if (!task || typeof task !== 'object') return null
  if (task.raw && typeof task.raw === 'object') {
    if (task.raw.id == null && task.raw.request_no == null && task.reqId != null) {
      return { ...task.raw, id: task.reqId }
    }
    return task.raw
  }
  const wrapperId = String(task.id ?? '')
  const isWrapper =
    wrapperId.startsWith('req-') ||
    (task.source === 'REPAIR_REQUEST' && task.reqId != null && wrapperId !== String(task.reqId))
  if (!isWrapper) return task
  const realId = task.reqId ?? wrapperId.replace(/^req-/, '')
  return {
    ...task,
    id: realId,
    ...(task.request_no ? {} : (/^RR\d/i.test(String(realId)) ? { request_no: realId } : {})),
  }
}

/**
 * Builds a standardized, human-readable interruption task name from a selected pending task.
 */
export function buildInterruptionTaskNameFromPending(task) {
  if (!task) return ''
  const sourceName = task.source === 'REPAIR_REQUEST' ? 'แจ้งซ่อม' : 'ใบงาน'
  const cleanDetails = String(task.details || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()
  const snippet = cleanDetails ? ` (${cleanDetails.slice(0, 30)})` : ''
  return `[งานแทรก] ${task.mc}: ${sourceName} ${task.refId}${snippet}`
}

/**
 * Intelligently parses target machine MC and repair request number (e.g. RR202611-0035) from an interruption task name.
 */
export function parseInterruptionTargetFromTitle(taskName = '') {
  if (!taskName) return { reqNo: null, mc: null }
  const reqMatch = String(taskName).match(/RR\d{6}-\d{4}|REQ-[\w-]+/i)
  const mcMatch =
    String(taskName).match(/\[งานแทรก\]\s*([^:\s]+)\s*:/i) ||
    String(taskName).match(/(?:เครื่อง|M\/C|MC)\s*[:\s]*([A-Za-z0-9_-]+)/i)
  return {
    reqNo: reqMatch ? reqMatch[0] : null,
    mc: mcMatch ? mcMatch[1].trim() : null,
  }
}

/**
 * Parses assigned technicians from a work order record into an array of names.
 */
export function parseJobTechnicians(job) {
  if (!job) return []
  const raw = job.Technicians || job.Technician || job.AssignedTech || job.technicians || job.Tech || ''
  return parseAssignedTechList(raw)
}

/**
 * Evaluates whether no technicians remain working on the job when certain technicians are pulled.
 * If 0 technicians remain on the machine, the job's timer must be paused/stopped.
 */
export function evaluateNoTechRemaining(job, selectedTechs = []) {
  const jobTechs = parseJobTechnicians(job)
  if (jobTechs.length === 0) return true
  const list = Array.isArray(selectedTechs) ? selectedTechs : [selectedTechs]
  const remaining = jobTechs.filter((t) => !list.includes(t))
  return remaining.length === 0
}
