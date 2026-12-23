import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrderTechModal } from './WorkOrderTechModal'

// Characterization: lock the tech modal exactly as WorkOrders rendered it.
const techForm = {
  id: 'TECH-001',
  Technician_ID: 'TECH-001',
  Name: 'ช่างA',
  Phone: '',
  SkillLevel: 'Senior',
  Specialization: '',
  Status: 'ACTIVE',
  Line_ID: '',
  Telegram_ID: '',
  Avatar_URL: '',
  User_ID: '',
}

function renderModal(over = {}) {
  const handlers = {
    setTechModalOpen: vi.fn(),
    setTechForm: vi.fn(),
    handleSaveTech: vi.fn(),
    handleSelectUserForTech: vi.fn(),
    ...over,
  }
  render(
    <WorkOrderTechModal
      techModalOpen
      editingTechId={null}
      techForm={techForm}
      selectedUserId=""
      systemUsers={[]}
      technicians={[]}
      {...handlers}
    />
  )
  return handlers
}

describe('WorkOrderTechModal characterization', () => {
  it('shows the add form with name field', () => {
    renderModal()

    expect(screen.getByDisplayValue('ช่างA')).toBeInTheDocument()
  })

  it('routes save to its handler', () => {
    const h = renderModal()

    fireEvent.click(screen.getByText('บันทึก'))
    expect(h.handleSaveTech).toHaveBeenCalled()
  })

  it('shows the edit title when editing an existing tech', () => {
    renderModal({ editingTechId: 'TECH-001' })

    expect(screen.getByText(/แก้ไข/)).toBeInTheDocument()
  })

  it('closes through the modal X button', () => {
    const h = renderModal()

    fireEvent.click(screen.getByTitle('ปิดหน้าต่าง'))
    expect(h.setTechModalOpen).toHaveBeenCalledWith(false)
  })

  it('C14/C8: disables LINE and Telegram routing ID inputs when canManageRoutingIds is false', () => {
    renderModal({
      techForm: {
        Name: 'ช่างA',
        Line_ID: 'U-LOCKED',
        Telegram_ID: 'TG-LOCKED',
      },
      canManageRoutingIds: false,
    })

    expect(screen.getByDisplayValue('U-LOCKED')).toBeDisabled()
    expect(screen.getByDisplayValue('TG-LOCKED')).toBeDisabled()
    expect(screen.getByText(/เฉพาะ Admin เท่านั้นที่แก้ไขหรือล้าง LINE User ID ได้/)).toBeInTheDocument()
    expect(screen.getByText(/เฉพาะ Admin เท่านั้นที่แก้ไขหรือล้าง Telegram Chat ID ได้/)).toBeInTheDocument()
  })

  it('BUG-007 (D7): does not claim automatic LINE User ID binding for non-admin user quick-select', () => {
    renderModal({
      techForm: {
        ...techForm,
        Line_ID: 'U-PREFILLED',
      },
      systemUsers: [
        { id: 'u-line', full_name: 'สมชาย', role: 'technician', line_user_id: 'U-PREFILLED' },
      ],
      canManageRoutingIds: false,
    })

    expect(screen.queryByText(/ดึงชื่อ & LINE User ID อัตโนมัติ/)).not.toBeInTheDocument()
    expect(screen.queryByText(/✓ ผูก LINE ID แล้ว/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ดึงชื่อและ LINE User ID มากรอกให้อัตโนมัติทันที/)).not.toBeInTheDocument()
  })
})
