/**
 * src/modules/repair/repairNormalizer.js
 * Domain normalizer and encoder for Repair Request entities.
 * Preserves 100% backward compatibility across column naming conventions and metadata tags.
 */

/**
 * Normalizes repair records to ensure Design, KI, and roll_no
 * are always extracted from any column casing or embedded metadata tags.
 */
const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== ''
const firstPresent = (...vals) => {
  for (const v of vals) {
    if (hasVal(v)) return v
  }
  return ''
}

export function normalizeRepairRecord(row) {
  if (!row) return row

  let design = row.Design || row.design || ''
  let ki = firstPresent(row.KI, row.ki)
  let roll = firstPresent(row.roll_no, row.RollNo, row.roll_number)
  let priority = row.priority || row.urgency || 'ปกติ'
  let repair_type = row.repair_type || ''
  let cause = row.problem_cause || row.ProblemCause || ''
  let statusHistory = Array.isArray(row.status_history) ? row.status_history : []
  // Completion durations/interruptions have no dedicated columns on D1; they
  // travel in the PROD meta so they survive a reload. Column values win when a
  // custom schema provides them.
  let interruptionLogs = Array.isArray(row.interruption_logs)
    ? row.interruption_logs
    : (Array.isArray(row.Interruption_Logs) ? row.Interruption_Logs : null)
  let grossDuration = row.gross_duration_hours
  let sundayDuration = row.sunday_duration_hours
  let lostDuration = row.lost_duration_hours
  let netDuration = row.net_working_hours
  let rawProb = String(row.problem_description || '')
  let cleanProb = rawProb
  const preservedRawProb = rawProb.includes('<!--PROD:')
    ? rawProb
    : (row.raw_problem_description || rawProb)

  // 1. Try extracting from JSON metadata comment: <!--PROD:{"Design":"...","KI":"...","roll_no":"...","repair_type":"..."}-->
  const jsonMatch = rawProb.match(/<!--PROD:(\{.*?\})-->/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1])
      if (!design && parsed.Design) design = parsed.Design
      if (!hasVal(ki) && hasVal(parsed.KI)) ki = parsed.KI
      if (!hasVal(roll)) {
        roll = firstPresent(parsed.roll_no, parsed.RollNo, parsed.roll_number)
      }
      if (!row.priority && parsed.priority) priority = parsed.priority
      if (!repair_type && parsed.repair_type) repair_type = parsed.repair_type
      if (!cause && parsed.problem_cause) cause = parsed.problem_cause
      if (statusHistory.length === 0 && Array.isArray(parsed.status_history)) statusHistory = parsed.status_history
      if (interruptionLogs === null && Array.isArray(parsed.interruption_logs)) interruptionLogs = parsed.interruption_logs
      if (grossDuration === undefined || grossDuration === null) grossDuration = parsed.gross_duration_hours
      if (sundayDuration === undefined || sundayDuration === null) sundayDuration = parsed.sunday_duration_hours
      if (lostDuration === undefined || lostDuration === null) lostDuration = parsed.lost_duration_hours
      if (netDuration === undefined || netDuration === null) netDuration = parsed.net_working_hours
    } catch {}
    cleanProb = cleanProb.replace(/<!--PROD:\{.*?\}-->\n?/, '').trim()
  }

  // 2. Try extracting from text banner: [ข้อมูลผลิต | Design: ... | KI: ... | เลขม้วน: ...]
  const textMatch = rawProb.match(/\[ข้อมูลผลิต\s*\|\s*Design:\s*(.*?)\s*\|\s*KI:\s*(.*?)\s*\|\s*เลขม้วน:\s*(.*?)\](?=\r?\n|$)/)
  if (textMatch) {
    if (!design && textMatch[1] && textMatch[1] !== '—') design = textMatch[1].trim()
    if (!hasVal(ki) && textMatch[2] && textMatch[2] !== '—') ki = textMatch[2].trim()
    if (!hasVal(roll) && textMatch[3] && textMatch[3] !== '—') roll = textMatch[3].trim()
    cleanProb = cleanProb.replace(/\[ข้อมูลผลิต\s*\|\s*Design:[^\r\n]*?\](?=\r?\n|$)\r?\n?/, '').trim()
  }

  return {
    ...row,
    repair_type: repair_type || (row.approved_by?.includes('งานง่าย') ? 'EASY' : 'COMPLEX'),
    Design: design,
    design: design,
    KI: ki,
    ki: ki,
    roll_no: roll,
    RollNo: roll,
    priority: priority,
    problem_cause: cause,
    ProblemCause: cause,
    ...(statusHistory.length > 0 ? { status_history: statusHistory } : {}),
    ...(interruptionLogs ? { interruption_logs: interruptionLogs } : {}),
    ...(grossDuration !== undefined && grossDuration !== null ? { gross_duration_hours: grossDuration } : {}),
    ...(sundayDuration !== undefined && sundayDuration !== null ? { sunday_duration_hours: sundayDuration } : {}),
    ...(lostDuration !== undefined && lostDuration !== null ? { lost_duration_hours: lostDuration } : {}),
    ...(netDuration !== undefined && netDuration !== null ? { net_working_hours: netDuration } : {}),
    problem_description: cleanProb || (rawProb.includes('<!--PROD:') ? '' : rawProb),
    raw_problem_description: preservedRawProb,
  }
}

/**
 * Collects every meta field that must survive a re-encode of the repair
 * description. Any writer that rebuilds the PROD tag (edit modal, quick status,
 * interruption pull, WO sync) must spread this so the completion durations and
 * interruption log are not silently erased.
 *
 * @param {object} record A raw or normalized repair record.
 * @returns {object} Encoder options for `encodeRepairProblemDescription`.
 */
export function buildRepairProblemDescriptionMeta(record = {}) {
  const norm = normalizeRepairRecord(record) || {}
  return {
    Design: norm.Design,
    KI: norm.KI,
    roll_no: norm.roll_no,
    priority: norm.priority,
    repair_type: norm.repair_type,
    problem_cause: norm.problem_cause,
    interruption_logs: norm.interruption_logs,
    gross_duration_hours: norm.gross_duration_hours,
    sunday_duration_hours: norm.sunday_duration_hours,
    lost_duration_hours: norm.lost_duration_hours,
    net_working_hours: norm.net_working_hours,
  }
}

/**
 * Builds the problem description with embedded metadata so that even if
 * Supabase lacks Design/KI/roll_no columns, the data is permanently preserved.
 */
export function encodeRepairProblemDescription(problemText, { Design, KI, roll_no, priority, repair_type, problem_cause, status_history, interruption_logs, gross_duration_hours, sunday_duration_hours, lost_duration_hours, net_working_hours } = {}) {
  const cleanText = String(problemText || '')
    .replace(/<!--PROD:\{.*?\}-->\n?/, '')
    .replace(/\[ข้อมูลผลิต\s*\|\s*Design:[^\r\n]*?\](?=\r?\n|$)\r?\n?/, '')
    .trim()

  const metaObj = {
    Design: Design || '',
    KI: hasVal(KI) ? KI : '',
    roll_no: hasVal(roll_no) ? roll_no : '',
    priority: priority || 'ปกติ',
    ...(repair_type ? { repair_type } : {}),
  }
  if (problem_cause) {
    metaObj.problem_cause = problem_cause
  }
  if (Array.isArray(status_history) && status_history.length > 0) {
    metaObj.status_history = status_history
  }
  if (Array.isArray(interruption_logs) && interruption_logs.length > 0) {
    metaObj.interruption_logs = interruption_logs
  }
  // `null` means "clear" (the key is simply not written); numbers persist so
  // completion durations survive on schemas without dedicated columns.
  for (const [key, value] of Object.entries({
    gross_duration_hours,
    sunday_duration_hours,
    lost_duration_hours,
    net_working_hours,
  })) {
    if (typeof value === 'number' && Number.isFinite(value)) metaObj[key] = value
  }

  const jsonTag = `<!--PROD:${JSON.stringify(metaObj)}-->`
  const textTag = (hasVal(Design) || hasVal(KI) || hasVal(roll_no))
    ? `[ข้อมูลผลิต | Design: ${Design || '—'} | KI: ${hasVal(KI) ? KI : '—'} | เลขม้วน: ${hasVal(roll_no) ? roll_no : '—'}]`
    : ''

  return [jsonTag, textTag, cleanText].filter(Boolean).join('\n\n')
}
