import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import UsersPage from './Users'

const mockToast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
const mockSave = vi.fn().mockResolvedValue({})

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    useAuth: () => ({ user: { id: 'u-admin', username: 'admin', role: 'admin' }, refreshUser: vi.fn() }),
  }
})

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: [],
    loading: false,
    load: vi.fn(),
    save: mockSave,
    remove: vi.fn(),
  }),
}))

describe('UsersPage username validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects whitespace-only username instead of saving empty string', async () => {
    render(<UsersPage />)

    fireEvent.click(screen.getAllByRole('button', { name: /เพิ่มผู้ใช้/ })[0])
    const usernameInput = await screen.findByPlaceholderText('เช่น john, tech01')
    fireEvent.change(usernameInput, { target: { value: '   ' } })

    const passwordInput = screen.getByPlaceholderText('ระบุรหัสผ่าน')
    fireEvent.change(passwordInput, { target: { value: 'pass1234' } })

    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    expect(mockToast.error).toHaveBeenCalledWith('ต้องระบุชื่อผู้ใช้')
    expect(mockSave).not.toHaveBeenCalled()
  })
})
