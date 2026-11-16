// SLA shaping helpers moved verbatim from calculateSlaPerformance
// (pure branching only — duration math stays in the caller).

export function hasAssignedTechnicians(job = {}) {
  if (!job) return false
  const raw = String(job.Technicians || job.Tech || job.technicians || job.Technician || job.AssignedTech || '').trim()
  if (!raw || raw === '-' || raw === '—' || raw === '[]' || raw === 'ยังไม่มอบหมาย') {
    return false
  }
  return true
}

export function isJobWaitingTech(job = {}) {
  if (!job) return false
  const status = String(job.Status || job.status || '').trim().toUpperCase()
  if (status === 'COMPLETED' || status === 'เสร็จสิ้น' || status === 'CANCELLED' || status === 'ยกเลิก') {
    return false
  }
  if (status === 'WAITING_TECH' || status === 'รอช่าง') {
    return true
  }
  const hasTechField = 'Technicians' in job || 'Tech' in job || 'technicians' in job || 'Technician' in job || 'AssignedTech' in job
  if (hasTechField && !hasAssignedTechnicians(job)) {
    return true
  }
  return false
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
    return `${job.StartDate}T08:00:00Z`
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

export function buildWaitingTechSla(targetDays, targetHours, directHours = 0) {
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
    label: 'รอช่าง (หยุดเวลา)',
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
