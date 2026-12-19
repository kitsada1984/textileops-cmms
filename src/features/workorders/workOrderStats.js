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
    const t = String(j.JobType || 'REPAIR').trim().toUpperCase()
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

export function areKpiTargetsEqual(a, b) {
  return ['REPAIR', 'DESIGN', 'PM', 'SETUP'].every((key) => {
    const av = a?.[key]
    const bv = b?.[key]
    const an = typeof av === 'string' && av.trim() === '' ? NaN : Number(av)
    const bn = typeof bv === 'string' && bv.trim() === '' ? NaN : Number(bv)
    if (Number.isFinite(an) && Number.isFinite(bn)) return an === bn
    return String(av ?? '') === String(bv ?? '')
  })
}

// Was `const handleSaveKpiSettings = async () => {...}` in the component.
export async function saveKpiSettings({ draftKpi, expectedVersions = null, setKpiVersions = null, setKpiTargets, setKpiModalOpen, toast, canEdit = true }) {
  if (!canEdit) {
    toast?.warning?.('ไม่มีสิทธิ์', 'บัญชีนี้ไม่สามารถแก้ไขเป้าหมาย KPI ได้')
    return
  }
  const hasExpectedVersions = Boolean(
    expectedVersions && typeof expectedVersions === 'object' && !Array.isArray(expectedVersions)
  )
  const normalizedKpi = {
    REPAIR: normalizePositiveKpi(draftKpi?.REPAIR, 1.0),
    DESIGN: normalizePositiveKpi(draftKpi?.DESIGN, 3.0),
    PM: normalizePositiveKpi(draftKpi?.PM, 2.0),
    SETUP: normalizePositiveKpi(draftKpi?.SETUP, 1.0),
  }
  const kpiRows = [
    { key: 'kpi_target_repair', value: normalizedKpi.REPAIR },
    { key: 'kpi_target_design', value: normalizedKpi.DESIGN },
    { key: 'kpi_target_pm', value: normalizedKpi.PM },
    { key: 'kpi_target_setup', value: normalizedKpi.SETUP },
  ]
  const conflictError = () => Object.assign(
    new Error('เป้าหมาย KPI ถูกแก้ไขโดยผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง'),
    { code: 'KPI_SETTINGS_CONFLICT' }
  )
  let outcome = { ok: false }
  try {
    const existingRows = await KpiSettingsAPI.list()
    if (!Array.isArray(existingRows)) throw new Error('โหลดเป้าหมาย KPI ไม่สำเร็จ')
    const existingByKey = new Map(
      existingRows.map((row) => [String(row?.Key ?? row?.key ?? ''), row])
    )
    const settledRows = await Promise.allSettled(kpiRows.map(async ({ key, value }) => {
      const existing = existingByKey.get(key)
      const payload = { Key: key, Value: String(value) }
      const hasExpectedKey = hasExpectedVersions && Object.prototype.hasOwnProperty.call(expectedVersions, key)
      const expectedVersion = hasExpectedVersions ? expectedVersions[key] : existing?.updated_at
      if (!existing) {
        if (hasExpectedKey) throw conflictError()
        try {
          const created = await KpiSettingsAPI.create(payload)
          return { key, version: created?.updated_at || null }
        } catch (err) {
          if (/unique|duplicate|constraint/i.test(String(err?.message || err))) throw conflictError()
          throw err
        }
      }
      if (hasExpectedVersions && !hasExpectedKey) throw conflictError()
      const rowId = existing.id || existing._id
      if (!rowId) {
        const upserted = await KpiSettingsAPI.upsertBy('Key', payload)
        return { key, version: upserted?.updated_at || null }
      }
      if (expectedVersion && typeof KpiSettingsAPI.updateCas === 'function') {
        const updated = await KpiSettingsAPI.updateCas(rowId, payload, {
          expectedUpdatedAt: expectedVersion,
          conflictCode: 'KPI_SETTINGS_CONFLICT',
          conflictMessage: conflictError().message,
        })
        return { key, version: updated?.updated_at || null }
      } else if (hasExpectedKey && !expectedVersion && existing.updated_at) {
        throw conflictError()
      } else {
        const updated = await KpiSettingsAPI.update(rowId, payload)
        return { key, version: updated?.updated_at || null }
      }
    }))
    const savedRows = []
    const failedRows = []
    settledRows.forEach((outcome) => {
      if (outcome.status === 'fulfilled') savedRows.push(outcome.value)
      else failedRows.push(outcome.reason)
    })
    let resultVersions
    let hasResultVersions = false
    if (failedRows.length === 0 || savedRows.length > 0) {
      if (hasExpectedVersions) {
        const nextVersions = { ...expectedVersions }
        let hasUnknownSavedVersion = false
        savedRows.forEach(({ key, version }) => {
          nextVersions[key] = version || null
          if (!version) hasUnknownSavedVersion = true
        })
        resultVersions = hasUnknownSavedVersion ? null : nextVersions
      } else if (failedRows.length === 0) {
        const nextVersions = {}
        let hasAllVersions = true
        savedRows.forEach(({ key, version }) => {
          nextVersions[key] = version || null
          if (!version) hasAllVersions = false
        })
        resultVersions = hasAllVersions ? nextVersions : null
      } else {
        resultVersions = null
      }
      hasResultVersions = true
      if (typeof setKpiVersions === 'function') setKpiVersions(resultVersions)
    }
    if (failedRows.length > 0) {
      outcome = hasResultVersions ? { ok: false, versions: resultVersions } : { ok: false }
      const conflictFailure = failedRows.find((failure) => failure?.code === 'KPI_SETTINGS_CONFLICT')
      throw conflictFailure || failedRows[0]
    }
    try { localStorage.setItem('txops_kpi_targets', JSON.stringify(normalizedKpi)) } catch {}
    setKpiTargets({ ...normalizedKpi })
    toast.success?.('บันทึกเป้าหมาย KPI สำเร็จ', 'อัปเดตระบบคำนวณ SLA เรียบร้อย')
    setKpiModalOpen(false)
    outcome = hasResultVersions ? { ok: true, versions: resultVersions } : { ok: true }
    return outcome
  } catch (err) {
    const message =
      err?.message ||
      (err?.code === 'KPI_SETTINGS_CONFLICT'
        ? 'เป้าหมาย KPI ถูกแก้ไขโดยผู้ใช้อื่น กรุณาลองใหม่อีกครั้ง'
        : 'ไม่สามารถบันทึกเป้าหมาย KPI ได้')
    toast?.error?.('บันทึกเป้าหมาย KPI ไม่สำเร็จ', message)
    return outcome
  }
}
