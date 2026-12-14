import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// BUG-083: a rejected TechnicianAPI list must be reported to the shared banner
// store, must not wipe the cached technicians, and the create modal must show
// "load failed" with retry instead of the false "all technicians busy" warning.

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (j) => j),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  perms: { canAdd: true, canEdit: true, canDelete: true },
  user: { id: 'u-admin', username: 'admin', full_name: 'Admin User', role: 'admin' },
  jobs: [],
  techList: vi.fn(),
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
  default: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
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
    save: mocks.save,
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    WorkOrderAPI: { ...orig.WorkOrderAPI, get: vi.fn() },
    TechnicianAPI: { ...orig.TechnicianAPI, list: (...args) => mocks.techList(...args) },
    RepairRequestAPI: { ...orig.RepairRequestAPI, list: vi.fn(async () => []) },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
    AuditLogAPI: { ...orig.AuditLogAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

vi.mock('../../components/pm/PMMonthlyScheduleView', () => ({
  syncPMWorkOrderToMonthlySchedule: vi.fn(),
  removePMWorkOrderFromMonthlySchedule: vi.fn(),
}))

import WorkOrders from './WorkOrders'
import { DataLoadErrorBanner } from '../../components/common/DataLoadErrorBanner'
import { getDataLoadErrors, resetDataLoadErrors } from '../../stores/dataLoadErrors'

describe('BUG-083: technician load failure wiring in WorkOrders', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDataLoadErrors()
    window.localStorage.clear()
    window.history.replaceState({}, '', '/workorders')
    mocks.jobs = []
    mocks.techList = vi.fn().mockRejectedValue(new Error('tech api down'))
  })

  it('reports the error, keeps cached technicians, and shows load-failed with retry in the create modal', async () => {
    window.localStorage.setItem('txops_tbl_technicians', JSON.stringify([
      { id: 'TECH-001', Name: 'ช่างแคช', Status: 'ACTIVE' },
    ]))

    render(
      <>
        <WorkOrders />
        <DataLoadErrorBanner />
      </>
    )

    await waitFor(() => expect(getDataLoadErrors().some((e) => e.key === 'workorders_technicians')).toBe(true))
    expect(getDataLoadErrors().find((e) => e.key === 'workorders_technicians')).toMatchObject({
      label: 'รายชื่อช่าง',
      message: 'tech api down',
    })
    expect(window.localStorage.getItem('txops_tbl_technicians')).toContain('ช่างแคช')

    fireEvent.click(screen.getByText('เปิดใบสั่งงาน'))
    expect(screen.getByText(/โหลดรายชื่อช่างไม่สำเร็จ/)).toBeInTheDocument()
    expect(screen.queryByText(/ช่างทุกคนกำลังปฏิบัติงานเข้าเครื่องจักรอยู่/)).not.toBeInTheDocument()
    expect(screen.getByText('ช่างแคช')).toBeInTheDocument()

    mocks.techList = vi.fn().mockResolvedValue([{ id: 'TECH-002', Name: 'ช่างใหม่', Status: 'ACTIVE' }])
    fireEvent.click(screen.getByRole('button', { name: /ลองโหลดใหม่/ }))

    await waitFor(() => {
      expect(getDataLoadErrors().some((e) => e.key === 'workorders_technicians')).toBe(false)
    })
    expect(screen.queryByText(/โหลดรายชื่อช่างไม่สำเร็จ/)).not.toBeInTheDocument()
  })
})
