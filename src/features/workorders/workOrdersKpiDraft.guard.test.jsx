import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  kpiList: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  user: { id: 'u1', username: 'admin', full_name: 'Admin', role: 'admin' },
  perms: { canAdd: true, canEdit: true, canDelete: true },
  jobs: [],
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mocks.user, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => mocks.perms,
}))

vi.mock('../../hooks/useDeviceView', () => ({
  default: () => ({ isMobile: false }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (_r, _f, fallback) => fallback,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: mocks.jobs,
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    WorkOrderAPI: {
      ...orig.WorkOrderAPI,
      list: vi.fn(async () => []),
      get: vi.fn(async () => null),
    },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn(async () => []) },
    UserAPI: { ...orig.UserAPI, list: vi.fn(async () => []) },
    KpiSettingsAPI: { ...orig.KpiSettingsAPI, list: (...args) => mocks.kpiList(...args) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn(async () => []) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: vi.fn(async () => []) },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn(async () => []) },
    AuditLogAPI: { ...orig.AuditLogAPI, list: vi.fn(async () => []) },
  }
})

vi.mock('../../modules/repair/repairLifecycle.js', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    approveRepairRequest: vi.fn(async (id, payload) => ({ ok: true, data: { id, ...payload } })),
  }
})

vi.mock('../../components/pm/PMMonthlyScheduleView', () => ({
  syncPMWorkOrderToMonthlySchedule: vi.fn(),
  removePMWorkOrderFromMonthlySchedule: vi.fn(),
}))

import WorkOrders from './WorkOrders'

describe('AO-9: KPI settings draft survives background reload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.history.replaceState({}, '', '/workorders')
    mocks.kpiList.mockResolvedValue([
      { id: 'k1', Key: 'kpi_target_repair', Value: '1', updated_at: 'V1' },
      { id: 'k2', Key: 'kpi_target_design', Value: '3', updated_at: 'V2' },
      { id: 'k3', Key: 'kpi_target_pm', Value: '2', updated_at: 'V3' },
      { id: 'k4', Key: 'kpi_target_setup', Value: '1', updated_at: 'V4' },
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not overwrite an unsaved KPI draft on focus/realtime reload', async () => {
    render(<WorkOrders />)
    await waitFor(() => expect(mocks.kpiList).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('tab', { name: /ตั้งค่า KPI/ }))
    const repairInput = screen.getAllByRole('spinbutton')[0]
    await waitFor(() => expect(repairInput.value).toBe('1'))

    fireEvent.change(repairInput, { target: { value: '9' } })
    expect(repairInput.value).toBe('9')

    const callsBeforeReload = mocks.kpiList.mock.calls.length
    mocks.kpiList.mockResolvedValue([
      { id: 'k1', Key: 'kpi_target_repair', Value: '4', updated_at: 'V9' },
      { id: 'k2', Key: 'kpi_target_design', Value: '5', updated_at: 'V10' },
      { id: 'k3', Key: 'kpi_target_pm', Value: '6', updated_at: 'V11' },
      { id: 'k4', Key: 'kpi_target_setup', Value: '7', updated_at: 'V12' },
    ])
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 5000)

    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
    })

    await waitFor(() => expect(mocks.kpiList.mock.calls.length).toBeGreaterThan(callsBeforeReload))
    expect(repairInput.value).toBe('9')
  })
})
