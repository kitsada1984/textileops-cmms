import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-view', username: 'viewer1', full_name: 'Viewer', role: 'viewer', permissions: {} },
  }),
  hasPerm: () => false,
}))

vi.mock('../../api/realtimeSync', () => ({ useRealtimeTables: () => {} }))

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    SpareNeedleRequestAPI: {
      ...actual.SpareNeedleRequestAPI,
      getById: vi.fn().mockResolvedValue({
        id: 'SNR-PERM',
        request_no: 'SNR-PERM',
        machine_mc: 'MC-1',
        gauge: '28G',
        technician_name: 'ช่างหนึ่ง',
        shift: 'กะเช้า',
        status: 'PENDING',
        tracks_requested: { dial: { t1: 10 } },
        created_at: '2026-12-16T08:00:00.000Z',
      }),
      update: vi.fn(),
    },
    MachineAPI: { ...actual.MachineAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

import RepairPage from './RepairPage'

describe('A-23: prepare deep-link UI permission gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not render the one-click prepare action for a user without needlestock edit permission', async () => {
    render(
      <MemoryRouter initialEntries={['/repair?needle_req=SNR-PERM&step=prepare']}>
        <Routes>
          <Route path="/repair" element={<RepairPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(await screen.findByText(/ไม่มีสิทธิ์จัดเตรียมเข็ม/)).toBeInTheDocument()
    expect(screen.queryByTestId('one-click-confirm-prepare-btn')).not.toBeInTheDocument()
  })
})
