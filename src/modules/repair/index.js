/**
 * src/modules/repair/index.js
 * Public interface of the deep Repair module.
 */

export {
  normalizeRepairRecord,
  encodeRepairProblemDescription,
  buildRepairProblemDescriptionMeta,
} from './repairNormalizer'

export {
  buildMonthlyRequestNo,
  REPAIR_PRIORITY_OPTIONS,
  REPAIR_TYPE_OPTIONS,
  priorityToWorkOrder,
} from './repairNumbers'

export {
  buildRepairWorkOrderPayload,
  durationHoursBetween,
  parseLogsArray,
  writeSyncedWorkOrder,
  WORKORDER_COLUMNS,
} from './repairWorkOrderSync'

export {
  dispatchNewRepairNotification,
  dispatchTechnicianAssignedNotification,
  dispatchRepairCompletedNotification,
} from './repairDispatcher'

export {
  createRepairRequest,
  approveRepairRequest,
  completeRepairRequest,
  updateRepairRequest,
  deleteRepairRequestCascade,
  isWorkOrderLinkedToRepair,
  mapRepairStatusToWorkOrderStatus,
  syncRepairWorkOrderRecord,
  isRepairWorkOrderSyncFailure,
  mapWorkOrderStatusToRepairStatus,
  syncWorkOrderToRepairRequest,
  WO_TO_REPAIR_STATUS_MAP,
  REPAIR_REQUEST_COLUMNS,
  sanitizeRepairRequestPayload,
} from './repairLifecycle'

export {
  FINISHED_COMPLETED_ALIASES,
  FINISHED_CANCELLED_ALIASES,
  isFinishedStatusValue,
  isCompletedStatusValue,
  isCancelledStatusValue,
  OPEN_REPAIR_STATUSES,
  createClientEntryId,
  isOpenRepairStatus,
  canonicalizeTimelineStatus,
  STATUS_DISPLAY_META,
  stripStatusHistTag,
  stripDailyLogsTag,
  stripWoMetaTag,
  extractDailyLogsFromTag,
  encodeDailyLogsIntoWorkOrderComment,
  parseStatusHistory,
  parseWoMeta,
  encodeStatusHistoryIntoWorkOrderComment,
  encodeWoMetaIntoWorkOrderComment,
  appendStatusHistoryEntry,
  formatShortDurationThai,
  computeStatusDurations,
  formatStatusDurationsText,
} from './statusHistory'
