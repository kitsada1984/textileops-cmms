import { format, addDays } from 'date-fns'

/**
 * Parses a raw date value and returns a valid Date instance, or null when missing/invalid.
 */
export function parseValidDate(rawValue) {
  if (rawValue === null || rawValue === undefined) return null
  const text = String(rawValue).trim()
  if (!text || text === '-' || text === '—' || text === 'N/A') return null
  const parsed = rawValue instanceof Date ? rawValue : new Date(rawValue)
  return Number.isNaN(parsed.getTime()) ? null : parsed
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
