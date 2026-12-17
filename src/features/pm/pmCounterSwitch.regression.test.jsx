import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'

const mocks = vi.hoisted(() => ({
  centerRecords: [],
  needleRecords: [],
  cylinders: [],
  machines: [],
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'admin', full_name: 'Test Admin', username: 'admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (_r, _f, fallback) => fallback,
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const kind = api?.__kind
    const data = kind === 'centercheck'
      ? mocks.centerRecords
      : kind === 'machine'
        ? mocks.machines
        : kind === 'cylinder'
          ? mocks.cylinders
          : []
    return { data, loading: false, load: vi.fn(), save: vi.fn(), remove: vi.fn() }
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CenterCheckAPI: {
      ...(orig.CenterCheckAPI || {}),
      __kind: 'centercheck',
      list: vi.fn(async () => mocks.centerRecords),
      create: vi.fn(async (item) => ({ id: 'cc-new', ...item })),
    },
    CenterCheckStandardsAPI: {
      ...(orig.CenterCheckStandardsAPI || {}),
      getStandards: vi.fn(async () => ({
        Single: [{ no: 1, item: 'Check Gap', std: '0.03' }],
        Double: [],
      })),
    },
    NeedleConditionAPI: {
      ...(orig.NeedleConditionAPI || {}),
      list: vi.fn(async () => mocks.needleRecords),
    },
    CylinderAPI: {
      ...(orig.CylinderAPI || {}),
      __kind: 'cylinder',
      list: vi.fn(async () => mocks.cylinders),
    },
    MachineAPI: {
      ...(orig.MachineAPI || {}),
      __kind: 'machine',
      list: vi.fn(async () => mocks.machines),
    },
    TechnicianAPI: {
      ...(orig.TechnicianAPI || {}),
      list: vi.fn(async () => []),
    },
    AuditLogAPI: { ...(orig.AuditLogAPI || {}), create: vi.fn(async () => ({})) },
    PMPlanAPI: { ...(orig.PMPlanAPI || {}), list: vi.fn(async () => []), create: vi.fn(), update: vi.fn() },
  }
})

describe('AO-2: PM counter state resets when machine/serial target changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.centerRecords = [
      {
        id: 'cc-a',
        doc_no: 'CS-A',
        doc_date: '2026-11-01',
        mc: 'MC-A',
        type: 'Single',
        status: 'ผ่าน',
        counter_latest: 1000,
        items: [],
      },
      {
        id: 'cc-b',
        doc_no: 'CS-B',
        doc_date: '2026-11-02',
        mc: 'MC-B',
        type: 'Single',
        status: 'ผ่าน',
        counter_latest: 4000,
        items: [],
      },
    ]
    mocks.needleRecords = [
      {
        id: 'nc-a',
        serial: 'SN-A',
        machine_mc: 'MC-A',
        doc_date: '2026-11-01',
        counter: 1000,
        status: 'สึกเล็กน้อย',
        inspector: 'ช่างเอ',
      },
      {
        id: 'nc-b',
        serial: 'SN-B',
        machine_mc: 'MC-B',
        doc_date: '2026-11-02',
        counter: 4000,
        status: 'สึกเล็กน้อย',
        inspector: 'ช่างเอ',
      },
    ]
    mocks.cylinders = [
      {
        id: 'cyl-a',
        Serial_OLD: 'SN-A',
        NewMC: 'MC-A',
        Standard: 'MC-A',
        Location: 'GK1',
        Type: 'Single Jersey',
        Status: 'IN_USE',
        Status_Now: 'IN_USE',
      },
      {
        id: 'cyl-b',
        Serial_OLD: 'SN-B',
        NewMC: 'MC-B',
        Standard: 'MC-B',
        Location: 'GK1',
        Type: 'Single Jersey',
        Status: 'IN_USE',
        Status_Now: 'IN_USE',
      },
      {
        id: 'cyl-c',
        Serial_OLD: 'SN-C',
        NewMC: 'MC-C',
        Standard: 'MC-C',
        Location: 'GK2',
        Type: 'Single Jersey',
        Status: 'IN_USE',
        Status_Now: 'IN_USE',
      },
    ]
    mocks.machines = [
      { id: 'm-a', Mc: 'MC-A', Location: 'GK1', Type: 'Single' },
      { id: 'm-b', Mc: 'MC-B', Location: 'GK1', Type: 'Single' },
      { id: 'm-c', Mc: 'MC-C', Location: 'GK2', Type: 'Single' },
    ]
  })

  it('CenterCheck clears counter_latest when M/C switches and recomputes diff from the new machine', async () => {
    render(<CenterCheck />)
    await screen.findByText('CS-A')

    fireEvent.click(screen.getAllByText('เช็คศูนย์ Single Jersey')[0])
    const mcInput = await screen.findByPlaceholderText('เช่น MC-01, M05')
    fireEvent.change(mcInput, { target: { value: 'MC-A' } })

    const numbers = document.querySelectorAll('input[type="number"]')
    const latestInput = numbers[0]
    const prevInput = numbers[1]
    fireEvent.change(latestInput, { target: { value: '5000' } })
    expect(latestInput.value).toBe('5000')

    fireEvent.change(mcInput, { target: { value: 'MC-B' } })

    await waitFor(() => {
      expect(latestInput.value).toBe('')
      expect(prevInput.value).toBe('4000')
    })
    expect(screen.getByText(/\+0\s*รอบ/)).toBeInTheDocument()
  })

  it('NeedleCondition clears counter and uses only the new serial previous reading', async () => {
    render(<NeedleCondition />)
    await screen.findByText('SN-A')

    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    const serialInput = await screen.findByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
    const counterInput = screen.getByPlaceholderText('เช่น 1540200')

    fireEvent.change(serialInput, { target: { value: 'SN-A' } })
    expect(screen.getByText(/ครั้งก่อน: 1,000/)).toBeInTheDocument()
    fireEvent.change(counterInput, { target: { value: '1200' } })
    expect(counterInput.value).toBe('1200')
    expect(screen.getByText(/ผลต่างรอบ: \+200/)).toBeInTheDocument()

    fireEvent.change(serialInput, { target: { value: 'SN-B' } })

    await waitFor(() => {
      expect(counterInput.value).toBe('')
    })
    expect(screen.getByText(/ครั้งก่อน: 4,000/)).toBeInTheDocument()
    expect(screen.getByText(/ผลต่างรอบ: \+0/)).toBeInTheDocument()
  })

  it('NeedleCondition clears stale previous counter when switching to a serial with no history', async () => {
    render(<NeedleCondition />)
    await screen.findByText('SN-A')

    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    const serialInput = await screen.findByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
    const counterInput = screen.getByPlaceholderText('เช่น 1540200')

    fireEvent.change(serialInput, { target: { value: 'SN-A' } })
    fireEvent.change(counterInput, { target: { value: '1200' } })
    expect(screen.getByText(/ครั้งก่อน: 1,000/)).toBeInTheDocument()

    fireEvent.change(serialInput, { target: { value: 'SN-C' } })

    await waitFor(() => {
      expect(counterInput.value).toBe('')
    })
    expect(screen.queryByText(/ครั้งก่อน:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ผลต่างรอบ:/)).not.toBeInTheDocument()
  })

  it('NeedleCondition clears counter when machine changes', async () => {
    render(<NeedleCondition />)
    await screen.findByText('SN-A')

    fireEvent.click(screen.getByTitle('กรอกบันทึกสภาพเข็มด้วยตัวเอง'))
    const serialInput = await screen.findByPlaceholderText('เช่น SN-2024-001 หรือเลือกจากลิสต์')
    const machineInput = screen.getByPlaceholderText('เช่น MC-01')
    const counterInput = screen.getByPlaceholderText('เช่น 1540200')

    fireEvent.change(serialInput, { target: { value: 'SN-A' } })
    fireEvent.change(counterInput, { target: { value: '1200' } })
    expect(counterInput.value).toBe('1200')

    fireEvent.change(machineInput, { target: { value: 'MC-C' } })

    await waitFor(() => {
      expect(counterInput.value).toBe('')
      expect(serialInput.value).toBe('SN-C')
    })
  })
})
