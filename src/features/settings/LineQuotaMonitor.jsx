// src/features/settings/LineQuotaMonitor.jsx
// Real-time LINE Messaging API Monthly Quota & Consumption Monitor Widget
import { useState, useEffect } from 'react'
import {
  MessageCircle,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  ShieldAlert,
  Bot,
  SlidersHorizontal,
  Send,
} from 'lucide-react'
import { fetchLineQuota, sendLineQuotaAlertTest } from '../../utils/line'

export function LineQuotaMonitor({ isEnabled = true, line, setLine, toast, canEdit = true }) {
  const [quota, setQuota] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [testLoading, setTestLoading] = useState(false)
  const [testFeedback, setTestFeedback] = useState(null)

  const loadQuota = async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchLineQuota()
      if (data && data.ok) {
        setQuota(data)
      } else if (data && (data.not_configured || data.invalid_token)) {
        setQuota(data)
        setError(data.error)
      } else {
        setError(data?.error || 'ไม่สามารถดึงข้อมูลโควต้า LINE ได้')
      }
    } catch (err) {
      setError(err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ')
    } finally {
      setLoading(false)
    }
  }

  const handleTestAlert = async () => {
    if (!canEdit) return
    setTestLoading(true)
    setTestFeedback(null)
    try {
      const res = await sendLineQuotaAlertTest()
      if (res && res.ok) {
        setTestFeedback({
          ok: true,
          message: res.message || 'ส่งข้อความแจ้งเตือนทดสอบเข้า LINE หัวหน้าช่างสำเร็จเรียบร้อย',
        })
        if (toast?.success) {
          toast.success('ส่งข้อความแจ้งเตือนทดสอบเข้า LINE หัวหน้าช่างแล้ว')
        }
      } else {
        setTestFeedback({
          ok: false,
          message: res?.error || 'ส่งข้อความแจ้งเตือนทดสอบไม่สำเร็จ กรุณาตรวจสอบ User ID ของหัวหน้าช่าง',
        })
        if (toast?.error) {
          toast.error(res?.error || 'ส่งแจ้งเตือนไม่สำเร็จ')
        }
      }
    } catch (err) {
      setTestFeedback({
        ok: false,
        message: err.message || 'เกิดข้อผิดพลาดในการส่งข้อความทดสอบ',
      })
    } finally {
      setTestLoading(false)
    }
  }

  useEffect(() => {
    if (isEnabled) {
      loadQuota()
    }
  }, [isEnabled])

  if (!isEnabled) return null

  const percent = quota?.percent || 0
  const isCritical = quota?.level === 'critical'
  const isWarning = quota?.level === 'warning'
  const isUnlimited = quota?.is_unlimited

  const barColor = isCritical
    ? 'bg-rose-500'
    : isWarning
      ? 'bg-amber-500'
      : 'bg-emerald-500'

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-gradient-to-b from-white to-slate-50/50 dark:from-slate-900 dark:to-slate-950 p-4 shadow-sm space-y-4">
      {/* ── Header ── */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-green-500/10 text-green-600 dark:text-green-400 flex items-center justify-center font-bold">
            <MessageCircle size={18} />
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <span>สถานะโควต้า LINE Messaging API</span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {isUnlimited ? 'ไม่จำกัด (Unlimited)' : 'แพ็กเกจจำกัดข้อความ'}
              </span>
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              ยอดส่งข้อความ Push ประจำเดือน และโควต้าคงเหลือ (รีเซ็ตทุกวันที่ 1)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadQuota}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
          title="รีเฟรชข้อมูลโควต้าล่าสุดจาก LINE"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          <span>{loading ? 'กำลังโหลด...' : 'รีเฟรช'}</span>
        </button>
      </div>

      {/* ── Low Quota Automated Alert Banner ── */}
      {quota && quota.ok && quota.is_low_quota && (
        <div className={`p-3 rounded-xl border ${quota.level === 'critical' ? 'bg-rose-500/15 border-rose-500/40 text-rose-800 dark:text-rose-200' : 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-200'} text-xs flex items-start gap-3 shadow-sm`}>
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${quota.level === 'critical' ? 'bg-rose-500 text-white' : 'bg-amber-500 text-white'}`}>
            <ShieldAlert size={18} />
          </div>
          <div className="space-y-1 flex-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm">{quota.warning_title}</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/70 dark:bg-black/30">
                เหลือ {quota.remaining} ข้อความ
              </span>
            </div>
            <p className="text-xs leading-relaxed">
              {quota.warning_message}
            </p>
            <p className="text-[11px] opacity-80 pt-0.5">
              คำแนะนำ: พิจารณาอัปเกรดแพ็กเกจใน LINE Official Account Manager หรือตรวจสอบความถี่ในการส่งข้อความแจ้งเตือน
            </p>
          </div>
        </div>
      )}

      {/* ── Error or Warning Banner ── */}
      {error && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 text-xs flex items-start gap-2">
          <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
          <div className="space-y-0.5">
            <span className="font-semibold">{error}</span>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              กรุณาตรวจสอบการตั้งค่า Channel Access Token ให้ถูกต้อง
            </p>
          </div>
        </div>
      )}

      {quota && quota.ok && (
        <>
          {/* ── Progress Bar ── */}
          {!isUnlimited && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">
                  อัตราการใช้โควต้าในเดือนนี้
                </span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {percent}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full ${barColor} transition-all duration-500 rounded-full`}
                  style={{ width: `${Math.min(100, Math.max(2, percent))}%` }}
                />
              </div>
            </div>
          )}

          {/* ── Metric Cards Grid ── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {/* 1. Limit */}
            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800">
              <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                โควต้าประจำเดือน
              </span>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                {isUnlimited ? 'ไม่จำกัด' : `${quota.limit?.toLocaleString() || 0} ข้อความ`}
              </span>
            </div>

            {/* 2. Used */}
            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800">
              <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                ส่งไปแล้วเดือนนี้
              </span>
              <span className="text-sm font-bold text-blue-600 dark:text-blue-400">
                {quota.used?.toLocaleString() || 0} ข้อความ
              </span>
            </div>

            {/* 3. Remaining */}
            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800">
              <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                โควต้าคงเหลือ
              </span>
              <span className={`text-sm font-bold ${isCritical ? 'text-rose-600 dark:text-rose-400' : isWarning ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {isUnlimited ? 'ใช้งานได้เรื่อยๆ' : `${quota.remaining?.toLocaleString() || 0} ข้อความ`}
              </span>
            </div>

            {/* 4. Status Level */}
            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                  ระดับการใช้งาน
                </span>
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  {isCritical ? '🚨 วิกฤต (>95%)' : isWarning ? '⚠️ ใกล้เต็ม' : '✅ ปกติ'}
                </span>
              </div>
              {isCritical ? (
                <ShieldAlert size={18} className="text-rose-500" />
              ) : isWarning ? (
                <AlertTriangle size={18} className="text-amber-500" />
              ) : (
                <CheckCircle size={18} className="text-emerald-500" />
              )}
            </div>
          </div>

          {/* ── Quota Alert Configuration & Supervisor Test Push ── */}
          {canEdit && (
          <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800/60 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <SlidersHorizontal size={14} className="text-amber-500" />
                  <span>เกณฑ์แจ้งเตือนโควต้าเตือนล่วงหน้า</span>
                </span>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  แจ้งเตือนเมื่อโควต้าคงเหลือลดลงต่ำกว่าระดับที่กำหนด (แสดงบนแดชบอร์ด &amp; ส่งแจ้งเตือน)
                </p>
              </div>

              {/* Threshold selection pills */}
              <div className="flex items-center gap-1.5">
                {[10, 15, 20].map((th) => {
                  const currentTh = line?.quota_warning_threshold ?? quota?.warning_threshold ?? 15
                  const isSelected = currentTh === th
                  return (
                    <button
                      key={th}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => {
                        if (!canEdit) return
                        if (setLine) {
                          setLine((p) => ({ ...p, quota_warning_threshold: th }))
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                        isSelected
                          ? 'bg-amber-500 text-white shadow-sm'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {th}% {th === 15 ? '(แนะนำ)' : ''}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={line?.quota_notify_supervisor ?? true}
                  disabled={!canEdit}
                  onChange={(e) => {
                    if (!canEdit) return
                    if (setLine) {
                      setLine((p) => ({ ...p, quota_notify_supervisor: e.target.checked }))
                    }
                  }}
                  className="rounded border-slate-300 text-amber-500 focus:ring-amber-400 w-4 h-4"
                />
                <span>ส่งข้อความเตือนเข้า LINE ส่วนตัวหัวหน้าช่างอัตโนมัติเมื่อโควต้าใกล้หมด</span>
              </label>

              <button
                type="button"
                onClick={handleTestAlert}
                disabled={testLoading}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/30 transition-all disabled:opacity-50"
              >
                <Send size={13} className={testLoading ? 'animate-pulse' : ''} />
                <span>{testLoading ? 'กำลังส่งทดสอบ...' : '🧪 ส่งทดสอบแจ้งเตือนเข้า LINE หัวหน้า'}</span>
              </button>
            </div>

            {/* Test Alert Feedback Message */}
            {testFeedback && (
              <div
                className={`p-2.5 rounded-lg text-xs flex items-center justify-between gap-2 ${
                  testFeedback.ok
                    ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-500/15 border border-rose-500/30 text-rose-800 dark:text-rose-200'
                }`}
              >
                <span>{testFeedback.message}</span>
                <button
                  type="button"
                  onClick={() => setTestFeedback(null)}
                  className="text-[10px] underline opacity-80 hover:opacity-100"
                >
                  ปิด
                </button>
              </div>
            )}
          </div>
          )}

          {/* ── Bot Identity Badge ── */}
          {quota.bot_info?.display_name && (
            <div className="pt-1 flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-200/50 dark:border-slate-800/50">
              <span className="flex items-center gap-1.5">
                <Bot size={13} className="text-green-500" />
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  {quota.bot_info.display_name}
                </span>
                {quota.bot_info.basic_id && (
                  <span className="font-mono text-slate-400">({quota.bot_info.basic_id})</span>
                )}
              </span>
              <span>
                อัปเดตล่าสุด: {new Date(quota.last_updated).toLocaleTimeString()}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  )
}
