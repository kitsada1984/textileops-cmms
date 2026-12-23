// src/features/d1test/LoopGuardStatusCard.jsx
// Status & History card for D1/R2 runaway-loop circuit breaker inside "โควต้าฟรี".
import { useState, useEffect } from 'react'
import { ShieldAlert, RotateCcw, Trash2, CheckCircle } from 'lucide-react'
import {
  getLoopGuardState,
  subscribeLoopGuard,
  resetLoopGuard,
  clearLoopGuardHistory,
} from '../../utils/loopGuard'

export function LoopGuardStatusCard() {
  const [state, setState] = useState(() => getLoopGuardState())

  useEffect(() => {
    const unsub = subscribeLoopGuard(setState)
    return unsub
  }, [])

  const { activeBreakers = [], events = [] } = state

  return (
    <div className="card overflow-hidden">
      <div className="card-header flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert size={15} style={{ color: activeBreakers.length > 0 ? '#f59e0b' : 'var(--text-500)' }} />
          <span className="font-semibold text-sm" style={{ color: 'var(--text-900)' }}>
            ตรวจจับลูปและตัดวงจรอัตโนมัติ (D1 / R2 Loop Guard)
          </span>
        </div>
        <div className="flex items-center gap-2">
          {activeBreakers.length > 0 && (
            <button
              type="button"
              onClick={() => resetLoopGuard()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600"
            >
              <RotateCcw size={12} />
              ปลดล็อกทั้งหมด ({activeBreakers.length})
            </button>
          )}
          {events.length > 0 && (
            <button
              type="button"
              onClick={() => clearLoopGuardHistory()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border"
              style={{ borderColor: 'var(--border)', color: 'var(--text-600)', background: 'var(--bg-page)' }}
            >
              <Trash2 size={12} />
              ล้างประวัติ
            </button>
          )}
        </div>
      </div>
      <div className="card-body space-y-3 text-xs">
        <div className="flex items-center justify-between flex-wrap gap-2" style={{ color: 'var(--text-500)' }}>
          <span className="inline-flex items-center gap-1.5">
            {activeBreakers.length > 0 ? (
              <>
                <ShieldAlert size={13} className="text-amber-500" />
                <strong className="text-amber-600 dark:text-amber-400">
                  กำลังตัดวงจร {activeBreakers.length} จุด
                </strong>
              </>
            ) : (
              <>
                <CheckCircle size={13} className="text-emerald-500" />
                <span>สถานะปกติ — ไม่พบการอ่าน/เขียนวนลูป</span>
              </>
            )}
          </span>
          <span>เกณฑ์: อ่าน &gt;20/10วิ · เขียน &gt;10/10วิ · อัปโหลด &gt;25/10วิ</span>
        </div>

        {events.length > 0 && (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            {events.map((ev, idx) => (
              <div
                key={`${ev.timestamp}-${idx}`}
                className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
              >
                <div className="min-w-0">
                  <div className="font-mono font-semibold truncate" style={{ color: 'var(--text-800)' }}>
                    {ev.key} ({ev.count}/{ev.limit} ใน 10 วิ)
                  </div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--text-500)' }}>
                    หน้า: {ev.path || '—'} {ev.stackHint ? `· ${ev.stackHint}` : ''}
                  </div>
                </div>
                <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--text-400)' }}>
                  {new Date(ev.timestamp).toLocaleString('th-TH')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
