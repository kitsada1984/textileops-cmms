import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  reportDataLoadError,
  clearDataLoadError,
  getDataLoadErrors,
  subscribeDataLoadErrors,
  resetDataLoadErrors,
  entityLabel,
} from './dataLoadErrors'

describe('dataLoadErrors store', () => {
  beforeEach(() => {
    resetDataLoadErrors()
  })

  it('publishes a failed read with its Thai label and clears it for the owning token', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeDataLoadErrors(listener)
    const token = {}

    reportDataLoadError('workorders', { token, message: 'network down' })

    expect(getDataLoadErrors()).toEqual([
      expect.objectContaining({
        key: 'workorders',
        label: 'ใบสั่งงาน',
        message: 'network down',
      }),
    ])
    expect(listener).toHaveBeenCalledTimes(1)

    // A replaced hook instance must not clear the live error.
    clearDataLoadError('workorders', {})
    expect(getDataLoadErrors()).toHaveLength(1)

    clearDataLoadError('workorders', token)
    expect(getDataLoadErrors()).toHaveLength(0)
    expect(listener).toHaveBeenCalledTimes(2)

    unsubscribe()
  })

  it('falls back to the raw table name for an unmapped entity', () => {
    expect(entityLabel('some_new_table')).toBe('some_new_table')
    expect(entityLabel('')).toBe('ข้อมูล')
  })

  it('does not republish an identical error from the same instance', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeDataLoadErrors(listener)
    const token = {}

    reportDataLoadError('spareparts', { token, message: 'timeout' })
    reportDataLoadError('spareparts', { token, message: 'timeout' })

    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })
})
