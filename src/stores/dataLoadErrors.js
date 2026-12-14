// Cross-page registry for "this list could not be read" states.
// `useEntity` reports a failed list read here and clears it on the next
// successful load, so a failed read can never look like a genuinely empty page.

const entries = new Map()
let snapshot = []
const listeners = new Set()

const ENTITY_LABELS = {
  workorders: 'ใบสั่งงาน',
  repair_requests: 'ใบแจ้งซ่อม',
  spareparts: 'อะไหล่',
  purchase_orders: 'ใบสั่งซื้อ',
  pmplans: 'แผน PM',
  center_checks: 'ใบตรวจศูนย์',
  machines: 'เครื่องจักร',
  cylinders: 'Cylinder',
  users: 'ผู้ใช้',
  designbom: 'BOM',
  stocktransactions: 'ความเคลื่อนไหวสต็อก',
  auditlogs: 'บันทึกกิจกรรม',
  technicians: 'ช่างเทคนิค',
}

export function entityLabel(tableName) {
  const key = String(tableName || '').trim()
  return ENTITY_LABELS[key] || key || 'ข้อมูล'
}

function publish() {
  snapshot = [...entries.values()]
  listeners.forEach((listener) => {
    try {
      listener()
    } catch {
      // One broken subscriber must not block the others.
    }
  })
}

/**
 * Records a failed read for `key`. The token identifies the hook instance so a
 * late success/failure from a replaced instance cannot clear the live error.
 */
export function reportDataLoadError(key, { token, label, message, retry } = {}) {
  const id = String(key || 'unknown')
  const nextLabel = label || entityLabel(id)
  const nextMessage = message || 'โหลดข้อมูลไม่สำเร็จ'
  const previous = entries.get(id)
  if (
    previous &&
    previous.token === token &&
    previous.message === nextMessage &&
    previous.label === nextLabel
  ) {
    return
  }
  entries.set(id, { key: id, token, label: nextLabel, message: nextMessage, retry })
  publish()
}

export function clearDataLoadError(key, token) {
  const id = String(key || 'unknown')
  const previous = entries.get(id)
  if (!previous) return
  if (token && previous.token !== token) return
  entries.delete(id)
  publish()
}

export function getDataLoadErrors() {
  return snapshot
}

export function subscribeDataLoadErrors(listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetDataLoadErrors() {
  entries.clear()
  publish()
}
