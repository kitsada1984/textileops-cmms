import { describe, it, expect, vi, beforeEach } from 'vitest'
import { onRequestPost } from './query'
import * as authModule from '../_auth'

function createEnv(capturedSql, matchedRows) {
  return {
    DB: {
      prepare: (sql) => {
        capturedSql.push(sql)
        const rows = /^UPDATE/i.test(sql) ? matchedRows : []
        return {
          bind: () => ({
            all: async () => ({ results: rows }),
            run: async () => ({}),
            first: async () => rows[0] || null,
          }),
          all: async () => ({ results: rows }),
          run: async () => ({}),
          first: async () => rows[0] || null,
        }
      },
      batch: vi.fn(async () => []),
    },
  }
}

async function postCasUpdate(matchedRows) {
  const capturedSql = []
  const env = createEnv(capturedSql, matchedRows)
  const request = new Request('https://test/api/d1/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
    body: JSON.stringify({
      table: 'needle_sets',
      action: 'update',
      data: { Quantity: 5 },
      filters: [
        { column: 'id', op: 'eq', value: 'NS-1' },
        { column: 'Quantity', op: 'eq', value: 15 },
      ],
    }),
  })
  const response = await onRequestPost({ request, env })
  return { response, capturedSql }
}

describe('D1 query: needle stock compare-and-set', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin', role: 'admin' })
  })

  it('guards the UPDATE with both the id and the expected Quantity', async () => {
    const { response, capturedSql } = await postCasUpdate([{ id: 'NS-1', Quantity: 5 }])

    expect(response.status).toBe(200)
    const updateSql = capturedSql.find((sql) => /^UPDATE/i.test(sql)) || ''
    expect(updateSql).toContain('WHERE "id" = ? AND "Quantity" = ?')
    expect(updateSql).toContain('RETURNING *')
    const json = await response.json()
    expect(json.data).toMatchObject({ id: 'NS-1', Quantity: 5 })
  })

  it('returns no rows when the stored Quantity no longer matches', async () => {
    const { response } = await postCasUpdate([])

    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.data).toEqual([])
  })
})