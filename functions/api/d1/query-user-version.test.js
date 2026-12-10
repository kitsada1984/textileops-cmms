import { describe, it, expect, vi, beforeEach } from 'vitest'
import { onRequestPost } from './query'
import * as authModule from '../_auth'

function createEnv(capturedSql) {
  return {
    DB: {
      prepare: (sql) => {
        capturedSql.push(sql)
        const resultRows = /^SELECT/i.test(sql)
          ? []
          : [{ id: 'u1', username: 'bob', token_version: 4 }]
        return {
          bind: () => ({
            all: async () => ({ results: resultRows }),
            run: async () => ({}),
            first: async () => resultRows[0] || null,
          }),
          all: async () => ({ results: resultRows }),
          run: async () => ({}),
          first: async () => resultRows[0] || null,
        }
      },
      batch: vi.fn(async () => []),
    },
  }
}

async function postUpdate(data) {
  const capturedSql = []
  const env = createEnv(capturedSql)
  const request = new Request('https://test/api/d1/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
    body: JSON.stringify({
      table: 'users',
      action: 'update',
      data,
      filters: [{ column: 'id', op: 'eq', value: 'u1' }],
    }),
  })
  const response = await onRequestPost({ request, env })
  return { response, capturedSql }
}

describe('users update: token_version is bumped by the server on a password change', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin', role: 'admin' })
  })

  it('bumps token_version atomically instead of trusting the client value', async () => {
    const { response, capturedSql } = await postUpdate({
      password_hash: 'new-hash',
      password_salt: 'new-salt',
      token_version: 999,
    })

    expect(response.status).toBe(200)
    const updateSql = capturedSql.find((sql) => /^UPDATE/i.test(sql)) || ''
    expect(updateSql).toContain('"token_version" = COALESCE("token_version", 0) + 1')
    expect(updateSql).not.toMatch(/"token_version"\s*=\s*\?/)
  })

  it('does not bump token_version on an edit that leaves the password alone', async () => {
    const { response, capturedSql } = await postUpdate({ full_name: 'Bob Smith' })

    expect(response.status).toBe(200)
    const updateSql = capturedSql.find((sql) => /^UPDATE/i.test(sql)) || ''
    expect(updateSql).not.toContain('COALESCE("token_version"')
  })
})