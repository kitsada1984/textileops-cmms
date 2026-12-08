import { describe, it, expect } from 'vitest'
import { isLastActiveAdmin, wouldRemoveLastActiveAdmin } from './userParts.jsx'

const users = [
  { id: 'a1', role: 'admin', status: 'active' },
  { id: 'v1', role: 'viewer', status: 'active' },
]

describe('last active admin guard', () => {
  it('detects the only active administrator', () => {
    expect(isLastActiveAdmin(users, 'a1')).toBe(true)
    expect(isLastActiveAdmin(users, 'v1')).toBe(false)
  })

  it('allows edits that keep the last admin active', () => {
    expect(wouldRemoveLastActiveAdmin(users, 'a1', 'admin', 'active')).toBe(false)
  })

  it('blocks demoting, deactivating, or removing the last admin', () => {
    expect(wouldRemoveLastActiveAdmin(users, 'a1', 'viewer', 'active')).toBe(true)
    expect(wouldRemoveLastActiveAdmin(users, 'a1', 'admin', 'inactive')).toBe(true)
    expect(wouldRemoveLastActiveAdmin(users, 'v1', 'viewer', 'active')).toBe(false)
  })

  it('allows changes when another active admin remains', () => {
    const twoAdmins = [...users, { id: 'a2', role: 'admin', status: 'active' }]
    expect(wouldRemoveLastActiveAdmin(twoAdmins, 'a1', 'viewer', 'active')).toBe(false)
    expect(isLastActiveAdmin(twoAdmins, 'a1')).toBe(false)
  })
})
