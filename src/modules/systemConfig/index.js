/**
 * System Configuration Module
 *
 * Public interface for system configuration repository and entity seams.
 *
 * TextileOps Architecture: Deep Module Entry Point
 */

export {
  getSystemConfig,
  saveSystemConfig,
  saveSystemConfigVersioned,
  deleteSystemConfig,
} from './systemConfigRepository'
