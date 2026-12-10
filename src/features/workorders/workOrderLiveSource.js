// Shared live-row reader for work-order write paths. Moved verbatim out of
// workOrderInterruptionHandlers.js and generalized (`interruptionJob` → `job`)
// so daily-log saves and interruption logs all merge from the live row instead
// of the render snapshot.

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
    if (!live) return { job, liveVersion: undefined }
    return { job: live, liveVersion: live?.updated_at }
  } catch (err) {
    console.warn('[liveSource] Live source read failed; falling back to snapshot:', err)
    return { job, liveVersion: undefined }
  }
}

export async function readLiveSourceJob({ job, workOrderApi }) {
  const { job: resolvedJob } = await readLiveSourceJobResult({ job, workOrderApi })
  return resolvedJob
}
