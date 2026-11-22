import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import NeedleCondition from './NeedleCondition'

// Characterization tests: lock NeedleCondition stats behavior before
// splitting presentational blocks out of the main component.

const seedInspections = [
  {
    id: 'nc-1',
    serial: 'SN-001',
    machine_mc: 'MC-01',
    status: 'สึกเล็กน้อย',
    inspection_date: '2026-10-20',
    images: ['https://example.com/nc1.jpg'],
  },
  {
    id: 'nc-2',
    serial: 'SN-002',
    machine_mc: 'MC-02',
    status: 'สึกมาก(ควรเปลี่ยน)',
    inspection_date: '2026-10-21',
  },
]

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    NeedleConditionAPI: {
      ...(orig.NeedleConditionAPI || {}),
      list: async () => seedInspections,
    },
    CylinderAPI: {
      ...(orig.CylinderAPI || {}),
      list: async () => [],
    },
    MachineAPI: {
      ...(orig.MachineAPI || {}),
      list: async () => [],
    },
  }
})

describe('NeedleCondition characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows stats summary computed from seeded inspections', async () => {
    render(<NeedleCondition />)

    expect(await screen.findAllByText('ตรวจสภาพเข็มแล้ว')).not.toHaveLength(0)
    expect(screen.getAllByText('สึกเล็กน้อย').length).toBeGreaterThan(0)
    expect(screen.getAllByText('สึกมาก (ควรเปลี่ยน)').length).toBeGreaterThan(0)
  })

  it('lists seeded inspection rows in the data table', async () => {
    render(<NeedleCondition />)

    expect(await screen.findAllByText('SN-001')).not.toHaveLength(0)
    expect(screen.getAllByText('SN-002').length).toBeGreaterThan(0)
    expect(screen.getAllByText('ซีเรียล (Serial)').length).toBeGreaterThan(0)
  })

  it('renders top action buttons row directly below sub-tab menu', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    const actionRow = screen.getByTestId('needle-condition-action-buttons-row')
    expect(actionRow).toBeInTheDocument()
    expect(screen.getByText('สแกน QR บันทึกสภาพเข็ม')).toBeInTheDocument()
    expect(screen.getByText('เพิ่มข้อมูล')).toBeInTheDocument()
    expect(screen.getByTitle('รีเฟรชข้อมูล')).toBeInTheDocument()
  })

  it('opens the entry form modal from the toolbar button', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))

    expect(await screen.findAllByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)).not.toHaveLength(0)
    expect(screen.getAllByText('ยกเลิก').length).toBeGreaterThan(0)
  })

  it('opens the history drawer from the row history button', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    fireEvent.click(screen.getAllByTitle('ดูประวัติการตรวจสภาพเข็มย้อนหลัง')[0])

    expect(await screen.findAllByText(/ประวัติการตรวจสภาพเข็มย้อนหลัง \(SN-001\)/)).not.toHaveLength(0)
  })

  it('opens the detail drawer on row click', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    fireEvent.click(screen.getAllByText('SN-001')[0])

    expect(await screen.findAllByText('สภาพเข็ม: SN-001')).not.toHaveLength(0)
  })

  it('opens the pdf preview modal from the row pdf button', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    fireEvent.click(screen.getAllByTitle('ดูเอกสาร PDF และพิมพ์รายงานสภาพเข็ม')[0])

    expect(await screen.findAllByText(/พิมพ์เอกสาร \/ บันทึก PDF/)).not.toHaveLength(0)
  })

  it('opens the image preview modal from the row thumbnail', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    fireEvent.click(await screen.findByAltText('สภาพเข็ม SN-001'))

    expect(await screen.findAllByText(/สภาพเข็ม: SN-001 \(Counter:/)).not.toHaveLength(0)
  })

  it('opens the QR scanner modal from the toolbar button', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    fireEvent.click(screen.getByTitle('เปิดกล้องสแกน QR Code ตัวกระบอก/เครื่องจักร'))

    expect(await screen.findAllByText(/สแกน QR Code บนตัวกระบอก \/ เครื่องจักร/)).not.toHaveLength(0)
  })

  it('renders Unified Collapsible Filter Box and toggles collapse/expand on header click', async () => {
    localStorage.clear()
    render(<NeedleCondition />)
    await screen.findAllByText('SN-001')

    const filterBox = screen.getByTestId('needle-condition-unified-filter-box')
    expect(filterBox).toBeInTheDocument()

    // Initially collapsed
    expect(screen.queryByTestId('needle-condition-filter-content')).not.toBeInTheDocument()

    // Click accordion header to expand
    const accordionBtn = screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })
    fireEvent.click(accordionBtn)

    // Expanded
    expect(screen.getByTestId('needle-condition-filter-content')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('ค้นหา Serial, เครื่อง MC, ตำแหน่ง, ช่างผู้ตรวจ...')).toBeInTheDocument()
    expect(localStorage.getItem('needle_condition_filter_open')).toBe('true')

    // Click again to collapse
    fireEvent.click(accordionBtn)
    expect(screen.queryByTestId('needle-condition-filter-content')).not.toBeInTheDocument()
    expect(localStorage.getItem('needle_condition_filter_open')).toBe('false')
  })
})
