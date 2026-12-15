import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

import { sanitizeRowForRole } from '../../functions/api/d1/query.js'
import { getLiveTokenVersion, createAuthToken } from '../../functions/api/_auth.js'
import { onRequestPost as sheetsSyncPost } from '../../functions/api/sheets-sync.js'
import { mapMachineToCylinderForm } from './cylinderMachineImport.js'
import { extractPendingTasks } from '../features/workorders/workOrderPendingMachines.js'
import { buildPOReverseKey, findStockTxnByReceiveKey } from '../features/purchasing/purchaseOrderUtils.jsx'
import { LineOaForm } from '../features/settings/lineOaForm.jsx'

describe('System-Wide Bug-Hunt Round 2 (RED -> GREEN)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('A-03: sanitizeRowForRole redacts SYS_TECHNICIANS PII in auditlogs for non-admin', () => {
    const rawComment = JSON.stringify([
      { Name: 'Tech A', Line_ID: 'U1234567890', Telegram_ID: '999888', Phone: '0812345678', User_ID: 'usr_1' },
    ])
    const row = {
      id: 'aud_1',
      Module: 'WORKORDER',
      RecordID: 'SYS_TECHNICIANS',
      OldValue: JSON.stringify({ Comment: rawComment }),
      NewValue: JSON.stringify({ Comment: rawComment }),
    }
    const sanitized = sanitizeRowForRole('auditlogs', row, 'viewer')
    expect(sanitized.OldValue).not.toContain('U1234567890')
    expect(sanitized.OldValue).not.toContain('0812345678')
    expect(sanitized.NewValue).not.toContain('999888')
    expect(sanitized.NewValue).toContain('Tech A')
  })

  it('A-03 characterization: admin still sees full auditlogs row', () => {
    const row = { id: 'aud_1', Module: 'WORKORDER', RecordID: 'SYS_TECHNICIANS', OldValue: '{"Comment":"raw"}' }
    expect(sanitizeRowForRole('auditlogs', row, 'admin')).toEqual(row)
  })

  it('A-13: getLiveTokenVersion throws on transient DB error instead of returning 0', async () => {
    const brokenDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error('D1 connection timeout')
          },
        }),
      }),
    }
    await expect(getLiveTokenVersion(brokenDb, 'usr_1')).rejects.toThrow('D1 connection timeout')
  })

  it('A-13 characterization: getLiveTokenVersion returns 0 when no such column token_version', async () => {
    const legacyDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error('no such column: token_version')
          },
        }),
      }),
    }
    await expect(getLiveTokenVersion(legacyDb, 'usr_1')).resolves.toBe(0)
  })

  it('A-16: /api/sheets-sync rejects viewer role with 403 Forbidden', async () => {
    const env = { AUTH_SECRET: 'test-secret', VITE_SHEETS_SYNC_WEBHOOK: 'https://script.google.test/exec' }
    const viewerToken = await createAuthToken(env, { uid: 'u-view', role: 'viewer' })
    const req = {
      json: async () => ({ sheetName: 'Test', columns: [{ key: 'a', label: 'A' }], rows: [{ a: '1' }] }),
      url: 'https://x.test/api/sheets-sync',
      headers: { get: (k) => (String(k).toLowerCase() === 'authorization' ? `Bearer ${viewerToken}` : null) },
    }
    const res = await sheetsSyncPost({ request: req, env })
    expect(res.status).toBe(403)
  })

  it('A-20: mapMachineToCylinderForm falls back Standard to machine.Mc when machine.Standard is missing', () => {
    const mapped = mapMachineToCylinderForm({ Mc: 'MC-12', Location: 'Zone A' }, {})
    expect(mapped.Standard).toBe('MC-12')
  })

  it('A-20 characterization: mapMachineToCylinderForm keeps explicit machine.Standard', () => {
    const mapped = mapMachineToCylinderForm({ Mc: 'MC-12', Standard: 'STD-99' }, {})
    expect(mapped.Standard).toBe('STD-99')
  })

  it('A-21: extractPendingTasks keeps PENDING repair request visible when linked WO is COMPLETED', () => {
    const workOrders = [
      { id: 'wo_1', WO_ID: 'WO-RR-100', Status: 'COMPLETED', Comment: JSON.stringify({ request_no: 'RR-100', req_id: 'rr_1' }) },
    ]
    const repairRequests = [
      { id: 'rr_1', request_no: 'RR-100', status: 'PENDING', machine_mc: 'MC-01', problem_description: 'Broken needle' },
    ]
    const pending = extractPendingTasks({ workOrders, repairRequests })
    expect(pending.some((item) => item.reqId === 'rr_1')).toBe(true)
  })

  it('B-01: findStockTxnByReceiveKey does not collide a new reverse cycle with an older consumed reverse txn', () => {
    const key1 = buildPOReverseKey({ poId: 'po_1', applyKey: 'PART-A', prevAppliedQty: 5, cycleId: 'rev_2' })
    const oldReverseTxn = {
      id: 'txn_old_rev',
      Note: buildPOReverseKey({ poId: 'po_1', applyKey: 'PART-A', prevAppliedQty: 5, cycleId: 'rev_1' }),
      created_at: '2026-12-15T10:00:00Z',
    }
    expect(findStockTxnByReceiveKey([oldReverseTxn], key1)).toBeNull()
  })

  it('B-04: LineOaForm does not show "คัดลอกแล้ว!" when navigator.clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', { clipboard: undefined })
    const setWebhookCopied = vi.fn()
    render(
      <LineOaForm
        line={{ provider: 'line_oa', app_base_url: 'https://x.test', channel_access_token: '', channel_secret: '' }}
        setLine={vi.fn()}
        lineContacts={[]}
        lineContactLoading={false}
        webhookCopied={false}
        setWebhookCopied={setWebhookCopied}
        showLineToken={false}
        setShowLineToken={vi.fn()}
        loadLineContactsList={vi.fn()}
        addLineContact={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /คัดลอก URL/i })
    fireEvent.click(btn)
    await waitFor(() => {
      expect(setWebhookCopied).not.toHaveBeenCalledWith(true)
    })
  })
})
