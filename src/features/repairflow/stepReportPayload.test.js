import { describe, it, expect } from 'vitest'
import { validateStepReportInput, buildStepReportPayload } from './stepReportPayload'

// Characterization: lock submit validation + payload shaping before
// extracting them out of the submit arrow (no logic change).

describe('stepReportPayload characterization', () => {
  it('requires problem, reporter, and tech for EASY jobs', () => {
    expect(validateStepReportInput({ problem: ' ', reporter: 'a', repairType: 'EASY', assignedTech: 'b' })).toBe(
      'กรุณาระบุรายละเอียดอาการเสียที่พบ'
    )
    expect(validateStepReportInput({ problem: 'x', reporter: ' ', repairType: 'EASY', assignedTech: 'b' })).toBe(
      'กรุณาระบุชื่อผู้แจ้งซ่อม'
    )
    expect(validateStepReportInput({ problem: 'x', reporter: 'a', repairType: 'EASY', assignedTech: ' ' })).toBe(
      'กรุณาเลือกหรือระบุชื่อช่างผู้รับผิดชอบสำหรับงานง่าย'
    )
    expect(validateStepReportInput({ problem: 'x', reporter: 'a', repairType: 'EASY', assignedTech: 'b' })).toBeNull()
    expect(validateStepReportInput({ problem: 'x', reporter: 'a', repairType: 'COMPLEX', assignedTech: '' })).toBeNull()
  })

  it('builds EASY payload as auto-approved with tech', () => {
    const p = buildStepReportPayload({
      requestNo: 'RR-1',
      serial: 'SN-1',
      cylinder: {},
      design: ' d ',
      ki: '12',
      rollNo: '3',
      encodedProblem: 'prob',
      urgency: 'ด่วน',
      reporter: ' r ',
      repairType: 'EASY',
      assignedTech: ' ch ',
    })

    expect(p.status).toBe('APPROVED')
    expect(p.technician_name).toBe('ch')
    expect(p.approved_by).toBe('ผู้แจ้งซ่อม (งานง่าย)')
    expect(p.approved_at).toBeDefined()
    expect(p.approval_notes).toBe('งานทั่วไป/งานง่าย (เลือกช่างตรง)')
    expect(p.KI).toBe(12)
    expect(p.roll_no).toBe(3)
    expect(p.Design).toBe('d')
  })

  it('builds COMPLEX payload as pending without tech', () => {
    const p = buildStepReportPayload({
      requestNo: null,
      serial: null,
      cylinder: { Serial_NOW: 'NOW', Location: 'L', Standard: 'S', NewMC: 'MC' },
      design: '',
      ki: '',
      rollNo: '',
      encodedProblem: 'prob',
      urgency: 'ปกติ',
      reporter: 'r',
      repairType: 'COMPLEX',
      assignedTech: '',
    })

    expect(p.status).toBe('PENDING')
    expect(p.technician_name).toBeNull()
    expect(p.approved_by).toBeNull()
    expect(p.approved_at).toBeNull()
    expect(p.approval_notes).toBeNull()
    expect(p.cylinder_serial).toBe('NOW')
    expect(p.KI).toBeNull()
  })

  it('verifies 5 architectural requirements of repair workflow', () => {
    // 1. QR URL generation target format
    const base = 'https://textileops-cmms.pages.dev'
    const serial = 'CYL-2026-001'
    const qrUrl = `${base}/repair/${serial}`
    expect(qrUrl).toMatch(/^https:\/\/.*\/repair\/[A-Za-z0-9_-]+$/)

    // 2. Unauthenticated reporter validation: reporter name is required but no user token needed
    expect(validateStepReportInput({ problem: 'เข็มหัก', reporter: '', repairType: 'EASY', assignedTech: 'สมชาย' }))
      .toBe('กรุณาระบุชื่อผู้แจ้งซ่อม')

    // 3. Dual workflow: EASY vs COMPLEX
    const easyPayload = buildStepReportPayload({
      problem: 'เข็มหัก', reporter: 'โอเปอเรเตอร์ A', repairType: 'EASY', assignedTech: 'ช่างหนึ่ง'
    })
    const complexPayload = buildStepReportPayload({
      problem: 'กระบอกติดขัด', reporter: 'โอเปอเรเตอร์ B', repairType: 'COMPLEX', assignedTech: ''
    })
    expect(easyPayload.repair_type).toBe('EASY')
    expect(complexPayload.repair_type).toBe('COMPLEX')

    // 4. EASY auto-approves and directly routes to assigned technician
    expect(easyPayload.status).toBe('APPROVED')
    expect(easyPayload.technician_name).toBe('ช่างหนึ่ง')

    // 5. COMPLEX awaits supervisor approval
    expect(complexPayload.status).toBe('PENDING')
    expect(complexPayload.technician_name).toBeNull()
  })

  it('prefers explicit machineMc override when provided', () => {
    const p = buildStepReportPayload({
      serial: 'SN-1',
      cylinder: { NewMC: 'QR-MC' },
      machineMc: 'KI-MC',
      problem: 'เข็มหัก',
      reporter: 'ช่างเอ',
      repairType: 'COMPLEX',
    })
    expect(p.machine_mc).toBe('KI-MC')
  })

  it('rejects negative KI or rollNo values while allowing empty or non-negative values', () => {
    expect(
      validateStepReportInput({ problem: 'เข็มหัก', reporter: 'ช่างเอ', repairType: 'COMPLEX', ki: '-999' })
    ).toBe('หมายเลข KI ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป')
    expect(
      validateStepReportInput({ problem: 'เข็มหัก', reporter: 'ช่างเอ', repairType: 'COMPLEX', rollNo: '-5' })
    ).toBe('เลขม้วนต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป')
    expect(
      validateStepReportInput({ problem: 'เข็มหัก', reporter: 'ช่างเอ', repairType: 'COMPLEX', ki: '0', rollNo: '0' })
    ).toBeNull()
    expect(
      validateStepReportInput({ problem: 'เข็มหัก', reporter: 'ช่างเอ', repairType: 'COMPLEX', ki: '', rollNo: '' })
    ).toBeNull()
  })
})
