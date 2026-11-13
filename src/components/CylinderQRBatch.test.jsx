import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import QRCode from 'qrcode'
import BatchQRModal, { printAllQR } from './CylinderQRBatch'
import CylinderQRModal from './CylinderQR'
import QRSettingsModal from './CylinderQRSettings'

vi.mock('qrcode', () => ({
  default: {
    toString: vi.fn((value) => Promise.resolve(`<svg data-qr="${value}"></svg>`)),
  },
}))

vi.mock('../utils/telegram', () => ({
  getAppBaseUrl: () => 'https://textileops-cmms.pages.dev',
}))

const SAMPLE_CYLINDERS = [
  {
    id: 'c1',
    NewMC: 'DA-301M',
    Serial_NOW: '63469',
    Type: 'D',
    Diameter: '30',
    Gauge: '28',
    Location: 'GK3',
    Standard: 'DA-301M',
  },
  {
    id: 'c2',
    NewMC: '',
    Serial_NOW: '68756',
    Type: 'S',
    Diameter: '34"',
    Gauge: '24G',
    Location: 'Spare GK3',
  },
]

describe('Cylinder QR print layout & modal labels', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('prints all 6 labeled rows in priority order with formatted Type, Diameter, and Gauge', async () => {
    let writtenHtml = ''
    const mockWin = {
      document: {
        write: vi.fn((html) => {
          writtenHtml = html
        }),
        close: vi.fn(),
      },
    }
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockWin)

    await printAllQR(SAMPLE_CYLINDERS)

    expect(openSpy).toHaveBeenCalledTimes(1)
    expect(mockWin.document.close).toHaveBeenCalledTimes(1)

    // Repair URL payload remains intact
    expect(QRCode.toString).toHaveBeenCalledWith(
      'https://textileops-cmms.pages.dev/repair/63469',
      expect.any(Object)
    )

    const doc = new DOMParser().parseFromString(writtenHtml, 'text/html')
    const cards = Array.from(doc.querySelectorAll('.label'))
    expect(cards).toHaveLength(2)

    const firstCardRows = Array.from(cards[0].querySelectorAll('.meta')).map((el) =>
      `${el.querySelector('.meta-k')?.textContent?.trim()} ${el.querySelector('.meta-v')?.textContent?.trim()}`
    )
    expect(firstCardRows).toEqual([
      'เครื่องปัจจุบัน: DA-301M',
      'ซีเรียลปัจจุบัน: 63469',
      'ประเภท: Double',
      'เส้นผ่าศูนย์: 30"',
      'เกจ: 28G',
      'ตำแหน่ง: GK3',
    ])
    expect(cards[0].querySelector('.meta-primary')?.textContent).toContain('DA-301M')
    // Aligned two-column table CSS keeps label & value columns straight vertically
    const styleText = doc.querySelector('style')?.textContent || ''
    expect(styleText).toContain('display: table')
    expect(styleText).toContain('display: table-row')
    expect(styleText).toContain('display: table-cell')

    // Spare cylinder with empty NewMC falls back to ไม่มีเครื่อง and does not double-append units
    const secondCardRows = Array.from(cards[1].querySelectorAll('.meta')).map((el) =>
      `${el.querySelector('.meta-k')?.textContent?.trim()} ${el.querySelector('.meta-v')?.textContent?.trim()}`
    )
    expect(secondCardRows).toEqual([
      'เครื่องปัจจุบัน: ไม่มีเครื่อง',
      'ซีเรียลปัจจุบัน: 68756',
      'ประเภท: Single',
      'เส้นผ่าศูนย์: 34"',
      'เกจ: 24G',
      'ตำแหน่ง: Spare GK3',
    ])

    openSpy.mockRestore()
  })

  it('BatchQRModal displays the 6 new Thai field badges instead of hardcoded Serial pill', () => {
    render(<BatchQRModal open onClose={vi.fn()} cylinders={SAMPLE_CYLINDERS} />)

    expect(screen.queryByText('Serial (เสมอ)')).not.toBeInTheDocument()
    expect(screen.getByText('เครื่องปัจจุบัน')).toBeInTheDocument()
    expect(screen.getByText('ซีเรียลปัจจุบัน')).toBeInTheDocument()
    expect(screen.getByText('ประเภท')).toBeInTheDocument()
    expect(screen.getByText('เส้นผ่าศูนย์')).toBeInTheDocument()
    expect(screen.getByText('เกจ')).toBeInTheDocument()
    expect(screen.getByText('ตำแหน่ง')).toBeInTheDocument()
  })

  it('CylinderQRModal displays and prints the formatted 6-field Thai rows', () => {
    let writtenHtml = ''
    const mockWin = {
      document: {
        write: vi.fn((html) => {
          writtenHtml = html
        }),
        close: vi.fn(),
      },
    }
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockWin)

    render(<CylinderQRModal open onClose={vi.fn()} cylinder={SAMPLE_CYLINDERS[0]} />)

    expect(screen.getByText('DA-301M (63469)')).toBeInTheDocument()
    expect(screen.getByText('เครื่องปัจจุบัน')).toBeInTheDocument()
    expect(screen.getByText('DA-301M')).toBeInTheDocument()
    expect(screen.getByText('ซีเรียลปัจจุบัน')).toBeInTheDocument()
    expect(screen.getByText('63469')).toBeInTheDocument()
    expect(screen.getByText('Double')).toBeInTheDocument()
    expect(screen.getByText('30"')).toBeInTheDocument()
    expect(screen.getByText('28G')).toBeInTheDocument()
    expect(screen.getByText('GK3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /พิมพ์/ }))
    const doc = new DOMParser().parseFromString(writtenHtml, 'text/html')
    const rows = Array.from(doc.querySelectorAll('.info-row')).map((el) =>
      `${el.querySelector('.k')?.textContent?.trim()}:${el.querySelector('.v')?.textContent?.trim()}`
    )
    expect(rows).toEqual([
      'เครื่องปัจจุบัน:DA-301M',
      'ซีเรียลปัจจุบัน:63469',
      'ประเภท:Double',
      'เส้นผ่าศูนย์:30"',
      'เกจ:28G',
      'ตำแหน่ง:GK3',
    ])

    openSpy.mockRestore()
  })

  it('QRSettingsModal keeps canonical Thai field order when toggling fields', () => {
    const onClose = vi.fn()
    render(<QRSettingsModal open onClose={onClose} />)

    // Toggle NewMC off and back on, verifying it stays in position 1 (NewMC -> Serial_NOW -> ...)
    fireEvent.click(screen.getAllByText('เครื่องปัจจุบัน')[0])
    fireEvent.click(screen.getAllByText('เครื่องปัจจุบัน')[0])
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }))

    const saved = JSON.parse(localStorage.getItem('cyl_qr_settings'))
    expect(saved.displayFields).toEqual([
      'NewMC',
      'Serial_NOW',
      'Type',
      'Diameter',
      'Gauge',
      'Location',
    ])
  })
})
