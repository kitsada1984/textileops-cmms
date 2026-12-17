import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { SparePartAPI } from './entities'
import { computeValidatedStockTransition } from '../utils/inventory'

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('SparePartAPI.updateStockCas', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not report a failed live re-read as a deleted part', async () => {
    localStorage.setItem('textileops_auth_token', 'test-token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ error: 'stale' }, 409)))
    vi.spyOn(SparePartAPI, 'get').mockRejectedValue(new Error('network down'))

    const err = await SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Stock_Qty: 10, Min_Qty: 2 },
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
    }).catch((e) => e)

    expect(err.status).toBe(409)
    expect(err.stale).not.toBe(true)
    expect(err.message).toContain('ตรวจสอบสต็อกล่าสุด')
  })

  it('A-02 regression: transport 404 on live re-read stays a retryable conflict, not deleted', async () => {
    localStorage.setItem('textileops_auth_token', 'test-token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ error: 'stale' }, 409)))
    vi.spyOn(SparePartAPI, 'get').mockRejectedValue(
      Object.assign(new Error('404 Not Found'), { status: 404 })
    )

    const err = await SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Stock_Qty: 10, Min_Qty: 2 },
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
    }).catch((e) => e)

    expect(err.status).toBe(409)
    expect(err.stale).not.toBe(true)
    expect(err.message).toContain('ตรวจสอบสต็อกล่าสุด')
  })

  it('still reports a genuinely missing part as deleted', async () => {
    localStorage.setItem('textileops_auth_token', 'test-token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ error: 'stale' }, 409)))
    vi.spyOn(SparePartAPI, 'get').mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }))

    await expect(SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Stock_Qty: 10, Min_Qty: 2 },
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
    })).rejects.toMatchObject({ status: 404, stale: true })
  })

  it('retries once with fresh expected stock after a 409 conflict', async () => {
    localStorage.setItem('textileops_auth_token', 'test-token')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'stale', current: { id: 'sp-1', Stock_Qty: 8 } }, 409))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'sp-1', Stock_Qty: 5, Status: 'IN_STOCK' } }, 200))
    vi.stubGlobal('fetch', fetchMock)

    const getSpy = vi.spyOn(SparePartAPI, 'get').mockResolvedValue({
      id: 'sp-1',
      Part_Code: 'SP-001',
      Stock_Qty: 8,
      Min_Qty: 2,
      Status: 'IN_STOCK',
    })

    const result = await SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Part_Code: 'SP-001', Stock_Qty: 10, Min_Qty: 2 },
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
      recompute: (live) => ({
        expectedStock: live.Stock_Qty,
        nextStock: live.Stock_Qty - 3,
        status: 'IN_STOCK',
      }),
    })

    expect(getSpy).toHaveBeenCalledWith('sp-1')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body)
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(firstBody.expectedStock).toBe(10)
    expect(secondBody.expectedStock).toBe(8)
    expect(secondBody.stockQty).toBe(5)
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer test-token')

    expect(result.retried).toBe(true)
    expect(result.previousPart.Stock_Qty).toBe(8)
    expect(result.expectedStock).toBe(8)
    expect(result.nextStock).toBe(5)
    expect(result.data).toEqual(expect.objectContaining({ Stock_Qty: 5 }))
  })

  it('aborts without a second write when the retry recompute rejects insufficient stock', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'stale', current: { id: 'sp-1', Stock_Qty: 2 } }, 409))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(SparePartAPI, 'get').mockResolvedValue({
      id: 'sp-1',
      Part_Code: 'SP-001',
      Stock_Qty: 2,
      Min_Qty: 0,
    })

    await expect(
      SparePartAPI.updateStockCas({
        id: 'sp-1',
        part: { id: 'sp-1', Stock_Qty: 10 },
        expectedStock: 10,
        nextStock: 7,
        status: 'IN_STOCK',
        recompute: (live) => {
          const { after } = computeValidatedStockTransition({
            before: live.Stock_Qty,
            delta: -3,
            label: 'SP-001',
          })
          return { expectedStock: live.Stock_Qty, nextStock: after, status: 'IN_STOCK' }
        },
      })
    ).rejects.toThrow(/ไม่เพียงพอ/)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts after exactly one retry if another client wins again', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'stale', current: { id: 'sp-1', Stock_Qty: 8 } }, 409))
      .mockResolvedValueOnce(jsonResponse({ error: 'stale again', current: { id: 'sp-1', Stock_Qty: 6 } }, 409))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(SparePartAPI, 'get').mockResolvedValue({
      id: 'sp-1',
      Part_Code: 'SP-001',
      Stock_Qty: 8,
      Min_Qty: 0,
    })

    await expect(
      SparePartAPI.updateStockCas({
        id: 'sp-1',
        expectedStock: 10,
        nextStock: 7,
        status: 'IN_STOCK',
        recompute: (live) => ({
          expectedStock: live.Stock_Qty,
          nextStock: live.Stock_Qty - 3,
          status: 'IN_STOCK',
        }),
      })
    ).rejects.toThrow(/แก้ไขซ้ำ/)

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not re-read the part or retry on a normal successful write', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'sp-1', Stock_Qty: 7, Status: 'IN_STOCK' } }, 200))
    vi.stubGlobal('fetch', fetchMock)
    const getSpy = vi.spyOn(SparePartAPI, 'get').mockResolvedValue({ id: 'sp-1', Stock_Qty: 10 })

    const result = await SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Stock_Qty: 10 },
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getSpy).not.toHaveBeenCalled()
    expect(result.retried).toBe(false)
    expect(result.expectedStock).toBe(10)
    expect(result.nextStock).toBe(7)
    expect(result.data.Stock_Qty).toBe(7)
  })

  it('surfaces a stale conflict instead of blindly retrying without recompute', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'stale', current: { id: 'sp-1', Stock_Qty: 8 } }, 409))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(SparePartAPI, 'get').mockResolvedValue({ id: 'sp-1', Stock_Qty: 8 })

    await expect(
      SparePartAPI.updateStockCas({
        id: 'sp-1',
        expectedStock: 10,
        nextStock: 7,
        status: 'IN_STOCK',
      })
    ).rejects.toThrow(/สต็อกถูกแก้ไขโดยผู้ใช้อื่น/)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('forwards an optional txn payload so the server writes the ledger atomically', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'sp-1', Stock_Qty: 7, Status: 'LOW_STOCK' } }, 200))
    vi.stubGlobal('fetch', fetchMock)

    const txn = {
      TXN_Type: 'ISSUE',
      Reference: 'DP-341M',
      Reference_Type: 'MANUAL',
      Note: 'เบิกใช้งาน',
      Performed_By: 'aeh',
    }

    const result = await SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Stock_Qty: 10 },
      expectedStock: 10,
      nextStock: 7,
      status: 'LOW_STOCK',
      txn,
    })

    expect(result.data.Stock_Qty).toBe(7)
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.txn).toEqual(txn)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the same txn payload when retrying after a 409 conflict', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'stale', current: { id: 'sp-1', Stock_Qty: 8 } }, 409))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'sp-1', Stock_Qty: 5, Status: 'IN_STOCK' } }, 200))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(SparePartAPI, 'get').mockResolvedValue({ id: 'sp-1', Stock_Qty: 8 })

    const txn = { TXN_Type: 'ISSUE', Reference: 'DP-341M' }
    await SparePartAPI.updateStockCas({
      id: 'sp-1',
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
      txn,
      recompute: (live) => ({
        expectedStock: live.Stock_Qty,
        nextStock: live.Stock_Qty - 3,
        status: 'IN_STOCK',
      }),
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).txn).toEqual(txn)
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).txn).toEqual(txn)
  })

  it('A-07: forwards optional expectedUpdatedAt to the stock-cas endpoint', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'sp-1', Stock_Qty: 7, Status: 'IN_STOCK' } }, 200))
    vi.stubGlobal('fetch', fetchMock)

    await SparePartAPI.updateStockCas({
      id: 'sp-1',
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
      fields: { Part_Name_EN: 'New' },
      expectedUpdatedAt: 'V1',
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.expectedUpdatedAt).toBe('V1')
    expect(body.fields).toEqual({ Part_Name_EN: 'New' })
  })


  it('C5: recompute retry refreshes expectedUpdatedAt from the live row when caller supplied one', async () => {
    localStorage.setItem('textileops_auth_token', 'test-token')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'stale', current: { id: 'sp-1', Stock_Qty: 8, updated_at: 'V2' } }, 409))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'sp-1', Stock_Qty: 5 } }, 200))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(SparePartAPI, 'get').mockResolvedValue({ id: 'sp-1', Stock_Qty: 8, Min_Qty: 2, updated_at: 'V2' })

    await SparePartAPI.updateStockCas({
      id: 'sp-1',
      part: { id: 'sp-1', Stock_Qty: 10, Min_Qty: 2 },
      expectedStock: 10,
      nextStock: 7,
      status: 'IN_STOCK',
      expectedUpdatedAt: 'V1',
      recompute: (live) => ({ expectedStock: live.Stock_Qty, nextStock: live.Stock_Qty - 3, status: 'IN_STOCK' }),
    })

    expect(JSON.parse(fetchMock.mock.calls[1][1].body).expectedUpdatedAt).toBe('V2')
  })
})
