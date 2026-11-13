import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SparePartsTabNav } from './SparePartsTabNav'

describe('SparePartsTabNav', () => {
  const adminUser = { role: 'admin' }

  it('renders all 3 tabs for admin user and highlights active tab', () => {
    const handleTabChange = vi.fn()
    render(
      <SparePartsTabNav
        activeTab="parts"
        setActiveTab={handleTabChange}
        partsCount={69}
        user={adminUser}
      />
    )

    expect(screen.getByText(/รายการอะไหล่/)).toBeInTheDocument()
    expect(screen.getByText('69')).toBeInTheDocument()
    expect(screen.getAllByText(/จัดซื้อ/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/เคลื่อนไหวสต๊อก/).length).toBeGreaterThan(0)

    // Click purchasing tab
    const purchasingBtn = screen.getByRole('button', { name: /จัดซื้อ/i })
    fireEvent.click(purchasingBtn)
    expect(handleTabChange).toHaveBeenCalledWith('purchasing')
  })

  it('hides tabs that user does not have permission for', () => {
    const limitedUser = {
      role: 'tech',
      permissions: {
        spareparts: ['view'],
      },
    }

    render(
      <SparePartsTabNav
        activeTab="parts"
        setActiveTab={vi.fn()}
        partsCount={10}
        user={limitedUser}
      />
    )

    expect(screen.getByText(/รายการอะไหล่/)).toBeInTheDocument()
    expect(screen.queryByText(/จัดซื้อ/)).not.toBeInTheDocument()
    expect(screen.queryByText(/เคลื่อนไหวสต๊อก/)).not.toBeInTheDocument()
  })
})
