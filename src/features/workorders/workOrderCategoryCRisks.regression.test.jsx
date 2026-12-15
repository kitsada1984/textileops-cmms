import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const { upsertMock, maybeSingleMock, upsertByMock } = vi.hoisted(() => ({
  upsertMock: vi.fn().mockResolvedValue({}),
  maybeSingleMock: vi.fn().mockResolvedValue({ data: null }),
  upsertByMock: vi.fn().mockResolvedValue({}),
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
    KpiSettingsAPI: { ...actual.KpiSettingsAPI, upsertBy: upsertByMock },
  }
})

import { saveTech, deleteTech } from './workOrderTechHandlers.js'
import { syncTechToNotifications } from './workOrderTechSync.js'
import { saveKpiSettings } from './workOrderStats.js'
import { WorkOrdersDashboard } from './WorkOrdersDashboard.jsx'
import { WorkOrdersMonthlyScheduleView } from './WorkOrdersMonthlyScheduleView.jsx'
import { WorkOrderTypeCard } from './WorkOrderTypeCard.jsx'
import { MonthlyTaskDetailModal } from './MonthlyTaskDetailModal.jsx'
import { WorkOrdersTechnicians } from './WorkOrdersTechnicians.jsx'
import WorkOrdersDashboardFilterCards from './WorkOrdersDashboardFilterCards.jsx'

describe('Category C Latent Risks Regressions (C1, C4-C8)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  describe('C1: saveTech rejects duplicate technician Name', () => {
    it('blocks creating a technician with a duplicate Name (case-insensitive/trimmed)', async () => {
      const createMock = vi.fn()
      const toast = { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }

      await saveTech({
        techForm: { Name: '  ช่างเอ  ' },
        editingTechId: null,
        technicians: [{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างเอ' }],
        saveTechFn: { create: createMock },
        setTechnicians: vi.fn(),
        setTechModalOpen: vi.fn(),
        reloadFn: vi.fn(),
        toast,
      })

      expect(createMock).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalled()
    })

    it('characterization: allows editing a technician while keeping its own Name', async () => {
      const updateMock = vi.fn().mockResolvedValue({})
      const toast = { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }

      await saveTech({
        techForm: { Name: 'ช่างเอ', Phone: '089' },
        editingTechId: 'T1',
        technicians: [{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างเอ' }],
        saveTechFn: { update: updateMock },
        setTechnicians: vi.fn(),
        setTechModalOpen: vi.fn(),
        reloadFn: vi.fn(),
        toast,
      })

      expect(updateMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('C4: Standalone KPI components handle omitted/edge props without crashing', () => {
    it('renders WorkOrdersDashboard safely when both allJobs and kpiStats are omitted', () => {
      render(<WorkOrdersDashboard />)
      expect(screen.getAllByText('0').length).toBeGreaterThan(0)
    })

    it('renders WorkOrdersMonthlyScheduleView safely without selectedYear/selectedMonth', () => {
      render(<WorkOrdersMonthlyScheduleView tasks={[]} />)
      expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
      expect(screen.queryByText(/undefined/)).not.toBeInTheDocument()
    })

    it('renders WorkOrderTypeCard safely with unknown accent like purple', () => {
      render(
        <WorkOrderTypeCard
          icon="D"
          title="Design"
          accent="purple"
          stats={{ targetDays: 3, rate: 100, total: 1, onTime: 1, overdue: 0, avgDurationText: '1 ชม.' }}
        />,
      )
      expect(screen.getByText('Design')).toBeInTheDocument()
    })

    it('renders Buddhist year correctly even when availableYears contains string year', () => {
      render(
        <WorkOrdersDashboardFilterCards
          availableYears={['2026']}
          selectedYears={[]}
          yearCounts={{ 2026: 2 }}
          onToggleYear={vi.fn()}
          onClearYears={vi.fn()}
          typeFilters={[]}
          typeCounts={{}}
          onToggleType={vi.fn()}
          onClearTypes={vi.fn()}
          statusFilters={[]}
          statusCounts={{}}
          onToggleStatus={vi.fn()}
          onClearStatuses={vi.fn()}
          causeFilters={[]}
          causeCounts={{}}
          onToggleCause={vi.fn()}
          onClearCauses={vi.fn()}
        />,
      )
      expect(screen.getByText('2569 (2026)')).toBeInTheDocument()
    })
  })

  describe('C5: deleteTech prevents concurrent double deletion', () => {
    it('ignores a second deleteTech call while the first deletion is in flight', async () => {
      let resolveDel
      const deleteMock = vi.fn(() => new Promise((r) => { resolveDel = r }))
      const toast = { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }
      const args = {
        tech: { id: 'T1', Name: 'ช่างเอ' },
        confirmFn: () => true,
        deleteTechFn: { delete: deleteMock },
        technicians: [{ id: 'T1', Name: 'ช่างเอ' }, { id: 'T2', Name: 'ช่างบี' }],
        setTechnicians: vi.fn(),
        reloadFn: vi.fn(),
        toast,
      }

      const p1 = deleteTech(args)
      const p2 = deleteTech(args)
      resolveDel()
      await Promise.all([p1, p2])

      expect(deleteMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('C6: saveKpiSettings enforces canEdit guard when explicitly false', () => {
    it('blocks KpiSettingsAPI.upsertBy when canEdit is false', async () => {
      const toast = { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }
      await saveKpiSettings({
        draftKpi: { REPAIR: 2 },
        setKpiTargets: vi.fn(),
        setKpiModalOpen: vi.fn(),
        toast,
        canEdit: false,
      })
      expect(upsertByMock).not.toHaveBeenCalled()
      expect(toast.warning).toHaveBeenCalled()
    })
  })

  describe('C7: MonthlyTaskDetailModal Escape guard & isRejected label', () => {
    it('does not call onClose on Escape when task is null', () => {
      const onClose = vi.fn()
      render(<MonthlyTaskDetailModal task={null} onClose={onClose} />)
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(onClose).not.toHaveBeenCalled()
    })

    it('renders ไม่อนุมัติ(RR) when task.statusMeta.isRejected is true', () => {
      render(
        <MonthlyTaskDetailModal
          task={{
            key: 'RR:1',
            code: 'RR-001',
            mc: 'MC-01',
            jobType: 'REPAIR',
            status: 'CANCELLED',
            statusMeta: { label: 'ยกเลิก', isRejected: true },
            sla: {},
          }}
          onClose={vi.fn()}
        />,
      )
      expect(screen.getByText('ไม่อนุมัติ(RR)')).toBeInTheDocument()
    })
  })

  describe('C8: Dual-key tech.name fallback in WorkOrdersTechnicians & syncTechToNotifications', () => {
    it('renders tech.name in WorkOrdersTechnicians when tech.Name is omitted', () => {
      render(
        <WorkOrdersTechnicians
          technicians={[{ id: 'T1', name: 'ช่างตัวเล็ก', Status: 'ACTIVE' }]}
          techAvailabilityMap={{}}
          unregisteredLineUsers={[]}
        />,
      )
      expect(screen.getByText('ช่างตัวเล็ก')).toBeInTheDocument()
    })

    it('syncs t.name in syncTechToNotifications when t.Name is omitted', async () => {
      await syncTechToNotifications([{ id: 'T1', name: 'ช่างตัวเล็ก', Line_ID: 'L1' }])
      const lineRoster = JSON.parse(upsertMock.mock.calls[0][0].value).technicians
      expect(lineRoster).toEqual([{ name: 'ช่างตัวเล็ก', user_id: 'L1' }])
    })
  })
})
