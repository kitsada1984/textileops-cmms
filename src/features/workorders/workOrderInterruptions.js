import { calculateDuration } from '../../api/entities'
import { parseInterruptionLogs } from '../../modules/repair/statusHistory'

// Pure interruption-log helpers moved verbatim out of the WorkOrders
// component (helper const and memo body) to meet the complexity gate.
// Params only, no component state, no side effects.

// Was `const getJobInterruptions = (job) => {...}` in the component.
export function getJobInterruptions(job) {
  return parseInterruptionLogs(job)
}

export const REOPEN_CLEAR_FIELDS = {
  EndDate: '',
  EndTime: '',
  EndTimestamp: '',
  DateEnd: '',
  WorkingDurationText: '',
  WorkingHoursDecimal: null,
  Duration: null,
  GrossDurationHours: null,
  OffShiftDurationHours: null,
  SundayDurationHours: null,
  LostDurationHours: null,
  CompletedBy: '',
}

export function normalizeEndTimeString(timeStr = '') {
  const s = String(timeStr || '').trim()
  if (!s) return '00:00:00'
  return /^\d{2}:\d{2}$/.test(s) ? `${s}:00` : s
}

export function closeActiveInterruptionsAt(logs = [], endIso = new Date().toISOString()) {
  if (!Array.isArray(logs) || logs.length === 0) return logs
  const endMs = new Date(endIso).getTime()
  return logs.map((log) => {
    if (!log || log.is_active === false || log.end_time || log.EndTime) return log
    const startRaw = log.start_time || log.StartTime || log.created_at
    const startMs = startRaw ? new Date(startRaw).getTime() : NaN
    const diffMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0
    const duration_minutes = Math.floor(diffMs / (1000 * 60))
    const duration_hours = Math.round((duration_minutes / 60) * 100) / 100
    return {
      ...log,
      end_time: endIso,
      resumed_at: endIso,
      duration_minutes,
      duration_hours,
      is_active: false,
    }
  })
}

const EMPTY_COMPLETE_DURATION = {
  hoursDecimal: 0,
  durationText: '—',
  daysCount: 0,
  daysText: '0 วัน',
  grossHoursDecimal: 0,
  grossDurationText: '—',
  lostHoursDecimal: 0,
  lostDurationText: '0 นาที',
  netHoursDecimal: 0,
  netDurationText: '—',
}

// Body of the `compCalcDuration` memo. The empty-result literal is shared
// (frozen shape, never mutated by callers — same values as before).
export function computeCompleteDuration(compJob, compEndDate, compEndTime) {
  if (!compJob || !compEndDate || !compEndTime) {
    return { ...EMPTY_COMPLETE_DURATION }
  }
  const start = compJob.StartTimestamp || compJob.DateStart || (compJob.StartDate && compJob.StartTime ? (compJob.StartTime.includes('T') ? compJob.StartTime : `${compJob.StartDate}T${compJob.StartTime}`) : null) || compJob.created_at
  const end = `${compEndDate}T${normalizeEndTimeString(compEndTime)}`
  const interruptions = closeActiveInterruptionsAt(getJobInterruptions(compJob), end)
  return calculateDuration(start, end, interruptions)
}
