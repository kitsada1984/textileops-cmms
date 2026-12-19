// Compare-and-set save for whole-JSON appconfigs rows. A stale read must never
// overwrite another admin's concurrent settings/roster write: the UPDATE is
// guarded by the row's `updated_at` and retried only after re-reading live.
function isUniqueKeyConflict(error) {
  if (!error) return false
  const code = String(error.code || '').trim()
  const message = String(error.message || error)
  return code === '23505' || /unique|duplicate|constraint failed/i.test(message)
}

export async function saveAppConfigWithCas({
  db,
  key,
  buildNext,
  maxAttempts = 3,
  conflictMessage = 'มีการแก้ไขการตั้งค่าพร้อมกัน กรุณาลองใหม่อีกครั้ง',
}) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const read = await db
      .from('appconfigs')
      .select('value, updated_at')
      .eq('key', key)
      .maybeSingle()
    if (read?.error) {
      throw new Error(read.error.message || `อ่านการตั้งค่า ${key} ไม่สำเร็จ`)
    }
    const liveRow = read?.data || null
    let liveValue = null
    if (liveRow?.value) {
      try {
        liveValue = JSON.parse(liveRow.value)
      } catch {
        liveValue = null
      }
    }

    const nextValue = buildNext({ liveValue, liveRow, attempt })
    const payload = {
      value: JSON.stringify(nextValue),
      updated_at: new Date().toISOString(),
    }

    const parseReturnedValue = (res) => {
      const row = Array.isArray(res?.data) ? res.data[0] : res?.data
      if (row && typeof row.value === 'string' && typeof nextValue === 'object' && nextValue !== null) {
        try {
          const parsed = JSON.parse(row.value)
          if (parsed && typeof parsed === 'object') return parsed
        } catch {
          // Fall back to nextValue if the returned payload is not JSON.
        }
      }
      return nextValue
    }

    if (!liveRow) {
      const tableQuery = db.from('appconfigs')
      if (typeof tableQuery.insert === 'function') {
        const res = await tableQuery.insert({ key, ...payload })
        if (res?.error) {
          if (isUniqueKeyConflict(res.error)) {
            if (attempt < maxAttempts - 1) continue
            throw new Error(conflictMessage)
          }
          throw new Error(res.error.message || `บันทึกการตั้งค่า ${key} ลงฐานข้อมูลไม่สำเร็จ`)
        }
        return parseReturnedValue(res)
      }
      const res = await tableQuery.upsert({ key, ...payload }, { onConflict: 'key' })
      if (res?.error) {
        throw new Error(res.error.message || `บันทึกการตั้งค่า ${key} ลงฐานข้อมูลไม่สำเร็จ`)
      }
      return parseReturnedValue(res)
    }

    let query = db.from('appconfigs').update(payload).eq('key', key)
    query = liveRow.updated_at
      ? query.eq('updated_at', liveRow.updated_at)
      : query.is('updated_at', null)
    const { data: updatedRows, error: writeErr } = await query.select()
    if (writeErr) {
      throw new Error(writeErr.message || `บันทึกการตั้งค่า ${key} ลงฐานข้อมูลไม่สำเร็จ`)
    }
    const matched = Array.isArray(updatedRows) ? updatedRows.length : (updatedRows ? 1 : 0)
    if (matched > 0) {
      const savedRow = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
      if (savedRow && typeof savedRow.value === 'string' && typeof nextValue === 'object' && nextValue !== null) {
        try {
          const parsed = JSON.parse(savedRow.value)
          if (parsed && typeof parsed === 'object') return parsed
        } catch {
          // Fall back to nextValue if the returned payload is not JSON.
        }
      }
      return nextValue
    }
    if (attempt === maxAttempts - 1) throw new Error(conflictMessage)
  }
  throw new Error(conflictMessage)
}
