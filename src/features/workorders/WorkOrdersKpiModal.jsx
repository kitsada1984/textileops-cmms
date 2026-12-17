import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import { normalizePositiveKpi } from './workOrderStats.js'

// Quick KPI-settings modal moved verbatim from WorkOrders (props only).
export function WorkOrdersKpiModal({ kpiModalOpen, draftKpi, setDraftKpi, setKpiModalOpen, handleSaveKpiSettings, kpiVersions = null }) {
  const wasOpenRef = useRef(false)
  const snapshotRef = useRef(null)
  const versionsSnapshotRef = useRef(null)
  const [saving, setSaving] = useState(false)

  const onSaveClick = async () => {
    if (saving) return
    setSaving(true)
    try {
      const result = await handleSaveKpiSettings?.(versionsSnapshotRef.current)
      if (result && Object.prototype.hasOwnProperty.call(result, 'versions')) {
        const versions = result.versions
        versionsSnapshotRef.current = versions && typeof versions === 'object'
          ? { ...versions }
          : null
      }
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (kpiModalOpen && !wasOpenRef.current) {
      snapshotRef.current = { ...draftKpi }
      versionsSnapshotRef.current = kpiVersions && typeof kpiVersions === 'object'
        ? { ...kpiVersions }
        : null
    }
    wasOpenRef.current = Boolean(kpiModalOpen)
  }, [kpiModalOpen, draftKpi, kpiVersions])

  useEffect(() => {
    if (
      versionsSnapshotRef.current === null &&
      kpiVersions &&
      typeof kpiVersions === 'object'
    ) {
      versionsSnapshotRef.current = { ...kpiVersions }
    }
  }, [kpiVersions])

  const handleCancel = () => {
    if (snapshotRef.current) {
      setDraftKpi(snapshotRef.current)
    }
    setKpiModalOpen(false)
  }

  const handleInputChange = (key) => (e) => {
    setDraftKpi({ ...draftKpi, [key]: e.target.value })
  }
  const handleInputBlur = (key, fallback) => (e) => {
    setDraftKpi({ ...draftKpi, [key]: normalizePositiveKpi(e.target.value, fallback) })
  }
  return (
    <>
      {kpiModalOpen && (
        <Modal
          open={kpiModalOpen}
          onClose={handleCancel}
          title="ปรับแต่งเป้าหมาย KPI SLA แต่ละประเภทงาน"
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-300 text-[11px] leading-relaxed">
              💡 กำหนดจำนวนวันเป้าหมาย (SLA Target Days) โดยคิดฐานเวลาทำงาน 12 ชม./วัน (จันทร์-เสาร์ 08:00 - 20:00 น. ไม่นับวันอาทิตย์และเวลานอนข้ามคืน) ระบบจะนำไปคำนวณเป้าชั่วโมงและอัตราความสำเร็จบนแดชบอร์ดทันที
            </div>

            <div>
              <label className="label">🛠️ งานแจ้งซ่อม (Repair) (เป้าหมายวัน)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={draftKpi.REPAIR}
                  onChange={handleInputChange('REPAIR')}
                  onBlur={handleInputBlur('REPAIR', 1.0)}
                  className="input font-mono font-bold"
                />
                <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
              </div>
            </div>

            <div>
              <label className="label">🎨 งานปรับแบบ (Design) (เป้าหมายวัน)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={draftKpi.DESIGN}
                  onChange={handleInputChange('DESIGN')}
                  onBlur={handleInputBlur('DESIGN', 3.0)}
                  className="input font-mono font-bold"
                />
                <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
              </div>
            </div>

            <div>
              <label className="label">🧹 งาน PM / ล้างเครื่อง (PM) (เป้าหมายวัน)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={draftKpi.PM}
                  onChange={handleInputChange('PM')}
                  onBlur={handleInputBlur('PM', 2.0)}
                  className="input font-mono font-bold"
                />
                <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
              </div>
            </div>

            <div>
              <label className="label">⚙️ งานเตรียมเครื่อง (Setup) (เป้าหมายวัน)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={draftKpi.SETUP ?? 1.0}
                  onChange={handleInputChange('SETUP')}
                  onBlur={handleInputBlur('SETUP', 1.0)}
                  className="input font-mono font-bold"
                />
                <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleCancel}
                className="btn-outline"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={onSaveClick}
                className="btn-primary disabled:opacity-60"
              >
                <Check size={14} />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกเป้าหมาย'}</span>
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
