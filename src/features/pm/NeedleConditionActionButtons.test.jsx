import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import NeedleConditionActionButtons from './NeedleConditionActionButtons'

describe('NeedleConditionActionButtons', () => {
  const defaultProps = {
    canAdd: true,
    openQrScanner: vi.fn(),
    onOpenCreateForm: vi.fn(),
    cols: [{ field: 'serial', label: 'ซีเรียล' }],
    displayRows: [{ serial: 'SN-001' }],
    loadData: vi.fn(),
    loading: false,
  }

  it('renders all action buttons with compact styling when canAdd is true', () => {
    render(<NeedleConditionActionButtons {...defaultProps} />)

    const row = screen.getByTestId('needle-condition-action-buttons-row')
    expect(row).toBeInTheDocument()

    expect(screen.getByText('สแกน QR บันทึกสภาพเข็ม')).toBeInTheDocument()
    expect(screen.getByText('เพิ่มข้อมูล')).toBeInTheDocument()
    expect(screen.getByTitle('รีเฟรชข้อมูล')).toBeInTheDocument()
  })

  it('hides entry action buttons when canAdd is false', () => {
    render(<NeedleConditionActionButtons {...defaultProps} canAdd={false} />)

    expect(screen.queryByText('สแกน QR บันทึกสภาพเข็ม')).not.toBeInTheDocument()
    expect(screen.queryByText('เพิ่มข้อมูล')).not.toBeInTheDocument()
    expect(screen.getByTitle('รีเฟรชข้อมูล')).toBeInTheDocument()
  })

  it('calls openQrScanner when clicking QR scan button', () => {
    const openQrScanner = vi.fn()
    render(<NeedleConditionActionButtons {...defaultProps} openQrScanner={openQrScanner} />)

    fireEvent.click(screen.getByText('สแกน QR บันทึกสภาพเข็ม'))
    expect(openQrScanner).toHaveBeenCalledTimes(1)
  })

  it('calls onOpenCreateForm when clicking create button', () => {
    const onOpenCreateForm = vi.fn()
    render(<NeedleConditionActionButtons {...defaultProps} onOpenCreateForm={onOpenCreateForm} />)

    fireEvent.click(screen.getByText('เพิ่มข้อมูล'))
    expect(onOpenCreateForm).toHaveBeenCalledTimes(1)
  })

  it('calls loadData when clicking refresh button', () => {
    const loadData = vi.fn()
    render(<NeedleConditionActionButtons {...defaultProps} loadData={loadData} />)

    fireEvent.click(screen.getByTitle('รีเฟรชข้อมูล'))
    expect(loadData).toHaveBeenCalledTimes(1)
  })

  it('disables refresh button when loading is true', () => {
    render(<NeedleConditionActionButtons {...defaultProps} loading={true} />)

    expect(screen.getByTitle('รีเฟรชข้อมูล')).toBeDisabled()
  })
})
