import { format } from 'date-fns'
import { AppConfigAPI, CylinderAPI, WorkOrderAPI } from '../../api/entities'
import { isDeletedRecord } from '../../features/workorders/workOrderNormalize.js'
import { extractLocalScheduleDateStr } from './monthlyMachineResolve.js'

// Sync-pipeline steps moved verbatim from syncPMWorkOrderToMonthlySchedule
// (same I/O order and fallbacks — orchestration stays in the caller).

function parseYearMonthFromDateStr(dateStr) {
  if (!dateStr) return null
  const [yearStr, monthStr] = dateStr.split('-')
  const targetYear = parseInt(yearStr, 10)
  const targetMonth = parseInt(monthStr, 10)
  if (isNaN(targetYear) || isNaN(targetMonth)) return null
  return {
    targetYear,
    targetMonth,
    configKey: `pm_monthly_schedule_${targetYear}-${String(targetMonth).padStart(2, '0')}`,
  }
}

export function resolveScheduleTargetMonths(workOrder) {
  if (!workOrder) return []
  const jobType = String(workOrder.JobType || workOrder.Job_Type || workOrder.job_type || workOrder.jobType || '').toUpperCase()
  if (jobType !== 'PM') return []

  const rawStart = workOrder.StartDate || workOrder.DateStart || workOrder.StartTime || workOrder.StartTimestamp || workOrder.created_at || ''
  const rawEnd = workOrder.EndDate || workOrder.DateEnd || workOrder.EndTime || workOrder.EndTimestamp || ''
  const hasExplicitDate = Boolean(String(rawStart).trim() || String(rawEnd).trim())

  const sDate = extractLocalScheduleDateStr(rawStart)
  const eDate = extractLocalScheduleDateStr(rawEnd)

  const candidates = []
  if (sDate) candidates.push(sDate)
  if (eDate) candidates.push(eDate)
  if (!hasExplicitDate && candidates.length === 0) {
    candidates.push(format(new Date(), 'yyyy-MM-dd'))
  }

  const seen = new Set()
  const targets = []
  for (const dateStr of candidates) {
    const target = parseYearMonthFromDateStr(dateStr)
    if (target && !seen.has(target.configKey)) {
      seen.add(target.configKey)
      targets.push(target)
    }
  }
  return targets
}

export function resolveScheduleTargetMonth(workOrder) {
  const targets = resolveScheduleTargetMonths(workOrder)
  return targets[0] || null
}

export function createKeyedTaskQueue() {
  const tails = new Map()
  return function enqueue(key, task) {
    const tail = tails.get(key) || Promise.resolve()
    const run = tail.catch(() => {}).then(task)
    tails.set(key, run)
    return run.finally(() => {
      if (tails.get(key) === run) tails.delete(key)
    })
  }
}

export function createScheduleConflictError() {
  return Object.assign(
    new Error('ตาราง PM รายเดือนถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก กรุณาลองใหม่อีกครั้ง'),
    { code: 'PM_SCHEDULE_CONFLICT' }
  )
}

export function createScheduleReadFailedError() {
  return Object.assign(
    new Error('อ่านข้อมูลแผน PM จากเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่'),
    { code: 'PM_SCHEDULE_READ_FAILED' }
  )
}

/**
 * An explicit "Save Plan" writes the rows the user is looking at, but the month
 * may have gained items from another device since this page loaded. Rebuild the
 * write on top of the live month: a live row with the same id keeps the local
 * (snapshot) values, live-only rows are kept as they are, and snapshot-only ids
 * are NOT re-added (another device deleted them on purpose).
 */
export function mergeExplicitScheduleSave(liveItems, snapshotItems) {
  const live = Array.isArray(liveItems) ? liveItems : []
  const snapshotById = new Map()
  if (Array.isArray(snapshotItems)) {
    for (const item of snapshotItems) {
      if (!item || typeof item !== 'object') continue
      const id = item.id
      if (!id || snapshotById.has(id)) continue
      snapshotById.set(id, item)
    }
  }
  return live.map((item) => {
    const id = item && typeof item === 'object' ? item.id : undefined
    return id && snapshotById.has(id) ? snapshotById.get(id) : item
  })
}

export async function loadScheduleSnapshot(configKey) {
  // 1. Load current items (and the row version that produced them) from
  // AppConfigAPI / localStorage. The version must travel with the items: a
  // compare-and-set anchored to a version re-read later cannot detect a write
  // that landed between this load and the persist.
  let currentItems = []
  let updatedAt = null
  let readFailed = false
  try {
    const local = typeof localStorage !== 'undefined' ? localStorage.getItem(configKey) : null
    if (local) {
      const parsed = JSON.parse(local)
      if (Array.isArray(parsed)) currentItems = parsed
    }
  } catch {}

  try {
    // No inner .catch(() => []): a cloud read failure must be distinguishable
    // from "this month has no config row", otherwise persist would treat an
    // unreadable version as a legacy row and write unguarded.
    const list = await AppConfigAPI.list()
    const found = list.find(c => c.key === configKey)
    let foundValidItems = false
    if (found && found.value !== undefined && found.value !== null) {
      const parsed = JSON.parse(found.value)
      if (Array.isArray(parsed)) {
        currentItems = parsed
        foundValidItems = true
      }
      updatedAt = found.updated_at ?? null
    }
    if (!foundValidItems) {
      // Cloud read succeeded and confirmed the month has no schedule row: the
      // stale local cache must not resurrect a month another device deleted.
      currentItems = []
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(configKey)
      } catch {}
    }
  } catch {
    readFailed = true
  }
  return { items: currentItems, updatedAt, readFailed }
}

export async function loadScheduleItems(configKey) {
  const { items } = await loadScheduleSnapshot(configKey)
  return items
}

export async function loadSyncMachines(machines, loadFallback) {
  // 2. Load machines if not passed
  let effectiveMachines = Array.isArray(machines) && machines.length > 0 ? machines : []
  if (effectiveMachines.length === 0) {
    try {
      const rawCylinders = await CylinderAPI.list().catch(() => [])
      if (Array.isArray(rawCylinders) && rawCylinders.length > 0) {
        effectiveMachines = rawCylinders
      }
    } catch {}
    if (effectiveMachines.length === 0) {
      effectiveMachines = loadFallback()
    }
  }
  return effectiveMachines
}

/**
 * True only when the provider says the table itself is absent (not a column or
 * a transient error), so a local-mirror fallback is legitimate.
 */
export function isMissingScheduleTableError(err) {
  if (!err) return false
  if (err.status === 404 || err.code === '42P01' || err.code === 'PGRST205') return true
  return /no such table|could not find the table|relation .* does not exist|failed to parse url/i.test(
    String(err.message || err)
  )
}

export async function loadSyncWorkOrders(workOrder) {
  // 3. Fetch all WorkOrders for this month (or combine with this workOrder)
  let allWos = []
  let tableMissing = false
  try {
    allWos = await WorkOrderAPI.list()
  } catch (err) {
    // Only a genuinely absent table may fall back to the local mirror. A
    // transient read failure must abort the sync: computing the month from the
    // stale cache would persist an older progress state as success.
    if (!isMissingScheduleTableError(err)) throw createScheduleReadFailedError()
    tableMissing = true
    allWos = []
  }
  // A successful empty list means the server has no work orders; never
  // resurrect stale local mirror rows in that case.
  if (tableMissing && (!Array.isArray(allWos) || allWos.length === 0)) {
    try {
      const raw = typeof localStorage !== 'undefined' ? (localStorage.getItem('textileops_tbl_workorders') || localStorage.getItem('txops_tbl_workorders')) : null
      const parsed = raw ? JSON.parse(raw) : []
      allWos = Array.isArray(parsed) ? parsed : []
    } catch {}
  }
  if (!Array.isArray(allWos)) allWos = []
  // Ensure the current workOrder is in allWos (or replaces old version)
  const woId = workOrder.Job_ID || workOrder.WO_ID || workOrder.id
  const woIndex = allWos.findIndex(w => (w.Job_ID || w.WO_ID || w.id) === woId)
  if (woIndex >= 0) {
    allWos[woIndex] = { ...allWos[woIndex], ...workOrder }
  } else {
    allWos.push(workOrder)
  }
  return allWos
}

export async function persistScheduleItems(configKey, updatedItems, options = {}) {
  // 5. Persist to AppConfigAPI (and mirror to localStorage only when the cloud
  // write actually succeeded — a failed write must not leave a "saved" month
  // in the local cache that the next mount would render as truth).
  const jsonStr = JSON.stringify(updatedItems)

  try {
    // Do not treat an unreadable config table as "no existing row": the create
    // that follows would hit the UNIQUE(key) constraint and be reported to the
    // operator as "another user edited", hiding a connectivity failure.
    const list = await AppConfigAPI.list()
    const existing = list.find(c => c.key === configKey)
    if (existing) {
      // Compare-and-set on updated_at: another device that synced this month
      // after the caller loaded it must win. Pass the version from that load;
      // persist only resolves the row id here.
      const hasExpectedVersion = Object.prototype.hasOwnProperty.call(options, 'expectedUpdatedAt')
      const expectedUpdatedAt = hasExpectedVersion ? options.expectedUpdatedAt : (existing.updated_at ?? null)
      if (hasExpectedVersion && !expectedUpdatedAt && existing.updated_at) {
        // The caller loaded this month but could not read its version (the
        // cloud read failed at load time). Writing unguarded now would clobber
        // whatever the row holds, so fail closed: conflict, and let the sync
        // retry from a freshly loaded snapshot.
        throw createScheduleConflictError()
      }
      if (expectedUpdatedAt) {
        await AppConfigAPI.updateCas(
          existing.id || existing._id,
          { value: jsonStr },
          {
            expectedUpdatedAt,
            conflictCode: 'PM_SCHEDULE_CONFLICT',
            conflictMessage: createScheduleConflictError().message,
          }
        )
      } else {
        // Rows created before the version column existed have nothing to
        // compare against; keep the previous (unguarded) behaviour for them.
        await AppConfigAPI.update(existing.id || existing._id, { value: jsonStr })
      }
    } else {
      try {
        await AppConfigAPI.create({ key: configKey, value: jsonStr })
      } catch (err) {
        // Another device created this month's row between our list() and the
        // create: the UNIQUE(key) violation must surface as a conflict so the
        // caller retries from a freshly loaded snapshot instead of silently
        // dropping the loser's computed progress.
        if (/unique|duplicate|constraint/i.test(String(err?.message || err))) throw createScheduleConflictError()
        throw err
      }
    }
  } catch (e) {
    if (e?.code === 'PM_SCHEDULE_CONFLICT') throw e
    console.warn('Could not persist updated PM monthly schedule to AppConfigAPI:', e)
    // A failed cloud write must not look like a saved schedule: propagate so
    // the caller skips its optimistic dispatch instead of showing a month that
    // was never persisted.
    throw e
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(configKey, jsonStr)
    }
  } catch {}
  return jsonStr
}

// Shared per-config-key queue for every UI-side schedule write. The background
// WO sync uses the same queue so an explicit save can never interleave with a
// sync read-modify-write on the same month.
export const scheduleSyncQueue = createKeyedTaskQueue()

/**
 * Applies a caller mutation to the live month snapshot and persists it with the
 * snapshot's `updated_at`. One conflict retry re-applies the mutation to a
 * freshly loaded month, so the other device's items survive underneath it.
 * A non-array mutation result (or a promise resolving to a non-array) is
 * rejected before anything is written.
 */
export async function saveScheduleItems({ configKey, mutate, attempts = 2 }) {
  const apply = typeof mutate === 'function' ? mutate : () => mutate
  return scheduleSyncQueue(configKey, async () => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const { items, updatedAt, readFailed } = await loadScheduleSnapshot(configKey)
      const nextItems = await apply(items, { attempt })
      if (!Array.isArray(nextItems)) {
        throw new Error('PM schedule mutation must return an array of items')
      }
      if (readFailed) {
        // Without a readable version there is no guarded write to attempt;
        // re-load once instead of skipping the compare-and-set blind. A second
        // failure is a read/connectivity failure, not "another user edited".
        if (attempt < attempts - 1) continue
        throw createScheduleReadFailedError()
      }
      try {
        await persistScheduleItems(configKey, nextItems, { expectedUpdatedAt: updatedAt })
        dispatchScheduleUpdated(configKey, null, null, nextItems)
        return nextItems
      } catch (err) {
        if (err?.code !== 'PM_SCHEDULE_CONFLICT' || attempt === attempts - 1) throw err
      }
    }
    // Defensive: the loop always returns on success or throws on failure.
    throw createScheduleConflictError()
  })
}

export function dispatchScheduleUpdated(configKey, targetYear, targetMonth, updatedItems) {
  // 6. Dispatch custom event so any open PMMonthlyScheduleView updates immediately!
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('textileops_pm_schedule_updated', {
      detail: { key: configKey, year: targetYear, month: targetMonth, items: updatedItems }
    }))
  }
}

export async function loadRemainingWorkOrders(deletedWorkOrder) {
  // 3b. Fetch all WorkOrders excluding the deleted one
  let allWos = []
  let tableMissing = false
  try {
    allWos = await WorkOrderAPI.list()
  } catch (err) {
    // A transient read must abort: the stale mirror could resurrect the deleted
    // work order (or an older status) into the monthly plan.
    if (!isMissingScheduleTableError(err)) throw createScheduleReadFailedError()
    tableMissing = true
    allWos = []
  }
  if (tableMissing && (!Array.isArray(allWos) || allWos.length === 0)) {
    try {
      const raw = typeof localStorage !== 'undefined' ? (localStorage.getItem('textileops_tbl_workorders') || localStorage.getItem('txops_tbl_workorders')) : null
      const parsed = raw ? JSON.parse(raw) : []
      allWos = Array.isArray(parsed) ? parsed : []
    } catch {}
  }
  const delWoId = deletedWorkOrder.Job_ID || deletedWorkOrder.WO_ID || deletedWorkOrder.id
  return allWos.filter(w => {
    if (!w || isDeletedRecord(w)) return false
    const id = w.Job_ID || w.WO_ID || w.id
    return id && id !== delWoId
  })
}
