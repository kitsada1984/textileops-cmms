// src/modules/repair/repairDispatcher.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  dispatchNewRepairNotification,
  dispatchTechnicianAssignedNotification,
  dispatchRepairCompletedNotification,
} from './repairDispatcher.js'
import * as telegramUtils from '../../utils/telegram'
import * as lineUtils from '../../utils/line'

describe('RepairDispatcher Strict Single-Target Routing', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('SCENARIO 1 (EASY): dispatches only to technician (NEVER to supervisor)', async () => {
    const notifySupervisorSpy = vi.spyOn(telegramUtils, 'notifySupervisor').mockResolvedValue({ ok: true })
    const notifyLineNewRepairSpy = vi.spyOn(lineUtils, 'notifyLineNewRepair').mockResolvedValue({ ok: true })
    const notifyTechnicianSpy = vi.spyOn(telegramUtils, 'notifyTechnician').mockResolvedValue({ ok: true })
    const notifyLineTechnicianSpy = vi.spyOn(lineUtils, 'notifyLineTechnician').mockResolvedValue({ ok: true })

    const easyRecord = {
      id: 'r-easy-1',
      request_no: 'RR202611-0099',
      repair_type: 'EASY',
      machine_mc: 'MC-05',
      cylinder_serial: 'CYL-2026-99',
      technician_name: 'kitsada(ช่าง)',
      status: 'APPROVED',
      approved_by: 'ผู้แจ้งซ่อม (งานง่าย)',
    }

    await dispatchNewRepairNotification(easyRecord, null, true)

    // Verify supervisor was NOT notified
    expect(notifySupervisorSpy).not.toHaveBeenCalled()
    expect(notifyLineNewRepairSpy).not.toHaveBeenCalled()

    // Verify technician WAS notified
    expect(notifyTechnicianSpy).toHaveBeenCalledTimes(1)
    expect(notifyLineTechnicianSpy).toHaveBeenCalledTimes(1)
    expect(notifyLineTechnicianSpy).toHaveBeenCalledWith(easyRecord)
  })

  it('SCENARIO 2 (COMPLEX Step 1): dispatches only to supervisor (NEVER to technician)', async () => {
    const notifySupervisorSpy = vi.spyOn(telegramUtils, 'notifySupervisor').mockResolvedValue({ ok: true })
    const notifyLineNewRepairSpy = vi.spyOn(lineUtils, 'notifyLineNewRepair').mockResolvedValue({ ok: true })
    const notifyTechnicianSpy = vi.spyOn(telegramUtils, 'notifyTechnician').mockResolvedValue({ ok: true })
    const notifyLineTechnicianSpy = vi.spyOn(lineUtils, 'notifyLineTechnician').mockResolvedValue({ ok: true })

    const complexRecord = {
      id: 'r-complex-1',
      request_no: 'RR202611-0100',
      repair_type: 'COMPLEX',
      machine_mc: 'MC-12',
      cylinder_serial: 'CYL-2026-44',
      status: 'PENDING',
      technician_name: null,
    }

    await dispatchNewRepairNotification(complexRecord, null, false)

    // Verify supervisor WAS notified
    expect(notifySupervisorSpy).toHaveBeenCalledTimes(1)
    expect(notifyLineNewRepairSpy).toHaveBeenCalledTimes(1)

    // Verify technician was NOT notified
    expect(notifyTechnicianSpy).not.toHaveBeenCalled()
    expect(notifyLineTechnicianSpy).not.toHaveBeenCalled()
  })

  it('SCENARIO 3 (COMPLEX Step 2): dispatches assignment only to assigned technician', async () => {
    const notifySupervisorSpy = vi.spyOn(telegramUtils, 'notifySupervisor').mockResolvedValue({ ok: true })
    const notifyLineNewRepairSpy = vi.spyOn(lineUtils, 'notifyLineNewRepair').mockResolvedValue({ ok: true })
    const notifyTechnicianSpy = vi.spyOn(telegramUtils, 'notifyTechnician').mockResolvedValue({ ok: true })
    const notifyLineTechnicianSpy = vi.spyOn(lineUtils, 'notifyLineTechnician').mockResolvedValue({ ok: true })

    const approvedRecord = {
      id: 'r-complex-1',
      request_no: 'RR202611-0100',
      machine_mc: 'MC-12',
      cylinder_serial: 'CYL-2026-44',
      technician_name: 'kitsada(ช่าง)',
      status: 'APPROVED',
      approved_by: 'หัวหน้างาน',
    }

    await dispatchTechnicianAssignedNotification(approvedRecord)

    // Verify technician WAS notified
    expect(notifyTechnicianSpy).toHaveBeenCalledTimes(1)
    expect(notifyLineTechnicianSpy).toHaveBeenCalledTimes(1)
    expect(notifySupervisorSpy).not.toHaveBeenCalled()
    expect(notifyLineNewRepairSpy).not.toHaveBeenCalled()
  })
})
