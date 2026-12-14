import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import WorkOrdersReportModal from './WorkOrdersReportModal'

const { mockPdfSave, mockHtml2Canvas, mockJsPDF } = vi.hoisted(() => {
  const save = vi.fn()
  const canvas = {
    width: 1200,
    height: 800,
    toDataURL: vi.fn(() => 'data:image/jpeg;base64,mockdata'),
  }
  const h2c = vi.fn().mockResolvedValue(canvas)
  const jspdf = vi.fn().mockImplementation(() => ({
    addImage: vi.fn(),
    addPage: vi.fn(),
    save,
  }))
  return { mockPdfSave: save, mockHtml2Canvas: h2c, mockJsPDF: jspdf }
})

vi.mock('html2canvas', () => ({
  default: mockHtml2Canvas,
}))

vi.mock('jspdf', () => ({
  jsPDF: mockJsPDF,
}))

describe('WorkOrdersReportModal Component', () => {
  const originalPrint = window.print

  beforeEach(() => {
    window.print = vi.fn()
    mockPdfSave.mockReset()
    mockHtml2Canvas.mockReset().mockResolvedValue({
      width: 1200,
      height: 800,
      toDataURL: vi.fn(() => 'data:image/jpeg;base64,mockdata'),
    })
    mockJsPDF.mockReset().mockImplementation(() => ({
      addImage: vi.fn(),
      addPage: vi.fn(),
      save: mockPdfSave,
    }))
  })

  afterEach(() => {
    window.print = originalPrint
    vi.restoreAllMocks()
  })

  const mockItems = [
    {
      id: 'wo-1',
      Job_ID: 'JOB-20261022-001',
      MC: 'MC-01',
      KI: 'KI-9012',
      Design: 'ผ้าลายริ้ว',
      JobType: 'REPAIR',
      Status: 'IN_PROGRESS',
      Comment: 'มอเตอร์ความร้อนสูง',
      Technicians: 'นายสมชาย, นายสมศักดิ์',
      StartDate: '2026-10-22',
      StartTime: '08:30',
      WorkingDurationText: '2.5 ชม.',
      CreatedBy: 'line_user1',
    },
    {
      id: 'wo-2',
      Job_ID: 'JOB-20261022-002',
      MC: 'MC-04',
      KI: 'KI-9015',
      Design: 'ผ้าเรียบ 30s',
      JobType: 'DESIGN',
      Status: 'COMPLETED',
      Comment: 'เปลี่ยนลูกเบี้ยวและขึ้นแบบใหม่',
      Technicians: 'นายสุรชัย',
      StartDate: '2026-10-21',
      StartTime: '09:00',
      WorkingDurationText: '14 ชม.',
      CreatedBy: 'line_user2',
    },
    {
      id: 'wo-3',
      Job_ID: 'JOB-20261023-001',
      MC: 'MC-08',
      JobType: 'PM',
      Status: 'WAITING_PARTS',
      Comment: 'รอสายพานส่งด้าย',
      Technicians: 'ช่างโอ๋',
      StartDate: '2026-10-23',
      StartTime: '10:00',
      CreatedBy: 'admin',
    },
  ]

  const mockFilterContext = {
    typeFilters: ['REPAIR', 'DESIGN'],
    statusFilters: ['IN_PROGRESS'],
    search: 'MC-01',
    showDeleted: false,
  }

  const mockKpiTargets = {
    REPAIR: 1.0,
    DESIGN: 3.0,
    PM: 2.0,
  }

  it('renders nothing when open is false', () => {
    const { container } = render(
      <WorkOrdersReportModal
        open={false}
        onClose={vi.fn()}
        items={mockItems}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('renders report header, KPI summary, and items when open is true', () => {
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={mockItems}
        filterContext={mockFilterContext}
        kpiTargets={mockKpiTargets}
        currentUserName="นายทดสอบ รายงาน"
      />
    )

    // Check title and company header
    expect(screen.getByText(/รายงานสรุปใบสั่งงานซ่อมบำรุง/i)).toBeInTheDocument()
    expect(screen.getByText(/บริษัท เจมม่านิต จำกัด/i)).toBeInTheDocument()
    expect(screen.getByText(/Gemma Knits \(Thailand\)Co\., Ltd\./i)).toBeInTheDocument()
    expect(screen.getByText(/3 รายการ/i)).toBeInTheDocument()

    // Check Filter Badges
    expect(screen.getByText(/ค้นหา: "MC-01"/i)).toBeInTheDocument()
    expect(screen.getByText(/ประเภท: แจ้งซ่อม, ปรับแบบ/i)).toBeInTheDocument()
    expect(screen.getByText(/สถานะ: กำลังทำ/i)).toBeInTheDocument()

    // Check Work Order rows
    expect(screen.getByText('JOB-20261022-001')).toBeInTheDocument()
    expect(screen.getByText('JOB-20261022-002')).toBeInTheDocument()
    expect(screen.getByText('JOB-20261023-001')).toBeInTheDocument()
    expect(screen.getByText('MC-01')).toBeInTheDocument()
    expect(screen.getByText('MC-04')).toBeInTheDocument()
    expect(screen.getByText('MC-08')).toBeInTheDocument()
  })

  it('BUG-029: adds a cancelled bucket so the printed categories reconcile with the total', () => {
    const cancelledJob = {
      id: 'wo-4',
      Job_ID: 'JOB-20261024-001',
      MC: 'MC-09',
      KI: 'KI-9019',
      JobType: 'REPAIR',
      Status: 'CANCELLED',
      Comment: 'ลูกค้ายกเลิกงาน',
      Technicians: 'ช่างหนึ่ง',
      StartDate: '2026-10-24',
    }

    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={[...mockItems, cancelledJob]}
        filterContext={{}}
        kpiTargets={mockKpiTargets}
      />
    )

    expect(screen.getByTestId('report-summary-cancelled')).toHaveTextContent('1')

    fireEvent.click(screen.getByTitle('แชร์สรุปรายงานเข้า LINE'))
    const preview = screen.getByDisplayValue(/ยกเลิก/)
    expect(preview.value).toContain('งานทั้งหมด: 4 รายการ')
    expect(preview.value).toContain('ยกเลิก: 1 รายการ')
  })

  it('triggers window.print when clicking print button', () => {
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={mockItems}
        filterContext={mockFilterContext}
      />
    )

    const printBtn = screen.getByRole('button', { name: /พิมพ์รายงาน/i })
    fireEvent.click(printBtn)
    expect(window.print).toHaveBeenCalledTimes(1)
  })

  it('triggers PDF download when clicking download PDF button', async () => {
    mockPdfSave.mockClear()
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={mockItems}
        filterContext={mockFilterContext}
        kpiTargets={mockKpiTargets}
      />
    )

    const pdfBtn = screen.getByRole('button', { name: /PDF/i })
    await act(async () => {
      fireEvent.click(pdfBtn)
    })

    expect(mockPdfSave).toHaveBeenCalledWith(
      expect.stringMatching(/^report_\d{4}-\d{2}-\d{2}\.pdf$/)
    )
  })

  it('triggers CSV download when clicking download CSV button', () => {
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    const mockCreateObjectURL = vi.fn(() => 'blob:mock-url')
    const mockRevokeObjectURL = vi.fn()
    URL.createObjectURL = mockCreateObjectURL
    URL.revokeObjectURL = mockRevokeObjectURL

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={mockItems}
        filterContext={mockFilterContext}
        kpiTargets={mockKpiTargets}
      />
    )

    const downloadBtn = screen.getByRole('button', { name: /CSV/i })
    fireEvent.click(downloadBtn)

    expect(mockCreateObjectURL).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()

    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    clickSpy.mockRestore()
  })

  it('opens LINE share dialog and allows sharing to LINE app and copying text', async () => {
    const originalOpen = window.open
    const mockOpen = vi.fn()
    window.open = mockOpen

    const mockClipboard = {
      writeText: vi.fn().mockResolvedValue(true),
    }
    Object.assign(navigator, { clipboard: mockClipboard })

    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={mockItems}
        filterContext={mockFilterContext}
        kpiTargets={mockKpiTargets}
        currentUserName="สมศักดิ์ ช่างซ่อม"
      />
    )

    // 1. Click "แชร์ LINE" to open submodal
    const shareLineBtn = screen.getByRole('button', { name: /แชร์ LINE/i })
    fireEvent.click(shareLineBtn)

    // 2. Submodal opens with preview
    expect(screen.getByText(/แชร์รายงานใบสั่งงานเข้า LINE/i)).toBeInTheDocument()
    expect(screen.getByText(/ตัวอย่างข้อความสรุปที่จะส่ง/i)).toBeInTheDocument()

    // 3. Click "เปิดแอป LINE"
    const openLineBtn = screen.getByRole('button', { name: /เปิดแอป LINE/i })
    fireEvent.click(openLineBtn)
    expect(mockOpen).toHaveBeenCalledWith(
      expect.stringContaining('https://line.me/R/msg/text/?'),
      '_blank'
    )

    // 4. Click "คัดลอกข้อความ"
    const copyBtn = screen.getByRole('button', { name: /คัดลอกข้อความ/i })
    await act(async () => {
      fireEvent.click(copyBtn)
    })
    expect(mockClipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining('รายงานสรุปใบสั่งงาน (TextileOps CMMS)')
    )

    window.open = originalOpen
  })

  it('allows toggling between landscape and portrait orientations', () => {
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={mockItems}
        filterContext={mockFilterContext}
      />
    )

    const portraitBtn = screen.getByRole('button', { name: /แนวตั้ง \(Portrait\)/i })
    fireEvent.click(portraitBtn)
    expect(screen.getByText(/A4 แนวตั้ง/i)).toBeInTheDocument()

    const landscapeBtn = screen.getByRole('button', { name: /แนวนอน \(Landscape\)/i })
    fireEvent.click(landscapeBtn)
    expect(screen.getByText(/A4 แนวนอน/i)).toBeInTheDocument()
  })

  it('calls onClose when close button is clicked', () => {
    const handleClose = vi.fn()
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={handleClose}
        items={mockItems}
        filterContext={mockFilterContext}
      />
    )

    const closeBtn = screen.getByTitle('ปิดหน้าต่าง')
    fireEvent.click(closeBtn)
    expect(handleClose).toHaveBeenCalledTimes(1)
  })

  it('excludes CANCELLED jobs from SLA & waiting counts and formats target hours cleanly without NaN', () => {
    const itemsWithCancelled = [
      {
        id: 'wo-done',
        Job_ID: 'JOB-101',
        MC: 'MC-01',
        JobType: 'REPAIR',
        Status: 'COMPLETED',
        StartDate: '2026-10-22',
        StartTime: '08:00',
        EndDate: '2026-10-22',
        EndTime: '14:00',
        WorkingDurationText: '6 ชม.',
      },
      {
        id: 'wo-cancelled',
        Job_ID: 'JOB-102',
        MC: 'MC-02',
        JobType: 'REPAIR',
        Status: 'CANCELLED',
        StartDate: '2026-10-22',
        StartTime: '08:00',
        WorkingDurationText: '20 ชม.',
      },
    ]

    let capturedCsv = ''
    const OriginalBlob = globalThis.Blob
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    globalThis.Blob = vi.fn((parts, opts) => {
      capturedCsv = Array.isArray(parts) ? parts.join('') : String(parts || '')
      return new OriginalBlob(parts, opts)
    })
    URL.createObjectURL = vi.fn(() => 'blob:mock-csv')
    URL.revokeObjectURL = vi.fn()
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={itemsWithCancelled}
        kpiTargets={{ REPAIR: 1.0 }}
      />
    )

    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    // Target 1.0 day * 12h = 12h, completed in 6h => 100% SLA (CANCELLED excluded from waiting & denominator)
    expect(screen.getByText('100%')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /CSV/i }))
    expect(capturedCsv).toContain('12 ชม.')
    expect(capturedCsv).not.toContain('NaN')

    globalThis.Blob = OriginalBlob
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    clickSpy.mockRestore()
  })

  it('reports 0% SLA when evaluatedSlaCount is 0 (empty or all-cancelled items)', () => {
    render(
      <WorkOrdersReportModal
        open={true}
        onClose={vi.fn()}
        items={[{ id: 'c1', Job_ID: 'JOB-C1', MC: 'MC-01', JobType: 'REPAIR', Status: 'CANCELLED' }]}
        kpiTargets={{ REPAIR: 1.0 }}
      />
    )
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.queryByText('100%')).not.toBeInTheDocument()
  })
})
