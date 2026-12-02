import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react'

// Status gates moved verbatim from StepComplete (returns JSX or null).
export function getStepCompleteGate(request, onApprove = null, approving = false, canApprove = false, approveError = '') {
  if (request.status === 'PENDING') {
    return (
      <div style={{ padding: '36px 20px', textAlign: 'center' }}>
        <AlertTriangle size={52} style={{ color: '#f59e0b', margin: '0 auto 12px' }} />
        <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>ไม่สามารถปิดงานได้</div>
        <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>งานซ่อมนี้ยังไม่ได้รับการอนุมัติจากหัวหน้า กรุณารอการอนุมัติก่อน</div>
        {approveError && (
          <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#dc2626', fontSize: 12, fontWeight: 700, display: 'inline-block' }}>
            {approveError}
          </div>
        )}
        {canApprove && typeof onApprove === 'function' && (
          <div style={{ marginTop: 20 }}>
            <button
              type="button"
              onClick={onApprove}
              disabled={approving}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '12px 24px',
                borderRadius: 12,
                background: '#2563eb',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: 14,
                border: 'none',
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
              }}
            >
              <span>{approving ? 'กำลังอนุมัติ...' : '⚡ อนุมัติและบันทึกผลซ่อมทันที'}</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  if (request.status === 'REJECTED' || request.status === 'CANCELLED') {
    const isRejected = request.status === 'REJECTED'
    return (
      <div style={{ padding: '36px 20px', textAlign: 'center' }}>
        <XCircle size={52} style={{ color: '#ef4444', margin: '0 auto 12px' }} />
        <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>
          {isRejected ? 'งานถูกปฏิเสธแล้ว' : 'งานถูกยกเลิกแล้ว'}
        </div>
        <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
          {isRejected ? 'ไม่สามารถบันทึกผลซ่อมสำหรับงานที่ไม่อนุมัติได้' : 'ไม่สามารถบันทึกผลซ่อมสำหรับงานที่ยกเลิกแล้วได้'}
        </div>
      </div>
    )
  }

  if (request.status === 'COMPLETED') {
    return (
      <div style={{ padding: '36px 20px', textAlign: 'center' }}>
        <CheckCircle size={52} style={{ color: '#10b981', margin: '0 auto 12px' }} />
        <div style={{ fontSize: 18, fontWeight: 900, color: '#0f172a' }}>ปิดงานซ่อมเสร็จสมบูรณ์</div>
        <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>บันทึกผลการซ่อมเข้าสู่ระบบเรียบร้อยแล้ว</div>
      </div>
    )
  }
  return null
}
