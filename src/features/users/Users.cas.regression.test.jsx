import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import UsersPage from './Users'

const mocks = vi.hoisted(() => ({
  save: vi.fn().mockResolvedValue({}),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  get: vi.fn(),
  row: {
    id: 'u1',
    username: 'bob',
    full_name: 'Bob',
    role: 'viewer',
    status: 'active',
    permissions: {},
    updated_at: 'V1',
  },
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    useAuth: () => ({ user: { id: 'admin', username: 'admin', role: 'admin' }, refreshUser: vi.fn() }),
  }
})

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    UserAPI: { ...(orig.UserAPI || {}), get: mocks.get },
  }
})

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: [mocks.row],
    loading: false,
    load: vi.fn(),
    save: mocks.save,
    remove: vi.fn(),
  }),
}))

describe('A-26 Users edit CAS', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockResolvedValue({ ...mocks.row, updated_at: 'V2' })
  })

  it('refreshes the stale version after a conflict so a retry can succeed', async () => {
    mocks.save
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'RECORD_CONFLICT' }))
      .mockResolvedValueOnce({})

    render(<UsersPage />)
    fireEvent.click(await screen.findByTitle('แก้ไข'))
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น',
        expect.stringContaining('โหลดเวอร์ชันล่าสุด')
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => {
      expect(mocks.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'u1' }),
        { expectedUpdatedAt: 'V2' }
      )
    })
  })

  it('guards an existing user edit with expectedUpdatedAt', async () => {
    render(<UsersPage />)
    fireEvent.click(await screen.findByTitle('แก้ไข'))
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'u1', username: 'bob' }),
        { expectedUpdatedAt: 'V1' }
      )
    })
  })
})
