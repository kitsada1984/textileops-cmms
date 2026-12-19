import { useState, useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Plus,
  Save,
  Search,
  Settings,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Layers,
} from 'lucide-react'
import {
  TRACK_FIELD_DEFINITIONS,
  DEFAULT_TRACK_NEEDLE_RULES,
  buildTrackRuleKey,
  loadTrackNeedleConfigDB,
  saveTrackNeedleConfigDB,
} from '../../utils/trackNeedleConfig'

export default function TrackNeedleConfigModal({ isOpen, onClose, onSaved }) {
  const [rules, setRules] = useState(DEFAULT_TRACK_NEEDLE_RULES)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadedVersion, setLoadedVersion] = useState(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const closeTimerRef = useRef(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [msg, setMsg] = useState({ text: '', type: '' })

  // New Rule Form State
  const [newGauge, setNewGauge] = useState('28G')
  const [newType, setNewType] = useState('S')
  const [newManufacturer, setNewManufacturer] = useState('Mayer')
  const [showAddForm, setShowAddForm] = useState(false)

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (!isOpen) return
    setLoading(true)
    setLoadFailed(false)
    setLoadedVersion(null)
    setMsg({ text: '', type: '' })
    loadTrackNeedleConfigDB({ withMeta: true })
      .then((loaded) => {
        if (Array.isArray(loaded)) {
          setRules(loaded)
        } else if (loaded && typeof loaded === 'object') {
          if (Array.isArray(loaded.rules)) setRules(loaded.rules)
          setLoadedVersion(loaded.updatedAt ?? null)
          if (loaded.failed) {
            setLoadFailed(true)
            setMsg({ text: 'โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ กรุณาปิดแล้วเปิดใหม่ก่อนบันทึก', type: 'error' })
          }
        }
      })
      .catch((err) => {
        setLoadFailed(true)
        setMsg({ text: 'โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ: ' + (err?.message || err), type: 'error' })
      })
      .finally(() => setLoading(false))
  }, [isOpen])

  const filteredRules = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return rules
    return rules.filter((r) => {
      const tracksStr = Object.values(r.tracks || {}).join(' ')
      const text = `${r.gauge} ${r.type} ${r.manufacturer} ${tracksStr}`.toLowerCase()
      return text.includes(q)
    })
  }, [rules, searchQuery])

  const handleTrackCodeChange = (ruleId, trackKey, value) => {
    setRules((prev) =>
      prev.map((r) =>
        r.id === ruleId
          ? {
              ...r,
              tracks: {
                ...(r.tracks || {}),
                [trackKey]: value,
              },
            }
          : r
      )
    )
  }

  const handleAddRule = () => {
    if (!newGauge.trim() || !newType.trim() || !newManufacturer.trim()) {
      setMsg({ text: 'กรุณาระบุ เกจ, ประเภท และผู้ผลิต ให้ครบถ้วน', type: 'error' })
      return
    }
    const candidate = {
      gauge: newGauge.trim().toUpperCase(),
      type: newType.trim(),
      manufacturer: newManufacturer.trim(),
    }
    const targetKey = buildTrackRuleKey(candidate)
    const existingRule = rules.find((r) => buildTrackRuleKey(r) === targetKey)

    if (existingRule) {
      setRules((prev) => [existingRule, ...prev.filter((r) => r.id !== existingRule.id)])
      setSearchQuery('')
      setShowAddForm(false)
      setMsg({
        text: `เงื่อนไข (${existingRule.gauge} / ${existingRule.type} / ${existingRule.manufacturer}) มีอยู่แล้ว นำขึ้นมาด้านบนสุดเพื่อให้แก้ไขรหัสเข็มและกดบันทึกได้ทันที`,
        type: 'success',
      })
      return
    }

    const newId = `rule-${Date.now()}`
    const emptyTracks = {}
    TRACK_FIELD_DEFINITIONS.forEach((f) => {
      emptyTracks[f.key] = ''
    })
    setRules((prev) => [
      {
        id: newId,
        ...candidate,
        tracks: emptyTracks,
      },
      ...prev,
    ])
    setSearchQuery('')
    setShowAddForm(false)
    setMsg({
      text: `เพิ่มเงื่อนไข (${newGauge} / ${newType} / ${newManufacturer}) แล้ว กรุณากรอกรหัสเข็มและกดบันทึก`,
      type: 'success',
    })
  }

  const handleDeleteRule = (ruleId) => {
    setRules((prev) => prev.filter((r) => r.id !== ruleId))
  }

  const handleSave = async () => {
    if (loadFailed || loading) {
      setMsg({ text: 'โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ กรุณาปิดแล้วเปิดใหม่ก่อนบันทึก', type: 'error' })
      return
    }
    if (savingRef.current || saving) return
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    savingRef.current = true
    setSaving(true)
    setMsg({ text: '', type: '' })
    try {
      const saved = await saveTrackNeedleConfigDB(rules, {
        replaceAll: true,
        expectedUpdatedAt: loadedVersion,
      })
      setRules(saved)
      setMsg({ text: 'บันทึกตารางรหัสเข็มประจำ Track เรียบร้อยแล้ว!', type: 'success' })
      if (onSaved) onSaved(saved)
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null
        onClose()
      }, 600)
    } catch (err) {
      if (String(err?.code || '').trim().toUpperCase() === 'TRACK_NEEDLE_CONFIG_CONFLICT') {
        try {
          const loaded = await loadTrackNeedleConfigDB({ withMeta: true })
          setLoadedVersion(loaded?.updatedAt ?? null)
          setMsg({ text: 'ข้อมูลถูกแก้ไขโดยผู้ใช้อื่น โหลดเวอร์ชันล่าสุดแล้ว กรุณาตรวจสอบและกดบันทึกอีกครั้ง', type: 'error' })
          return
        } catch {}
      }
      setMsg({ text: 'บันทึกไม่สำเร็จ: ' + (err?.message || err), type: 'error' })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (!isOpen) return null

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shrink-0">
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold">
                ตั้งค่ารหัสเข็มประจำ Track ตามเงื่อนไข (เกจ / ประเภท / ผู้ผลิต)
              </h3>
              <p className="text-xs text-slate-300">
                กรอกข้อมูลครั้งเดียว ระบบจะดึงรหัสเข็มไปแสดงตาม Track ที่เบิกให้อัตโนมัติทันที
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาเกจ (เช่น 28G, 44G), ประเภท (S, D), ผู้ผลิต (Mayer) หรือรหัสเข็ม..."
              className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>+ เพิ่มเงื่อนไข (เกจ / ประเภท / ผู้ผลิต)</span>
          </button>
        </div>

        {/* Add New Condition Form */}
        {showAddForm && (
          <div className="p-4 bg-indigo-50/70 border-b border-indigo-200 flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">เกจ (Gauge) *</label>
              <input
                type="text"
                value={newGauge}
                onChange={(e) => setNewGauge(e.target.value)}
                placeholder="เช่น 28G, 32G, 44G"
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-bold w-28"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">ประเภท (Type) *</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value)}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-bold w-36"
              >
                <option value="S">Single (S)</option>
                <option value="D">Double (D)</option>
                <option value="S.Jac.">Single Jacquard (S.Jac.)</option>
                <option value="D.Jac.">Double Jacquard (D.Jac.)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">ผู้ผลิต (Manufacturer) *</label>
              <input
                type="text"
                value={newManufacturer}
                onChange={(e) => setNewManufacturer(e.target.value)}
                placeholder="เช่น Mayer, Pailung, Wellknit"
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-bold w-44"
              />
            </div>
            <button
              type="button"
              onClick={handleAddRule}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
            >
              เพิ่มลงตาราง
            </button>
          </div>
        )}

        {msg.text && (
          <div
            className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
              msg.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {msg.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{msg.text}</span>
          </div>
        )}

        {/* Body List */}
        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {loading ? (
            <div className="py-12 text-center text-slate-500 text-xs">กำลังโหลดตารางรหัสเข็ม...</div>
          ) : filteredRules.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              <Layers className="w-8 h-8 mx-auto mb-2 opacity-50" />
              ไม่พบเงื่อนไขที่ค้นหา
            </div>
          ) : (
            filteredRules.map((rule) => (
              <div
                key={rule.id}
                className="p-3.5 rounded-2xl border border-slate-200 bg-white shadow-2xs space-y-2.5"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-lg bg-blue-600 text-white text-xs font-extrabold">
                      เกจ: {rule.gauge}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-indigo-100 text-indigo-800 text-xs font-bold">
                      ประเภท: {rule.type}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold">
                      ผู้ผลิต: {rule.manufacturer}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteRule(rule.id)}
                    className="p-1 text-slate-400 hover:text-rose-600 transition cursor-pointer"
                    title="ลบเงื่อนไขนี้"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {TRACK_FIELD_DEFINITIONS.map((tf) => (
                    <div key={tf.key}>
                      <label className="block text-[11px] font-bold text-slate-500 mb-0.5">
                        {tf.label}
                      </label>
                      <input
                        type="text"
                        value={rule.tracks?.[tf.key] || ''}
                        onChange={(e) => handleTrackCodeChange(rule.id, tf.key, e.target.value)}
                        placeholder="ระบุรหัสเข็ม..."
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <span className="text-xs text-slate-500">
            ทั้งหมด <strong>{rules.length}</strong> กลุ่มเงื่อนไข (เกจ / ประเภท / ผู้ผลิต)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading || loadFailed}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่ารหัสเข็ม'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
