import { describe, it, expect, vi } from 'vitest'
import { cleanupExpiredLineAuthRows } from './line-webhook.js'

describe('LINE auth row cleanup', () => {
  it('deletes expired magic-link and login-session rows', async () => {
    const run = vi.fn().mockResolvedValue({})
    const prepare = vi.fn(() => ({ run }))

    await cleanupExpiredLineAuthRows({ prepare })

    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("key LIKE 'line_magic_%'"))
    expect(prepare.mock.calls[0][0]).toContain("key LIKE 'line_login_session_%'")
    expect(prepare.mock.calls[0][0]).toContain("datetime('now', '-1 day')")
    expect(run).toHaveBeenCalled()
  })

  it('never throws when the cleanup query fails', async () => {
    await expect(cleanupExpiredLineAuthRows({
      prepare: () => ({ run: async () => { throw new Error('db down') } }),
    })).resolves.toBeUndefined()
  })
})
