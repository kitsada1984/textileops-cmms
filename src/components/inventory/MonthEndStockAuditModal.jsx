import { useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import {
  ClipboardCheck,
  Search,
  RefreshCw,
  Check,
  AlertTriangle,
  Printer,
  CheckCheck,
} from 'lucide-react'
import Modal from '../ui/Modal'
import { MachineAPI, SparePartAPI, StockTxnAPI } from '../../api/entities'
import { normalizeWarehouseName, resolveLatestPartRecord, rollbackSparePartMutation, toNumber } from '../../utils/inventory'
import { WAREHOUSE_OPTIONS } from '../../features/stock/stockMovementHelpers.jsx'
import {
  buildAuditReconciliationPayloads,
  filterStrategiesForDiff,
  summarizeAuditRows,
} from '../../features/spareparts/monthEndStockAudit'
import { useToast } from '../ui/Toast'
import { useAuth } from '../../contexts/AuthContext'

function createInitialCountsMap(parts = []) {
  const map = {}
  ;(Array.isArray(parts) ? parts : []).forEach((p, idx) => {
    const key = String(p.id || p._id || p.Part_Code || idx)
    map[key] = {
      countedInput: '',
      strategy: 'AUDIT_ADJUST',
      mc: '',
      note: '',
    }
  })
  return map
}

function getRowKey(part, idx) {
  return String(part?.id || part?._id || part?.Part_Code || idx)
}

function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function printMonthEndAuditSummary(rows, periodLabel, summary) {
  if (typeof window === 'undefined' || typeof window.print !== 'function') return
  const discrepantRows = rows.filter((r) => r.hasCount && r.diff !== 0)
  const popup = typeof window.open === 'function' ? window.open('', '_blank', 'width=900,height=700') : null
  if (!popup) {
    window.print()
    return
  }

  const trs = discrepantRows
    .map(
      (r, idx) => `
      <tr>
        <td style="padding:6px;border:1px solid #cbd5e1;text-align:center;">${idx + 1}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;font-family:monospace;">${escapeHtml(r.part.Part_Code || '')}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;">${escapeHtml(r.part.Part_Name_EN || r.part.Part_Name_TH || '')}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;">${escapeHtml(r.part.Location_Store || 'คลังหลัก')}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;text-align:right;">${escapeHtml(r.systemStock)}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;text-align:right;font-weight:bold;">${escapeHtml(r.countedQty)}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;text-align:right;color:${r.diff < 0 ? '#dc2626' : '#2563eb'};font-weight:bold;">${r.diff > 0 ? `+${escapeHtml(r.diff)}` : escapeHtml(r.diff)}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;">${escapeHtml(r.strategyLabel || r.entry.strategy)} ${r.entry.note ? `(${escapeHtml(r.entry.note)})` : ''}</td>
      </tr>`
    )
    .join('')

  popup.document.write(`
    <html><head><title>สรุปตรวจนับสต๊อกสิ้นเดือน ${escapeHtml(periodLabel)}</title></head>
    <body style="font-family:sans-serif;padding:20px;color:#0f172a;">
      <h2 style="margin:0 0 6px;">ใบสรุปผลตรวจนับสต๊อกสิ้นเดือน (${escapeHtml(periodLabel)})</h2>
      <p style="font-size:12px;color:#475569;margin:0 0 12px;">
        ตรวจนับแล้ว: ${summary.checkedCount}/${summary.totalItems} รายการ · ตรงระบบ: ${summary.matchedCount} · ขาด: ${summary.shortageCount} · เกิน: ${summary.surplusCount} · มูลค่าผลต่างสุทธิ: ฿${summary.totalVarianceValue.toLocaleString()}
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>
          <tr style="background:#f1f5f9;">
            <th style="padding:6px;border:1px solid #cbd5e1;">#</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:left;">รหัส</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:left;">ชื่ออะไหล่</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:left;">คลัง</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:right;">ระบบ</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:right;">นับจริง</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:right;">ผลต่าง</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:left;">วิธีจัดการ/หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>${trs || '<tr><td colspan="8" style="padding:12px;text-align:center;">ไม่มีรายการผลต่าง</td></tr>'}</tbody>
      </table>
      <script>window.print();</script>
    </body></html>
  `)
  popup.document.close()
}

async function commitSingleAuditRow(row, { performedBy, periodLabel, date }) {
  const latestPart = await resolveLatestPartRecord(row.part, SparePartAPI)
  if (!latestPart) {
    throw new Error(`ไม่พบอะไหล่ ${row.part?.Part_Code || ''} ในระบบ`)
  }
  const expectedSystemStock = toNumber(row.systemStock)
  const actualSystemStock = toNumber(latestPart?.Stock_Qty)
  if (actualSystemStock !== expectedSystemStock) {
    throw new Error(
      `ยอดระบบของ ${row.part?.Part_Code || 'อะไหล่'} เปลี่ยนจาก ${expectedSystemStock} เป็น ${actualSystemStock} กรุณาเปิดตรวจนับใหม่`
    )
  }
  const plan = buildAuditReconciliationPayloads({
    part: latestPart,
    countedQty: row.countedQty,
    strategy: row.entry.strategy,
    note: row.entry.note,
    mc: row.entry.mc,
    performedBy,
    periodLabel,
    date,
  })
  if (!plan) return false
  const nextStock = toNumber(plan.partUpdatePayload.Stock_Qty)
  const nextStatus = plan.partUpdatePayload.Status
  const casFields = {}
  const CAS_METADATA_FIELDS = ['Part_Name_TH', 'Part_Name_EN', 'Category', 'Unit', 'Unit_Price', 'Location_Store', 'Min_Qty', 'Supplier', 'Remark']
  for (const key of CAS_METADATA_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(plan.partUpdatePayload, key)) {
      casFields[key] = plan.partUpdatePayload[key]
    }
  }
  if (typeof SparePartAPI.updateStockCas === 'function') {
    const txn = plan.stockTxnPayload
    await SparePartAPI.updateStockCas({
      id: plan.partId,
      part: latestPart,
      expectedStock: actualSystemStock,
      nextStock,
      status: nextStatus,
      fields: casFields,
      // Commit the ledger row in the same atomic D1 batch as the stock write.
      txn: {
        TXN_Type: txn.TXN_Type,
        Reference: txn.Reference || '',
        Reference_Type: txn.Reference_Type || 'AUDIT',
        Note: txn.Note || '',
        Performed_By: txn.Performed_By || performedBy || '',
      },
    })
    return true
  }
  await SparePartAPI.update(plan.partId, plan.partUpdatePayload)
  try {
    await StockTxnAPI.create(plan.stockTxnPayload)
  } catch (txnErr) {
    try {
      await rollbackSparePartMutation({
        sparePartApi: SparePartAPI,
        stockTxnApi: StockTxnAPI,
        previousPart: latestPart,
        appliedQty: nextStock,
      })
    } catch (rollbackErr) {
      throw new Error(
        `บันทึกประวัติสต็อกไม่สำเร็จ และคืนยอดอะไหล่ไม่สำเร็จ: ${txnErr?.message || txnErr} / ${rollbackErr?.message || rollbackErr}`,
        { cause: rollbackErr }
      )
    }
    throw txnErr
  }
  return true
}

export default function MonthEndStockAuditModal({ open, onClose, parts = [], onSuccess }) {
  const { user } = useAuth()
  const userName = user?.name || user?.username || ''
  const toast = useToast()
  const [entries, setEntries] = useState({})
  const [search, setSearch] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL') // ALL | PENDING | DISCREPANT | MATCHED
  const [periodLabel, setPeriodLabel] = useState(() => `ตรวจนับสิ้นเดือน ${format(new Date(), 'MM/yyyy')}`)
  const [performedBy, setPerformedBy] = useState('')
  const [machines, setMachines] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const partsRef = useRef(parts)
  partsRef.current = parts

  useEffect(() => {
    if (!open) return
    setEntries(createInitialCountsMap(partsRef.current))
    setSearch('')
    setWarehouseFilter('')
    setStatusFilter('ALL')
    setPerformedBy(userName)
    if (typeof MachineAPI?.list === 'function') {
      MachineAPI.list().then((res) => setMachines(Array.isArray(res) ? res : res?.data || [])).catch(() => {})
    }
  }, [open, userName])

  const enrichedRows = useMemo(() => {
    return (Array.isArray(parts) ? parts : []).map((part, idx) => {
      const key = getRowKey(part, idx)
      const entry = entries[key] || { countedInput: '', strategy: 'AUDIT_ADJUST', mc: '', note: '' }
      const systemStock = toNumber(part.Stock_Qty)
      const hasCount = entry.countedInput !== '' && entry.countedInput !== null && entry.countedInput !== undefined
      const countedQty = hasCount ? Math.max(0, toNumber(entry.countedInput)) : systemStock
      const diff = hasCount ? countedQty - systemStock : 0
      const strategies = filterStrategiesForDiff(diff)
      const activeStrategy = strategies.find((s) => s.value === entry.strategy) || strategies[0]
      return {
        key,
        part,
        entry,
        countedInput: entry.countedInput,
        systemStock,
        hasCount,
        countedQty,
        diff,
        strategies,
        strategyLabel: activeStrategy?.label || '',
      }
    })
  }, [parts, entries])

  const summary = useMemo(() => summarizeAuditRows(enrichedRows), [enrichedRows])

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return enrichedRows.filter((r) => {
      if (warehouseFilter && normalizeWarehouseName(r.part.Location_Store) !== normalizeWarehouseName(warehouseFilter)) return false
      if (statusFilter === 'PENDING' && r.hasCount) return false
      if (statusFilter === 'MATCHED' && (!r.hasCount || r.diff !== 0)) return false
      if (statusFilter === 'DISCREPANT' && (!r.hasCount || r.diff === 0)) return false
      if (!q) return true
      return [r.part.Part_Code, r.part.Part_Name_EN, r.part.Part_Name_TH, r.part.Category, r.part.Location_Store]
        .some((v) => String(v || '').toLowerCase().includes(q))
    })
  }, [enrichedRows, search, warehouseFilter, statusFilter])

  const updateEntry = (key, patch) => {
    setEntries((prev) => ({
      ...prev,
      [key]: {
        countedInput: '',
        strategy: 'AUDIT_ADJUST',
        mc: '',
        note: '',
        ...prev[key],
        ...patch,
      },
    }))
  }

  const handleMarkRemainingAsMatched = () => {
    setEntries((prev) => {
      const next = { ...prev }
      visibleRows.forEach((r) => {
        if (!r.hasCount) {
          next[r.key] = { ...next[r.key], countedInput: String(r.systemStock) }
        }
      })
      return next
    })
  }

  const handleCommitAllDiscrepancies = async () => {
    if (submitting) return
    const toAdjust = enrichedRows.filter((r) => r.hasCount && r.diff !== 0)
    if (toAdjust.length === 0) {
      toast.info('ไม่มีผลต่างที่ต้องปรับยอด', 'ทุกรายการที่ตรวจนับตรงกับระบบแล้ว')
      return
    }

    setSubmitting(true)
    try {
      const now = new Date()
      const auditorName = performedBy.trim() || userName || 'ผู้ตรวจนับ'
      const settled = []
      for (let idx = 0; idx < toAdjust.length; idx++) {
        try {
          const applied = await commitSingleAuditRow(toAdjust[idx], {
            performedBy: auditorName,
            periodLabel,
            date: new Date(now.getTime() + idx),
          })
          settled.push({ status: 'fulfilled', value: applied })
        } catch (rowErr) {
          settled.push({ status: 'rejected', reason: rowErr })
        }
      }
      const appliedCount = settled.filter((r) => r.status === 'fulfilled' && r.value).length
      const failedRows = settled
        .map((r, idx) => (r.status === 'rejected' ? toAdjust[idx]?.part?.Part_Code || `#${idx + 1}` : null))
        .filter(Boolean)

      if (failedRows.length > 0) {
        toast.warning(
          `ปรับยอดสำเร็จ ${appliedCount} รายการ, ล้มเหลว ${failedRows.length} รายการ`,
          `รายการที่ล้มเหลว: ${failedRows.join(', ')}`
        )
        if (appliedCount > 0) onSuccess?.({ appliedCount, periodLabel })
        return
      }

      toast.success(
        'บันทึกตรวจนับสต๊อกสิ้นเดือนสำเร็จ',
        `ปรับปรุงยอด ${appliedCount} รายการให้ตรงกับของจริงพร้อมลงประวัติสต๊อกแล้ว`
      )
      onSuccess?.({ appliedCount, periodLabel })
      onClose()
    } catch (err) {
      toast.error('บันทึกผลตรวจนับไม่สำเร็จ', err.message || 'เกิดข้อผิดพลาดในการอัปเดต')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) return null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="📋 เช็คสต๊อกสิ้นเดือน & จัดการยอดไม่ตรง"
      subtitle="กรอกยอดนับได้จริงหลายรายการพร้อมกัน และเลือกวิธีจัดการเมื่อยอดไม่ตรงกับระบบ"
      icon={ClipboardCheck}
      size="xl"
    >
      <div className="space-y-3 text-xs">
        {/* Top Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] text-slate-400">ตรวจแล้ว</div>
            <div className="font-mono font-black text-sm">{summary.checkedCount}/{summary.totalItems}</div>
          </div>
          <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
            <div className="text-[10px]">ตรงกับระบบ</div>
            <div className="font-mono font-black text-sm">{summary.matchedCount} รายการ</div>
          </div>
          <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
            <div className="text-[10px]">นับจริงขาด</div>
            <div className="font-mono font-black text-sm">{summary.shortageCount} รายการ</div>
          </div>
          <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300">
            <div className="text-[10px]">นับจริงเกิน</div>
            <div className="font-mono font-black text-sm">{summary.surplusCount} รายการ</div>
          </div>
          <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 col-span-2 sm:col-span-1">
            <div className="text-[10px]">มูลค่าผลต่างสุทธิ</div>
            <div className="font-mono font-black text-sm">
              {summary.totalVarianceValue >= 0 ? '+' : ''}฿{summary.totalVarianceValue.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Filters & Period Row */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <div className="sm:col-span-4 relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหารหัส / ชื่ออะไหล่..."
              className="input pl-8 py-1.5 w-full text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="select py-1.5 px-2 w-full text-xs"
              aria-label="กรองตามคลัง"
            >
              <option value="">ทุกคลัง</option>
              {WAREHOUSE_OPTIONS.map((wh) => (
                <option key={wh} value={wh}>{wh}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="select py-1.5 px-2 w-full text-xs"
              aria-label="กรองตามผลตรวจนับ"
            >
              <option value="ALL">แสดงทั้งหมด ({enrichedRows.length})</option>
              <option value="DISCREPANT">เฉพาะยอดไม่ตรง ({summary.discrepantCount})</option>
              <option value="PENDING">ยังไม่กรอกยอด</option>
              <option value="MATCHED">ตรงระบบ ({summary.matchedCount})</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <input
              type="text"
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              placeholder="งวดตรวจนับ"
              className="input py-1.5 px-2.5 w-full text-xs"
            />
          </div>
        </div>

        {/* Utility Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleMarkRemainingAsMatched}
            className="btn-outline text-[11px] px-2.5 py-1 flex items-center gap-1"
          >
            <CheckCheck size={13} className="text-emerald-600" />
            <span>ติ๊กที่เหลือทั้งหมด = ตรงระบบ</span>
          </button>
          <button
            type="button"
            onClick={() => printMonthEndAuditSummary(enrichedRows, periodLabel, summary)}
            className="btn-outline text-[11px] px-2.5 py-1 flex items-center gap-1"
          >
            <Printer size={13} />
            <span>พิมพ์สรุปผลต่างสิ้นเดือน</span>
          </button>
        </div>

        {/* Audit Items List */}
        <div className="max-h-[46vh] overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
          {visibleRows.map((row) => {
            const { key, part, entry, systemStock, hasCount, diff, strategies } = row
            return (
              <div
                key={key}
                className={`p-2.5 space-y-2 ${
                  !hasCount
                    ? ''
                    : diff === 0
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/10'
                      : diff < 0
                        ? 'bg-rose-50/50 dark:bg-rose-950/15'
                        : 'bg-blue-50/50 dark:bg-blue-950/15'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      <span className="font-mono text-blue-600 dark:text-blue-400 mr-1.5">{part.Part_Code}</span>
                      <span>{part.Part_Name_EN || part.Part_Name_TH}</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      คลัง: {part.Location_Store || 'คลังหลัก'} · ระบบ: <strong className="font-mono text-slate-600 dark:text-slate-300">{systemStock} {part.Unit || ''}</strong>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateEntry(key, { countedInput: String(systemStock) })}
                      className="text-[10px] px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-white"
                      title="ตั้งค่ายอดจริงเท่ากับระบบ"
                    >
                      ={systemStock}
                    </button>
                    <input
                      type="number"
                      min="0"
                      value={entry.countedInput}
                      onChange={(e) => updateEntry(key, { countedInput: e.target.value })}
                      placeholder="นับจริง"
                      aria-label={`นับจริง ${part.Part_Code}`}
                      className="w-20 input py-1 px-2 text-center font-mono font-bold text-xs"
                    />
                    {hasCount && diff === 0 && (
                      <span className="text-emerald-600 font-bold flex items-center gap-0.5 text-[11px] w-16 justify-end">
                        <Check size={13} /> ตรง
                      </span>
                    )}
                    {hasCount && diff !== 0 && (
                      <span className={`font-mono font-black text-xs w-16 text-right ${diff < 0 ? 'text-rose-600' : 'text-blue-600'}`}>
                        {diff > 0 ? `+${diff}` : diff}
                      </span>
                    )}
                  </div>
                </div>

                {/* Variance Resolution Strip when mismatched */}
                {hasCount && diff !== 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pl-2 border-l-2 border-amber-400 pt-1">
                    <div className="sm:col-span-5">
                      <label className="text-[10px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1 mb-0.5">
                        <AlertTriangle size={11} /> วิธีจัดการยอดไม่ตรง:
                      </label>
                      <select
                        value={strategies.some((s) => s.value === entry.strategy) ? entry.strategy : strategies[0]?.value}
                        onChange={(e) => updateEntry(key, { strategy: e.target.value })}
                        className="select py-1 px-2 w-full text-[11px]"
                        aria-label={`วิธีจัดการ ${part.Part_Code}`}
                      >
                        {strategies.map((s) => (
                          <option key={s.value} value={s.value}>{s.label}</option>
                        ))}
                      </select>
                    </div>

                    {entry.strategy === 'UNRECORDED_ISSUE' && (
                      <div className="sm:col-span-3">
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">เครื่องจักร (M/C)</label>
                        <input
                          type="text"
                          list="audit-mc-list"
                          value={entry.mc}
                          onChange={(e) => updateEntry(key, { mc: e.target.value })}
                          placeholder="เช่น DA-301M"
                          className="input py-1 px-2 w-full text-[11px]"
                        />
                      </div>
                    )}

                    <div className={entry.strategy === 'UNRECORDED_ISSUE' ? 'sm:col-span-4' : 'sm:col-span-7'}>
                      <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">สาเหตุ / หมายเหตุเพิ่มเติม</label>
                      <input
                        type="text"
                        value={entry.note}
                        onChange={(e) => updateEntry(key, { note: e.target.value })}
                        placeholder="เช่น นับชั้นวางที่ 2 / ช่างเบิกลืมลงบิล"
                        className="input py-1 px-2 w-full text-[11px]"
                      />
                    </div>
                  </div>
                )}
              </div>
            )
          })}
          {visibleRows.length === 0 && (
            <div className="text-center py-8 text-slate-400">ไม่พบรายการตามตัวกรอง</div>
          )}
        </div>

        <datalist id="audit-mc-list">
          {machines.map((m, idx) => (
            <option key={m.id || idx} value={m.MC || m.Mc || m.machine_code || ''} />
          ))}
        </datalist>

        {/* Modal Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">ผู้ตรวจนับ:</span>
            <input
              type="text"
              value={performedBy}
              onChange={(e) => setPerformedBy(e.target.value)}
              className="input py-1 px-2 text-xs w-40"
              placeholder="ชื่อผู้ตรวจนับ"
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn-outline px-3 py-1.5 text-xs">
              ปิด
            </button>
            <button
              type="button"
              onClick={handleCommitAllDiscrepancies}
              disabled={submitting || summary.discrepantCount === 0}
              className="btn-primary px-4 py-1.5 text-xs flex items-center gap-1.5"
            >
              {submitting ? <RefreshCw size={13} className="animate-spin" /> : <ClipboardCheck size={13} />}
              <span>บันทึกปรับยอดสิ้นเดือน ({summary.discrepantCount} รายการไม่ตรง)</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
