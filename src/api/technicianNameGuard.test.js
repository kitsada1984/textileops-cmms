import { describe, it, expect, vi, beforeEach } from 'vitest'

import { TechnicianAPI } from './entities'

describe('TechnicianAPI name separator guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('rejects create with a comma and does not write the registry', async () => {
    const saveAll = vi.spyOn(TechnicianAPI, 'saveAll').mockResolvedValue()

    await expect(TechnicianAPI.create({ Name: 'สมชาย, ช่างยนต์' }))
      .rejects.toMatchObject({ code: 'TECH_NAME_INVALID' })
    expect(saveAll).not.toHaveBeenCalled()
  })

  it('rejects an update that introduces a comma', async () => {
    const saveAll = vi.spyOn(TechnicianAPI, 'saveAll').mockResolvedValue()

    await expect(TechnicianAPI.update('TECH-001', { Name: 'A, B' }))
      .rejects.toMatchObject({ code: 'TECH_NAME_INVALID' })
    expect(saveAll).not.toHaveBeenCalled()
  })

  it('still creates a comma-free name', async () => {
    vi.spyOn(TechnicianAPI, 'list').mockResolvedValue([
      { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'A' },
    ])
    const saveAll = vi.spyOn(TechnicianAPI, 'saveAll').mockResolvedValue()

    const created = await TechnicianAPI.create({ Name: 'ช่างใหม่' })

    expect(created.Name).toBe('ช่างใหม่')
    expect(saveAll).toHaveBeenCalledTimes(1)
  })
})
