import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import WebBuilder from './WebBuilder'
import { WebBuilderConfigProvider } from '../../contexts/WebBuilderConfigContext'
import { AppConfigAPI } from '../../api/entities'

const { toast, dbMock } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  dbMock: { updateCalls: [], onSelect: null },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', role: 'admin' } }),
}))
vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))
vi.mock('../../api/dbClient', () => ({
  db: {
    from: () => ({
      update: (payload) => {
        const call = { payload, filters: [] }
        dbMock.updateCalls.push(call)
        const builder = {
          eq: (col, val) => { call.filters.push({ op: 'eq', col, val }); return builder },
          is: (col, val) => { call.filters.push({ op: 'is', col, val }); return builder },
          select: async () => (dbMock.onSelect ? dbMock.onSelect(call) : { data: [{ id: 'cfg-wb', ...payload }], error: null }),
        }
        return builder
      },
    }),
  },
}))
vi.mock('../../api/entities', () => ({
  AppConfigAPI: {
    list: vi.fn(),
    upsertBy: vi.fn(),
    updateCas: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
  },
}))
vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))
vi.mock('../../components/ui/Toast', () => ({
  useToast: () => toast,
}))

const validMenu = [{
  id: 'm1',
  label: 'เครื่องจักร',
  icon: 'Cpu',
  route: '/machines',
  order: 0,
  columns: [],
}]

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.setItem('textileops_auth_token', 'tok')
  window.confirm = vi.fn(() => true)
  dbMock.updateCalls.length = 0
  dbMock.onSelect = null
})

describe('WebBuilder config load/save safety (A-03)', () => {
  it('does not overwrite config when the initial load failed', async () => {
    AppConfigAPI.list.mockRejectedValueOnce(new Error('network down'))
    render(
      <WebBuilderConfigProvider>
        <WebBuilder />
      </WebBuilderConfigProvider>
    )
    await screen.findByText('ยังไม่มีเมนู')
    fireEvent.click(screen.getByTitle('โหลดค่าเริ่มต้น (Reset to Defaults)'))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/ยังโหลด|โหลดข้อมูล/),
        expect.any(String)
      )
    })
    expect(AppConfigAPI.upsertBy).not.toHaveBeenCalled()
    expect(AppConfigAPI.updateCas).not.toHaveBeenCalled()
    expect(AppConfigAPI.create).not.toHaveBeenCalled()
    expect(AppConfigAPI.update).not.toHaveBeenCalled()
  })

  it('uses CAS when saving an existing config row version', async () => {
    AppConfigAPI.list.mockResolvedValue([
      { id: 'cfg-wb', key: 'web_builder_config', value: JSON.stringify(validMenu), updated_at: 'WB-V1' },
    ])
    AppConfigAPI.updateCas.mockResolvedValue({ id: 'cfg-wb' })
    render(
      <WebBuilderConfigProvider>
        <WebBuilder />
      </WebBuilderConfigProvider>
    )
    await screen.findByText('เครื่องจักร')
    fireEvent.click(screen.getByTitle('โหลดค่าเริ่มต้น (Reset to Defaults)'))
    await waitFor(() => {
      expect(AppConfigAPI.updateCas).toHaveBeenCalledWith(
        'cfg-wb',
        expect.objectContaining({ value: expect.any(String) }),
        expect.objectContaining({ expectedUpdatedAt: 'WB-V1' })
      )
    })
    expect(AppConfigAPI.upsertBy).not.toHaveBeenCalled()
  })

  it('B5: post-save reload failure does not roll back or report save failure', async () => {
    AppConfigAPI.list
      .mockResolvedValueOnce([{ id: 'cfg-wb', key: 'web_builder_config', value: JSON.stringify(validMenu), updated_at: 'WB-V1' }])
      .mockRejectedValueOnce(new Error('network blip'))
    AppConfigAPI.updateCas.mockResolvedValue({ id: 'cfg-wb' })
    render(
      <WebBuilderConfigProvider>
        <WebBuilder />
      </WebBuilderConfigProvider>
    )
    await screen.findByText('เครื่องจักร')
    fireEvent.click(screen.getByTitle('โหลดค่าเริ่มต้น (Reset to Defaults)'))
    await waitFor(() => expect(AppConfigAPI.updateCas).toHaveBeenCalled())
    expect(AppConfigAPI.updateCas).toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalledWith('บันทึกไม่สำเร็จ', expect.anything())
  })

  it('B5: a save after a failed post-save reload uses the version returned by the committed write', async () => {
    AppConfigAPI.list
      .mockResolvedValueOnce([{ id: 'cfg-wb', key: 'web_builder_config', value: JSON.stringify(validMenu), updated_at: 'WB-V1' }])
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce([{ id: 'cfg-wb', key: 'web_builder_config', value: JSON.stringify(validMenu), updated_at: 'WB-V2' }])
    AppConfigAPI.updateCas
      .mockResolvedValueOnce({ id: 'cfg-wb', updated_at: 'WB-V2' })
      .mockResolvedValueOnce({ id: 'cfg-wb', updated_at: 'WB-V3' })

    render(
      <WebBuilderConfigProvider>
        <WebBuilder />
      </WebBuilderConfigProvider>
    )
    await screen.findByText('เครื่องจักร')
    fireEvent.click(screen.getByTitle('โหลดค่าเริ่มต้น (Reset to Defaults)'))
    await screen.findByText('✓ บันทึกแล้ว')

    fireEvent.click(screen.getByTitle('โหลดค่าเริ่มต้น (Reset to Defaults)'))
    await waitFor(() => expect(AppConfigAPI.updateCas).toHaveBeenCalledTimes(2))
    expect(AppConfigAPI.updateCas.mock.calls[1][2]).toEqual(
      expect.objectContaining({ expectedUpdatedAt: 'WB-V2' })
    )
  })

  it('A8: legacy web_builder_config row with updated_at NULL is written with a null-version guard', async () => {
    AppConfigAPI.list.mockResolvedValue([
      { id: 'cfg-wb-null', key: 'web_builder_config', value: JSON.stringify(validMenu), updated_at: null },
    ])
    dbMock.onSelect = () => ({ data: [{ id: 'cfg-wb-null' }], error: null })
    render(
      <WebBuilderConfigProvider>
        <WebBuilder />
      </WebBuilderConfigProvider>
    )
    await screen.findByText('เครื่องจักร')
    fireEvent.click(screen.getByTitle('โหลดค่าเริ่มต้น (Reset to Defaults)'))
    await waitFor(() => expect(dbMock.updateCalls).toHaveLength(1))
    expect(dbMock.updateCalls[0].filters).toContainEqual({ op: 'is', col: 'updated_at', val: null })
    expect(AppConfigAPI.upsertBy).not.toHaveBeenCalled()
  })
})
