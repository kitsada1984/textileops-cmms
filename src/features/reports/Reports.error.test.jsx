import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import Reports from './Reports'

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, useNavigate: () => vi.fn() }
})

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    MachineAPI: { list: async () => [] },
    WorkOrderAPI: { list: async () => { throw new Error('network down') } },
    PMPlanAPI: { list: async () => [] },
    SparePartAPI: { list: async () => [] },
    isSystemWorkOrder: () => false,
  }
})

describe('Reports load failure', () => {
  it('shows an error instead of silently rendering zero metrics', async () => {
    render(<Reports />)

    expect(await screen.findByRole('alert')).toHaveTextContent('โหลดข้อมูลไม่สำเร็จ')
    expect(screen.getByRole('alert')).toHaveTextContent('ใบสั่งงาน')
  })
})
