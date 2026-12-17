import { supabase } from '../supabase'
import { db, getActiveDbProvider } from './dbClient'
import { triggerLocalTableChange } from './realtimeSync'
import { formatLocalDateYMD } from '../utils/needleLedger'

const TEMPORAL_FIELD_RE = /(date|time|updated|created|completed|approved)/i
const MISSING_SCHEMA_COLUMN_RE = /Could not find the '([^']+)' column/i
const D1_MISSING_COLUMN_RE = /has no column named ["']?([^"',\s:)]+)/i
const D1_NO_SUCH_COLUMN_RE = /no such column: ["']?([^"',\s:]+)/i
const TIMESTAMP_SYNTAX_ERROR_RE = /invalid input syntax for type timestamp.*?[:"]([^"]+)["\s]?/i

function getMissingSchemaColumn(error) {
  const message = String(error?.message || '')
  return (
    message.match(MISSING_SCHEMA_COLUMN_RE)?.[1] ||
    message.match(D1_MISSING_COLUMN_RE)?.[1] ||
    message.match(D1_NO_SUCH_COLUMN_RE)?.[1] ||
    null
  )
}

const KNOWN_NUMERIC_FIELDS = new Set([
  'ITEM',
  'Duration',
  'WorkingHoursDecimal',
  'GrossDurationHours',
  'LostDurationHours',
  'SundayDurationHours',
  'Frequency_Value',
  'Quantity',
  'UnitPrice',
  'TotalPrice',
  'qty',
  'price',
  'amount',
])

function matchTimestampField(msg, payload) {
  const quotedMatch = msg.match(/"([^"]*)"/)
  const badVal = quotedMatch ? quotedMatch[1].trim() : ''
  if (badVal) {
    for (const [k, v] of Object.entries(payload)) {
      if (String(v).trim() === badVal) return k
    }
  }
  for (const [k, v] of Object.entries(payload)) {
    if (typeof v === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(v.trim())) return k
  }
  for (const k of ['StartTime', 'EndTime', 'DateStart', 'DateEnd', 'time', 'start_time', 'end_time']) {
    if (Object.hasOwn(payload, k)) return k
  }
  return null
}

function matchNumericField(msg, payload) {
  const quotedMatch = msg.match(/"([^"]*)"/)
  const badVal = quotedMatch ? quotedMatch[1].trim() : ''
  if (badVal) {
    for (const [k, v] of Object.entries(payload)) {
      if (String(v).trim() === badVal) return k
    }
  }
  // Check if any known numeric field has empty string or non-numeric string
  for (const [k, v] of Object.entries(payload)) {
    if (v === '' && KNOWN_NUMERIC_FIELDS.has(k)) return k
    if (typeof v === 'string' && v !== '' && KNOWN_NUMERIC_FIELDS.has(k) && isNaN(Number(v))) return k
  }
  for (const k of ['ITEM', 'Duration', 'WorkingHoursDecimal', 'GrossDurationHours', 'LostDurationHours', 'SundayDurationHours']) {
    if (Object.hasOwn(payload, k)) return k
  }
  return null
}

export function getBadFieldFromError(error, payload) {
  const msg = String(error?.message || '')

  // Timestamp / date syntax error
  if (msg.toLowerCase().includes('invalid input syntax for type timestamp') || msg.toLowerCase().includes('invalid input syntax for type date')) {
    const found = matchTimestampField(msg, payload)
    if (found) return found
  }

  // Numeric / float / integer syntax error
  if (msg.toLowerCase().includes('invalid input syntax for type numeric') || msg.toLowerCase().includes('invalid input syntax for type double precision') || msg.toLowerCase().includes('invalid input syntax for type integer') || msg.toLowerCase().includes('invalid input syntax for type bigint')) {
    const found = matchNumericField(msg, payload)
    if (found) return found
  }

  return null
}

export function sanitizeForSupabase(item) {
  const today = formatLocalDateYMD()
  return Object.fromEntries(
    Object.entries(item).map(([key, value]) => {
      // 1. Temporal empty string -> null, or format time strings
      if (typeof value === 'string' && value.trim() === '' && TEMPORAL_FIELD_RE.test(key)) {
        return [key, null]
      }
      if (typeof value === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(value.trim()) && TEMPORAL_FIELD_RE.test(key)) {
        const isEndField = /end/i.test(key)
        const datePart = isEndField
          ? (item.EndDate || item.DateEnd || item.StartDate || item.DateStart || today)
          : (item.StartDate || item.DateStart || item.EndDate || item.DateEnd || today)
        try {
          const d = new Date(`${datePart}T${value.trim()}`)
          if (!isNaN(d.getTime())) {
            return [key, d.toISOString()]
          }
        } catch {
          // ignore
        }
      }

      // 2. Numeric fields -> convert empty strings to null or parse to number
      if (KNOWN_NUMERIC_FIELDS.has(key)) {
        if (value === '' || value === null || value === undefined) {
          return [key, null]
        }
        if (typeof value === 'string') {
          const parsed = parseFloat(value)
          return [key, isNaN(parsed) ? null : parsed]
        }
        return [key, Number.isFinite(value) ? value : null]
      }

      return [key, value]
    })
  )
}

function omitColumn(payload, column) {
  const next = { ...payload }
  delete next[column]
  return next
}

async function runWithMissingColumnRetry(payload, request) {
  let nextPayload = payload
  const omittedColumns = new Set()

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const { data, error } = await request(nextPayload)
    if (!error) return { data, error: null }

    // Only a genuinely missing column may be stripped. An invalid value (date,
    // number) must surface: dropping the field silently loses the data and
    // reports the write as successful.
    const missingColumn = getMissingSchemaColumn(error)
    if (
      !missingColumn ||
      !Object.hasOwn(nextPayload, missingColumn) ||
      omittedColumns.has(missingColumn)
    ) {
      return { data, error }
    }

    omittedColumns.add(missingColumn)
    nextPayload = omitColumn(nextPayload, missingColumn)
  }

  return request(nextPayload)
}

const MISSING_TABLE_RE = /Could not find the table|schema cache|relation.*does not exist|no such table/i

function isMissingTableError(error) {
  const msg = String(error?.message || error || '')
  return MISSING_TABLE_RE.test(msg)
}

function getLocalTable(tableName) {
  try {
    const raw = localStorage.getItem(`textileops_tbl_${tableName}`)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function setLocalTable(tableName, rows) {
  try {
    localStorage.setItem(`textileops_tbl_${tableName}`, JSON.stringify(rows))
  } catch {}
}

function matchLocalRecord(r, targetId) {
  if (!r || !targetId) return false
  const tid = String(targetId).trim()
  return (
    String(r.id || '').trim() === tid ||
    String(r._id || '').trim() === tid ||
    String(r.Technician_ID || '').trim() === tid ||
    String(r.doc_no || '').trim() === tid ||
    String(r.Key || '').trim() === tid
  )
}

function notifyTableMutation(tableName, eventType, payload) {
  try {
    triggerLocalTableChange(tableName, { eventType, ...payload })
  } catch (err) {
    console.warn(`[realtimeSync] Failed to notify mutation on "${tableName}":`, err)
  }
}

export function createEntityClient(tableName, { omitUpdatedAtOnUpdate = false, stampUpdatedAtOnCreate = false } = {}) {
  return {
    tableName,
    realtimeTables: [tableName],
    list: async () => {
      try {
        const { data, error } = await db.from(tableName).select('*')
        if (error) {
          if (isMissingTableError(error)) {
            console.warn(`[db] ตาราง "${tableName}" ไม่อยู่ในฐานข้อมูล — แสดงข้อมูลสำรองในเครื่องแทน`)
            return getLocalTable(tableName)
          }
          const err = new Error(error.message)
          if (error.status !== undefined) err.status = error.status
          if (error.statusCode !== undefined) err.statusCode = error.statusCode
          if (error.code !== undefined) err.code = error.code
          throw err
        }
        // Successful read = source of truth. Always refresh the local mirror
        // (including an empty result) so deleted rows never reappear from cache.
        if (Array.isArray(data)) setLocalTable(tableName, data)
        return data || []
      } catch (err) {
        if (isMissingTableError(err)) {
          console.warn(`[db] ตาราง "${tableName}" ไม่อยู่ในฐานข้อมูล — แสดงข้อมูลสำรองในเครื่องแทน`)
          return getLocalTable(tableName)
        }
        throw err
      }
    },

    get: async (id) => {
      try {
        const { data, error } = await db.from(tableName).select('*').eq('id', id).single()
        if (error) {
          if (isMissingTableError(error)) {
            const list = getLocalTable(tableName)
            return list.find((r) => matchLocalRecord(r, id)) || null
          }
          throw new Error(error.message)
        }
        return data
      } catch (err) {
        if (isMissingTableError(err)) {
          const list = getLocalTable(tableName)
          return list.find((r) => matchLocalRecord(r, id)) || null
        }
        throw err
      }
    },

    create: async (item) => {
      const { id, _id, ...clean } = item
      const payload = sanitizeForSupabase(
        stampUpdatedAtOnCreate && clean.updated_at === undefined
          ? { ...clean, updated_at: new Date().toISOString() }
          : clean
      )
      try {
        const { data, error } = await runWithMissingColumnRetry(payload, (nextPayload) =>
          db.from(tableName).insert(nextPayload).select().single()
        )
        if (error) {
          if (isMissingTableError(error)) {
            console.warn(`[db] ตาราง "${tableName}" ไม่อยู่ในฐานข้อมูล — บันทึกสำรองไว้ในเครื่องชั่วคราว`)
            const newItem = {
              ...payload,
              id: id || payload.Technician_ID || `local_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }
            const list = getLocalTable(tableName)
            setLocalTable(tableName, [newItem, ...list])
            notifyTableMutation(tableName, 'INSERT', { new: newItem })
            return newItem
          }
          throw new Error(error.message)
        }
        notifyTableMutation(tableName, 'INSERT', { new: data })
        return data
      } catch (err) {
        if (isMissingTableError(err)) {
          console.warn(`[db] ตาราง "${tableName}" ไม่อยู่ในฐานข้อมูล — บันทึกสำรองไว้ในเครื่องชั่วคราว`)
          const newItem = {
            ...payload,
            id: id || payload.Technician_ID || `local_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }
          const list = getLocalTable(tableName)
          setLocalTable(tableName, [newItem, ...list])
          notifyTableMutation(tableName, 'INSERT', { new: newItem })
          return newItem
        }
        throw err
      }
    },

    update: async (id, item) => {
      const { _id, ...clean } = item
      const stampUpdatedAt = !omitUpdatedAtOnUpdate || getActiveDbProvider() !== 'd1'
      const payload = sanitizeForSupabase(
        stampUpdatedAt ? { ...clean, updated_at: new Date().toISOString() } : { ...clean }
      )
      try {
        const { data, error } = await runWithMissingColumnRetry(payload, (nextPayload) =>
          db
            .from(tableName)
            .update(nextPayload)
            .eq('id', id)
            .select()
            .single())
        if (error) {
          if (isMissingTableError(error)) {
            const list = getLocalTable(tableName)
            const exists = list.some((r) => matchLocalRecord(r, id))
            const updatedList = exists
              ? list.map((r) => (matchLocalRecord(r, id) ? { ...r, ...payload, id } : r))
              : [{ ...payload, id }, ...list]
            setLocalTable(tableName, updatedList)
            const itemResult = { ...payload, id }
            notifyTableMutation(tableName, 'UPDATE', { new: itemResult })
            return itemResult
          }
          throw new Error(error.message)
        }
        if (!data) {
          const missingErr = new Error(`ไม่พบข้อมูล ${id} ในระบบ (อาจถูกลบไปแล้ว / 0 rows affected)`)
          missingErr.code = 'PGRST116'
          missingErr.status = 404
          throw missingErr
        }
        notifyTableMutation(tableName, 'UPDATE', { new: data })
        return data
      } catch (err) {
        if (isMissingTableError(err)) {
          const list = getLocalTable(tableName)
          const exists = list.some((r) => matchLocalRecord(r, id))
          const updatedList = exists
            ? list.map((r) => (matchLocalRecord(r, id) ? { ...r, ...payload, id } : r))
            : [{ ...payload, id }, ...list]
          setLocalTable(tableName, updatedList)
          const itemResult = { ...payload, id }
          notifyTableMutation(tableName, 'UPDATE', { new: itemResult })
          return itemResult
        }
        throw err
      }
    },

    /**
     * Compare-and-set update: only lands when the row still carries the
     * `updated_at` the caller read, so two devices editing the same record
     * cannot silently overwrite each other. A mismatch throws with `code`
     * (default RECORD_CONFLICT) instead of writing.
     */
    updateCas: async (id, item, { expectedUpdatedAt = null, allowUnguarded = false, conflictCode = 'RECORD_CONFLICT', conflictMessage = '' } = {}) => {
      if (!expectedUpdatedAt && !allowUnguarded) {
        // Fail closed: a missing version must be an explicit decision, never a
        // silent downgrade to an unguarded overwrite.
        const missingVersionErr = new Error(`ไม่พบเวอร์ชันของข้อมูล (${id}) สำหรับตรวจสอบการแก้ไขพร้อมกัน`)
        missingVersionErr.code = 'RECORD_VERSION_MISSING'
        throw missingVersionErr
      }
      const { _id, ...clean } = item
      let payload = sanitizeForSupabase({ ...clean, updated_at: new Date().toISOString() })
      const omittedColumns = new Set()
      let data = null
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const base = db.from(tableName).update(payload).eq('id', id)
        const guarded = expectedUpdatedAt ? base.eq('updated_at', expectedUpdatedAt) : base
        const { data: result, error } = await guarded.select()
        if (!error) {
          data = result
          break
        }
        // A column the provider does not have must not fail the CAS: strip it
        // and retry with the same `updated_at` guard. Only missing-column
        // errors are retried — stripping a field for an invalid value (date,
        // number) would silently drop data.
        const missingColumn = getMissingSchemaColumn(error)
        if (
          !missingColumn ||
          !Object.hasOwn(payload, missingColumn) ||
          omittedColumns.has(missingColumn)
        ) {
          throw new Error(error.message)
        }
        omittedColumns.add(missingColumn)
        payload = omitColumn(payload, missingColumn)
        if (attempt === 49) throw new Error(error.message)
      }
      const rows = Array.isArray(data) ? data : data ? [data] : []
      if (rows.length === 0) {
        const conflictErr = new Error(
          conflictMessage || `ข้อมูลถูกแก้ไขโดยผู้ใช้อื่นระหว่างบันทึก (${id}) กรุณาลองใหม่อีกครั้ง`
        )
        conflictErr.code = conflictCode
        throw conflictErr
      }
      notifyTableMutation(tableName, 'UPDATE', { new: rows[0] })
      return rows[0]
    },

    delete: async (id) => {
      try {
        const { error } = await db.from(tableName).delete().eq('id', id)
        if (error) {
          if (isMissingTableError(error)) {
            const list = getLocalTable(tableName)
            setLocalTable(tableName, list.filter((r) => !matchLocalRecord(r, id)))
            notifyTableMutation(tableName, 'DELETE', { old: { id } })
            return
          }
          throw new Error(error.message)
        }
        const list = getLocalTable(tableName)
        setLocalTable(tableName, list.filter((r) => !matchLocalRecord(r, id)))
        notifyTableMutation(tableName, 'DELETE', { old: { id } })
      } catch (err) {
        if (isMissingTableError(err)) {
          const list = getLocalTable(tableName)
          setLocalTable(tableName, list.filter((r) => !matchLocalRecord(r, id)))
          notifyTableMutation(tableName, 'DELETE', { old: { id } })
          return
        }
        throw err
      }
    },

    upsertBy: async (conflictCol, item) => {
      const { id, _id, ...clean } = item
      const payload = sanitizeForSupabase({ ...clean, updated_at: new Date().toISOString() })
      try {
        const { data, error } = await runWithMissingColumnRetry(payload, (nextPayload) =>
          db
            .from(tableName)
            .upsert(nextPayload, { onConflict: conflictCol })
            .select()
            .single())
        if (error) {
          if (isMissingTableError(error)) {
            const list = getLocalTable(tableName)
            const existingIdx = list.findIndex((r) => r[conflictCol] === payload[conflictCol])
            if (existingIdx >= 0) {
              list[existingIdx] = { ...list[existingIdx], ...payload }
            } else {
              list.unshift({ ...payload, id: id || `local_${Date.now()}` })
            }
            setLocalTable(tableName, list)
            notifyTableMutation(tableName, 'UPDATE', { new: payload })
            return payload
          }
          throw new Error(error.message)
        }
        notifyTableMutation(tableName, 'UPDATE', { new: data })
        return data
      } catch (err) {
        if (isMissingTableError(err)) {
          const list = getLocalTable(tableName)
          const existingIdx = list.findIndex((r) => r[conflictCol] === payload[conflictCol])
          if (existingIdx >= 0) {
            list[existingIdx] = { ...list[existingIdx], ...payload }
          } else {
            list.unshift({ ...payload, id: id || `local_${Date.now()}` })
          }
          setLocalTable(tableName, list)
          notifyTableMutation(tableName, 'UPDATE', { new: payload })
          return payload
        }
        throw err
      }
    },
  }
}
