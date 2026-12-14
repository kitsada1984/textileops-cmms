import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import PMPlan from './PMPlan'
import { PMPlanAPI } from '../../api/entities'

// Characterization tests (plan Task 3): lock the plan tab behavior before
// splitting the main component. Cylinders are seeded via localStorage
// (the component's real data source); children tabs are stubbed.

const seedCylinders = [
  {
    id: 'cyl-1',
    Serial_NOW: '60709',
    Serial_OLD: 'OLD-01',
    NewMC: 'MC-01',
    Location: 'GMK1',
    Type: 'S',
    Machine_Ref: 'In-use-GMK1',
  },
  {
    id: 'cyl-2',
    Serial_NOW: '63873',
    Serial_OLD: 'OLD-02',
    NewMC: 'MC-02',
    Location: 'GMK3',
    Type: 'D',
    Machine_Ref: 'In-use-GMK3',
  },
]

const seedPlans = [
  {
    id: 'plan-1',
    Machine_KI: 'OLD-01',
    Frequency_Type: 'CALENDAR',
    Frequency_Value: 90,
    Last_PM_Date: '2026-10-01',
    Next_PM_Date: '2026-12-30',
    Status: 'SCHEDULED',
    ImageUrl: 'https://example.com/pm1.jpg',
  },
]

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin', full_name: 'Test Admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

const { savePlanMock } = vi.hoisted(() => ({ savePlanMock: vi.fn() }))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => ({
    data: api && api.__kind === 'pmplan' ? seedPlans : [],
    loading: false,
    load: vi.fn(),
    save: savePlanMock,
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    PMPlanAPI: {
      ...(orig.PMPlanAPI || {}),
      __kind: 'pmplan',
      get: vi.fn(),
    },
  }
})

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('./CenterCheck', () => ({
  default: () => <div data-testid="stub-center-check" />,
}))

vi.mock('./NeedleCondition', () => ({
  default: () => <div data-testid="stub-needle" />,
}))

vi.mock('./PMLog', () => ({
  default: () => <div data-testid="stub-pmlog" />,
}))

vi.mock('../../components/pm/PMMonthlyScheduleView', () => ({
  default: () => <div data-testid="stub-monthly" />,
}))

describe('PMPlan characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    savePlanMock.mockResolvedValue({})
    window.print = vi.fn()
    localStorage.setItem('textileops_tbl_cylinders', JSON.stringify(seedCylinders))
    localStorage.setItem('gemma_pm_plan_filter_open', 'true')
  })

  afterEach(() => {
    localStorage.removeItem('textileops_tbl_cylinders')
  })

  it('shows all five tab buttons', async () => {
    render(<PMPlan />)

    await waitFor(() => {
      expect(screen.getAllByText('ประเภททั้งหมด').length).toBeGreaterThan(0)
    })
    expect(screen.getAllByRole('button').length).toBeGreaterThan(5)
  })

  it('renders top action buttons row with ซิงค์วันที่เช็คศูนย์ and GoogleSheetSyncButton', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    const actionRow = screen.getByTestId('pm-plan-action-buttons-row')
    expect(actionRow).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ซิงค์วันที่เช็คศูนย์/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /อัปเดต Sheet/ })).toBeInTheDocument()
  })

  it('shows type summary counts from seeded cylinders', async () => {
    render(<PMPlan />)

    await waitFor(() => {
      expect(screen.getAllByText('ประเภททั้งหมด').length).toBeGreaterThan(0)
    })
    expect(screen.getAllByText('Single Jersey').length).toBeGreaterThan(0)
  })

  it('lists rows driven by in-use cylinders', async () => {
    render(<PMPlan />)

    expect(await screen.findAllByText('MC-01')).not.toHaveLength(0)
    expect(screen.getAllByText('MC-02')).not.toHaveLength(0)
    expect(screen.getAllByText('จัดการ').length).toBeGreaterThan(0)
  })

  it('opens the sync modal from the toolbar button', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getByText('อัพเดตแผน PM'))

    expect(await screen.findAllByText(/อัพเดตแผน PM จากเมนูกระบอก/)).not.toHaveLength(0)
  })

  it('opens the add/edit modal from the row edit button', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลแผน PM')[0])

    expect(await screen.findAllByText('pm_edit')).not.toHaveLength(0)
  })

  it('opens the detail drawer on row click', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByText('MC-01')[0])

    expect(await screen.findAllByText('dr_main_info')).not.toHaveLength(0)
  })

  it('opens the pdf preview modal from the row pdf button', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('ดูเอกสาร PDF และพิมพ์')[0])

    expect(await screen.findAllByText(/พิมพ์เอกสาร \/ บันทึก PDF/)).not.toHaveLength(0)
  })

  it('quick cycle CASes the save on the live plan version', async () => {
    PMPlanAPI.get.mockResolvedValueOnce({ ...seedPlans[0], updated_at: 'V1' })

    render(<PMPlan />)

    const select = await screen.findByTitle('คลิกเพื่อเลือกปรับรอบ PM ทันที')
    fireEvent.change(select, { target: { value: '60' } })

    await waitFor(() => {
      expect(savePlanMock).toHaveBeenCalledWith(
        expect.objectContaining({ Frequency_Value: 60 }),
        { expectedUpdatedAt: 'V1' }
      )
    })
  })

  it('opens the image preview modal from the plan thumbnail', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getByAltText('แผน PM MC-01'))

    expect(await screen.findAllByText(/แผน PM เครื่อง/)).not.toHaveLength(0)
  })

  it('search narrows the plan rows', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    const search = screen.getByPlaceholderText('ค้นหา Machine, ช่าง...')
    fireEvent.change(search, { target: { value: 'MC-01' } })

    await waitFor(() => {
      expect(screen.queryAllByText('MC-02')).toHaveLength(0)
    })
    expect(screen.getAllByText('MC-01')).not.toHaveLength(0)
  })

  it('renders Unified Collapsible Filter Box with refresh button', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    const filterBox = screen.getByTestId('pm-plan-unified-filter-box')
    expect(filterBox).toBeInTheDocument()

    const refreshBtn = screen.getByRole('button', { name: /รีเฟรชข้อมูล/ })
    expect(refreshBtn).toBeInTheDocument()
    fireEvent.click(refreshBtn)
  })

  it('filters rows by location card click', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    const locationContainer = screen.getByTestId('pm-plan-location-container')
    const gmk1Btn = within(locationContainer).getByText('GMK1')
    fireEvent.click(gmk1Btn)

    await waitFor(() => {
      expect(screen.queryAllByText('MC-02')).toHaveLength(0)
    })
    expect(screen.getAllByText('MC-01')).not.toHaveLength(0)
  })

  it('switches to the needle tab content on click', async () => {
    render(<PMPlan />)
    await screen.findAllByText('MC-01')

    const buttons = screen.getAllByRole('button')
    const needleBtn = buttons.find((b) => b.textContent.includes('สภาพเข็ม'))
    expect(needleBtn).toBeDefined()
    fireEvent.click(needleBtn)

    expect(await screen.findByTestId('stub-needle')).toBeInTheDocument()
  })
})
