import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet, onRequestPost } from './public-action.js'

const ORIGIN = 'https://cmms.example'

function createMockDb({ repair = null, spare = null, needleSets = [], lineSettings = null, trackNeedleConfig = null, rateCount = 1 } = {}) {
  const state = {
    repair: repair ? { ...repair } : null,
    spare: spare ? { ...spare } : null,
    needleSets: needleSets.map((s) => ({ ...s })),
    logs: [],
  }

  const makeStmt = (sql, args = []) => ({
    bind: (...b) => makeStmt(sql, b),
    first: async () => {
      if (sql.includes('FROM rate_limits')) {
        return { count: rateCount, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
      }
      if (sql.includes('INSERT INTO rate_limits')) {
        return { count: rateCount + 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
      }
      if (sql.includes('FROM repair_requests')) {
        return state.repair && (state.repair.id === args[0] || state.repair.request_no === args[1])
          ? { ...state.repair }
          : null
      }
      if (sql.includes('FROM spare_needle_requests')) {
        return state.spare && (state.spare.id === args[0] || state.spare.request_no === args[1])
          ? { ...state.spare }
          : null
      }
      if (sql.includes('FROM needle_sets')) {
        return state.needleSets.find((s) => s.id === args[0] || s.Set_ID === args[1]) || null
      }
      if (sql.includes('FROM appconfigs')) {
        if (sql.includes('line_settings') || args[0] === 'line_settings') {
          return lineSettings ? { value: JSON.stringify(lineSettings) } : null
        }
        if (sql.includes('track_needle_config') || args[0] === 'track_needle_config') {
          return trackNeedleConfig ? { value: JSON.stringify(trackNeedleConfig) } : null
        }
      }
      return null
    },
    all: async () => {
      if (sql.includes('FROM needle_sets')) {
        return { results: state.needleSets.filter((s) => Number(s.Quantity || 0) > 0) }
      }
      return { results: [] }
    },
    run: async () => {
      if (sql.startsWith('UPDATE repair_requests') && sql.includes("status = 'APPROVED'")) {
        if (!state.repair || state.repair.id !== args[5] || String(state.repair.status || '').toUpperCase() !== 'PENDING') {
          return { meta: { changes: 0 } }
        }
        state.repair = {
          ...state.repair,
          status: 'APPROVED',
          technician_name: args[0],
          approval_notes: args[1],
          approved_by: args[2],
          approved_at: args[3],
          updated_at: args[4],
        }
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('UPDATE repair_requests') && sql.includes("status = 'REJECTED'")) {
        if (!state.repair || state.repair.id !== args[5] || String(state.repair.status || '').toUpperCase() !== 'PENDING') {
          return { meta: { changes: 0 } }
        }
        state.repair = {
          ...state.repair,
          status: 'REJECTED',
          technician_name: args[0],
          approval_notes: args[1],
          approved_by: args[2],
          approved_at: args[3],
          updated_at: args[4],
        }
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('UPDATE repair_requests') && sql.includes("status = 'COMPLETED'")) {
        const allowed = args.slice(6)
        if (!state.repair || state.repair.id !== args[5] || !allowed.includes(String(state.repair.status || '').toUpperCase())) {
          return { meta: { changes: 0 } }
        }
        state.repair = {
          ...state.repair,
          status: 'COMPLETED',
          repair_details: args[0],
          parts_used: args[1],
          completed_by: args[2],
          completed_at: args[3],
          updated_at: args[4],
        }
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('UPDATE needle_sets') && sql.includes('Quantity = Quantity - ?')) {
        const target = state.needleSets.find((s) => s.id === args[2])
        if (!target || Number(target.Quantity || 0) < Number(args[3])) {
          return { meta: { changes: 0 } }
        }
        target.Quantity -= Number(args[0])
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('UPDATE needle_sets') && sql.includes('Quantity = Quantity + ?')) {
        const target = state.needleSets.find((s) => s.id === args[2])
        if (target) target.Quantity += Number(args[0])
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('UPDATE spare_needle_requests') && sql.includes("status = 'PREPARED'")) {
        if (!state.spare || state.spare.id !== args[5] || String(state.spare.status || '').toUpperCase() !== 'PENDING') {
          return { meta: { changes: 0 } }
        }
        state.spare = {
          ...state.spare,
          status: 'PREPARED',
          issued_items: args[0],
          issuer_name: args[1],
          issuer_comment: args[2],
          prepared_at: args[3],
          updated_at: args[4],
        }
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('UPDATE spare_needle_requests') && sql.includes("status = 'COMPLETED'")) {
        if (!state.spare || state.spare.id !== args[2] || String(state.spare.status || '').toUpperCase() !== 'PREPARED') {
          return { meta: { changes: 0 } }
        }
        state.spare = {
          ...state.spare,
          status: 'COMPLETED',
          acknowledged_at: args[0],
          updated_at: args[1],
        }
        return { meta: { changes: 1 } }
      }
      if (sql.startsWith('INSERT INTO needle_history_logs')) {
        state.logs.push({ sql, args })
        return { meta: { changes: 1 } }
      }
      return { meta: { changes: 1 } }
    },
  })

  return {
    state,
    prepare: (sql) => makeStmt(sql),
  }
}

describe('functions/api/public-action.js (ADR-0018)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads minimized repair and spare records without login and returns 404 when missing', async () => {
    const db = createMockDb({
      repair: { id: 'rr-1', request_no: 'RR-1', status: 'PENDING', machine_mc: 'MC-1', secret_field: 'hide' },
      spare: {
        id: 'snr-1',
        request_no: 'SNR-1',
        status: 'PENDING',
        machine_mc: 'MC-2',
        tracks_requested: JSON.stringify({ dial: { t1: 10 }, cylinder: { t2: 20 } }),
        issued_items: JSON.stringify([{ setId: 'SET-1', quantity: 5 }]),
      },
      needleSets: [{ id: 'ns-1', Set_ID: 'SET-1', Quantity: 100, Grade: 'B' }],
    })

    const resMissing = await onRequestGet({
      request: new Request(`${ORIGIN}/api/public-action?kind=repair&id=nope`),
      env: { DB: db },
    })
    expect(resMissing.status).toBe(404)

    const resRepair = await onRequestGet({
      request: new Request(`${ORIGIN}/api/public-action?kind=repair&id=rr-1`),
      env: { DB: db },
    })
    expect(resRepair.status).toBe(200)
    const repairJson = await resRepair.json()
    expect(repairJson.data.id).toBe('rr-1')
    expect(repairJson.data.secret_field).toBeUndefined()

    const resSpare = await onRequestGet({
      request: new Request(`${ORIGIN}/api/public-action?kind=spare&id=snr-1`),
      env: { DB: db },
    })
    expect(resSpare.status).toBe(200)
    const spareJson = await resSpare.json()
    expect(spareJson.data.id).toBe('snr-1')
    expect(spareJson.data.tracks_requested).toEqual({ dial: { t1: 10 }, cylinder: { t2: 20 } })
    expect(spareJson.data.issued_items).toEqual([{ setId: 'SET-1', quantity: 5 }])
    expect(spareJson.needleSets).toHaveLength(1)
  })

  it('requires actorName and enforces one-way atomic transitions for repair_approve and repair_complete', async () => {
    const db = createMockDb({
      repair: { id: 'rr-1', request_no: 'RR-1', status: 'PENDING', machine_mc: 'MC-1' },
    })
    const post = (body) =>
      onRequestPost({
        request: new Request(`${ORIGIN}/api/public-action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify(body),
        }),
        env: { DB: db },
      })

    // Missing actorName on repair_complete -> 400
    expect((await post({ action: 'repair_complete', id: 'rr-1', repairDetails: 'เปลี่ยนเข็ม' })).status).toBe(400)

    // Valid approve -> 200 and tags public_link
    const appRes = await post({ action: 'repair_approve', id: 'rr-1', actorName: 'หัวหน้าเอ', technicianName: 'ช่างก', approvalNotes: 'ด่วน' })
    expect(appRes.status).toBe(200)
    const appJson = await appRes.json()
    expect(appJson.data.status).toBe('APPROVED')
    expect(appJson.data.approved_by).toBe('หัวหน้าเอ (public_link)')

    // Duplicate approve -> 409
    expect((await post({ action: 'repair_approve', id: 'rr-1', actorName: 'หัวหน้าเอ', technicianName: 'ช่างข' })).status).toBe(409)

    // Valid complete -> 200
    const compRes = await post({ action: 'repair_complete', id: 'rr-1', actorName: 'ช่างก', repairDetails: 'เปลี่ยนเข็ม', partsUsed: 'NDL-1' })
    expect(compRes.status).toBe(200)
    expect((await compRes.json()).data.completed_by).toBe('ช่างก (public_link)')

    // Duplicate complete -> 409
    expect((await post({ action: 'repair_complete', id: 'rr-1', actorName: 'ช่างก', repairDetails: 'ซ้ำ' })).status).toBe(409)
  })

  it('deducts needle_sets stock atomically on spare_prepare, rolls back on insufficient stock, and completes on spare_ack', async () => {
    const db = createMockDb({
      spare: { id: 'snr-1', request_no: 'SNR-1', status: 'PENDING', machine_mc: 'MC-2' },
      needleSets: [
        { id: 'ns-1', Set_ID: 'SET-1', Quantity: 10, Grade: 'B' },
        { id: 'ns-2', Set_ID: 'SET-2', Quantity: 2, Grade: 'B' },
      ],
    })
    const post = (body) =>
      onRequestPost({
        request: new Request(`${ORIGIN}/api/public-action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify(body),
        }),
        env: { DB: db },
      })

    // Missing setId on 2nd item -> 409 and rolls back 1st deduction (BH-2)
    const missingSetRes = await post({
      action: 'spare_prepare',
      id: 'snr-1',
      actorName: 'สโตร์บี',
      issuedItems: [
        { setId: 'SET-1', quantity: 5, grade: 'B' },
        { setId: 'SET-MISSING', quantity: 1, grade: 'B' },
      ],
    })
    expect(missingSetRes.status).toBe(409)
    expect(db.state.needleSets[0].Quantity).toBe(10)
    expect(db.state.spare.status).toBe('PENDING')

    // Insufficient stock on 2nd item -> 409 and rolls back 1st deduction
    const badRes = await post({
      action: 'spare_prepare',
      id: 'snr-1',
      actorName: 'สโตร์บี',
      issuedItems: [
        { setId: 'SET-1', quantity: 5, grade: 'B' },
        { setId: 'SET-2', quantity: 99, grade: 'B' },
      ],
    })
    expect(badRes.status).toBe(409)
    expect(db.state.needleSets[0].Quantity).toBe(10)
    expect(db.state.spare.status).toBe('PENDING')

    // Valid prepare -> 200, deducts stock, logs history
    const okPrep = await post({
      action: 'spare_prepare',
      id: 'snr-1',
      actorName: 'สโตร์บี',
      issuedItems: [{ setId: 'SET-1', quantity: 4, grade: 'B' }],
      issuerComment: 'พร้อมจ่าย',
    })
    expect(okPrep.status).toBe(200)
    expect(db.state.needleSets[0].Quantity).toBe(6)
    expect(db.state.spare.status).toBe('PREPARED')
    expect(db.state.spare.issuer_name).toBe('สโตร์บี (public_link)')
    expect(db.state.logs).toHaveLength(1)
    expect(db.state.logs[0].sql).toContain("'ISSUE_SPARE'")
    expect(db.state.logs[0].sql).toContain("'SPARE'")
    expect(db.state.logs[0].sql).not.toContain("'SPARE_REQUEST'")

    // Duplicate prepare -> 409
    expect((await post({
      action: 'spare_prepare',
      id: 'snr-1',
      actorName: 'สโตร์บี',
      issuedItems: [{ setId: 'SET-1', quantity: 1, grade: 'B' }],
    })).status).toBe(409)

    // Valid ack -> 200
    const ackRes = await post({ action: 'spare_ack', id: 'snr-1', actorName: 'ช่างก' })
    expect(ackRes.status).toBe(200)
    expect(db.state.spare.status).toBe('COMPLETED')
  })

  it('allows repair_approve, repair_reject, and spare_prepare without actorName using configured LINE names and skips needle_sets for TRACK_AUTO', async () => {
    const db = createMockDb({
      repair: { id: 'rr-2', request_no: 'RR-2', status: 'PENDING', machine_mc: 'MC-1' },
      spare: { id: 'snr-2', request_no: 'SNR-2', status: 'PENDING', machine_mc: 'MC-2' },
      lineSettings: {
        supervisors: [{ name: 'หัวหน้าสมชาย', user_id: 'U111' }],
        needle_keepers: [{ name: 'สโตร์สมหญิง', user_id: 'U222' }],
      },
      trackNeedleConfig: { rules: [{ id: 'r1', gauge: '28', cyl_t1: 'VO-LS' }] },
    })
    const post = (body) =>
      onRequestPost({
        request: new Request(`${ORIGIN}/api/public-action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify(body),
        }),
        env: { DB: db },
      })

    // GET spare returns trackNeedleConfig for public prepare
    const getSpareRes = await onRequestGet({
      request: new Request(`${ORIGIN}/api/public-action?kind=spare&id=snr-2`),
      env: { DB: db },
    })
    expect(getSpareRes.status).toBe(200)
    const getSpareJson = await getSpareRes.json()
    expect(getSpareJson.trackNeedleConfig?.rules).toHaveLength(1)

    // repair_reject works without actorName and resolves supervisor name
    const rejRes = await post({ action: 'repair_reject', id: 'rr-2', approvalNotes: 'แจ้งผิดเครื่อง' })
    expect(rejRes.status).toBe(200)
    const rejJson = await rejRes.json()
    expect(rejJson.data.status).toBe('REJECTED')
    expect(rejJson.data.approved_by).toBe('หัวหน้าสมชาย (public_link)')

    // duplicate reject -> 409
    expect((await post({ action: 'repair_reject', id: 'rr-2' })).status).toBe(409)

    // spare_prepare works without actorName, resolves needle_keeper name, skips TRACK_AUTO needle_sets lookup, logs history
    const prepRes = await post({
      action: 'spare_prepare',
      id: 'snr-2',
      issuedItems: [{ setId: 'TRACK_AUTO', sourceType: 'TRACK_AUTO', isTrackAuto: true, trackLabel: 'Cyl T1', needleCode: 'VO-LS', quantity: 10, grade: 'เกรด B' }],
    })
    expect(prepRes.status).toBe(200)
    const prepJson = await prepRes.json()
    expect(prepJson.data.status).toBe('PREPARED')
    expect(prepJson.data.issuer_name).toBe('สโตร์สมหญิง (public_link)')
    expect(db.state.logs).toHaveLength(1)
  })

  it('returns minimized free and busy technician availability on GET ?kind=repair (no PII)', async () => {
    const db = {
      prepare: (sql) => {
        const makeStmt = (args = []) => ({
          bind: (...b) => makeStmt(b),
          first: async () => {
            if (sql.includes('FROM rate_limits')) return { count: 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            if (sql.includes('INSERT INTO rate_limits')) return { count: 2, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            if (sql.includes('FROM repair_requests')) return { id: 'rr-curr', request_no: 'RR-CURR', status: 'PENDING', machine_mc: 'DP-345W' }
            if (sql.includes('FROM appconfigs') && args[0] === 'technicians') {
              return {
                value: JSON.stringify([
                  { Name: 'ช่างว่าง', Status: 'active', Phone: '0891111111', Line_ID: 'U-secret' },
                  { Name: 'ช่างติดงาน', Status: 'active', Phone: '0892222222' },
                  { Name: 'ช่างลาออก', Status: 'inactive' },
                ]),
              }
            }
            return null
          },
          all: async () => {
            if (sql.includes('FROM workorders')) {
              return { results: [{ id: 'wo-1', WO_ID: 'WO-100', MC: 'MC-99', Tech: 'ช่างติดงาน', Status: 'IN_PROGRESS' }] }
            }
            if (sql.includes('FROM repair_requests')) {
              return { results: [] }
            }
            return { results: [] }
          },
          run: async () => ({ meta: { changes: 1 } }),
        })
        return makeStmt()
      },
    }

    const res = await onRequestGet({
      request: new Request(`${ORIGIN}/api/public-action?kind=repair&id=rr-curr`),
      env: { DB: db },
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.technicians).toHaveLength(2)
    expect(json.technicians[0]).toMatchObject({ name: 'ช่างติดงาน', isBusy: true, machineMc: 'MC-99', jobId: 'WO-100', source: 'WORK_ORDER' })
    expect(json.technicians[1]).toMatchObject({ name: 'ช่างว่าง', isBusy: false, machineMc: null })
    expect(JSON.stringify(json.technicians)).not.toContain('0891111111')
    expect(JSON.stringify(json.technicians)).not.toContain('U-secret')
    expect(JSON.stringify(json.technicians)).not.toContain('ช่างลาออก')
  })

  it('BH-1: pauses source workorder/repair as WAITING_TECH when pulling the last technician on public repair_approve', async () => {
    const workorders = [
      { id: 'wo-solo', WO_ID: 'WO-SOLO', MC: 'MC-10', Tech: 'ช่างเอ', Status: 'IN_PROGRESS', Comment: JSON.stringify({ interruption_logs: [] }) },
      { id: 'wo-duo', WO_ID: 'WO-DUO', MC: 'MC-20', Tech: 'ช่างบี, ช่างซี', Status: 'IN_PROGRESS', Comment: JSON.stringify({ interruption_logs: [] }) },
    ]
    const repairs = [
      { id: 'rr-new-1', request_no: 'RR-NEW-1', status: 'PENDING', machine_mc: 'MC-30', problem_description: 'เข็มหัก' },
      { id: 'rr-new-2', request_no: 'RR-NEW-2', status: 'PENDING', machine_mc: 'MC-31', problem_description: 'ด้ายขาด' },
      { id: 'rr-new-3', request_no: 'RR-NEW-3', status: 'PENDING', machine_mc: 'MC-32', problem_description: 'เสียงดัง' },
      { id: 'rr-busy-solo', request_no: 'RR-BUSY', status: 'APPROVED', machine_mc: 'MC-40', technician_name: 'ช่างดี' },
    ]

    const db = {
      prepare: (sql) => {
        const makeStmt = (args = []) => ({
          bind: (...b) => makeStmt(b),
          first: async () => {
            if (sql.includes('FROM rate_limits')) return { count: 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            if (sql.includes('INSERT INTO rate_limits')) return { count: 2, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            if (sql.includes('FROM repair_requests')) {
              return repairs.find((r) => r.id === args[0] || r.request_no === args[1]) || null
            }
            if (sql.includes('FROM workorders')) {
              return workorders.find((w) => w.id === args[0] || w.WO_ID === args[1]) || null
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.startsWith('UPDATE repair_requests') && sql.includes("status = 'APPROVED'")) {
              const target = repairs.find((r) => r.id === args[5])
              if (!target || target.status !== 'PENDING') return { meta: { changes: 0 } }
              target.status = 'APPROVED'
              target.technician_name = args[0]
              return { meta: { changes: 1 } }
            }
            if (sql.startsWith('UPDATE workorders') && sql.includes('SET Status = ?')) {
              const target = workorders.find((w) => w.id === args[4])
              if (!target) return { meta: { changes: 0 } }
              target.Status = args[0]
              target.Tech = args[1]
              target.Comment = args[2]
              target.updated_at = args[3]
              return { meta: { changes: 1 } }
            }
            if (sql.startsWith('UPDATE repair_requests') && sql.includes('SET status = ?, technician_name = ?')) {
              const target = repairs.find((r) => r.id === args[3])
              if (!target) return { meta: { changes: 0 } }
              target.status = args[0]
              target.technician_name = args[1]
              target.updated_at = args[2]
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        })
        return makeStmt()
      },
    }

    const post = (body) =>
      onRequestPost({
        request: new Request(`${ORIGIN}/api/public-action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify(body),
        }),
        env: { DB: db },
      })

    // 1. Pull sole technician from WORK_ORDER -> WAITING_TECH + empty Tech + active interruption log
    const res1 = await post({
      action: 'repair_approve',
      id: 'rr-new-1',
      technicianName: 'ช่างเอ',
      interrupt: { source: 'WORK_ORDER', jobId: 'WO-SOLO', refId: 'wo-solo' },
    })
    expect(res1.status).toBe(200)
    expect(workorders[0].Status).toBe('WAITING_TECH')
    expect(workorders[0].Tech).toBe('')
    const comment0 = JSON.parse(workorders[0].Comment)
    expect(comment0.interruption_logs).toHaveLength(1)
    expect(comment0.interruption_logs[0]).toMatchObject({ is_active: true, no_tech_remaining: true, pulled_techs: ['ช่างเอ'] })

    // 2. Pull 1 of 2 technicians from WORK_ORDER -> stays IN_PROGRESS with remaining technician
    const res2 = await post({
      action: 'repair_approve',
      id: 'rr-new-2',
      technicianName: 'ช่างบี',
      interrupt: { source: 'WORK_ORDER', jobId: 'WO-DUO', refId: 'wo-duo' },
    })
    expect(res2.status).toBe(200)
    expect(workorders[1].Status).toBe('IN_PROGRESS')
    expect(workorders[1].Tech).toBe('ช่างซี')
    const comment1 = JSON.parse(workorders[1].Comment)
    expect(comment1.interruption_logs[0]).toMatchObject({ is_active: true, no_tech_remaining: false, remaining_technicians: ['ช่างซี'] })

    // 3. Pull sole technician from REPAIR_REQUEST -> WAITING_TECH + empty technician_name
    const res3 = await post({
      action: 'repair_approve',
      id: 'rr-new-3',
      technicianName: 'ช่างดี',
      interrupt: { source: 'REPAIR_REQUEST', jobId: 'RR-BUSY', refId: 'rr-busy-solo' },
    })
    expect(res3.status).toBe(200)
    const busyRepair = repairs.find((r) => r.id === 'rr-busy-solo')
    expect(busyRepair.status).toBe('WAITING_TECH')
    expect(busyRepair.technician_name).toBe('')
  })

  it('auto-closes active interruption log on source workorder and returns technician to central pool on repair_complete', async () => {
    const startTime = new Date(Date.now() - 30 * 60_000).toISOString()
    const workorders = [
      {
        id: 'wo-int',
        WO_ID: 'WO-INT',
        MC: 'MC-50',
        Tech: '',
        Status: 'WAITING_TECH',
        Comment: JSON.stringify({
          interruption_logs: [
            {
              id: 'INT-1',
              task_name: '[งานแทรก] DP-344M: แจ้งซ่อม RR-INT-1',
              pulled_techs: ['ช่างเอ'],
              start_time: startTime,
              end_time: null,
              is_active: true,
              target_req_id: 'rr-int-1',
              target_job_type: 'REPAIR',
            },
          ],
        }),
      },
    ]
    const repairs = [
      { id: 'rr-int-1', request_no: 'RR-INT-1', status: 'APPROVED', machine_mc: 'DP-344M', technician_name: 'ช่างเอ' },
    ]
    const db = {
      prepare: (sql) => {
        const makeStmt = (args = []) => ({
          bind: (...b) => makeStmt(b),
          first: async () => {
            if (sql.includes('FROM rate_limits')) return { count: 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            if (sql.includes('INSERT INTO rate_limits')) return { count: 2, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
            if (sql.includes('FROM repair_requests')) {
              return repairs.find((r) => r.id === args[0] || r.request_no === args[1]) || null
            }
            return null
          },
          all: async () => {
            if (sql.includes('FROM workorders')) return { results: workorders.map((w) => ({ ...w })) }
            return { results: [] }
          },
          run: async () => {
            if (sql.startsWith('UPDATE repair_requests') && sql.includes("status = 'COMPLETED'")) {
              const target = repairs.find((r) => r.id === args[5])
              if (!target) return { meta: { changes: 0 } }
              target.status = 'COMPLETED'
              target.completed_by = args[2]
              return { meta: { changes: 1 } }
            }
            if (sql.startsWith('UPDATE workorders') && sql.includes('SET Comment = ?')) {
              const target = workorders.find((w) => w.id === args[2])
              if (!target) return { meta: { changes: 0 } }
              target.Comment = args[0]
              target.updated_at = args[1]
              return { meta: { changes: 1 } }
            }
            return { meta: { changes: 1 } }
          },
        })
        return makeStmt()
      },
    }

    const res = await onRequestPost({
      request: new Request(`${ORIGIN}/api/public-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({
          action: 'repair_complete',
          id: 'rr-int-1',
          actorName: 'ช่างเอ',
          repairDetails: 'เปลี่ยนอะไหล่เสร็จแล้ว',
        }),
      }),
      env: { DB: db },
    })
    expect(res.status).toBe(200)
    const comment = JSON.parse(workorders[0].Comment)
    const closedLog = comment.interruption_logs[0]
    expect(closedLog.is_active).toBe(false)
    expect(closedLog.end_time).toBeTruthy()
    expect(closedLog.duration_minutes).toBeGreaterThanOrEqual(29)
    expect(closedLog.returned_to_pool).toBe(true)
    // Returned to central pool (NOT pushed back into the paused workorder)
    expect(workorders[0].Tech).toBe('')
    expect(workorders[0].Status).toBe('WAITING_TECH')
  })

  it('enforces IP rate limiting (429)', async () => {
    const db = createMockDb({
      repair: { id: 'rr-1', request_no: 'RR-1', status: 'PENDING' },
      rateCount: 999,
    })
    const res = await onRequestGet({
      request: new Request(`${ORIGIN}/api/public-action?kind=repair&id=rr-1`, {
        headers: { 'CF-Connecting-IP': '1.2.3.4' },
      }),
      env: { DB: db },
    })
    expect(res.status).toBe(429)
  })
})
