import { useState, useMemo } from 'react'
import { ChevronRight, Send, Check, Plus, RefreshCw } from 'lucide-react'
import { Btn } from './repairSteps.jsx'
import { toggleItemInText, isItemInText } from '../../utils/textToggle'
import {
  DEFAULT_REPAIR_ISSUE_OPTIONS,
  normalizeIssueOptions,
} from './repairIssueOptions'

/**
 * StepReportProblem: Component for choosing urgency, quick problem chips (categorized into EASY vs COMPLEX),
 * and typing detailed problem description with realtime notification preview.
 */
export function StepReportProblem({
  problem,
  setProblem,
  urgency,
  setUrgency,
  error,
  saving,
  submit,
  repairType = 'EASY',
  configuredIssues = null,
  COMMON_ISSUES = null,
  inputStyle,
  cooldown = 0,
  kiConfirmPanel = null,
}) {
  // Normalize issues from prop or defaults
  const issues = useMemo(() => {
    if (configuredIssues) {
      return normalizeIssueOptions(configuredIssues)
    }
    if (Array.isArray(COMMON_ISSUES) && COMMON_ISSUES.length > 0) {
      // Backward compatibility if only COMMON_ISSUES array passed
      return {
        easy: COMMON_ISSUES.slice(0, Math.ceil(COMMON_ISSUES.length / 2)).map((label, idx) => ({
          id: `easy_${idx}`,
          label,
          icon: '⚡',
        })),
        complex: COMMON_ISSUES.slice(Math.ceil(COMMON_ISSUES.length / 2)).map((label, idx) => ({
          id: `complex_${idx}`,
          label,
          icon: '🛡️',
        })),
      }
    }
    return DEFAULT_REPAIR_ISSUE_OPTIONS
  }, [configuredIssues, COMMON_ISSUES])

  const isComplex = repairType === 'COMPLEX'
  const currentIssues = useMemo(() => {
    return isComplex ? issues.complex : issues.easy
  }, [isComplex, issues])

  // Calculate selected counts for the active repairType
  const selectedCount = useMemo(() => {
    return currentIssues.filter((i) => isItemInText(problem, i.label)).length
  }, [currentIssues, problem])

  // Helper to clear only selected chips from problem text for this category
  const handleClearSelectedChips = () => {
    let updated = problem
    currentIssues.forEach((i) => {
      if (isItemInText(updated, i.label)) {
        updated = toggleItemInText(updated, i.label)
      }
    })
    setProblem(updated.trim())
  }

  const renderChip = (issue, category) => {
    const isSelected = isItemInText(problem, issue.label)
    const isEasy = category === 'EASY'

    const selectedBg = isEasy
      ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)'
      : 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)'
    const selectedBorder = isEasy ? '#047857' : '#1d4ed8'
    const selectedShadow = isEasy
      ? '0 3px 8px rgba(16, 185, 129, 0.35)'
      : '0 3px 8px rgba(59, 130, 246, 0.35)'

    return (
      <button
        key={issue.id || issue.label}
        type="button"
        onClick={() => setProblem((prev) => toggleItemInText(prev, issue.label))}
        style={{
          fontSize: 12,
          fontWeight: isSelected ? 800 : 600,
          padding: '6px 12px',
          borderRadius: 20,
          background: isSelected ? selectedBg : '#ffffff',
          color: isSelected ? '#ffffff' : '#334155',
          border: isSelected ? `1.5px solid ${selectedBorder}` : '1.5px solid #cbd5e1',
          boxShadow: isSelected ? selectedShadow : '0 1px 2px rgba(0,0,0,0.04)',
          cursor: 'pointer',
          transition: 'all 0.15s cubic-bezier(0.4, 0, 0.2, 1)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          userSelect: 'none',
          lineHeight: 1.2,
        }}
      >
        <span style={{ fontSize: 13 }}>{issue.icon || (isEasy ? '⚡' : '🛡️')}</span>
        <span>{issue.label}</span>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 16,
            height: 16,
            borderRadius: '50%',
            background: isSelected ? 'rgba(255,255,255,0.25)' : '#f1f5f9',
            color: isSelected ? '#ffffff' : '#64748b',
            fontSize: 10,
            fontWeight: 900,
            marginLeft: 2,
          }}
        >
          {isSelected ? '✓' : '+'}
        </span>
      </button>
    )
  }

  return (
    <>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          background: '#f8fafc',
          padding: '16px',
          borderRadius: 18,
          border: '1.5px solid #e2e8f0',
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 900, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>⚠️ รายละเอียดปัญหาและอาการเสีย</span>
        </div>

        {/* Priority Selection */}
        <div>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#1e293b', marginBottom: 6 }}>
            🚨 ระดับความเร่งด่วน (Priority)
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {[
              { key: 'ปกติ', color: '#10b981', bg: '#ecfdf5', label: '🟢 ปกติ' },
              { key: 'ด่วน', color: '#f59e0b', bg: '#fffbeb', label: '🟡 ด่วน' },
              { key: 'ด่วนที่สุด', color: '#ef4444', bg: '#fef2f2', label: '🔴 ด่วนที่สุด' },
            ].map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setUrgency(p.key)}
                style={{
                  padding: '8px 4px',
                  borderRadius: 10,
                  fontSize: 12,
                  fontWeight: 800,
                  border: urgency === p.key ? `2px solid ${p.color}` : '1px solid #cbd5e1',
                  background: urgency === p.key ? p.bg : '#ffffff',
                  color: urgency === p.key ? p.color : '#64748b',
                  cursor: 'pointer',
                  transition: 'all 120ms ease',
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Categorized Problem Chips matching chosen repairType */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 13 }}>{isComplex ? '🛡️' : '⚡'}</span>
              <label style={{ fontSize: 13, fontWeight: 800, color: isComplex ? '#1e40af' : '#065f46' }}>
                ตัวเลือกอาการเสียด่วน ({isComplex ? 'งานยาก / ซ่อมใหญ่' : 'งานทั่วไป'})
              </label>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  padding: '1.5px 7px',
                  borderRadius: 12,
                  background: isComplex ? '#dbeafe' : '#dcfce7',
                  color: isComplex ? '#1e40af' : '#065f46',
                }}
              >
                {currentIssues.length} รายการ
              </span>
            </div>
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={handleClearSelectedChips}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#64748b',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 6px',
                  borderRadius: 6,
                }}
                title="ล้างอาการเสียที่เลือกในหมวดนี้"
              >
                <RefreshCw size={11} /> ล้างที่เลือก ({selectedCount})
              </button>
            )}
          </div>

          {/* Chips Area */}
          <div
            style={{
              background: '#ffffff',
              borderRadius: 14,
              padding: '12px',
              border: isComplex ? '1.5px solid #bfdbfe' : '1.5px solid #bbf7d0',
              marginBottom: 10,
              minHeight: 52,
            }}
          >
            {currentIssues.length === 0 ? (
              <div style={{ fontSize: 12, color: '#94a3b8', textAlign: 'center', padding: '10px 0' }}>
                ยังไม่มีตัวเลือกอาการเสียที่ตั้งค่าไว้
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {currentIssues.map((issue) => renderChip(issue, isComplex ? 'COMPLEX' : 'EASY'))}
              </div>
            )}
          </div>

          {/* Problem Details Textarea */}
          <label style={{ display: 'block', fontSize: 12, fontWeight: 800, color: '#475569', marginBottom: 5 }}>
            📝 รายละเอียดเพิ่มเติม / ระบุอาการเสีย *
          </label>
          <textarea
            value={problem}
            onChange={(e) => setProblem(e.target.value)}
            rows={4}
            placeholder="อธิบายรายละเอียดอาการเสีย เช่น เข็มหัก 2 เล่ม, กระบอกหมุนติดขัด, ผ้าเป็นทาง..."
            style={{
              ...inputStyle,
              resize: 'vertical',
              minHeight: 100,
              fontSize: 14,
              lineHeight: 1.5,
            }}
          />
        </div>

        {/* Telegram & LINE indicator */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            borderRadius: 12,
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            fontSize: 11,
            color: '#64748b',
            fontWeight: 700,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <Send size={13} style={{ color: '#0ea5e9' }} /> Realtime เข้า Telegram & LINE
          </span>
          <span style={{ color: '#10b981', display: 'flex', alignItems: 'center', gap: 4 }}>
            ● พร้อมส่ง
          </span>
        </div>
      </div>

      {error && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            background: '#fef2f2',
            border: '1px solid #fee2e2',
            color: '#dc2626',
            fontSize: 13,
            fontWeight: 800,
          }}
        >
          ⚠️ {error}
        </div>
      )}

      {kiConfirmPanel}

      <Btn
        onClick={() => submit()}
        loading={saving}
        disabled={cooldown > 0}
        variant="primary"
        style={{ marginTop: 4, padding: '14px 20px', fontSize: 16 }}
      >
        {cooldown > 0 ? (
          `⏳ รออีก ${cooldown} วินาที`
        ) : (
          <>
            <ChevronRight size={18} /> ยืนยันส่งใบแจ้งซ่อม
          </>
        )}
      </Btn>
    </>
  )
}
