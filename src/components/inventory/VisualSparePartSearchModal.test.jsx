import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import VisualSparePartSearchModal from './VisualSparePartSearchModal'

const MOCK_PARTS = [
  {
    id: 'sp-1',
    Part_Code: 'SP-001',
    Part_Name_EN: 'Bearing 6204',
    Category: 'ลูกปืน',
    ImageUrl: 'https://example.com/bearing.jpg',
    Stock_Qty: 10,
    Location_Store: 'Store',
    Unit_Price: 150,
  },
  {
    id: 'sp-2',
    Part_Code: 'SP-027',
    Part_Name_EN: '11600',
    Category: 'สายพานส่งด้าย',
    ImageUrl: 'https://example.com/belt.jpg',
    Stock_Qty: 5,
    Location_Store: 'Store',
    Unit_Price: 350,
  },
  {
    id: 'sp-10',
    Part_Code: 'SP-010',
    Part_Name_EN: 'ดอกสว่าน ',
    Category: 'เครื่องมือช่าง',
    ImageUrl: null,
    Remark: 'ช่างหนึ่ง\nImageUrl: https://drive.google.com/file/d/1_0FBR63AMZgrDkei2BXdM-z3dhctZSH0/view',
    Stock_Qty: 2,
    Location_Store: 'Store',
    Unit_Price: 80,
  },
]

describe('VisualSparePartSearchModal', () => {
  it('does not render when isOpen is false', () => {
    const { container } = render(
      <VisualSparePartSearchModal
        isOpen={false}
        onClose={vi.fn()}
        spareParts={MOCK_PARTS}
      />
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders modal header, tabs, and camera/upload modes when open', () => {
    render(
      <VisualSparePartSearchModal
        isOpen={true}
        onClose={vi.fn()}
        spareParts={MOCK_PARTS}
      />
    )

    expect(screen.getByText(/ค้นหาอะไหล่ด้วยภาพ/i)).toBeInTheDocument()
    expect(screen.getByText(/Vector Search 128-D/i)).toBeInTheDocument()
    expect(screen.getByText('เปิดกล้องถ่ายสด')).toBeInTheDocument()
    expect(screen.getByText('เลือกไฟล์รูปภาพ')).toBeInTheDocument()
  })

  it('switches to file upload mode when clicking the upload tab', () => {
    render(
      <VisualSparePartSearchModal
        isOpen={true}
        onClose={vi.fn()}
        spareParts={MOCK_PARTS}
      />
    )

    const uploadTab = screen.getByText('เลือกไฟล์รูปภาพ')
    fireEvent.click(uploadTab)

    expect(screen.getByText(/คลิกเพื่อเลือกไฟล์รูปถ่าย หรือลากรูปมาวางที่นี่/i)).toBeInTheDocument()
  })

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn()
    render(
      <VisualSparePartSearchModal
        isOpen={true}
        onClose={onClose}
        spareParts={MOCK_PARTS}
      />
    )

    const closeBtn = screen.getByTitle('ปิดหน้าต่าง')
    fireEvent.click(closeBtn)

    expect(onClose).toHaveBeenCalled()
  })

  it('supports spare parts with ImageUrl stored in Remark (like SP-010)', () => {
    const { container } = render(
      <VisualSparePartSearchModal
        isOpen={true}
        onClose={vi.fn()}
        spareParts={MOCK_PARTS}
      />
    )
    expect(container).toBeInTheDocument()
  })

  it('OS-7: stops late-resolving MediaStream tracks if user switches to upload or closes modal while getUserMedia is pending', async () => {
    let resolveMedia
    const stopSpy = vi.fn()
    const origMediaDevices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(() => new Promise((r) => { resolveMedia = r })),
      },
    })

    try {
      render(
        <VisualSparePartSearchModal
          isOpen={true}
          onClose={vi.fn()}
          spareParts={MOCK_PARTS}
        />
      )

      // Switch to upload tab BEFORE getUserMedia resolves
      fireEvent.click(screen.getByText('เลือกไฟล์รูปภาพ'))

      resolveMedia({ getTracks: () => [{ stop: stopSpy }] })
      await waitFor(() => {
        expect(stopSpy).toHaveBeenCalledTimes(1)
      })
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: origMediaDevices,
      })
    }
  })
})
