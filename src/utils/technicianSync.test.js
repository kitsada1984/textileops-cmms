import { describe, expect, it, vi, beforeEach } from 'vitest'
import { getNextTechnicianId, syncNotificationTechsToRegistry } from './technicianSync'
import { TechnicianAPI } from '../api/entities'

vi.mock('../api/entities', () => ({
  TechnicianAPI: {
    list: vi.fn(),
    saveAll: vi.fn(),
  },
}))

describe('technicianSync utility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('getNextTechnicianId', () => {
    it('returns TECH-001 for empty list', () => {
      expect(getNextTechnicianId([])).toBe('TECH-001')
      expect(getNextTechnicianId(null)).toBe('TECH-001')
    })

    it('returns next sequential ID from existing technicians', () => {
      const list = [
        { Technician_ID: 'TECH-001' },
        { Technician_ID: 'TECH-002' },
        { Technician_ID: 'TECH-005' },
      ]
      expect(getNextTechnicianId(list)).toBe('TECH-006')
    })
  })

  describe('syncNotificationTechsToRegistry', () => {
    it('returns zeroes when notificationTechs is empty', async () => {
      const res = await syncNotificationTechsToRegistry([])
      expect(res.createdCount).toBe(0)
      expect(res.updatedCount).toBe(0)
      expect(TechnicianAPI.saveAll).not.toHaveBeenCalled()
    })

    it('creates new technicians from LINE contacts and assigns TECH-xxx IDs', async () => {
      TechnicianAPI.list.mockResolvedValueOnce([])
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const lineTechs = [
        { name: 'ช่างหนึ่ง', user_id: 'U1111111111' },
        { name: 'ช่างต้อม', user_id: 'U2222222222' },
      ]

      const res = await syncNotificationTechsToRegistry(lineTechs, 'LINE')

      expect(res.createdCount).toBe(2)
      expect(res.createdNames).toEqual(['ช่างหนึ่ง', 'ช่างต้อม'])
      expect(TechnicianAPI.saveAll).toHaveBeenCalledTimes(1)

      const savedList = TechnicianAPI.saveAll.mock.calls[0][0]
      expect(savedList).toHaveLength(2)
      expect(savedList[0]).toMatchObject({
        Technician_ID: 'TECH-001',
        Name: 'ช่างหนึ่ง',
        Line_ID: 'U1111111111',
        Status: 'ACTIVE',
      })
      expect(savedList[1]).toMatchObject({
        Technician_ID: 'TECH-002',
        Name: 'ช่างต้อม',
        Line_ID: 'U2222222222',
        Status: 'ACTIVE',
      })
    })

    it('replaces a comma in a LINE display name so the registry key stays assignable', async () => {
      TechnicianAPI.list.mockResolvedValueOnce([])
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const res = await syncNotificationTechsToRegistry(
        [{ name: 'สมชาย, ช่างยนต์', user_id: 'U3333333333' }],
        'LINE'
      )

      expect(res.createdNames).toEqual(['สมชาย ช่างยนต์'])
      const savedList = TechnicianAPI.saveAll.mock.calls[0][0]
      expect(savedList[0].Name).toBe('สมชาย ช่างยนต์')
      expect(savedList[0].Name).not.toContain(',')
    })

    it('updates existing technician matched by Line_ID without creating duplicate', async () => {
      const existing = [
        {
          id: 'TECH-001',
          Technician_ID: 'TECH-001',
          Name: 'ช่างหนึ่ง',
          Line_ID: 'U1111111111',
          Phone: '0812345678',
          Status: 'ACTIVE',
        },
      ]
      TechnicianAPI.list.mockResolvedValueOnce(existing)
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const lineTechs = [
        { name: 'ช่างหนึ่ง อัปเดต', user_id: 'U1111111111' },
      ]

      const res = await syncNotificationTechsToRegistry(lineTechs, 'LINE')

      expect(res.createdCount).toBe(0)
      expect(TechnicianAPI.saveAll).not.toHaveBeenCalled() // No change since Line_ID already matched and Name wasn't a placeholder
    })

    it('links Telegram_ID to existing technician when matched by name', async () => {
      const existing = [
        {
          id: 'TECH-001',
          Technician_ID: 'TECH-001',
          Name: 'ช่างหนึ่ง',
          Line_ID: 'U1111111111',
          Telegram_ID: '',
          Status: 'ACTIVE',
        },
      ]
      TechnicianAPI.list.mockResolvedValueOnce(existing)
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const tgTechs = [
        { name: 'ช่างหนึ่ง', chat_id: '99887766' },
      ]

      const res = await syncNotificationTechsToRegistry(tgTechs, 'TELEGRAM')

      expect(res.createdCount).toBe(0)
      expect(res.updatedCount).toBe(1)
      expect(TechnicianAPI.saveAll).toHaveBeenCalledTimes(1)

      const savedList = TechnicianAPI.saveAll.mock.calls[0][0]
      expect(savedList[0]).toMatchObject({
        Technician_ID: 'TECH-001',
        Name: 'ช่างหนึ่ง',
        Line_ID: 'U1111111111',
        Telegram_ID: '99887766',
      })
    })

    it('preserves existing technicians not present in notificationTechs (never deletes)', async () => {
      const existing = [
        { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างเก่าในระบบ' },
      ]
      TechnicianAPI.list.mockResolvedValueOnce(existing)
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const lineTechs = [
        { name: 'ช่างใหม่', user_id: 'U3333333333' },
      ]

      const res = await syncNotificationTechsToRegistry(lineTechs, 'LINE')

      expect(res.createdCount).toBe(1)
      const savedList = TechnicianAPI.saveAll.mock.calls[0][0]
      expect(savedList).toHaveLength(2)
      expect(savedList[0].Name).toBe('ช่างเก่าในระบบ')
      expect(savedList[1].Name).toBe('ช่างใหม่')
    })

    it('aborts without saving when the registry cannot be read', async () => {
      TechnicianAPI.list.mockReset()
      TechnicianAPI.saveAll.mockReset()
      TechnicianAPI.list.mockRejectedValueOnce(
        Object.assign(new Error('read failed'), { code: 'TECH_REGISTRY_UNAVAILABLE' })
      )

      await expect(
        syncNotificationTechsToRegistry([{ name: 'ช่างA', user_id: 'U1' }], 'LINE')
      ).rejects.toMatchObject({ code: 'TECH_REGISTRY_UNAVAILABLE' })
      expect(TechnicianAPI.saveAll).not.toHaveBeenCalled()
    })

    it('retries once against a fresh registry version on a CAS conflict', async () => {
      TechnicianAPI.list.mockReset()
      TechnicianAPI.saveAll.mockReset()
      TechnicianAPI.list
        .mockResolvedValueOnce({ value: [], updatedAt: 'U1' })
        .mockResolvedValueOnce({ value: [], updatedAt: 'U2' })
      TechnicianAPI.saveAll
        .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'TECH_REGISTRY_CONFLICT' }))
        .mockResolvedValueOnce(undefined)

      const res = await syncNotificationTechsToRegistry([{ name: 'ช่างA', user_id: 'U1' }], 'LINE')

      expect(res.createdCount).toBe(1)
      expect(TechnicianAPI.saveAll).toHaveBeenCalledTimes(2)
      expect(TechnicianAPI.saveAll.mock.calls[0][1]).toEqual({ expectedUpdatedAt: 'U1' })
      expect(TechnicianAPI.saveAll.mock.calls[1][1]).toEqual({ expectedUpdatedAt: 'U2' })
    })

    it('B18.3: clears registry Line_ID and sets Line_ID_Cleared tombstone when Settings clears a previously assigned ID', async () => {
      TechnicianAPI.list.mockReset()
      TechnicianAPI.saveAll.mockReset()
      TechnicianAPI.list.mockResolvedValueOnce({
        value: [
          { id: 'T1', Name: 'ช่างA', Line_ID: 'U-OLD', line_id: 'U-OLD', Telegram_ID: '' },
          { id: 'T2', Name: 'ช่างB', Line_ID: 'U-KEEP', line_id: 'U-KEEP', Telegram_ID: '' },
        ],
        updatedAt: 'V1',
      })
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const res = await syncNotificationTechsToRegistry(
        [
          { name: 'ช่างA', user_id: '' },
          { name: 'ช่างB', user_id: '' },
        ],
        'LINE',
        {
          previousNotificationTechs: [
            { name: 'ช่างA', user_id: 'U-OLD' },
            { name: 'ช่างB', user_id: '' },
          ],
        }
      )

      expect(res.updatedCount).toBe(1)
      const saved = TechnicianAPI.saveAll.mock.calls[0][0]
      expect(saved.find((t) => t.id === 'T1')).toMatchObject({
        Line_ID: '',
        line_id: '',
        Line_ID_Cleared: true,
      })
      expect(saved.find((t) => t.id === 'T2')).toMatchObject({
        Line_ID: 'U-KEEP',
        line_id: 'U-KEEP',
      })
      expect(saved.find((t) => t.id === 'T2').Line_ID_Cleared).toBeUndefined()
    })

    it('B18-row-delete: clears channel ID and sets tombstone when a previously assigned row is deleted from Settings (including deleting the last row)', async () => {
      TechnicianAPI.list.mockReset()
      TechnicianAPI.saveAll.mockReset()
      TechnicianAPI.list.mockResolvedValueOnce({
        value: [
          { id: 'T1', Name: 'ช่างA', Line_ID: 'U-OLD', line_id: 'U-OLD', Telegram_ID: '' },
        ],
        updatedAt: 'V1',
      })
      TechnicianAPI.saveAll.mockResolvedValueOnce(undefined)

      const res = await syncNotificationTechsToRegistry(
        [],
        'LINE',
        {
          previousNotificationTechs: [{ name: 'ช่างA', user_id: 'U-OLD' }],
        }
      )

      expect(res.updatedCount).toBe(1)
      const saved = TechnicianAPI.saveAll.mock.calls[0][0]
      expect(saved).toHaveLength(1)
      expect(saved[0]).toMatchObject({
        id: 'T1',
        Name: 'ช่างA',
        Line_ID: '',
        line_id: '',
        Line_ID_Cleared: true,
      })
    })

    it('B19: does NOT clear Line_ID or set tombstone when renaming a Settings row that keeps the same user_id', async () => {
      TechnicianAPI.list.mockReset()
      TechnicianAPI.saveAll.mockReset()
      TechnicianAPI.list.mockResolvedValueOnce({
        value: [
          { id: 'T1', Technician_ID: 'TECH-001', Name: 'ช่างA', Line_ID: 'U-KEEP', line_id: 'U-KEEP', Telegram_ID: '' },
        ],
        updatedAt: 'V1',
      })

      const res = await syncNotificationTechsToRegistry(
        [{ name: 'ช่างAใหม่', user_id: 'U-KEEP' }],
        'LINE',
        {
          previousNotificationTechs: [{ name: 'ช่างA', user_id: 'U-KEEP' }],
        }
      )

      expect(res.createdCount).toBe(0)
      expect(res.updatedCount).toBe(0)
      expect(TechnicianAPI.saveAll).not.toHaveBeenCalled()
      expect(res.list).toHaveLength(1)
      expect(res.list[0]).toMatchObject({
        id: 'T1',
        Name: 'ช่างA',
        Line_ID: 'U-KEEP',
        line_id: 'U-KEEP',
      })
      expect(res.list[0].Line_ID_Cleared).toBeUndefined()
    })

    it('B19: does NOT clear Telegram_ID or set tombstone when clearing the name of a Settings row that keeps the same chat_id', async () => {
      TechnicianAPI.list.mockReset()
      TechnicianAPI.saveAll.mockReset()
      TechnicianAPI.list.mockResolvedValueOnce({
        value: [
          { id: 'T1', Technician_ID: 'TECH-001', Name: 'ช่างB', Line_ID: '', Telegram_ID: '123456', telegram_id: '123456' },
        ],
        updatedAt: 'V1',
      })

      const res = await syncNotificationTechsToRegistry(
        [{ name: '', chat_id: '123456' }],
        'TELEGRAM',
        {
          previousNotificationTechs: [{ name: 'ช่างB', chat_id: '123456' }],
        }
      )

      expect(res.createdCount).toBe(0)
      expect(res.updatedCount).toBe(0)
      expect(TechnicianAPI.saveAll).not.toHaveBeenCalled()
      expect(res.list[0]).toMatchObject({
        id: 'T1',
        Name: 'ช่างB',
        Telegram_ID: '123456',
        telegram_id: '123456',
      })
      expect(res.list[0].Telegram_ID_Cleared).toBeUndefined()
    })
  })
})
