import { describe, it, expect, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { onRequestPost } from './line-webhook.js'

const SECRET = 'race-secret'

function sign(raw) {
  return createHmac('sha256', SECRET).update(raw).digest('base64')
}

function makeRequest(raw) {
  return {
    text: () => Promise.resolve(raw),
    url: 'https://x.test/api/line-webhook',
    headers: { get: (k) => (String(k).toLowerCase() === 'x-line-signature' ? sign(raw) : null) },
  }
}

function groupEvent(groupId, replyToken) {
  return {
    type: 'message',
    replyToken,
    source: { type: 'group', groupId },
    message: { type: 'text', text: 'hello' },
  }
}

describe('line-webhook concurrent line_contacts updates', () => {
  it('A-15: merges concurrent webhook contact updates without losing either contact', async () => {
    let stored = {
      value: JSON.stringify([{ user_id: 'U-OLD', name: 'Old', type: 'user', last_active: '2026-12-01T00:00:00.000Z' }]),
      updated_at: '2026-12-15T00:00:00.000Z',
    }
    let initialContactReads = 0
    let releaseBarrier
    const barrier = new Promise((resolve) => { releaseBarrier = resolve })

    const db = {
      prepare(sql) {
        const rec = { sql, args: [] }
        const bound = {
          bind(...args) {
            rec.args = args
            return bound
          },
          async first() {
            if (sql.startsWith('SELECT value FROM appconfigs WHERE key = ?')) {
              if (rec.args[0] !== 'line_contacts') return null
              initialContactReads += 1
              const snapshot = { value: stored.value }
              if (initialContactReads === 2) releaseBarrier()
              await barrier
              return snapshot
            }
            if (sql.startsWith('SELECT value, updated_at FROM appconfigs WHERE key = ?')) {
              return { value: stored.value, updated_at: stored.updated_at }
            }
            return null
          },
          async run() {
            if (sql.startsWith('UPDATE appconfigs SET value = ?, updated_at = ? WHERE key = ? AND updated_at IS ?')) {
              const [value, updatedAt, , expectedUpdatedAt] = rec.args
              if (String(stored.updated_at ?? '') !== String(expectedUpdatedAt ?? '')) {
                return { meta: { changes: 0 } }
              }
              stored = { value, updated_at: updatedAt }
              return { meta: { changes: 1 } }
            }
            if (sql.startsWith('INSERT INTO appconfigs') && sql.includes('ON CONFLICT (key) DO NOTHING')) {
              if (stored) return { meta: { changes: 0 } }
              stored = { value: rec.args[2], updated_at: rec.args[3] }
              return { meta: { changes: 1 } }
            }
            return {}
          },
          async all() {
            return { results: [] }
          },
        }
        return bound
      },
    }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))

    const raw1 = JSON.stringify({ events: [groupEvent('CGROUP1', 'R1')] })
    const raw2 = JSON.stringify({ events: [groupEvent('CGROUP2', 'R2')] })
    const [res1, res2] = await Promise.all([
      onRequestPost({ request: makeRequest(raw1), env: { DB: db, AUTH_SECRET: 's', LINE_CHANNEL_SECRET: SECRET } }),
      onRequestPost({ request: makeRequest(raw2), env: { DB: db, AUTH_SECRET: 's', LINE_CHANNEL_SECRET: SECRET } }),
    ])

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)
    const contacts = JSON.parse(stored.value)
    expect(contacts.map((c) => c.user_id).sort()).toEqual(['CGROUP1', 'CGROUP2', 'U-OLD'])
    vi.unstubAllGlobals()
  })
})
