import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { RepairIssueSettings } from './repairIssueSettings'
import * as repairIssueOptions from '../repairflow/repairIssueOptions'

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}))

describe('RepairIssueSettings load guards (A-21)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('disables save and mutations while the initial load is still pending', async () => {
    let resolveLoad
    vi.spyOn(repairIssueOptions, 'loadRepairIssueOptions').mockImplementation(
      () => new Promise((resolve) => { resolveLoad = resolve })
    )
    const saveSpy = vi.spyOn(repairIssueOptions, 'saveRepairIssueOptions').mockResolvedValue({})
    render(<RepairIssueSettings canEdit={true} />)
    const saveBtn = screen.getByRole('button', { name: /บันทึกการตั้งค่าตัวเลือก/ })
    expect(saveBtn).toBeDisabled()
    fireEvent.click(saveBtn)
    expect(saveSpy).not.toHaveBeenCalled()
    resolveLoad({ easy: [], complex: [] })
    await waitFor(() => expect(saveBtn).not.toBeDisabled())
  })

  it('blocks saving defaults when the cloud load fails', async () => {
    vi.spyOn(repairIssueOptions, 'loadRepairIssueOptions').mockRejectedValue(new Error('D1 read failed'))
    const saveSpy = vi.spyOn(repairIssueOptions, 'saveRepairIssueOptions').mockResolvedValue({})
    render(<RepairIssueSettings canEdit={true} />)
    await waitFor(() => {
      expect(screen.getByText(/โหลดตัวเลือกอาการเสียไม่สำเร็จ/)).toBeInTheDocument()
    })
    const saveBtn = screen.getByRole('button', { name: /บันทึกการตั้งค่าตัวเลือก/ })
    expect(saveBtn).toBeDisabled()
    fireEvent.click(saveBtn)
    expect(saveSpy).not.toHaveBeenCalled()
  })

  it('reverts the optimistic issues list when save fails', async () => {
    vi.spyOn(repairIssueOptions, 'loadRepairIssueOptions').mockResolvedValue({
      easy: [{ id: 'e1', label: 'เข็มหัก', icon: '🪡' }],
      complex: [{ id: 'c1', label: 'มอเตอร์ร้อน', icon: '🔥' }],
    })
    vi.spyOn(repairIssueOptions, 'saveRepairIssueOptions').mockRejectedValue(new Error('write failed'))
    render(<RepairIssueSettings canEdit={true} />)
    await screen.findByText('เข็มหัก')
    // Default issue options also contain 'เข็มหัก'; wait for the mocked load
    // to replace them so only the loaded single option is rendered.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /บันทึกการตั้งค่าตัวเลือก/ })).not.toBeDisabled()
    })
    fireEvent.click(screen.getByTitle('ลบตัวเลือกนี้'))
    await waitFor(() => {
      expect(repairIssueOptions.saveRepairIssueOptions).toHaveBeenCalled()
    })
    expect(await screen.findByText('เข็มหัก')).toBeInTheDocument()
  })

  it('B-11: real loader rejects on cloud read failure instead of returning defaults', async () => {
    vi.restoreAllMocks()
    const repo = await import('../../modules/systemConfig/systemConfigRepository')
    const spy = vi.spyOn(repo, 'getSystemConfig').mockRejectedValueOnce(
      Object.assign(new Error('cloud down'), { code: 'SYSTEM_CONFIG_CLOUD_ERROR' })
    )
    const realLoader = (await vi.importActual('../repairflow/repairIssueOptions.js')).loadRepairIssueOptions
    await expect(realLoader()).rejects.toThrow(/cloud/i)
    expect(spy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ throwOnCloudError: true })
    )
  })
})
