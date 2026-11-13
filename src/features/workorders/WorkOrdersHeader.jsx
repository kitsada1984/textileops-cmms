import { ClipboardList, Settings as SettingsIcon, Target, UserCheck, Wrench } from 'lucide-react'

// Top header + sub-tabs navigation moved verbatim from WorkOrders (props only).
export function WorkOrdersHeader({ currentTab, setCurrentTab, allJobs, technicians }) {
  return (
    <>
      {/* ── 5-Tabs Navigation Bar (Smooth Horizontal Scroll on Mobile) ── */}
      <div
        className="tab-strip mb-2 pb-2 sm:pb-1.5"
        role="tablist"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'records'}
          onClick={() => setCurrentTab('records')}
          className={`tab-pill ${currentTab === 'records' ? 'tab-pill-active' : ''}`}
        >
          <ClipboardList size={16} />
          <span>รายการใบสั่งงาน & เปิดงาน</span>
          <span className={`tab-pill-badge ${currentTab === 'records' ? 'bg-white/20 text-white' : ''}`}>
            {allJobs.filter((j) => !j.IsDeleted).length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'repair_requests'}
          onClick={() => setCurrentTab('repair_requests')}
          className={`tab-pill ${currentTab === 'repair_requests' ? 'tab-pill-active' : ''}`}
        >
          <Wrench size={16} />
          <span>แจ้งซ่อม (Repair Requests)</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'dashboard'}
          onClick={() => setCurrentTab('dashboard')}
          className={`tab-pill ${currentTab === 'dashboard' ? 'tab-pill-active' : ''}`}
        >
          <Target size={16} />
          <span>แดชบอร์ด & สรุป KPI</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'technicians'}
          onClick={() => setCurrentTab('technicians')}
          className={`tab-pill ${currentTab === 'technicians' ? 'tab-pill-active' : ''}`}
        >
          <UserCheck size={16} />
          <span>ทะเบียนช่าง</span>
          <span className={`tab-pill-badge ${currentTab === 'technicians' ? 'bg-white/20 text-white' : ''}`}>
            {technicians.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={currentTab === 'settings'}
          onClick={() => setCurrentTab('settings')}
          className={`tab-pill ${currentTab === 'settings' ? 'tab-pill-active' : ''}`}
        >
          <SettingsIcon size={16} />
          <span>ตั้งค่าเป้าหมาย KPI</span>
        </button>
      </div>
    </>
  )
}
