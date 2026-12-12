import { format, addDays } from 'date-fns'

/**
 * Parses a raw date value and returns a valid Date instance, or null when missing/invalid.
 */
export function parseValidDate(rawValue) {
  if (rawValue === null || rawValue === undefined) return null
  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime()) ? null : rawValue
  }
  const text = String(rawValue).trim()
  if (!text || text === '-' || text === '—' || text === 'N/A') return null
  // SQLite CURRENT_TIMESTAMP produces "YYYY-MM-DD HH:MM:SS" in UTC without TZ suffix
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text
  const parsed = new Date(normalized)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

// The completion clamp only covers ends less than one minute before the start;
// an end at or beyond this tolerance is rejected instead of being saved as a
// COMPLETED row with a negative duration.
export const WORK_ORDER_END_START_TOLERANCE_MS = 60_000

/**
 * True when the end time is at or before `start - tolerance` (60s by default).
 * Missing/invalid dates return false so existing required-field checks handle them.
 */
export function shouldRejectEndBeforeStart(startValue, endValue, toleranceMs = WORK_ORDER_END_START_TOLERANCE_MS) {
  const start = parseValidDate(startValue)
  const end = parseValidDate(endValue)
  if (!start || !end) return false
  return end.getTime() <= start.getTime() - toleranceMs
}

/**
 * Formats a date safely with date-fns, returning fallback when the input is invalid.
 */
export function formatSafeDate(rawValue, pattern = 'dd/MM/yyyy', fallback = '—') {
  const dateObj = parseValidDate(rawValue)
  if (!dateObj) return fallback
  try {
    return format(dateObj, pattern)
  } catch {
    return fallback
  }
}

/**
 * Adds days to a date safely and formats it, returning fallback when invalid.
 */
export function addDaysFormattedSafe(rawValue, days, pattern = 'yyyy-MM-dd', fallback = '') {
  const dateObj = parseValidDate(rawValue)
  if (!dateObj) return fallback
  try {
    return format(addDays(dateObj, days), pattern)
  } catch {
    return fallback
  }
}
