import { describe, it, expect, vi } from 'vitest'
import { readLiveSourceJobResult } from './workOrderLiveSource'

// BUG-023: a live read that fails because the row was deleted must be reported
// as `missing` so the write paths abort instead of saving the render snapshot
// (which would recreate the deleted row). Transient read failures keep the old
// snapshot fallback.
describe('BUG-023: readLiveSourceJobResult distinguishes deleted rows from transient failures', () => {
  const job = { id: 'wo-live-1', Job_ID: 'JOB-LIVE-1', Status: 'IN_PROGRESS', Comment: 'ซ่อมมอเตอร์' }

  it('reports missing for a Supabase PGRST116 deleted row', async () => {
    const err = Object.assign(
      new Error('JSON object requested, multiple (or no) rows returned'),
      { code: 'PGRST116' }
    )
    const workOrderApi = { get: vi.fn().mockRejectedValue(err) }

    const res = await readLiveSourceJobResult({ job, workOrderApi })

    expect(res).toEqual({ job: null, liveVersion: undefined, missing: true })
  })

  it('reports missing for an HTTP 404 deleted row', async () => {
    const err = Object.assign(new Error('Not Found'), { status: 404 })
    const workOrderApi = { get: vi.fn().mockRejectedValue(err) }

    const res = await readLiveSourceJobResult({ job, workOrderApi })

    expect(res).toEqual({ job: null, liveVersion: undefined, missing: true })
  })

  it('falls back to the snapshot (no missing marker) for a transient read error', async () => {
    const workOrderApi = { get: vi.fn().mockRejectedValue(new Error('network down')) }

    const res = await readLiveSourceJobResult({ job, workOrderApi })

    expect(res).toEqual({ job, liveVersion: undefined })
    expect(res.missing).toBeUndefined()
  })

  it('returns the live row and its version on a successful read', async () => {
    const live = { ...job, Status: 'WAITING_PARTS', updated_at: 'U7' }
    const workOrderApi = { get: vi.fn().mockResolvedValue(live) }

    const res = await readLiveSourceJobResult({ job, workOrderApi })

    expect(res).toEqual({ job: live, liveVersion: 'U7' })
  })
})

describe('BUG-053: transport 404 is not a deleted row', () => {
  it('falls back to the snapshot for a plain "404 Not Found" transport error', async () => {
    const job = { id: 'wo-live-404', Job_ID: 'JOB-LIVE-404' }
    const err = Object.assign(new Error('404 Not Found'), { status: 404 })
    const workOrderApi = { get: vi.fn().mockRejectedValue(err) }

    const res = await readLiveSourceJobResult({ job, workOrderApi })

    expect(res).toEqual({ job, liveVersion: undefined })
    expect(res.missing).toBeUndefined()
  })

  it('falls back to the snapshot for other generic status-404 transport messages', async () => {
    const job = { id: 'wo-live-404-generic', Job_ID: 'JOB-LIVE-404-GENERIC' }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const results = await Promise.all(
        ['HTTP 404 Not Found', 'Request failed with status 404', ''].map((message) => {
          const err = Object.assign(new Error(message), { status: 404 })
          const workOrderApi = { get: vi.fn().mockRejectedValue(err) }
          return readLiveSourceJobResult({ job, workOrderApi })
        })
      )

      results.forEach((res) => {
        expect(res).toEqual({ job, liveVersion: undefined })
        expect(res.missing).toBeUndefined()
      })
    } finally {
      warn.mockRestore()
    }
  })
})

describe('BUG-037: a null live read is a deleted row, not a snapshot fallback', () => {
  it('reports missing when get resolves null', async () => {
    const job = { id: 'wo-live-null', Job_ID: 'JOB-LIVE-NULL' }
    const res = await readLiveSourceJobResult({ job, workOrderApi: { get: vi.fn().mockResolvedValue(null) } })

    expect(res).toEqual({ job: null, liveVersion: undefined, missing: true })
  })
})
