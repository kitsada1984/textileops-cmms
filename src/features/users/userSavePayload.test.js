import { describe, expect, it } from 'vitest'
import { buildUserSavePayload } from './userParts.jsx'

const staleUserForm = {
  id: 'u-1',
  username: '  Supervisor1 ',
  full_name: 'Supervisor One',
  role: 'supervisor',
  status: 'active',
  permissions: { workorders: ['view', 'edit'] },
  line_user_id: null,
  line_display_name: 'Sup',
  line_picture_url: 'https://example.test/a.png',
  // Snapshot fields that must never be written back on a normal edit.
  password_hash: 'old-hash',
  password_salt: 'old-salt',
  token_version: 2,
}

describe('buildUserSavePayload', () => {
  it('never writes server-managed auth fields when no new password is typed', () => {
    const payload = buildUserSavePayload(staleUserForm, { isEdit: true })

    expect(payload).not.toHaveProperty('password_hash')
    expect(payload).not.toHaveProperty('password_salt')
    expect(payload).not.toHaveProperty('token_version')
    expect(payload).not.toHaveProperty('password')
    expect(payload.username).toBe('supervisor1')
    expect(payload.full_name).toBe('Supervisor One')
    expect(payload.role).toBe('supervisor')
    expect(payload.permissions).toEqual({ workorders: ['view', 'edit'] })
    expect(payload.line_display_name).toBe('Sup')
  })

  it('includes the new hash, salt and live-bumped version on a password reset', () => {
    const payload = buildUserSavePayload(staleUserForm, {
      isEdit: true,
      passwordHash: 'new-hash',
      passwordSalt: 'new-salt',
      tokenVersion: 4,
    })

    expect(payload.password_hash).toBe('new-hash')
    expect(payload.password_salt).toBe('new-salt')
    expect(payload.token_version).toBe(4)
  })

  it('omits token_version when the live row could not be read (never write a stale version)', () => {
    const payload = buildUserSavePayload(staleUserForm, {
      isEdit: true,
      passwordHash: 'new-hash',
      passwordSalt: 'new-salt',
      tokenVersion: null,
    })

    expect(payload.password_hash).toBe('new-hash')
    expect(payload).not.toHaveProperty('token_version')
  })

  it('keeps the edit id but omits it for creates', () => {
    expect(buildUserSavePayload(staleUserForm, { isEdit: true }).id).toBe('u-1')
    expect(buildUserSavePayload(staleUserForm, { isEdit: false })).not.toHaveProperty('id')
  })
})
