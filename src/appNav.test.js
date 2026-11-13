import { describe, it, expect } from 'vitest'
import { NAV_SECTIONS, ALL_NAV_ITEMS } from './appNav'

describe('appNav configuration', () => {
  it('contains /d1-test item mapped to nav_d1_test with settings permission', () => {
    const d1Item = ALL_NAV_ITEMS.find((item) => item.to === '/d1-test')
    expect(d1Item).toBeDefined()
    expect(d1Item.key).toBe('nav_d1_test')
    expect(d1Item.permKey).toBe('settings')
    expect(d1Item.icon).toBeDefined()
  })

  it('includes /d1-test in nav_sec_system section', () => {
    const systemSection = NAV_SECTIONS.find((sec) => sec.labelKey === 'nav_sec_system')
    expect(systemSection).toBeDefined()
    const d1Item = systemSection.items.find((item) => item.to === '/d1-test')
    expect(d1Item).toBeDefined()
  })
})
