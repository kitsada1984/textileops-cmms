import DetailDrawer from '../../components/ui/DetailDrawer'
import StatusBadge from '../../components/ui/StatusBadge'
import ImageThumbnail from '../../components/ui/ImageThumbnail'
import { format } from 'date-fns'
import { Package, PackageMinus, ShoppingCart, RotateCcw, Boxes } from 'lucide-react'
import { getTotalStockAcrossWarehouses } from '../../utils/inventory'
import { stripSparePartImageMeta } from '../../utils/sparePartImage'

export function SpareDetailDrawer({
  detailRec,
  setDetailRec,
  canAdd,
  canEdit,
  canDelete,
  openEdit,
  del,
  setPdfItem,
  getSparePartImageUrl,
  setPreviewImageModal,
  getSparePartName,
  getSparePartStatus,
  handle1ClickPR,
  onQuickIssue,
  onQuickReturn,
  onQuickStockCheck,
  data,
  t,
}) {
  return (
      <DetailDrawer
        open={!!detailRec}
        onClose={() => setDetailRec(null)}
        title={getSparePartName(detailRec) || detailRec?.Part_Code}
        subtitle={detailRec ? `${detailRec.Part_Code} · ${detailRec.Category || 'อะไหล่'}` : ''}
        icon={Package}
        accentColor="#2563eb"
        badge={detailRec && <StatusBadge value={getSparePartStatus(detailRec)} />}
        canEdit={canEdit}
        canDelete={canDelete}
        onPdf={() => setPdfItem(detailRec)}
        onEdit={() => openEdit(detailRec)}
        onDelete={async () => {
          const ok = await del(detailRec._id || detailRec.id)
          if (ok !== false) setDetailRec(null)
        }}
        extraActions={
          detailRec ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              {canEdit && onQuickIssue && (
                <button
                  type="button"
                  onClick={() => {
                    const rec = detailRec
                    setDetailRec(null)
                    onQuickIssue(rec)
                  }}
                  disabled={Number(detailRec.Stock_Qty) <= 0}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-sm ${
                    Number(detailRec.Stock_Qty) > 0
                      ? 'bg-gradient-to-r from-blue-600 to-sky-600 text-white hover:from-blue-700 hover:to-sky-700 cursor-pointer'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed opacity-50'
                  }`}
                  title={Number(detailRec.Stock_Qty) > 0 ? 'เบิกอะไหล่นี้ทันที' : 'ไม่มีสต็อกคงเหลือสำหรับเบิก'}
                >
                  <PackageMinus size={13} /> ⚡ เบิก
                </button>
              )}

              {canEdit && onQuickReturn && (
                <button
                  type="button"
                  onClick={() => {
                    const rec = detailRec
                    setDetailRec(null)
                    onQuickReturn(rec)
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700 transition-all shadow-sm cursor-pointer"
                  title="คืนอะไหล่เข้าสต็อก"
                >
                  <RotateCcw size={13} /> ↩️ คืน
                </button>
              )}

              {onQuickStockCheck && (
                <button
                  type="button"
                  onClick={() => {
                    const rec = detailRec
                    setDetailRec(null)
                    onQuickStockCheck(rec)
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-indigo-600 to-violet-600 text-white hover:from-indigo-700 hover:to-violet-700 transition-all shadow-sm cursor-pointer"
                  title="เช็คสต็อกทุกคลังและชั้นวาง"
                >
                  <Boxes size={13} /> 📦 สต็อก
                </button>
              )}

              {(canAdd ?? canEdit) && handle1ClickPR && (
                <button
                  type="button"
                  onClick={() => {
                    const rec = detailRec
                    setDetailRec(null)
                    handle1ClickPR(rec)
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-600 to-orange-600 text-white hover:from-amber-700 hover:to-orange-700 transition-all shadow-sm cursor-pointer"
                  title="เปิดใบขอซื้อ (1-Click PR)"
                >
                  <ShoppingCart size={13} /> 🛒 สั่งซื้อ
                </button>
              )}
            </div>
          ) : null
        }
        groups={detailRec ? [
          {
            label: t('dr_general_info'),
            fields: [
              { label: t('sp_th_code'), value: detailRec.Part_Code, mono: true },
              { label: t('sp_th_name_en'), value: detailRec.Part_Name_EN },
              { label: t('sp_th_cat'), value: detailRec.Category },
              { label: t('field_unit'), value: detailRec.Unit },
              { label: t('field_warehouse'), value: detailRec.Location_Store },
              { label: t('field_supplier'), value: detailRec.Supplier },
              ...(getSparePartImageUrl(detailRec) ? [{
                label: 'รูปถ่ายอะไหล่',
                full: true,
                node: (
                  <div className="pt-1">
                    <ImageThumbnail
                      url={getSparePartImageUrl(detailRec)}
                      alt={`${detailRec.Part_Code} - ${getSparePartName(detailRec)}`}
                      size={48}
                      onClick={() => setPreviewImageModal({ url: getSparePartImageUrl(detailRec), title: `${detailRec.Part_Code} - ${getSparePartName(detailRec)}` })}
                    />
                  </div>
                ),
              }] : []),
            ].filter((f) => f && (f.node || f.value)),
          },
          {
            label: 'สต๊อกและราคา',
            fields: [
              { label: t('sp_th_stock'), value: detailRec.Stock_Qty != null ? `${detailRec.Stock_Qty} ${detailRec.Unit || ''}` : null },
              { label: t('sp_th_min'), value: detailRec.Min_Qty != null ? `${detailRec.Min_Qty} ${detailRec.Unit || ''}` : null },
              { label: t('sp_th_price'), value: detailRec.Unit_Price != null ? `฿${Number(detailRec.Unit_Price).toLocaleString()}` : null },
              { label: 'เครื่องที่ใช้ได้', value: Array.isArray(detailRec.Compatible_Machines) ? detailRec.Compatible_Machines.join(', ') : detailRec.Compatible_Machines },
            ].filter((f) => f.value),
          },
          ...(detailRec && getTotalStockAcrossWarehouses(data, detailRec.Part_Code).warehouseCount > 1 ? [{
            label: `📦 สถานะสต๊อกทุกคลังสำหรับรหัสนี้ (รวม ${getTotalStockAcrossWarehouses(data, detailRec.Part_Code).totalStock.toLocaleString()} ${detailRec.Unit || 'ชิ้น'})`,
            fields: [
              ...getTotalStockAcrossWarehouses(data, detailRec.Part_Code).locations.map((loc) => ({
                label: `คลัง ${loc.location}`,
                mono: true,
                value: `${loc.stock.toLocaleString()} ${loc.unit || detailRec.Unit || 'ชิ้น'}${loc.id === (detailRec.id || detailRec._id) ? ' (รายการนี้)' : ''}`,
              })),
              {
                label: 'ยอดรวมสต๊อกทุกคลัง',
                mono: true,
                value: `${getTotalStockAcrossWarehouses(data, detailRec.Part_Code).totalStock.toLocaleString()} ${detailRec.Unit || 'ชิ้น'}`,
              },
            ],
          }] : []),
          {
            label: t('remark'),
            single: true,
            fields: [
              { label: t('remark'), value: stripSparePartImageMeta(detailRec.Remark), full: true },
            ].filter((f) => f.value),
          },
        ].filter((g) => g.fields.length > 0) : []}
      />
  )
}
