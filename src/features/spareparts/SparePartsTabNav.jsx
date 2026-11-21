import { Package, ShoppingCart, ArrowLeftRight } from 'lucide-react'
import { canAccess } from '../../contexts/AuthContext'

export function SparePartsTabNav({ activeTab, setActiveTab, partsCount, user }) {
  const checkAccess = (perm) => (typeof canAccess === 'function' ? canAccess(user, perm) : true)
  const showParts = checkAccess('spareparts')
  const showPurchasing = checkAccess('purchasing')
  const showStock = checkAccess('stock')

  return (
    <div
      className="tab-strip mb-4 pb-2 sm:pb-1.5 flex-nowrap"
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      {showParts && (
        <button
          type="button"
          onClick={() => setActiveTab('parts')}
          className={`tab-pill flex-1 min-w-[160px] sm:min-w-[190px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'parts' ? 'tab-pill-active' : ''}`}
        >
          <Package size={16} className="shrink-0" />
          <span className="sm:hidden whitespace-nowrap">อะไหล่</span>
          <span className="hidden sm:inline whitespace-nowrap">รายการอะไหล่ (Spare Parts)</span>
          {partsCount != null && (
            <span
              className={`tab-pill-badge shrink-0 ${
                activeTab === 'parts' ? 'bg-white/20 text-white' : ''
              }`}
            >
              {partsCount}
            </span>
          )}
        </button>
      )}

      {showPurchasing && (
        <button
          type="button"
          onClick={() => setActiveTab('purchasing')}
          className={`tab-pill flex-1 min-w-[160px] sm:min-w-[190px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'purchasing' ? 'tab-pill-active' : ''}`}
        >
          <ShoppingCart size={16} className="shrink-0" />
          <span className="sm:hidden whitespace-nowrap">จัดซื้อ</span>
          <span className="hidden sm:inline whitespace-nowrap">จัดซื้อ (Purchasing & PO)</span>
        </button>
      )}

      {showStock && (
        <button
          type="button"
          onClick={() => setActiveTab('stock')}
          className={`tab-pill flex-1 min-w-[160px] sm:min-w-[190px] h-11 justify-center whitespace-nowrap text-center ${activeTab === 'stock' ? 'tab-pill-active' : ''}`}
        >
          <ArrowLeftRight size={16} className="shrink-0" />
          <span className="sm:hidden whitespace-nowrap">เคลื่อนไหวสต๊อก</span>
          <span className="hidden sm:inline whitespace-nowrap">เคลื่อนไหวสต๊อก (Stock Movement)</span>
        </button>
      )}
    </div>
  )
}
