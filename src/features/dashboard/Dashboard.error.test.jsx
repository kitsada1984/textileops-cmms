import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi } from 'vitest'
import Dashboard from './Dashboard'

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  const patched = { ...orig }
  for (const key of Object.keys(patched)) {
    if (patched[key] && typeof patched[key] === 'object' && 'list' in patched[key]) {
      patched[key] = {
        ...patched[key],
        list: key === 'WorkOrderAPI'
          ? async () => { throw new Error('network down') }
          : async () => [],
      }
    }
  }
  return patched
})

describe('Dashboard load failure', () => {
  it('shows an error instead of silently rendering zero metrics', async () => {
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('โหลดข้อมูลแดชบอร์ดไม่สำเร็จ')
    expect(screen.getByRole('alert')).toHaveTextContent('ใบสั่งงาน')
  })
})
