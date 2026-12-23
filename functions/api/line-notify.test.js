import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { onRequestPost } from './line-notify.js'
import { createAuthToken } from './_auth.js'

function makeRequest(body) {
  return new Request('https://test/api/line-notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
    body: JSON.stringify(body),
  })
}

function makeDb({ repairRow = null, rateCount = 1 } = {}) {
  return {
    prepare: vi.fn((sql) => ({
      bind: vi.fn((...args) => ({
        first: vi.fn(async () => {
          if (sql.includes('FROM rate_limits')) {
            return { count: rateCount, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
          }
          if (sql.includes('INSERT INTO rate_limits')) {
            return { count: rateCount + 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
          }
          if (sql.includes('FROM "repair_requests"')) return repairRow
          if (sql.includes('FROM appconfigs')) return null
          return null
        }),
        all: vi.fn(async () => ({ results: [] })),
        run: vi.fn(async () => ({})),
      })),
    })),
  }
}

describe('functions/api/line-notify.js repair_new public guards', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects a forged repair_complete that does not match a COMPLETED server record', async () => {
    const token = await createAuthToken({ AUTH_SECRET: 'sec' }, { uid: 'u-tech', role: 'technician' })
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (sql.includes('FROM users')) return { role: 'technician', status: 'active' }
            if (sql.includes('FROM "repair_requests"')) return { id: 'rr-real', status: 'PENDING' }
            return null
          }),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({})),
        })),
      })),
    }
    const res = await onRequestPost({
      request: new Request('https://test/api/line-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type: 'repair_complete', request: { id: 'rr-real', status: 'COMPLETED' } }),
      }),
      env: { DB: db, AUTH_SECRET: 'sec' },
    })
    expect(res.status).toBe(400)
  })

  it('rejects unauthenticated repair_new replay when the repair is already COMPLETED or CANCELLED', async () => {
    const db = makeDb({
      repairRow: { id: 'rr-done', request_no: 'RR202612-0001', status: 'COMPLETED', completed_at: '2026-12-01T10:00:00Z' },
    })
    const res = await onRequestPost({
      request: makeRequest({ type: 'repair_new', request: { request_no: 'RR202612-0001' } }),
      env: { DB: db, AUTH_SECRET: 'sec' },
    })
    expect(res.status).toBe(400)
  })

  it('enforces public rate limiting (429) on unauthenticated repair_new requests', async () => {
    const db = makeDb({
      repairRow: { id: 'rr-open', request_no: 'RR202612-0002', status: 'PENDING' },
      rateCount: 999,
    })
    const res = await onRequestPost({
      request: makeRequest({ type: 'repair_new', request: { id: 'rr-open' } }),
      env: { DB: db, AUTH_SECRET: 'sec' },
    })
    expect(res.status).toBe(429)
  })

  it('rejects inactive or viewer-demoted stale JWTs on spare_needle_prepared and repair_new', async () => {
    const envBase = { AUTH_SECRET: 'sec' }
    const staleTechTok = await createAuthToken(envBase, { uid: 'u-demoted', role: 'technician' })
    const makeLiveUserDb = (liveUser) => ({
      prepare: vi.fn((sql) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (sql.includes('FROM users')) return liveUser
            return null
          }),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({})),
        })),
      })),
    })
    const makeAuthedReq = (body) =>
      new Request('https://test/api/line-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staleTechTok}` },
        body: JSON.stringify(body),
      })

    // Inactive user on spare_needle_prepared -> 401
    const resInactiveSpare = await onRequestPost({
      request: makeAuthedReq({ type: 'spare_needle_prepared', request: { id: 's1' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'technician', status: 'inactive' }) },
    })
    expect(resInactiveSpare.status).toBe(401)

    // Viewer-demoted user on spare_needle_prepared -> 403
    const resViewerSpare = await onRequestPost({
      request: makeAuthedReq({ type: 'spare_needle_prepared', request: { id: 's1' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'viewer', status: 'active' }) },
    })
    expect(resViewerSpare.status).toBe(403)

    // Inactive user on repair_new -> 401
    const resInactiveRepair = await onRequestPost({
      request: makeAuthedReq({ type: 'repair_new', request: { machine_mc: 'FAKE-999' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'technician', status: 'inactive' }) },
    })
    expect(resInactiveRepair.status).toBe(401)

    // Viewer-demoted user on repair_new -> 403
    const resViewerRepair = await onRequestPost({
      request: makeAuthedReq({ type: 'repair_new', request: { machine_mc: 'FAKE-999' } }),
      env: { ...envBase, DB: makeLiveUserDb({ role: 'viewer', status: 'active' }) },
    })
    expect(resViewerRepair.status).toBe(403)
  })

  it('allows unauthenticated D1-verified repair_approve and repair_complete with rate limit and status checks', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) })))
    const lineSettings = {
      channel_access_token: 'org-tok',
      supervisors: [{ name: 'หัวหน้า', user_id: 'U22222222222222222222222222222222' }],
      technicians: [{ name: 'ช่างก', user_id: 'U11111111111111111111111111111111' }],
    }
    const makeRepairDb = (repairRow, rateCount = 1) => ({
      prepare: vi.fn((sql) => {
        const first = vi.fn(async () => {
          if (sql.includes('FROM rate_limits')) {
            return { count: rateCount, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
          }
          if (sql.includes('INSERT INTO rate_limits')) {
            return { count: rateCount + 1, window_start: Math.floor(Date.now() / 1000 / 600) * 600 }
          }
          if (sql.includes('FROM "repair_requests"') || sql.includes('FROM repair_requests')) return repairRow
          if (sql.includes('FROM appconfigs')) return { value: JSON.stringify(lineSettings) }
          return null
        })
        const all = vi.fn(async () => ({ results: [] }))
        const run = vi.fn(async () => ({}))
        return { first, all, run, bind: vi.fn(() => ({ first, all, run })) }
      }),
    })

    // Nonexistent -> 404
    const res404 = await onRequestPost({
      request: makeRequest({ type: 'repair_approve', request: { id: 'missing' } }),
      env: { DB: makeRepairDb(null), AUTH_SECRET: 'sec' },
    })
    expect(res404.status).toBe(404)

    // Mismatched status -> 400
    const resBadApprove = await onRequestPost({
      request: makeRequest({ type: 'repair_approve', request: { id: 'rr-pend' } }),
      env: { DB: makeRepairDb({ id: 'rr-pend', status: 'PENDING' }), AUTH_SECRET: 'sec' },
    })
    expect(resBadApprove.status).toBe(400)

    const resBadComplete = await onRequestPost({
      request: makeRequest({ type: 'repair_complete', request: { id: 'rr-app' } }),
      env: { DB: makeRepairDb({ id: 'rr-app', status: 'APPROVED' }), AUTH_SECRET: 'sec' },
    })
    expect(resBadComplete.status).toBe(400)

    // Rate limited -> 429
    const res429 = await onRequestPost({
      request: makeRequest({ type: 'repair_approve', request: { id: 'rr-app' } }),
      env: { DB: makeRepairDb({ id: 'rr-app', status: 'APPROVED', technician_name: 'ช่างก' }, 999), AUTH_SECRET: 'sec' },
    })
    expect(res429.status).toBe(429)

    // Valid unauthenticated repair_approve & repair_complete -> 200
    const resApprove = await onRequestPost({
      request: makeRequest({ type: 'repair_approve', request: { id: 'rr-app' } }),
      env: { DB: makeRepairDb({ id: 'rr-app', request_no: 'RR-APP', status: 'APPROVED', technician_name: 'ช่างก' }), AUTH_SECRET: 'sec' },
    })
    expect(resApprove.status).toBe(200)

    const resComplete = await onRequestPost({
      request: makeRequest({ type: 'repair_complete', request: { id: 'rr-done' } }),
      env: { DB: makeRepairDb({ id: 'rr-done', request_no: 'RR-DONE', status: 'COMPLETED', technician_name: 'ช่างก' }), AUTH_SECRET: 'sec' },
    })
    expect(resComplete.status).toBe(200)
  })
})

// ── Generic relay target allowlist (organization-configured recipients only) ──
const TECH_LINE_ID = 'U11111111111111111111111111111111'
const SUPERVISOR_LINE_ID = 'U22222222222222222222222222222222'
const KEEPER_LINE_ID = 'U33333333333333333333333333333333'
const USERS_TABLE_LINE_ID = 'U44444444444444444444444444444444'
const GROUP_LINE_ID = 'C55555555555555555555555555555555'
const ARBITRARY_LINE_ID = 'U99999999999999999999999999999999'

const LINE_SETTINGS = {
  channel_access_token: 'org-line-token',
  target_group_id: GROUP_LINE_ID,
  supervisors: [{ name: 'หัวหน้า', user_id: SUPERVISOR_LINE_ID }],
  technicians: [{ name: 'หนึ่ง', user_id: TECH_LINE_ID }],
  needle_keepers: [{ name: 'สโตร์', user_id: KEEPER_LINE_ID }],
}

function makeAllowlistDb({
  settings = LINE_SETTINGS,
  liveUser = { role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }) },
  users = [{ line_user_id: USERS_TABLE_LINE_ID }],
  repairRow = null,
  workorderRow = null,
  settingsThrow = false,
} = {}) {
  return {
    prepare: vi.fn((sql) => {
      const first = vi.fn(async () => {
        if (sql.includes('FROM "repair_requests"')) return repairRow
        if (sql.includes('FROM workorders')) return workorderRow
        if (sql.includes('FROM users')) return liveUser
        if (sql.includes('FROM appconfigs')) {
          if (settingsThrow) throw new Error('appconfigs unavailable')
          return settings ? { value: JSON.stringify(settings) } : null
        }
        return null
      })
      const all = vi.fn(async () => {
        if (sql.includes('FROM users')) return { results: users }
        return { results: [] }
      })
      const run = vi.fn(async () => ({}))
      return { first, all, run, bind: vi.fn(() => ({ first, all, run })) }
    }),
  }
}

function genericRequest(body, token) {
  return new Request('https://test/api/line-notify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'CF-Connecting-IP': '1.2.3.4',
    },
    body: JSON.stringify(body),
  })
}

describe('functions/api/line-notify.js generic relay target allowlist', () => {
  let lineFetch

  beforeEach(() => {
    lineFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => '{}',
      json: async () => ({}),
    }))
    vi.stubGlobal('fetch', lineFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('A21 Option 1: blocks non-admin generic flex/messaging/text relays even for allowed org targets', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb() }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const targets = [
      TECH_LINE_ID,
      GROUP_LINE_ID,
      KEEPER_LINE_ID,
      SUPERVISOR_LINE_ID,
      USERS_TABLE_LINE_ID,
    ]

    for (const type of ['flex', 'messaging', 'text']) {
      for (const targetId of targets) {
        const res = await onRequestPost({
          request: genericRequest({ type, targetId, textMessage: 'spoof' }, token),
          env,
        })
        expect(res.status, `${type} -> ${targetId}`).toBe(403)
      }
    }

    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('denies an arbitrary U-target for a technician with 403 and no LINE push', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb() }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'flex', targetId: ARBITRARY_LINE_ID, textMessage: 'spoof' }, token),
      env,
    })

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/Forbidden/)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('denies non-admin pm_report/center_check relays without PM write permission', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb() }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'pm_report', record: { mc: 'FAKE-1', serial: 'X', status: 'PASS' } }, token),
      env,
    })

    expect(res.status).toBe(403)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('rejects authenticated repair_new content that is not backed by a DB row', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb() }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'repair_new', request: { machine_mc: 'FAKE-999', problem_description: 'spoof' } }, token),
      env,
    })

    expect(res.status).toBe(400)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('allows a work-order editor to use the org token only for a validated assignment event', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({
        liveUser: {
          role: 'technician',
          status: 'active',
          permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
        },
        workorderRow: {
          id: 'wo-1',
          WO_ID: 'JOB-1',
          MC: 'DA-301M',
          Tech: 'ช่างเอ',
          Problem: 'มอเตอร์ร้อน',
        },
      }),
      LINE_NOTIFY_TOKEN: 'org-notify-token',
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({
        type: 'notify',
        event: 'workorder_assigned',
        jobId: 'wo-1',
        textMessage: 'spam text from client',
      }, token),
      env,
    })

    expect(res.status).toBe(200)
    expect(lineFetch).toHaveBeenCalledTimes(1)
    const body = decodeURIComponent(lineFetch.mock.calls[0][1].body)
    expect(body).toContain('มอเตอร์ร้อน')
    expect(body).not.toContain('spam text from client')
  })

  it('A-24 regression: org-token assignment relay ignores client-supplied taskName', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({
        liveUser: {
          role: 'technician',
          status: 'active',
          permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
        },
        workorderRow: {
          id: 'wo-1',
          WO_ID: 'JOB-1',
          MC: 'DA-301M',
          Tech: 'ช่างเอ',
          Problem: 'มอเตอร์ร้อน',
        },
      }),
      LINE_NOTIFY_TOKEN: 'org-notify-token',
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })
    const res = await onRequestPost({
      request: genericRequest({
        type: 'notify',
        event: 'interruption_assigned',
        jobId: 'wo-1',
        taskName: 'งานจริง\nข้อความปลอมจาก client',
      }, token),
      env,
    })
    expect(res.status).toBe(200)
    expect(lineFetch).toHaveBeenCalledTimes(1)
    const body = new URLSearchParams(lineFetch.mock.calls[0][1].body).get('message') || ''
    expect(body).not.toContain('ข้อความปลอมจาก client')
  })

  it('rejects a notify event without a known workorder', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({
        liveUser: {
          role: 'technician',
          status: 'active',
          permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
        },
      }),
      LINE_NOTIFY_TOKEN: 'org-notify-token',
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })
    const res = await onRequestPost({
      request: genericRequest({ type: 'notify', event: 'workorder_assigned', jobId: 'missing' }, token),
      env,
    })
    expect(res.status).toBe(404)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('denies non-admin org LINE Notify when no explicit token is supplied', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb(), LINE_NOTIFY_TOKEN: 'org-notify-token' }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'notify', textMessage: 'spam the org room' }, token),
      env,
    })

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/Forbidden/)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('allows an admin to use the organization LINE Notify token', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({ liveUser: { role: 'admin', status: 'active' } }),
      LINE_NOTIFY_TOKEN: 'org-notify-token',
    }
    const token = await createAuthToken(env, { uid: 'u-admin', role: 'admin' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'notify', textMessage: 'แจ้งเตือนผู้ดูแล' }, token),
      env,
    })

    expect(res.status).toBe(200)
    expect(lineFetch).toHaveBeenCalledTimes(1)
    expect(lineFetch.mock.calls[0][0]).toBe('https://notify-api.line.me/api/notify')
    expect(lineFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer org-notify-token')
  })

  it('lets a non-admin use only a LINE Notify token they explicitly supply', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb(), LINE_NOTIFY_TOKEN: 'org-notify-token' }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'notify', notifyToken: 'personal-token', textMessage: 'hi' }, token),
      env,
    })

    expect(res.status).toBe(200)
    expect(lineFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer personal-token')
  })

  it('allows an admin to send to an arbitrary target', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({ liveUser: { role: 'admin', status: 'active' } }),
    }
    const token = await createAuthToken(env, { uid: 'u-admin', role: 'admin' })

    const res = await onRequestPost({
      request: genericRequest(
        { type: 'messaging', targetId: ARBITRARY_LINE_ID, messages: [{ type: 'text', text: 'hi' }] },
        token
      ),
      env,
    })

    expect(res.status).toBe(200)
    expect(JSON.parse(lineFetch.mock.calls[0][1].body).to).toBe(ARBITRARY_LINE_ID)
  })

  it('fails closed when line_settings cannot be read', async () => {
    const env = { AUTH_SECRET: 'sec', DB: makeAllowlistDb({ settingsThrow: true }) }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'text', targetId: TECH_LINE_ID, textMessage: 'hi' }, token),
      env,
    })

    expect(res.status).toBe(403)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('fails closed when the database binding is unavailable', async () => {
    const env = { AUTH_SECRET: 'sec' }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const res = await onRequestPost({
      request: genericRequest({ type: 'text', targetId: TECH_LINE_ID, textMessage: 'hi' }, token),
      env,
    })

    expect(res.status).toBe(403)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('keeps repair record verification before dispatch regardless of the generic allowlist', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({
        repairRow: { id: 'rr-pending', status: 'PENDING' },
        settings: { ...LINE_SETTINGS, is_enabled: false },
      }),
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })

    const denied = await onRequestPost({
      request: genericRequest({ type: 'repair_approve', request: { id: 'rr-pending' } }, token),
      env,
    })
    expect(denied.status).toBe(400)

    env.DB = makeAllowlistDb({
      repairRow: { id: 'rr-done', status: 'COMPLETED' },
      settings: { ...LINE_SETTINGS, is_enabled: false },
    })
    const verified = await onRequestPost({
      request: genericRequest({ type: 'repair_complete', request: { id: 'rr-done' } }, token),
      env,
    })
    expect(verified.status).toBe(200)
    expect((await verified.json()).skipped).toBe(true)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('A-06: denies a non-admin with no work-order write permission from sending arbitrary LINE content', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({ liveUser: { role: 'technician', status: 'active', permissions: '{}' } }),
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })
    const res = await onRequestPost({
      request: genericRequest({ type: 'text', targetId: TECH_LINE_ID, textMessage: 'arbitrary' }, token),
      env,
    })
    expect(res.status).toBe(403)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('A-06: denies a view-only work-order user from arbitrary LINE content', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({ liveUser: { role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view'] }) } }),
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })
    const res = await onRequestPost({
      request: genericRequest({ type: 'flex', targetId: TECH_LINE_ID, textMessage: 'arbitrary' }, token),
      env,
    })
    expect(res.status).toBe(403)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('A-06: denies authenticated repair_new for an existing record when the user lacks work-order write permission', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({
        liveUser: { role: 'technician', status: 'active', permissions: '{}' },
        repairRow: { id: 'rr-1', status: 'PENDING', technician_name: 'ช่างหนึ่ง' },
      }),
    }
    const token = await createAuthToken(env, { uid: 'u-tech', role: 'technician' })
    const res = await onRequestPost({
      request: genericRequest({ type: 'repair_new', request: { id: 'rr-1' } }, token),
      env,
    })
    expect(res.status).toBe(403)
    expect(lineFetch).not.toHaveBeenCalled()
  })

  it('C-04: public repair_new ignores client-supplied body.cylinder and only dispatches the stored repair row', async () => {
    const env = {
      AUTH_SECRET: 'sec',
      DB: makeAllowlistDb({
        repairRow: {
          id: 'rr-open',
          request_no: 'RR202612-0099',
          cylinder_serial: 'REAL-SERIAL',
          machine_mc: 'REAL-MC',
          problem_description: 'เข็มหัก',
          reported_by: 'ผู้แจ้ง',
          status: 'PENDING',
          repair_type: 'COMPLEX',
        },
        settings: {
          ...LINE_SETTINGS,
          channel_access_token: 'org-line-token',
        },
      }),
    }
    const res = await onRequestPost({
      request: makeRequest({
        type: 'repair_new',
        request: { id: 'rr-open' },
        cylinder: {
          Serial_NOW: 'SPOOF-SERIAL',
          NewMC: 'SPOOF-MC',
          Location: 'SPOOF-LOCATION',
          Design: 'SPOOF-DESIGN',
          KI: 'SPOOF-KI',
        },
      }),
      env,
    })

    expect(res.status).toBe(200)
    expect(lineFetch).toHaveBeenCalledTimes(1)
    const payload = JSON.stringify(JSON.parse(lineFetch.mock.calls[0][1].body))
    expect(payload).toContain('REAL-SERIAL')
    expect(payload).not.toContain('SPOOF')
  })
})
