import { useState } from 'react'
import { ArrowRight, Clock, FilePlus } from 'lucide-react'
import { createClientEntryId } from '../../modules/repair/statusHistory.js'

const CREATE_JOB_TYPE_OPTIONS = [
  { value: 'REPAIR', label: '🛠️ แจ้งซ่อม' },
  { value: 'DESIGN', label: '🎨 ปรับแบบ' },
  { value: 'PM', label: '🧹 PM' },
  { value: 'SETUP', label: '⚙️ เตรียมเครื่อง' },
]

export function InterruptionCreateNewCard({
  interruptionJob,
  selectedTechs = [],
  noTechRemaining = false,
  onOpenCreateWorkOrder,
  onStartImmediate,
}) {
  const [targetMc, setTargetMc] = useState('')
  const [taskDetail, setTaskDetail] = useState('')
  const [targetJobType, setTargetJobType] = useState('REPAIR')
  const [starting, setStarting] = useState(false)

  const handleCreateAndStart = async () => {
    if (starting) return
    const techSnippet = selectedTechs.length > 0 ? ` [ช่าง: ${selectedTechs.join(', ')}]` : ''
    const taskName = targetMc.trim()
      ? `[งานแทรกเปิดใบงานใหม่] เครื่อง ${targetMc.trim()}${taskDetail.trim() ? `: ${taskDetail.trim()}` : ''}${techSnippet}`
      : `[งานแทรก] เปิดใบสั่งงานใหม่ด่วน${techSnippet}`
    const interruptionLogId = createClientEntryId('INT')

    // Trigger interruption transfer on current job and wait if async before opening Create modal
    if (onStartImmediate) {
      setStarting(true)
      try {
        const result = onStartImmediate(taskName, { selectedTechs, noTechRemaining, targetJobType, targetTask: null, interruptionLogId })
        if (result && typeof result.then === 'function') {
          const startedId = await result
          if (!startedId) return
        }
      } finally {
        setStarting(false)
      }
    }

    // Open create work order modal with initial prefill
    if (onOpenCreateWorkOrder) {
      onOpenCreateWorkOrder({
        mc: targetMc.trim(),
        comment: `งานแทรกระหว่างทำใบงาน ${interruptionJob?.Job_ID || ''}${taskDetail.trim() ? ` - ${taskDetail.trim()}` : ''}`,
        selectedTechs,
        jobType: targetJobType,
        pulledFromJobId: interruptionJob?.id || interruptionJob?.Job_ID || interruptionJob?.['Job ID'] || null,
        interruptionLogId,
      })
    }
  }

  const handleOpenModalOnly = () => {
    if (onOpenCreateWorkOrder) {
      onOpenCreateWorkOrder({
        mc: targetMc.trim(),
        comment: `งานแทรกระหว่างทำใบงาน ${interruptionJob?.Job_ID || ''}`,
        selectedTechs,
        jobType: targetJobType,
      })
    }
  }

  return (
    <div className="p-4 rounded-2xl bg-gradient-to-br from-blue-50/80 via-indigo-50/50 to-slate-50 dark:from-blue-950/30 dark:via-indigo-950/20 dark:to-slate-900 border-2 border-blue-200 dark:border-blue-900/60 space-y-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-blue-500/30">
            <FilePlus size={18} />
          </div>
          <div>
            <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <span>เปิดใบสั่งงานใหม่สำหรับงานแทรกนี้</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                New WO
              </span>
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              สร้างใบสั่งงานใหม่ในระบบทันที พร้อมหยุดเวลาใบงานปัจจุบันชั่วคราว
            </p>
          </div>
        </div>
      </div>

      {/* Job Type Selector */}
      <div>
        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1.5">
          ประเภทงานแทรก (กำหนดปลายทางเมื่อช่างกดรับงาน)
        </label>
        <div className="flex flex-wrap gap-1.5">
          {CREATE_JOB_TYPE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTargetJobType(opt.value)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all border ${
                targetJobType === opt.value
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Pre-fill Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
        <div>
          <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
            รหัสเครื่องจักรเป้าหมาย (ถ้าทราบ)
          </label>
          <input
            type="text"
            placeholder="เช่น DP-341M, SC-365W..."
            value={targetMc}
            onChange={(e) => setTargetMc(e.target.value)}
            className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/30"
          />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
            ระบุอาการเสีย / งานแทรกคร่าวๆ
          </label>
          <input
            type="text"
            placeholder="เช่น เส้นด้ายติดขัด, เปลี่ยนเข็ม..."
            value={taskDetail}
            onChange={(e) => setTaskDetail(e.target.value)}
            className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row gap-2 pt-1">
        <button
          type="button"
          onClick={handleCreateAndStart}
          disabled={starting}
          className="flex-1 py-2.5 px-4 rounded-xl font-bold text-xs text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 active:scale-95 transition-all shadow-md shadow-blue-500/20 flex items-center justify-center gap-1.5"
        >
          <Clock size={14} />
          <span>เริ่มจับเวลางานแทรก & เปิดใบงานใหม่</span>
          <ArrowRight size={14} />
        </button>

        <button
          type="button"
          onClick={handleOpenModalOnly}
          className="py-2.5 px-3 rounded-xl font-semibold text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 transition-all text-center"
        >
          เปิดฟอร์มสร้างใบงานโดยไม่จับเวลา
        </button>
      </div>
    </div>
  )
}
