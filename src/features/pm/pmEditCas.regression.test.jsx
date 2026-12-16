import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import CenterCheck from './CenterCheck'
import NeedleCondition from './NeedleCondition'

const mocks = vi.hoisted(() => ({
  centerUpdateCas: vi.fn().mockResolvedValue({ id: 'cc-1' }),
  needleUpdateCas: vi.fn().mockResolvedValue({ id: 'nc-1' }),
  centerRows: [{
    id: 'cc-1',
    doc_no: 'CS-S-001',
    doc_date: '2026-12-01',
    mc: 'MC-01',
    serial: '',
    type: 'Single',
    mechanic: 'ช่างทดสอบ',
    status: 'ผ่าน',
    counter_total: 100,
    items: [],
    needle_images: [],
    updated_at: 'CC-V1',
  }],
  needleRows: [{
    id: 'nc-1',
    serial: '',
    machine_mc: 'MC-01',
    status: 'สึกเล็กน้อย',
    doc_date: '2026-12-01',
    counter: 10,
    images: [],
    updated_at: 'NC-V1',
  }],
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'admin', full_name: 'Admin', username: 'admin' }, refreshUser: vi.fn() }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => {
    const name = api?.tableName
    return {
      data: name === 'center_checks' ? mocks.centerRows : name === 'needle_conditions' ? mocks.needleRows : [],
      loading: false,
      load: vi.fn(),
      save: vi.fn(),
      remove: vi.fn(),
    }
  },
}))

vi.mock('../../api/realtimeSync', () => ({ useRealtimeTables: () => {} }))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (_r, _f, fallback) => fallback,
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CenterCheckAPI: {
      ...orig.CenterCheckAPI,
      updateCas: (...args) => mocks.centerUpdateCas(...args),
    },
    CenterCheckStandardsAPI: {
      ...orig.CenterCheckStandardsAPI,
      getStandards: vi.fn().mockResolvedValue(null),
    },
    NeedleConditionAPI: {
      ...orig.NeedleConditionAPI,
      list: vi.fn().mockResolvedValue(mocks.needleRows),
      updateCas: (...args) => mocks.needleUpdateCas(...args),
    },
    PMPlanAPI: { ...orig.PMPlanAPI, list: vi.fn().mockResolvedValue([]), create: vi.fn(), updateCas: vi.fn() },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
    AuditLogAPI: { ...orig.AuditLogAPI, list: vi.fn().mockResolvedValue([]), create: vi.fn() },
  }
})

describe('A-26 edit CAS on PM forms', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('CenterCheck guards an edit save with the record version', async () => {
    render(<CenterCheck />)
    await screen.findAllByText('CS-S-001')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูล')[0])
    fireEvent.click(await screen.findByRole('button', { name: /บันทึกการแก้ไข/ }))

    await waitFor(() => {
      expect(mocks.centerUpdateCas).toHaveBeenCalledWith(
        'cc-1',
        expect.any(Object),
        { expectedUpdatedAt: 'CC-V1' }
      )
    })
  })

  it('NeedleCondition guards an edit save with the record version', async () => {
    render(<NeedleCondition />)
    await screen.findAllByText('MC-01')

    fireEvent.click(screen.getAllByTitle('แก้ไขข้อมูลสภาพเข็ม')[0])
    fireEvent.click(await screen.findByRole('button', { name: /บันทึกการแก้ไข/ }))

    await waitFor(() => {
      expect(mocks.needleUpdateCas).toHaveBeenCalledWith(
        'nc-1',
        expect.any(Object),
        { expectedUpdatedAt: 'NC-V1' }
      )
    })
  })
})
