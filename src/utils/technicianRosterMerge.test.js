import { describe, it, expect } from 'vitest'
import { mergeChannelTechnicians, mergeChannelListChange } from './technicianRosterMerge'

describe('mergeChannelTechnicians', () => {
  it('keeps a technician added by another device', () => {
    const live = [{ name: 'ช่างA', user_id: 'U1' }, { name: 'ช่างใหม่', user_id: 'U2' }]
    const local = [{ name: 'ช่างA', user_id: 'U1' }]

    expect(mergeChannelTechnicians(live, local).map((t) => t.name)).toEqual(['ช่างA', 'ช่างใหม่'])
  })

  it('lets the local edit win for the same contact', () => {
    const live = [{ name: 'ชื่อเก่า', user_id: 'U1' }]
    const local = [{ name: 'ชื่อใหม่', user_id: 'U1' }]

    expect(mergeChannelTechnicians(live, local)).toEqual([{ name: 'ชื่อใหม่', user_id: 'U1' }])
  })

  it('falls back to the local list when the live read is empty', () => {
    const local = [{ name: 'ช่างA', chat_id: 'C1' }]
    expect(mergeChannelTechnicians(null, local)).toEqual(local)
  })

  it('B6: does not resurrect an unchanged entry deleted concurrently from live', () => {
    const base = [{ name: 'ช่างA', user_id: 'U1' }, { name: 'ช่างB', user_id: 'U2' }]
    const local = [{ name: 'ช่างA', user_id: 'U1' }, { name: 'ช่างB', user_id: 'U2' }]
    const live = [{ name: 'ช่างA', user_id: 'U1' }]
    expect(mergeChannelListChange(base, local, live)).toEqual([{ name: 'ช่างA', user_id: 'U1' }])
  })

  it('B6 characterization: applies local add/update/delete deltas', () => {
    const base = [{ name: 'A', user_id: 'U1' }, { name: 'B', user_id: 'U2' }]
    const local = [{ name: 'A2', user_id: 'U1' }, { name: 'C', user_id: 'U3' }]
    const live = [{ name: 'A', user_id: 'U1' }, { name: 'B', user_id: 'U2' }, { name: 'D', user_id: 'U4' }]
    expect(mergeChannelListChange(base, local, live).map((x) => x.name)).toEqual(['A2', 'D', 'C'])
  })
})
