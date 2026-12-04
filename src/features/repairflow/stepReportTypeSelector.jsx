import { UserCheck } from 'lucide-react'

export function StepReportTypeSelector({
  repairType,
  setRepairType,
  techList = [],
  assignedTech,
  setAssignedTech,
  inputStyle,
  machineMc = '',
}) {
  return (
    <div
      style={{
        background: repairType === 'EASY' ? '#f0fdf4' : '#eff6ff',
        border: repairType === 'EASY' ? '2px solid #10b981' : '2px solid #3b82f6',
        borderRadius: 18,
        padding: '16px',
        boxShadow: repairType === 'EASY' ? '0 4px 16px rgba(16,185,129,0.12)' : '0 4px 16px rgba(59,130,246,0.12)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        transition: 'all 200ms ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 900, color: repairType === 'EASY' ? '#065f46' : '#1e40af', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>⚙️ ขั้นตอนการแจ้งซ่อม (Repair Workflow) *</span>
        </span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            padding: '3px 10px',
            borderRadius: 20,
            background: repairType === 'EASY' ? '#dcfce7' : '#dbeafe',
            color: repairType === 'EASY' ? '#15803d' : '#1d4ed8',
          }}
        >
          {repairType === 'EASY' ? '⚡ ไม่ต้องรออนุมัติ (Auto-Approve)' : '🛡️ ต้องรอหัวหน้าอนุมัติ'}
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 10 }}>
        {/* Option 1: งานทั่วไป / งานง่าย */}
        <div
          onClick={() => setRepairType('EASY')}
          style={{
            cursor: 'pointer',
            padding: '14px 16px',
            borderRadius: 14,
            border: repairType === 'EASY' ? '2px solid #10b981' : '1.5px solid #cbd5e1',
            background: '#ffffff',
            boxShadow: repairType === 'EASY' ? '0 4px 12px rgba(16,185,129,0.15)' : 'none',
            transition: 'all 150ms ease',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 14, fontWeight: 900, color: repairType === 'EASY' ? '#065f46' : '#1e293b', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>⚡ งานทั่วไป / งานง่าย (เลือกช่างตรง)</span>
            </span>
            <div
              style={{
                width: 18,
                height: 18,
                borderRadius: '50%',
                border: repairType === 'EASY' ? '6px solid #10b981' : '2px solid #94a3b8',
                background: '#ffffff',
                boxSizing: 'border-box',
                flexShrink: 0,
              }}
            />
          </div>
          <div style={{ fontSize: 12, color: repairType === 'EASY' ? '#047857' : '#64748b', lineHeight: 1.4, fontWeight: 600 }}>
            ผู้แจ้งระบุช่างได้ทันที ระบบอนุมัติอัตโนมัติ (สามารถเลือกช่างได้ทุกคนไม่ว่าจะว่างหรือไม่ว่าง)
          </div>
        </div>

        {/* Option 2: งานยาก / ซ่อมใหญ่ */}
        <div
          onClick={() => setRepairType('COMPLEX')}
          style={{
            cursor: 'pointer',
            padding: '14px 16px',
            borderRadius: 14,
            border: repairType === 'COMPLEX' ? '2px solid #3b82f6' : '1.5px solid #cbd5e1',
            background: '#ffffff',
            boxShadow: repairType === 'COMPLEX' ? '0 4px 12px rgba(59,130,246,0.15)' : 'none',
            transition: 'all 150ms ease',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 14, fontWeight: 900, color: repairType === 'COMPLEX' ? '#1e40af' : '#1e293b', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>🛡️ งานยาก / งานซ่อมใหญ่ (ส่งต่อหัวหน้าช่าง)</span>
            </span>
            <div
              style={{
                width: 18,
                height: 18,
                borderRadius: '50%',
                border: repairType === 'COMPLEX' ? '6px solid #3b82f6' : '2px solid #94a3b8',
                background: '#ffffff',
                boxSizing: 'border-box',
                flexShrink: 0,
              }}
            />
          </div>
          <div style={{ fontSize: 12, color: repairType === 'COMPLEX' ? '#1d4ed8' : '#64748b', lineHeight: 1.4, fontWeight: 600 }}>
            พนักงานไม่มีสิทธิ์เลือกช่าง ระบบจะยิงงานตรงไปให้หัวหน้าช่างเพื่อพิจารณาอนุมัติและมอบหมายช่าง
          </div>
        </div>
      </div>

      {/* ── Technician selector for EASY (งานทั่วไป: เลือกได้ทุกคนไม่ว่าว่างหรือไม่ว่าง) ── */}
      {repairType === 'EASY' && (
        <div
          style={{
            background: '#ffffff',
            border: '1.5px solid #86efac',
            borderRadius: 14,
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            marginTop: 2,
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, fontWeight: 800, color: '#065f46' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <UserCheck size={16} style={{ color: '#059669' }} /> 👨‍🔧 เลือกช่างผู้รับผิดชอบงานนี้ (งานทั่วไป: เลือกได้ทุกคน) *
            </span>
            <span style={{ fontSize: 10, fontWeight: 800, background: '#bbf7d0', color: '#14532d', padding: '2px 8px', borderRadius: 20 }}>
              จำเป็น
            </span>
          </label>
          <select
            value={techList.some((t) => t.name === assignedTech) ? assignedTech : assignedTech ? '__custom__' : ''}
            onChange={(e) => setAssignedTech(e.target.value === '__custom__' ? '__custom__' : e.target.value)}
            style={{ ...inputStyle, border: '1.5px solid #10b981', background: '#f8fafc', fontWeight: 700 }}
          >
            <option value="">- กรุณาเลือกช่างผู้รับผิดชอบ -</option>
            {techList.map((t, i) => {
              const isBusy = Boolean(t.isBusy)
              const statusSuffix = isBusy ? ` (ติดเครื่อง ${t.machineMc || 'อื่น'})` : t.isBusy === false ? ' (ว่าง)' : ''
              return (
                <option key={i} value={t.name}>
                  {t.name}{statusSuffix}
                </option>
              )
            })}
            <option value="__custom__">➕ พิมพ์ระบุชื่อเอง</option>
          </select>
          {(techList.length === 0 || assignedTech === '__custom__' || (Boolean(assignedTech) && !techList.some((t) => t.name === assignedTech))) && (
            <input
              value={assignedTech === '__custom__' ? '' : assignedTech}
              onChange={(e) => setAssignedTech(e.target.value || '__custom__')}
              placeholder="พิมพ์ชื่อช่างผู้รับผิดชอบ..."
              style={{ ...inputStyle, marginTop: 4, border: '1.5px solid #10b981' }}
            />
          )}
          {techList.some((t) => t.name === assignedTech && t.isBusy) && (
            <div style={{ fontSize: 11, color: '#b45309', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, background: '#fffbeb', padding: '6px 10px', borderRadius: 8, border: '1px solid #fef3c7' }}>
              <span>ℹ️ ช่างท่านนี้กำลังเข้าเครื่องอื่นอยู่ (สามารถแจ้งต่อคิวงานทั่วไปได้ ระบบจะส่งแจ้งเตือนทันที)</span>
            </div>
          )}
          <div style={{ fontSize: 11, color: '#047857', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
            <span>💡 ระบบจะยิงแจ้งเตือนใบสั่งงานเข้า Telegram & LINE ของช่างท่านนี้ทันที</span>
          </div>
        </div>
      )}

      {/* ── Notice for COMPLEX (งานยาก: พนักงานไม่มีสิทธิ์เลือกช่าง ต้องยิงงานไปที่หัวหน้า) ── */}
      {repairType === 'COMPLEX' && (
        <div
          style={{
            background: '#ffffff',
            border: '1.5px solid #93c5fd',
            borderRadius: 14,
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            marginTop: 2,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: '#1e40af', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>🛡️ การมอบหมายช่างสำหรับงานยาก (ส่งต่อหัวหน้าช่าง)</span>
            </span>
            <span style={{ fontSize: 10, fontWeight: 800, background: '#dbeafe', color: '#1e40af', padding: '2px 8px', borderRadius: 20 }}>
              หัวหน้าเป็นผู้มอบหมาย
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#1e40af', lineHeight: 1.5, fontWeight: 600 }}>
            พนักงานผู้แจ้งไม่มีสิทธิ์เลือกช่างในขั้นตอนนี้ เมื่อกดส่งแจ้งซ่อม ระบบจะยิงแจ้งเตือนตรงไปยังหัวหน้าช่างทันที เพื่อพิจารณาวางแผน สั่งการ และมอบหมายช่างผู้รับผิดชอบ
          </div>
          <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
            <span>💡 หัวหน้าช่างจะเลือกเฉพาะช่างที่มีสถานะว่าง หรือใช้ปุ่มแทรกงานเพื่อดึงช่างในขั้นตอนการอนุมัติ (Step 2)</span>
          </div>
        </div>
      )}
    </div>
  )
}
