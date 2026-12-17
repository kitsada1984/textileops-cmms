import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  errors: {},
  blob: {
    needle_sets: [{ id: 'legacy-set', setId: 'LEGACY-SET', quantity: 5 }],
    needle_history_logs: [{ id: 'legacy-log', setId: 'LEGACY-SET', actionType: 'รับเข้า' }],
    spare_needle_requests: [{ id: 'legacy-req', request_no: 'LEGACY-REQ', status: 'PENDING' }],
  },
  getSystemConfig: vi.fn(async (key, options) => {
    if (options?.withMeta) return { value: mocks.blob[key] ?? options.defaultValue, updatedAt: null }
    return mocks.blob[key] !== undefined ? mocks.blob[key] : options?.defaultValue
  }),
  saveSystemConfig: vi.fn(async () => true),
  saveSystemConfigVersioned: vi.fn(async () => true),
  deleteSystemConfig: vi.fn(async () => true),
}))

vi.mock('./dbClient', () => {
  const listResult = (table) => ({
    data: mocks.errors[table] ? null : [],
    error: mocks.errors[table] || null,
  })
  return {
    getActiveDbProvider: () => 'd1',
    db: {
      from: (table) => ({
        select: () => ({
          order: async () => listResult(table),
          then: (resolve, reject) => Promise.resolve(listResult(table)).then(resolve, reject),
        }),
      }),
    },
  }
})

vi.mock('../modules/systemConfig', () => ({
  getSystemConfig: mocks.getSystemConfig,
  saveSystemConfig: mocks.saveSystemConfig,
  saveSystemConfigVersioned: mocks.saveSystemConfigVersioned,
  deleteSystemConfig: mocks.deleteSystemConfig,
}))

import { NeedleSetAPI, NeedleHistoryAPI, SpareNeedleRequestAPI, CenterCheckAPI, NeedleConditionAPI } from './entities'

describe('AO-6: table list APIs do not swallow auth/permission or server errors', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.errors = {}
  })

  for (const [name, callList, table] of [
    ['SpareNeedleRequestAPI', () => SpareNeedleRequestAPI.list(), 'spare_needle_requests'],
    ['NeedleSetAPI', () => NeedleSetAPI.list(), 'needle_sets'],
    ['NeedleHistoryAPI', () => NeedleHistoryAPI.list(), 'needle_history_logs'],
  ]) {
    for (const error of [
      { message: 'Unauthorized', status: 401 },
      { message: 'Forbidden', status: 403 },
      { message: 'Internal Server Error', status: 500 },
      { message: 'Bad Gateway', status: 502 },
    ]) {
      it(`${name}.list propagates ${error.status} instead of returning stale fallback data`, async () => {
        mocks.errors[table] = error

        await expect(callList()).rejects.toThrow(error.message)
        expect(mocks.getSystemConfig).not.toHaveBeenCalled()
      })
    }
  }

  for (const [name, callList, table] of [
    ['SpareNeedleRequestAPI', () => SpareNeedleRequestAPI.list(), 'spare_needle_requests'],
    ['NeedleSetAPI', () => NeedleSetAPI.list(), 'needle_sets'],
    ['NeedleHistoryAPI', () => NeedleHistoryAPI.list(), 'needle_history_logs'],
  ]) {
    it(`${name}.list keeps the legacy fallback for a missing table`, async () => {
      mocks.errors[table] = { message: `no such table: ${table}` }

      await expect(callList()).resolves.toEqual(expect.any(Array))
      expect(mocks.getSystemConfig).toHaveBeenCalled()
    })
  }

  it('NeedleSetAPI.list keeps the A-1 legacy behavior for an unclassified read failure', async () => {
    mocks.errors.needle_sets = { message: 'D1 read failed' }

    await expect(NeedleSetAPI.list()).resolves.toEqual(expect.any(Array))
    expect(mocks.getSystemConfig).toHaveBeenCalled()
  })

  for (const [name, callList, table] of [
    ['SpareNeedleRequestAPI', () => SpareNeedleRequestAPI.list(), 'spare_needle_requests'],
    ['NeedleSetAPI', () => NeedleSetAPI.list(), 'needle_sets'],
    ['NeedleHistoryAPI', () => NeedleHistoryAPI.list(), 'needle_history_logs'],
  ]) {
    for (const error of [
      { message: `permission denied for table ${table}`, code: '42501' },
      { message: 'JWT expired', code: 'PGRST301' },
      { message: 'new row violates row-level security policy', code: '42501' },
      { message: 'invalid JWT: token is expired', code: 'PGRST302' },
    ]) {
      it(`${name}.list propagates Supabase-shaped ${error.code} error instead of stale fallback`, async () => {
        mocks.errors[table] = error

        await expect(callList()).rejects.toThrow(error.message)
        expect(mocks.getSystemConfig).not.toHaveBeenCalled()
      })
    }
  }

  for (const [name, callList, table] of [
    ['CenterCheckAPI', () => CenterCheckAPI.list(), 'center_checks'],
    ['NeedleConditionAPI', () => NeedleConditionAPI.list(), 'needle_conditions'],
  ]) {
    for (const error of [
      { message: 'Unauthorized', status: 401 },
      { message: 'Forbidden', status: 403 },
      { message: 'Internal Server Error', status: 500 },
      { message: `permission denied for table ${table}`, code: '42501' },
      { message: 'JWT expired', code: 'PGRST301' },
    ]) {
      it(`${name}.list propagates ${error.message} instead of returning cached/default rows`, async () => {
        mocks.errors[table] = error

        await expect(callList()).rejects.toThrow(error.message)
        expect(mocks.getSystemConfig).not.toHaveBeenCalled()
      })
    }
  }
})
