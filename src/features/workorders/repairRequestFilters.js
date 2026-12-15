// src/features/workorders/repairRequestFilters.js
// Pure filtering, sorting, and counting helpers for RepairRequests.

import { isFinishedRepairStatus } from './repairStatusRow.jsx'
import { parseDateKey } from './workOrderDashboardStats.js'
import { isKnownProblemCause } from './workOrderNormalize.js'

export function getRepairRequestDate(r) {
  if (!r) return ''
  const d = r.created_at || r.approved_at || r.completed_at || r.date || ''
  if (!d) return ''
  return parseDateKey(d) || String(d).slice(0, 10)
}

export function getRepairRequestYear(r) {
  if (!r) return ''
  const localDate = getRepairRequestDate(r)
  if (/^\d{4}/.test(localDate)) return localDate.slice(0, 4)
  const d = r.created_at || r.approved_at || r.completed_at || r.date || ''
  const m = String(d || '').match(/\b(20\d{2}|19\d{2})\b/)
  return m ? m[1] : ''
}

export function getRepairType(r) {
  const val = r?.repair_type
  if (val === 'EASY' || (!val && (r?.approved_by?.includes('งานง่าย') || (r?.status === 'APPROVED' && r?.technician_name)))) {
    return 'EASY'
  }
  return val || 'COMPLEX'
}

export function matchesRepairType(r, typeFilters) {
  if (!typeFilters || typeFilters.length === 0 || typeFilters === 'ALL' || (Array.isArray(typeFilters) && typeFilters.includes('ALL'))) {
    return true
  }
  const current = getRepairType(r)
  const filters = Array.isArray(typeFilters) ? typeFilters : [typeFilters]
  return filters.includes(current)
}

export function matchesRepairStatus(r, statusFilters, showFinished = false) {
  if (statusFilters && statusFilters.length > 0 && !statusFilters.includes('ALL')) {
    const filters = Array.isArray(statusFilters) ? statusFilters : [statusFilters]
    return filters.some((s) => {
      if (s === r?.status) return true
      if (s === 'WAIT_PARTS' && r?.status === 'WAITING_PARTS') return true
      if (s === 'WAITING_PARTS' && r?.status === 'WAIT_PARTS') return true
      return false
    })
  }

  if (showFinished) return true
  return !isFinishedRepairStatus(r?.status)
}

export function matchesRepairProblemCause(r, causeFilters) {
  if (!causeFilters || causeFilters.length === 0 || causeFilters === 'ALL' || (Array.isArray(causeFilters) && causeFilters.includes('ALL'))) {
    return true
  }
  const cause = String(r?.problem_cause || '').trim()
  const filters = Array.isArray(causeFilters) ? causeFilters : [causeFilters]

  if (filters.includes('UNSPECIFIED') && !isKnownProblemCause(cause)) {
    return true
  }
  return filters.includes(cause)
}

export function sortRepairRequests(items = [], sort = {}) {
  const { key, dir = 'asc' } = sort || {}
  if (!key) return items

  return [...items].sort((a, b) => {
    let valA
    let valB

    if (key === 'machine_mc' || key === 'MC') {
      valA = String(a?.machine_mc || a?.machine || '')
      valB = String(b?.machine_mc || b?.machine || '')
    } else if (key === 'Design' || key === 'design') {
      valA = String(a?.Design || a?.design || '')
      valB = String(b?.Design || b?.design || '')
    } else if (key === 'created_at' || key === 'Date' || key === 'date') {
      const rawA = a?.created_at || a?.created_date || a?.approved_at || a?.date || getRepairRequestDate(a) || ''
      const rawB = b?.created_at || b?.created_date || b?.approved_at || b?.date || getRepairRequestDate(b) || ''
      const tsA = Date.parse(rawA)
      const tsB = Date.parse(rawB)
      if (Number.isFinite(tsA) && Number.isFinite(tsB) && tsA !== tsB) {
        return dir === 'desc' ? tsB - tsA : tsA - tsB
      }
      valA = String(rawA)
      valB = String(rawB)
    } else if (key === 'request_no' || key === 'id') {
      valA = String(a?.request_no || a?.id || '')
      valB = String(b?.request_no || b?.id || '')
    } else {
      valA = String(a?.[key] || '')
      valB = String(b?.[key] || '')
    }

    const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' })
    return dir === 'desc' ? -cmp : cmp
  })
}

export function filterRepairRequests(items = [], {
  search = '',
  selectedYears = [],
  dateFrom = '',
  dateTo = '',
  typeFilters = [],
  statusFilters = [],
  causeFilters = [],
  showFinished = false,
  sort = { key: 'created_at', dir: 'desc' },
} = {}) {
  const q = String(search || '').trim().toLowerCase()

  const filtered = items.filter((r) => {
    // 1. Search Query
    if (q) {
      const match = [
        r.request_no,
        r.cylinder_serial,
        r.cylinder_location,
        r.machine_mc,
        r.Design,
        r.KI,
        r.roll_no,
        r.RollNo,
        r.reported_by,
        r.technician_name,
        r.problem_description,
        r.problem_cause,
        r.repair_type,
      ].some((v) => String(v ?? '').toLowerCase().includes(q))
      if (!match) return false
    }

    // 2. Year Filter
    if (selectedYears && selectedYears.length > 0 && !selectedYears.includes('ALL')) {
      const yr = getRepairRequestYear(r)
      if (!selectedYears.includes(yr)) return false
    }

    // 3. Date Range
    if (dateFrom || dateTo) {
      const d = getRepairRequestDate(r)
      if (!d) return false
      if (dateFrom && d < dateFrom) return false
      if (dateTo && d > dateTo) return false
    }

    // 4. Repair Type
    if (!matchesRepairType(r, typeFilters)) return false

    // 5. Repair Status
    if (!matchesRepairStatus(r, statusFilters, showFinished)) return false

    // 6. Problem Cause
    if (!matchesRepairProblemCause(r, causeFilters)) return false

    return true
  })

  return sortRepairRequests(filtered, sort)
}

export function computeRepairFilterCounts(items = []) {
  const counts = {
    total: items.length,
    years: {},
    types: { ALL: items.length, EASY: 0, COMPLEX: 0 },
    statuses: {
      ALL: items.length,
      PENDING: 0,
      IN_PROGRESS: 0,
      WAIT_PARTS: 0,
      APPROVED: 0,
      WAITING_TECH: 0,
      WAITING_SUMMARY: 0,
      WAITING_DYE_TEST: 0,
      COMPLETED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    },
    causes: { ALL: items.length, คน: 0, เครื่องจักร: 0, วัตถุดิบ: 0, UNSPECIFIED: 0 },
  }

  items.forEach((r) => {
    // Year counts
    const yr = getRepairRequestYear(r)
    if (yr) counts.years[yr] = (counts.years[yr] || 0) + 1

    // Type counts
    const t = getRepairType(r)
    if (counts.types[t] !== undefined) counts.types[t]++

    // Status counts
    const s = r?.status
    if (s === 'WAITING_PARTS' || s === 'WAIT_PARTS') {
      counts.statuses.WAIT_PARTS++
    } else if (counts.statuses[s] !== undefined) {
      counts.statuses[s]++
    }

    // Cause counts
    const c = String(r?.problem_cause || '').trim()
    if (!isKnownProblemCause(c)) {
      counts.causes.UNSPECIFIED++
    } else if (counts.causes[c] !== undefined) {
      counts.causes[c]++
    }
  })

  return counts
}

export function nextMultiFilter(prev = [], value) {
  if (value === 'ALL') return []
  if (!Array.isArray(prev)) return [value]
  if (prev.includes(value)) {
    return prev.filter((v) => v !== value)
  }
  return [...prev, value]
}
