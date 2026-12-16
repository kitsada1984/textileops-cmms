/**
 * src/utils/trackNeedleConfig.js
 * Auto Track Needle Code lookup by machine condition (Gauge, Type, Manufacturer)
 * and Monthly/Yearly Spare Needle Requisition Summary per machine.
 */

import { AppConfigAPI } from '../api/entities'

export const TRACK_NEEDLE_CONFIG_KEY = 'track_needle_config'
export const TRACK_NEEDLE_STORAGE_KEY = 'textileops_track_needle_config_v1'

export const TRACK_FIELD_DEFINITIONS = [
  { key: 'dial_single', label: 'Dial Single', shortLabel: 'Dial Single', group: 'dial' },
  { key: 'dial_t1', label: 'Dial T1 (ขาหน้า)', shortLabel: 'Dial T1', group: 'dial' },
  { key: 'dial_t2', label: 'Dial T2 (ขาหลัง)', shortLabel: 'Dial T2', group: 'dial' },
  { key: 'dial_singker', label: 'Dial Singker (ซิงเกอร์)', shortLabel: 'Dial Singker', group: 'dial' },
  { key: 'cyl_t1', label: 'Cyl T1 (ขา 1)', shortLabel: 'Cyl T1', group: 'cylinder' },
  { key: 'cyl_t2', label: 'Cyl T2 (ขา 2)', shortLabel: 'Cyl T2', group: 'cylinder' },
  { key: 'cyl_t3', label: 'Cyl T3 (ขา 3)', shortLabel: 'Cyl T3', group: 'cylinder' },
  { key: 'cyl_t4', label: 'Cyl T4 (ขา 4)', shortLabel: 'Cyl T4', group: 'cylinder' },
]

/**
 * Pre-seeded Track Needle Rules extracted from the 100-machine master specification
 * (New_DATA_Machine_2569.xlsx - GMK. 100 M/C) keyed by (Gauge | Type | Manufacturer).
 */
export const DEFAULT_TRACK_NEEDLE_RULES = [
  {
    id: 'rule-28g-s-mayer',
    gauge: '28G',
    type: 'S',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SNK 56.20 G1',
      cyl_t1: 'WO146.41G0028',
      cyl_t2: 'WO146.41G0027',
      cyl_t3: 'WO146.41G0026',
      cyl_t4: 'WO146.41G0025',
    },
  },
  {
    id: 'rule-28g-s-pailung',
    gauge: '28G',
    type: 'S',
    manufacturer: 'Pailung',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SNK 49.30-20 G7',
      cyl_t1: 'VO-LS141.41G004',
      cyl_t2: 'VO-LS141.41G003',
      cyl_t3: 'VO-LS141.41G002',
      cyl_t4: 'VO-LS141.41G001',
    },
  },
  {
    id: 'rule-28g-s-wellknit',
    gauge: '28G',
    type: 'S',
    manufacturer: 'Wellknit',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SINKER 46.30-20 G6',
      cyl_t1: 'VO-LS 141.41 G 004',
      cyl_t2: 'VO-LS 141.41 G 003',
      cyl_t3: 'VO-LS 141.41 G 002',
      cyl_t4: 'VO-LS 141.41 G 001',
    },
  },
  {
    id: 'rule-28g-s-tienyang',
    gauge: '28G',
    type: 'S',
    manufacturer: 'TIEN YANG',
    tracks: {
      dial_single: 'T038-TR-05-1.8/U-GC',
      dial_t1: 'T038-TR-05-1.8/U-GC',
      dial_t2: 'T038-TR-09-2.2/U-GC',
      dial_singker: '',
      cyl_t1: 'WO 85.41G 008',
      cyl_t2: 'WO 85.41G 008',
      cyl_t3: 'WO 85.41G 008',
      cyl_t4: 'WO 85.41G 008',
    },
  },
  {
    id: 'rule-32g-s-mayer',
    gauge: '32G',
    type: 'S',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SNK 56.20 G1',
      cyl_t1: 'WO146.36G0024',
      cyl_t2: 'WO146.36G0023',
      cyl_t3: 'WO146.36G0022',
      cyl_t4: 'WO146.36G0021',
    },
  },
  {
    id: 'rule-32g-s-pailung',
    gauge: '32G',
    type: 'S',
    manufacturer: 'Pailung',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SNK 49.30-20 G7',
      cyl_t1: 'VO141.36G004',
      cyl_t2: 'VO141.36G003',
      cyl_t3: 'VO141.36G002',
      cyl_t4: 'VO141.36G001',
    },
  },
  {
    id: 'rule-38g-s-mayer',
    gauge: '38G',
    type: 'S',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SNK OL 57.20-13 G4',
      cyl_t1: 'WO146.30G008',
      cyl_t2: 'WO146.30G007',
      cyl_t3: 'WO146.30G006',
      cyl_t4: 'WO146.30G005',
    },
  },
  {
    id: 'rule-38g-s-wellknit',
    gauge: '38G',
    type: 'S',
    manufacturer: 'Wellknit',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: '01 9005 000 G00',
      cyl_t1: 'VO-LS-LC 141.30 G 002',
      cyl_t2: 'VO-LS-LC 141.30 G 001',
      cyl_t3: 'VO-LS-LC 141.30 G 002',
      cyl_t4: 'VO-LS-LC 141.30 G 001',
    },
  },
  {
    id: 'rule-50g-s-mayer',
    gauge: '50G',
    type: 'S',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: 'SNK OL 57.20-13 G4',
      cyl_t1: 'WO-LC90.26G003',
      cyl_t2: 'WO-LC90.26G003',
      cyl_t3: 'WO-LC90.26G003',
      cyl_t4: 'WO-LC90.26G003',
    },
  },
  {
    id: 'rule-22g-d-biaoda',
    gauge: '22G',
    type: 'D',
    manufacturer: 'BIAODA',
    tracks: {
      dial_single: 'Vota-SL 74.41 G04',
      dial_t1: 'Vota-SL 74.41 G04',
      dial_t2: 'Vota-SL 74.41 G04',
      dial_singker: '',
      cyl_t1: 'Vo-SL 122.41 G01',
      cyl_t2: 'Vota-SL 122.41 G01',
      cyl_t3: 'Vo-SL 122.41 G01',
      cyl_t4: 'Vota-SL 122.41 G01',
    },
  },
  {
    id: 'rule-24g-d-mayer',
    gauge: '24G',
    type: 'D',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: 'Vota-LS 65.48G006',
      dial_t1: 'Vota-LS 65.48G006',
      dial_t2: 'Vo-LS 65.48 G0013',
      dial_singker: '',
      cyl_t1: 'Vo-LS 105.48G0015',
      cyl_t2: 'Vo-LS 105.48G0014',
      cyl_t3: 'Vo-LS 105.48G0013',
      cyl_t4: 'Vota-LS 105.48 G005',
    },
  },
  {
    id: 'rule-24g-d-wellknit',
    gauge: '24G',
    type: 'D',
    manufacturer: 'Wellknit',
    tracks: {
      dial_single: 'Vota-LS 65.48G006',
      dial_t1: 'Vota-LS 65.48G006',
      dial_t2: 'Vo-LS 65.48 G0013',
      dial_singker: '',
      cyl_t1: 'Vo-LS 105.48G0015',
      cyl_t2: 'Vo-LS 105.48G0014',
      cyl_t3: 'Vo-LS 105.48G0013',
      cyl_t4: 'Vota-LS 105.48 G005',
    },
  },
  {
    id: 'rule-28g-d-mayer',
    gauge: '28G',
    type: 'D',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: 'VOTA-LS65.41G004',
      dial_t1: 'VOTA-LS65.41G004',
      dial_t2: 'VO-LS65.41G007',
      dial_singker: '',
      cyl_t1: 'VOTA-LS105.41G005',
      cyl_t2: 'VO-LS105.41G0027',
      cyl_t3: 'VO-LS105.41G0028',
      cyl_t4: 'VO-LS105.41G0029',
    },
  },
  {
    id: 'rule-28g-d-pailung',
    gauge: '28G',
    type: 'D',
    manufacturer: 'Pailung',
    tracks: {
      dial_single: 'VOTA-LS65.41G004',
      dial_t1: 'VOTA-LS65.41G004',
      dial_t2: 'VO-LS65.41G007',
      dial_singker: '',
      cyl_t1: 'VO-LS 105.41 G006',
      cyl_t2: 'VO-LS 105.41 G006',
      cyl_t3: 'VO-LS105.41G005',
      cyl_t4: 'VOTA-LS105.41G002',
    },
  },
  {
    id: 'rule-28g-d-wellknit',
    gauge: '28G',
    type: 'D',
    manufacturer: 'Wellknit',
    tracks: {
      dial_single: 'VOTA-LS65.41G004',
      dial_t1: 'VOTA-LS65.41G004',
      dial_t2: 'VO-LS65.41G007',
      dial_singker: '',
      cyl_t1: 'VOTA-LS105.41G005',
      cyl_t2: 'VO-LS105.41G0027',
      cyl_t3: 'VO-LS105.41G0028',
      cyl_t4: 'VO-LS105.41G0029',
    },
  },
  {
    id: 'rule-32g-d-mayer',
    gauge: '32G',
    type: 'D',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: 'VO-LC66.32G002',
      dial_t1: 'VO-LC66.32G002',
      dial_t2: 'VO-LC66.32G003',
      dial_singker: '',
      cyl_t1: 'VO-LS-LC105.32G007',
      cyl_t2: 'VO-LS-LC105.32G006',
      cyl_t3: 'VO-LS-LC105.32G005',
      cyl_t4: 'VO-LS-LC105.32G004',
    },
  },
  {
    id: 'rule-32g-d-wellknit',
    gauge: '32G',
    type: 'D',
    manufacturer: 'Wellknit',
    tracks: {
      dial_single: 'VO-LC66.32G002',
      dial_t1: 'VO-LC66.32G002',
      dial_t2: 'VO-LC66.32G003',
      dial_singker: '',
      cyl_t1: 'VO-LS-LC105.32G007',
      cyl_t2: 'VO-LS-LC105.32G006',
      cyl_t3: 'VO-LS-LC105.32G005',
      cyl_t4: 'VO-LS-LC105.32G004',
    },
  },
  {
    id: 'rule-32g-d-terrot',
    gauge: '32G',
    type: 'D',
    manufacturer: 'Terrot',
    tracks: {
      dial_single: 'VO-LS 78.36 G0012',
      dial_t1: 'VO-LS 78.36 G0012',
      dial_t2: 'VO-LS 78.36 G0013',
      dial_singker: '',
      cyl_t1: 'WO160.36 G0014',
      cyl_t2: 'WO160.36 G0013',
      cyl_t3: 'WO160.36 G0014',
      cyl_t4: 'WO160.36 G0013',
    },
  },
  {
    id: 'rule-44g-d-mayer',
    gauge: '44G',
    type: 'D',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: 'VOTA-LC66.26G001',
      dial_t1: 'VOTA-LC66.26G001',
      dial_t2: 'VO-LC66.26G001',
      dial_singker: '',
      cyl_t1: 'VO-LC88.26G001',
      cyl_t2: 'VOTA-LC88.26G001',
      cyl_t3: 'VO-LC88.26G001',
      cyl_t4: 'VOTA-LC88.26G001',
    },
  },
  {
    id: 'rule-44g-d-wellknit',
    gauge: '44G',
    type: 'D',
    manufacturer: 'Wellknit',
    tracks: {
      dial_single: 'VOTA-LC66.26G001',
      dial_t1: 'VOTA-LC66.26G001',
      dial_t2: 'VO-LC66.26G001',
      dial_singker: '',
      cyl_t1: 'VO-LC88.26G001',
      cyl_t2: 'VOTA-LC88.26G001',
      cyl_t3: 'VO-LC88.26G001',
      cyl_t4: 'VOTA-LC88.26G001',
    },
  },
  {
    id: 'rule-18g-djac-mayer',
    gauge: '18G',
    type: 'D.Jac.',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: 'VOTA-LS65.52G001',
      dial_t1: 'VOTA-LS65.52G001',
      dial_t2: 'VO-LS65.52G001',
      dial_singker: '',
      cyl_t1: 'VO-LS105.55G0019',
      cyl_t2: 'VO-LS105.55G0018',
      cyl_t3: 'VO-LS105.55G0017',
      cyl_t4: 'VOTA-LS105.55G005',
    },
  },
  {
    id: 'rule-16g-djac-santoni',
    gauge: '16G',
    type: 'D.Jac.',
    manufacturer: 'SANTONI',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: '',
      cyl_t1: 'AT-2/47.50 G7 - AT-2/47.50 G14',
      cyl_t2: 'VO-SPEC 85.50-45 G05',
      cyl_t3: 'AT-2/47.50 G7 - AT-2/47.50 G14',
      cyl_t4: 'VO-SPEC 85.50-45 G05',
    },
  },
  {
    id: 'rule-24g-djac-dayfuh',
    gauge: '24G',
    type: 'D.Jac.',
    manufacturer: 'Day Fuh',
    tracks: {
      dial_single: 'VOTA-LS74.41G004',
      dial_t1: 'VOTA-LS74.41G004',
      dial_t2: 'VO-LS74.41G004',
      dial_singker: '',
      cyl_t1: 'VO-LS122.41G001',
      cyl_t2: 'VOTA-LS122.41G001',
      cyl_t3: 'VO-LS122.41G001',
      cyl_t4: 'VOTA-LS122.41G001',
    },
  },
  {
    id: 'rule-24g-sjac-dayfuh',
    gauge: '24G',
    type: 'S.Jac.',
    manufacturer: 'Day Fuh',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: '209287-001G00',
      cyl_t1: 'VO94.52G004',
      cyl_t2: 'VO94.52G003',
      cyl_t3: 'VO94.52G004',
      cyl_t4: 'VO94.52G003',
    },
  },
  {
    id: 'rule-28g-djac-dayfuh',
    gauge: '28G',
    type: 'D.Jac.',
    manufacturer: 'Day Fuh',
    tracks: {
      dial_single: 'VOTA-LS74.41G004',
      dial_t1: 'VOTA-LS74.41G004',
      dial_t2: 'VO-LS74.41G004',
      dial_singker: '',
      cyl_t1: 'VO-LS122.41G001',
      cyl_t2: 'VOTA-LS122.41G001',
      cyl_t3: 'VO-LS122.41G001',
      cyl_t4: 'VOTA-LS122.41G001',
    },
  },
  {
    id: 'rule-28g-djac-mayer',
    gauge: '28G',
    type: 'D.Jac.',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: 'FEEDERSTIFE 23.45 G13',
      dial_t1: 'FEEDERSTIFE 23.45 G13',
      dial_t2: 'FEEDERSTIFE 23.41 G13',
      dial_singker: 'JACK 350547.0',
      cyl_t1: 'ATF-2/85.41 G4',
      cyl_t2: 'WO 90.36 G 0022',
      cyl_t3: 'WO 90.36 G 0021',
      cyl_t4: 'WO 94.41 G 0012',
    },
  },
  {
    id: 'rule-28g-sjac-mayer',
    gauge: '28G',
    type: 'S.Jac.',
    manufacturer: 'Mayer',
    tracks: {
      dial_single: '206000072/00',
      dial_t1: '206000072/00',
      dial_t2: 'SNK 55.44-17 G8',
      dial_singker: '',
      cyl_t1: 'WO 121.41 G 0013 (หัวใหญ่)',
      cyl_t2: 'WO 121.41 G 007 (หัวเล็ก)',
      cyl_t3: 'WO 121.41 G 0013 (หัวใหญ่)',
      cyl_t4: 'WO 121.41 G 007 (หัวเล็ก)',
    },
  },
  {
    id: 'rule-28g-sjac-terrot',
    gauge: '28G',
    type: 'S.Jac.',
    manufacturer: 'Terrot',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: '',
      cyl_t1: 'U01-351982-E28',
      cyl_t2: 'U00-351076-0,41',
      cyl_t3: 'S01-354036-S-0,20',
      cyl_t4: 'VO 75.41 G0011',
    },
  },
  {
    id: 'rule-30g-sjac-dayfuh',
    gauge: '30G',
    type: 'S.Jac.',
    manufacturer: 'Day Fuh',
    tracks: {
      dial_single: '',
      dial_t1: '',
      dial_t2: '',
      dial_singker: '209287-001G00',
      cyl_t1: 'VO-LS104.41 G0020',
      cyl_t2: 'VO-LS104.41 G0019',
      cyl_t3: 'VO-LS104.41 G0020',
      cyl_t4: 'VO-LS104.41 G0019',
    },
  },
]

export function normalizeMcCode(mc = '') {
  return String(mc || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-_]/g, '')
}

export function normalizeGaugeKey(gauge = '') {
  const raw = String(gauge || '').trim().toUpperCase().replace(/\s+/g, '')
  if (!raw || raw === '—' || raw === '-') return ''
  const numMatch = raw.match(/^(\d+(?:\.\d+)?)/)
  if (numMatch) return `${numMatch[1]}G`
  return raw
}

export function normalizeTypeKey(typeStr = '') {
  const raw = String(typeStr || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase().replace(/\s+/g, '')

  if (lower === 's.jac.' || lower === 's.jac' || lower === 'sjac' || lower.includes('singlejac')) {
    return 'S.Jac.'
  }
  if (
    lower === 'd.jac.' ||
    lower === 'd.jac' ||
    lower === 'djac' ||
    lower.includes('doublejac') ||
    lower === 'jac.' ||
    lower === 'jac' ||
    lower === 'jacquard'
  ) {
    return 'D.Jac.'
  }
  if (lower === 's' || lower.startsWith('single')) return 'S'
  if (lower === 'd' || lower.startsWith('double')) return 'D'
  return raw
}

export function normalizeManufacturerKey(mfr = '') {
  const raw = String(mfr || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase()

  if (lower.includes('mayer')) return 'Mayer'
  if (lower.includes('wellknit') || lower.includes('well knit')) return 'Wellknit'
  if (lower.includes('pailung')) return 'Pailung'
  if (lower.includes('terrot')) return 'Terrot'
  if (lower.includes('day fuh') || lower.includes('dayfuh') || lower.includes('dakong')) return 'Day Fuh'
  if (lower.includes('biaoda')) return 'BIAODA'
  if (lower.includes('santoni')) return 'SANTONI'
  if (lower.includes('tien yang') || lower.includes('tienyang')) return 'TIEN YANG'
  if (lower.includes('mecmor')) return 'Mecmor'
  return raw
}

/**
 * Infers fallback (gauge, type, manufacturer) from Gemma Knit standard machine code
 * (e.g. DP-348M -> 44G, D, Mayer; DG-341M -> 18G, D.Jac., Mayer; SA301-M -> 28G, S, Mayer).
 */
export function inferSpecsFromMachineCode(mcCode = '') {
  const clean = normalizeMcCode(mcCode)
  if (!clean) return { gauge: '', type: '', manufacturer: '' }

  const prefix = clean.slice(0, 2)
  const prefixMap = {
    SA: { type: 'S', gauge: '28G' },
    SB: { type: 'S', gauge: '32G' },
    SC: { type: 'S', gauge: '38G' },
    SV: { type: 'S', gauge: '50G' },
    CV: { type: 'S', gauge: '28G' },
    TA: { type: 'S', gauge: '28G' },
    LA: { type: 'S.Jac.', gauge: '28G' },
    SD: { type: 'S.Jac.', gauge: '24G' },
    ST: { type: 'S.Jac.', gauge: '30G' },
    DA: { type: 'D', gauge: '28G' },
    DB: { type: 'D', gauge: '32G' },
    DD: { type: 'D', gauge: '24G' },
    DP: { type: 'D', gauge: '44G' },
    DU: { type: 'D', gauge: '22G' },
    DG: { type: 'D.Jac.', gauge: '18G' },
    KA: { type: 'D.Jac.', gauge: '28G' },
    KD: { type: 'D.Jac.', gauge: '24G' },
    IA: { type: 'D.Jac.', gauge: '28G' },
    ID: { type: 'D.Jac.', gauge: '24G' },
    KI: { type: 'D.Jac.', gauge: '16G' },
  }

  let manufacturer = ''
  if (clean.endsWith('TY')) manufacturer = 'TIEN YANG'
  else if (clean.endsWith('M')) manufacturer = 'Mayer'
  else if (clean.endsWith('W')) manufacturer = 'Wellknit'
  else if (clean.endsWith('P')) manufacturer = 'Pailung'
  else if (clean.endsWith('T')) manufacturer = 'Terrot'
  else if (clean.endsWith('D')) manufacturer = 'Day Fuh'
  else if (clean.endsWith('B')) manufacturer = 'BIAODA'
  else if (clean.endsWith('S')) manufacturer = 'SANTONI'

  const mapped = prefixMap[prefix] || { type: '', gauge: '' }
  return {
    gauge: mapped.gauge,
    type: mapped.type,
    manufacturer,
  }
}

/**
 * Resolves the full machine specs (mc, gauge, type, manufacturer, serial, and machine record)
 * for a Spare Needle Request.
 */
export function resolveMachineSpecsForRequest(snr = {}, cylinder = null, machines = []) {
  const rawMc = snr?.machine_mc || cylinder?.NewMC || cylinder?.Standard || cylinder?.Machine || ''
  const targetMcKey = normalizeMcCode(rawMc)
  const targetSerial = String(snr?.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || '').trim().toLowerCase()

  const matchedMachine = (Array.isArray(machines) ? machines : []).find((m) => {
    if (!m) return false
    const mKey = normalizeMcCode(m.Mc || m.Machine_MC || m.name)
    if (targetMcKey && mKey && mKey === targetMcKey) return true
    if (targetSerial) {
      const sOld = String(m.Serial_OLD || '').trim().toLowerCase()
      const sNew = String(m.Serial_NEW || '').trim().toLowerCase()
      if ((sOld && sOld === targetSerial) || (sNew && sNew === targetSerial)) return true
    }
    return false
  }) || null

  const inferred = inferSpecsFromMachineCode(rawMc || matchedMachine?.Mc)

  const gauge =
    normalizeGaugeKey(snr?.gauge) ||
    normalizeGaugeKey(matchedMachine?.Gauge) ||
    normalizeGaugeKey(cylinder?.Gauge) ||
    inferred.gauge ||
    ''

  const type =
    normalizeTypeKey(matchedMachine?.Type) ||
    normalizeTypeKey(cylinder?.Type) ||
    inferred.type ||
    ''

  const manufacturer =
    normalizeManufacturerKey(matchedMachine?.Manufacturer) ||
    normalizeManufacturerKey(cylinder?.Manufacturer) ||
    inferred.manufacturer ||
    ''

  return {
    mc: rawMc || matchedMachine?.Mc || '—',
    gauge: gauge || '—',
    type: type || '—',
    manufacturer: manufacturer || '—',
    serial: snr?.cylinder_serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || matchedMachine?.Serial_OLD || '',
    machine: matchedMachine,
  }
}

/**
 * Finds the best matching rule from rules list for a given (gauge, type, manufacturer).
 */
export function findMatchingTrackNeedleRule(rules = DEFAULT_TRACK_NEEDLE_RULES, { gauge, type, manufacturer } = {}) {
  const gKey = normalizeGaugeKey(gauge)
  const tKey = normalizeTypeKey(type)
  const mKey = normalizeManufacturerKey(manufacturer).toLowerCase()

  const list = Array.isArray(rules) ? rules : DEFAULT_TRACK_NEEDLE_RULES

  // 1. Exact match on (Gauge + Type + Manufacturer)
  const exact = list.find((r) => {
    const rg = normalizeGaugeKey(r.gauge)
    const rt = normalizeTypeKey(r.type)
    const rm = normalizeManufacturerKey(r.manufacturer).toLowerCase()
    return rg === gKey && rt === tKey && rm === mKey
  })
  if (exact) return exact

  // 2. Fallback: match on (Gauge + Manufacturer) if Type has minor variation (e.g. D vs D.Jac.)
  if (gKey && mKey) {
    const byGaugeAndMfr = list.find((r) => {
      const rg = normalizeGaugeKey(r.gauge)
      const rm = normalizeManufacturerKey(r.manufacturer).toLowerCase()
      return rg === gKey && rm === mKey
    })
    if (byGaugeAndMfr) return byGaugeAndMfr
  }

  // 3. Fallback: match on (Gauge + Type)
  if (gKey && tKey) {
    const byGaugeAndType = list.find((r) => {
      const rg = normalizeGaugeKey(r.gauge)
      const rt = normalizeTypeKey(r.type)
      return rg === gKey && rt === tKey
    })
    if (byGaugeAndType) return byGaugeAndType
  }

  return null
}

/**
 * Resolves the needle code for a specific track key using the matched rule and optional machine record.
 */
export function resolveNeedleCodeForTrack(trackKey, rule = null, machine = null) {
  const tracks = rule?.tracks || {}

  // Direct lookup from rule
  if (tracks[trackKey] && String(tracks[trackKey]).trim()) {
    return String(tracks[trackKey]).trim()
  }

  // Smart fallbacks within rule tracks
  if (trackKey === 'dial_single' && tracks.dial_t1) return String(tracks.dial_t1).trim()
  if (trackKey === 'dial_t1' && tracks.dial_single) return String(tracks.dial_single).trim()
  if (trackKey === 'cyl_t1' && tracks.cyl_t3) return String(tracks.cyl_t3).trim()
  if (trackKey === 'cyl_t2' && tracks.cyl_t4) return String(tracks.cyl_t4).trim()

  // Machine record column fallback (if rule had no entry)
  if (machine) {
    if ((trackKey === 'dial_single' || trackKey === 'dial_t1') && machine.Dial_Front) return String(machine.Dial_Front).trim()
    if (trackKey === 'dial_t2' && machine.Dial_Rear) return String(machine.Dial_Rear).trim()
    if (trackKey === 'dial_singker' && machine.Sinker) return String(machine.Sinker).trim()
    if (trackKey === 'cyl_t1' && (machine.Leg1 || machine.Leg3)) return String(machine.Leg1 || machine.Leg3).trim()
    if (trackKey === 'cyl_t2' && (machine.Leg2 || machine.Leg4)) return String(machine.Leg2 || machine.Leg4).trim()
    if (trackKey === 'cyl_t3' && machine.Leg3) return String(machine.Leg3).trim()
    if (trackKey === 'cyl_t4' && machine.Leg4) return String(machine.Leg4).trim()
  }

  return ''
}

/**
 * Converts a request's tracks_requested object into auto-resolved track needle items
 * ready for 1-click confirmation.
 */
export function resolveTrackNeedleItems({
  tracksRequested = {},
  gauge = '',
  type = '',
  manufacturer = '',
  machine = null,
  rules = DEFAULT_TRACK_NEEDLE_RULES,
} = {}) {
  const dial = tracksRequested?.dial || {}
  const cyl = tracksRequested?.cylinder || {}
  const matchedRule = findMatchingTrackNeedleRule(rules, { gauge, type, manufacturer })

  const requestedTracks = [
    { key: 'dial_single', label: 'Dial Single', group: 'dial', qty: parseInt(dial.single, 10) || 0 },
    { key: 'dial_t1', label: 'Dial T1', group: 'dial', qty: parseInt(dial.t1, 10) || 0 },
    { key: 'dial_t2', label: 'Dial T2', group: 'dial', qty: parseInt(dial.t2, 10) || 0 },
    { key: 'dial_singker', label: 'Dial Singker', group: 'dial', qty: parseInt(dial.singker || dial.sinker, 10) || 0 },
    { key: 'cyl_t1', label: 'Cyl T1', group: 'cylinder', qty: parseInt(cyl.t1, 10) || 0 },
    { key: 'cyl_t2', label: 'Cyl T2', group: 'cylinder', qty: parseInt(cyl.t2, 10) || 0 },
    { key: 'cyl_t3', label: 'Cyl T3', group: 'cylinder', qty: parseInt(cyl.t3, 10) || 0 },
    { key: 'cyl_t4', label: 'Cyl T4', group: 'cylinder', qty: parseInt(cyl.t4, 10) || 0 },
  ].filter((t) => t.qty > 0)

  const normGauge = normalizeGaugeKey(gauge) || '—'

  return requestedTracks.map((tr) => {
    const code = resolveNeedleCodeForTrack(tr.key, matchedRule, machine)
    const displayModel = code || `เข็ม ${tr.label} (${normGauge})`
    return {
      trackKey: tr.key,
      trackLabel: tr.label,
      group: tr.group,
      quantity: tr.qty,
      needleCode: code,
      needleModel: code ? `${tr.label}: ${code}` : displayModel,
      gauge: normGauge,
      grade: 'เกรด B',
      setId: 'TRACK_AUTO',
      sourceType: 'TRACK_AUTO',
      isTrackAuto: true,
      matchedRuleId: matchedRule?.id || null,
    }
  })
}

/**
 * Builds the canonical normalized key `GAUGE|TYPE|manufacturer` for a Track Needle rule.
 */
export function buildTrackRuleKey(rule = {}) {
  const g = normalizeGaugeKey(rule?.gauge)
  const t = normalizeTypeKey(rule?.type)
  const m = normalizeManufacturerKey(rule?.manufacturer).toLowerCase()
  return `${g}|${t}|${m}`
}

/**
 * Merges custom rules saved by user with DEFAULT_TRACK_NEEDLE_RULES.
 * When `options.replaceAll` is true, only the explicitly provided `customRules` are kept
 * (allowing the user to delete default rules), and earlier items in `customRules` take precedence
 * over later duplicate keys.
 */
export function mergeTrackNeedleRules(customRules = [], { replaceAll = false } = {}) {
  const map = new Map()
  if (!replaceAll) {
    DEFAULT_TRACK_NEEDLE_RULES.forEach((r) => {
      const key = buildTrackRuleKey(r)
      map.set(key, { ...r, tracks: { ...r.tracks } })
    })
  }

  if (Array.isArray(customRules)) {
    const seenCustomKeys = new Set()
    customRules.forEach((r) => {
      if (!r || !r.gauge) return
      const key = buildTrackRuleKey(r)
      // If customRules has duplicate keys, the first (topmost) card in the UI wins
      if (seenCustomKeys.has(key)) return
      seenCustomKeys.add(key)

      const existing = map.get(key)
      map.set(key, {
        id: r.id || existing?.id || `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        gauge: normalizeGaugeKey(r.gauge) || r.gauge,
        type: normalizeTypeKey(r.type) || r.type,
        manufacturer: normalizeManufacturerKey(r.manufacturer) || r.manufacturer,
        tracks: {
          ...(existing?.tracks || {}),
          ...(r.tracks || {}),
        },
      })
    })
  }

  return Array.from(map.values())
}

/**
 * Loads Track Needle Config rules from D1 AppConfigAPI with localStorage fallback.
 */
export async function loadTrackNeedleConfigDB(options = {}) {
  const { withMeta = false } = options || {}
  const done = (rules, meta) => (withMeta ? { rules, ...meta } : rules)
  let cached = null
  try {
    const raw = localStorage.getItem(TRACK_NEEDLE_STORAGE_KEY)
    if (raw) cached = JSON.parse(raw)
  } catch {}

  try {
    const rows = await AppConfigAPI.list()
    const found = (Array.isArray(rows) ? rows : []).find(
      (r) => (r.config_key || r.key) === TRACK_NEEDLE_CONFIG_KEY
    )
    if (found) {
      const rawVal = found.config_value ?? found.value
      const parsed = typeof rawVal === 'string' ? JSON.parse(rawVal) : rawVal
      const customList = Array.isArray(parsed?.rules) ? parsed.rules : Array.isArray(parsed) ? parsed : []
      const replaceAll = Boolean(parsed?.replaceAll)
      const merged = mergeTrackNeedleRules(customList, { replaceAll })
      try {
        localStorage.setItem(TRACK_NEEDLE_STORAGE_KEY, JSON.stringify({ rules: merged, replaceAll }))
      } catch {}
      return done(merged, {
        updatedAt: found.updated_at ?? null,
        source: 'cloud',
        failed: false,
      })
    }
    // Cloud read succeeded with no config row: the stale local cache must not
    // resurrect rules the cloud no longer has.
    try { localStorage.removeItem(TRACK_NEEDLE_STORAGE_KEY) } catch {}
    return done(mergeTrackNeedleRules([], { replaceAll: false }), {
      updatedAt: null,
      source: 'cloud-empty',
      failed: false,
    })
  } catch {}

  const cachedReplaceAll = Boolean(cached && !Array.isArray(cached) && cached.replaceAll)
  const cachedRules = Array.isArray(cached) ? cached : Array.isArray(cached?.rules) ? cached.rules : []
  return done(mergeTrackNeedleRules(cachedRules, { replaceAll: cachedReplaceAll }), {
    updatedAt: null,
    source: cached ? 'cache' : 'default',
    failed: true,
  })
}

/**
 * Saves Track Needle Config rules to D1 AppConfigAPI and localStorage.
 */
export async function saveTrackNeedleConfigDB(rules = [], options = {}) {
  const { replaceAll = false, expectedUpdatedAt } = options || {}
  const hasExpectedVersion = Boolean(options && Object.prototype.hasOwnProperty.call(options, 'expectedUpdatedAt'))
  const merged = mergeTrackNeedleRules(rules, { replaceAll })
  const conflictError = () => Object.assign(
    new Error('ตารางรหัสเข็มถูกแก้ไขโดยผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง'),
    { code: 'TRACK_NEEDLE_CONFIG_CONFLICT' }
  )

  const payloadValue = JSON.stringify({
    rules: merged,
    replaceAll,
    updated_at: new Date().toISOString(),
  })

  const rows = await AppConfigAPI.list()
  const existing = (Array.isArray(rows) ? rows : []).find(
    (r) => (r.config_key || r.key) === TRACK_NEEDLE_CONFIG_KEY
  )

  if (existing && (existing.id || existing._id)) {
    if (hasExpectedVersion) {
      const expected = String(expectedUpdatedAt ?? '').trim()
      const liveVersion = String(existing.updated_at ?? '').trim()
      if (expected !== liveVersion) throw conflictError()
      if (expected && typeof AppConfigAPI.updateCas === 'function') {
        await AppConfigAPI.updateCas(existing.id || existing._id, { value: payloadValue }, {
          expectedUpdatedAt: expected,
          conflictCode: 'TRACK_NEEDLE_CONFIG_CONFLICT',
          conflictMessage: conflictError().message,
        })
      } else {
        await AppConfigAPI.update(existing.id || existing._id, {
          ...existing,
          key: TRACK_NEEDLE_CONFIG_KEY,
          value: payloadValue,
        })
      }
    } else if (existing.updated_at && typeof AppConfigAPI.updateCas === 'function') {
      await AppConfigAPI.updateCas(existing.id || existing._id, { value: payloadValue }, {
        expectedUpdatedAt: existing.updated_at,
        conflictCode: 'TRACK_NEEDLE_CONFIG_CONFLICT',
        conflictMessage: conflictError().message,
      })
    } else {
      await AppConfigAPI.update(existing.id || existing._id, {
        ...existing,
        key: TRACK_NEEDLE_CONFIG_KEY,
        value: payloadValue,
      })
    }
  } else {
    if (hasExpectedVersion && String(expectedUpdatedAt ?? '').trim()) throw conflictError()
    try {
      await AppConfigAPI.create({
        id: `CFG_${TRACK_NEEDLE_CONFIG_KEY.toUpperCase()}`,
        key: TRACK_NEEDLE_CONFIG_KEY,
        value: payloadValue,
      })
    } catch (err) {
      if (/unique|duplicate|constraint/i.test(String(err?.message || err))) {
        throw conflictError()
      }
      throw err
    }
  }

  try {
    localStorage.setItem(TRACK_NEEDLE_STORAGE_KEY, JSON.stringify({ rules: merged, replaceAll }))
  } catch {}

  return merged
}

/**
 * Computes Monthly (Jan-Dec) and Yearly Spare Needle Requisition totals per machine
 * from prepared/completed spare_needle_requests.
 */
export function summarizeSpareNeedlesByMonthAndYear(spareRequests = [], selectedYear = '') {
  const validRequests = (Array.isArray(spareRequests) ? spareRequests : []).filter(
    (r) => r && (r.status === 'PREPARED' || r.status === 'COMPLETED')
  )

  const yearsSet = new Set([String(new Date().getFullYear())])
  const entries = []

  validRequests.forEach((r) => {
    const dateStr = String(r.prepared_at || r.created_at || '')
    const dt = dateStr ? new Date(dateStr) : new Date()
    const year = Number.isFinite(dt.getFullYear()) ? String(dt.getFullYear()) : String(new Date().getFullYear())
    const monthIdx = Number.isFinite(dt.getMonth()) ? dt.getMonth() : 0
    yearsSet.add(year)

    // Sum quantity from issued_items first; fallback to tracks_requested sum
    let totalQty = 0
    if (Array.isArray(r.issued_items) && r.issued_items.length > 0) {
      totalQty = r.issued_items.reduce((sum, item) => sum + (parseInt(item?.quantity, 10) || 0), 0)
    } else {
      const dial = r.tracks_requested?.dial || {}
      const cyl = r.tracks_requested?.cylinder || {}
      totalQty =
        (parseInt(dial.single, 10) || 0) +
        (parseInt(dial.t1, 10) || 0) +
        (parseInt(dial.t2, 10) || 0) +
        (parseInt(dial.singker || dial.sinker, 10) || 0) +
        (parseInt(cyl.t1, 10) || 0) +
        (parseInt(cyl.t2, 10) || 0) +
        (parseInt(cyl.t3, 10) || 0) +
        (parseInt(cyl.t4, 10) || 0)
    }

    if (totalQty <= 0) return

    entries.push({
      id: r.id,
      requestNo: r.request_no || r.id,
      machineMc: String(r.machine_mc || 'ไม่ระบุเครื่อง').trim(),
      gauge: r.gauge || '',
      year,
      monthIdx,
      totalQty,
      status: r.status,
    })
  })

  const availableYears = Array.from(yearsSet).sort((a, b) => b.localeCompare(a))
  const activeYear = selectedYear && yearsSet.has(String(selectedYear)) ? String(selectedYear) : availableYears[0]

  const byMachine = new Map()
  const monthlyFactoryTotals = Array(12).fill(0)
  let yearlyFactoryTotal = 0
  let yearlyRequestCount = 0

  entries
    .filter((e) => e.year === activeYear)
    .forEach((e) => {
      const mcKey = e.machineMc.toUpperCase()
      if (!byMachine.has(mcKey)) {
        byMachine.set(mcKey, {
          machineMc: e.machineMc,
          gauge: e.gauge,
          monthlyTotals: Array(12).fill(0),
          yearlyTotal: 0,
          requestCount: 0,
        })
      }
      const row = byMachine.get(mcKey)
      if (!row.gauge && e.gauge) row.gauge = e.gauge
      row.monthlyTotals[e.monthIdx] += e.totalQty
      row.yearlyTotal += e.totalQty
      row.requestCount += 1

      monthlyFactoryTotals[e.monthIdx] += e.totalQty
      yearlyFactoryTotal += e.totalQty
      yearlyRequestCount += 1
    })

  const machineRows = Array.from(byMachine.values()).sort(
    (a, b) => b.yearlyTotal - a.yearlyTotal || a.machineMc.localeCompare(b.machineMc, 'th', { numeric: true })
  )

  return {
    activeYear,
    availableYears,
    machineRows,
    monthlyFactoryTotals,
    yearlyFactoryTotal,
    yearlyRequestCount,
  }
}
