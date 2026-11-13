/**
 * Helper utilities for Work Orders Monthly Gantt Timeline and Schedule View.
 * Formulated to align with PMMonthlyScheduleView's timeline mechanics.
 */

function parseYmd(val) {
  if (!val || typeof val !== 'string') return null
  const match = val.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  return {
    year: parseInt(match[1], 10),
    month: parseInt(match[2], 10),
    day: parseInt(match[3], 10),
  }
}

function resolveActiveEndDate(parsedStart, year, month, daysInMonth, now) {
  const nowYear = now.getFullYear()
  const nowMonth = now.getMonth() + 1
  const nowDay = now.getDate()

  if (year === nowYear && month === nowMonth) {
    return { year: nowYear, month: nowMonth, day: Math.min(daysInMonth, Math.max(1, nowDay)) }
  }
  if (year < nowYear || (year === nowYear && month < nowMonth)) {
    return { year, month, day: daysInMonth }
  }
  return parsedStart
}

function resolveMonthBounds(parsedStart, parsedEnd, year, month, daysInMonth) {
  const { year: sY, month: sM, day: sD } = parsedStart
  const { year: eY, month: eM, day: eD } = parsedEnd

  let startDay
  if (sY === year && sM === month) {
    startDay = sD
  } else if (sY < year || (sY === year && sM < month)) {
    startDay = 1
  } else {
    return null
  }

  let endDay
  if (eY === year && eM === month) {
    endDay = eD
  } else if (eY > year || (eY === year && eM > month)) {
    endDay = daysInMonth
  } else {
    return null
  }

  const clampedStart = Math.max(1, Math.min(daysInMonth, startDay))
  const clampedEnd = Math.max(clampedStart, Math.min(daysInMonth, endDay))

  return {
    startDay: clampedStart,
    endDay: clampedEnd,
    span: clampedEnd - clampedStart + 1,
  }
}

/**
 * Calculates calendar day range [startDay, endDay] (1..daysInMonth) for a task in a target year & month.
 * Returns { startDay, endDay, span } or null if task does not intersect the target month.
 */
export function getTaskDayRange(task, year, month, daysInMonth, now = new Date()) {
  if (!task || !year || !month || !daysInMonth) return null

  const startStr = task.startDate || task.dateKey || ''
  if (!startStr) return null

  const parsedStart = parseYmd(startStr)
  if (!parsedStart) return null

  const isCompleted = Boolean(task.isCompleted)
  const endStr = task.endDate || ''
  const parsedEndExplicit = parseYmd(endStr)

  const parsedEnd = parsedEndExplicit || (isCompleted
    ? parsedStart
    : resolveActiveEndDate(parsedStart, year, month, daysInMonth, now))

  return resolveMonthBounds(parsedStart, parsedEnd, year, month, daysInMonth)
}

function matchesStatus(task, statusFilter) {
  if (!statusFilter || statusFilter === 'ALL') return true
  if (statusFilter === 'COMPLETED') return task.isCompleted
  if (statusFilter === 'IN_PROGRESS') return !task.isCompleted && !task.isCancelled
  if (statusFilter === 'OVERDUE') return !task.isCancelled && Boolean(task.sla?.isOverdue)
  if (statusFilter === 'CANCELLED') return task.isCancelled
  return task.status === statusFilter
}

function matchesSearch(task, query) {
  if (!query) return true
  const q = query.toLowerCase()
  return (
    String(task.mc || '').toLowerCase().includes(q) ||
    String(task.design || '').toLowerCase().includes(q) ||
    String(task.ki || '').toLowerCase().includes(q) ||
    String(task.code || '').toLowerCase().includes(q) ||
    String(task.technicians || '').toLowerCase().includes(q) ||
    String(task.details || '').toLowerCase().includes(q)
  )
}

/**
 * Filters tasks belonging to the specified year and month, with optional search and filter criteria.
 */
export function filterMonthlyScheduleTasks(tasks = [], {
  year,
  month,
  searchQuery = '',
  jobType = 'ALL',
  statusFilter = 'ALL',
} = {}) {
  const daysInMonth = new Date(year, month, 0).getDate()

  return tasks.filter((t) => {
    const range = getTaskDayRange(t, year, month, daysInMonth)
    if (!range) return false
    if (jobType && jobType !== 'ALL' && t.jobType !== jobType) return false
    if (!matchesStatus(t, statusFilter)) return false
    if (!matchesSearch(t, searchQuery)) return false
    return true
  })
}

/**
 * Computes monthly summary KPI stats for the selected year and month tasks.
 */
export function computeMonthlyKpiStats(tasks = [], year, month) {
  const daysInMonth = new Date(year, month, 0).getDate()
  const monthlyTasks = tasks.filter((t) => Boolean(getTaskDayRange(t, year, month, daysInMonth)))

  const total = monthlyTasks.length
  let completed = 0
  let inProgress = 0
  let overdue = 0
  let cancelled = 0
  let onTimeCompleted = 0

  for (const t of monthlyTasks) {
    if (t.isCancelled) {
      cancelled += 1
    } else if (t.isCompleted) {
      completed += 1
      if (t.sla && !t.sla.isOverdue) {
        onTimeCompleted += 1
      }
    } else {
      inProgress += 1
      if (t.sla && t.sla.isOverdue) {
        overdue += 1
      }
    }
  }

  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0
  const onTimeRate = completed > 0 ? Math.round((onTimeCompleted / completed) * 100) : 0

  return {
    total,
    completed,
    inProgress,
    overdue,
    cancelled,
    onTimeCompleted,
    completionRate,
    onTimeRate,
  }
}
