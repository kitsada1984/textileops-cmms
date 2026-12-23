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
let mockAppConfigResponses = {}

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
            eq: vi.fn((column, value) => ({
              maybeSingle: vi.fn().mockResolvedValue(
                column === 'key' && Object.prototype.hasOwnProperty.call(mockAppConfigResponses, value)
                  ? mockAppConfigResponses[value]
                  : mockMaybeSingleData
              ),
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
  refreshGeminiConfig: vi.fn().mockResolvedValue({
    config: { apiKey: 'gem-key', model: 'gemini-2.0-flash', isEnabled: true },
    updatedAt: 'GV1',
  }),
  saveGeminiConfig: vi.fn().mockResolvedValue(undefined),
  saveGeminiConfigVersioned: vi.fn().mockResolvedValue(undefined),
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
    mockAppConfigResponses = {}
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

  it('syncs localStorage baseline after loading Telegram settings from DB (B-02)', async () => {
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')
    expect(telegramUtils.saveTelegramSettings).toHaveBeenCalledWith(
      expect.objectContaining({ bot_token: 'db-tg-token' })
    )
  })

  it('blocks LINE save when the LINE settings read failed (C-01)', async () => {
    mockAppConfigResponses.line_settings = {
      data: null,
      error: { message: 'D1 read timeout' },
    }

    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')

    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า LINE/i }))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(telegramUtils.saveTelegramSettingsDB).not.toHaveBeenCalled()
    const lineModule = await import('../../utils/line')
    expect(lineModule.saveLineSettingsDB).not.toHaveBeenCalled()
  })

  it('blocks Telegram save when the Telegram settings read failed (C-01)', async () => {
    mockAppConfigResponses.telegram_settings = {
      data: null,
      error: { message: 'D1 read timeout' },
    }

    render(<SettingsPage />)
    await waitFor(() => expect(mockAppConfigResponses.telegram_settings).toBeDefined())
    await screen.findByRole('button', { name: /^บันทึก$/i })

    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(telegramUtils.saveTelegramSettingsDB).not.toHaveBeenCalled()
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

  it('B6: keeps the load-error guard when a previously failed section is dirty and skipped during reload', async () => {
    mockAppConfigResponses.telegram_settings = { data: null, error: { message: 'transient timeout' } }
    render(<SettingsPage />)
    const tokenInput = await screen.findByDisplayValue('local-tok')

    fireEvent.change(tokenInput, { target: { value: 'unsaved-tg-token' } })
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    await act(async () => { await appCfgReg.cb() })

    telegramUtils.saveTelegramSettingsDB.mockClear()
    mockToast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(telegramUtils.saveTelegramSettingsDB).not.toHaveBeenCalled()
  })

  it('B10: clears settingsLoadError after a later successful reload so saves work again', async () => {
    mockAppConfigResponses.line_settings = { data: null, error: { message: 'transient timeout' } }
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    mockAppConfigResponses.line_settings = { data: null, error: null }
    await act(async () => { await appCfgReg.cb() })
    const lineModule = await import('../../utils/line')
    lineModule.saveLineSettingsDB.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า LINE/i }))
    await waitFor(() => expect(lineModule.saveLineSettingsDB).toHaveBeenCalled())
  })

  it('A-2: SettingsPage loads Gemini cloud-first with version and saves with CAS expectedUpdatedAt', async () => {
    const gemini = await import('../../utils/geminiVision')
    render(<SettingsPage />)
    await screen.findByDisplayValue('gem-key')
    expect(gemini.refreshGeminiConfig).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า Gemini/i }))
    await waitFor(() => {
      expect(gemini.saveGeminiConfigVersioned).toHaveBeenCalledWith(
        expect.objectContaining({ apiKey: 'gem-key', model: 'gemini-2.0-flash' }),
        { expectedUpdatedAt: 'GV1' }
      )
    })
  })

  it('A2 follow-up: a non-admin model save keeps the server-managed Gemini config enabled', async () => {
    const gemini = await import('../../utils/geminiVision')
    mockUser = { id: 'u2', username: 'editor', role: 'editor' }
    gemini.refreshGeminiConfig.mockResolvedValue({
      config: { model: 'gemini-2.0-flash', isEnabled: true },
      updatedAt: 'GV1',
    })
    render(<SettingsPage />)
    await waitFor(() => expect(gemini.refreshGeminiConfig).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า Gemini/i }))
    await waitFor(() => {
      expect(gemini.saveGeminiConfigVersioned).toHaveBeenCalledWith(
        expect.objectContaining({ apiKey: '', model: 'gemini-2.0-flash', isEnabled: true }),
        { expectedUpdatedAt: 'GV1' }
      )
    })

    gemini.refreshGeminiConfig.mockResolvedValue({
      config: { apiKey: 'gem-key', model: 'gemini-2.0-flash', isEnabled: true },
      updatedAt: 'GV1',
    })
  })

  it('B-6: a LINE read failure does not block saving the Telegram section', async () => {
    mockAppConfigResponses.line_settings = { data: null, error: { message: 'line down' } }
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))
    await waitFor(() => expect(telegramUtils.saveTelegramSettingsDB).toHaveBeenCalled())
  })

  it('A-9: a stale reload result does not overwrite a newer reload and dirty edits survive await', async () => {
    render(<SettingsPage />)
    const tokenInput = await screen.findByDisplayValue('db-tg-token')
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))

    // Simulate a dirty edit while an older reload is in flight.
    fireEvent.change(tokenInput, { target: { value: 'unsaved-tg-token' } })
    mockMaybeSingleData = {
      data: {
        value: JSON.stringify({
          bot_token: 'server-new-token',
          admins: [{ name: 'Admin One', chat_id: '111' }],
          supervisors: [],
          technicians: [],
        }),
      },
    }
    await act(async () => { await appCfgReg.cb() })
    expect(screen.getByPlaceholderText('123456789:AAF…')).toHaveValue('unsaved-tg-token')
  })

  it('A-19 regression: Telegram test button clears dirty flag so next reload applies server settings', async () => {
    render(<SettingsPage />)
    const tokenInput = await screen.findByDisplayValue('db-tg-token')
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    fireEvent.change(tokenInput, { target: { value: 'draft-tg-token' } })
    fireEvent.click(screen.getByRole('button', { name: /^ทดสอบการเชื่อมต่อ$/ }))
    await waitFor(() => expect(telegramUtils.saveTelegramSettingsDB).toHaveBeenCalled())

    mockMaybeSingleData = {
      data: {
        value: JSON.stringify({
          bot_token: 'server-refreshed-tg',
          admins: [{ name: 'Admin One', chat_id: '111' }],
          supervisors: [],
          technicians: [],
        }),
      },
    }
    await act(async () => { await appCfgReg.cb() })
    expect(screen.getByPlaceholderText('123456789:AAF…')).toHaveValue('server-refreshed-tg')
  })

  it('A-19 regression: LINE test button clears dirty flag so next reload applies server settings', async () => {
    const lineModule = await import('../../utils/line')
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')
    const lineReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    const lineInput = await screen.findByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')
    fireEvent.change(lineInput, { target: { value: 'draft-line-token' } })
    fireEvent.click(screen.getByRole('button', { name: /ทดสอบส่งข้อความเข้า LINE/ }))
    await waitFor(() => expect(lineModule.saveLineSettingsDB).toHaveBeenCalled())

    lineModule.loadLineSettingsDB.mockResolvedValue({
      provider: 'line_oa',
      channel_access_token: 'server-refreshed-line',
      supervisors: [],
      technicians: [],
      needle_keepers: [],
    })
    mockAppConfigResponses.line_settings = { data: { value: JSON.stringify({ provider: 'line_oa' }) }, error: null }
    await act(async () => { await lineReg.cb() })
    expect(screen.getByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')).toHaveValue('server-refreshed-line')
  })

  it('A-19 regression: failed Telegram test save keeps dirty draft across reload', async () => {
    telegramUtils.saveTelegramSettingsDB.mockRejectedValueOnce(new Error('DB down'))
    render(<SettingsPage />)
    const tokenInput = await screen.findByDisplayValue('db-tg-token')
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    fireEvent.change(tokenInput, { target: { value: 'draft-tg-failed' } })
    fireEvent.click(screen.getByRole('button', { name: /^ทดสอบการเชื่อมต่อ$/ }))
    await waitFor(() => expect(telegramUtils.saveTelegramSettingsDB).toHaveBeenCalled())

    mockMaybeSingleData = {
      data: {
        value: JSON.stringify({
          bot_token: 'server-refreshed-tg',
          admins: [{ name: 'Admin One', chat_id: '111' }],
          supervisors: [],
          technicians: [],
        }),
      },
    }
    await act(async () => { await appCfgReg.cb() })
    expect(screen.getByPlaceholderText('123456789:AAF…')).toHaveValue('draft-tg-failed')
  })

  it('A-19 regression: failed LINE test save keeps dirty draft across reload', async () => {
    const lineModule = await import('../../utils/line')
    lineModule.saveLineSettingsDB.mockRejectedValueOnce(new Error('DB down'))
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')
    const lineReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    const lineInput = await screen.findByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')
    fireEvent.change(lineInput, { target: { value: 'draft-line-failed' } })
    fireEvent.click(screen.getByRole('button', { name: /ทดสอบส่งข้อความเข้า LINE/ }))
    await waitFor(() => expect(lineModule.saveLineSettingsDB).toHaveBeenCalled())

    lineModule.loadLineSettingsDB.mockResolvedValue({
      provider: 'line_oa',
      channel_access_token: 'server-refreshed-line',
      supervisors: [],
      technicians: [],
      needle_keepers: [],
    })
    mockAppConfigResponses.line_settings = { data: { value: JSON.stringify({ provider: 'line_oa' }) }, error: null }
    await act(async () => { await lineReg.cb() })
    expect(screen.getByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')).toHaveValue('draft-line-failed')
  })

  it('AO-5 regression: slow initial Telegram read does not overwrite an unsaved edit', async () => {
    let resolveInitial
    mockMaybeSingleData = new Promise((resolve) => { resolveInitial = resolve })
    render(<SettingsPage />)
    const tokenInput = screen.getByPlaceholderText('123456789:AAF…')
    fireEvent.change(tokenInput, { target: { value: 'typed-tg' } })

    await act(async () => {
      resolveInitial({
        data: {
          value: JSON.stringify({
            bot_token: 'server-tg',
            admins: [{ name: 'Admin One', chat_id: '111' }],
            supervisors: [],
            technicians: [],
          }),
        },
        error: null,
      })
    })

    expect(tokenInput).toHaveValue('typed-tg')
  })

  it('AO-5 regression: slow initial LINE read does not overwrite an unsaved edit', async () => {
    const lineModule = await import('../../utils/line')
    let resolveLine
    lineModule.loadLineSettingsDB.mockImplementationOnce(
      () => new Promise((resolve) => { resolveLine = resolve })
    )
    render(<SettingsPage />)
    await waitFor(() => expect(lineModule.loadLineSettingsDB).toHaveBeenCalled())
    const lineInput = screen.getByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')
    fireEvent.change(lineInput, { target: { value: 'typed-line' } })

    await act(async () => {
      resolveLine({
        provider: 'line_oa',
        channel_access_token: 'server-line',
        supervisors: [],
        technicians: [],
        needle_keepers: [],
      })
    })

    expect(lineInput).toHaveValue('typed-line')
  })

  it('AO-5 regression: slow initial Gemini read does not overwrite an unsaved edit', async () => {
    const gemini = await import('../../utils/geminiVision')
    let resolveGemini
    gemini.refreshGeminiConfig.mockImplementationOnce(
      () => new Promise((resolve) => { resolveGemini = resolve })
    )
    render(<SettingsPage />)
    await waitFor(() => expect(gemini.refreshGeminiConfig).toHaveBeenCalled())
    const geminiInput = screen.getByPlaceholderText('AIzaSy...')
    fireEvent.change(geminiInput, { target: { value: 'typed-gemini-key' } })

    await act(async () => {
      resolveGemini({
        config: { apiKey: 'server-gemini-key', model: 'gemini-2.0-flash', isEnabled: true },
        updatedAt: 'GV1',
      })
    })

    expect(geminiInput).toHaveValue('typed-gemini-key')
  })

  it('AO-5 regression: a late initial Telegram read does not overwrite a newer reload result', async () => {
    let resolveInitial
    mockMaybeSingleData = new Promise((resolve) => { resolveInitial = resolve })
    render(<SettingsPage />)
    await screen.findByPlaceholderText('123456789:AAF…')
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))

    mockMaybeSingleData = {
      data: {
        value: JSON.stringify({
          bot_token: 'server-newer-token',
          admins: [{ name: 'Admin One', chat_id: '111' }],
          supervisors: [],
          technicians: [],
        }),
      },
      error: null,
    }
    await act(async () => { await appCfgReg.cb() })
    expect(screen.getByPlaceholderText('123456789:AAF…')).toHaveValue('server-newer-token')

    await act(async () => {
      resolveInitial({
        data: {
          value: JSON.stringify({
            bot_token: 'server-stale-token',
            admins: [{ name: 'Admin One', chat_id: '111' }],
            supervisors: [],
            technicians: [],
          }),
        },
        error: null,
      })
    })

    expect(screen.getByPlaceholderText('123456789:AAF…')).toHaveValue('server-newer-token')
  })

  it('AO-5 residual: dirty LINE section still validates the cloud read and blocks save on failure', async () => {
    const lineModule = await import('../../utils/line')
    render(<SettingsPage />)
    await screen.findByDisplayValue('db-tg-token')
    const lineReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    const lineInput = await screen.findByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')
    fireEvent.change(lineInput, { target: { value: 'draft-line-unsaved' } })

    mockAppConfigResponses.line_settings = { data: null, error: { message: 'line read down' } }
    await act(async () => { await lineReg.cb() })
    lineModule.saveLineSettingsDB.mockClear()
    mockToast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า LINE/i }))

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(lineModule.saveLineSettingsDB).not.toHaveBeenCalled()
  })

  it('AO-5 residual: dirty Telegram section still validates the cloud read and blocks save on failure', async () => {
    render(<SettingsPage />)
    const tokenInput = await screen.findByDisplayValue('db-tg-token')
    const appCfgReg = realtimeRegistrations.find((r) => Array.isArray(r.tables) && r.tables.includes('appconfigs'))
    fireEvent.change(tokenInput, { target: { value: 'draft-tg-unsaved' } })

    mockAppConfigResponses.telegram_settings = { data: null, error: { message: 'tg read down' } }
    await act(async () => { await appCfgReg.cb() })
    telegramUtils.saveTelegramSettingsDB.mockClear()
    mockToast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(telegramUtils.saveTelegramSettingsDB).not.toHaveBeenCalled()
  })

  it('AO-5 residual: dirty initial LINE draft still validates the cloud read and blocks save on failure', async () => {
    const lineModule = await import('../../utils/line')
    let resolveInitial
    mockMaybeSingleData = new Promise((resolve) => { resolveInitial = resolve })
    mockAppConfigResponses.line_settings = { data: null, error: { message: 'line read down' } }
    render(<SettingsPage />)
    const lineInput = screen.getByPlaceholderText('คัดลอกจาก LINE Developers Console > Messaging API')
    fireEvent.change(lineInput, { target: { value: 'draft-line-initial' } })

    await act(async () => {
      resolveInitial({
        data: {
          value: JSON.stringify({
            bot_token: 'server-tg',
            admins: [{ name: 'Admin One', chat_id: '111' }],
            supervisors: [],
            technicians: [],
          }),
        },
        error: null,
      })
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    lineModule.saveLineSettingsDB.mockClear()
    mockToast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า LINE/i }))

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(lineModule.saveLineSettingsDB).not.toHaveBeenCalled()
  })

  it('A-2 (v1.3.472): dirty initial Telegram draft still validates malformed JSON and blocks save', async () => {
    let resolveInitial
    mockMaybeSingleData = new Promise((resolve) => { resolveInitial = resolve })
    render(<SettingsPage />)
    const tokenInput = screen.getByPlaceholderText('123456789:AAF…')
    fireEvent.change(tokenInput, { target: { value: 'draft-tg-initial' } })

    await act(async () => {
      resolveInitial({
        data: { value: '{malformed-json' },
        error: null,
      })
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })

    telegramUtils.saveTelegramSettingsDB.mockClear()
    mockToast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
    expect(telegramUtils.saveTelegramSettingsDB).not.toHaveBeenCalled()
    expect(tokenInput).toHaveValue('draft-tg-initial')
  })

  it.each(['null', '[]', '123'])(
    'A-2 (v1.3.472): dirty initial Telegram draft rejects non-object JSON %s and blocks save',
    async (payload) => {
      let resolveInitial
      mockMaybeSingleData = new Promise((resolve) => { resolveInitial = resolve })
      render(<SettingsPage />)
      const tokenInput = screen.getByPlaceholderText('123456789:AAF…')
      fireEvent.change(tokenInput, { target: { value: 'draft-tg-nonobject' } })

      await act(async () => {
        resolveInitial({
          data: { value: payload },
          error: null,
        })
        await Promise.resolve()
      })
      await act(async () => { await Promise.resolve() })
      await act(async () => { await Promise.resolve() })

      telegramUtils.saveTelegramSettingsDB.mockClear()
      mockToast.error.mockClear()
      fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

      await waitFor(() => expect(mockToast.error).toHaveBeenCalled())
      expect(telegramUtils.saveTelegramSettingsDB).not.toHaveBeenCalled()
      expect(tokenInput).toHaveValue('draft-tg-nonobject')
    }
  )

  it('residual: Gemini save conflict refreshes the version snapshot so the draft can be retried', async () => {
    const gemini = await import('../../utils/geminiVision')
    render(<SettingsPage />)
    await screen.findByDisplayValue('gem-key')
    const geminiInput = screen.getByPlaceholderText('AIzaSy...')
    fireEvent.change(geminiInput, { target: { value: 'draft-gem-key' } })

    gemini.refreshGeminiConfig.mockClear()
    gemini.refreshGeminiConfig.mockResolvedValueOnce({
      config: { apiKey: 'peer-gem-key', model: 'gemini-2.0-flash', isEnabled: true },
      updatedAt: 'GV2',
    })
    gemini.saveGeminiConfigVersioned.mockRejectedValueOnce(
      Object.assign(new Error('มีการแก้ไขการตั้งค่า Gemini พร้อมกัน กรุณาลองใหม่อีกครั้ง'), {
        code: 'GEMINI_CONFIG_CONFLICT',
      })
    )
    mockToast.error.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า Gemini/i }))

    await waitFor(() => {
      expect(gemini.refreshGeminiConfig).toHaveBeenCalledTimes(1)
      expect(mockToast.error).toHaveBeenCalled()
    })
    expect(geminiInput).toHaveValue('draft-gem-key')
    expect(gemini.saveGeminiConfigVersioned).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'draft-gem-key' }),
      { expectedUpdatedAt: 'GV1' }
    )

    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า Gemini/i }))
    await waitFor(() => {
      expect(gemini.saveGeminiConfigVersioned).toHaveBeenLastCalledWith(
        expect.objectContaining({ apiKey: 'draft-gem-key' }),
        { expectedUpdatedAt: 'GV2' }
      )
    })
  })

  it('B14 round6: warns instead of reporting full success when server preserves protected Telegram fields', async () => {
    mockUser = { id: 'u-tech', username: 'tech1', role: 'technician' }
    const serverTg = {
      bot_token: 'db-tg-token',
      admins: [{ name: 'Admin One', chat_id: '111' }],
      supervisors: [],
      technicians: [{ name: 'Tech One', chat_id: 'old-tech-chat' }],
      needle_keepers: [],
    }
    mockAppConfigResponses.telegram_settings = {
      data: { value: JSON.stringify(serverTg) },
      error: null,
    }
    // Simulate server preserving the protected technicians array on save.
    telegramUtils.loadTelegramSettings.mockReturnValue(serverTg)
    mockToast.warning.mockClear()

    render(<SettingsPage />)
    const techInput = await screen.findByDisplayValue('old-tech-chat')
    fireEvent.change(techInput, { target: { value: 'new-tech-chat' } })
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => {
      expect(telegramUtils.saveTelegramSettingsDB).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(mockToast.warning).toHaveBeenCalled()
    })
    expect(screen.queryByText('บันทึกแล้ว ✓')).not.toBeInTheDocument()
  })

  it('C13: still syncs Telegram registry for admin when concurrent merge changes persisted technicians roster', async () => {
    const { syncNotificationTechsToRegistry } = await import('../../utils/technicianSync')
    mockUser = { id: 'u1', username: 'admin', role: 'admin' }
    const initialTg = {
      bot_token: 'db-tg-token',
      admins: [{ name: 'Admin One', chat_id: '111' }],
      supervisors: [],
      technicians: [{ name: 'Tech One', chat_id: 'old-tech-chat' }],
      needle_keepers: [],
    }
    const mergedTg = {
      ...initialTg,
      technicians: [
        { name: 'Tech One', chat_id: '' },
        { name: 'Tech Two', chat_id: 'added-by-other-admin' },
      ],
    }
    mockAppConfigResponses.telegram_settings = {
      data: { value: JSON.stringify(initialTg) },
      error: null,
    }
    telegramUtils.loadTelegramSettings.mockReturnValue(initialTg)
    telegramUtils.saveTelegramSettingsDB.mockImplementationOnce(async () => {
      telegramUtils.loadTelegramSettings.mockReturnValue(mergedTg)
    })
    syncNotificationTechsToRegistry.mockClear()
    mockToast.warning.mockClear()

    render(<SettingsPage />)
    const techInput = await screen.findByDisplayValue('old-tech-chat')
    fireEvent.change(techInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => {
      expect(syncNotificationTechsToRegistry).toHaveBeenCalledWith(
        mergedTg.technicians,
        'TELEGRAM',
        expect.objectContaining({
          previousNotificationTechs: [{ name: 'Tech One', chat_id: 'old-tech-chat' }],
        })
      )
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith(
      expect.stringContaining('ต้องใช้สิทธิ์ Admin'),
      expect.anything()
    )
  })

  it('C13/C8: still syncs LINE registry for admin when concurrent merge changes persisted technicians roster', async () => {
    const lineModule = await import('../../utils/line')
    const { syncNotificationTechsToRegistry } = await import('../../utils/technicianSync')
    mockUser = { id: 'u1', username: 'admin', role: 'admin' }
    const initialLine = {
      provider: 'line_oa',
      channel_access_token: 'db-line-tok',
      supervisors: [],
      technicians: [{ name: 'Line Tech One', user_id: 'U-OLD' }],
      needle_keepers: [],
    }
    const mergedLine = {
      ...initialLine,
      technicians: [
        { name: 'Line Tech One', user_id: '' },
        { name: 'Line Tech Two', user_id: 'U-OTHER-ADMIN' },
      ],
    }
    mockAppConfigResponses.line_settings = {
      data: { value: JSON.stringify(initialLine) },
      error: null,
    }
    lineModule.loadLineSettingsDB.mockResolvedValue(initialLine)
    lineModule.loadLineSettings.mockReturnValue(initialLine)
    lineModule.saveLineSettingsDB.mockImplementationOnce(async () => {
      lineModule.loadLineSettings.mockReturnValue(mergedLine)
    })
    syncNotificationTechsToRegistry.mockClear()
    mockToast.warning.mockClear()

    render(<SettingsPage />)
    const lineInput = await screen.findByDisplayValue('U-OLD')
    fireEvent.change(lineInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า LINE/i }))

    await waitFor(() => {
      expect(syncNotificationTechsToRegistry).toHaveBeenCalledWith(
        mergedLine.technicians,
        'LINE',
        expect.objectContaining({
          previousNotificationTechs: [{ name: 'Line Tech One', user_id: 'U-OLD' }],
        })
      )
    })
    expect(mockToast.warning).not.toHaveBeenCalledWith(
      expect.stringContaining('ต้องใช้สิทธิ์ Admin'),
      expect.anything()
    )
  })

  it('BUG-002 (B23): syncs Telegram registry from persisted merged roster so stale admin save cannot resurrect cleared ID', async () => {
    const { syncNotificationTechsToRegistry } = await import('../../utils/technicianSync')
    mockUser = { id: 'u1', username: 'admin', role: 'admin' }
    const staleTg = {
      bot_token: 'db-tg-token',
      admins: [{ name: 'Admin One', chat_id: '111' }],
      supervisors: [],
      technicians: [{ name: 'Tech One', chat_id: 'old-tech-chat' }],
      needle_keepers: [],
    }
    const mergedTgAfterOtherAdminClear = {
      ...staleTg,
      technicians: [{ name: 'Tech One', chat_id: '' }],
    }
    mockAppConfigResponses.telegram_settings = {
      data: { value: JSON.stringify(staleTg) },
      error: null,
    }
    telegramUtils.loadTelegramSettings.mockReturnValue(staleTg)
    telegramUtils.saveTelegramSettingsDB.mockImplementationOnce(async () => {
      telegramUtils.loadTelegramSettings.mockReturnValue(mergedTgAfterOtherAdminClear)
    })
    syncNotificationTechsToRegistry.mockClear()

    render(<SettingsPage />)
    await screen.findByDisplayValue('old-tech-chat')
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/i }))

    await waitFor(() => {
      expect(syncNotificationTechsToRegistry).toHaveBeenCalledWith(
        mergedTgAfterOtherAdminClear.technicians,
        'TELEGRAM',
        expect.objectContaining({
          previousNotificationTechs: [{ name: 'Tech One', chat_id: 'old-tech-chat' }],
        })
      )
    })
  })

  it('BUG-002 (B23): syncs LINE registry from persisted merged roster so stale admin save cannot resurrect cleared ID', async () => {
    const lineModule = await import('../../utils/line')
    const { syncNotificationTechsToRegistry } = await import('../../utils/technicianSync')
    mockUser = { id: 'u1', username: 'admin', role: 'admin' }
    const staleLine = {
      provider: 'line_oa',
      channel_access_token: 'db-line-tok',
      supervisors: [],
      technicians: [{ name: 'Line Tech One', user_id: 'U-OLD' }],
      needle_keepers: [],
    }
    const mergedLineAfterOtherAdminClear = {
      ...staleLine,
      technicians: [{ name: 'Line Tech One', user_id: '' }],
    }
    mockAppConfigResponses.line_settings = {
      data: { value: JSON.stringify(staleLine) },
      error: null,
    }
    lineModule.loadLineSettingsDB.mockResolvedValue(staleLine)
    lineModule.loadLineSettings.mockReturnValue(staleLine)
    lineModule.saveLineSettingsDB.mockImplementationOnce(async () => {
      lineModule.loadLineSettings.mockReturnValue(mergedLineAfterOtherAdminClear)
    })
    syncNotificationTechsToRegistry.mockClear()

    render(<SettingsPage />)
    await screen.findByDisplayValue('U-OLD')
    fireEvent.click(screen.getByRole('button', { name: /บันทึกการตั้งค่า LINE/i }))

    await waitFor(() => {
      expect(syncNotificationTechsToRegistry).toHaveBeenCalledWith(
        mergedLineAfterOtherAdminClear.technicians,
        'LINE',
        expect.objectContaining({
          previousNotificationTechs: [{ name: 'Line Tech One', user_id: 'U-OLD' }],
        })
      )
    })
  })
})
