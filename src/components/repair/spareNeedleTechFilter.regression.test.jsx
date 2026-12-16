import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import CreateSpareNeedleModal from './CreateSpareNeedleModal'
import EditSpareNeedleModal from './EditSpareNeedleModal'
import NeedleKeeperConfigModal from './NeedleKeeperConfigModal'
import { TechnicianAPI } from '../../api/entities'

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    TechnicianAPI: {
      ...orig.TechnicianAPI,
      list: vi.fn(),
    },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

vi.mock('../../utils/telegram', () => ({
  notifySpareNeedleRequested: vi.fn(),
  loadTelegramSettingsDB: vi.fn().mockResolvedValue({}),
  saveTelegramSettingsDB: vi.fn().mockResolvedValue({}),
  fetchTelegramContacts: vi.fn().mockResolvedValue({ ok: false, contacts: [] }),
}))

vi.mock('../../utils/line', () => ({
  notifyLineSpareNeedleRequested: vi.fn(),
  loadLineSettingsDB: vi.fn().mockResolvedValue({}),
  saveLineSettingsDB: vi.fn().mockResolvedValue({}),
  fetchLineContacts: vi.fn().mockResolvedValue({ ok: false, contacts: [] }),
  testNeedleKeeperLineNotification: vi.fn().mockResolvedValue({ ok: true }),
}))

describe('SpareNeedle modals exclude INACTIVE technicians (#23)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    TechnicianAPI.list.mockResolvedValue([
      { id: 't1', Name: 'ช่างออกแล้ว', Status: 'INACTIVE', Line_ID: 'L-OFF' },
      { id: 't2', Name: 'ช่างยังทำอยู่', Status: 'ACTIVE', Line_ID: 'L-ON' },
    ])
  })

  it('excludes Status === INACTIVE technicians in CreateSpareNeedleModal', async () => {
    render(<CreateSpareNeedleModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} currentUser={{}} />)
    await waitFor(() => expect(TechnicianAPI.list).toHaveBeenCalled())
    await waitFor(() => {
      const opts = Array.from(document.querySelectorAll('#techs-list option')).map((o) => o.value)
      expect(opts).toContain('ช่างยังทำอยู่')
    })
    const opts = Array.from(document.querySelectorAll('#techs-list option')).map((o) => o.value)
    expect(opts).not.toContain('ช่างออกแล้ว')
  })

  it('excludes Status === INACTIVE technicians in EditSpareNeedleModal', async () => {
    render(
      <EditSpareNeedleModal
        isOpen
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        req={{ id: 'req-1', status: 'PENDING', technician_name: 'ช่างยังทำอยู่', tracks_requested: {} }}
      />
    )
    await waitFor(() => expect(TechnicianAPI.list).toHaveBeenCalled())
    await waitFor(() => {
      const opts = Array.from(document.querySelectorAll('#techs-edit-list option')).map((o) => o.value)
      expect(opts).toContain('ช่างยังทำอยู่')
    })
    const opts = Array.from(document.querySelectorAll('#techs-edit-list option')).map((o) => o.value)
    expect(opts).not.toContain('ช่างออกแล้ว')
  })

  it('excludes Status === INACTIVE technicians in NeedleKeeperConfigModal candidate picker', async () => {
    render(<NeedleKeeperConfigModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} />)
    await waitFor(() => expect(TechnicianAPI.list).toHaveBeenCalled())
    expect(await screen.findByText('ช่างยังทำอยู่')).toBeInTheDocument()
    expect(screen.queryByText('ช่างออกแล้ว')).toBeNull()
  })

  it('BUG-028: CreateSpareNeedleModal loads keeper summary with strict cloud options', async () => {
    const tgUtils = await import('../../utils/telegram')
    const lineUtils = await import('../../utils/line')
    render(<CreateSpareNeedleModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} currentUser={{}} />)
    await waitFor(() => expect(lineUtils.loadLineSettingsDB).toHaveBeenCalledWith({ throwOnCloudError: true }))
    expect(tgUtils.loadTelegramSettingsDB).toHaveBeenCalledWith({ throwOnCloudError: true })
  })

  it('B-4/C-5: NeedleKeeperConfigModal locks secret tokens for non-admin and uses strict DB reads', async () => {
    const tgUtils = await import('../../utils/telegram')
    const lineUtils = await import('../../utils/line')
    tgUtils.loadTelegramSettingsDB.mockResolvedValueOnce({ bot_token: 'tg-secret-token', needle_keepers: [] })
    lineUtils.loadLineSettingsDB.mockResolvedValueOnce({
      needle_keeper_notify_token: 'line-secret-token',
      needle_keepers: [],
      needle_keeper_user_id: '',
    })

    render(
      <NeedleKeeperConfigModal
        isOpen
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        canManageSecurityFields={false}
      />
    )

    const lineInput = await screen.findByDisplayValue('line-secret-token')
    expect(lineInput).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Telegram/ }))
    const tgInput = await screen.findByDisplayValue('tg-secret-token')
    expect(tgInput).toBeDisabled()
    expect(tgUtils.loadTelegramSettingsDB).toHaveBeenCalledWith({ throwOnCloudError: true })
    expect(lineUtils.loadLineSettingsDB).toHaveBeenCalledWith({ throwOnCloudError: true })
  })
})
