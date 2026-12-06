import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import Reports from './Reports'

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    MachineAPI: { list: async () => [] },
    WorkOrderAPI: {
      list: async () => [
        { id: 'w1', Status: 'เสร็จสิ้น', StartDate: '2026-12-05' },
        { id: 'w2', Status: 'IN_PROGRESS', StartDate: '2026-12-05' },
      ],
    },
    PMPlanAPI: {
      list: async () => [
        { id: 'p1', Status: 'COMPLETED', Next_PM_Date: '2026-12-20' },
        { id: 'p2', Status: 'PENDING', Next_PM_Date: '2099-12-20' },
        { id: 'p3', Status: 'CANCELLED', Next_PM_Date: '2026-12-20' },
      ],
    },
    SparePartAPI: { list: async () => [] },
    isSystemWorkOrder: () => false,
  }
})

describe('Reports status normalization & PM KPI calculations', () => {
  it('normalizes Thai WO completion in KPIs and excludes CANCELLED PM plans from denominator while showing PENDING/CANCELLED slices', async () => {
    render(<Reports />)

    // 1 completed (เสร็จสิ้น) out of 2 WorkOrders -> 50%
    expect(await screen.findByText('rpt_title')).toBeInTheDocument()
    // Active PM plans: COMPLETED (1) + PENDING (1) = 2 (CANCELLED excluded); COMPLETED+SCHEDULED = 1 => 50%
    const fiftyPercents = await screen.findAllByText('50%')
    expect(fiftyPercents.length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('รอดำเนินการ')).toBeInTheDocument()
    expect(screen.getByText('ยกเลิก')).toBeInTheDocument()
  })
})
