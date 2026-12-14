// Shared live-row reader for work-order write paths. Moved verbatim out of
// workOrderInterruptionHandlers.js and generalized (`interruptionJob` → `job`)
// so daily-log saves and interruption logs all merge from the live row instead
// of the render snapshot.
// Strict row-level missing predicate at the Work Orders boundary. Unlike the
// shared `isMissingRowError`, a plain transport 404 ("404 Not Found") from a
// misrouted endpoint must not be classified as a deleted row (BUG-053).
export function isMissingWorkOrderRowError(err) {
  if (!err) return false
  if (err.code === 'PGRST116') return true
  const msg = String(err?.message || '')
  if (/multiple \(or no\) rows|\bno rows\b|0 rows affected|row not found|record not found|ไม่พบข้อมูล/i.test(msg)) {
    return true
  }
  // Existing API 404 deleted-row shape (`Not Found` with status 404), but not
  // the transport error message that already starts with the HTTP status.
  return err.status === 404 && !/^\s*\d{3}\b/.test(msg)
}

// Re-read the source work order right before writing so interruption logs,
// status and technicians are computed from the live row instead of the
// render snapshot (which may be stale after a concurrent assignment/stop).
// Also reports whether a live row was actually read: `liveVersion` is only
// set on a successful read, so a failed read keeps the caller on the old
// absolute-save path instead of guarding with a stale snapshot timestamp.
export async function readLiveSourceJobResult({ job, workOrderApi }) {
  const liveId =
    job?.id ||
    job?._id ||
    job?.Job_ID ||
    job?.['Job ID'] ||
    job?.WO_ID
  if (!liveId || typeof workOrderApi?.get !== 'function') return { job, liveVersion: undefined }
  try {
    const live = await workOrderApi.get(liveId)
    // Some clients return null instead of throwing for a deleted row. Treat it
    // as missing too; falling back to the snapshot would write the deleted row
    // back (BUG-037/BUG-023).
    if (!live) return { job: null, liveVersion: undefined, missing: true }
    return { job: live, liveVersion: live?.updated_at }
  } catch (err) {
    // A deleted row is not a transient read failure: report it so the caller
    // aborts instead of writing the snapshot back (which would resurrect the
    // row). Keep the snapshot fallback for transient errors only.
    if (isMissingWorkOrderRowError(err)) return { job: null, liveVersion: undefined, missing: true }
    console.warn('[liveSource] Live source read failed; falling back to snapshot:', err)
    return { job, liveVersion: undefined }
  }
}

export async function readLiveSourceJob({ job, workOrderApi }) {
  const { job: resolvedJob } = await readLiveSourceJobResult({ job, workOrderApi })
  return resolvedJob
}

// Thai conflict error for a CAS rejection on a work-order write. Multi-entity
// flows (interruption start/stop) abort instead of retrying: a blind retry
// after a partial save could double-apply target/repair side effects, so the
// caller surfaces this message and the user re-runs on the fresh row.
export function createWorkOrderConflictError() {
  const err = new Error('งานนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่')
  err.code = 'RECORD_CONFLICT'
  return err
}
