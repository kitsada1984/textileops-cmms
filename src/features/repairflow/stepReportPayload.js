/**
 * Validation & payload shaping for StepReport submissions in the QR repair flow.
 * Adheres to Clean Code principles: defensive defaults, single responsibility, pure logic.
 */

export function validateStepReportInput({ problem = '', reporter = '', repairType = 'EASY', assignedTech = '', ki = '', rollNo = '' } = {}) {
  const safeProblem = String(problem || '').trim()
  const safeReporter = String(reporter || '').trim()
  const rawTech = String(assignedTech || '').trim()
  const safeTech = rawTech === '__custom__' ? '' : rawTech
  const safeKi = String(ki ?? '').trim()
  const safeRollNo = String(rollNo ?? '').trim()

  if (!safeProblem) return 'กรุณาระบุรายละเอียดอาการเสียที่พบ'
  if (!safeReporter) return 'กรุณาระบุชื่อผู้แจ้งซ่อม'
  if (repairType === 'EASY' && !safeTech) {
    return 'กรุณาเลือกหรือระบุชื่อช่างผู้รับผิดชอบสำหรับงานง่าย'
  }
  if (safeKi && Number.isFinite(Number(safeKi)) && Number(safeKi) < 0) {
    return 'หมายเลข KI ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป'
  }
  if (safeRollNo && Number.isFinite(Number(safeRollNo)) && Number(safeRollNo) < 0) {
    return 'เลขม้วนต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป'
  }
  return null
}

export function buildStepReportPayload({
  requestNo = null,
  serial = null,
  cylinder = null,
  machine = null,
  machineMc = null,
  design = '',
  ki = '',
  rollNo = '',
  encodedProblem = '',
  urgency = 'ปกติ',
  reporter = '',
  repairType = 'EASY',
  assignedTech = '',
} = {}) {
  const isEasy = repairType === 'EASY'
  const safeDesign = String(design || '').trim()
  const safeKi = String(ki || '').trim()
  const safeRollNo = String(rollNo || '').trim()
  const safeReporter = String(reporter || '').trim()
  const rawTech = String(assignedTech || '').trim()
  const safeTech = rawTech === '__custom__' ? '' : rawTech
  const resolvedMc = String(machineMc || cylinder?.NewMC || machine?.Mc || '').trim() || null

  return {
    request_no: requestNo,
    cylinder_serial:
      serial ||
      cylinder?.Serial_NOW ||
      cylinder?.Serial_OLD ||
      machine?.Serial_NEW ||
      machine?.Serial_OLD ||
      null,
    cylinder_location: cylinder?.Location || machine?.Location || null,
    cylinder_standard: cylinder?.Standard || null,
    machine_mc: resolvedMc,
    Design: safeDesign || null,
    KI: safeKi && Number.isFinite(Number(safeKi)) ? Number(safeKi) : null,
    roll_no: safeRollNo && Number.isFinite(Number(safeRollNo)) ? Number(safeRollNo) : null,
    problem_description: encodedProblem || '',
    priority: urgency || 'ปกติ',
    reported_by: safeReporter,
    repair_type: repairType,
    status: isEasy ? 'APPROVED' : 'PENDING',
    technician_name: isEasy ? safeTech || null : null,
    approved_by: isEasy ? 'ผู้แจ้งซ่อม (งานง่าย)' : null,
    approved_at: isEasy ? new Date().toISOString() : null,
    approval_notes: isEasy ? 'งานทั่วไป/งานง่าย (เลือกช่างตรง)' : null,
  }
}
