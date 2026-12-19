import { describe, expect, it, vi } from 'vitest'
import {
  normalizeNeedleSet,
  generateCenterCheckDocNo,
  DEFAULT_SINGLE_CHECKLIST_ITEMS,
  DEFAULT_DOUBLE_CHECKLIST_ITEMS,
  isSystemWorkOrder,
  calculateSundayMinutes,
  countWorkingDaysExcludingSundays,
  calculateShiftWorkingMinutes,
  calculateDuration,
  calculateSlaPerformance,
  encodeWorkOrderForDb,
  decodeWorkOrderFromDb,
  normalizeSpareNeedleRequest,
  SpareNeedleRequestAPI,
  NeedleSetAPI,
  NeedleHistoryAPI,
} from './entities'
import { parseWoMeta } from '../modules/repair'

describe('CenterCheck Entities & Helpers', () => {
  it('has default checklist items for Single (10) and Double (12) Jersey', () => {
    expect(DEFAULT_SINGLE_CHECKLIST_ITEMS.length).toBe(10)
    expect(DEFAULT_DOUBLE_CHECKLIST_ITEMS.length).toBe(12)
    expect(DEFAULT_SINGLE_CHECKLIST_ITEMS[0].item).toBe('กลม cylinder')
    expect(DEFAULT_DOUBLE_CHECKLIST_ITEMS[0].item).toBe('กลม Cylinder')
  })

  it('generates valid doc numbers for Single and Double Jersey', () => {
    const singleDoc = generateCenterCheckDocNo('Single', [])
    expect(singleDoc).toMatch(/^CS-S-\d{8}-001$/)

    const doubleDoc = generateCenterCheckDocNo('Double', [])
    expect(doubleDoc).toMatch(/^CS-D-\d{8}-001$/)
  })

  it('increments doc number sequence when existing records exist for today', () => {
    const existing = [
      { doc_no: generateCenterCheckDocNo('Single', []) },
    ]
    const nextDoc = generateCenterCheckDocNo('Single', existing)
    expect(nextDoc).toMatch(/^CS-S-\d{8}-002$/)
  })
})

describe('isSystemWorkOrder helper', () => {
  it('correctly identifies background system config records', () => {
    expect(isSystemWorkOrder({ MC: '__SYSTEM__', WO_ID: 'SYS_CENTER_CHECKS' })).toBe(true)
    expect(isSystemWorkOrder({ MC: '__SYSTEM__', Problem: '__SYS_CONFIG__' })).toBe(true)
    expect(isSystemWorkOrder({ WO_ID: 'SYS_TECHNICIANS' })).toBe(true)
    expect(isSystemWorkOrder({ WO_ID: 'SYS_NEEDLE_CONDITIONS' })).toBe(true)
  })

  it('allows real factory work orders to pass through', () => {
    expect(isSystemWorkOrder({ MC: 'DA-305M', WO_ID: 'JOB-20260826-0001', Problem: 'Design test' })).toBe(false)
    expect(isSystemWorkOrder({ MC: 'DB-341m', Job_ID: 'JOB-20260825-0001', Problem: 'ขึ้นด้าย' })).toBe(false)
  })
})

describe('Sunday Calculation Helpers', () => {
  it('calculateSundayMinutes calculates exact overlap on Sundays', () => {
    // Saturday 2026-08-29 12:00 to Monday 2026-08-31 12:00
    // Sunday 2026-08-30 is a full 24h (1440 minutes)
    const start = '2026-08-29T12:00:00Z'
    const end = '2026-08-31T12:00:00Z'
    const mins = calculateSundayMinutes(start, end)
    expect(mins).toBe(1440)
  })

  it('countWorkingDaysExcludingSundays excludes Sundays correctly', () => {
    // Saturday 2026-08-29 to Monday 2026-08-31: 2 working days (Sat, Mon; Sunday excluded)
    const workingDays = countWorkingDaysExcludingSundays('2026-08-29', '2026-08-31')
    expect(workingDays).toBe(1)
  })
})

describe('12h/Day Working Shift & SLA Calculations', () => {
  it('calculateShiftWorkingMinutes calculates same-day shift hours accurately', () => {
    // 08:30 to 17:00 on the same weekday (8.5 hrs = 510 minutes)
    const start = new Date(2026, 9, 29, 8, 30, 0)
    const end = new Date(2026, 9, 29, 17, 0, 0)
    const mins = calculateShiftWorkingMinutes(start, end)
    expect(mins).toBe(510)
  })

  it('calculateShiftWorkingMinutes correctly deducts 12h off-shift night hours across overnight job', () => {
    // Yesterday 08:00 to Today 11:06
    // Gross = 27h 6m = 1626 min
    // Day 1 shift (08:00 - 20:00) = 720 min
    // Night off-shift (20:00 - 08:00) = 720 min (deducted!)
    // Day 2 shift (08:00 - 11:06) = 186 min
    // Working shift minutes = 720 + 186 = 906 min = 15.1 hours
    const start = new Date(2026, 9, 29, 8, 0, 0)
    const end = new Date(2026, 9, 30, 11, 6, 0)
    const mins = calculateShiftWorkingMinutes(start, end)
    expect(mins).toBe(906)
  })

  it('calculateDuration returns comprehensive breakdown with 12h shift and off-shift hours', () => {
    const start = new Date(2026, 9, 29, 8, 0, 0)
    const end = new Date(2026, 9, 30, 11, 6, 0)
    const result = calculateDuration(start, end)
    expect(result.grossHoursDecimal).toBe(27.1)
    expect(result.offShiftHoursDecimal).toBe(12.0)
    expect(result.offShiftDurationText).toBe('12 ชม.')
    expect(result.sundayHoursDecimal).toBe(0)
    expect(result.netHoursDecimal).toBe(15.1)
    expect(result.netDurationText).toBe('15 ชม. 6 นาที')
  })

  it('calculateDuration deducts only the in-shift overlap of an interruption', () => {
    const start = new Date(2026, 9, 29, 8, 0, 0)
    const end = new Date(2026, 9, 29, 12, 0, 0)
    const logs = [{
      start_time: new Date(2026, 9, 29, 11, 0, 0).toISOString(),
      end_time: new Date(2026, 9, 29, 13, 0, 0).toISOString(),
      is_active: false,
    }]

    const result = calculateDuration(start, end, logs)

    expect(result.grossHoursDecimal).toBe(4)
    expect(result.lostHoursDecimal).toBe(2)
    expect(result.netHoursDecimal).toBe(3)
  })

  it('does not deduct an interruption that is entirely outside the working shift', () => {
    const start = new Date(2026, 9, 29, 8, 0, 0)
    const end = new Date(2026, 9, 29, 12, 0, 0)
    const logs = [{
      start_time: new Date(2026, 9, 29, 20, 0, 0).toISOString(),
      end_time: new Date(2026, 9, 29, 22, 0, 0).toISOString(),
      is_active: false,
    }]

    const result = calculateDuration(start, end, logs)

    expect(result.lostHoursDecimal).toBe(2)
    expect(result.netHoursDecimal).toBe(4)
  })

  it('calculateDuration handles weekend shift spanning Saturday to Monday', () => {
    // Saturday 18:00 to Monday 10:00
    // Sat: 18:00 - 20:00 = 2 hrs (120m)
    // Sun: Sunday excluded = 0m (24h deducted)
    // Mon: 08:00 - 10:00 = 2 hrs (120m)
    // Total working shift = 4 hrs (240m)
    // Gross = 40 hrs (2400m)
    const sat = new Date(2026, 9, 24, 18, 0, 0)
    const mon = new Date(2026, 9, 26, 10, 0, 0)
    const result = calculateDuration(sat, mon)
    expect(result.grossHoursDecimal).toBe(40.0)
    expect(result.sundayHoursDecimal).toBe(24.0)
    expect(result.offShiftHoursDecimal).toBe(12.0)
    expect(result.netHoursDecimal).toBe(4.0)
    expect(result.netDurationText).toBe('4 ชม.')
  })

  it('calculateSlaPerformance evaluates ongoing job against 24h KPI target without false overdue', () => {
    // 27.1 calendar hours overnight job with target 2.0 days (24 working hours)
    // Working hours = 15.1 hrs <= 24 hrs -> On Time!
    const job = {
      Job_ID: 'JOB-20261029-0001',
      JobType: 'PM',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างหนึ่ง',
      StartTimestamp: new Date(2026, 9, 29, 8, 0, 0).toISOString(),
    }
    const fixedNow = new Date(2026, 9, 30, 11, 6, 0)
    const end = fixedNow.toISOString()
    const targetMap = { PM: 2.0 } // 2 days * 12h = 24h
    const sla = calculateSlaPerformance({ ...job, EndTimestamp: end }, targetMap, 12)
    expect(sla.isOnTime).toBe(true)
    expect(sla.netHoursDecimal).toBe(15.1)
    expect(sla.targetHours).toBe(24)
    expect(sla.label).toBe('อยู่ในเกณฑ์ (15.1/24ชม.)')
    expect(sla.badgeClass).toBe('badge-blue')
  })

  it('calculateSlaPerformance marks job overdue when actual shift hours exceed KPI target', () => {
    // 15.1 working hours with target 1.0 day (12 working hours) -> Overdue!
    const job = {
      Job_ID: 'JOB-20261029-0002',
      JobType: 'REPAIR',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างตั้ม',
      StartTimestamp: new Date(2026, 9, 29, 8, 0, 0).toISOString(),
      EndTimestamp: new Date(2026, 9, 30, 11, 6, 0).toISOString(),
    }
    const targetMap = { REPAIR: 1.0 } // 1 day * 12h = 12h
    const sla = calculateSlaPerformance(job, targetMap, 12)
    expect(sla.isOnTime).toBe(false)
    expect(sla.netHoursDecimal).toBe(15.1)
    expect(sla.targetHours).toBe(12)
    expect(sla.label).toBe('เกินเวลา SLA (15.1/12ชม.)')
    expect(sla.badgeClass).toBe('badge-red')
  })

  it('calculateSlaPerformance marks completed job as On-Time or Overdue properly', () => {
    const onTimeJob = {
      Job_ID: 'JOB-20261029-0003',
      JobType: 'REPAIR',
      Status: 'COMPLETED',
      StartTimestamp: new Date(2026, 9, 29, 8, 0, 0).toISOString(),
      EndTimestamp: new Date(2026, 9, 29, 14, 0, 0).toISOString(), // 6 hours
    }
    const sla = calculateSlaPerformance(onTimeJob, { REPAIR: 1.0 }, 12)
    expect(sla.isOnTime).toBe(true)
    expect(sla.netHoursDecimal).toBe(6.0)
    expect(sla.label).toBe('ทันเป้าหมาย (On-Time)')
    expect(sla.badgeClass).toBe('badge-green')
  })

  it('calculateSlaPerformance uses explicit working hours when no start exists', () => {
    const sla = calculateSlaPerformance(
      { Job_ID: 'X', JobType: 'REPAIR', Status: 'COMPLETED', WorkingHoursDecimal: 20 },
      { REPAIR: 1.0 },
      12
    )

    expect(sla.isOnTime).toBe(false)
    expect(sla.hoursDecimal).toBe(20)
    expect(sla.label).toBe('เกินเป้าหมาย (Overdue)')
    expect(sla.badgeClass).toBe('badge-red')
  })

  it('calculateSlaPerformance returns neutral result with no time data', () => {
    const sla = calculateSlaPerformance({ Job_ID: 'X', JobType: 'REPAIR', Status: 'OPEN' }, { REPAIR: 1.0 }, 12)

    expect(sla.isOnTime).toBe(true)
    expect(sla.label).toBe('—')
    expect(sla.badgeClass).toBe('badge-gray')
  })

  it('calculateSlaPerformance pauses duration and sets waiting tech badge when job has no assigned technicians', () => {
    // Option 2 (แบบที่ 2): Shows actual calendar elapsed duration (e.g. 5 วัน) with yellow "รอช่าง" badge and isOnTime: true
    const waitingJob = {
      Job_ID: 'JOB-WAITING-01',
      JobType: 'PM',
      Status: 'WAITING_TECH',
      Technicians: '-',
      StartTimestamp: '2026-11-10T08:00:00.000Z',
      EndTimestamp: '2026-11-15T08:00:00.000Z',
    }
    const sla1 = calculateSlaPerformance(waitingJob, { PM: 2.0 }, 12)
    expect(sla1.isWaitingTech).toBe(true)
    expect(sla1.isPaused).toBe(true)
    expect(sla1.isOnTime).toBe(true)
    expect(sla1.label).toBe('รอช่าง')
    expect(sla1.badgeClass).toBe('badge-yellow')
    expect(sla1.daysCount).toBe(5)
    expect(sla1.daysText).toBe('5 วัน')

    // Ongoing job with Status = IN_PROGRESS but Technicians = '-' (e.g. JOB-20261110-0002 DA-301M)
    const noTechInProgressJob = {
      Job_ID: 'JOB-WAITING-02',
      JobType: 'SETUP',
      Status: 'IN_PROGRESS',
      Technicians: '-',
      StartTimestamp: '2026-11-10T16:59:15.000Z',
      EndTimestamp: '2026-11-16T09:30:00.000Z',
    }
    const sla2 = calculateSlaPerformance(noTechInProgressJob, { SETUP: 1.0 }, 12)
    expect(sla2.isWaitingTech).toBe(true)
    expect(sla2.isPaused).toBe(true)
    expect(sla2.isOnTime).toBe(true)
    expect(sla2.label).toBe('รอช่าง')
    expect(sla2.badgeClass).toBe('badge-yellow')
    expect(sla2.daysCount).toBe(5)
    expect(sla2.daysText).toBe('5 วัน')

    // Waiting job with direct WorkingHoursDecimal fallback when start timestamp is absent
    const noStartWaitingJob = {
      Job_ID: 'JOB-WAITING-03',
      JobType: 'PM',
      Status: 'WAITING_TECH',
      WorkingHoursDecimal: 72,
    }
    const slaFallback = calculateSlaPerformance(noStartWaitingJob, { PM: 2.0 }, 12)
    expect(slaFallback.isWaitingTech).toBe(true)
    expect(slaFallback.isPaused).toBe(true)
    expect(slaFallback.isOnTime).toBe(true)
    expect(slaFallback.label).toBe('รอช่าง')
    expect(slaFallback.badgeClass).toBe('badge-yellow')
    expect(slaFallback.daysCount).toBe(3)
    expect(slaFallback.daysText).toBe('3 วัน')

    // Completed job with no technicians should NOT be treated as waiting tech
    const completedJob = {
      Job_ID: 'JOB-COMP-01',
      JobType: 'REPAIR',
      Status: 'COMPLETED',
      Technicians: '-',
      StartTimestamp: new Date(2026, 10, 10, 8, 0, 0).toISOString(),
      EndTimestamp: new Date(2026, 10, 10, 12, 0, 0).toISOString(),
    }
    const sla3 = calculateSlaPerformance(completedJob, { REPAIR: 1.0 }, 12)
    expect(sla3.isWaitingTech).toBeUndefined()
    expect(sla3.isOnTime).toBe(true)
    expect(sla3.label).toBe('ทันเป้าหมาย (On-Time)')
  })

  it('calculateSlaPerformance handles ISO StartTime safely without producing Invalid Date', () => {
    const jobWithIsoStartTime = {
      Job_ID: 'JOB-ISO-START',
      JobType: 'REPAIR',
      Status: 'IN_PROGRESS',
      Technicians: 'ช่างสมชาย',
      StartDate: '2026-11-10',
      StartTime: '2026-11-10T03:30:00.000Z',
    }
    const sla = calculateSlaPerformance(jobWithIsoStartTime, { REPAIR: 1.0 }, 12)
    expect(sla.label).toBeDefined()
    expect(sla.hoursDecimal).toBeGreaterThanOrEqual(0)
  })

  it('A17: calculateSlaPerformance trims JobType whitespace before looking up target days', () => {
    const sla = calculateSlaPerformance(
      { Job_ID: 'JOB-TRIM', JobType: ' DESIGN ', Status: 'OPEN' },
      { REPAIR: 1.0, DESIGN: 3.0 },
      12
    )
    expect(sla.targetDays).toBe(3.0)
    expect(sla.targetHours).toBe(36)
  })
})

describe('CenterCheckStandardsAPI', () => {
  it('identifies SYS_CENTER_CHECK_STANDARDS as a system work order', () => {
    expect(isSystemWorkOrder({ WO_ID: 'SYS_CENTER_CHECK_STANDARDS' })).toBe(true)
    expect(isSystemWorkOrder({ MC: '__SYSTEM__', WO_ID: 'SYS_CENTER_CHECK_STANDARDS', Problem: '__SYS_CONFIG__' })).toBe(true)
  })
})

describe('SpareNeedleRequest Entities & Normalizer', () => {
  it('correctly normalizes spare needle request with tracks and defaults', () => {
    const raw = {
      id: 'SNR-20260924-0001',
      machine_mc: 'DG-341M',
      gauge: '28G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      tracks_requested: {
        dial: { singker: 20, t1: 10, t2: 5 },
        cylinder: { t1: 5, t2: 5, t3: 0, t4: 0 },
      },
      request_comment: 'เข็มหักจากลายริ้ว',
    }
    const norm = normalizeSpareNeedleRequest(raw)
    expect(norm.id).toBe('SNR-20260924-0001')
    expect(norm.request_no).toBe('SNR-20260924-0001')
    expect(norm.machine_mc).toBe('DG-341M')
    expect(norm.gauge).toBe('28G')
    expect(norm.technician_name).toBe('ช่างหนึ่ง')
    expect(norm.status).toBe('PENDING')
    expect(norm.tracks_requested.dial.singker).toBe(20)
    expect(norm.tracks_requested.dial.t1).toBe(10)
    expect(norm.tracks_requested.cylinder.t2).toBe(5)
    expect(norm.issued_items).toEqual([])

    const defaultNorm = normalizeSpareNeedleRequest({})
    expect(defaultNorm.tracks_requested.dial).toEqual({ t1: 0, t2: 0, singker: 0 })
  })

  it('identifies SYS_SPARE_NEEDLE_REQUESTS as a system work order', () => {
    expect(isSystemWorkOrder({ WO_ID: 'SYS_SPARE_NEEDLE_REQUESTS' })).toBe(true)
  })

  it('exposes list, create, update, getById, and delete on SpareNeedleRequestAPI', () => {
    expect(typeof SpareNeedleRequestAPI.list).toBe('function')
    expect(typeof SpareNeedleRequestAPI.create).toBe('function')
    expect(typeof SpareNeedleRequestAPI.update).toBe('function')
    expect(typeof SpareNeedleRequestAPI.getById).toBe('function')
    expect(typeof SpareNeedleRequestAPI.delete).toBe('function')
  })

  it('auto-transitions PREPARED status to COMPLETED after 24 hours have elapsed', () => {
    const nowMs = new Date('2026-11-29T12:00:00.000Z').getTime()

    // 12 hours old -> remains PREPARED
    const recentReq = normalizeSpareNeedleRequest(
      {
        id: 'SNR-RECENT',
        status: 'PREPARED',
        prepared_at: '2026-11-29T00:00:00.000Z',
      },
      nowMs
    )
    expect(recentReq.status).toBe('PREPARED')
    expect(recentReq.acknowledged_at).toBeNull()

    // 24 hours old -> transitions to COMPLETED
    const expired24hReq = normalizeSpareNeedleRequest(
      {
        id: 'SNR-EXPIRED-24H',
        status: 'PREPARED',
        prepared_at: '2026-11-28T12:00:00.000Z',
      },
      nowMs
    )
    expect(expired24hReq.status).toBe('COMPLETED')
    expect(expired24hReq.acknowledged_at).toBe('2026-11-29T12:00:00.000Z')

    // PENDING requests older than 24 hours remain PENDING
    const oldPendingReq = normalizeSpareNeedleRequest(
      {
        id: 'SNR-OLD-PENDING',
        status: 'PENDING',
        created_at: '2026-11-25T00:00:00.000Z',
      },
      nowMs
    )
    expect(oldPendingReq.status).toBe('PENDING')
  })

  it('preserves existing fields when SpareNeedleRequestAPI.update falls back to system config with a partial payload', async () => {
    const existingRecord = normalizeSpareNeedleRequest({
      id: 'SNR-MERGE-001',
      request_no: 'SNR-261129-9999',
      machine_mc: 'DP-348M',
      gauge: '44G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PREPARED',
      tracks_requested: { dial: { t1: 50 }, cylinder: { t1: 100 } },
      issued_items: [{ setId: 'TRACK_AUTO', needleModel: 'Cyl T1: VO-LC88.26G001', quantity: 100 }],
      prepared_at: new Date().toISOString(),
    })

    const listSpy = vi.spyOn(SpareNeedleRequestAPI, 'list').mockResolvedValue([existingRecord])
    const saveAllSpy = vi.spyOn(SpareNeedleRequestAPI, 'saveAll').mockResolvedValue()

    const updated = await SpareNeedleRequestAPI.update('SNR-MERGE-001', {
      request_comment: 'อัปเดตหมายเหตุเพิ่มเติม',
    })

    expect(updated.id).toBe('SNR-MERGE-001')
    expect(updated.machine_mc).toBe('DP-348M')
    expect(updated.gauge).toBe('44G')
    expect(updated.status).toBe('PREPARED')
    expect(updated.issued_items).toHaveLength(1)
    expect(updated.tracks_requested.cylinder.t1).toBe(100)
    expect(updated.request_comment).toBe('อัปเดตหมายเหตุเพิ่มเติม')

    listSpy.mockRestore()
    saveAllSpy.mockRestore()
  })
})

describe('normalizeNeedleSet quantity precedence', () => {
  it('prefers the edited lowercase quantity over the stale DB column copy', () => {
    // Stock-out payloads spread the loaded record (Quantity) and override the
    // lowercase quantity — the edited value must win or stock never decreases.
    expect(normalizeNeedleSet({ id: 'NS-1', quantity: 240, Quantity: 250 }).quantity).toBe(240)
    expect(normalizeNeedleSet({ id: 'NS-1', quantity: 240, Quantity: 250 }).Quantity).toBe(240)
  })

  it('falls back to the Quantity column for records loaded from the cloud', () => {
    expect(normalizeNeedleSet({ id: 'NS-2', Quantity: 250 }).quantity).toBe(250)
    expect(normalizeNeedleSet({ id: 'NS-2', Quantity: '250' }).quantity).toBe(250)
  })

  it('accepts an explicit zero (stock finished)', () => {
    expect(normalizeNeedleSet({ id: 'NS-3', quantity: 0, Quantity: 250 }).quantity).toBe(0)
    expect(normalizeNeedleSet({ id: 'NS-3', quantity: '0', Quantity: 250 }).quantity).toBe(0)
  })

  it('clamps missing or invalid quantities to zero', () => {
    expect(normalizeNeedleSet({ id: 'NS-4', quantity: 'abc' }).quantity).toBe(0)
    expect(normalizeNeedleSet({ id: 'NS-4' }).quantity).toBe(0)
    expect(normalizeNeedleSet({ id: 'NS-4', quantity: '', Quantity: 120 }).quantity).toBe(120)
  })

  it('resolves image source through the alias chain and mirrors grade pairs', () => {
    const withImages = normalizeNeedleSet({ id: 'NS-5', Image_URLs: ['a.jpg'], image: 'b.jpg' })
    expect(withImages.images).toEqual(['a.jpg'])
    expect(withImages.Image_URLs).toEqual(['a.jpg'])

    const graded = normalizeNeedleSet({ id: 'NS-6', grade: 'เกรด A' })
    expect(graded.grade).toBe('เกรด A')
    expect(graded.Grade).toBe('เกรด A')

    const located = normalizeNeedleSet({ id: 'NS-7', location: 'GMK1' })
    expect(located.location).toBe('GMK1')
    expect(located.Location).toBe('GMK1')
  })
})

describe('SpareNeedleRequestAPI error propagation', () => {
  it('rethrows 403/429 API errors instead of silently falling back to saveAll', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }))
    )
    try {
      await expect(SpareNeedleRequestAPI.delete('SNR-1')).rejects.toThrow(/Forbidden/)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('NeedleSetAPI & NeedleHistoryAPI error propagation', () => {
  it('throws 403 API errors on create/delete instead of silently succeeding with local mock data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: '403 Forbidden' }), { status: 403 }))
    )
    try {
      await expect(NeedleSetAPI.create({ code: 'NS-ERR' })).rejects.toThrow(/403|Forbidden/)
      await expect(NeedleSetAPI.delete('NS-ERR')).rejects.toThrow(/403|Forbidden/)
      await expect(NeedleHistoryAPI.create({ action: 'ADD' })).rejects.toThrow(/403|Forbidden/)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('encodeWorkOrderForDb & decodeWorkOrderFromDb WO_META round-trip', () => {
  it('preserves CreatedBy, CompletedBy, RollNo, and duration fields through D1 Comment tag without leaking metadata', () => {
    const encoded = encodeWorkOrderForDb({
      Job_ID: 'JOB-D1-1',
      MC: 'DA-301M',
      Comment: 'มอเตอร์ร้อนผิดปกติ',
      CreatedBy: 'หัวหน้ากะเอ',
      CompletedBy: 'ช่างบี',
      RollNo: 'R-42',
      WorkingDurationText: '1 วัน',
      WorkingHoursDecimal: 8.5,
      GrossDurationHours: 10,
      OffShiftDurationHours: 1,
      SundayDurationHours: 0,
      LostDurationHours: 0.5,
    })

    expect(encoded.Comment).toContain('<!--WO_META:')
    expect(encoded).not.toHaveProperty('Job_ID')
    expect(encoded).not.toHaveProperty('CompletedBy')
    expect(encoded).not.toHaveProperty('WorkingHoursDecimal')

    const idFallback = encodeWorkOrderForDb({ Job_ID: 'JOB-FALLBACK-1', Status: 'OPEN' })
    expect(idFallback.WO_ID).toBe('JOB-FALLBACK-1')
    expect(idFallback).not.toHaveProperty('Job_ID')

    // Simulate D1 storing only schema columns and omitting non-schema fields (CreatedBy, WorkingDurationText, etc.)
    const decoded = decodeWorkOrderFromDb({
      id: 'd1-1',
      Job_ID: 'JOB-D1-1',
      MC: 'DA-301M',
      Comment: encoded.Comment,
    })

    expect(decoded.Comment).toBe('มอเตอร์ร้อนผิดปกติ')
    expect(decoded.CreatedBy).toBe('หัวหน้ากะเอ')
    expect(decoded.CompletedBy).toBe('ช่างบี')
    expect(decoded.RollNo).toBe('R-42')
    expect(decoded.roll_no).toBe('R-42')
    expect(decoded.WorkingDurationText).toBe('1 วัน')
    expect(decoded.WorkingHoursDecimal).toBe(8.5)
    expect(decoded.GrossDurationHours).toBe(10)
    expect(decoded.OffShiftDurationHours).toBe(1)
    expect(decoded.LostDurationHours).toBe(0.5)
  })

  it('BUG-025: a cancelled row whose completion was cleared still round-trips CancellationReason', () => {
    const encoded = encodeWorkOrderForDb({
      Job_ID: 'JOB-CANCEL-COMPLETED',
      Status: 'CANCELLED',
      // buildCancelJobPayload applies REOPEN_CLEAR_FIELDS when a completed row
      // is cancelled: the completion stamps are empty and only the reason stays.
      CompletedBy: '',
      WorkingDurationText: '',
      WorkingHoursDecimal: null,
      GrossDurationHours: null,
      OffShiftDurationHours: null,
      SundayDurationHours: null,
      LostDurationHours: null,
      CancellationReason: 'ลูกค้ายกเลิกแผนผลิต',
      DailyLogs: JSON.stringify([
        { id: 'DLOG-C', date: '2026-12-10', status: 'CANCELLED', details: '[ยกเลิกใบสั่งงาน]: ลูกค้ายกเลิกแผนผลิต' },
      ]),
    })

    expect(encoded).not.toHaveProperty('CancellationReason')

    const decoded = decodeWorkOrderFromDb({ id: 'd1-c', Status: 'CANCELLED', Comment: encoded.Comment })

    expect(decoded.CancellationReason).toBe('ลูกค้ายกเลิกแผนผลิต')
    expect(decoded.CompletedBy).toBeFalsy()
    expect(decoded.WorkingDurationText).toBeFalsy()
    expect(decoded.WorkingHoursDecimal).toBeUndefined()
  })
})

describe('decodeWorkOrderFromDb daily-log tag precedence (BUG-001)', () => {
  const columnLogs = [{ id: 'DLOG-COL', date: '2026-12-01', details: 'จากคอลัมน์' }]
  const tagLogs = [{ id: 'DLOG-TAG', date: '2026-12-02', details: 'จากแท็ก' }]

  function plainCommentWithTag(logs) {
    return `มอเตอร์ร้อนผิดปกติ\n<!--DAILY_LOGS:${JSON.stringify(logs)}-->`
  }

  it('hydrates the tag logs when the stale DailyLogs column also has entries', () => {
    const decoded = decodeWorkOrderFromDb({
      id: 'wo-bug-001-1',
      WO_ID: 'JOB-20261201-0001',
      Comment: plainCommentWithTag(tagLogs),
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })

    expect(JSON.parse(decoded.DailyLogs)).toEqual(tagLogs)
    expect(JSON.parse(decoded.daily_logs)).toEqual(tagLogs)
  })

  it('keeps a delete deleted: an empty tag wins over a non-empty column', () => {
    const decoded = decodeWorkOrderFromDb({
      id: 'wo-bug-001-2',
      WO_ID: 'JOB-20261201-0002',
      Comment: plainCommentWithTag([]),
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })

    expect(JSON.parse(decoded.DailyLogs)).toEqual([])
    expect(JSON.parse(decoded.daily_logs)).toEqual([])
  })

  it('still reads a column-only row with no tag from the column', () => {
    const decoded = decodeWorkOrderFromDb({
      id: 'wo-bug-001-3',
      WO_ID: 'JOB-20261201-0003',
      Comment: 'มอเตอร์ร้อนผิดปกติ',
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })

    expect(JSON.parse(decoded.DailyLogs)).toEqual(columnLogs)
    expect(JSON.parse(decoded.daily_logs)).toEqual(columnLogs)
  })

  it('seeds the tag from the column on the first save of a column-only row', () => {
    const dbRow = {
      id: 'wo-bug-001-4',
      WO_ID: 'JOB-20261201-0004',
      Comment: 'มอเตอร์ร้อนผิดปกติ',
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    }
    const decoded = decodeWorkOrderFromDb(dbRow)
    const nextLogs = [...JSON.parse(decoded.DailyLogs), { id: 'DLOG-NEW', date: '2026-12-03', details: 'ใหม่' }]

    const encoded = encodeWorkOrderForDb({
      ...decoded,
      DailyLogs: JSON.stringify(nextLogs),
      daily_logs: JSON.stringify(nextLogs),
    })
    expect(encoded.Comment).toContain('<!--DAILY_LOGS:')
    expect(encoded).not.toHaveProperty('DailyLogs')
    expect(encoded).not.toHaveProperty('daily_logs')

    // Simulate the DB keeping its stale column while the Comment tag carries the save.
    const reloaded = decodeWorkOrderFromDb({
      id: dbRow.id,
      WO_ID: dbRow.WO_ID,
      Comment: encoded.Comment,
      DailyLogs: dbRow.DailyLogs,
      daily_logs: dbRow.daily_logs,
    })

    expect(JSON.parse(reloaded.DailyLogs).map((log) => log.id)).toEqual(['DLOG-COL', 'DLOG-NEW'])
  })

  it('roundtrip: deleting the last log on a plain-text row writes an empty tag', () => {
    const dbRow = {
      id: 'wo-bug-001-5',
      WO_ID: 'JOB-20261201-0005',
      Comment: 'มอเตอร์ร้อนผิดปกติ',
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    }
    const decoded = decodeWorkOrderFromDb(dbRow)

    const encoded = encodeWorkOrderForDb({ ...decoded, DailyLogs: '[]', daily_logs: '[]' })
    expect(encoded.Comment).toContain('<!--DAILY_LOGS:[]-->')

    const reloaded = decodeWorkOrderFromDb({
      id: dbRow.id,
      WO_ID: dbRow.WO_ID,
      Comment: encoded.Comment,
      DailyLogs: dbRow.DailyLogs,
      daily_logs: dbRow.daily_logs,
    })
    expect(JSON.parse(reloaded.DailyLogs)).toEqual([])
    expect(JSON.parse(reloaded.daily_logs)).toEqual([])
  })

  it('roundtrip: deleting the last log on a JSON row keeps a daily_logs:[] tombstone', () => {
    const jsonLogs = [{ id: 'DLOG-JSON', date: '2026-12-04', details: 'จาก JSON' }]
    const dbRow = {
      id: 'wo-bug-001-6',
      WO_ID: 'WO-RR-202612-001',
      Comment: JSON.stringify({ synced_from_repair: true, request_no: 'RR-202612-001', daily_logs: jsonLogs }),
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    }
    const decoded = decodeWorkOrderFromDb(dbRow)
    expect(JSON.parse(decoded.DailyLogs)).toEqual(jsonLogs)

    const encoded = encodeWorkOrderForDb({ ...decoded, DailyLogs: '[]', daily_logs: '[]' })
    expect(JSON.parse(encoded.Comment).daily_logs).toEqual([])

    const reloaded = decodeWorkOrderFromDb({
      id: dbRow.id,
      WO_ID: dbRow.WO_ID,
      Comment: encoded.Comment,
      DailyLogs: dbRow.DailyLogs,
      daily_logs: dbRow.daily_logs,
    })
    expect(JSON.parse(reloaded.DailyLogs)).toEqual([])
    expect(JSON.parse(reloaded.daily_logs)).toEqual([])
  })
})

describe('BUG-050: brace-leading non-JSON Comment keeps daily-log tag/tombstone', () => {
  const columnLogs = [{ id: 'DLOG-COL', date: '2026-12-01', details: 'จากคอลัมน์' }]
  const tagLogs = [{ id: 'DLOG-TAG', date: '2026-12-02', details: 'จากแท็ก' }]

  it('reads a valid daily tag from a brace-leading non-JSON comment over a stale column', () => {
    const decoded = decodeWorkOrderFromDb({
      id: 'wo-bug-050-1',
      Comment: `{machine} broken\n<!--DAILY_LOGS:${JSON.stringify(tagLogs)}-->`,
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })

    expect(JSON.parse(decoded.DailyLogs)).toEqual(tagLogs)
    expect(JSON.parse(decoded.daily_logs)).toEqual(tagLogs)
    expect(decoded.Comment).toBe('{machine} broken')
  })

  it('writes an empty tag tombstone when deleting the last log on a brace-leading non-JSON comment', () => {
    const dbRow = {
      id: 'wo-bug-050-2',
      Comment: `{machine} broken\n<!--DAILY_LOGS:${JSON.stringify(tagLogs)}-->`,
      DailyLogs: JSON.stringify(tagLogs),
      daily_logs: JSON.stringify(tagLogs),
    }
    const decoded = decodeWorkOrderFromDb(dbRow)
    const encoded = encodeWorkOrderForDb({ ...decoded, DailyLogs: '[]', daily_logs: '[]' })

    expect(encoded.Comment).toBe('{machine} broken\n<!--DAILY_LOGS:[]-->')

    const reloaded = decodeWorkOrderFromDb({
      id: dbRow.id,
      Comment: encoded.Comment,
      DailyLogs: dbRow.DailyLogs,
      daily_logs: dbRow.daily_logs,
    })
    expect(JSON.parse(reloaded.DailyLogs)).toEqual([])
    expect(JSON.parse(reloaded.daily_logs)).toEqual([])
  })

  it('leaves the valid JSON Comment daily_logs path unchanged', () => {
    const jsonLogs = [{ id: 'DLOG-JSON', date: '2026-12-04', details: 'จาก JSON' }]
    const comment = JSON.stringify({ synced_from_repair: true, daily_logs: jsonLogs })
    const decoded = decodeWorkOrderFromDb({
      id: 'wo-bug-050-3',
      Comment: comment,
      DailyLogs: JSON.stringify(columnLogs),
      daily_logs: JSON.stringify(columnLogs),
    })

    expect(decoded.Comment).toBe(comment)
    expect(JSON.parse(decoded.DailyLogs)).toEqual(jsonLogs)
  })
})

describe('BUG-043: a cancelled row never emits completion meta', () => {
  it('drops stale completed_by/duration meta and keeps the cancellation reason', () => {
    const encoded = encodeWorkOrderForDb({
      Job_ID: 'JOB-CANCEL-META-043',
      Status: 'CANCELLED',
      CancellationReason: 'ลูกค้ายกเลิกผลิต',
      CompletedBy: 'ช่างบี',
      WorkingDurationText: '2 วัน',
      WorkingHoursDecimal: 16,
      GrossDurationHours: 18,
      OffShiftDurationHours: 1,
      SundayDurationHours: 0,
      LostDurationHours: 2,
    })

    const meta = parseWoMeta(encoded) || {}
    expect(meta.cancellation_reason).toBe('ลูกค้ายกเลิกผลิต')
    expect(meta.completed_by).toBeUndefined()
    expect(meta.working_duration_text).toBeUndefined()
    expect(meta.working_hours_decimal).toBeUndefined()
    expect(meta.gross_hours).toBeUndefined()
    expect(meta.off_shift_hours).toBeUndefined()
    expect(meta.sunday_hours).toBeUndefined()
    expect(meta.lost_hours).toBeUndefined()

    const decoded = decodeWorkOrderFromDb({ id: 'd1-c043', Status: 'CANCELLED', Comment: encoded.Comment })
    expect(decoded.CancellationReason).toBe('ลูกค้ายกเลิกผลิต')
    expect(decoded.CompletedBy).toBeUndefined()
    expect(decoded.WorkingDurationText).toBeUndefined()
    expect(decoded.WorkingHoursDecimal).toBeUndefined()
  })
})
