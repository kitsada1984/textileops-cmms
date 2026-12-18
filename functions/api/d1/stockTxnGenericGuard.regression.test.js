import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost } from './query'
import * as authModule from '../_auth'

describe('A3: generic stocktransactions update/delete are rejected', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(authModule, 'verifyAuthToken').mockResolvedValue({ user: 'admin', role: 'admin' })
  })

  function request(action) {
    return new Request('https://test/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
      body: JSON.stringify({
        table: 'stocktransactions',
        action,
        data: { Qty_Change: 99 },
        filters: [{ column: 'id', op: 'eq', value: 'txn-1' }],
      }),
    })
  }

  it('rejects a generic ledger update before writing', async () => {
    const response = await onRequestPost({ request: request('update'), env: { DB: {} } })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(/endpoint สต็อกแบบ atomic/)
  })

  it('rejects a generic ledger delete before reading or writing', async () => {
    const response = await onRequestPost({ request: request('delete'), env: { DB: {} } })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(/endpoint สต็อกแบบ atomic/)
  })

  it('rejects a generic ledger upsert that could rewrite an existing row', async () => {
    const response = await onRequestPost({ request: request('upsert'), env: { DB: {} } })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(/endpoint สต็อกแบบ atomic/)
  })

  it('does not block updates to other tables', async () => {
    const DB = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: [] }),
          first: async () => null,
          run: async () => ({ meta: { changes: 0 } }),
        }),
      }),
    }
    const response = await onRequestPost({
      request: new Request('https://test/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
        body: JSON.stringify({
          table: 'machines',
          action: 'update',
          data: { Mc: 'MC-01' },
          filters: [{ column: 'id', op: 'eq', value: 'm-1' }],
        }),
      }),
      env: { DB },
    })

    expect(response.status).toBe(200)
  })
})
