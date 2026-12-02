import { describe, it, expect } from 'vitest'
import {
  isPrivilegedStaff,
  extractUserIdentifiers,
  isUserAssignedTechnician,
  canUserCompleteJob,
  getCompletionPermissionNotice,
} from './workOrderPermissions'

describe('workOrderPermissions', () => {
  describe('isPrivilegedStaff', () => {
    it('returns true for admin role regardless of casing', () => {
      expect(isPrivilegedStaff({ role: 'admin' })).toBe(true)
      expect(isPrivilegedStaff({ role: 'ADMIN' })).toBe(true)
      expect(isPrivilegedStaff({ role: ' Admin ' })).toBe(true)
    })

    it('returns true for supervisor role and aliases', () => {
      expect(isPrivilegedStaff({ role: 'supervisor' })).toBe(true)
      expect(isPrivilegedStaff({ role: 'SUPERVISOR' })).toBe(true)
      expect(isPrivilegedStaff({ role: 'head_tech' })).toBe(true)
      expect(isPrivilegedStaff({ role: 'หัวหน้าช่าง' })).toBe(true)
    })

    it('returns false for technician, viewer, or missing role', () => {
      expect(isPrivilegedStaff({ role: 'technician' })).toBe(false)
      expect(isPrivilegedStaff({ role: 'viewer' })).toBe(false)
      expect(isPrivilegedStaff({ role: 'user' })).toBe(false)
      expect(isPrivilegedStaff({})).toBe(false)
      expect(isPrivilegedStaff(null)).toBe(false)
    })
  })

  describe('extractUserIdentifiers', () => {
    it('extracts lowercased, trimmed unique tokens from user fields', () => {
      const user = {
        full_name: 'Somchai Jaidee',
        username: 'somchai_j',
        line_display_name: 'Somchai (กะดึก)',
      }
      const ids = extractUserIdentifiers(user)
      expect(ids).toContain('somchai jaidee')
      expect(ids).toContain('somchai_j')
      expect(ids).toContain('somchai (กะดึก)')
    })

    it('handles empty or missing user object gracefully', () => {
      expect(extractUserIdentifiers(null)).toEqual([])
      expect(extractUserIdentifiers({})).toEqual([])
    })
  })

  describe('isUserAssignedTechnician', () => {
    it('matches when user full_name matches assigned technician in Technicians field', () => {
      const job = { Technicians: 'สมชาย, กริช, ประพัฒน์' }
      const user = { role: 'technician', full_name: 'กริช' }
      expect(isUserAssignedTechnician(job, user)).toBe(true)
    })

    it('matches when user username or nickname is part of the assigned name', () => {
      const job = { Technicians: 'กริช (Kitsada)' }
      const user = { role: 'technician', username: 'kitsada' }
      expect(isUserAssignedTechnician(job, user)).toBe(true)
    })

    it('matches repair request technician_name field', () => {
      const req = { technician_name: 'ช่างสมชาย' }
      const user = { role: 'technician', full_name: 'สมชาย' }
      expect(isUserAssignedTechnician(req, user)).toBe(true)
    })

    it('returns false when technician is not in the assigned list', () => {
      const job = { Technicians: 'สมชาย, กริช' }
      const user = { role: 'technician', full_name: 'วิชัย' }
      expect(isUserAssignedTechnician(job, user)).toBe(false)
    })

    it('returns false when job has no assigned technicians', () => {
      expect(isUserAssignedTechnician({ Technicians: '' }, { full_name: 'กริช' })).toBe(false)
      expect(isUserAssignedTechnician({ Technicians: '-' }, { full_name: 'กริช' })).toBe(false)
      expect(isUserAssignedTechnician({ Technicians: 'ยังไม่มอบหมาย' }, { full_name: 'กริช' })).toBe(false)
    })
  })

  describe('canUserCompleteJob', () => {
    const assignedJob = {
      Job_ID: 'JOB-001',
      MC: 'MC-01',
      Technicians: 'สมชาย, กริช',
    }

    const unassignedJob = {
      Job_ID: 'JOB-002',
      MC: 'MC-02',
      Technicians: '',
    }

    it('allows Admin to complete any job, even unassigned', () => {
      const admin = { role: 'admin', username: 'admin_user' }
      expect(canUserCompleteJob(assignedJob, admin)).toBe(true)
      expect(canUserCompleteJob(unassignedJob, admin)).toBe(true)
    })

    it('allows Supervisor to complete any job, even unassigned', () => {
      const sup = { role: 'supervisor', username: 'sup_user' }
      expect(canUserCompleteJob(assignedJob, sup)).toBe(true)
      expect(canUserCompleteJob(unassignedJob, sup)).toBe(true)
    })

    it('allows assigned technician to complete the job', () => {
      const techSomchai = { role: 'technician', full_name: 'สมชาย' }
      const techKrit = { role: 'technician', full_name: 'กริช' }
      expect(canUserCompleteJob(assignedJob, techSomchai)).toBe(true)
      expect(canUserCompleteJob(assignedJob, techKrit)).toBe(true)
    })

    it('blocks unassigned technician from completing the job', () => {
      const otherTech = { role: 'technician', full_name: 'สุชาติ' }
      expect(canUserCompleteJob(assignedJob, otherTech)).toBe(false)
      expect(canUserCompleteJob(unassignedJob, otherTech)).toBe(false)
    })

    it('blocks viewer and standard user from completing the job', () => {
      const viewer = { role: 'viewer', full_name: 'สมชาย' }
      const plainUser = { role: 'user', full_name: 'คนทั่วไป' }
      const partialTech = { role: 'technician', full_name: 'สม' }
      expect(canUserCompleteJob(assignedJob, viewer)).toBe(false)
      expect(canUserCompleteJob(assignedJob, plainUser)).toBe(false)
      expect(canUserCompleteJob(assignedJob, partialTech)).toBe(false)
    })

    it('returns false for null or undefined user', () => {
      expect(canUserCompleteJob(assignedJob, null)).toBe(false)
      expect(canUserCompleteJob(assignedJob, undefined)).toBe(false)
    })
  })

  describe('getCompletionPermissionNotice', () => {
    it('returns empty string if user can complete the job', () => {
      const job = { Technicians: 'กริช' }
      const user = { role: 'technician', full_name: 'กริช' }
      expect(getCompletionPermissionNotice(job, user)).toBe('')
    })

    it('returns explanatory Thai message if user is unauthorized', () => {
      const job = { Technicians: 'กริช, สมชาย' }
      const user = { role: 'technician', full_name: 'สุชาติ' }
      const notice = getCompletionPermissionNotice(job, user)
      expect(notice).toContain('เฉพาะช่างที่ได้รับมอบหมาย')
      expect(notice).toContain('กริช, สมชาย')
      expect(notice).toContain('หัวหน้าช่าง (Supervisor)')
      expect(notice).toContain('Admin')
    })
  })
})
