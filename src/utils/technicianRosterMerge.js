/**
 * Merges a live notification-roster array with the one a settings tab loaded
 * at mount. The local (edited) entries win; technicians added by another
 * device after the mount are kept instead of being overwritten.
 */
export function mergeChannelTechnicians(live = [], local = []) {
  const keyOf = (tech) => String(tech?.user_id || tech?.chat_id || tech?.name || '').trim()
  const byKey = new Map()
  for (const tech of Array.isArray(live) ? live : []) {
    const key = keyOf(tech)
    if (key) byKey.set(key, tech)
  }
  for (const tech of Array.isArray(local) ? local : []) {
    const key = keyOf(tech)
    if (key) byKey.set(key, tech)
  }
  return [...byKey.values()]
}

/** Reads `technicians` from a channel settings row; null when unavailable. */
export async function readLiveChannelTechnicians(db, key) {
  try {
    const { data, error } = await db.from('appconfigs').select('value').eq('key', key).maybeSingle()
    if (error || !data?.value) return null
    const parsed = JSON.parse(data.value)
    return Array.isArray(parsed?.technicians) ? parsed.technicians : null
  } catch {
    return null
  }
}
