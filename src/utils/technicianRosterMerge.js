/**
 * Merges a live notification-roster array with the one a settings tab loaded
 * at mount. The local (edited) entries win; technicians added by another
 * device after the mount are kept instead of being overwritten.
 */
function channelEntryKey(entry) {
  const key = String(entry?.user_id || entry?.chat_id || entry?.name || '').trim()
  return key || `entry:${JSON.stringify(entry)}`
}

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

/**
 * Applies only the local base->local delta for a keyed roster array onto the
 * live array. Concurrent additions/edits to untouched entries survive, while
 * entries the user deleted from the base snapshot are actually removed.
 */
export function mergeChannelListChange(base = [], local = [], live = []) {
  const baseMap = new Map()
  for (const entry of Array.isArray(base) ? base : []) {
    baseMap.set(channelEntryKey(entry), entry)
  }
  const localMap = new Map()
  for (const entry of Array.isArray(local) ? local : []) {
    localMap.set(channelEntryKey(entry), entry)
  }
  const liveMap = new Map()
  for (const entry of Array.isArray(live) ? live : []) {
    liveMap.set(channelEntryKey(entry), entry)
  }
  for (const key of baseMap.keys()) {
    if (!localMap.has(key)) liveMap.delete(key)
  }
  for (const [key, entry] of localMap) {
    const baseEntry = baseMap.get(key)
    const changed = !baseEntry || JSON.stringify(entry) !== JSON.stringify(baseEntry)
    if (changed) liveMap.set(key, entry)
  }
  return [...liveMap.values()]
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
