/**
 * Technician identity guard.
 *
 * Work-order technician strings are stored as a comma-separated list
 * (`Technicians: 'A, B'`) and every reader splits on `,`
 * (`parseTechNames`, `parseAssignedTechList`). A technician *name* that itself
 * contains a comma is therefore stored as one registry key but read back as two
 * phantom technicians, which bypasses the 1-technician = 1-machine availability
 * lock. Reject such names at every write boundary instead of silently rewriting
 * them (a rewrite would stop matching the work orders that already reference
 * the old spelling).
 */

export const TECHNICIAN_NAME_SEPARATOR = ','

/** True when the name would be re-split by every technician-list reader. */
export function hasTechnicianNameSeparator(rawName) {
  return String(rawName ?? '').includes(TECHNICIAN_NAME_SEPARATOR)
}

/**
 * Validates a technician name for registry writes.
 * @param {unknown} rawName
 * @returns {{ valid: true, name: string } | { valid: false, error: string }}
 */
export function validateTechnicianName(rawName) {
  const name = String(rawName ?? '').trim()
  if (!name) {
    return { valid: false, error: 'กรุณาระบุชื่อช่าง' }
  }
  if (hasTechnicianNameSeparator(name)) {
    return {
      valid: false,
      error: 'ชื่อช่างต้องไม่มีเครื่องหมายจุลภาค (,) เพราะระบบใช้เครื่องหมายนี้แยกชื่อช่างหลายคน',
    }
  }
  return { valid: true, name }
}
