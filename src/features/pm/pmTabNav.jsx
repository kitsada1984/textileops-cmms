import { Calendar, Target, Sparkles, ScrollText, CalendarRange } from 'lucide-react'

export function PMTabNav({ activeTab, setActiveTab, displayRows = [] }) {
  return (
    <div
      className="tab-strip mb-3 pb-2 sm:pb-1.5 flex-nowrap"
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      <button
        type="button"
        onClick={() => setActiveTab('plan')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'plan' ? 'tab-pill-active' : ''}`}
      >
        <Calendar size={16} className="shrink-0" />
        <span className="sm:hidden whitespace-nowrap">แผน PM</span>
        <span className="hidden sm:inline whitespace-nowrap">แผน PM (PM Plan)</span>
        <span
          className={`tab-pill-badge shrink-0 ${
            activeTab === 'plan' ? 'bg-white/20 text-white' : ''
          }`}
        >
          {displayRows.length}
        </span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('center_check')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'center_check' ? 'tab-pill-active' : ''}`}
      >
        <Target size={16} className="shrink-0" />
        <span className="sm:hidden whitespace-nowrap">ประวัติเช็คศูนย์</span>
        <span className="hidden sm:inline whitespace-nowrap">ประวัติเช็คศูนย์ (Center Checks)</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('needle')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'needle' ? 'tab-pill-active' : ''}`}
      >
        <Sparkles size={16} className="shrink-0" />
        <span className="sm:hidden whitespace-nowrap">สภาพเข็ม</span>
        <span className="hidden sm:inline whitespace-nowrap">สภาพเข็ม (Needle Inspection)</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('log')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'log' ? 'tab-pill-active' : ''}`}
      >
        <ScrollText size={16} className="shrink-0" />
        <span className="sm:hidden whitespace-nowrap">Log PM</span>
        <span className="hidden sm:inline whitespace-nowrap">ประวัติ Log PM (PM Log)</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('monthly_schedule')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'monthly_schedule' ? 'tab-pill-active' : ''}`}
      >
        <CalendarRange size={16} className="shrink-0" />
        <span className="sm:hidden whitespace-nowrap">แผนรายเดือน</span>
        <span className="hidden sm:inline whitespace-nowrap">จัดทำแผน PM รายเดือน (Monthly Schedule)</span>
      </button>
    </div>
  )
}
