import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CylinderCard } from './cylinderParts.jsx'

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  useWebBuilderColumn: () => ({ columns: [] }),
}))

const MOUNTED_CYLINDER = {
  id: 'cyl-101',
  NewMC: 'DA-306M',
  Serial_NOW: 'M1524211(DAM)',
  Serial_OLD: '66936',
  Location: 'GK3',
  Machine_Ref: 'In-use-GMK3',
  Type: 'D',
  Manufacturer: 'Mayer',
  Diameter: '30',
  Gauge: '28',
  Needle: '2640',
  Feeder: '96',
}

describe('CylinderCard swapped display (NewMC at top-left, Serial_NOW in specs)', () => {
  it('shows NewMC at top-left, SN: Serial_NOW in specs, and keeps top-right display untouched', () => {
    const onDetail = vi.fn()
    const onPdf = vi.fn()
    const onEdit = vi.fn()
    const onDelete = vi.fn()

    render(
      <CylinderCard
        c={MOUNTED_CYLINDER}
        canEdit
        canDelete
        onDetail={onDetail}
        onPdf={onPdf}
        onQr={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
        onPreviewImage={vi.fn()}
        onHistory={vi.fn()}
        onPrintTag={vi.fn()}
        onPrintMachineTag={vi.fn()}
      />
    )

    // 1. Top-left headline shows current machine (NewMC) without "Mc:" prefix
    const topMc = screen.getByText('DA-306M')
    expect(topMc.className).toContain('text-blue-600')
    expect(screen.queryByText(/Mc: DA-306M/)).not.toBeInTheDocument()

    // 2. Specs row displays SN: <Serial_NOW>
    expect(screen.getByText('SN: M1524211(DAM)')).toBeInTheDocument()

    // 3. Top-right display keeps original untouched behavior
    expect(screen.getByText('In-use-GMK3')).toBeInTheDocument()
    expect(screen.getByText('M1524211(DAM)')).toBeInTheDocument()
    expect(screen.getByText('OLD: 66936')).toBeInTheDocument()

    // 4. Existing interaction callbacks receive untouched raw cylinder object/id
    fireEvent.click(topMc)
    expect(onDetail).toHaveBeenCalledWith(MOUNTED_CYLINDER)

    fireEvent.click(screen.getByTitle('พิมพ์ PDF'))
    expect(onPdf).toHaveBeenCalledWith(MOUNTED_CYLINDER)

    fireEvent.click(screen.getByTitle('แก้ไข'))
    expect(onEdit).toHaveBeenCalledWith(MOUNTED_CYLINDER)

    fireEvent.click(screen.getByTitle('ลบ'))
    expect(onDelete).toHaveBeenCalledWith('cyl-101')
  })

  it('shows muted fallback "ไม่มีเครื่อง" when NewMC is empty and keeps SN + StatusBadge intact', () => {
    const spareCylinder = {
      ...MOUNTED_CYLINDER,
      id: 'cyl-spare',
      NewMC: '   ',
      Serial_NOW: 'A1100551',
      Serial_OLD: 'A1100551',
      Machine_Ref: 'Spare-GMK1',
    }

    render(
      <CylinderCard
        c={spareCylinder}
        canEdit={false}
        canDelete={false}
        onDetail={vi.fn()}
        onPdf={vi.fn()}
        onQr={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onPreviewImage={vi.fn()}
      />
    )

    const fallbackEl = screen.getByText('ไม่มีเครื่อง')
    expect(fallbackEl.className).toContain('text-slate-400')
    expect(fallbackEl.className).toContain('italic')

    expect(screen.getByText('SN: A1100551')).toBeInTheDocument()
    expect(screen.getByText('Spare-GMK1')).toBeInTheDocument()
    // When Serial_OLD === Serial_NOW, top-right still displays STANDARD status badge
    expect(screen.getByText('มาตรฐาน')).toBeInTheDocument()
  })
})
