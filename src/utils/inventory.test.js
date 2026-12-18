import {
  generatePartCode,
  generateNextUniquePartCode,
  resolvePartCodeForNameChange,
  getPartStockStatus,
  getSignedStockDelta,
  findDuplicatePartInWarehouse,
  getOtherWarehousesForPart,
  findBasePartInfo,
  getTotalStockAcrossWarehouses,
  computeValidatedStockTransition,
  buildStockTxnRecord,
  rollbackInventoryOperations,
  rollbackSparePartMutation,
  isMissingRowError,
  isMissingRowErrorStrict,
} from './inventory'

describe('getPartStockStatus', () => {
  it('returns OUT_OF_STOCK when stock is zero or less', () => {
    expect(getPartStockStatus(0, 5)).toBe('OUT_OF_STOCK')
    expect(getPartStockStatus(-1, 5)).toBe('OUT_OF_STOCK')
  })

  it('returns LOW_STOCK when stock is positive but at or below minimum', () => {
    expect(getPartStockStatus(1, 5)).toBe('LOW_STOCK')
    expect(getPartStockStatus(5, 5)).toBe('LOW_STOCK')
  })

  it('returns IN_STOCK when stock is above minimum', () => {
    expect(getPartStockStatus(6, 5)).toBe('IN_STOCK')
  })
})

describe('generatePartCode', () => {
  it('returns SP-001 when there are no parts', () => {
    expect(generatePartCode([])).toBe('SP-001')
  })

  it('returns the next number after the highest existing code', () => {
    const parts = [{ Part_Code: 'SP-001' }, { Part_Code: 'SP-012' }, { Part_Code: 'SP-007' }]
    expect(generatePartCode(parts)).toBe('SP-013')
  })

  it('uses the max number, ignoring gaps from deleted codes', () => {
    const parts = [{ Part_Code: 'SP-001' }, { Part_Code: 'SP-002' }, { Part_Code: 'SP-009' }]
    expect(generatePartCode(parts)).toBe('SP-010')
  })

  it('tolerates missing or blank codes', () => {
    const parts = [{ Part_Code: '' }, {}, { Part_Code: 'SP-003' }]
    expect(generatePartCode(parts)).toBe('SP-004')
  })

  it('tolerates a non-array argument', () => {
    expect(generatePartCode(undefined)).toBe('SP-001')
  })

  it('pads past three digits without truncating', () => {
    expect(generatePartCode([{ Part_Code: 'SP-999' }])).toBe('SP-1000')
  })

  it('generates sequential collision-free codes across existing parts and draft form items', () => {
    const existing = [{ Part_Code: 'SP-001' }, { Part_Code: 'SP-002' }]
    const drafts = [
      { Part_Code: 'SP-003', Part_Name_EN: 'New Item A' },
      { Part_Code: '', Part_Name_EN: 'New Item B' },
    ]
    expect(generateNextUniquePartCode(existing, drafts, 1)).toBe('SP-004')
    expect(generateNextUniquePartCode(existing, drafts, 0)).toBe('SP-003')
  })
})

describe('resolvePartCodeForNameChange', () => {
  it('keeps the matched catalog part code or caller fallback', () => {
    expect(resolvePartCodeForNameChange({
      matchedPart: { Part_Code: 'SP-001' },
      name: 'Bearing 6204',
      existingParts: [{ Part_Code: 'SP-001' }],
    })).toBe('SP-001')
    expect(resolvePartCodeForNameChange({
      matchedPart: { Part_Code: '' },
      fallbackCode: 'SP-LEGACY',
    })).toBe('SP-LEGACY')
  })

  it('generates a fresh code for an unmatched non-empty name excluding the current draft row', () => {
    expect(resolvePartCodeForNameChange({
      name: 'Brand New Part',
      existingParts: [{ Part_Code: 'SP-001' }],
      draftItems: [{ Part_Code: 'SP-002' }, { Part_Code: 'SP-009' }],
      excludeIndex: 1,
    })).toBe('SP-003')
  })

  it('clears the code when the name is empty or whitespace', () => {
    expect(resolvePartCodeForNameChange({
      name: '   ',
      existingParts: [{ Part_Code: 'SP-001' }],
    })).toBe('')
  })
})

describe('Multi-Warehouse Spare Parts Support', () => {
  const parts = [
    { id: '1', Part_Code: 'SP-027', Part_Name_EN: 'Sensor Pro', Location_Store: 'Store', Stock_Qty: 1, Min_Qty: 2, Unit: 'pcs' },
    { id: '2', Part_Code: 'SP-027', Part_Name_EN: 'Sensor Pro', Location_Store: 'GMK', Stock_Qty: 2, Min_Qty: 1, Unit: 'pcs' },
    { id: '3', Part_Code: 'SP-028', Part_Name_EN: 'Bearing 6204', Location_Store: 'GMK1', Stock_Qty: 10, Min_Qty: 5, Unit: 'pcs' },
  ]

  describe('findDuplicatePartInWarehouse', () => {
    it('detects duplicate when same code exists in same warehouse', () => {
      const dup = findDuplicatePartInWarehouse(parts, 'SP-027', 'Store')
      expect(dup).toBeTruthy()
      expect(dup.id).toBe('1')
    })

    it('ignores case and whitespace when checking duplicates in same warehouse', () => {
      const dup = findDuplicatePartInWarehouse(parts, ' sp-027 ', ' store ')
      expect(dup).toBeTruthy()
      expect(dup.id).toBe('1')
    })

    it('allows same code in a different warehouse', () => {
      const dup = findDuplicatePartInWarehouse(parts, 'SP-027', 'GMK3')
      expect(dup).toBeNull()
    })

    it('ignores the record currently being edited', () => {
      const dup = findDuplicatePartInWarehouse(parts, 'SP-027', 'Store', '1')
      expect(dup).toBeNull()
    })
  })

  describe('getOtherWarehousesForPart', () => {
    it('returns other warehouses stocking the same code', () => {
      const others = getOtherWarehousesForPart(parts, 'SP-027', 'Store')
      expect(others).toHaveLength(1)
      expect(others[0].location).toBe('GMK')
      expect(others[0].stock).toBe(2)
    })

    it('returns empty array if part is only in one warehouse', () => {
      const others = getOtherWarehousesForPart(parts, 'SP-028', 'GMK1')
      expect(others).toHaveLength(0)
    })
  })

  describe('findBasePartInfo', () => {
    it('finds existing part info by code to assist auto-fill', () => {
      const base = findBasePartInfo(parts, 'sp-027')
      expect(base).toBeTruthy()
      expect(base.Part_Name_EN).toBe('Sensor Pro')
    })

    it('returns null if part code not found', () => {
      expect(findBasePartInfo(parts, 'SP-999')).toBeNull()
    })
  })

  describe('getTotalStockAcrossWarehouses', () => {
    it('calculates aggregate stock across all warehouses for a part code', () => {
      const total = getTotalStockAcrossWarehouses(parts, 'SP-027')
      expect(total.warehouseCount).toBe(2)
      expect(total.totalStock).toBe(3) // 1 in Store + 2 in GMK
      expect(total.totalMin).toBe(3)
      expect(total.locations).toHaveLength(2)
    })

    it('handles non-existent part code safely', () => {
      const total = getTotalStockAcrossWarehouses(parts, 'UNKNOWN')
      expect(total.warehouseCount).toBe(0)
      expect(total.totalStock).toBe(0)
    })
  })
})

describe('Stock safety & ledger helpers', () => {
  it('computes signed stock deltas consistently including RETURN and ADJUST', () => {
    expect(getSignedStockDelta('RECEIVE', 5)).toBe(5)
    expect(getSignedStockDelta('RETURN', 3)).toBe(3)
    expect(getSignedStockDelta('ISSUE', 4)).toBe(-4)
    expect(getSignedStockDelta('SCRAP', 2)).toBe(-2)
    expect(getSignedStockDelta('ADJUST', -7)).toBe(-7)
    expect(getSignedStockDelta('ADJUST', 7)).toBe(7)
    // Unknown/legacy types keep whatever sign the row was stored with instead
    // of being forced positive by the export path.
    expect(getSignedStockDelta('', -5)).toBe(-5)
    expect(getSignedStockDelta('LEGACY_ISSUE', -5)).toBe(-5)
  })

  it('rejects stock transitions that would drop below zero unless explicitly allowed', () => {
    expect(computeValidatedStockTransition({ before: 5, delta: -3 })).toEqual({
      before: 5,
      delta: -3,
      after: 2,
    })
    expect(() =>
      computeValidatedStockTransition({ before: 2, delta: -5, label: 'SP-001' })
    ).toThrow(/SP-001.*สต๊อกไม่เพียงพอ.*คงเหลือ 2.*ต้องการลด 5/)

    expect(
      computeValidatedStockTransition({ before: 2, delta: -5, allowNegative: true })
    ).toEqual({ before: 2, delta: -5, after: -3 })
  })

  it('builds a standardized StockTxn payload with both timestamp fields', () => {
    const fixedDate = new Date('2026-11-25T03:00:00.000Z')
    const txn = buildStockTxnRecord({
      txnType: 'ADJUST',
      part: {
        id: 'p-1',
        Part_Code: 'SP-001',
        Part_Name_EN: 'Bearing',
        Unit: 'pcs',
        Unit_Price: 120,
        Location_Store: 'Store',
        Category: 'อะไหล่',
      },
      qtyBefore: 10,
      qtyChange: -4,
      qtyAfter: 6,
      reference: 'PO-001',
      referenceType: 'PO',
      performedBy: 'System (PO)',
      note: 'Rollback test',
      date: fixedDate,
    })

    expect(txn.TXN_ID).toMatch(/^SM-20261125-/)
    expect(txn.TXN_Type).toBe('ADJUST')
    expect(txn.Part_ID).toBe('p-1')
    expect(txn.Qty_Before).toBe(10)
    expect(txn.Qty_Change).toBe(-4)
    expect(txn.Qty_After).toBe(6)
    expect(txn.created_at).toBe('2026-11-25T03:00:00.000Z')
    expect(txn.created_date).toBe('2026-11-25T03:00:00.000Z')
  })

  it('rolls back stock/parts before deleting ledger rows and tolerates individual cleanup errors', async () => {
    const callOrder = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 12, Min_Qty: 2 }),
      updateStockCas: async ({ id, expectedStock, nextStock }) => {
        callOrder.push(`casPart:${id}:${expectedStock}->${nextStock}`)
      },
      update: async (id, patch) => {
        callOrder.push(`updatePart:${id}:${patch.Stock_Qty}`)
      },
      delete: async (id) => {
        callOrder.push(`deletePart:${id}`)
      },
    }
    const stockTxnApi = {
      delete: async (id) => {
        callOrder.push(`deleteTxn:${id}`)
        throw new Error('cleanup timeout')
      },
    }

    await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi,
      operations: [
        { kind: 'createPart', id: 'sp-new' },
        { kind: 'updatePart', id: 'sp-1', previousPart: { id: 'sp-1', Stock_Qty: 8 }, appliedQty: 12 },
        { kind: 'createTxn', id: 'txn-1' },
      ],
    })

    expect(callOrder).toEqual(['casPart:sp-1:12->8', 'deleteTxn:txn-1', 'deletePart:sp-new'])

    callOrder.length = 0
    await rollbackSparePartMutation({
      sparePartApi,
      stockTxnApi,
      previousPart: { id: 'sp-2', Stock_Qty: 4 },
      appliedQty: 9,
      createdTxnId: 'txn-2',
    })
    expect(callOrder).toEqual(['casPart:sp-2:12->7', 'deleteTxn:txn-2'])
  })

  it('deletes each ledger row between stock restores for multi-row receives', async () => {
    const callOrder = []
    let stock = 10
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: stock, Min_Qty: 0 }),
      updateStockCas: async ({ expectedStock, nextStock }) => {
        callOrder.push(`casPart:${expectedStock}->${nextStock}`)
        stock = nextStock
      },
    }
    const stockTxnApi = {
      delete: async (id) => {
        callOrder.push(`deleteTxn:${id}`)
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi,
      operations: [
        { kind: 'updatePart', id: 'sp-1', previousPart: { id: 'sp-1', Stock_Qty: 5 }, appliedQty: 7 },
        { kind: 'createTxn', id: 'txn-1' },
        { kind: 'updatePart', id: 'sp-1', previousPart: { id: 'sp-1', Stock_Qty: 7 }, appliedQty: 10 },
        { kind: 'createTxn', id: 'txn-2' },
      ],
    })

    expect(result.ok).toBe(true)
    expect(callOrder).toEqual([
      'casPart:10->7',
      'deleteTxn:txn-2',
      'casPart:7->5',
      'deleteTxn:txn-1',
    ])
  })

  it('applies the inverse delta to the live stock instead of erasing a concurrent movement', async () => {
    const casCalls = []
    const sparePartApi = {
      // Our operation wrote 12 (previous 8); another actor then added 3.
      get: async (id) => ({ id, Stock_Qty: 15, Min_Qty: 2 }),
      updateStockCas: async (options) => {
        casCalls.push(options)
      },
      update: async () => {
        throw new Error('must not absolute-update the part')
      },
    }

    await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [
        { kind: 'updatePart', id: 'sp-1', previousPart: { id: 'sp-1', Stock_Qty: 8 }, appliedQty: 12 },
      ],
    })

    expect(casCalls).toHaveLength(1)
    // 15 - (12 - 8) = 11: the concurrent +3 survives.
    expect(casCalls[0]).toMatchObject({ id: 'sp-1', expectedStock: 15, nextStock: 11 })
    // A concurrent movement between the read and the CAS is recomputed, not clobbered.
    const retry = casCalls[0].recompute({ Stock_Qty: 20, Min_Qty: 2 })
    expect(retry).toMatchObject({ expectedStock: 20, nextStock: 16 })
  })

  it('reports why a compensation could not be applied', async () => {
    const missing = await rollbackInventoryOperations({
      sparePartApi: { get: async () => null },
      stockTxnApi: null,
      operations: [{ kind: 'updatePart', id: 'sp-1', previousPart: { Stock_Qty: 8 }, appliedQty: 12 }],
    })
    expect(missing.ok).toBe(false)
    expect(missing.failures[0]).toMatchObject({ reason: 'missing-live-row' })

    const changed = await rollbackInventoryOperations({
      sparePartApi: {
        get: async () => ({ id: 'sp-1', Stock_Qty: 15, Min_Qty: 2 }),
        update: async () => { throw new Error('must not write') },
      },
      stockTxnApi: null,
      operations: [{ kind: 'updatePart', id: 'sp-1', previousPart: { Stock_Qty: 8 }, appliedQty: 12 }],
    })
    expect(changed.ok).toBe(false)
    expect(changed.failures[0]).toMatchObject({ reason: 'live-row-changed' })
  })

  it('skips the part restore when the applied quantity was not recorded', async () => {
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 12 }),
      updateStockCas: async () => { throw new Error('must not run') },
      update: async () => { throw new Error('must not run') },
    }

    await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [
        { kind: 'updatePart', id: 'sp-1', previousPart: { id: 'sp-1', Stock_Qty: 8 } },
      ],
    })
  })

  it('falls back to a stock-only guarded update when the client has no CAS helper', async () => {
    const updates = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 12, Min_Qty: 2 }),
      update: async (id, patch) => { updates.push({ id, patch }) },
    }

    await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [
        { kind: 'updatePart', id: 'sp-1', previousPart: { id: 'sp-1', Stock_Qty: 8 }, appliedQty: 12 },
      ],
    })

    expect(updates).toEqual([{ id: 'sp-1', patch: { Stock_Qty: 8, Status: 'IN_STOCK' } }])
  })
})

describe('B-1 regression: rollback of a newly created spare part with opening stock', () => {
  it('zeroes the created part stock before deleting it so the server delete guard accepts cleanup', async () => {
    const calls = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async (options) => {
        calls.push(`casPart:${options.id}:${options.expectedStock}->${options.nextStock}`)
      },
      delete: async (id) => {
        calls.push(`deletePart:${id}`)
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5 }],
    })

    expect(result.ok).toBe(true)
    expect(calls).toEqual(['casPart:sp-new:5->0', 'deletePart:sp-new'])
  })

  it('rollbackSparePartMutation forwards appliedQty as the created part stock before delete', async () => {
    const calls = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 7, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async (options) => {
        calls.push(`casPart:${options.id}:${options.expectedStock}->${options.nextStock}`)
      },
      delete: async (id) => {
        calls.push(`deletePart:${id}`)
      },
    }

    const result = await rollbackSparePartMutation({
      sparePartApi,
      stockTxnApi: null,
      previousPart: null,
      appliedQty: 7,
      createdPartId: 'sp-new',
    })

    expect(result.ok).toBe(true)
    expect(calls).toEqual(['casPart:sp-new:7->0', 'deletePart:sp-new'])
  })

  it('restores the created part stock when delete fails after zeroing', async () => {
    const calls = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async (options) => {
        calls.push(`casPart:${options.id}:${options.expectedStock}->${options.nextStock}`)
      },
      delete: async (id) => {
        calls.push(`deletePart:${id}`)
        throw new Error('delete failed')
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5 }],
    })

    expect(result.ok).toBe(false)
    expect(calls).toEqual([
      'casPart:sp-new:5->0',
      'deletePart:sp-new',
      'casPart:sp-new:0->5',
    ])
  })

  it('surfaces both delete and restore errors when restoring created part stock fails', async () => {
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async (options) => {
        if (options.nextStock === 5) throw new Error('restore failed')
      },
      delete: async () => {
        throw new Error('delete failed')
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5 }],
    })

    expect(result.ok).toBe(false)
    expect(result.failures[0].error.message).toContain('delete failed')
    expect(result.failures[0].error.message).toContain('restore failed')
    expect(result.failures[0].error.cause.message).toBe('delete failed')
  })

  it('refuses to zero and delete a created part whose live stock changed after creation', async () => {
    const calls = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 7, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async () => {
        calls.push('casPart')
      },
      delete: async () => {
        calls.push('deletePart')
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5 }],
    })

    expect(result.ok).toBe(false)
    expect(result.failures[0]).toMatchObject({ reason: 'live-row-changed' })
    expect(calls).toEqual([])
  })

  it('treats a lost delete response as success when the restore finds the part already gone', async () => {
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async (options) => {
        if (options.nextStock === 5) {
          throw Object.assign(new Error('ไม่พบอะไหล่รหัส sp-new ในระบบ (อาจถูกลบไปแล้ว)'), { status: 404 })
        }
      },
      delete: async () => {
        throw new Error('network timeout after server delete')
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi: null,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5 }],
    })

    expect(result.ok).toBe(true)
  })
})

describe('B-1 sibling: detach receive marker before deleting created spare part', () => {
  it('zeroes stock, reads the live marker, then detaches it before deleting the part', async () => {
    const calls = []
    const sparePartApi = {
      get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0, Status: 'IN_STOCK' }),
      updateStockCas: async ({ expectedStock, nextStock }) => {
        calls.push(`cas:${expectedStock}->${nextStock}`)
      },
      delete: async (id) => {
        calls.push(`delete:${id}`)
      },
    }
    const stockTxnApi = {
      get: async (id) => {
        calls.push(`getTxn:${id}`)
        return { id, Part_ID: 'sp-new' }
      },
      update: async (id, patch) => {
        calls.push(`detach:${id}:${patch.Part_ID}`)
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5, releaseTxnId: 'txn-1' }],
    })

    expect(result.ok).toBe(true)
    expect(calls).toEqual(['cas:5->0', 'getTxn:txn-1', 'detach:txn-1:null', 'delete:sp-new'])
  })

  it('detaches the marker before deleting a zero-stock created part', async () => {
    const calls = []
    const sparePartApi = {
      delete: async (id) => {
        calls.push(`delete:${id}`)
      },
    }
    const stockTxnApi = {
      get: async (id) => ({ id, Part_ID: 'sp-new' }),
      update: async (id, patch) => {
        calls.push(`detach:${id}:${patch.Part_ID}`)
      },
    }

    const result = await rollbackInventoryOperations({
      sparePartApi,
      stockTxnApi,
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 0, releaseTxnId: 'txn-1' }],
    })

    expect(result.ok).toBe(true)
    expect(calls).toEqual(['detach:txn-1:null', 'delete:sp-new'])
  })

  it('treats an already-missing receive marker as detached and continues cleanup', async () => {
    const calls = []
    const result = await rollbackInventoryOperations({
      sparePartApi: {
        delete: async (id) => {
          calls.push(`delete:${id}`)
        },
      },
      stockTxnApi: {
        update: async () => {
          throw Object.assign(new Error('ไม่พบข้อมูล txn-1 ในระบบ (อาจถูกลบไปแล้ว)'), { code: 'PGRST116' })
        },
      },
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 0, releaseTxnId: 'txn-1' }],
    })

    expect(result.ok).toBe(true)
    expect(calls).toEqual(['delete:sp-new'])
  })

  it('restores stock and relinks the marker when delete fails after detach', async () => {
    const calls = []
    const result = await rollbackInventoryOperations({
      sparePartApi: {
        get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0 }),
        updateStockCas: async ({ expectedStock, nextStock }) => {
          calls.push(`cas:${expectedStock}->${nextStock}`)
        },
        delete: async (id) => {
          calls.push(`delete:${id}`)
          throw new Error('delete failed')
        },
      },
      stockTxnApi: {
        get: async (id) => ({ id, Part_ID: 'sp-new' }),
        update: async (id, patch) => {
          calls.push(`updateTxn:${id}:${patch.Part_ID}`)
        },
      },
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5, releaseTxnId: 'txn-1' }],
    })

    expect(result.ok).toBe(false)
    expect(result.failures[0].error.message).toBe('delete failed')
    expect(calls).toEqual([
      'cas:5->0',
      'updateTxn:txn-1:null',
      'delete:sp-new',
      'cas:0->5',
      'updateTxn:txn-1:sp-new',
    ])
  })

  it('refuses to detach a marker that now points at a different part and restores stock', async () => {
    const calls = []
    const result = await rollbackInventoryOperations({
      sparePartApi: {
        get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0 }),
        updateStockCas: async ({ expectedStock, nextStock }) => {
          calls.push(`cas:${expectedStock}->${nextStock}`)
        },
        delete: async () => {
          calls.push('delete')
        },
      },
      stockTxnApi: {
        get: async (id) => ({ id, Part_ID: 'sp-other' }),
        update: async () => {
          calls.push('detach')
        },
      },
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5, releaseTxnId: 'txn-1' }],
    })

    expect(result.ok).toBe(false)
    expect(result.failures[0]).toMatchObject({ reason: 'receive-txn-relinked' })
    expect(calls).toEqual(['cas:5->0', 'cas:0->5'])
  })

  it('restores stock when the receive marker cannot be detached or live stock changed', async () => {
    const calls = []
    const detachFail = await rollbackInventoryOperations({
      sparePartApi: {
        get: async (id) => ({ id, Stock_Qty: 5, Min_Qty: 0 }),
        updateStockCas: async ({ expectedStock, nextStock }) => {
          calls.push(`cas:${expectedStock}->${nextStock}`)
        },
        delete: async () => { calls.push('delete') },
      },
      stockTxnApi: { update: async () => { throw new Error('detach failed') } },
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5, releaseTxnId: 'txn-1' }],
    })
    expect(detachFail.ok).toBe(false)
    expect(detachFail.failures[0].error.message).toBe('detach failed')
    expect(calls).toEqual(['cas:5->0', 'cas:0->5'])

    calls.length = 0
    const changed = await rollbackInventoryOperations({
      sparePartApi: {
        get: async (id) => ({ id, Stock_Qty: 7, Min_Qty: 0 }),
        updateStockCas: async () => { calls.push('cas') },
        delete: async () => { calls.push('delete') },
      },
      stockTxnApi: { update: async () => { calls.push('detach') } },
      operations: [{ kind: 'createPart', id: 'sp-new', stockQty: 5, releaseTxnId: 'txn-1' }],
    })
    expect(changed.ok).toBe(false)
    expect(changed.failures[0]).toMatchObject({ reason: 'live-row-changed' })
    expect(calls).toEqual([])
  })
})

describe('BUG-080: strict row-level missing predicate', () => {
  it('matches PGRST116, row-not-found text, and exact legacy 404 Not Found', () => {
    expect(isMissingRowErrorStrict(Object.assign(new Error('x'), { code: 'PGRST116' }))).toBe(true)
    expect(isMissingRowErrorStrict(new Error('JSON object requested, multiple (or no) rows returned'))).toBe(true)
    expect(isMissingRowErrorStrict(new Error('row not found'))).toBe(true)
    expect(isMissingRowErrorStrict(new Error('ไม่พบข้อมูลในระบบ'))).toBe(true)
    expect(isMissingRowErrorStrict(Object.assign(new Error('Not Found'), { status: 404 }))).toBe(true)
  })

  it('rejects transport 404 messages without changing the legacy predicate', () => {
    const transport = Object.assign(new Error('404 Not Found'), { status: 404 })
    expect(isMissingRowErrorStrict(transport)).toBe(false)
    expect(isMissingRowErrorStrict(Object.assign(new Error('Request failed with status 404'), { status: 404 }))).toBe(false)
    expect(isMissingRowError(transport)).toBe(true)
  })
})


