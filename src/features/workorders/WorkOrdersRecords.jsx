import { useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import SearchInput from '../../components/ui/SearchInput'
import GoogleSheetSyncButton from '../../components/ui/GoogleSheetSyncButton'
import {
  WORK_ORDER_STATUS_OPTIONS,
  DEFAULT_ACTIVE_STATUS_FILTERS,
  isDefaultStatusSelection,
  getWorkOrderStatusMeta,
  getWorkOrderDetails,
  getJobDailyLogs,
  getLatestDailyLog,
  isDeletedRecord,
} from './workOrderNormalize.js'
import { calculateSlaPerformance } from '../../api/entities'
import { WorkOrderCard } from './WorkOrderCard.jsx'
import {
  WorkOrderJobTypeBadge,
  WorkOrderProblemCell,
  WorkOrderDetailsCell,
  WorkOrderStatusCell,
  WorkOrderDurationCell,
  WorkOrderRowActions,
} from './workOrderRowCells.jsx'
import WorkOrdersFilterCards from './WorkOrdersFilterCards.jsx'

// Records tab content moved verbatim from WorkOrders (props only).
export function WorkOrdersRecords({
  filteredJobs = [],
  jobsLoading = false,
  kpiTargets,
  typeCounts = {},
  statusCounts = {},
  causeCounts = {},
  WORK_ORDER_TYPE_OPTIONS = [],
  search = '',
  setSearch,
  typeFilters = [],
  setTypeFilters,
  statusFilters = [],
  setStatusFilters,
  causeFilter = '',
  setCauseFilter,
  causeFilters = [],
  setCauseFilters,
  availableYears = [],
  selectedYears = [],
  yearCounts = {},
  toggleYearFilter,
  clearYearFilter,
  dateFrom = '',
  setDateFrom,
  dateTo = '',
  setDateTo,
  sort = { key: 'Date', dir: 'desc' },
  toggleSort,
  setSortDir,
  allJobs,
  showDeleted = false,
  setShowDeleted,
  isFilterOpen,
  onToggleFilterOpen,
  toggleTypeFilter,
  toggleStatusFilter,
  toggleCauseFilter,
  canAdd,
  canEdit,
  canDelete,
  isMobile,
  isTablet,
  isDesktop,
  openEditModal,
  openCompleteModal,
  openDailyLogModal,
  openInterruptionModal,
  openPrintModal,
  handleDeleteJob,
  handleQuickStatusChange,
  setCreateModalOpen,
  setReportModalOpen,
  exportConfig,
  workOrderList,
  loadJobs,
  loadTechsAndSettings,
}) {
  const [internalFilterOpen, setInternalFilterOpen] = useState(() => {
    try {
      return localStorage.getItem('gemma_wo_filter_open') === 'true'
    } catch {
      return false
    }
  })
  const isAccordionOpen = isFilterOpen !== undefined ? isFilterOpen : internalFilterOpen

  const toggleAccordion = () => {
    if (typeof onToggleFilterOpen === 'function') {
      onToggleFilterOpen()
    } else {
      setInternalFilterOpen((prev) => {
        const next = !prev
        try {
          localStorage.setItem('gemma_wo_filter_open', String(next))
        } catch {
          // ignore
        }
        return next
      })
    }
  }

  // Reset-all returns the status filter to its pre-ticked default.
  const statusIsDefault = isDefaultStatusSelection(statusFilters)
  const activeCauseCount = Array.isArray(causeFilters) && causeFilters.length > 0
    ? causeFilters.length
    : (causeFilter ? 1 : 0)
  const hasActiveFilters = Boolean(
    search.trim() ||
    typeFilters.length > 0 ||
    !statusIsDefault ||
    activeCauseCount > 0 ||
    selectedYears.length > 0 ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    showDeleted
  )

  const handleClearAllFilters = () => {
    setSearch?.('')
    setTypeFilters?.([])
    setStatusFilters?.(DEFAULT_ACTIVE_STATUS_FILTERS)
    setCauseFilter?.('')
    setCauseFilters?.([])
    clearYearFilter?.()
    setDateFrom?.('')
    setDateTo?.('')
    setShowDeleted?.(false)
  }

  const effectiveTotal = yearCounts?.ALL ?? typeCounts?.ALL ?? allJobs?.length ?? filteredJobs.length
  // The sheet overwrite confirm compares against the full export population
  // (non-deleted jobs), independent of the deleted-visibility mode (BUG-052).
  const fullSheetTotal = Array.isArray(allJobs)
    ? allJobs.filter((j) => !isDeletedRecord(j)).length
    : effectiveTotal
  return (
    <div className="space-y-3">
      {/* ── Utility Action Buttons (เปิดใบสั่งงาน, พิมพ์รายงาน, อัปเดต Sheet) ── */}
      {/* Placed directly below the sub-tabs navigation, single row, compact size matching Cylinders (h-7, text-[11px]) */}
      <div
        data-testid="workorders-action-buttons-row"
        className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
      >
        {/* 1. เปิดใบสั่งงาน (ย้ายมาไว้ข้างหน้าปุ่มพิมพ์รายงาน) */}
        {canAdd && (
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="btn-primary text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs shadow-blue-500/20 active:scale-95 transition-all cursor-pointer"
            title="เปิดหน้าต่างบันทึกเริ่มงานซ่อม / เปิดใบสั่งงาน"
          >
            <Plus size={12} />
            <span>เปิดใบสั่งงาน</span>
          </button>
        )}

        {/* 2. พิมพ์รายงาน */}
        <button
          type="button"
          onClick={() => setReportModalOpen(true)}
          className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 active:scale-95 transition-all cursor-pointer"
          title="พิมพ์รายงานใบสั่งงานตามเงื่อนไขที่กรองบนหน้าเว็บ"
        >
          <Printer size={12} />
          <span>พิมพ์รายงาน</span>
          <span className="px-1.5 py-0.2 rounded-full bg-blue-100 dark:bg-blue-900/70 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
            {filteredJobs.length}
          </span>
        </button>

        {/* 3. อัปเดต Sheet */}
        {exportConfig && (
          <GoogleSheetSyncButton
            sheetName={exportConfig.sheetName}
            columns={exportConfig.columns}
            rows={filteredJobs}
            // The sheet is fully replaced by `rows`; compare against the
            // unfiltered full-sheet total so a filtered subset still warns.
            totalCount={fullSheetTotal}
            forceConfirm={showDeleted}
            valueGetters={exportConfig.valueGetters}
            className="btn-outline text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-medium shadow-2xs hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all cursor-pointer"
          />
        )}
      </div>

      {/* ── Unified Collapsible Filter Box (Matching Machines & Cylinders) ── */}
      <div className="rounded-2xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/90 shadow-2xs overflow-hidden transition-all">
        {/* Accordion Header */}
        <div className="flex items-center justify-between px-3.5 py-2 cursor-pointer select-none">
          <button
            type="button"
            onClick={toggleAccordion}
            className="flex items-center gap-2 text-left cursor-pointer group select-none flex-1 min-w-0"
            title={isAccordionOpen ? "คลิกเพื่อพับเก็บ" : "คลิกเพื่อขยายตัวกรองและค้นหา"}
            aria-expanded={isAccordionOpen}
          >
            <SlidersHorizontal size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
              ค้นหา & ตัวกรอง
            </span>
            {filteredJobs.length < effectiveTotal ? (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                กำลังกรอง ({filteredJobs.length}/{effectiveTotal})
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-slate-500 bg-slate-100 dark:bg-slate-800 shrink-0">
                {effectiveTotal} รายการ
              </span>
            )}
            <div className="flex items-center gap-1.5 ml-auto shrink-0 pr-0.5">
              {hasActiveFilters && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleClearAllFilters()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.stopPropagation()
                      handleClearAllFilters()
                    }
                  }}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 flex items-center gap-1 transition-colors px-2 py-0.5 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  title="ล้างตัวกรองทั้งหมด"
                >
                  <X size={11} />
                  <span>ล้าง</span>
                </span>
              )}
              <div className="text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors p-1">
                {isAccordionOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
            </div>
          </button>
        </div>

        {/* Collapsible Content */}
        {isAccordionOpen && (
          <div
            data-testid="workorders-filter-box-content"
            className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3 animate-fadeIn"
          >
            {/* Row 1: Search input (full width) + Refresh button */}
            <div className="flex items-center gap-2 pt-0.5">
              <div className="flex-1 min-w-0">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="ค้นหา Job ID, M/C, KI, ช่าง, ผู้ทำรายการ..."
                  className="w-full"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  loadJobs?.()
                  loadTechsAndSettings?.()
                }}
                disabled={jobsLoading}
                className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-slate-500 active:scale-90 transition-transform flex-shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center shadow-2xs cursor-pointer"
                title="รีเฟรชข้อมูล"
                aria-label="รีเฟรชข้อมูล"
              >
                <RefreshCw size={15} className={jobsLoading ? "animate-spin text-blue-500" : ""} />
              </button>
            </div>

            {/* Row 2: Multi-Select Filter Cards (All 5 Categories) */}
            <WorkOrdersFilterCards
              isMobile={isMobile}
              totalCount={effectiveTotal}
              // 1. Date Range & Years
              availableYears={availableYears}
              selectedYears={selectedYears}
              yearCounts={yearCounts}
              onToggleYear={toggleYearFilter}
              onClearYears={clearYearFilter}
              dateFrom={dateFrom}
              setDateFrom={setDateFrom}
              dateTo={dateTo}
              setDateTo={setDateTo}
              // 2. Sort
              activeSortKey={sort?.key || "Date"}
              activeSortDir={sort?.dir || "desc"}
              onToggleSort={toggleSort}
              onSetSortDir={setSortDir}
              // 3. Job Type
              typeOptions={WORK_ORDER_TYPE_OPTIONS}
              typeFilters={typeFilters}
              typeCounts={typeCounts}
              onToggleType={toggleTypeFilter}
              onClearTypes={() => setTypeFilters?.([])}
              // 4. Job Status
              statusOptions={WORK_ORDER_STATUS_OPTIONS}
              statusFilters={statusFilters}
              statusCounts={statusCounts}
              onToggleStatus={toggleStatusFilter}
              onClearStatuses={() => setStatusFilters?.([])}
              // 5. Problem Cause
              causeFilters={causeFilters?.length > 0 ? causeFilters : (causeFilter ? [causeFilter] : [])}
              causeCounts={causeCounts}
              onToggleCause={toggleCauseFilter}
              onClearCauses={() => {
                setCauseFilters?.([])
                setCauseFilter?.("")
              }}
            />

            {/* Row 3: Bottom utility row (Show Deleted checkbox + Active Filter Status + Reset All) */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap gap-2 text-xs">
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none px-2 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors font-medium shrink-0">
                <input
                  type="checkbox"
                  checked={showDeleted}
                  onChange={(e) => setShowDeleted(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-0"
                />
                <span>รายการที่ลบ</span>
              </label>

              <div className="flex items-center gap-2 ml-auto">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearAllFilters}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors font-bold text-xs cursor-pointer"
                    title="ล้างตัวกรองทั้งหมดกลับเป็นค่าเริ่มต้น"
                  >
                    <RotateCcw size={12} />
                    <span>ล้างตัวกรองทั้งหมด</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

          {/* ── WORK ORDERS PRESENTATION (Tri-View ADR-0002) ─────────── */}
          {/* 1. Mobile View: Single-Column Work Order Cards */}
          {isMobile && (
            <div className="space-y-3 pb-24">
              {filteredJobs.map((job, idx) => (
                <WorkOrderCard
                  key={job.id || idx}
                  job={job}
                  kpiTargets={kpiTargets}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  onInterruption={openInterruptionModal}
                  onComplete={openCompleteModal}
                  onPrint={openPrintModal}
                  onEdit={openEditModal}
                  onDelete={handleDeleteJob}
                  onDailyLog={openDailyLogModal}
                />
              ))}

              {filteredJobs.length === 0 && (
                <div className="card p-10 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800">
                  <ClipboardList size={32} className="mx-auto mb-2 opacity-40 text-blue-500" />
                  <p className="font-semibold text-xs text-slate-600 dark:text-slate-400">
                    {jobsLoading ? 'กำลังโหลดข้อมูล...' : 'ไม่พบรายการใบสั่งงาน'}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 2. Tablet View: 2-Column Responsive Card Grid */}
          {isTablet && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {filteredJobs.map((job, idx) => (
                  <WorkOrderCard
                    key={job.id || idx}
                    job={job}
                    kpiTargets={kpiTargets}
                    canEdit={canEdit}
                    canDelete={canDelete}
                    onInterruption={openInterruptionModal}
                    onComplete={openCompleteModal}
                    onPrint={openPrintModal}
                    onEdit={openEditModal}
                    onDelete={handleDeleteJob}
                    onDailyLog={openDailyLogModal}
                  />
                ))}
              </div>

              {filteredJobs.length === 0 && (
                <div className="card p-12 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800">
                  <ClipboardList size={36} className="mx-auto mb-2 opacity-40 text-blue-500" />
                  <p className="font-semibold text-slate-600 dark:text-slate-400">
                    {jobsLoading ? 'กำลังโหลดข้อมูล...' : 'ไม่พบรายการใบสั่งงาน'}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 3. Desktop View: Full High-Density Data Table */}
          {isDesktop && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>M/C</th>
                    <th>KI</th>
                    <th>Design</th>
                    <th>เลขม้วน</th>
                    <th>ประเภท</th>
                    <th>สาเหตุปัญหา</th>
                    <th>รายละเอียด</th>
                    <th>สถานะ</th>
                    <th>ช่างผู้ปฏิบัติงาน</th>
                    <th>เวลาเริ่ม</th>
                    <th>ระยะเวลา</th>
                    <th>SLA Performance</th>
                    <th>ผู้บันทึก</th>
                    <th className="text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map((job, idx) => {
                    const statusMeta = getWorkOrderStatusMeta(job.Status, job)
                    const isCompleted = statusMeta.isCompleted
                    const sla = calculateSlaPerformance(job, kpiTargets)
                    const jobIdDisplay = job.Job_ID || job['Job ID'] || `JOB-${job.id?.slice(0, 8)}`
                    const detailsDisplay = getWorkOrderDetails(job)
                    const dailyLogs = getJobDailyLogs(job)
                    const latestDailyLog = getLatestDailyLog(job)

                    return (
                      <tr key={job.id || idx}>
                        {/* Job ID */}
                        <td className="font-mono text-xs font-extrabold text-blue-600 dark:text-blue-400">
                          {jobIdDisplay}
                        </td>

                        {/* M/C */}
                        <td className="font-bold" style={{ color: 'var(--text-900)' }}>
                          {job.MC || '—'}
                        </td>

                        {/* KI */}
                        <td className="font-mono font-semibold" style={{ color: 'var(--text-700)' }}>
                          {job.KI || '—'}
                        </td>

                        {/* Design */}
                        <td className="max-w-[140px] truncate" style={{ color: 'var(--text-600)' }}>
                          {job.Design || '—'}
                        </td>

                        {/* Roll No */}
                        <td className="font-mono" style={{ color: 'var(--text-700)' }}>
                          {job.RollNo || job.roll_no || '—'}
                        </td>

                      <WorkOrderJobTypeBadge job={job} />

                      <WorkOrderProblemCell job={job} />

                      <WorkOrderDetailsCell job={job} detailsDisplay={detailsDisplay} dailyLogs={dailyLogs} latestDailyLog={latestDailyLog} openDailyLogModal={openDailyLogModal} />

                      <WorkOrderStatusCell job={job} statusMeta={statusMeta} canEdit={canEdit} handleQuickStatusChange={handleQuickStatusChange} />

                        {/* Technicians */}
                        <td className="max-w-[180px] truncate" style={{ color: 'var(--text-700)' }}>
                          {job.Technicians || '—'}
                        </td>

                        {/* Start Time */}
                        <td className="text-xs font-mono" style={{ color: 'var(--text-500)' }}>
                          {job.StartDate ? `${job.StartDate} ${job.StartTime || ''}` : '—'}
                        </td>

                      <WorkOrderDurationCell job={job} sla={sla} isCompleted={isCompleted} />

                        {/* SLA Performance */}
                        <td>
                          <span className={`badge ${sla.badgeClass}`}>
                            {sla.label}
                          </span>
                        </td>

                        {/* Created By */}
                        <td className="text-xs" style={{ color: 'var(--text-500)' }}>
                          {job.CreatedBy || '—'}
                        </td>

                      <WorkOrderRowActions job={job} sla={sla} isCompleted={isCompleted} canEdit={canEdit} canDelete={canDelete} dailyLogs={dailyLogs} openInterruptionModal={openInterruptionModal} openCompleteModal={openCompleteModal} openDailyLogModal={openDailyLogModal} openPrintModal={openPrintModal} openEditModal={openEditModal} handleDeleteJob={handleDeleteJob} />
                      </tr>
                    )
                  })}

                  {filteredJobs.length === 0 && (
                    <tr>
                      <td colSpan={15} className="text-center py-12 text-slate-400">
                        {jobsLoading ? 'กำลังโหลดข้อมูล...' : 'ไม่พบรายการใบสั่งงาน'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
  )
}
