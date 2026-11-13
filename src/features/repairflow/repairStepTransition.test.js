import { describe, it, expect } from 'vitest'
import { getRepairViewKey, REPAIR_STEP_ANIM_CSS } from './repairStepTransition'

// Regression guard: step transitions must stay smooth (animated) without
// changing view identity semantics. Pure helper + CSS contract only.

describe('getRepairViewKey', () => {
  it('changes key when the visible step changes', () => {
    const base = { needleReqId: null, step: null, reqId: null, activeAction: null, done: false, status: null, id: null }
    const choice = getRepairViewKey(base)
    const report = getRepairViewKey({ ...base, activeAction: 'repair' })
    const doneView = getRepairViewKey({ ...base, activeAction: 'repair', done: true, status: 'APPROVED', id: 'r1' })
    expect(choice).not.toBe(report)
    expect(report).not.toBe(doneView)
  })

  it('keeps key stable across silent reloads (new object, same values)', () => {
    const a = { needleReqId: null, step: 'view', reqId: 'r1', activeAction: null, done: false, status: 'PENDING', id: 'r1' }
    const b = { needleReqId: null, step: 'view', reqId: 'r1', activeAction: null, done: false, status: 'PENDING', id: 'r1' }
    expect(getRepairViewKey(a)).toBe(getRepairViewKey(b))
  })

  it('keeps key stable when request record resolves from initial loading to populated record', () => {
    // When reqId is in URL, loading transitions from request=null to request={id:'r1', status:'PENDING'}
    // This MUST NOT change view identity or replay CSS animation / trigger screen flicker
    const duringLoad = { needleReqId: null, step: 'view', reqId: 'r1', activeAction: null, done: false, status: null, id: null }
    const afterLoad = { needleReqId: null, step: 'view', reqId: 'r1', activeAction: null, done: false, status: 'PENDING', id: 'r1' }
    expect(getRepairViewKey(duringLoad)).toBe(getRepairViewKey(afterLoad))
  })
})

describe('REPAIR_STEP_ANIM_CSS contract', () => {
  it('animates opacity and transform only (compositor-friendly)', () => {
    expect(REPAIR_STEP_ANIM_CSS).toMatch(/@keyframes\s+repairStepIn/)
    expect(REPAIR_STEP_ANIM_CSS).toMatch(/opacity/)
    expect(REPAIR_STEP_ANIM_CSS).toMatch(/transform/)
  })

  it('respects prefers-reduced-motion', () => {
    expect(REPAIR_STEP_ANIM_CSS).toMatch(/prefers-reduced-motion:\s*reduce/)
  })

  it('never animates layout properties or uses transition: all', () => {
    const frames = REPAIR_STEP_ANIM_CSS.match(/@keyframes\s+repairStepIn\s*\{[\s\S]*?\}\s*\}/)?.[0] || ''
    expect(frames).not.toMatch(/transition\s*:\s*all/)
    expect(frames).not.toMatch(/\b(width|height|margin|padding|top|left)\s*:/)
    expect(REPAIR_STEP_ANIM_CSS).not.toMatch(/transition\s*:\s*all/)
  })
})
