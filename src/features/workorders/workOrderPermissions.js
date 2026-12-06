import { parseAssignedTechList } from './workOrderNormalize.js'

/**
 * workOrderPermissions.js
 * Centralized authorization rules for completing work orders and repair requests.
 *
 * Rules:
 * Only the following roles/users are permitted to complete a job or repair:
 * 1. Assigned Technician(s): User whose name matches one of the assigned technicians
 * 2. Admin: user.role === 'admin'
 * 3. Supervisor / Head Technician: user.role === 'supervisor' (or supervisor aliases)
 */

export const SUPERVISOR_ROLE_VARIANTS = new Set([
  'supervisor',
  'head_tech',
  'lead_tech',
  'หัวหน้าช่าง',
  'หัวหน้างาน',
  'manager',
])

/**
 * Checks whether the current user is an admin or supervisor.
 */
export function isPrivilegedStaff(user) {
  if (!user) return false
  const role = String(user.role || '').toLowerCase().trim()
  const username = String(user.username || '').toLowerCase().trim()
  if (role === 'admin' || username === 'admin') return true
  return SUPERVISOR_ROLE_VARIANTS.has(role)
}

/**
 * Extracts normalized user name tokens for matching against assigned technicians.
 */
export function extractUserIdentifiers(user) {
  if (!user) return []
  const candidates = [
    user.full_name,
    user.name,
    user.username,
    user.line_display_name,
    user.displayName,
    user.Name,
  ]
  return candidates
    .map((s) => String(s || '').toLowerCase().trim())
    .filter(Boolean)
}

function expandTechIdentityTokens(rawValue = '') {
  const clean = String(rawValue || '').toLowerCase().trim()
  if (!clean) return []
  const tokens = new Set([clean])
  const stripTechPrefix = (val) => val.replace(/^(?:ช่าง|ช\.)\s*/u, '').trim()
  const addWithPrefixStrip = (val) => {
    if (!val) return
    tokens.add(val)
    const stripped = stripTechPrefix(val)
    if (stripped) tokens.add(stripped)
  }
  addWithPrefixStrip(clean)
  // Support "สมชาย (somchai)" or "somchai / ช่างสมชาย" without unsafe arbitrary substring matching
  const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)\s*$/)
  if (parenMatch) {
    addWithPrefixStrip(parenMatch[1].trim())
    addWithPrefixStrip(parenMatch[2].trim())
  }
  clean.split(/[/|]/).forEach((part) => {
    addWithPrefixStrip(part.trim())
  })
  return Array.from(tokens)
}

/**
 * Determines whether the user is one of the assigned technicians for a job or repair request.
 */
export function isUserAssignedTechnician(jobOrRepair, user) {
  if (!jobOrRepair || !user) return false

  const rawTech =
    jobOrRepair.Technicians ||
    jobOrRepair.Tech ||
    jobOrRepair.technician_name ||
    jobOrRepair.technicians ||
    jobOrRepair.AssignedTech ||
    ''

  const assignedList = parseAssignedTechList(rawTech)
  if (assignedList.length === 0) return false

  const userTokens = new Set(extractUserIdentifiers(user).flatMap((id) => expandTechIdentityTokens(id)))
  if (userTokens.size === 0) return false

  return assignedList.some((tech) => {
    const techTokens = expandTechIdentityTokens(tech)
    return techTokens.some((tok) => userTokens.has(tok))
  })
}

/**
 * Core permission check: Can this user complete this specific job or repair request?
 *
 * Allowed:
 * - Admin
 * - Supervisor (หัวหน้าช่าง)
 * - Assigned Technician (viewers excluded)
 */
export function canUserCompleteJob(jobOrRepair, user) {
  if (!user) return false
  if (String(user.role || '').toLowerCase().trim() === 'viewer') return false

  // 1. Admin & Supervisor
  if (isPrivilegedStaff(user)) return true

  // 2. Assigned Technician
  return isUserAssignedTechnician(jobOrRepair, user)
}

/**
 * Returns a human-friendly Thai message explaining why completion is locked.
 */
export function getCompletionPermissionNotice(jobOrRepair, user) {
  if (canUserCompleteJob(jobOrRepair, user)) return ''

  const rawTech =
    jobOrRepair?.Technicians ||
    jobOrRepair?.Tech ||
    jobOrRepair?.technician_name ||
    jobOrRepair?.technicians ||
    ''
  const assignedList = parseAssignedTechList(rawTech)
  const techText = assignedList.length > 0 ? assignedList.join(', ') : 'ช่างที่ได้รับมอบหมาย'

  return `เฉพาะช่างที่ได้รับมอบหมาย (${techText}), หัวหน้าช่าง (Supervisor) หรือ Admin เท่านั้นที่มีสิทธิ์กดจบงาน`
}
