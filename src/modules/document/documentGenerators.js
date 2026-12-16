/**
 * Pure Document PDF Generation Projections
 *
 * Transforms entity domain records into structured props for `PdfPreviewModal`.
 * Pure projection layer: cross-table context is resolved via `documentContext.js`.
 *
 * TextileOps Architecture: Deep Module / Pure Document Projections
 */

import { format } from 'date-fns'
import { normalizeRepairRecord, stripStatusHistTag } from '../repair'
import { formatSafeDate } from '../../utils/safeDate'
import { stripSparePartImageMeta } from '../../utils/sparePartImage'
import { stripHiddenNoteMeta } from '../../features/purchasing/purchaseOrderUtils'
import {
  resolveCylinders,
  resolveMachines,
  resolveCenterChecks,
  resolveNeedleConditions,
  resolveRepairRequests,
  findMachineCylinderMatch,
  findCylinderMachineMatch,
} from './documentContext'

/** Safe date formatter — returns '—' for null/undefined/invalid dates instead of crashing */
export function safeFormatDate(val, fmt = 'dd/MM/yyyy HH:mm') {
  return formatSafeDate(val, fmt, '—')
}

function inspectionTimestamp(value) {
  const t = new Date(value || 0).getTime()
  return Number.isFinite(t) ? t : 0
}

function findNewestInspection(centerChecks, needleConditions, matchesCenter, matchesNeedle) {
  let newest = null
  const consider = (record) => {
    if (!record) return
    if (!newest || inspectionTimestamp(record.doc_date) > inspectionTimestamp(newest.doc_date)) {
      newest = record
    }
  }
  for (const check of Array.isArray(centerChecks) ? centerChecks : []) {
    if (matchesCenter(check)) consider(check)
  }
  for (const condition of Array.isArray(needleConditions) ? needleConditions : []) {
    if (matchesNeedle(condition)) consider(condition)
  }
  return newest
}

function parseDocNumber(val, defaultVal = NaN) {
  if (val === undefined || val === null) return defaultVal
  if (typeof val === 'number') return Number.isFinite(val) ? val : defaultVal
  const cleaned = String(val).replace(/,/g, '').trim()
  if (!cleaned) return defaultVal
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : defaultVal
}

function formatDisplayNumber(val) {
  const num = parseDocNumber(val)
  return Number.isFinite(num) ? num.toLocaleString() : '—'
}

function stripMachineRemarkMeta(remark = '') {
  if (!remark || typeof remark !== 'string') return ''
  return remark
    .split('\n')
    .filter((line) => !/^\s*(ImageUrl|Tape5):/i.test(line))
    .join('\n')
    .trim()
}

function formatDisplayNeedleCount(rawNeedleCount, computedNeedles) {
  if (rawNeedleCount !== undefined && rawNeedleCount !== null && String(rawNeedleCount).trim() !== '') {
    const cleaned = String(rawNeedleCount).replace(/,/g, '').trim()
    const num = Number(cleaned)
    if (Number.isFinite(num) && num > 0) return `${num.toLocaleString()} เล่ม`
    return String(rawNeedleCount).trim()
  }
  if (computedNeedles) {
    const num = Number(computedNeedles)
    if (Number.isFinite(num) && num > 0) return `${num.toLocaleString()} เล่ม`
  }
  return '—'
}

const IMAGE_NOTE_PREFIX = 'ImageUrl:'

export function extractImageUrl(note = '') {
  if (!note || typeof note !== 'string') return ''
  const line = note.split('\n').find((item) => item.trim().startsWith(IMAGE_NOTE_PREFIX))
  if (line) return line.trim().slice(IMAGE_NOTE_PREFIX.length).trim()
  const match = note.match(/ImageUrl:\s*(https?:\/\/[^\s\n]+)/i)
  return match?.[1]?.trim() || ''
}

export function extractCylinderImageUrl(note = '') {
  if (!note || typeof note !== 'string') return ''
  const matches = [...note.matchAll(/ImageUrl:\s*(https?:\/\/.*?)(?=ImageUrl:|\r?\n|$)/gi)]
  return matches.at(-1)?.[1]?.trim() || ''
}

export function extractHiddenValue(note = '', prefix = '') {
  if (!note || typeof note !== 'string') return ''
  const line = note.split('\n').find((item) => item.trim().startsWith(prefix))
  return line?.trim().slice(prefix.length).trim() || ''
}

export function extractTape5(note = '') {
  if (!note || typeof note !== 'string') return ''
  const line = note.split('\n').find((item) => item.trim().startsWith('Tape5:'))
  return line?.trim().slice('Tape5:'.length).trim() || ''
}

function flattenRawImagesInput(rawImages) {
  if (!rawImages) return []
  if (Array.isArray(rawImages)) return rawImages.flatMap((item) => flattenRawImagesInput(item))
  if (typeof rawImages === 'string') {
    const trimmed = rawImages.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[') || trimmed.startsWith('{') || trimmed.startsWith('"')) {
      try {
        return flattenRawImagesInput(JSON.parse(trimmed))
      } catch {
        // Not valid JSON — keep raw string URL
      }
    }
    return [trimmed]
  }
  return [rawImages]
}

/**
 * Normalizes any image or list of images into standard [{ url, caption }] array
 */
export function normalizeImagesList(rawImages, defaultCaption = 'รูปถ่ายตัวอย่าง / Inspection Photo') {
  if (!rawImages) return []
  const list = flattenRawImagesInput(rawImages)
  return list
    .filter(Boolean)
    .map((img, idx) => {
      if (typeof img === 'string' && img.trim()) {
        return {
          url: img.trim(),
          caption: list.length > 1 ? `${defaultCaption} #${idx + 1}` : defaultCaption,
        }
      }
      if (typeof img === 'object' && img !== null) {
        const url = (img.url || img.localUrl || img.src || img.ImageUrl || img.image_url || '').trim?.() || ''
        const caption = img.caption || img.title || (list.length > 1 ? `${defaultCaption} #${idx + 1}` : defaultCaption)
        return url ? { url, caption } : null
      }
      return null
    })
    .filter(Boolean)
}

/**
 * Standard Circular Knitting Machine Needle Count Lookup / Auto-Calculation
 */
export function computeKnittingNeedles(diameterVal, gaugeVal, typeVal = '') {
  const dia = parseFloat(String(diameterVal || '').replace(/[^\d.]/g, ''))
  const gauge = parseFloat(String(gaugeVal || '').replace(/[^\d.]/g, ''))
  if (!dia || !gauge) return null

  // Standard Industry OEM Matrix for Circular Knitting Cylinders (Diameter x Gauge)
  const lookup = {
    '30_28': 2640,
    '34_28': 2988,
    '30_24': 2256,
    '34_24': 2568,
    '30_20': 1884,
    '34_20': 2136,
    '30_18': 1696,
    '34_18': 1920,
    '30_32': 3016,
    '34_32': 3420,
    '30_36': 3384,
    '34_36': 3840,
    '26_28': 2280,
    '26_24': 1956,
    '32_28': 2808,
    '32_24': 2412,
    '36_28': 3168,
    '38_28': 3344,
  }

  const key = `${Math.round(dia)}_${Math.round(gauge)}`
  if (lookup[key]) return lookup[key]

  // Standard mathematical formula aligned to 12/24 feeder systems:
  // Needles = round(PI * Dia * Gauge / 12) * 12
  const calc = Math.round((Math.PI * dia * gauge) / 12) * 12
  return calc > 0 ? calc : null
}

/**
 * Standard Needle Specification / Model Lookup based on Machine, Maker and Gauge
 */
export function computeKnittingNeedleType(manufacturer = '', type = '', gaugeVal = '', standard = '') {
  const mfr = String(manufacturer || '').toLowerCase()
  const t = String(type || '').toLowerCase()
  const g = String(gaugeVal || '').replace(/[^\d]/g, '') || '28'

  if (mfr.includes('mayer')) {
    if (t.includes('jac') || t.includes('j')) {
      return `Groz-Beckert Vo-LC 77.48 G01 (Mayer Jacquard ${g}G)`
    }
    if (t.includes('double') || t.includes('d') || t.includes('rib') || t.includes('inter')) {
      return `Groz-Beckert Wo 77.48 / Vo 89.52 G02 (${g}G)`
    }
    return `Groz-Beckert Vo 77.48 G01 (Mayer Relanit ${g}G)`
  }

  if (mfr.includes('terrot')) {
    return `Groz-Beckert Vo-Spec Terrot (${g}G High-Speed)`
  }

  if (mfr.includes('pailung')) {
    return `Groz-Beckert Vota-Spec Pailung (${g}G Standard)`
  }

  if (mfr.includes('fukuhara')) {
    return `Groz-Beckert Vo-Fukuhara Spec (${g}G)`
  }

  if (t.includes('jac')) {
    return `Groz-Beckert Jacquard Needle (${g}G OEM Spec)`
  }

  return `Groz-Beckert Standard (${g}G Knitting Needle)`
}

/* ── 1. MACHINE DATA SHEET ────────────────────────────────────────────────── */
export function generateMachinePdfProps(mc, context = {}) {
  if (!mc) return null
  const mcImage = mc.ImageUrl || extractImageUrl(mc.Remark)
  const images = normalizeImagesList(mcImage, `รูปถ่ายเครื่องจักร ${mc.Mc || ''}`.trim())

  // Cross-reference cylinders table for linked cylinder info
  const cylinders = resolveCylinders(context)
  const matchedCyl = findMachineCylinderMatch(mc, cylinders)

  // Cross-reference center checks / needle conditions for last inspection date
  const centerChecks = resolveCenterChecks(context)
  const needleConditions = resolveNeedleConditions(context)
  const newestInspection = findNewestInspection(
    centerChecks,
    needleConditions,
    (c) => Boolean((mc.Mc && c.mc === mc.Mc) || (matchedCyl?.Serial_NOW && c.serial === matchedCyl.Serial_NOW)),
    (n) => Boolean((mc.Mc && n.machine_mc === mc.Mc) || (matchedCyl?.Serial_NOW && n.serial === matchedCyl.Serial_NOW))
  )

  const rawNeedleCount = mc.Needle || mc.Needle_Count || mc.NeedleCount || mc.needle_count || mc.Needles || matchedCyl?.Needle
  const computedNeedles = computeKnittingNeedles(mc.Diameter || matchedCyl?.Diameter, mc.Gauge || matchedCyl?.Gauge, mc.Type || matchedCyl?.Type)
  const displayNeedleCount = formatDisplayNeedleCount(rawNeedleCount, computedNeedles)

  const lastInspectionDate = safeFormatDate(
    newestInspection?.doc_date || mc.updated_at,
    'dd/MM/yyyy'
  )

  return {
    docType: 'machine',
    title: 'ทะเบียนประวัติเครื่องจักร / MACHINE DATA SHEET',
    docNo: mc.Mc || `MC-${mc.id || mc._id}`,
    docDate: mc.updated_at || mc.created_at || new Date(),
    status: mc.Status || 'ปกติ',
    priority: mc.WaterCheck ? `เช็คน้ำ: ${mc.WaterCheck}` : (mc.Location || 'โรงทอ'),
    remarks: stripMachineRemarkMeta(mc.Remark),
    sections: [
      {
        title: 'ข้อมูลทั่วไปของเครื่องจักร (General Machine Information)',
        fields: [
          { label: 'รหัสเครื่อง (Machine No.)', value: mc.Mc, mono: true },
          { label: 'สถานที่ติดตั้ง (Location)', value: mc.Location || matchedCyl?.Location || 'โรงทอ' },
          { label: 'ประเภทเครื่อง (Type)', value: mc.Type || matchedCyl?.Type || 'Single Jersey' },
          { label: 'ผู้ผลิต (Manufacturer)', value: mc.Manufacturer || matchedCyl?.Manufacturer || '—' },
          { label: 'รุ่นเครื่อง (Model)', value: mc.Model || '—' },
          { label: 'สถานะการทำงาน (Status)', value: mc.Status || 'ปกติ' },
          { label: 'การเช็คน้ำ (Water Check)', value: mc.WaterCheck || '—' },
          { label: 'รุ่น Inverter', value: mc.Model_Inverter || '—' },
        ],
      },
      {
        title: 'ข้อมูลทางเทคนิคและการตั้งค่า (Technical Specifications)',
        fields: [
          { label: 'ขนาดเส้นผ่านศูนย์กลาง (Diameter)', value: mc.Diameter ? `${mc.Diameter}"` : (matchedCyl?.Diameter ? `${matchedCyl.Diameter}"` : '—') },
          { label: 'เกจ (Gauge)', value: mc.Gauge ? `${mc.Gauge}G` : (matchedCyl?.Gauge ? `${matchedCyl.Gauge}G` : '—') },
          { label: 'จำนวนเข็ม (Needle Count)', value: displayNeedleCount, mono: true },
          { label: 'จำนวนฟีดเดอร์ (Feeder)', value: mc.Feeder ? `${mc.Feeder} ฟีด` : (matchedCyl?.Feeder ? `${matchedCyl.Feeder} ฟีด` : '—') },
          { label: 'น้ำมันเครื่อง (Oil Type)', value: mc.Oil || '—' },
          { label: 'ชนิด Sinker', value: mc.Sinker || '—' },
          { label: 'ตรวจเช็คล่าสุด', value: lastInspectionDate },
          matchedCyl ? { label: 'กระบอกเข็มที่ติดตั้ง', value: `Serial: ${matchedCyl.Serial_NOW || '—'} (${matchedCyl.Standard || 'Standard'})` } : null,
        ].filter(Boolean),
      },
      {
        title: 'ประวัติหมายเลขซีเรียล (Serial History)',
        fields: [
          { label: 'ซีเรียลปัจจุบัน (Serial NEW/NOW)', value: mc.Serial_NEW || mc.Serial_NOW || matchedCyl?.Serial_NOW || '—', mono: true },
          { label: 'ซีเรียลเดิม (Serial OLD)', value: mc.Serial_OLD || matchedCyl?.Serial_OLD || '—', mono: true },
        ],
      },
      {
        title: 'ข้อมูลสายพาน, Dial และขาแคม (Belts & Cams)',
        fields: [
          { label: 'สายพาน 1 (Tape 1 No.)', value: mc.Tape1_No || '—' },
          { label: 'สายพาน 2 (Tape 2 No.)', value: mc.Tape2_No || '—' },
          { label: 'สายพาน 3 (Tape 3 No.)', value: mc.Tape3_No || '—' },
          { label: 'สายพาน 4 (Tape 4 No.)', value: mc.Tape4_No || '—' },
          { label: 'สายพาน 5 (Tape 5 No.)', value: mc.Tape5_No || extractTape5(mc.Remark) || '—' },
          { label: 'Dial ขาหน้า', value: mc.Dial_Front || '—' },
          { label: 'Dial ขาหลัง', value: mc.Dial_Rear || '—' },
          { label: 'ขา 1 (Leg 1)', value: mc.Leg1 || '—' },
          { label: 'ขา 2 (Leg 2)', value: mc.Leg2 || '—' },
          { label: 'ขา 3 (Leg 3)', value: mc.Leg3 || '—' },
          { label: 'ขา 4 (Leg 4)', value: mc.Leg4 || '—' },
        ],
      },
    ],
    images,
    signatories: [
      { title: 'ผู้บันทึกข้อมูล', name: '', date: safeFormatDate(new Date(), 'dd/MM/yyyy') },
      { title: 'ช่างประจำเครื่อง', name: '', date: '' },
      { title: 'หัวหน้าแผนกช่าง', name: '', date: '' },
      { title: 'ผู้จัดการฝ่ายผลิต', name: '', date: '' },
    ],
  }
}

/* ── 2. CYLINDER DATA SHEET ──────────────────────────────────────────────── */
export function generateCylinderPdfProps(cyl, context = {}) {
  if (!cyl) return null
  const cylImage = cyl.ImageUrl || extractCylinderImageUrl(cyl.Comment)
  const images = normalizeImagesList(cylImage, `รูปถ่ายกระบอกเข็ม ${cyl.Serial_NOW || ''}`.trim())

  // Machine matching from context or fallback
  const machines = resolveMachines(context)
  const matchedMc = findCylinderMachineMatch(cyl, machines)

  // Inspection matching from context or fallback
  const centerChecks = resolveCenterChecks(context)
  const needleConditions = resolveNeedleConditions(context)
  const newestInspection = findNewestInspection(
    centerChecks,
    needleConditions,
    (c) => Boolean((cyl.Serial_NOW && c.serial === cyl.Serial_NOW) || (cyl.NewMC && c.mc === cyl.NewMC)),
    (n) => Boolean((cyl.Serial_NOW && n.serial === cyl.Serial_NOW) || (cyl.NewMC && n.machine_mc === cyl.NewMC))
  )

  // 1. Needle Count (จำนวนเข็ม - ดึงจากข้อมูลกระบอก / เครื่องจักร / คำนวณอัตโนมัติ)
  const rawNeedleCount = cyl.Needle || cyl.Needle_Count || cyl.NeedleCount || cyl.needle_count || cyl.Needles || matchedMc?.Needle
  const computedNeedles = computeKnittingNeedles(cyl.Diameter || matchedMc?.Diameter, cyl.Gauge || matchedMc?.Gauge, cyl.Type || matchedMc?.Type)
  const displayNeedleCount = formatDisplayNeedleCount(rawNeedleCount, computedNeedles)

  // 2. Needle Type (ประเภทเข็ม - ดึงจากสเปก หรือระบุตามรุ่นเครื่องจักร Mayer / Terrot / Pailung อัตโนมัติ)
  const rawNeedleType = cyl.Needle_Type || cyl.NeedleType || cyl.needle_type || cyl.Needle_Model || cyl.NeedleModel || matchedMc?.Needle_Type
  const displayNeedleType = rawNeedleType || computeKnittingNeedleType(
    cyl.Manufacturer || matchedMc?.Manufacturer || 'Mayer',
    cyl.Type || matchedMc?.Type || 'Single',
    cyl.Gauge || matchedMc?.Gauge || '28',
    cyl.Standard
  )

  // 3. Manufacturer (ผู้ผลิตกระบอก)
  const displayManufacturer = cyl.Manufacturer || matchedMc?.Manufacturer || 'Mayer'

  // 4. Last Check Date (วันที่ตรวจเช็คล่าสุด)
  // Row timestamps are not inspections: a never-checked cylinder must print
  // "—" rather than the day its record was edited/created.
  const rawLastCheckDate = cyl.Last_Check_Date || cyl.LastCheckDate || cyl.last_check_date || cyl.LastPMDate || newestInspection?.doc_date
  const displayLastCheckDate = rawLastCheckDate ? safeFormatDate(rawLastCheckDate, 'dd/MM/yyyy') : '—'

  return {
    docType: 'cylinder',
    title: 'ทะเบียนประวัติกระบอกเข็ม / CYLINDER DATA SHEET',
    docNo: cyl.Serial_NOW || cyl.Serial_OLD || `CYL-${cyl.id || cyl._id}`,
    docDate: cyl.updated_at || cyl.created_at || new Date(),
    status: cyl.Status_Now || cyl.Standard || 'ปกติ',
    priority: cyl.Location || 'คลังกระบอก',
    remarks: cyl.Comment ? cyl.Comment.replace(/ImageUrl:[^\n]+/g, '').trim() : '',
    sections: [
      {
        title: 'ข้อมูลกระบอกเข็ม (Cylinder Identity)',
        fields: [
          { label: 'ซีเรียลปัจจุบัน (Serial NOW)', value: cyl.Serial_NOW, mono: true },
          { label: 'ซีเรียลเดิม (Serial OLD)', value: cyl.Serial_OLD || '—', mono: true },
          { label: 'เครื่องประจำปัจจุบัน (New M/C)', value: cyl.NewMC || '—', mono: true },
          { label: 'เครื่องประจำเดิม (Old M/C)', value: cyl.OLDMC || cyl.Machine_KI || '—', mono: true },
          { label: 'สถานที่จัดเก็บ/ติดตั้ง (Location)', value: cyl.Location || 'คลังกระบอก' },
          { label: 'ประเภทเครื่อง (Type)', value: cyl.Type || 'Single Jersey' },
          { label: 'ขนาดเส้นผ่านศูนย์กลาง (Diameter)', value: cyl.Diameter ? `${cyl.Diameter}"` : '—' },
          { label: 'เกจ (Gauge)', value: cyl.Gauge ? `${cyl.Gauge}G` : '—' },
          { label: 'สถานะกระบอก (Status Now)', value: cyl.Status_Now || 'ปกติ' },
          { label: 'มาตรฐานการผลิต (Standard)', value: cyl.Standard || 'สแตนดาร์ด' },
        ],
      },
      {
        title: 'ข้อมูลจำเพาะและอะไหล่ (Specifications & Needles)',
        fields: [
          { label: 'จำนวนเข็ม (Needle Count)', value: displayNeedleCount, mono: true },
          { label: 'ประเภทเข็ม (Needle Type)', value: displayNeedleType },
          { label: 'ผู้ผลิตกระบอก (Manufacturer)', value: displayManufacturer },
          { label: 'วันที่ตรวจเช็คล่าสุด', value: displayLastCheckDate },
          cyl.Feeder || matchedMc?.Feeder ? { label: 'จำนวนฟีดเดอร์ (Feeders)', value: `${cyl.Feeder || matchedMc?.Feeder} ฟีด` } : null,
          cyl.Machine_Ref ? { label: 'สถานะการใช้งาน (Machine Ref)', value: cyl.Machine_Ref } : null,
          matchedMc?.Sinker ? { label: 'ชนิด Sinker', value: matchedMc.Sinker } : null,
          matchedMc?.Oil ? { label: 'น้ำมันเครื่องที่ใช้', value: matchedMc.Oil } : null,
        ].filter(Boolean),
      },
    ],
    images,
    signatories: [
      { title: 'ผู้ตรวจสอบกระบอก', name: '', date: safeFormatDate(new Date(), 'dd/MM/yyyy') },
      { title: 'ช่างผู้เปลี่ยน/สลับ', name: '', date: '' },
      { title: 'หัวหน้างานซ่อมบำรุง', name: '', date: '' },
      { title: 'ผู้จัดการโรงงาน', name: '', date: '' },
    ],
  }
}

/* ── 3. WORK ORDER ────────────────────────────────────────────────────────── */
export function generateWorkOrderPdfProps(wo, context = {}) {
  if (!wo) return null
  const woImages = wo.images || wo.Images || wo.ImageUrl || wo.image_url
  const images = normalizeImagesList(woImages, `รูปถ่ายประกอบงาน ${wo.WONumber || wo.Job_ID || ''}`.trim())

  // Cross-reference machine and repair requests if missing Design / KI / RollNo
  const machines = resolveMachines(context)
  const woMc = wo.MachineID || wo.MachineCode || wo.MC
  const matchedMc = woMc ? machines.find((m) => m.Mc === woMc) : null

  const repairRequests = resolveRepairRequests(context)
  const matchedReq = repairRequests.find((r) =>
    (wo.RequestNo && (r.request_no === wo.RequestNo || r.code === wo.RequestNo)) ||
    (wo.req_id && r.id === wo.req_id) ||
    (wo.MC && r.machine_mc === wo.MC && r.status !== 'REJECTED')
  )

  const designVal = wo.Design || matchedReq?.Design || '—'
  const kiVal = wo.KI || matchedReq?.KI || '—'
  const rollNoVal = (wo.RollNo || wo.roll_no || matchedReq?.roll_no || matchedReq?.RollNo) ? String(wo.RollNo || wo.roll_no || matchedReq?.roll_no || matchedReq?.RollNo) : '—'
  const locationVal = wo.Location || matchedMc?.Location || matchedReq?.cylinder_location || 'โรงทอ'

  return {
    docType: 'workorder',
    title: 'ใบสั่งงานบำรุงรักษา / WORK ORDER',
    docNo: wo.WONumber || wo.Job_ID || wo.OrderNo || `WO-${wo.id || wo._id}`,
    docDate: wo.OrderDate || wo.StartDate || wo.created_at || new Date(),
    status: wo.Status || 'รอดำเนินการ',
    priority: wo.Priority || 'ปกติ',
    remarks: wo.Notes || wo.Description || wo.Comment || '',
    sections: [
      {
        title: 'ข้อมูลใบสั่งงาน (Work Order Details)',
        fields: [
          { label: 'เลขที่ใบสั่งงาน (WO No.)', value: wo.WONumber || wo.Job_ID || wo.OrderNo, mono: true },
          { label: 'วันที่สั่งงาน (Date)', value: safeFormatDate(wo.OrderDate || wo.StartDate, 'dd/MM/yyyy') },
          { label: 'เครื่องจักรเป้าหมาย (Machine)', value: wo.MachineID || wo.MachineCode || wo.MachineName || wo.MC, mono: true },
          { label: 'รหัสงาน (KI)', value: kiVal, mono: true },
          { label: 'แบบงาน (Design)', value: designVal },
          { label: 'เลขม้วน (Roll No.)', value: rollNoVal, mono: true },
          { label: 'ประเภทงาน (WO Type)', value: wo.JobType || wo.WOType || wo.Type || 'REPAIR' },
          { label: 'ช่างผู้รับผิดชอบ (Assignee)', value: wo.Technicians || wo.AssignedTo || wo.TechnicianName || '—' },
          { label: 'สถานที่ติดตั้ง (Location)', value: locationVal },
          { label: 'สถานะงาน (Status)', value: wo.Status || '—' },
        ],
      },
      {
        title: 'รายละเอียดและอาการปัญหา (Problem & Task Description)',
        fields: [
          { label: 'ชื่องาน / หัวข้อ (Title)', value: wo.Title || wo.TaskName || `งาน ${wo.JobType || 'ซ่อมบำรุง'} เครื่อง ${wo.MC || ''}`, full: true },
          { label: '🔍 สาเหตุปัญหา (Root Cause)', value: wo.ProblemCause || wo.problem_cause || '—' },
          { label: 'รายละเอียดปัญหา (Problem Detail)', value: wo.Problem || wo.Description || wo.ProblemDetail || wo.Comment || '—', full: true },
          { label: 'แนวทางการแก้ไข (Action Taken)', value: wo.Solution || wo.ActionTaken || wo.Detail || '—', full: true },
        ],
      },
      {
        title: 'เวลาและประสิทธิภาพการทำงาน (Time & Net Working Hours)',
        fields: [
          { label: 'เวลาเริ่มงาน (Start Time)', value: safeFormatDate(wo.StartTimestamp || wo.StartDate, 'dd/MM/yyyy HH:mm') },
          { label: 'เวลาเสร็จสิ้น (End Time)', value: safeFormatDate(wo.EndTimestamp || wo.EndDate, 'dd/MM/yyyy HH:mm') },
          (wo.GrossDurationText || typeof wo.GrossDurationHours === 'number')
            ? { label: 'เวลารวมทั้งหมด (Gross Duration)', value: wo.GrossDurationText || `${wo.GrossDurationHours} ชม.` }
            : null,
          (wo.SundayDurationText || wo.SundayDurationHours) ? { label: '🏖️ หักวันอาทิตย์ (Sunday Day-Off)', value: `- ${wo.SundayDurationText || `${wo.SundayDurationHours} ชม.`}` } : null,
          (wo.LostDurationText || wo.LostDurationHours) ? { label: '⏸️ เวลาที่สูญเสียไป/งานแทรก (Lost Time)', value: `- ${wo.LostDurationText || `${wo.LostDurationHours} ชม.`}` } : null,
          { label: '👉 เวลาทำงานสุทธิ (Net Working Time)', value: wo.WorkingDurationText || (wo.Duration ? `${wo.Duration} ชม.` : '—'), mono: true },
          { label: 'ผู้สร้างใบสั่งงาน (Created By)', value: wo.CreatedBy || '—' },
          (() => {
            let logs = wo.Interruption_Logs || wo.interruption_logs
            if (typeof logs === 'string') {
              try { logs = JSON.parse(logs) } catch { logs = [] }
            }
            if (Array.isArray(logs) && logs.length > 0) {
              const summary = logs.map((l) => `${l.task_name || 'งานแทรก'} (${l.duration_minutes ? `${l.duration_minutes} นาที` : (l.duration_hours ? `${l.duration_hours} ชม.` : '')})`).join(', ')
              return { label: '📋 รายการงานแทรก / สาเหตุสูญเสียเวลา', value: summary, full: true }
            }
            return null
          })(),
        ].filter(Boolean),
      },
    ],
    images,
    signatories: [
      { title: 'ผู้แจ้งงาน / สั่งงาน', name: wo.CreatedBy || '', date: safeFormatDate(wo.StartDate || wo.created_at, 'dd/MM/yyyy') },
      { title: 'ช่างผู้ปฏิบัติงาน', name: wo.Technicians || wo.AssignedTo || '', date: safeFormatDate(wo.EndDate, 'dd/MM/yyyy') },
      { title: 'หัวหน้างานตรวจรับ', name: '', date: '' },
      { title: 'ผู้อนุมัติปิดงาน', name: '', date: '' },
    ],
  }
}

/* ── 4. REPAIR REQUEST ────────────────────────────────────────────────────── */
const RR_PDF_STATUS_TH = {
  PENDING: 'รอดำเนินการ',
  APPROVED: 'อนุมัติแล้ว',
  REJECTED: 'ไม่อนุมัติ',
  CANCELLED: 'ยกเลิก',
  IN_PROGRESS: 'กำลังดำเนินการ',
  WAITING_TECH: 'รอช่าง',
  WAIT_PARTS: 'รออะไหล่',
  WAITING_PARTS: 'รออะไหล่',
  WAITING_SUMMARY: 'รอสรุป',
  WAITING_DYE_TEST: 'รอเทส-ย้อม',
  COMPLETED: 'ซ่อมเสร็จแล้ว',
}

export function generateRepairRequestPdfProps(rawReq, context = {}) {
  if (!rawReq) return null
  const req = normalizeRepairRecord(rawReq)
  const rawProb = req.raw_problem_description || req.problem_description || ''
  const reqImages = req.images || req.Images || req.image_url || req.ImageUrl || (rawProb ? extractImageUrl(rawProb) : '')
  const images = normalizeImagesList(reqImages, `รูปถ่ายจุดชำรุด / อาการเสีย ${req.request_no || ''}`.trim())

  // Cross-reference cylinders and machines for missing specs
  const cylinders = resolveCylinders(context)
  const machines = resolveMachines(context)

  const matchedCyl =
    (req.cylinder_serial
      ? (
        cylinders.find((c) => c.Serial_NOW === req.cylinder_serial) ||
        cylinders.find((c) => c.Serial_OLD === req.cylinder_serial)
      )
      : null) ||
    (req.machine_mc ? findMachineCylinderMatch({ Mc: req.machine_mc }, cylinders) : null)
  const matchedMc = req.machine_mc ? machines.find((m) => m.Mc === req.machine_mc) : null

  const locationVal = req.cylinder_location || matchedCyl?.Location || matchedMc?.Location || 'โรงทอ'
  const serialVal = req.cylinder_serial || req.serial || matchedCyl?.Serial_NOW || matchedMc?.Serial_NEW || '—'
  const stdVal = req.cylinder_standard || matchedCyl?.Standard || 'Standard'

  // Clean problem description of hidden tags for clean PDF rendering
  const strippedProb = stripStatusHistTag(req.problem_description || '')
  const cleanProblem = strippedProb
    ? strippedProb
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/ImageUrl:[^\n]+/g, '')
        .replace(/Design:[^\n]+/g, '')
        .replace(/KI:[^\n]+/g, '')
        .replace(/Roll:[^\n]+/g, '')
        .trim()
    : (req.description || req.symptom || '—')

  const statusLabel = RR_PDF_STATUS_TH[String(req.status || '').toUpperCase()] || req.status || 'รอดำเนินการ'

  const parsedCreated = req.created_at ? new Date(req.created_at) : null
  const validDocDate = parsedCreated && !Number.isNaN(parsedCreated.getTime()) ? req.created_at : new Date()
  const rawRoll = req.roll_no ?? req.RollNo ?? req.roll_number

  return {
    docType: 'repair_request',
    title: 'ใบแจ้งซ่อมเครื่องจักร / MACHINE REPAIR REQUEST',
    docNo: req.request_no || req.RequestNo || req.code || `REQ-${req.id || req._id}`,
    docDate: validDocDate,
    status: statusLabel,
    priority: req.urgency || req.priority || 'ปกติ',
    remarks: cleanProblem || '—',
    sections: [
      {
        title: 'ข้อมูลการแจ้งซ่อม (Repair Request Details)',
        fields: [
          { label: 'เลขที่ใบแจ้งซ่อม (Req No.)', value: req.request_no || req.RequestNo || req.code, mono: true },
          { label: 'วันที่แจ้งซ่อม (Date)', value: safeFormatDate(req.created_at, 'dd/MM/yyyy HH:mm') },
          { label: 'ผู้แจ้งซ่อม (Reporter)', value: req.reported_by || req.reporter_name || req.CreatedBy || '—' },
          { label: 'เครื่องจักรที่แจ้งซ่อม (Machine)', value: req.machine_mc || req.machine_id || req.mc || '—', mono: true },
          { label: 'ซีเรียลกระบอก (Cylinder Serial)', value: serialVal, mono: true },
          { label: '🎨 Design (ลายผ้า)', value: req.Design || req.design || '—' },
          { label: '🧾 KI', value: (req.KI !== undefined && req.KI !== null && req.KI !== '') ? String(req.KI) : '—', mono: true },
          { label: '📦 เลขม้วน (Roll No.)', value: (rawRoll !== undefined && rawRoll !== null && String(rawRoll).trim() !== '') ? String(rawRoll) : '—', mono: true },
          { label: 'สถานที่ติดตั้ง (Location)', value: locationVal },
          { label: 'มาตรฐานการผลิต (Standard)', value: stdVal },
        ],
      },
      {
        title: 'อาการขัดข้องและปัญหาที่พบ (Issue Description & Actions)',
        fields: [
          { label: '🔍 สาเหตุปัญหา (Root Cause)', value: req.problem_cause || req.ProblemCause || '—' },
          { label: '⚠️ รายละเอียดปัญหา / อาการเสียที่พบ (Problem Description)', value: cleanProblem || '—', full: true },
          req.approval_notes ? { label: '📝 คำสั่งการ / หมายเหตุหัวหน้าช่าง (Supervisor Notes)', value: req.approval_notes, full: true } : null,
          req.repair_details ? { label: '🛠️ รายละเอียดการซ่อม / วิธีแก้ไข (Repair Details)', value: req.repair_details, full: true } : null,
          req.parts_used ? { label: '📦 อะไหล่ที่เบิกใช้ (Parts Used)', value: req.parts_used, full: true } : null,
        ].filter(Boolean),
      },
    ],
    images,
    signatories: [
      { title: 'ผู้แจ้งซ่อม (Operator)', name: req.reported_by || req.reporter_name || '', date: safeFormatDate(req.created_at, 'dd/MM/yyyy') },
      { title: 'ช่างผู้รับเรื่องซ่อม', name: req.technician_name || '', date: '' },
      { title: 'หัวหน้างานตรวจสอบ / ผู้อนุมัติ', name: req.approved_by || '', date: safeFormatDate(req.approved_at, 'dd/MM/yyyy') },
      { title: 'ผู้บันทึกปิดงานซ่อม', name: req.completed_by || req.technician_name || '', date: safeFormatDate(req.completed_at, 'dd/MM/yyyy') },
    ],
  }
}

/* ── 5. PREVENTIVE MAINTENANCE PLAN ──────────────────────────────────────── */
export function generatePMPlanPdfProps(pm, context = {}) {
  if (!pm) return null
  const rawRemark = pm.Remark || pm.Description || ''
  const pmImages = pm.images || pm.Images || pm.ImageUrl || pm.image_url || extractImageUrl(rawRemark)
  const pmNo = pm.PM_No || pm.PM_ID || `PM-${pm.id || pm._id || ''}`
  const machineCode = pm.Machine_MC || pm.Machine_KI || pm.NewMC || pm.MachineCode
  const intervalVal = pm.Frequency_Value || pm.IntervalDays
  const intervalText = intervalVal ? `${intervalVal} วัน` : (pm.IntervalRuntime ? `${pm.IntervalRuntime} ชม.` : '—')
  const lastPmDate = pm.Last_PM_Date || pm.LastPMDate
  const nextPmDate = pm.Next_PM_Date || pm.NextPMDate || pm.TargetDate
  const techName = pm.Assigned_Tech || pm.ResponsiblePerson || pm.Mechanic || '—'
  const cleanRemarks = rawRemark.replace(/\[?ImageUrl:[^\n\]]+\]?/g, '').trim()

  const images = normalizeImagesList(pmImages, `รูปถ่ายประกอบแผน PM ${pmNo}`.trim())

  // Cross-reference machine
  const machines = resolveMachines(context)
  const matchedMc =
    (machineCode ? machines.find((m) => m.Mc === machineCode) : null) ||
    (pm.Machine_KI ? machines.find((m) => m.Serial_OLD === pm.Machine_KI) : null)

  return {
    docType: 'pmplan',
    title: 'แผนการบำรุงรักษาเชิงป้องกัน / PREVENTIVE MAINTENANCE PLAN',
    docNo: pmNo,
    docDate: nextPmDate || pm.PM_Date || pm.created_at || new Date(),
    status: pm.Status || 'รอดำเนินการ',
    priority: pm.Priority || pm.PM_Type || 'RUNTIME',
    remarks: cleanRemarks,
    sections: [
      {
        title: 'ข้อมูลแผน PM (PM Plan Information)',
        fields: [
          { label: 'รหัสเครื่องจักร (Machine ID)', value: machineCode, mono: true },
          { label: 'ประเภทเครื่อง (Type)', value: pm.Type || matchedMc?.Type || 'Single Jersey' },
          { label: 'ตำแหน่ง (Location)', value: pm.Location || matchedMc?.Location || 'โรงทอ' },
          { label: 'รอบการบำรุงรักษา (Interval)', value: intervalText },
          { label: 'วันที่ทำ PM ล่าสุด (Last PM)', value: safeFormatDate(lastPmDate, 'dd/MM/yyyy') },
          { label: 'วันที่กำหนดทำ PM ถัดไป (Next Due)', value: safeFormatDate(nextPmDate, 'dd/MM/yyyy') },
          { label: 'ช่างผู้รับผิดชอบ (Mechanic)', value: techName },
          { label: 'สถานะแผนงาน (Status)', value: pm.Status || 'รอดำเนินการ' },
        ],
      },
      {
        title: 'รายการตรวจเช็คและบำรุงรักษา (PM Tasks & Scope)',
        fields: [
          { label: 'หัวข้อการบำรุงรักษา (PM Title)', value: pm.Title || pm.PlanName || 'การบำรุงรักษาตามรอบเวลา / Runtime', full: true },
          { label: 'รายละเอียดงาน (Description)', value: pm.Description || 'ตรวจเช็คระบบหล่อลื่น, สายพาน, ตัวนับรอบ, ระบบไฟฟ้า และความตึงของเข็ม', full: true },
        ],
      },
    ],
    images,
    signatories: [
      { title: 'ผู้จัดทำแผน', name: '', date: safeFormatDate(new Date(), 'dd/MM/yyyy') },
      { title: 'ช่าง PM ผู้ปฏิบัติงาน', name: techName === '—' ? '' : techName, date: '' },
      { title: 'หัวหน้างานแผน PM', name: '', date: '' },
      { title: 'ผู้จัดการฝ่ายวิศวกรรม', name: '', date: '' },
    ],
  }
}

/* ── 6. CENTER CHECK REPORT ──────────────────────────────────────────────── */
export function generateCenterCheckPdfProps(chk, context = {}) {
  if (!chk) return null
  // D1 stores `items` as a JSON string — parse before using (Supabase rows came back as arrays)
  let items = Array.isArray(chk.items) ? chk.items : []
  if (items.length === 0 && typeof chk.items === 'string' && chk.items.trim()) {
    try {
      const parsed = JSON.parse(chk.items)
      if (Array.isArray(parsed)) items = parsed
    } catch {}
  }
  const tableRows = items.map((it, idx) => [
    it?.no || idx + 1,
    it?.item || '',
    it?.std || '',
    it?.val_before || '—',
    it?.val_after || '—',
    it?.result || 'ผ่าน',
    it?.remark || '',
  ])

  // Cross-reference machine/cylinder for location fallback
  const machines = resolveMachines(context)
  const cylinders = resolveCylinders(context)
  const matchedMc = chk.mc ? machines.find((m) => m.Mc === chk.mc) : null
  const matchedCyl =
    (chk.serial ? cylinders.find((c) => c.Serial_NOW === chk.serial) : null) ||
    (chk.mc ? cylinders.find((c) => c.NewMC === chk.mc) : null)

  const locationVal = (chk.location && chk.location !== '—') ? chk.location : (matchedCyl?.Location || matchedMc?.Location || 'โรงทอ')

  // Center check history for this machine/cylinder (excluding the current doc),
  // newest first — mirrors the needle inspection report's history table.
  const allChecks = resolveCenterChecks(context)
  const historyRows = (Array.isArray(allChecks) ? allChecks : [])
    .filter((c) => c && c.doc_no !== chk.doc_no && (
      (chk.serial && (c.serial === chk.serial || c.Serial === chk.serial)) ||
      (chk.mc && c.mc === chk.mc)
    ))
    .filter((c) => {
      const t = String(c.type || '').trim()
      return !t || t === chk.type || (chk.type === 'Double' && String(c.doc_no || '').startsWith('CS-D-')) || (chk.type === 'Single' && String(c.doc_no || '').startsWith('CS-S-'))
    })
    .sort((a, b) => new Date(b.doc_date || 0) - new Date(a.doc_date || 0))
    .slice(0, 10)
    .map((c, idx) => [
      idx + 1,
      c.doc_no || '—',
      safeFormatDate(c.doc_date, 'dd/MM/yyyy'),
      formatDisplayNumber(c.counter_latest),
      c.needle_cond || '—',
      c.status || 'ผ่าน',
      c.mechanic || c.sign_name || '—',
    ])

  // D1 returns booleans as strings "1"/"0"/"1.0"/"0.0" — coerce properly
  const toBool = (val) => val === true || val === 1 || String(val).trim() === '1' || String(val).trim() === '1.0' || String(val).trim().toLowerCase() === 'true'

  const images = normalizeImagesList(chk.needle_images || chk.images, `รูปถ่ายการตรวจศูนย์เข็ม ${chk.mc || ''}`.trim())

  return {
    docType: 'centercheck',
    title: `ใบรายงานผลตรวจเช็คศูนย์เข็ม (${chk.type === 'Double' ? 'Double Jersey' : 'Single Jersey'})`,
    docNo: chk.doc_no || `CC-${chk.id || chk._id}`,
    docDate: chk.doc_date || new Date(),
    status: chk.status || 'ผ่าน',
    priority: chk.mc ? `เครื่อง ${chk.mc}` : '',
    remarks: chk.remark || chk.comment || '',
    sections: [
      {
        title: 'ข้อมูลการตรวจเช็คศูนย์เข็ม (Center Check Details)',
        fields: [
          { label: 'เลขที่เอกสาร (Doc No.)', value: chk.doc_no, mono: true },
          { label: 'วันที่ตรวจเช็ค (Date)', value: safeFormatDate(chk.doc_date, 'dd/MM/yyyy') },
          { label: 'รหัสเครื่องจักร (M/C No.)', value: chk.mc, mono: true },
          { label: 'ซีเรียลกระบอก (Serial)', value: chk.serial, mono: true },
          { label: 'ตำแหน่ง (Location)', value: locationVal },
          { label: 'ช่างผู้ตรวจเช็ค (Mechanic)', value: chk.mechanic || chk.sign_name || '—' },
          { label: 'หัวหน้างานตรวจรับ (Supervisor)', value: chk.sup_name || '—' },
          { label: 'ผลการประเมินรวม (Overall Status)', value: chk.status || 'ผ่าน' },
        ],
      },
      {
        title: 'ข้อมูลมิเตอร์และสภาพเข็ม (Counters & Needle Condition)',
        fields: [
          { label: 'มิเตอร์ล่าสุด (Latest Counter)', value: formatDisplayNumber(chk.counter_latest) },
          { label: 'มิเตอร์ก่อนหน้า (Prev Counter)', value: formatDisplayNumber(chk.counter_prev) },
          { label: 'ยอดรอบที่เดิน (Total Cycles)', value: formatDisplayNumber(chk.counter_total) },
          { label: 'จำนวนวันนับจากครั้งก่อน', value: chk.days_since_last ? `${chk.days_since_last} วัน` : '—' },
          { label: 'สภาพเข็ม (Needle Condition)', value: chk.needle_cond || 'สึกเล็กน้อย' },
          { label: 'การจัดเรียงเข็ม (Needle Arrangement)', value: chk.needle_arr || 'ตามแบบมาตรฐาน' },
        ],
      },
      {
        title: 'รายการตรวจเช็คบำรุงรักษาเพิ่มเติม (Maintenance Checklist)',
        fields: [
          { label: 'อัดจารบี (Greasing)', value: toBool(chk.greasing) ? '✅ ดำเนินการแล้ว' : '—' },
          { label: 'ถ่ายน้ำมันเกียร์ (Gear Oil Change)', value: toBool(chk.oil_change) ? '✅ ดำเนินการแล้ว' : '—' },
          {
            label: 'สายพานส่งด้าย (Quality Feed Belts)',
            full: true,
            belts: [1, 2, 3, 4, 5].map((n) => ({
              tape: n,
              checked: toBool(chk[`belt_tape${n}`]),
            })),
            value: [1, 2, 3, 4, 5]
              .map((n) => `เทป ${n}: ${toBool(chk[`belt_tape${n}`]) ? '☑ ผ่าน' : '☐'}`)
              .join('   |   '),
          },
        ],
      },
    ],
    tableData: {
      title: 'รายการตรวจเช็คตามมาตรฐาน (Inspection Checklist Items)',
      headers: ['ลำดับ', 'รายการตรวจเช็ค', 'ค่ามาตรฐาน', 'ก่อนปรับ', 'หลังปรับ', 'ผลลัพธ์', 'หมายเหตุ'],
      rows: tableRows,
    },
    historyTable: historyRows.length > 0 ? {
      title: 'ประวัติการเช็คศูนย์ย้อนหลัง (Center Check History)',
      headers: ['ครั้งที่', 'เลขที่เอกสาร', 'วันที่เช็ค', 'มิเตอร์ล่าสุด', 'สภาพเข็ม', 'ผล', 'ช่างผู้ตรวจ'],
      rows: historyRows,
    } : null,
    images,
    signatories: [
      { title: 'ช่างผู้ตรวจเช็ค', name: chk.mechanic || chk.sign_name || '', date: safeFormatDate(chk.sign_date || chk.doc_date, 'dd/MM/yyyy') },
      { title: 'หัวหน้าแผนกตรวจสอบ', name: chk.sup_name || '', date: safeFormatDate(chk.sup_date || chk.doc_date, 'dd/MM/yyyy') },
      { title: 'หัวหน้าส่วนผลิตผ้า', name: '', date: '' },
      { title: 'ผู้จัดการฝ่ายโรงงาน', name: '', date: '' },
    ],
  }
}

/* ── 7. NEEDLE INSPECTION REPORT ─────────────────────────────────────────── */
export function generateNeedleConditionPdfProps(needle, historyList = [], context = {}) {
  if (!needle) return null
  const statusLabels = {
    'สึกเล็กน้อย': 'สึกเล็กน้อย (Minor Wear)',
    'สึกปานกลาง': 'สึกปานกลาง (Medium Wear)',
    'สึกมาก': 'สึกมาก (Heavy Wear)',
    'สึกมาก(ควรเปลี่ยน)': 'สึกมาก(ควรเปลี่ยน) (Critical Wear / Replace)',
    'NORMAL': 'สึกเล็กน้อย (Minor Wear)',
    'WATCH': 'สึกปานกลาง (Medium Wear)',
    'WORN': 'สึกมาก (Heavy Wear)',
    'BROKEN': 'สึกมาก(ควรเปลี่ยน) (Critical Wear / Replace)',
    'REPLACED': 'เปลี่ยนเข็มใหม่แล้ว (Replaced)',
  }

  const resolveRowDiff = (row) => {
    const explicitDiff = parseDocNumber(row?.counter_diff)
    if (Number.isFinite(explicitDiff) && explicitDiff > 0) return explicitDiff
    const prev = parseDocNumber(row?.counter_prev, 0)
    const curr = parseDocNumber(row?.counter, 0)
    if (prev > 0 && curr > 0) return Math.max(0, curr - prev)
    const legacy = parseDocNumber(row?.counter_total, 0)
    return legacy > 0 ? legacy : 0
  }

  const tableRows = historyList.map((h, idx) => {
    const diff = resolveRowDiff(h)
    return [
      idx + 1,
      safeFormatDate(h.doc_date, 'dd/MM/yyyy'),
      h.machine_mc || '—',
      h.location || '—',
      formatDisplayNumber(h.counter),
      diff > 0 ? `+${diff.toLocaleString()}` : '—',
      statusLabels[h.status] || h.status || 'ปกติ',
      h.inspector || '—',
    ]
  })

  // Cross-reference cylinder for location
  const cylinders = resolveCylinders(context)
  const matchedCyl =
    (needle.serial ? cylinders.find((c) => c.Serial_NOW === needle.serial) : null) ||
    (needle.machine_mc ? cylinders.find((c) => c.NewMC === needle.machine_mc) : null)
  const locationVal = needle.location || matchedCyl?.Location || 'In-use'

  const images = normalizeImagesList(needle.images || needle.needle_images, `รูปถ่ายสภาพเข็ม ${needle.serial || needle.machine_mc || ''}`.trim())

  return {
    docType: 'needle',
    title: 'ใบรายงานผลการตรวจสภาพเข็ม / NEEDLE INSPECTION REPORT',
    docNo: `NDL-${safeFormatDate(needle.doc_date, 'yyyyMMdd') !== '—' ? safeFormatDate(needle.doc_date, 'yyyyMMdd') : format(new Date(), 'yyyyMMdd')}-${needle.serial || needle.machine_mc || 'REC'}`,
    docDate: needle.doc_date || new Date(),
    status: statusLabels[needle.status] || needle.status || 'ปกติ',
    priority: needle.machine_mc ? `เครื่อง ${needle.machine_mc}` : '',
    remarks: needle.needle_condition
      ? `${needle.needle_condition}${needle.remark ? `\nหมายเหตุ: ${needle.remark}` : ''}`
      : (needle.remark || 'ตรวจสภาพเข็มและร่องเข็มเรียบร้อย'),
    sections: [
      {
        title: 'ข้อมูลกระบอกและเครื่องจักร (Cylinder & Machine Information)',
        fields: [
          { label: 'ซีเรียลกระบอก (Serial)', value: needle.serial, mono: true },
          { label: 'รหัสเครื่องจักร (Machine M/C)', value: needle.machine_mc, mono: true },
          { label: 'สถานที่ติดตั้ง (Location)', value: locationVal },
          { label: 'ประเภทเครื่อง (Type)', value: needle.type || matchedCyl?.Type || 'Single Jersey' },
          { label: 'วันที่ตรวจล่าสุด (Inspection Date)', value: safeFormatDate(needle.doc_date, 'dd/MM/yyyy') },
          { label: 'ช่างผู้ตรวจเช็ค (Inspector)', value: needle.inspector || '—' },
          { label: 'สถานะสภาพเข็ม (Condition Status)', value: statusLabels[needle.status] || needle.status || 'ปกติ' },
          { label: 'จำนวนรอบ Counter ล่าสุด', value: Number.isFinite(parseDocNumber(needle.counter)) ? `${parseDocNumber(needle.counter).toLocaleString()} รอบ` : '—', mono: true },
          { label: 'Counter ครั้งก่อน (Previous)', value: parseDocNumber(needle.counter_prev, 0) > 0 ? `${parseDocNumber(needle.counter_prev, 0).toLocaleString()} รอบ` : '—', mono: true },
          { label: 'ผลต่างรอบ (Difference)', value: resolveRowDiff(needle) > 0 ? `+${resolveRowDiff(needle).toLocaleString()} รอบ` : '—', mono: true },
        ],
      },
    ],
    tableData: {
      title: 'ประวัติการตรวจเช็คย้อนหลัง (Inspection History)',
      headers: ['ครั้งที่', 'วันที่ตรวจ', 'เครื่องจักร', 'สถานที่', 'Counter (รอบ)', 'ผลต่างรอบ', 'สภาพเข็ม', 'ผู้ตรวจ'],
      rows: tableRows,
    },
    images,
    signatories: [
      { title: 'ผู้ตรวจเช็คสภาพเข็ม', name: needle.inspector || '', date: safeFormatDate(needle.doc_date, 'dd/MM/yyyy') },
      { title: 'ช่างประจำแผนก', name: '', date: '' },
      { title: 'หัวหน้างานเทคนิค', name: '', date: '' },
      { title: 'ผู้จัดการฝ่ายผลิต', name: '', date: '' },
    ],
  }
}

/* ── 8. SPARE PART DATA SHEET ────────────────────────────────────────────── */
export function generateSparePartPdfProps(sp, context = {}) {
  if (!sp) return null
  const spImage = sp.ImageUrl || extractHiddenValue(sp.Remark, 'ImageUrl:')
  const partCode = sp.Part_Code || sp.PartNumber || sp.Code || `SP-${sp.id || sp._id || ''}`
  const partName = sp.Part_Name_EN || sp.Part_Name_TH || sp.PartName || sp.Name
  const images = normalizeImagesList(spImage, `รูปถ่ายอะไหล่ ${partCode || partName || ''}`.trim())

  const qty = parseDocNumber(sp.Stock_Qty ?? sp.QuantityOnHand ?? sp.Stock, 0)
  const minStock = parseDocNumber(sp.Min_Qty ?? sp.MinStock, 0)
  const maxStock = parseDocNumber(sp.Max_Qty ?? sp.MaxStock, 0)
  const unitPrice = parseDocNumber(sp.Unit_Price ?? sp.UnitPrice, 0)
  const location = sp.Location_Store || sp.Location || sp.Shelf || 'คลังอะไหล่'
  const totalValuation = qty * unitPrice

  const isLowStock = qty <= minStock
  const isOutOfStock = qty <= 0

  const statusText = isOutOfStock
    ? 'สินค้าหมดสต็อก (Out of Stock)'
    : isLowStock
      ? 'สต็อกต่ำกว่าเกณฑ์ (Low Stock)'
      : 'ระดับสต็อกปกติ (Normal)'

  return {
    docType: 'sparepart',
    title: 'ทะเบียนอะไหล่และอุปกรณ์ / SPARE PART DATA SHEET',
    docNo: partCode,
    docDate: sp.updated_at || sp.created_at || new Date(),
    status: statusText,
    priority: sp.Category || 'อะไหล่ทั่วไป',
    remarks: sp.Description || sp.Notes || stripSparePartImageMeta(sp.Remark),
    sections: [
      {
        title: 'ข้อมูลอะไหล่และอุปกรณ์ (Spare Part Specifications)',
        fields: [
          { label: 'รหัสอะไหล่ (Part No.)', value: sp.Part_Code || sp.PartNumber || sp.Code, mono: true },
          { label: 'ชื่ออะไหล่ (Part Name)', value: partName, full: true },
          { label: 'หมวดหมู่อะไหล่ (Category)', value: sp.Category || '—' },
          { label: 'หน่วยนับ (Unit)', value: sp.Unit || 'ชิ้น' },
          { label: 'ตำแหน่งจัดเก็บ (Location)', value: location },
          { label: 'ราคาต่อหน่วย (Unit Price)', value: unitPrice ? `${unitPrice.toLocaleString()} บาท` : '—' },
          { label: 'มูลค่าสต็อกรวม (Total Value)', value: totalValuation ? `${totalValuation.toLocaleString()} บาท` : '—' },
          { label: 'ผู้จัดจำหน่าย (Supplier)', value: sp.Supplier || sp.Vendor || '—' },
        ],
      },
      {
        title: 'ระดับสต็อกและความต้องการสั่งซื้อ (Inventory & Reorder Levels)',
        fields: [
          { label: 'จำนวนคงเหลือปัจจุบัน (On Hand)', value: `${qty} ${sp.Unit || 'ชิ้น'}` },
          { label: 'ระดับสต็อกขั้นต่ำ (Min Stock)', value: `${minStock} ${sp.Unit || 'ชิ้น'}` },
          { label: 'ระดับสต็อกสูงสุด (Max Stock)', value: maxStock ? `${maxStock} ${sp.Unit || 'ชิ้น'}` : '—' },
          { label: 'จำนวนที่ควรสั่งเพิ่ม (Reorder Qty)', value: isLowStock && maxStock ? `${Math.max(0, maxStock - qty)} ${sp.Unit || 'ชิ้น'}` : '—' },
        ],
      },
    ],
    images,
    signatories: [
      { title: 'ผู้ดูแลคลังอะไหล่', name: '', date: safeFormatDate(new Date(), 'dd/MM/yyyy') },
      { title: 'หัวหน้าคลังสินค้า', name: '', date: '' },
      { title: 'ฝ่ายจัดซื้อ', name: '', date: '' },
      { title: 'ผู้จัดการฝ่ายซ่อมบำรุง', name: '', date: '' },
    ],
  }
}

/* ── 9. PURCHASE REQUEST & PURCHASE ORDER ─────────────────────────────────── */
export function generatePurchasingPdfProps(pr, context = {}) {
  if (!pr) return null
  const prImages = pr.images || pr.Images || pr.ImageUrl || pr.image_url || extractHiddenValue(pr.Note, 'ImageUrl:')
  const images = normalizeImagesList(prImages, `รูปถ่ายสินค้า / อะไหล่ ${pr.PRNumber || pr.PO_Number || ''}`.trim())

  let items = []
  if (Array.isArray(pr.Items)) {
    items = pr.Items
  } else if (typeof pr.Items === 'string' && pr.Items.trim()) {
    try {
      const parsed = JSON.parse(pr.Items)
      if (Array.isArray(parsed)) items = parsed
    } catch {
      // fallback if invalid JSON
    }
  }

  if (!items || items.length === 0) {
    const fallbackQty = parseDocNumber(pr.Qty ?? pr.Quantity, 1)
    const fallbackUnitPrice = parseDocNumber(pr.UnitPrice ?? pr.EstimatedUnitPrice, 0)
    const fallbackTotal = pr.Total_Amount != null && pr.Total_Amount !== ''
      ? parseDocNumber(pr.Total_Amount, 0)
      : pr.TotalAmount != null && pr.TotalAmount !== ''
        ? parseDocNumber(pr.TotalAmount, 0)
        : (fallbackQty * fallbackUnitPrice || 0)

    items = [
      {
        Part_Code: pr.Part_Code || '',
        Part_Name_EN: pr.Part_Name_EN || pr.ItemName || pr.PartName || '',
        Category: pr.Category || '',
        Qty: fallbackQty,
        UnitPrice: fallbackUnitPrice,
        Total_Amount: fallbackTotal,
        Detail: pr.Detail || pr.Reason || '',
      },
    ]
  }

  const totalQty = items.reduce((sum, item) => sum + parseDocNumber(item.Qty, 0), 0)
  const totalAmount = pr.Total_Amount != null && pr.Total_Amount !== ''
    ? parseDocNumber(pr.Total_Amount, 0)
    : pr.TotalAmount != null && pr.TotalAmount !== ''
      ? parseDocNumber(pr.TotalAmount, 0)
      : items.reduce((sum, item) => {
        const lineTotal = parseDocNumber(item.Total_Amount)
        return sum + (Number.isFinite(lineTotal) ? lineTotal : parseDocNumber(item.Qty, 0) * parseDocNumber(item.UnitPrice, 0))
      }, 0)

  const docNo = pr.PO_Number || pr.PRNumber || pr.OrderNo || `PO-${pr.id || pr._id}`
  const docDate = pr.Order_Date || pr.RequestDate || pr.created_at || new Date()
  const primaryItemName = items.length === 1
    ? (items[0].Part_Name_EN || items[0].Part_Code || '—')
    : `${items[0]?.Part_Name_EN || items[0]?.Part_Code || 'สินค้า'} และอื่นๆ (${items.length} รายการ)`

  const tableRows = items.map((item, idx) => {
    const unitNum = parseDocNumber(item.UnitPrice)
    const lineNum = parseDocNumber(item.Total_Amount)
    const qtyNum = parseDocNumber(item.Qty, 0)
    const computedLine = Number.isFinite(lineNum)
      ? lineNum.toLocaleString()
      : Number.isFinite(unitNum)
        ? (qtyNum * unitNum).toLocaleString()
        : '—'
    return [
      idx + 1,
      item.Part_Code || '—',
      item.Part_Name_EN || item.Detail || '—',
      item.Category || '—',
      `${qtyNum} ${item.Unit || pr.Unit || 'หน่วย'}`,
      Number.isFinite(unitNum) ? unitNum.toLocaleString() : '—',
      computedLine,
    ]
  })

  if (items.length > 1) {
    tableRows.push([
      'รวม',
      '',
      `ยอดรวมทั้งหมด (${items.length} รายการ)`,
      '',
      `${totalQty} หน่วย`,
      '',
      `${totalAmount.toLocaleString()} บาท`,
    ])
  }

  return {
    docType: 'purchasing',
    title: 'ใบสั่งซื้ออะไหล่และอุปกรณ์ / PURCHASE ORDER',
    docNo,
    docDate,
    status: pr.Status || 'ORDERED',
    priority: pr.Priority || 'ปกติ',
    remarks: stripHiddenNoteMeta(pr.Notes || pr.Note || pr.Reason || ''),
    sections: [
      {
        title: 'ข้อมูลการสั่งซื้อ (Purchase Order Information)',
        fields: [
          { label: 'เลขที่เอกสาร (PO/PR No.)', value: docNo, mono: true },
          { label: 'วันที่สั่งซื้อ (Order Date)', value: safeFormatDate(docDate, 'dd/MM/yyyy') },
          { label: 'ผู้จัดจำหน่าย (Supplier)', value: pr.Supplier || '—' },
          { label: 'สถานะ (Status)', value: pr.Status || 'ORDERED' },
          { label: 'ผู้ขอ/ผู้บันทึก', value: pr.Requester || pr.CreatedBy || 'ฝ่ายซ่อมบำรุง' },
          { label: 'เบอร์ติดต่อ/LINE', value: [pr.Phone, pr.Line].filter(Boolean).join(' / ') || '—' },
        ],
      },
      {
        title: 'รายการสินค้าที่ต้องการสั่งซื้อ (Requested Items & Costs)',
        fields: [
          { label: 'รายการอะไหล่ / สินค้า', value: primaryItemName, full: true },
          { label: 'จำนวนรวมที่สั่งซื้อ', value: `${totalQty} ${pr.Unit || 'หน่วย'}` },
          { label: 'ยอดรวมประเมิน (Total Amount)', value: totalAmount ? `${totalAmount.toLocaleString()} บาท` : '—' },
          { label: 'เหตุผลความจำเป็น / รายละเอียด', value: pr.Detail || pr.Reason || 'ใช้สำหรับงานซ่อมบำรุงเครื่องจักร', full: true },
        ],
      },
    ],
    tableData: {
      title: 'รายการอะไหล่และสินค้าที่สั่งซื้อ (Ordered Items)',
      headers: ['ลำดับ', 'รหัสอะไหล่', 'รายการอะไหล่ / สเปก', 'หมวดหมู่', 'จำนวน', 'ราคา/หน่วย (บาท)', 'ราคารวม (บาท)'],
      rows: tableRows,
    },
    images,
    signatories: [
      { title: 'ผู้จัดทำ / ผู้ขอซื้อ', name: pr.Requester || pr.CreatedBy || '', date: safeFormatDate(docDate, 'dd/MM/yyyy') },
      { title: 'หัวหน้าแผนกตรวจสอบ', name: '', date: '' },
      { title: 'ฝ่ายจัดซื้อตรวจสอบราคา', name: '', date: '' },
      { title: 'ผู้จัดการโรงงานอนุมัติ', name: '', date: '' },
    ],
  }
}
