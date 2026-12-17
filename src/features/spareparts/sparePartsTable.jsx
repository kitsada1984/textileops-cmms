import { FileText, Package, PackageMinus, Pencil, RefreshCw, ShoppingCart, Trash2, RotateCcw, Boxes } from 'lucide-react'
import { getSparePartStatus, getColumnWidthStyle } from './sparePartHelpers.jsx'

export function SparePartsTable({
  displayRows,
  cols,
  loading,
  canEdit,
  canDelete,
  canMutate = true,
  setDetailRec,
  handle1ClickPR,
  onQuickIssue,
  onQuickReturn,
  onQuickStockCheck,
  setPdfItem,
  openEdit,
  del,
  renderCellContent,
  t,
}) {
  const canOpen1ClickPR = canMutate && typeof handle1ClickPR === 'function'
  return (
      <div className="card overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="overflow-x-auto">
          <table className="table w-full text-xs">
            <thead>
              <tr className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                {cols.map((c) => (
                  <th key={c.field} style={getColumnWidthStyle(c)} className="py-3 px-3.5 text-left whitespace-nowrap">
                    {c.label}
                  </th>
                ))}
                <th className="py-3 px-3 text-center w-24">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading && (
                <tr>
                  <td colSpan={cols.length + 1} className="text-center py-12 text-slate-400">
                    <RefreshCw size={24} className="animate-spin mx-auto mb-2 opacity-50" />
                    <span>{t('loading')}</span>
                  </td>
                </tr>
              )}
              {!loading && displayRows.map((p, i) => (
                <tr
                  key={p._id || p.id || i}
                  onClick={() => setDetailRec(p)}
                  className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                >
                  {cols.map((c) => (
                    <td key={c.field} style={getColumnWidthStyle(c)} className="py-2.5 px-3.5 whitespace-nowrap">
                      {renderCellContent(p, c)}
                    </td>
                  ))}
                  <td onClick={(e) => e.stopPropagation()} className="py-2.5 px-3 text-center whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      {onQuickIssue && (
                        <button
                          type="button"
                          onClick={() => canMutate && onQuickIssue(p)}
                          disabled={!canMutate || Number(p.Stock_Qty) <= 0}
                          className={`p-1.5 rounded-lg transition-all border ${
                            canMutate && Number(p.Stock_Qty) > 0
                              ? 'text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/50 dark:text-blue-400 border-blue-200 dark:border-blue-800/60 font-bold cursor-pointer'
                              : 'text-slate-300 dark:text-slate-600 border-slate-200 dark:border-slate-800 cursor-not-allowed opacity-50'
                          }`}
                          title={!canMutate ? 'ไม่มีสิทธิ์ทำรายการ' : Number(p.Stock_Qty) > 0 ? '⚡ เบิกอะไหล่นี้ (Quick Issue)' : 'ไม่มีสต็อกคงเหลือสำหรับเบิก'}
                          aria-label="เบิกอะไหล่นี้ (Quick Issue)"
                        >
                          <PackageMinus size={13} />
                        </button>
                      )}
                      {onQuickReturn && (
                        <button
                          type="button"
                          onClick={() => canMutate && onQuickReturn(p)}
                          disabled={!canMutate}
                          className={`p-1.5 rounded-lg transition-all border ${
                            canMutate
                              ? 'text-emerald-600 hover:text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60 font-bold cursor-pointer'
                              : 'text-slate-300 dark:text-slate-600 border-slate-200 dark:border-slate-800 cursor-not-allowed opacity-50'
                          }`}
                          title={canMutate ? '↩️ คืนอะไหล่เข้าสต็อก (Quick Return)' : 'ไม่มีสิทธิ์ทำรายการ'}
                          aria-label="คืนอะไหล่เข้าสต็อก (Quick Return)"
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                      {onQuickStockCheck && (
                        <button
                          type="button"
                          onClick={() => canMutate && onQuickStockCheck(p)}
                          disabled={!canMutate}
                          className={`p-1.5 rounded-lg transition-all border ${
                            canMutate
                              ? 'text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/60 font-bold cursor-pointer'
                              : 'text-slate-300 dark:text-slate-600 border-slate-200 dark:border-slate-800 cursor-not-allowed opacity-50'
                          }`}
                          title={canMutate ? '📦 เช็คสต็อกทุกคลัง (Stock Check)' : 'ไม่มีสิทธิ์ทำรายการ'}
                          aria-label="เช็คสต็อกทุกคลัง (Stock Check)"
                        >
                          <Boxes size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => canOpen1ClickPR && handle1ClickPR(p)}
                        disabled={!canOpen1ClickPR}
                        className={`p-1.5 rounded-lg transition-all border ${
                          !canOpen1ClickPR
                            ? 'text-slate-300 dark:text-slate-600 border-slate-200 dark:border-slate-800 cursor-not-allowed opacity-50'
                            : getSparePartStatus(p) !== 'IN_STOCK'
                              ? 'text-amber-600 hover:text-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 border-amber-300 dark:border-amber-700 font-bold cursor-pointer'
                              : 'text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 border-slate-200 dark:border-slate-700 cursor-pointer'
                        }`}
                        title={canOpen1ClickPR ? 'เปิดใบขอซื้ออะไหล่นี้ทันที (1-Click PR)' : 'ไม่มีสิทธิ์ทำรายการ'}
                        aria-label="เปิดใบขอซื้ออะไหล่นี้ทันที (1-Click PR)"
                      >
                        <ShoppingCart size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPdfItem(p)}
                        className="p-1.5 rounded-lg text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 dark:text-rose-400 transition-all border border-rose-200 dark:border-rose-800/60"
                        title="ดูเอกสาร PDF และพิมพ์"
                        aria-label="ดูเอกสาร PDF และพิมพ์"
                      >
                        <FileText size={13} />
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                          title="แก้ไขข้อมูลอะไหล่"
                          aria-label="แก้ไขข้อมูลอะไหล่"
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => del(p._id || p.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                          title="ลบข้อมูล"
                          aria-label="ลบข้อมูล"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !displayRows.length && (
                <tr>
                  <td colSpan={cols.length + 1} className="text-center py-12 text-slate-400">
                    <Package size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
                    <p className="font-semibold text-slate-600 dark:text-slate-400">{t('no_data')}</p>
                    <p className="text-[11px] mt-0.5 text-slate-400">กดปุ่ม "+ เพิ่มอะไหล่" เพื่อเริ่มต้นบันทึก</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
  )
}
