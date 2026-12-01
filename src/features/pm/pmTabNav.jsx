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
        <span className="whitespace-nowrap">แผน PM</span>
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
        <span className="whitespace-nowrap">ประวัติเช็คศูนย์</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('needle')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'needle' ? 'tab-pill-active' : ''}`}
      >
        <Sparkles size={16} className="shrink-0" />
        <span className="whitespace-nowrap">สภาพเข็ม</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('log')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'log' ? 'tab-pill-active' : ''}`}
      >
        <ScrollText size={16} className="shrink-0" />
        <span className="whitespace-nowrap">Log PM</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('monthly_schedule')}
        className={`tab-pill flex-1 min-w-[145px] sm:min-w-[175px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'monthly_schedule' ? 'tab-pill-active' : ''}`}
      >
        <CalendarRange size={16} className="shrink-0" />
        <span className="whitespace-nowrap">แผนรายเดือน</span>
      </button>
    </div>
  )
}
