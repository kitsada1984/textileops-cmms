import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  realtimeCb: null,
  getStandards: vi.fn(),
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'admin', full_name: 'Admin', role: 'admin' } }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: (api) => ({
    data: api && api.__kind === 'centercheck' ? [] : [],
    loading: false,
    load: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: (_tables, cb) => {
    mocks.realtimeCb = cb
  },
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CenterCheckAPI: { ...orig.CenterCheckAPI, __kind: 'centercheck' },
    CenterCheckStandardsAPI: {
      ...orig.CenterCheckStandardsAPI,
      getStandards: (...args) => mocks.getStandards(...args),
    },
    PMPlanAPI: { ...orig.PMPlanAPI, list: vi.fn().mockResolvedValue([]) },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

import CenterCheck from './CenterCheck'

describe('A-30: CenterCheck standards realtime update preserves an open dirty draft', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.realtimeCb = null
    mocks.getStandards.mockResolvedValue({
      Single: [{ no: 1, item: 'Check Gap', std: '0.03' }],
      Double: [{ no: 1, item: 'Check Dial', std: '0.03' }],
    })
  })

  it('keeps the user draft when a realtime standards refresh arrives', async () => {
    render(<CenterCheck />)
    await waitFor(() => expect(mocks.getStandards).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 50))

    fireEvent.click(screen.getByTitle('ตั้งค่ามาตรฐานเริ่มต้น (Center Check Standards)'))
    await waitFor(() => expect(screen.getByText(/ตั้งค่ามาตรฐานการตรวจเช็คศูนย์/)).toBeInTheDocument())
    const itemInput = await screen.findByDisplayValue('Check Gap')
    fireEvent.change(itemInput, { target: { value: 'My Draft Line' } })
    expect(itemInput.value).toBe('My Draft Line')

    mocks.getStandards.mockResolvedValue({
      Single: [{ no: 1, item: 'Remote Gap', std: '0.05' }],
      Double: [{ no: 1, item: 'Remote Dial', std: '0.05' }],
    })

    await act(async () => {
      if (mocks.realtimeCb) mocks.realtimeCb()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByDisplayValue('My Draft Line')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('Remote Gap')).not.toBeInTheDocument()
  })
})
