/**
 * Technician Real-Time Availability & Assignment Engine
 * 
 * Computes live busy/available states for registered technicians across
 * Work Orders (IN_PROGRESS) and Repair Requests (IN_PROGRESS).
 * Pure functions: zero side-effects, 100% testable.
 */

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

  // 2. Scan active Work Orders (Not COMPLETED and not CANCELLED)
  ;(allJobs || []).forEach((job) => {
    if (!job || job.IsDeleted || job.is_deleted) return
    const rawStatus = String(job.Status || job.status || '').trim().toUpperCase()
    const thaiStatus = String(job.Status || job.status || '').trim()
    if (rawStatus === 'COMPLETED' || thaiStatus === 'เสร็จสิ้น') return
    if (rawStatus === 'CANCELLED' || thaiStatus === 'ยกเลิก') return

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

  // 3. Scan active Repair Requests (IN_PROGRESS or APPROVED)
  ;(repairRequests || []).forEach((req) => {
    if (!req) return
    const status = String(req.status || req.Status || '').trim().toUpperCase()
    if (status === 'COMPLETED' || status === 'REJECTED' || status === 'CANCELLED') return

    const reqId = req.id || req.request_no
    if (currentRepairId && String(reqId) === String(currentRepairId)) {
      // Exclude current repair being edited
      return
    }

    const techName = req.technician_name || req.technician || ''
    if (!techName) return

    const mc = req.machine_mc || req.mc || ''
    const ref = req.request_no || (req.cylinder_serial ? `ซ่อม ${req.cylinder_serial}` : '')

    markBusy(techName, {
      machineMc: mc,
      refId: ref,
      source: 'REPAIR',
      jobId: reqId,
      jobRecord: req,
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
  { isAdmin = false, currentAssignedTechs = [] } = {}
) {
  const name = String(techName || '').trim()
  if (!name) return false

  // If already part of the current job, always allow toggle/keep
  if (currentAssignedTechs && currentAssignedTechs.includes(name)) {
    return true
  }

  const info = availabilityMap[name]
  // If not busy, anyone can select
  if (!info || !info.isBusy) {
    return true
  }

  // If busy, only admin can override
  return Boolean(isAdmin)
}

/**
 * Generates badge information for UI display
 * 
 * @param {string} techName 
 * @param {Record<string, object>} availabilityMap 
 * @param {Object} [options]
 * @param {boolean} [options.isAdmin]
 * @param {string[]} [options.currentAssignedTechs]
 * @returns {{ label: string, color: 'green'|'amber'|'rose'|'blue', isBusy: boolean, canSelect: boolean }}
 */
export function getTechnicianBadgeInfo(
  techName,
  availabilityMap = {},
  { isAdmin = false, currentAssignedTechs = [] } = {}
) {
  const name = String(techName || '').trim()
  const isCurrent = currentAssignedTechs && currentAssignedTechs.includes(name)
  const info = availabilityMap[name]
  const isBusy = Boolean(info?.isBusy)

  if (isCurrent && isBusy) {
    return {
      label: 'กำลังปฏิบัติงานเครื่องนี้',
      color: 'blue',
      isBusy: true,
      canSelect: true,
    }
  }

  if (!isBusy) {
    return {
      label: 'ว่าง',
      color: 'green',
      isBusy: false,
      canSelect: true,
    }
  }

  const mcText = info.machineMc ? `ติดเครื่อง ${info.machineMc}` : 'ติดงาน'

  if (isAdmin) {
    return {
      label: `${mcText} (มอบหมายซ้อนได้)`,
      color: 'amber',
      isBusy: true,
      canSelect: true,
    }
  }

  return {
    label: mcText,
    color: 'rose',
    isBusy: true,
    canSelect: false,
  }
}
