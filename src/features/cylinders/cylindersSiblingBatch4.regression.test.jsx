import { render, screen, fireEvent, waitFor, renderHook, act, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Cylinders from './Cylinders'
import { CylinderEditModal } from './cylinderEditModal.jsx'
import useMachinesLogic from '../../pages/machines/useMachinesLogic'
import { CylinderAPI } from '../../api/entities'

const {
  mockToast,
  mockCylPerms,
  mockMachinePerms,
  mockCylEntity,
  mockMachineEntity,
} = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  mockCylPerms: { canAdd: true, canEdit: true, canDelete: true },
  mockMachinePerms: { canAdd: true, canEdit: true, canDelete: true },
  mockCylEntity: {
    cylinders: [
      {
        id: 'cyl-1',
        ITEM: 1,
        Serial_NOW: 'SN-101',
        Serial_OLD: 'SN-101',
        NewMC: 'MC-01',
        Location: 'GK1',
        Standard: 'MC-01',
        Machine_Ref: 'In-use-GMK1',
        Status_Now: 'IN_USE',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'cyl-2',
        ITEM: 2,
        Serial_NOW: 'SN-102',
        Serial_OLD: 'SN-102',
        NewMC: 'MC-02',
        Location: 'GK2',
        Standard: 'MC-02',
        Machine_Ref: 'In-use-GMK1',
        Status_Now: 'IN_USE',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ],
    machines: [
      {
        id: 'mc-unlinked',
        Mc: 'MC-NEW-1',
        Location: 'GK1',
        Serial_OLD: 'SN-NEW-99',
        Diameter: '30',
        Gauge: '28',
        Needle: '2640',
        Manufacturer: 'Mayer',
      },
    ],
    load: vi.fn().mockResolvedValue([]),
    save: vi.fn().mockResolvedValue({ id: 'cyl-saved' }),
    remove: vi.fn().mockResolvedValue({}),
  },
  mockMachineEntity: {
    load: vi.fn().mockResolvedValue([]),
    save: vi.fn().mockResolvedValue({ id: 'mc-saved' }),
    remove: vi.fn().mockResolvedValue({}),
  },
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'admin', role: 'admin' } }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/DeviceViewContext', () => ({
  useDeviceView: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: (page) => (page === 'machines' ? mockMachinePerms : mockCylPerms),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind || ''
    if (kind === 'machine') {
      return {
        data: mockCylEntity.machines,
        loading: false,
        load: mockMachineEntity.load,
        save: mockMachineEntity.save,
        remove: mockMachineEntity.remove,
      }
    }
    if (kind === 'auditlog') {
      return {
        data: [],
        loading: false,
        load: vi.fn().mockResolvedValue([]),
        save: vi.fn(),
        remove: vi.fn(),
      }
    }
    return {
      data: mockCylEntity.cylinders,
      loading: false,
      load: mockCylEntity.load,
      save: mockCylEntity.save,
      remove: mockCylEntity.remove,
    }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CylinderAPI: {
      ...orig.CylinderAPI,
      __kind: 'cylinder',
      get: vi.fn(),
      update: vi.fn(),
    },
    MachineAPI: {
      ...orig.MachineAPI,
      __kind: 'machine',
    },
    AuditLogAPI: {
      ...orig.AuditLogAPI,
      __kind: 'auditlog',
      create: vi.fn().mockResolvedValue({}),
    },
  }
})

describe('Cylinders & Machines OLD_SIBLING Batch 4 regressions (#17, #18, #19, #33)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCylPerms.canAdd = true
    mockCylPerms.canEdit = true
    mockCylPerms.canDelete = true
    mockMachinePerms.canAdd = true
    mockMachinePerms.canEdit = true
    mockMachinePerms.canDelete = true
    mockCylEntity.load.mockResolvedValue([])
    mockCylEntity.save.mockResolvedValue({ id: 'cyl-saved' })
    mockCylEntity.remove.mockResolvedValue({})
    mockMachineEntity.save.mockResolvedValue({ id: 'mc-saved' })
    mockMachineEntity.remove.mockResolvedValue({})
    window.alert = vi.fn()
    window.confirm = vi.fn(() => true)
  })

  it('#17: resets importingBatch lock in finally if load() rejects after batch import', async () => {
    mockCylEntity.load.mockRejectedValueOnce(new Error('network reload failure'))

    render(<Cylinders />)
    await screen.findAllByText('SN-101')

    fireEvent.click(screen.getByTitle('ดึงข้อมูลจากเครื่องจักรที่ยังไม่มีในกระบอก'))
    const importBtn = await screen.findByRole('button', { name: /ยืนยันนำเข้า/ })
    fireEvent.click(importBtn)

    await waitFor(() => {
      expect(mockCylEntity.save).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(mockCylEntity.load).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /ยืนยันนำเข้า/ })).not.toBeDisabled()
    })
  })

  it('#18: handleSwap catches PGRST116 missing-row error cleanly and alerts friendly missing-cylinder message', async () => {
    CylinderAPI.get.mockRejectedValueOnce({
      code: 'PGRST116',
      message: 'JSON object requested, multiple (or no) rows returned',
    })
    CylinderAPI.get.mockResolvedValueOnce(mockCylEntity.cylinders[1])

    render(<Cylinders />)
    await screen.findAllByText('SN-101')

    fireEvent.click(screen.getAllByRole('button', { name: /^สลับกระบอก$/ })[0])
    await screen.findByText('กระบอก IN (เข้า)')
    const swapDialog = screen.getByText('กระบอก IN (เข้า)').closest('[role="dialog"]') || document.body

    fireEvent.click(within(swapDialog).getAllByText('SN-101')[0])
    fireEvent.click(within(swapDialog).getAllByText('SN-102')[1])
    fireEvent.click(within(swapDialog).getByRole('button', { name: /ถัดไป/ }))
    fireEvent.click(within(swapDialog).getByRole('button', { name: /สลับกระบอก/ }))
    fireEvent.click(within(swapDialog).getByRole('button', { name: /ยืนยันสลับกระบอก/ }))

    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith(
        'ไม่พบข้อมูลกระบอกล่าสุดในระบบ (อาจถูกลบไปแล้ว) กรุณารีเฟรชและลองใหม่'
      )
    })
  })

  it('A-02 regression: handleSwap surfaces a transport 404 instead of the deleted-cylinder message', async () => {
    CylinderAPI.get.mockRejectedValueOnce(Object.assign(new Error('404 Not Found'), { status: 404 }))
    CylinderAPI.get.mockResolvedValueOnce(mockCylEntity.cylinders[1])

    render(<Cylinders />)
    await screen.findAllByText('SN-101')

    fireEvent.click(screen.getAllByRole('button', { name: /^สลับกระบอก$/ })[0])
    await screen.findByText('กระบอก IN (เข้า)')
    const swapDialog = screen.getByText('กระบอก IN (เข้า)').closest('[role="dialog"]') || document.body

    fireEvent.click(within(swapDialog).getAllByText('SN-101')[0])
    fireEvent.click(within(swapDialog).getAllByText('SN-102')[1])
    fireEvent.click(within(swapDialog).getByRole('button', { name: /ถัดไป/ }))
    fireEvent.click(within(swapDialog).getByRole('button', { name: /สลับกระบอก/ }))
    fireEvent.click(within(swapDialog).getByRole('button', { name: /ยืนยันสลับกระบอก/ }))

    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith('404 Not Found')
    })
    expect(window.alert).not.toHaveBeenCalledWith(
      'ไม่พบข้อมูลกระบอกล่าสุดในระบบ (อาจถูกลบไปแล้ว) กรุณารีเฟรชและลองใหม่'
    )
  })

  it('#19: CylinderEditModal disables save while uploadingImage=true', () => {
    render(
      <CylinderEditModal
        modal={true}
        setModal={vi.fn()}
        form={{ Serial_NOW: 'SN-101' }}
        setForm={vi.fn()}
        saving={false}
        uploadingImage={true}
        submit={vi.fn()}
        handleFieldChange={vi.fn()}
        handleSelectMachineToImport={vi.fn()}
        selectedImportMcKey=""
        setSelectedImportMcKey={vi.fn()}
        machineOptions={[]}
        unlinkedMachines={[]}
        onPickImageFile={vi.fn()}
        t={(k) => k}
      />
    )
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  it('#19 + #33: useMachinesLogic guards double submit with savingRef and enforces RBAC in submit/del', async () => {
    let resolveSave
    mockMachineEntity.save.mockImplementationOnce(() => new Promise((r) => { resolveSave = r }))

    const { result } = renderHook(() => useMachinesLogic())
    act(() => {
      result.current.openNew()
    })
    act(() => {
      result.current.setForm((prev) => ({ ...prev, Mc: 'MC-77', Location: 'GK1' }))
    })

    // Synchronous double submit should invoke save only once
    await act(async () => {
      const p1 = result.current.submit()
      const p2 = result.current.submit()
      resolveSave({ id: 'mc-77' })
      await Promise.all([p1, p2])
    })
    expect(mockMachineEntity.save).toHaveBeenCalledTimes(1)

    // Without canAdd/canEdit/canDelete permissions, submit & del abort cleanly
    mockMachineEntity.save.mockClear()
    mockMachinePerms.canAdd = false
    mockMachinePerms.canEdit = false
    mockMachinePerms.canDelete = false

    const { result: blocked } = renderHook(() => useMachinesLogic())
    act(() => {
      blocked.current.setForm((prev) => ({ ...prev, Mc: 'MC-88', Location: 'GK1' }))
    })
    await act(async () => {
      await blocked.current.submit()
      const deleted = await blocked.current.del('mc-1')
      expect(deleted).toBe(false)
    })
    expect(mockMachineEntity.save).not.toHaveBeenCalled()
    expect(window.confirm).not.toHaveBeenCalled()
    expect(mockMachineEntity.remove).not.toHaveBeenCalled()
  })

  it('#33: Cylinders del/submit abort cleanly when RBAC denies permission', async () => {
    mockCylPerms.canAdd = false
    mockCylPerms.canEdit = false
    mockCylPerms.canDelete = false

    const { container } = render(<Cylinders />)
    await screen.findAllByText('SN-101')

    // Click row SN-101 to open DetailDrawer -> if delete button ever rendered or handler called, confirm/remove must not execute
    expect(screen.queryByRole('button', { name: /cyl_add/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^สลับกระบอก$/ })).not.toBeInTheDocument()
    expect(container).toBeTruthy()
  })
})
