import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  checkLoopGuard,
  resetLoopGuard,
  getLoopGuardState,
  clearLoopGuardHistory,
  subscribeLoopGuard,
  LOOP_GUARD_CONFIG,
} from './loopGuard.js'
import { buildD1LoopGuardKey } from '../api/d1Client.js'

describe('loopGuard circuit breaker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-23T08:00:00Z'))
    localStorage.clear()
    resetLoopGuard()
    clearLoopGuardHistory()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) })))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    resetLoopGuard()
    clearLoopGuardHistory()
    localStorage.clear()
  })

  it('allows normal read and write traffic below thresholds', () => {
    for (let i = 0; i < LOOP_GUARD_CONFIG.readLimit; i += 1) {
      const res = checkLoopGuard('d1:select:workorders', 'read', { enableInTests: true })
      expect(res.allowed).toBe(true)
    }
    for (let i = 0; i < LOOP_GUARD_CONFIG.writeLimit; i += 1) {
      const res = checkLoopGuard('d1:update:appconfigs', 'write', { enableInTests: true })
      expect(res.allowed).toBe(true)
    }
    expect(getLoopGuardState().activeBreakers).toHaveLength(0)
  })

  it('trips circuit breaker on runaway read loop (>20/10s) and isolates other keys', () => {
    for (let i = 0; i < LOOP_GUARD_CONFIG.readLimit; i += 1) {
      expect(checkLoopGuard('d1:select:workorders', 'read', { enableInTests: true }).allowed).toBe(true)
    }

    const tripped = checkLoopGuard('d1:select:workorders', 'read', { enableInTests: true })
    expect(tripped.allowed).toBe(false)
    expect(tripped.code).toBe('LOOP_DETECTED')

    // Other tables remain completely unaffected
    expect(checkLoopGuard('d1:select:machines', 'read', { enableInTests: true }).allowed).toBe(true)

    const state = getLoopGuardState()
    expect(state.activeBreakers).toHaveLength(1)
    expect(state.activeBreakers[0].key).toBe('d1:select:workorders')
    expect(state.events).toHaveLength(1)
    expect(state.events[0].key).toBe('d1:select:workorders')
  })

  it('trips circuit breaker on runaway write loop (>10/10s) and uses higher upload threshold (>25/10s)', () => {
    for (let i = 0; i < LOOP_GUARD_CONFIG.writeLimit; i += 1) {
      expect(checkLoopGuard('d1:insert:stocktransactions', 'write', { enableInTests: true }).allowed).toBe(true)
    }
    expect(checkLoopGuard('d1:insert:stocktransactions', 'write', { enableInTests: true }).allowed).toBe(false)

    // Bulk photo uploads up to uploadLimit (25) must NOT trip
    for (let i = 0; i < LOOP_GUARD_CONFIG.uploadLimit; i += 1) {
      expect(checkLoopGuard('r2:upload:media', 'upload', { enableInTests: true }).allowed).toBe(true)
    }
    expect(checkLoopGuard('r2:upload:media', 'upload', { enableInTests: true }).allowed).toBe(false)
  })

  it('auto-recovers after cooldown (45s) and supports manual reset', () => {
    for (let i = 0; i <= LOOP_GUARD_CONFIG.readLimit; i += 1) {
      checkLoopGuard('d1:select:cylinders', 'read', { enableInTests: true })
    }
    expect(checkLoopGuard('d1:select:cylinders', 'read', { enableInTests: true }).allowed).toBe(false)

    // Advance past 45s cooldown
    vi.advanceTimersByTime(LOOP_GUARD_CONFIG.cooldownMs + 100)
    expect(checkLoopGuard('d1:select:cylinders', 'read', { enableInTests: true }).allowed).toBe(true)

    // Manual reset
    for (let i = 0; i <= LOOP_GUARD_CONFIG.writeLimit; i += 1) {
      checkLoopGuard('d1:update:pmplans', 'write', { enableInTests: true })
    }
    expect(checkLoopGuard('d1:update:pmplans', 'write', { enableInTests: true }).allowed).toBe(false)
    resetLoopGuard('d1:update:pmplans')
    expect(checkLoopGuard('d1:update:pmplans', 'write', { enableInTests: true }).allowed).toBe(true)
  })

  it('sends direct /api/telegram-notify crash alert at most once per 5 minutes per key', () => {
    const fetchMock = vi.mocked(fetch)
    for (let i = 0; i <= LOOP_GUARD_CONFIG.readLimit; i += 1) {
      checkLoopGuard('d1:select:appconfigs', 'read', { enableInTests: true })
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/telegram-notify')
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(payload.kind).toBe('crash')
    expect(payload.details.message).toContain('d1:select:appconfigs')

    // Repeat trip within 5 minutes must NOT spam Telegram again
    vi.advanceTimersByTime(LOOP_GUARD_CONFIG.cooldownMs + 1000)
    for (let i = 0; i <= LOOP_GUARD_CONFIG.readLimit; i += 1) {
      checkLoopGuard('d1:select:appconfigs', 'read', { enableInTests: true })
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // After 5 minutes, next trip may alert again
    vi.advanceTimersByTime(LOOP_GUARD_CONFIG.alertCooldownMs + 1000)
    for (let i = 0; i <= LOOP_GUARD_CONFIG.readLimit; i += 1) {
      checkLoopGuard('d1:select:appconfigs', 'read', { enableInTests: true })
    }
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('scopes appconfigs loopGuard keys by config key so unrelated settings do not false-positive trip', () => {
    expect(buildD1LoopGuardKey('select', 'appconfigs', [{ column: 'key', op: 'eq', value: 'line_settings' }]))
      .toBe('d1:select:appconfigs:line_settings')
    expect(buildD1LoopGuardKey('select', 'appconfigs', [{ column: 'key', op: 'eq', value: 'telegram_settings' }]))
      .toBe('d1:select:appconfigs:telegram_settings')
    expect(buildD1LoopGuardKey('upsert', 'appconfigs', [], { key: 'line_settings', value: '{}' }))
      .toBe('d1:upsert:appconfigs:line_settings')
    expect(buildD1LoopGuardKey('select', 'workorders', [{ column: 'id', op: 'eq', value: '1' }]))
      .toBe('d1:select:workorders')
  })

  it('notifies subscribers when a breaker trips or resets', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeLoopGuard(listener)
    for (let i = 0; i <= LOOP_GUARD_CONFIG.readLimit; i += 1) {
      checkLoopGuard('r2:quota:list', 'read', { enableInTests: true })
    }
    expect(listener).toHaveBeenCalled()
    resetLoopGuard()
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(2)
    unsubscribe()
  })
})
