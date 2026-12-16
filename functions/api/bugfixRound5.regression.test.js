import { describe, it, expect, vi } from 'vitest'
import { resolveLiveAuthUser, createAuthToken } from './_auth.js'
import {
  canWriteTable,
  isRestrictedQueryColumn,
  canCountWithFilters,
  onRequestPost as queryPost,
} from './d1/query.js'

const AUTH_SECRET = 'round5-query-test-secret'
const envBase = { AUTH_SECRET }

function makeDb({ role = 'technician', permissions = {}, handler } = {}) {
  const statements = []
  const db = {
    prepare: vi.fn((sql) => {
      const rec = { sql, args: [] }
      statements.push(rec)
      const first = async () => {
        if (sql.includes('FROM users WHERE id = ?') && sql.includes('token_version')) {
          return {
            role,
            status: 'active',
            permissions: JSON.stringify(permissions),
            token_version: 0,
          }
        }
        return handler?.(sql, rec, 'first')
      }
      const all = async () => {
        const out = handler?.(sql, rec, 'all')
        if (out && typeof out === 'object' && 'results' in out) return out
        return { results: Array.isArray(out) ? out : [] }
      }
      const run = async () => handler?.(sql, rec, 'run') || {}
      const bound = {
        bind: vi.fn((...args) => {
          rec.args = args
          return bound
        }),
        first: vi.fn(first),
        all: vi.fn(all),
        run: vi.fn(run),
      }
      return bound
    }),
    batch: vi.fn(async () => []),
  }
  return { db, statements }
}

function makeReq(body, token) {
  return {
    json: async () => body,
    url: 'https://x.test/api/d1/query',
    headers: {
      get: (k) => (String(k).toLowerCase() === 'authorization' && token ? `Bearer ${token}` : null),
    },
  }
}

async function postQuery(db, body, payload = { uid: 'u1', role: 'technician' }) {
  const token = await createAuthToken({ ...envBase, DB: db }, payload)
  const res = await queryPost({
    request: makeReq(body, token),
    env: { ...envBase, DB: db },
  })
  return { res, json: await res.json() }
}

describe('bugfix round 5 backend regressions', () => {
  it('B-3: maps sparepart_categories and spare_needle_requests/legacy migration keys to their menus', () => {
    expect(canWriteTable(
      'technician',
      'appconfigs',
      'upsert',
      { key: 'sparepart_categories', value: '[]' },
      [],
      { spareparts: ['view', 'add', 'edit'] }
    )).toBe(true)
    expect(canWriteTable(
      'technician',
      'appconfigs',
      'upsert',
      { key: 'spare_needle_requests', value: '[]' },
      [],
      { needlestock: ['view', 'add', 'edit'] }
    )).toBe(true)
    expect(canWriteTable(
      'technician',
      'appconfigs',
      'upsert',
      { key: 'needle_history_logs_legacy_migrated', value: 'true' },
      [],
      { needlestock: ['view', 'add', 'edit'] }
    )).toBe(true)
  })

  it('B-4: PM editor may update cylinder inspection-sync fields through updateCas including updated_at', () => {
    expect(canWriteTable(
      'technician',
      'cylinders',
      'update',
      { Last_Check_Date: '2026-12-16', Last_Check_At: '2026-12-16T00:00:00.000Z', Status_Now: 'STANDARD', updated_at: '2026-12-16T00:00:00.000Z' },
      [],
      { pm: ['edit'] }
    )).toBe(true)
    expect(canWriteTable(
      'technician',
      'cylinders',
      'update',
      { Last_Check_Date: '2026-12-16', Location: 'HACK', updated_at: '2026-12-16T00:00:00.000Z' },
      [],
      { pm: ['edit'] }
    )).toBe(false)
  })

  it('A-7: restricts hidden LINE PII columns and the SYS_TECHNICIANS workorders Comment from filter/count oracles', () => {
    expect(isRestrictedQueryColumn('users', 'line_user_id')).toBe(true)
    expect(isRestrictedQueryColumn('users', 'line_display_name')).toBe(true)
    expect(isRestrictedQueryColumn('users', 'line_picture_url')).toBe(true)
    expect(canCountWithFilters('viewer', 'users', [{ column: 'line_user_id', op: 'like', value: 'U66f%' }])).toBe(false)
    expect(isRestrictedQueryColumn('workorders', 'Comment')).toBe(true)
    expect(canCountWithFilters('viewer', 'workorders', [{ column: 'Comment', op: 'like', value: '%Phone%' }])).toBe(false)
  })

  it('A-4: non-admin cannot overwrite a forbidden appconfig row by upserting by id without a key', async () => {
    const { db } = makeDb({
      role: 'technician',
      permissions: { pm: ['view', 'edit'] },
      handler: (sql = '', _rec, method) => {
        if (sql.startsWith('SELECT "key", "value" FROM "appconfigs" WHERE "id" = ?')) {
          return { key: 'web_builder_config', value: '[]' }
        }
        if (sql.startsWith('INSERT INTO "appconfigs"')) {
          return { id: 'cfg-wb', key: 'web_builder_config', value: '[]' }
        }
        return method === 'first' ? null : { results: [] }
      },
    })

    const { res } = await postQuery(db, {
      table: 'appconfigs',
      action: 'upsert',
      onConflict: 'id',
      data: { id: 'cfg-wb', value: '[]' },
    })

    expect(res.status).toBe(403)
  })

  it('A-4: non-admin cannot rename a PM schedule appconfig row into web_builder_config', async () => {
    const { db } = makeDb({
      role: 'technician',
      permissions: { pm: ['view', 'edit'] },
      handler: (sql = '', _rec, method) => {
        if (sql.startsWith('SELECT "key", "value" FROM "appconfigs"')) {
          return { results: [{ key: 'pm_monthly_schedule_2026-12', value: '[]' }] }
        }
        if (sql.startsWith('UPDATE "appconfigs"')) {
          return { results: [{ id: 'cfg-pm', key: 'web_builder_config', value: '[]' }] }
        }
        return method === 'first' ? null : { results: [] }
      },
    })

    const { res } = await postQuery(db, {
      table: 'appconfigs',
      action: 'update',
      filters: [{ column: 'key', op: 'eq', value: 'pm_monthly_schedule_2026-12' }],
      data: { key: 'web_builder_config', value: '[]' },
    })

    expect(res.status).toBe(403)
  })
})
