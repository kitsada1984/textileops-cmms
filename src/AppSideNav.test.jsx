import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AppSideNav } from './AppSideNav'

vi.mock('./contexts/AuthContext', () => ({
  canAccess: (user, permKey) => {
    if (Array.isArray(permKey)) {
      return permKey.some((k) => user?.permissions?.includes(k) || user?.role === 'admin')
    }
    return user?.permissions?.includes(permKey) || user?.role === 'admin'
  },
}))

describe('AppSideNav', () => {
  const dummyT = (k) => k

  it('renders unified spareparts nav item and marks active when on /spareparts', () => {
    const user = { role: 'admin' }
    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <AppSideNav dark={true} user={user} t={dummyT} setSideOpen={vi.fn()} />
      </MemoryRouter>
    )

    const sparePartsLink = screen.getByText('nav_spareparts').closest('a')
    expect(sparePartsLink).toHaveClass('active')
  })

  it('marks /spareparts nav item as active when on /purchasing or /stock sub-routes', () => {
    const user = { role: 'admin' }
    const { unmount } = render(
      <MemoryRouter initialEntries={['/purchasing']}>
        <AppSideNav dark={true} user={user} t={dummyT} setSideOpen={vi.fn()} />
      </MemoryRouter>
    )

    const sparePartsLink1 = screen.getByText('nav_spareparts').closest('a')
    expect(sparePartsLink1).toHaveClass('active')
    unmount()

    render(
      <MemoryRouter initialEntries={['/stock']}>
        <AppSideNav dark={true} user={user} t={dummyT} setSideOpen={vi.fn()} />
      </MemoryRouter>
    )
    const sparePartsLink2 = screen.getByText('nav_spareparts').closest('a')
    expect(sparePartsLink2).toHaveClass('active')
  })

  it('shows inventory section if user has at least one of spareparts/purchasing/stock permissions', () => {
    const user = { role: 'technician', permissions: ['purchasing'] }
    render(
      <MemoryRouter initialEntries={['/spareparts']}>
        <AppSideNav dark={true} user={user} t={dummyT} setSideOpen={vi.fn()} />
      </MemoryRouter>
    )

    expect(screen.getByText('nav_spareparts')).toBeInTheDocument()
  })

  it('hides inventory section if user has none of the inventory permissions', () => {
    const user = { role: 'viewer', permissions: ['dashboard'] }
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppSideNav dark={true} user={user} t={dummyT} setSideOpen={vi.fn()} />
      </MemoryRouter>
    )

    expect(screen.queryByText('nav_spareparts')).not.toBeInTheDocument()
  })
})
