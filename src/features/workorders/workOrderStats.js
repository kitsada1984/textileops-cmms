import { normalizeWorkOrderRow, getWorkOrderStatusMeta, isDeletedRecord, isKnownProblemCause } from './workOrderNormalize.js'
import { isSystemWorkOrder, calculateSlaPerformance, KpiSettingsAPI } from '../../api/entities'
import { calculateProblemCauseStats } from './WorkOrders.jsx'

// Pure stats computations moved verbatim out of the WorkOrders component
// (memo bodies and their nested helper) to meet the complexity gate.
// Params only, no component state, no side effects.

// Body of the `allJobs` memo.
export function normalizeAllJobs(rawJobs) {
  if (!Array.isArray(rawJobs)) return []
  return rawJobs
    .filter((r) => r && !isSystemWorkOrder(r))
    .map(normalizeWorkOrderRow)
}

function selectByDeleteVisibility(allJobs, showDeleted) {
  return allJobs.filter((j) => (showDeleted ? isDeletedRecord(j) : !isDeletedRecord(j)))
}

// Body of the `typeCounts` memo.
export function computeTypeCounts(allJobs, showDeleted) {
  const counts = { ALL: 0, REPAIR: 0, DESIGN: 0, PM: 0, SETUP: 0 }
  const relevant = selectByDeleteVisibility(allJobs, showDeleted)
  counts.ALL = relevant.length
  relevant.forEach((j) => {
    const t = (j.JobType || 'REPAIR').toUpperCase()
    if (counts[t] !== undefined) counts[t]++
    else counts.REPAIR++
  })
  return counts
}

// Body of the `statusCounts` memo.
export function computeStatusCounts(allJobs, showDeleted) {
  const counts = { ALL: 0, IN_PROGRESS: 0, WAITING_TECH: 0, WAITING_PARTS: 0, WAITING_SUMMARY: 0, WAITING_DYE_TEST: 0, COMPLETED: 0, CANCELLED: 0 }
  const relevant = selectByDeleteVisibility(allJobs, showDeleted)
  counts.ALL = relevant.length
  relevant.forEach((j) => {
    const meta = getWorkOrderStatusMeta(j.Status)
    if (counts[meta.value] !== undefined) counts[meta.value]++
  })
  return counts
}

// Body of the `causeCounts` memo.
export function computeCauseCounts(allJobs, showDeleted) {
  const counts = { ALL: 0, คน: 0, เครื่องจักร: 0, วัตถุดิบ: 0, UNSPECIFIED: 0 }
  const relevant = selectByDeleteVisibility(allJobs, showDeleted)
  counts.ALL = relevant.length
  relevant.forEach((j) => {
    const c = String(j?.ProblemCause || j?.problem_cause || '').trim()
    if (isKnownProblemCause(c)) {
      counts[c]++
    } else {
      counts.UNSPECIFIED++
    }
  })
  return counts
}

const KNOWN_KPI_JOB_TYPES = ['REPAIR', 'DESIGN', 'PM', 'SETUP']

// Nested `calcJobTypeKpi` from the `kpiStats` memo. Closure inputs
// (`activeNonDeleted`, `kpiTargets`) become explicit params; body verbatim.
export function calcJobTypeKpi(activeNonDeleted, typeKey, kpiTargets) {
  const jobsOfType = activeNonDeleted.filter((j) => {
    const norm = String(j?.JobType || 'REPAIR').trim().toUpperCase()
    const resolvedType = KNOWN_KPI_JOB_TYPES.includes(norm) ? norm : 'REPAIR'
    return resolvedType === typeKey
  })
  const targetDays = kpiTargets[typeKey] || 1.0
  const totalCount = jobsOfType.length

  let onTimeCount = 0
  let overdueCount = 0
  let slaEligibleCount = 0
  let totalHours = 0
  let countWithDuration = 0

  jobsOfType.forEach((j) => {
    const sla = calculateSlaPerformance(j, kpiTargets, 12)
    if (!sla.isCancelled) {
      slaEligibleCount += 1
      if (sla.isOnTime) onTimeCount += 1
      else overdueCount += 1
    }

    const durationVal = parseFloat(j.WorkingHoursDecimal || j.Duration || sla.netHoursDecimal) || 0
    if (durationVal > 0) {
      totalHours += durationVal
      countWithDuration += 1
    }
  })

  const rate = slaEligibleCount > 0 ? Math.round((onTimeCount / slaEligibleCount) * 100) : 0
  const avgHours = countWithDuration > 0 ? (totalHours / countWithDuration).toFixed(1) : '—'
  const avgDurationText = avgHours !== '—' ? `${avgHours} ชม.` : '—'

  return {
    total: totalCount,
    onTime: onTimeCount,
    overdue: overdueCount,
    slaEligible: slaEligibleCount,
    rate,
    avgDurationText,
    targetDays,
    targetHours: targetDays * 12,
  }
}

// Body of the `kpiStats` memo.
export function computeKpiStats(allJobs, kpiTargets) {
  const activeNonDeleted = allJobs.filter((j) => !isDeletedRecord(j))
  const total = activeNonDeleted.length
  const completed = activeNonDeleted.filter((j) => getWorkOrderStatusMeta(j.Status).isCompleted).length
  const cancelled = activeNonDeleted.filter((j) => getWorkOrderStatusMeta(j.Status).isCancelled).length
  const active = activeNonDeleted.filter((j) => {
    const m = getWorkOrderStatusMeta(j.Status)
    return !m.isCompleted && !m.isCancelled
  }).length

  const repairKpi = calcJobTypeKpi(activeNonDeleted, 'REPAIR', kpiTargets)
  const designKpi = calcJobTypeKpi(activeNonDeleted, 'DESIGN', kpiTargets)
  const pmKpi     = calcJobTypeKpi(activeNonDeleted, 'PM', kpiTargets)
  const setupKpi  = calcJobTypeKpi(activeNonDeleted, 'SETUP', kpiTargets)

  const totalOnTime = repairKpi.onTime + designKpi.onTime + pmKpi.onTime + setupKpi.onTime
  const totalSlaEligible = repairKpi.slaEligible + designKpi.slaEligible + pmKpi.slaEligible + setupKpi.slaEligible
  const overallRate = totalSlaEligible > 0 ? Math.round((totalOnTime / totalSlaEligible) * 100) : 0

  // Problem cause analytics calculation
  const causeStats = calculateProblemCauseStats(activeNonDeleted, kpiTargets)

  // User metrics
  const userMetricsMap = {}
  activeNonDeleted.forEach((j) => {
    const u = j.CreatedBy || j.CompletedBy || 'ช่างประจำกะ'
    userMetricsMap[u] = (userMetricsMap[u] || 0) + 1
  })

  return {
    total,
    active,
    completed,
    cancelled,
    overallRate,
    repair: repairKpi,
    design: designKpi,
    pm: pmKpi,
    setup: setupKpi,
    causeStats,
    userMetrics: Object.entries(userMetricsMap).map(([name, count]) => ({ name, count })),
    recentJobs: activeNonDeleted.slice(0, 5),
  }
}

export function normalizePositiveKpi(val, fallback = 1.0) {
  const parsed = parseFloat(val)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

// Was `const handleSaveKpiSettings = async () => {...}` in the component.
export async function saveKpiSettings({ draftKpi, setKpiTargets, setKpiModalOpen, toast, canEdit = true }) {
  if (!canEdit) {
    toast?.warning?.('ไม่มีสิทธิ์', 'บัญชีนี้ไม่สามารถแก้ไขเป้าหมาย KPI ได้')
    return
  }
  const normalizedKpi = {
    REPAIR: normalizePositiveKpi(draftKpi?.REPAIR, 1.0),
    DESIGN: normalizePositiveKpi(draftKpi?.DESIGN, 3.0),
    PM: normalizePositiveKpi(draftKpi?.PM, 2.0),
    SETUP: normalizePositiveKpi(draftKpi?.SETUP, 1.0),
  }
  try {
    await Promise.all([
      KpiSettingsAPI.upsertBy('Key', { Key: 'kpi_target_repair', Value: String(normalizedKpi.REPAIR) }),
      KpiSettingsAPI.upsertBy('Key', { Key: 'kpi_target_design', Value: String(normalizedKpi.DESIGN) }),
      KpiSettingsAPI.upsertBy('Key', { Key: 'kpi_target_pm',     Value: String(normalizedKpi.PM) }),
      KpiSettingsAPI.upsertBy('Key', { Key: 'kpi_target_setup',  Value: String(normalizedKpi.SETUP) }),
    ])
    try { localStorage.setItem('txops_kpi_targets', JSON.stringify(normalizedKpi)) } catch {}
    setKpiTargets({ ...normalizedKpi })
    toast.success?.('บันทึกเป้าหมาย KPI สำเร็จ', 'อัปเดตระบบคำนวณ SLA เรียบร้อย')
    setKpiModalOpen(false)
  } catch (err) {
    try { localStorage.setItem('txops_kpi_targets', JSON.stringify(normalizedKpi)) } catch {}
    setKpiTargets({ ...normalizedKpi })
    if (typeof toast?.warning === 'function') {
      toast.warning('บันทึกเป้าหมาย KPI บนเครื่องชั่วคราว (Local)', err?.message || 'ไม่สามารถบันทึกลงเซิร์ฟเวอร์ได้')
    } else {
      toast.success?.('บันทึกเป้าหมาย KPI เรียบร้อย (Local)', 'อัปเดตระบบคำนวณ SLA เรียบร้อย')
    }
    setKpiModalOpen(false)
  }
}
