import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { format } from 'date-fns'
import CenterCheck from './CenterCheck'

let listDeferred = null

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'tech', full_name: 'ช่างทดสอบ', role: 'ADMIN' } }),
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    CenterCheckAPI: {
      ...orig.CenterCheckAPI,
      list: vi.fn(() => {
        if (listDeferred) return listDeferred.promise
        return Promise.resolve([])
      }),
    },
    CenterCheckStandardsAPI: {
      ...orig.CenterCheckStandardsAPI,
      getStandards: vi.fn().mockResolvedValue({
        Single: [{ no: 1, item: 'Check Gap', std: '0.03' }],
        Double: [{ no: 1, item: 'Check Dial', std: '0.03' }],
      }),
    },
    PMPlanAPI: { ...orig.PMPlanAPI, list: vi.fn().mockResolvedValue([]) },
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
    CylinderAPI: { ...orig.CylinderAPI, list: vi.fn().mockResolvedValue([]) },
    TechnicianAPI: { ...orig.TechnicianAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

describe('CenterCheck initialPreset loading race guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('waits until recordsLoading becomes false before generating doc_no, counter_prev, and calling onClearPreset', async () => {
    let resolveList
    const promise = new Promise((resolve) => {
      resolveList = resolve
    })
    listDeferred = { promise }

    const todayCompact = format(new Date(), 'yyyyMMdd')
    const existingDocNo = `CS-S-${todayCompact}-001`
    const expectedNextDocNo = `CS-S-${todayCompact}-002`
    const onClearPreset = vi.fn()

    render(
      <CenterCheck
        initialPreset={{ type: 'Single', mc: 'DA-306M', serial: '66936' }}
        onClearPreset={onClearPreset}
      />
    )

    // Give initial mount effects a tick to run while CenterCheckAPI.list() is still pending
    await new Promise((r) => setTimeout(r, 20))
    expect(onClearPreset).not.toHaveBeenCalled()

    // Now resolve records with an existing check for today and counter_latest
    resolveList([
      {
        id: 'cc-1',
        doc_no: existingDocNo,
        doc_date: format(new Date(), 'yyyy-MM-dd'),
        type: 'Single',
        mc: 'DA-306M',
        counter_latest: 12345,
        status: 'ผ่าน',
      },
    ])

    await waitFor(() => {
      expect(onClearPreset).toHaveBeenCalledTimes(1)
    })

    expect(await screen.findByText(expectedNextDocNo)).toBeInTheDocument()
    expect(screen.getByDisplayValue('12345')).toBeInTheDocument()
  })
})
