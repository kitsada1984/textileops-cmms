import { describe, it, expect } from 'vitest'
import {
  normalizeJobType,
  inferJobTypeFromTaskName,
  extractWorkOrderRefFromTitle,
  findTargetWorkOrderForInterruption,
  findMatchingRepairRequest,
  resolveInterruptionAcceptAction,
} from './workOrderInterruptionRouting.js'

describe('workOrderInterruptionRouting', () => {
  it('normalizes valid work order job types and rejects unknown values', () => {
    expect(normalizeJobType('repair')).toBe('REPAIR')
    expect(normalizeJobType('  design  ')).toBe('DESIGN')
    expect(normalizeJobType('pm')).toBe('PM')
    expect(normalizeJobType('Setup')).toBe('SETUP')
    expect(normalizeJobType('UNKNOWN')).toBeNull()
    expect(normalizeJobType('')).toBeNull()
  })

  it('infers job types from free-text task names accurately', () => {
    expect(inferJobTypeFromTaskName('PM ประจำเดือน เครื่อง DP-341M')).toBe('PM')
    expect(inferJobTypeFromTaskName('ล้างเครื่อง DB-301')).toBe('PM')
    expect(inferJobTypeFromTaskName('เตรียมเครื่อง SC-365W')).toBe('SETUP')
    expect(inferJobTypeFromTaskName('ไปขึ้นด้าย เครื่อง 12334')).toBe('SETUP')
    expect(inferJobTypeFromTaskName('ปรับแบบ ลายใหม่ MC-02')).toBe('DESIGN')
    expect(inferJobTypeFromTaskName('[งานแทรก] DP-341M: แจ้งซ่อม เข็มหัก')).toBe('REPAIR')
    expect(inferJobTypeFromTaskName('รอเปิดสโตร์')).toBeNull()
  })

  it('extracts Work Order IDs while ignoring WO-RR repair links', () => {
    expect(extractWorkOrderRefFromTitle('[งานแทรก] MC-02: ใบงาน JOB-202611-005')).toBe('JOB-202611-005')
    expect(extractWorkOrderRefFromTitle('[งานแทรก] MC-02: ใบงาน WO-202611-012')).toBe('WO-202611-012')
    expect(extractWorkOrderRefFromTitle('[งานแทรก] MC-02: WO-RR202611-0035')).toBeNull()
  })

  describe('Route 1: REPAIR interruptions -> Step-by-step repair form (/repair/...)', () => {
    it('routes REPAIR with explicit reqId to StepComplete (/repair/:serial?req=...&step=complete)', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        jobId: 'JOB-MAIN',
        logId: 'INT-1',
        reqId: 'RR202611-0035',
        serial: 'CY-1001',
        targetMc: 'DP-341M',
        jobType: 'REPAIR',
      })

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-1', task_name: '[งานแทรก] DP-341M: แจ้งซ่อม RR202611-0035', target_job_type: 'REPAIR' },
        allJobs: [],
        repairRequests: [{ id: 'RR202611-0035', status: 'PENDING', cylinder_serial: 'CY-1001', machine_mc: 'DP-341M' }],
      })

      expect(res.routeType).toBe('REPAIR_FORM')
      expect(res.jobType).toBe('REPAIR')
      expect(res.shouldAutoApprove).toBe(true)
      expect(res.url).toBe('/repair/CY-1001?req=RR202611-0035&step=complete')
    })

    it('matches open RepairRequest on targetMc when reqId is not in URL and routes to step=complete', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        targetMc: 'DP-341M',
      })

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-2', task_name: 'ซ่อมเครื่อง DP-341M', target_mc: 'DP-341M' },
        allJobs: [],
        repairRequests: [
          { id: 'rr-99', request_no: 'RR202611-0099', machine_mc: 'DP-341M', cylinder_serial: 'CY-777', status: 'APPROVED' },
        ],
      })

      expect(res.routeType).toBe('REPAIR_FORM')
      expect(res.reqId).toBe('rr-99')
      expect(res.shouldAutoApprove).toBe(false)
      expect(res.url).toBe('/repair/CY-777?req=rr-99&step=complete')
    })

    it('routes standalone REPAIR interruption (no existing RR) to step=report with machine code', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        targetMc: 'DP-341M',
        jobType: 'REPAIR',
      })

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-3', task_name: '[งานแทรกเปิดใบงานใหม่] เครื่อง DP-341M: สายพานขาด', target_job_type: 'REPAIR', target_mc: 'DP-341M' },
        allJobs: [],
        repairRequests: [],
      })

      expect(res.routeType).toBe('REPAIR_FORM')
      expect(res.reqId).toBeNull()
      expect(res.url).toBe('/repair/DP-341M?step=report')
    })
  })

  describe('Route 2: DESIGN / PM / SETUP interruptions -> Assigned Work Orders (/workorders)', () => {
    it('routes PM interruption directly to assigned WorkOrder in /workorders even if machine has open RepairRequest', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        jobId: 'JOB-MAIN',
        logId: 'INT-PM',
        tech: 'ช่างสมชาย',
        targetJobId: 'JOB-PM-05',
        targetMc: 'MC-03',
        jobType: 'PM',
      })

      const allJobs = [
        { id: 'wo-pm', Job_ID: 'JOB-PM-05', MC: 'MC-03', JobType: 'PM', Status: 'IN_PROGRESS', Technicians: 'ช่างสมชาย' },
      ]
      const repairRequests = [
        { id: 'rr-unrelated', machine_mc: 'MC-03', status: 'PENDING', cylinder_serial: 'CY-03' },
      ]

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-PM', task_name: '[งานแทรก] MC-03: ใบงาน JOB-PM-05 (PM)', target_job_id: 'JOB-PM-05', target_job_type: 'PM', target_mc: 'MC-03' },
        allJobs,
        repairRequests,
      })

      expect(res.routeType).toBe('WORKORDER_ASSIGNED')
      expect(res.jobType).toBe('PM')
      expect(res.targetJobId).toBe('JOB-PM-05')
      expect(res.searchQuery).toBe('JOB-PM-05')
    })

    it('routes DESIGN interruption (ปรับแบบ) to assigned WorkOrders page', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        tech: 'ช่างวิชัย',
        targetMc: 'SC-365W',
        jobType: 'DESIGN',
      })

      const allJobs = [
        { id: 'wo-des', Job_ID: 'JOB-DES-12', MC: 'SC-365W', JobType: 'DESIGN', Status: 'IN_PROGRESS', Technicians: 'ช่างวิชัย' },
      ]

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-DES', task_name: 'ปรับแบบ SC-365W', target_job_type: 'DESIGN', target_mc: 'SC-365W' },
        allJobs,
        repairRequests: [],
      })

      expect(res.routeType).toBe('WORKORDER_ASSIGNED')
      expect(res.jobType).toBe('DESIGN')
      expect(res.searchQuery).toBe('JOB-DES-12')
    })

    it('routes SETUP interruption (เตรียมเครื่องจักร) to assigned WorkOrders page using machine code fallback when WO not yet created', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        tech: 'ช่างเอก',
        targetMc: 'DP-500',
        jobType: 'SETUP',
      })

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-SET', task_name: 'เตรียมเครื่อง DP-500', target_job_type: 'SETUP', target_mc: 'DP-500' },
        allJobs: [],
        repairRequests: [],
      })

      expect(res.routeType).toBe('WORKORDER_ASSIGNED')
      expect(res.jobType).toBe('SETUP')
      expect(res.searchQuery).toBe('DP-500')
    })

    it('finds target WorkOrder by matching technician when multiple active WOs share a machine', () => {
      const allJobs = [
        { id: '1', Job_ID: 'JOB-OTHER', MC: 'MC-09', JobType: 'DESIGN', Status: 'IN_PROGRESS', Technicians: 'ช่างอื่น' },
        { id: '2', Job_ID: 'JOB-MINE', MC: 'MC-09', JobType: 'DESIGN', Status: 'IN_PROGRESS', Technicians: 'ช่างสมชาย' },
      ]
      const found = findTargetWorkOrderForInterruption({
        allJobs,
        targetMc: 'MC-09',
        jobType: 'DESIGN',
        techName: 'ช่างสมชาย',
      })
      expect(found?.Job_ID).toBe('JOB-MINE')
    })

    it('stays cleanly on WORKORDER_ASSIGNED when quick interruption has no machine, serial, or reqId', () => {
      const params = new URLSearchParams({ action: 'accept_interrupt', tech: 'ช่างสมชาย' })
      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-GEN', task_name: 'รอเบิกอะไหล่ / รอเปิดสโตร์' },
        allJobs: [],
        repairRequests: [],
      })
      expect(res.routeType).toBe('WORKORDER_ASSIGNED')
      expect(res.searchQuery).toBe('ช่างสมชาย')
    })
  })

  describe('Targeted Work Order interruption must not hijack an unrelated RepairRequest', () => {    it('routes a targeted REPAIR Work Order to WORKORDER_ASSIGNED and never auto-approves another open RR on the same machine', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        targetJobId: 'JOB-REP-01',
        targetMc: 'MC-77',
        jobType: 'REPAIR',
      })
      const allJobs = [
        { id: 'wo-rep', Job_ID: 'JOB-REP-01', MC: 'MC-77', JobType: 'REPAIR', Status: 'IN_PROGRESS', Technicians: 'ช่างสมชาย' },
      ]
      const repairRequests = [
        { id: 'rr-unrelated', request_no: 'RR202612-0777', machine_mc: 'MC-77', cylinder_serial: 'CY-77', status: 'PENDING' },
      ]

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-REP', task_name: 'ซ่อมเครื่อง MC-77', target_job_id: 'JOB-REP-01', target_job_type: 'REPAIR', target_mc: 'MC-77' },
        allJobs,
        repairRequests,
      })

      expect(res.routeType).toBe('WORKORDER_ASSIGNED')
      expect(res.jobType).toBe('REPAIR')
      expect(res.targetJobId).toBe('JOB-REP-01')
      expect(res.searchQuery).toBe('JOB-REP-01')
      expect(res.shouldAutoApprove).toBeFalsy()
      expect(res.url).toBeUndefined()
    })

    it('honors target_job_id stored on the log entry even when the work order list has not loaded it yet', () => {
      const params = new URLSearchParams({
        action: 'accept_interrupt',
        targetMc: 'MC-78',
        jobType: 'REPAIR',
      })

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-REP-2', task_name: 'ซ่อมเครื่อง MC-78', target_job_id: 'JOB-REP-02', target_job_type: 'REPAIR', target_mc: 'MC-78' },
        allJobs: [],
        repairRequests: [
          { id: 'rr-unrelated-2', machine_mc: 'MC-78', status: 'PENDING', cylinder_serial: 'CY-78' },
        ],
      })

      expect(res.routeType).toBe('WORKORDER_ASSIGNED')
      expect(res.targetJobId).toBe('JOB-REP-02')
      expect(res.shouldAutoApprove).toBeFalsy()
    })

    it('does not auto-approve a machine-matched PENDING RR when no reqId was explicitly supplied', () => {
      const params = new URLSearchParams({ action: 'accept_interrupt', targetMc: 'DP-341M' })

      const res = resolveInterruptionAcceptAction({
        searchParams: params,
        logEntry: { id: 'INT-MACHINE', task_name: 'ซ่อมเครื่อง DP-341M', target_mc: 'DP-341M' },
        allJobs: [],
        repairRequests: [
          { id: 'rr-machine', request_no: 'RR202612-0888', machine_mc: 'DP-341M', cylinder_serial: 'CY-888', status: 'PENDING' },
        ],
      })

      expect(res.routeType).toBe('REPAIR_FORM')
      expect(res.reqId).toBe('rr-machine')
      expect(res.shouldAutoApprove).toBe(false)
    })
  })

  describe('Explicit reqId only matches open RepairRequests', () => {
    it('findMatchingRepairRequest ignores COMPLETED / CANCELLED explicit reqIds but keeps open ones', () => {
      const repairRequests = [
        { id: 'rr-done', request_no: 'RR202612-0001', status: 'COMPLETED', machine_mc: 'MC-01' },
        { id: 'rr-cancel', request_no: 'RR202612-0002', status: 'CANCELLED', machine_mc: 'MC-02' },
        { id: 'rr-wait', request_no: 'RR202612-0003', status: 'WAITING_TECH', machine_mc: 'MC-03' },
        { id: 'rr-approved', request_no: 'RR202612-0004', status: 'APPROVED', machine_mc: 'MC-04' },
      ]

      expect(findMatchingRepairRequest({ repairRequests, reqId: 'rr-done' })).toBeNull()
      expect(findMatchingRepairRequest({ repairRequests, reqId: 'RR202612-0002' })).toBeNull()
      expect(findMatchingRepairRequest({ repairRequests, reqId: 'rr-wait' })?.id).toBe('rr-wait')
      expect(findMatchingRepairRequest({ repairRequests, reqId: 'RR202612-0004' })?.id).toBe('rr-approved')
    })

    it('routes an explicit COMPLETED / CANCELLED reqId to the assigned-WO route instead of the repair form', () => {
      const repairRequests = [
        { id: 'rr-done', request_no: 'RR202612-0001', status: 'COMPLETED', machine_mc: 'DP-341M', cylinder_serial: 'CY-1' },
        { id: 'rr-cancel', request_no: 'RR202612-0002', status: 'CANCELLED', machine_mc: 'DP-341M', cylinder_serial: 'CY-2' },
      ]

      for (const reqId of ['rr-done', 'RR202612-0002']) {
        const params = new URLSearchParams({
          action: 'accept_interrupt',
          reqId,
          targetMc: 'DP-341M',
          jobType: 'REPAIR',
        })
        const res = resolveInterruptionAcceptAction({
          searchParams: params,
          logEntry: { id: 'INT-CLOSED', task_name: '[งานแทรก] DP-341M: แจ้งซ่อม', target_job_type: 'REPAIR', target_mc: 'DP-341M' },
          allJobs: [],
          repairRequests,
        })

        expect(res.routeType).toBe('WORKORDER_ASSIGNED')
        expect(res.jobType).toBe('REPAIR')
        expect(res.shouldAutoApprove).toBeFalsy()
        expect(res.url).toBeUndefined()
      }
    })
  })
})
