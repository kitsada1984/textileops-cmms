import { Package, ScrollText, Layers } from 'lucide-react'

export function NeedleStockTabs({ activeTab, setActiveTab, needleSets, historyLogs, spareRequests }) {
  const pendingCount = spareRequests.filter((r) => r.status === 'PENDING').length

  return (
    <div
      className="tab-strip mb-4 pb-2 sm:pb-1.5 flex-nowrap"
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      <button
        type="button"
        onClick={() => setActiveTab('inventory')}
        className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
          activeTab === 'inventory' ? 'tab-pill-active' : ''
        }`}
      >
        <Package size={16} className="shrink-0 text-sky-600" />
        <span className="whitespace-nowrap">รายการชุดเข็ม & สต็อก</span>
        <span className={`tab-pill-badge shrink-0 ${activeTab === 'inventory' ? 'bg-white/20 text-white' : ''}`}>
          {needleSets.length}
        </span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('ledger')}
        className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
          activeTab === 'ledger' ? 'tab-pill-active' : ''
        }`}
      >
        <ScrollText size={16} className="shrink-0 text-slate-500" />
        <span className="whitespace-nowrap">สมุดบันทึกการเคลื่อนไหวสต็อก (Ledger)</span>
        <span className={`tab-pill-badge shrink-0 ${activeTab === 'ledger' ? 'bg-white/20 text-white' : ''}`}>
          {historyLogs.length}
        </span>
      </button>

      <button
        type="button"
        onClick={() => setActiveTab('spare_requests')}
        className={`tab-pill flex-1 min-w-[170px] sm:min-w-[200px] h-11 justify-center whitespace-nowrap text-center ${
          activeTab === 'spare_requests' ? 'tab-pill-active' : ''
        }`}
      >
        <Layers size={16} className="shrink-0 text-indigo-600" />
        <span className="whitespace-nowrap">รายการขอเบิกเข็ม Spare</span>
        {pendingCount > 0 ? (
          <span className="tab-pill-badge shrink-0 bg-amber-500 text-white font-bold animate-pulse">
            รอจ่าย {pendingCount}
          </span>
        ) : (
          <span className={`tab-pill-badge shrink-0 ${activeTab === 'spare_requests' ? 'bg-white/20 text-white' : ''}`}>
            {spareRequests.length}
          </span>
        )}
      </button>
    </div>
  )
}
