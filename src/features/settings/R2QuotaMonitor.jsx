// src/features/settings/R2QuotaMonitor.jsx
// Zero-setup Cloudflare R2 Storage Quota Monitor Widget (uses /api/r2-quota).
import { useState, useEffect } from 'react'
import { HardDrive, RefreshCw, AlertTriangle, CheckCircle, FolderOpen } from 'lucide-react'
import { getAuthToken } from '../../api/d1Client'
import { checkLoopGuard } from '../../utils/loopGuard'

function formatBytes(bytes = 0) {
  const num = Number(bytes)
  if (!Number.isFinite(num) || num <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1)
  return `${(num / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`
}

export function R2QuotaMonitor({ isEnabled = true }) {
  const [quota, setQuota] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const loadQuota = async () => {
    setLoading(true)
    setError(null)
    try {
      const guardResult = checkLoopGuard('r2:quota:list', 'read')
      if (!guardResult.allowed) {
        setError(guardResult.message)
        return
      }
      const token = getAuthToken()
      const res = await fetch('/api/r2-quota', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.ok) {
        setQuota(data)
      } else {
        setQuota(data?.not_configured ? data : null)
        setError(data?.error || 'ไม่สามารถดึงข้อมูลโควต้า R2 ได้')
      }
    } catch (err) {
      setError(err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (isEnabled) {
      loadQuota()
    }
  }, [isEnabled])

  if (!isEnabled) return null

  const percent = Number.isFinite(Number(quota?.percent)) ? Number(quota.percent) : 0
  const clampedWidth = Math.min(Math.max(percent, percent > 0 ? 1 : 0), 100)
  const isCritical = quota?.level === 'critical'
  const isWarning = quota?.level === 'warning'
  const barColor = isCritical ? 'bg-rose-500' : isWarning ? 'bg-amber-500' : 'bg-emerald-500'

  return (
    <div className="card overflow-hidden">
      <div className="card-header flex items-center justify-between">
        <div className="flex items-center gap-2">
          <HardDrive size={15} style={{ color: 'var(--text-500)' }} />
          <span className="font-semibold text-sm" style={{ color: 'var(--text-900)' }}>
            พื้นที่จัดเก็บไฟล์ Cloudflare R2 (Free Tier 10 GB)
          </span>
        </div>
        <button
          type="button"
          onClick={loadQuota}
          disabled={loading}
          aria-label="รีเฟรชโควต้า R2"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60"
          style={{
            background: 'var(--bg-page)',
            color: 'var(--text-700)',
            borderColor: 'var(--border)',
          }}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          {loading ? 'กำลังตรวจ…' : 'รีเฟรช'}
        </button>
      </div>

      <div className="card-body space-y-4">
        {error && (
          <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {quota?.ok && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}>
                <div className="text-[11px]" style={{ color: 'var(--text-500)' }}>ใช้ไปแล้ว</div>
                <div className="text-lg font-bold" style={{ color: 'var(--text-900)' }}>
                  {formatBytes(quota.totalBytes)}
                </div>
              </div>
              <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}>
                <div className="text-[11px]" style={{ color: 'var(--text-500)' }}>โควต้าฟรี</div>
                <div className="text-lg font-bold" style={{ color: 'var(--text-900)' }}>
                  {formatBytes(quota.limitBytes)} ({percent.toFixed(2)}%)
                </div>
              </div>
              <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}>
                <div className="text-[11px]" style={{ color: 'var(--text-500)' }}>จำนวนไฟล์</div>
                <div className="text-lg font-bold" style={{ color: 'var(--text-900)' }}>
                  {Number(quota.objectCount || 0).toLocaleString('th-TH')} ไฟล์
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="w-full h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--bg-thead)' }}>
                <div className={`h-full transition-all duration-300 ${barColor}`} style={{ width: `${clampedWidth}%` }} />
              </div>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-500)' }}>
                <span className="inline-flex items-center gap-1">
                  {isCritical || isWarning ? (
                    <AlertTriangle size={12} className={isCritical ? 'text-rose-500' : 'text-amber-500'} />
                  ) : (
                    <CheckCircle size={12} className="text-emerald-500" />
                  )}
                  {isCritical
                    ? 'ใกล้เต็มมาก (>= 90%)'
                    : isWarning
                      ? 'ควรเริ่มตรวจสอบพื้นที่ (>= 75%)'
                      : 'พื้นที่อยู่ในระดับปกติ'}
                </span>
                {quota.truncated && <span>*แสดงผลสูงสุด 20,000 ไฟล์แรก</span>}
              </div>
            </div>

            {Array.isArray(quota.folders) && quota.folders.length > 0 && (
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-700)' }}>
                  <FolderOpen size={13} />
                  <span>แยกตามโฟลเดอร์</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {quota.folders.map((item) => (
                    <div
                      key={item.folder}
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="font-mono truncate mr-2" style={{ color: 'var(--text-700)' }}>
                        {item.folder}
                      </span>
                      <span className="shrink-0" style={{ color: 'var(--text-500)' }}>
                        {item.count} ไฟล์ · {formatBytes(item.bytes)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
