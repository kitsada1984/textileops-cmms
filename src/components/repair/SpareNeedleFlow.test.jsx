import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import React from 'react'
import {
  ActionChoiceModal,
  StepAcknowledgeSpareNeedle,
  StepSpareNeedleRequest,
  StepPrepareSpareNeedle,
} from './SpareNeedleFlow'
import { NeedleSetAPI, SpareNeedleRequestAPI, NeedleHistoryAPI } from '../../api/entities'
import { loadTrackNeedleConfigDB, saveTrackNeedleConfigDB } from '../../utils/trackNeedleConfig'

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
    saveTrackNeedleConfigDB: vi.fn((rules) => Promise.resolve(rules)),
  }
})

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    NeedleSetAPI: {
      ...actual.NeedleSetAPI,
      list: vi.fn(),
      update: vi.fn(),
    },
    SpareNeedleRequestAPI: {
      ...actual.SpareNeedleRequestAPI,
      getById: vi.fn(),
      update: vi.fn(),
    },
    NeedleHistoryAPI: {
      ...actual.NeedleHistoryAPI,
      create: vi.fn(),
    },
  }
})

describe('SpareNeedleFlow Components', () => {
  it('ActionChoiceModal renders machine info and allows selecting repair vs spare needle', () => {
    const onSelectAction = vi.fn()
    const onCancel = vi.fn()
    const cylinder = {
      Machine: 'DG-341M',
      Gauge: '28G',
      Serial_NOW: '63876',
    }

    render(
      <ActionChoiceModal
        cylinder={cylinder}
        serial="63876"
        onSelectAction={onSelectAction}
        onCancel={onCancel}
      />
    )

    // Check machine info display
    expect(screen.getByText('DG-341M')).toBeInTheDocument()
    expect(screen.getByText('28G')).toBeInTheDocument()
    expect(screen.getByText('63876')).toBeInTheDocument()

    // Check action buttons
    const repairBtn = screen.getByText('แจ้งซ่อมเครื่องจักร')
    const spareBtn = screen.getByText('เบิกเข็ม Spare ประจำเครื่อง')
    expect(repairBtn).toBeInTheDocument()
    expect(spareBtn).toBeInTheDocument()

    // Trigger select repair
    fireEvent.click(repairBtn)
    expect(onSelectAction).toHaveBeenCalledWith('repair')

    // Trigger select spare needle
    fireEvent.click(spareBtn)
    expect(onSelectAction).toHaveBeenCalledWith('spare_needle')
  })

  it('StepAcknowledgeSpareNeedle renders prepared needle items and handles acknowledge click', () => {
    const onAcknowledged = vi.fn()
    const snr = {
      id: 'SNR-TEST-001',
      request_no: 'SNR-TEST-001',
      machine_mc: 'DG-341M',
      technician_name: 'ช่างหนึ่ง',
      status: 'PREPARED',
      issued_items: [
        { setId: 'NS-0001', needleModel: 'VO 104.41', gauge: '28G', grade: 'เกรด A', quantity: 10 },
      ],
      issuer_name: 'พี่ตุ๊ก',
      issuer_comment: 'เตรียมไว้ให้ที่สโตร์แล้ว',
    }

    render(
      <StepAcknowledgeSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M' }}
        canAcknowledge
        onAcknowledged={onAcknowledged}
      />
    )

    expect(screen.getByText('เข็ม Spare จัดเตรียมพร้อมรับแล้ว')).toBeInTheDocument()
    expect(screen.getByText('VO 104.41')).toBeInTheDocument()
    expect(screen.getByText('10 ตัว')).toBeInTheDocument()
    expect(screen.getByText('พี่ตุ๊ก')).toBeInTheDocument()
    expect(screen.getByText('💬 ข้อความจากผู้จ่าย:')).toBeInTheDocument()

    const ackBtn = screen.getByText(/ได้รับเข็มเรียบร้อย/i)
    expect(ackBtn).toBeInTheDocument()
  })

  it('StepSpareNeedleRequest initializes tracks with 50 and allows quick presets and manual input', () => {
    const onSubmitted = vi.fn()
    const onBack = vi.fn()
    const cylinder = {
      Machine: 'DG-341M',
      Gauge: '28G',
      Serial_NOW: '63876',
      Track_1: 'VO 104.41',
      Track_2: 'VO 104.41',
      Dial_1: 'WO 104.41',
    }

    render(
      <StepSpareNeedleRequest
        cylinder={cylinder}
        serial="63876"
        onSubmitted={onSubmitted}
        onBack={onBack}
      />
    )

    // Check header & machine info
    expect(screen.getByText('ฟอร์มขอเบิกเข็ม Spare')).toBeInTheDocument()
    expect(screen.getByText('DG-341M')).toBeInTheDocument()

    // Find Singker option in Dial and click it
    const singkerLabel = screen.getByText('Singker')
    expect(singkerLabel).toBeInTheDocument()
    fireEvent.click(singkerLabel)
    expect(screen.getAllByText('50 ตัว').length).toBeGreaterThanOrEqual(1)

    // Ensure Single is not in the form
    expect(screen.queryByText('Single')).not.toBeInTheDocument()

    // Find Track 1 and click it
    const track1Label = screen.getAllByText('Track 1')[0]
    fireEvent.click(track1Label)

    // Presets should be rendered (50, 100, 150, 200, 250, 300)
    expect(screen.getAllByText('เลือกจำนวน (ครั้งละ 50):').length).toBeGreaterThanOrEqual(1)
    const preset150 = screen.getAllByRole('button', { name: '150' })[1]
    expect(preset150).toBeInTheDocument()

    // Click preset 150 for Track 1
    fireEvent.click(preset150)
    expect(screen.getByText('150 ตัว')).toBeInTheDocument()

    // Click +50 button
    const plus50Btn = screen.getAllByRole('button', { name: '+50' })[1]
    fireEvent.click(plus50Btn)
    expect(screen.getByText('200 ตัว')).toBeInTheDocument()

    // Test manual input field
    const manualInputs = screen.getAllByPlaceholderText('ระบุ')
    const manualInput = manualInputs[1]
    expect(manualInput).toBeInTheDocument()
    expect(manualInput.value).toBe('200')

    fireEvent.change(manualInput, { target: { value: '250' } })
    expect(screen.getByText('250 ตัว')).toBeInTheDocument()
  })

  it('StepSpareNeedleRequest expands checked Track cards to full grid row width (1 / -1) so sibling tracks never overflow off mobile screen', () => {
    render(
      <StepSpareNeedleRequest
        cylinder={{ Machine: 'DA-308W', Gauge: '28', Serial_NOW: '11304' }}
        serial="11304"
        onSubmitted={vi.fn()}
        onBack={vi.fn()}
      />
    )

    const track1Cards = screen.getAllByTestId('track-item-Track 1')
    const track2Cards = screen.getAllByTestId('track-item-Track 2')
    const dialTrack1 = track1Cards[0]
    const dialTrack2 = track2Cards[0]

    // Initially unchecked -> single grid cell ('auto')
    expect(dialTrack1.style.gridColumn).toBe('auto')
    expect(dialTrack2.style.gridColumn).toBe('auto')

    // Toggle both Dial Track 1 and Track 2 on (as in the mobile bug report)
    fireEvent.click(within(dialTrack1).getByText('Track 1'))
    fireEvent.click(within(dialTrack2).getByText('Track 2'))

    // Both checked cards span full row ('1 / -1') with minWidth: 0 so neither pushes the other off screen
    expect(dialTrack1.style.gridColumn).toBe('1 / -1')
    expect(dialTrack2.style.gridColumn).toBe('1 / -1')
    expect(dialTrack1.style.minWidth).toBe('0')
    expect(dialTrack2.style.minWidth).toBe('0')

    // Both Track 1 and Track 2 quantity controls remain accessible and interactive
    fireEvent.click(within(dialTrack1).getByRole('button', { name: '100' }))
    fireEvent.click(within(dialTrack2).getByRole('button', { name: '150' }))
    expect(within(dialTrack1).getByText('100 ตัว')).toBeInTheDocument()
    expect(within(dialTrack2).getByText('150 ตัว')).toBeInTheDocument()
  })

  it('StepPrepareSpareNeedle renders scanned machine details and auto-resolves needle codes for requested tracks', async () => {
    const snr = {
      id: 'SNR-001',
      request_no: 'SNR-260924-001',
      machine_mc: 'DP-348M',
      gauge: '44G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: {
        dial: { t1: 50, t2: 50 },
        cylinder: { t1: 100, t2: 100 },
      },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DP-348M', Gauge: '44G', Type: 'D', Manufacturer: 'Mayer', Serial_NOW: '80088' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )

    // 1) Scanned machine details card
    await waitFor(() => {
      expect(screen.getByTestId('scanned-machine-details-card')).toBeInTheDocument()
    })
    expect(screen.getByText('DP-348M')).toBeInTheDocument()
    expect(screen.getByText('SNR-260924-001')).toBeInTheDocument()

    // 2) Auto Track -> Needle code list
    expect(screen.getByTestId('auto-track-needle-section')).toBeInTheDocument()
    expect(screen.getByTestId('auto-track-row-dial_t1')).toHaveTextContent('VOTA-LC66.26G001')
    expect(screen.getByTestId('auto-track-row-dial_t2')).toHaveTextContent('VO-LC66.26G001')
    expect(screen.getByTestId('auto-track-row-cyl_t1')).toHaveTextContent('VO-LC88.26G001')
    expect(screen.getByTestId('auto-track-row-cyl_t2')).toHaveTextContent('VOTA-LC88.26G001')

    // 3) One-click confirm button with total 300 needles
    expect(screen.getByTestId('one-click-confirm-prepare-btn')).toHaveTextContent('ยืนยันจัดเตรียมเข็มสำเร็จ (300 ตัว)')
  })

  it('StepPrepareSpareNeedle completes preparation with a single click without typing and without deducting needle_sets stock', async () => {
    NeedleSetAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    SpareNeedleRequestAPI.update.mockClear()

    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-001', status: 'PREPARED' })
    const onPrepared = vi.fn()

    const snr = {
      id: 'SNR-001',
      request_no: 'SNR-260924-001',
      machine_mc: 'DG-341M',
      gauge: '18G',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: {
        cylinder: { t1: 50, t2: 100 },
      },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={onPrepared}
        onClose={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('one-click-confirm-prepare-btn')).toBeInTheDocument()
    })

    // Click the single confirm button immediately without typing anything
    fireEvent.click(screen.getByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1)
    })

    // Must NOT deduct needle_sets inventory
    expect(NeedleSetAPI.update).not.toHaveBeenCalled()

    // SpareNeedleRequestAPI.update called with status PREPARED and auto-resolved issued_items
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
      'SNR-001',
      expect.objectContaining({
        status: 'PREPARED',
        issued_items: expect.arrayContaining([
          expect.objectContaining({
            setId: 'TRACK_AUTO',
            trackKey: 'cyl_t1',
            needleCode: 'VO-LS105.55G0019',
            needleModel: 'Cyl T1: VO-LS105.55G0019',
            quantity: 50,
          }),
          expect.objectContaining({
            setId: 'TRACK_AUTO',
            trackKey: 'cyl_t2',
            needleCode: 'VO-LS105.55G0018',
            needleModel: 'Cyl T2: VO-LS105.55G0018',
            quantity: 100,
          }),
        ]),
      })
    )

    // Each track is logged to NeedleHistoryAPI with the auto-resolved needle code and deterministic idempotent ID
    expect(NeedleHistoryAPI.create).toHaveBeenCalledTimes(2)
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'LOG-SPARE-SNR-001-cyl_t1',
        setId: 'VO-LS105.55G0019',
        actionType: 'ISSUE_SPARE',
        targetMachine: 'DG-341M',
        quantity: 50,
      })
    )
    expect(NeedleHistoryAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'LOG-SPARE-SNR-001-cyl_t2',
        setId: 'VO-LS105.55G0018',
        actionType: 'ISSUE_SPARE',
        targetMachine: 'DG-341M',
        quantity: 100,
      })
    )
    expect(onPrepared).toHaveBeenCalledTimes(1)
  })

  it('AO-8 regression: StepPrepareSpareNeedle fails closed when track needle config cannot be read', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    vi.mocked(loadTrackNeedleConfigDB).mockResolvedValueOnce({
      rules: [],
      updatedAt: null,
      source: 'default',
      failed: true,
    })
    const snr = {
      id: 'SNR-CONFIG-FAIL-1',
      request_no: 'SNR-CONFIG-FAIL-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )

    await waitFor(() => expect(loadTrackNeedleConfigDB).toHaveBeenCalledWith({ withMeta: true }))
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => {
      expect(screen.getByText(/โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ/)).toBeInTheDocument()
    })
    expect(SpareNeedleRequestAPI.update).not.toHaveBeenCalled()
    expect(NeedleHistoryAPI.create).not.toHaveBeenCalled()
  })

  it('AO-8 residual: saving the track-needle config modal clears configFailed for Prepare', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockResolvedValue({})
    saveTrackNeedleConfigDB.mockClear()
    vi.mocked(loadTrackNeedleConfigDB).mockResolvedValueOnce({
      rules: [],
      updatedAt: null,
      source: 'default',
      failed: true,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-CONFIG-RECOVER-1', status: 'PREPARED' })
    const onPrepared = vi.fn()
    const snr = {
      id: 'SNR-CONFIG-RECOVER-1',
      request_no: 'SNR-CONFIG-RECOVER-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={onPrepared}
        onClose={vi.fn()}
      />
    )

    await waitFor(() => expect(loadTrackNeedleConfigDB).toHaveBeenCalledWith({ withMeta: true }))
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))
    await waitFor(() => {
      expect(screen.getByText(/โหลดการตั้งค่าตารางรหัสเข็มไม่สำเร็จ/)).toBeInTheDocument()
    })
    expect(SpareNeedleRequestAPI.update).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /ตั้งค่ารหัสเข็ม/ }))
    const saveBtn = await screen.findByRole('button', { name: /บันทึกการตั้งค่ารหัสเข็ม/ })
    await waitFor(() => expect(saveBtn).not.toBeDisabled())
    fireEvent.click(saveBtn)
    await waitFor(() => expect(saveTrackNeedleConfigDB).toHaveBeenCalledTimes(1))
    await screen.findByText('บันทึกตารางรหัสเข็มประจำ Track เรียบร้อยแล้ว!')
    await waitFor(() => expect(screen.queryByRole('button', { name: /บันทึกการตั้งค่ารหัสเข็ม/ })).not.toBeInTheDocument(), { timeout: 1500 })

    fireEvent.click(screen.getByTestId('one-click-confirm-prepare-btn'))
    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    expect(onPrepared).toHaveBeenCalledTimes(1)
  })

  it('AO-7 regression: prepare getById failure omits fabricated expectedUpdatedAt', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockResolvedValue({})
    SpareNeedleRequestAPI.getById.mockRejectedValueOnce(new Error('network down'))
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-PREP-A09-FAIL', status: 'PREPARED' })
    const snr = {
      id: 'SNR-PREP-A09-FAIL',
      request_no: 'SNR-PREP-A09-FAIL',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls.at(-1)[1]
    expect(payload).toEqual(expect.objectContaining({ status: 'PREPARED', expectedStatus: 'PENDING' }))
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })

  it('AO-7 residual: prepare marks live-read failure so the API fails closed instead of unguarded update', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    SpareNeedleRequestAPI.getById.mockRejectedValueOnce(new Error('network down'))
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-PREP-A09-FAIL', status: 'PREPARED' })
    const snr = {
      id: 'SNR-PREP-A09-FAIL',
      request_no: 'SNR-PREP-A09-FAIL',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls.at(-1)[1]
    expect(payload).toEqual(expect.objectContaining({ status: 'PREPARED', expectedStatus: 'PENDING', __versionReadFailed: true }))
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })

  it('B-3: stale prepare version read failure from a previous request does not contaminate the current payload', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockResolvedValue({})
    let rejectStaleRead
    SpareNeedleRequestAPI.getById
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectStaleRead = reject }))
      .mockResolvedValueOnce({ record: { id: 'SNR-PREP-RACE-B', status: 'PENDING' }, storedUpdatedAt: null })
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-PREP-RACE-B', status: 'PREPARED' })
    const snrA = {
      id: 'SNR-PREP-RACE-A',
      request_no: 'SNR-PREP-RACE-A',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { cylinder: { t1: 50 } },
    }
    const snrB = {
      ...snrA,
      id: 'SNR-PREP-RACE-B',
      request_no: 'SNR-PREP-RACE-B',
    }

    const { rerender } = render(
      <StepPrepareSpareNeedle
        snr={snrA}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-PREP-RACE-A', { withMeta: true }))

    rerender(
      <StepPrepareSpareNeedle
        snr={snrB}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-PREP-RACE-B', { withMeta: true }))
    await act(async () => { await Promise.resolve() })

    await act(async () => {
      rejectStaleRead(new Error('stale prepare read failed'))
      await Promise.resolve()
    })

    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))
    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls.at(-1)[1]
    expect(payload).not.toHaveProperty('__versionReadFailed')
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })

  it('AO-7 regression: prepare live read without stored meta does not fall back to the prop timestamp', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockResolvedValue({})
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({
      record: { id: 'SNR-PREP-NOMETA', status: 'PENDING' },
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-PREP-NOMETA', status: 'PREPARED' })
    const snr = {
      id: 'SNR-PREP-NOMETA',
      request_no: 'SNR-PREP-NOMETA',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      updated_at: 'fabricated-normalize-timestamp',
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    const payload = SpareNeedleRequestAPI.update.mock.calls.at(-1)[1]
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })

  it('BUG-032: StepPrepareSpareNeedle sends the stored version captured when opened', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockResolvedValue({})
    const snr = {
      id: 'SNR-PREP-CAS-1',
      request_no: 'SNR-PREP-CAS-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({
      record: { ...snr },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockResolvedValueOnce({
      id: snr.id,
      status: 'PREPARED',
      updated_at: 'V2',
    })
    const onPrepared = vi.fn()

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={onPrepared}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => {
      expect(SpareNeedleRequestAPI.getById).toHaveBeenCalledWith('SNR-PREP-CAS-1', { withMeta: true })
    })
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
        'SNR-PREP-CAS-1',
        expect.objectContaining({
          status: 'PREPARED',
          expectedStatus: 'PENDING',
          expectedUpdatedAt: 'V1',
        })
      )
    })
    expect(onPrepared).toHaveBeenCalledTimes(1)
  })

  it('BUG-032: a stale prepare CAS conflict does not create history logs or report success', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    const snr = {
      id: 'SNR-PREP-STALE-1',
      request_no: 'SNR-PREP-STALE-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({
      record: { ...snr },
      storedUpdatedAt: 'V1',
    })
    SpareNeedleRequestAPI.update.mockRejectedValueOnce(
      Object.assign(new Error('ใบเบิกนี้ถูกแก้ไขหรือลบโดยผู้ใช้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง'), {
        code: 'SPARE_REQUEST_CLAIM_CONFLICT',
      })
    )
    const onPrepared = vi.fn()

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={onPrepared}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => {
      expect(screen.getByText(/ถูกแก้ไขหรือลบโดยผู้ใช้อื่น/)).toBeInTheDocument()
    })
    expect(NeedleHistoryAPI.create).not.toHaveBeenCalled()
    expect(onPrepared).not.toHaveBeenCalled()
  })

  it('BUG-032 characterization: legacy versionless prepare omits fabricated expectedUpdatedAt', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockResolvedValue({})
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({
      record: { id: 'SNR-PREP-LEGACY-1', status: 'PENDING', updated_at: 'fabricated' },
      storedUpdatedAt: null,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-PREP-LEGACY-1', status: 'PREPARED' })
    const snr = {
      id: 'SNR-PREP-LEGACY-1',
      request_no: 'SNR-PREP-LEGACY-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      updated_at: 'fabricated',
      tracks_requested: { cylinder: { t1: 50 } },
    }
    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(SpareNeedleRequestAPI.getById).toHaveBeenCalled())
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))
    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1))
    expect(SpareNeedleRequestAPI.update.mock.calls[0][1]).not.toHaveProperty('expectedUpdatedAt')
  })

  it('StepAcknowledgeSpareNeedle displays off-system badge for off-system needle items', () => {
    const snr = {
      id: 'SNR-OFF-001',
      request_no: 'SNR-OFF-001',
      machine_mc: 'DG-341M',
      technician_name: 'ช่างหนึ่ง',
      status: 'PREPARED',
      issued_items: [
        { setId: 'NS-0001', needleModel: 'VO InSystem', gauge: '28G', grade: 'เกรด A', quantity: 10, isOffSystem: false },
        { setId: 'OFF_SYSTEM', needleModel: 'VO OffSystem', gauge: '28G', grade: 'เกรด B', quantity: 20, isOffSystem: true, note: 'สต็อกเก่า' },
      ],
      issuer_name: 'พี่ตุ๊ก',
    }

    render(
      <StepAcknowledgeSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M' }}
        canAcknowledge
        onAcknowledged={vi.fn()}
      />
    )

    expect(screen.getByText('VO InSystem')).toBeInTheDocument()
    expect(screen.getByText('VO OffSystem')).toBeInTheDocument()
    expect(screen.getByText('เข็มนอกระบบ')).toBeInTheDocument()
    expect(screen.getByText('💬 สต็อกเก่า')).toBeInTheDocument()
  })

  it('H6: rolls back SpareNeedleRequestAPI with prepared_at: null (never empty string) when NeedleHistoryAPI.create fails', async () => {
    NeedleSetAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    SpareNeedleRequestAPI.update.mockClear()

    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-RB-1', status: 'PREPARED' })
    NeedleHistoryAPI.create.mockRejectedValueOnce(new Error('History insert failed'))

    const snr = {
      id: 'SNR-RB-1',
      request_no: 'SNR-260924-099',
      machine_mc: 'DG-341M',
      gauge: '18G',
      technician_name: 'ช่างหนึ่ง',
      status: 'PENDING',
      prepared_at: null,
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(2)
    })
    expect(SpareNeedleRequestAPI.update).toHaveBeenLastCalledWith(
      'SNR-RB-1',
      expect.objectContaining({
        status: 'PENDING',
        prepared_at: null,
      })
    )
  })

  it('#10: StepPrepareSpareNeedle passes expectedStatus: PENDING and does NOT revert PREPARED back to PENDING on duplicate PK log collision', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()

    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-RACE-1', status: 'PREPARED' })
    NeedleHistoryAPI.create.mockRejectedValueOnce(new Error('UNIQUE constraint failed: needle_history_logs.id'))

    const snr = {
      id: 'SNR-RACE-1',
      request_no: 'SNR-RACE-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1)
    })
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
      'SNR-RACE-1',
      expect.objectContaining({ expectedStatus: 'PENDING' })
    )
    // Allow catch block to settle and assert it did NOT revert back to PENDING
    await new Promise((r) => setTimeout(r, 30))
    expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(1)
  })

  it('residual: duplicate history PK on retry is treated as idempotent prepare success', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    NeedleHistoryAPI.create.mockRejectedValue(new Error('UNIQUE constraint failed: needle_history_logs.id'))
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-RACE-OK', status: 'PREPARED', updated_at: 'V2' })
    const onPrepared = vi.fn()
    const snr = {
      id: 'SNR-RACE-OK',
      request_no: 'SNR-RACE-OK',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }

    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={onPrepared}
        onClose={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))

    await waitFor(() => expect(onPrepared).toHaveBeenCalledTimes(1))
    expect(onPrepared).toHaveBeenCalledWith(expect.objectContaining({ id: 'SNR-RACE-OK', status: 'PREPARED' }))
    expect(screen.queryByText(/เกิดข้อผิดพลาดในการบันทึกการจัดเตรียมเข็ม/)).not.toBeInTheDocument()
  })

  it('A-19: StepAcknowledgeSpareNeedle hides the acknowledge action without edit permission', () => {
    const snr = {
      id: 'SNR-PERM-1',
      request_no: 'SNR-PERM-1',
      machine_mc: 'DG-341M',
      status: 'PREPARED',
      issued_items: [{ setId: 'NS-1', needleModel: 'VO 104.41', gauge: '28G', grade: 'เกรด A', quantity: 10 }],
    }
    render(
      <StepAcknowledgeSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M' }}
        canAcknowledge={false}
        onAcknowledged={vi.fn()}
        onHome={vi.fn()}
      />
    )
    expect(screen.queryByText(/ได้รับเข็มเรียบร้อย/i)).toBeNull()
  })

  it('StepAcknowledgeSpareNeedle guards acknowledge with expectedStatus PREPARED (B-06)', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-ACK-1', status: 'COMPLETED' })
    const onAcknowledged = vi.fn()
    render(
      <StepAcknowledgeSpareNeedle
        snr={{ id: 'SNR-ACK-1', request_no: 'SNR-ACK-1', machine_mc: 'DG-341M', status: 'PREPARED', issued_items: [] }}
        cylinder={{ Machine: 'DG-341M' }}
        canAcknowledge
        onAcknowledged={onAcknowledged}
      />
    )
    fireEvent.click(screen.getByText(/ได้รับเข็มเรียบร้อย/i))
    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledWith(
        'SNR-ACK-1',
        expect.objectContaining({ status: 'COMPLETED', expectedStatus: 'PREPARED' })
      )
    })
  })

  it('StepAcknowledgeSpareNeedle does not offer acknowledge while request is DELETING (B-06)', () => {
    render(
      <StepAcknowledgeSpareNeedle
        snr={{ id: 'SNR-DEL-1', request_no: 'SNR-DEL-1', machine_mc: 'DG-341M', status: 'DELETING', issued_items: [] }}
        cylinder={{ Machine: 'DG-341M' }}
      />
    )
    expect(screen.queryByText(/ได้รับเข็มเรียบร้อย/i)).toBeNull()
  })

  it('StepPrepareSpareNeedle rolls back on a non-duplicate constraint error (A-09)', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    NeedleHistoryAPI.create.mockClear()
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-CHK-1', status: 'PREPARED', updated_at: 'U2' })
    NeedleHistoryAPI.create.mockRejectedValueOnce(new Error('CHECK constraint failed: something'))
    const snr = {
      id: 'SNR-CHK-1',
      request_no: 'SNR-CHK-1',
      machine_mc: 'DG-341M',
      gauge: '18G',
      status: 'PENDING',
      technician_name: 'ช่างหนึ่ง',
      shift: 'กะเช้า',
      created_at: new Date().toISOString(),
      tracks_requested: { cylinder: { t1: 50 } },
    }
    render(
      <StepPrepareSpareNeedle
        snr={snr}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    fireEvent.click(await screen.findByTestId('one-click-confirm-prepare-btn'))
    await waitFor(() => {
      expect(SpareNeedleRequestAPI.update).toHaveBeenCalledTimes(2)
    })
    expect(SpareNeedleRequestAPI.update).toHaveBeenLastCalledWith(
      'SNR-CHK-1',
      expect.objectContaining({ status: 'PENDING', expectedStatus: 'PREPARED' })
    )
  })


  it('StepPrepareSpareNeedle does not overwrite a DELETING request (B-06)', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    render(
      <StepPrepareSpareNeedle
        snr={{
          id: 'SNR-DEL-PREP',
          request_no: 'SNR-DEL-PREP',
          machine_mc: 'DG-341M',
          gauge: '18G',
          status: 'DELETING',
          technician_name: 'ช่างหนึ่ง',
          shift: 'กะเช้า',
          created_at: new Date().toISOString(),
          tracks_requested: { cylinder: { t1: 50 } },
        }}
        cylinder={{ Machine: 'DG-341M', Gauge: '18G', Type: 'D.Jac.', Manufacturer: 'Mayer' }}
        onPrepared={vi.fn()}
        onClose={vi.fn()}
      />
    )
    const btn = await screen.findByTestId('one-click-confirm-prepare-btn')
    fireEvent.click(btn)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(SpareNeedleRequestAPI.update).not.toHaveBeenCalled()
  })

  it('B9: legacy versionless PREPARED request omits fabricated expectedUpdatedAt when acknowledging', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    SpareNeedleRequestAPI.getById.mockResolvedValueOnce({
      record: { id: 'SNR-LEGACY-1', status: 'PREPARED', updated_at: 'fabricated' },
      storedUpdatedAt: null,
    })
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-LEGACY-1', status: 'COMPLETED' })
    render(
      <StepAcknowledgeSpareNeedle
        snr={{
          id: 'SNR-LEGACY-1',
          request_no: 'SNR-LEGACY-1',
          machine_mc: 'DG-341M',
          status: 'PREPARED',
          updated_at: 'fabricated',
          issued_items: [],
        }}
        cylinder={{ Machine: 'DG-341M' }}
        canAcknowledge
      />
    )
    fireEvent.click(screen.getByText(/ได้รับเข็มเรียบร้อย/i))
    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalled())
    const payload = SpareNeedleRequestAPI.update.mock.calls[0][1]
    expect(payload).toEqual(expect.objectContaining({ status: 'COMPLETED', expectedStatus: 'PREPARED' }))
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })

  it('A-09 regression: getById failure does not use normalized fabricated updated_at as expectedUpdatedAt', async () => {
    SpareNeedleRequestAPI.update.mockClear()
    SpareNeedleRequestAPI.getById.mockRejectedValueOnce(new Error('network down'))
    SpareNeedleRequestAPI.update.mockResolvedValue({ id: 'SNR-A09-FAIL', status: 'COMPLETED' })
    render(
      <StepAcknowledgeSpareNeedle
        snr={{
          id: 'SNR-A09-FAIL',
          request_no: 'SNR-A09-FAIL',
          machine_mc: 'DG-341M',
          status: 'PREPARED',
          updated_at: 'fabricated-normalize-timestamp',
          issued_items: [],
        }}
        cylinder={{ Machine: 'DG-341M' }}
        canAcknowledge
      />
    )
    fireEvent.click(screen.getByText(/ได้รับเข็มเรียบร้อย/i))
    await waitFor(() => expect(SpareNeedleRequestAPI.update).toHaveBeenCalled())
    const payload = SpareNeedleRequestAPI.update.mock.calls[0][1]
    expect(payload).toEqual(expect.objectContaining({ status: 'COMPLETED', expectedStatus: 'PREPARED' }))
    expect(payload).not.toHaveProperty('expectedUpdatedAt')
  })
})


