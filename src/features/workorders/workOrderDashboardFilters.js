// src/features/workorders/workOrderDashboardFilters.js
// Pure filtering, sorting, and counting helpers for WorkOrders Dashboard.

export function matchDashboardSearch(task, search = '') {
  const q = String(search || '').trim().toLowerCase()
  if (!q) return true
  if (!task) return false

  return [
    task.code,
    task.mc,
    task.design,
    task.ki,
    task.rollNo,
    task.location,
    task.details,
    task.technicians,
    task.problemCause,
    task.ownerName,
    task.sourceLabel,
    task.jobType,
    task.status,
  ].some((v) => String(v || '').toLowerCase().includes(q))
}

export function matchesJobTypes(task, typeFilters) {
  if (!typeFilters || typeFilters.length === 0 || typeFilters === 'ALL' || (Array.isArray(typeFilters) && typeFilters.includes('ALL'))) {
    return true
  }
  const filters = Array.isArray(typeFilters) ? typeFilters : [typeFilters]
  return filters.includes(task?.jobType)
}

export function matchesJobStatuses(task, statusFilters) {
  if (!statusFilters || statusFilters.length === 0 || statusFilters === 'ALL' || (Array.isArray(statusFilters) && statusFilters.includes('ALL'))) {
    return true
  }
  const filters = Array.isArray(statusFilters) ? statusFilters : [statusFilters]
  const taskStatus = task?.status
  return filters.some((s) => {
    if (s === taskStatus) return true
    if (s === 'WAITING_PARTS' && taskStatus === 'WAIT_PARTS') return true
    if (s === 'WAIT_PARTS' && taskStatus === 'WAITING_PARTS') return true
    return false
  })
}

const KNOWN_DASHBOARD_CAUSES = new Set(['คน', 'เครื่องจักร', 'วัตถุดิบ'])

export function matchesProblemCauses(task, causeFilters) {
  if (!causeFilters || causeFilters.length === 0 || causeFilters === 'ALL' || (Array.isArray(causeFilters) && causeFilters.includes('ALL'))) {
    return true
  }
  const cause = String(task?.problemCause || '').trim()
  const filters = Array.isArray(causeFilters) ? causeFilters : [causeFilters]

  if (filters.includes('UNSPECIFIED') && !KNOWN_DASHBOARD_CAUSES.has(cause)) {
    return true
  }
  return filters.includes(cause)
}

export function matchesSource(task, source) {
  if (!source || source === 'ALL') return true
  if (source === 'WORK_ORDER') return task?.source === 'WORK_ORDER'
  if (source === 'REPAIR_REQUEST') return task?.source === 'REPAIR_REQUEST' || Boolean(task?.isFromRepair)
  return true
}

function getSortValue(item, key) {
  if (!item) return ''
  switch (key) {
    case 'mc':
    case 'machine_mc':
    case 'MC':
      return String(item.mc || '')
    case 'design':
    case 'Design':
      return String(item.design || '')
    case 'dateKey':
    case 'date':
    case 'created_at':
      return String(item.dateKey || item.startDate || item.date || '')
    case 'code':
    case 'id':
    case 'Job_ID':
      return String(item.code || item.id || '')
    default:
      return String(item[key] || '')
  }
}

export function sortDashboardTasks(items = [], sort = {}) {
  const { key = 'dateKey', dir = 'desc' } = sort || {}
  if (!key) return items

  return [...items].sort((a, b) => {
    const valA = getSortValue(a, key)
    const valB = getSortValue(b, key)
    const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' })
    return dir === 'desc' ? -cmp : cmp
  })
}

export function filterDashboardTasksAdvanced(tasks = [], {
  search = '',
  selectedYears = [],
  startDate = '',
  endDate = '',
  typeFilters = [],
  statusFilters = [],
  causeFilters = [],
  source = 'ALL',
  sort = { key: 'dateKey', dir: 'desc' },
} = {}) {
  const filtered = tasks.filter((t) => {
    // 1. Search Query
    if (!matchDashboardSearch(t, search)) return false

    // 2. Year Filter
    if (selectedYears && selectedYears.length > 0 && !selectedYears.includes('ALL')) {
      const yr = t.year || (t.dateKey ? parseInt(String(t.dateKey).slice(0, 4), 10) : null)
      if (!yr || !selectedYears.map(Number).includes(Number(yr))) return false
    }

    // 3. Date Range
    if (startDate || endDate) {
      if (!t.dateKey) return false
      if (startDate && t.dateKey < startDate) return false
      if (endDate && t.dateKey > endDate) return false
    }

    // 4. Job Types (Multi-Select)
    if (!matchesJobTypes(t, typeFilters)) return false

    // 5. Job Statuses (Multi-Select)
    if (!matchesJobStatuses(t, statusFilters)) return false

    // 6. Problem Causes (Multi-Select)
    if (!matchesProblemCauses(t, causeFilters)) return false

    // 7. Source
    if (!matchesSource(t, source)) return false

    return true
  })

  return sortDashboardTasks(filtered, sort)
}

export function computeDashboardFilterCounts(tasks = []) {
  const counts = {
    total: tasks.length,
    years: {},
    types: { ALL: tasks.length, REPAIR: 0, DESIGN: 0, PM: 0, SETUP: 0 },
    statuses: {
      ALL: tasks.length,
      PENDING: 0,
      IN_PROGRESS: 0,
      WAITING_TECH: 0,
      WAITING_PARTS: 0,
      WAITING_SUMMARY: 0,
      WAITING_DYE_TEST: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    },
    causes: { ALL: tasks.length, คน: 0, เครื่องจักร: 0, วัตถุดิบ: 0, UNSPECIFIED: 0 },
    sources: { ALL: tasks.length, WORK_ORDER: 0, REPAIR_REQUEST: 0 },
  }

  tasks.forEach((t) => {
    // Year
    const yr = t.year || (t.dateKey ? String(t.dateKey).slice(0, 4) : null)
    if (yr) {
      const yrStr = String(yr)
      counts.years[yrStr] = (counts.years[yrStr] || 0) + 1
    }

    // Job Type
    if (t.jobType && counts.types[t.jobType] !== undefined) {
      counts.types[t.jobType]++
    }

    // Status
    const s = t.status
    if (s === 'WAIT_PARTS' || s === 'WAITING_PARTS') {
      counts.statuses.WAITING_PARTS++
    } else if (s && counts.statuses[s] !== undefined) {
      counts.statuses[s]++
    }

    // Cause
    const c = String(t.problemCause || '').trim()
    if (!KNOWN_DASHBOARD_CAUSES.has(c)) {
      counts.causes.UNSPECIFIED++
    } else if (counts.causes[c] !== undefined) {
      counts.causes[c]++
    }

    // Source
    if (t.source === 'WORK_ORDER') {
      counts.sources.WORK_ORDER++
    }
    if (t.source === 'REPAIR_REQUEST' || t.isFromRepair) {
      counts.sources.REPAIR_REQUEST++
    }
  })

  return counts
}

export function nextMultiFilter(prev = [], value) {
  if (value === 'ALL') return []
  if (!value) return Array.isArray(prev) ? prev : []
  if (!Array.isArray(prev)) return [value]
  if (prev.includes(value)) {
    return prev.filter((v) => v !== value)
  }
  return [...prev, value]
}
