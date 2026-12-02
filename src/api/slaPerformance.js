import { isCompletedStatusValue, isCancelledStatusValue } from '../modules/repair/statusHistory'

// SLA shaping helpers moved verbatim from calculateSlaPerformance
// (pure branching only — duration math stays in the caller).

export function hasAssignedTechnicians(job = {}) {
  if (!job) return false
  const raw = job.Technicians !== undefined ? job.Technicians : (job.Tech || job.technicians || job.Technician || job.AssignedTech || '')
  if (Array.isArray(raw)) {
    const list = raw
      .map((t) => (typeof t === 'string' ? t.trim() : String(t?.Name || t?.name || '').trim()))
      .filter((s) => s && !['', '-', '—', '--', '[]', 'ยังไม่มอบหมาย', 'null', 'undefined'].includes(s))
    return list.length > 0
  }
  const str = String(raw).trim()
  if (!str || str === '-' || str === '—' || str === '--' || str === '[]' || str === 'ยังไม่มอบหมาย' || str === 'null' || str === 'undefined') {
    return false
  }
  const parts = str.split(',').map((s) => s.trim()).filter((s) => s && !['', '-', '—', '--', '[]', 'ยังไม่มอบหมาย', 'null', 'undefined'].includes(s))
  return parts.length > 0
}

export function isJobWaitingTech(job = {}) {
  if (!job) return false
  const rawStatus = job.Status || job.status || ''
  if (isCompletedStatusValue(rawStatus) || isCancelledStatusValue(rawStatus)) {
    return false
  }
  const status = String(rawStatus).trim().toUpperCase()
  if (status === 'WAITING_TECH' || rawStatus === 'รอช่าง') {
    return true
  }
  return !hasAssignedTechnicians(job)
}

export function resolveSlaStart(job) {
  if (!job) return ''
  if (job.StartTimestamp || job['Start Timestamp']) {
    return job.StartTimestamp || job['Start Timestamp']
  }
  if (typeof job.StartTime === 'string' && job.StartTime.includes('T')) {
    return job.StartTime
  }
  if (job.StartDate) {
    if (job.StartTime) {
      return `${job.StartDate}T${job.StartTime}`
    }
    return `${job.StartDate}T08:00:00`
  }
  return job.created_at || ''
}

export function buildDirectHoursSla(job, targetDays, targetHours, directHours) {
  const isOnTime = directHours <= targetHours
  const isCompleted = job.Status === 'COMPLETED' || job.Status === 'เสร็จสิ้น'
  const daysCount = Math.max(0, Math.floor(directHours / 24))
  const daysText = `${daysCount} วัน`
  return {
    targetDays,
    targetHours,
    hoursDecimal: directHours,
    netHoursDecimal: directHours,
    grossHoursDecimal: directHours,
    daysCount,
    daysText,
    durationText: daysText,
    lostHoursDecimal: 0,
    sundayHoursDecimal: 0,
    sundayMinutes: 0,
    offShiftMinutes: 0,
    offShiftHoursDecimal: 0,
    isOnTime,
    label: isCompleted
      ? (isOnTime ? 'ทันเป้าหมาย (On-Time)' : 'เกินเป้าหมาย (Overdue)')
      : (isOnTime ? `อยู่ในเกณฑ์ (${directHours}/${targetHours}ชม.)` : `เกินเวลา SLA (${directHours}/${targetHours}ชม.)`),
    badgeClass: isCompleted
      ? (isOnTime ? 'badge-green' : 'badge-red')
      : (isOnTime ? 'badge-blue' : 'badge-red'),
  }
}

export function buildEmptySla(targetDays, targetHours) {
  return {
    targetDays,
    targetHours,
    isOnTime: true,
    label: '—',
    badgeClass: 'badge-gray',
    hoursDecimal: 0,
    netHoursDecimal: 0,
    grossHoursDecimal: 0,
    daysCount: 0,
    daysText: '0 วัน',
    durationText: '0 วัน',
    lostHoursDecimal: 0,
    sundayHoursDecimal: 0,
    sundayMinutes: 0,
    offShiftMinutes: 0,
    offShiftHoursDecimal: 0,
  }
}

export function buildWaitingTechSla(targetDays, targetHours, directHours = 0, durationResult = null) {
  if (durationResult) {
    return {
      targetDays,
      targetHours,
      ...durationResult,
      isOnTime: true,
      isWaitingTech: true,
      isPaused: true,
      label: 'รอช่าง',
      badgeClass: 'badge-yellow',
      activeInterruption: durationResult.activeInterruption || null,
    }
  }

  const hours = typeof directHours === 'number' ? directHours : parseFloat(directHours) || 0
  const daysCount = Math.max(0, Math.floor(hours / 24))
  const daysText = `${daysCount} วัน`
  return {
    targetDays,
    targetHours,
    hoursDecimal: hours,
    netHoursDecimal: hours,
    grossHoursDecimal: hours,
    daysCount,
    daysText,
    durationText: daysText,
    lostHoursDecimal: 0,
    sundayHoursDecimal: 0,
    sundayMinutes: 0,
    offShiftMinutes: 0,
    offShiftHoursDecimal: 0,
    isOnTime: true,
    isWaitingTech: true,
    isPaused: true,
    label: 'รอช่าง',
    badgeClass: 'badge-yellow',
    activeInterruption: null,
  }
}

export function resolveSlaNetHours(job, isCompleted, durationResult) {
  // If job is already COMPLETED and has an explicitly saved WorkingHoursDecimal, prefer that if durationResult cannot be calculated accurately (e.g. no endTimestamp)
  return (isCompleted && typeof job.WorkingHoursDecimal === 'number' && job.WorkingHoursDecimal > 0 && !job.EndTimestamp && !job.EndDate)
    ? job.WorkingHoursDecimal
    : durationResult.netHoursDecimal
}

export function buildDurationSla({ targetDays, targetHours, durationResult, netHours, isOnTime, isCompleted }) {
  if (isCompleted) {
    return {
      targetDays,
      targetHours,
      ...durationResult,
      hoursDecimal: netHours,
      isOnTime,
      label: isOnTime ? 'ทันเป้าหมาย (On-Time)' : 'เกินเป้าหมาย (Overdue)',
      badgeClass: isOnTime ? 'badge-green' : 'badge-red',
    }
  }

  // If in progress:
  return {
    targetDays,
    targetHours,
    ...durationResult,
    hoursDecimal: netHours,
    isOnTime,
    label: isOnTime ? `อยู่ในเกณฑ์ (${netHours}/${targetHours}ชม.)` : `เกินเวลา SLA (${netHours}/${targetHours}ชม.)`,
    badgeClass: isOnTime ? 'badge-blue' : 'badge-red',
  }
}
