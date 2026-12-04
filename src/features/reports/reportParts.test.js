import { describe, it, expect } from 'vitest'
import { buildWorkOrderSlices, getStatusMeta } from './reportParts.jsx'

describe('reportParts buildWorkOrderSlices & status coverage', () => {
  it('includes all active WorkOrder workflow statuses including WAITING_TECH, WAIT_PARTS, WAITING_SUMMARY, and WAITING_DYE_TEST', () => {
    const slices = buildWorkOrderSlices([
      { id: '1', Status: 'COMPLETED' },
      { id: '2', Status: 'IN_PROGRESS' },
      { id: '3', Status: 'WAITING_TECH' },
      { id: '4', Status: 'WAIT_PARTS' },
      { id: '5', Status: 'WAITING_SUMMARY' },
      { id: '6', Status: 'WAITING_DYE_TEST' },
      { id: '7', Status: 'CANCELLED' },
    ])

    expect(slices.map((s) => s.key)).toEqual([
      'COMPLETED',
      'IN_PROGRESS',
      'WAITING_TECH',
      'WAIT_PARTS',
      'WAITING_SUMMARY',
      'WAITING_DYE_TEST',
      'CANCELLED',
    ])
    expect(getStatusMeta('WAITING_TECH').label).toBe('รอช่าง')
    expect(getStatusMeta('WAIT_PARTS').label).toBe('รออะไหล่')
    expect(getStatusMeta('WAITING_SUMMARY').label).toBe('รอสรุป')
    expect(getStatusMeta('WAITING_DYE_TEST').label).toBe('รอเทส-ย้อม')
  })
})
