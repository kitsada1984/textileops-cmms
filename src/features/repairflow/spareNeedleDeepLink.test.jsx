import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import RepairPage from './RepairPage'
import { SpareNeedleRequestAPI, NeedleHistoryAPI } from '../../api/entities'

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../utils/trackNeedleConfig', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    loadTrackNeedleConfigDB: vi.fn(async () => ({
      rules: actual.DEFAULT_TRACK_NEEDLE_RULES,
      updatedAt: 'V1',
      source: 'cloud',
      failed: false,
    })),
  }
})

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    SpareNeedleRequestAPI: {
      ...actual.SpareNeedleRequestAPI,
      getById: vi.fn(),
      update: vi.fn(),
    },
    NeedleHistoryAPI: {
      ...actual.NeedleHistoryAPI,
      create: vi.fn(),
    },
    MachineAPI: {
      ...actual.MachineAPI,
      list: vi.fn().mockResolvedValue([]),
    },
  }
})

describe('RepairPage spare needle deep-link (?needle_req=...&step=prepare)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('transitions from StepPrepareSpareNeedle to the completion screen after 1-click confirmation', async () => {
    const pendingReq = {
      id: 'SNR-001',
      request_no: 'SNR-261129-0001',
      machine_mc: 'DP-348M',
      gauge: '44G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PENDING',
      tracks_requested: {
        dial: { t1: 50 },
        cylinder: { t1: 100 },
      },
      created_at: '2026-11-29T08:00:00.000Z',
    }

    SpareNeedleRequestAPI.getById.mockResolvedValue(pendingReq)
    SpareNeedleRequestAPI.update.mockImplementation(async (id, patch) => ({
      ...pendingReq,
      ...patch,
      id,
    }))
    NeedleHistoryAPI.create.mockResolvedValue({ id: 'LOG-1' })

    render(
      <MemoryRouter initialEntries={['/repair?needle_req=SNR-001&step=prepare']}>
        <Routes>
          <Route path="/repair" element={<RepairPage />} />
        </Routes>
      </MemoryRouter>
    )

    // 1. Preparation form renders for PENDING request
    const confirmBtn = await screen.findByTestId('one-click-confirm-prepare-btn')
    expect(confirmBtn).toHaveTextContent('ยืนยันจัดเตรียมเข็มสำเร็จ (150 ตัว)')

    // 2. Click 1-click confirm button
    fireEvent.click(confirmBtn)

    // 3. Must transition to completion screen and unmount the preparation button
    await waitFor(() => {
      expect(screen.getByTestId('spare-needle-done-screen')).toBeInTheDocument()
    })
    expect(screen.getByText('จัดเตรียมเข็มและตัดสต็อกเรียบร้อยแล้ว')).toBeInTheDocument()
    expect(screen.queryByTestId('one-click-confirm-prepare-btn')).not.toBeInTheDocument()
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1)
  })

  it('renders StepAcknowledgeSpareNeedle instead of preparation form when opening step=prepare on an already-PREPARED request', async () => {
    SpareNeedleRequestAPI.getById.mockResolvedValue({
      id: 'SNR-002',
      request_no: 'SNR-261129-0002',
      machine_mc: 'DP-348M',
      gauge: '44G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      status: 'PREPARED',
      issued_items: [
        { setId: 'TRACK_AUTO', needleModel: 'Cyl T1: VO-LC88.26G001', gauge: '44G', grade: 'เกรด B', quantity: 100 },
      ],
      tracks_requested: { cylinder: { t1: 100 } },
      prepared_at: new Date().toISOString(),
    })

    render(
      <MemoryRouter initialEntries={['/repair?needle_req=SNR-002&step=prepare']}>
        <Routes>
          <Route path="/repair" element={<RepairPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(await screen.findByText('เข็ม Spare จัดเตรียมพร้อมรับแล้ว')).toBeInTheDocument()
    expect(screen.queryByTestId('one-click-confirm-prepare-btn')).not.toBeInTheDocument()
  })
})
