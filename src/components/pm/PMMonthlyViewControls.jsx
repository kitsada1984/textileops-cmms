// src/components/pm/PMMonthlyViewControls.jsx
// View modes (Timeline vs List, Dual vs Planned vs Actual) and action buttons (Sync WO, Add Machine)
// Integrated inside the Unified Collapsible Filter Box.

import { BarChart3, Layers, Plus, RefreshCw } from 'lucide-react'

export default function PMMonthlyViewControls({
  scheduleDisplayMode = 'timeline',
  setScheduleDisplayMode,
  timelineBarFilter = 'both',
  setTimelineBarFilter,
  canAdd = true,
  canEdit = true,
  onOpenAddModal,
  onSyncWorkOrders,
  syncingWO = false,
}) {
  return (
    <div
      data-testid="pm-monthly-view-controls"
      className="flex items-center justify-between gap-2 pt-1 pb-2 border-b border-slate-100 dark:border-slate-800/80 overflow-x-auto no-scrollbar select-none whitespace-nowrap"
    >
      {/* Left: View Switcher (Timeline vs List) & Timeline Bar Modes */}
      <div className="flex items-center gap-1.5 shrink-0 py-0.5">
        {/* Switcher: Timeline vs List View */}
        <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-xl border border-slate-200/70 dark:border-slate-700/70 shrink-0">
          <button
            type="button"
            onClick={() => setScheduleDisplayMode?.('timeline')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer min-h-[30px] active:scale-95 ${
              scheduleDisplayMode === 'timeline'
                ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="แสดงแถบเวลาตามปฏิทิน 1-31 วัน"
          >
            <BarChart3 size={13} />
            <span>แถบเวลา (Timeline)</span>
          </button>
          <button
            type="button"
            onClick={() => setScheduleDisplayMode?.('list')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer min-h-[30px] active:scale-95 ${
              scheduleDisplayMode === 'list'
                ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="แสดงตารางรายการข้อมูลละเอียด"
          >
            <Layers size={13} />
            <span>ตารางรายการ</span>
          </button>
        </div>

        {/* Timeline Mode Filter: Both vs Planned vs Actual (Only in Timeline View) */}
        {scheduleDisplayMode === 'timeline' && (
          <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-xl border border-slate-200/70 dark:border-slate-700/70 shrink-0">
            <button
              type="button"
              onClick={() => setTimelineBarFilter?.('both')}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer min-h-[30px] active:scale-95 ${
                timelineBarFilter === 'both'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
              title="แสดงแถบคู่: แผนงาน (แถวบน) และ ทำจริง (แถวล่าง) พร้อมกัน"
            >
              <span>📊 ดูคู่กัน (แผน+จริง)</span>
            </button>
            <button
              type="button"
              onClick={() => setTimelineBarFilter?.('planned')}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer min-h-[30px] active:scale-95 ${
                timelineBarFilter === 'planned'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
              title="แสดงเฉพาะแถบสีน้ำเงินตามแผน 3 วัน"
            >
              <span>📅 เฉพาะแผน</span>
            </button>
            <button
              type="button"
              onClick={() => setTimelineBarFilter?.('actual')}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer min-h-[30px] active:scale-95 ${
                timelineBarFilter === 'actual'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
              title="แสดงเฉพาะผลงานทำจริงจากใบสั่งงาน PM"
            >
              <span>🛠️ เฉพาะทำจริง</span>
            </button>
          </div>
        )}
      </div>

      {/* Right: Action Buttons (Sync WO & Add Machine) */}
      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
        {(canEdit || canAdd) && onSyncWorkOrders && (
          <button
            type="button"
            onClick={onSyncWorkOrders}
            disabled={syncingWO}
            className="px-2.5 py-1 min-h-[30px] rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-1.5 cursor-pointer transition-all shrink-0 active:scale-95 disabled:opacity-50 shadow-2xs"
            title="ซิงค์และดึงใบสั่งงาน PM ล่าสุดเข้าสู่แผน"
          >
            <RefreshCw size={12} className={syncingWO ? 'animate-spin text-blue-500' : ''} />
            <span className="hidden sm:inline">ซิงค์ใบสั่งงาน PM</span>
            <span className="sm:hidden">ซิงค์ WO</span>
          </button>
        )}

        {canAdd && (
          <button
            type="button"
            onClick={onOpenAddModal}
            className="px-2.5 py-1 min-h-[30px] rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 shadow-xs cursor-pointer transition-all shrink-0 active:scale-95"
            title="เพิ่มเครื่องจักรเข้าในแผนประจำเดือนนี้"
          >
            <Plus size={13} />
            <span>เพิ่มเครื่องในแผน</span>
          </button>
        )}
      </div>
    </div>
  )
}
