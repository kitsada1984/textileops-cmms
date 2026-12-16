import { describe, expect, it, vi } from 'vitest'
import { onRequestPost } from './query.js'
import { createAuthToken } from '../_auth.js'

const PII_ROW = {
  id: 'cfg-1',
  key: 'technicians',
  value: JSON.stringify([{ Name: 'A', Line_ID: 'U123', Telegram_ID: 'tg1', Phone: '0800000000' }]),
}

function makeDb(role) {
  return {
    prepare: vi.fn((sql) => ({
      bind: vi.fn(() => ({
        first: vi.fn(async () => {
          if (sql.includes('FROM users') && sql.includes('WHERE id = ?')) {
            return { role, status: 'active', permissions: role === 'admin' ? '{}' : JSON.stringify({ workorders: ['view', 'edit'] }), token_version: 0 }
          }
          return null
        }),
        all: vi.fn(async () => ({ results: [PII_ROW] })),
        run: vi.fn(async () => ({})),
      })),
    })),
  }
}

async function updateTechnicians(role) {
  const env = { AUTH_SECRET: 'test-sec', DB: makeDb(role) }
  const token = await createAuthToken(env, { uid: 'u-actor', role })
  const res = await onRequestPost({
    request: new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        table: 'appconfigs',
        action: 'update',
        filters: [{ column: 'key', op: 'eq', value: 'technicians' }],
        data: { key: 'technicians' },
      }),
    }),
    env,
  })
  return { status: res.status, json: await res.json() }
}

describe('mutation response PII redaction', () => {
  it('redacts technician PII from a non-admin update response', async () => {
    const res = await updateTechnicians('technician')

    expect(res.status).toBe(200)
    const [technician] = JSON.parse(res.json.data.value)
    expect(technician.Name).toBe('A')
    expect(technician.Line_ID).toBeUndefined()
    expect(technician.Telegram_ID).toBeUndefined()
    expect(technician.Phone).toBeUndefined()
  })

  it('keeps the full row for an admin update response', async () => {
    const res = await updateTechnicians('admin')

    expect(res.status).toBe(200)
    const [technician] = JSON.parse(res.json.data.value)
    expect(technician.Line_ID).toBe('U123')
  })
})
