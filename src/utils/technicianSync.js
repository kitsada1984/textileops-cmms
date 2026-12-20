// src/utils/technicianSync.js
// Synchronizes notification technicians (LINE / Telegram) into the Technician Registry (TechnicianAPI)

import { TechnicianAPI } from '../api/entities'

/**
 * Normalizes text for comparison (trimmed, lowercased)
 */
function normalizeText(val) {
  return String(val || '').trim().toLowerCase()
}

/**
 * Notification display names are free text. A comma inside a registry name
 * would be read back as two phantom technicians (the assignment string is
 * comma-separated), so replace it before creating or renaming a registry row.
 * This is the sync's choke point: `TechnicianAPI.saveAll` is a raw mirror writer
 * and must still be able to persist legacy rows.
 */
function sanitizeNotificationTechName(val) {
  return String(val || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Extract next Technician_ID from a list of technicians (e.g. TECH-001, TECH-002, ...)
 */
export function getNextTechnicianId(techList = []) {
  const maxNum = (techList || []).reduce((max, t) => {
    const idStr = String(t?.Technician_ID || t?.id || '')
    const match = idStr.match(/TECH-(\d+)/i)
    return match ? Math.max(max, parseInt(match[1], 10)) : max
  }, 0)
  return `TECH-${String(maxNum + 1).padStart(3, '0')}`
}

/**
 * Merges notification contacts into a technician list (pure: never mutates the
 * input). Returns the merged list plus the per-run counters.
 */
function mergeNotificationTechs(currentList, notificationTechs, channelType, previousNotificationTechs = []) {
  // Create a mutable copy of the registry
  const updatedList = [...currentList]
  let createdCount = 0
  let updatedCount = 0
  const createdNames = []

  // B18.3 / B19: track technicians that previously had a non-empty channel ID in Settings
  // so clearing that ID or deleting the row propagates an explicit cleared tombstone
  // without tombstoning rows that were only renamed or had their display name cleared
  // while keeping the same channel ID.
  const previouslyAssignedNames = new Map()
  if (Array.isArray(previousNotificationTechs)) {
    for (const prev of previousNotificationTechs) {
      const pName = normalizeText(sanitizeNotificationTechName(prev?.name))
      const pId = normalizeText(prev?.user_id || prev?.chat_id)
      if (pName && pId) {
        if (!previouslyAssignedNames.has(pName)) previouslyAssignedNames.set(pName, new Set())
        previouslyAssignedNames.get(pName).add(pId)
      }
    }
  }

  const seenIncomingNames = new Set()
  const seenIncomingIds = new Set()
  for (const item of notificationTechs) {
    const rawName = sanitizeNotificationTechName(item?.name)
    const rawId = String(item?.user_id || item?.chat_id || '').trim()

    // If both name and ID are empty, skip
    if (!rawName && !rawId) continue

    const normName = normalizeText(rawName)
    if (normName) seenIncomingNames.add(normName)
    const normId = normalizeText(rawId)
    if (normId) seenIncomingIds.add(normId)

    // 2. Find matching technician in registry
    // Priority a: match by Channel ID (Line_ID or Telegram_ID)
    let matchIndex = -1

    if (rawId) {
      matchIndex = updatedList.findIndex((t) => {
        if (channelType === 'LINE') {
          const tLine = normalizeText(t?.Line_ID || t?.line_id)
          return tLine && tLine === normId
        } else {
          const tTg = normalizeText(t?.Telegram_ID || t?.telegram_id)
          return tTg && tTg === normId
        }
      })
    }

    // Priority b: match by Name if not matched by ID
    if (matchIndex === -1 && normName) {
      matchIndex = updatedList.findIndex((t) => {
        const tName = normalizeText(t?.Name || t?.name)
        return tName && tName === normName
      })
    }

    if (matchIndex >= 0) {
      // Existing technician found -> update channel ID and Name if needed
      const existing = updatedList[matchIndex]
      let changed = false

      if (channelType === 'LINE' && rawId) {
        if ((existing.Line_ID || existing.line_id) !== rawId || existing.Line_ID_Cleared === true) {
          existing.Line_ID = rawId
          existing.line_id = rawId
          if (existing.Line_ID_Cleared === true) existing.Line_ID_Cleared = false
          changed = true
        }
      } else if (channelType === 'LINE' && !rawId && normName && previouslyAssignedNames.has(normName)) {
        if (existing.Line_ID || existing.line_id || existing.Line_ID_Cleared !== true) {
          existing.Line_ID = ''
          existing.line_id = ''
          existing.Line_ID_Cleared = true
          changed = true
        }
      } else if (channelType === 'TELEGRAM' && rawId) {
        if ((existing.Telegram_ID || existing.telegram_id) !== rawId || existing.Telegram_ID_Cleared === true) {
          existing.Telegram_ID = rawId
          existing.telegram_id = rawId
          if (existing.Telegram_ID_Cleared === true) existing.Telegram_ID_Cleared = false
          changed = true
        }
      } else if (channelType === 'TELEGRAM' && !rawId && normName && previouslyAssignedNames.has(normName)) {
        if (existing.Telegram_ID || existing.telegram_id || existing.Telegram_ID_Cleared !== true) {
          existing.Telegram_ID = ''
          existing.telegram_id = ''
          existing.Telegram_ID_Cleared = true
          changed = true
        }
      }

      // If existing name is a placeholder (or empty) and we have a better name from LINE/TG, update it
      if (rawName && (!existing.Name || existing.Name === 'ช่าง' || existing.Name === 'ช่างเทคนิค')) {
        existing.Name = rawName
        changed = true
      }

      if (changed) {
        updatedList[matchIndex] = { ...existing }
        updatedCount++
      }
    } else {
      // 3. New technician -> create TECH-xxx record
      const nextId = getNextTechnicianId(updatedList)
      const displayName = rawName || (channelType === 'LINE' ? `ช่าง LINE (${rawId.slice(0, 6)})` : `ช่าง Telegram (${rawId})`)

      const newTech = {
        id: nextId,
        Technician_ID: nextId,
        Name: displayName,
        Phone: '',
        SkillLevel: 'Senior',
        Specialization: '',
        Status: 'ACTIVE',
        Line_ID: channelType === 'LINE' ? rawId : '',
        Telegram_ID: channelType === 'TELEGRAM' ? rawId : '',
      }

      updatedList.push(newTech)
      createdCount++
      createdNames.push(displayName)
    }
  }

  // B18-row-delete / B19: if a previously assigned row was removed entirely from Settings
  // (including deleting the last row), clear its channel ID and set a tombstone
  // without deleting the technician row from the registry. Skip when the same channel ID
  // is still present under a renamed/blank display name.
  for (const [removedName, prevIds] of previouslyAssignedNames.entries()) {
    if (seenIncomingNames.has(removedName)) continue
    let idStillPresent = false
    for (const prevId of prevIds) {
      if (seenIncomingIds.has(prevId)) {
        idStillPresent = true
        break
      }
    }
    if (idStillPresent) continue
    const matchIndex = updatedList.findIndex((t) => normalizeText(t?.Name || t?.name) === removedName)
    if (matchIndex < 0) continue
    const existing = updatedList[matchIndex]
    if (channelType === 'LINE') {
      if (existing.Line_ID || existing.line_id || existing.Line_ID_Cleared !== true) {
        updatedList[matchIndex] = { ...existing, Line_ID: '', line_id: '', Line_ID_Cleared: true }
        updatedCount++
      }
    } else if (channelType === 'TELEGRAM') {
      if (existing.Telegram_ID || existing.telegram_id || existing.Telegram_ID_Cleared !== true) {
        updatedList[matchIndex] = { ...existing, Telegram_ID: '', telegram_id: '', Telegram_ID_Cleared: true }
        updatedCount++
      }
    }
  }

  return { updatedList, createdCount, updatedCount, createdNames }
}

/**
 * Normalizes the strict registry snapshot read by the sync (same shape rules as
 * `readRegistrySnapshot` in the entity seam).
 */
function normalizeRegistrySnapshot(snap) {
  const items = Array.isArray(snap) ? snap : (Array.isArray(snap?.value) ? snap.value : [])
  const updatedAt = Array.isArray(snap) ? undefined : (snap?.updatedAt ?? null)
  return { items: Array.isArray(items) ? items : [], updatedAt }
}

/**
 * Synchronizes technicians from notification settings into Technician Registry.
 *
 * A failed registry read is NOT swallowed: `TechnicianAPI.list({ strict: true })`
 * throws `TECH_REGISTRY_UNAVAILABLE` so the caller never saves a roster built on
 * an empty/unknown registry. A compare-and-set conflict re-reads the registry
 * and retries exactly once.
 *
 * @param {Array<{ name: string, user_id?: string, chat_id?: string }>} notificationTechs
 * @param {'LINE' | 'TELEGRAM'} channelType
 * @returns {Promise<{ updatedCount: number, createdCount: number, createdNames: string[], list: Array }>}
 */
export async function syncNotificationTechsToRegistry(
  notificationTechs = [],
  channelType = 'LINE',
  { previousNotificationTechs = [] } = {}
) {
  const hasIncoming = Array.isArray(notificationTechs) && notificationTechs.length > 0
  const hasPrevious = Array.isArray(previousNotificationTechs) && previousNotificationTechs.length > 0
  if (!Array.isArray(notificationTechs) || (!hasIncoming && !hasPrevious)) {
    return { updatedCount: 0, createdCount: 0, createdNames: [], list: [] }
  }

  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt++) {
    // 1. Fetch the current registry AND the version the save must be based on.
    const { items, updatedAt } = normalizeRegistrySnapshot(
      await TechnicianAPI.list({ strict: true, withMeta: true })
    )

    const { updatedList, createdCount, updatedCount, createdNames } = mergeNotificationTechs(
      items,
      notificationTechs,
      channelType,
      previousNotificationTechs
    )

    // 4. Save to registry if there were additions or updates
    if (createdCount > 0 || updatedCount > 0) {
      try {
        await TechnicianAPI.saveAll(updatedList, { expectedUpdatedAt: updatedAt })
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem('txops_tbl_technicians', JSON.stringify(updatedList))
          } catch {}
        }
      } catch (saveErr) {
        lastErr = saveErr
        if (saveErr?.code === 'TECH_REGISTRY_CONFLICT' && attempt === 0) continue
        console.error('Failed to save updated technician registry:', saveErr)
        throw saveErr
      }
    }

    return {
      updatedCount,
      createdCount,
      createdNames,
      list: updatedList,
    }
  }

  throw lastErr
}
