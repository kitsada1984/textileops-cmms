import { render, screen, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Reports from './Reports'
import { MachineAPI, WorkOrderAPI } from '../../api/entities'

let realtimeCb = null

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: (_tables, cb) => {
    if (!realtimeCb) realtimeCb = cb
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    MachineAPI: { list: vi.fn(async () => []) },
    WorkOrderAPI: { list: vi.fn(async () => { throw new Error('network down') }) },
    PMPlanAPI: { list: vi.fn(async () => []) },
    SparePartAPI: { list: vi.fn(async () => []) },
    isSystemWorkOrder: () => false,
  }
})

describe('Reports load failure', () => {
  beforeEach(() => {
    realtimeCb = null
    MachineAPI.list.mockReset()
    WorkOrderAPI.list.mockReset()
    MachineAPI.list.mockResolvedValue([])
    WorkOrderAPI.list.mockRejectedValue(new Error('network down'))
  })

  it('shows an error instead of silently rendering zero metrics', async () => {
    render(<Reports />)

    expect(await screen.findByRole('alert')).toHaveTextContent('โหลดข้อมูลไม่สำเร็จ')
    expect(screen.getByRole('alert')).toHaveTextContent('ใบสั่งงาน')
  })

  it('REPORTS-1: preserves previously loaded machines when a silent realtime refresh fails', async () => {
    MachineAPI.list.mockResolvedValueOnce([{ id: 'm1', Mc: 'MC-1', Status: 'RUNNING' }])
    WorkOrderAPI.list.mockResolvedValueOnce([])
    render(<Reports />)

    expect((await screen.findAllByText('100%')).length).toBeGreaterThan(0)

    // Trigger a silent realtime refresh where MachineAPI fails.
    MachineAPI.list.mockRejectedValueOnce(new Error('timeout'))
    WorkOrderAPI.list.mockResolvedValueOnce([])
    await act(async () => {
      await realtimeCb()
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('เครื่องจักร')
    expect(screen.queryAllByText('100%').length).toBeGreaterThan(0)
  })
})
