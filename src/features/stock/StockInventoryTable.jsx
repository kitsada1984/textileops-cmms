import { useMemo } from 'react'
import { Package, PackageMinus, RefreshCw, AlertCircle } from 'lucide-react'
import StatusBadge from '../../components/ui/StatusBadge'
import ImageThumbnail from '../../components/ui/ImageThumbnail'
import { getSparePartImageUrl } from '../../utils/sparePartImage'
import { getPartStockStatus, toNumber } from '../../utils/inventory'

export function StockInventoryTable({
  parts = [],
  search = '',
  loading = false,
  onQuickIssue,
  canMutate = true,
  t,
}) {
  const filteredParts = useMemo(() => {
    const q = String(search || '').trim().toLowerCase()
    if (!q) return parts
    return parts.filter((p) => {
      const code = String(p.Part_Code || '').toLowerCase()
      const name = String(p.Part_Name_EN || p.Part_Name_TH || '').toLowerCase()
      const cat = String(p.Category || '').toLowerCase()
      const loc = String(p.Location_Store || '').toLowerCase()
      const supplier = String(p.Supplier || '').toLowerCase()
      const machines = Array.isArray(p.Compatible_Machines)
        ? p.Compatible_Machines.join(' ').toLowerCase()
        : String(p.Compatible_Machines || '').toLowerCase()
      return (
        code.includes(q) ||
        name.includes(q) ||
        cat.includes(q) ||
        loc.includes(q) ||
        supplier.includes(q) ||
        machines.includes(q)
      )
    })
  }, [parts, search])

  const stats = useMemo(() => {
    const total = parts.length
    const inStock = parts.filter((p) => toNumber(p.Stock_Qty) > 0).length
    const outOfStock = total - inStock
    return { total, inStock, outOfStock }
  }, [parts])

  return (
    <div className="space-y-3">
      {/* Mini Inventory KPI Strip */}
      <div className="flex items-center gap-2 flex-wrap text-xs">
        <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
          อะไหล่ทั้งหมด: <span className="font-mono font-bold">{stats.total}</span> รายการ
        </span>
        <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-200 dark:border-emerald-800/60">
          พร้อมเบิก: <span className="font-mono font-bold">{stats.inStock}</span> รายการ
        </span>
        {stats.outOfStock > 0 && (
          <span className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-semibold border border-rose-200 dark:border-rose-800/60">
            สินค้าหมด: <span className="font-mono font-bold">{stats.outOfStock}</span> รายการ
          </span>
        )}
      </div>

      {/* Table Card */}
      <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="overflow-x-auto">
          <table className="table w-full text-xs">
            <thead>
              <tr className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3 px-3.5 text-left whitespace-nowrap">รหัสอะไหล่</th>
                <th className="py-3 px-3.5 text-left whitespace-nowrap">ชื่ออะไหล่</th>
                <th className="py-3 px-3 text-left whitespace-nowrap">หมวดหมู่</th>
                <th className="py-3 px-3 text-left whitespace-nowrap">คลัง/สถานที่เก็บ</th>
                <th className="py-3 px-3 text-center whitespace-nowrap">ยอดคงเหลือ</th>
                <th className="py-3 px-3 text-center whitespace-nowrap">สถานะ</th>
                <th className="py-3 px-3 text-center whitespace-nowrap w-32">เบิกจ่าย</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading && (
                <tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400">
                    <RefreshCw size={24} className="animate-spin mx-auto mb-2 opacity-50" />
                    <span>{t ? t('loading') : 'กำลังโหลด...'}</span>
                  </td>
                </tr>
              )}
              {!loading &&
                filteredParts.map((p, i) => {
                  const stock = toNumber(p.Stock_Qty)
                  const hasStock = stock > 0
                  const status = p.Status || getPartStockStatus(stock, p.Min_Qty)

                  return (
                    <tr
                      key={p._id || p.id || i}
                      className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          {getSparePartImageUrl(p) ? (
                            <ImageThumbnail url={getSparePartImageUrl(p)} alt={p.Part_Code} size={28} />
                          ) : (
                            <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                              <Package size={14} />
                            </div>
                          )}
                          <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                            {p.Part_Code}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">
                        {p.Part_Name_EN || p.Part_Name_TH || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-500">
                        {p.Category || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md font-mono text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                          {p.Location_Store || 'ไม่ระบุคลัง'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span className={`font-mono font-bold text-sm ${hasStock ? 'text-slate-800 dark:text-slate-200' : 'text-red-500'}`}>
                          {stock.toLocaleString()}
                        </span>{' '}
                        <span className="text-[11px] text-slate-400">{p.Unit || ''}</span>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <StatusBadge value={status} />
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => canMutate && onQuickIssue?.(p)}
                          disabled={!hasStock || !canMutate}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-xs ${
                            hasStock && canMutate
                              ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-500/20 active:scale-95'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border border-slate-200 dark:border-slate-700 cursor-not-allowed opacity-60'
                          }`}
                          title={!canMutate ? 'ไม่มีสิทธิ์เบิกอะไหล่' : hasStock ? `เบิก ${p.Part_Code}` : 'สินค้าหมด'}
                        >
                          <PackageMinus size={13} />
                          <span>{hasStock ? 'เบิกอะไหล่' : 'ของหมด'}</span>
                        </button>
                      </td>
                    </tr>
                  )
                })}
              {!loading && !filteredParts.length && (
                <tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400">
                    <Package size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-semibold text-slate-600 dark:text-slate-400">ไม่พบรายการอะไหล่</p>
                    <p className="text-[11px] mt-0.5 text-slate-400">ลองค้นหาด้วยคำอื่น หรือเพิ่มอะไหล่ในเมนูอะไหล่</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
