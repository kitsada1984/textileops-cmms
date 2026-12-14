import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersRecords } from './WorkOrdersRecords'
import { DEFAULT_ACTIVE_STATUS_FILTERS } from './workOrderNormalize.js'

// Characterization: lock the records tab exactly as WorkOrders rendered it.
// Mobile view renders WorkOrderCard rows (minimal fixture); desktop table
// needs full row shapes and is covered by the row-cell locks.
const job = { id: 'job-1', Job_ID: 'JOB-001', Status: 'IN_PROGRESS', JobType: 'REPAIR', MC: 'GK1-01', KI: 'KI-1' }

function renderTab(over = {}) {
  const handlers = {
    filteredJobs: [job], jobsLoading: false, kpiTargets: {},
    typeCounts: { ALL: 1 }, statusCounts: { ALL: 1 }, causeCounts: { ALL: 1 },
    WORK_ORDER_TYPE_OPTIONS: [
      { value: 'REPAIR', label: 'repair' }, { value: 'DESIGN', label: 'design' },
      { value: 'PM', label: 'pm' }, { value: 'SETUP', label: 'setup' },
    ],
    search: '', setSearch: vi.fn(),
    typeFilters: [], setTypeFilters: vi.fn(), statusFilters: [...DEFAULT_ACTIVE_STATUS_FILTERS], setStatusFilters: vi.fn(),
    causeFilter: '', setCauseFilter: vi.fn(), showDeleted: false, setShowDeleted: vi.fn(),
    isTypeFilterOpen: true, isStatusFilterOpen: true, isCauseFilterOpen: true,
    isFilterOpen: true,
    toggleTypeFilterOpen: vi.fn(), toggleStatusFilterOpen: vi.fn(), toggleCauseFilterOpen: vi.fn(),
    toggleTypeFilter: vi.fn(), toggleStatusFilter: vi.fn(), toggleCauseFilter: vi.fn(),
    canAdd: true, canEdit: true, canDelete: true,
    isMobile: true, isTablet: false, isDesktop: false,
    openEditModal: vi.fn(), openCompleteModal: vi.fn(), openDailyLogModal: vi.fn(),
    openInterruptionModal: vi.fn(), openPrintModal: vi.fn(),
    handleDeleteJob: vi.fn(), handleQuickStatusChange: vi.fn(),
    setCreateModalOpen: vi.fn(), setReportModalOpen: vi.fn(),
    exportConfig: { sheetName: 'WorkOrders', columns: [], valueGetters: {} },
    workOrderList: vi.fn().mockResolvedValue([]),
    loadJobs: vi.fn(),
    loadTechsAndSettings: vi.fn(),
    ...over,
  }
  render(<WorkOrdersRecords {...handlers} />)
  return handlers
}

describe('WorkOrdersRecords characterization', () => {
  it('shows the search toolbar and job rows', () => {
    renderTab()

    expect(screen.getByPlaceholderText(/ค้นหา Job ID/)).toBeInTheDocument()
    expect(screen.getByText('JOB-001')).toBeInTheDocument()
  })

  it('renders Google Sheet sync and Refresh buttons in the search row and routes refresh action', () => {
    const h = renderTab()

    expect(screen.getByText('อัปเดต Sheet')).toBeInTheDocument()
    const refreshBtn = screen.getByTitle('รีเฟรชข้อมูล')
    expect(refreshBtn).toBeInTheDocument()

    fireEvent.click(refreshBtn)
    expect(h.loadJobs).toHaveBeenCalled()
    expect(h.loadTechsAndSettings).toHaveBeenCalled()
  })

  it('routes the create and report actions', () => {
    const h = renderTab()

    fireEvent.click(screen.getByText('เปิดใบสั่งงาน'))
    expect(h.setCreateModalOpen).toHaveBeenCalledWith(true)
    fireEvent.click(screen.getByText('พิมพ์รายงาน'))
    expect(h.setReportModalOpen).toHaveBeenCalledWith(true)
  })

  it('shows all 7 status options including รอเทส-ย้อม', () => {
    renderTab()

    expect(screen.getByRole('button', { name: /รอเทส-ย้อม/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /เสร็จสิ้น/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ยกเลิก/ })).toBeInTheDocument()
  })

  it('ticking an unticked finished status toggles it on', () => {
    const h = renderTab()

    fireEvent.click(screen.getByRole('button', { name: /เสร็จสิ้น/ }))
    expect(h.toggleStatusFilter).toHaveBeenCalledWith('COMPLETED')
  })

  it('unticking a pre-ticked status toggles it off', () => {
    const h = renderTab()

    fireEvent.click(screen.getByRole('button', { name: /กำลังทำ/ }))
    expect(h.toggleStatusFilter).toHaveBeenCalledWith('IN_PROGRESS')
  })

  it('shows the empty state when no jobs match', () => {
    renderTab({ filteredJobs: [] })

    expect(screen.getByText('ไม่พบรายการใบสั่งงาน')).toBeInTheDocument()
  })

  it('renders horizontal scroll layout for Type, Status, and Cause filters on mobile', () => {
    renderTab({ isMobile: true })

    const typeContainer = screen.getByTestId('workorders-type-filter-container')
    const statusContainer = screen.getByTestId('workorders-status-filter-container')
    const causeContainer = screen.getByTestId('workorders-cause-filter-container')

    expect(typeContainer.className).toContain('overflow-x-auto')
    expect(statusContainer.className).toContain('overflow-x-auto')
    expect(causeContainer.className).toContain('overflow-x-auto')
  })

  it('renders single-row horizontal scroll layout for filters on desktop view', () => {
    renderTab({ isMobile: false, isDesktop: true })

    const typeContainer = screen.getByTestId('workorders-type-filter-container')
    const statusContainer = screen.getByTestId('workorders-status-filter-container')
    const causeContainer = screen.getByTestId('workorders-cause-filter-container')

    expect(typeContainer.className).toContain('overflow-x-auto')
    expect(statusContainer.className).toContain('overflow-x-auto')
    expect(causeContainer.className).toContain('overflow-x-auto')
    expect(typeContainer.className).not.toContain('flex-wrap')
    expect(statusContainer.className).not.toContain('flex-wrap')
    expect(causeContainer.className).not.toContain('flex-wrap')
  })

  it('renders accordion toggle and collapsible filter content', () => {
    renderTab()

    expect(screen.getByRole('button', { name: /ค้นหา & ตัวกรอง/ })).toBeInTheDocument()
    expect(screen.getByTestId('workorders-filter-box-content')).toBeInTheDocument()
  })

  it('toggles type and cause filters correctly', () => {
    const h = renderTab()

    fireEvent.click(screen.getByRole('button', { name: /repair/i }))
    expect(h.toggleTypeFilter).toHaveBeenCalledWith('REPAIR')

    fireEvent.click(screen.getByRole('button', { name: /เครื่องจักร/i }))
    expect(h.toggleCauseFilter).toHaveBeenCalledWith('เครื่องจักร')
  })

  it('BUG-002: warns before overwriting the sheet from a filtered subset (unfiltered total)', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      renderTab({ filteredJobs: [job], yearCounts: { ALL: 5, 2026: 5 } })

      fireEvent.click(screen.getByText('อัปเดต Sheet'))

      expect(confirm).toHaveBeenCalledTimes(1)
      expect(String(confirm.mock.calls[0][0])).toContain('1 จาก 5')
    } finally {
      confirm.mockRestore()
    }
  })

  it('BUG-052: warns before overwriting the sheet from a filtered subset in show-deleted mode', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      const active1 = { ...job, id: 'active-1', Job_ID: 'JOB-A1', IsDeleted: false }
      const active2 = { ...job, id: 'active-2', Job_ID: 'JOB-A2', IsDeleted: false }
      const deleted1 = { ...job, id: 'deleted-1', Job_ID: 'JOB-D1', IsDeleted: true }
      const deleted2 = { ...job, id: 'deleted-2', Job_ID: 'JOB-D2', IsDeleted: true }
      renderTab({
        showDeleted: true,
        filteredJobs: [deleted1],
        allJobs: [active1, active2, deleted1, deleted2],
        yearCounts: { ALL: 2 },
        typeCounts: { ALL: 2 },
      })

      fireEvent.click(screen.getByText('อัปเดต Sheet'))

      expect(confirm).toHaveBeenCalledTimes(1)
      expect(String(confirm.mock.calls[0][0])).toContain('1 จาก 2')
    } finally {
      confirm.mockRestore()
    }
  })

  it('BUG-077: warns before overwriting the sheet in show-deleted mode when deleted rows >= active rows', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      const active1 = { ...job, id: 'active-1', Job_ID: 'JOB-A1', IsDeleted: false }
      const deleted1 = { ...job, id: 'deleted-1', Job_ID: 'JOB-D1', IsDeleted: true }
      const deleted2 = { ...job, id: 'deleted-2', Job_ID: 'JOB-D2', IsDeleted: true }
      renderTab({
        showDeleted: true,
        filteredJobs: [deleted1, deleted2],
        allJobs: [active1, deleted1, deleted2],
        yearCounts: { ALL: 2 },
        typeCounts: { ALL: 2 },
      })

      fireEvent.click(screen.getByText('อัปเดต Sheet'))

      expect(confirm).toHaveBeenCalledTimes(1)
    } finally {
      confirm.mockRestore()
    }
  })

  it('BUG-052: warns before overwriting the sheet from a normal-mode filtered subset', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      const active1 = { ...job, id: 'active-1', Job_ID: 'JOB-A1', IsDeleted: false }
      const active2 = { ...job, id: 'active-2', Job_ID: 'JOB-A2', IsDeleted: false }
      const deleted1 = { ...job, id: 'deleted-1', Job_ID: 'JOB-D1', IsDeleted: true }
      renderTab({
        showDeleted: false,
        filteredJobs: [active1],
        allJobs: [active1, active2, deleted1],
        yearCounts: { ALL: 2 },
        typeCounts: { ALL: 2 },
      })

      fireEvent.click(screen.getByText('อัปเดต Sheet'))

      expect(confirm).toHaveBeenCalledTimes(1)
      expect(String(confirm.mock.calls[0][0])).toContain('1 จาก 2')
    } finally {
      confirm.mockRestore()
    }
  })

  it('BUG-052: does not warn when the full non-deleted sheet is sent with deleted rows present', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    try {
      const active1 = { ...job, id: 'active-1', Job_ID: 'JOB-A1', IsDeleted: false }
      const active2 = { ...job, id: 'active-2', Job_ID: 'JOB-A2', IsDeleted: false }
      const deleted1 = { ...job, id: 'deleted-1', Job_ID: 'JOB-D1', IsDeleted: true }
      renderTab({
        filteredJobs: [active1, active2],
        allJobs: [active1, active2, deleted1],
        yearCounts: { ALL: 2 },
        typeCounts: { ALL: 2 },
      })

      fireEvent.click(screen.getByText('อัปเดต Sheet'))
      await waitFor(() => expect(screen.getByText('อัปเดต Sheet')).toBeInTheDocument())

      expect(confirm).not.toHaveBeenCalled()
    } finally {
      confirm.mockRestore()
    }
  })
})
