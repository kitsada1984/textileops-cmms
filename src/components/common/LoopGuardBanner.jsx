// src/components/common/LoopGuardBanner.jsx
// Shows a non-intrusive warning banner when a D1/R2 runaway-loop circuit breaker is active.
import { useState, useEffect } from 'react'
import { AlertTriangle, RotateCcw, X } from 'lucide-react'
import { getLoopGuardState, subscribeLoopGuard, resetLoopGuard } from '../../utils/loopGuard'

export default function LoopGuardBanner() {
  const [breakers, setBreakers] = useState(() => getLoopGuardState().activeBreakers)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    const unsub = subscribeLoopGuard((state) => {
      setBreakers(state.activeBreakers || [])
      if ((state.activeBreakers || []).length > 0) {
        setDismissed(false)
      }
    })
    const timer = setInterval(() => {
      setBreakers(getLoopGuardState().activeBreakers)
    }, 5000)
    return () => {
      unsub()
      clearInterval(timer)
    }
  }, [])

  if (!breakers.length || dismissed) return null

  const first = breakers[0]
  return (
    <div
      role="alert"
      className="fixed bottom-16 sm:bottom-4 left-4 right-4 sm:left-auto sm:max-w-md z-50 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/90 dark:border-amber-700 shadow-lg p-3.5 text-xs text-amber-900 dark:text-amber-100"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0 space-y-1">
          <div className="font-bold">ตรวจพบการอ่าน/เขียนข้อมูลซ้ำผิดปกติ</div>
          <div className="text-[11px] opacity-90 break-all">
            หยุดชั่วคราวที่ <span className="font-mono font-semibold">{first.key}</span> ({first.count}/{first.limit} ครั้ง/10 วิ)
            {breakers.length > 1 ? ` และอีก ${breakers.length - 1} จุด` : ''}
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => resetLoopGuard()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px]"
            >
              <RotateCcw size={11} />
              ปลดล็อก
            </button>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="px-2 py-1 rounded-lg hover:bg-amber-200/60 dark:hover:bg-amber-800/60 text-[11px]"
            >
              ซ่อน
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="ปิดการแจ้งเตือน"
          className="opacity-70 hover:opacity-100"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  )
}
