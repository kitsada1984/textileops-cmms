import { describe, it, expect } from 'vitest'
import {
  parseTechNames,
  buildTechnicianAvailabilityMap,
  getAvailableTechniciansCount,
  isTechnicianSelectable,
  getTechnicianBadgeInfo,
} from './workOrderTechAvailability.js'

describe('workOrderTechAvailability', () => {
  const registeredTechs = [
    { id: 'T1', Name: 'ช่างหนึ่ง', Status: 'ACTIVE' },
    { id: 'T2', Name: 'ช่างสอง', Status: 'ACTIVE' },
    { id: 'T3', Name: 'ช่างสาม', Status: 'ACTIVE' },
    { id: 'T4', Name: 'ช่างสี่', Status: 'ACTIVE' },
    { id: 'T5', Name: 'ช่างห้า', Status: 'ACTIVE' },
    { id: 'T6', Name: 'ช่างหก', Status: 'ACTIVE' },
  ]

  describe('parseTechNames', () => {
    it('handles empty and null values safely', () => {
      expect(parseTechNames('')).toEqual([])
      expect(parseTechNames(null)).toEqual([])
      expect(parseTechNames(undefined)).toEqual([])
    })

    it('splits comma-separated names and trims whitespace', () => {
      expect(parseTechNames(' ช่างหนึ่ง ,  ช่างสอง,ช่างสาม ')).toEqual([
        'ช่างหนึ่ง',
        'ช่างสอง',
        'ช่างสาม',
      ])
    })

    it('flattens arrays of strings with commas', () => {
      expect(parseTechNames(['ช่างหนึ่ง', 'ช่างสอง, ช่างสาม'])).toEqual([
        'ช่างหนึ่ง',
        'ช่างสอง',
        'ช่างสาม',
      ])
    })
  })

  describe('buildTechnicianAvailabilityMap', () => {
    it('marks all 6 technicians as available when there are no active jobs', () => {
      const map = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs: [],
        repairRequests: [],
      })

      registeredTechs.forEach((t) => {
        expect(map[t.Name].isBusy).toBe(false)
        expect(map[t.Name].displayText).toBe('ว่าง (พร้อมรับงาน)')
      })
      expect(getAvailableTechniciansCount(registeredTechs, map)).toBe(6)
    })

    it('marks technicians busy if assigned to a Work Order with status IN_PROGRESS', () => {
      const allJobs = [
        {
          id: 101,
          Status: 'IN_PROGRESS',
          MC: 'MC-01',
          KI: '1234',
          Technicians: 'ช่างหนึ่ง, ช่างสอง',
        },
        {
          id: 102,
          Status: 'COMPLETED',
          MC: 'MC-02',
          KI: '5678',
          Technicians: 'ช่างสาม',
        },
      ]

      const map = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs,
        repairRequests: [],
      })

      expect(map['ช่างหนึ่ง'].isBusy).toBe(true)
      expect(map['ช่างหนึ่ง'].machineMc).toBe('MC-01')
      expect(map['ช่างหนึ่ง'].refId).toBe('KI-1234')
      expect(map['ช่างหนึ่ง'].source).toBe('WORK_ORDER')

      expect(map['ช่างสอง'].isBusy).toBe(true)
      expect(map['ช่างสอง'].machineMc).toBe('MC-01')

      // Completed job should not lock tech 3
      expect(map['ช่างสาม'].isBusy).toBe(false)
      expect(map['ช่างสี่'].isBusy).toBe(false)

      expect(getAvailableTechniciansCount(registeredTechs, map)).toBe(4)
    })

    it('marks technicians busy if assigned to a Repair Request with status IN_PROGRESS', () => {
      const repairRequests = [
        {
          id: 'REP-01',
          status: 'IN_PROGRESS',
          machine_mc: 'MC-05',
          cylinder_serial: 'CYL-99',
          technician_name: 'ช่างสี่',
        },
      ]

      const map = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs: [],
        repairRequests,
      })

      expect(map['ช่างสี่'].isBusy).toBe(true)
      expect(map['ช่างสี่'].machineMc).toBe('MC-05')
      expect(map['ช่างสี่'].source).toBe('REPAIR')
      expect(map['ช่างหนึ่ง'].isBusy).toBe(false)
    })

    it('supports unified mutual exclusion across Work Orders and Repair Requests', () => {
      const allJobs = [
        {
          id: 1,
          Status: 'IN_PROGRESS',
          MC: 'MC-01',
          KI: '100',
          Technicians: 'ช่างหนึ่ง',
        },
      ]
      const repairRequests = [
        {
          id: 2,
          status: 'IN_PROGRESS',
          machine_mc: 'MC-02',
          technician_name: 'ช่างสอง',
        },
      ]

      const map = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs,
        repairRequests,
      })

      expect(map['ช่างหนึ่ง'].isBusy).toBe(true)
      expect(map['ช่างหนึ่ง'].machineMc).toBe('MC-01')

      expect(map['ช่างสอง'].isBusy).toBe(true)
      expect(map['ช่างสอง'].machineMc).toBe('MC-02')

      expect(getAvailableTechniciansCount(registeredTechs, map)).toBe(4)
    })

    it('excludes currentJobId so a job being edited does not lock its own technicians', () => {
      const allJobs = [
        {
          id: 'WO-CURRENT',
          Status: 'IN_PROGRESS',
          MC: 'MC-01',
          KI: '100',
          Technicians: 'ช่างหนึ่ง, ช่างสอง',
        },
        {
          id: 'WO-OTHER',
          Status: 'IN_PROGRESS',
          MC: 'MC-02',
          KI: '200',
          Technicians: 'ช่างสาม',
        },
      ]

      const map = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs,
        repairRequests: [],
        currentJobId: 'WO-CURRENT',
      })

      // Tech 1 and Tech 2 should NOT be marked busy by WO-CURRENT
      expect(map['ช่างหนึ่ง'].isBusy).toBe(false)
      expect(map['ช่างสอง'].isBusy).toBe(false)

      // Tech 3 is in WO-OTHER so still busy
      expect(map['ช่างสาม'].isBusy).toBe(true)
    })
  })

  describe('isTechnicianSelectable and getTechnicianBadgeInfo', () => {
    const map = {
      ช่างหนึ่ง: { isBusy: false, machineMc: null },
      ช่างสอง: { isBusy: true, machineMc: 'MC-01' },
    }

    it('allows anyone to select an idle technician', () => {
      expect(isTechnicianSelectable('ช่างหนึ่ง', map, { isAdmin: false })).toBe(true)
      expect(isTechnicianSelectable('ช่างหนึ่ง', map, { isAdmin: true })).toBe(true)

      const badge = getTechnicianBadgeInfo('ช่างหนึ่ง', map, { isAdmin: false })
      expect(badge.label).toBe('ว่าง')
      expect(badge.color).toBe('green')
      expect(badge.canSelect).toBe(true)
    })

    it('blocks non-admin from selecting a busy technician on another machine', () => {
      expect(isTechnicianSelectable('ช่างสอง', map, { isAdmin: false })).toBe(false)

      const badge = getTechnicianBadgeInfo('ช่างสอง', map, { isAdmin: false })
      expect(badge.label).toBe('ติดเครื่อง MC-01')
      expect(badge.color).toBe('rose')
      expect(badge.canSelect).toBe(false)
    })

    it('blocks admin from selecting a busy technician too (strict 1 tech = 1 machine)', () => {
      expect(isTechnicianSelectable('ช่างสอง', map, { isAdmin: true })).toBe(false)

      const badge = getTechnicianBadgeInfo('ช่างสอง', map, { isAdmin: true })
      expect(badge.label).toBe('ติดเครื่อง MC-01')
      expect(badge.color).toBe('rose')
      expect(badge.canSelect).toBe(false)
    })

    it('treats EASY repairs as non-blocking, and releases tech on WAITING_PARTS / WAITING_DYE_TEST / WAITING_SUMMARY', () => {
      const mapMixed = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs: [
          { id: 1, Status: 'WAITING_PARTS', MC: 'MC-01', Technicians: 'ช่างหนึ่ง' },
          { id: 2, Status: 'WAITING_DYE_TEST', MC: 'MC-02', Technicians: 'ช่างสอง' },
          { id: 3, Status: 'WAITING_SUMMARY', MC: 'MC-03', Technicians: 'ช่างสาม' },
          { id: 4, Status: 'WAITING_TECH', MC: 'MC-04', Technicians: 'ช่างสี่' },
          { id: 5, Status: 'IN_PROGRESS', MC: 'MC-05', Technicians: 'ช่างห้า' },
        ],
        repairRequests: [
          { id: 'rr-easy', status: 'APPROVED', repair_type: 'EASY', machine_mc: 'MC-06', technician_name: 'ช่างหก' },
        ],
      })
      expect(mapMixed['ช่างหนึ่ง'].isBusy).toBe(false)
      expect(mapMixed['ช่างสอง'].isBusy).toBe(false)
      expect(mapMixed['ช่างสาม'].isBusy).toBe(false)
      expect(mapMixed['ช่างสี่'].isBusy).toBe(false)
      expect(mapMixed['ช่างหก'].isBusy).toBe(false)
      expect(mapMixed['ช่างห้า'].isBusy).toBe(true)
    })

    it('allows a technician already assigned to the current editing job to be selected', () => {
      expect(
        isTechnicianSelectable('ช่างสอง', map, {
          isAdmin: false,
          currentAssignedTechs: ['ช่างสอง'],
        })
      ).toBe(true)

      const badge = getTechnicianBadgeInfo('ช่างสอง', map, {
        isAdmin: false,
        currentAssignedTechs: ['ช่างสอง'],
      })
      expect(badge.label).toBe('กำลังปฏิบัติงานเครื่องนี้')
      expect(badge.color).toBe('blue')
      expect(badge.canSelect).toBe(true)
    })

    it('allows selecting a busy technician only when allowBusyTransfer is true (preserving default block)', () => {
      expect(isTechnicianSelectable('ช่างสอง', map, { allowBusyTransfer: false })).toBe(false)
      expect(isTechnicianSelectable('ช่างสอง', map, { allowBusyTransfer: true })).toBe(true)

      const badge = getTechnicianBadgeInfo('ช่างสอง', map, { allowBusyTransfer: true })
      expect(badge.isBusy).toBe(true)
      expect(badge.canSelect).toBe(true)
      expect(badge.isTransferable).toBe(true)
      expect(badge.machineMc).toBe('MC-01')
      expect(badge.label).toBe('ติดเครื่อง MC-01')
    })

    it('never locks technicians for inferred EASY repairs even when status is IN_PROGRESS', () => {
      const mapEasy = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs: [],
        repairRequests: [
          { id: 'rr-legacy-easy', status: 'IN_PROGRESS', approved_by: 'ผู้แจ้งซ่อม (งานง่าย)', machine_mc: 'MC-07', technician_name: 'ช่างหนึ่ง' },
        ],
      })
      expect(mapEasy['ช่างหนึ่ง'].isBusy).toBe(false)
    })

    it('locks technician on APPROVED COMPLEX repair requests even when DB row lacks repair_type column', () => {
      const mapComplex = buildTechnicianAvailabilityMap({
        technicians: registeredTechs,
        allJobs: [],
        repairRequests: [
          {
            id: 'rr-complex-approved',
            status: 'APPROVED',
            approved_by: 'หัวหน้าช่าง',
            approval_notes: 'อนุมัติด่วน',
            machine_mc: 'MC-08',
            technician_name: 'ช่างหนึ่ง, ช่างสอง',
          },
        ],
      })
      expect(mapComplex['ช่างหนึ่ง'].isBusy).toBe(true)
      expect(mapComplex['ช่างสอง'].isBusy).toBe(true)
    })

    it('OS-8: getAvailableTechniciansCount excludes inactive techs using lowercase status or Active: false', () => {
      const techs = [
        { id: 'T1', Name: 'ช่างว่าง', Status: 'ACTIVE' },
        { id: 'T2', Name: 'ช่างปิดstatus', Status: 'ACTIVE', status: 'INACTIVE' },
        { id: 'T3', Name: 'ช่างปิดactive', Status: 'ACTIVE', Active: false },
        { id: 'T4', Name: 'ช่างปิดstr', Status: 'ACTIVE', Active: 'false' },
      ]
      expect(getAvailableTechniciansCount(techs, {})).toBe(1)
    })
  })
})
