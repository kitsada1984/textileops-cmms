import { describe, it, expect } from 'vitest'
import { mergeChannelTechnicians } from './technicianRosterMerge'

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
})
