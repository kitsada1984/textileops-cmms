import { ClipboardList, Settings as SettingsIcon, Target, UserCheck, Wrench } from 'lucide-react'
import { isDeletedRecord } from './workOrderNormalize.js'

// Top header + sub-tabs navigation moved verbatim from WorkOrders (props only).
export function WorkOrdersHeader({ currentTab, setCurrentTab, allJobs, technicians }) {
  return (
    <>
      {/* ── 5-Tabs Navigation Bar (Smooth Horizontal Scroll on Mobile) ── */}
      <div
        className="tab-strip mb-2 pb-2 sm:pb-1.5 flex-nowrap"
        role="tablist"
        aria-label="เมนูย่อยใบสั่งงาน"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'records'}
          onClick={() => setCurrentTab('records')}
          className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${currentTab === 'records' ? 'tab-pill-active' : ''}`}
        >
          <ClipboardList size={16} className="shrink-0" />
          <span className="whitespace-nowrap">ใบสั่งงาน</span>
          <span className={`tab-pill-badge shrink-0 ${currentTab === 'records' ? 'bg-white/20 text-white' : ''}`}>
            {allJobs.filter((j) => !isDeletedRecord(j)).length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'repair_requests'}
          onClick={() => setCurrentTab('repair_requests')}
          className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${currentTab === 'repair_requests' ? 'tab-pill-active' : ''}`}
        >
          <Wrench size={16} className="shrink-0" />
          <span className="whitespace-nowrap">แจ้งซ่อม</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'dashboard'}
          onClick={() => setCurrentTab('dashboard')}
          className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${currentTab === 'dashboard' ? 'tab-pill-active' : ''}`}
        >
          <Target size={16} className="shrink-0" />
          <span className="whitespace-nowrap">สรุป KPI</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'technicians'}
          onClick={() => setCurrentTab('technicians')}
          className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${currentTab === 'technicians' ? 'tab-pill-active' : ''}`}
        >
          <UserCheck size={16} className="shrink-0" />
          <span className="whitespace-nowrap">ทะเบียนช่าง</span>
          <span className={`tab-pill-badge shrink-0 ${currentTab === 'technicians' ? 'bg-white/20 text-white' : ''}`}>
            {technicians.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'settings'}
          onClick={() => setCurrentTab('settings')}
          className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${currentTab === 'settings' ? 'tab-pill-active' : ''}`}
        >
          <SettingsIcon size={16} className="shrink-0" />
          <span className="whitespace-nowrap">ตั้งค่า KPI</span>
        </button>
      </div>
    </>
  )
}
