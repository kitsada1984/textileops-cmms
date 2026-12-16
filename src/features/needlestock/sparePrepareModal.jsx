import { createPortal } from 'react-dom'
import { StepPrepareSpareNeedle, StepAcknowledgeSpareNeedle } from '../../components/repair/SpareNeedleFlow'

export function SparePrepareModal({ prepareModalOpen, setPrepareModalOpen, selectedSpareReq, setSpareRequests, loadData, toast, canEdit = true }) {
  return (
    <>
      {prepareModalOpen && selectedSpareReq && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
          onClick={() => setPrepareModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {selectedSpareReq.status === 'PENDING' ? (
              canEdit ? (
                <StepPrepareSpareNeedle
                  snr={selectedSpareReq}
                  cylinder={{ Machine: selectedSpareReq.machine_mc, Gauge: selectedSpareReq.gauge, Serial_NOW: selectedSpareReq.cylinder_serial }}
                  onPrepared={(updated) => {
                    setSpareRequests(prev => prev.map(r => r.id === updated.id ? updated : r))
                    loadData(true)
                    setPrepareModalOpen(false)
                    toast.success('จัดเตรียมเข็มและตัดสต็อกเรียบร้อยแล้ว!')
                  }}
                  onClose={() => setPrepareModalOpen(false)}
                />
              ) : (
                <div className="p-6 text-center">
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-100">ไม่มีสิทธิ์จัดเตรียมเข็ม</div>
                  <div className="text-xs text-slate-500 mt-1">บัญชีนี้ไม่มีสิทธิ์แก้ไขสต็อกเข็ม (needlestock edit)</div>
                  <button type="button" className="btn-outline mt-4" onClick={() => setPrepareModalOpen(false)}>
                    ปิด
                  </button>
                </div>
              )
            ) : (
              <StepAcknowledgeSpareNeedle
                snr={selectedSpareReq}
                canAcknowledge={canEdit}
                cylinder={{ Machine: selectedSpareReq.machine_mc, Gauge: selectedSpareReq.gauge, Serial_NOW: selectedSpareReq.cylinder_serial }}
                onAcknowledged={(updated) => {
                  setSpareRequests(prev => prev.map(r => r.id === updated.id ? updated : r))
                  loadData(true)
                  setPrepareModalOpen(false)
                  toast.success('บันทึกการรับเข็ม Spare เรียบร้อย!')
                }}
                onHome={() => setPrepareModalOpen(false)}
              />
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
