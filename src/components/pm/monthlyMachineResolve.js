import { format } from 'date-fns'
import { isDeletedRecord } from '../../features/workorders/workOrderNormalize.js'
import { parseValidDate } from '../../utils/safeDate.js'

export function extractLocalScheduleDateStr(rawValue) {
  const text = String(rawValue || '').trim()
  if (!text) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const parsed = parseValidDate(text)
  if (!parsed) return ''
  return format(parsed, 'yyyy-MM-dd')
}

// Pure helpers moved verbatim from resolveItemMachine
// (matching stages and field resolution only — no storage I/O).

// 1. Try matching by Serial_OLD / KI
export function matchMachineBySerial(effectiveList, rawKI) {
  return effectiveList.find(m => {
    const serial = String((m || {}).Serial_OLD || (m || {}).ki || (m || {}).Machine_KI || '').trim()
    if (rawKI && serial && rawKI.toUpperCase() === serial.toUpperCase()) return true
    return false
  })
}

// 2. If no match by KI, try matching by current machine code (if not generic)
export function matchMachineByCode(effectiveList, rawMC) {
  return effectiveList.find(m => {
    const code = String((m || {}).NewMC || (m || {}).mc || (m || {}).Machine_MC || '').trim()
    if (code && rawMC.toUpperCase() === code.toUpperCase()) return true
    return false
  })
}

// 3. Fallback for generic MC-XX without KI: match by slot index if applicable
export function matchMachineBySlot(effectiveList, rawMC) {
  const idxMatch = rawMC.match(/^MC-(\d+)$/i)
  if (idxMatch) {
    const slot = parseInt(idxMatch[1], 10) - 1
    if (slot >= 0 && slot < effectiveList.length) {
      return effectiveList[slot]
    }
  }
  return undefined
}

export function resolveMatchedCodes(item, matched) {
  const m = matched || {}
  return {
    mc: matched
      ? String(m.NewMC || m.mc || m.Machine_MC || '').trim() || item.mc
      : item.mc,
    ki: matched
      ? String(m.Serial_OLD || m.ki || m.Machine_KI || '').trim() || item.ki
      : item.ki,
  }
}

export function resolveMatchedMeta(item, matched) {
  const m = matched || {}
  return {
    location: (matched && String(m.Location || m.location || '').trim())
      ? String(m.Location || m.location || '').trim()
      : item.location,
    type: (matched && String(m.Type || m.type || '').trim())
      ? String(m.Type || m.type || '').trim()
      : item.type,
  }
}

export function resolveMatchedSchedule(item, matched, getPMCountdown) {
  const m = matched || {}
  const nextPmDate = (matched && (m.nextPmDate || m.Next_PM_Date)) || item.nextPmDate || ''
  const lastPmDate = (matched && (m.lastPmDate || m.Last_PM_Date)) || item.lastPmDate || ''
  const countdown = nextPmDate ? getPMCountdown(nextPmDate) : null
  return {
    nextPmDate,
    lastPmDate,
    countdownDays: countdown ? countdown.days : (item.countdownDays ?? null),
    countdownLabel: (countdown && countdown.label) ? countdown.label : (item.countdownLabel || '—'),
    countdownColor: (countdown && countdown.color) ? countdown.color : (item.countdownColor || 'gray'),
  }
}

export function matchPmPlan(pmPlans, ki, mc) {
  let matchedPlan = null
  if (Array.isArray(pmPlans) && pmPlans.length > 0) {
    if (ki) {
      matchedPlan = pmPlans.find(p => {
        const pKI = String(p.Machine_KI || p.ki || p.Serial_OLD || '').trim().toUpperCase()
        return pKI && pKI === ki
      })
    }
    if (!matchedPlan && mc) {
      matchedPlan = pmPlans.find(p => {
        const pMC = String(p.Machine_MC || p.mc || p.NewMC || '').trim().toUpperCase()
        return pMC && pMC === mc
      })
    }
  }
  return matchedPlan
}

export function isMonthlyPmWorkOrder(wo, targetPrefix, isSystemWorkOrder) {
  if (!wo || isDeletedRecord(wo) || (typeof isSystemWorkOrder === 'function' && isSystemWorkOrder(wo))) return false
  const type = String(wo.JobType || wo.Job_Type || wo.job_type || wo.jobType || '').toUpperCase()
  if (type !== 'PM') return false
  const sDate = extractLocalScheduleDateStr(wo.StartDate || wo.DateStart || wo.StartTime || wo.StartTimestamp || wo.created_at)
  const eDate = extractLocalScheduleDateStr(wo.EndDate || wo.DateEnd || wo.EndTime || wo.EndTimestamp)
  return (sDate && sDate.startsWith(targetPrefix)) || (eDate && eDate.startsWith(targetPrefix))
}

export function matchSyncMachine(effectiveMachines, woKI, woMC) {
  return effectiveMachines.find(m => {
    const mSerial = String(m?.Serial_OLD || m?.ki || m?.Machine_KI || '').trim()
    const mCode = String(m?.NewMC || m?.mc || m?.Machine_MC || '').trim()
    if (woKI && mSerial && woKI.toUpperCase() === mSerial.toUpperCase()) return true
    if (woMC && mCode && woMC.toUpperCase() === mCode.toUpperCase()) return true
    return false
  })
}

function normalizeMachineCode(value) {
  return String(value || '').trim().toUpperCase()
}

function isMachineMatch(item, effectiveKI, effectiveMC) {
  const itemMC = normalizeMachineCode(item.mc)
  const itemKI = normalizeMachineCode(item.ki)
  if (effectiveKI && itemKI && effectiveKI === itemKI) return true
  if (effectiveMC && itemMC && effectiveMC === itemMC) return true
  return false
}

function collectMachineMatchIndexes(list, effectiveKI, effectiveMC) {
  const normalizedKI = normalizeMachineCode(effectiveKI)
  const normalizedMC = normalizeMachineCode(effectiveMC)
  const indexes = []
  list.forEach((item, index) => {
    if (isMachineMatch(item, normalizedKI, normalizedMC)) indexes.push(index)
  })
  return indexes
}

export function isDateInPlannedWindow(item, dateStr) {
  const target = String(dateStr || '').trim()
  const start = String(item?.plannedStartDate || '').trim()
  if (!target || !start || target < start) return false
  const end = String(item?.plannedEndDate || '').trim()
  if (!end) return target === start
  return target <= end
}

export function selectSyncPlanItemIndex(
  items = [],
  { effectiveKI = '', effectiveMC = '', woId = '', startDate = '' } = {}
) {
  const list = Array.isArray(items) ? items : []
  const cleanWoId = String(woId || '').trim()
  if (cleanWoId) {
    const byWoIdx = list.findIndex(item => String(item.workOrderId || '').trim() === cleanWoId)
    if (byWoIdx >= 0) return byWoIdx
  }

  const machineIndexes = collectMachineMatchIndexes(list, effectiveKI, effectiveMC)

  // A block linked to its own work order belongs to that work order and must
  // never be claimed by another one. Only an unambiguous free block can be
  // claimed without guessing: the unique free window match, else the only free
  // machine block. Two or more free candidates are ambiguous and the caller
  // appends an unplanned item instead.
  const freeIndexes = machineIndexes.filter(index => !String(list[index].workOrderId || '').trim())
  const windowIndexes = freeIndexes.filter(index => isDateInPlannedWindow(list[index], startDate))
  if (windowIndexes.length === 1) return windowIndexes[0]
  if (windowIndexes.length > 1) return -1
  if (freeIndexes.length === 1) return freeIndexes[0]
  return -1
}

export function selectRemovalPlanItemIndex(
  items = [],
  { delWoId = '', effectiveKI = '', effectiveMC = '', startDate = '' } = {}
) {
  const list = Array.isArray(items) ? items : []
  const cleanWoId = String(delWoId || '').trim()
  if (cleanWoId) {
    const byWoIdx = list.findIndex(item => {
      const itemWoId = String(item.workOrderId || '').trim()
      const itemId = String(item.id || '')
      return itemWoId === cleanWoId || itemId.endsWith(`-UNPLANNED-${cleanWoId}`)
    })
    if (byWoIdx >= 0) return byWoIdx
  }

  const machineIndexes = collectMachineMatchIndexes(list, effectiveKI, effectiveMC)

  // Same free-only rule as the sync selector: a block linked to another work
  // order is never reset, and only a unique free candidate is actionable.
  const freeIndexes = machineIndexes.filter(index => !String(list[index].workOrderId || '').trim())
  const windowIndexes = freeIndexes.filter(index => isDateInPlannedWindow(list[index], startDate))
  if (windowIndexes.length === 1) return windowIndexes[0]
  if (windowIndexes.length > 1) return -1
  if (freeIndexes.length === 1) return freeIndexes[0]
  return -1
}

export function matchSyncPlanItem(updatedItems, effectiveKI, effectiveMC, woId = '', startDate = '') {
  return selectSyncPlanItemIndex(updatedItems, { effectiveKI, effectiveMC, woId, startDate })
}
