import { describe, it, expect, beforeEach } from 'vitest'
import {
  loadQRSettings,
  saveQRSettings,
  QR_FIELDS,
  QR_DEFAULTS,
  formatQRFieldValue,
  buildQRDisplayRows,
  escapeHtml,
} from './qrSettings'

beforeEach(() => {
  localStorage.clear()
})

// ─── QR_FIELDS ────────────────────────────────────────────────
describe('QR_FIELDS', () => {
  it('is a non-empty array', () => {
    expect(Array.isArray(QR_FIELDS)).toBe(true)
    expect(QR_FIELDS.length).toBeGreaterThan(0)
  })

  it('each field has key and label', () => {
    QR_FIELDS.forEach(f => {
      expect(typeof f.key).toBe('string')
      expect(f.key.length).toBeGreaterThan(0)
      expect(typeof f.label).toBe('string')
    })
  })

  it('has unique keys', () => {
    const keys = QR_FIELDS.map(f => f.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

// ─── QR_DEFAULTS ─────────────────────────────────────────────
describe('QR_DEFAULTS', () => {
  it('has the 6 requested priority displayFields in order', () => {
    expect(QR_DEFAULTS.displayFields).toEqual([
      'NewMC',
      'Serial_NOW',
      'Type',
      'Diameter',
      'Gauge',
      'Location',
    ])
  })

  it('has qrSize as a positive number', () => {
    expect(typeof QR_DEFAULTS.qrSize).toBe('number')
    expect(QR_DEFAULTS.qrSize).toBeGreaterThan(0)
  })

  it('has useUrl as boolean', () => {
    expect(typeof QR_DEFAULTS.useUrl).toBe('boolean')
  })
})

// ─── loadQRSettings ───────────────────────────────────────────
describe('loadQRSettings', () => {
  it('returns defaults when localStorage is empty', () => {
    const settings = loadQRSettings()
    expect(settings).toEqual(QR_DEFAULTS)
  })

  it('returns a fresh object (not the same reference as QR_DEFAULTS)', () => {
    const settings = loadQRSettings()
    expect(settings).not.toBe(QR_DEFAULTS)
  })

  it('merges saved settings on top of defaults', () => {
    localStorage.setItem('cyl_qr_settings', JSON.stringify({ qrSize: 200 }))
    const settings = loadQRSettings()
    expect(settings.qrSize).toBe(200)
    expect(settings.useUrl).toBe(QR_DEFAULTS.useUrl)
  })

  it('overrides displayFields when saved', () => {
    localStorage.setItem('cyl_qr_settings', JSON.stringify({ displayFields: ['Location'] }))
    const settings = loadQRSettings()
    expect(settings.displayFields).toEqual(['Location'])
  })

  it('auto-upgrades exact legacy default displayFields while keeping saved qrSize', () => {
    localStorage.setItem('cyl_qr_settings', JSON.stringify({
      displayFields: ['Location', 'Standard', 'Type', 'NewMC'],
      qrSize: 180,
    }))
    const settings = loadQRSettings()
    expect(settings.displayFields).toEqual(QR_DEFAULTS.displayFields)
    expect(settings.qrSize).toBe(180)
  })

  it('falls back to defaults on invalid JSON', () => {
    localStorage.setItem('cyl_qr_settings', 'NOT_VALID_JSON{{{')
    const settings = loadQRSettings()
    expect(settings).toEqual(QR_DEFAULTS)
  })

  it('falls back to defaults on null stored value', () => {
    localStorage.setItem('cyl_qr_settings', 'null')
    const settings = loadQRSettings()
    expect(settings).toEqual(QR_DEFAULTS)
  })
})

// ─── saveQRSettings ───────────────────────────────────────────
describe('saveQRSettings', () => {
  it('saves config to localStorage', () => {
    const cfg = { ...QR_DEFAULTS, qrSize: 999 }
    saveQRSettings(cfg)
    const raw = localStorage.getItem('cyl_qr_settings')
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw)
    expect(parsed.qrSize).toBe(999)
    expect(parsed.schemaVersion).toBe(2)
  })

  it('round-trip: save then load returns same data', () => {
    const cfg = { ...QR_DEFAULTS, qrSize: 250, useUrl: false }
    saveQRSettings(cfg)
    const loaded = loadQRSettings()
    expect(loaded).toEqual(cfg)
  })
})

// ─── formatQRFieldValue & buildQRDisplayRows ─────────────────
describe('formatQRFieldValue and buildQRDisplayRows', () => {
  it('formats Type, Diameter, Gauge, and empty NewMC cleanly without double units', () => {
    expect(formatQRFieldValue('Type', 'D')).toBe('Double')
    expect(formatQRFieldValue('Type', 'S')).toBe('Single')
    expect(formatQRFieldValue('Type', 'Jac.')).toBe('Jacquard')
    expect(formatQRFieldValue('Type', 'Double')).toBe('Double')

    expect(formatQRFieldValue('Diameter', '30')).toBe('30"')
    expect(formatQRFieldValue('Diameter', '30"')).toBe('30"')

    expect(formatQRFieldValue('Gauge', '28')).toBe('28G')
    expect(formatQRFieldValue('Gauge', '28G')).toBe('28G')

    expect(formatQRFieldValue('NewMC', '')).toBe('ไม่มีเครื่อง')
    expect(formatQRFieldValue('NewMC', '  ')).toBe('ไม่มีเครื่อง')
    expect(formatQRFieldValue('NewMC', 'DA-301M')).toBe('DA-301M')
  })

  it('builds the 6 labeled rows in exact display order and omits empty optional fields', () => {
    const rows = buildQRDisplayRows({
      NewMC: 'DA-301M',
      Serial_NOW: '63469',
      Type: 'D',
      Diameter: '30',
      Gauge: '28',
      Location: 'GK3',
    })
    expect(rows).toEqual([
      { key: 'NewMC', label: 'เครื่องปัจจุบัน', value: 'DA-301M' },
      { key: 'Serial_NOW', label: 'ซีเรียลปัจจุบัน', value: '63469' },
      { key: 'Type', label: 'ประเภท', value: 'Double' },
      { key: 'Diameter', label: 'เส้นผ่าศูนย์', value: '30"' },
      { key: 'Gauge', label: 'เกจ', value: '28G' },
      { key: 'Location', label: 'ตำแหน่ง', value: 'GK3' },
    ])
  })

  it('respects explicit empty displayFields array and escapes HTML safely', () => {
    expect(buildQRDisplayRows({ NewMC: 'DA-301M' }, [])).toEqual([])
    expect(escapeHtml('30" <test> & \'ok\'')).toBe('30&quot; &lt;test&gt; &amp; &#39;ok&#39;')
  })
})
