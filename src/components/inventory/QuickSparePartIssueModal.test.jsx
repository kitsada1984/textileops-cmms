import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import QuickSparePartIssueModal from './QuickSparePartIssueModal'
import { SparePartAPI, StockTxnAPI, MachineAPI } from '../../api/entities'

vi.mock('../../api/entities', () => ({
  MachineAPI: {
    list: vi.fn().mockResolvedValue([{ MC: 'DA-301M' }, { MC: 'DB-345M' }]),
  },
  SparePartAPI: {
    update: vi.fn().mockResolvedValue({ id: 'sp-1', Stock_Qty: 0 }),
    updateStockCas: vi.fn(),
    get: vi.fn(),
  },
  StockTxnAPI: {
    create: vi.fn().mockResolvedValue({ id: 'txn-1', TXN_Type: 'ISSUE' }),
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'ช่างหนึ่ง' } }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  }),
}))

describe('QuickSparePartIssueModal', () => {
  const mockPart = {
    id: 'sp-1',
    Part_Code: 'SP-076',
    Part_Name_EN: 'มู่เล่(mayerแท้)',
    Location_Store: 'GMK3',
    Stock_Qty: 1,
    Unit: 'Pcs',
    Unit_Price: 500,
    Category: 'อะไหล่',
    Compatible_Machines: ['DA-301M'],
  }

  beforeEach(() => {
    vi.clearAllMocks()
    SparePartAPI.get.mockResolvedValue({ ...mockPart })
    SparePartAPI.updateStockCas.mockImplementation(async ({ id, expectedStock, nextStock, status, part }) => ({
      data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
      previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
      expectedStock,
      nextStock,
      retried: false,
    }))
  })

  it('renders part details and pre-fills machine and default qty', () => {
    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={vi.fn()}
        part={mockPart}
        onSuccess={vi.fn()}
      />
    )

    expect(screen.getByText('SP-076')).toBeInTheDocument()
    expect(screen.getByText('มู่เล่(mayerแท้)')).toBeInTheDocument()
    expect(screen.getByText(/คลัง: GMK3/)).toBeInTheDocument()
    expect(screen.getByDisplayValue('1')).toBeInTheDocument()
    expect(screen.getByDisplayValue('DA-301M')).toBeInTheDocument()
  })

  it('submits issue transaction and updates spare part stock', async () => {
    const handleSuccess = vi.fn()
    const handleClose = vi.fn()

    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={handleClose}
        part={mockPart}
        onSuccess={handleSuccess}
      />
    )

    const submitBtn = screen.getByText('ยืนยันการเบิกอะไหล่')
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sp-1',
          expectedStock: 1,
          nextStock: 0,
        })
      )
      expect(StockTxnAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          TXN_Type: 'ISSUE',
          Part_Code: 'SP-076',
          Qty_Change: 1,
          Qty_After: 0,
        })
      )
      expect(handleSuccess).toHaveBeenCalled()
      expect(handleClose).toHaveBeenCalled()
    })
  })

  it('dates the ledger note with the local day during the night shift', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T18:30:00Z')) // 01:30 Asia/Bangkok on 12-01
    try {
      render(
        <QuickSparePartIssueModal
          open={true}
          onClose={vi.fn()}
          part={mockPart}
          onSuccess={vi.fn()}
        />
      )

      fireEvent.click(screen.getByText('ยืนยันการเบิกอะไหล่'))

      await waitFor(() => {
        expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
          expect.objectContaining({
            txn: expect.objectContaining({ Note: expect.stringContaining('Date: 2026-12-01') }),
          })
        )
      })
      const casPayload = SparePartAPI.updateStockCas.mock.calls[0][0]
      expect(casPayload.txn.Note).not.toContain('Date: 2026-11-30')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not create a duplicate StockTxn when the D1 CAS applied the ledger atomically', async () => {
    SparePartAPI.updateStockCas.mockImplementationOnce(async ({ id, expectedStock, nextStock, status, part }) => ({
      data: { ...(part || {}), id, Stock_Qty: nextStock, Status: status },
      previousPart: { ...(part || {}), id, Stock_Qty: expectedStock },
      expectedStock,
      nextStock,
      txnApplied: true,
    }))

    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={vi.fn()}
        part={mockPart}
        onSuccess={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText('ยืนยันการเบิกอะไหล่'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          txn: expect.objectContaining({ TXN_Type: 'ISSUE' }),
        })
      )
    })
    expect(StockTxnAPI.create).not.toHaveBeenCalled()
  })

  it('prevents issuing more than available stock', () => {
    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={vi.fn()}
        part={mockPart}
        onSuccess={vi.fn()}
      />
    )

    const qtyInput = screen.getByPlaceholderText('ระบุจำนวน')
    fireEvent.change(qtyInput, { target: { value: '5' } })

    expect(screen.getByText(/ระบุเกินจำนวนคงเหลือ/)).toBeInTheDocument()
    const submitBtn = screen.getByRole('button', { name: /ยืนยันการเบิกอะไหล่/ })
    expect(submitBtn).toBeDisabled()
  })

  it('aborts and avoids overwriting if live server stock was depleted concurrently', async () => {
    SparePartAPI.get = vi.fn().mockResolvedValueOnce({ ...mockPart, Stock_Qty: 0 })

    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={vi.fn()}
        part={mockPart}
        onSuccess={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText('ยืนยันการเบิกอะไหล่'))

    await waitFor(() => {
      expect(SparePartAPI.get).toHaveBeenCalledWith('sp-1')
      expect(SparePartAPI.updateStockCas).not.toHaveBeenCalled()
      expect(StockTxnAPI.create).not.toHaveBeenCalled()
    })
  })

  it('rolls back SparePartAPI stock update when StockTxnAPI.create fails', async () => {
    SparePartAPI.get = vi.fn()
      .mockResolvedValueOnce({ ...mockPart, Stock_Qty: 5 })
      .mockResolvedValue({ ...mockPart, Stock_Qty: 4 })
    StockTxnAPI.create.mockRejectedValueOnce(new Error('D1 write error'))

    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={vi.fn()}
        part={{ ...mockPart, Stock_Qty: 5 }}
        onSuccess={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText('ยืนยันการเบิกอะไหล่'))

    await waitFor(() => {
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'sp-1',
          expectedStock: 5,
          nextStock: 4,
        })
      )
      // The rollback applies the inverse delta to the live row (4 -> 5)
      // instead of restoring the whole pre-write snapshot.
      expect(SparePartAPI.updateStockCas).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sp-1', expectedStock: 4, nextStock: 5 })
      )
      expect(SparePartAPI.update).not.toHaveBeenCalled()
    })
  })

  it('populates machine selector from D1 machines rows that only use lowercase Mc column', async () => {
    MachineAPI.list.mockResolvedValue([{ id: 'm-d1', Mc: 'D1-MC-88' }])
    render(
      <QuickSparePartIssueModal
        open={true}
        onClose={vi.fn()}
        part={{ ...mockPart, Compatible_Machines: [] }}
        onSuccess={vi.fn()}
      />
    )
    await waitFor(() => {
      expect(document.querySelector('option[value="D1-MC-88"]')).not.toBeNull()
    })
  })
})
