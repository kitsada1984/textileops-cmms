// src/api/techLockClient.js
// Client for the server-side technician lease/lock protocol (BUG-081 v2).
// Only D1 enforces the lease protocol; every other provider keeps the existing
// client-side availability guards, so all calls become no-ops there.
import { getActiveDbProvider } from './dbClient.js'
import { getAuthToken } from './d1Client.js'

export const TECH_LOCK_ENDPOINT = '/api/d1/tech-lock'

const MAX_HOLDER_LABEL_LENGTH = 200
const MAX_HOLDER_ALIASES = 10
const MAX_HOLDER_ID_LENGTH = 200
const MAX_TECHS = 50

// Identity fields, in priority order. `holderId` is the first non-empty value;
// every other field becomes a holder alias the server may resolve the row by.
const WORK_ORDER_ID_KEYS = ['id', '_id', 'WO_ID', 'Job_ID', 'Job ID']
const WORK_ORDER_ALIAS_KEYS = ['id', '_id', 'WO_ID', 'wo_id', 'Job_ID', 'job_id', 'Job ID']
const REPAIR_ID_KEYS = ['id', '_id', 'request_no']

const HOLDER_TYPES = new Set(['WORK_ORDER', 'REPAIR', 'INTERRUPTION'])

function text(value) {
  if (value === undefined || value === null) return ''
  return String(value).trim()
}

function normalizeHolderType(type) {
  const value = text(type).toUpperCase()
  return HOLDER_TYPES.has(value) ? value : 'WORK_ORDER'
}

function truncateLabel(value) {
  const trimmed = text(value)
  return trimmed ? trimmed.slice(0, MAX_HOLDER_LABEL_LENGTH) : null
}

function collectIds(record, keys) {
  const ids = []
  for (const key of keys) {
    const value = text(record?.[key])
    if (!value || value.length > MAX_HOLDER_ID_LENGTH) continue
    if (!ids.includes(value)) ids.push(value)
  }
  return ids.slice(0, MAX_HOLDER_ALIASES)
}

function firstId(record, keys) {
  for (const key of keys) {
    const value = text(record?.[key])
    if (value && value.length <= MAX_HOLDER_ID_LENGTH) return value
  }
  return ''
}

/**
 * Resolves the lock-holder identity for a work order / repair request (or the
 * generated id of a not-yet-created work order).
 */
export function resolveLockHolderIdentity(recordOrId, type = 'WORK_ORDER') {
  const holderType = normalizeHolderType(type)

  if (recordOrId === null || recordOrId === undefined || typeof recordOrId !== 'object') {
    const holderId = text(recordOrId)
    return { holderType, holderId, holderAliases: holderId ? [holderId] : [], holderLabel: null }
  }

  const record = recordOrId
  if (holderType === 'REPAIR') {
    const holderId = firstId(record, REPAIR_ID_KEYS)
    const aliases = collectIds(record, REPAIR_ID_KEYS)
    const machine = text(record.machine_mc || record.mc || record.cylinder_serial)
    const label = truncateLabel([text(record.request_no), machine].filter(Boolean).join(' ')) ||
      truncateLabel(holderId)
    return { holderType, holderId, holderAliases: aliases, holderLabel: label }
  }

  const holderId = firstId(record, WORK_ORDER_ID_KEYS)
  const aliases = collectIds(record, WORK_ORDER_ALIAS_KEYS)
  const label = truncateLabel([text(record.MC || record.mc), text(record.KI || record.ki)].filter(Boolean).join(' '))
  return { holderType, holderId, holderAliases: aliases, holderLabel: label }
}

/** Normalizes a comma-separated (or array) technician list into trimmed names. */
export function normalizeTechNames(raw) {
  if (raw === undefined || raw === null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  const names = []
  const seen = new Set()
  for (const item of list) {
    if (typeof item !== 'string') continue
    for (const part of item.split(',')) {
      const name = part.trim()
      if (!name) continue
      const key = name.replace(/\s+/g, ' ').toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      names.push(name)
      if (names.length >= MAX_TECHS) return names
    }
  }
  return names
}

function cleanAliases(aliases) {
  const values = []
  for (const raw of Array.isArray(aliases) ? aliases : []) {
    const alias = text(raw)
    if (!alias || alias.length > MAX_HOLDER_ID_LENGTH) continue
    if (!values.includes(alias)) values.push(alias)
  }
  return values.slice(0, MAX_HOLDER_ALIASES)
}

function buildRequestPayload({ action, holderType, holderId, holderAliases, holderLabel, techs, leaseId }) {
  const payload = {
    action,
    holderType: normalizeHolderType(holderType),
    holderId: text(holderId),
  }
  const aliases = cleanAliases(holderAliases)
  if (aliases.length > 0) payload.holderAliases = aliases
  if (holderLabel !== undefined && holderLabel !== null) {
    const label = truncateLabel(holderLabel)
    if (label) payload.holderLabel = label
  }
  if (techs !== undefined && techs !== null) payload.techs = techs
  if (leaseId !== undefined && leaseId !== null) {
    const lease = text(leaseId)
    if (lease) payload.leaseId = lease
  }
  return payload
}

function isD1Active() {
  return getActiveDbProvider() === 'd1'
}

// POSTs one lock action. Returns `{res, payload}`; a transport failure is
// reported as `{error}` so callers map it to `unavailable` (never throws here).
async function postTechLock(body) {
  const token = getAuthToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const res = await fetch(TECH_LOCK_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    let payload = null
    try {
      payload = await res.json()
    } catch {
      payload = null
    }
    return { res, payload }
  } catch (err) {
    return { error: err?.message || String(err || 'network error') }
  }
}

function unavailableResult(error, code) {
  return { ok: false, unavailable: true, error: error || 'technician lock unavailable', code: code || 'TECH_LOCK_UNAVAILABLE' }
}

/**
 * Claims the technician locks for a holder. Pending lease TTL is 2 minutes.
 * 200 -> `{ok, claimed, newlyClaimed, alreadyOwned, leaseId, expiresAt}`;
 * 409 -> `{ok:false, busy:true, conflicts, code}`;
 * 503/network/other -> `{ok:false, unavailable:true, error, code}`.
 */
export async function claimTechnicianLocks({
  holderType = 'WORK_ORDER',
  holderId,
  holderAliases = [],
  holderLabel = null,
  techs = [],
} = {}) {
  if (!isD1Active()) {
    return { ok: true, skipped: true, claimed: [], newlyClaimed: [], alreadyOwned: [], leaseId: null, expiresAt: null }
  }
  const names = normalizeTechNames(techs)
  if (!text(holderId) || names.length === 0) {
    return { ok: true, skipped: true, claimed: [], newlyClaimed: [], alreadyOwned: [], leaseId: null, expiresAt: null }
  }

  const { res, payload, error } = await postTechLock(
    buildRequestPayload({ action: 'claim', holderType, holderId, holderAliases, holderLabel, techs: names })
  )
  if (!res) return unavailableResult(error, 'NETWORK_ERROR')

  const data = payload?.data || null
  if (res.status === 200 && data?.ok) {
    return {
      ok: true,
      claimed: Array.isArray(data.claimed) ? data.claimed : [],
      newlyClaimed: Array.isArray(data.newlyClaimed) ? data.newlyClaimed : [],
      alreadyOwned: Array.isArray(data.alreadyOwned) ? data.alreadyOwned : [],
      leaseId: data.leaseId || null,
      expiresAt: data.expiresAt || null,
    }
  }
  if (res.status === 409) {
    return {
      ok: false,
      busy: true,
      conflicts: Array.isArray(payload?.conflicts) ? payload.conflicts : [],
      code: payload?.error || 'TECH_BUSY',
    }
  }
  return unavailableResult(payload?.error || `${res.status} ${res.statusText}`, payload?.error || 'TECH_LOCK_UNAVAILABLE')
}

/**
 * Commits a claim after the holder row was saved.
 * 200 -> `{ok, committed}`; 409 LEASE_LOST -> `{ok:false, leaseLost:true, conflicts, error}`;
 * otherwise -> `{ok:false, unavailable:true, error}`.
 */
export async function commitTechnicianLocks({
  holderType = 'WORK_ORDER',
  holderId,
  holderAliases = [],
  holderLabel = null,
  techs = [],
  leaseId,
} = {}) {
  if (!isD1Active()) return { ok: true, skipped: true, committed: [] }
  const names = normalizeTechNames(techs)
  if (!text(holderId) || names.length === 0 || !text(leaseId)) {
    return { ok: true, skipped: true, committed: [] }
  }

  const { res, payload, error } = await postTechLock(
    buildRequestPayload({ action: 'commit', holderType, holderId, holderAliases, holderLabel, techs: names, leaseId })
  )
  if (!res) return unavailableResult(error, 'NETWORK_ERROR')

  const data = payload?.data || null
  if (res.status === 200 && data?.ok) {
    return { ok: true, committed: Array.isArray(data.committed) ? data.committed : [] }
  }
  if (res.status === 409) {
    return {
      ok: false,
      leaseLost: true,
      conflicts: Array.isArray(payload?.conflicts) ? payload.conflicts : [],
      error: payload?.error || 'LEASE_LOST',
      code: payload?.error || 'LEASE_LOST',
    }
  }
  return unavailableResult(payload?.error || `${res.status} ${res.statusText}`, payload?.error || 'TECH_LOCK_UNAVAILABLE')
}

/**
 * Releases locks. With `leaseId` this is a rollback release of that claim only;
 * without it the server deletes committed locks for the holder (terminal
 * transition). Best effort: never throws, warns on failure.
 */
export async function releaseTechnicianLocks({
  holderType = 'WORK_ORDER',
  holderId,
  holderAliases = [],
  techs = null,
  leaseId = null,
} = {}) {
  try {
    if (!isD1Active()) return { ok: true, skipped: true, released: 0 }
    if (!text(holderId)) return { ok: true, skipped: true, released: 0 }
    const names = normalizeTechNames(techs)

    const { res, payload, error } = await postTechLock(
      buildRequestPayload({
        action: 'release',
        holderType,
        holderId,
        holderAliases,
        techs: names.length > 0 ? names : null,
        leaseId,
      })
    )
    if (!res) {
      console.warn('[techLockClient] release failed:', error)
      return { ok: false, released: 0, error }
    }
    const data = payload?.data || null
    if (res.status === 200 && data?.ok) {
      return { ok: true, released: Number(data.released) || 0 }
    }
    const failure = payload?.error || `${res.status} ${res.statusText}`
    console.warn('[techLockClient] release failed:', failure)
    return { ok: false, released: 0, error: failure }
  } catch (err) {
    console.warn('[techLockClient] release failed:', err?.message || err)
    return { ok: false, released: 0, error: err?.message || String(err || 'release failed') }
  }
}
