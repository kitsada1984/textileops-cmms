/**
 * Technician Real-Time Availability & Assignment Engine
 *
 * Enforces strict 1-Technician = 1-Machine:
 * - Only active hands-on statuses (`IN_PROGRESS`, plus Complex `APPROVED`) lock a technician as busy.
 * - Paused wait states (`WAITING_PARTS`, `WAITING_DYE_TEST`, `WAITING_SUMMARY`, `WAITING_TECH`) and
 *   terminal states (`COMPLETED`, `CANCELLED`, `REJECTED`) leave the technician free.
 * - `EASY` repair requests do not lock technicians (per shop-floor rule: quick tasks stack cleanly).
 * - Selection of busy technicians is disallowed across ALL roles (including Admin); pulling a busy
 *   technician must happen through Interruption / Move Tech so the source machine transitions cleanly.
 * Pure functions: zero side-effects, 100% testable.
 */

import { canonicalizeTimelineStatus, isFinishedStatusValue } from '../../modules/repair/statusHistory'
import { normalizeRepairRecord } from '../../modules/repair/repairNormalizer'
import { isDeletedRecord } from './workOrderNormalize'

/**
 * Splits and cleans technician names from a string or array
 * @param {string|string[]} raw 
 * @returns {string[]}
 */
export function parseTechNames(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) {
    return raw
      .flatMap((item) => (typeof item === 'string' ? item.split(',') : []))
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Builds a map of technician availability based on current active jobs
 * 
 * @param {Object} params
 * @param {Array} [params.technicians] - List of registered technicians
 * @param {Array} [params.allJobs] - All work orders in the system
 * @param {Array} [params.repairRequests] - All repair requests in the system
 * @param {string|number} [params.currentJobId] - Optional job ID being edited (to exclude self-locking)
 * @param {string|number} [params.currentRepairId] - Optional repair ID being edited
 * @returns {Record<string, { isBusy: boolean, machineMc: string|null, refId: string|null, source: 'WORK_ORDER'|'REPAIR'|null, jobId: string|number|null, jobRecord: object|null, displayText: string }>}
 */
export function buildTechnicianAvailabilityMap({
  technicians = [],
  allJobs = [],
  repairRequests = [],
  currentJobId = null,
  currentRepairId = null,
} = {}) {
  const map = {}

  // 1. Initialize all registered technicians as idle/available
  ;(technicians || []).forEach((t) => {
    const name = String(t?.Name || t?.name || '').trim()
    if (!name) return
    map[name] = {
      name,
      isBusy: false,
      machineMc: null,
      refId: null,
      source: null,
      jobId: null,
      jobRecord: null,
      displayText: 'ว่าง (พร้อมรับงาน)',
    }
  })

  // Helper to mark a tech as busy if not already occupied
  const markBusy = (techName, { machineMc, refId, source, jobId, jobRecord }) => {
    const name = String(techName || '').trim()
    if (!name) return

    // If technician was not in registered list, create an entry
    if (!map[name]) {
      map[name] = {
        name,
        isBusy: false,
        machineMc: null,
        refId: null,
        source: null,
        jobId: null,
        jobRecord: null,
        displayText: 'ว่าง (พร้อมรับงาน)',
      }
    }

    // Only set if not already marked busy by another job
    if (!map[name].isBusy) {
      const mcStr = machineMc ? String(machineMc).trim() : 'เครื่องจักร'
      const refStr = refId ? ` (${String(refId).trim()})` : ''
      map[name] = {
        name,
        isBusy: true,
        machineMc: mcStr,
        refId: refId || null,
        source,
        jobId,
        jobRecord,
        displayText: `กำลังเข้าเครื่อง ${mcStr}${refStr}`,
      }
    }
  }

  // 2. Scan active Work Orders: ONLY IN_PROGRESS locks the technician.
  // Paused states (WAITING_PARTS, WAITING_DYE_TEST, WAITING_SUMMARY, WAITING_TECH) release the technician.
  ;(allJobs || []).forEach((job) => {
    if (!job || isDeletedRecord(job)) return
    const rawStatus = job.Status || job.status || ''
    if (isFinishedStatusValue(rawStatus)) return
    const canonical = canonicalizeTimelineStatus(rawStatus)
    if (canonical !== 'IN_PROGRESS') return

    const jobId = job.id || job.WO_ID || job.wo_id
    if (currentJobId && String(jobId) === String(currentJobId)) {
      // Exclude the current job being edited so its own technicians are not blocked
      return
    }

    const assignedNames = parseTechNames(
      job.Technicians || job.Technician || job.AssignedTech || job.Tech || job.technicians
    )
    const mc = job.MC || job.mc || ''
    const ref = job.KI ? `KI-${job.KI}` : job.WO_ID || job.wo_id || ''

    assignedNames.forEach((tName) => {
      markBusy(tName, {
        machineMc: mc,
        refId: ref,
        source: 'WORK_ORDER',
        jobId,
        jobRecord: job,
      })
    })
  })

  // 3. Scan active Complex Repair Requests (IN_PROGRESS first, then APPROVED awaiting start).
  // EASY repairs never lock technician availability. Paused/Pending/Finished requests do not lock.
  const activeRepairs = (repairRequests || [])
    .filter((req) => {
      if (!req || isDeletedRecord(req)) return false
      const normReq = req.repair_type ? req : normalizeRepairRecord(req)
      const isEasy =
        normReq?.repair_type === 'EASY' ||
        (!normReq?.repair_type && req.approved_by?.includes('งานง่าย'))
      if (isEasy) return false
      const status = req.status || req.Status || ''
      if (isFinishedStatusValue(status)) return false
      const canonical = canonicalizeTimelineStatus(status)
      return canonical === 'IN_PROGRESS' || canonical === 'APPROVED'
    })
    .sort((a, b) => {
      const aIn = canonicalizeTimelineStatus(a.status || a.Status) === 'IN_PROGRESS' ? 0 : 1
      const bIn = canonicalizeTimelineStatus(b.status || b.Status) === 'IN_PROGRESS' ? 0 : 1
      return aIn - bIn
    })

  activeRepairs.forEach((req) => {
    const reqId = req.id || req.request_no
    if (currentRepairId && String(reqId) === String(currentRepairId)) {
      // Exclude current repair being edited
      return
    }

    const techNames = parseTechNames(req.technician_name || req.technician || '')
    if (techNames.length === 0) return

    const mc = req.machine_mc || req.mc || ''
    const ref = req.request_no || (req.cylinder_serial ? `ซ่อม ${req.cylinder_serial}` : '')

    techNames.forEach((name) => {
      markBusy(name, {
        machineMc: mc,
        refId: ref,
        source: 'REPAIR',
        jobId: reqId,
        jobRecord: req,
      })
    })
  })

  return map
}

/**
 * Counts how many active registered technicians are currently available (idle)
 * @param {Array} technicians 
 * @param {Record<string, object>} availabilityMap 
 * @returns {number}
 */
export function getAvailableTechniciansCount(technicians = [], availabilityMap = {}) {
  return (technicians || []).filter((tech) => {
    if (!tech || tech.Status === 'INACTIVE' || tech.status === 'INACTIVE') return false
    const name = String(tech.Name || tech.name || '').trim()
    const info = availabilityMap[name]
    return !info || !info.isBusy
  }).length
}

/**
 * Checks whether a technician can be selected/toggled by the current user
 * 
 * @param {string} techName 
 * @param {Record<string, object>} availabilityMap 
 * @param {Object} [options]
 * @param {boolean} [options.isAdmin] - Whether the current user is an admin
 * @param {string[]} [options.currentAssignedTechs] - Techs currently assigned to this form/job
 * @returns {boolean}
 */
export function isTechnicianSelectable(
  techName,
  availabilityMap = {},
  { currentAssignedTechs = [], allowBusyTransfer = false } = {}
) {
  const name = String(techName || '').trim()
  if (!name) return false

  // If already part of the current job, allow toggle/keep
  if (currentAssignedTechs && currentAssignedTechs.includes(name)) {
    return true
  }

  if (allowBusyTransfer) {
    return true
  }

  const info = availabilityMap[name]
  // Strict 1-Tech-1-Machine: busy technicians must be moved via Interruption, never double-assigned
  return !info || !info.isBusy
}

/**
 * Generates badge information for UI display
 * 
 * @param {string} techName 
 * @param {Record<string, object>} availabilityMap 
 * @param {Object} [options]
 * @param {boolean} [options.isAdmin]
 * @param {string[]} [options.currentAssignedTechs]
 * @param {boolean} [options.allowBusyTransfer]
 * @returns {{ label: string, color: 'green'|'amber'|'rose'|'blue', isBusy: boolean, canSelect: boolean, isTransferable?: boolean, machineMc?: string|null, source?: string|null }}
 */
export function getTechnicianBadgeInfo(
  techName,
  availabilityMap = {},
  { currentAssignedTechs = [], allowBusyTransfer = false } = {}
) {
  const name = String(techName || '').trim()
  const isCurrent = currentAssignedTechs && currentAssignedTechs.includes(name)
  const info = availabilityMap[name]
  const isBusy = Boolean(info?.isBusy)

  if (isCurrent && isBusy && !allowBusyTransfer) {
    return {
      label: 'กำลังปฏิบัติงานเครื่องนี้',
      color: 'blue',
      isBusy: true,
      canSelect: true,
      isTransferable: false,
    }
  }

  if (!isBusy) {
    return {
      label: 'ว่าง',
      color: 'green',
      isBusy: false,
      canSelect: true,
      isTransferable: false,
    }
  }

  const mcText = info.machineMc ? `ติดเครื่อง ${info.machineMc}` : 'ติดงาน'
  const canTransfer = Boolean(allowBusyTransfer)

  return {
    label: mcText,
    color: 'rose',
    isBusy: true,
    canSelect: canTransfer,
    isTransferable: canTransfer,
    machineMc: info.machineMc || null,
    source: info.source || null,
    jobId: info.jobId ?? null,
  }
}
