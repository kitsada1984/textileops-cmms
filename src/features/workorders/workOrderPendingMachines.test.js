import { describe, it, expect } from 'vitest'
import {
  extractPendingTasks,
  filterPendingTasks,
  buildInterruptionTaskNameFromPending,
  parseInterruptionTargetFromTitle,
  parseJobTechnicians,
  evaluateNoTechRemaining,
} from './workOrderPendingMachines'

describe('workOrderPendingMachines', () => {
  const mockWorkOrders = [
    { Job_ID: 'WO-001', MC: 'DP-341M', Status: 'IN_PROGRESS', Problem: 'สายพานขาด', JobType: 'REPAIR', Technicians: 'ช่างหนึ่ง, ช่างสอง' },
    { Job_ID: 'WO-002', MC: 'DP-343M', Status: 'COMPLETED', Problem: 'เสร็จแล้ว', JobType: 'PM' },
    { Job_ID: 'WO-003', MC: 'DB-3411T', Status: 'WAITING_PARTS', Problem: 'รอลูกปืน', JobType: 'REPAIR' },
    { Job_ID: 'WO-004', MC: 'SC-365W', Status: 'CANCELLED', Problem: 'ยกเลิก', JobType: 'DESIGN' },
    { Job_ID: 'WO-005', MC: 'SB-367P', Status: 'OPEN', Problem: 'ตั้งศูนย์', JobType: 'PM' },
  ]

  const mockRepairRequests = [
    { request_no: 'REQ-001', machine_mc: 'DB-302M', status: 'PENDING', problem_description: 'น้ำมันหยด' },
    { request_no: 'REQ-002', machine_mc: 'DB-308T', status: 'COMPLETED', problem_description: 'ซ่อมเสร็จแล้ว' },
    { request_no: 'REQ-003', machine_mc: 'DB-3013M', status: 'WAIT_PARTS', problem_description: 'รอเข็ม' },
  ]

  it('extracts only pending work orders and repair requests, excluding completed/cancelled', () => {
    const pending = extractPendingTasks({
      workOrders: mockWorkOrders,
      repairRequests: mockRepairRequests,
    })

    const refIds = pending.map((p) => p.refId)
    expect(refIds).toContain('WO-001')
    expect(refIds).toContain('WO-003')
    expect(refIds).toContain('WO-005')
    expect(refIds).toContain('REQ-001')
    expect(refIds).toContain('REQ-003')

    // Excluded
    expect(refIds).not.toContain('WO-002')
    expect(refIds).not.toContain('WO-004')
    expect(refIds).not.toContain('REQ-002')
  })

  it('excludes the current work order ID when excludeJobId is provided', () => {
    const pending = extractPendingTasks({
      workOrders: mockWorkOrders,
      repairRequests: mockRepairRequests,
      excludeJobId: 'WO-001',
    })

    const refIds = pending.map((p) => p.refId)
    expect(refIds).not.toContain('WO-001')
    expect(refIds).toContain('WO-003')
  })

  it('filters pending tasks by search keyword (machine code, ID, or details)', () => {
    const pending = extractPendingTasks({
      workOrders: mockWorkOrders,
      repairRequests: mockRepairRequests,
    })

    const filteredByMc = filterPendingTasks(pending, 'DB-302M')
    expect(filteredByMc.length).toBe(1)
    expect(filteredByMc[0].refId).toBe('REQ-001')

    const filteredByDetail = filterPendingTasks(pending, 'รอลูกปืน')
    expect(filteredByDetail.length).toBe(1)
    expect(filteredByDetail[0].refId).toBe('WO-003')
  })

  it('filters pending tasks by job type (REPAIR, PM, WAIT_PARTS)', () => {
    const pending = extractPendingTasks({
      workOrders: mockWorkOrders,
      repairRequests: mockRepairRequests,
    })

    const pmTasks = filterPendingTasks(pending, '', 'PM')
    expect(pmTasks.every((t) => t.jobType === 'PM')).toBe(true)

    const waitPartsTasks = filterPendingTasks(pending, '', 'WAIT_PARTS')
    expect(waitPartsTasks.map((t) => t.refId)).toContain('WO-003')
    expect(waitPartsTasks.map((t) => t.refId)).toContain('REQ-003')
  })

  it('builds a standardized interruption task name from pending item', () => {
    const task = {
      source: 'WORK_ORDER',
      refId: 'JOB-999',
      mc: 'DP-341M',
      details: 'ด้ายขาดบ่อย',
    }
    const name = buildInterruptionTaskNameFromPending(task)
    expect(name).toBe('[งานแทรก] DP-341M: ใบงาน JOB-999 (ด้ายขาดบ่อย)')
  })

  it('parses technicians from job correctly', () => {
    expect(parseJobTechnicians(null)).toEqual([])
    expect(parseJobTechnicians({ Technicians: 'ช่างสมชาย, ช่างวิชัย' })).toEqual(['ช่างสมชาย', 'ช่างวิชัย'])
    expect(parseJobTechnicians({ Technicians: ['ช่างเอก', 'ช่างโท'] })).toEqual(['ช่างเอก', 'ช่างโท'])
    expect(parseJobTechnicians({ Technicians: '-' })).toEqual([])
    expect(parseJobTechnicians({ Technicians: '—' })).toEqual([])
    expect(parseJobTechnicians({ Technicians: 'ยังไม่มอบหมาย' })).toEqual([])
    expect(parseJobTechnicians({ Tech: '-' })).toEqual([])
    expect(parseJobTechnicians({ Technicians: '-, ช่างเอก' })).toEqual(['ช่างเอก'])
  })

  it('evaluates whether no technicians remain when pulled', () => {
    const jobWithTwoTechs = { Technicians: 'ช่างA, ช่างB' }

    // Pulling only 1 technician -> still has 1 tech left
    expect(evaluateNoTechRemaining(jobWithTwoTechs, ['ช่างA'])).toBe(false)

    // Pulling all technicians -> no tech remaining!
    expect(evaluateNoTechRemaining(jobWithTwoTechs, ['ช่างA', 'ช่างB'])).toBe(true)

    // Job with 0 technicians assigned initially -> evaluates to true
    expect(evaluateNoTechRemaining({ Technicians: '' }, [])).toBe(true)
  })

  it('parses interruption target MC and repair request number from task titles', () => {
    // Exact format from user screenshot
    const userTitle = '[งานแทรก] ID-341D: แจ้งซ่อม RR202611-0035 (<!--PROD: {"Design":"Shhdfuuf",)'
    const res1 = parseInterruptionTargetFromTitle(userTitle)
    expect(res1.mc).toBe('ID-341D')
    expect(res1.reqNo).toBe('RR202611-0035')

    // Work order format
    const res2 = parseInterruptionTargetFromTitle('[งานแทรก] DB-3013M: ใบสั่งงาน JOB-1234 (ไฟตก)')
    expect(res2.mc).toBe('DB-3013M')
    expect(res2.reqNo).toBeNull()

    // Generic thai machine name
    const res3 = parseInterruptionTargetFromTitle('งานแทรก: ซ่อมเครื่อง DA-301M')
    expect(res3.mc).toBe('DA-301M')

    // Empty or falsy input
    expect(parseInterruptionTargetFromTitle('')).toEqual({ reqNo: null, mc: null })
    expect(parseInterruptionTargetFromTitle(null)).toEqual({ reqNo: null, mc: null })
    // Text without colon delimiter must not capture Thai phrase as MC
    expect(parseInterruptionTargetFromTitle('[งานแทรก] เปิดใบสั่งงานใหม่ด่วน [ช่าง: สมชาย]')).toEqual({ reqNo: null, mc: null })
  })

  it('deduplicates synced pending work order and repair request to prevent double counting', () => {
    const syncedWO = {
      Job_ID: 'WO-RR202611-0099',
      MC: 'GK-01',
      Status: 'WAITING_DYE_TEST',
      Problem: 'รอเทสย้อม',
      JobType: 'REPAIR',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202611-0099', req_id: 'RR-99' }),
    }
    const syncedRR = {
      id: 'RR-99',
      request_no: 'RR202611-0099',
      machine_mc: 'GK-01',
      status: 'WAITING_DYE_TEST',
      problem_description: 'รอเทสย้อม',
    }

    const pending = extractPendingTasks({
      workOrders: [syncedWO],
      repairRequests: [syncedRR],
    })

    // Must be deduplicated to exactly 1 item
    expect(pending.length).toBe(1)
    expect(pending[0].refId).toBe('WO-RR202611-0099')
  })
})

describe('workOrderPendingMachines current-job linked RR exclusion (B-06)', () => {
  it('does not surface the current job linked repair request when excludeJobId matches a pending WO', () => {
    const syncedWO = {
      Job_ID: 'WO-RR202612-0100',
      MC: 'GK-01',
      Status: 'IN_PROGRESS',
      JobType: 'REPAIR',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR202612-0100', req_id: 'RR-100' }),
    }
    const syncedRR = {
      id: 'RR-100',
      request_no: 'RR202612-0100',
      machine_mc: 'GK-01',
      status: 'APPROVED',
      problem_description: 'งานปัจจุบัน',
    }
    const pending = extractPendingTasks({
      workOrders: [syncedWO],
      repairRequests: [syncedRR],
      excludeJobId: 'WO-RR202612-0100',
    })
    expect(pending.some((item) => item.refId === 'WO-RR202612-0100')).toBe(false)
    expect(pending.some((item) => item.reqId === 'RR-100' || item.refId === 'RR202612-0100')).toBe(false)
  })
})
