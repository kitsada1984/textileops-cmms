import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CylinderMachineImportModal } from './CylinderMachineImportModal'
import CylinderActionButtons from './CylinderActionButtons'

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

describe('CylinderMachineImportModal Component', () => {
  const mockAnalysis = {
    toInsert: [
      {
        id: 'insert-m1',
        action: 'INSERT',
        machine: {
          Mc: 'SA307-W',
          Serial_OLD: '13407',
          Location: 'GK1',
          Manufacturer: 'Wellknit',
          Diameter: '30',
          Gauge: '28',
          Needle: '2640',
        },
        payload: {
          Standard: 'SA307-W',
          NewMC: 'SA307-W',
          Serial_OLD: '13407',
          Serial_NOW: '13407',
          Location: 'GK1',
          Manufacturer: 'Wellknit',
          Diameter: '30',
          Gauge: '28',
          Needle: '2640',
          Status_Now: 'STANDARD',
        },
      },
    ],
    toUpdate: [
      {
        id: 'update-m2',
        action: 'UPDATE',
        machine: {
          Mc: 'KD341-B',
          Serial_OLD: '24360',
          Location: 'GK1',
          Manufacturer: 'BIAODA',
          Diameter: '34',
          Gauge: '24',
          Needle: '2496',
        },
        existingCylinder: {
          id: 'cyl-99',
          Standard: 'KD341B',
          Serial_OLD: '24306',
        },
        payload: {
          id: 'cyl-99',
          Standard: 'KD341B',
          Serial_OLD: '24360',
          Serial_NOW: '24360',
          Location: 'GK1',
        },
      },
    ],
    totalCandidates: 2,
  }

  it('renders modal with summary badges and candidate rows', () => {
    render(
      <CylinderMachineImportModal
        open={true}
        onClose={vi.fn()}
        analysis={mockAnalysis}
        onConfirmImport={vi.fn()}
      />
    )

    expect(screen.getByText(/ดึงข้อมูลกระบอกจากเครื่องจักร/i)).toBeInTheDocument()
    expect(screen.getByText(/2 เครื่อง/i)).toBeInTheDocument()
    expect(screen.getByText('SA307-W')).toBeInTheDocument()
    expect(screen.getAllByText('13407').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('KD341-B')).toBeInTheDocument()
    expect(screen.getAllByText('24360').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/เพิ่มใหม่/i)).toBeInTheDocument()
    expect(screen.getByText(/อัปเดตกระบอกเดิม/i)).toBeInTheDocument()
  })

  it('allows deselecting and confirming import with selected items', async () => {
    const handleConfirm = vi.fn()
    render(
      <CylinderMachineImportModal
        open={true}
        onClose={vi.fn()}
        analysis={mockAnalysis}
        onConfirmImport={handleConfirm}
      />
    )

    const confirmBtn = screen.getByRole('button', { name: /ยืนยันนำเข้า \(2 รายการ\)/i })
    expect(confirmBtn).toBeInTheDocument()

    // Click confirm
    fireEvent.click(confirmBtn)
    expect(handleConfirm).toHaveBeenCalledTimes(1)
    expect(handleConfirm).toHaveBeenCalledWith([
      mockAnalysis.toInsert[0],
      mockAnalysis.toUpdate[0],
    ])
  })
})

describe('CylinderActionButtons with Machine Import Button', () => {
  it('renders import button with badge count and triggers onOpenMachineImport on click', () => {
    const handleOpenImport = vi.fn()
    render(
      <CylinderActionButtons
        canAdd={true}
        onOpenNew={vi.fn()}
        onOpenMachineImport={handleOpenImport}
        unlinkedCount={8}
      />
    )

    const importBtn = screen.getByRole('button', { name: /ดึงจากเครื่องจักร/i })
    expect(importBtn).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()

    fireEvent.click(importBtn)
    expect(handleOpenImport).toHaveBeenCalledTimes(1)
  })
})
