import { useState, useEffect } from 'react'
import {
  Wrench,
  Plus,
  Trash2,
  RotateCcw,
  Save,
  CheckCircle2,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { SectionCard } from './settingsComponents.jsx'
import {
  DEFAULT_REPAIR_ISSUE_OPTIONS,
  DEFAULT_EASY_ISSUES,
  DEFAULT_COMPLEX_ISSUES,
  loadRepairIssueOptions,
  saveRepairIssueOptions,
  normalizeIssueOptions,
} from '../repairflow/repairIssueOptions.js'
import { useToast } from '../../components/ui/Toast'

const QUICK_EMOJIS = [
  '🪡', '🧵', '🕳️', '✂️', '➰', '🔄', '💨', '🐛', '💧',
  '🔊', '⚙️', '🎨', '🔥', '🛠️', '⚡', '🛢️', '⏱️', '⚠️', '🔧'
]

export function RepairIssueSettings({ canEdit = true }) {
  const toast = useToast()
  const [issues, setIssues] = useState(DEFAULT_REPAIR_ISSUE_OPTIONS)
  const [activeTab, setActiveTab] = useState('easy') // 'easy' | 'complex'
  const [newLabel, setNewLabel] = useState('')
  const [newIcon, setNewIcon] = useState('🪡')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')

  useEffect(() => {
    let active = true
    loadRepairIssueOptions()
      .then((opts) => {
        if (active && opts) setIssues(opts)
      })
      .catch((err) => {
        console.warn('Failed to load repair issue options in settings:', err)
        if (active) {
          setLoadFailed(true)
          setStatusMsg('โหลดตัวเลือกอาการเสียไม่สำเร็จ: ' + (err?.message || 'โปรดลองใหม่อีกครั้ง'))
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (activeTab === 'easy') {
      setNewIcon('🪡')
    } else {
      setNewIcon('⚙️')
    }
  }, [activeTab])

  const currentList = issues[activeTab] || []

  const persistIssues = async (updatedIssues) => {
    if (loading || loadFailed || saving) return false
    const previousIssues = issues
    const normalized = normalizeIssueOptions(updatedIssues)
    setIssues(normalized)
    setSaving(true)
    setStatusMsg('')
    try {
      await saveRepairIssueOptions(normalized)
      setStatusMsg('บันทึกตัวเลือกอาการเสียเรียบร้อยแล้ว ✓')
      return true
    } catch (err) {
      console.error('Failed to save repair issue options:', err)
      setIssues(previousIssues)
      setStatusMsg('เกิดข้อผิดพลาดในการบันทึก: ' + (err.message || 'โปรดลองใหม่อีกครั้ง'))
      toast?.error?.('เกิดข้อผิดพลาดในการบันทึก')
      return false
    } finally {
      setSaving(false)
    }
  }

  const handleAddIssue = async (e) => {
    e?.preventDefault()
    if (loading || loadFailed || saving) return
    if (!newLabel.trim()) return

    const trimmedLabel = newLabel.trim()
    const duplicate = currentList.some((item) => item.label.toLowerCase() === trimmedLabel.toLowerCase())
    if (duplicate) {
      toast?.warning?.('มีตัวเลือกอาการเสียนี้อยู่ในรายการแล้ว') || alert('มีตัวเลือกอาการเสียนี้อยู่ในรายการแล้ว')
      return
    }

    const newItem = {
      id: `issue_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      label: trimmedLabel,
      icon: newIcon || '🔧',
    }

    const nextIssues = {
      ...issues,
      [activeTab]: [...currentList, newItem],
    }

    setNewLabel('')
    await persistIssues(nextIssues)
  }

  const handleDeleteIssue = async (idToDelete) => {
    const nextIssues = {
      ...issues,
      [activeTab]: currentList.filter((item) => item.id !== idToDelete),
    }
    await persistIssues(nextIssues)
  }

  const handleMoveIssue = async (index, direction) => {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= currentList.length) return

    const updated = [...currentList]
    const temp = updated[index]
    updated[index] = updated[targetIndex]
    updated[targetIndex] = temp

    const nextIssues = {
      ...issues,
      [activeTab]: updated,
    }
    await persistIssues(nextIssues)
  }

  const handleResetDefaults = async () => {
    if (!window.confirm(`ต้องการคืนค่าตัวเลือกเริ่มต้นสำหรับ ${activeTab === 'easy' ? 'งานทั่วไป' : 'งานยาก'} หรือไม่?`)) {
      return
    }

    const nextIssues = {
      ...issues,
      [activeTab]: activeTab === 'easy' ? [...DEFAULT_EASY_ISSUES] : [...DEFAULT_COMPLEX_ISSUES],
    }
    await persistIssues(nextIssues)
  }

  const handleSave = async () => {
    const ok = await persistIssues(issues)
    if (ok) {
      toast?.success?.('บันทึกตัวเลือกอาการเสียเรียบร้อยแล้ว')
    }
  }

  return (
    <SectionCard icon={Wrench} title="ตั้งค่าตัวเลือกอาการเสียแจ้งซ่อม (Repair Issue Options)">
      <div className="space-y-4">
        <p className="text-xs text-slate-500 leading-relaxed">
          กำหนดตัวเลือกอาการเสียด่วนสำหรับหน้าสแกน QR แจ้งซ่อม โดยแยกหมวดหมู่ระหว่าง
          <b> งานทั่วไป (EASY)</b> และ <b> งานยาก/งานซ่อมใหญ่ (COMPLEX)</b> เพื่อให้ช่างและผู้แจ้งทำงานได้สะดวกรวดเร็ว
        </p>

        {/* Tab switch between Easy and Complex */}
        <div className="flex border-b border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setActiveTab('easy')}
            className={`flex-1 py-2.5 text-xs font-bold transition-all border-b-2 flex items-center justify-center gap-2 ${
              activeTab === 'easy'
                ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <span>⚡ งานทั่วไป (EASY)</span>
            <span className="px-2 py-0.5 text-[10px] rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300 font-black">
              {issues.easy?.length || 0}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('complex')}
            className={`flex-1 py-2.5 text-xs font-bold transition-all border-b-2 flex items-center justify-center gap-2 ${
              activeTab === 'complex'
                ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50/40 dark:bg-blue-950/20'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <span>🛡️ งานยาก / งานซ่อมใหญ่ (COMPLEX)</span>
            <span className="px-2 py-0.5 text-[10px] rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300 font-black">
              {issues.complex?.length || 0}
            </span>
          </button>
        </div>

        {/* Add Form */}
        {canEdit && (
          <form onSubmit={handleAddIssue} className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
              ➕ เพิ่มตัวเลือกอาการเสีย ({activeTab === 'easy' ? 'งานทั่วไป' : 'งานยาก'})
            </div>
            <div className="flex flex-wrap gap-1.5 items-center pb-1">
              <span className="text-[11px] text-slate-500 font-semibold mr-1">เลือกไอคอน:</span>
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setNewIcon(emoji)}
                  className={`w-7 h-7 text-sm rounded-lg flex items-center justify-center transition-transform active:scale-90 ${
                    newIcon === emoji
                      ? 'bg-white shadow-sm ring-2 ring-primary-500 scale-110'
                      : 'hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <div className="w-10 flex-shrink-0 flex items-center justify-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg text-lg">
                {newIcon}
              </div>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="พิมพ์ชื่ออาการเสีย เช่น สายพานหย่อน, ผ้าแตก..."
                className="input flex-1 text-xs"
              />
              <button
                type="submit"
                disabled={!newLabel.trim()}
                className="btn-primary text-xs px-3 py-1.5 whitespace-nowrap flex items-center gap-1.5"
              >
                <Plus size={14} /> เพิ่มตัวเลือก
              </button>
            </div>
          </form>
        )}

        {/* Issue List */}
        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
          {currentList.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-400">
              ยังไม่มีตัวเลือกในหมวดนี้ คลิกเพิ่มด้านบน
            </div>
          ) : (
            currentList.map((item, index) => (
              <div
                key={item.id}
                className="flex items-center justify-between p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs hover:border-slate-300 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-base flex-shrink-0">{item.icon || '🔧'}</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                    {item.label}
                  </span>
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleMoveIssue(index, -1)}
                        disabled={index === 0}
                        className="p-1 text-slate-400 hover:text-slate-600 disabled:opacity-20 transition-opacity"
                        title="เลื่อนขึ้น"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveIssue(index, 1)}
                        disabled={index === currentList.length - 1}
                        className="p-1 text-slate-400 hover:text-slate-600 disabled:opacity-20 transition-opacity"
                        title="เลื่อนลง"
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteIssue(item.id)}
                        className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded transition-colors ml-1"
                        title="ลบตัวเลือกนี้"
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Actions & Feedback */}
        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-700">
          {canEdit && (
            <button
              type="button"
              onClick={handleResetDefaults}
              className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw size={13} /> คืนค่าเริ่มต้น ({activeTab === 'easy' ? 'งานทั่วไป' : 'งานยาก'})
            </button>
          )}

          <div className="flex items-center gap-3 ml-auto">
            {statusMsg && (
              <span
                className={`text-xs font-bold ${
                  statusMsg.includes('เรียบร้อย') ? 'text-emerald-600' : 'text-amber-600'
                }`}
              >
                {statusMsg}
              </span>
            )}

            {canEdit && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || loading || loadFailed}
                className="btn-primary text-xs px-4 py-2 flex items-center gap-1.5"
              >
                <Save size={14} /> {saving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่าตัวเลือก'}
              </button>
            )}
          </div>
        </div>
      </div>
    </SectionCard>
  )
}
