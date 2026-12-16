/**
 * Document Context Hydration & Cross-Entity Resolution
 *
 * Provides pure resolution and matching of cross-table entities required by PDF generators.
 * When explicit arrays are passed in `context`, they are used directly with zero ambient storage access.
 * If omitted, it falls back gracefully to `documentStorageFallback`.
 *
 * TextileOps Architecture: Deep Module / Context Hydration Seam
 */

import { getCachedTable } from './documentStorageFallback'

/**
 * Resolves cylinders collection from explicit context or fallback adapter
 * @param {Object} [context]
 * @returns {Array}
 */
export function resolveCylinders(context = {}) {
  return Array.isArray(context?.cylinders) ? context.cylinders : getCachedTable('cylinders')
}

/**
 * Resolves machines collection from explicit context or fallback adapter
 * @param {Object} [context]
 * @returns {Array}
 */
export function resolveMachines(context = {}) {
  return Array.isArray(context?.machines) ? context.machines : getCachedTable('machines')
}

/**
 * Resolves center checks collection from explicit context or fallback adapter
 * @param {Object} [context]
 * @returns {Array}
 */
export function resolveCenterChecks(context = {}) {
  return Array.isArray(context?.centerChecks) ? context.centerChecks : getCachedTable('center_checks')
}

/**
 * Resolves needle conditions collection from explicit context or fallback adapter
 * @param {Object} [context]
 * @returns {Array}
 */
export function resolveNeedleConditions(context = {}) {
  return Array.isArray(context?.needleConditions) ? context.needleConditions : getCachedTable('needle_conditions')
}

/**
 * Resolves repair requests collection from explicit context or fallback adapter
 * @param {Object} [context]
 * @returns {Array}
 */
export function resolveRepairRequests(context = {}) {
  return Array.isArray(context?.repairRequests) ? context.repairRequests : getCachedTable('repair_requests')
}

/**
 * Finds matching cylinder for a given machine record
 * @param {Object} mc
 * @param {Array} cylinders
 * @returns {Object|undefined}
 */
export function findMachineCylinderMatch(mc = {}, cylinders = []) {
  if (!mc || !Array.isArray(cylinders)) return undefined
  return (
    (mc.Serial_NEW && cylinders.find((c) => c.Serial_NOW === mc.Serial_NEW)) ||
    (mc.Serial_NOW && cylinders.find((c) => c.Serial_NOW === mc.Serial_NOW)) ||
    (mc.Mc && cylinders.find((c) => c.NewMC === mc.Mc)) ||
    (mc.Serial_NEW && cylinders.find((c) => c.Serial_OLD === mc.Serial_NEW)) ||
    (mc.Serial_NOW && cylinders.find((c) => c.Serial_OLD === mc.Serial_NOW)) ||
    (mc.Mc && cylinders.find((c) => c.OLDMC === mc.Mc)) ||
    undefined
  )
}

/**
 * Finds matching machine for a given cylinder record
 * @param {Object} cyl
 * @param {Array} machines
 * @returns {Object|undefined}
 */
export function findCylinderMachineMatch(cyl = {}, machines = []) {
  if (!cyl || !Array.isArray(machines)) return undefined
  return (
    (cyl.Serial_NOW && machines.find((m) => m.Serial_NEW === cyl.Serial_NOW || m.Serial_NOW === cyl.Serial_NOW)) ||
    (cyl.NewMC && machines.find((m) => m.Mc === cyl.NewMC)) ||
    (cyl.OLDMC && machines.find((m) => m.Mc === cyl.OLDMC)) ||
    undefined
  )
}

/**
 * Resolves full document context for a given entity type
 * @param {string} docType - 'machine' | 'cylinder' | 'workorder' | 'repair' | 'centercheck' | 'pmplan' | 'needle'
 * @param {Object} record - Main entity record
 * @param {Object} [context] - In-scope explicit collections
 * @returns {Object} Hydrated context object
 */
export function resolveDocumentContext(docType, record, context = {}) {
  return {
    cylinders: resolveCylinders(context),
    machines: resolveMachines(context),
    centerChecks: resolveCenterChecks(context),
    needleConditions: resolveNeedleConditions(context),
    repairRequests: resolveRepairRequests(context),
  }
}
