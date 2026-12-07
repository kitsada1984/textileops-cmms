import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import NeedleCondition from './NeedleCondition'

vi.mock('jsqr', () => ({
  default: vi.fn(() => ({ data: 'https://gemmaknit.pages.dev/repair/SN-NEW-999' })),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'tech', full_name: 'ช่างทดสอบ', role: 'ADMIN' } }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    NeedleConditionAPI: {
      ...orig.NeedleConditionAPI,
      list: vi.fn().mockResolvedValue([
        {
          id: 'nc-prev',
          serial: '66936',
          machine_mc: 'DA-306M',
          location: 'GK3',
          type: 'Double Jersey',
          doc_date: '2026-11-01',
          counter: '98765',
          status: 'สึกเล็กน้อย',
          inspector: 'ช่างเอก',
        },
      ]),
    },
    CylinderAPI: {
      ...orig.CylinderAPI,
      list: vi.fn().mockResolvedValue([
        {
          id: 'cyl-old-swapped',
          Serial_OLD: '55555',
          NewMC: '',
          Standard: 'DA-306M',
          Machine_Ref: 'DA-306M',
          Location: 'In-store',
          Type: 'D',
          Status: 'SWAPPED',
        },
        {
          id: 'cyl-active',
          Serial_OLD: '66936',
          NewMC: 'DA-306M',
          Standard: '',
          Location: 'GK3',
          Type: 'D',
          Status: 'IN_USE',
        },
        {
          id: 'cyl-77-active',
          Serial_OLD: '77777',
          NewMC: 'MC-NEW',
          Standard: '',
          Location: 'GK1',
          Machine_Ref: 'In-use-MC-NEW',
          Type: 'S',
          Status: 'IN_USE',
          Status_Now: 'IN_USE',
        },
        {
          id: 'cyl-77-swapped',
          Serial_OLD: '77777',
          NewMC: 'MC-OLD',
          Standard: '',
          Location: 'In-store',
          Machine_Ref: 'Scrap',
          Type: 'D',
          Status: 'SWAPPED',
          Status_Now: 'SWAPPED',
        },
      ]),
    },
    MachineAPI: {
      ...orig.MachineAPI,
      list: vi.fn().mockResolvedValue([
        { id: 'mc-1', Mc: 'DA-306M', Location: 'GK3', Type: 'D' },
        { id: 'mc-nocyl', Mc: 'MC-NOCYL', Location: 'GK2', Type: 'S' },
      ]),
    },
  }
})

describe('NeedleCondition cylinderMap & populateFromSerial lookup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('resolves active cylinder NewMC over older swapped Standard row and handles hyphenated QR URL /repair/DA-306M', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('66936')

    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)

    const serialInput = screen.getByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
    fireEvent.change(serialInput, { target: { value: 'https://gemmaknit.pages.dev/repair/DA-306M' } })

    expect(serialInput).toHaveValue('66936')
    expect(screen.getByPlaceholderText('เช่น MC-01')).toHaveValue('DA-306M')
    expect(screen.getByText(/ครั้งก่อน: 98,765/)).toBeInTheDocument()
  })

  it('OS-4: cylinderMap Pass 1 prefers active IN_USE row over later SWAPPED row sharing Serial_OLD', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('66936')

    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)

    const serialInput = screen.getByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
    fireEvent.change(serialInput, { target: { value: '77777' } })

    expect(serialInput).toHaveValue('77777')
    expect(screen.getByPlaceholderText('เช่น MC-01')).toHaveValue('MC-NEW')
  })

  it('NR-3: preserves typed input when matching machine without cylinder row and keeps cleanCode on unmatched QR scan', async () => {
    const OrigImage = globalThis.Image
    const OrigFileReader = globalThis.FileReader
    globalThis.FileReader = class {
      readAsDataURL() {
        this.onload?.({ target: { result: 'data:image/png;base64,AA==' } })
      }
    }
    globalThis.Image = class {
      set src(_v) {
        this.width = 10
        this.height = 10
        this.onload?.()
      }
    }
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(400), width: 10, height: 10 })),
    })

    try {
      render(<NeedleCondition />)
      await screen.findAllByText('66936')

      // 1) Manual typing of a machine code without a cylinder row must NOT wipe serial to empty
      fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
      await screen.findByText(/บันทึกสภาพเข็ม \(Needle Inspection\)/)
      const serialInput = screen.getByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
      fireEvent.change(serialInput, { target: { value: 'MC-NOCYL' } })
      expect(serialInput).toHaveValue('MC-NOCYL')
      expect(screen.getByPlaceholderText('เช่น MC-01')).toHaveValue('MC-NOCYL')

      // 2) Scanning an unknown QR /repair/SN-NEW-999 must preserve 'SN-NEW-999' in serial
      fireEvent.click(screen.getByText('สแกน QR ใหม่'))
      const fileInput = screen.getByLabelText(/เลือกไฟล์รูป QR/)
      const file = new File(['qr'], 'qr.png', { type: 'image/png' })
      fireEvent.change(fileInput, { target: { files: [file] } })

      const serialInputAfterScan = await screen.findByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
      expect(serialInputAfterScan).toHaveValue('SN-NEW-999')
    } finally {
      ctxSpy.mockRestore()
      globalThis.Image = OrigImage
      globalThis.FileReader = OrigFileReader
    }
  })
})
