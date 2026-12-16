/**
 * System Configuration Repository & Persistence Seam
 *
 * Provides a unified, resilient storage adapter for system-level configurations and entities
 * (Technicians, Center Checks, Inspection Standards, Notification configs).
 *
 * Architectural Seam:
 * - Primary storage: Dedicated `appconfigs` table (`key`, `value`, `updated_at`)
 * - Legacy fallback & dual-write: `workorders` table (`WO_ID: SYS_*`) for 100% backward compatibility
 * - Local offline cache: `localStorage` (`localCacheKey`)
 *
 * TextileOps Architecture: Deep Module / System Configuration Seam
 */

import { db } from '../../api/dbClient'

/**
 * Loads a system configuration item with automated fallbacks:
 * 1. `appconfigs` table (clean dedicated key-value store)
 * 2. Legacy `workorders` table (`WO_ID = legacyWorkOrderId`) with auto-migration forward
 * 3. (When `throwOnCloudError`) fail fast on any cloud error instead of falling back
 * 4. Browser `localStorage` cache
 * 5. Default fallback value
 *
 * @param {string} configKey - Dedicated key in `appconfigs` (e.g. 'technicians', 'center_checks')
 * @param {Object} [options]
 * @param {string} [options.legacyWorkOrderId] - Legacy WO_ID (e.g. 'SYS_TECHNICIANS')
 * @param {string} [options.localCacheKey] - LocalStorage key (e.g. 'txops_tbl_technicians')
 * @param {*} [options.defaultValue] - Value returned if not found anywhere
 * @param {boolean} [options.throwOnCloudError] - When true, a failed cloud read throws
 *   instead of silently returning the local cache or default value (code: 'SYSTEM_CONFIG_CLOUD_ERROR')
 * @param {boolean} [options.withMeta] - When true, return `{ value, updatedAt, source }`
 *   instead of the bare value (callers that need the row version for compare-and-set writes)
 * @returns {Promise<*>}
 */
export async function getSystemConfig(configKey, options = {}) {
  const {
    legacyWorkOrderId,
    localCacheKey,
    defaultValue = null,
    throwOnCloudError = false,
    withMeta = false,
  } = options
  let cloudError = false

  const withValue = (value, updatedAt, source) =>
    withMeta ? { value, updatedAt: updatedAt ?? null, source } : value

  // 1. Primary: Load from dedicated `appconfigs` table
  try {
    const { data, error } = await db
      .from('appconfigs')
      .select('value, updated_at')
      .eq('key', configKey)
      .maybeSingle()

    if (error) {
      cloudError = true
    } else if (data?.value !== undefined && data?.value !== null) {
      let parsed = data.value
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed)
        } catch {
          // Plain string value
        }
      }
      if (parsed !== null && parsed !== undefined) {
        if (localCacheKey && typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(localCacheKey, typeof parsed === 'string' ? parsed : JSON.stringify(parsed))
          } catch {}
        }
        return withValue(parsed, data?.updated_at ?? null, 'appconfigs')
      }
    }
  } catch (err) {
    cloudError = true
    console.warn(`[SystemConfig] Failed to fetch from appconfigs (${configKey}):`, err)
  }

  // 2. Legacy Fallback: Load from `workorders.Comment` if available
  if (legacyWorkOrderId) {
    try {
      const { data, error } = await db
        .from('workorders')
        .select('Comment')
        .eq('WO_ID', legacyWorkOrderId)
        .maybeSingle()

      if (error) {
        cloudError = true
      } else if (data?.Comment) {
        let parsed = null
        try {
          parsed = JSON.parse(data.Comment)
        } catch {}

        if (parsed !== null && parsed !== undefined) {
          // Self-healing migration: copy forward only if the row is still
          // absent; a concurrent writer's newer value must never be overwritten.
          try {
            const appQuery = db.from('appconfigs')
            const migrationRow = {
              key: configKey,
              value: typeof parsed === 'string' ? parsed : JSON.stringify(parsed),
              updated_at: new Date().toISOString(),
            }
            if (typeof appQuery.insert === 'function') {
              appQuery.insert(migrationRow).then(() => {}).catch(() => {})
            } else {
              appQuery
                .upsert(migrationRow, { onConflict: 'key' })
                .then(() => {})
                .catch(() => {})
            }
          } catch {}

          if (localCacheKey && typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(localCacheKey, typeof parsed === 'string' ? parsed : JSON.stringify(parsed))
            } catch {}
          }
          return withValue(parsed, null, 'legacy')
        }
      }
    } catch (legacyErr) {
      cloudError = true
      console.warn(`[SystemConfig] Legacy workorders fallback failed for ${legacyWorkOrderId}:`, legacyErr)
    }
  }

  // 3. Strict reads must never migrate from a stale cache or a default value:
  // if any cloud read failed and the caller asked to be told, throw instead of
  // falling through to the cache/default fallbacks below.
  if (cloudError && throwOnCloudError) {
    const err = new Error(`ไม่สามารถอ่านค่า config "${configKey}" ได้ (cloud error)`)
    err.code = 'SYSTEM_CONFIG_CLOUD_ERROR'
    throw err
  }

  // 4. Local Cache Fallback — ONLY used when cloud queries failed (offline mode).
  // When cloud is online and confirms the key is absent, clear stale local cache so all devices match.
  if (cloudError && localCacheKey && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(localCacheKey)
      if (raw) {
        try {
          return withValue(JSON.parse(raw), null, 'cache')
        } catch {
          return withValue(raw, null, 'cache')
        }
      }
    } catch {}
  } else if (!cloudError && localCacheKey && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(localCacheKey)
    } catch {}
  }

  // 5. Default Fallback
  return withValue(defaultValue, null, 'default')
}

/**
 * Mirrors a serialized config blob into its legacy `workorders` row.
 * Shared by the absolute (`saveSystemConfig`) and compare-and-set
 * (`saveSystemConfigVersioned`) writers so both keep the exact same
 * best-effort legacy semantics: failures are warnings, never fatal.
 */
async function mirrorLegacyConfigRow(legacyWorkOrderId, serialized) {
  try {
    const { data: existing, error: readError } = await db
      .from('workorders')
      .select('id')
      .eq('WO_ID', legacyWorkOrderId)
      .limit(1)

    // D1 resolves `{ error }` instead of throwing; a failed read must not be
    // mistaken for "row absent" (it would insert a duplicate SYS_* row).
    if (readError) {
      console.warn(`[SystemConfig] Legacy read warning for ${legacyWorkOrderId}:`, readError)
      return
    }

    if (existing && existing.length > 0) {
      const { error: updateError } = await db
        .from('workorders')
        .update({
          Comment: serialized,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing[0].id)
      if (updateError) {
        console.warn(`[SystemConfig] Legacy update warning for ${legacyWorkOrderId}:`, updateError)
      }
    } else {
      const { error: insertError } = await db.from('workorders').insert({
        MC: '__SYSTEM__',
        Problem: '__SYS_CONFIG__',
        WO_ID: legacyWorkOrderId,
        Comment: serialized,
        Status: 'COMPLETED',
      })
      if (insertError) {
        console.warn(`[SystemConfig] Legacy insert warning for ${legacyWorkOrderId}:`, insertError)
      }
    }
  } catch (legacyErr) {
    console.warn(`[SystemConfig] Legacy sync warning for ${legacyWorkOrderId}:`, legacyErr)
  }
}

/**
 * Saves a system configuration item with dual-write to preserve zero regression:
 * 1. Browser `localStorage` (instant & offline)
 * 2. Dedicated `appconfigs` table
 * 3. Legacy `workorders` row (if legacyWorkOrderId provided, kept in sync for older queries)
 *
 * @param {string} configKey
 * @param {*} value
 * @param {Object} [options]
 * @param {string} [options.legacyWorkOrderId]
 * @param {string} [options.localCacheKey]
 * @returns {Promise<*>}
 */
export async function saveSystemConfig(configKey, value, options = {}) {
  const { legacyWorkOrderId, localCacheKey } = options
  const serialized = typeof value === 'string' ? value : JSON.stringify(value)

  // 1. Primary Cloud Save: `appconfigs` table
  try {
    let res = null
    if (value === null || value === undefined) {
      res = await db.from('appconfigs').delete().eq('key', configKey)
    } else {
      res = await db.from('appconfigs').upsert(
        {
          key: configKey,
          value: serialized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      )
    }
    const cloudErr = res?.error
    if (cloudErr) {
      const errMsg = String(cloudErr.message || cloudErr || 'AppConfig write failed')
      const isMissingTable =
        cloudErr.status === 404 ||
        /no such table|does not exist|relation .* not found|failed to parse url/i.test(errMsg)
      if (!isMissingTable) {
        throw new Error(errMsg)
      }
      console.warn(`[SystemConfig] Table appconfigs unavailable (${configKey}):`, errMsg)
    }
  } catch (err) {
    const errMsg = String(err?.message || err || '')
    const isMissingTable = /no such table|does not exist|relation .* not found|failed to parse url/i.test(errMsg)
    if (!isMissingTable) {
      throw err
    }
    console.warn(`[SystemConfig] Error saving to appconfigs (${configKey}):`, err)
  }

  // 2. Local Cache Save — only after the cloud write succeeded.
  if (localCacheKey && typeof localStorage !== 'undefined') {
    try {
      if (value === null || value === undefined) {
        localStorage.removeItem(localCacheKey)
      } else {
        localStorage.setItem(localCacheKey, serialized)
      }
    } catch {}
  }

  // 3. Dual-Write to Legacy `workorders` row for zero-regression safety
  if (legacyWorkOrderId) {
    if (value === null || value === undefined) {
      try {
        await db.from('workorders').delete().eq('WO_ID', legacyWorkOrderId)
      } catch (legacyErr) {
        console.warn(`[SystemConfig] Legacy sync warning for ${legacyWorkOrderId}:`, legacyErr)
      }
    } else {
      await mirrorLegacyConfigRow(legacyWorkOrderId, serialized)
    }
  }

  return value
}

/**
 * Saves a technicians-style config with compare-and-set on the `appconfigs`
 * row version (`updated_at`).
 *
 * Unlike {@link saveSystemConfig}, this writer:
 * - reads the live row strictly first (a failed read throws; it never falls
 *   through to a blind upsert that could clobber a concurrent edit),
 * - only updates when the row still carries `expectedUpdatedAt`, and
 * - reports a lost race as `TECH_REGISTRY_CONFLICT` so callers can retry once
 *   against a freshly read snapshot.
 *
 * The server merge (non-admin technician writes) restores PII, so the client
 * only ever sends the array it read.
 *
 * @param {string} configKey
 * @param {*} value
 * @param {Object} [options]
 * @param {string} [options.legacyWorkOrderId]
 * @param {string} [options.localCacheKey]
 * @param {string|null} [options.expectedUpdatedAt] - Version the caller read; null = unversioned row
 * @param {boolean} [options.allowUnversioned] - Explicit opt-in to write a versioned row
 *   without a compare-and-set filter. Without it, omitting/null `expectedUpdatedAt`
 *   against a row that has an `updated_at` fails closed as a conflict.
 * @returns {Promise<*>} the saved value
 */
export async function saveSystemConfigVersioned(configKey, value, options = {}) {
  const {
    legacyWorkOrderId,
    localCacheKey,
    expectedUpdatedAt = null,
    allowUnversioned = false,
  } = options
  const serialized = typeof value === 'string' ? value : JSON.stringify(value)
  const updatedAt = new Date().toISOString()

  const conflictError = () => {
    const err = new Error('ทะเบียนช่างถูกแก้ไขโดยผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง')
    err.code = 'TECH_REGISTRY_CONFLICT'
    return err
  }

  // 1. Strict live read of the target row: never blind-upsert over a row we
  // could not read (or did not read yet).
  const { data: liveRow, error: readErr } = await db
    .from('appconfigs')
    .select('id, value, updated_at')
    .eq('key', configKey)
    .maybeSingle()
  if (readErr) throw readErr

  // 2. Compare-and-set write.
  if (liveRow) {
    // A live versioned row may only be written against the version the caller
    // read. An explicit null means "the row I read had no version"; omitting the
    // option means the caller never participated in CAS. Both are unsafe once
    // the live row has a version, so they fail closed unless the caller opts in.
    if (liveRow.updated_at && !expectedUpdatedAt && !allowUnversioned) {
      throw conflictError()
    }

    let query = db
      .from('appconfigs')
      .update({ value: serialized, updated_at: updatedAt })
      .eq('id', liveRow.id)
    if (expectedUpdatedAt) query = query.eq('updated_at', expectedUpdatedAt)

    const { data: updatedRows, error: writeErr } = await query.select()
    if (writeErr) throw writeErr
    // PostgREST returns an array; the D1 adapter returns the single updated row
    // as an object (and `[]`/null when the version filter matched nothing).
    if (expectedUpdatedAt) {
      const matched = Array.isArray(updatedRows) ? updatedRows.length : (updatedRows ? 1 : 0)
      if (matched === 0) throw conflictError()
    }
  } else {
    try {
      const { error: insertErr } = await db
        .from('appconfigs')
        .insert({ key: configKey, value: serialized, updated_at: updatedAt })
      if (insertErr) throw insertErr
    } catch (err) {
      // Another device created the row between our read and this insert: the
      // UNIQUE(key) violation must surface as a conflict, not as a lost update.
      // Other constraint failures (NOT NULL, CHECK, ...) are real errors, not a
      // race, so they must not masquerade as a retryable conflict.
      if (/unique|duplicate/i.test(String(err?.message || err))) throw conflictError()
      throw err
    }
  }

  // 3. Legacy mirror — only after the cloud write won.
  if (legacyWorkOrderId) {
    await mirrorLegacyConfigRow(legacyWorkOrderId, serialized)
  }

  // 4. Local cache — only after the cloud write won, so a rejected write never
  // leaves this device believing the new list is the last-known-good copy.
  if (localCacheKey && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(localCacheKey, serialized)
    } catch {}
  }

  return value
}

/**
 * Deletes a system configuration from appconfigs, legacy workorders, and local cache
 * @param {string} configKey
 * @param {Object} [options]
 */
export async function deleteSystemConfig(configKey, options = {}) {
  const { legacyWorkOrderId, localCacheKey } = options

  try {
    const res = await db.from('appconfigs').delete().eq('key', configKey)
    const cloudErr = res?.error
    if (cloudErr) {
      const errMsg = String(cloudErr.message || cloudErr || 'AppConfig delete failed')
      const isMissingTable =
        cloudErr.status === 404 ||
        /no such table|does not exist|relation .* not found|failed to parse url/i.test(errMsg)
      if (!isMissingTable) {
        throw new Error(errMsg)
      }
    }
  } catch (err) {
    const errMsg = String(err?.message || err || '')
    const isMissingTable = /no such table|does not exist|relation .* not found|failed to parse url/i.test(errMsg)
    if (!isMissingTable) {
      throw err
    }
    console.warn(`[SystemConfig] Error deleting from appconfigs (${configKey}):`, err)
  }

  if (localCacheKey && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(localCacheKey)
    } catch {}
  }

  if (legacyWorkOrderId) {
    try {
      await db.from('workorders').delete().eq('WO_ID', legacyWorkOrderId)
    } catch (legacyErr) {
      console.warn(`[SystemConfig] Error deleting legacy ${legacyWorkOrderId}:`, legacyErr)
    }
  }
}
