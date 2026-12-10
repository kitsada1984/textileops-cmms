import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import CenterCheck from './CenterCheck'

// Characterization tests (plan Task 4): lock CenterCheck behavior before
// splitting the main component.

const seedRecords = [
  {
    id: 'cc-1',
    doc_no: 'CS-S-001',
    doc_date: '2026-10-20',
    mc: 'MC-01',
    type: 'Single',
    mechanic: 'ช่างทดสอบ',
    status: 'ผ่าน',
    counter_total: 100,
    items: [],
    needle_images: ['https://example.com/n1.jpg'],
  },
  {
    id: 'cc-2',
    doc_no: 'CS-D-001',
    doc_date: '2026-10-21',
    mc: 'MC-02',
    type: 'Double',
    mechanic: 'ช่างทดสอบ',
    status: 'ผ่าน',
    counter_total: 200,
    items: [],
    needle_images: [],
  },
]

let mockCenterCheckRows = seedRecords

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

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => ({
    data: api && api.__kind === 'centercheck' ? mockCenterCheckRows : [],
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CenterCheckAPI: {
      ...(orig.CenterCheckAPI || {}),
      __kind: 'centercheck',
      getStandards: async () => null,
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

describe('CenterCheck characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCenterCheckRows = seedRecords
    window.print = vi.fn()
    localStorage.setItem('gemma_center_check_filter_open', 'true')
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('lists both seeded inspection records on the history tab', async () => {
    render(<CenterCheck />)

    expect(await screen.findAllByText('CS-S-001')).not.toHaveLength(0)
    expect(screen.getAllByText('CS-D-001')).not.toHaveLength(0)
  })

  it('does not resurrect bundled sample checks when the database is empty', async () => {
    mockCenterCheckRows = []
    render(<CenterCheck />)

    await waitFor(() => {
      expect(screen.queryByText('CS-S-20121011-001')).toBeNull()
    })
  })

  it('shows the history sub-tab switcher', () => {
    render(<CenterCheck />)

    expect(screen.getAllByText(/ประวัติการตรวจ/).length).toBeGreaterThan(0)
    // Count badge is wired to the filtered record list (2 seeded rows).
    expect(screen.getAllByText('2').length).toBeGreaterThan(0)
  })

  it('shows stats summary computed from seeded records', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    expect(screen.getAllByText('อัตราผ่านเกณฑ์มาตรฐาน').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Single Jersey').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Double Jersey').length).toBeGreaterThan(0)
  })

  it('search narrows the history rows', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.change(
      screen.getByPlaceholderText('ค้นหาเลขที่เอกสาร, เครื่อง M/C, ช่าง หรือ Serial...'),
      { target: { value: 'CS-S-001' } }
    )

    await waitFor(() => {
      expect(screen.queryAllByText('CS-D-001')).toHaveLength(0)
    })
    expect(screen.getAllByText('CS-S-001')).not.toHaveLength(0)
  })

  it('opens the single form when the entry button is clicked without rendering stray import text', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getAllByText('เช็คศูนย์ Single Jersey')[0])

    expect(await screen.findAllByText(/ฟอร์มบันทึกใหม่ \(Single Jersey\)/)).not.toHaveLength(0)
    expect(screen.getAllByText('ยกเลิก').length).toBeGreaterThan(0)
    expect(screen.getAllByText('บันทึกใบบันทึกเช็คศูนย์').length).toBeGreaterThan(0)
    expect(screen.queryByText(/centerCheckFormHead\.jsx/)).not.toBeInTheDocument()
  })

  it('opens the record-details modal from the history row', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getAllByTitle('ดูรายละเอียดข้อตรวจ')[0])

    expect(await screen.findAllByText(/รายละเอียดใบบันทึก CS-S-001/)).not.toHaveLength(0)
    expect(screen.getAllByText('พิมพ์เอกสาร A4').length).toBeGreaterThan(0)
  })

  it('opens the standards-config modal from the toolbar button', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getByTitle('ตั้งค่ามาตรฐานเริ่มต้น (Center Check Standards)'))

    expect(await screen.findAllByText(/ตั้งค่ามาตรฐานการตรวจเช็คศูนย์/)).not.toHaveLength(0)
  })

  it('opens the SQL-schema modal from the toolbar button', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getByTitle('ดูคำสั่ง SQL สำหรับสร้างตารางบน Supabase'))

    expect(await screen.findAllByText(/คำสั่ง SQL สร้างตารางในฐานข้อมูล Supabase/)).not.toHaveLength(0)
  })

  it('opens the print-preview modal from the history row', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getAllByTitle('ดู PDF / พิมพ์รายงานตรวจเช็คศูนย์')[0])

    expect(await screen.findAllByText(/พิมพ์เอกสาร \/ บันทึก PDF/)).not.toHaveLength(0)
  })

  it('opens the image-preview modal from the record photo', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getAllByTitle('ดูรายละเอียดข้อตรวจ')[0])
    await screen.findAllByText(/รายละเอียดใบบันทึก CS-S-001/)

    fireEvent.click(screen.getByAltText('Needle condition 1'))

    expect(await screen.findAllByText(/รูปถ่ายสภาพเข็ม \/ ชิ้นส่วน/)).not.toHaveLength(0)
  })

  it('shows entry actions in top action row', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    expect(screen.getAllByText('เช็คศูนย์ Single Jersey').length).toBeGreaterThan(0)
    expect(screen.getAllByText('เช็คศูนย์ Double Jersey').length).toBeGreaterThan(0)
  })

  it('renders unified collapsible filter box and filters by multi-select cards', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    // Unified filter box is rendered
    expect(screen.getByTestId('center-check-unified-filter-box')).toBeInTheDocument()
    expect(screen.getByText('ค้นหา & ตัวกรอง')).toBeInTheDocument()

    // Filter cards are visible
    expect(screen.getByTestId('center-check-sort-container')).toBeInTheDocument()
    expect(screen.getByTestId('center-check-mc-filter-row')).toBeInTheDocument()
    expect(screen.getByTestId('center-check-type-filter-row')).toBeInTheDocument()
    expect(screen.getByTestId('center-check-status-filter-row')).toBeInTheDocument()

    // Filter by Double Jersey type using the filter row specifically
    const typeRow = screen.getByTestId('center-check-type-filter-row')
    fireEvent.click(within(typeRow).getByText('Double Jersey'))

    await waitFor(() => {
      expect(screen.queryAllByText('CS-S-001')).toHaveLength(0)
      expect(screen.getAllByText('CS-D-001')).not.toHaveLength(0)
    })

    // Filter by MC-01 (should return empty since CS-D-001 is on MC-02)
    const mcRow = screen.getByTestId('center-check-mc-filter-row')
    fireEvent.click(within(mcRow).getByText('MC-01'))

    await waitFor(() => {
      expect(screen.queryAllByText('CS-D-001')).toHaveLength(0)
      expect(screen.getAllByText('ยังไม่มีประวัติการเช็คศูนย์')).not.toHaveLength(0)
    })

    // Reset filters using clear button
    fireEvent.click(screen.getByTitle('ล้างตัวกรองกลับเป็นค่าเริ่มต้น'))

    await waitFor(() => {
      expect(screen.getAllByText('CS-S-001')).not.toHaveLength(0)
      expect(screen.getAllByText('CS-D-001')).not.toHaveLength(0)
    })
  })
})
