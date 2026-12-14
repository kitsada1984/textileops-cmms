import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WorkOrdersCreateModal } from './WorkOrdersCreateModal'
import { buildKiHistoryIndex } from './kiHistoryLookup.js'

// Characterization: lock the create-work-order modal exactly as WorkOrders rendered it.
function renderModal(over = {}) {
  const handlers = {
    createModalOpen: true, setCreateModalOpen: vi.fn(), handleStartJob: vi.fn(), submittingStart: false,
    mc: 'GK1-01', setMc: vi.fn(), ki: '', setKi: vi.fn(), design: '', setDesign: vi.fn(),
    jobType: 'REPAIR', setJobType: vi.fn(), status: 'IN_PROGRESS', setStatus: vi.fn(),
    problemCause: '', setProblemCause: vi.fn(), rollNo: '', setRollNo: vi.fn(),
    comment: '', setComment: vi.fn(), selectedTechs: [], toggleTechSelection: vi.fn(),
    technicians: [], inUseMachines: [], matchedActiveMachine: null, user: { username: 'admin' },
    isWaitingTech: false, setIsWaitingTech: vi.fn(), setSelectedTechs: vi.fn(), ...over,
  }
  render(<WorkOrdersCreateModal {...handlers} />)
  return handlers
}

describe('WorkOrdersCreateModal characterization', () => {
  it('shows the reporter', () => {
    renderModal()

    expect(screen.getByText('admin')).toBeInTheDocument()
  })

  it('routes the confirm submit', () => {
    const h = renderModal()
    const btn = screen.getByText('ยืนยันเปิดใบสั่งงาน (เริ่มงาน)').closest('button')

    fireEvent.submit(btn.closest('form'))
    expect(h.handleStartJob).toHaveBeenCalled()
  })

  it('renders nothing when closed', () => {
    renderModal({ createModalOpen: false })

    expect(screen.queryByText('ยืนยันเปิดใบสั่งงาน (เริ่มงาน)')).not.toBeInTheDocument()
  })

  it('closes through the modal X button', () => {
    const h = renderModal()

    fireEvent.click(screen.getByTitle('ปิดหน้าต่าง'))
    expect(h.setCreateModalOpen).toHaveBeenCalledWith(false)
  })

  it('BUG-019: the create status select no longer offers CANCELLED', () => {
    renderModal()

    expect(screen.queryByRole('option', { name: /ยกเลิก/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /กำลังทำ/ })).toBeInTheDocument()
  })

  it('disables occupied technician for non-admin user and displays busy badge', () => {
    const techs = [{ id: 't1', Name: 'ช่างหนึ่ง', Status: 'ACTIVE' }]
    const techAvailabilityMap = {
      ช่างหนึ่ง: { isBusy: true, machineMc: 'MC-05' },
    }
    const h = renderModal({
      technicians: techs,
      techAvailabilityMap,
      user: { username: 'operator', role: 'user' },
    })

    const techBtn = screen.getByText('ช่างหนึ่ง').closest('button')
    expect(techBtn).toBeDisabled()
    expect(screen.getByText('🔴 ติดเครื่อง MC-05')).toBeInTheDocument()

    fireEvent.click(techBtn)
    expect(h.toggleTechSelection).not.toHaveBeenCalled()
  })

  it('disables occupied technician even for admin to strictly enforce 1 tech = 1 machine', () => {
    const techs = [{ id: 't1', Name: 'ช่างหนึ่ง', Status: 'ACTIVE' }]
    const techAvailabilityMap = {
      ช่างหนึ่ง: { isBusy: true, machineMc: 'MC-05' },
    }
    const h = renderModal({
      technicians: techs,
      techAvailabilityMap,
      user: { username: 'admin', role: 'admin' },
    })

    const techBtn = screen.getByText('ช่างหนึ่ง').closest('button')
    expect(techBtn).toBeDisabled()
    expect(screen.getByText('🔴 ติดเครื่อง MC-05')).toBeInTheDocument()

    fireEvent.click(techBtn)
    expect(h.toggleTechSelection).not.toHaveBeenCalled()
  })

  it('shows warning alert banner when all technicians are occupied', () => {
    const techs = [
      { id: 't1', Name: 'ช่างหนึ่ง', Status: 'ACTIVE' },
      { id: 't2', Name: 'ช่างสอง', Status: 'ACTIVE' },
    ]
    const techAvailabilityMap = {
      ช่างหนึ่ง: { isBusy: true, machineMc: 'MC-01' },
      ช่างสอง: { isBusy: true, machineMc: 'MC-02' },
    }
    renderModal({
      technicians: techs,
      techAvailabilityMap,
      user: { username: 'admin', role: 'admin' },
    })

    expect(
      screen.getByText(/ช่างทุกคนกำลังปฏิบัติงานเข้าเครื่องจักรอยู่ ไม่มีช่างว่างในขณะนี้/)
    ).toBeInTheDocument()
  })

  it('auto-fills blank M/C and Design when typing a known KI without raising an alert', () => {
    const kiHistoryIndex = buildKiHistoryIndex([
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: 'KI-1819', Design: 'JACQUARD-01', StartTimestamp: '2026-10-01T08:00:00Z' },
    ], [])

    function Wrapper() {
      const [mc, setMc] = useState('')
      const [ki, setKi] = useState('')
      const [design, setDesign] = useState('')
      return (
        <WorkOrdersCreateModal
          createModalOpen
          setCreateModalOpen={vi.fn()}
          handleStartJob={vi.fn()}
          submittingStart={false}
          mc={mc}
          setMc={setMc}
          ki={ki}
          setKi={setKi}
          design={design}
          setDesign={setDesign}
          jobType="REPAIR"
          setJobType={vi.fn()}
          status="IN_PROGRESS"
          setStatus={vi.fn()}
          problemCause=""
          setProblemCause={vi.fn()}
          rollNo=""
          setRollNo={vi.fn()}
          comment=""
          setComment={vi.fn()}
          selectedTechs={[]}
          toggleTechSelection={vi.fn()}
          technicians={[]}
          inUseMachines={[]}
          matchedActiveMachine={null}
          user={{ username: 'admin' }}
          kiHistoryIndex={kiHistoryIndex}
        />
      )
    }

    render(<Wrapper />)
    fireEvent.change(screen.getByPlaceholderText('เช่น KI-9012'), { target: { value: '1819' } })

    expect(screen.getByPlaceholderText('เช่น DA-306M หรือพิมพ์ค้นหา')).toHaveValue('DA-306M')
    expect(screen.getByPlaceholderText('ระบุแบบงาน / ลายผ้า')).toHaveValue('JACQUARD-01')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('DA-306M')
  })

  it('shows integrity alert, recovery button, and 2-step confirm guard when M/C or Design mismatches KI history', () => {
    const kiHistoryIndex = buildKiHistoryIndex([
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '1819', Design: 'JACQUARD-01', StartTimestamp: '2026-10-01T08:00:00Z' },
    ], [])
    const handleStartJob = vi.fn()

    function Wrapper() {
      const [mc, setMc] = useState('DA-999M')
      const [ki, setKi] = useState('')
      const [design, setDesign] = useState('')
      return (
        <WorkOrdersCreateModal
          createModalOpen
          setCreateModalOpen={vi.fn()}
          handleStartJob={handleStartJob}
          submittingStart={false}
          mc={mc}
          setMc={setMc}
          ki={ki}
          setKi={setKi}
          design={design}
          setDesign={setDesign}
          jobType="REPAIR"
          setJobType={vi.fn()}
          status="IN_PROGRESS"
          setStatus={vi.fn()}
          problemCause=""
          setProblemCause={vi.fn()}
          rollNo=""
          setRollNo={vi.fn()}
          comment=""
          setComment={vi.fn()}
          selectedTechs={[]}
          toggleTechSelection={vi.fn()}
          technicians={[]}
          inUseMachines={[]}
          matchedActiveMachine={null}
          user={{ username: 'admin' }}
          kiHistoryIndex={kiHistoryIndex}
        />
      )
    }

    render(<Wrapper />)
    fireEvent.change(screen.getByPlaceholderText('เช่น KI-9012'), { target: { value: '1819' } })

    // Existing manual MC stays untouched, Design is filled, Alert banner renders
    expect(screen.getByPlaceholderText('เช่น DA-306M หรือพิมพ์ค้นหา')).toHaveValue('DA-999M')
    expect(screen.getByPlaceholderText('ระบุแบบงาน / ลายผ้า')).toHaveValue('JACQUARD-01')
    expect(screen.getByRole('alert')).toHaveTextContent('รหัสเครื่อง (M/C) ไม่ตรงกับประวัติของ KI')

    // First submit triggers confirmation prompt instead of saving immediately
    const submitBtn = screen.getByText('ยืนยันเปิดใบสั่งงาน (เริ่มงาน)').closest('button')
    fireEvent.submit(submitBtn.closest('form'))
    expect(handleStartJob).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // Clicking "ใช้ค่าหลักตาม KI" resolves mismatch and closes confirm box
    fireEvent.click(screen.getByText(/ใช้ค่าหลักตาม KI/))
    expect(screen.getByPlaceholderText('เช่น DA-306M หรือพิมพ์ค้นหา')).toHaveValue('DA-306M')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    fireEvent.submit(submitBtn.closest('form'))
    expect(handleStartJob).toHaveBeenCalledTimes(1)
  })

  it('toggles waiting tech checkbox, clears techs, and updates status to WAITING_TECH', () => {
    const h = renderModal({
      selectedTechs: ['ช่างหนึ่ง'],
    })

    const checkbox = screen.getByRole('checkbox', { name: /รอช่าง/ })
    expect(checkbox).not.toBeChecked()

    fireEvent.click(checkbox)
    expect(h.setIsWaitingTech).toHaveBeenCalledWith(true)
    expect(h.setSelectedTechs).toHaveBeenCalledWith([])
    expect(h.setStatus).toHaveBeenCalledWith('WAITING_TECH')
  })

  it('unchecks waiting tech and switches status to IN_PROGRESS when picking a tech while waiting', () => {
    const techs = [{ id: 't1', Name: 'ช่างหนึ่ง', Status: 'ACTIVE' }]
    const h = renderModal({
      isWaitingTech: true,
      status: 'WAITING_TECH',
      technicians: techs,
    })

    const techBtn = screen.getByText('ช่างหนึ่ง').closest('button')
    fireEvent.click(techBtn)

    expect(h.setIsWaitingTech).toHaveBeenCalledWith(false)
    expect(h.setStatus).toHaveBeenCalledWith('IN_PROGRESS')
    expect(h.toggleTechSelection).toHaveBeenCalledWith('ช่างหนึ่ง')
  })

  it('OS-8: excludes technicians marked inactive via status: INACTIVE or Active: false', () => {
    renderModal({
      technicians: [
        { id: 't1', Name: 'ช่างปกติ', Status: 'ACTIVE' },
        { id: 't2', Name: 'ช่างปิดstatus', Status: 'ACTIVE', status: 'INACTIVE' },
        { id: 't3', Name: 'ช่างปิดactive', Status: 'ACTIVE', Active: false },
      ],
    })
    expect(screen.getByText('ช่างปกติ')).toBeInTheDocument()
    expect(screen.queryByText('ช่างปิดstatus')).not.toBeInTheDocument()
    expect(screen.queryByText('ช่างปิดactive')).not.toBeInTheDocument()
  })

  it('BUG-020: a second submit while the KI confirm box is open does not save; its confirm saves once', () => {
    const kiHistoryIndex = buildKiHistoryIndex([
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '1819', Design: 'JACQUARD-01', StartTimestamp: '2026-10-01T08:00:00Z' },
    ], [])
    const handleStartJob = vi.fn()

    function Wrapper() {
      const [mc, setMc] = useState('DA-999M')
      const [ki, setKi] = useState('')
      const [design, setDesign] = useState('')
      return (
        <WorkOrdersCreateModal
          createModalOpen
          setCreateModalOpen={vi.fn()}
          handleStartJob={handleStartJob}
          submittingStart={false}
          mc={mc}
          setMc={setMc}
          ki={ki}
          setKi={setKi}
          design={design}
          setDesign={setDesign}
          jobType="REPAIR"
          setJobType={vi.fn()}
          status="IN_PROGRESS"
          setStatus={vi.fn()}
          problemCause=""
          setProblemCause={vi.fn()}
          rollNo=""
          setRollNo={vi.fn()}
          comment=""
          setComment={vi.fn()}
          selectedTechs={[]}
          toggleTechSelection={vi.fn()}
          technicians={[]}
          inUseMachines={[]}
          matchedActiveMachine={null}
          user={{ username: 'admin' }}
          kiHistoryIndex={kiHistoryIndex}
        />
      )
    }

    render(<Wrapper />)
    fireEvent.change(screen.getByPlaceholderText('เช่น KI-9012'), { target: { value: '1819' } })

    const form = screen.getByText('ยืนยันเปิดใบสั่งงาน (เริ่มงาน)').closest('button').closest('form')
    fireEvent.submit(form)
    expect(handleStartJob).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // BUG-020: the second footer submit used to count as the confirmation.
    fireEvent.submit(form)
    expect(handleStartJob).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    fireEvent.click(screen.getByText('ยืนยันบันทึกต่อ'))
    expect(handleStartJob).toHaveBeenCalledTimes(1)
  })

  it('BUG-020: a stale confirm flag does not block submits after the KI alert clears', () => {
    // The alert comes from the live KI index, so it can disappear while the box
    // is open (realtime refresh). The flag must not block the form forever.
    const alertIndex = buildKiHistoryIndex([
      { Job_ID: 'JOB-1', MC: 'DA-306M', KI: '1819', Design: 'JACQUARD-01', StartTimestamp: '2026-10-01T08:00:00Z' },
    ], [])
    const matchedIndex = buildKiHistoryIndex([
      { Job_ID: 'JOB-1', MC: 'DA-999M', KI: '1819', Design: 'JACQUARD-01', StartTimestamp: '2026-10-01T08:00:00Z' },
    ], [])
    const handleStartJob = vi.fn()

    function Wrapper({ index }) {
      const [mc, setMc] = useState('DA-999M')
      const [ki, setKi] = useState('')
      const [design, setDesign] = useState('')
      return (
        <WorkOrdersCreateModal
          createModalOpen
          setCreateModalOpen={vi.fn()}
          handleStartJob={handleStartJob}
          submittingStart={false}
          mc={mc}
          setMc={setMc}
          ki={ki}
          setKi={setKi}
          design={design}
          setDesign={setDesign}
          jobType="REPAIR"
          setJobType={vi.fn()}
          status="IN_PROGRESS"
          setStatus={vi.fn()}
          problemCause=""
          setProblemCause={vi.fn()}
          rollNo=""
          setRollNo={vi.fn()}
          comment=""
          setComment={vi.fn()}
          selectedTechs={[]}
          toggleTechSelection={vi.fn()}
          technicians={[]}
          inUseMachines={[]}
          matchedActiveMachine={null}
          user={{ username: 'admin' }}
          kiHistoryIndex={index}
        />
      )
    }

    const { rerender } = render(<Wrapper index={alertIndex} />)
    fireEvent.change(screen.getByPlaceholderText('เช่น KI-9012'), { target: { value: '1819' } })

    fireEvent.submit(screen.getByText('ยืนยันเปิดใบสั่งงาน (เริ่มงาน)').closest('button').closest('form'))
    expect(handleStartJob).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // The live index now agrees with the typed M/C + Design: the box unmounts
    // but `pendingSubmitConfirm` is still set.
    rerender(<Wrapper index={matchedIndex} />)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    fireEvent.submit(screen.getByText('ยืนยันเปิดใบสั่งงาน (เริ่มงาน)').closest('button').closest('form'))
    expect(handleStartJob).toHaveBeenCalledTimes(1)
  })
})

describe('BUG-054: trimmed registry names in create modal', () => {
  it('renders a trimmed prefill checked and toggles it off without duplicating', () => {
    const toggleSpy = vi.fn()
    function Wrapper() {
      const [selected, setSelected] = useState(['ช.ต๋อง'])
      return (
        <WorkOrdersCreateModal
          createModalOpen
          setCreateModalOpen={vi.fn()}
          handleStartJob={vi.fn()}
          submittingStart={false}
          mc="GK1-01"
          setMc={vi.fn()}
          ki=""
          setKi={vi.fn()}
          design=""
          setDesign={vi.fn()}
          jobType="REPAIR"
          setJobType={vi.fn()}
          status="IN_PROGRESS"
          setStatus={vi.fn()}
          problemCause=""
          setProblemCause={vi.fn()}
          rollNo=""
          setRollNo={vi.fn()}
          comment=""
          setComment={vi.fn()}
          selectedTechs={selected}
          toggleTechSelection={(name) => {
            toggleSpy(name)
            setSelected((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]))
          }}
          technicians={[{ id: 't1', Name: 'ช.ต๋อง ', Status: 'ACTIVE' }]}
          inUseMachines={[]}
          matchedActiveMachine={null}
          user={{ username: 'admin', role: 'admin' }}
          isWaitingTech={false}
          setIsWaitingTech={vi.fn()}
          setSelectedTechs={setSelected}
        />
      )
    }

    render(<Wrapper />)

    const btn = screen.getByText('ช.ต๋อง').closest('button')
    expect(btn).not.toBeDisabled()
    expect(btn.className).toContain('border-blue-500')

    fireEvent.click(btn)
    expect(toggleSpy).toHaveBeenCalledWith('ช.ต๋อง')
    expect(btn.className).not.toContain('border-blue-500')
    expect(screen.getByText('เลือกแล้ว: 0 คน')).toBeInTheDocument()
  })
})


describe('BUG-083: create modal distinguishes technician load failure from all-busy', () => {
  it('shows the load-failed warning with retry instead of the all-busy warning', () => {
    const onRetryTechLoad = vi.fn()
    renderModal({
      technicians: [],
      techAvailabilityMap: {},
      techLoadError: 'โหลดรายชื่อช่างไม่สำเร็จ',
      onRetryTechLoad,
    })

    expect(screen.queryByText(/ช่างทุกคนกำลังปฏิบัติงานเข้าเครื่องจักรอยู่/)).not.toBeInTheDocument()
    expect(screen.getByText(/โหลดรายชื่อช่างไม่สำเร็จ/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /ลองโหลดใหม่/ }))
    expect(onRetryTechLoad).toHaveBeenCalledTimes(1)
  })

  it('keeps showing the all-busy warning when the technician load succeeded', () => {
    renderModal({
      technicians: [{ id: 't1', Name: 'ช่างหนึ่ง', Status: 'ACTIVE' }],
      techAvailabilityMap: { ช่างหนึ่ง: { isBusy: true, machineMc: 'MC-01' } },
      techLoadError: null,
    })

    expect(screen.getByText(/ช่างทุกคนกำลังปฏิบัติงานเข้าเครื่องจักรอยู่/)).toBeInTheDocument()
  })
})
