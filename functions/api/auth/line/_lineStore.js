// Shared D1 appconfigs helpers for the LINE login endpoints.

export function getLineDb(env) {
  return env?.DB || env?.textileops_db
}

export async function getConfigValue(db, key, { throwOnError = false } = {}) {
  if (!db) return null
  try {
    const row = await db.prepare('SELECT value FROM appconfigs WHERE key = ? LIMIT 1').bind(key).first()
    if (!row?.value) return null
    try {
      return JSON.parse(row.value)
    } catch {
      return row.value
    }
  } catch (err) {
    if (throwOnError) throw err
    return null
  }
}

export async function getConfigRecord(db, key, { throwOnError = false } = {}) {
  if (!db) return null
  try {
    const row = await db.prepare('SELECT value FROM appconfigs WHERE key = ? LIMIT 1').bind(key).first()
    if (!row?.value) return null
    const rawValue = row.value
    let value = rawValue
    if (typeof rawValue === 'string') {
      try {
        value = JSON.parse(rawValue)
      } catch {
        value = rawValue
      }
    }
    return { rawValue, value }
  } catch (err) {
    if (throwOnError) throw err
    return null
  }
}

export async function saveConfigValue(db, key, value) {
  if (!db) return
  await db
    .prepare(
      'INSERT INTO appconfigs (id, key, value, updated_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    )
    .bind(`cfg_${key}`, key, JSON.stringify(value), new Date().toISOString())
    .run()
}

export async function saveConfigValueCas(db, key, expectedRawValue, value) {
  if (!db) return false
  const res = await db
    .prepare('UPDATE appconfigs SET value = ?, updated_at = ? WHERE key = ? AND value = ?')
    .bind(JSON.stringify(value), new Date().toISOString(), key, expectedRawValue)
    .run()
  const changes = res?.meta?.changes ?? res?.changes
  if (typeof changes === 'number') return changes > 0
  return true
}

export async function deleteConfigValue(db, key) {
  if (!db || typeof db.prepare !== 'function') return
  try {
    await db.prepare('DELETE FROM appconfigs WHERE key = ?').bind(key).run()
  } catch {
    return
  }
}
