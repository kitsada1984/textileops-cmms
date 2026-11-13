import { describe, it, expect } from 'vitest'
import {
  isSecretAppConfigKey,
  redactAppConfigValue,
  sanitizeRowForRole,
  canWriteTable,
} from './query.js'

describe('query.js server-side data guards (TDD)', () => {
  it('detects secret-bearing appconfig keys', () => {
    expect(isSecretAppConfigKey('line_settings')).toBe(true)
    expect(isSecretAppConfigKey('telegram_settings')).toBe(true)
    expect(isSecretAppConfigKey('gemini_settings')).toBe(true)
    expect(isSecretAppConfigKey('cfg_cloudflare_api_token')).toBe(true)
    expect(isSecretAppConfigKey('LINE_CHANNEL_SECRET')).toBe(true)
    expect(isSecretAppConfigKey('google_api_key')).toBe(true)
    expect(isSecretAppConfigKey('technicians')).toBe(false)
    expect(isSecretAppConfigKey('center_checks')).toBe(false)
    expect(isSecretAppConfigKey('kpi_settings')).toBe(false)
  })

  it('strips password hashes from users rows for non-admin', () => {
    const row = { id: 'u1', username: 'a', password_hash: 'H', password_salt: 'S', role: 'viewer' }
    expect(sanitizeRowForRole('users', { ...row }, 'viewer')).toEqual({ id: 'u1', username: 'a', role: 'viewer' })
    expect(sanitizeRowForRole('users', { ...row }, 'technician')).not.toHaveProperty('password_hash')
    expect(sanitizeRowForRole('users', { ...row }, 'admin')).toEqual(row)
  })

  it('redacts secret subfields but keeps operational data for non-admin', () => {
    const line = { key: 'line_settings', value: JSON.stringify({ channel_secret: 's', channel_access_token: 't', technicians: [{ name: 'A' }] }) }
    const out = sanitizeRowForRole('appconfigs', { ...line }, 'viewer')
    const parsed = JSON.parse(out.value)
    expect(parsed.channel_secret).toBeUndefined()
    expect(parsed.channel_access_token).toBeUndefined()
    expect(parsed.technicians).toEqual([{ name: 'A' }])
    expect(sanitizeRowForRole('appconfigs', { ...line }, 'admin')).toEqual(line)
  })

  it('drops whole-row secrets for non-admin', () => {
    const tok = { key: 'cfg_cloudflare_api_token', value: 'tok123' }
    expect(sanitizeRowForRole('appconfigs', { ...tok }, 'viewer')).toBeNull()
    expect(sanitizeRowForRole('appconfigs', { ...tok }, 'admin')).toEqual(tok)
  })

  it('denies non-admin writes touching secret keys, allows operational keys', () => {
    expect(canWriteTable('viewer', 'users', 'update')).toBe(false)
    expect(canWriteTable('technician', 'users', 'update')).toBe(false)
    expect(canWriteTable('admin', 'users', 'update')).toBe(true)
    expect(canWriteTable('technician', 'spareparts', 'update')).toBe(true)
    expect(canWriteTable('viewer', 'spareparts', 'update')).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'upsert', ['line_settings'])).toBe(false)
    expect(canWriteTable('technician', 'appconfigs', 'upsert', ['technicians'])).toBe(true)
    expect(canWriteTable('admin', 'appconfigs', 'upsert', ['line_settings'])).toBe(true)
  })

  it('redactAppConfigValue is a pure redactor', () => {
    expect(redactAppConfigValue('technicians', '[]')).toBe('[]')
    expect(redactAppConfigValue('cfg_cloudflare_api_token', 'tok')).toBeNull()
  })
})
