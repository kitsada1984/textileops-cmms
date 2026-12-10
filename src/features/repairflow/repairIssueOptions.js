/**
 * Repair Issue Options Configuration & Persistence Seam
 *
 * Manages configurable quick issue chips for the QR repair scan flow,
 * cleanly separated between "งานทั่วไป (EASY)" and "งานยาก/งานซ่อมใหญ่ (COMPLEX)".
 */

import { getSystemConfig, saveSystemConfig } from '../../modules/systemConfig/systemConfigRepository'

export const REPAIR_ISSUE_CONFIG_KEY = 'repair_issue_options'
export const REPAIR_ISSUE_CACHE_KEY = 'txops_repair_issue_options'

export const DEFAULT_EASY_ISSUES = [
  { id: 'needle_broken', label: 'เข็มหัก', icon: '🪡' },
  { id: 'fabric_drop', label: 'ผ้าร่วง', icon: '➰' },
  { id: 'oil_empty', label: 'น้ำมันหมด', icon: '🛢️' },
  { id: 'machine_stops_often', label: 'เครื่องจอดบ่อย', icon: '⚠️' },
  { id: 'air_leak', label: 'ลมรั่ว', icon: '🪡' },
  { id: 'blade_no_cut', label: 'ใบมีดไม่ผ่า', icon: '🪡' },
  { id: 'needle_line', label: 'เส้นเข็ม', icon: '🧵' },
  { id: 'fabric_hole', label: 'ผ้าแตก / มีรู', icon: '🕳️' },
  { id: 'yarn_break', label: 'ด้ายขาดบ่อย', icon: '✂️' },
  { id: 'dust_knot', label: 'ปมฝุ่น', icon: '💨' },
  { id: 'oil_drop', label: 'น้ำมันหยดเลอะผ้า', icon: '💧' },
]

export const DEFAULT_COMPLEX_ISSUES = [
  { id: 'machine_noise', label: 'เครื่องมีเสียงดังผิดปกติ', icon: '🔊' },
  { id: 'cylinder_stuck', label: 'รอบกระบอกสะดุด / ติดขัด', icon: '⚙️' },
  { id: 'pattern_defect', label: 'ผ้าลาย / ลายทอเพี้ยน', icon: '🎨' },
  { id: 'motor_overheat', label: 'มอเตอร์ร้อนจัด / กลิ่นไหม้', icon: '🔥' },
  { id: 'gear_issue', label: 'ระบบส่งกำลัง / เกียร์ขัดข้อง', icon: '🛠️' },
  { id: 'inverter_error', label: 'อินเวอร์เตอร์ / บอร์ดเออเร่อ', icon: '⚡' },
  { id: 'oil_pump_failure', label: 'ระบบปั๊มน้ำมันไม่จ่าย', icon: '🛢️' },
  { id: 'feeder_timing', label: 'จังหวะ Feeder ผิดตำแหน่ง', icon: '⏱️' },
]

export const DEFAULT_REPAIR_ISSUE_OPTIONS = {
  easy: DEFAULT_EASY_ISSUES,
  complex: DEFAULT_COMPLEX_ISSUES,
}

export const COMMON_ISSUES = [
  ...DEFAULT_EASY_ISSUES.map((i) => i.label),
  ...DEFAULT_COMPLEX_ISSUES.map((i) => i.label),
]

/**
 * Normalizes an individual issue item into a uniform { id, label, icon } object.
 * @param {string|Object} item
 * @param {number} [idx]
 * @returns {{ id: string, label: string, icon: string }}
 */
export function normalizeIssueItem(item, idx = 0) {
  if (!item) return { id: `issue_${idx}_${Date.now()}`, label: '', icon: '🔧' }
  const toAsciiSlug = (text) =>
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
  if (typeof item === 'string') {
    const trimmed = item.trim()
    const safeId = toAsciiSlug(trimmed) || `issue_${idx}`
    return { id: safeId, label: trimmed, icon: '🔧' }
  }
  const label = typeof item.label === 'string' ? item.label.trim() : String(item.name || '').trim()
  const id = item.id || toAsciiSlug(label) || `issue_${idx}`
  const icon = item.icon || '🔧'
  return { id, label, icon }
}

/**
 * Validates and normalizes the full issue options object.
 * @param {Object} raw
 * @returns {{ easy: Array<{ id: string, label: string, icon: string }>, complex: Array<{ id: string, label: string, icon: string }> }}
 */
export function normalizeIssueOptions(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      easy: [...DEFAULT_EASY_ISSUES],
      complex: [...DEFAULT_COMPLEX_ISSUES],
    }
  }

  const easyList = Array.isArray(raw.easy)
    ? raw.easy.map(normalizeIssueItem).filter((i) => Boolean(i.label))
    : [...DEFAULT_EASY_ISSUES]

  const complexList = Array.isArray(raw.complex)
    ? raw.complex.map(normalizeIssueItem).filter((i) => Boolean(i.label))
    : [...DEFAULT_COMPLEX_ISSUES]

  return {
    // An explicit empty array means the admin removed every option; only a
    // missing/non-array value falls back to the bundled defaults.
    easy: easyList,
    complex: complexList,
  }
}

/**
 * Loads configurable repair issue options from system storage (with cache and defaults).
 * @returns {Promise<{ easy: Array, complex: Array }>}
 */
export async function loadRepairIssueOptions() {
  try {
    const raw = await getSystemConfig(REPAIR_ISSUE_CONFIG_KEY, {
      legacyWorkOrderId: 'SYS_REPAIR_ISSUE_OPTIONS',
      localCacheKey: REPAIR_ISSUE_CACHE_KEY,
      defaultValue: DEFAULT_REPAIR_ISSUE_OPTIONS,
    })
    return normalizeIssueOptions(raw)
  } catch (err) {
    console.warn('[RepairIssueOptions] Failed to load config, using defaults:', err)
    return {
      easy: [...DEFAULT_EASY_ISSUES],
      complex: [...DEFAULT_COMPLEX_ISSUES],
    }
  }
}

/**
 * Saves configurable repair issue options to system storage (dual write appconfigs + cache + legacy).
 * @param {{ easy: Array, complex: Array }} options
 * @returns {Promise<*>}
 */
export async function saveRepairIssueOptions(options) {
  const normalized = normalizeIssueOptions(options)
  return await saveSystemConfig(REPAIR_ISSUE_CONFIG_KEY, normalized, {
    legacyWorkOrderId: 'SYS_REPAIR_ISSUE_OPTIONS',
    localCacheKey: REPAIR_ISSUE_CACHE_KEY,
  })
}

/**
 * Extracts a flattened list of all issue labels for text checking / legacy compatibility.
 * @param {Object} [options]
 * @returns {string[]}
 */
export function getFlattenedIssueLabels(options) {
  const norm = normalizeIssueOptions(options)
  return [...norm.easy.map((i) => i.label), ...norm.complex.map((i) => i.label)]
}
