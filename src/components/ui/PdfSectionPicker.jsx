import { useState, useMemo } from 'react'
import {
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  RotateCcw,
  SlidersHorizontal,
  GripVertical,
  X,
} from 'lucide-react'

// Section picker and reordering toolbar for PdfPreviewModal
export function PdfSectionPicker({
  selectableItems = [],
  excludedKeys = null,
  selectAllSections = () => {},
  toggleSectionKey = () => {},
  isExcluded = () => false,
  orderedKeys = [],
  moveSection = () => {},
  reorderSection = () => {},
  resetOrder = () => {},
}) {
  const [isReorderOpen, setIsReorderOpen] = useState(false)
  const [draggedKey, setDraggedKey] = useState(null)

  // Map of keys to items
  const itemMap = useMemo(() => {
    const map = new Map()
    selectableItems.forEach((item) => map.set(item.key, item))
    return map
  }, [selectableItems])

  // Current items in user-sorted order
  const orderedItems = useMemo(() => {
    const keys = orderedKeys.length ? orderedKeys : selectableItems.map((i) => i.key)
    const items = []
    keys.forEach((key) => {
      const item = itemMap.get(key)
      if (item) items.push(item)
    })
    // Append any missing items
    selectableItems.forEach((item) => {
      if (!items.some((i) => i.key === item.key)) items.push(item)
    })
    return items
  }, [orderedKeys, selectableItems, itemMap])

  if (!selectableItems || selectableItems.length <= 1) return null

  const handleDragStart = (e, key) => {
    setDraggedKey(key)
    if (e.dataTransfer) {
      e.dataTransfer.setData('text/plain', key)
    }
  }

  const handleDragOver = (e) => {
    e.preventDefault()
  }

  const handleDrop = (e, targetKey) => {
    e.preventDefault()
    const sourceKey = e.dataTransfer ? e.dataTransfer.getData('text/plain') : draggedKey
    const resolvedSource = sourceKey || draggedKey
    if (resolvedSource && resolvedSource !== targetKey) {
      reorderSection(resolvedSource, targetKey)
    }
    setDraggedKey(null)
  }

  const totalActive = selectableItems.filter((i) => !isExcluded(i.key)).length

  return (
    <div className="print:hidden bg-slate-800/95 border-b border-slate-700/80 px-4 py-2 transition-all">
      {/* ── TOP QUICK CHIPS BAR ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
          <span className="text-slate-300 text-[11px] font-bold mr-1 shrink-0 flex items-center gap-1">
            <span>พิมพ์หัวข้อ:</span>
            <span className="text-[10px] text-blue-400 font-mono font-semibold">
              ({totalActive}/{selectableItems.length})
            </span>
          </span>

          {/* Select All Button */}
          <button
            type="button"
            onClick={selectAllSections}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer shrink-0 ${
              excludedKeys === null || excludedKeys.size === 0
                ? 'bg-blue-600 text-white border-blue-500 shadow-xs'
                : 'bg-slate-900 text-slate-300 border-slate-600 hover:border-slate-400'
            }`}
          >
            พิมพ์ทั้งหมด
          </button>

          {/* Quick Toggle Pills in sorted order */}
          {orderedItems.map((item) => {
            const active = !isExcluded(item.key)
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleSectionKey(item.key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer max-w-[200px] truncate shrink-0 ${
                  active
                    ? 'bg-emerald-600/90 text-white border-emerald-500 hover:bg-emerald-500'
                    : 'bg-slate-900 text-slate-500 border-slate-700 line-through hover:border-slate-500'
                }`}
                title={`${item.label} (คลิกเพื่อ ${active ? 'ซ่อน' : 'แสดง'})`}
              >
                {active ? '✓ ' : ''}{item.label}
              </button>
            )
          })}
        </div>

        {/* Toggle Reorder Panel Button */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsReorderOpen((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
              isReorderOpen
                ? 'bg-blue-600 text-white border-blue-400 shadow-md ring-2 ring-blue-500/30'
                : 'bg-slate-900/90 hover:bg-slate-700 text-blue-300 hover:text-white border-blue-500/40 hover:border-blue-400'
            }`}
            title="คลิกเพื่อเปิดเครื่องมือเลือกและจัดลำดับหัวข้อการพิมพ์"
          >
            <ArrowUpDown size={13} className={isReorderOpen ? 'rotate-180 transition-transform' : ''} />
            <span>⚙️ จัดลำดับหัวข้อ ({selectableItems.length})</span>
          </button>
        </div>
      </div>

      {/* ── EXPANDABLE REORDER & SELECTION DRAWER PANEL ── */}
      {isReorderOpen && (
        <div className="mt-3 p-3.5 sm:p-4 rounded-2xl bg-slate-900/95 border border-slate-700 shadow-2xl space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-blue-500/20 text-blue-400 border border-blue-500/30 flex items-center justify-center font-bold">
                <SlidersHorizontal size={14} />
              </div>
              <div>
                <h4 className="text-xs font-black text-white flex items-center gap-2">
                  <span>จัดลำดับและเลือกหัวข้อการพิมพ์</span>
                  <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30">
                    Real-time PDF Reorder
                  </span>
                </h4>
                <p className="text-[11px] text-slate-400">
                  ลากวาง หรือกดปุ่ม ▲ / ▼ เพื่อสลับลำดับการแสดงผลในเอกสาร PDF และ Desktop View
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetOrder}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-semibold border border-slate-700 transition-colors cursor-pointer"
                title="คืนค่าลำดับหัวข้อตามค่าเริ่มต้นของเอกสาร"
              >
                <RotateCcw size={12} />
                <span>รีเซ็ตลำดับเดิม</span>
              </button>

              <button
                type="button"
                onClick={() => setIsReorderOpen(false)}
                className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                title="ปิดแผงจัดลำดับ"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Reorderable Section Items List */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {orderedItems.map((item, idx) => {
              const active = !isExcluded(item.key)
              const isFirst = idx === 0
              const isLast = idx === orderedItems.length - 1

              return (
                <div
                  key={item.key}
                  draggable
                  onDragStart={(e) => handleDragStart(e, item.key)}
                  onDragOver={handleDragOver}
                  onDrop={(e) => handleDrop(e, item.key)}
                  className={`flex items-center justify-between p-2.5 rounded-xl border transition-all select-none ${
                    active
                      ? 'bg-slate-800/80 border-slate-700 hover:border-slate-600'
                      : 'bg-slate-900/60 border-slate-800/80 opacity-60'
                  } ${draggedKey === item.key ? 'opacity-40 scale-95 border-dashed border-blue-400' : ''}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {/* Drag Handle */}
                    <div
                      className="cursor-grab active:cursor-grabbing text-slate-500 hover:text-slate-300 p-0.5 shrink-0"
                      title="คลิกลากเพื่อสลับลำดับ"
                    >
                      <GripVertical size={14} />
                    </div>

                    {/* Order Index Badge */}
                    <span
                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-[10.5px] font-mono font-black shrink-0 ${
                        active
                          ? 'bg-blue-600/30 text-blue-300 border border-blue-500/40'
                          : 'bg-slate-800 text-slate-500 border border-slate-700'
                      }`}
                    >
                      {idx + 1}
                    </span>

                    {/* Checkbox Toggle Button */}
                    <button
                      type="button"
                      onClick={() => toggleSectionKey(item.key)}
                      className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold border transition-colors shrink-0 cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-500'
                          : 'bg-slate-800 text-transparent border-slate-600 hover:border-slate-400'
                      }`}
                      title={active ? 'คลิกเพื่อซ่อนหัวข้อนี้' : 'คลิกเพื่อพิมพ์หัวข้อนี้'}
                    >
                      ✓
                    </button>

                    {/* Section Title Label */}
                    <span
                      className={`text-xs font-bold truncate ${
                        active ? 'text-slate-200' : 'text-slate-500 line-through'
                      }`}
                      title={item.label}
                    >
                      {item.label}
                    </span>
                  </div>

                  {/* Move Up / Down Buttons (Touch and Mobile Friendly) */}
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <button
                      type="button"
                      disabled={isFirst}
                      onClick={() => moveSection(item.key, 'up')}
                      className={`p-1.5 rounded-lg border text-xs font-bold transition-all ${
                        isFirst
                          ? 'text-slate-600 border-slate-800 cursor-not-allowed opacity-40'
                          : 'bg-slate-700 hover:bg-slate-600 text-slate-200 hover:text-white border-slate-600 cursor-pointer active:scale-95'
                      }`}
                      title="เลื่อนหัวข้อขึ้น (Move Up)"
                    >
                      <ChevronUp size={13} />
                    </button>

                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => moveSection(item.key, 'down')}
                      className={`p-1.5 rounded-lg border text-xs font-bold transition-all ${
                        isLast
                          ? 'text-slate-600 border-slate-800 cursor-not-allowed opacity-40'
                          : 'bg-slate-700 hover:bg-slate-600 text-slate-200 hover:text-white border-slate-600 cursor-pointer active:scale-95'
                      }`}
                      title="เลื่อนหัวข้อลง (Move Down)"
                    >
                      <ChevronDown size={13} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
            <span>💡 ลำดับด้านบนจะถูกนำไปจัดเรียงเนื้อหาในเอกสาร PDF และหน้าต่าง Desktop View ทันที</span>
            <span className="text-emerald-400 font-bold">พร้อมพิมพ์ตามลำดับที่เลือก</span>
          </div>
        </div>
      )}
    </div>
  )
}
