import { describe, it, expect } from 'vitest'
import {
  normalizeJobType,
  inferJobTypeFromTaskName,
  extractWorkOrderRefFromTitle,
  findTargetWorkOrderForInterruption,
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
})
