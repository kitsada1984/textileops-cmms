import { describe, expect, it, vi } from 'vitest'
import {
  VOID_ACTION_LABEL,
  MANUAL_MOVEMENT_ACTIONS,
  isReversibleLedgerAction,
  findVoidEntry,
  buildVoidLedgerEntry,
  needleStatusForQuantity,
  formatSignedQty,
  classifyNeedleAction,
  isInSystemMovement,
  needleActionLabel,
  needleActionBadgeClass,
  sumNeedleLedger,
  isQrSpareLedgerAction,
  extractSpareRequestNoFromRemarks,
  matchSpareRequestForLedgerLog,
  formatSpareTracksList,
  isInSystemIssuedItem,
  getInSystemIssuedItems,
  doesLedgerLogBelongToSpareRequest,
  buildSpareReturnLogId,
  findSpareReturnLog,
  createNeedleLedgerId,
} from './needleLedger'

describe('classifyNeedleAction', () => {
  it('classifies the Thai labels written by the stock screen', () => {
    expect(classifyNeedleAction('รับเข้า (Stock In)')).toBe('in')
    expect(classifyNeedleAction('เบิกออก (Stock Out)')).toBe('out')
    expect(classifyNeedleAction('ตัดยอด (Adjustment)')).toBe('adjust')
    expect(classifyNeedleAction('ตัดทิ้ง (Scrap)')).toBe('scrap')
  })

  it('classifies the machine codes written by the spare-needle flow', () => {
    expect(classifyNeedleAction('ISSUE_SPARE')).toBe('out')
    expect(classifyNeedleAction('ISSUE_SPARE_OFF_SYSTEM')).toBe('out')
    expect(classifyNeedleAction('RETURN_SPARE')).toBe('in')
  })

  it('treats grade inspection as an adjustment', () => {
    expect(classifyNeedleAction('คัดแยก/เปลี่ยนเกรดเข็ม')).toBe('adjust')
    expect(classifyNeedleAction('เบิกเข็มไปใช้งาน')).toBe('out')
  })

  it('falls back to other for unknown or empty values', () => {
    expect(classifyNeedleAction('')).toBe('other')
    expect(classifyNeedleAction(undefined)).toBe('other')
    expect(classifyNeedleAction('อะไรสักอย่าง')).toBe('other')
  })
})

describe('isInSystemMovement', () => {
  it('flags off-system spare issues as not moving store stock', () => {
    expect(isInSystemMovement('ISSUE_SPARE_OFF_SYSTEM')).toBe(false)
    expect(isInSystemMovement('ISSUE_SPARE')).toBe(true)
    expect(isInSystemMovement('เบิกออก (Stock Out)')).toBe(true)
  })
})

describe('needleActionLabel / badge', () => {
  it('translates the machine codes for display', () => {
    expect(needleActionLabel('ISSUE_SPARE')).toBe('เบิกจ่าย Spare (ตัดสต็อก)')
    expect(needleActionLabel('ISSUE_SPARE_OFF_SYSTEM')).toBe('เบิกจ่าย Spare (นอกระบบ)')
    expect(needleActionLabel('RETURN_SPARE')).toBe('รับคืนจากใบเบิก (คืนคลัง)')
    expect(needleActionLabel('รับเข้า (Stock In)')).toBe('รับเข้า (Stock In)')
  })

  it('gives spare issues the same blue badge as a manual stock-out', () => {
    expect(needleActionBadgeClass('ISSUE_SPARE')).toBe(needleActionBadgeClass('เบิกออก (Stock Out)'))
    expect(needleActionBadgeClass('RETURN_SPARE')).toBe(needleActionBadgeClass('รับเข้า (Stock In)'))
    expect(needleActionBadgeClass('อะไรก็ไม่รู้')).toContain('bg-slate-100')
  })
})

describe('sumNeedleLedger', () => {
  const logs = [
    { actionType: 'รับเข้า (Stock In)', qtyChange: 500 },
    { actionType: 'เบิกออก (Stock Out)', qtyChange: '-120' },
    { actionType: 'ISSUE_SPARE', qtyChange: '-50' },
    { actionType: 'ISSUE_SPARE', qtyChange: '-200' },
    { actionType: 'RETURN_SPARE', qtyChange: '+30' },
    { actionType: 'ISSUE_SPARE_OFF_SYSTEM', qtyChange: '-80' },
    { actionType: 'ตัดทิ้ง (Scrap)', qtyChange: '-15' },
    { actionType: 'คัดแยก/เปลี่ยนเกรดเข็ม', qtyChange: 0 },
  ]

  it('counts spare issues as issued stock', () => {
    const out = sumNeedleLedger(logs)
    expect(out.issued).toBe(370) // 120 manual + 50 + 200 spare
  })

  it('counts spare returns as received stock', () => {
    const out = sumNeedleLedger(logs)
    expect(out.received).toBe(530) // 500 stock-in + 30 returned
    expect(out.returned).toBe(30)
  })

  it('excludes off-system needles and grade changes from the totals', () => {
    const out = sumNeedleLedger(logs)
    expect(out.issued).toBe(370) // the 80 off-system needles are not in here
    expect(out.scrapped).toBe(15)
  })

  it('handles empty or malformed input', () => {
    expect(sumNeedleLedger()).toEqual({ received: 0, issued: 0, scrapped: 0, returned: 0 })
    expect(sumNeedleLedger([{ actionType: 'ISSUE_SPARE' }])).toEqual({ received: 0, issued: 0, scrapped: 0, returned: 0 })
  })
})

describe('ledger reversal helpers', () => {
  it('allows only the four manual movements to be reversed from the ledger', () => {
    for (const act of MANUAL_MOVEMENT_ACTIONS) {
      expect(isReversibleLedgerAction(act)).toBe(true)
    }
    // spare-needle entries are reversed by deleting the request instead
    expect(isReversibleLedgerAction('ISSUE_SPARE')).toBe(false)
    expect(isReversibleLedgerAction('RETURN_SPARE')).toBe(false)
    expect(isReversibleLedgerAction(VOID_ACTION_LABEL)).toBe(false)
    expect(isReversibleLedgerAction('')).toBe(false)
  })

  it('classifies a void entry as an adjustment so KPIs are not inflated', () => {
    expect(classifyNeedleAction(VOID_ACTION_LABEL)).toBe('adjust')
    const out = sumNeedleLedger([
      { actionType: 'เบิกออก (Stock Out)', qtyChange: '-10' },
      { actionType: VOID_ACTION_LABEL, qtyChange: '+10' },
    ])
    expect(out.issued).toBe(10) // the reversal must not add another 10
  })

  it('builds a reversal entry that restores the balance and references the original', () => {
    const log = { id: 'LOG-1', logId: 'LOG-1', setId: 'NS-9', actionType: 'เบิกออก (Stock Out)', qtyChange: '-10', stockDetail: 'PM', targetMachine: 'LA341M' }
    const set = { id: 'NS-9', quantity: 90, grade: 'เกรด B', conditionDetail: 'สภาพดี' }
    const entry = buildVoidLedgerEntry({ log, set, technician: 'tuk', reason: 'บันทึกผิด' })

    expect(entry.actionType).toBe(VOID_ACTION_LABEL)
    expect(entry.qtyChange).toBe(10)          // opposite of the original
    expect(entry.quantity).toBe(10)
    expect(entry.balanceAfter).toBe(100)
    expect(entry.remarks).toContain('LOG-1')
    expect(entry.remarks).toContain('บันทึกผิด')
    expect(entry._void).toMatchObject({ originalId: 'LOG-1', originalQty: -10 })
  })

  it('builds a deterministic void marker id from the original log id', () => {
    const log = { id: 'LOG-1', logId: 'LOG-1', setId: 'NS-9', actionType: 'เบิกออก (Stock Out)', qtyChange: '-10' }
    const first = buildVoidLedgerEntry({ log, set: { quantity: 50 } })
    const second = buildVoidLedgerEntry({ log, set: { quantity: 50 } })

    expect(first.id).toBe('LOG-VOID-LOG-1')
    expect(first.logId).toBe('LOG-VOID-LOG-1')
    expect(second.id).toBe('LOG-VOID-LOG-1')
    expect(second.logId).toBe('LOG-VOID-LOG-1')

    // Legacy rows without any id keep the random fallback (the PK backstop
    // cannot apply when the original row has no id).
    const legacyLog = { setId: 'NS-9', actionType: 'เบิกออก (Stock Out)', qtyChange: '-10' }
    const legacyA = buildVoidLedgerEntry({
      log: legacyLog,
      set: { quantity: 50 },
      now: new Date(2026, 11, 3, 1, 30, 0),
    })
    const legacyB = buildVoidLedgerEntry({
      log: legacyLog,
      set: { quantity: 50 },
      now: new Date(2026, 11, 3, 1, 30, 1),
    })
    expect(legacyA.id).toMatch(/^LOG-VOID-/)
    expect(legacyB.id).toMatch(/^LOG-VOID-/)
    expect(legacyA.id).not.toBe(legacyB.id)
  })

  it('reverses a stock-in by subtracting, and never goes below zero', () => {
    const inLog = { id: 'LOG-2', setId: 'NS-9', actionType: 'รับเข้า (Stock In)', qtyChange: 500 }
    const entry = buildVoidLedgerEntry({ log: inLog, set: { id: 'NS-9', quantity: 600 } })
    expect(entry.qtyChange).toBe(-500)
    expect(entry.balanceAfter).toBe(100)

    const overdraw = buildVoidLedgerEntry({ log: { id: 'LOG-3', setId: 'NS-9', actionType: 'รับเข้า (Stock In)', qtyChange: 500 }, set: { id: 'NS-9', quantity: 100 } })
    expect(overdraw.balanceAfter).toBe(0)
  })

  it('detects an existing reversal so the same entry cannot be voided twice', () => {
    const original = { id: 'LOG-7', logId: 'LOG-7', actionType: 'เบิกออก (Stock Out)', qtyChange: '-10' }
    const voidEntry = buildVoidLedgerEntry({ log: original, set: { quantity: 50 } })
    expect(findVoidEntry([original], 'LOG-7')).toBeFalsy()
    expect(findVoidEntry([voidEntry, original], 'LOG-7')).toBe(voidEntry)
    expect(findVoidEntry([], 'LOG-7')).toBeFalsy()
    expect(findVoidEntry([voidEntry], '')).toBeFalsy()
  })

  it('does not false-match prefix-similar IDs such as LOG-10 when LOG-100 was voided', () => {
    const void100 = buildVoidLedgerEntry({
      log: { id: 'LOG-100', logId: 'LOG-100', actionType: 'เบิกออก (Stock Out)', qtyChange: '-20' },
      set: { quantity: 100 },
    })
    expect(findVoidEntry([void100], 'LOG-100')).toBe(void100)
    expect(findVoidEntry([void100], 'LOG-10')).toBeNull()
  })

  it('keeps the stock status thresholds consistent after a reversal', () => {
    expect(needleStatusForQuantity(0)).toBe('หมดสต็อก')
    expect(needleStatusForQuantity(100)).toBe('สต็อกเหลือน้อย')
    expect(needleStatusForQuantity(101)).toBe('พร้อมใช้งาน')
  })

  it('formats signed quantities for the audit remark', () => {
    expect(formatSignedQty(-10)).toBe('-10')
    expect(formatSignedQty(1500)).toBe('+1,500')
  })
})

describe('QR spare needle ledger helpers', () => {
  it('identifies QR spare needle ledger actions and log objects', () => {
    expect(isQrSpareLedgerAction('ISSUE_SPARE')).toBe(true)
    expect(isQrSpareLedgerAction('ISSUE_SPARE_OFF_SYSTEM')).toBe(true)
    expect(isQrSpareLedgerAction('RETURN_SPARE')).toBe(true)
    expect(isQrSpareLedgerAction('เบิกออก (Stock Out)')).toBe(false)
    expect(isQrSpareLedgerAction({ actionType: 'เบิกออก (Stock Out)', stockDetail: 'SPARE' })).toBe(true)
    expect(isQrSpareLedgerAction({ actionType: 'เบิกออก (Stock Out)', remarks: 'เบิกเข็ม (SNR-20261129-001)' })).toBe(true)
  })

  it('extracts SNR request number from remarks', () => {
    expect(extractSpareRequestNoFromRemarks('เบิกเข็ม Spare สำหรับ DG-341M (SNR-20261129-005) โดย พี่ตุ๊ก')).toBe('SNR-20261129-005')
    expect(extractSpareRequestNoFromRemarks('ยกเลิก/ลบใบเบิก snr-20261129-012 คืนเข็ม')).toBe('SNR-20261129-012')
    expect(extractSpareRequestNoFromRemarks('รับเข้าปกติ')).toBe('')
  })

  it('matches ledger log to its originating spare needle request', () => {
    const requests = [
      {
        id: 'req-1',
        request_no: 'SNR-20261129-001',
        machine_mc: 'DG-341M',
        technician_name: 'ช่างเอก',
        shift: 'กะเช้า',
        tracks_requested: { dial: { t1: 50 }, cylinder: { t2: 100 } },
      },
      {
        id: 'req-2',
        request_no: 'SNR-20261129-002',
        machine_mc: 'SA305-W',
        technician_name: 'ช่างหนึ่ง',
        shift: 'กะดึก',
      },
    ]

    const logByRemark = {
      actionType: 'ISSUE_SPARE',
      remarks: 'เบิกเข็ม Spare สำหรับ DG-341M (SNR-20261129-001) โดย พี่ตุ๊ก',
      targetMachine: 'DG-341M',
    }
    expect(matchSpareRequestForLedgerLog(logByRemark, requests)?.id).toBe('req-1')

    const logById = {
      actionType: 'ISSUE_SPARE',
      requestId: 'req-2',
    }
    expect(matchSpareRequestForLedgerLog(logById, requests)?.request_no).toBe('SNR-20261129-002')
  })

  it('formats tracks_requested into display items for Dial and Cylinder', () => {
    const tracks = {
      dial: { single: 0, t1: 50, t2: 100, singker: 50 },
      cylinder: { t1: 150, t2: 0, t3: 50, t4: 0 },
    }
    const items = formatSpareTracksList(tracks)
    expect(items.map((i) => i.text)).toEqual([
      'Dial T1: 50',
      'Dial T2: 100',
      'Dial Singker: 50',
      'Cyl T1: 150',
      'Cyl T3: 50',
    ])
  })

  it('filters out TRACK_AUTO and OFF_SYSTEM items when determining in-system stock items for refund', () => {
    const items = [
      { setId: 'TRACK_AUTO', isTrackAuto: true, sourceType: 'TRACK_AUTO', quantity: 50 },
      { setId: 'OFF_SYSTEM', isOffSystem: true, sourceType: 'OFF_SYSTEM', quantity: 20 },
      { setId: 'NS-0001', needleModel: 'WO146.41G0028', quantity: 100 },
    ]
    expect(isInSystemIssuedItem(items[0])).toBe(false)
    expect(isInSystemIssuedItem(items[1])).toBe(false)
    expect(isInSystemIssuedItem(items[2])).toBe(true)

    const inSystem = getInSystemIssuedItems(items)
    expect(inSystem).toHaveLength(1)
    expect(inSystem[0].setId).toBe('NS-0001')
  })

  it('matches ledger logs belonging to a deleted spare needle request by requestId, requestNo, or remarks', () => {
    const req = { id: 'req-123', request_no: 'SNR-261129-0099' }

    expect(doesLedgerLogBelongToSpareRequest({ id: 'l1', requestId: 'req-123' }, req)).toBe(true)
    expect(doesLedgerLogBelongToSpareRequest({ id: 'l2', requestNo: 'SNR-261129-0099' }, req)).toBe(true)
    expect(
      doesLedgerLogBelongToSpareRequest(
        { id: 'l3', remarks: 'เบิกเข็ม Spare สำหรับ DP-348M (SNR-261129-0099)' },
        req
      )
    ).toBe(true)
    expect(
      doesLedgerLogBelongToSpareRequest(
        { id: 'l4', remarks: 'เบิกเข็ม Spare สำหรับ DP-348M (SNR-261129-0001)' },
        req
      )
    ).toBe(false)
  })

  it('keeps void ledger qtyChange aligned with clamped balanceAfter', () => {
    const voidEntry = buildVoidLedgerEntry({
      log: { id: 'l10', setId: 'NS-1', actionType: 'รับเข้า (Stock In)', qtyChange: 100 },
      set: { setId: 'NS-1', grade: 'เกรด A', quantity: 40 },
      technician: 'Tester',
      reason: 'แก้ยอด',
      now: new Date(2026, 11, 3, 1, 30, 0),
    })
    expect(voidEntry.balanceAfter).toBe(0)
    expect(voidEntry.qtyChange).toBe(-40)
    expect(voidEntry.quantity).toBe(40)
    expect(voidEntry.dateAction).toBe('2026-12-03')
  })

  it('builds a deterministic return log id per request and set', () => {
    expect(buildSpareReturnLogId({ id: 'req-1' }, 's2')).toBe('LOG-RETURN-SPARE-req-1-s2')
    expect(buildSpareReturnLogId({ id: 'req-1' }, 's2')).toBe(buildSpareReturnLogId({ id: 'req-1' }, 's2'))
    expect(buildSpareReturnLogId({ id: 'req-1' }, 's3')).toBe('LOG-RETURN-SPARE-req-1-s3')
    expect(buildSpareReturnLogId({}, 's2')).toBe('')
    expect(buildSpareReturnLogId({ id: 'req-1' }, '')).toBe('')
  })

  it('finds an existing return log by id or by request/set', () => {
    const byId = { id: 'LOG-RETURN-SPARE-req-1-s2', actionType: 'RETURN_SPARE' }
    expect(findSpareReturnLog([byId], { id: 'req-1' }, 's2')).toBe(byId)

    const byKeys = { id: 'random-log-id', actionType: 'RETURN_SPARE', requestId: 'req-1', setId: 's2' }
    expect(findSpareReturnLog([byKeys], { id: 'req-1' }, 's2')).toBe(byKeys)
    expect(findSpareReturnLog([byKeys], { id: 'req-2' }, 's2')).toBeNull()
    expect(findSpareReturnLog([byKeys], { id: 'req-1' }, 's3')).toBeNull()

    const issueLog = { id: 'random-log-id', actionType: 'ISSUE_SPARE', requestId: 'req-1', setId: 's2' }
    expect(findSpareReturnLog([issueLog], { id: 'req-1' }, 's2')).toBeNull()
    expect(findSpareReturnLog([], { id: 'req-1' }, 's2')).toBeNull()
  })
})

describe('createNeedleLedgerId', () => {
  it('builds unique prefixed ids for two logs created in the same millisecond', () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1234567890)
    try {
      const first = createNeedleLedgerId('LOG')
      const second = createNeedleLedgerId('LOG')
      expect(first).toMatch(/^LOG-/)
      expect(second).toMatch(/^LOG-/)
      expect(first).not.toBe(second)
      expect(createNeedleLedgerId('LOG-OPEN')).toMatch(/^LOG-OPEN-/)
    } finally {
      nowSpy.mockRestore()
    }
  })
})
