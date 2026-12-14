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
  GrossDurationText: '',
  OffShiftDurationHours: null,
  OffShiftDurationText: '',
  SundayDurationHours: null,
  SundayDurationText: '',
  LostDurationHours: null,
  LostDurationText: '',
  CompletedBy: '',
}

// BUG-005: a reopen starts from either finished status. A row completed and
// then cancelled keeps its completion stamps until this clears them, so the
// predicate must treat CANCELLED as finished too.
export function isReopenTransition(currentMeta, nextMeta) {
  const wasFinished = Boolean(currentMeta?.isCompleted || currentMeta?.isCancelled)
  return wasFinished && !nextMeta?.isCompleted && !nextMeta?.isCancelled
}

export function normalizeEndTimeString(timeStr = '') {
  const s = String(timeStr || '').trim()
  if (!s) return '00:00:00'
  return /^\d{2}:\d{2}$/.test(s) ? `${s}:00` : s
}

// A log entry counts as stopped once it carries `is_active === false` (or the
// legacy numeric `0`), an `end_time`, or a legacy `EndTime`. Rows written before
// the flag existed (all absent) stay open. Shared with the interruption
// handlers so completion-closing and the stop path agree on the same predicate.
export function isStoppedInterruptionLog(log) {
  return Boolean(log) && (
    log.is_active === false ||
    log.is_active === 0 ||
    Boolean(log.end_time) ||
    Boolean(log.EndTime)
  )
}

// BUG-042 / BUG-063: clamp an interruption closing instant to its start so a
// back-dated completion or a future-skewed start never stores end_time <
// start_time. Shared by completion-close and the stop handler.
export function resolveClampedInterruptionInterval(startRaw, endIso) {
  const startMs = startRaw ? new Date(startRaw).getTime() : NaN
  const endMs = new Date(endIso).getTime()
  const clampedToStart = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs < startMs
  return {
    startMs,
    clampedToStart,
    effectiveEndIso: clampedToStart ? (startRaw || new Date(startMs).toISOString()) : endIso,
    effectiveEndMs: clampedToStart ? startMs : endMs,
  }
}

// Closes every still-open interruption at `endIso`. Returns the input array
// unchanged (same reference) when nothing was modified, so callers can detect
// "no active interruption" without allocating a fresh array.
export function closeActiveInterruptionsAt(logs = [], endIso = new Date().toISOString()) {
  if (!Array.isArray(logs) || logs.length === 0) return logs
  let changed = false
  const result = logs.map((log) => {
    if (!log || isStoppedInterruptionLog(log)) return log
    changed = true
    const startRaw = log.start_time || log.StartTime || log.created_at
    // BUG-042: a back-dated completion/cancel can land before the active log
    // started. Clamp the closing instant to the log start so no inverted
    // interval (end_time < start_time) or future-dated end is stored.
    const { startMs, effectiveEndIso, effectiveEndMs } = resolveClampedInterruptionInterval(startRaw, endIso)
    const diffMs = Number.isFinite(startMs) && Number.isFinite(effectiveEndMs) ? Math.max(0, effectiveEndMs - startMs) : 0
    const duration_minutes = Math.floor(diffMs / (1000 * 60))
    const duration_hours = Math.round((duration_minutes / 60) * 100) / 100
    return {
      ...log,
      end_time: effectiveEndIso,
      resumed_at: effectiveEndIso,
      duration_minutes,
      duration_hours,
      is_active: false,
    }
  })
  return changed ? result : logs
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
  const start = resolveWorkOrderStartValue(compJob)
  const end = `${compEndDate}T${normalizeEndTimeString(compEndTime)}`
  const interruptions = closeActiveInterruptionsAt(getJobInterruptions(compJob), end)
  return calculateDuration(start, end, interruptions)
}

// Single source of truth for the start used by duration math and the
// end-before-start completion guard.
export function resolveWorkOrderStartValue(job) {
  if (!job) return null
  return job.StartTimestamp || job.DateStart || (job.StartDate && job.StartTime ? (String(job.StartTime).includes('T') ? job.StartTime : `${job.StartDate}T${job.StartTime}`) : null) || job.created_at
}
