import { getPartStockStatus, getSignedStockDelta } from './inventory'
import { normalizeRepairRecord } from '../modules/repair/repairNormalizer'
import { computeCounterDiff } from './counterDiff'
import {
  parsePOItems,
  calculatePOTotals,
  getPOImageUrl,
  extractHiddenNoteValue,
} from '../features/purchasing/purchaseOrderUtils.jsx'

const REPAIR_STATUS_EXPORT_LABELS = {
  PENDING: 'รอดำเนินการ',
  APPROVED: 'อนุมัติแล้ว',
  IN_PROGRESS: 'กำลังซ่อม',
  WAITING_TECH: 'รอช่าง',
  WAIT_PARTS: 'รออะไหล่',
  WAITING_PARTS: 'รออะไหล่',
  WAITING_SUMMARY: 'รอสรุปงาน',
  WAITING_DYE_TEST: 'รอผลเทสย้อม',
  COMPLETED: 'ซ่อมเสร็จสิ้น',
  REJECTED: 'ไม่อนุมัติ',
  CANCELLED: 'ยกเลิก',
}

const col = (key, label) => ({ key, label })

const HIDDEN_META_PREFIXES = [
  'PO_META:',
  'ImageUrl:',
  'ImageFingerprint:',
  'ImageEmbedding:',
  'CoverImageUrl:',
  'AppImageUrl:',
  'MasterImageUrl:',
  'Tape5:',
  'Tape5_No:',
  'Category:',
  'PartCode:',
  'PartName:',
  'AppliedQty:',
  'AppliedPartCode:',
  'AppliedItems:',
  'InventoryAppliedQty:',
  'InventoryAppliedPartCode:',
  'InventoryAppliedItems:',
  'PO_RECEIVE:',
  'LocationStore:',
  'MC:',
  'Machine_MC:',
  'Date:',
]

const stripMetaLine = (value = '', prefix = null) => {
  const prefixes = prefix ? [prefix] : HIDDEN_META_PREFIXES
  return String(value || '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim()
      return !prefixes.some((p) => trimmed.startsWith(p))
    })
    .join('\n')
    .trim()
}

const extractMetaLine = (value = '', prefix = 'ImageUrl:') => {
  const line = String(value || '').split('\n').find((item) => item.trim().startsWith(prefix))
  return line?.trim().slice(prefix.length).trim() || ''
}

const imageFromNote = (row = {}, noteKey = 'Remark') => row.ImageUrl || extractMetaLine(row[noteKey]) || ''

export const SHEET_EXPORTS = [
  {
    key: 'machines',
    sheetName: 'เครื่องจักร',
    columns: [
      col('ITEM', 'ลำดับ'),
      col('Location', 'ตำแหน่ง'),
      col('Mc', 'รหัสเครื่อง'),
      col('WaterCheck', 'เช็คน้ำ'),
      col('Serial_OLD', 'ซีเรียลเดิม'),
      col('Serial_NEW', 'ซีเรียลใหม่'),
      col('Feeder', 'ฟีดเดอร์'),
      col('Manufacturer', 'ผู้ผลิต'),
      col('Type', 'ประเภท'),
      col('Diameter', 'เส้นผ่าศูนย์'),
      col('Gauge', 'เกจ'),
      col('Needle', 'เข็ม'),
      col('Oil', 'น้ำมัน'),
      col('Model', 'รุ่น'),
      col('Model_Inverter', 'รุ่น Inverter'),
      col('Sinker', 'Sinker'),
      col('Tape1_No', 'Tape 1'),
      col('Tape2_No', 'Tape 2'),
      col('Tape3_No', 'Tape 3'),
      col('Tape4_No', 'Tape 4'),
      col('Tape5_No', 'Tape 5'),
      col('Dial_Front', 'Dial หน้า'),
      col('Dial_Rear', 'Dial หลัง'),
      col('Leg1', 'ขา 1'),
      col('Leg2', 'ขา 2'),
      col('Leg3', 'ขา 3'),
      col('Leg4', 'ขา 4'),
      col('Status', 'สถานะ'),
      col('Remark', 'หมายเหตุ'),
      col('ImageUrl', 'URL'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      Tape5_No: (row) => row.Tape5_No || extractMetaLine(row.Remark, 'Tape5:') || extractMetaLine(row.Remark, 'Tape5_No:'),
      ImageUrl: (row) => imageFromNote(row, 'Remark'),
      Remark: (row) => stripMetaLine(row.Remark),
    },
  },
  {
    key: 'cylinders',
    sheetName: 'กระบอก',
    columns: [
      col('ITEM', 'ลำดับ'),
      col('Location', 'ตำแหน่งฟีดเดอร์'),
      col('Standard', 'มาตรฐาน Mc'),
      col('NewMC', 'เครื่องใหม่'),
      col('Serial_OLD', 'ซีเรียลเดิม'),
      col('Serial_NOW', 'ซีเรียลปัจจุบัน'),
      col('Status_Now', 'สถานะปัจจุบัน'),
      col('Feeder', 'ฟีดเดอร์'),
      col('Manufacturer', 'ผู้ผลิต'),
      col('Type', 'ประเภท'),
      col('Diameter', 'เส้นผ่าศูนย์'),
      col('Gauge', 'เกจ'),
      col('Needle', 'เข็ม'),
      col('Machine_Ref', 'อ้างอิงกระบอก'),
      col('Comment', 'หมายเหตุ'),
      col('ImageUrl', 'URL'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      ImageUrl: (row) => imageFromNote(row, 'Comment'),
      Comment: (row) => stripMetaLine(row.Comment),
    },
  },
  {
    key: 'workorders',
    sheetName: 'Jobs',
    columns: [
      col('Job_ID', 'Job ID'),
      col('StartDate', 'Start Date'),
      col('StartTime', 'Start Time'),
      col('KI', 'KI'),
      col('MC', 'M/C'),
      col('Design', 'Design'),
      col('JobType', 'Job Type'),
      col('ProblemCause', 'สาเหตุปัญหา'),
      col('Comment', 'รายละเอียด'),
      col('Status', 'สถานะ'),
      col('Technicians', 'Technicians'),
      col('EndDate', 'End Date'),
      col('EndTime', 'End Time'),
      col('WorkingHoursDecimal', 'Working Hours Decimal'),
      col('WorkingDurationText', 'Working Duration Text'),
      col('CreatedBy', 'Created By'),
      col('CompletedBy', 'Completed By'),
      col('updated_at', 'Updated At'),
    ],
    valueGetters: {
      Comment: (row) => {
        const c = row.Comment || row.comment || ''
        if (typeof c === 'string' && c.trim().startsWith('{') && c.includes('synced_from_repair')) {
          return row.Problem || row.problem || row.Details || row.details || row.Detail || '—'
        }
        return c || row.Details || row.details || row.Problem || '—'
      },
    },
  },
  {
    key: 'pmplans',
    sheetName: 'แผน PM',
    columns: [
      col('Machine_MC', 'เครื่องปัจจุบัน'),
      col('Machine_KI', 'ซีเรียลเดิม'),
      col('Department', 'แผนก'),
      col('PM_Type', 'รอบ PM'),
      col('Frequency_Type', 'ประเภทความถี่'),
      col('Frequency_Value', 'จำนวนวัน'),
      col('Last_PM_Date', 'PM ล่าสุด'),
      col('Next_PM_Date', 'PM ครั้งถัดไป'),
      col('Estimated_Hours', 'ชั่วโมงประเมิน'),
      col('Assigned_Tech', 'ช่าง'),
      col('Priority', 'ความสำคัญ'),
      col('Status', 'สถานะ'),
      col('Required_Parts', 'อะไหล่ที่ใช้'),
      col('Downtime_Plan', 'เวลาหยุดเครื่อง'),
      col('Remark', 'หมายเหตุ'),
      col('ImageUrl', 'URL'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      Tape5_No: (row) => row.Tape5_No || extractMetaLine(row.Remark, 'Tape5_No:'),
      ImageUrl: (row) => imageFromNote(row, 'Remark'),
      Remark: (row) => stripMetaLine(row.Remark),
    },
  },
  {
    key: 'designBom',
    sheetName: 'Design BOM',
    columns: [
      col('MC', 'MC'),
      col('Design', 'Design'),
      col('KI', 'KI'),
      col('BOM', 'BOM'),
      col('CL1', 'CL1'),
      col('CL2', 'CL2'),
      col('CL3', 'CL3'),
      col('CL4', 'CL4'),
      col('SP', 'SP'),
      col('SL1', 'SL1'),
      col('SL2', 'SL2'),
      col('SL3', 'SL3'),
      col('SL4', 'SL4'),
      col('ImageUrl', 'URL'),
      col('AppImageUrl', 'แต่งไกด์'),
      col('MasterImageUrl', 'รูป Master'),
      col('Comment', 'หมายเหตุ'),
      col('LastUpdated', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      ImageUrl: (row) => row.CoverImageUrl || imageFromNote(row, 'Comment') || extractMetaLine(row.Comment, 'CoverImageUrl:'),
      AppImageUrl: (row) => row.AppImageUrl || extractMetaLine(row.Comment, 'AppImageUrl:'),
      MasterImageUrl: (row) => row.MasterImageUrl || extractMetaLine(row.Comment, 'MasterImageUrl:'),
      Comment: (row) => stripMetaLine(row.Comment),
    },
  },
  {
    key: 'repairRequests',
    sheetName: 'แจ้งซ่อม',
    columns: [
      col('request_no', 'เลขที่แจ้งซ่อม'),
      col('status', 'สถานะ'),
      col('cylinder_serial', 'ซีเรียลกระบอก'),
      col('cylinder_location', 'ตำแหน่งกระบอก'),
      col('cylinder_standard', 'มาตรฐานกระบอก'),
      col('machine_mc', 'เครื่อง'),
      col('Design', 'Design (ลายผ้า)'),
      col('KI', 'KI'),
      col('roll_no', 'เลขม้วน'),
      col('reported_by', 'ผู้แจ้ง'),
      col('problem_description', 'ปัญหา'),
      col('problem_cause', 'สาเหตุปัญหา'),
      col('priority', 'ความสำคัญ'),
      col('technician_name', 'ผู้รับผิดชอบ'),
      col('created_at', 'วันที่แจ้ง'),
      col('approved_at', 'วันที่อนุมัติ'),
      col('completed_at', 'วันที่เสร็จ'),
      col('approval_notes', 'หมายเหตุ'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      status: (row) => {
        const s = normalizeRepairRecord(row).status || row.status || ''
        return REPAIR_STATUS_EXPORT_LABELS[s] || s
      },
      Design: (row) => normalizeRepairRecord(row).Design || '',
      KI: (row) => {
        const k = normalizeRepairRecord(row).KI
        return k !== undefined && k !== null ? k : ''
      },
      roll_no: (row) => {
        const r = normalizeRepairRecord(row)
        return r.roll_no !== undefined && r.roll_no !== null && r.roll_no !== '' ? r.roll_no : (row.RollNo || '')
      },
      reported_by: (row) => row.reported_by || row.reporter_name || '',
      problem_description: (row) => normalizeRepairRecord(row).problem_description || '',
      problem_cause: (row) => normalizeRepairRecord(row).problem_cause || '',
      priority: (row) => normalizeRepairRecord(row).priority || 'NORMAL',
      technician_name: (row) => row.technician_name || row.assigned_to || '',
      created_at: (row) => row.created_at || row.report_date || '',
      approved_at: (row) => row.approved_at || row.approve_date || '',
      completed_at: (row) => row.completed_at || row.complete_date || '',
      approval_notes: (row) => row.approval_notes || row.repair_details || row.note || '',
    },
  },
  {
    key: 'spareparts',
    sheetName: 'อะไหล่',
    columns: [
      col('Part_Code', 'รหัสอะไหล่'),
      col('Category', 'หมวดหมู่'),
      col('Part_Name_EN', 'ชื่ออะไหล่'),
      col('Unit', 'หน่วย'),
      col('Status', 'สถานะ'),
      col('Stock_Qty', 'คงเหลือ'),
      col('Min_Qty', 'ขั้นต่ำ'),
      col('Unit_Price', 'ราคา/หน่วย'),
      col('Location_Store', 'คลัง'),
      col('Supplier', 'ผู้ขาย'),
      col('Compatible_Machines', 'เครื่องที่ใช้ได้'),
      col('ImageUrl', 'URL'),
      col('Remark', 'หมายเหตุ'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      Status: (row) => row.Status || getPartStockStatus(row.Stock_Qty, row.Min_Qty),
      ImageUrl: (row) => imageFromNote(row, 'Remark'),
      Remark: (row) => stripMetaLine(row.Remark),
    },
  },
  {
    key: 'purchaseorders',
    sheetName: 'จัดซื้อ',
    columns: [
      col('PO_Number', 'เลขที่ PO'),
      col('Order_Date', 'วันที่ PO'),
      col('Supplier', 'ผู้ขาย'),
      col('Status', 'สถานะ'),
      col('Category', 'หมวดหมู่'),
      col('Part_Code', 'รหัสอะไหล่'),
      col('Part_Name_EN', 'ชื่ออะไหล่'),
      col('Detail', 'รายละเอียด'),
      col('Qty', 'จำนวน'),
      col('UnitPrice', 'ราคา/หน่วย'),
      col('Total_Amount', 'ยอดรวม'),
      col('Expected_Date', 'วันที่คาดว่าจะได้รับ'),
      col('Received_Date', 'วันที่รับของ'),
      col('ImageUrl', 'URL'),
      col('Note', 'หมายเหตุ'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      Order_Date: (row) => row.Order_Date || row.PO_Date || '',
      Category: (row) => {
        const items = parsePOItems(row)
        return row.Category || items.map((it) => it.Category).filter(Boolean).join(', ') || extractHiddenNoteValue(row.Note, 'Category:')
      },
      Part_Code: (row) => {
        const items = parsePOItems(row)
        return items.map((it) => it.Part_Code).filter(Boolean).join(', ') || row.Part_Code || extractHiddenNoteValue(row.Note, 'PartCode:')
      },
      Part_Name_EN: (row) => {
        const items = parsePOItems(row)
        return items.map((it) => it.Part_Name_EN).filter(Boolean).join(', ') || row.Part_Name_EN || extractHiddenNoteValue(row.Note, 'PartName:')
      },
      Qty: (row) => {
        const items = parsePOItems(row)
        return items.length ? calculatePOTotals(items).totalQty : (row.Qty || 0)
      },
      Total_Amount: (row) => {
        const items = parsePOItems(row)
        return items.length ? calculatePOTotals(items).totalAmount : (row.Total_Amount || 0)
      },
      ImageUrl: (row) => getPOImageUrl(row),
      Note: (row) => stripMetaLine(row.Note),
    },
  },
  {
    key: 'stocktransactions',
    sheetName: 'เคลื่อนไหวสต็อก',
    columns: [
      col('TXN_ID', 'เลขที่รายการ'),
      col('TXN_Type', 'ประเภทรายการ'),
      col('Part_Code', 'รหัสอะไหล่'),
      col('Part_Name_EN', 'ชื่ออะไหล่'),
      col('Category', 'หมวดหมู่'),
      col('Qty_Before', 'ก่อนหน้า'),
      col('Qty_Change', 'จำนวนเปลี่ยนแปลง'),
      col('Qty_After', 'คงเหลือหลังทำรายการ'),
      col('Unit', 'หน่วย'),
      col('Unit_Price', 'ราคา/หน่วย'),
      col('Reference', 'อ้างอิง'),
      col('Location_Store', 'คลัง'),
      col('Performed_By', 'ผู้ทำรายการ'),
      col('ImageUrl', 'URL'),
      col('Note', 'หมายเหตุ'),
      col('created_at', 'วันที่ทำรายการ'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      ImageUrl: (row) => imageFromNote(row, 'Note'),
      Note: (row) => stripMetaLine(row.Note),
      // Atomic ledger rows store ISSUE/SCRAP as negatives while legacy and
      // month-end rows stored them as positives; export one consistent sign.
      Qty_Change: (row) => getSignedStockDelta(row?.TXN_Type, row?.Qty_Change),
    },
  },
  {
    key: 'needleConditions',
    sheetName: 'สภาพเข็ม',
    columns: [
      col('serial', 'ซีเรียล (Serial)'),
      col('machine_mc', 'เครื่อง (MC)'),
      col('location', 'ตำแหน่ง'),
      col('type', 'ประเภท'),
      col('counter', 'Counter ล่าสุด'),
      col('counter_prev', 'Counter ครั้งก่อน'),
      col('counter_total', 'ผลต่างรอบ'),
      col('status', 'สภาพเข็ม'),
      col('needle_condition', 'รายละเอียดสภาพเข็ม'),
      col('doc_date', 'วันที่ตรวจล่าสุด'),
      col('inspector', 'ผู้ตรวจ'),
      col('images', 'รูปภาพ URL'),
      col('remark', 'หมายเหตุ'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      counter_total: (row) =>
        row.counter_prev
          ? computeCounterDiff(row.counter, row.counter_prev)
          : (Number(row.counter_total) > 0 ? Number(row.counter_total) : 0),
      images: (row) => (Array.isArray(row.images) ? row.images.join(', ') : row.images || ''),
    },
  },
  {
    key: 'needleSets',
    sheetName: 'Stock_ชุดเข็ม',
    columns: [
      col('Set_ID', 'รหัสชุด'),
      col('Machine_ID', 'รหัสเครื่องจักร'),
      col('Machine_Type', 'ประเภทเครื่อง'),
      col('Gauge', 'เกจ'),
      col('Brand', 'ยี่ห้อ'),
      col('Needle_Model', 'รุ่นเข็ม'),
      col('Grade', 'เกรด'),
      col('Condition_Detail', 'สภาพเข็ม'),
      col('Quantity', 'จำนวนคงเหลือ'),
      col('Status', 'สถานะ'),
      col('Location', 'ตำแหน่งจัดเก็บ'),
      col('Inspector', 'ผู้บันทึก'),
      col('Date_Recorded', 'วันที่บันทึก'),
      col('Remarks', 'หมายเหตุ'),
      col('Image_URLs', 'รูปภาพ URL'),
      col('updated_at', 'อัปเดตล่าสุด'),
    ],
    valueGetters: {
      Image_URLs: (row) => (Array.isArray(row.images || row.Image_URLs) ? (row.images || row.Image_URLs).map(img => typeof img === 'string' ? img : img.url).join(', ') : ''),
    },
  },
  {
    key: 'needleHistory',
    sheetName: 'ประวัติเคลื่อนไหวเข็ม',
    columns: [
      col('Log_ID', 'รหัสประวัติ'),
      col('Set_ID', 'รหัสชุดเข็ม'),
      col('Action_Type', 'ประเภทรายการ'),
      col('Date_Action', 'วันที่ทำรายการ'),
      col('Qty_Change', 'จำนวนที่เปลี่ยน'),
      col('Balance_After', 'คงเหลือหลังทำ'),
      col('Target_Machine', 'เครื่องปลายทาง'),
      col('Source_From', 'แหล่งที่มา'),
      col('Scrap_Reason', 'สาเหตุตัดทิ้ง'),
      col('Stock_Detail', 'รายละเอียด'),
      col('Technician', 'ช่างผู้ทำรายการ'),
      col('Remarks', 'หมายเหตุ'),
      col('created_at', 'วันเวลาที่บันทึก'),
    ],
  },
]

