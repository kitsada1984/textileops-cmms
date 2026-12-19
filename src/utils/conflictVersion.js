/**
 * Fetch the live row after a CAS conflict so the caller can refresh only its
 * version token and let the user retry without closing/reopening the modal.
 * Never throws: a failed recovery read must not hide the original conflict.
 */
export async function loadConflictLiveRow({ api, id, error } = {}) {
  if (!error || String(error.code || '').trim().toUpperCase() !== 'RECORD_CONFLICT') return null
  const targetId = String(id ?? '').trim()
  if (!targetId || typeof api?.get !== 'function') return null
  try {
    const live = await api.get(targetId)
    if (live) return live
  } catch {}
  // Legacy blob-backed rows are not returned by the dedicated table get().
  // Fall back to the merged list so conflict recovery can still refresh the
  // version token without discarding the draft.
  if (typeof api?.list === 'function') {
    try {
      const rows = await api.list()
      const list = Array.isArray(rows) ? rows : (rows?.data || rows?.items || [])
      return list.find((row) => String(row?.id ?? row?._id ?? '').trim() === targetId) || null
    } catch {}
  }
  return null
}

/** Normalize the version field on a refreshed live row. */
export function conflictVersionOf(row) {
  return row?.updated_at ?? row?.Updated_At ?? row?.updatedAt ?? null
}
