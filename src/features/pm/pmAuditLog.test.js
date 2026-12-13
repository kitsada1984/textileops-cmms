import { describe, it, expect, vi } from 'vitest'
import { writePMAuditLog } from './pmHelpers'

describe('writePMAuditLog', () => {
  const base = {
    user: { username: 'admin' },
    actionType: 'EDIT_PLAN',
    serialOld: 'KI-1',
    oldRow: { Machine_KI: 'KI-1', Next_PM_Date: '2026-12-01' },
    newRow: { Machine_KI: 'KI-1', Next_PM_Date: '2027-01-01' },
  }

  it('writes the audit payload and reports success', async () => {
    const create = vi.fn().mockResolvedValue({})
    await expect(writePMAuditLog({ ...base, auditLogApi: { create } })).resolves.toBe(true)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      Module: 'PM',
      ActionType: 'UPDATE',
      RecordID: 'KI-1',
    }))
  })

  it('does not fail the save when the audit-log write fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const create = vi.fn().mockRejectedValue(new Error('audit table missing'))
    try {
      await expect(writePMAuditLog({ ...base, auditLogApi: { create } })).resolves.toBe(false)
      expect(warnSpy).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('skips the write when there is no record id', async () => {
    const create = vi.fn()
    await expect(writePMAuditLog({ ...base, serialOld: '', auditLogApi: { create } })).resolves.toBe(false)
    expect(create).not.toHaveBeenCalled()
  })
})
