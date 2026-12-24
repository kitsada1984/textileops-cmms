import { useState, useEffect, useMemo, useRef } from 'react'
import {
  Wrench,
  Layers,
  CheckCircle2,
  Clock,
  User,
  AlertCircle,
  ChevronRight,
  Plus,
  Minus,
  CheckSquare,
  Square,
  Package,
  Send,
  Loader,
  ArrowLeft,
  Check,
  Tag,
  Calendar,
  MessageSquare,
  Cpu,
} from 'lucide-react'
import {
  SpareNeedleRequestAPI,
  TechnicianAPI,
  NeedleSetAPI,
  NeedleHistoryAPI,
  MachineAPI,
} from '../../api/entities'
import { isActiveTechnician } from '../../features/workorders/workOrderNormalize.js'
import { submitPublicAction } from '../../utils/publicActionClient'
import { buildSpareNeedleRequestNo } from '../../modules/repair/repairNumbers'
import {
  DEFAULT_TRACK_NEEDLE_RULES,
  resolveMachineSpecsForRequest,
  resolveTrackNeedleItems,
  loadTrackNeedleConfigDB,
} from '../../utils/trackNeedleConfig'
import { formatLocalDateYMD } from '../../utils/needleLedger'
import { hasPerm } from '../../contexts/AuthContext'
import TrackNeedleConfigModal from './TrackNeedleConfigModal'
import {
  notifySpareNeedleRequested,
  notifySpareNeedlePrepared,
  notifySpareNeedleReceived,
  loadTelegramSettingsDB,
} from '../../utils/telegram'
import {
  notifyLineSpareNeedleRequested,
  notifyLineSpareNeedlePrepared,
  notifyLineSpareNeedleReceived,
  loadLineSettingsDB,
} from '../../utils/line'



function Btn({ type = 'button', onClick, disabled, loading, children, variant = 'primary', style, ...props }) {
  const styles = {
    primary: {
      background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(37,99,235,0.3)',
    },
    success: {
      background: 'linear-gradient(135deg, #10b981, #059669)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(16,185,129,0.3)',
    },
    amber: {
      background: 'linear-gradient(135deg, #f59e0b, #d97706)',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 4px 14px rgba(245,158,11,0.3)',
    },
    outline: {
      background: '#ffffff',
      color: '#334155',
      border: '1.5px solid #cbd5e1',
    },
  }

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      {...props}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: '12px 20px',
        borderRadius: 14,
        fontSize: 14,
        fontWeight: 700,
        cursor: disabled || loading ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: 'all 0.15s ease',
        ...styles[variant],
        ...style,
      }}
    >
      {loading && <Loader size={16} style={{ animation: 'spin 1s linear infinite' }} />}
      {children}
    </button>
  )
}

/* ── 1. Action Choice Modal (แจ้งซ่อม vs เบิกเข็ม Spare) ───────────────────── */
export function ActionChoiceModal({ cylinder, machine, serial, onSelectAction, onCancel }) {
  const mc = cylinder?.NewMC || machine?.Mc || cylinder?.Machine || '—'
  const gauge = cylinder?.Gauge || machine?.Gauge || '—'
  const serialNo = serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || machine?.Serial_NEW || machine?.Serial_OLD || '—'

  return (
    <div style={{ padding: '24px 20px' }}>
      {/* Scanned Machine Info Header */}
      <div
        style={{
          background: 'linear-gradient(135deg, #1e293b, #0f172a)',
          borderRadius: 16,
          padding: '16px 18px',
          color: '#ffffff',
          marginBottom: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            เครื่องจักรที่สแกน
          </div>
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 6,
              background: '#2563eb',
              color: '#ffffff',
              fontSize: 11,
              fontWeight: 800,
            }}
          >
            {gauge}
          </span>
        </div>
        <div style={{ fontSize: 22, fontWeight: 900, color: '#38bdf8', letterSpacing: '-0.02em', marginBottom: 4 }}>
          {mc}
        </div>
        <div style={{ fontSize: 12, color: '#cbd5e1', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>กระบอก Serial:</span>
          <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#ffffff' }}>{serialNo}</span>
        </div>
      </div>

      <div style={{ textAlign: 'center', marginBottom: 18 }}>
        <h3 style={{ fontSize: 18, fontWeight: 800, color: '#0f172a', margin: '0 0 6px' }}>
          เลือกประเภทการทำรายการ
        </h3>
        <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
          กรุณาเลือกเมนูที่ต้องการดำเนินการสำหรับเครื่องจักรนี้
        </p>
      </div>

      {/* 2 Big Action Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Card 1: แจ้งซ่อมเครื่องจักร */}
        <button
          type="button"
          onClick={() => onSelectAction('repair')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            padding: '18px 16px',
            borderRadius: 18,
            border: '2px solid #e2e8f0',
            background: 'linear-gradient(135deg, #ffffff, #f8fafc)',
            boxShadow: '0 4px 14px rgba(0,0,0,0.04)',
            cursor: 'pointer',
            textAlign: 'left',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = '#2563eb'
            e.currentTarget.style.transform = 'translateY(-2px)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = '#e2e8f0'
            e.currentTarget.style.transform = 'translateY(0)'
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: 'linear-gradient(135deg, #eff6ff, #dbeafe)',
              color: '#2563eb',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Wrench size={28} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a', marginBottom: 2 }}>
              แจ้งซ่อมเครื่องจักร
            </div>
            <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.4 }}>
              แจ้งปัญหาเครื่องเสีย / ผ้าแตก / เข็มหัก ส่งแจ้งเตือนขออนุมัติซ่อม
            </div>
          </div>
          <ChevronRight size={20} style={{ color: '#94a3b8' }} />
        </button>

        {/* Card 2: เบิกเข็ม Spare ประจำเครื่อง */}
        <button
          type="button"
          onClick={() => onSelectAction('spare_needle')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            padding: '18px 16px',
            borderRadius: 18,
            border: '2px solid #818cf8',
            background: 'linear-gradient(135deg, #f5f3ff, #ede9fe)',
            boxShadow: '0 6px 18px rgba(99,102,241,0.15)',
            cursor: 'pointer',
            textAlign: 'left',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = '#4f46e5'
            e.currentTarget.style.transform = 'translateY(-2px)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = '#818cf8'
            e.currentTarget.style.transform = 'translateY(0)'
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 14,
              background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 4px 10px rgba(99,102,241,0.3)',
            }}
          >
            <Layers size={28} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#312e81', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>เบิกเข็ม Spare ประจำเครื่อง</span>
              <span style={{ fontSize: 10, padding: '2px 6px', background: '#6366f1', color: '#fff', borderRadius: 4 }}>
                ใหม่
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#4338ca', lineHeight: 1.4 }}>
              เช็คลิสต์เบิกเข็ม Dial (Track 1-2 / Singker) และ Cylinder (Track 1-4) ไปยังผู้จ่ายเข็ม
            </div>
          </div>
          <ChevronRight size={20} style={{ color: '#6366f1' }} />
        </button>
      </div>

      {onCancel && (
        <div style={{ marginTop: 24, textAlign: 'center' }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <ArrowLeft size={14} /> กลับหน้าหลัก
          </button>
        </div>
      )}
    </div>
  )
}

/* ── 2. Track Counter Item Component ─────────────────────────────────────── */
function TrackCounterItem({ label, checked, quantity, onToggle, onChangeQty }) {
  const PRESETS = [50, 100, 150, 200, 250, 300]

  return (
    <div
      data-testid={`track-item-${label}`}
      style={{
        gridColumn: checked ? '1 / -1' : 'auto',
        minWidth: 0,
        width: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '12px 14px',
        borderRadius: 14,
        background: checked ? '#f0fdf4' : '#f8fafc',
        border: checked ? '1.5px solid #86efac' : '1px solid #e2e8f0',
        transition: 'all 0.15s ease',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer',
        }}
        onClick={onToggle}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {checked ? (
            <CheckSquare size={20} style={{ color: '#16a34a' }} />
          ) : (
            <Square size={20} style={{ color: '#94a3b8' }} />
          )}
          <span style={{ fontSize: 14, fontWeight: 700, color: checked ? '#166534' : '#334155' }}>
            {label}
          </span>
        </div>
        {checked && (
          <span
            style={{
              fontSize: 13,
              fontWeight: 800,
              color: '#15803d',
              background: '#dcfce7',
              padding: '2px 10px',
              borderRadius: 6,
              border: '1px solid #bbf7d0',
            }}
          >
            {quantity} ตัว
          </span>
        )}
      </div>

      {checked && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            paddingTop: 8,
            borderTop: '1px dashed #bbf7d0',
          }}
        >
          {/* Preset Buttons: 50, 100, 150, 200, 250, 300 */}
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#15803d', marginBottom: 4 }}>
              เลือกจำนวน (ครั้งละ 50):
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {PRESETS.map((val) => {
                const isSelected = quantity === val
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onChangeQty(val)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 6,
                      border: isSelected ? '1px solid #16a34a' : '1px solid #cbd5e1',
                      background: isSelected ? '#16a34a' : '#ffffff',
                      color: isSelected ? '#ffffff' : '#334155',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {val}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Stepper & Custom Input: -50 / +50 / +100 and direct input */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              background: '#ffffff',
              padding: '6px 8px',
              borderRadius: 10,
              border: '1px solid #e2e8f0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                onClick={() => onChangeQty(Math.max(1, quantity - 50))}
                title="ลด 50 ตัว"
                style={{
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                -50
              </button>
              <button
                type="button"
                onClick={() => onChangeQty(quantity + 50)}
                title="เพิ่ม 50 ตัว"
                style={{
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: '1px solid #86efac',
                  background: '#f0fdf4',
                  color: '#15803d',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                +50
              </button>
              <button
                type="button"
                onClick={() => onChangeQty(quantity + 100)}
                title="เพิ่ม 100 ตัว"
                style={{
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: '1px solid #86efac',
                  background: '#f0fdf4',
                  color: '#15803d',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                +100
              </button>
            </div>

            {/* Manual input */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>กรอกเอง:</span>
              <input
                type="number"
                min="1"
                step="50"
                value={quantity}
                onChange={(e) => onChangeQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                placeholder="ระบุ"
                style={{
                  width: 58,
                  height: 30,
                  textAlign: 'center',
                  borderRadius: 6,
                  border: '1px solid #86efac',
                  fontSize: 13,
                  fontWeight: 800,
                  color: '#15803d',
                  background: '#f0fdf4',
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ── 3. StepSpareNeedleRequest (ช่างขอเบิกเข็ม Spare) ───────────────────────── */
export function StepSpareNeedleRequest({ cylinder, machine, serial, onSubmitted, onBack }) {
  const mc = cylinder?.NewMC || machine?.Mc || cylinder?.Machine || '—'
  const gauge = cylinder?.Gauge || machine?.Gauge || '—'
  const serialNo = serial || cylinder?.Serial_NOW || cylinder?.Serial_OLD || machine?.Serial_NEW || machine?.Serial_OLD || '—'

  const [techList, setTechList] = useState([])
  const [technician, setTechnician] = useState('')
  const [shift, setShift] = useState('กะเช้า')
  const [comment, setComment] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // Track selection state - defaults to 50
  const [dialTracks, setDialTracks] = useState({
    t1: { active: false, qty: 50 },
    t2: { active: false, qty: 50 },
    singker: { active: false, qty: 50 },
  })

  const [cylTracks, setCylTracks] = useState({
    t1: { active: false, qty: 50 },
    t2: { active: false, qty: 50 },
    t3: { active: false, qty: 50 },
    t4: { active: false, qty: 50 },
  })


  const [keeperSummary, setKeeperSummary] = useState('')

  useEffect(() => {
    Promise.all([
      loadTelegramSettingsDB({ throwOnCloudError: true }),
      loadLineSettingsDB({ throwOnCloudError: true }),
    ])
      .then(([tg, line]) => {
        const tgKeepers = (tg?.needle_keepers || []).map((k) => k.name).filter(Boolean)
        const lineKeepers = (line?.needle_keepers || []).map((k) => k.name).filter(Boolean)
        const names = Array.from(new Set([...tgKeepers, ...lineKeepers]))
        if (names.length > 0) {
          setKeeperSummary(names.join(', '))
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    TechnicianAPI.list()
      .then((list) => {
        const active = (list || []).filter(isActiveTechnician)
        setTechList(active)
        if (active.length > 0 && !technician) {
          setTechnician(active[0].Name || active[0].name || '')
        }
      })
      .catch(() => {})
  }, [])

  const [customTechMode, setCustomTechMode] = useState(false)
  const submitRef = useRef(false)

  const hasAnySelection =
    dialTracks.t1.active ||
    dialTracks.t2.active ||
    dialTracks.singker.active ||
    cylTracks.t1.active ||
    cylTracks.t2.active ||
    cylTracks.t3.active ||
    cylTracks.t4.active

  const handleSubmit = async (e) => {
    e?.preventDefault()
    if (submitRef.current) return
    setErrorMsg('')

    if (!technician.trim()) {
      setErrorMsg('กรุณาเลือกหรือระบุชื่อช่างผู้ขอเบิก')
      return
    }

    if (!hasAnySelection) {
      setErrorMsg('กรุณาติ๊กเลือก Track เข็มที่ต้องการเบิกอย่างน้อย 1 รายการ')
      return
    }

    submitRef.current = true
    setSubmitting(true)
    try {
      const tracksPayload = {
        dial: {
          t1: dialTracks.t1.active ? dialTracks.t1.qty : 0,
          t2: dialTracks.t2.active ? dialTracks.t2.qty : 0,
          singker: dialTracks.singker.active ? dialTracks.singker.qty : 0,
        },
        cylinder: {
          t1: cylTracks.t1.active ? cylTracks.t1.qty : 0,
          t2: cylTracks.t2.active ? cylTracks.t2.qty : 0,
          t3: cylTracks.t3.active ? cylTracks.t3.qty : 0,
          t4: cylTracks.t4.active ? cylTracks.t4.qty : 0,
        },
      }

      const reqNo = buildSpareNeedleRequestNo()

      const newRequest = await SpareNeedleRequestAPI.create({
        id: reqNo,
        request_no: reqNo,
        machine_mc: mc,
        cylinder_serial: serialNo,
        gauge,
        technician_name: technician.trim(),
        shift,
        tracks_requested: tracksPayload,
        request_comment: comment.trim(),
        status: 'PENDING',
        created_at: new Date().toISOString(),
      })

      // Send Notifications in background
      notifySpareNeedleRequested(newRequest, cylinder).catch(console.warn)
      notifyLineSpareNeedleRequested(newRequest, cylinder).catch(console.warn)

      if (onSubmitted) onSubmitted(newRequest)
    } catch (err) {
      console.error('Submit spare needle error:', err)
      const msg = 'เกิดข้อผิดพลาดในการบันทึกคำขอ: ' + (err.message || err)
      setErrorMsg(msg)
      alert(msg)
    } finally {
      submitRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div style={{ padding: '20px 18px' }}>
      {/* Header bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <button
          type="button"
          onClick={onBack}
          style={{
            background: 'none',
            border: 'none',
            color: '#64748b',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          <ArrowLeft size={16} /> กลับ
        </button>
        <span style={{ fontSize: 13, fontWeight: 800, color: '#4f46e5' }}>
          ฟอร์มขอเบิกเข็ม Spare
        </span>
      </div>

      {/* Machine summary badge */}
      <div
        style={{
          background: 'linear-gradient(135deg, #1e293b, #0f172a)',
          borderRadius: 14,
          padding: '12px 16px',
          color: '#ffffff',
          marginBottom: 16,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>เครื่องจักรประจำกระบอก</div>
          <div style={{ fontSize: 18, fontWeight: 900, color: '#38bdf8' }}>{mc}</div>
          <div style={{ fontSize: 11, color: '#cbd5e1' }}>Serial: {serialNo}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>Gauge</div>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#ffffff' }}>{gauge}</div>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        {/* Technician & Shift */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10, marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
              👷 ชื่อช่างผู้ขอเบิก *
            </label>
            <select
              value={customTechMode || techList.length === 0 ? '__custom__' : technician}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomTechMode(true)
                  setTechnician('')
                } else {
                  setCustomTechMode(false)
                  setTechnician(e.target.value)
                }
              }}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid #cbd5e1',
                fontSize: 13,
                fontWeight: 600,
                background: '#ffffff',
              }}
            >
              {techList.map((t) => {
                const name = t.Name || t.name
                return (
                  <option key={t.id || name} value={name}>
                    {name}
                  </option>
                )
              })}
              {!customTechMode && !techList.some((t) => (t.Name || t.name) === technician) && technician && (
                <option value={technician}>{technician}</option>
              )}
              <option value="__custom__">✏️ พิมพ์ชื่อช่างเอง...</option>
            </select>
            {(customTechMode || techList.length === 0) && (
              <input
                type="text"
                placeholder="พิมพ์ชื่อช่างผู้ขอเบิก..."
                value={technician}
                onChange={(e) => setTechnician(e.target.value)}
                style={{
                  width: '100%',
                  marginTop: 8,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid #cbd5e1',
                  fontSize: 13,
                  fontWeight: 600,
                  boxSizing: 'border-box',
                }}
              />
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
              ⏰ กะการทำงาน
            </label>
            <select
              value={shift}
              onChange={(e) => setShift(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid #cbd5e1',
                fontSize: 13,
                fontWeight: 600,
                background: '#ffffff',
              }}
            >
              <option value="กะเช้า">กะเช้า (08:00 - 20:00)</option>
              <option value="กะดึก">กะดึก (20:00 - 08:00)</option>
              <option value="กะบ่าย">กะบ่าย</option>
            </select>
          </div>
        </div>

        {/* Section 1: Dial Tracks */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#3b82f6' }} />
            🔘 Dial (จานบน) — เลือก Track ที่ต้องการ
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
            <TrackCounterItem
              label="Track 1"
              checked={dialTracks.t1.active}
              quantity={dialTracks.t1.qty}
              onToggle={() =>
                setDialTracks((prev) => ({
                  ...prev,
                  t1: { ...prev.t1, active: !prev.t1.active },
                }))
              }
              onChangeQty={(qty) =>
                setDialTracks((prev) => ({
                  ...prev,
                  t1: { ...prev.t1, qty },
                }))
              }
            />
            <TrackCounterItem
              label="Track 2"
              checked={dialTracks.t2.active}
              quantity={dialTracks.t2.qty}
              onToggle={() =>
                setDialTracks((prev) => ({
                  ...prev,
                  t2: { ...prev.t2, active: !prev.t2.active },
                }))
              }
              onChangeQty={(qty) =>
                setDialTracks((prev) => ({
                  ...prev,
                  t2: { ...prev.t2, qty },
                }))
              }
            />
            <TrackCounterItem
              label="Singker"
              checked={dialTracks.singker.active}
              quantity={dialTracks.singker.qty}
              onToggle={() =>
                setDialTracks((prev) => ({
                  ...prev,
                  singker: { ...prev.singker, active: !prev.singker.active },
                }))
              }
              onChangeQty={(qty) =>
                setDialTracks((prev) => ({
                  ...prev,
                  singker: { ...prev.singker, qty },
                }))
              }
            />
          </div>
        </div>

        {/* Section 2: Cylinder Tracks */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#6366f1' }} />
            ⚙️ Cylinder (กระบอกล่าง) — เลือก Track ที่ต้องการ
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
            <TrackCounterItem
              label="Track 1"
              checked={cylTracks.t1.active}
              quantity={cylTracks.t1.qty}
              onToggle={() =>
                setCylTracks((prev) => ({
                  ...prev,
                  t1: { ...prev.t1, active: !prev.t1.active },
                }))
              }
              onChangeQty={(qty) =>
                setCylTracks((prev) => ({
                  ...prev,
                  t1: { ...prev.t1, qty },
                }))
              }
            />
            <TrackCounterItem
              label="Track 2"
              checked={cylTracks.t2.active}
              quantity={cylTracks.t2.qty}
              onToggle={() =>
                setCylTracks((prev) => ({
                  ...prev,
                  t2: { ...prev.t2, active: !prev.t2.active },
                }))
              }
              onChangeQty={(qty) =>
                setCylTracks((prev) => ({
                  ...prev,
                  t2: { ...prev.t2, qty },
                }))
              }
            />
            <TrackCounterItem
              label="Track 3"
              checked={cylTracks.t3.active}
              quantity={cylTracks.t3.qty}
              onToggle={() =>
                setCylTracks((prev) => ({
                  ...prev,
                  t3: { ...prev.t3, active: !prev.t3.active },
                }))
              }
              onChangeQty={(qty) =>
                setCylTracks((prev) => ({
                  ...prev,
                  t3: { ...prev.t3, qty },
                }))
              }
            />
            <TrackCounterItem
              label="Track 4"
              checked={cylTracks.t4.active}
              quantity={cylTracks.t4.qty}
              onToggle={() =>
                setCylTracks((prev) => ({
                  ...prev,
                  t4: { ...prev.t4, active: !prev.t4.active },
                }))
              }
              onChangeQty={(qty) =>
                setCylTracks((prev) => ({
                  ...prev,
                  t4: { ...prev.t4, qty },
                }))
              }
            />
          </div>
        </div>

        {/* Comment field */}
        <div style={{ marginBottom: 18 }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
            💬 หมายเหตุ / รายละเอียดเพิ่มเติม
          </label>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="เช่น เข็มหักจากลายริ้ว, เปลี่ยนยก Track, หรือข้อความถึงสโตร์..."
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              fontSize: 13,
              boxSizing: 'border-box',
            }}
          />
        </div>

        {/* Notification Recipient Badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 14px',
            borderRadius: 10,
            background: '#f0fdf4',
            border: '1px solid #bbf7d0',
            color: '#166534',
            fontSize: 12,
            fontWeight: 600,
            marginBottom: 16,
          }}
        >
          <Send size={15} style={{ color: '#16a34a', flexShrink: 0 }} />
          <span>
            ยิงแจ้งเตือนเด้งตรงไปยัง:{' '}
            <strong style={{ color: '#15803d' }}>
              {keeperSummary ? `คนคัดเข็ม (${keeperSummary})` : 'คนคัดเข็ม / ผู้ดูแลสต็อกเข็ม'}
            </strong>{' '}
            (LINE & Telegram)
          </span>
        </div>

        {errorMsg && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#b91c1c',
              fontSize: 13,
              fontWeight: 600,
              marginBottom: 16,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <AlertCircle size={16} /> {errorMsg}
          </div>
        )}

        <Btn
          type="submit"
          onClick={handleSubmit}
          loading={submitting}
          disabled={!hasAnySelection || submitting}
          variant="primary"
          style={{ width: '100%', padding: '14px', fontSize: 15 }}
        >
          <Send size={18} /> ส่งคำขอเบิกเข็ม Spare ไปยังผู้จ่ายเข็ม
        </Btn>
      </form>
    </div>
  )
}

function formatTrackDisplayLabel(label) {
  return String(label || '').replace(/\bT([1-4])\b/g, 'Track $1')
}

/* ── 4. StepPrepareSpareNeedle (ผู้จ่ายเข็มจัดเตรียมแบบปุ่มเดียว - ดึงรหัสเข็มอัตโนมัติตาม Track) ─── */
export function StepPrepareSpareNeedle({ snr, cylinder, onPrepared, onClose, publicLinkMode = false, publicTrackNeedleConfig = null }) {
  const [machines, setMachines] = useState([])
  const [rules, setRules] = useState(DEFAULT_TRACK_NEEDLE_RULES)
  const [issuerName, setIssuerName] = useState('สโตร์เข็ม')
  const [issuerComment, setIssuerComment] = useState(snr?.issuer_comment || '')
  const [configModalOpen, setConfigModalOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const initPromiseRef = useRef(null)
  const rulesRef = useRef(rules)
  const prepareSubmitRef = useRef(false)
  const prepareVersionRef = useRef(Promise.resolve({ version: null, failed: false }))
  useEffect(() => {
    rulesRef.current = rules
  }, [rules])

  useEffect(() => {
    if (!snr?.id) {
      prepareVersionRef.current = Promise.resolve({ version: null, failed: false })
      return
    }
    let versionPromise
    if (typeof SpareNeedleRequestAPI?.getById === 'function') {
      versionPromise = Promise.resolve()
        .then(() => SpareNeedleRequestAPI.getById(snr.id, { withMeta: true }))
        .then((live) => {
          if (live && Object.prototype.hasOwnProperty.call(live, 'storedUpdatedAt')) {
            return { version: live.storedUpdatedAt ?? null, failed: false }
          }
          return { version: null, failed: true }
        })
        .catch(() => ({ version: null, failed: true }))
    } else {
      versionPromise = Promise.resolve({ version: snr?.updated_at || null, failed: false })
    }
    prepareVersionRef.current = versionPromise
  }, [snr?.id, snr?.updated_at])

  useEffect(() => {
    let mounted = true
    const initPromise = Promise.all([
      MachineAPI?.list ? MachineAPI.list().catch(() => []) : Promise.resolve([]),
      publicLinkMode
        ? Promise.resolve({
            rules: Array.isArray(publicTrackNeedleConfig?.rules)
              ? publicTrackNeedleConfig.rules
              : Array.isArray(publicTrackNeedleConfig)
                ? publicTrackNeedleConfig
                : DEFAULT_TRACK_NEEDLE_RULES,
            updatedAt: null,
            source: 'public-action',
            failed: false,
          })
        : loadTrackNeedleConfigDB({ withMeta: true }).catch(() => ({
            rules: DEFAULT_TRACK_NEEDLE_RULES,
            updatedAt: null,
            source: 'default',
            failed: true,
          })),
      loadLineSettingsDB({ throwOnCloudError: true }).catch(() => null),
    ]).then(([mcList, loadedConfig, lineCfg]) => {
      const mcs = Array.isArray(mcList) ? mcList : mcList?.data || []
      const configFailed = Boolean(loadedConfig && !Array.isArray(loadedConfig) && loadedConfig.failed)
      const nextRules = Array.isArray(loadedConfig)
        ? loadedConfig
        : Array.isArray(loadedConfig?.rules)
          ? loadedConfig.rules
          : DEFAULT_TRACK_NEEDLE_RULES
      const lockedKeeper = lineCfg?.needle_keepers?.[0]?.name
      const nextIssuer = lockedKeeper && String(lockedKeeper).trim() ? String(lockedKeeper).trim() : 'สโตร์เข็ม'
      if (mounted) {
        setMachines(mcs)
        rulesRef.current = nextRules
        setRules(nextRules)
        setIssuerName(nextIssuer)
        if (configFailed) {
          setErrorMsg('โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')
        }
      }
      return { machines: mcs, rules: nextRules, issuerName: nextIssuer, configFailed }
    })
    initPromiseRef.current = initPromise
    return () => {
      mounted = false
    }
  }, [])

  // 1) Resolve Machine Details (MC, Gauge, Type, Manufacturer, Serial)
  const machineSpecs = useMemo(
    () => resolveMachineSpecsForRequest(snr, cylinder, machines),
    [snr, cylinder, machines]
  )

  // 2) Auto-resolve Track Needle Codes by (Gauge, Type, Manufacturer)
  const autoTrackItems = useMemo(
    () =>
      resolveTrackNeedleItems({
        tracksRequested: snr?.tracks_requested,
        gauge: machineSpecs.gauge,
        type: machineSpecs.type,
        manufacturer: machineSpecs.manufacturer,
        machine: machineSpecs.machine,
        rules,
      }),
    [snr?.tracks_requested, machineSpecs, rules]
  )

  const totalNeedles = useMemo(
    () => autoTrackItems.reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 0), 0),
    [autoTrackItems]
  )

  // 3) One-Click Confirm Prepare (No manual typing, no needle_sets stock deduction)
  const handleConfirmPrepare = async () => {
    if (prepareSubmitRef.current || submitting || snr?.status === 'DELETING' || snr?.status === 'PREPARED' || snr?.status === 'COMPLETED') return
    prepareSubmitRef.current = true
    setErrorMsg('')
    setSubmitting(true)
    try {
      const resolvedInit = initPromiseRef.current ? await initPromiseRef.current.catch(() => null) : null
      if (resolvedInit?.configFailed) {
        setErrorMsg('โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')
        return
      }
      const activeSpecs = resolvedInit
        ? resolveMachineSpecsForRequest(snr, cylinder, resolvedInit.machines)
        : machineSpecs
      const activeRules = (Array.isArray(rulesRef.current) && rulesRef.current.length > 0)
        ? rulesRef.current
        : (resolvedInit ? resolvedInit.rules : rules)
      const activeIssuer = resolvedInit ? resolvedInit.issuerName : issuerName
      const activeAutoItems = resolveTrackNeedleItems({
        tracksRequested: snr?.tracks_requested,
        gauge: activeSpecs.gauge,
        type: activeSpecs.type,
        manufacturer: activeSpecs.manufacturer,
        machine: activeSpecs.machine,
        rules: activeRules,
      })

      const itemsToRecord =
        activeAutoItems.length > 0
          ? activeAutoItems
          : Array.isArray(snr.issued_items) && snr.issued_items.length > 0
            ? snr.issued_items
            : []

      // 1. Update Spare Needle Request status to PREPARED first (guarded by expectedStatus + stored version read at open)
      const cleanComment = String(issuerComment || '').trim()
      if (publicLinkMode) {
        const pubRes = await submitPublicAction({
          action: 'spare_prepare',
          id: snr.id,
          actorName: '',
          issuedItems: itemsToRecord,
          issuerComment: cleanComment,
        })
        if (!pubRes.ok) {
          throw new Error(pubRes.error || 'บันทึกจัดเตรียมเข็มไม่สำเร็จ')
        }
        if (onPrepared) onPrepared(pubRes.data)
        return
      }
      const { version: expectedVersion, failed: prepareVersionFailed } = await prepareVersionRef.current
      const updated = await SpareNeedleRequestAPI.update(snr.id, {
        status: 'PREPARED',
        expectedStatus: snr?.status || 'PENDING',
        ...(expectedVersion ? { expectedUpdatedAt: expectedVersion } : {}),
        ...(prepareVersionFailed ? { __versionReadFailed: true } : {}),
        issued_items: itemsToRecord,
        issuer_name: activeIssuer,
        issuer_comment: cleanComment,
        prepared_at: new Date().toISOString(),
      })

      // 2. Log each Track requisition to needle_history_logs with a deterministic idempotent ID per (request, track)
      const reqIdKey = snr.id || snr.request_no || 'REQ'
      const createdLogIds = []
      try {
        for (let idx = 0; idx < itemsToRecord.length; idx++) {
          const item = itemsToRecord[idx]
          const qty = parseInt(item.quantity, 10) || 0
          if (qty <= 0) continue

          const trackSlug = item.trackKey || `track_${idx}`
          const logId = `LOG-SPARE-${reqIdKey}-${trackSlug}`
          try {
            await NeedleHistoryAPI.create({
              id: logId,
              setId: item.needleCode || item.setId || 'TRACK_AUTO',
              actionType: 'ISSUE_SPARE',
              oldGrade: 'เกรด B',
              newGrade: 'เกรด B',
              conditionDetail: `${item.trackLabel || 'Spare'}${item.needleCode ? ` (${item.needleCode})` : ''}`,
              quantity: qty,
              dateAction: formatLocalDateYMD(new Date()),
              technician: snr.technician_name,
              remarks: `เบิกเข็ม Spare [${item.trackLabel || 'Track'}: ${item.needleCode || item.needleModel || '-'}] (${qty} ตัว) สำหรับ ${activeSpecs.mc} (${snr.request_no || snr.id})`,
              targetMachine: activeSpecs.mc,
              qtyChange: `-${qty}`,
              balanceAfter: 0,
              stockDetail: 'SPARE',
              requestId: snr.id,
              requestNo: snr.request_no,
              shift: snr.shift,
              issuerName: activeIssuer,
              tracksRequested: snr.tracks_requested,
            })
            createdLogIds.push(logId)
          } catch (itemErr) {
            const isItemDuplicatePk = /unique|duplicate|primary key|already exists/i.test(
              String(itemErr?.message || itemErr || '')
            )
            if (!isItemDuplicatePk) throw itemErr
            // A6: skip only this already-written deterministic track row so
            // remaining tracks still get written on retry.
            console.warn('Spare needle prepare history already exists (idempotent track retry):', logId, itemErr)
          }
        }
      } catch (logErr) {
        const isDuplicatePk = /unique|duplicate|primary key|already exists/i.test(
          String(logErr?.message || logErr || '')
        )
        if (!isDuplicatePk) {
          let rollbackFailed = false
          if (createdLogIds.length > 0 && typeof NeedleHistoryAPI.deleteManyByIds === 'function') {
            await NeedleHistoryAPI.deleteManyByIds(createdLogIds).catch(() => {
              rollbackFailed = true
            })
          }
          try {
            await SpareNeedleRequestAPI.update(snr.id, {
              status: snr.status || 'PENDING',
              expectedStatus: 'PREPARED',
              ...(updated?.updated_at ? { expectedUpdatedAt: updated.updated_at } : {}),
              issued_items: snr.issued_items || [],
              issuer_name: snr.issuer_name || '',
              issuer_comment: snr.issuer_comment || '',
              prepared_at: snr.prepared_at || null,
            })
          } catch (rollbackErr) {
            rollbackFailed = true
            console.warn('Spare needle prepare rollback failed:', rollbackErr)
          }
          if (rollbackFailed) {
            throw new Error(`${logErr?.message || logErr} — คืนสถานะใบเบิกไม่สำเร็จ กรุณาตรวจสอบ`, { cause: logErr })
          }
          throw logErr
        }
        // Deterministic LOG-SPARE-<request>-<track> already exists: this is a
        // retry of a partially-completed prepare, so the ledger row is already
        // written; keep the PREPARED status and continue as idempotent success.
        console.warn('Spare needle prepare history already exists (idempotent retry):', logErr)
      }

      // Send Telegram and LINE notifications to technician
      notifySpareNeedlePrepared(updated, cylinder).catch(console.warn)
      notifyLineSpareNeedlePrepared(updated, cylinder).catch(console.warn)

      if (onPrepared) onPrepared(updated)
    } catch (err) {
      console.error('Prepare spare needle error:', err)
      setErrorMsg('เกิดข้อผิดพลาดในการบันทึกการจัดเตรียมเข็ม: ' + (err.message || err))
    } finally {
      prepareSubmitRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div style={{ padding: '20px 18px' }}>
      {/* Top Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <ArrowLeft size={16} /> ย้อนกลับ
          </button>
        )}
        <span style={{ fontSize: 13, fontWeight: 800, color: '#f59e0b' }}>
          📦 จัดเตรียมเข็ม Spare ประจำเครื่อง
        </span>
      </div>

      {/* 1) รายละเอียดเครื่องที่สแกน */}
      <div
        data-testid="scanned-machine-details-card"
        style={{
          background: 'linear-gradient(135deg, #0f172a, #1e293b)',
          borderRadius: 16,
          padding: '16px 18px',
          color: '#ffffff',
          marginBottom: 16,
          boxShadow: '0 6px 16px rgba(15,23,42,0.15)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700 }}>
              1) รายละเอียดเครื่องที่สแกน
            </div>
            <div style={{ fontSize: 22, fontWeight: 900, color: '#38bdf8', marginTop: 2 }}>
              {machineSpecs.mc}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>เลขที่ใบเบิก</div>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#f8fafc', fontFamily: 'monospace' }}>
              {snr.request_no || snr.id}
            </div>
          </div>
        </div>

        {/* Condition Badges: เกจ | ประเภท | ผู้ผลิต */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <span
            style={{
              padding: '3px 10px',
              borderRadius: 8,
              background: '#2563eb',
              color: '#ffffff',
              fontSize: 12,
              fontWeight: 800,
            }}
          >
            เกจ: {machineSpecs.gauge}
          </span>
          <span
            style={{
              padding: '3px 10px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.12)',
              color: '#e2e8f0',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            ประเภท: {machineSpecs.type}
          </span>
          <span
            style={{
              padding: '3px 10px',
              borderRadius: 8,
              background: 'rgba(16,185,129,0.2)',
              color: '#6ee7b7',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            ผู้ผลิต: {machineSpecs.manufacturer}
          </span>
          {machineSpecs.serial && (
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.08)',
                color: '#cbd5e1',
                fontSize: 12,
                fontFamily: 'monospace',
              }}
            >
              SN: {machineSpecs.serial}
            </span>
          )}
        </div>

        <div
          style={{
            fontSize: 12,
            color: '#cbd5e1',
            borderTop: '1px solid rgba(255,255,255,0.1)',
            paddingTop: 8,
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <span>
            ช่างผู้ขอ: <b style={{ color: '#ffffff' }}>{snr.technician_name}</b> ({snr.shift || 'กะเช้า'})
          </span>
          {snr.created_at && (
            <span>
              เวลา:{' '}
              {new Date(snr.created_at).toLocaleTimeString('th-TH', {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              น.
            </span>
          )}
        </div>

        {snr.request_comment && (
          <div
            style={{
              marginTop: 8,
              fontSize: 12,
              color: '#fde68a',
              background: 'rgba(245,158,11,0.15)',
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid rgba(245,158,11,0.3)',
            }}
          >
            💬 หมายเหตุจากช่าง: {snr.request_comment}
          </div>
        )}
      </div>

      {/* 2) รายการ Track ที่เบิก + รหัสเข็มขึ้นอัตโนมัติ */}
      <div
        data-testid="auto-track-needle-section"
        style={{
          background: '#f8fafc',
          borderRadius: 16,
          padding: '16px',
          border: '1.5px solid #e2e8f0',
          marginBottom: 18,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Layers size={16} style={{ color: '#4f46e5' }} />
            <span>2) รายการ Track & รหัสเข็มอัตโนมัติ</span>
          </div>
          <button
            type="button"
            onClick={() => setConfigModalOpen(true)}
            style={{
              padding: '4px 10px',
              borderRadius: 8,
              border: '1px solid #c7d2fe',
              background: '#eef2ff',
              color: '#4338ca',
              fontSize: 11,
              fontWeight: 700,
              cursor: 'pointer',
            }}
            title="ตั้งค่ารหัสเข็มประจำ Track ตาม (เกจ / ประเภท / ผู้ผลิต)"
          >
            ⚙️ ตั้งค่ารหัสเข็ม
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {autoTrackItems.map((item) => {
            const isDial = item.group === 'dial'
            return (
              <div
                key={item.trackKey}
                data-testid={`auto-track-row-${item.trackKey}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: '#ffffff',
                  border: isDial ? '1.5px solid #bfdbfe' : '1.5px solid #ddd6fe',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        padding: '3px 9px',
                        borderRadius: 6,
                        background: isDial ? '#dbeafe' : '#ede9fe',
                        color: isDial ? '#1d4ed8' : '#6d28d9',
                        fontSize: 12,
                        fontWeight: 800,
                      }}
                    >
                      {formatTrackDisplayLabel(item.trackLabel)}
                    </span>
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: 14,
                        fontWeight: 900,
                        color: item.needleCode ? '#0f172a' : '#94a3b8',
                      }}
                    >
                      {item.needleCode || 'ยังไม่ตั้งค่ารหัสเข็ม'}
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    padding: '5px 12px',
                    borderRadius: 10,
                    background: '#dcfce7',
                    color: '#15803d',
                    border: '1px solid #bbf7d0',
                    fontSize: 14,
                    fontWeight: 900,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.quantity} ตัว
                </div>
              </div>
            )
          })}
        </div>

        <div
          style={{
            marginTop: 12,
            paddingTop: 10,
            borderTop: '1px dashed #cbd5e1',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 13,
            fontWeight: 800,
            color: '#1e293b',
          }}
        >
          <span>รวมจำนวนเข็มที่จัดเตรียมทั้งหมด</span>
          <span style={{ fontSize: 16, color: '#2563eb', fontWeight: 900 }}>
            {totalNeedles.toLocaleString()} ตัว
          </span>
        </div>
      </div>

      {errorMsg && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: 13,
            fontWeight: 600,
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <AlertCircle size={16} /> {errorMsg}
        </div>
      )}

      {/* หมายเหตุผู้จัดเตรียม (ไม่บังคับ) */}
      <div
        style={{
          background: '#f8fafc',
          borderRadius: 14,
          padding: '12px 14px',
          border: '1.5px solid #e2e8f0',
          marginBottom: 16,
        }}
      >
        <label
          htmlFor="spare-prepare-issuer-comment"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13,
            fontWeight: 800,
            color: '#0f172a',
            marginBottom: 8,
          }}
        >
          <MessageSquare size={15} style={{ color: '#2563eb' }} />
          <span>หมายเหตุจากผู้จัดเตรียม / สโตร์เข็ม (ไม่บังคับ)</span>
        </label>
        <textarea
          id="spare-prepare-issuer-comment"
          data-testid="prepare-issuer-comment-input"
          value={issuerComment}
          onChange={(e) => setIssuerComment(e.target.value)}
          placeholder="เช่น เข็มครบตามรายการ, ใช้เข็มล็อตใหม่, ส่งวางที่โต๊ะช่างแล้ว..."
          rows={2}
          style={{
            width: '100%',
            padding: '10px 12px',
            borderRadius: 10,
            border: '1.5px solid #cbd5e1',
            background: '#ffffff',
            color: '#0f172a',
            fontSize: 13,
            fontWeight: 600,
            resize: 'vertical',
            boxSizing: 'border-box',
            fontFamily: 'inherit',
          }}
        />
      </div>

      {/* 3) ปุ่มยืนยันแค่ปุ่มเดียวจบขั้นตอน */}
      <Btn
        data-testid="one-click-confirm-prepare-btn"
        onClick={handleConfirmPrepare}
        loading={submitting}
        disabled={submitting}
        variant="success"
        style={{ width: '100%', padding: '16px', fontSize: 16 }}
      >
        <CheckCircle2 size={20} /> ยืนยันจัดเตรียมเข็มสำเร็จ ({totalNeedles.toLocaleString()} ตัว)
      </Btn>

      <TrackNeedleConfigModal
        isOpen={configModalOpen}
        onClose={() => setConfigModalOpen(false)}
        onSaved={(updatedRules) => {
          rulesRef.current = updatedRules
          setRules(updatedRules)
          setErrorMsg('')
          initPromiseRef.current = Promise.resolve(initPromiseRef.current)
            .catch(() => null)
            .then((prev) => ({
              machines: prev?.machines ?? machines,
              rules: updatedRules,
              issuerName: prev?.issuerName ?? issuerName,
              configFailed: false,
            }))
        }}
      />
    </div>
  )
}

/* ── 5. StepAcknowledgeSpareNeedle (ช่างกดรับทราบ) ─────────────────────────── */
export function canEditSpareNeedleRequest(user) {
  if (!user) return false
  if (typeof hasPerm === 'function') return hasPerm(user, 'needlestock', 'edit')
  if (user.role === 'admin') return true
  let permissions = user.permissions
  if (typeof permissions === 'string') {
    try { permissions = JSON.parse(permissions) } catch { permissions = {} }
  }
  const actions = permissions && typeof permissions === 'object' ? permissions.needlestock : null
  return Array.isArray(actions) && actions.includes('edit')
}

export function StepAcknowledgeSpareNeedle({ snr, cylinder, onAcknowledged, onHome, canAcknowledge = false, publicLinkMode = false }) {
  const [submitting, setSubmitting] = useState(false)
  const ackSubmitRef = useRef(false)
  const allowAcknowledge = Boolean(canAcknowledge)
  const isCompleted = snr.status === 'COMPLETED'
  const isDeleting = snr.status === 'DELETING'

  const handleAcknowledge = async () => {
    if (!allowAcknowledge || ackSubmitRef.current || submitting || isDeleting) return
    ackSubmitRef.current = true
    setSubmitting(true)
    try {
      if (publicLinkMode) {
        const pubRes = await submitPublicAction({
          action: 'spare_ack',
          id: snr.id,
          actorName: String(snr.technician_name || '').trim() || 'ช่างรับเข็ม',
        })
        if (!pubRes.ok) {
          throw new Error(pubRes.error || 'บันทึกรับเข็มไม่สำเร็จ')
        }
        if (onAcknowledged) onAcknowledged(pubRes.data)
        return
      }
      let expectedVersion = null
      if (typeof SpareNeedleRequestAPI.getById === 'function') {
        try {
          const live = await SpareNeedleRequestAPI.getById(snr.id, { withMeta: true })
          if (live && Object.prototype.hasOwnProperty.call(live, 'storedUpdatedAt')) {
            expectedVersion = live.storedUpdatedAt ?? null
          }
        } catch {}
      } else {
        expectedVersion = snr.updated_at || null
      }
      const updated = await SpareNeedleRequestAPI.update(snr.id, {
        status: 'COMPLETED',
        expectedStatus: 'PREPARED',
        ...(expectedVersion ? { expectedUpdatedAt: expectedVersion } : {}),
        acknowledged_at: new Date().toISOString(),
      })

      // Notify completion
      notifySpareNeedleReceived(updated, cylinder).catch(console.warn)
      notifyLineSpareNeedleReceived(updated, cylinder).catch(console.warn)

      if (onAcknowledged) onAcknowledged(updated)
    } catch (err) {
      console.error('Ack error:', err)
      alert('เกิดข้อผิดพลาดในการกดรับทราบ: ' + (err.message || err))
    } finally {
      ackSubmitRef.current = false
      setSubmitting(false)
    }
  }

  const dial = snr.tracks_requested?.dial || {}
  const cyl = snr.tracks_requested?.cylinder || {}

  return (
    <div style={{ padding: '24px 20px', textAlign: 'center' }}>
      <div
        style={{
          width: 64,
          height: 64,
          borderRadius: 20,
          background: isCompleted ? '#dcfce7' : '#fef3c7',
          color: isCompleted ? '#16a34a' : '#d97706',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 16px',
        }}
      >
        {isCompleted ? <CheckCircle2 size={36} /> : <Package size={36} />}
      </div>

      <h3 style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', margin: '0 0 6px' }}>
        {isDeleting ? 'ใบเบิกกำลังถูกลบ กรุณารอสักครู่' : (isCompleted ? 'รับเข็ม Spare เรียบร้อย (ปิดงานสมบูรณ์)' : 'เข็ม Spare จัดเตรียมพร้อมรับแล้ว')}
      </h3>
      <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 20px' }}>
        เลขที่ใบเบิก: <b style={{ color: '#0f172a' }}>{snr.request_no}</b> · เครื่องจักร: <b style={{ color: '#2563eb' }}>{snr.machine_mc}</b>
      </p>

      {/* Requisition Summary Card */}
      <div
        style={{
          background: '#f8fafc',
          borderRadius: 16,
          padding: '16px',
          border: '1px solid #e2e8f0',
          textAlign: 'left',
          marginBottom: 20,
        }}
      >
        <div style={{ marginBottom: 14, padding: '10px 12px', background: '#ffffff', borderRadius: 10, border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 6 }}>
            📌 รายการ Track ที่ขอเบิก:
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {dial.single > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#dbeafe', color: '#1d4ed8', fontSize: 12, fontWeight: 700 }}>Dial Single: {dial.single} ตัว</span>}
            {dial.t1 > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#dbeafe', color: '#1d4ed8', fontSize: 12, fontWeight: 700 }}>Dial Track 1: {dial.t1} ตัว</span>}
            {dial.t2 > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#dbeafe', color: '#1d4ed8', fontSize: 12, fontWeight: 700 }}>Dial Track 2: {dial.t2} ตัว</span>}
            {(dial.singker > 0 || dial.sinker > 0) && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#dbeafe', color: '#1d4ed8', fontSize: 12, fontWeight: 700 }}>Dial Singker: {dial.singker || dial.sinker} ตัว</span>}
            {cyl.t1 > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#ede9fe', color: '#6d28d9', fontSize: 12, fontWeight: 700 }}>Cyl Track 1: {cyl.t1} ตัว</span>}
            {cyl.t2 > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#ede9fe', color: '#6d28d9', fontSize: 12, fontWeight: 700 }}>Cyl Track 2: {cyl.t2} ตัว</span>}
            {cyl.t3 > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#ede9fe', color: '#6d28d9', fontSize: 12, fontWeight: 700 }}>Cyl Track 3: {cyl.t3} ตัว</span>}
            {cyl.t4 > 0 && <span style={{ padding: '3px 8px', borderRadius: 6, background: '#ede9fe', color: '#6d28d9', fontSize: 12, fontWeight: 700 }}>Cyl Track 4: {cyl.t4} ตัว</span>}
          </div>
        </div>

        <div style={{ fontSize: 13, fontWeight: 800, color: '#334155', marginBottom: 10 }}>
          📦 รายการเข็มที่ตัดจ่ายและจัดเตรียม:
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
          {(snr.issued_items || []).map((item, idx) => (
            <div
              key={idx}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 12px',
                borderRadius: 8,
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                fontSize: 13,
              }}
            >
              <div>
                <b>{item.needleModel}</b> ({item.gauge}) · {item.grade}
                {(item.isOffSystem || item.sourceType === 'OFF_SYSTEM' || item.setId === 'OFF_SYSTEM') && (
                  <span style={{ marginLeft: 6, fontSize: 11, background: '#fef3c7', color: '#b45309', padding: '2px 6px', borderRadius: 4, fontWeight: 700, border: '1px solid #fde68a' }}>
                    เข็มนอกระบบ
                  </span>
                )}
                {item.note && (
                  <div style={{ fontSize: 11, color: '#78350f', marginTop: 2 }}>
                    💬 {item.note}
                  </div>
                )}
              </div>
              <span style={{ fontWeight: 800, color: '#16a34a' }}>{item.quantity} ตัว</span>
            </div>
          ))}
        </div>

        <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6, borderTop: '1px dashed #cbd5e1', paddingTop: 8 }}>
          <div>👨‍💼 ผู้จ่ายเข็ม: <b>{snr.issuer_name || 'สโตร์เข็ม'}</b></div>
          {snr.issuer_comment && <div>💬 ข้อความจากผู้จ่าย: <i>{snr.issuer_comment}</i></div>}
          {snr.prepared_at && (
            <div>⏰ เวลาจัดเตรียม: {new Date(snr.prepared_at).toLocaleString('th-TH')}</div>
          )}
          {snr.acknowledged_at && (
            <div style={{ color: '#16a34a', fontWeight: 700 }}>
              ✅ ช่างกดรับทราบเมื่อ: {new Date(snr.acknowledged_at).toLocaleString('th-TH')}
            </div>
          )}
        </div>
      </div>

      {!isCompleted && !isDeleting && allowAcknowledge ? (
        <Btn
          onClick={handleAcknowledge}
          loading={submitting}
          variant="success"
          style={{ width: '100%', padding: '16px', fontSize: 16 }}
        >
          <CheckCircle2 size={20} /> ✅ ได้รับเข็มเรียบร้อย (กดรับทราบ)
        </Btn>
      ) : (
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <Btn onClick={onHome} variant="primary" style={{ flex: 1 }}>
            🏠 กลับหน้าหลัก
          </Btn>
        </div>
      )}
    </div>
  )
}
