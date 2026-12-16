import { useMemo, useState } from 'react'
import { PackageMinus, RotateCcw, ShoppingCart, ClipboardCheck, Search } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import { toNumber } from '../../utils/inventory'

export function SpareQuickActionBar({
  parts = [],
  canMutate = true,
  onSelectIssuePart,
  onSelectReturnPart,
  onOpenQuickPurchase,
  onOpenMonthEndAudit,
}) {
  const canOpenQuickPurchase = typeof onOpenQuickPurchase === 'function'
  const [pickerMode, setPickerMode] = useState(null) // 'issue' | 'return' | 'stock' | null
  const [pickerQuery, setPickerQuery] = useState('')

  const filteredParts = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    const list = Array.isArray(parts) ? parts : []
    if (!q) return list.slice(0, 40)
    return list
      .filter((p) =>
        [p.Part_Code, p.Part_Name_EN, p.Part_Name_TH, p.Location_Store, p.Category]
          .some((val) => String(val || '').toLowerCase().includes(q))
      )
      .slice(0, 40)
  }, [parts, pickerQuery])

  const openPicker = (mode) => {
    setPickerQuery('')
    setPickerMode(mode)
  }

  const handlePickPart = (part) => {
    const mode = pickerMode
    setPickerMode(null)
    if (mode === 'issue') onSelectIssuePart?.(part)
    if (mode === 'return') onSelectReturnPart?.(part)
  }

  return (
    <>
      <div
        data-testid="spare-quick-action-bar-row"
        className="flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto no-scrollbar py-0.5 select-none"
      >
        <button
          type="button"
          onClick={() => openPicker('issue')}
          disabled={!canMutate}
          className="text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
          title="⚡ เบิกอะไหล่ (Quick Issue)"
        >
          <PackageMinus size={12} className="shrink-0" />
          <span>เบิกอะไหล่</span>
        </button>

        <button
          type="button"
          onClick={() => openPicker('return')}
          disabled={!canMutate}
          className="text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
          title="↩️ คืนอะไหล่เข้าสต็อก (Quick Return)"
        >
          <RotateCcw size={12} className="shrink-0" />
          <span>คืนอะไหล่</span>
        </button>

        <button
          type="button"
          onClick={() => { if (canOpenQuickPurchase) onOpenQuickPurchase(null) }}
          disabled={!canMutate || !canOpenQuickPurchase}
          className="text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed text-white shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
          title="🛒 สั่งซื้อ / เพิ่มของใหม่ (Quick PO)"
        >
          <ShoppingCart size={12} className="shrink-0" />
          <span>สั่งซื้อ / เพิ่มของใหม่</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenMonthEndAudit?.()}
          disabled={!canMutate}
          className="text-[11px] px-2.5 py-1 min-h-[28px] h-7 flex items-center justify-center gap-1 rounded-xl shrink-0 font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white shadow-2xs active:scale-95 transition-all whitespace-nowrap cursor-pointer"
          title="📋 เช็คสต๊อกสิ้นเดือน (Month-End Stock Audit)"
        >
          <ClipboardCheck size={12} className="shrink-0" />
          <span>เช็คสต๊อกสิ้นเดือน</span>
        </button>
      </div>

      <Modal
        open={Boolean(pickerMode)}
        onClose={() => setPickerMode(null)}
        title={pickerMode === 'issue' ? '⚡ เลือกอะไหล่ที่ต้องการเบิก' : '↩️ เลือกอะไหล่ที่ต้องการคืนเข้าคลัง'}
        size="md"
      >
        <div className="space-y-3 text-xs">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              autoFocus
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder="ค้นหารหัส / ชื่ออะไหล่ / คลัง..."
              className="input pl-8 py-2 w-full text-xs"
            />
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
            {filteredParts.map((part, idx) => {
              const stock = toNumber(part.Stock_Qty)
              const disabled = pickerMode === 'issue' && stock <= 0
              return (
                <button
                  key={part.id || part._id || idx}
                  type="button"
                  disabled={disabled}
                  onClick={() => handlePickPart(part)}
                  className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                    disabled
                      ? 'opacity-45 cursor-not-allowed bg-slate-50 dark:bg-slate-900'
                      : 'hover:bg-blue-50/60 dark:hover:bg-slate-800/60 cursor-pointer'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                      <span className="font-mono text-blue-600 dark:text-blue-400 mr-1.5">{part.Part_Code}</span>
                      {part.Part_Name_EN || part.Part_Name_TH || '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      คลัง: {part.Location_Store || 'คลังหลัก'} · หมวด: {part.Category || '—'}
                    </div>
                  </div>
                  <div className={`font-mono font-bold shrink-0 ${stock > 0 ? 'text-emerald-600' : 'text-rose-500'}`}>
                    {stock.toLocaleString()} {part.Unit || ''}
                  </div>
                </button>
              )
            })}
            {filteredParts.length === 0 && (
              <div className="text-center py-8 text-slate-400">ไม่พบรายการอะไหล่</div>
            )}
          </div>
        </div>
      </Modal>
    </>
  )
}
