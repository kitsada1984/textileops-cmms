// src/features/cylinders/CylinderMachineImportModal.jsx
// Modal for previewing and batch-importing machine records into the Cylinders menu.
// Smartly separates new cylinder insertions from existing cylinder spec/serial updates.

import React, { useState, useMemo, useEffect, useRef } from 'react'
import Modal from '../../components/ui/Modal'
import {
  Download,
  PlusCircle,
  RefreshCw,
  Check,
  CheckSquare,
  Square,
  AlertCircle,
  Layers,
  ArrowRight,
} from 'lucide-react'

export function CylinderMachineImportModal({
  open,
  onClose,
  analysis = { toInsert: [], toUpdate: [], totalCandidates: 0 },
  onConfirmImport,
  importing = false,
}) {
  const { toInsert = [], toUpdate = [] } = analysis
  const allCandidates = useMemo(() => [...toInsert, ...toUpdate], [toInsert, toUpdate])

  // Track selected candidate IDs (initialized only when modal transitions open)
  const [selectedIds, setSelectedIds] = useState(new Set())
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelectedIds(new Set(allCandidates.map((c) => c.id)))
    }
    wasOpenRef.current = Boolean(open)
  }, [open, allCandidates])

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selectedIds.size === allCandidates.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(allCandidates.map((c) => c.id)))
    }
  }

  const selectedCount = selectedIds.size

  const handleConfirm = async () => {
    if (selectedCount === 0 || importing) return
    const selectedItems = allCandidates.filter((c) => selectedIds.has(c.id))
    await onConfirmImport(selectedItems)
  }

  return (
    <Modal
      open={open}
      onClose={importing ? () => {} : onClose}
      title="📥 ดึงข้อมูลกระบอกจากเครื่องจักร (Preview & Batch Import)"
      size="xl"
      footer={
        <div className="flex items-center justify-between w-full select-none">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleSelectAll}
              disabled={importing || allCandidates.length === 0}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium cursor-pointer"
            >
              {selectedIds.size === allCandidates.length ? (
                <>
                  <Square size={13} />
                  <span>ยกเลิกการเลือกทั้งหมด</span>
                </>
              ) : (
                <>
                  <CheckSquare size={13} />
                  <span>เลือกทั้งหมด ({allCandidates.length})</span>
                </>
              )}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-outline px-4 text-xs h-8 min-h-[32px]"
              onClick={onClose}
              disabled={importing}
            >
              ยกเลิก
            </button>
            <button
              type="button"
              className="btn-primary px-5 text-xs h-8 min-h-[32px] flex items-center gap-1.5 shadow-sm shadow-blue-500/20"
              onClick={handleConfirm}
              disabled={importing || selectedCount === 0}
            >
              {importing ? (
                <>
                  <RefreshCw size={13} className="animate-spin" />
                  <span>กำลังนำเข้า...</span>
                </>
              ) : (
                <>
                  <Download size={13} />
                  <span>ยืนยันนำเข้า ({selectedCount} รายการ)</span>
                </>
              )}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs select-none">
        {/* Summary Info Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block font-medium">
                รายการที่ตรวจพบทั้งหมด
              </span>
              <span className="text-base font-bold text-slate-800 dark:text-slate-200">
                {allCandidates.length} เครื่อง
              </span>
            </div>
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
              <Layers size={16} />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 block font-medium">
                เพิ่มเป็นกระบอกใหม่
              </span>
              <span className="text-base font-bold text-emerald-800 dark:text-emerald-200">
                {toInsert.length} เครื่อง
              </span>
            </div>
            <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
              <PlusCircle size={16} />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50 flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="text-[11px] text-amber-700 dark:text-amber-400 block font-medium">
                อัปเดตข้อมูลกระบอกเดิม
              </span>
              <span className="text-base font-bold text-amber-800 dark:text-amber-200">
                {toUpdate.length} เครื่อง
              </span>
            </div>
            <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold">
              <RefreshCw size={15} />
            </div>
          </div>
        </div>

        {/* Tip / Notice Box */}
        <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/40 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
          <AlertCircle size={15} className="text-blue-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-blue-900 dark:text-blue-300">
              ระบบดึงข้อมูลอัจฉริยะ (Smart Sync)
            </p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              สำหรับกระบอกมาตรฐานตรงรุ่น ระบบจะกำหนดค่า <strong>ซีเรียลปัจจุบัน (Serial_NOW)</strong> เท่ากับ{' '}
              <strong>ซีเรียลเดิม (Serial_OLD)</strong> โดยอัตโนมัติ และแมปสเปกทั้งหมด (ขนาด, เกจ, เข็ม, Feeder, โซน, ผู้ผลิต) เข้าสู่ระบบกระบอก
            </p>
          </div>
        </div>

        {/* Candidates Table */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-2xs bg-white dark:bg-slate-900">
          <div className="max-h-[360px] overflow-y-auto no-scrollbar">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3 w-8 text-center">
                    <input
                      type="checkbox"
                      checked={selectedIds.size === allCandidates.length && allCandidates.length > 0}
                      onChange={toggleSelectAll}
                      disabled={importing || allCandidates.length === 0}
                      className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-2 px-2.5 font-semibold">การดำเนินการ</th>
                  <th className="py-2 px-2.5 font-semibold">รหัสเครื่อง (Mc)</th>
                  <th className="py-2 px-2.5 font-semibold">ซีเรียลเดิม</th>
                  <th className="py-2 px-2.5 font-semibold">ซีเรียลนำเข้า (NOW)</th>
                  <th className="py-2 px-2.5 font-semibold">สเปก (ขนาด/เกจ/เข็ม)</th>
                  <th className="py-2 px-2.5 font-semibold">โซน</th>
                  <th className="py-2 px-2.5 font-semibold">ผู้ผลิต</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {allCandidates.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      ไม่พบเครื่องจักรที่ต้องดึงข้อมูล (ข้อมูลกระบอกตรงกับเครื่องจักรครบถ้วนแล้ว)
                    </td>
                  </tr>
                ) : (
                  allCandidates.map((item) => {
                    const isSelected = selectedIds.has(item.id)
                    const isUpdate = item.action === 'UPDATE'
                    const m = item.machine
                    const p = item.payload

                    return (
                      <tr
                        key={item.id}
                        onClick={() => toggleSelect(item.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-50/40 dark:bg-blue-950/20 hover:bg-blue-50/70 dark:hover:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40 opacity-60'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(item.id)}
                            disabled={importing}
                            className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-2.5">
                          {isUpdate ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              <RefreshCw size={10} />
                              <span>อัปเดตกระบอกเดิม</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <PlusCircle size={10} />
                              <span>เพิ่มใหม่</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                            {m.Mc}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <div className="space-y-0.5">
                            <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                              {m.Serial_OLD}
                            </span>
                            {isUpdate && item.existingCylinder?.Serial_OLD && (
                              <div className="text-[10px] text-slate-400 line-through">
                                เดิม: {item.existingCylinder.Serial_OLD}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400">
                            {p.Serial_NOW || p.Serial_OLD}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {p.Diameter ? `${p.Diameter}"` : '—'} / {p.Gauge ? `${p.Gauge}G` : '—'} /{' '}
                            {p.Needle ? `${p.Needle}N` : '—'}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium text-[11px] text-slate-700 dark:text-slate-300">
                            {p.Location || '—'}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-slate-600 dark:text-slate-400">
                          {p.Manufacturer || '—'}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  )
}
