import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import { verifyBearerPayload } from '../../api/_nodeAuth.js'
import { onRequestPost as d1QueryPost } from '../../functions/api/d1/query.js'
import { onRequestOptions as lineLoginOptions } from '../../functions/api/auth/line/login.js'
import { buildStepReportPayload } from '../features/repairflow/stepReportPayload.js'
import { DashboardRepairs } from '../features/dashboard/dashboardRepairs.jsx'
import { DashboardWorkOrders } from '../features/dashboard/dashboardWorkOrders.jsx'
import { LineOaForm } from '../features/settings/lineOaForm.jsx'
import { createAuthToken } from '../../functions/api/_auth.js'

function signHs256NoExp(payload, secret) {
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const h = b64u({ alg: 'HS256', typ: 'JWT' })
  const b = b64u(payload)
  const s = createHmac('sha256', secret).update(`${h}.${b}`).digest('base64url')
  return `${h}.${b}.${s}`
}

describe('System-Wide Bug-Hunt Regressions', () => {
  const prevSecret = process.env.AUTH_SECRET

  beforeEach(() => {
    process.env.AUTH_SECRET = 'system-wide-test-secret'
  })

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.AUTH_SECRET
    else process.env.AUTH_SECRET = prevSecret
    vi.restoreAllMocks()
  })

  describe('A2: _nodeAuth verifyBearerPayload rejects JWT missing exp', () => {
    it('rejects a validly signed HS256 JWT without exp claim', () => {
      const tokenNoExp = signHs256NoExp({ uid: 'u1', role: 'admin' }, process.env.AUTH_SECRET)
      expect(verifyBearerPayload(tokenNoExp)).toBeNull()
    })

    it('characterization: accepts a validly signed HS256 JWT with future exp', () => {
      const tokenWithExp = signHs256NoExp(
        { uid: 'u1', role: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
        process.env.AUTH_SECRET,
      )
      expect(verifyBearerPayload(tokenWithExp)).toMatchObject({ uid: 'u1', role: 'admin' })
    })
  })

  describe('A3: /api/d1/query blocks rate_limits table access', () => {
    it('returns 403 when querying or deleting rate_limits', async () => {
      const token = await createAuthToken({ AUTH_SECRET: process.env.AUTH_SECRET }, {
        uid: 'u-tech',
        username: 'tech1',
        role: 'technician',
      })
      const req = new Request('https://textileops-cmms.pages.dev/api/d1/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ table: 'rate_limits', action: 'select' }),
      })
      const mockDb = {
        prepare: vi.fn(() => ({
          bind: vi.fn(() => ({
            first: vi.fn().mockResolvedValue({ id: 'u-tech', username: 'tech1', role: 'technician', status: 'active' }),
            all: vi.fn().mockResolvedValue({ results: [] }),
          })),
        })),
      }
      const res = await d1QueryPost({
        request: req,
        env: { AUTH_SECRET: process.env.AUTH_SECRET, DB: mockDb },
      })
      expect(res.status).toBe(403)
    })
  })

  describe('A4: LINE login OPTIONS reflects allowed Vercel origin', () => {
    it('echoes https://textileops-cmms.vercel.app on OPTIONS', async () => {
      const req = new Request('https://textileops-cmms.pages.dev/api/auth/line/login', {
        method: 'OPTIONS',
        headers: { Origin: 'https://textileops-cmms.vercel.app' },
      })
      const res = await lineLoginOptions({ request: req })
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://textileops-cmms.vercel.app')
    })
  })

  describe('A6: LineOaForm handles missing navigator.clipboard safely', () => {
    it('does not throw when navigator.clipboard is undefined', () => {
      const origClipboard = navigator.clipboard
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
      try {
        render(
          <LineOaForm
            line={{ provider: 'line_oa', app_base_url: 'http://192.168.1.10' }}
            setLine={vi.fn()}
            lineContacts={[]}
            lineContactLoading={false}
            webhookCopied={false}
            setWebhookCopied={vi.fn()}
            showLineToken={false}
            setShowLineToken={vi.fn()}
            loadLineContactsList={vi.fn()}
            addLineContact={vi.fn()}
          />,
        )
        const copyBtn = screen.getByRole('button', { name: /คัดลอก URL/i })
        expect(() => fireEvent.click(copyBtn)).not.toThrow()
      } finally {
        Object.defineProperty(navigator, 'clipboard', { value: origClipboard, configurable: true })
      }
    })
  })

  describe('A8: Dashboard tables handle numeric id without crashing on .slice', () => {
    it('renders numeric repair id and workorder id cleanly', () => {
      render(
        <MemoryRouter>
          <DashboardRepairs
            stats={{ pendingRepairsList: [{ id: 123456789, machine_mc: 'MC-1', status: 'PENDING' }] }}
            setSelectedRepair={vi.fn()}
            statusLabel={(s) => s}
          />
          <DashboardWorkOrders
            stats={{ recentWO: [{ id: 987654321, MC: 'MC-2', JobType: 'REPAIR', Status: 'IN_PROGRESS' }] }}
            t={(k) => k}
            setSelectedWO={vi.fn()}
            getWorkOrderDetails={() => ''}
            statusLabel={(s) => s}
          />
        </MemoryRouter>,
      )
      expect(screen.getByText('REQ-12345678')).toBeInTheDocument()
      expect(screen.getByText('JOB-98765432')).toBeInTheDocument()
    })
  })

  describe('A9: buildStepReportPayload avoids NaN for non-numeric KI or rollNo', () => {
    it('returns null instead of NaN when KI or rollNo contains non-numeric text', () => {
      const payload = buildStepReportPayload({
        mcInput: 'MC-01',
        ki: 'KI-1024',
        rollNo: 'R01',
        problemDesc: 'สายพานขาด',
        reporterName: 'สมชาย',
      })
      expect(payload.KI).toBeNull()
      expect(payload.roll_no).toBeNull()
    })

    it('characterization: parses numeric KI and rollNo as numbers', () => {
      const payload = buildStepReportPayload({
        mcInput: 'MC-01',
        ki: '1024',
        rollNo: '12',
        problemDesc: 'สายพานขาด',
        reporterName: 'สมชาย',
      })
      expect(payload.KI).toBe(1024)
      expect(payload.roll_no).toBe(12)
    })
  })
})
