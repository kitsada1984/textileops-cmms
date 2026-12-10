// Shared live-row reader for work-order write paths. Moved verbatim out of
// workOrderInterruptionHandlers.js and generalized (`interruptionJob` → `job`)
// so daily-log saves and interruption logs all merge from the live row instead
// of the render snapshot.

// Re-read the source work order right before writing so interruption logs,
// status and technicians are computed from the live row instead of the
// render snapshot (which may be stale after a concurrent assignment/stop).
export async function readLiveSourceJob({ job, workOrderApi }) {
  const liveId =
    job?.id ||
    job?._id ||
    job?.Job_ID ||
    job?.['Job ID'] ||
    job?.WO_ID
  if (!liveId || typeof workOrderApi?.get !== 'function') return job
  try {
    const live = await workOrderApi.get(liveId)
    return live || job
  } catch (err) {
    console.warn('[liveSource] Live source read failed; falling back to snapshot:', err)
    return job
  }
}
