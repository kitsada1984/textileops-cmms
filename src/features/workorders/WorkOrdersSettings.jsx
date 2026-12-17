import { useEffect, useRef, useState } from 'react'
import { Check, Target } from 'lucide-react'
import { normalizePositiveKpi } from './workOrderStats.js'

// Settings tab content moved verbatim from WorkOrders (props only).
export function WorkOrdersSettings({ draftKpi = {}, setDraftKpi, handleSaveKpiSettings, user, canEdit = true, kpiVersions = null }) {
  const [saving, setSaving] = useState(false)
  const versionsSnapshotRef = useRef(
    kpiVersions && typeof kpiVersions === 'object' ? { ...kpiVersions } : null
  )
  const latestVersionsRef = useRef(kpiVersions)
  const localDraftRef = useRef(null)
  useEffect(() => {
    latestVersionsRef.current = kpiVersions
    if (
      versionsSnapshotRef.current === null &&
      kpiVersions &&
      typeof kpiVersions === 'object'
    ) {
      versionsSnapshotRef.current = { ...kpiVersions }
    }
  }, [kpiVersions])
  useEffect(() => {
    // B-01: a draft reloaded after save/load brings fresh row versions with it.
    // Local typing must not rebase an open draft onto a drifted versions prop.
    if (localDraftRef.current === draftKpi) {
      localDraftRef.current = null
      return
    }
    localDraftRef.current = null
    const latest = latestVersionsRef.current
    versionsSnapshotRef.current = latest && typeof latest === 'object' ? { ...latest } : null
  }, [draftKpi])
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
  const handleKpiInput = (key) => (e) => {
    const next = { ...draftKpi, [key]: e.target.value }
    localDraftRef.current = next
    setDraftKpi(next)
  }
  const normalizeKpiBlur = (key, fallback) => (e) => {
    const next = { ...draftKpi, [key]: normalizePositiveKpi(e.target.value, fallback) }
    localDraftRef.current = next
    setDraftKpi(next)
  }
  return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* KPI SLA Target Configuration */}
          <div className="card p-6 space-y-5 border border-blue-500/25">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-extrabold flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
                  <Target size={18} className="text-blue-500" />
                  <span>ตั้งค่าเป้าหมาย KPI (SLA Target Days)</span>
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-500)' }}>
                  กำหนดจำนวนวันเป้าหมายสำหรับงานแต่ละประเภทเพื่อนำไปประเมินความสำเร็จ (คิดฐานกะทำงาน 12 ชม./วัน: จันทร์-เสาร์ 08:00 - 20:00 น. ไม่นับวันอาทิตย์และเวลากลางคืน)
                </p>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="label">🛠️ เป้าหมายแจ้งซ่อม (Repair) (จำนวนวัน)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={draftKpi?.REPAIR ?? 1.0}
                    onChange={handleKpiInput('REPAIR')}
                    onBlur={normalizeKpiBlur('REPAIR', 1.0)}
                    disabled={!canEdit}
                    className="input font-mono font-bold text-sm"
                  />
                  <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
                </div>
              </div>

              <div>
                <label className="label">🎨 เป้าหมายงานปรับแบบ (Design) (จำนวนวัน)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={draftKpi?.DESIGN ?? 3.0}
                    onChange={handleKpiInput('DESIGN')}
                    onBlur={normalizeKpiBlur('DESIGN', 3.0)}
                    disabled={!canEdit}
                    className="input font-mono font-bold text-sm"
                  />
                  <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
                </div>
              </div>

              <div>
                <label className="label">🧹 เป้าหมายงาน PM / ล้างเครื่อง (PM) (จำนวนวัน)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={draftKpi?.PM ?? 2.0}
                    onChange={handleKpiInput('PM')}
                    onBlur={normalizeKpiBlur('PM', 2.0)}
                    disabled={!canEdit}
                    className="input font-mono font-bold text-sm"
                  />
                  <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
                </div>
              </div>

              <div>
                <label className="label">⚙️ เป้าหมายงานเตรียมเครื่อง (Setup) (จำนวนวัน)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.1"
                    step="0.5"
                    value={draftKpi?.SETUP ?? 1.0}
                    onChange={handleKpiInput('SETUP')}
                    onBlur={normalizeKpiBlur('SETUP', 1.0)}
                    disabled={!canEdit}
                    className="input font-mono font-bold text-sm"
                  />
                  <span className="font-bold" style={{ color: 'var(--text-500)' }}>วัน</span>
                </div>
              </div>

              {canEdit && (
                <div className="pt-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={onSaveClick}
                    className="btn-primary w-full py-2.5 disabled:opacity-60"
                  >
                    <Check size={14} />
                    <span>{saving ? 'กำลังบันทึก...' : 'บันทึกเป้าหมาย KPI ทั้งหมด'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* System Information Card */}
          <div className="card p-6 space-y-4">
            <h2 className="text-base font-extrabold pb-3 border-b border-slate-200 dark:border-slate-800" style={{ color: 'var(--text-900)' }}>
              ข้อมูลระบบ & สิทธิ์การใช้งาน
            </h2>
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800/60">
                <span style={{ color: 'var(--text-500)' }}>ผู้ใช้งานปัจจุบัน</span>
                <span className="font-mono font-bold" style={{ color: 'var(--text-900)' }}>
                  {user?.username || user?.full_name || 'Admin'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800/60">
                <span style={{ color: 'var(--text-500)' }}>ระบบฐานข้อมูลหลัก</span>
                <span className="badge badge-green">Supabase PostgreSQL</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800/60">
                <span style={{ color: 'var(--text-500)' }}>Google Sheets Export Sync</span>
                <span className="badge badge-blue">พร้อมใช้งาน</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800/60">
                <span style={{ color: 'var(--text-500)' }}>SLA Calculation Engine</span>
                <span className="badge badge-purple">Active (Server Timestamp)</span>
              </div>
            </div>
          </div>
        </div>
  )
}
