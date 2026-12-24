// functions/api/_interruptionAutoClose.js
// Shared server-side helper: when a repair request becomes COMPLETED,
// automatically close any active interruption_logs entry pointing to it on
// open source workorders and return the pulled technician(s) to the central pool.

function parseJsonSafe(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function closeMatchingInterruptionEntries(logs, targetIds, nowIso, closedByRef) {
  if (!Array.isArray(logs) || !targetIds || targetIds.size === 0) {
    return { changed: false, nextLogs: logs }
  }
  let changed = false
  const nextLogs = logs.map((entry) => {
    if (!entry || !entry.is_active || entry.end_time) return entry
    if (!entry.target_req_id || !targetIds.has(String(entry.target_req_id))) return entry
    changed = true
    const startMs = Date.parse(entry.start_time || '')
    const endMs = Date.parse(nowIso)
    const durationMinutes = Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(0, Math.round((endMs - startMs) / 60_000))
      : 0
    return {
      ...entry,
      is_active: false,
      end_time: nowIso,
      duration_minutes: durationMinutes,
      duration_hours: Math.round((durationMinutes / 60) * 100) / 100,
      return_mode: 'POOL',
      returned_to_pool: true,
      auto_closed_by_repair: closedByRef,
    }
  })
  return { changed, nextLogs }
}

export async function autoCloseInterruptionsForCompletedRepair(db, repairRow, nowIso = new Date().toISOString()) {
  if (!db || !repairRow) return { closedCount: 0 }
  const idList = Array.from(new Set([repairRow.id, repairRow.request_no].filter(Boolean).map((v) => String(v))))
  if (idList.length === 0) return { closedCount: 0 }
  const targetIds = new Set(idList)
  const closedByRef = repairRow.request_no || repairRow.id

  let closedCount = 0
  try {
    const likeClauses = idList.map(() => 'Comment LIKE ?').join(' OR ')
    const likeBindings = idList.map((id) => `%${id}%`)
    const sql = `SELECT id, Comment, updated_at
       FROM workorders
       WHERE Comment LIKE '%interruption_logs%'
         AND (${likeClauses})
         AND UPPER(TRIM(COALESCE(Status, ''))) NOT IN ('COMPLETED', 'CANCELLED', 'เสร็จสิ้น', 'ยกเลิก', 'DELETED')
       LIMIT 50`
    const woRes = await db.prepare(sql).bind(...likeBindings).all()

    for (const wo of Array.isArray(woRes?.results) ? woRes.results : []) {
      const meta = parseJsonSafe(wo?.Comment, null)
      if (!meta || typeof meta !== 'object' || !Array.isArray(meta.interruption_logs)) continue
      const { changed, nextLogs } = closeMatchingInterruptionEntries(meta.interruption_logs, targetIds, nowIso, closedByRef)
      if (!changed) continue

      const nextComment = JSON.stringify({ ...meta, interruption_logs: nextLogs })
      const expectedUpdatedAt = wo.updated_at ?? null
      const upd = expectedUpdatedAt
        ? await db
            .prepare('UPDATE workorders SET Comment = ?, updated_at = ? WHERE id = ? AND updated_at = ?')
            .bind(nextComment, nowIso, wo.id, expectedUpdatedAt)
            .run()
        : await db
            .prepare('UPDATE workorders SET Comment = ?, updated_at = ? WHERE id = ? AND updated_at IS NULL')
            .bind(nextComment, nowIso, wo.id)
            .run()

      if (upd?.meta?.changes) {
        closedCount += 1
      } else {
        console.warn(`[interruptionAutoClose] Skipped workorder ${wo.id} due to concurrent update (CAS mismatch)`)
      }
    }
  } catch (err) {
    console.warn('[interruptionAutoClose] auto-close interruption to pool failed:', err?.message || err)
  }

  return { closedCount }
}
