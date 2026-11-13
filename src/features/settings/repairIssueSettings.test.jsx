import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { RepairIssueSettings } from './repairIssueSettings'
import * as repairIssueOptions from '../repairflow/repairIssueOptions'

describe('RepairIssueSettings component', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repairIssueOptions, 'loadRepairIssueOptions').mockResolvedValue({
      easy: [
        { id: 'e1', label: 'เข็มหัก', icon: '🪡' },
        { id: 'e2', label: 'เส้นเข็ม', icon: '🧵' },
      ],
      complex: [
        { id: 'c1', label: 'มอเตอร์ร้อน', icon: '🔥' },
      ],
    })
    vi.spyOn(repairIssueOptions, 'saveRepairIssueOptions').mockResolvedValue({ success: true })
  })

  it('renders tabs and loads existing issues', async () => {
    const { container } = render(<RepairIssueSettings canEdit={true} />)
    // wait for load
    await waitFor(() => {
      expect(screen.getByText(/เข็มหัก/)).toBeInTheDocument()
    })
    expect(screen.getByText('เส้นเข็ม')).toBeInTheDocument()
    expect(screen.getByText(/⚡ งานทั่วไป/)).toBeInTheDocument()
    expect(screen.getByText(/🛡️ งานยาก/)).toBeInTheDocument()
  })

  it('switches between easy and complex tabs', async () => {
    render(<RepairIssueSettings canEdit={true} />)
    await screen.findByText('เข็มหัก')

    fireEvent.click(screen.getByText(/🛡️ งานยาก/))

    expect(await screen.findByText('มอเตอร์ร้อน')).toBeInTheDocument()
    expect(screen.queryByText('เข็มหัก')).toBeNull()
  })

  it('allows adding a new issue to the current tab', async () => {
    render(<RepairIssueSettings canEdit={true} />)
    await screen.findByText('เข็มหัก')

    const input = screen.getByPlaceholderText(/พิมพ์ชื่ออาการเสีย/)
    fireEvent.change(input, { target: { value: 'ด้ายติดขัด' } })

    const addBtn = screen.getByRole('button', { name: /เพิ่มตัวเลือก/ })
    fireEvent.click(addBtn)

    expect(await screen.findByText('ด้ายติดขัด')).toBeInTheDocument()
  })

  it('allows deleting an issue', async () => {
    render(<RepairIssueSettings canEdit={true} />)
    await screen.findByText('เข็มหัก')

    const deleteButtons = screen.getAllByTitle('ลบตัวเลือกนี้')
    fireEvent.click(deleteButtons[0])

    expect(screen.queryByText('เข็มหัก')).toBeNull()
  })

  it('saves updated issues on clicking save button', async () => {
    render(<RepairIssueSettings canEdit={true} />)
    await screen.findByText('เข็มหัก')

    const saveBtn = screen.getByRole('button', { name: /บันทึกการตั้งค่าตัวเลือก/ })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(repairIssueOptions.saveRepairIssueOptions).toHaveBeenCalled()
    })
  })
})
