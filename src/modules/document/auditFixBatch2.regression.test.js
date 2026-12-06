import { describe, it, expect, vi, beforeEach } from 'vitest'
import { format } from 'date-fns'
import {
  safeFormatDate,
  generateSparePartPdfProps,
  generateMachinePdfProps,
  generateCylinderPdfProps,
} from './documentGenerators.js'
import { findMachineCylinderMatch, findCylinderMachineMatch } from './documentContext.js'
import { D1Client, d1 } from '../../api/d1Client.js'
import { appendSparePartImageMeta } from '../../utils/sparePartImage.js'
import { loadTelegramSettingsDB } from '../../utils/telegram.js'
import { supabase } from '../../supabase.js'

describe('Batch 2 — Document PDFs, Context Matching, D1 Realtime & Telegram DB Guards', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('#7: generateSparePartPdfProps strips ImageFingerprint and ImageEmbedding from remarks', () => {
    const remark = appendSparePartImageMeta('ใช้กับเครื่อง Mayer', {
      imageUrl: 'https://example.com/part.jpg',
      fingerprint: 'fp-abc-123',
      embedding: [0.123, 0.456, 0.789],
    })
    const props = generateSparePartPdfProps({ Part_Code: 'SP-1', Part_Name_EN: 'Bolt', Remark: remark })
    expect(props.remarks).toBe('ใช้กับเครื่อง Mayer')
    expect(props.remarks).not.toContain('ImageFingerprint:')
    expect(props.remarks).not.toContain('ImageEmbedding:')
  })

  it('#8: safeFormatDate parses D1 SQLite UTC "YYYY-MM-DD HH:MM:SS" as UTC instead of local wall clock', () => {
    const utcStr = '2026-12-06 02:30:00'
    const expected = format(new Date('2026-12-06T02:30:00Z'), 'dd/MM/yyyy HH:mm')
    expect(safeFormatDate(utcStr, 'dd/MM/yyyy HH:mm')).toBe(expected)
  })

  it('#9: generateMachinePdfProps & generateCylinderPdfProps never render "NaN เล่ม" on comma or text Needle values', () => {
    const mcComma = generateMachinePdfProps({ Mc: 'MC-1', Needle: '2,640' })
    const mcText = generateMachinePdfProps({ Mc: 'MC-2', Needle: 'WO146.41G0028' })
    const cylText = generateCylinderPdfProps({ Serial_NOW: 'C-1', Needle: 'Vo 77.48' })

    const getFieldVal = (props, labelPart) =>
      props.sections.flatMap((s) => s.fields).find((f) => f.label.includes(labelPart))?.value

    expect(getFieldVal(mcComma, 'จำนวนเข็ม')).toBe('2,640 เล่ม')
    expect(getFieldVal(mcText, 'จำนวนเข็ม')).toBe('WO146.41G0028')
    expect(getFieldVal(cylText, 'จำนวนเข็ม')).toBe('Vo 77.48')
    expect(getFieldVal(mcText, 'จำนวนเข็ม')).not.toContain('NaN')
    expect(getFieldVal(cylText, 'จำนวนเข็ม')).not.toContain('NaN')
  })

  it('#10: findMachineCylinderMatch & findCylinderMachineMatch prioritize active NewMC/Serial_NOW over historical OLDMC', () => {
    const cylinders = [
      { Serial_NOW: 'SN-A', OLDMC: 'MC-01', NewMC: 'MC-05' },
      { Serial_NOW: 'SN-B', OLDMC: 'MC-99', NewMC: 'MC-01' },
    ]
    const matchedCyl = findMachineCylinderMatch({ Mc: 'MC-01', Serial_NEW: 'SN-B' }, cylinders)
    expect(matchedCyl?.Serial_NOW).toBe('SN-B')

    const machines = [
      { Mc: 'MC-05', Serial_NEW: 'SN-Z' },
      { Mc: 'MC-01', Serial_NEW: 'SN-A' },
    ]
    const matchedMc = findCylinderMachineMatch({ OLDMC: 'MC-05', NewMC: 'MC-01' }, machines)
    expect(matchedMc?.Mc).toBe('MC-01')

    // Missing keys must never match undefined === undefined
    expect(findCylinderMachineMatch({}, [{ Mc: undefined }])).toBeUndefined()
  })

  it('#11: D1RealtimeChannel.unsubscribe clears listeners and removes channel from D1Client.channels', () => {
    const client = new D1Client({ realtimeUrl: '/api/d1/realtime' })
    const listener1 = vi.fn()
    const ch1 = client.channel('workorders_tech_realtime')
    ch1.on('postgres_changes', { event: '*' }, listener1)
    ch1.unsubscribe()

    expect(ch1.listeners).toHaveLength(0)
    expect(client.channels.has('workorders_tech_realtime')).toBe(false)

    // Re-subscribing after remount must only notify listener2 once
    const listener2 = vi.fn()
    const ch2 = client.channel('workorders_tech_realtime')
    ch2.on('postgres_changes', { event: '*' }, listener2)
    ch2._notifyListeners({ table: 'appconfigs', action: 'update' })
    expect(listener1).not.toHaveBeenCalled()
    expect(listener2).toHaveBeenCalledTimes(1)
  })

  it('#21: loadTelegramSettingsDB survives localStorage.setItem quota errors and normalizes legacy admins from supervisors', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const mockQuery = {
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              value: JSON.stringify({
                bot_token: '123456:REAL_TOKEN',
                supervisors: ['Boss A'],
                admins: null,
              }),
            },
          }),
        }),
      }),
    }
    vi.spyOn(supabase, 'from').mockReturnValue(mockQuery)
    vi.spyOn(d1, 'from').mockReturnValue(mockQuery)

    const cfg = await loadTelegramSettingsDB()
    expect(cfg.bot_token).toBe('123456:REAL_TOKEN')
    expect(cfg.admins).toEqual(['Boss A'])
  })
})
