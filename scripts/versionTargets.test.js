import { describe, it, expect } from 'vitest'
import { syncManualVersion } from './versionTargets.mjs'

describe('syncManualVersion', () => {
  it('replaces the v--patch placeholder used by the shipped manual', () => {
    const html = '<span>v--patch (Latest Enterprise Build)</span>'
    const result = syncManualVersion(html, 'v1.3.454')
    expect(result.updated).toBe(true)
    expect(result.html).toBe('<span>v1.3.454 (Latest Enterprise Build)</span>')
  })

  it('replaces a previously stamped version (idempotent across releases)', () => {
    const html = '<span>v1.3.453 (Latest Enterprise Build)</span>'
    const result = syncManualVersion(html, 'v1.3.454')
    expect(result.updated).toBe(true)
    expect(result.html).toBe('<span>v1.3.454 (Latest Enterprise Build)</span>')
  })

  it('leaves other version text untouched', () => {
    const html = '<span>v1.0.0 (Legacy Build)</span> v--patch (Latest Enterprise Build)'
    const result = syncManualVersion(html, 'v1.3.454')
    expect(result.html).toBe('<span>v1.0.0 (Legacy Build)</span> v1.3.454 (Latest Enterprise Build)')
  })

  it('reports an update was not possible when the marker is missing', () => {
    const result = syncManualVersion('<span>no version marker</span>', 'v1.3.454')
    expect(result.updated).toBe(false)
    expect(result.html).toBe('<span>no version marker</span>')
  })
})
