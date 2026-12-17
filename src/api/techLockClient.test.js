import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./dbClient', () => ({ getActiveDbProvider: vi.fn(() => 'd1') }))
vi.mock('./d1Client', () => ({ getAuthToken: vi.fn(() => 'tok-123') }))

import { getActiveDbProvider } from './dbClient'
import { getAuthToken } from './d1Client'
import {
  TECH_LOCK_ENDPOINT,
  claimTechnicianLocks,
  commitTechnicianLocks,
  releaseTechnicianLocks,
  resolveLockHolderIdentity,
  normalizeTechNames,
} from './techLockClient'

function jsonRes(body, status = 200, statusText = 'OK') {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    json: async () => body,
  }
}

describe('techLockClient', () => {
  const realFetch = global.fetch

  beforeEach(() => {
    getActiveDbProvider.mockReturnValue('d1')
    getAuthToken.mockReturnValue('tok-123')
  })

  afterEach(() => {
    global.fetch = realFetch
    vi.restoreAllMocks()
  })

  it('is a no-op outside the D1 provider', async () => {
    getActiveDbProvider.mockReturnValue('supabase')
    const fetchSpy = vi.fn()
    global.fetch = fetchSpy

    const claim = await claimTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', techs: ['ช่างA'] })
    const commit = await commitTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', techs: ['ช่างA'], leaseId: 'lease-1' })
    const release = await releaseTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1' })

    expect(claim).toMatchObject({ ok: true, skipped: true })
    expect(commit).toMatchObject({ ok: true, skipped: true })
    expect(release).toMatchObject({ ok: true, skipped: true })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('posts claim with the bearer token and maps a 200 lease response', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      jsonRes({
        data: {
          ok: true,
          claimed: ['ช่างA', 'ช่างB'],
          newlyClaimed: ['ช่างA'],
          alreadyOwned: ['ช่างB'],
          leaseId: 'lease-1',
          expiresAt: '2026-12-15T10:02:00.000Z',
        },
        error: null,
      })
    )
    global.fetch = fetchSpy

    const result = await claimTechnicianLocks({
      holderType: 'WORK_ORDER',
      holderId: 'wo-1',
      holderAliases: ['wo-1', 'JOB-1', 'wo-1'],
      holderLabel: 'MC-01 KI-01',
      techs: ['ช่างA', 'ช่างB'],
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe(TECH_LOCK_ENDPOINT)
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer tok-123')
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({
      action: 'claim',
      holderType: 'WORK_ORDER',
      holderId: 'wo-1',
      holderAliases: ['wo-1', 'JOB-1'],
      holderLabel: 'MC-01 KI-01',
      techs: ['ช่างA', 'ช่างB'],
    })
    expect(result).toEqual({
      ok: true,
      claimed: ['ช่างA', 'ช่างB'],
      newlyClaimed: ['ช่างA'],
      alreadyOwned: ['ช่างB'],
      leaseId: 'lease-1',
      expiresAt: '2026-12-15T10:02:00.000Z',
    })
  })

  it('omits the Authorization header when there is no auth token', async () => {
    getAuthToken.mockReturnValue('')
    const fetchSpy = vi.fn().mockResolvedValue(jsonRes({ data: { ok: true, claimed: [], leaseId: 'L' } }))
    global.fetch = fetchSpy

    await claimTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', techs: ['ช่างA'] })

    const [, init] = fetchSpy.mock.calls[0]
    expect(init.headers.Authorization).toBeUndefined()
  })

  it('maps a 409 claim to busy with conflicts', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      jsonRes(
        {
          data: null,
          error: 'TECH_BUSY',
          conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-2', holderLabel: 'MC-02' }],
        },
        409,
        'Conflict'
      )
    )

    const result = await claimTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', techs: ['ช่างA'] })

    expect(result).toMatchObject({
      ok: false,
      busy: true,
      code: 'TECH_BUSY',
      conflicts: [{ tech: 'ช่างA', holderType: 'WORK_ORDER', holderId: 'wo-2', holderLabel: 'MC-02' }],
    })
  })

  it('maps a 503 claim to unavailable', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      jsonRes({ data: null, error: 'TECH_LOCK_TABLE_MISSING' }, 503, 'Service Unavailable')
    )

    const result = await claimTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', techs: ['ช่างA'] })

    expect(result).toMatchObject({
      ok: false,
      unavailable: true,
      error: 'TECH_LOCK_TABLE_MISSING',
      code: 'TECH_LOCK_TABLE_MISSING',
    })
  })

  it('maps a network error claim to unavailable', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch'))

    const result = await claimTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', techs: ['ช่างA'] })

    expect(result).toMatchObject({ ok: false, unavailable: true, error: 'Failed to fetch' })
  })

  it('commits the lease and maps a 200 response', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      jsonRes({ data: { ok: true, committed: ['ช่างA'], leaseId: 'lease-1' }, error: null })
    )
    global.fetch = fetchSpy

    const result = await commitTechnicianLocks({
      holderType: 'WORK_ORDER',
      holderId: 'wo-1',
      holderAliases: ['wo-1'],
      techs: ['ช่างA'],
      leaseId: 'lease-1',
    })

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(body).toMatchObject({ action: 'commit', leaseId: 'lease-1', techs: ['ช่างA'] })
    expect(result).toEqual({ ok: true, committed: ['ช่างA'] })
  })

  it('maps a 409 LEASE_LOST commit to leaseLost', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      jsonRes(
        { data: null, error: 'LEASE_LOST', conflicts: [{ tech: 'ช่างA', holderId: 'wo-2' }] },
        409,
        'Conflict'
      )
    )

    const result = await commitTechnicianLocks({
      holderType: 'WORK_ORDER',
      holderId: 'wo-1',
      techs: ['ช่างA'],
      leaseId: 'lease-1',
    })

    expect(result).toMatchObject({
      ok: false,
      leaseLost: true,
      error: 'LEASE_LOST',
      conflicts: [{ tech: 'ช่างA', holderId: 'wo-2' }],
    })
  })

  it('maps a 500 commit to unavailable', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonRes({ data: null, error: 'boom' }, 500, 'Server Error'))

    const result = await commitTechnicianLocks({
      holderType: 'WORK_ORDER',
      holderId: 'wo-1',
      techs: ['ช่างA'],
      leaseId: 'lease-1',
    })

    expect(result).toMatchObject({ ok: false, unavailable: true, error: 'boom' })
  })

  it('releases with and without a lease id', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonRes({ data: { ok: true, released: 2 }, error: null }))
    global.fetch = fetchSpy

    const withLease = await releaseTechnicianLocks({
      holderType: 'WORK_ORDER',
      holderId: 'wo-1',
      techs: ['ช่างA'],
      leaseId: 'lease-1',
    })
    expect(withLease).toEqual({ ok: true, released: 2 })
    const leaseBody = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(leaseBody).toMatchObject({ action: 'release', leaseId: 'lease-1', techs: ['ช่างA'] })

    const terminal = await releaseTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1' })
    expect(terminal).toEqual({ ok: true, released: 2 })
    const terminalBody = JSON.parse(fetchSpy.mock.calls[1][1].body)
    expect(terminalBody.action).toBe('release')
    expect(terminalBody.leaseId).toBeUndefined()
    expect(terminalBody.techs).toBeUndefined()
  })

  it('release never throws and warns when the request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'))

    const networkResult = await releaseTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1', leaseId: 'L' })
    expect(networkResult).toMatchObject({ ok: false, released: 0, error: 'offline' })

    global.fetch = vi.fn().mockResolvedValue(jsonRes({ data: null, error: 'nope' }, 500, 'Server Error'))
    const errorResult = await releaseTechnicianLocks({ holderType: 'WORK_ORDER', holderId: 'wo-1' })
    expect(errorResult).toMatchObject({ ok: false, released: 0, error: 'nope' })
    expect(warn).toHaveBeenCalledTimes(2)
  })

  describe('resolveLockHolderIdentity', () => {
    it('resolves a work order id, aliases and MC/KI label', () => {
      const identity = resolveLockHolderIdentity(
        {
          id: 'wo-1',
          _id: 'legacy-1',
          WO_ID: 'JOB-001',
          Job_ID: 'JOB-001',
          'Job ID': 'JOB-001',
          MC: 'GK1-01',
          KI: 'KI-9',
        },
        'WORK_ORDER'
      )

      expect(identity).toEqual({
        holderType: 'WORK_ORDER',
        holderId: 'wo-1',
        holderAliases: ['wo-1', 'legacy-1', 'JOB-001'],
        holderLabel: 'GK1-01 KI-9',
      })
    })

    it('truncates a long work order label to 200 characters', () => {
      const identity = resolveLockHolderIdentity(
        { id: 'wo-2', MC: 'M'.repeat(150), KI: 'K'.repeat(150) },
        'WORK_ORDER'
      )

      expect(identity.holderLabel).toHaveLength(200)
    })

    it('resolves a repair request id, aliases and label', () => {
      const identity = resolveLockHolderIdentity(
        { id: 'rr-1', _id: 'rr-legacy', request_no: 'RR2026-0001', machine_mc: 'MC-77', MC: 'ignored' },
        'REPAIR'
      )

      expect(identity).toEqual({
        holderType: 'REPAIR',
        holderId: 'rr-1',
        holderAliases: ['rr-1', 'rr-legacy', 'RR2026-0001'],
        holderLabel: 'RR2026-0001 MC-77',
      })
    })

    it('falls back to request_no when a repair has no row id', () => {
      const identity = resolveLockHolderIdentity({ request_no: 'RR2026-0002' }, 'REPAIR')
      expect(identity.holderId).toBe('RR2026-0002')
      expect(identity.holderAliases).toEqual(['RR2026-0002'])
      expect(identity.holderLabel).toBe('RR2026-0002')
    })

    it('resolves a create id string', () => {
      const identity = resolveLockHolderIdentity('  JOB-NEW-1  ', 'WORK_ORDER')
      expect(identity).toEqual({
        holderType: 'WORK_ORDER',
        holderId: 'JOB-NEW-1',
        holderAliases: ['JOB-NEW-1'],
        holderLabel: null,
      })
    })
  })

  it('normalizes technician names (trim, dedupe, split comma lists)', () => {
    expect(normalizeTechNames([' ช่างA ', 'ช่างA', 'ช่างB, ช่างC'])).toEqual(['ช่างA', 'ช่างB', 'ช่างC'])
    expect(normalizeTechNames(null)).toEqual([])
  })
})
