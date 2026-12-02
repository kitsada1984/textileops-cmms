/**
 * src/modules/repair/repairDispatcher.js
 * Multi-channel notification dispatcher for Repair Request events (Telegram + LINE).
 * Executes asynchronously and non-blockingly with safe fallback to guarantee
 * business flow continuity even if notification APIs fail.
 */

import { notifySupervisor, notifyTechnician, notifyCompleted } from '../../utils/telegram'
import { notifyLineNewRepair, notifyLineTechnician, notifyLineCompleted } from '../../utils/line'

/**
 * Dispatch notification for a new repair request (Step 1).
 * SCENARIO 1 (EASY): Pushes directly to the designated technician only (0 to supervisor).
 * SCENARIO 2 (COMPLEX): Pushes directly to the supervisor only (0 to technician).
 * @param {object} record Normalized repair record
 * @param {object} cylinder Cylinder entity information
 * @param {boolean} isEasy Whether this is an easy/direct repair
 */
export async function dispatchNewRepairNotification(record, cylinder = null, isEasy = false) {
  const easy = Boolean(
    isEasy ||
    record.repair_type === 'EASY' ||
    (record.repair_type !== 'COMPLEX' && (
      record.status === 'APPROVED' ||
      (record.approved_by && String(record.approved_by).includes('งานง่าย'))
    ))
  )

  if (easy) {
    // SCENARIO 1: แจ้งซ่อมงานทั่วไป (EASY) พนักงานเลือกช่าง แจ้งซ่อมได้โดยตรง
    // ยิงเข้าช่าง: ยิงตรงเข้า LINE ส่วนตัวช่าง: 1 เป้าหมาย
    // เด็ดขาด: ไม่ยิงเข้าหัวหน้าช่างหรือกลุ่มช่าง!
    const tasks = []
    if (record.technician_name) {
      tasks.push(
        (async () => {
          try {
            await notifyTechnician(record)
          } catch (err) {
            console.warn('[RepairDispatcher] Telegram notifyTechnician (easy) error:', err)
          }
        })(),
        (async () => {
          try {
            await notifyLineTechnician(record)
          } catch (err) {
            console.warn('[RepairDispatcher] LINE notifyLineTechnician (easy) error:', err)
          }
        })()
      )
      await Promise.allSettled(tasks)
      return
    }
    // Fallback: EASY request created without an assigned technician -> notify supervisor instead of silent drop
    await Promise.allSettled([
      (async () => {
        try {
          await notifySupervisor(record, cylinder, true)
        } catch (err) {
          console.warn('[RepairDispatcher] Telegram notifySupervisor (easy fallback) error:', err)
        }
      })(),
      (async () => {
        try {
          await notifyLineNewRepair(record, cylinder, true)
        } catch (err) {
          console.warn('[RepairDispatcher] LINE notifyLineNewRepair (easy fallback) error:', err)
        }
      })(),
    ])
    return
  }

  // SCENARIO 2: แจ้งซ่อมงานยาก (COMPLEX) ขั้นที่ 1 - ยังไม่เลือกช่าง (รอหัวหน้าอนุมัติ)
  // ยิงเข้าหัวหน้าช่าง: ยิงตรงเข้า LINE ส่วนตัวหัวหน้าช่าง: 1 เป้าหมาย
  // เด็ดขาด: ไม่มียิงหาช่าง (0 รายการ)
  const tasks = [
    (async () => {
      try {
        await notifySupervisor(record, cylinder, false)
      } catch (err) {
        console.warn('[RepairDispatcher] Telegram notifySupervisor error:', err)
      }
    })(),
    (async () => {
      try {
        await notifyLineNewRepair(record, cylinder, false)
      } catch (err) {
        console.warn('[RepairDispatcher] LINE notifyLineNewRepair error:', err)
      }
    })(),
  ]

  await Promise.allSettled(tasks)
}

/**
 * Dispatch notification for technician assignment / approval (Step 2).
 * SCENARIO 3: งานยาก (COMPLEX) ขั้นที่ 2 - หัวหน้ากดอนุมัติ & มอบหมายช่าง
 * ยิงตรงเข้า LINE ส่วนตัวช่างที่ได้รับมอบหมาย: 1 เป้าหมาย
 * @param {object} record Normalized repair record
 */
export async function dispatchTechnicianAssignedNotification(record) {
  const tasks = [
    (async () => {
      try {
        await notifyTechnician(record)
      } catch (err) {
        console.warn('[RepairDispatcher] Telegram notifyTechnician error:', err)
      }
    })(),
    (async () => {
      try {
        await notifyLineTechnician(record)
      } catch (err) {
        console.warn('[RepairDispatcher] LINE notifyLineTechnician error:', err)
      }
    })(),
  ]

  await Promise.allSettled(tasks)
}

/**
 * Dispatch notification for repair completion (Step 3).
 * @param {object} record Normalized repair record
 */
export async function dispatchRepairCompletedNotification(record) {
  const tasks = [
    (async () => {
      try {
        await notifyCompleted(record)
      } catch (err) {
        console.warn('[RepairDispatcher] Telegram notifyCompleted error:', err)
      }
    })(),
    (async () => {
      try {
        await notifyLineCompleted(record)
      } catch (err) {
        console.warn('[RepairDispatcher] LINE notifyLineCompleted error:', err)
      }
    })(),
  ]

  await Promise.allSettled(tasks)
}
