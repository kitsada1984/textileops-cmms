import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import {
  WorkOrderJobTypeBadge,
  WorkOrderProblemCell,
  WorkOrderDetailsCell,
  WorkOrderStatusCell,
  WorkOrderDurationCell,
  WorkOrderRowActions,
  formatWorkOrderDurationDays,
} from './workOrderRowCells'

// Characterization: lock the table row cells exactly as the mapper rendered them.
const job = {
  id: 'w1',
  Job_ID: 'JOB-001',
  MC: 'DA-306M',
  JobType: 'PM',
  ProblemCause: 'เข็มหัก',
  Status: 'IN_PROGRESS',
  Technicians: 'ช่างA',
  StartDate: '2026-10-01',
}

describe('workOrderRowCells characterization', () => {
  it('badges the job type in Thai', () => {
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderJobTypeBadge job={job} />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.getByText('🧹 PM')).toBeInTheDocument()
  })

  it('shows the problem-cause badge or a dash', () => {
    const { rerender } = render(
      <table>
        <tbody>
          <tr>
            <WorkOrderProblemCell job={job} />
          </tr>
        </tbody>
      </table>
    )
    expect(screen.getByText('เข็มหัก')).toBeInTheDocument()

    rerender(
      <table>
        <tbody>
          <tr>
            <WorkOrderProblemCell job={{}} />
          </tr>
        </tbody>
      </table>
    )
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('edits status through the select when allowed', () => {
    const onChange = vi.fn()
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderStatusCell
              job={job}
              statusMeta={{ value: 'IN_PROGRESS', label: 'กำลังทำ', badgeClass: 'badge-orange' }}
              canEdit
              handleQuickStatusChange={onChange}
            />
          </tr>
        </tbody>
      </table>
    )

    const select = screen.getByTitle('คลิกเพื่อเปลี่ยนสถานะใบสั่งงาน')
    expect(select).toHaveAttribute('aria-label', 'สถานะใบสั่งงาน')
    fireEvent.change(select, {
      target: { value: 'COMPLETED' },
    })
    expect(onChange).toHaveBeenCalledWith(job, 'COMPLETED')

    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toContain('🧪 รอเทส-ย้อม')
  })

  it('shows a static badge when editing is locked', () => {
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderStatusCell
              job={job}
              statusMeta={{ value: 'IN_PROGRESS', label: 'กำลังทำ', badgeClass: 'badge-orange' }}
              canEdit={false}
              handleQuickStatusChange={vi.fn()}
            />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.getByText('กำลังทำ')).toBeInTheDocument()
    expect(screen.queryByTitle('คลิกเพื่อเปลี่ยนสถานะใบสั่งงาน')).toBeNull()
  })

  it('shows duration deductions and the interruption pulse', () => {
    const sla = {
      badgeClass: 'badge-blue',
      label: 'อยู่ในเกณฑ์',
      durationText: '5 ชม.',
      offShiftHoursDecimal: 1,
      offShiftDurationText: '1 ชม.',
      sundayHoursDecimal: 0,
      lostHoursDecimal: 2,
      lostDurationText: '2 ชม.',
      activeInterruption: null,
    }
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderDurationCell job={job} sla={sla} isCompleted={false} />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.getByText(/หักนอกกะ/)).toBeInTheDocument()
    expect(screen.getByText(/หักงานแทรก/)).toBeInTheDocument()
  })

  it('shows detail text with the daily-log chip', () => {
    const openDailyLogModal = vi.fn()
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderDetailsCell
              job={job}
              detailsDisplay="เปลี่ยนเข็ม"
              dailyLogs={[{ date: '2026-10-02', details: 'คืบหน้า' }]}
              latestDailyLog={{ date: '2026-10-02', details: 'คืบหน้า' }}
              openDailyLogModal={openDailyLogModal}
            />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.getByText('เปลี่ยนเข็ม')).toBeInTheDocument()
    fireEvent.click(screen.getByText('คืบหน้า'))
    expect(openDailyLogModal).toHaveBeenCalledWith(job)
  })

  it('fires every row action with the job', () => {
    const handlers = {
      openInterruptionModal: vi.fn(),
      openCompleteModal: vi.fn(),
      openDailyLogModal: vi.fn(),
      openPrintModal: vi.fn(),
      openEditModal: vi.fn(),
      handleDeleteJob: vi.fn(),
    }
    const sla = { activeInterruption: null, lostHoursDecimal: 0 }
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderRowActions
              job={job}
              sla={sla}
              isCompleted={false}
              canEdit
              canDelete
              dailyLogs={[]}
              {...handlers}
            />
          </tr>
        </tbody>
      </table>
    )

    fireEvent.click(screen.getByTitle('บันทึกจบงาน'))
    expect(handlers.openCompleteModal).toHaveBeenCalledWith(job)

    fireEvent.click(screen.getByTitle('ลบใบสั่งงาน'))
    expect(handlers.handleDeleteJob).toHaveBeenCalledWith(job)

    fireEvent.click(screen.getByTitle('พิมพ์ใบสั่งงาน A4'))
    expect(handlers.openPrintModal).toHaveBeenCalledWith(job)
  })

  it('hides edit actions for deleted jobs', () => {
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderRowActions
              job={{ ...job, IsDeleted: true }}
              sla={{}}
              isCompleted
              canEdit
              canDelete={false}
              dailyLogs={[]}
              openInterruptionModal={vi.fn()}
              openCompleteModal={vi.fn()}
              openDailyLogModal={vi.fn()}
              openPrintModal={vi.fn()}
              openEditModal={vi.fn()}
              handleDeleteJob={vi.fn()}
            />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.queryByTitle('แก้ไขใบสั่งงาน')).toBeNull()
    expect(screen.queryByTitle('ลบใบสั่งงาน')).toBeNull()
  })

  // BUG-008: the table row must hide the interruption action on completed rows
  // exactly like the card does, so no back-dated interruption can be recorded.
  it('hides the interruption action on completed rows', () => {
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderRowActions
              job={{ ...job, Status: 'COMPLETED' }}
              sla={{ activeInterruption: null, lostHoursDecimal: 0 }}
              isCompleted
              canEdit
              canDelete
              dailyLogs={[]}
              openInterruptionModal={vi.fn()}
              openCompleteModal={vi.fn()}
              openDailyLogModal={vi.fn()}
              openPrintModal={vi.fn()}
              openEditModal={vi.fn()}
              handleDeleteJob={vi.fn()}
            />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.queryByTitle('บันทึกงานแทรก / เวลาที่สูญเสียไป')).toBeNull()
    expect(screen.queryByTitle(/กำลังทำงานแทรก/)).toBeNull()
  })

  it('formatWorkOrderDurationDays counts < 24h as 0 วัน and >= 24h as 1 วัน', () => {
    // 1. Saved WorkingDurationText in days
    expect(formatWorkOrderDurationDays({ WorkingDurationText: '0 วัน' }, {}, true)).toBe('0 วัน')
    expect(formatWorkOrderDurationDays({ WorkingDurationText: '1 วัน' }, {}, true)).toBe('1 วัน')
    expect(formatWorkOrderDurationDays({ WorkingDurationText: '2 วัน' }, {}, true)).toBe('2 วัน')

    // 2. Legacy WorkingDurationText with hours converted to days
    expect(formatWorkOrderDurationDays({ WorkingDurationText: '8 ชม.', WorkingHoursDecimal: 8 }, {}, true)).toBe('0 วัน')
    expect(formatWorkOrderDurationDays({ WorkingDurationText: '26 ชม.', WorkingHoursDecimal: 26 }, {}, true)).toBe('1 วัน')

    // 3. Completed job with hours
    expect(formatWorkOrderDurationDays({ WorkingHoursDecimal: 12 }, {}, true)).toBe('0 วัน')
    expect(formatWorkOrderDurationDays({ WorkingHoursDecimal: 48 }, {}, true)).toBe('2 วัน')

    // 4. In progress with SLA daysText
    expect(formatWorkOrderDurationDays({}, { daysText: '0 วัน' }, false)).toBe('0 วัน')
    expect(formatWorkOrderDurationDays({}, { daysText: '1 วัน' }, false)).toBe('1 วัน')

    // 5. Numeric WorkingDurationText or numeric Duration (e.g. synced repair rows) must not crash .includes()
    expect(formatWorkOrderDurationDays({ WorkingDurationText: 2.5, Duration: 2.5 }, {}, true)).toBe('0 วัน')
    expect(formatWorkOrderDurationDays({ WorkingDurationText: 28 }, {}, true)).toBe('1 วัน')
    expect(formatWorkOrderDurationDays({}, { durationText: 14 }, false)).toBe('0 วัน')

    // 6. Waiting tech or paused SLA returns daysText or 0 วัน
    expect(formatWorkOrderDurationDays({ WorkingDurationText: '14 วัน' }, { isWaitingTech: true, daysText: '0 วัน' }, false)).toBe('0 วัน')
    expect(formatWorkOrderDurationDays({}, { isPaused: true }, false)).toBe('0 วัน')

    // 7. D1 synthesized "24 ชม." without "วัน" yields to computed sla.daysText
    expect(
      formatWorkOrderDurationDays(
        { WorkingDurationText: '24 ชม.', WorkingHoursDecimal: 24 },
        { daysText: '2 วัน', workingHoursDecimal: 16 },
        true
      )
    ).toBe('2 วัน')
  })

  it('renders paused indicator for waiting tech in WorkOrderDurationCell', () => {
    const waitingSla = {
      isWaitingTech: true,
      isPaused: true,
      daysText: '0 วัน',
      offShiftHoursDecimal: 0,
      lostHoursDecimal: 0,
    }
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderDurationCell job={job} sla={waitingSla} isCompleted={false} />
          </tr>
        </tbody>
      </table>
    )
    expect(screen.getByText('0 วัน')).toBeInTheDocument()
    expect(screen.getByText(/⏸️ หยุดเวลา \(รอช่าง\)/)).toBeInTheDocument()
  })
})

describe('BUG-048: quick status dropdown on a CANCELLED row', () => {
  it('does not offer COMPLETED in the table status select', () => {
    render(
      <table>
        <tbody>
          <tr>
            <WorkOrderStatusCell
              job={{ ...job, Status: 'CANCELLED' }}
              statusMeta={{ value: 'CANCELLED', label: 'ยกเลิก', badgeClass: 'badge-gray', isCancelled: true }}
              canEdit
              handleQuickStatusChange={vi.fn()}
            />
          </tr>
        </tbody>
      </table>
    )

    expect(screen.queryByRole('option', { name: /เสร็จสิ้น/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /ยกเลิก/ })).toBeInTheDocument()
  })
})
