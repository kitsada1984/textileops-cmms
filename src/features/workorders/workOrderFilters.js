import {
  matchesWorkOrderTypeFilter,
  matchesWorkOrderStatusFilter,
  matchesWorkOrderProblemCauseFilter,
  getWorkOrderDetails,
} from './WorkOrders.jsx'
import { isDeletedRecord } from './workOrderNormalize.js'
import { parseDateKey } from './workOrderDashboardStats.js'
// Pure job-list filter predicate (moved verbatim out of the WorkOrders
// component to meet the complexity gate; params only, no component
// state, no side effects).
// The default pending-only view comes from the pre-ticked statusFilters
// (DEFAULT_ACTIVE_STATUS_FILTERS), not from this function: an empty
// selection still means ALL, including finished work.
export function getJobYear(job) {
  if (!job) return ''
  const raw = job.StartDate || job['Start Date'] || job.Date || job.date || job.created_at || ''
  if (!raw) return ''
  const parsed = parseDateKey(raw)
  if (parsed && /^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
    return parsed.slice(0, 4)
  }
  const m = String(raw).match(/\b(20\d{2}|19\d{2})\b/)
  return m ? m[1] : ''
}

export function getJobDate(job) {
  if (!job) return ''
  const raw = job.StartDate || job['Start Date'] || job.Date || job.date || job.created_at || ''
  if (!raw) return ''
  return parseDateKey(raw) || String(raw).slice(0, 10)
}

export function sortWorkOrderJobs(jobs, sort = {}) {
  const { key, dir = 'asc' } = sort || {}
  if (!key) return jobs

  return [...jobs].sort((a, b) => {
    let valA = ''
    let valB = ''

    if (key === 'MC' || key === 'mc') {
      valA = String(a?.MC || a?.mc || '')
      valB = String(b?.MC || b?.mc || '')
    } else if (key === 'Design' || key === 'design') {
      valA = String(a?.Design || a?.design || '')
      valB = String(b?.Design || b?.design || '')
    } else if (key === 'Date' || key === 'date') {
      valA = getJobDate(a)
      valB = getJobDate(b)
      if (valA === valB) {
        const tsA = String(a?.StartTimestamp || a?.DateStart || (a?.StartDate ? `${a.StartDate} ${a.StartTime || ''}` : '') || a?.created_at || '')
        const tsB = String(b?.StartTimestamp || b?.DateStart || (b?.StartDate ? `${b.StartDate} ${b.StartTime || ''}` : '') || b?.created_at || '')
        const msA = Date.parse(tsA)
        const msB = Date.parse(tsB)
        if (Number.isFinite(msA) && Number.isFinite(msB) && msA !== msB) {
          return dir === 'desc' ? msB - msA : msA - msB
        }
        const tsCmp = tsA.localeCompare(tsB, undefined, { numeric: true, sensitivity: 'base' })
        if (tsCmp !== 0) return dir === 'desc' ? -tsCmp : tsCmp
      }
    } else if (key === 'Job_ID' || key === 'jobId') {
      valA = String(a?.Job_ID || a?.['Job ID'] || a?.id || '')
      valB = String(b?.Job_ID || b?.['Job ID'] || b?.id || '')
    } else {
      valA = String(a?.[key] || '')
      valB = String(b?.[key] || '')
    }

    const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' })
    return dir === 'desc' ? -cmp : cmp
  })
}

export function filterWorkOrderJobs(allJobs, {
  showDeleted = false,
  typeFilters = [],
  statusFilters = [],
  causeFilter = '',
  search = '',
  selectedYears = [],
  dateFrom = '',
  dateTo = '',
  sort = { key: '', dir: 'asc' },
} = {}) {
  const filtered = allJobs.filter((job) => {
    const isDel = isDeletedRecord(job)
    if (!showDeleted && isDel) return false
    if (showDeleted && !isDel) return false

    if (!matchesWorkOrderTypeFilter(job.JobType, typeFilters)) return false
    if (!matchesWorkOrderStatusFilter(job.Status, statusFilters)) return false
    if (!matchesWorkOrderProblemCauseFilter(job.ProblemCause || job.problem_cause, causeFilter)) return false

    if (selectedYears && selectedYears.length > 0 && !selectedYears.includes('ALL')) {
      const yr = getJobYear(job)
      if (!yr || !selectedYears.includes(yr)) return false
    }

    const jobDate = getJobDate(job)
    if ((dateFrom || dateTo) && !jobDate) return false
    if (dateFrom && jobDate < dateFrom) return false
    if (dateTo && jobDate > dateTo) return false

    if (search && search.trim()) {
      const q = search.trim().toLowerCase()
      const match =
        String(job.id || job._id || '').toLowerCase().includes(q) ||
        String(job.WO_ID || job.wo_id || '').toLowerCase().includes(q) ||
        String(job.Job_ID || job['Job ID'] || '').toLowerCase().includes(q) ||
        String(job.MC || '').toLowerCase().includes(q) ||
        String(job.KI || '').toLowerCase().includes(q) ||
        String(job.Design || '').toLowerCase().includes(q) ||
        String(job.Technicians || '').toLowerCase().includes(q) ||
        String(job.ProblemCause || job.problem_cause || '').toLowerCase().includes(q) ||
        String(job.CreatedBy || '').toLowerCase().includes(q) ||
        String(getWorkOrderDetails(job) || '').toLowerCase().includes(q) ||
        String(job.Details || '').toLowerCase().includes(q) ||
        String(job.Comment || '').toLowerCase().includes(q)
      if (!match) return false
    }
    return true
  })

  return sortWorkOrderJobs(filtered, sort)
}

// Multi-select value-toggle cores moved verbatim out of the WorkOrders
// component to meet the complexity gate. Pure, params only — the component
// keeps only the one-line setter calls.

// Shared core of the type/status/tech multi-select toggles:
// identical shape in all four (`prev.includes(v) ? remove : add`).
export function toggleMultiFilterValue(prev, val) {
  if (prev.includes(val)) {
    return prev.filter((item) => item !== val)
  }
  return [...prev, val]
}

// Full next-state for the ALL-aware type/status filters
// (`'ALL'` resets to `[]`, otherwise toggles the value).
export function nextMultiFilter(prev, val) {
  if (val === 'ALL') return []
  return toggleMultiFilterValue(prev, val)
}

// Full next-state for the problem-cause filter
// (`'ALL'` or re-clicking the active cause resets to `''`).
export function nextCauseFilter(causeFilter, val) {
  if (val === 'ALL' || causeFilter === val) return ''
  return val
}

// Persisted open/closed toggle core of the collapsible filter panels.
export function togglePersistedOpen(prev, storageKey) {
  const next = !prev
  try {
    localStorage.setItem(storageKey, String(next))
  } catch {}
  return next
}
