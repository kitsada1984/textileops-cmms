import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import SettingsPage from './SettingsPage'
import * as telegramUtils from '../../utils/telegram'

let mockCanEdit = true
let mockActiveProvider = 'supabase'
let mockUser = { id: 'u1', username: 'admin', role: 'admin' }
const realtimeRegistrations = []
const mockToast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
let mockMaybeSingleData = {
  data: {
    value: JSON.stringify({
      bot_token: 'db-tg-token',
      admins: [{ name: 'Admin One', chat_id: '111' }],
      supervisors: [],
      technicians: [],
    }),
  },
}

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, refreshUser: vi.fn() }),
  hashPassword: vi.fn(),
  hashSaltedPassword: vi.fn(),
  verifySupabasePassword: vi.fn().mockResolvedValue(true),
  hasPerm: () => mockCanEdit,
  canAccess: () => true,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canEdit: mockCanEdit, canDelete: mockCanEdit }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: (tables, cb, opts) => {
    realtimeRegistrations.push({ tables, cb, opts })
  },
}))

const setAuthTokenMock = vi.fn()

vi.mock('../../api/d1Client', () => ({
  getAuthToken: () => 'tok-123',
  setAuthToken: (...args) => setAuthTokenMock(...args),
}))

vi.mock('../../api/dbClient', () => ({
  getActiveDbProvider: () => mockActiveProvider,
  db: {
    from: vi.fn((table) => {
      if (table === 'appconfigs') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue(mockMaybeSingleData),
            })),
          })),
        }
      }
      if (table === 'users') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'u1', role: 'admin', password_hash: 'h', password_salt: 's' },
                error: null,
              }),
            })),
          })),
        }
      }
      return {
        select: vi.fn().mockResolvedValue({ data: null, count: 0 }),
      }
    }),
  },
}))

vi.mock('../../utils/line', () => ({
  fetchLineContacts: vi.fn().mockResolvedValue({ ok: true, contacts: [] }),
  loadLineSettings: vi.fn().mockReturnValue({ provider: 'line_oa', channel_access_token: 'line-tok', supervisors: [], technicians: [], needle_keepers: [] }),
  loadLineSettingsDB: vi.fn().mockResolvedValue({ provider: 'line_oa', channel_access_token: 'line-tok', supervisors: [], technicians: [], needle_keepers: [] }),
  saveLineSettingsDB: vi.fn().mockResolvedValue(undefined),
  testLineNotification: vi.fn().mockResolvedValue({ ok: true }),
  DEFAULT_LINE_SETTINGS: { provider: 'line_oa', channel_access_token: '', supervisors: [], technicians: [], needle_keepers: [] },
}))

vi.mock('../../utils/telegram', () => ({
  fetchTelegramContacts: vi.fn().mockResolvedValue({ ok: true, contacts: [] }),
  loadTelegramSettings: vi.fn().mockReturnValue({ bot_token: 'local-tok', admins: [{ name: 'Admin One', chat_id: '111' }], supervisors: [], technicians: [] }),
  loadTelegramSettingsDB: vi.fn().mockResolvedValue({ bot_token: 'db-tg-token', admins: [{ name: 'Admin One', chat_id: '111' }], supervisors: [], technicians: [] }),
  saveTelegramSettingsDB: vi.fn().mockResolvedValue(undefined),
  saveTelegramSettings: vi.fn(),
  testTelegram: vi.fn().mockResolvedValue({ ok: true }),
}))

vi.mock('../../utils/geminiVision', () => ({
  DEFAULT_GEMINI_MODEL: 'gemini-2.0-flash',
  getGeminiConfig: vi.fn().mockResolvedValue({ apiKey: 'gem-key', model: 'gemini-2.0-flash' }),
  saveGeminiConfig: vi.fn().mockResolvedValue(undefined),
  testGeminiConnection: vi.fn().mockResolvedValue({ modelUsed: 'gemini-2.0-flash' }),
}))

vi.mock('../../utils/technicianSync', () => ({
  syncNotificationTechsToRegistry: vi.fn().mockResolvedValue({ createdCount: 0, updatedCount: 0, createdNames: [] }),
}))

describe('SettingsPage guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    realtimeRegistrations.length = 0
    mockCanEdit = true
    mockActiveProvider = 'd1'
    mockUser = { id: 'u1', username: 'admin', role: 'admin' }
    mockMaybeSingleData = {
      data: {
        value: JSON.stringify({
          bot_token: 'db-tg-token',
          admins: [{ name: 'Admin One', chat_id: '111' }],
          supervisors: [],
          technicians: [],
        }),
      },
    }
  })

  it('disables System Admin add/edit/delete controls when canEdit is false', async () => {
    mockCanEdit = false
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')

    const addAdminBtn = screen.getByRole('button', { name: /\+ เพิ่มแอดมิน/ })
    expect(addAdminBtn).toBeDisabled()

    const editAdminBtn = screen.getByTitle(/แก้ไขข้อมูลแอดมิน/)
    expect(editAdminBtn).toBeDisabled()

    const deleteAdminBtn = screen.getByTitle(/ลบแอดมิน/)
    expect(deleteAdminBtn).toBeDisabled()
  })

  it('registers appconfigs realtime listener with syncOnFocus: false and preserves dirty edits during realtime pings', async () => {
    render(<SettingsPage />)
    const tokenInput = await screen.findByDisplayValue('db-tg-token')

    const appConfigReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    expect(appConfigReg?.opts?.syncOnFocus).toBe(false)

    fireEvent.change(tokenInput, { target: { value: 'unsaved-user-token' } })
    expect(tokenInput).toHaveValue('unsaved-user-token')

    await act(async () => {
      await appConfigReg.cb()
    })

    expect(screen.getByPlaceholderText('123456789:AAF…')).toHaveValue('unsaved-user-token')
  })

  it('stores the fresh token returned by change-password so the D1 session survives', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, token: 'fresh-token' }),
    }))

    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')

    fireEvent.change(screen.getByPlaceholderText('กรอกรหัสผ่านปัจจุบัน'), { target: { value: 'old-pass' } })
    fireEvent.change(screen.getByPlaceholderText('รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)'), { target: { value: 'new-pass' } })
    fireEvent.change(screen.getByPlaceholderText('พิมพ์รหัสผ่านซ้ำ'), { target: { value: 'new-pass' } })
    fireEvent.click(screen.getByRole('button', { name: /set_pwd_btn/i }))

    await waitFor(() => {
      expect(setAuthTokenMock).toHaveBeenCalledWith('fresh-token')
    })
  })

  it('does not mutate UI tg.admins state when saveTelegramSettingsDB fails in handleConfirmAdminAction', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    }))
    telegramUtils.saveTelegramSettingsDB.mockRejectedValueOnce(new Error('DB write failed'))

    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')

    fireEvent.click(screen.getByRole('button', { name: /\+ เพิ่มแอดมิน/ }))
    fireEvent.change(screen.getByPlaceholderText('เช่น กฤษดา (Admin)'), { target: { value: 'Bad Admin' } })
    fireEvent.change(screen.getByPlaceholderText('เช่น 6981653027 หรือ -100...'), { target: { value: '222' } })
    fireEvent.change(screen.getByPlaceholderText('กรอกรหัสผ่านเพื่อยืนยัน'), { target: { value: 'secret123' } })
    fireEvent.click(screen.getByRole('button', { name: /ถัดไป/i }))

    const confirmBtn = await screen.findByRole('button', { name: /ยืนยันและบันทึกข้อมูล/ })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(telegramUtils.saveTelegramSettingsDB).toHaveBeenCalled()
    })
    expect(screen.queryByText('Chat ID: 222')).not.toBeInTheDocument()
  }, 15000)
})
