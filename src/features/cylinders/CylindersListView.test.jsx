import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Cylinders from './Cylinders'
import { uploadMedia } from '../../modules/media'

// Characterization tests (plan Task 1): lock the LIST tab behavior before
// splitting the main component. Same mock pattern as sibling tab tests.

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/DeviceViewContext', () => ({
  useDeviceView: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

const mockSave = vi.fn()

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => ({
    data: [
      {
        id: 'cyl-1',
        Serial_NOW: 'CYL-2026-01',
        Serial_OLD: 'OLD-01',
        NewMC: 'MC-01',
        Location: 'KNITTING-A',
        Standard: 'STD-1',
        Diameter: '30',
        Gauge: '28',
        Needle: '2640',
        Machine_Ref: 'In-use-GMK1',
        Comment: 'ตรวจเช็คปกติ',
      },
      {
        id: 'cyl-2',
        Serial_NOW: 'CYL-2026-02',
        Serial_OLD: 'OLD-02',
        NewMC: 'MC-02',
        Location: 'KNITTING-B',
        Standard: 'STD-2',
        Diameter: '34',
        Gauge: '24',
        Needle: '2560',
        Machine_Ref: 'Spare-GMK1',
        Comment: 'กระบอกสำรอง',
      },
    ],
    loading: false,
    load: vi.fn(),
    save: mockSave,
    remove: vi.fn(),
  }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => ({ columns: [], loading: false }),
  useWebBuilderColumn: () => ({ columns: [] }),
}))

describe('Cylinders list tab characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.print = vi.fn()
  })

  it('shows both mocked cylinders on the default list tab', async () => {
    render(<Cylinders />)

    expect(await screen.findAllByText('CYL-2026-01')).not.toHaveLength(0)
    expect(screen.getAllByText('CYL-2026-02')).not.toHaveLength(0)
  })

  it('shows all three sub-tab buttons', () => {
    render(<Cylinders />)

    expect(screen.getAllByRole('button', { name: /^กระบอก/i }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /พิมพ์ Tack$/i }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /พิมพ์ Tack Spare/i }).length).toBeGreaterThan(0)
  })

  it('search filters the list down to the match', async () => {
    render(<Cylinders />)
    await screen.findAllByText('CYL-2026-01')

    fireEvent.click(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ }))

    fireEvent.change(screen.getByPlaceholderText('cyl_search'), {
      target: { value: 'CYL-2026-01' },
    })

    await waitFor(() => {
      expect(screen.queryAllByText('CYL-2026-02')).toHaveLength(0)
    })
    expect(screen.getAllByText('CYL-2026-01')).not.toHaveLength(0)
  })

  it('shows row action buttons for each cylinder', async () => {
    render(<Cylinders />)
    await screen.findAllByText('CYL-2026-01')

    expect(screen.getAllByRole('button', { name: /แก้ไขข้อมูลกระบอก/i }).length).toBeGreaterThan(0)
  })

  it('opens the add/edit modal from the add button', async () => {
    render(<Cylinders />)
    await screen.findAllByText('CYL-2026-01')

    fireEvent.click(screen.getByText('cyl_add'))

    expect(await screen.findAllByText(/เพิ่มข้อมูลกระบอกใหม่/)).not.toHaveLength(0)
  })

  it('allows editing fields in the edit modal and saves the updated values', async () => {
    render(<Cylinders />)
    await screen.findAllByText('CYL-2026-01')

    const editButtons = screen.getAllByRole('button', { name: /แก้ไขข้อมูลกระบอก/i })
    fireEvent.click(editButtons[0])

    expect(await screen.findByText(/แก้ไขข้อมูลกระบอก/)).toBeInTheDocument()

    const locInput = screen.getByPlaceholderText('ตำแหน่ง')
    const newMcInput = screen.getByPlaceholderText('เครื่องปัจจุบัน')
    const itemInput = screen.getByPlaceholderText('ลำดับ')
    const commentInput = screen.getByPlaceholderText('ข้อสังเกต หรือข้อมูลประกอบกระบอก')
    const machineRefSelect = document.getElementById('cyl-field-Machine_Ref')
    const statusSelect = document.getElementById('cyl-field-Status_Now')

    expect(locInput.value).toBe('KNITTING-A')
    expect(newMcInput.value).toBe('MC-01')
    expect(commentInput.value).toBe('ตรวจเช็คปกติ')
    expect(machineRefSelect.value).toBe('In-use-GMK1')

    fireEvent.change(locInput, { target: { value: 'GK3' } })
    fireEvent.change(newMcInput, { target: { value: 'SA305-W' } })
    fireEvent.change(itemInput, { target: { value: '88' } })
    fireEvent.change(machineRefSelect, { target: { value: 'In-use-GMK3' } })
    fireEvent.change(statusSelect, { target: { value: 'REPAIR' } })
    fireEvent.change(commentInput, { target: { value: 'แก้ไขหมายเหตุใหม่' } })

    expect(locInput.value).toBe('GK3')
    expect(newMcInput.value).toBe('SA305-W')
    expect(itemInput.value).toBe('88')
    expect(machineRefSelect.value).toBe('In-use-GMK3')
    expect(statusSelect.value).toBe('REPAIR')
    expect(commentInput.value).toBe('แก้ไขหมายเหตุใหม่')

    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'cyl-1',
          Serial_NOW: 'CYL-2026-01',
          ITEM: 88,
          Location: 'GK3',
          NewMC: 'SA305-W',
          Machine_Ref: 'In-use-GMK3',
          Status_Now: 'REPAIR',
          Comment: 'แก้ไขหมายเหตุใหม่',
        })
      )
    })
  })

  it('drops stale uploadMedia result and resets uploading state when closing/reopening cylinder modal mid-upload', async () => {
    let resolveUpload
    uploadMedia.mockImplementationOnce(() => new Promise((r) => { resolveUpload = r }))

    render(<Cylinders />)
    await screen.findAllByText('CYL-2026-01')

    fireEvent.click(screen.getByText('cyl_add'))
    await screen.findByText(/เพิ่มข้อมูลกระบอกใหม่/)

    const fileInput = document.querySelector('input[type="file"]')
    expect(fileInput).toBeTruthy()
    fireEvent.change(fileInput, { target: { files: [new File(['a'], 'cyl.png', { type: 'image/png' })] } })
    await waitFor(() => expect(uploadMedia).toHaveBeenCalledTimes(1))

    // Close modal mid-upload and reopen
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    fireEvent.click(screen.getByText('cyl_add'))
    await screen.findByText(/เพิ่มข้อมูลกระบอกใหม่/)

    const freshInput = document.querySelector('input[type="file"]')
    expect(freshInput).not.toBeDisabled()

    resolveUpload({ imageUrl: 'https://example.com/stale-cyl.png' })
    await new Promise((r) => setTimeout(r, 30))

    expect(mockToast.success).not.toHaveBeenCalledWith('อัปโหลดรูปสำเร็จ', expect.anything())
    expect(screen.queryByText('https://example.com/stale-cyl.png')).toBeNull()
  })

  it('unlocks Save button in finally when save rejects with null error', async () => {
    mockSave.mockRejectedValueOnce(null)
    render(<Cylinders />)
    await screen.findAllByText('CYL-2026-01')

    fireEvent.click(screen.getAllByRole('button', { name: /แก้ไขข้อมูลกระบอก/i })[0])
    await screen.findByText(/แก้ไขข้อมูลกระบอก/)

    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /save/i })).not.toBeDisabled()
    })
  })
})
