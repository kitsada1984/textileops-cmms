import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import useMachinesLogic from './useMachinesLogic'
import { uploadMedia } from '../../modules/media'

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('../../contexts/LanguageContext', () => ({
  useT: () => ({ t: (k) => k }),
}))

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => mockToast,
}))

vi.mock('../../hooks/usePagePerms', () => ({
  default: () => ({ canAdd: true, canEdit: true, canDelete: true }),
}))

vi.mock('../../hooks/useEntity', () => ({
  default: () => ({
    data: [],
    loading: false,
    load: vi.fn(),
    save: vi.fn().mockResolvedValue({}),
    remove: vi.fn().mockResolvedValue({}),
  }),
}))

vi.mock('../../hooks/useWebBuilderMenu', () => ({
  default: () => null,
}))

vi.mock('../../modules/media', () => ({
  uploadMedia: vi.fn(),
}))

describe('useMachinesLogic uploadGenRef & lock safety (Rule #8)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('drops stale uploadMedia result and resets uploadingImage when modal closes/reopens mid-upload', async () => {
    let resolveUpload
    uploadMedia.mockImplementationOnce(() => new Promise((r) => { resolveUpload = r }))

    const { result } = renderHook(() => useMachinesLogic())

    act(() => {
      result.current.openNew()
    })

    let uploadPromise
    act(() => {
      uploadPromise = result.current.onPickImageFile(new File(['img'], 'mc.png', { type: 'image/png' }))
    })
    expect(result.current.uploadingImage).toBe(true)

    // Close modal mid-upload and open a fresh form
    act(() => {
      result.current.setModal(false)
    })
    act(() => {
      result.current.openNew()
    })

    expect(result.current.uploadingImage).toBe(false)

    await act(async () => {
      resolveUpload({ imageUrl: 'https://example.com/stale-mc.png' })
      await uploadPromise
    })

    expect(result.current.form.ImageUrl).toBe('')
    expect(mockToast.success).not.toHaveBeenCalledWith('อัปโหลดรูปสำเร็จ', expect.anything())
  })
})
