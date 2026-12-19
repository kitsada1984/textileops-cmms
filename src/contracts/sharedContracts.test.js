import { describe, it, expect, vi } from 'vitest'
import { isWorkOrderLinkedToRepair, syncRepairWorkOrderRecord } from '../modules/repair/repairLifecycle.js'
import { computeStatusDurations } from '../modules/repair/statusHistory.js'
import { buildQuickReceivePayload, doesPOItemMatchSelectedCode, isPOItemFullyApplied, appendPOMetaToNote } from '../features/purchasing/purchaseOrderUtils.jsx'
import { buildEditJobPayload } from '../features/workorders/workOrderEdit.js'
import { calculateRepairDaysDuration } from '../features/workorders/RepairRequests.jsx'
import { shouldOverrideLastPMWithCenterCheck } from '../features/pm/pmHelpers.jsx'
import { findMatchingCylinderBySerial, sortCylindersActiveFirst } from '../utils/needleConditionSync.js'
import { isActiveTechnician, requiresRepairApprovalPermission, resolveRepairRequestEffectiveStatus } from '../features/workorders/workOrderNormalize.js'
import { summarizeMachineParts } from '../utils/stockMovementMC.js'
import { resolveLiveAuthUser } from '../../functions/api/_auth.js'
import { mergeNeedleLogExtras, TechnicianAPI } from '../api/entities.js'

describe('Shared Cross-Module Anti-Regression Contracts', () => {
  it('1. Signature & Parameter Shape Contracts: isWorkOrderLinkedToRepair & buildQuickReceivePayload', () => {
    const wo = { id: 55, WO_ID: 'WO-RR202609-0001' }
    // Wrong keys ({ id, request_no }) must not accidentally satisfy { reqNo, reqId }
    expect(isWorkOrderLinkedToRepair(wo, { id: 10, request_no: 'RR202609-0001' })).toBe(false)
    expect(isWorkOrderLinkedToRepair(wo, { reqNo: 'RR202609-0001', reqId: 10 })).toBe(true)

    const po = {
      id: 'po-1',
      Status: 'ORDERED',
      Location_Store: 'GMK1',
      Items: [{ Part_Code: 'SP-1', Qty: 5 }],
      Note: appendPOMetaToNote('', { appliedItems: JSON.stringify({ 'SP-1::GMK1': 3 }) }),
    }
    expect(isPOItemFullyApplied({ 'SP-1::GMK1': 3 }, { Part_Code: 'SP-1', Qty: 5 }, po)).toBe(false)
    expect(isPOItemFullyApplied({ 'SP-1::GMK1': 5 }, { Part_Code: 'SP-1', Qty: 5 }, po)).toBe(true)
    const nextPo = buildQuickReceivePayload({ po, receivedDate: '2026-12-06', selectedItemCodes: [] })
    expect(nextPo.Status).toBe('ORDERED')
  })

  it('2. Dual-Key & NaN-Free Contracts: ProblemCause, calculateRepairDaysDuration & summarizeMachineParts', () => {
    const payload = buildEditJobPayload({
      editJob: { id: 'w1', Job_ID: 'J-1', Status: 'IN_PROGRESS', ProblemCause: '', problem_cause: 'คน', Details: 'ok' },
      editTechs: [],
      user: { username: 'admin' },
    })
    expect(payload.ProblemCause).toBe('')
    expect(payload.problem_cause).toBe('')

    expect(calculateRepairDaysDuration({ created_at: 'not-a-date', status: 'IN_PROGRESS' })).toBe('0 วัน')
    const sum = summarizeMachineParts([{ Part_Code: 'SP-1', Qty_Change: 'invalid', Unit_Price: '-' }])
    expect(Number.isNaN(sum.totalQty)).toBe(false)
    expect(Number.isNaN(sum.totalCost)).toBe(false)
  })

  it('3. Concurrency, Monotonic Dates & Reopen Metrics Contracts', async () => {
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-15', '2026-05-01')).toBe(false)
    expect(shouldOverrideLastPMWithCenterCheck('2026-11-15', '2026-11-20')).toBe(true)

    const durations = computeStatusDurations(
      { status: 'CANCELLED', created_at: '2026-01-01T08:00:00Z', updated_at: '2026-01-01T09:00:00Z' },
      { currentStatus: 'CANCELLED', fallbackStartIso: '2026-01-01T08:00:00Z', nowIso: '2026-05-01T08:00:00Z' }
    )
    expect(durations[0].ms).toBe(3600000)

    const existingWo = {
      id: 50,
      WO_ID: 'WO-RR-10',
      Status: 'COMPLETED',
      Comment: JSON.stringify({
        request_no: 'RR-10',
        net_working_hours: 12,
        _wo_meta: { net_working_hours: 12, cancellation_reason: 'old' },
      }),
    }
    const updateSpy = vi.fn(async (id, payload) => ({ id, ...payload }))
    const syncRes = await syncRepairWorkOrderRecord(
      { id: 10, request_no: 'RR-10', status: 'IN_PROGRESS', machine_mc: 'MC-1' },
      { workOrderApi: { list: async () => [existingWo], update: updateSpy } }
    )
    expect(syncRes.action).toBe('updated')
    const meta = JSON.parse(updateSpy.mock.calls[0][1].Comment)
    expect(meta.net_working_hours).toBeUndefined()
    expect(meta._wo_meta).toBeUndefined()

    let techs = [{ id: 'TECH-002', Technician_ID: 'TECH-002', Name: 'B' }]
    const listSpy = vi.spyOn(TechnicianAPI, 'list')
    const saveSpy = vi.spyOn(TechnicianAPI, 'saveAll')
    try {
      listSpy.mockImplementation(async () => [...techs])
      saveSpy.mockImplementation(async (next) => { techs = next })
      const created = await TechnicianAPI.create({ Name: 'C' })
      expect(created.id).toBe('TECH-003')
    } finally {
      listSpy.mockRestore()
      saveSpy.mockRestore()
    }
  })

  it('3b. Technician mutations abort without saving when the registry read fails', async () => {
    const listSpy = vi.spyOn(TechnicianAPI, 'list')
    const saveSpy = vi.spyOn(TechnicianAPI, 'saveAll')
    try {
      listSpy.mockRejectedValue(
        Object.assign(new Error('ไม่สามารถอ่านทะเบียนช่างได้'), { code: 'TECH_REGISTRY_UNAVAILABLE' })
      )
      saveSpy.mockClear()

      await expect(TechnicianAPI.create({ Name: 'X' })).rejects.toMatchObject({ code: 'TECH_REGISTRY_UNAVAILABLE' })
      await expect(TechnicianAPI.update('TECH-002', { Name: 'Y' })).rejects.toMatchObject({ code: 'TECH_REGISTRY_UNAVAILABLE' })
      await expect(TechnicianAPI.delete('TECH-002')).rejects.toMatchObject({ code: 'TECH_REGISTRY_UNAVAILABLE' })
      expect(saveSpy).not.toHaveBeenCalled()
    } finally {
      listSpy.mockRestore()
      saveSpy.mockRestore()
    }
  })

  it('3c. Technician mutations retry once against a fresh registry version on a CAS conflict', async () => {
    const listSpy = vi.spyOn(TechnicianAPI, 'list')
    const saveSpy = vi.spyOn(TechnicianAPI, 'saveAll')
    try {
      listSpy
        .mockResolvedValueOnce({ value: [{ id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'A' }], updatedAt: 'U1' })
        .mockResolvedValueOnce({
          value: [
            { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'A' },
            { id: 'TECH-005', Technician_ID: 'TECH-005', Name: 'E' },
          ],
          updatedAt: 'U2',
        })
      saveSpy
        .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'TECH_REGISTRY_CONFLICT' }))
        .mockResolvedValueOnce(undefined)

      const created = await TechnicianAPI.create({ Name: 'C' })

      expect(saveSpy).toHaveBeenCalledTimes(2)
      expect(saveSpy.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
      expect(saveSpy.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U2' })
      // The first attempt used the stale list; the retry re-derived the next id
      // from the freshly read snapshot (max TECH-005 -> TECH-006).
      expect(saveSpy.mock.calls[0][0].map((t) => t.id)).toEqual(['TECH-001', 'TECH-002'])
      expect(saveSpy.mock.calls[1][0].map((t) => t.id)).toEqual(['TECH-001', 'TECH-005', 'TECH-006'])
      expect(created.id).toBe('TECH-006')
    } finally {
      listSpy.mockRestore()
      saveSpy.mockRestore()
    }
  })

  it('4. Live Auth Role & Inactive User Contract: resolveLiveAuthUser', async () => {
    const dbActive = {
      prepare: () => ({ bind: () => ({ first: async () => ({ role: 'admin', status: 'active' }) }) }),
    }
    const resolved = await resolveLiveAuthUser(dbActive, { uid: 'u1', role: 'viewer' })
    expect(resolved.role).toBe('admin')

    const dbInactive = {
      prepare: () => ({ bind: () => ({ first: async () => ({ role: 'admin', status: 'inactive' }) }) }),
    }
    const blocked = await resolveLiveAuthUser(dbInactive, { uid: 'u1', role: 'admin' })
    expect(blocked._inactive).toBe(true)
  })

  it('5. Active-First Normalized Cylinder Lookup Contract: findMatchingCylinderBySerial & sortCylindersActiveFirst', () => {
    const cylinders = [
      { id: 'c-old', Serial_NOW: 'SN-202', Machine_Ref: 'Spare-1', Status_Now: 'SWAPPED' },
      { id: 'c-active', Serial_OLD: 'SN-202', Machine_Ref: 'In-use-GMK2', Status_Now: 'IN_USE' },
    ]
    const ordered = sortCylindersActiveFirst(cylinders)
    expect(ordered[0].id).toBe('c-active')
    expect(findMatchingCylinderBySerial(cylinders, ' sn - 202 ')?.id).toBe('c-active')
    expect(findMatchingCylinderBySerial(cylinders, ' sn-202 ')?.id).toBe('c-active')
    expect(findMatchingCylinderBySerial(cylinders, '')).toBeNull()

    expect(resolveRepairRequestEffectiveStatus({ nextStatus: 'IN_PROGRESS', previousStatus: 'PENDING', technicians: '' })).toBe('WAITING_TECH')
    expect(resolveRepairRequestEffectiveStatus({ nextStatus: 'IN_PROGRESS', previousStatus: 'PENDING', technicians: 'ช่าง A' })).toBe('IN_PROGRESS')
    expect(resolveRepairRequestEffectiveStatus({ nextStatus: 'WAITING_TECH', previousStatus: 'IN_PROGRESS', technicians: 'ช่าง A' })).toBe('WAITING_TECH')
    expect(resolveRepairRequestEffectiveStatus({ nextStatus: 'WAITING_TECH', previousStatus: 'WAITING_TECH', technicians: 'ช่าง A', previousTechnicians: 'ช่าง A' })).toBe('WAITING_TECH')
    expect(resolveRepairRequestEffectiveStatus({ nextStatus: 'WAITING_TECH', previousStatus: 'WAITING_TECH', technicians: 'ช่าง A', previousTechnicians: '' })).toBe('IN_PROGRESS')
    expect(resolveRepairRequestEffectiveStatus({ nextStatus: 'REJECTED', previousStatus: 'PENDING', technicians: '' })).toBe('REJECTED')
    expect(requiresRepairApprovalPermission({ previousStatus: 'APPROVED', nextStatus: 'PENDING' })).toBe(true)
    expect(requiresRepairApprovalPermission({ previousStatus: 'IN_PROGRESS', nextStatus: 'PENDING' })).toBe(true)
    expect(requiresRepairApprovalPermission({ previousStatus: 'IN_PROGRESS', nextStatus: 'WAITING_PARTS' })).toBe(false)
    expect(requiresRepairApprovalPermission({ previousStatus: 'PENDING', nextStatus: 'APPROVED' })).toBe(true)
    expect(requiresRepairApprovalPermission({ previousStatus: 'PENDING', nextStatus: 'APPROVED', isEasyAutoApprove: true })).toBe(false)
    expect(requiresRepairApprovalPermission({ previousStatus: 'รออนุมัติ', nextStatus: 'APPROVED' })).toBe(true)
    expect(requiresRepairApprovalPermission({ previousStatus: 'กำลังทำ', nextStatus: 'รออนุมัติ' })).toBe(true)

    expect(isActiveTechnician({ Name: 'A', Status: 'INACTIVE' })).toBe(false)
    expect(isActiveTechnician({ Name: 'B', Status: 'ACTIVE' })).toBe(true)
    const entries = [
      { applyKey: 'BOLT', code: 'BOLT' },
      { applyKey: 'BOLT::GMK1', code: 'BOLT' },
    ]
    expect(doesPOItemMatchSelectedCode(entries[1], entries, new Set(['BOLT']))).toBe(false)
    const mergedLog = mergeNeedleLogExtras({ id: 'L1' }, { id: 'L1', Movement_Type: 'SPARE_ISSUE', Shift: 'กะเช้า' })
    expect(mergedLog.movementType).toBe('SPARE_ISSUE')
    expect(mergedLog.shift).toBe('กะเช้า')
  })
})
