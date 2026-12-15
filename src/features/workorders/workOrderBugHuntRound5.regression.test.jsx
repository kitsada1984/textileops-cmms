import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MonthlyTimelineMachineCell } from './MonthlyTimelineMachineCell.jsx'
import { calculateProblemCauseStats } from './WorkOrders.jsx'
import { WorkOrdersTrackingTable } from './WorkOrdersTrackingTable.jsx'
import { WorkOrdersMonthlyProgress } from './WorkOrdersMonthlyProgress.jsx'
import { WorkOrderTechModal } from './WorkOrderTechModal.jsx'

describe('Round-5 Bug-Hunt Regressions (A1, A2, A4, A5, A6)', () => {
  describe('A1: MonthlyTimelineMachineCell treats PENDING, WAITING_SUMMARY, WAITING_DYE_TEST as waiting', () => {
    it.each(['PENDING', 'WAITING_SUMMARY', 'WAITING_DYE_TEST'])(
      'renders purple waiting dot instead of amber animate-pulse dot for %s',
      (status) => {
        const { container } = render(
          <MonthlyTimelineMachineCell
            task={{
              key: `T-${status}`,
              code: `WO-${status}`,
              mc: 'MC-01',
              status,
              isCompleted: false,
              isCancelled: false,
              statusMeta: { label: 'รอ...' },
              sla: { isOverdue: false },
            }}
            onSelect={vi.fn()}
          />,
        )
        expect(container.querySelector('.bg-purple-500')).not.toBeNull()
        expect(container.querySelector('.animate-pulse')).toBeNull()
      },
    )

    it('characterization: renders amber animate-pulse dot for IN_PROGRESS', () => {
      const { container } = render(
        <MonthlyTimelineMachineCell
          task={{
            key: 'T-IP',
            code: 'WO-IP',
            mc: 'MC-02',
            status: 'IN_PROGRESS',
            isCompleted: false,
            isCancelled: false,
            statusMeta: { label: 'กำลังทำ' },
            sla: { isOverdue: false },
          }}
          onSelect={vi.fn()}
        />,
      )
      expect(container.querySelector('.bg-amber-500.animate-pulse')).not.toBeNull()
    })
  })

  describe('A2: calculateProblemCauseStats buckets non-canonical causes into UNSPECIFIED', () => {
    it('includes non-canonical ProblemCause values under UNSPECIFIED', () => {
      const jobs = [
        { id: '1', Status: 'COMPLETED', ProblemCause: 'คน' },
        { id: '2', Status: 'COMPLETED', ProblemCause: '-' },
        { id: '3', Status: 'COMPLETED', problem_cause: 'อื่นๆ' },
        { id: '4', Status: 'COMPLETED', ProblemCause: '' },
      ]
      const stats = calculateProblemCauseStats(jobs)
      expect(stats.unspecified.total).toBe(3)
    })

    it('characterization: keeps canonical causes in their own buckets', () => {
      const jobs = [
        { id: '1', Status: 'COMPLETED', ProblemCause: 'คน' },
        { id: '2', Status: 'COMPLETED', ProblemCause: 'เครื่องจักร' },
        { id: '3', Status: 'COMPLETED', ProblemCause: 'วัตถุดิบ' },
      ]
      const stats = calculateProblemCauseStats(jobs)
      expect(stats.personnel.total).toBe(1)
      expect(stats.machine.total).toBe(1)
      expect(stats.material.total).toBe(1)
    })
  })

  describe('A4: WorkOrdersTrackingTable mobile card shows ไม่อนุมัติ(RR) and เกิน SLA', () => {
    it('renders ไม่อนุมัติ(RR) and เกิน SLA in mobile view when applicable', () => {
      const tasks = [
        {
          key: 'RR:1',
          code: 'RR-001',
          mc: 'MC-01',
          details: 'แจ้งซ่อมที่ถูกปฏิเสธ',
          jobType: 'REPAIR',
          source: 'REPAIR_REQUEST',
          isFromRepair: true,
          isCompleted: false,
          isCancelled: true,
          startDate: '2026-01-01',
          stepInfo: { step: 1, label: 'ยกเลิก' },
          statusMeta: { label: 'ยกเลิก', isRejected: true, badgeClass: '', dotColor: '#888' },
          sla: { isOverdue: false },
          technicians: '',
        },
        {
          key: 'WO:2',
          code: 'WO-002',
          mc: 'MC-02',
          details: 'งานเกินกำหนด',
          jobType: 'REPAIR',
          source: 'WORK_ORDER',
          isFromRepair: false,
          isCompleted: false,
          isCancelled: false,
          startDate: '2026-01-01',
          stepInfo: { step: 2, label: 'กำลังทำ' },
          statusMeta: { label: 'กำลังทำ', isRejected: false, badgeClass: '', dotColor: '#f59e0b' },
          sla: { isOverdue: true },
          technicians: 'ช่างเอ',
        },
      ]

      render(
        <WorkOrdersTrackingTable
          tasks={tasks}
          displayLimit={25}
          setDisplayLimit={vi.fn()}
          sort={{ key: 'date', dir: 'desc' }}
          onToggleSort={vi.fn()}
          selectedMonth={null}
          onClearMonth={vi.fn()}
          quickChip="ALL"
          onQuickChipChange={vi.fn()}
        />,
      )

      // Desktop + mobile both render ไม่อนุมัติ(RR) and ⚠️ เกิน SLA (so 2 matches each)
      expect(screen.getAllByText('ไม่อนุมัติ(RR)').length).toBeGreaterThanOrEqual(2)
      expect(screen.getAllByText('⚠️ เกิน SLA').length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('A5: WorkOrdersMonthlyProgress clears hoveredMonthNum on blur', () => {
    it('reverts popover month when a focused month bar loses focus', () => {
      const months = Array.from({ length: 12 }, (_, idx) => ({
        month: idx + 1,
        shortLabel: `ด.${idx + 1}`,
        fullLabel: `เดือนที่ ${idx + 1}`,
        total: idx === 1 ? 5 : 0,
        completed: idx === 1 ? 5 : 0,
        inProgress: 0,
        waiting: 0,
        cancelled: 0,
        completionPct: idx === 1 ? 100 : null,
        rate: null,
        inRange: true,
        statusCounts: { WAITING_TECH: 0, WAITING_PARTS: 0, IN_PROGRESS: 0, COMPLETED: 0, CANCELLED: 0 },
        typeBreakdown: [],
        segments: [],
      }))

      render(
        <WorkOrdersMonthlyProgress
          monthlyProgress={months}
          displayYear={2026}
          selectedMonth={null}
          onSelectMonth={vi.fn()}
        />,
      )

      const febBtn = screen.getByTestId('month-bar-2')
      fireEvent.focus(febBtn)
      expect(febBtn.className).toContain('border-blue-500')

      fireEvent.blur(febBtn)
      expect(febBtn.className).not.toContain('border-blue-500')
    })
  })

  describe('A6: WorkOrderTechModal flags technicians matched by lowercase line_id', () => {
    it('shows (มีในทะเบียนช่างแล้ว) when technician has lowercase line_id only', () => {
      render(
        <WorkOrderTechModal
          techModalOpen={true}
          setTechModalOpen={vi.fn()}
          editingTechId={null}
          techForm={{ Name: '', Phone: '', SkillLevel: 'Senior', Specialization: '', Status: 'ACTIVE', Line_ID: '', Telegram_ID: '' }}
          setTechForm={vi.fn()}
          selectedUserId=""
          handleSelectUserForTech={vi.fn()}
          handleSaveTech={vi.fn()}
          systemUsers={[{ id: 'u1', full_name: 'ชื่อในระบบ', line_user_id: 'U_LOWER_1', role: 'technician' }]}
          technicians={[{ id: 'T1', Name: 'ชื่อช่างต่างกัน', line_id: 'U_LOWER_1' }]}
        />,
      )

      expect(screen.getByText(/\(มีในทะเบียนช่างแล้ว\)/)).toBeInTheDocument()
    })
  })
})
