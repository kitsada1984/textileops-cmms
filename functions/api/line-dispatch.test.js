// functions/api/line-dispatch.test.js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  isValidLineTargetId,
  namesMatch,
  extractRepairMetadata,
  buildPWALineUrl,
  buildServerRepairFlexMessage,
  buildServerTechnicianAssignedFlexMessage,
  resolveSupervisorLineIdsServer,
  resolveTechnicianLineIdServer,
  dispatchServerRepairNotification,
  buildServerPMFlexMessage,
  dispatchServerPMNotification,
} from './line-dispatch.js'

describe('LINE Dispatcher Helpers', () => {
  it('validates LINE target IDs correctly', () => {
    expect(isValidLineTargetId('U66f2b207af94e739c10a3cf937af2965')).toBe(true)
    expect(isValidLineTargetId('C66f2b207af94e739c10a3cf937af2965')).toBe(true)
    expect(isValidLineTargetId('R66f2b207af94e739c10a3cf937af2965')).toBe(true)
    expect(isValidLineTargetId('invalid-uuid-4f291071')).toBe(false)
    expect(isValidLineTargetId('')).toBe(false)
    expect(isValidLineTargetId(null)).toBe(false)
  })

  it('matches Thai and English technician names flexibly', () => {
    expect(namesMatch('ช่างหนึ่ง', 'หนึ่ง')).toBe(true)
    expect(namesMatch('ช.ต๋อง', 'ต๋อง')).toBe(true)
    expect(namesMatch('ช.ต๋อง', 'ช่างต๋อง')).toBe(true)
    expect(namesMatch('Mr. Prapat', 'Prapat')).toBe(true)
    expect(namesMatch('Kitsada (กริช)', 'กริช')).toBe(true)
    expect(namesMatch('🍓ศ.สพ.คนเพชรบูรณ์🍓', 'ศ.สพ.คนเพชรบูรณ์')).toBe(true)
    expect(namesMatch('ช่างสมชาย', 'สมคิด')).toBe(false)
    expect(namesMatch('Kitsada (หนึ่ง)', 'kitsada(ช่าง)')).toBe(false)
    expect(namesMatch('kitsada(ช่าง)', 'kitsada (ช่าง)')).toBe(true)
  })

  it('extracts metadata embedded in problem description', () => {
    const raw = '<!--PROD:{"Design":"D-99","KI":"54321","roll_no":"4","priority":"ด่วนที่สุด","repair_type":"EASY"}-->\nเข็มหักร่องที่ 5'
    const meta = extractRepairMetadata(raw)
    expect(meta.design).toBe('D-99')
    expect(meta.ki).toBe('54321')
    expect(meta.rollNo).toBe('4')
    expect(meta.priority).toBe('ด่วนที่สุด')
    expect(meta.repairType).toBe('EASY')
    expect(meta.cleanProblem).toBe('เข็มหักร่องที่ 5')
  })

  it('builds deep link with openExternalBrowser=1', () => {
    const url = buildPWALineUrl('https://ps-cmms.pages.dev', '/repair/SA-26PF', { req: 'REQ123', step: 'view' })
    expect(url).toContain('https://ps-cmms.pages.dev/repair/SA-26PF')
    expect(url).toContain('openExternalBrowser=1')
    expect(url).toContain('req=REQ123')
    expect(url).toContain('step=view')
  })
})

describe('LINE Server Flex Message Builder', () => {
  it('builds supervisor flex message for EASY repair with direct tech assignment', () => {
    const req = {
      id: 'req-easy-1',
      request_no: 'RR202611-0001',
      cylinder_serial: 'CYL-101',
      machine_mc: 'MC-301M',
      cylinder_location: 'โรงทอ 1',
      problem_description: '<!--PROD:{"Design":"D1","KI":"123","roll_no":"2","priority":"ด่วน"}-->\nเข็มหัก',
      reported_by: 'โอเปอเรเตอร์ A',
      technician_name: 'ช่างหนึ่ง',
      repair_type: 'EASY',
      status: 'APPROVED',
    }
    const flex = buildServerRepairFlexMessage(req, null, 'https://ps-cmms.pages.dev', true)
    expect(flex.type).toBe('flex')
    expect(flex.altText).toContain('เลือกช่างตรง')
    expect(flex.contents.header.contents[0].contents[1].text).toContain('งานง่าย')
    const viewButton = flex.contents.footer.contents[0]
    expect(viewButton.action.uri).toContain('step=view')
    expect(viewButton.action.uri).toContain('openExternalBrowser=1')
  })

  it('builds supervisor flex message for COMPLEX repair awaiting approval', () => {
    const req = {
      id: 'req-cpx-1',
      request_no: 'RR202611-0002',
      cylinder_serial: 'CYL-202',
      machine_mc: 'MC-302',
      problem_description: 'ลูกปืนแตก กระบอกติด',
      reported_by: 'โอเปอเรเตอร์ B',
      repair_type: 'COMPLEX',
      status: 'PENDING',
    }
    const flex = buildServerRepairFlexMessage(req, null, 'https://ps-cmms.pages.dev', false)
    expect(flex.altText).toContain('แจ้งซ่อมใหม่')
    expect(flex.contents.header.contents[0].contents[1].text).toContain('รอรับงานซ่อม')
    const approveButton = flex.contents.footer.contents[0]
    expect(approveButton.action.uri).toContain('step=approve')
  })

  it('builds technician assigned flex message for designated technician', () => {
    const req = {
      id: 'req-assign-1',
      request_no: 'RR202611-0003',
      cylinder_serial: 'CYL-303',
      machine_mc: 'MC-303',
      problem_description: 'เข็มงอ 2 เล่ม',
      technician_name: 'ช.ต๋อง',
      approval_notes: 'ดำเนินการให้เสร็จก่อน 12:00',
    }
    const flex = buildServerTechnicianAssignedFlexMessage(req, 'https://ps-cmms.pages.dev')
    expect(flex.type).toBe('flex')
    expect(flex.altText).toContain('มอบหมายงานซ่อม')
    expect(flex.altText).toContain('ช.ต๋อง')
    const repairButton = flex.contents.footer.contents[0]
    expect(repairButton.action.uri).toContain('step=repair')
  })
})

describe('LINE Dispatch Server Resolution & Push Dispatch', () => {
  let mockFetch
  beforeEach(() => {
    mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ message: 'ok' }),
    })
    globalThis.fetch = mockFetch
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('resolves supervisor IDs from group and individual supervisors', () => {
    const cfg = {
      target_group_id: 'C11111111111111111111111111111111',
      supervisors: [
        { name: 'หัวหน้าA', user_id: 'U22222222222222222222222222222222' },
        { name: 'หัวหน้าB', user_id: 'invalid-id' },
      ],
    }
    const ids = resolveSupervisorLineIdsServer(cfg)
    expect(ids).toContain('C11111111111111111111111111111111')
    expect(ids).toContain('U22222222222222222222222222222222')
    expect(ids).not.toContain('invalid-id')
  })

  it('resolves technician Line ID from appconfigs or users table', async () => {
    const mockDb = {
      prepare: (sql) => ({
        first: async () => {
          if (sql.includes('technicians')) {
            return {
              value: JSON.stringify([
                { Name: 'ช.ต๋อง', Line_ID: 'U33333333333333333333333333333333' },
              ]),
            }
          }
          return null
        },
        all: async () => {
          if (sql.includes('FROM users')) {
            return {
              results: [
                { full_name: 'ช่างหนึ่ง', username: 'tech1', line_user_id: 'U44444444444444444444444444444444' },
              ],
            }
          }
          return { results: [] }
        },
      }),
    }

    const tech1Id = await resolveTechnicianLineIdServer(mockDb, {}, 'ช่างหนึ่ง')
    expect(tech1Id).toBe('U44444444444444444444444444444444')

    const techTongId = await resolveTechnicianLineIdServer(mockDb, {}, 'ต๋อง')
    expect(techTongId).toBe('U33333333333333333333333333333333')

    // Verify disambiguation between Kitsada (หนึ่ง) vs kitsada(ช่าง)
    const mockCfgBoth = {
      technicians: [
        { name: 'Kitsada (หนึ่ง)', user_id: 'U66f2b207af94e739c10a3cf937af2965' },
        { name: 'kitsada(ช่าง)', user_id: 'Uc25ed474096368484a90164c4403c98d' },
      ],
    }
    const resolvedTech = await resolveTechnicianLineIdServer(mockDb, mockCfgBoth, 'kitsada(ช่าง)')
    expect(resolvedTech).toBe('Uc25ed474096368484a90164c4403c98d')

    const resolvedSup = await resolveTechnicianLineIdServer(mockDb, mockCfgBoth, 'Kitsada (หนึ่ง)')
    expect(resolvedSup).toBe('U66f2b207af94e739c10a3cf937af2965')
  })

  it('dispatches new EASY repair directly to designated technician only (1 target)', async () => {
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_new_request: true,
                  channel_access_token: 'valid-test-token-123',
                  target_group_id: 'C99999999999999999999999999999999',
                  supervisors: [
                    { name: 'หัวหน้างาน', user_id: 'U88888888888888888888888888888888' },
                  ],
                  technicians: [
                    { name: 'ช่างหนึ่ง', user_id: 'U11111111111111111111111111111111' },
                  ],
              }),
            }
          }
          return null
        },
        all: async () => ({ results: [] }),
        }
        return stmt
      },
    }

    const repairRecord = {
      id: 'rep-001',
      request_no: 'RR202611-0010',
      cylinder_serial: 'CYL-55',
      machine_mc: 'MC-10',
      problem_description: 'เข็มหัก',
      reported_by: 'ผู้แจ้งซ่อม',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'new_repair', repairRecord)
    expect(result.ok).toBe(true)
    expect(result.sent.supervisors).toBe(0)
    expect(result.sent.technician).toBe(1)

    // Verify fetch calls: only 1 push to designated technician
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const callBody = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(callBody.to).toBe('U11111111111111111111111111111111')
    expect(callBody.messages[0].altText).toContain('⚡ แจ้งซ่อมทั่วไป (เลือกช่างตรง)')
    const footerButtons = callBody.messages[0].contents.footer.contents
    expect(footerButtons[0].action.label).toContain('⚙️ แตะเพื่อบันทึกผลการซ่อม (PWA)')
    expect(footerButtons[0].action.uri).toContain('step=repair')
    expect(footerButtons[1].action.label).toContain('👀 เปิดดูสถานะงานซ่อม PWA')
    expect(footerButtons[1].action.uri).toContain('step=view')
  })

  it('dispatches COMPLEX repair to supervisor personal LINE only (1 target, 0 to tech)', async () => {
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_new_request: true,
                  channel_access_token: 'valid-test-token-123',
                  target_group_id: 'C99999999999999999999999999999999',
                  supervisors: [{ name: 'กฤษดา', user_id: 'U66f2b207af94e739c10a3cf937af2965' }],
                }),
              }
            }
            return null
          },
          all: async () => ({ results: [] }),
        }
        return stmt
      },
    }

    const repairRecord = {
      id: 'rep-cpx',
      request_no: 'RR202611-0011',
      cylinder_serial: 'CYL-66',
      machine_mc: 'MC-20',
      problem_description: 'มอเตอร์ไหม้',
      reported_by: 'หัวหน้ากะ',
      repair_type: 'COMPLEX',
      status: 'PENDING',
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'new_repair', repairRecord)
    expect(result.ok).toBe(true)
    expect(result.sent.supervisors).toBe(1)
    expect(result.sent.technician).toBe(0)

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const callBody = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(callBody.to).toBe('U66f2b207af94e739c10a3cf937af2965')
    expect(callBody.messages[0].altText).toContain('🚨 แจ้งซ่อมใหม่')
    const footerButtons = callBody.messages[0].contents.footer.contents
    expect(footerButtons[0].action.label).toContain('✍️ แตะเพื่ออนุมัติ & มอบหมายงาน')
    expect(footerButtons[0].action.uri).toContain('step=approve')
  })

  it('dispatches approval event to designated technician', async () => {
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_approve: true,
                  channel_access_token: 'valid-test-token-123',
                  technicians: [{ name: 'ช่างต๋อง', user_id: 'U55555555555555555555555555555555' }],
                }),
              }
            }
            return null
          },
          all: async () => ({ results: [] }),
        }
        return stmt
      },
    }

    const approvedRecord = {
      id: 'rep-cpx',
      request_no: 'RR202611-0011',
      cylinder_serial: 'CYL-66',
      machine_mc: 'MC-20',
      technician_name: 'ช่างต๋อง',
      status: 'APPROVED',
      approval_notes: 'จัดซื้อเตรียมอะไหล่ให้แล้ว',
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'approve', approvedRecord)
    expect(result.ok).toBe(true)
    expect(result.sent.technician).toBe(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const callBody = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(callBody.to).toBe('U55555555555555555555555555555555')
  })

  it('gracefully skips when LINE notifications are disabled', async () => {
    const mockDb = {
      prepare: () => ({
        first: async () => ({
          value: JSON.stringify({ is_enabled: false }),
        }),
      }),
    }
    const result = await dispatchServerRepairNotification(mockDb, {}, 'new_repair', { id: 'r1' })
    expect(result.skipped).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('builds server PM flex message and dispatches to supervisor personal LINE ID', async () => {
    const pmRecord = {
      doc_no: 'CS-S-20260518-001',
      mc: 'SA-26PF',
      serial: 'A1930033',
      mechanic: 'ช.หนึ่ง',
      status: 'ผ่าน',
      needle_cond: 'สึกหรอปานกลาง',
      doc_date: '18/09/2026',
    }

    const flex = buildServerPMFlexMessage(pmRecord, 'https://cmms.factory.com')
    expect(Array.isArray(flex)).toBe(true)
    expect(flex[0].type).toBe('flex')
    expect(flex[0].altText).toContain('ผลตรวจเช็คศูนย์เข็ม: SA-26PF')
    expect(flex[0].contents.footer.contents[0].action.uri).toContain('tab=center_check')

    const mockDb = {
      prepare: () => {
        const stmt = {
          bind: () => stmt,
          run: async () => ({ meta: { changes: 1 } }),
          first: async () => ({
            value: JSON.stringify({
              channel_access_token: 'valid-line-token',
              supervisors: [{ name: 'หัวหน้างาน', user_id: 'U66f2b207af94e739c10a3cf937af2965' }],
            }),
          }),
        }
        return stmt
      },
    }

    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{}',
    })

    const res = await dispatchServerPMNotification(mockDb, {}, pmRecord)
    expect(res.ok).toBe(true)
    expect(res.sent_to).toBe('U66f2b207af94e739c10a3cf937af2965')
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('A19: fails closed without sending LINE push when D1 notification claim throws', async () => {
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => (sql.includes('line_settings') ? {
            value: JSON.stringify({
              is_enabled: true,
              notify_on_new_request: true,
              channel_access_token: 'valid-test-token-123',
              supervisors: [{ name: 'หัวหน้า', user_id: 'U66f2b207af94e739c10a3cf937af2965' }],
            }),
          } : null),
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('INSERT OR IGNORE INTO appconfigs')) {
              throw new Error('D1 temporarily unavailable')
            }
            return { meta: { changes: 1 } }
          },
        }
        return stmt
      },
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'new_repair', {
      id: 'rep-a19',
      request_no: 'RR202612-0019',
      repair_type: 'COMPLEX',
      status: 'PENDING',
    })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.already_sent).not.toBe(true)
    expect(result.error).toBeTruthy()
  })

  it('A19 round4: propagates per-target claim DB error as failure instead of already_sent', async () => {
    let claimCount = 0
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => (sql.includes('line_settings') ? {
            value: JSON.stringify({
              is_enabled: true,
              notify_on_new_request: true,
              channel_access_token: 'valid-test-token-123',
              supervisors: [{ name: 'หัวหน้า', user_id: 'U66f2b207af94e739c10a3cf937af2965' }],
            }),
          } : null),
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('INSERT OR IGNORE INTO appconfigs')) {
              claimCount += 1
              // Event-level claim succeeds; target-level claim throws.
              if (claimCount >= 2) throw new Error('target claim D1 error')
            }
            return { meta: { changes: 1 } }
          },
        }
        return stmt
      },
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'new_repair', {
      id: 'rep-a19-target',
      request_no: 'RR202612-0020',
      repair_type: 'COMPLEX',
      status: 'PENDING',
    })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.already_sent).not.toBe(true)
  })
})

describe('LINE dispatch Mode 1 ok status reflects delivery failures (A-08)', () => {
  let mockFetch
  beforeEach(() => {
    mockFetch = vi.fn()
    globalThis.fetch = mockFetch
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const makeDb = (lineSettings) => ({
    prepare: (sql) => {
      const stmt = {
        bind: () => stmt,
        run: async () => ({ meta: { changes: 1 } }),
        first: async () => (sql.includes('line_settings') ? { value: JSON.stringify(lineSettings) } : null),
        all: async () => ({ results: [] }),
      }
      return stmt
    },
  })

  it('returns ok:false when a Messaging API push fails', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => JSON.stringify({ message: 'push failed' }),
    })
    const db = makeDb({
      is_enabled: true,
      notify_on_new_request: true,
      channel_access_token: 'valid-test-token-123',
      technicians: [{ name: 'ช่างหนึ่ง', user_id: 'U11111111111111111111111111111111' }],
    })
    const result = await dispatchServerRepairNotification(db, {}, 'new_repair', {
      id: 'rep-fail',
      request_no: 'RR202612-0001',
      cylinder_serial: 'CYL-1',
      machine_mc: 'MC-1',
      problem_description: 'เข็มขาด',
      reported_by: 'ผู้แจ้ง',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })
    expect(result.sent.technician).toBe(0)
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.ok).toBe(false)
  })

  it('returns ok:false when no recipient LINE ID is found', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' })
    const db = makeDb({
      is_enabled: true,
      notify_on_new_request: true,
      channel_access_token: 'valid-test-token-123',
      technicians: [],
      supervisors: [],
    })
    const result = await dispatchServerRepairNotification(db, {}, 'new_repair', {
      id: 'rep-norecipient',
      request_no: 'RR202612-0002',
      cylinder_serial: 'CYL-2',
      machine_mc: 'MC-2',
      problem_description: 'เข็มขาด',
      reported_by: 'ผู้แจ้ง',
      repair_type: 'EASY',
      status: 'APPROVED',
      technician_name: 'ช่างไม่มีไลน์',
    })
    expect(result.sent.technician).toBe(0)
    expect(result.sent.supervisors).toBe(0)
    expect(result.ok).toBe(false)
    expect(result.skipped).toBe(true)
  })

  it('marks event-disabled dispatch as skipped so callers return HTTP 200', async () => {
    const db = makeDb({
      is_enabled: true,
      notify_on_new_request: false,
      channel_access_token: 'valid-test-token-123',
      supervisors: [{ name: 'หัวหน้า', user_id: 'U22222222222222222222222222222222' }],
    })
    const result = await dispatchServerRepairNotification(db, {}, 'new_repair', {
      id: 'rep-skip',
      request_no: 'RR202612-0003',
      cylinder_serial: 'CYL-3',
      machine_mc: 'MC-3',
      problem_description: 'เข็มขาด',
      repair_type: 'COMPLEX',
      status: 'PENDING',
    })
    expect(result.ok).toBe(false)
    expect(result.skipped).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('C8/B14 round7: prefers live technicians registry Line_ID over stale cfg.technicians', async () => {
    const staleId = 'U11111111111111111111111111111111'
    const freshId = 'U99999999999999999999999999999999'
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_approve: true,
                  channel_access_token: 'valid-test-token-123',
                  technicians: [{ name: 'ช่างหนึ่ง', user_id: staleId }],
                }),
              }
            }
            if (sql.includes("key = 'technicians'")) {
              return {
                value: JSON.stringify([{ Name: 'ช่างหนึ่ง', Line_ID: freshId }]),
              }
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return stmt
      },
    }
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' })

    const result = await dispatchServerRepairNotification(mockDb, {}, 'approve', {
      id: 'rep-b14-line',
      request_no: 'RR202612-0014',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })
    expect(result.ok).toBe(true)
    expect(result.sent.technician).toBe(1)
    const sentBodies = mockFetch.mock.calls.map((c) => c[1]?.body || '')
    expect(sentBodies.some((b) => b.includes(freshId))).toBe(true)
    expect(sentBodies.some((b) => b.includes(staleId))).toBe(false)
  })

  it('B17 round8: falls back to legacy cfg.technicians when live registry entry has blank Line_ID (seed TECH-006 ช.หนึ่ง)', async () => {
    const legacyId = 'Uc25ed474096368484a90164c4403c98d'
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_approve: true,
                  channel_access_token: 'valid-test-token-123',
                  technicians: [{ name: 'ช.หนึ่ง', user_id: legacyId }],
                }),
              }
            }
            if (sql.includes("key = 'technicians'")) {
              return {
                value: JSON.stringify([{ Name: 'ช.หนึ่ง', Line_ID: '' }]),
              }
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return stmt
      },
    }
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '{}' })

    const result = await dispatchServerRepairNotification(mockDb, {}, 'approve', {
      id: 'rep-b17-legacy',
      request_no: 'RR202612-0017',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช.หนึ่ง',
    })
    expect(result.ok).toBe(true)
    expect(result.sent.technician).toBe(1)
    const sentBodies = mockFetch.mock.calls.map((c) => c[1]?.body || '')
    expect(sentBodies.some((b) => b.includes(legacyId))).toBe(true)
  })

  it('B18 round9: does not fall back to stale cfg.technicians when Line_ID_Cleared tombstone is true', async () => {
    const staleId = 'U11111111111111111111111111111111'
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_approve: true,
                  channel_access_token: 'valid-test-token-123',
                  technicians: [{ name: 'ช่างหนึ่ง', user_id: staleId }],
                }),
              }
            }
            if (sql.includes("key = 'technicians'")) {
              return {
                value: JSON.stringify([{ Name: 'ช่างหนึ่ง', Line_ID: '', Line_ID_Cleared: true }]),
              }
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return stmt
      },
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'approve', {
      id: 'rep-b18-cleared',
      request_no: 'RR202612-0018',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })
    expect(result.sent.technician).toBe(0)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('B18.1: skips dbUsers fallback when Line_ID_Cleared tombstone is true', async () => {
    const userLineId = 'U77777777777777777777777777777777'
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_approve: true,
                  channel_access_token: 'valid-test-token-123',
                  technicians: [],
                }),
              }
            }
            if (sql.includes("key = 'technicians'")) {
              return {
                value: JSON.stringify([{ Name: 'ช่างหนึ่ง', Line_ID: '', Line_ID_Cleared: true }]),
              }
            }
            return null
          },
          all: async () => ({
            results: sql.includes('FROM users')
              ? [{ id: 'u1', username: 'tech1', full_name: 'ช่างหนึ่ง', line_display_name: 'Tech 1', line_user_id: userLineId }]
              : [],
          }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return stmt
      },
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'approve', {
      id: 'rep-b18-dbusers',
      request_no: 'RR202612-0019',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })
    expect(result.sent.technician).toBe(0)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('B18 (fuzzy 2a): skips fuzzy dbTechs match when exact row has Line_ID_Cleared tombstone', async () => {
    const otherLineId = 'U66666666666666666666666666666666'
    const mockDb = {
      prepare: (sql) => {
        const stmt = {
          bind: () => stmt,
          first: async () => {
            if (sql.includes('line_settings')) {
              return {
                value: JSON.stringify({
                  is_enabled: true,
                  notify_on_approve: true,
                  channel_access_token: 'valid-test-token-123',
                  technicians: [],
                }),
              }
            }
            if (sql.includes("key = 'technicians'")) {
              return {
                value: JSON.stringify([
                  { Name: 'ช่างหนึ่ง', Line_ID: '', Line_ID_Cleared: true },
                  { Name: 'ช.หนึ่ง', Line_ID: otherLineId },
                ]),
              }
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return stmt
      },
    }

    const result = await dispatchServerRepairNotification(mockDb, {}, 'approve', {
      id: 'rep-b18-fuzzy-2a',
      request_no: 'RR202612-0020',
      repair_type: 'COMPLEX',
      status: 'APPROVED',
      technician_name: 'ช่างหนึ่ง',
    })
    expect(result.sent.technician).toBe(0)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('truncates Flex altText to <= 400 chars when problem_description is very long (400-4000 chars)', () => {
    const longProblem = 'เข็มหักกระบอกติด'.repeat(80) // > 1200 chars
    const flex = buildServerRepairFlexMessage({
      request_no: 'RR202612-9999',
      machine_mc: 'MC-301',
      cylinder_serial: 'SN-1234',
      problem_description: longProblem,
      reported_by: 'Tester',
    })
    expect(flex.altText.length).toBeLessThanOrEqual(400)
    expect(flex.altText).toContain('MC-301')
  })

  it('truncates technician assigned Flex altText to <= 400 chars when fields are very long', () => {
    const longTech = 'ช.ต๋อง '.repeat(100)
    const flex = buildServerTechnicianAssignedFlexMessage({
      request_no: 'RR202612-9998',
      machine_mc: 'MC-302',
      cylinder_serial: 'SN-5678',
      technician_name: longTech,
    })
    expect(flex.altText.length).toBeLessThanOrEqual(400)
    expect(flex.altText).toContain('MC-302')
  })
})
