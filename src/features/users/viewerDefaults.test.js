import { describe, it, expect } from 'vitest'
import { buildViewerPreset, VIEWER_MENU_KEYS, EMPTY } from './userParts.jsx'
import { VIEWER_DEFAULT_PERMISSIONS as CALLBACK_VIEWER_DEFAULTS } from '../../../functions/api/auth/line/callback.js'
import { VIEWER_DEFAULT_PERMISSIONS as WEBHOOK_VIEWER_DEFAULTS } from '../../../functions/api/line-webhook.js'

// Single source of truth for "new user sees only these 12 menus, view-only"
const EXPECTED = {
  dashboard: ['view'],
  machines: ['view'],
  cylinders: ['view'],
  workorders: ['view'],
  pm: ['view'],
  designbom: ['view'],
  needlestock: ['view'],
  spareparts: ['view'],
  purchasing: ['view'],
  stock: ['view'],
  reports: ['view'],
  logs: ['view'],
}

describe('Viewer default permissions lock (12 operational menus, view-only)', () => {
  it('VIEWER_MENU_KEYS lists exactly the 12 allowed menus', () => {
    expect([...VIEWER_MENU_KEYS].sort()).toEqual(Object.keys(EXPECTED).sort())
  })

  it('buildViewerPreset() returns the 12 view-only menus', () => {
    expect(buildViewerPreset()).toEqual(EXPECTED)
  })

  it('admin-create form starts with the viewer default (not empty)', () => {
    expect(EMPTY.permissions).toEqual(EXPECTED)
  })

  it('LINE callback auto-provision default matches the frontend preset', () => {
    expect(CALLBACK_VIEWER_DEFAULTS).toEqual(EXPECTED)
  })

  it('LINE webhook auto-provision default matches the frontend preset', () => {
    expect(WEBHOOK_VIEWER_DEFAULTS).toEqual(EXPECTED)
  })

  it('no default grants system menus (users/webbuilder/settings)', () => {
    for (const perms of [buildViewerPreset(), CALLBACK_VIEWER_DEFAULTS, WEBHOOK_VIEWER_DEFAULTS, EMPTY.permissions]) {
      expect(perms).not.toHaveProperty('users')
      expect(perms).not.toHaveProperty('webbuilder')
      expect(perms).not.toHaveProperty('settings')
    }
  })
})
