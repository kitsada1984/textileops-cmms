import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./workOrderTechSync.js', () => ({
  syncTechToNotifications: vi.fn().mockResolvedValue(undefined),
}))

const { TechnicianAPI, KpiSettingsAPI, UserAPI, CylinderAPI } = await import('../../api/entities')

import {
  buildAddTechForm,
  buildEditTechForm,
  selectUserForTech,
  saveTech,
  deleteTech,
  loadTechData,
  drilldownByCause,
} from './workOrderTechHandlers'
import { syncTechToNotifications } from './workOrderTechSync.js'
import { getDataLoadErrors, resetDataLoadErrors } from '../../stores/dataLoadErrors.js'

// Behavior locks: the moved tech handlers must act exactly as the
// in-component versions did — same guards, payloads, setter sequences.
function toast() {
  return { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
}

describe('workOrderTechHandlers behavior', () => {
  it('buildAddTechForm: next TECH id and prefill', () => {
    const a = buildAddTechForm([{ Technician_ID: 'TECH-007' }])
    expect(a.editingTechId).toBeNull()
    expect(a.form.Technician_ID).toBe('TECH-008')
    expect(a.selectedUserId).toBe('')

    const b = buildAddTechForm([], { id: 'u1', full_name: 'สมชาย', line_user_id: 'L1' })
    expect(b.selectedUserId).toBe('u1')
    expect(b.form.Name).toBe('สมชาย')
    expect(b.form.Line_ID).toBe('L1')
  })

  it('buildEditTechForm: maps fields and matches LINE user', () => {
    const tech = { id: 't1', Name: 'ช่างA', Line_ID: 'L1' }
    const r = buildEditTechForm(tech, [{ id: 'u9', line_user_id: 'L1', line_picture_url: 'pic' }])

    expect(r.techId).toBe('t1')
    expect(r.selectedUserId).toBe('u9')
    expect(r.form.SkillLevel).toBe('Senior')
    expect(r.form.Avatar_URL).toBe('pic')
  })

  it('selectUserForTech: sets id, fills form, guards missing', () => {
    const setSelectedUserId = vi.fn()
    const setTechForm = vi.fn()

    selectUserForTech({ userId: '', systemUsers: [], setSelectedUserId, setTechForm })
    expect(setSelectedUserId).toHaveBeenCalledWith('')
    expect(setTechForm).not.toHaveBeenCalled()

    selectUserForTech({ userId: 'u1', systemUsers: [{ id: 'u1', full_name: 'N' }], setSelectedUserId, setTechForm })
    expect(setTechForm).toHaveBeenCalled()
  })

  it('drilldownByCause: sets filter and jumps to records', () => {
    const setCauseFilter = vi.fn()
    const setCurrentTab = vi.fn()

    drilldownByCause({ causeKey: 'คน', setCauseFilter, setCurrentTab })
    expect(setCauseFilter).toHaveBeenCalledWith('คน')
    expect(setCurrentTab).toHaveBeenCalledWith('records')
  })

  it('saveTech: validates name, creates and updates', async () => {
    const t = toast()
    const base = {
      technicians: [], saveTechFn: TechnicianAPI, setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(), reloadFn: vi.fn(), toast: t,
    }
    await saveTech({ ...base, techForm: { Name: '  ' }, editingTechId: null })
    expect(t.error).toHaveBeenCalled()

    const created = { id: 'TECH-001', Name: 'ช่างใหม่' }
    TechnicianAPI.create = vi.fn().mockResolvedValue(created)
    await saveTech({ ...base, techForm: { Name: 'ช่างใหม่' }, editingTechId: null })
    expect(base.setTechnicians).toHaveBeenCalledWith([created])
    expect(base.setTechModalOpen).toHaveBeenCalledWith(false)
    expect(base.reloadFn).toHaveBeenCalled()
    expect(syncTechToNotifications).toHaveBeenCalled()

    TechnicianAPI.update = vi.fn().mockResolvedValue({})
    const techs = [{ id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'old' }]
    await saveTech({ ...base, technicians: techs, techForm: { Name: 'new' }, editingTechId: 'TECH-001' })
    expect(TechnicianAPI.update).toHaveBeenCalled()
    const lastList = base.setTechnicians.mock.calls.at(-1)[0]
    expect(lastList[0].Name).toBe('new')
  })

  it('saveTech: rejects a technician name that contains a comma', async () => {
    const t = toast()
    TechnicianAPI.create = vi.fn()
    TechnicianAPI.update = vi.fn()
    const base = {
      technicians: [], saveTechFn: TechnicianAPI, setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(), reloadFn: vi.fn(), toast: t,
    }

    // A comma inside the name is the list separator for every reader: the
    // registry key would never match the two phantom technicians it produces.
    await saveTech({ ...base, techForm: { Name: 'สมชาย, ช่างยนต์' }, editingTechId: null })
    expect(TechnicianAPI.create).not.toHaveBeenCalled()
    expect(t.error).toHaveBeenCalledWith(expect.stringContaining('จุลภาค'))

    await saveTech({
      ...base,
      technicians: [{ id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'old' }],
      techForm: { Name: 'new, name' },
      editingTechId: 'TECH-001',
    })
    expect(TechnicianAPI.update).not.toHaveBeenCalled()
    expect(base.setTechModalOpen).not.toHaveBeenCalled()
  })

  it('deleteTech: confirms, removes, reloads', async () => {
    const t = toast()
    TechnicianAPI.delete = vi.fn().mockResolvedValue({})
    const d = {
      tech: { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
      confirmFn: vi.fn().mockReturnValue(false), deleteTechFn: TechnicianAPI,
      technicians: [{ id: 'TECH-001', Technician_ID: 'TECH-001' }],
      setTechnicians: vi.fn(), reloadFn: vi.fn(), toast: t,
      user: { role: 'admin' },
    }
    await deleteTech(d)
    expect(TechnicianAPI.delete).not.toHaveBeenCalled()

    await deleteTech({ ...d, confirmFn: vi.fn().mockReturnValue(true) })
    expect(TechnicianAPI.delete).toHaveBeenCalledWith('TECH-001')
    expect(d.setTechnicians).toHaveBeenCalledWith([])
    expect(t.success).toHaveBeenCalled()
  })

  it('deleteTech: blocks a non-admin from deleting the last technician with a clear message', async () => {
    const t = toast()
    TechnicianAPI.delete = vi.fn()
    const d = {
      tech: { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
      confirmFn: vi.fn(),
      deleteTechFn: TechnicianAPI,
      technicians: [{ id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' }],
      setTechnicians: vi.fn(), reloadFn: vi.fn(), toast: t,
      user: { role: 'technician' },
    }

    await deleteTech(d)

    expect(d.confirmFn).not.toHaveBeenCalled()
    expect(TechnicianAPI.delete).not.toHaveBeenCalled()
    expect(d.setTechnicians).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith(
      'ต้องเก็บช่างอย่างน้อย 1 คน',
      expect.stringContaining('Admin')
    )
  })

  it('A14 round8: blocks a non-admin from deleting any technician before confirmation (matches server 403)', async () => {
    const t = toast()
    TechnicianAPI.delete = vi.fn()
    const d = {
      tech: { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
      confirmFn: vi.fn(),
      deleteTechFn: TechnicianAPI,
      technicians: [
        { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
        { id: 'TECH-002', Technician_ID: 'TECH-002', Name: 'ช่างB' },
      ],
      setTechnicians: vi.fn(), reloadFn: vi.fn(), toast: t,
      user: { role: 'technician' },
    }

    await deleteTech(d)

    expect(d.confirmFn).not.toHaveBeenCalled()
    expect(TechnicianAPI.delete).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith(
      'เฉพาะ Admin เท่านั้นที่ลบช่างได้',
      expect.stringContaining('Admin')
    )
  })

  it('deleteTech: maps the server empty-registry rejection (message only, no status) to the clear message', async () => {
    const t = toast()
    // No `status` field: production must branch on the message text only.
    const serverError = new Error('ไม่อนุญาต: ทะเบียนช่างว่างเปล่า (การอ่านค่าอาจล้มเหลว) กรุณาลองใหม่')
    const deleteTechFn = { delete: vi.fn().mockRejectedValue(serverError) }
    const d = {
      tech: { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
      confirmFn: vi.fn().mockReturnValue(true),
      deleteTechFn,
      technicians: [
        { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
        { id: 'TECH-002', Technician_ID: 'TECH-002', Name: 'ช่างB' },
      ],
      setTechnicians: vi.fn(), reloadFn: vi.fn(), toast: t,
      user: { role: 'admin' },
    }

    await deleteTech(d)

    expect(t.error).toHaveBeenCalledWith(
      'ต้องเก็บช่างอย่างน้อย 1 คน',
      expect.stringContaining('Admin')
    )
    const body = t.error.mock.calls[0][1]
    expect(body).not.toContain('ทะเบียนช่างว่างเปล่า')
    expect(d.setTechnicians).not.toHaveBeenCalled()
    expect(d.reloadFn).toHaveBeenCalledTimes(1)
  })

  it('saveTech/deleteTech: warn (without failing the save) when the notification roster mirror is rejected', async () => {
    const t = toast()
    TechnicianAPI.create = vi.fn().mockResolvedValue({ id: 'TECH-001', Name: 'ช่างใหม่' })
    const base = {
      technicians: [], saveTechFn: TechnicianAPI, setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(), reloadFn: vi.fn(), toast: t,
    }

    syncTechToNotifications.mockResolvedValueOnce({
      ok: false,
      errors: [{ channel: 'LINE', message: 'forbidden' }],
    })
    await saveTech({ ...base, techForm: { Name: 'ช่างใหม่' }, editingTechId: null })

    expect(t.success).toHaveBeenCalledWith('เพิ่มช่างใหม่เรียบร้อย', 'ช่างใหม่')
    expect(t.warning).toHaveBeenCalledWith(
      'ซิงค์รายชื่อแจ้งเตือนไม่สำเร็จ',
      expect.stringContaining('LINE')
    )
    expect(t.warning.mock.calls[0][1]).toContain('forbidden')

    TechnicianAPI.delete = vi.fn().mockResolvedValue({})
    t.warning.mockClear()
    syncTechToNotifications.mockResolvedValueOnce({
      ok: false,
      errors: [{ channel: 'TELEGRAM', message: 'forbidden' }],
    })
    await deleteTech({
      tech: { id: 'TECH-001', Technician_ID: 'TECH-001', Name: 'ช่างA' },
      confirmFn: vi.fn().mockReturnValue(true), deleteTechFn: TechnicianAPI,
      technicians: [{ id: 'TECH-001', Technician_ID: 'TECH-001' }],
      setTechnicians: vi.fn(), reloadFn: vi.fn(), toast: t,
      user: { role: 'admin' },
    })

    expect(t.success).toHaveBeenCalledWith('ลบข้อมูลช่างเรียบร้อย', 'ช่างA')
    expect(t.warning).toHaveBeenCalledWith(
      'ซิงค์รายชื่อแจ้งเตือนไม่สำเร็จ',
      expect.stringContaining('TELEGRAM')
    )
  })

  it('loadTechData: fills state from APIs and parses KPI map', async () => {
    TechnicianAPI.list = vi.fn().mockResolvedValue([{ id: 't1' }])
    UserAPI.list = vi.fn().mockResolvedValue([{ id: 'u1' }])
    CylinderAPI.list = vi.fn().mockResolvedValue([{ NewMC: 'GK1-01' }])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([
      { Key: 'kpi_target_repair', Value: '2' },
      { Key: 'kpi_target_bogus', Value: 'x' },
    ])
    const d = {
      setTechLoading: vi.fn(), setSystemUsers: vi.fn(), setCylinders: vi.fn(),
      setTechnicians: vi.fn(), setKpiTargets: vi.fn(), setDraftKpi: vi.fn(),
      defaultKpiTargets: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }, defaultTechs: [],
    }
    await loadTechData(d)

    expect(d.setSystemUsers).toHaveBeenCalledWith([{ id: 'u1' }])
    expect(d.setCylinders).toHaveBeenCalledWith([{ NewMC: 'GK1-01' }])
    expect(d.setTechnicians).toHaveBeenCalledWith([{ id: 't1' }])
    expect(d.setKpiTargets).toHaveBeenCalledWith({ REPAIR: 2, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(d.setTechLoading.mock.calls[0][0]).toBe(true)
    expect(d.setTechLoading).toHaveBeenLastCalledWith(false)
  })

  it('A-07 regression: loadTechData exposes loaded KPI row versions for modal saves', async () => {
    TechnicianAPI.list = vi.fn().mockResolvedValue([])
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([
      { Key: 'kpi_target_repair', Value: '2', updated_at: 'V1' },
      { Key: 'kpi_target_design', Value: '4', updated_at: 'V2' },
      { Key: 'kpi_target_pm', Value: '3', updated_at: 'V3' },
      { Key: 'kpi_target_setup', Value: '2', updated_at: 'V4' },
    ])
    const setKpiVersions = vi.fn()
    const d = {
      setTechLoading: vi.fn(), setSystemUsers: vi.fn(), setCylinders: vi.fn(),
      setTechnicians: vi.fn(), setKpiTargets: vi.fn(), setDraftKpi: vi.fn(),
      setKpiVersions,
      defaultKpiTargets: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }, defaultTechs: [],
    }

    await loadTechData(d)

    expect(setKpiVersions).toHaveBeenCalledWith({
      kpi_target_repair: 'V1',
      kpi_target_design: 'V2',
      kpi_target_pm: 'V3',
      kpi_target_setup: 'V4',
    })
  })

  it('AO-9 regression: updates kpiTargets without clobbering draftKpi when draft is dirty', async () => {
    TechnicianAPI.list = vi.fn().mockResolvedValue([])
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([{ Key: 'kpi_target_repair', Value: '4', updated_at: 'V4' }])
    const d = {
      setTechLoading: vi.fn(), setSystemUsers: vi.fn(), setCylinders: vi.fn(),
      setTechnicians: vi.fn(), setKpiTargets: vi.fn(), setDraftKpi: vi.fn(),
      defaultKpiTargets: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }, defaultTechs: [],
      shouldPreserveKpiDraft: () => true,
    }
    await loadTechData(d)

    expect(d.setKpiTargets).toHaveBeenCalledWith({ REPAIR: 4, DESIGN: 3, PM: 2, SETUP: 1 })
    expect(d.setDraftKpi).not.toHaveBeenCalled()
  })

  it('AO-9 regression: still refreshes draftKpi when no unsaved draft exists', async () => {
    TechnicianAPI.list = vi.fn().mockResolvedValue([])
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([{ Key: 'kpi_target_repair', Value: '4', updated_at: 'V4' }])
    const d = {
      setTechLoading: vi.fn(), setSystemUsers: vi.fn(), setCylinders: vi.fn(),
      setTechnicians: vi.fn(), setKpiTargets: vi.fn(), setDraftKpi: vi.fn(),
      defaultKpiTargets: { REPAIR: 1, DESIGN: 3, PM: 2, SETUP: 1 }, defaultTechs: [],
      shouldPreserveKpiDraft: () => false,
    }
    await loadTechData(d)

    expect(d.setDraftKpi).toHaveBeenCalledWith({ REPAIR: 4, DESIGN: 3, PM: 2, SETUP: 1 })
  })

  it('loadTechData: falls back to localStorage when APIs fail', async () => {
    TechnicianAPI.list = vi.fn().mockRejectedValue(new Error('down'))
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([])
    localStorage.setItem('txops_tbl_technicians', JSON.stringify([{ id: 'local-1' }]))
    const d = {
      setTechLoading: vi.fn(), setSystemUsers: vi.fn(), setCylinders: vi.fn(),
      setTechnicians: vi.fn(), setKpiTargets: vi.fn(), setDraftKpi: vi.fn(),
      defaultKpiTargets: { REPAIR: 1 }, defaultTechs: [],
    }
    await loadTechData(d)

    expect(d.setTechnicians).toHaveBeenCalledWith([{ id: 'local-1' }])
    // empty fulfilled KPI list keeps defaults
    expect(d.setKpiTargets).toHaveBeenCalledWith({ REPAIR: 1 })
    localStorage.removeItem('txops_tbl_technicians')
  })
})


describe('BUG-083: loadTechData surfaces failures and preserves technicians', () => {
  beforeEach(() => {
    resetDataLoadErrors()
    localStorage.clear()
  })

  const baseDeps = (over = {}) => ({
    setTechLoading: vi.fn(), setSystemUsers: vi.fn(), setCylinders: vi.fn(),
    setTechnicians: vi.fn(), setKpiTargets: vi.fn(), setDraftKpi: vi.fn(),
    defaultKpiTargets: { REPAIR: 1 }, defaultTechs: [],
    ...over,
  })

  it('reports a rejected TechnicianAPI without cache, preserves the current list, and never writes [] to storage', async () => {
    TechnicianAPI.list = vi.fn().mockRejectedValue(new Error('tech down'))
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([])
    const setTechLoadError = vi.fn()
    const current = [{ id: 't-existing', Name: 'ช่างเดิม' }]
    const d = baseDeps({ currentTechnicians: current, setTechLoadError })

    await loadTechData(d)

    const techErr = getDataLoadErrors().find((e) => e.key === 'workorders_technicians')
    expect(techErr).toMatchObject({
      label: 'รายชื่อช่าง',
      message: 'tech down',
    })
    expect(typeof techErr.retry).toBe('function')
    expect(d.setTechnicians).not.toHaveBeenCalled()
    expect(localStorage.getItem('txops_tbl_technicians')).toBeNull()
    expect(setTechLoadError).toHaveBeenCalledWith('tech down')
  })

  it('reports a rejected TechnicianAPI with cache, uses the cached list, and does not overwrite storage', async () => {
    TechnicianAPI.list = vi.fn().mockRejectedValue(new Error('tech down'))
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([])
    const cached = [{ id: 'local-1' }]
    localStorage.setItem('txops_tbl_technicians', JSON.stringify(cached))
    const setTechLoadError = vi.fn()
    const d = baseDeps({ setTechLoadError })

    await loadTechData(d)

    expect(getDataLoadErrors().find((e) => e.key === 'workorders_technicians')).toBeTruthy()
    expect(d.setTechnicians).toHaveBeenCalledWith(cached)
    expect(JSON.parse(localStorage.getItem('txops_tbl_technicians'))).toEqual(cached)
    expect(setTechLoadError).toHaveBeenCalledWith('tech down')
  })

  it('reports KPI/user/cylinder rejections and clears them on a successful retry', async () => {
    TechnicianAPI.list = vi.fn().mockResolvedValue([{ id: 't1' }])
    KpiSettingsAPI.list = vi.fn().mockRejectedValue(new Error('kpi down'))
    UserAPI.list = vi.fn().mockRejectedValue(new Error('users down'))
    CylinderAPI.list = vi.fn().mockRejectedValue(new Error('cyl down'))
    const setTechLoadError = vi.fn()
    const d = baseDeps({ setTechLoadError })

    await loadTechData(d)

    const keys = getDataLoadErrors().map((e) => e.key)
    expect(keys).toEqual(expect.arrayContaining([
      'workorders_kpi_settings',
      'workorders_users',
      'workorders_cylinders',
    ]))
    expect(setTechLoadError).toHaveBeenCalledWith(null)

    TechnicianAPI.list = vi.fn().mockResolvedValue([{ id: 't2' }])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([{ Key: 'kpi_target_repair', Value: '2' }])
    UserAPI.list = vi.fn().mockResolvedValue([{ id: 'u1' }])
    CylinderAPI.list = vi.fn().mockResolvedValue([{ NewMC: 'MC-1' }])
    await loadTechData(d)

    expect(getDataLoadErrors()).toHaveLength(0)
    expect(d.setTechnicians).toHaveBeenLastCalledWith([{ id: 't2' }])
  })

  it('exposes a retry that re-runs the load and clears the technician error on success', async () => {
    TechnicianAPI.list = vi.fn()
      .mockRejectedValueOnce(new Error('tech down'))
      .mockResolvedValueOnce([{ id: 't2' }])
    UserAPI.list = vi.fn().mockResolvedValue([])
    CylinderAPI.list = vi.fn().mockResolvedValue([])
    KpiSettingsAPI.list = vi.fn().mockResolvedValue([])
    const setTechLoadError = vi.fn()
    const d = baseDeps({ setTechLoadError })

    await loadTechData(d)
    const retry = getDataLoadErrors().find((e) => e.key === 'workorders_technicians').retry
    await retry()

    expect(TechnicianAPI.list).toHaveBeenCalledTimes(2)
    expect(getDataLoadErrors().find((e) => e.key === 'workorders_technicians')).toBeUndefined()
    expect(d.setTechnicians).toHaveBeenLastCalledWith([{ id: 't2' }])
    expect(setTechLoadError).toHaveBeenLastCalledWith(null)
  })

  it('B-1: saveTech and deleteTech require edit permission even when add/delete is granted', async () => {
    const t = toast()
    TechnicianAPI.create = vi.fn()
    TechnicianAPI.update = vi.fn()
    TechnicianAPI.delete = vi.fn()
    const base = {
      technicians: [{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างA' }],
      saveTechFn: TechnicianAPI,
      setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(),
      reloadFn: vi.fn(),
      toast: t,
    }
    await saveTech({ ...base, techForm: { Name: 'ช่างใหม่' }, editingTechId: null, canAdd: true, canEdit: false })
    await saveTech({ ...base, techForm: { Name: 'ช่างแก้' }, editingTechId: 'T1', canAdd: false, canEdit: false })
    expect(TechnicianAPI.create).not.toHaveBeenCalled()
    expect(TechnicianAPI.update).not.toHaveBeenCalled()

    await deleteTech({
      tech: base.technicians[0],
      confirmFn: vi.fn(() => true),
      deleteTechFn: TechnicianAPI,
      technicians: base.technicians,
      setTechnicians: base.setTechnicians,
      reloadFn: base.reloadFn,
      toast: t,
      canDelete: true,
      canEdit: false,
      user: { role: 'admin' },
    })
    expect(TechnicianAPI.delete).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith('ไม่มีสิทธิ์', expect.any(String))
  })

  it('A14: saveTech cascades a technician rename to matching workorders and repair_requests', async () => {
    const t = toast()
    const updateTech = vi.fn().mockResolvedValue({ id: 'T1', Name: 'ช่างสมชายใหม่' })
    const workOrderApi = {
      list: vi.fn().mockResolvedValue([
        { id: 'wo-1', Technicians: 'ช่างสมชาย, ช่างบี', Tech: 'ช่างสมชาย, ช่างบี', updated_at: 'V1' },
        { id: 'wo-2', Technicians: 'ช่างบี', Tech: 'ช่างบี', updated_at: 'V2' },
      ]),
      updateCas: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    }
    const repairRequestApi = {
      list: vi.fn().mockResolvedValue([
        { id: 'rr-1', technician_name: 'ช่างสมชาย' },
        { id: 'rr-2', technician_name: 'ช่างบี' },
      ]),
      update: vi.fn().mockResolvedValue({}),
    }
    const spareNeedleRequestApi = {
      list: vi.fn().mockResolvedValue([
        { id: 'snr-1', technician_name: 'ช่างสมชาย' },
        { id: 'snr-2', technician_name: 'ช่างบี' },
      ]),
      update: vi.fn().mockResolvedValue({}),
    }
    const pmPlanApi = {
      list: vi.fn().mockResolvedValue([
        { id: 'pm-1', Assigned_Tech: 'ช่างสมชาย', updated_at: 'PV1' },
        { id: 'pm-2', Assigned_Tech: 'ช่างบี', updated_at: 'PV2' },
      ]),
      updateCas: vi.fn().mockResolvedValue({}),
    }

    await saveTech({
      techForm: { Name: 'ช่างสมชายใหม่', Technician_ID: 'T1' },
      editingTechId: 'T1',
      technicians: [{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างสมชาย' }],
      saveTechFn: { update: updateTech },
      setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(),
      reloadFn: vi.fn(),
      toast: t,
      workOrderApi,
      repairRequestApi,
      spareNeedleRequestApi,
      pmPlanApi,
    })

    expect(updateTech).toHaveBeenCalledWith('T1', expect.objectContaining({ Name: 'ช่างสมชายใหม่' }))
    expect(workOrderApi.updateCas).toHaveBeenCalledTimes(1)
    expect(workOrderApi.updateCas).toHaveBeenCalledWith(
      'wo-1',
      expect.objectContaining({
        Technicians: 'ช่างสมชายใหม่, ช่างบี',
        Tech: 'ช่างสมชายใหม่, ช่างบี',
      }),
      { expectedUpdatedAt: 'V1' }
    )
    expect(repairRequestApi.update).toHaveBeenCalledTimes(1)
    expect(repairRequestApi.update).toHaveBeenCalledWith(
      'rr-1',
      expect.objectContaining({ technician_name: 'ช่างสมชายใหม่' })
    )
    expect(spareNeedleRequestApi.update).toHaveBeenCalledTimes(1)
    expect(spareNeedleRequestApi.update).toHaveBeenCalledWith(
      'snr-1',
      expect.objectContaining({ technician_name: 'ช่างสมชายใหม่' })
    )
    expect(pmPlanApi.updateCas).toHaveBeenCalledTimes(1)
    expect(pmPlanApi.updateCas).toHaveBeenCalledWith(
      'pm-1',
      expect.objectContaining({ Assigned_Tech: 'ช่างสมชายใหม่' }),
      { expectedUpdatedAt: 'PV1' }
    )
  })

  it('A14 round4: warns with table names when supervisor lacks permission on spare_needle_requests or pmplans', async () => {
    const t = toast()
    await saveTech({
      techForm: { Name: 'ช่างสมชายใหม่', Technician_ID: 'T1' },
      editingTechId: 'T1',
      technicians: [{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างสมชาย' }],
      saveTechFn: { update: vi.fn().mockResolvedValue({ id: 'T1', Name: 'ช่างสมชายใหม่' }) },
      setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(),
      reloadFn: vi.fn(),
      toast: t,
      workOrderApi: { list: vi.fn().mockResolvedValue([]) },
      repairRequestApi: { list: vi.fn().mockResolvedValue([]), update: vi.fn() },
      spareNeedleRequestApi: {
        list: vi.fn().mockResolvedValue([{ id: 'snr-1', technician_name: 'ช่างสมชาย' }]),
        update: vi.fn().mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 })),
      },
      pmPlanApi: {
        list: vi.fn().mockResolvedValue([{ id: 'pm-1', Assigned_Tech: 'ช่างสมชาย', updated_at: 'V1' }]),
        updateCas: vi.fn().mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 })),
      },
    })
    expect(t.warning).toHaveBeenCalledWith(
      'อัปเดตชื่อช่างในใบงานบางรายการไม่สำเร็จ',
      expect.stringContaining('ใบเบิกเข็ม')
    )
    expect(t.warning).toHaveBeenCalledWith(
      'อัปเดตชื่อช่างในใบงานบางรายการไม่สำเร็จ',
      expect.stringContaining('แผน PM')
    )
  })

  it('A14 round5: blocks non-admin from renaming a technician to prevent cross-table drift', async () => {
    const t = toast()
    const updateMock = vi.fn()
    await saveTech({
      techForm: { Name: 'ช่างชื่อใหม่', Technician_ID: 'T1' },
      editingTechId: 'T1',
      technicians: [{ id: 'T1', Technician_ID: 'T1', Name: 'ช่างชื่อเดิม' }],
      saveTechFn: { update: updateMock },
      setTechnicians: vi.fn(),
      setTechModalOpen: vi.fn(),
      reloadFn: vi.fn(),
      toast: t,
      user: { role: 'supervisor', username: 'sup1' },
    })
    expect(updateMock).not.toHaveBeenCalled()
    expect(t.warning).toHaveBeenCalledWith(
      'เฉพาะ Admin เท่านั้นที่เปลี่ยนชื่อช่างได้',
      expect.any(String)
    )
  })
})
