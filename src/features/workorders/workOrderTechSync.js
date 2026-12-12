import { db } from '../../api/dbClient'

function errorMessage(err) {
  return String(err?.message || err || 'unknown error')
}

// Mirrors one channel's technician roster into its appconfigs row.
// Returns `{ channel, message }` on a rejected read/write, or null on success.
// Throws only on unexpected failures (the caller reports those as 'ALL').
async function mirrorChannelRoster({ channel, configKey, localCacheKey, techList, toEntry }) {
  const { data, error } = await db.from('appconfigs').select('value').eq('key', configKey).maybeSingle()
  if (error) {
    console.warn(`Skip ${configKey} tech sync due to DB read error:`, error)
    return { channel, message: errorMessage(error) }
  }

  let cfg = {}
  if (data?.value) {
    try { cfg = JSON.parse(data.value) } catch {}
  } else {
    try { cfg = JSON.parse(localStorage.getItem(localCacheKey) || '{}') } catch {}
  }
  cfg.technicians = techList.map(toEntry)

  try {
    const { error: upsertErr } = await db
      .from('appconfigs')
      .upsert(
        { key: configKey, value: JSON.stringify(cfg), updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      )
    if (upsertErr) {
      console.warn(`${configKey} upsert error:`, upsertErr)
      return { channel, message: errorMessage(upsertErr) }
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
export async function syncTechToNotifications(techList) {
  const errors = []
  try {
    const lineError = await mirrorChannelRoster({
      channel: 'LINE',
      configKey: 'line_settings',
      localCacheKey: 'line_settings',
      techList,
      toEntry: (t) => ({ name: t.Name, user_id: (t.Line_ID || t.line_id || '').trim() }),
    })
    if (lineError) errors.push(lineError)

    const tgError = await mirrorChannelRoster({
      channel: 'TELEGRAM',
      configKey: 'telegram_settings',
      localCacheKey: 'telegram_settings',
      techList,
      toEntry: (t) => ({ name: t.Name, chat_id: (t.Telegram_ID || t.telegram_id || '').trim() }),
    })
    if (tgError) errors.push(tgError)

    // Technician cache: only when every channel mirror landed, so a rejected
    // roster write never makes this device look in sync with the cloud.
    if (errors.length === 0 && typeof window !== 'undefined') {
      try { localStorage.setItem('txops_tbl_technicians', JSON.stringify(techList)) } catch {}
    }
  } catch (e) {
    console.warn('Sync tech to notifications error:', e)
    return { ok: false, errors: [{ channel: 'ALL', message: errorMessage(e) }] }
  }
  return { ok: errors.length === 0, errors }
}
