import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import MachinePartsHistoryModal from './MachinePartsHistoryModal'

describe('MachinePartsHistoryModal badge & signed delta accuracy (OLD-6)', () => {
  it('renders distinct badges and correct signed quantities for RETURN, RECEIVE, SCRAP, and ISSUE', () => {
    const transactions = [
      {
        id: 'tx-return',
        TXN_Type: 'RETURN',
        MC: 'MC-01',
        Part_Code: 'SP-01',
        Part_Name_EN: 'Bolt',
        Qty_Change: 2,
        Unit: 'ตัว',
        created_date: '2026-12-01',
      },
      {
        id: 'tx-receive',
        TXN_Type: 'RECEIVE',
        MC: 'MC-01',
        Part_Code: 'SP-02',
        Part_Name_EN: 'Needle',
        Qty_Change: 5,
        Unit: 'เล่ม',
        created_date: '2026-12-02',
      },
      {
        id: 'tx-scrap',
        TXN_Type: 'SCRAP',
        MC: 'MC-01',
        Part_Code: 'SP-03',
        Part_Name_EN: 'Belt',
        Qty_Change: 1,
        Unit: 'เส้น',
        created_date: '2026-12-03',
      },
      {
        id: 'tx-issue',
        TXN_Type: 'ISSUE',
        MC: 'MC-01',
        Part_Code: 'SP-04',
        Part_Name_EN: 'Spring',
        Qty_Change: 3,
        Unit: 'ชิ้น',
        created_date: '2026-12-04',
      },
    ]

    render(
      <MachinePartsHistoryModal
        open={true}
        onClose={() => {}}
        machineCode="MC-01"
        transactions={transactions}
      />
    )

    expect(screen.getByText('รับคืน')).toBeInTheDocument()
    expect(screen.getByText('รับเข้า')).toBeInTheDocument()
    expect(screen.getByText('ตัดทิ้ง')).toBeInTheDocument()
    expect(screen.getByText(/\+2 ตัว/)).toBeInTheDocument()
    expect(screen.getByText(/\+5 เล่ม/)).toBeInTheDocument()
    expect(screen.getByText(/-1 เส้น/)).toBeInTheDocument()
    expect(screen.getByText(/-3 ชิ้น/)).toBeInTheDocument()
  })
})
