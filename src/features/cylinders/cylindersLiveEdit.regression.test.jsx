import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Cylinders from './Cylinders'
import { CylinderAPI, MachineAPI } from '../../api/entities'

const {
  mockToast,
  mockPerms,
  mockState,
  mockSaveCylinder,
} = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockSaveCylinder: vi.fn().mockResolvedValue({ id: 'cyl-1' }),
  mockState: {
    cylinders: [],
    liveCylinder: null,
    machines: [],
  },
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => mockPerms,
}))

vi.mock('../../hooks/useDeviceView', () => ({
  default: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
  triggerLocalTableChange: () => {},
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'cylinder') {
      return {
        data: mockState.cylinders,
        loading: false,
        load: vi.fn(),
        save: mockSaveCylinder,
        remove: vi.fn(),
      }
    }
    if (kind === 'machine') {
      return { data: mockState.machines, loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    }
    return { data: [], loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CylinderAPI: {
      ...orig.CylinderAPI,
      __kind: 'cylinder',
      list: vi.fn(async () => mockState.cylinders),
      get: vi.fn(async () => mockState.liveCylinder),
      update: vi.fn(async () => ({})),
    },
    MachineAPI: { ...orig.MachineAPI, __kind: 'machine', list: vi.fn(async () => []) },
    AuditLogAPI: { ...orig.AuditLogAPI, __kind: 'auditlog', list: vi.fn(async () => []), create: vi.fn(async () => ({})) },
  }
})

const snapshotCylinder = () => ({
  id: 'cyl-1',
  ITEM: 1,
  Serial_NOW: 'SN-01',
  Serial_OLD: 'SN-01',
  NewMC: 'MC-01',
  Location: 'GK1',
  Standard: 'STD-1',
  Feeder: 'F1',
  Type: 'S',
  Status_Now: 'STANDARD',
  Last_Check_Date: '2026-09-01',
  Machine_Ref: 'In-use-GMK1',
  Comment: 'note',
})

beforeEach(() => {
  vi.clearAllMocks()
  mockPerms.canAdd = true
  mockPerms.canEdit = true
  mockPerms.canDelete = true
  mockState.cylinders = [snapshotCylinder()]
  mockState.machines = []
  mockState.liveCylinder = {
    ...snapshotCylinder(),
    Serial_NOW: 'SN-LIVE',
    NewMC: 'MC-LIVE',
    Location: 'GK3',
    Status_Now: 'WAIT_SERVICE',
    Last_Check_Date: '2026-12-01',
    Machine_Ref: 'In-use-GMK3',
  }
  CylinderAPI.list.mockImplementation(async () => mockState.cylinders)
  CylinderAPI.get.mockImplementation(async () => mockState.liveCylinder)
})

describe('Cylinders edit live-read guard', () => {
  it('saves live Last_Check_Date/Status_Now/swap fields when the user did not edit them', async () => {
    render(<Cylinders />)
    await screen.findAllByText('SN-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลกระบอก')[0])
    fireEvent.click(await screen.findByRole('button', { name: 'save' }))

    await waitFor(() => expect(mockSaveCylinder).toHaveBeenCalled())
    const payload = mockSaveCylinder.mock.calls[0][0]
    expect(CylinderAPI.get).toHaveBeenCalledWith('cyl-1')
    expect(payload.Last_Check_Date).toBe('2026-12-01')
    expect(payload.Status_Now).toBe('WAIT_SERVICE')
    expect(payload.NewMC).toBe('MC-LIVE')
    expect(payload.Location).toBe('GK3')
    expect(payload.Serial_NOW).toBe('SN-LIVE')
    expect(payload.Machine_Ref).toBe('In-use-GMK3')
  })

  it('A-05: edit save uses updateCas with the live row updated_at when available', async () => {
    mockState.liveCylinder = { ...mockState.liveCylinder, updated_at: 'CYL-V1' }
    const casSpy = vi.fn(async () => ({ id: 'cyl-1', updated_at: 'CYL-V2' }))
    const priorCas = CylinderAPI.updateCas
    CylinderAPI.updateCas = casSpy
    try {
      render(<Cylinders />)
      await screen.findAllByText('SN-01')
      fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลกระบอก')[0])
      fireEvent.click(await screen.findByRole('button', { name: 'save' }))
      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      expect(casSpy).toHaveBeenCalledWith(
        'cyl-1',
        expect.objectContaining({ Serial_NOW: 'SN-LIVE' }),
        expect.objectContaining({ expectedUpdatedAt: 'CYL-V1' })
      )
      expect(mockSaveCylinder).not.toHaveBeenCalled()
    } finally {
      CylinderAPI.updateCas = priorCas
    }
  })

  it('A-16 regression: machine batch import UPDATE uses CAS with snapshot version', async () => {
    mockState.cylinders = [{ ...snapshotCylinder(), Standard: 'MC-01', NewMC: 'MC-01', updated_at: 'CYL-V1' }]
    mockState.machines = [
      { id: 'm1', Mc: 'MC-01', Location: 'GK1', Type: 'S', Serial_OLD: 'SN-MACHINE-NEW' },
    ]
    const casSpy = vi.fn(async () => ({ id: 'cyl-1', updated_at: 'CYL-V2' }))
    const priorCas = CylinderAPI.updateCas
    CylinderAPI.updateCas = casSpy
    try {
      render(<Cylinders />)
      await screen.findAllByText('SN-01')
      fireEvent.click(await screen.findByRole('button', { name: /ดึงจากเครื่องจักร/i }))
      fireEvent.click(await screen.findByRole('button', { name: /ยืนยันนำเข้า/i }))
      await waitFor(() => expect(casSpy).toHaveBeenCalled())
      expect(casSpy).toHaveBeenCalledWith(
        'cyl-1',
        expect.objectContaining({ id: 'cyl-1' }),
        expect.objectContaining({ expectedUpdatedAt: 'CYL-V1' })
      )
      expect(mockSaveCylinder).not.toHaveBeenCalled()
    } finally {
      CylinderAPI.updateCas = priorCas
    }
  })
})
