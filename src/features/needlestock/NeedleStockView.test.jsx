import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import NeedleStock from './NeedleStock'

// Characterization tests (plan Task 5): lock NeedleStock tab behavior
// before splitting the main component.

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' } }),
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

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  const sets = [
    { id: 's1', setId: 'SET-A-01', grade: 'เกรด A', machineId: 'MC-01', quantity: 10 },
    { id: 's2', setId: 'SET-B-01', grade: 'เกรด B', machineId: 'MC-02', quantity: 5 },
    { id: 's3', setId: 'SET-B-EMPTY', grade: 'เกรด B', machineId: 'MC-03', quantity: 0 },
  ]
  const logs = [
    { id: 'l1', actionType: 'รับเข้า (Stock In)', setId: 'SET-A-01', quantity: 10, qtyChange: 10 },
    {
      id: 'l2',
      actionType: 'ISSUE_SPARE',
      setId: 'SET-B-01',
      quantity: 50,
      qtyChange: '-50',
      balanceAfter: 5,
      targetMachine: 'DG-341M',
      technician: 'ช่างเอก',
      remarks: 'เบิกเข็ม "พิเศษ", สำหรับ DG-341M (SNR-20261129-001) โดย พี่ตุ๊ก',
      stockDetail: 'SPARE',
    },
  ]
  const spareRequests = [
    {
      id: 'req-1',
      request_no: 'SNR-20261129-001',
      machine_mc: 'DG-341M',
      gauge: '18G',
      technician_name: 'ช่างเอก',
      shift: 'กะเช้า',
      status: 'PREPARED',
      issuer_name: 'พี่ตุ๊ก',
      tracks_requested: {
        dial: { t1: 50 },
        cylinder: { t2: 100 },
      },
      created_at: '2026-11-29T08:00:00Z',
    },
  ]
  const byApi = new Map([
    ['NeedleSetAPI', sets],
    ['NeedleHistoryAPI', logs],
    ['SpareNeedleRequestAPI', spareRequests],
  ])
  const patched = { ...orig }
  for (const key of Object.keys(patched)) {
    const v = patched[key]
    if (v && typeof v === 'object' && 'list' in v) {
      const rows = byApi.get(key) || []
      patched[key] = { ...v, list: async () => rows }
    }
  }
  return patched
})

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

describe('NeedleStock characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.print = vi.fn()
  })

  it('names the CSV export after the local day during the night shift', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T18:30:00Z')) // 01:30 Asia/Bangkok on 12-01
    const downloads = []
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      downloads.push(this.getAttribute('download'))
    })
    const originalCreateUrl = URL.createObjectURL
    const originalRevokeUrl = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:test')
    URL.revokeObjectURL = vi.fn()
    try {
      render(<NeedleStock />)
      await screen.findAllByText('SET-B-01')

      fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }))

      await waitFor(() => {
        expect(downloads[0]).toBe('Needle_Stock_Inventory_2026-12-01.csv')
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test')
      })
    } finally {
      clickSpy.mockRestore()
      URL.createObjectURL = originalCreateUrl
      URL.revokeObjectURL = originalRevokeUrl
      vi.useRealTimers()
    }
  })

  it('escapes quotes and commas in the ledger CSV and revokes the blob URL', async () => {
    const captured = []
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const originalCreateUrl = URL.createObjectURL
    const originalRevokeUrl = URL.revokeObjectURL
    URL.createObjectURL = vi.fn((blob) => {
      captured.push(blob)
      return 'blob:ledger'
    })
    URL.revokeObjectURL = vi.fn()
    try {
      render(<NeedleStock />)
      await screen.findAllByText('SET-B-01')

      fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])
      fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }))

      await waitFor(() => expect(captured).toHaveLength(1))
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = reject
        reader.readAsText(captured[0])
      })
      // The remark contains "พิเศษ", — quotes doubled, cell still quoted.
      expect(text).toContain('"เบิกเข็ม ""พิเศษ"", สำหรับ DG-341M')
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:ledger')
    } finally {
      clickSpy.mockRestore()
      URL.createObjectURL = originalCreateUrl
      URL.revokeObjectURL = originalRevokeUrl
    }
  })

  it('shows all three tab buttons', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    expect(screen.getAllByText('สต็อกเข็ม').length).toBeGreaterThan(0)
    expect(screen.getAllByText('บันทึกสต็อก').length).toBeGreaterThan(0)
    expect(screen.getAllByText('ขอเบิกเข็ม').length).toBeGreaterThan(0)
  })

  it('defaults the inventory tab to ready-to-use Grade B needle sets (quantity > 0) and allows viewing all grades', async () => {
    render(<NeedleStock />)

    expect(await screen.findAllByText('SET-B-01')).not.toHaveLength(0)
    expect(screen.getAllByText('เกรด B (พร้อมใช้งาน)').length).toBeGreaterThan(0)
    // Non-Grade B and zero-quantity Grade B are filtered out by default
    expect(screen.queryAllByText('SET-A-01')).toHaveLength(0)
    expect(screen.queryAllByText('SET-B-EMPTY')).toHaveLength(0)

    // Clicking "ดูทุกเกรดทั้งหมด" shows all sets
    fireEvent.click(screen.getByRole('button', { name: /ดูทุกเกรดทั้งหมด/i }))
    expect(await screen.findAllByText('SET-A-01')).not.toHaveLength(0)
    expect(screen.getAllByText('SET-B-EMPTY')).not.toHaveLength(0)
  })

  it('grade card filters the inventory down to that grade', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('เกรด A (พร้อมใช้)')[0])

    await waitFor(() => {
      expect(screen.queryAllByText('SET-B-01')).toHaveLength(0)
    })
    expect(screen.getAllByText('SET-A-01')).not.toHaveLength(0)
  })

  it('shows the stock activity strip with computed totals', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    expect(screen.getAllByText('สต็อกพร้อมใช้ (A+B)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('รับเข้าสะสม (In)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('เบิกออกสะสม (Out)').length).toBeGreaterThan(0)
  })

  it('opens the stock transaction modal from the toolbar button', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getByTitle('ทำรายการสต็อกเข็ม (เบิกออก / รับเข้า / ตัดยอด / ตัดทิ้ง)'))

    expect(await screen.findAllByText('รับเข้า')).not.toHaveLength(0)
    expect(screen.getAllByText('เบิกออก').length).toBeGreaterThan(0)
  })

  it('shows the inventory toolbar with search and view switcher', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    expect(
      screen.getByPlaceholderText('ค้นหา: รหัสเครื่อง, รุ่นเข็ม, หมายเหตุ, ที่เก็บ')
    ).toBeInTheDocument()
    expect(screen.getAllByText('การ์ด').length).toBeGreaterThan(0)
    expect(screen.getAllByText('ตาราง').length).toBeGreaterThan(0)
  })

  it('switches to the ledger tab and displays QR-scanned spare needle requisition movements with track details and monthly/yearly machine summary', async () => {
    render(<NeedleStock />)
    await screen.findAllByText('SET-B-01')

    fireEvent.click(screen.getAllByText('บันทึกสต็อก')[0])

    expect(await screen.findAllByText('ทั้งหมด')).not.toHaveLength(0)
    expect(screen.getByTestId('spare-needle-monthly-summary')).toBeInTheDocument()
    expect(screen.getByText(/สรุปการเบิกเข็มสแปร์แต่ละเครื่อง/)).toBeInTheDocument()
    expect(screen.getByText(/รวมทั้งปี 150 เล่ม/)).toBeInTheDocument()

    expect(screen.getAllByText('SNR-20261129-001').length).toBeGreaterThan(0)
    expect(screen.getAllByText('สแกน QR').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Dial T1: 50').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Cyl T2: 100').length).toBeGreaterThan(0)

    // Filtering by "เบิกผ่าน QR (Spare)" shows only QR spare movements
    fireEvent.click(screen.getByRole('button', { name: /เบิกผ่าน QR \(Spare\)/i }))
    expect(screen.getAllByText('SNR-20261129-001').length).toBeGreaterThan(0)
    expect(screen.queryAllByText('SET-A-01')).toHaveLength(0)
  })
})
