/**
 * src/modules/repair/statusHistory.js
 * Pure domain helpers for tracking, serializing, and computing time spent
 * per status across both Work Orders and Repair Requests (Model A compliant:
 * zero DB schema changes; stored inside JSON metadata / <!--STATUS_HIST:...-->).
 */

export const FINISHED_COMPLETED_ALIASES = new Set([
  'COMPLETED',
  'เสร็จสิ้น',
  'ซ่อมเสร็จ',
  'แก้ไขสำเร็จ',
])

export const FINISHED_CANCELLED_ALIASES = new Set([
  'CANCELLED',
  'ยกเลิก',
  'REJECTED',
  'ไม่อนุมัติ',
])

export function isFinishedStatusValue(status) {
  const raw = String(status || '').trim()
  const upper = raw.toUpperCase()
  return (
    FINISHED_COMPLETED_ALIASES.has(upper) ||
    FINISHED_COMPLETED_ALIASES.has(raw) ||
    FINISHED_CANCELLED_ALIASES.has(upper) ||
    FINISHED_CANCELLED_ALIASES.has(raw)
  )
}

export function isCompletedStatusValue(status) {
  const raw = String(status || '').trim()
  const upper = raw.toUpperCase()
  return FINISHED_COMPLETED_ALIASES.has(upper) || FINISHED_COMPLETED_ALIASES.has(raw)
}

export function isCancelledStatusValue(status) {
  const raw = String(status || '').trim()
  const upper = raw.toUpperCase()
  return FINISHED_CANCELLED_ALIASES.has(upper) || FINISHED_CANCELLED_ALIASES.has(raw)
}

// The single open-status set for repair targets: the statuses an interruption
// may pull a technician from (start) and must release them from (stop/delete).
// Values are compared upper-cased only — no Thai aliases — so start eligibility
// stays exactly what it is today. Paused statuses (WAITING_PARTS /
// WAITING_SUMMARY / WAITING_DYE_TEST) stay paused when their last technician is
// pulled; only APPROVED / IN_PROGRESS fall back to WAITING_TECH.
export const OPEN_REPAIR_STATUSES = new Set([
  'PENDING',
  'WAITING_TECH',
  'APPROVED',
  'WAIT_PARTS',
  'WAITING_PARTS',
  'IN_PROGRESS',
  'WAITING_SUMMARY',
  'WAITING_DYE_TEST',
])

const OPEN_REPAIR_STATUS_ALIASES = new Set([
  'OPEN',
  'IN_PROGRESS',
  'กำลังทำ',
  'กำลังซ่อม',
  'กำลังดำเนินการ',
  'WAITING_TECH',
  'รอช่าง',
  'WAIT_PARTS',
  'WAITING_PARTS',
  'รออะไหล่',
  'WAITING_SUMMARY',
  'รอสรุป',
  'WAITING_DYE_TEST',
  'รอเทส-ย้อม',
  'รอเทสย้อม',
  'PENDING',
  'รออนุมัติ',
  'รอแก้ไข',
  'APPROVED',
  'อนุมัติแล้ว',
])

export function createClientEntryId(prefix = 'ID') {
  const safePrefix = String(prefix || 'ID').trim().toUpperCase()
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10)
  return `${safePrefix}-${Date.now()}-${rand}`
}

export function isOpenRepairStatus(status) {
  const raw = String(status ?? '').trim()
  if (!raw) return false
  const upper = raw.toUpperCase()
  return OPEN_REPAIR_STATUS_ALIASES.has(upper) || OPEN_REPAIR_STATUS_ALIASES.has(raw)
}

export function canonicalizeTimelineStatus(status) {
  const raw = String(status || '').trim()
  const upper = raw.toUpperCase()
  if (FINISHED_CANCELLED_ALIASES.has(upper) || FINISHED_CANCELLED_ALIASES.has(raw)) {
    return upper === 'REJECTED' || raw === 'ไม่อนุมัติ' ? 'REJECTED' : 'CANCELLED'
  }
  if (FINISHED_COMPLETED_ALIASES.has(upper) || FINISHED_COMPLETED_ALIASES.has(raw)) {
    return 'COMPLETED'
  }
  if (upper === 'WAITING_TECH' || raw === 'รอช่าง') return 'WAITING_TECH'
  if (upper === 'WAIT_PARTS' || upper === 'WAITING_PARTS' || raw === 'รออะไหล่') return 'WAITING_PARTS'
  if (upper === 'WAITING_SUMMARY' || raw === 'รอสรุป') return 'WAITING_SUMMARY'
  if (upper === 'WAITING_DYE_TEST' || raw === 'รอเทส-ย้อม' || raw === 'รอเทสย้อม') return 'WAITING_DYE_TEST'
  if (upper === 'PENDING' || raw === 'รออนุมัติ' || raw === 'รอแก้ไข') return 'PENDING'
  if (upper === 'APPROVED' || raw === 'อนุมัติแล้ว') return 'APPROVED'
  return 'IN_PROGRESS'
}

export const STATUS_DISPLAY_META = {
  PENDING: { label: 'รออนุมัติ', icon: '🕒', colorClass: 'text-amber-600 dark:text-amber-400' },
  APPROVED: { label: 'อนุมัติแล้ว', icon: '☑️', colorClass: 'text-indigo-600 dark:text-indigo-400' },
  WAITING_TECH: { label: 'รอช่าง', icon: '🟠', colorClass: 'text-orange-600 dark:text-orange-400' },
  IN_PROGRESS: { label: 'กำลังทำ', icon: '🟡', colorClass: 'text-amber-600 dark:text-amber-400' },
  WAITING_PARTS: { label: 'รออะไหล่', icon: '🟣', colorClass: 'text-purple-600 dark:text-purple-400' },
  WAITING_SUMMARY: { label: 'รอสรุป', icon: '🔵', colorClass: 'text-blue-600 dark:text-blue-400' },
  WAITING_DYE_TEST: { label: 'รอเทส-ย้อม', icon: '🧪', colorClass: 'text-teal-600 dark:text-teal-400' },
  COMPLETED: { label: 'เสร็จสิ้น', icon: '🟢', colorClass: 'text-emerald-600 dark:text-emerald-400' },
  CANCELLED: { label: 'ยกเลิก', icon: '⚪', colorClass: 'text-slate-500 dark:text-slate-400' },
  REJECTED: { label: 'ไม่อนุมัติ', icon: '🔴', colorClass: 'text-rose-600 dark:text-rose-400' },
}

const STATUS_HIST_TAG_RE = /<!--STATUS_HIST:(\[[\s\S]*?\])-->/g

export function stripStatusHistTag(text) {
  if (typeof text !== 'string') return text
  return text.replace(STATUS_HIST_TAG_RE, '').trim()
}

export function extractStatusHistFromTag(text) {
  if (typeof text !== 'string') return []
  const match = text.match(/<!--STATUS_HIST:(\[[\s\S]*?\])-->/)
  if (!match) return []
  try {
    const parsed = JSON.parse(match[1])
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function parseStatusHistory(record) {
  if (!record) return []
  if (Array.isArray(record)) return record

  const candidates = [
    record.StatusHistory,
    record.status_history,
  ]
  for (const cand of candidates) {
    if (Array.isArray(cand) && cand.length > 0) return cand
    if (typeof cand === 'string' && cand.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(cand)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      } catch {}
    }
  }

  // Check JSON Comment (synced workorders) or <!--STATUS_HIST:[...]--> tag
  const rawComment = typeof record.Comment === 'string' ? record.Comment.trim() : ''
  if (rawComment.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComment)
      if (Array.isArray(parsed?.status_history) && parsed.status_history.length > 0) {
        return parsed.status_history
      }
    } catch {}
  }
  if (rawComment) {
    const fromCommentTag = extractStatusHistFromTag(rawComment)
    if (fromCommentTag.length > 0) return fromCommentTag
  }

  // Check Repair Request embedded <!--PROD:{...,status_history}-->
  const rawProb = String(record.raw_problem_description || record.problem_description || '')
  const prodMatch = rawProb.match(/<!--PROD:(\{[\s\S]*?\})-->/)
  if (prodMatch) {
    try {
      const parsed = JSON.parse(prodMatch[1])
      if (Array.isArray(parsed?.status_history) && parsed.status_history.length > 0) {
        return parsed.status_history
      }
    } catch {}
  }

  return []
}

/**
 * Encodes `status_history` into WorkOrder `Comment` without disturbing plain-text
 * workorder comments when read back via stripStatusHistTag / WorkOrderAPI.list.
 */
export function encodeStatusHistoryIntoWorkOrderComment(rawComment, history) {
  if (!Array.isArray(history) || history.length === 0) return rawComment
  const str = typeof rawComment === 'string' ? rawComment : ''
  const trimmed = str.trim()

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify({ ...parsed, status_history: history })
      }
    } catch {}
  }

  const baseText = stripStatusHistTag(str)
  const tag = `<!--STATUS_HIST:${JSON.stringify(history)}-->`
  return baseText ? `${baseText}\n${tag}` : tag
}

const INTERRUPT_LOGS_TAG_RE = /<!--INTERRUPT_LOGS:(\[[\s\S]*?\])-->/g

export function stripInterruptionLogsTag(text) {
  if (typeof text !== 'string') return text
  return text.replace(INTERRUPT_LOGS_TAG_RE, '').trim()
}

export function extractInterruptionLogsFromTag(text) {
  if (typeof text !== 'string') return []
  const match = text.match(/<!--INTERRUPT_LOGS:(\[[\s\S]*?\])-->/)
  if (!match) return []
  try {
    const parsed = JSON.parse(match[1])
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function parseInterruptionLogs(record) {
  if (!record) return []
  if (Array.isArray(record)) return record

  const candidates = [
    record.Interruption_Logs,
    record.interruption_logs,
    record.Lost_Time_Logs,
  ]
  for (const cand of candidates) {
    if (Array.isArray(cand)) return cand
    if (typeof cand === 'string' && cand.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(cand)
        if (Array.isArray(parsed)) return parsed
      } catch {}
    }
  }

  const rawComment = typeof record.Comment === 'string' ? record.Comment.trim() : ''
  if (rawComment.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComment)
      if (Array.isArray(parsed?.interruption_logs)) {
        return parsed.interruption_logs
      }
    } catch {}
  }
  if (rawComment) {
    return extractInterruptionLogsFromTag(rawComment)
  }

  return []
}

export function encodeInterruptionLogsIntoWorkOrderComment(rawComment, logs) {
  if (!Array.isArray(logs)) return rawComment
  const str = typeof rawComment === 'string' ? rawComment : ''
  const trimmed = str.trim()

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify({ ...parsed, interruption_logs: logs })
      }
    } catch {}
  }

  const baseText = stripInterruptionLogsTag(str)
  if (logs.length === 0) return baseText
  const tag = `<!--INTERRUPT_LOGS:${JSON.stringify(logs)}-->`
  return baseText ? `${baseText}\n${tag}` : tag
}

const DAILY_LOGS_TAG_RE = /<!--DAILY_LOGS:(\[[\s\S]*?\])-->/g

export function stripDailyLogsTag(text) {
  if (typeof text !== 'string') return text
  return text.replace(DAILY_LOGS_TAG_RE, '').trim()
}

export function extractDailyLogsFromTag(text) {
  if (typeof text !== 'string') return null
  const match = text.match(/<!--DAILY_LOGS:(\[[\s\S]*?\])-->/)
  if (!match) return null
  try {
    const parsed = JSON.parse(match[1])
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function encodeDailyLogsIntoWorkOrderComment(rawComment, logs) {
  if (!Array.isArray(logs)) return rawComment
  const str = typeof rawComment === 'string' ? rawComment : ''
  const trimmed = str.trim()

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const next = { ...parsed }
        if (logs.length > 0) {
          next.daily_logs = logs
        } else {
          delete next.daily_logs
        }
        return JSON.stringify(next)
      }
    } catch {}
  }

  const baseText = stripDailyLogsTag(str)
  if (logs.length === 0) return baseText
  const tag = `<!--DAILY_LOGS:${JSON.stringify(logs)}-->`
  return baseText ? `${baseText}\n${tag}` : tag
}

const WO_META_TAG_RE = /<!--WO_META:(\{[\s\S]*?\})-->/g

export function stripWoMetaTag(text) {
  if (typeof text !== 'string') return text
  return text.replace(WO_META_TAG_RE, '').trim()
}

export function extractWoMetaFromTag(text) {
  if (typeof text !== 'string') return null
  const match = text.match(/<!--WO_META:(\{[\s\S]*?\})-->/)
  if (!match) return null
  try {
    const parsed = JSON.parse(match[1])
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function parseWoMeta(record) {
  if (!record || typeof record !== 'object') return null
  const rawComment = typeof record.Comment === 'string'
    ? record.Comment.trim()
    : (typeof record.comment === 'string' ? record.comment.trim() : '')
  if (!rawComment) return null
  if (rawComment.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawComment)
      if (parsed?._wo_meta && typeof parsed._wo_meta === 'object' && !Array.isArray(parsed._wo_meta)) {
        return parsed._wo_meta
      }
    } catch {}
  }
  return extractWoMetaFromTag(rawComment)
}

export function encodeWoMetaIntoWorkOrderComment(rawComment, meta) {
  const str = typeof rawComment === 'string' ? rawComment : ''
  const trimmed = str.trim()
  const cleanMeta = {}
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    for (const [k, v] of Object.entries(meta)) {
      if (v !== undefined && v !== null && v !== '') {
        cleanMeta[k] = v
      }
    }
  }
  const hasKeys = Object.keys(cleanMeta).length > 0

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const next = { ...parsed }
        if (hasKeys) {
          next._wo_meta = cleanMeta
        } else {
          delete next._wo_meta
        }
        return JSON.stringify(next)
      }
    } catch {}
  }

  const baseText = stripWoMetaTag(str)
  if (!hasKeys) return baseText
  const tag = `<!--WO_META:${JSON.stringify(cleanMeta)}-->`
  return baseText ? `${baseText}\n${tag}` : tag
}

/**
 * Appends a transition entry to a status timeline. Closes any open segment with `nowIso`.
 * No-ops if the latest segment already has the exact same canonical status and is still open.
 */
export function appendStatusHistoryEntry(
  existingHistory = [],
  nextStatus,
  { nowIso = new Date().toISOString(), techNames = [], note = '' } = {}
) {
  const canonicalNext = canonicalizeTimelineStatus(nextStatus)
  const history = Array.isArray(existingHistory)
    ? existingHistory.map((e) => ({ ...e }))
    : parseStatusHistory(existingHistory)

  const techsStr = Array.isArray(techNames)
    ? techNames.filter(Boolean).join(', ')
    : String(techNames || '').trim()

  if (history.length > 0) {
    const last = history[history.length - 1]
    if (last && canonicalizeTimelineStatus(last.status) === canonicalNext && (!last.end_at || isFinishedStatusValue(canonicalNext))) {
      if (techsStr && !last.techs) {
        history[history.length - 1] = { ...last, techs: techsStr }
      }
      return history
    }
    if (last && !last.end_at) {
      history[history.length - 1] = { ...last, end_at: nowIso }
    }
  }

  const entry = {
    status: canonicalNext,
    start_at: nowIso,
    end_at: isFinishedStatusValue(canonicalNext) ? nowIso : null,
    ...(techsStr ? { techs: techsStr } : {}),
    ...(note ? { note } : {}),
  }

  return [...history, entry]
}

export function formatShortDurationThai(ms) {
  const totalMins = Math.max(0, Math.floor((ms || 0) / 60000))
  const days = Math.floor(totalMins / (60 * 24))
  const hours = Math.floor((totalMins % (60 * 24)) / 60)
  const mins = totalMins % 60
  if (days > 0) return hours > 0 ? `${days} วัน ${hours} ชม.` : `${days} วัน`
  if (hours > 0) return mins > 0 ? `${hours} ชม. ${mins} น.` : `${hours} ชม.`
  return `${mins} น.`
}

/**
 * Computes per-status cumulative elapsed duration from a timeline.
 */
export function computeStatusDurations(
  recordOrHistory,
  { currentStatus = null, fallbackStartIso = null, nowIso = new Date().toISOString() } = {}
) {
  let history = Array.isArray(recordOrHistory)
    ? recordOrHistory
    : parseStatusHistory(recordOrHistory)

  const recStatus = currentStatus || recordOrHistory?.Status || recordOrHistory?.status || ''
  const canonicalCurrent = recStatus ? canonicalizeTimelineStatus(recStatus) : null

  if ((!history || history.length === 0) && fallbackStartIso && canonicalCurrent) {
    history = [
      {
        status: canonicalCurrent,
        start_at: fallbackStartIso,
        end_at: isFinishedStatusValue(canonicalCurrent)
          ? (
              recordOrHistory?.EndTimestamp ||
              recordOrHistory?.DateEnd ||
              recordOrHistory?.completed_at ||
              recordOrHistory?.updated_at ||
              recordOrHistory?.approved_at ||
              nowIso
            )
          : null,
      },
    ]
  }

  if (!history || history.length === 0) return []

  const nowMs = new Date(nowIso).getTime()
  const buckets = new Map()

  for (const item of history) {
    const st = canonicalizeTimelineStatus(item?.status)
    const startMs = new Date(item?.start_at || '').getTime()
    if (!Number.isFinite(startMs)) continue
    const endMs = item?.end_at ? new Date(item.end_at).getTime() : (isFinishedStatusValue(st) ? startMs : nowMs)
    const diffMs = Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0
    buckets.set(st, (buckets.get(st) || 0) + diffMs)
  }

  const results = []
  for (const [st, ms] of buckets.entries()) {
    const meta = STATUS_DISPLAY_META[st] || STATUS_DISPLAY_META.IN_PROGRESS
    results.push({
      status: st,
      label: meta.label,
      icon: meta.icon,
      colorClass: meta.colorClass,
      ms,
      text: formatShortDurationThai(ms),
    })
  }
  return results
}

export function formatStatusDurationsText(durations = []) {
  if (!Array.isArray(durations) || durations.length === 0) return ''
  return durations
    .map((d) => `${d.icon} ${d.label} ${d.text}`)
    .join(' · ')
}
