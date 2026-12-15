/**
 * Cylinder - Machine Import Utility
 *
 * Pure domain logic to filter machines not yet present in cylinders
 * (keyed by Serial_OLD) and map machine specs to cylinder form state.
 */

/**
 * Normalizes machine code (removes whitespace/hyphens, lowercases) for fuzzy matching.
 * @param {string} mc
 * @returns {string}
 */
export function normalizeMcKey(mc = '') {
  return String(mc || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
}

/**
 * Normalizes serial number (trims and lowercases).
 * @param {string} serial
 * @returns {string}
 */
export function normalizeSerialKey(serial = '') {
  return String(serial || '').trim().toLowerCase()
}

/**
 * Filters machines that have Serial_OLD and do not yet exist in cylinders (by Serial_OLD).
 *
 * @param {Array} machines - List of machine records
 * @param {Array} cylinders - List of cylinder records
 * @returns {Array} List of machines eligible for cylinder creation
 */
export function getUnlinkedMachines(machines = [], cylinders = []) {
  if (!Array.isArray(machines)) return []

  const existingSerialOlds = new Set(
    (Array.isArray(cylinders) ? cylinders : [])
      .map((c) => normalizeSerialKey(c?.Serial_OLD))
      .filter(Boolean)
  )

  return machines.filter((m) => {
    const serialOld = normalizeSerialKey(m?.Serial_OLD)
    if (!serialOld) return false
    return !existingSerialOlds.has(serialOld)
  })
}

/**
 * Resolves Machine_Ref default based on machine location.
 *
 * @param {string} location
 * @returns {string} 'In-use-GMK1' | 'In-use-GMK3'
 */
export function resolveMachineRefFromLocation(location = '') {
  const loc = String(location || '').toUpperCase()
  if (loc.includes('GMK3') || loc.includes('3') || loc.includes('GK4') || loc.includes('4')) {
    return 'In-use-GMK3'
  }
  return 'In-use-GMK1'
}

/**
 * Maps machine fields to a cylinder form record.
 * Serial_NOW is intentionally left blank per user requirement for single edit.
 *
 * @param {Object} machine - Source machine record
 * @param {Object} [currentForm] - Existing form state (to preserve unmapped fields)
 * @returns {Object} Mapped cylinder form object
 */
export function mapMachineToCylinderForm(machine = {}, currentForm = {}) {
  if (!machine) return { ...currentForm }

  const location = machine.Location || currentForm.Location || ''
  const machineRef = resolveMachineRefFromLocation(location)

  return {
    ...currentForm,
    Serial_OLD: machine.Serial_OLD ? String(machine.Serial_OLD).trim() : '',
    Serial_NOW: '',
    NewMC: machine.Mc || currentForm.NewMC || '',
    Standard: machine.Standard || machine.Mc || 'Standard',
    Location: location,
    Type: machine.Type || currentForm.Type || '',
    Manufacturer: machine.Manufacturer || currentForm.Manufacturer || '',
    Diameter: machine.Diameter !== undefined && machine.Diameter !== null ? String(machine.Diameter) : (currentForm.Diameter || ''),
    Gauge: machine.Gauge !== undefined && machine.Gauge !== null ? String(machine.Gauge) : (currentForm.Gauge || ''),
    Needle: machine.Needle !== undefined && machine.Needle !== null ? String(machine.Needle) : (currentForm.Needle || ''),
    Feeder: machine.Feeder !== undefined && machine.Feeder !== null ? String(machine.Feeder) : (currentForm.Feeder || ''),
    Status_Now: 'STANDARD',
    Machine_Ref: machineRef,
  }
}

/**
 * Builds a complete cylinder payload for import, setting Serial_NOW = Serial_OLD by default.
 *
 * @param {Object} machine - Source machine record
 * @param {Object|null} [existingCylinder] - Existing cylinder record if updating
 * @returns {Object} Complete cylinder payload
 */
export function buildCylinderPayloadFromMachine(machine = {}, existingCylinder = null) {
  const serialOld = String(machine.Serial_OLD || '').trim()
  const location = machine.Location || existingCylinder?.Location || 'GK1'
  const machineRef = resolveMachineRefFromLocation(location)

  const base = existingCylinder ? { ...existingCylinder } : {
    Standard: machine.Mc || '',
    NewMC: machine.Mc || '',
    Status_Now: 'STANDARD',
    Machine_Ref: machineRef,
  }

  return {
    ...base,
    Serial_OLD: serialOld,
    Serial_NOW: existingCylinder?.Serial_NOW || serialOld,
    Location: location,
    Type: machine.Type || base.Type || '',
    Manufacturer: machine.Manufacturer || base.Manufacturer || '',
    Diameter: machine.Diameter !== undefined && machine.Diameter !== null ? String(machine.Diameter) : (base.Diameter || ''),
    Gauge: machine.Gauge !== undefined && machine.Gauge !== null ? String(machine.Gauge) : (base.Gauge || ''),
    Needle: machine.Needle !== undefined && machine.Needle !== null ? String(machine.Needle) : (base.Needle || ''),
    Feeder: machine.Feeder !== undefined && machine.Feeder !== null ? String(machine.Feeder) : (base.Feeder || ''),
    Standard: base.Standard || machine.Mc || '',
    NewMC: base.NewMC || machine.Mc || '',
    Status_Now: base.Status_Now || 'STANDARD',
    Machine_Ref: base.Machine_Ref || machineRef,
  }
}

/**
 * Analyzes machines against existing cylinders to detect items to insert or update.
 *
 * @param {Array} machines
 * @param {Array} cylinders
 * @returns {{ toInsert: Array, toUpdate: Array, alreadyLinked: Array, totalCandidates: number }}
 */
export function analyzeMachinesForCylinderImport(machines = [], cylinders = []) {
  if (!Array.isArray(machines)) {
    return { toInsert: [], toUpdate: [], alreadyLinked: [], totalCandidates: 0 }
  }

  const safeCylinders = Array.isArray(cylinders) ? cylinders : []

  // Index cylinders by normalized Serial_OLD
  const cylBySerial = new Map()
  // Index cylinders by normalized Mc (Standard & NewMC)
  const cylByMc = new Map()

  safeCylinders.forEach((c) => {
    const sOld = normalizeSerialKey(c?.Serial_OLD)
    if (sOld) cylBySerial.set(sOld, c)

    const cylStatus = String(c?.Status_Now || '').trim().toUpperCase()
    const isInactiveOrRelocated = ['SWAPPED', 'SCRAP', 'REPAIR'].includes(cylStatus)

    const std = normalizeMcKey(c?.Standard)
    if (std && !isInactiveOrRelocated && !cylByMc.has(std)) cylByMc.set(std, c)

    const newMc = normalizeMcKey(c?.NewMC)
    const isSwappedElsewhere = isInactiveOrRelocated || (std && newMc && std !== newMc)
    if (newMc && !isSwappedElsewhere && !cylByMc.has(newMc)) cylByMc.set(newMc, c)
  })

  const toInsert = []
  const toUpdate = []
  const alreadyLinked = []

  machines.forEach((m) => {
    const mSerial = normalizeSerialKey(m?.Serial_OLD)
    const mMc = normalizeMcKey(m?.Mc)

    if (!mSerial) return

    if (cylBySerial.has(mSerial)) {
      alreadyLinked.push({
        machine: m,
        cylinder: cylBySerial.get(mSerial),
      })
    } else if (mMc && cylByMc.has(mMc)) {
      const existingCylinder = cylByMc.get(mMc)
      toUpdate.push({
        id: `update-${m.id || m.Mc}`,
        machine: m,
        existingCylinder,
        action: 'UPDATE',
        payload: buildCylinderPayloadFromMachine(m, existingCylinder),
      })
    } else {
      toInsert.push({
        id: `insert-${m.id || m.Mc}`,
        machine: m,
        existingCylinder: null,
        action: 'INSERT',
        payload: buildCylinderPayloadFromMachine(m, null),
      })
    }
  })

  return {
    toInsert,
    toUpdate,
    alreadyLinked,
    totalCandidates: toInsert.length + toUpdate.length,
  }
}

/**
 * Builds user-friendly label for machine dropdown options.
 *
 * @param {Object} machine
 * @returns {string} Formatted label
 */
export function formatMachineOptionLabel(machine = {}) {
  const mc = machine.Mc || `MC-${machine.id || machine._id || '—'}`
  const serialOld = machine.Serial_OLD || '—'
  const specs = [
    machine.Type,
    machine.Diameter ? `${machine.Diameter}"` : null,
    machine.Gauge ? `${machine.Gauge}G` : null,
    machine.Location,
  ].filter(Boolean).join(' · ')

  return `${mc} · ซีเรียลเดิม: ${serialOld}${specs ? ` (${specs})` : ''}`
}
