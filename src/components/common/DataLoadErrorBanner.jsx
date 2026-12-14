import { useSyncExternalStore } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { getDataLoadErrors, subscribeDataLoadErrors } from '../../stores/dataLoadErrors'

/**
 * Persistent banner shown while any `useEntity` list read is failing.
 * Without it a failed read renders as an empty page (and users may act on that
 * false empty state), which is exactly the bug this banner closes.
 */
export function DataLoadErrorBanner() {
  const errors = useSyncExternalStore(
    subscribeDataLoadErrors,
    getDataLoadErrors,
    getDataLoadErrors
  )

  if (!Array.isArray(errors) || errors.length === 0) return null

  return (
    <div
      role="alert"
      className="mx-3 sm:mx-4 mt-3 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-red-800 dark:text-red-300 text-xs shadow-xs"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={16} className="shrink-0 mt-0.5" />
        <div className="flex-1 space-y-1.5">
          <div className="font-bold">
            โหลดข้อมูลไม่สำเร็จ — ข้อมูลที่แสดงอาจไม่ครบหรือว่างเปล่า
          </div>
          <div className="text-[11px]">
            หลีกเลี่ยงการเพิ่ม/แก้ไขรายการจนกว่าจะโหลดข้อมูลสำเร็จ
          </div>
          <ul className="space-y-1">
            {errors.map((entry) => (
              <li key={entry.key} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px]">
                  {entry.label}: {entry.message}
                </span>
                {typeof entry.retry === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        Promise.resolve(entry.retry()).catch(() => {})
                      } catch {
                        // The banner stays until a retry actually succeeds.
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600 text-white font-bold text-[11px] hover:bg-red-700"
                  >
                    <RefreshCw size={11} />
                    ลองใหม่
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

export default DataLoadErrorBanner
