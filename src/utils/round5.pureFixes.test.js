import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AppConfigAPI } from '../api/entities'
import {
  TRACK_NEEDLE_STORAGE_KEY,
  loadTrackNeedleConfigDB,
  saveTrackNeedleConfigDB,
} from './trackNeedleConfig'
import { getGoogleDriveFileId, getDirectImageUrl, getImageFallbackUrls } from './imageUrlUtils'
import { matchSwapHistoryEntry, matchUpdateHistoryEntry } from './swapCompare'
import { generateMachinePdfProps, generateCylinderPdfProps } from '../modules/document/documentGenerators'

describe('round 5 pure utility regressions', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('A-9: clears stale track-needle cache when the cloud has no config row', async () => {
    localStorage.setItem(TRACK_NEEDLE_STORAGE_KEY, JSON.stringify({
      replaceAll: true,
      rules: [{
        id: 'stale-rule',
        gauge: '28G',
        type: 'S',
        manufacturer: 'Mayer',
        tracks: { cyl_t1: 'STALE-CODE' },
      }],
    }))
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([])

    const loaded = await loadTrackNeedleConfigDB()

    expect(loaded.some((r) => r?.tracks?.cyl_t1 === 'STALE-CODE')).toBe(false)
    expect(localStorage.getItem(TRACK_NEEDLE_STORAGE_KEY)).toBeNull()
  })

  it('A-9: does not write localStorage when the cloud save fails', async () => {
    const previousRaw = JSON.stringify({ replaceAll: false, rules: [] })
    localStorage.setItem(TRACK_NEEDLE_STORAGE_KEY, previousRaw)
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([])
    vi.spyOn(AppConfigAPI, 'create').mockRejectedValueOnce(new Error('network down'))

    await expect(saveTrackNeedleConfigDB([{
      id: 'new-rule',
      gauge: '28G',
      type: 'S',
      manufacturer: 'Mayer',
      tracks: { cyl_t1: 'NEW-CODE' },
    }], { replaceAll: true })).rejects.toThrow('network down')

    expect(localStorage.getItem(TRACK_NEEDLE_STORAGE_KEY)).toBe(previousRaw)
  })

  it('A-9: saves an existing track-needle config with compare-and-set', async () => {
    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([{
      id: 'cfg-track',
      key: 'track_needle_config',
      value: '{"rules":[]}',
      updated_at: 'TRACK-V1',
    }])
    const updateCas = vi.spyOn(AppConfigAPI, 'updateCas').mockResolvedValue({})

    await saveTrackNeedleConfigDB([{
      id: 'rule-1',
      gauge: '28G',
      type: 'S',
      manufacturer: 'Mayer',
      tracks: { cyl_t1: 'CAS-CODE' },
    }], { replaceAll: true })

    expect(updateCas).toHaveBeenCalledWith(
      'cfg-track',
      expect.objectContaining({ value: expect.any(String) }),
      expect.objectContaining({ expectedUpdatedAt: 'TRACK-V1' })
    )
  })

  it('A-13: only treats id= as a Drive file id on Google Drive hostnames', () => {
    const external = 'https://example.com/photo?id=abc_123'
    expect(getGoogleDriveFileId(external)).toBeNull()
    expect(getDirectImageUrl(external)).toBe(external)
    expect(getImageFallbackUrls(external)).toEqual([external])

    const drive = 'https://drive.google.com/open?id=abc_123'
    expect(getGoogleDriveFileId(drive)).toBe('abc_123')
    expect(getDirectImageUrl(drive, 'w200')).toBe('https://lh3.googleusercontent.com/d/abc_123=s200')
  })

  it('A-10: matches cylinder/machine history by exact token, not substring', () => {
    const swap = {
      in: { serial: 'CYL-10', mc: 'MC-10' },
      out: { serial: 'CYL-2', mc: 'MC-20' },
      comment: 'swap CYL-10 and CYL-2',
    }
    expect(matchSwapHistoryEntry(swap, 'CYL-10 <-> CYL-2', {
      targetSerial: 'CYL-1', targetMc: 'MC-1', targetId: '',
    })).toBe(false)
    expect(matchSwapHistoryEntry(swap, 'CYL-10 <-> CYL-2', {
      targetSerial: 'CYL-10', targetMc: '', targetId: '',
    })).toBe(true)
    expect(matchSwapHistoryEntry(swap, 'CYL-10 <-> CYL-2', {
      targetSerial: '', targetMc: 'MC-10', targetId: '',
    })).toBe(true)

    const update = {
      serial: 'CYL-10',
      mcFrom: 'MC-10',
      mcTo: 'MC-20',
      comment: 'move CYL-10 from MC-10 to MC-20',
    }
    expect(matchUpdateHistoryEntry(update, 'CYL-10', {
      targetSerial: 'CYL-1', targetMc: 'MC-1', targetId: '',
    })).toBe(false)
    expect(matchUpdateHistoryEntry(update, 'CYL-10', {
      targetSerial: 'CYL-10', targetMc: '', targetId: '',
    })).toBe(true)
  })

  it('A-14: PDF projections pick the newest inspection across center checks and needle conditions', () => {
    const machine = { id: 'm1', Mc: 'MC-01' }
    const machinePdf = generateMachinePdfProps(machine, {
      cylinders: [],
      centerChecks: [
        { mc: 'MC-01', doc_date: '2026-01-10T12:00:00.000Z' },
      ],
      needleConditions: [
        { machine_mc: 'MC-01', doc_date: '2026-03-10T12:00:00.000Z' },
        { machine_mc: 'MC-01', doc_date: '2026-02-10T12:00:00.000Z' },
      ],
    })
    const machineField = machinePdf.sections
      .flatMap((s) => s.fields)
      .find((f) => f.label.includes('ตรวจเช็คล่าสุด'))
    expect(machineField.value).toBe('10/03/2026')

    const cylinderPdf = generateCylinderPdfProps(
      { id: 'c1', Serial_NOW: 'CYL-01', NewMC: 'MC-01' },
      {
        machines: [],
        centerChecks: [
          { serial: 'CYL-01', mc: 'MC-01', doc_date: '2026-04-10T12:00:00.000Z' },
        ],
        needleConditions: [
          { serial: 'CYL-01', machine_mc: 'MC-01', doc_date: '2026-05-10T12:00:00.000Z' },
        ],
      }
    )
    const cylinderField = cylinderPdf.sections
      .flatMap((s) => s.fields)
      .find((f) => f.label.includes('วันที่ตรวจเช็คล่าสุด'))
    expect(cylinderField.value).toBe('10/05/2026')
  })

  it('A-25: reports cloud load failure metadata and refuses to mask a stale version on save', async () => {
    localStorage.setItem(TRACK_NEEDLE_STORAGE_KEY, JSON.stringify({
      replaceAll: false,
      rules: [{ id: 'cached-rule', gauge: '28G', type: 'S', manufacturer: 'Mayer', tracks: { cyl_t1: 'OLD' } }],
    }))
    vi.spyOn(AppConfigAPI, 'list').mockRejectedValueOnce(new Error('offline'))
    const failedLoad = await loadTrackNeedleConfigDB({ withMeta: true })
    expect(failedLoad.failed).toBe(true)
    expect(failedLoad.rules.some((r) => r.id === 'cached-rule')).toBe(true)

    vi.spyOn(AppConfigAPI, 'list').mockResolvedValue([{
      id: 'cfg-track',
      key: 'track_needle_config',
      value: '{"rules":[]}',
      updated_at: 'TRACK-V2',
    }])
    const updateCas = vi.spyOn(AppConfigAPI, 'updateCas').mockResolvedValue({})
    await expect(saveTrackNeedleConfigDB([{
      id: 'rule-1',
      gauge: '28G',
      type: 'S',
      manufacturer: 'Mayer',
      tracks: { cyl_t1: 'CAS-CODE' },
    }], { replaceAll: true, expectedUpdatedAt: 'TRACK-V1' })).rejects.toMatchObject({
      code: 'TRACK_NEEDLE_CONFIG_CONFLICT',
    })
    expect(updateCas).not.toHaveBeenCalled()
  })
})
