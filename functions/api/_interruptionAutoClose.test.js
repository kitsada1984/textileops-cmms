import { describe, expect, it, vi } from 'vitest'
import { autoCloseInterruptionsForCompletedRepair } from './_interruptionAutoClose.js'

describe('functions/api/_interruptionAutoClose.js', () => {
  it('filters SQL by active status and target_req_id LIKE and updates with CAS', async () => {
    const startTime = '2026-12-24T04:00:00.000Z'
    const nowIso = '2026-12-24T04:45:00.000Z'
    const captured = []
    const workorders = [
      {
        id: 'wo-open',
        updated_at: '2026-12-24T04:05:00.000Z',
        Status: 'WAITING_TECH',
        Comment: JSON.stringify({
          interruption_logs: [
            {
              id: 'INT-1',
              start_time: startTime,
              end_time: null,
              is_active: true,
              target_req_id: 'rr-9',
            },
          ],
        }),
      },
    ]

    const db = {
      prepare: (sql) => ({
        bind: (...args) => {
          captured.push({ sql, args })
          return {
            all: async () => ({ results: workorders.map((w) => ({ ...w })) }),
            run: async () => {
              const target = workorders.find((w) => w.id === args[2] && w.updated_at === args[3])
              if (!target) return { meta: { changes: 0 } }
              target.Comment = args[0]
              target.updated_at = args[1]
              return { meta: { changes: 1 } }
            },
          }
        },
      }),
    }

    const res = await autoCloseInterruptionsForCompletedRepair(
      db,
      { id: 'rr-9', request_no: 'RR-0009' },
      nowIso
    )
    expect(res.closedCount).toBe(1)
    expect(captured[0].sql).toContain("NOT IN ('COMPLETED', 'CANCELLED'")
    expect(captured[0].sql).toContain('Comment LIKE ?')
    expect(captured[0].args).toEqual(['%rr-9%', '%RR-0009%'])
    expect(captured[1].sql).toContain('AND updated_at = ?')

    const closed = JSON.parse(workorders[0].Comment).interruption_logs[0]
    expect(closed).toMatchObject({
      is_active: false,
      end_time: nowIso,
      duration_minutes: 45,
      return_mode: 'POOL',
      returned_to_pool: true,
      auto_closed_by_repair: 'RR-0009',
    })
  })

  it('logs warning and skips clobbering on CAS mismatch', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const db = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({
            results: [
              {
                id: 'wo-race',
                updated_at: '2026-12-24T04:05:00.000Z',
                Comment: JSON.stringify({
                  interruption_logs: [
                    { id: 'INT-2', start_time: '2026-12-24T04:00:00.000Z', end_time: null, is_active: true, target_req_id: 'rr-race' },
                  ],
                }),
              },
            ],
          }),
          run: async () => ({ meta: { changes: 0 } }),
        }),
      }),
    }

    const res = await autoCloseInterruptionsForCompletedRepair(db, { id: 'rr-race', request_no: 'RR-RACE' })
    expect(res.closedCount).toBe(0)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('CAS mismatch'))
    warnSpy.mockRestore()
  })
})
