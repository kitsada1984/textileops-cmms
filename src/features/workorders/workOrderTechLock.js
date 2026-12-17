// Shared work-order glue for the server-side technician lock protocol
// (BUG-081 v2). One business rule lives here so every write path (create,
// quick status, edit, daily-log save/delete) claims, commits and releases the
// same way.
import {
  claimTechnicianLocks,
  commitTechnicianLocks,
  releaseTechnicianLocks,
  resolveLockHolderIdentity,
  normalizeTechNames,
} from '../../api/techLockClient.js'
import { canonicalizeTimelineStatus } from '../../modules/repair/statusHistory.js'

export const TECH_LOCK_BUSY_TITLE = 'ช่างไม่ว่าง'
export const TECH_LOCK_UNAVAILABLE_TITLE = 'ตรวจสอบการจองช่างไม่สำเร็จ'
export const TECH_LOCK_COMMIT_FAILED_TITLE = 'ยืนยันการล็อกช่างไม่สำเร็จ'

/** `ช่างA (MC-01), ช่างB` for the conflicting technicians, or '' when unknown. */
export function formatTechLockConflicts(conflicts = []) {
  return (Array.isArray(conflicts) ? conflicts : [])
    .map((entry) => {
      const tech = String(entry?.tech || '').trim()
      if (!tech) return ''
      const holder = String(entry?.holderLabel || entry?.holderId || '').trim()
      return holder ? `${tech} (${holder})` : tech
    })
    .filter(Boolean)
    .join(', ')
}

/** Busy/unavailable toast for a failed claim; returns true when it warned. */
export function warnTechLockClaimFailure(toast, result) {
  if (result?.busy) {
    const detail = formatTechLockConflicts(result.conflicts)
    toast?.warning?.(
      TECH_LOCK_BUSY_TITLE,
      detail
        ? `ช่างต่อไปนี้ถูกจองในเครื่องอื่น: ${detail} กรุณาเลือกช่างที่ว่างหรือใช้ระบบแทรกงาน`
        : 'มีช่างถูกจองในเครื่องอื่น กรุณาเลือกช่างที่ว่างหรือใช้ระบบแทรกงาน'
    )
    return true
  }
  const reason = result?.error ? ` (${result.error})` : ''
  toast?.warning?.(
    TECH_LOCK_UNAVAILABLE_TITLE,
    `ไม่สามารถตรวจสอบการจองช่างกับเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง${reason}`
  )
  return true
}

/** Toast for a commit that could not confirm the claim after a successful save. */
export function warnTechLockCommitFailure(toast, result) {
  const detail = formatTechLockConflicts(result?.conflicts)
  if (result?.leaseLost) {
    toast?.error?.(
      TECH_LOCK_COMMIT_FAILED_TITLE,
      detail
        ? `การจองช่างของรายการนี้ไม่ถูกยืนยัน (สิทธิ์ถูกใช้โดยรายการอื่น): ${detail} กำลังคืนสถานะรายการเดิม`
        : 'การจองช่างของรายการนี้ไม่ถูกยืนยัน (สิทธิ์ถูกใช้โดยรายการอื่น) กำลังคืนสถานะรายการเดิม'
    )
    return
  }
  const reason = result?.error ? ` (${result.error})` : ''
  toast?.error?.(
    TECH_LOCK_COMMIT_FAILED_TITLE,
    `ไม่สามารถยืนยันการจองช่างกับเซิร์ฟเวอร์ได้${reason} ระบบยังจองช่างไว้ชั่วคราว กรุณาลองบันทึกอีกครั้งหรือตรวจสอบช่างซ้ำ`
  )
}

/** Strong warning when the pre-save row could not be restored after LEASE_LOST. */
export function warnTechLockRollbackFailure(toast, label = '') {
  const name = String(label || '').trim()
  const target = name ? `ใบสั่งงาน ${name}` : 'ใบสั่งงาน'
  toast?.error?.(
    'คืนสถานะใบสั่งงานไม่สำเร็จ',
    `ไม่สามารถคืนสถานะเดิมของ${target}ได้ รายการอาจถูกบันทึกเป็นกำลังทำโดยไม่มีการจองช่าง กรุณาตรวจสอบและแก้ไขด้วยตนเอง`
  )
}

/**
 * Restores the pre-save row after a post-save LEASE_LOST rollback. Uses the
 * version returned by the just-completed save so a concurrent edit made in the
 * meantime is not overwritten; falls back to an unversioned restore only when
 * the save returned no row version. Never throws; returns whether it landed.
 */
export async function restoreWorkOrderRowAfterLeaseLoss({ saveJob, row, savedVersion }) {
  if (!row || typeof saveJob !== 'function') return false
  const version = savedVersion === undefined || savedVersion === null ? '' : String(savedVersion).trim()
  try {
    if (version) await saveJob(row, { expectedUpdatedAt: version })
    else await saveJob(row)
    return true
  } catch (err) {
    console.warn('[WorkOrders] Restore after a failed technician lock commit failed:', err)
    return false
  }
}

export function resolveWorkOrderLockHolder(job, type = 'WORK_ORDER') {
  return resolveLockHolderIdentity(job, type)
}

/**
 * Lock context for a direct Repair Request write. Matches the server/client
 * active-holder rule: canonical IN_PROGRESS/APPROVED, not EASY, with at least
 * one assigned technician. EASY/paused/finished repairs never hold a lock.
 */
export function resolveRepairRequestLockContext(record, {
  status = record?.status || record?.Status,
  repairType = record?.repair_type || record?.repairType || '',
} = {}) {
  if (!record) return null
  const holder = resolveWorkOrderLockHolder(record, 'REPAIR')
  if (!holder?.holderId) return null
  const normalizedType = String(repairType || '').trim().toUpperCase()
  const isEasy =
    normalizedType === 'EASY' ||
    (!normalizedType && String(record?.approved_by || '').includes('งานง่าย'))
  if (isEasy) return null
  const canonical = canonicalizeTimelineStatus(status)
  if (canonical !== 'IN_PROGRESS' && canonical !== 'APPROVED') return null
  const techs = normalizeTechNames(
    record?.technician_name || record?.technician || record?.technicians || ''
  )
  if (techs.length === 0) return null
  return { holder, techs }
}

/**
 * Re-keys a claimed holder to the persisted row's canonical identity while
 * keeping every alias the claim used (so commits resolve the same locks).
 */
export function mergeLockHolderWithRecord(holder, record, type = holder?.holderType || 'WORK_ORDER') {
  if (!holder?.holderId) return holder
  if (!record || typeof record !== 'object') return holder
  const resolved = resolveLockHolderIdentity(record, type)
  if (!resolved?.holderId) return holder
  const aliases = []
  for (const raw of [
    resolved.holderId,
    ...(resolved.holderAliases || []),
    holder.holderId,
    ...(holder.holderAliases || []),
  ]) {
    const value = String(raw ?? '').trim()
    if (!value || aliases.includes(value)) continue
    aliases.push(value)
  }
  return {
    ...holder,
    ...resolved,
    holderId: resolved.holderId || holder.holderId,
    holderAliases: aliases.slice(0, 10),
    holderLabel: resolved.holderLabel ?? holder.holderLabel ?? null,
  }
}

/**
 * Claims the holder's technician locks before the row is saved.
 * `{ok:false}` means the caller must abort (busy/unavailable toast already shown).
 */
export async function claimWorkOrderTechLocks({ holder, techs, toast }) {
  const names = normalizeTechNames(techs)
  if (!holder?.holderId || names.length === 0) return { ok: true, skipped: true, leaseId: null }

  const result = await claimTechnicianLocks({
    holderType: holder.holderType,
    holderId: holder.holderId,
    holderAliases: holder.holderAliases,
    holderLabel: holder.holderLabel,
    techs: names,
  })
  if (result?.ok) {
    return {
      ok: true,
      skipped: Boolean(result.skipped),
      leaseId: result.leaseId || null,
      newlyClaimed: result.newlyClaimed || [],
      alreadyOwned: result.alreadyOwned || [],
    }
  }
  warnTechLockClaimFailure(toast, result)
  return { ok: false, result }
}

/**
 * Commits a claim after the row was saved. Retries once when the lock service is
 * unavailable. Never throws; `{ok:false}` means the lease could not be confirmed
 * (`leaseLost` = another holder owns it; `unavailable` = service down, the
 * pending lease must be kept so it protects until its TTL expires).
 */
export async function commitWorkOrderTechLocks({ holder, techs, leaseId, toast = null }) {
  const names = normalizeTechNames(techs)
  if (!holder?.holderId || names.length === 0 || !leaseId) return { ok: true, skipped: true }

  const request = {
    holderType: holder.holderType,
    holderId: holder.holderId,
    holderAliases: holder.holderAliases,
    holderLabel: holder.holderLabel,
    techs: names,
    leaseId,
  }
  let result = await commitTechnicianLocks(request)
  let attempts = 1
  if (result && !result.ok && result.unavailable) {
    result = await commitTechnicianLocks(request)
    attempts = 2
  }
  if (result?.ok) {
    return { ok: true, skipped: Boolean(result.skipped), committed: result.committed || [], attempts }
  }

  if (toast) warnTechLockCommitFailure(toast, result)
  return {
    ok: false,
    leaseLost: Boolean(result?.leaseLost),
    unavailable: Boolean(result?.unavailable),
    conflicts: result?.conflicts || [],
    error: result?.error || null,
    attempts,
  }
}

/**
 * Confirms the lease after a successful row save.
 * - `leaseLost`: releases the lease best-effort and restores the pre-save row via
 *   CAS (warns strongly when the restore fails).
 * - `unavailable`: commit was already retried once; the pending lease is kept
 *   untouched so it protects until expiry.
 * Returns `{ok:false}` when the caller must skip success toast/PM/repair sync/
 * modal close.
 */
export async function finalizePostSaveTechLocks({
  holder,
  techs,
  leaseId,
  saveJob,
  previousRow,
  savedRow,
  toast,
  rowLabel = '',
}) {
  const commit = await commitWorkOrderTechLocks({ holder, techs, leaseId, toast })
  if (commit.ok) return { ok: true }
  if (commit.leaseLost) {
    await releaseWorkOrderTechLocks({ holder, techs, leaseId })
    const restored = await restoreWorkOrderRowAfterLeaseLoss({
      saveJob,
      row: previousRow,
      savedVersion: savedRow?.updated_at,
    })
    if (!restored) warnTechLockRollbackFailure(toast, rowLabel)
    return { ok: false, leaseLost: true, restored }
  }
  return { ok: false, leaseLost: false, unavailable: true }
}

/**
 * Releases locks for a holder. With `leaseId` it only rolls back that claim;
 * without it the server releases the holder's committed locks (terminal
 * transition). Best effort: never throws.
 */
export function releaseWorkOrderTechLocks({ holder, techs = null, leaseId = null }) {
  if (!holder?.holderId) return Promise.resolve({ ok: true, skipped: true, released: 0 })
  const names = normalizeTechNames(techs)
  return releaseTechnicianLocks({
    holderType: holder.holderType,
    holderId: holder.holderId,
    holderAliases: holder.holderAliases,
    techs: names.length > 0 ? names : null,
    leaseId,
  })
}

/**
 * Best-effort re-claim of source holders after a rolled-back transfer.
 * `sources` = `[{ holder, techs }]`. Claims + commits each source and warns once
 * naming the technicians whose lock could not be restored.
 */
export async function reclaimSourceTechLocks({
  sources = [],
  toast = null,
  warningTitle = 'คืนช่างกลับงานต้นทางไม่สำเร็จ',
} = {}) {
  const failedTechs = []
  for (const source of Array.isArray(sources) ? sources : []) {
    const holder = source?.holder
    const names = normalizeTechNames(source?.techs)
    if (!holder?.holderId || names.length === 0) continue
    const claim = await claimTechnicianLocks({
      holderType: holder.holderType,
      holderId: holder.holderId,
      holderAliases: holder.holderAliases,
      holderLabel: holder.holderLabel,
      techs: names,
    })
    if (!claim?.ok) {
      failedTechs.push(...names)
      continue
    }
    if (claim.leaseId) {
      const commit = await commitTechnicianLocks({
        holderType: holder.holderType,
        holderId: holder.holderId,
        holderAliases: holder.holderAliases,
        holderLabel: holder.holderLabel,
        techs: names,
        leaseId: claim.leaseId,
      })
      if (!commit?.ok) failedTechs.push(...names)
    }
  }
  if (failedTechs.length > 0) {
    toast?.warning?.(
      warningTitle,
      `${[...new Set(failedTechs)].join(', ')} ถูกปล่อยช่างออกแล้วแต่กู้คืนการจองไม่สำเร็จ กรุณาตรวจสอบและกำหนดช่างใหม่`
    )
  }
  return { failedTechs }
}
