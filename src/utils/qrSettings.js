export const QR_FIELDS = [
  { key: 'NewMC',         label: 'เครื่องปัจจุบัน' },
  { key: 'Serial_NOW',    label: 'ซีเรียลปัจจุบัน' },
  { key: 'Type',          label: 'ประเภท' },
  { key: 'Diameter',      label: 'เส้นผ่าศูนย์' },
  { key: 'Gauge',         label: 'เกจ' },
  { key: 'Location',      label: 'ตำแหน่ง' },
  { key: 'Serial_OLD',    label: 'Serial เดิม' },
  { key: 'Standard',      label: 'Standard' },
  { key: 'Manufacturer',  label: 'ยี่ห้อ' },
  { key: 'Feeder',        label: 'Feeder' },
  { key: 'Needle',        label: 'เข็ม (Needle)' },
  { key: 'Machine_Ref',   label: 'อ้างอิงกระบอก' },
  { key: 'Comment',       label: 'หมายเหตุ' },
]

export const QR_FIELD_LABEL_MAP = Object.fromEntries(QR_FIELDS.map((f) => [f.key, f.label]))

export const QR_DEFAULTS = {
  displayFields: ['NewMC', 'Serial_NOW', 'Type', 'Diameter', 'Gauge', 'Location'],
  qrSize: 140,
  useUrl: true,   // encode repair URL instead of just serial
}

const STORAGE_KEY = 'cyl_qr_settings'
const QR_SCHEMA_VERSION = 2
const LEGACY_DEFAULT_FIELDS = ['Location', 'Standard', 'Type', 'NewMC']
const TYPE_LABELS = { S: 'Single', D: 'Double', 'Jac.': 'Jacquard' }

function isLegacyDefaultDisplayFields(fields) {
  return (
    Array.isArray(fields) &&
    fields.length === LEGACY_DEFAULT_FIELDS.length &&
    fields.every((field, index) => field === LEGACY_DEFAULT_FIELDS[index])
  )
}

export function formatQRFieldValue(key, rawValue) {
  const trimmed = rawValue == null ? '' : String(rawValue).trim()
  if (key === 'NewMC') return trimmed || 'ไม่มีเครื่อง'
  if (!trimmed) return ''

  if (key === 'Type') return TYPE_LABELS[trimmed] || trimmed
  if (key === 'Diameter') return /["″]$/.test(trimmed) ? trimmed : `${trimmed}"`
  if (key === 'Gauge') return /g$/i.test(trimmed) ? trimmed : `${trimmed}G`
  return trimmed
}

export function buildQRDisplayRows(cylinder, displayFields = QR_DEFAULTS.displayFields) {
  if (!cylinder) return []
  const fields = Array.isArray(displayFields) ? displayFields : QR_DEFAULTS.displayFields

  return fields
    .map((key) => {
      const label = QR_FIELD_LABEL_MAP[key] || key
      const value = formatQRFieldValue(key, cylinder[key])
      if (!value && key === 'Serial_NOW') {
        return { key, label, value: '-' }
      }
      return { key, label, value }
    })
    .filter((row) => row.value !== '')
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export const loadQRSettings = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY))
    if (!raw || typeof raw !== 'object') return { ...QR_DEFAULTS }
    const { schemaVersion, ...saved } = raw
    const merged = { ...QR_DEFAULTS, ...saved }
    if (schemaVersion !== QR_SCHEMA_VERSION && isLegacyDefaultDisplayFields(saved.displayFields)) {
      merged.displayFields = [...QR_DEFAULTS.displayFields]
    }
    return merged
  } catch {
    return { ...QR_DEFAULTS }
  }
}

export const saveQRSettings = (cfg) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...cfg, schemaVersion: QR_SCHEMA_VERSION }))
}
