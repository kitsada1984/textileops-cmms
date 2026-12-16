import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import MonthEndStockAuditModal from './MonthEndStockAuditModal'
import { SparePartAPI, StockTxnAPI } from '../../api/entities'

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('../../api/entities', () => ({
  MachineAPI: {
    list: vi.fn().mockResolvedValue([{ MC: 'DA-301M' }]),
  },
  SparePartAPI: {
    get: vi.fn(),
    update: vi.fn().mockImplementation((id, payload) => Promise.resolve({ id, ...payload })),
    updateStockCas: undefined,
  },
  StockTxnAPI: {
    create: vi.fn().mockResolvedValue({ id: 'txn-audit' }),
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Auditor A' } }),
}))

vi.mock('../ui/Toast', () => ({
  useToast: () => mockToast,
}))

describe('MonthEndStockAuditModal', () => {
  const parts = [
    {
      id: 'sp-1',
      Part_Code: 'SP-001',
      Part_Name_EN: 'Bearing 6204',
      Unit: 'ตลับ',
      Unit_Price: 100,
      Stock_Qty: 10,
      Min_Qty: 3,
      Location_Store: 'Store',
    },
    {
      id: 'sp-2',
      Part_Code: 'SP-002',
      Part_Name_EN: 'Belt 5M',
      Unit: 'เส้น',
      Unit_Price: 200,
      Stock_Qty: 5,
      Min_Qty: 2,
      Location_Store: 'GMK3',
    },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.get.mockImplementation((id) => Promise.resolve(parts.find((p) => p.id === id)))
  })

  it('tracks counted discrepancies, reveals resolution selector, and reconciles batch changes', async () => {
    const onSuccess = vi.fn()
    render(
      <MonthEndStockAuditModal
        open={true}
        onClose={vi.fn()}
        parts={parts}
        onSuccess={onSuccess}
      />
    )

    // SP-001 counted short (10 -> 7)
    const countInput1 = screen.getByLabelText('นับจริง SP-001')
    fireEvent.change(countInput1, { target: { value: '7' } })

    const strategySelect1 = screen.getByLabelText('วิธีจัดการ SP-001')
    fireEvent.change(strategySelect1, { target: { value: 'UNRECORDED_ISSUE' } })
    fireEvent.change(screen.getByPlaceholderText('เช่น DA-301M'), { target: { value: 'DA-301M' } })

    // SP-002 matches system (5 -> 5)
    fireEvent.change(screen.getByLabelText('นับจริง SP-002'), { target: { value: '5' } })

    // Commit shows only 1 discrepant item
    const commitBtn = screen.getByRole('button', { name: /บันทึกปรับยอดสิ้นเดือน \(1 รายการไม่ตรง\)/ })
    fireEvent.click(commitBtn)

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledTimes(1)
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 7 })
      )
      expect(StockTxnAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          TXN_Type: 'ISSUE',
          Part_Code: 'SP-001',
          Qty_Before: 10,
          Qty_Change: 3,
          Qty_After: 7,
          MC: 'DA-301M',
          Reference_Type: 'AUDIT',
        })
      )
      expect(onSuccess).toHaveBeenCalled()
    })
  })

  it('A-29: commits stock and StockTxn atomically when updateStockCas is available', async () => {
    SparePartAPI.updateStockCas = vi.fn().mockResolvedValue({
      data: { id: 'sp-1', Stock_Qty: 7 },
      previousPart: { ...parts[0] },
    })
    try {
      render(
        <MonthEndStockAuditModal
          open={true}
          onClose={vi.fn()}
          parts={parts}
        />
      )

      fireEvent.change(screen.getByLabelText('นับจริง SP-001'), { target: { value: '7' } })
      fireEvent.click(screen.getByRole('button', { name: /บันทึกปรับยอดสิ้นเดือน \(1 รายการไม่ตรง\)/ }))

      await waitFor(() => {
        expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'sp-1',
            expectedStock: 10,
            nextStock: 7,
            fields: {},
            txn: expect.objectContaining({ TXN_Type: 'ADJUST' }),
          })
        )
      })
      expect(StockTxnAPI.create).not.toHaveBeenCalled()
      expect(SparePartAPI.update).not.toHaveBeenCalled()
    } finally {
      SparePartAPI.updateStockCas = undefined
    }
  })

  it('includes legacy warehouse values with trailing spaces when the trimmed filter is selected', () => {
    const legacyParts = [
      { id: 'sp-7', Part_Code: 'SP-007', Part_Name_EN: 'ตัวล๊อคแกนม้วนผ้า', Stock_Qty: 20, Min_Qty: 0, Location_Store: 'Store ' },
      { id: 'sp-8', Part_Code: 'SP-008', Part_Name_EN: 'Belt', Stock_Qty: 5, Location_Store: 'GMK3' },
      { id: 'sp-9', Part_Code: 'SP-009', Part_Name_EN: 'Blade', Stock_Qty: 1, Location_Store: 'Store' },
    ]

    render(<MonthEndStockAuditModal open={true} onClose={vi.fn()} parts={legacyParts} />)

    fireEvent.change(screen.getByLabelText('กรองตามคลัง'), { target: { value: 'Store' } })

    expect(screen.getByLabelText('นับจริง SP-007')).toBeInTheDocument()
    expect(screen.getByLabelText('นับจริง SP-009')).toBeInTheDocument()
    expect(screen.queryByLabelText('นับจริง SP-008')).toBeNull()

    fireEvent.change(screen.getByLabelText('กรองตามคลัง'), { target: { value: 'GMK3' } })

    expect(screen.getByLabelText('นับจริง SP-008')).toBeInTheDocument()
    expect(screen.queryByLabelText('นับจริง SP-007')).toBeNull()
    expect(screen.queryByLabelText('นับจริง SP-009')).toBeNull()
  })
})
