import { db } from '../../api/dbClient'

function errorMessage(err) {
  return String(err?.message || err || 'unknown error')
}

// The caller only has the list it just saved. Another admin may have added a
// technician in the meantime; mirroring the local list alone would drop them
// from the LINE/Telegram rosters. Read the live registry and merge by id
// (the local copy wins for the row being edited).
async function readLiveTechnicianRegistry() {
  try {
    const { data, error } = await db.from('appconfigs').select('value').eq('key', 'technicians').maybeSingle()
    if (error) return { ok: false, error }
    if (!data?.value) return { ok: true, list: null }
    const parsed = JSON.parse(data.value)
    return { ok: true, list: Array.isArray(parsed) ? parsed : null }
  } catch (err) {
    return { ok: false, error: err }
  }
}

function mergeRegistryLists(live, local, activeLocalIds) {
  const byId = new Map()
  const liveIds = new Set()
  for (const tech of Array.isArray(live) ? live : []) {
    const id = tech?.id || tech?.Technician_ID
    if (id) {
      const key = String(id)
      byId.set(key, tech)
      liveIds.add(key)
    }
  }
  const allowedExtra = Array.isArray(activeLocalIds) ? new Set(activeLocalIds.map(String)) : null
  for (const tech of Array.isArray(local) ? local : []) {
    const id = tech?.id || tech?.Technician_ID
    if (id) {
      const key = String(id)
      if (!allowedExtra || liveIds.has(key) || allowedExtra.has(key)) {
        byId.set(key, tech)
      }
    }
  }
  return [...byId.values()]
}

// Mirrors one channel's technician roster into its appconfigs row.
// Returns `{ channel, message }` on a rejected read/write, or null on success.
// Throws only on unexpected failures (the caller reports those as 'ALL').
function parsePlainObject(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function mirrorChannelRoster({ channel, configKey, localCacheKey, techList, toEntry }) {
  const { data, error } = await db.from('appconfigs').select('value, updated_at').eq('key', configKey).maybeSingle()
  if (error) {
    console.warn(`Skip ${configKey} tech sync due to DB read error:`, error)
    return { channel, message: errorMessage(error) }
  }

  let cfg = data?.value ? parsePlainObject(data.value) : null
  if (!cfg) {
    cfg = parsePlainObject(typeof localStorage !== 'undefined' ? localStorage.getItem(localCacheKey) : null) || {}
  }
  cfg.technicians = techList.map(toEntry)
  const nextUpdatedAt = new Date().toISOString()

  try {
    let writeErr = null
    if (data?.updated_at) {
      const { data: updatedRows, error: updErr } = await db
        .from('appconfigs')
        .update({ value: JSON.stringify(cfg), updated_at: nextUpdatedAt })
        .eq('key', configKey)
        .eq('updated_at', data.updated_at)
        .select()
      writeErr = updErr
      const matched = Array.isArray(updatedRows) ? updatedRows.length : (updatedRows ? 1 : 0)
      if (!writeErr && matched === 0) {
        return { channel, message: 'มีการแก้ไขการตั้งค่าพร้อมกัน กรุณาลองใหม่อีกครั้ง' }
      }
      const savedRow = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
      const savedCfg = savedRow?.value ? parsePlainObject(savedRow.value) : null
      if (!writeErr && savedCfg && JSON.stringify(savedCfg.technicians) !== JSON.stringify(cfg.technicians)) {
        return { channel, message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่อัปเดตรายชื่อแจ้งเตือน LINE/Telegram ได้ (คงค่าเดิมไว้)' }
      }
    } else if (data) {
      // Legacy row with NULL updated_at: guard the metadata write with
      // `updated_at IS NULL` so a concurrent first save cannot be clobbered.
      const { data: updatedRows, error: updErr } = await db
        .from('appconfigs')
        .update({ value: JSON.stringify(cfg), updated_at: nextUpdatedAt })
        .eq('key', configKey)
        .is('updated_at', null)
        .select()
      writeErr = updErr
      const matched = Array.isArray(updatedRows) ? updatedRows.length : (updatedRows ? 1 : 0)
      if (!writeErr && matched === 0) {
        return { channel, message: 'มีการแก้ไขการตั้งค่าพร้อมกัน กรุณาลองใหม่อีกครั้ง' }
      }
      const savedRow = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
      const savedCfg = savedRow?.value ? parsePlainObject(savedRow.value) : null
      if (!writeErr && savedCfg && JSON.stringify(savedCfg.technicians) !== JSON.stringify(cfg.technicians)) {
        return { channel, message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่อัปเดตรายชื่อแจ้งเตือน LINE/Telegram ได้ (คงค่าเดิมไว้)' }
      }
    } else {
      const tableQuery = db.from('appconfigs')
      let insertedRows = null
      if (typeof tableQuery.insert === 'function') {
        const { data: insData, error: insertErr } = await tableQuery.insert({
          key: configKey,
          value: JSON.stringify(cfg),
          updated_at: nextUpdatedAt,
        })
        if (insertErr && /unique|duplicate|constraint failed/i.test(String(insertErr.message || insertErr))) {
          return { channel, message: 'มีการแก้ไขการตั้งค่าพร้อมกัน กรุณาลองใหม่อีกครั้ง' }
        }
        insertedRows = insData
        writeErr = insertErr
      } else {
        const { data: upsData, error: upsertErr } = await tableQuery.upsert(
          { key: configKey, value: JSON.stringify(cfg), updated_at: nextUpdatedAt },
          { onConflict: 'key' }
        )
        insertedRows = upsData
        writeErr = upsertErr
      }
      const savedRow = Array.isArray(insertedRows) ? insertedRows[0] : insertedRows
      const savedCfg = savedRow?.value ? parsePlainObject(savedRow.value) : null
      if (!writeErr && savedCfg && JSON.stringify(savedCfg.technicians) !== JSON.stringify(cfg.technicians)) {
        return { channel, message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่อัปเดตรายชื่อแจ้งเตือน LINE/Telegram ได้ (คงค่าเดิมไว้)' }
      }
    }
    if (writeErr) {
      console.warn(`${configKey} upsert error:`, writeErr)
      return { channel, message: errorMessage(writeErr) }
    }
  } catch (e) {
    // A rejected write (e.g. 403 for a non-admin) must not be reported as a
    // synced roster, and must not overwrite this device's copy of the config.
    console.warn(`${configKey} upsert error:`, e)
    return { channel, message: errorMessage(e) }
  }

  // Only a confirmed cloud write is allowed to update the local copy.
  try { localStorage.setItem(localCacheKey, JSON.stringify(cfg)) } catch {}
  return null
}

// Sync Technicians to LINE and Telegram notification settings in Supabase
// & LocalStorage. Moved verbatim out of the WorkOrders component
// (`const syncTechToNotifications = async (techList) => {...}`).
//
// Never throws: returns `{ ok, errors }` so the caller can warn about a channel
// whose mirror was rejected while still reporting the technician save itself as
// successful. `errors` entries are `{ channel: 'LINE'|'TELEGRAM'|'ALL', message }`.
export async function syncTechToNotifications(techList, { activeLocalIds } = {}) {
  const errors = []
  let roster = Array.isArray(techList) ? techList : []
  const liveRegistryResult = await readLiveTechnicianRegistry()
  if (!liveRegistryResult.ok) {
    return { ok: false, errors: [{ channel: 'ALL', message: errorMessage(liveRegistryResult.error) }] }
  }
  const liveRegistry = liveRegistryResult.list
  if (liveRegistry) roster = mergeRegistryLists(liveRegistry, roster, activeLocalIds)
  try {
    const lineError = await mirrorChannelRoster({
      channel: 'LINE',
      configKey: 'line_settings',
      localCacheKey: 'line_settings',
      techList: roster,
      toEntry: (t) => ({ name: t.Name || t.name || '', user_id: (t.Line_ID || t.line_id || '').trim() }),
    })
    if (lineError) errors.push(lineError)

    const tgError = await mirrorChannelRoster({
      channel: 'TELEGRAM',
      configKey: 'telegram_settings',
      localCacheKey: 'telegram_settings',
      techList: roster,
      toEntry: (t) => ({ name: t.Name || t.name || '', chat_id: (t.Telegram_ID || t.telegram_id || '').trim() }),
    })
    if (tgError) errors.push(tgError)

    // Technician cache: only when every channel mirror landed, so a rejected
    // roster write never makes this device look in sync with the cloud.
    if (errors.length === 0 && typeof window !== 'undefined') {
      try { localStorage.setItem('txops_tbl_technicians', JSON.stringify(roster)) } catch {}
    }
  } catch (e) {
    console.warn('Sync tech to notifications error:', e)
    return { ok: false, errors: [{ channel: 'ALL', message: errorMessage(e) }] }
  }
  return { ok: errors.length === 0, errors }
}
