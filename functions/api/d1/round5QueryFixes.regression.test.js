import { describe, it, expect, vi, afterEach } from 'vitest'
import { onRequestPost, canWriteTable, mergeSecretAppConfigValue, projectPublicTechnicians } from './query'
import * as authModule from '../_auth'

function makeRequest(body, token = 'test-token') {
  return new Request('https://test/api/d1/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('round 5 query fixes', () => {
  it('A-20: allows settings managers to write LINE/Telegram/Gemini keys but not admin-only secrets', () => {
    expect(canWriteTable(
      'technician', 'appconfigs', 'upsert', { key: 'line_settings' }, [],
      { settings: ['view', 'edit'] }
    )).toBe(true)
    expect(canWriteTable(
      'technician', 'appconfigs', 'update', { key: 'telegram_settings' }, [],
      { settings: ['view', 'add'] }
    )).toBe(false)
    expect(canWriteTable(
      'technician', 'appconfigs', 'upsert', { key: 'line_settings' }, [],
      { settings: ['view', 'add'] }
    )).toBe(false)
    expect(canWriteTable(
      'technician', 'appconfigs', 'upsert', { key: 'cfg_cloudflare_api_token' }, [],
      { settings: ['view', 'add', 'edit', 'delete'] }
    )).toBe(false)
    expect(canWriteTable(
      'technician', 'appconfigs', 'upsert', { key: 'line_login_session_abc' }, [],
      { settings: ['view', 'add', 'edit', 'delete'] }
    )).toBe(false)
  })

  it('rejects generic writes to auditlogs even for an admin', async () => {
    const db = {
      prepare: () => ({
        bind: () => ({ first: async () => ({ role: 'admin', status: 'active', permissions: {} }), all: async () => ({ results: [] }), run: async () => ({}) }),
      }),
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-admin', role: 'admin' })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'auditlogs',
        action: 'delete',
        filters: [{ column: 'id', op: 'eq', value: 'audit-1' }],
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(403)
  })

  it('rejects a multi-row update that would copy secrets across settings rows', async () => {
    const stored = JSON.stringify({ channel_access_token: 'line-token', channel_secret: 'line-secret' })
    const captured = []
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => { rec.args = args; captured.push(rec); return bound },
          first: async () => ({ role: 'technician', status: 'active', permissions: {} }),
          all: async () => {
            if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
              return { results: [
                { key: 'line_settings', value: stored },
                { key: 'telegram_settings', value: JSON.stringify({ bot_token: 'tg-token' }) },
              ] }
            }
            return { results: [] }
          },
          run: async () => ({}),
        }
        return bound
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      user: 'u-settings', role: 'technician', permissions: { settings: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'in', value: ['line_settings', 'telegram_settings'] }],
        data: { value: JSON.stringify({ channel_secret: '' }) },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(409)
    expect(captured.some((c) => c.sql.startsWith('UPDATE "appconfigs"'))).toBe(false)
  })

  it('A-20: merges redacted secret fields from the stored settings row on non-admin update', async () => {
    const storedValue = JSON.stringify({
      channel_access_token: 'stored-token',
      channel_secret: 'stored-secret',
      notify_token: 'stored-notify',
      admins: ['old'],
    })
    const captured = []
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            captured.push(rec)
            return bound
          },
          first: async () => ({ role: 'technician', status: 'active', permissions: {} }),
          all: async () => {
            if (sql.startsWith('SELECT * FROM "appconfigs"')) {
              return { results: [{ id: 'cfg-line', key: 'line_settings', value: storedValue, updated_at: 'V1' }] }
            }
            if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
              return { results: [{ key: 'line_settings', value: storedValue }] }
            }
            if (sql.startsWith('UPDATE "appconfigs"')) {
              return { results: [{ id: 'cfg-line', key: 'line_settings', value: rec.args[0], updated_at: rec.args[1] }] }
            }
            return { results: [] }
          },
          run: async () => ({}),
        }
        return bound
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      user: 'u-settings',
      role: 'technician',
      permissions: { settings: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'line_settings' }],
        data: { value: JSON.stringify({ channel_access_token: '', channel_secret: '', admins: ['new'] }) },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(200)
    const updateCall = captured.find((c) => c.sql.startsWith('UPDATE "appconfigs"'))
    expect(updateCall).toBeTruthy()
    const written = JSON.parse(updateCall.args[0])
    expect(written.admins).toEqual(['new'])
    expect(written.channel_access_token).toBe('stored-token')
    expect(written.channel_secret).toBe('stored-secret')
    expect(written.notify_token).toBe('stored-notify')
  })

  it('A2 residual: preserves telegram_settings.technician_chat_id on non-admin update', async () => {
    const storedValue = JSON.stringify({
      bot_token: 'stored-tg-token',
      supervisor_chat_id: '100',
      technician_chat_id: '200',
      technicians: [{ name: 'ช่างเดิม', chat_id: '300' }],
      enabled: true,
    })
    const captured = []
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            captured.push(rec)
            return bound
          },
          first: async () => ({ role: 'technician', status: 'active', permissions: { workorders: ['view', 'edit'] } }),
          all: async () => {
            if (sql.startsWith('SELECT * FROM "appconfigs"')) {
              return { results: [{ id: 'cfg-tg', key: 'telegram_settings', value: storedValue, updated_at: 'V1' }] }
            }
            if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
              return { results: [{ key: 'telegram_settings', value: storedValue }] }
            }
            if (sql.startsWith('UPDATE "appconfigs"')) {
              return { results: [{ id: 'cfg-tg', key: 'telegram_settings', value: rec.args[0], updated_at: rec.args[1] }] }
            }
            return { results: [] }
          },
          run: async () => ({}),
        }
        return bound
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      user: 'u-wo',
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'telegram_settings' }],
        data: { value: JSON.stringify({ bot_token: '', supervisor_chat_id: '999', technician_chat_id: '888', technicians: [{ name: 'attacker', chat_id: '999' }], enabled: false }) },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(200)
    const updateCall = captured.find((c) => c.sql.startsWith('UPDATE "appconfigs"'))
    expect(updateCall).toBeTruthy()
    const written = JSON.parse(updateCall.args[0])
    expect(written.technician_chat_id).toBe('200')
    expect(written.technicians).toEqual([{ name: 'ช่างเดิม', chat_id: '300' }])
    expect(written.supervisor_chat_id).toBe('100')
    expect(written.bot_token).toBe('stored-tg-token')
  })

  it('A3: enforces server-side role and assignment guards on repair_requests updates', async () => {
    const makeRepairDb = (liveRows, userRow) => {
      const updates = []
      const db = {
        prepare: (sql) => {
          const rec = { sql, args: [] }
          const bound = {
            bind: (...args) => {
              rec.args = args
              if (sql.startsWith('UPDATE "repair_requests"')) updates.push(rec)
              return bound
            },
            first: async () => userRow,
            all: async () => {
              if (sql.includes('FROM "repair_requests"')) return { results: liveRows }
              return { results: [] }
            },
            run: async () => ({ meta: { changes: 1 } }),
          }
          return bound
        },
      }
      return { db, updates }
    }

    // 1. Technician trying to APPROVE -> 403
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      user: 'u-tech',
      username: 'tech1',
      full_name: 'ช่างสมชาย',
      role: 'technician',
      permissions: { workorders: ['view', 'edit'] },
    })
    const db1 = makeRepairDb(
      [{ id: 'rr-1', status: 'PENDING', technician_name: '' }],
      { role: 'technician', username: 'tech1', full_name: 'ช่างสมชาย', status: 'active', permissions: { workorders: ['view', 'edit'] } }
    )
    const res1 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-1' }],
        data: { status: 'APPROVED', technician_name: 'ช่างสมชาย' },
      }),
      env: { DB: db1.db, AUTH_SECRET: 'secret' },
    })
    expect(res1.status).toBe(403)
    expect(db1.updates).toHaveLength(0)

    // 2. Technician trying to write approved_by -> 403
    const db2 = makeRepairDb(
      [{ id: 'rr-2', status: 'IN_PROGRESS', technician_name: 'ช่างสมชาย' }],
      { role: 'technician', username: 'tech1', full_name: 'ช่างสมชาย', status: 'active', permissions: { workorders: ['view', 'edit'] } }
    )
    const res2 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-2' }],
        data: { approved_by: 'hacker' },
      }),
      env: { DB: db2.db, AUTH_SECRET: 'secret' },
    })
    expect(res2.status).toBe(403)
    expect(db2.updates).toHaveLength(0)

    // 3. Unassigned technician trying to COMPLETE someone else's job -> 403
    const db3 = makeRepairDb(
      [{ id: 'rr-3', status: 'IN_PROGRESS', technician_name: 'ช่างสมศักดิ์' }],
      { role: 'technician', username: 'tech1', full_name: 'ช่างสมชาย', status: 'active', permissions: { workorders: ['view', 'edit'] } }
    )
    const res3 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-3' }],
        data: { status: 'COMPLETED', completed_at: new Date().toISOString() },
      }),
      env: { DB: db3.db, AUTH_SECRET: 'secret' },
    })
    expect(res3.status).toBe(403)
    expect(db3.updates).toHaveLength(0)

    // 4. Assigned technician completing their own job -> 200
    const db4 = makeRepairDb(
      [{ id: 'rr-4', status: 'IN_PROGRESS', technician_name: 'ช่างสมชาย' }],
      { role: 'technician', username: 'tech1', full_name: 'ช่างสมชาย', status: 'active', permissions: { workorders: ['view', 'edit'] } }
    )
    const res4 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-4' }],
        data: { status: 'COMPLETED', completed_at: new Date().toISOString() },
      }),
      env: { DB: db4.db, AUTH_SECRET: 'secret' },
    })
    expect(res4.status).toBe(200)
    expect(db4.updates).toHaveLength(1)

    // 5. Supervisor approving PENDING -> APPROVED -> 200
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      user: 'u-sup',
      username: 'sup1',
      full_name: 'หัวหน้า',
      role: 'supervisor',
      permissions: { workorders: ['view', 'edit'] },
    })
    const db5 = makeRepairDb(
      [{ id: 'rr-5', status: 'PENDING', technician_name: '' }],
      { role: 'supervisor', username: 'sup1', full_name: 'หัวหน้า', status: 'active', permissions: { workorders: ['view', 'edit'] } }
    )
    const res5 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-5' }],
        data: { status: 'APPROVED', technician_name: 'ช่างสมชาย' },
      }),
      env: { DB: db5.db, AUTH_SECRET: 'secret' },
    })
    expect(res5.status).toBe(200)
    expect(db5.updates).toHaveLength(1)
  })

  it('B13: real JWT token without full_name resolves live users.full_name so assigned technician can complete their job', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      uid: 'u-tech-real',
      username: 'tech1',
      role: 'technician',
      ver: 0,
    })
    const updates = []
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            if (sql.startsWith('UPDATE "repair_requests"')) updates.push(rec)
            return bound
          },
          first: async () => {
            if (sql.includes('FROM users')) {
              return {
                role: 'technician',
                status: 'active',
                permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
                token_version: 0,
                tokens_revoked_before: null,
                username: 'tech1',
                full_name: 'ช่างสมชาย',
              }
            }
            return null
          },
          all: async () => {
            if (sql.includes('FROM "repair_requests"')) {
              return { results: [{ id: 'rr-b13', status: 'IN_PROGRESS', technician_name: 'ช่างสมชาย' }] }
            }
            return { results: [] }
          },
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    }

    const res = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-b13' }],
        data: { status: 'COMPLETED', completed_at: new Date().toISOString() },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })
    expect(res.status).toBe(200)
    expect(updates).toHaveLength(1)
  })

  it('A3 residual: blocks non-privileged upsert and technician_name reassignment on repair_requests', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      uid: 'u-tech',
      username: 'tech1',
      role: 'technician',
      ver: 0,
    })
    const writes = []
    const db = {
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างสมชาย',
          } : null),
          all: async () => ({ results: sql.includes('FROM "repair_requests"') ? [{ id: 'rr-1', status: 'PENDING', technician_name: 'ช่างอื่น' }] : [] }),
          run: async () => { writes.push(sql); return { meta: { changes: 1 } } },
        }
        return bound
      },
    }

    // 1. upsert on repair_requests -> 403
    const resUpsert = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'upsert',
        onConflict: 'id',
        data: { id: 'rr-1', status: 'APPROVED', approved_by: 'hacker' },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })
    expect(resUpsert.status).toBe(403)

    // 2. reassigning technician_name to self -> 403
    const resReassign = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-1' }],
        data: { technician_name: 'ช่างสมชาย' },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })
    expect(resReassign.status).toBe(403)
    expect(writes).toHaveLength(0)
  })

  it('A3 round4: guards repair_requests insert (allowing EASY APPROVED only) and recognizes supervisor role aliases', async () => {
    const makeDb = (userRole) => {
      const writes = []
      const db = {
        prepare: (sql) => {
          const bound = {
            bind: () => bound,
            first: async () => (sql.includes('FROM users') ? {
              role: userRole, status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
              token_version: 0, tokens_revoked_before: null, username: 'u1', full_name: 'ผู้ใช้',
            } : null),
            all: async () => ({ results: sql.includes('FROM "repair_requests"') ? [{ id: 'rr-1', status: 'PENDING', technician_name: '' }] : [] }),
            run: async () => { writes.push(sql); return { meta: { changes: 1 } } },
          }
          return bound
        },
      }
      return { db, writes }
    }

    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'u1', role: 'technician', ver: 0 })

    // 1. Non-privileged insert COMPLEX with status APPROVED -> 403
    const d1 = makeDb('technician')
    const r1 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'COMPLEX', status: 'APPROVED', approved_by: 'hacker', machine_mc: 'MC-1' },
      }),
      env: { DB: d1.db, AUTH_SECRET: 'secret' },
    })
    expect(r1.status).toBe(403)
    expect(d1.writes).toHaveLength(0)

    // 2. Non-privileged insert EASY with status COMPLETED -> 403
    const d2 = makeDb('technician')
    const r2 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'COMPLETED', completed_at: new Date().toISOString(), machine_mc: 'MC-1' },
      }),
      env: { DB: d2.db, AUTH_SECRET: 'secret' },
    })
    expect(r2.status).toBe(403)
    expect(d2.writes).toHaveLength(0)

    // 3. Non-privileged insert EASY with status APPROVED -> 200
    const d3 = makeDb('technician')
    const r3 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'APPROVED', approved_by: 'ผู้แจ้งซ่อม (งานง่าย)', machine_mc: 'MC-1' },
      }),
      env: { DB: d3.db, AUTH_SECRET: 'secret' },
    })
    expect(r3.status).toBe(200)

    // 4. Legacy privileged role head_tech approving PENDING -> 200
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-head', username: 'u1', role: 'head_tech', ver: 0 })
    const d4 = makeDb('head_tech')
    const r4 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-1' }],
        data: { status: 'APPROVED', technician_name: 'ช่างสมชาย' },
      }),
      env: { DB: d4.db, AUTH_SECRET: 'secret' },
    })
    expect(r4.status).toBe(200)
  })

  it('C6 round5: resolves assigned technician Name from technicians registry via Line_ID when User_ID is empty', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      uid: 'u-line-only',
      username: 'lineuser',
      role: 'technician',
      line_user_id: 'U_TONG_123',
      ver: 0,
    })
    const db = {
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => {
            if (sql.includes('FROM users')) {
              return {
                role: 'technician', status: 'active',
                permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
                token_version: 0, tokens_revoked_before: null,
                username: 'lineuser', full_name: 'นายต๋อง นามสกุล', line_user_id: 'U_TONG_123',
              }
            }
            if (sql.includes('FROM appconfigs')) {
              return {
                value: JSON.stringify([
                  { id: 'T-2', User_ID: '', Line_ID: 'U_TONG_123', Name: 'ช.ต๋อง' },
                ]),
              }
            }
            return null
          },
          all: async () => ({
            results: sql.includes('FROM "repair_requests"') ? [{ id: 'rr-c6-line', status: 'IN_PROGRESS', technician_name: 'ช.ต๋อง' }] : [],
          }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    }

    const res = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-c6-line' }],
        data: { status: 'COMPLETED', completed_at: new Date().toISOString() },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })
    expect(res.status).toBe(200)
  })

  it('C6: resolves assigned technician Name from technicians registry via User_ID when users.full_name differs', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      uid: 'u-roeng',
      username: 'roengchai',
      role: 'technician',
      ver: 0,
    })
    const updates = []
    const db = {
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => {
            if (sql.includes('FROM users')) {
              return {
                role: 'technician',
                status: 'active',
                permissions: JSON.stringify({ workorders: ['view', 'edit'] }),
                token_version: 0,
                tokens_revoked_before: null,
                username: 'roengchai',
                full_name: 'เริงชัย',
              }
            }
            if (sql.includes('FROM appconfigs')) {
              return {
                value: JSON.stringify([
                  { id: 'T-1', User_ID: 'u-roeng', Name: 'ช.เริง' },
                ]),
              }
            }
            return null
          },
          all: async () => {
            if (sql.includes('FROM "repair_requests"')) {
              return { results: [{ id: 'rr-c6', status: 'IN_PROGRESS', technician_name: 'ช.เริง' }] }
            }
            return { results: [] }
          },
          run: async () => {
            if (sql.startsWith('UPDATE "repair_requests"')) updates.push(sql)
            return { meta: { changes: 1 } }
          },
        }
        return bound
      },
    }

    const res = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-c6' }],
        data: { status: 'COMPLETED', completed_at: new Date().toISOString() },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })
    expect(res.status).toBe(200)
  })

  it('A3 round5: blocks active statuses on non-privileged COMPLEX insert and PENDING->active update', async () => {
    const makeDb = (liveStatus) => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
          } : null),
          all: async () => ({ results: sql.includes('FROM "repair_requests"') ? [{ id: 'rr-r5', status: liveStatus, technician_name: 'ช่างหนึ่ง' }] : [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. insert COMPLEX with status IN_PROGRESS -> 403
    const r1 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'COMPLEX', status: 'IN_PROGRESS', technician_name: 'tech1', machine_mc: 'MC-1' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(r1.status).toBe(403)

    // 2. update PENDING -> IN_PROGRESS -> 403
    const r2 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-r5' }],
        data: { status: 'IN_PROGRESS' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(r2.status).toBe(403)

    // 3. update PENDING -> WAITING_PARTS -> 403
    const r3 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-r5' }],
        data: { status: 'WAITING_PARTS' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(r3.status).toBe(403)

    // 4. update IN_PROGRESS -> WAITING_PARTS (already active/approved) -> 200
    const r4 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-r5' }],
        data: { status: 'WAITING_PARTS' },
      }),
      env: { DB: makeDb('IN_PROGRESS'), AUTH_SECRET: 'secret' },
    })
    expect(r4.status).toBe(200)
  })

  it('A3 round6: allows non-privileged PENDING->PENDING edits and EASY IN_PROGRESS/WAITING_TECH inserts while blocking reopen and EASY COMPLETED', async () => {
    const makeDb = (liveStatus) => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
          } : null),
          all: async () => ({ results: sql.includes('FROM "repair_requests"') ? [{ id: 'rr-r6', status: liveStatus, technician_name: 'ช่างหนึ่ง' }] : [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. same-status edit PENDING -> PENDING -> 200
    const samePending = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-r6' }],
        data: { status: 'PENDING', problem_description: 'แก้รายละเอียด' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(samePending.status).toBe(200)

    // 2. Thai pending synonym รออนุมัติ -> PENDING -> 200
    const samePendingThai = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-r6' }],
        data: { status: 'PENDING', problem_description: 'แก้รายละเอียด' },
      }),
      env: { DB: makeDb('รออนุมัติ'), AUTH_SECRET: 'secret' },
    })
    expect(samePendingThai.status).toBe(200)

    // 3. reopen IN_PROGRESS -> PENDING -> 403
    const reopen = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-r6' }],
        data: { status: 'PENDING' },
      }),
      env: { DB: makeDb('IN_PROGRESS'), AUTH_SECRET: 'secret' },
    })
    expect(reopen.status).toBe(403)

    // 4. EASY insert IN_PROGRESS -> 200 (matches RepairRequests.jsx isEasyAutoApprove)
    const easyInProgress = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'IN_PROGRESS', technician_name: 'ช่างหนึ่ง', machine_mc: 'MC-1' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(easyInProgress.status).toBe(200)

    // 5. EASY insert WAITING_TECH -> 200
    const easyWaiting = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'WAITING_TECH', machine_mc: 'MC-1' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(easyWaiting.status).toBe(200)

    // 6. EASY insert COMPLETED -> 403
    const easyCompleted = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'COMPLETED', technician_name: 'ช่างหนึ่ง', machine_mc: 'MC-1' },
      }),
      env: { DB: makeDb('PENDING'), AUTH_SECRET: 'secret' },
    })
    expect(easyCompleted.status).toBe(403)
  })

  it('A14 round6: blocks non-admin technician Name rename via generic appconfigs update/upsert while allowing non-name edits', async () => {
    const storedTechs = JSON.stringify([
      { id: 'T1', Technician_ID: 'T1', Name: 'ช่างเดิม', Status: 'ACTIVE', Phone: '081-111-1111' },
    ])
    const makeDb = () => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => {
            if (sql.includes('FROM users')) {
              return {
                role: 'technician', status: 'active',
                permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
                token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
              }
            }
            if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
              return { id: 'cfg-tech', key: 'technicians', value: storedTechs }
            }
            return { id: 'cfg-tech', key: 'technicians', value: storedTechs }
          },
          all: async () => ({ results: [{ id: 'cfg-tech', key: 'technicians', value: storedTechs }] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. update renaming T1 -> 403
    const updRename = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'technicians' }],
        data: { value: JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างใหม่', Status: 'ACTIVE' }]) },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(updRename.status).toBe(403)

    // 2. upsert renaming T1 -> 403
    const upsRename = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'technicians', value: JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างใหม่', Status: 'ACTIVE' }]) },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(upsRename.status).toBe(403)

    // 3. update keeping same Name (editing Status/Phone) -> 200
    const updSameName = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'technicians' }],
        data: { value: JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างเดิม', Status: 'INACTIVE' }]) },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(updSameName.status).toBe(200)
  })

  it('C9 round6: blocks spoofed approved_by/approval_notes on non-privileged EASY insert while allowing standard auto-approve marker', async () => {
    const makeDb = () => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
          } : null),
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. spoofed approved_by -> 403
    const spoofBy = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'APPROVED', approved_by: 'Supervisor X', machine_mc: 'MC-1' },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(spoofBy.status).toBe(403)

    // 2. spoofed approval_notes -> 403
    const spoofNotes = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: { repair_type: 'EASY', status: 'APPROVED', approval_notes: 'อนุมัติแล้วด่วน', machine_mc: 'MC-1' },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(spoofNotes.status).toBe(403)

    // 3. standard EASY auto-approve marker -> 200
    const legit = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: {
          repair_type: 'EASY',
          status: 'APPROVED',
          approved_by: 'งานง่าย (ไม่ต้องรออนุมัติ)',
          approved_at: new Date().toISOString(),
          machine_mc: 'MC-1',
        },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(legit.status).toBe(200)
  })

  it('B16 round7: allows authenticated non-privileged EASY insert produced by buildStepReportPayload', async () => {
    const { buildStepReportPayload } = await import('../../../src/features/repairflow/stepReportPayload.js')
    const makeDb = () => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
          } : null),
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    const payload = buildStepReportPayload({
      machine: { MC: 'MC-1', Serial_NEW: 'SN-1' },
      repairType: 'EASY',
      technicianName: 'ช่างหนึ่ง',
      reporter: 'ผู้แจ้ง',
      encodedProblem: 'ซ่อมง่าย',
    })
    const res = await onRequestPost({
      request: makeRequest({ table: 'repair_requests', action: 'insert', data: payload }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(res.status).toBe(200)
  })

  it('C10 round7: overrides spoofed approved_at with server timestamp on non-privileged EASY insert', async () => {
    const writes = []
    const makeDb = () => ({
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            return bound
          },
          first: async () => {
            if (sql.startsWith('INSERT INTO "repair_requests"')) writes.push(rec)
            return sql.includes('FROM users') ? {
              role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
              token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
            } : null
          },
          all: async () => {
            if (sql.startsWith('INSERT INTO "repair_requests"')) writes.push(rec)
            return { results: [] }
          },
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'insert',
        data: {
          repair_type: 'EASY',
          status: 'APPROVED',
          approved_by: 'ผู้แจ้งซ่อม (งานง่าย)',
          approved_at: '2020-01-01T00:00:00.000Z',
          machine_mc: 'MC-1',
        },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(res.status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0].args).not.toContain('2020-01-01T00:00:00.000Z')
  })

  it('A14 round7: blocks non-admin technician delete and delete+add ID replacement via generic API while allowing add and non-name edit', async () => {
    const storedTechs = JSON.stringify([
      { id: 'T1', Technician_ID: 'T1', Name: 'ช่างเดิม', Status: 'ACTIVE', Phone: '081-111-1111' },
      { id: 'T2', Technician_ID: 'T2', Name: 'ช่างสอง', Status: 'ACTIVE', Phone: '081-222-2222' },
    ])
    const makeDb = () => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => {
            if (sql.includes('FROM users')) {
              return {
                role: 'technician', status: 'active',
                permissions: JSON.stringify({ workorders: ['view', 'add', 'edit', 'delete'] }),
                token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
              }
            }
            return { id: 'cfg-tech', key: 'technicians', value: storedTechs }
          },
          all: async () => ({ results: [{ id: 'cfg-tech', key: 'technicians', value: storedTechs }] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. delete T1 (keeping T2) -> 403
    const delRes = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'technicians' }],
        data: { value: JSON.stringify([{ id: 'T2', Technician_ID: 'T2', Name: 'ช่างสอง', Status: 'ACTIVE' }]) },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(delRes.status).toBe(403)

    // 2. delete T1 + add T3 (identity replacement bypass) -> 403
    const replaceRes = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: {
          key: 'technicians',
          value: JSON.stringify([
            { id: 'T3', Technician_ID: 'T3', Name: 'ช่างใหม่', Status: 'ACTIVE' },
            { id: 'T2', Technician_ID: 'T2', Name: 'ช่างสอง', Status: 'ACTIVE' },
          ]),
        },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(replaceRes.status).toBe(403)

    // 3. keep T1 & T2 and add T3 -> 200
    const addRes = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'technicians' }],
        data: {
          value: JSON.stringify([
            { id: 'T1', Technician_ID: 'T1', Name: 'ช่างเดิม', Status: 'ACTIVE' },
            { id: 'T2', Technician_ID: 'T2', Name: 'ช่างสอง', Status: 'ACTIVE' },
            { id: 'T3', Technician_ID: 'T3', Name: 'ช่างใหม่', Status: 'ACTIVE' },
          ]),
        },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(addRes.status).toBe(200)
  })

  it('A3 round8: allows non-privileged repair edit when real form payload carries empty or unchanged approval fields, while blocking actual changes', async () => {
    const { sanitizeRepairRequestPayload } = await import('../../../src/modules/repair/repairLifecycle.js')
    const liveRow = {
      id: 'rr-a3-r8',
      status: 'IN_PROGRESS',
      technician_name: 'ช่างหนึ่ง',
      approved_by: 'หัวหน้ากะ',
      approved_at: '2026-12-20T01:00:00.000Z',
      approval_notes: 'อนุมัติด่วน',
    }
    const makeDb = (row = liveRow) => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
          } : null),
          all: async () => ({ results: sql.includes('FROM "repair_requests"') ? [row] : [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. Real form payload with empty approval fields against a PENDING row with null/empty approval fields -> 200
    const pendingPayload = sanitizeRepairRequestPayload({
      status: 'PENDING',
      problem_description: 'แก้รายละเอียด',
      approved_by: '',
      approved_at: '',
      approval_notes: '',
    })
    const r1 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-a3-r8' }],
        data: pendingPayload,
      }),
      env: { DB: makeDb({ id: 'rr-a3-r8', status: 'PENDING', technician_name: '', approved_by: null, approved_at: null, approval_notes: null }), AUTH_SECRET: 'secret' },
    })
    expect(r1.status).toBe(200)

    // 2. Real form payload carrying unchanged approval fields on IN_PROGRESS row -> 200
    const unchangedPayload = sanitizeRepairRequestPayload({
      status: 'IN_PROGRESS',
      problem_description: 'อัปเดตอาการ',
      approved_by: liveRow.approved_by,
      approved_at: liveRow.approved_at,
      approval_notes: liveRow.approval_notes,
    })
    const r2 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-a3-r8' }],
        data: unchangedPayload,
      }),
      env: { DB: makeDb(liveRow), AUTH_SECRET: 'secret' },
    })
    expect(r2.status).toBe(200)

    // 3. Actually modifying approval_notes -> 403
    const changedPayload = sanitizeRepairRequestPayload({
      status: 'IN_PROGRESS',
      approved_by: liveRow.approved_by,
      approved_at: liveRow.approved_at,
      approval_notes: 'ปลอมหมายเหตุ',
    })
    const r3 = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-a3-r8' }],
        data: changedPayload,
      }),
      env: { DB: makeDb(liveRow), AUTH_SECRET: 'secret' },
    })
    expect(r3.status).toBe(403)
  })

  it('A3 round9: allows non-privileged repair edit when datetime-local truncates approved_at seconds/ms, while blocking actual time change', async () => {
    const liveRow = {
      id: 'rr-a3-r9',
      status: 'IN_PROGRESS',
      technician_name: 'ช่างหนึ่ง',
      approved_by: 'หัวหน้ากะ',
      approved_at: '2026-12-20T06:16:35.123Z',
      approval_notes: 'อนุมัติด่วน',
    }
    const makeDb = () => ({
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => (sql.includes('FROM users') ? {
            role: 'technician', status: 'active', permissions: JSON.stringify({ workorders: ['view', 'add', 'edit'] }),
            token_version: 0, tokens_revoked_before: null, username: 'tech1', full_name: 'ช่างหนึ่ง',
          } : null),
          all: async () => ({ results: sql.includes('FROM "repair_requests"') ? [liveRow] : [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return bound
      },
    })
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ uid: 'u-tech', username: 'tech1', role: 'technician', ver: 0 })

    // 1. Truncated seconds/ms from datetime-local input -> 200
    const truncatedRes = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-a3-r9' }],
        data: {
          status: 'IN_PROGRESS',
          problem_description: 'อัปเดตอาการ',
          approved_by: liveRow.approved_by,
          approved_at: '2026-12-20T06:16:00.000Z',
          approval_notes: liveRow.approval_notes,
        },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(truncatedRes.status).toBe(200)

    // 2. Different minute (actual change) -> 403
    const changedRes = await onRequestPost({
      request: makeRequest({
        table: 'repair_requests',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'rr-a3-r9' }],
        data: {
          status: 'IN_PROGRESS',
          approved_by: liveRow.approved_by,
          approved_at: '2026-12-20T07:00:00.000Z',
          approval_notes: liveRow.approval_notes,
        },
      }),
      env: { DB: makeDb(), AUTH_SECRET: 'secret' },
    })
    expect(changedRes.status).toBe(403)
  })

  it('B18.2: mergeTechnicianPiiValue preserves Line_ID_Cleared/Telegram_ID_Cleared tombstones on non-admin edits with blank IDs', async () => {
    const { mergeTechnicianPiiValue } = await import('./query.js')
    const stored = JSON.stringify([
      { id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: '', line_id: '', Line_ID_Cleared: true, Telegram_ID: '', telegram_id: '', Telegram_ID_Cleared: true },
    ])

    // 1. Omitted tombstones & blank IDs -> preserve true
    const preserved = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: '', Telegram_ID: '' }]),
      stored
    ))
    expect(preserved[0].Line_ID_Cleared).toBe(true)
    expect(preserved[0].Telegram_ID_Cleared).toBe(true)

    // 2. Non-admin sends false tombstone with blank ID -> still preserve true
    const forcedFalse = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: '', Line_ID_Cleared: false, Telegram_ID: '', Telegram_ID_Cleared: false }]),
      stored
    ))
    expect(forcedFalse[0].Line_ID_Cleared).toBe(true)
    expect(forcedFalse[0].Telegram_ID_Cleared).toBe(true)

    // 3. C14 (Option A): non-admin sending non-empty Line_ID cannot replace/clear stored admin-only routing tombstone
    const attemptedReplace = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: 'U-NEW', Telegram_ID: 'TG-NEW' }]),
      stored
    ))
    expect(attemptedReplace[0].Line_ID).toBe('')
    expect(attemptedReplace[0].Telegram_ID).toBe('')
    expect(attemptedReplace[0].Line_ID_Cleared).toBe(true)
    expect(attemptedReplace[0].Telegram_ID_Cleared).toBe(true)
  })

  it('C14: prevents non-admin from replacing stored Line_ID/Telegram_ID with non-empty values', async () => {
    const { mergeTechnicianPiiValue } = await import('./query.js')
    const stored = JSON.stringify([
      { id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Phone: '081-111-1111', Line_ID: 'U-OLD', line_id: 'U-OLD', Telegram_ID: 'TG-OLD', telegram_id: 'TG-OLD' },
    ])

    const merged = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: 'U-HIJACK', line_id: 'U-HIJACK', Telegram_ID: 'TG-HIJACK', telegram_id: 'TG-HIJACK', Phone: '089-999-9999' }]),
      stored
    ))
    expect(merged[0].Line_ID).toBe('U-OLD')
    expect(merged[0].line_id).toBe('U-OLD')
    expect(merged[0].Telegram_ID).toBe('TG-OLD')
    expect(merged[0].telegram_id).toBe('TG-OLD')
    expect(merged[0].Phone).toBe('089-999-9999')
  })

  it('C14 residual: strips Line_ID/Telegram_ID and *_Cleared flags when non-admin adds a new technician', async () => {
    const { mergeTechnicianPiiValue } = await import('./query.js')
    const stored = JSON.stringify([
      { id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: 'U-OLD' },
    ])

    const merged = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([
        { id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง' },
        {
          id: 'T-NEW',
          Technician_ID: 'T-NEW',
          Name: 'ช่างใหม่',
          Phone: '082-222-2222',
          Line_ID: 'U-ATTACKER',
          line_id: 'U-ATTACKER',
          Telegram_ID: 'TG-ATTACKER',
          telegram_id: 'TG-ATTACKER',
          Line_ID_Cleared: true,
          Telegram_ID_Cleared: true,
        },
      ]),
      stored
    ))
    const added = merged.find((t) => t.id === 'T-NEW')
    expect(added).toBeDefined()
    expect(added.Phone).toBe('082-222-2222')
    expect(added.Line_ID).toBeUndefined()
    expect(added.line_id).toBeUndefined()
    expect(added.Telegram_ID).toBeUndefined()
    expect(added.telegram_id).toBeUndefined()
    expect(added.Line_ID_Cleared).toBeUndefined()
    expect(added.Telegram_ID_Cleared).toBeUndefined()
  })

  it('C12: ignores non-admin Line_ID_Cleared/Telegram_ID_Cleared requests and restores stored routing IDs', async () => {
    const { mergeTechnicianPiiValue } = await import('./query.js')
    const stored = JSON.stringify([
      { id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Phone: '081-111-1111', Line_ID: 'U-OLD', line_id: 'U-OLD', Telegram_ID: 'TG-OLD', telegram_id: 'TG-OLD' },
    ])

    // 1. Non-admin sending Line_ID_Cleared: true with blank Line_ID must NOT clear stored Line_ID/line_id
    const clearedLine = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: '', line_id: '', Line_ID_Cleared: true, Telegram_ID: '', Phone: '' }]),
      stored
    ))
    expect(clearedLine[0].Line_ID).toBe('U-OLD')
    expect(clearedLine[0].line_id).toBe('U-OLD')
    expect(clearedLine[0].Line_ID_Cleared).toBe(false)
    expect(clearedLine[0].Telegram_ID).toBe('TG-OLD')
    expect(clearedLine[0].Phone).toBe('081-111-1111')

    // 2. Non-admin sending Telegram_ID_Cleared: true with blank Telegram_ID must NOT clear stored Telegram_ID/telegram_id
    const clearedTg = JSON.parse(mergeTechnicianPiiValue(
      JSON.stringify([{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างหนึ่ง', Line_ID: '', Telegram_ID: '', telegram_id: '', Telegram_ID_Cleared: true, Phone: '' }]),
      stored
    ))
    expect(clearedTg[0].Telegram_ID).toBe('TG-OLD')
    expect(clearedTg[0].telegram_id).toBe('TG-OLD')
    expect(clearedTg[0].Telegram_ID_Cleared).toBe(false)
    expect(clearedTg[0].Line_ID).toBe('U-OLD')
    expect(clearedTg[0].Phone).toBe('081-111-1111')
  })

  it('A-20: merges redacted secret fields on non-admin upsert of an existing settings row', async () => {
    const storedValue = JSON.stringify({ channel_access_token: 'stored-token', admins: ['old'] })
    let upsertBind = []
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            return bound
          },
          first: async () => {
            if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
              return { key: 'line_settings', value: storedValue }
            }
            if (sql.startsWith('INSERT INTO "appconfigs"')) {
              upsertBind = rec.args
              return { id: 'cfg-line', key: 'line_settings', value: rec.args[rec.args.length - 2] }
            }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => ({}),
        }
        return bound
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({
      user: 'u-settings',
      role: 'technician',
      permissions: { settings: ['view', 'edit'] },
    })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'appconfigs',
        action: 'upsert',
        onConflict: 'key',
        data: { key: 'line_settings', value: JSON.stringify({ channel_access_token: '', admins: ['new'] }) },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(200)
    expect(upsertBind.length).toBeGreaterThan(0)
    const written = JSON.parse(upsertBind[1])
    expect(written.admins).toEqual(['new'])
    expect(written.channel_access_token).toBe('stored-token')
  })

  it('A-20: mergeSecretAppConfigValue keeps a new non-empty secret and restores missing ones', () => {
    const stored = JSON.stringify({ apiKey: 'old-key', model: 'old-model' })
    expect(JSON.parse(mergeSecretAppConfigValue('gemini_settings', JSON.stringify({ model: 'new-model' }), stored)))
      .toEqual({ apiKey: 'old-key', model: 'new-model' })
    expect(JSON.parse(mergeSecretAppConfigValue('gemini_settings', JSON.stringify({ apiKey: 'new-key', model: 'new-model' }), stored)))
      .toEqual({ apiKey: 'new-key', model: 'new-model' })
  })

  it('A-12: malformed public technician JSON is projected to an empty array instead of raw leak', () => {
    expect(projectPublicTechnicians('not-json-Phone:081-000-0001')).toBe('[]')
    expect(projectPublicTechnicians('{"Phone":"081"}')).toBe('[]')
  })

  it('A-6: generic spareparts update bumps the server-owned Cas_Version token', async () => {
    const captured = []
    const oldRow = { id: 'sp-1', Part_Code: 'SP-001', Part_Name_EN: 'Old', Cas_Version: 'OLD-CAS' }
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            captured.push(rec)
            return bound
          },
          first: async () => null,
          all: async () => {
            if (sql.startsWith('SELECT * FROM "spareparts"')) return { results: [oldRow] }
            if (sql.startsWith('UPDATE "spareparts"')) {
              return { results: [{ ...oldRow, Part_Name_EN: rec.args[0], Cas_Version: rec.args[1] }] }
            }
            return { results: [] }
          },
          run: async () => ({}),
        }
        return bound
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin-1', role: 'admin', permissions: {} })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'spareparts',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'sp-1' }],
        data: { Part_Name_EN: 'New' },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(200)
    const updateCall = captured.find((c) => c.sql.startsWith('UPDATE "spareparts"'))
    expect(updateCall.sql).toContain('"Cas_Version" = ?')
    expect(updateCall.args[1]).not.toBe('OLD-CAS')
    expect(updateCall.args[1]).toMatch(/_/)
  })

  it('A-6: fails closed when the spareparts pre-read fails before a generic update', async () => {
    const db = {
      prepare: (sql) => {
        const bound = {
          bind: () => bound,
          first: async () => null,
          all: async () => {
            if (sql.startsWith('SELECT * FROM "spareparts"')) throw new Error('D1 read down')
            return { results: [] }
          },
          run: async () => ({}),
        }
        return bound
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin-1', role: 'admin', permissions: {} })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'spareparts',
        action: 'update',
        filters: [{ column: 'id', op: 'eq', value: 'sp-1' }],
        data: { Part_Name_EN: 'New' },
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(503)
  })

  it('A-16: batch upsert runs promotions before guarded demotions so one batch can swap admins', async () => {
    const batchStatements = []
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          sql,
          get args() { return rec.args },
          bind: (...args) => {
            rec.args = args
            return bound
          },
          first: async () => null,
          all: async () => {
            if (sql.includes("SELECT id, username, role, status FROM users WHERE role = 'admin'")) {
              return { results: [{ id: 'admin-1', username: 'a1', role: 'admin', status: 'active' }] }
            }
            return { results: [] }
          },
          run: async () => ({}),
        }
        return bound
      },
      batch: async (statements) => {
        batchStatements.push(...statements)
        return statements.map((stmt) => ({
          results: [{
            id: stmt.args[0],
            username: stmt.args[1],
            role: stmt.args[2],
          }],
        }))
      },
    }
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin-1', role: 'admin', permissions: {} })

    const res = await onRequestPost({
      request: makeRequest({
        table: 'users',
        action: 'upsert',
        onConflict: 'id',
        data: [
          { id: 'admin-1', username: 'a1', role: 'viewer' },
          { id: 'user-2', username: 'u2', role: 'admin' },
        ],
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(200)
    expect(batchStatements).toHaveLength(2)
    expect(batchStatements[0].args).toContain('user-2')
    expect(batchStatements[1].args).toContain('admin-1')
    expect(batchStatements[1].sql).toContain('last_admin_guard')
  })

  it('C-2: retries a public repair insert when a concurrent request takes the same request_no', async () => {
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue(null)
    let repairInsertAttempts = 0
    const db = {
      prepare: (sql) => {
        const rec = { sql, args: [] }
        const bound = {
          bind: (...args) => {
            rec.args = args
            return bound
          },
          all: async () => ({ results: [] }),
          run: async () => ({}),
          first: async () => {
            if (sql.includes('SELECT count, window_start FROM rate_limits')) return null
            if (sql.startsWith('INSERT INTO rate_limits')) return { count: 1, window_start: 0 }
            if (sql.includes('SELECT request_no FROM repair_requests')) return null
            if (sql.includes('SELECT id FROM repair_requests WHERE request_no')) return null
            if (sql.startsWith('INSERT INTO "repair_requests"')) {
              repairInsertAttempts += 1
              if (repairInsertAttempts === 1) {
                throw new Error('D1_ERROR: UNIQUE constraint failed: repair_requests.request_no: SQLITE_CONSTRAINT')
              }
              const cols = (sql.match(/INSERT INTO "repair_requests" \(([^)]+)\) VALUES/) || [])[1]
              const row = {}
              cols.split(',')
                .map((c) => c.trim().replace(/^"|"$/g, ''))
                .forEach((col, i) => { row[col] = rec.args[i] })
              return row
            }
            return null
          },
        }
        return bound
      },
    }

    const res = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.7' },
        body: JSON.stringify({
          table: 'repair_requests',
          action: 'insert',
          data: {
            problem_description: 'broken',
            reported_by: 'worker',
            cylinder_serial: 'CYL-1',
            status: 'PENDING',
          },
        }),
      }),
      env: { DB: db, AUTH_SECRET: 'secret' },
    })

    expect(res.status).toBe(200)
    expect(repairInsertAttempts).toBe(2)
    const json = await res.json()
    expect(json.data.request_no).toMatch(/-0002$/)
  })
})
