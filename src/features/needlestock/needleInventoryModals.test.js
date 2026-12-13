import { describe, it, expect, vi } from 'vitest'
import { recordOpeningStockLog } from './needleInventoryModals'

describe('recordOpeningStockLog', () => {
  const newSet = { setId: 'SET-NEW-01', grade: 'เกรด A', conditionDetail: 'ใหม่', quantity: 5 }

  it('prepends the opening ledger row on success', async () => {
    const setHistoryLogs = vi.fn()
    const needleHistoryApi = { create: vi.fn().mockResolvedValue({}) }

    const log = await recordOpeningStockLog({
      newSet,
      user: { full_name: 'ผู้ดูแล' },
      needleHistoryApi,
      setHistoryLogs,
      toast: { warning: vi.fn() },
    })

    expect(log).toMatchObject({ setId: 'SET-NEW-01', qtyChange: 5, balanceAfter: 5 })
    expect(needleHistoryApi.create).toHaveBeenCalledWith(expect.objectContaining({ setId: 'SET-NEW-01' }))
    expect(setHistoryLogs).toHaveBeenCalled()
  })

  it('warns instead of silently dropping the opening row when the ledger write fails', async () => {
    const setHistoryLogs = vi.fn()
    const warning = vi.fn()
    const needleHistoryApi = { create: vi.fn().mockRejectedValue(new Error('quota exceeded')) }

    const log = await recordOpeningStockLog({
      newSet,
      user: null,
      needleHistoryApi,
      setHistoryLogs,
      toast: { warning },
    })

    expect(log).toBeNull()
    expect(setHistoryLogs).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith(
      'บันทึกประวัติรับเข้าตั้งต้นไม่สำเร็จ',
      expect.stringContaining('ledger')
    )
  })

  it('does not write a row for a zero opening quantity', async () => {
    const needleHistoryApi = { create: vi.fn() }
    const log = await recordOpeningStockLog({
      newSet: { ...newSet, quantity: 0 },
      needleHistoryApi,
      setHistoryLogs: vi.fn(),
      toast: { warning: vi.fn() },
    })
    expect(log).toBeNull()
    expect(needleHistoryApi.create).not.toHaveBeenCalled()
  })
})
