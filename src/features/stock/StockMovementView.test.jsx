import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import StockMovement from './StockMovement'
import { SparePartAPI } from '../../api/entities'

// Characterization tests: lock StockMovement stats behavior before
// splitting presentational blocks out of the main component.

const {
  seedTxns,
  mockState,
  mockToast,
} = vi.hoisted(() => ({
  seedTxns: [
    { id: 't1', TXN_Type: 'RECEIVE', Part_Name: 'เข็ม S-01' },
    { id: 't2', TXN_Type: 'ISSUE', Part_Name: 'เข็ม D-01' },
    { id: 't3', TXN_Type: 'ADJUST', Part_Name: 'เข็ม J-01' },
  ],
  mockState: {
    txns: null,
    parts: [],
    save: vi.fn().mockResolvedValue({}),
    remove: vi.fn().mockResolvedValue({}),
    load: vi.fn().mockResolvedValue([]),
  },
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => ({
    data: api && api.__kind === 'sparepart' ? mockState.parts : (mockState.txns ?? seedTxns),
    loading: false,
    load: mockState.load,
    save: mockState.save,
    remove: mockState.remove,
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    SparePartAPI: {
      ...(orig.SparePartAPI || {}),
      __kind: 'sparepart',
      list: vi.fn().mockImplementation(() => Promise.resolve(mockState.parts)),
      update: vi.fn().mockImplementation((id, payload) => Promise.resolve({ id, ...payload })),
      create: vi.fn().mockImplementation((payload) => Promise.resolve({ id: 'sp-new', ...payload })),
    },
  }
})

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

describe('StockMovement characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.txns = null
    mockState.parts = []
    window.print = vi.fn()
    window.confirm = vi.fn().mockReturnValue(true)
  })

  it('shows stats summary computed from seeded transactions', async () => {
    render(<StockMovement />)
    await screen.findAllByText('รายการเคลื่อนไหวทั้งหมด')

    expect(screen.getAllByText('รายการเคลื่อนไหวทั้งหมด').length).toBeGreaterThan(0)
    expect(screen.getAllByText('รับเข้าสต๊อก (Receive)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('เบิกจ่ายสต๊อก (Issue)').length).toBeGreaterThan(0)
  })

  it('opens the add/edit modal from the add button', async () => {
    render(<StockMovement />)
    await screen.findAllByText('รายการเคลื่อนไหวทั้งหมด')

    fireEvent.click(screen.getByText('บันทึกเคลื่อนไหว'))

    expect(await screen.findAllByText(/บันทึกเคลื่อนไหวสต๊อก/)).not.toHaveLength(0)
  })

  it('reverses spare part stock when deleting a movement transaction', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 10, Min_Qty: 2 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-1',
        TXN_ID: 'SM-20261125-001',
        TXN_Type: 'ISSUE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 3,
      },
    ]

    render(<StockMovement />)
    const delBtn = await screen.findByTitle('ลบรายการ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(SparePartAPI.update).toHaveBeenCalledWith(
        'sp-1',
        expect.objectContaining({ Stock_Qty: 13, Status: 'IN_STOCK' })
      )
      expect(mockState.remove).toHaveBeenCalledWith('tx-del-1')
    })
  })

  it('blocks deletion of RECEIVE transaction when current stock is less than received amount', async () => {
    mockState.parts = [
      { id: 'sp-1', Part_Code: 'SP-001', Location_Store: 'Store', Stock_Qty: 2, Min_Qty: 1 },
    ]
    mockState.txns = [
      {
        id: 'tx-del-2',
        TXN_ID: 'SM-20261125-002',
        TXN_Type: 'RECEIVE',
        Part_ID: 'sp-1',
        Part_Code: 'SP-001',
        Location_Store: 'Store',
        Qty_Change: 5,
      },
    ]

    render(<StockMovement />)
    const delBtn = await screen.findByTitle('ลบรายการ')
    fireEvent.click(delBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
      expect(SparePartAPI.update).not.toHaveBeenCalled()
      expect(mockState.remove).not.toHaveBeenCalled()
    })
  })
})
