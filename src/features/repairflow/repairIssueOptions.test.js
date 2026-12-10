import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  DEFAULT_EASY_ISSUES,
  DEFAULT_COMPLEX_ISSUES,
  DEFAULT_REPAIR_ISSUE_OPTIONS,
  COMMON_ISSUES,
  normalizeIssueItem,
  normalizeIssueOptions,
  loadRepairIssueOptions,
  saveRepairIssueOptions,
  getFlattenedIssueLabels,
  REPAIR_ISSUE_CONFIG_KEY,
} from './repairIssueOptions'
import * as systemConfigRepo from '../../modules/systemConfig/systemConfigRepository'

describe('repairIssueOptions', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('provides sensible default issue options for easy and complex repairs', () => {
    expect(DEFAULT_EASY_ISSUES.length).toBeGreaterThan(0)
    expect(DEFAULT_COMPLEX_ISSUES.length).toBeGreaterThan(0)
    expect(DEFAULT_EASY_ISSUES.some((i) => i.label === 'เข็มหัก')).toBe(true)
    expect(DEFAULT_COMPLEX_ISSUES.some((i) => i.label.includes('เสียงดัง'))).toBe(true)
    expect(COMMON_ISSUES).toContain('เข็มหัก')
  })

  it('normalizes string items and object items correctly', () => {
    const fromString = normalizeIssueItem('สายพานขาด')
    expect(fromString.label).toBe('สายพานขาด')
    expect(fromString.icon).toBe('🔧')
    expect(fromString.id).toBeDefined()

    const fromObj = normalizeIssueItem({ id: 'test_1', label: 'ฟีดเดอร์ติด', icon: '⚙️' })
    expect(fromObj.id).toBe('test_1')
    expect(fromObj.label).toBe('ฟีดเดอร์ติด')
    expect(fromObj.icon).toBe('⚙️')
  })

  it('normalizes partial options and preserves an explicitly empty category', () => {
    const emptyResult = normalizeIssueOptions(null)
    expect(emptyResult.easy.length).toBe(DEFAULT_EASY_ISSUES.length)
    expect(emptyResult.complex.length).toBe(DEFAULT_COMPLEX_ISSUES.length)

    const partial = normalizeIssueOptions({
      easy: ['เข็มงอ', { label: 'ด้ายติด' }],
      complex: [],
    })
    expect(partial.easy).toHaveLength(2)
    expect(partial.easy[0].label).toBe('เข็มงอ')
    // An admin who deleted every COMPLEX option must not get the defaults back.
    expect(partial.complex).toEqual([])
  })

  it('loads options via systemConfigRepository with defaults', async () => {
    vi.spyOn(systemConfigRepo, 'getSystemConfig').mockResolvedValueOnce({
      easy: [{ id: 'e1', label: 'เข็มทดสอบ', icon: '🪡' }],
      complex: [{ id: 'c1', label: 'มอเตอร์ทดสอบ', icon: '⚡' }],
    })

    const loaded = await loadRepairIssueOptions()
    expect(loaded.easy[0].label).toBe('เข็มทดสอบ')
    expect(loaded.complex[0].label).toBe('มอเตอร์ทดสอบ')
  })

  it('saves normalized options via saveSystemConfig', async () => {
    const saveSpy = vi.spyOn(systemConfigRepo, 'saveSystemConfig').mockResolvedValueOnce({ success: true })

    const input = {
      easy: [{ id: 'e1', label: 'ทดสอบงานง่าย', icon: '✅' }],
      complex: [{ id: 'c1', label: 'ทดสอบงานยาก', icon: '⚠️' }],
    }
    await saveRepairIssueOptions(input)

    expect(saveSpy).toHaveBeenCalledWith(
      REPAIR_ISSUE_CONFIG_KEY,
      expect.objectContaining({
        easy: expect.arrayContaining([expect.objectContaining({ label: 'ทดสอบงานง่าย' })]),
        complex: expect.arrayContaining([expect.objectContaining({ label: 'ทดสอบงานยาก' })]),
      }),
      expect.anything()
    )
  })

  it('extracts flattened labels from both categories', () => {
    const labels = getFlattenedIssueLabels({
      easy: [{ label: 'A' }],
      complex: [{ label: 'B' }],
    })
    expect(labels).toEqual(['A', 'B'])
  })
})
