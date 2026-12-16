import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { AppConfigAPI } from '../api/entities'
import {
  DEFAULT_TRACK_NEEDLE_RULES,
  TRACK_NEEDLE_CONFIG_KEY,
  TRACK_NEEDLE_STORAGE_KEY,
  normalizeGaugeKey,
  normalizeTypeKey,
  normalizeManufacturerKey,
  inferSpecsFromMachineCode,
  resolveMachineSpecsForRequest,
  findMatchingTrackNeedleRule,
  resolveTrackNeedleItems,
  mergeTrackNeedleRules,
  summarizeSpareNeedlesByMonthAndYear,
  loadTrackNeedleConfigDB,
  saveTrackNeedleConfigDB,
} from './trackNeedleConfig'

describe('trackNeedleConfig pure functions', () => {
  it('normalizes gauge, type, and manufacturer keys accurately', () => {
    expect(normalizeGaugeKey('44')).toBe('44G')
    expect(normalizeGaugeKey('28 G')).toBe('28G')
    expect(normalizeTypeKey('Single')).toBe('S')
    expect(normalizeTypeKey('Double')).toBe('D')
    expect(normalizeTypeKey('D.Jac.')).toBe('D.Jac.')
    expect(normalizeManufacturerKey('MAYER&CIE')).toBe('Mayer')
    expect(normalizeManufacturerKey('Well knit')).toBe('Wellknit')
  })

  it('infers machine specs from Gemma Knit machine codes when DB record is not provided', () => {
    expect(inferSpecsFromMachineCode('DP-348M')).toEqual({
      gauge: '44G',
      type: 'D',
      manufacturer: 'Mayer',
    })
    expect(inferSpecsFromMachineCode('SA301-M')).toEqual({
      gauge: '28G',
      type: 'S',
      manufacturer: 'Mayer',
    })
    expect(inferSpecsFromMachineCode('DG-341M')).toEqual({
      gauge: '18G',
      type: 'D.Jac.',
      manufacturer: 'Mayer',
    })
  })

  it('resolves machine specs and auto-maps Track needle codes for DP-348M (44G | D | Mayer)', () => {
    const snr = {
      machine_mc: 'DP-348M',
      gauge: '44G',
      tracks_requested: {
        dial: { t1: 0, t2: 0 },
        cylinder: { t1: 100, t2: 100, t3: 0, t4: 0 },
      },
    }

    const specs = resolveMachineSpecsForRequest(snr, null, [])
    expect(specs.gauge).toBe('44G')
    expect(specs.type).toBe('D')
    expect(specs.manufacturer).toBe('Mayer')

    const items = resolveTrackNeedleItems({
      tracksRequested: snr.tracks_requested,
      gauge: specs.gauge,
      type: specs.type,
      manufacturer: specs.manufacturer,
      rules: DEFAULT_TRACK_NEEDLE_RULES,
    })

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      trackKey: 'cyl_t1',
      trackLabel: 'Cyl T1',
      needleCode: 'VO-LC88.26G001',
      quantity: 100,
    })
    expect(items[1]).toMatchObject({
      trackKey: 'cyl_t2',
      trackLabel: 'Cyl T2',
      needleCode: 'VOTA-LC88.26G001',
      quantity: 100,
    })
  })

  it('resolves Track needle codes for SA301-M (28G | S | Mayer) including Sinker', () => {
    const rule = findMatchingTrackNeedleRule(DEFAULT_TRACK_NEEDLE_RULES, {
      gauge: '28',
      type: 'S',
      manufacturer: 'Mayer',
    })
    expect(rule).toBeTruthy()

    const items = resolveTrackNeedleItems({
      tracksRequested: {
        dial: { singker: 50 },
        cylinder: { t1: 50, t4: 100 },
      },
      gauge: '28G',
      type: 'S',
      manufacturer: 'Mayer',
    })

    expect(items.map((i) => ({ track: i.trackLabel, code: i.needleCode, qty: i.quantity }))).toEqual([
      { track: 'Dial Singker', code: 'SNK 56.20 G1', qty: 50 },
      { track: 'Cyl T1', code: 'WO146.41G0028', qty: 50 },
      { track: 'Cyl T4', code: 'WO146.41G0025', qty: 100 },
    ])
  })

  it('summarizes monthly (Jan-Dec) and yearly spare needle requisitions per machine', () => {
    const requests = [
      {
        id: '1',
        request_no: 'SNR-001',
        machine_mc: 'DP-348M',
        gauge: '44G',
        status: 'PREPARED',
        prepared_at: '2026-01-15T08:00:00Z',
        issued_items: [{ quantity: 100 }, { quantity: 100 }],
      },
      {
        id: '2',
        request_no: 'SNR-002',
        machine_mc: 'DP-348M',
        gauge: '44G',
        status: 'COMPLETED',
        prepared_at: '2026-11-20T08:00:00Z',
        issued_items: [{ quantity: 150 }],
      },
      {
        id: '3',
        request_no: 'SNR-003',
        machine_mc: 'SA301-M',
        gauge: '28G',
        status: 'PENDING', // pending should not be counted
        created_at: '2026-11-21T08:00:00Z',
        tracks_requested: { cylinder: { t1: 100 } },
      },
    ]

    const summary = summarizeSpareNeedlesByMonthAndYear(requests, '2026')
    expect(summary.activeYear).toBe('2026')
    expect(summary.yearlyFactoryTotal).toBe(350)
    expect(summary.yearlyRequestCount).toBe(2)
    expect(summary.machineRows).toHaveLength(1)
    expect(summary.machineRows[0].machineMc).toBe('DP-348M')
    expect(summary.machineRows[0].monthlyTotals[0]).toBe(200) // Jan
    expect(summary.machineRows[0].monthlyTotals[10]).toBe(150) // Nov
    expect(summary.machineRows[0].yearlyTotal).toBe(350)
  })

  it('preserves topmost duplicate-key rule edits and supports replaceAll rule deletion', () => {
    const customListWithDup = [
      {
        id: 'rule-new-top',
        gauge: '28G',
        type: 'S',
        manufacturer: 'Mayer',
        tracks: { cyl_t1: 'CUSTOM-TOP-CODE-01' },
      },
      {
        id: 'rule-old-bottom',
        gauge: '28G',
        type: 'S',
        manufacturer: 'Mayer',
        tracks: { cyl_t1: 'OLD-BOTTOM-CODE' },
      },
    ]

    const merged = mergeTrackNeedleRules(customListWithDup)
    const mayer28S = merged.find((r) => r.gauge === '28G' && r.type === 'S' && r.manufacturer === 'Mayer')
    expect(mayer28S.tracks.cyl_t1).toBe('CUSTOM-TOP-CODE-01')

    // With replaceAll: true, only the explicitly provided rules remain
    const replaced = mergeTrackNeedleRules([customListWithDup[0]], { replaceAll: true })
    expect(replaced).toHaveLength(1)
    expect(replaced[0].tracks.cyl_t1).toBe('CUSTOM-TOP-CODE-01')
  })

  describe('loadTrackNeedleConfigDB / saveTrackNeedleConfigDB persistence', () => {
    beforeEach(() => {
      localStorage.removeItem(TRACK_NEEDLE_STORAGE_KEY)
    })

    afterEach(() => {
      vi.restoreAllMocks()
      localStorage.removeItem(TRACK_NEEDLE_STORAGE_KEY)
    })

    it('writes key/value columns to AppConfigAPI and honors replaceAll in localStorage fallback', async () => {
      const customRule = {
        id: 'rule-only-1',
        gauge: '28G',
        type: 'S',
        manufacturer: 'Mayer',
        tracks: { cyl_t1: 'CUSTOM-TEST-01' },
      }
      vi.spyOn(AppConfigAPI, 'list').mockResolvedValueOnce([])
      const createSpy = vi.spyOn(AppConfigAPI, 'create').mockResolvedValueOnce({ id: 'CFG_TRACK_NEEDLE_CONFIG' })

      await saveTrackNeedleConfigDB([customRule], { replaceAll: true })

      expect(createSpy).toHaveBeenCalledTimes(1)
      const [payload] = createSpy.mock.calls[0]
      expect(payload.key).toBe(TRACK_NEEDLE_CONFIG_KEY)
      expect(typeof payload.value).toBe('string')
      expect(payload).not.toHaveProperty('config_key')
      expect(payload).not.toHaveProperty('config_value')

      // When cloud read fails, fallback must preserve replaceAll: true
      vi.spyOn(AppConfigAPI, 'list').mockRejectedValueOnce(new Error('offline'))
      const loadedFallback = await loadTrackNeedleConfigDB()
      expect(loadedFallback).toHaveLength(1)
      expect(loadedFallback[0].tracks.cyl_t1).toBe('CUSTOM-TEST-01')
    })

    it('B-2: cloud-empty load (updatedAt null) rejects a save when another admin created the row meanwhile', async () => {
      const createdRule = {
        id: 'rule-created',
        gauge: '28G',
        type: 'S',
        manufacturer: 'Mayer',
        tracks: { cyl_t1: 'FIRST-ADMIN-CODE' },
      }
      // Modal opened while cloud has no row -> loadedVersion = null
      vi.spyOn(AppConfigAPI, 'list').mockResolvedValueOnce([])
      const loaded = await loadTrackNeedleConfigDB({ withMeta: true })
      expect(loaded.updatedAt).toBeNull()
      expect(loaded.failed).toBe(false)

      // Another admin creates the row before this modal saves
      vi.spyOn(AppConfigAPI, 'list').mockResolvedValueOnce([
        {
          id: 'CFG_TRACK_NEEDLE_CONFIG',
          key: TRACK_NEEDLE_CONFIG_KEY,
          value: JSON.stringify({ rules: [createdRule], replaceAll: true }),
          updated_at: '2026-12-16T10:00:00.000Z',
        },
      ])
      const updateSpy = vi.spyOn(AppConfigAPI, 'update').mockResolvedValue({})
      await expect(saveTrackNeedleConfigDB([createdRule], {
        replaceAll: true,
        expectedUpdatedAt: loaded.updatedAt,
      })).rejects.toMatchObject({ code: 'TRACK_NEEDLE_CONFIG_CONFLICT' })
      expect(updateSpy).not.toHaveBeenCalled()
    })
  })
})
