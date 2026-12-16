import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import DesignBom from './DesignBom'

const mocks = vi.hoisted(() => ({
  save: vi.fn().mockResolvedValue({ id: 'd1' }),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  rows: [{ id: 'd1', MC: 'MC-01', Design: 'D-01', updated_at: 'V1' }],
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: mocks.rows,
    loading: false,
    load: vi.fn(),
    save: mocks.save,
    remove: vi.fn(),
  }),
}))

vi.mock('../../api/realtimeSync', () => ({
  useRealtimeTables: () => {},
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
  useWebBuilderColumn: () => null,
  useFieldOptions: (route, field, fallback) => fallback,
}))

vi.mock('../../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return {
    ...orig,
    MachineAPI: { ...orig.MachineAPI, list: vi.fn().mockResolvedValue([]) },
  }
})

describe('A-26 DesignBom edit CAS', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('guards an existing Design/BOM edit with expectedUpdatedAt', async () => {
    render(<DesignBom />)
    fireEvent.click((await screen.findAllByTitle('แก้ไข Design/BOM'))[0])
    fireEvent.click(await screen.findByRole('button', { name: 'save' }))

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'd1', MC: 'MC-01' }),
        { expectedUpdatedAt: 'V1' }
      )
    })
  })
})
