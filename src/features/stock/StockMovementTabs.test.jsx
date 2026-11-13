import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import StockMovement from './StockMovement'

vi.mock('../../api/entities', () => ({
  TXN_TYPE: ['ISSUE', 'RECEIVE', 'ADJUST'],
  StockTxnAPI: {
    list: vi.fn().mockResolvedValue([
      {
        id: 'tx-1',
        TXN_ID: 'SM-20261113-001',
        TXN_Type: 'RECEIVE',
        Part_Code: 'SP-076',
        Part_Name_EN: 'มู่เล่(mayerแท้)',
        Qty_Before: 0,
        Qty_Change: 1,
        Qty_After: 1,
        Unit: 'Pcs',
        Location_Store: 'GMK3',
        created_at: '2026-11-13T03:45:31.000Z',
      },
    ]),
  },
  SparePartAPI: {
    list: vi.fn().mockResolvedValue([
      {
        id: 'sp-1',
        Part_Code: 'SP-076',
        Part_Name_EN: 'มู่เล่(mayerแท้)',
        Location_Store: 'GMK3',
        Stock_Qty: 1,
        Unit: 'Pcs',
      },
    ]),
  },
  MachineAPI: {
    list: vi.fn().mockResolvedValue([]),
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => [],
}))

describe('StockMovement View Switching', () => {
  it('renders tabs and allows switching between transactions and inventory view', async () => {
    render(
      <MemoryRouter>
        <StockMovement />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText(/ประวัติเคลื่อนไหว/)).toBeInTheDocument()
      expect(screen.getByText(/สต๊อกพร้อมเบิก/)).toBeInTheDocument()
    })

    // Click inventory tab
    const inventoryTabBtn = screen.getByRole('button', { name: /สต๊อกพร้อมเบิก/i })
    fireEvent.click(inventoryTabBtn)

    await waitFor(() => {
      expect(screen.getAllByText(/พร้อมเบิก/)).toHaveLength(2)
      expect(screen.getByRole('button', { name: /เบิกอะไหล่/i })).toBeInTheDocument()
    })
  })
})
