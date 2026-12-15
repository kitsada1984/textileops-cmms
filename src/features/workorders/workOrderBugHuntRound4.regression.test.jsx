import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, renderHook, act, waitFor } from '@testing-library/react'

const {
  upsertMock,
  maybeSingleMock,
  techListMock,
  woListMock,
} = vi.hoisted(() => ({
  upsertMock: vi.fn().mockResolvedValue({}),
  maybeSingleMock: vi.fn().mockResolvedValue({ data: null }),
  techListMock: vi.fn().mockResolvedValue([]),
  woListMock: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../api/dbClient', () => ({
  db: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle: maybeSingleMock })),
      })),
      upsert: upsertMock,
    })),
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    TechnicianAPI: {
      ...actual.TechnicianAPI,
      list: techListMock,
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    WorkOrderAPI: {
      ...actual.WorkOrderAPI,
      list: woListMock,
    },
    KpiSettingsAPI: { ...actual.KpiSettingsAPI, list: vi.fn().mockResolvedValue([]) },
    UserAPI: { ...actual.UserAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...actual.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

vi.mock('../../modules/repair/repairLifecycle', () => ({
  listRepairRequests: vi.fn().mockResolvedValue([]),
  createRepairRequest: vi.fn(),
  updateRepairRequest: vi.fn(),
  deleteRepairRequest: vi.fn(),
  syncCompletedRepair: vi.fn(),
  syncCancelledRepair: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-admin', full_name: 'Admin', role: 'Admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

import { buildEditTechForm, selectUserForTech, saveTech } from './workOrderTechHandlers.js'
import { syncTechToNotifications } from './workOrderTechSync.js'
import { useWorkOrdersDashboardFilters } from './useWorkOrdersDashboardFilters.js'
import { computeDashboardSummary } from './workOrderDashboardStats.js'
import { matchesProblemCauses, computeDashboardFilterCounts } from './workOrderDashboardFilters.js'
import RepairRequests from './RepairRequests.jsx'

describe('Round-4 Bug-Hunt Regressions (A1-A6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  describe('A1: Dual-key sync on Status/status, Line_ID/line_id, Telegram_ID/telegram_id', () => {
    it('reads lowercase status when building edit form and syncs cleared/updated dual keys on save', async () => {
      const legacyTech = {
        id: 'TECH-001',
        Technician_ID: 'TECH-001',
        Name: 'ช่างเอก',
        status: 'INACTIVE',
        line_id: 'U_OLD',
        telegram_id: 'TG_OLD',
      }

      const built = buildEditTechForm(legacyTech, [])
      expect(built.form.Status).toBe('INACTIVE')

      const updateMock = vi.fn().mockResolvedValue({})
      const toast = { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
      await saveTech({
        techForm: {
          ...built.form,
          Status: 'ACTIVE',
          Line_ID: '',
          Telegram_ID: '',
        },
        editingTechId: 'TECH-001',
        technicians: [legacyTech],
        saveTechFn: { update: updateMock },
        setTechnicians: vi.fn(),
        setTechModalOpen: vi.fn(),
        reloadFn: vi.fn(),
        toast,
      })

      expect(updateMock).toHaveBeenCalledTimes(1)
      const [, payload] = updateMock.mock.calls[0]
      expect(payload.Status).toBe('ACTIVE')
      expect(payload.status).toBe('ACTIVE')
      expect(payload.Line_ID).toBe('')
      expect(payload.line_id).toBe('')
      expect(payload.Telegram_ID).toBe('')
      expect(payload.telegram_id).toBe('')
    })

    it('characterization: preserves uppercase fields for normal records', () => {
      const built = buildEditTechForm({
        id: 'TECH-002',
        Name: 'ช่างบี',
        Status: 'INACTIVE',
        Line_ID: 'L2',
        Telegram_ID: 'T2',
      }, [])
      expect(built.form.Status).toBe('INACTIVE')
      expect(built.form.Line_ID).toBe('L2')
      expect(built.form.Telegram_ID).toBe('T2')
    })
  })

  describe('A2: syncTechToNotifications must not resurrect technicians deleted in live DB', () => {
    it('drops stale local entries missing from liveRegistry when activeLocalIds is scoped to the saved tech', async () => {
      maybeSingleMock
        .mockResolvedValueOnce({
          data: {
            value: JSON.stringify([
              { id: 'T1', Name: 'ช่างA', Line_ID: 'L1' },
            ]),
          },
        })
        .mockResolvedValueOnce({ data: null })
        .mockResolvedValueOnce({ data: null })

      await syncTechToNotifications(
        [
          { id: 'T1', Name: 'ช่างA', Line_ID: 'L1-NEW' },
          { id: 'T2', Name: 'ช่างถูกลบ', Line_ID: 'L2' },
        ],
        { activeLocalIds: ['T1'] },
      )

      const lineRoster = JSON.parse(upsertMock.mock.calls[0][0].value).technicians
      expect(lineRoster).toEqual([{ name: 'ช่างA', user_id: 'L1-NEW' }])
    })

    it('characterization: preserves technicians added by another admin in liveRegistry', async () => {
      maybeSingleMock
        .mockResolvedValueOnce({
          data: {
            value: JSON.stringify([
              { id: 'T1', Name: 'ช่างA', Line_ID: 'L1' },
              { id: 'T3', Name: 'ช่างใหม่', Line_ID: 'L3' },
            ]),
          },
        })
        .mockResolvedValueOnce({ data: null })
        .mockResolvedValueOnce({ data: null })

      await syncTechToNotifications(
        [{ id: 'T1', Name: 'ช่างA', Line_ID: 'L1' }],
        { activeLocalIds: ['T1'] },
      )

      const lineRoster = JSON.parse(upsertMock.mock.calls[0][0].value).technicians
      expect(lineRoster.map((t) => t.name)).toEqual(['ช่างA', 'ช่างใหม่'])
    })
  })

  describe('A3: Switching users in WorkOrderTechModal updates Name/Line_ID/Avatar_URL cleanly', () => {
    it('replaces previous user fields when switching from User A to User B', () => {
      const users = [
        { id: 'u1', full_name: 'นาย เอ', line_user_id: 'LA', line_picture_url: 'picA' },
        { id: 'u2', full_name: 'นาย บี', line_user_id: '', line_picture_url: '' },
      ]
      let form = { Name: '', Line_ID: '', Avatar_URL: '', User_ID: '' }
      const setSelectedUserId = vi.fn()
      const setTechForm = (updater) => {
        form = typeof updater === 'function' ? updater(form) : updater
      }

      selectUserForTech({ userId: 'u1', systemUsers: users, setSelectedUserId, setTechForm })
      expect(form.Name).toBe('นาย เอ')
      expect(form.User_ID).toBe('u1')

      selectUserForTech({ userId: 'u2', systemUsers: users, setSelectedUserId, setTechForm })
      expect(form.User_ID).toBe('u2')
      expect(form.Name).toBe('นาย บี')
      expect(form.Line_ID).toBe('')
      expect(form.Avatar_URL).toBe('')
    })

    it('characterization: preserves custom typed Name when no User_ID was selected yet', () => {
      const users = [{ id: 'u1', full_name: 'นาย เอ', line_user_id: 'LA', line_picture_url: 'picA' }]
      let form = { Name: 'ชื่อที่พิมพ์เอง', Line_ID: '', Avatar_URL: '', User_ID: '' }
      selectUserForTech({
        userId: 'u1',
        systemUsers: users,
        setSelectedUserId: vi.fn(),
        setTechForm: (updater) => { form = updater(form) },
      })
      expect(form.Name).toBe('ชื่อที่พิมพ์เอง')
      expect(form.Line_ID).toBe('LA')
      expect(form.User_ID).toBe('u1')
    })
  })

  describe('A4: Clearing dateFrom and dateTo together resets preset to ALL_TIME', () => {
    it('resets preset from CUSTOM/MONTH to ALL_TIME when both dates are cleared in the same batch', () => {
      const { result } = renderHook(() => useWorkOrdersDashboardFilters([], 2026))

      act(() => {
        result.current.selectPreset('MONTH')
      })
      expect(result.current.dateFrom).not.toBe('')
      expect(result.current.dateTo).not.toBe('')

      act(() => {
        result.current.setDateFrom('')
        result.current.setDateTo('')
        result.current.setSelectedYears(['2026'])
      })

      expect(result.current.dateFrom).toBe('')
      expect(result.current.dateTo).toBe('')
      expect(result.current.preset).toBe('ALL_TIME')
    })

    it('characterization: keeps preset CUSTOM when only one date is cleared', () => {
      const { result } = renderHook(() => useWorkOrdersDashboardFilters([], 2026))

      act(() => {
        result.current.setDateFrom('2026-01-01')
        result.current.setDateTo('2026-01-31')
      })
      act(() => {
        result.current.setDateFrom('')
      })
      expect(result.current.preset).toBe('CUSTOM')
    })
  })

  describe('A5: Non-canonical problemCause values bucket into UNSPECIFIED consistently', () => {
    const tasks = [
      { key: '1', jobType: 'REPAIR', status: 'COMPLETED', problemCause: 'คน', sla: { isOverdue: false, isOnTime: true, netHoursDecimal: 1 } },
      { key: '2', jobType: 'REPAIR', status: 'COMPLETED', problemCause: '-', sla: { isOverdue: false, isOnTime: true, netHoursDecimal: 1 } },
      { key: '3', jobType: 'REPAIR', status: 'COMPLETED', problemCause: 'อื่นๆ', sla: { isOverdue: false, isOnTime: true, netHoursDecimal: 1 } },
      { key: '4', jobType: 'REPAIR', status: 'COMPLETED', problemCause: '', sla: { isOverdue: false, isOnTime: true, netHoursDecimal: 1 } },
    ]

    it('counts and matches non-canonical problemCause under UNSPECIFIED', () => {
      const summary = computeDashboardSummary(tasks)
      expect(summary.causeStats.unspecified.total).toBe(3)

      expect(matchesProblemCauses(tasks[1], ['UNSPECIFIED'])).toBe(true)
      expect(matchesProblemCauses(tasks[2], ['UNSPECIFIED'])).toBe(true)
      expect(matchesProblemCauses(tasks[0], ['UNSPECIFIED'])).toBe(false)

      const counts = computeDashboardFilterCounts(tasks)
      expect(counts.causes.UNSPECIFIED).toBe(3)
      expect(counts.causes['คน']).toBe(1)
    })
  })

  describe('A6: RepairRequests syncs empty passedTechnicians / passedJobs arrays without redundant fetches', () => {
    it('does not call TechnicianAPI.list or WorkOrderAPI.list when passed arrays are []', async () => {
      render(
        <RepairRequests
          passedRepairRequests={[]}
          passedRepairsLoading={false}
          passedReloadRepairs={vi.fn()}
          passedTechnicians={[]}
          passedJobs={[]}
        />,
      )

      await waitFor(() => {
        expect(techListMock).not.toHaveBeenCalled()
        expect(woListMock).not.toHaveBeenCalled()
      })
    })

    it('characterization: fetches TechnicianAPI.list and WorkOrderAPI.list when passed props are omitted', async () => {
      render(<RepairRequests />)

      await waitFor(() => {
        expect(techListMock).toHaveBeenCalledTimes(1)
        expect(woListMock).toHaveBeenCalledTimes(1)
      })
    })
  })
})
