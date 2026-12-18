import { describe, expect, it, vi } from 'vitest'
import { onRequestPost as appendAuditLog } from './audit-log.js'
import { createAuthToken } from '../_auth.js'

const ENV = { AUTH_SECRET: 'audit-append-test-secret' }

function makeDb(role, { failChangeLog = false } = {}) {
  const statements = []
  const db = {
    prepare: (sql) => {
      const record = { sql, args: [] }
      statements.push(record)
      const respond = {
        bind: (...args) => {
          record.args = args
          return respond
        },
        first: async () => {
          if (sql.includes('FROM users WHERE id = ?')) {
            return { role, status: 'active', permissions: {}, token_version: 0, tokens_revoked_before: 0 }
          }
          return null
        },
        run: async () => {
          if (failChangeLog && sql.includes('_d1_change_log')) {
            throw new Error('change log down')
          }
          return { meta: { changes: 1 } }
        },
        all: async () => ({ results: [] }),
      }
      return respond
    },
    batch: async () => [],
  }
  return { db, statements }
}

async function postAppend(db, role, payload, { username = 'tech1', uid = 'u-1' } = {}) {
  const token = await createAuthToken(ENV, { uid, username, role, ver: 0 })
  return appendAuditLog({
    request: new Request('https://test/api/d1/audit-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    }),
    env: { ...ENV, DB: db },
  })
}

describe('audit log append endpoint for non-admin detailed entries', () => {
  it('allows a non-admin to append an audit entry and derives the actor from the token', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', {
      Module: 'PM',
      ActionType: 'CHECK_PLAN',
      RecordID: 'MC-01',
      FieldName: 'CenterCheck',
      OldValue: '{"Last_PM_Date":"old"}',
      NewValue: '{"Last_PM_Date":"new"}',
      Comment: 'detailed check plan entry',
      User: 'Administrator',
      id: 'forged-id',
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.error).toBeNull()
    expect(json.data.User).toBe('tech1')
    expect(json.data.id).not.toBe('forged-id')
    const insert = statements.find((s) => s.sql.startsWith('INSERT INTO auditlogs'))
    expect(insert).toBeTruthy()
    expect(insert.args[1]).toBe('PM')
    expect(insert.args[2]).toBe('CHECK_PLAN')
    expect(insert.args[3]).toBe('MC-01')
    expect(insert.args[7]).toBe('tech1')
    expect(insert.args[8]).toBe('detailed check plan entry')
  })

  it('rejects viewer accounts', async () => {
    const { db, statements } = makeDb('viewer')
    const res = await postAppend(db, 'viewer', { Module: 'PM', ActionType: 'CHECK_PLAN' })

    expect(res.status).toBe(403)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
  })

  it('rejects payloads without Module or ActionType', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', { Module: '', ActionType: 'CHECK_PLAN' })

    expect(res.status).toBe(400)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
  })

  it('rejects non-string field values instead of storing forged objects', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', {
      Module: 'PM',
      ActionType: 'CHECK_PLAN',
      OldValue: { forged: true },
    })

    expect(res.status).toBe(400)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
  })

  it('rejects arbitrary Module/ActionType entries outside the client detail allowlist', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', {
      Module: 'WORKORDER',
      ActionType: 'DELETE',
      RecordID: 'WO-1',
      Comment: 'forged admin activity',
    })

    expect(res.status).toBe(400)
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
    expect(statements.some((s) => s.sql.includes('_d1_change_log'))).toBe(false)
  })

  it('rejects forged ActionType/FieldName combinations for an allowed module', async () => {
    for (const payload of [
      { Module: 'PM', ActionType: 'CHECK_PLAN', FieldName: 'ForgedField' },
      { Module: 'PM', ActionType: 'DELETE', FieldName: 'CenterCheck' },
      { Module: 'CYLINDERS', ActionType: 'UPDATE', FieldName: 'SwapCylinder' },
      { Module: 'PM_NEEDLE', ActionType: 'SWAP', FieldName: 'NeedleCondition' },
    ]) {
      const { db, statements } = makeDb('technician')
      const res = await postAppend(db, 'technician', payload)
      expect(res.status).toBe(400)
      expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(false)
    }
  })

  it('allows every documented client detail entry shape', async () => {
    const payloads = [
      { Module: 'PM', ActionType: 'CHECK_PLAN', FieldName: 'CenterCheck' },
      { Module: 'PM', ActionType: 'BACKFILL_PM_LAST_DATE', FieldName: 'Last_PM_Date' },
      { Module: 'PM', ActionType: 'CREATE', FieldName: 'CREATE_PLAN' },
      { Module: 'PM', ActionType: 'UPDATE', FieldName: 'UPDATE_PLAN' },
      { Module: 'PM', ActionType: 'UPDATE', FieldName: 'LOG_PM' },
      { Module: 'PM', ActionType: 'UPDATE', FieldName: 'EDIT_PLAN' },
      { Module: 'PM', ActionType: 'DELETE', FieldName: 'MERGE_DUPLICATE' },
      { Module: 'PM_NEEDLE', ActionType: 'CREATE', FieldName: 'NeedleCondition' },
      { Module: 'PM_NEEDLE', ActionType: 'UPDATE', FieldName: 'NeedleCondition' },
      { Module: 'CYLINDERS', ActionType: 'UPDATE', FieldName: 'MachineChange' },
      { Module: 'CYLINDERS', ActionType: 'UPDATE', FieldName: 'CylinderUpdate' },
      { Module: 'CYLINDERS', ActionType: 'SWAP', FieldName: 'SwapCylinder' },
    ]
    for (const payload of payloads) {
      const { db } = makeDb('technician')
      const res = await postAppend(db, 'technician', payload)
      expect(res.status).toBe(200)
    }
  })

  it('writes a realtime _d1_change_log INSERT event for appended audit rows', async () => {
    const { db, statements } = makeDb('technician')
    const res = await postAppend(db, 'technician', {
      Module: 'CYLINDERS',
      ActionType: 'SWAP',
      FieldName: 'SwapCylinder',
      RecordID: 'A <-> B',
      OldValue: '{"x":1}',
      NewValue: '{"x":2}',
      Comment: 'swap cylinders',
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    const changeLog = statements.find((s) => s.sql.startsWith('INSERT INTO _d1_change_log'))
    expect(changeLog).toBeTruthy()
    expect(changeLog.args[0]).toBe('auditlogs')
    expect(changeLog.args[1]).toBe('INSERT')
    expect(changeLog.args[2]).toBe(json.data.id)
    expect(JSON.parse(changeLog.args[3])).toMatchObject({
      id: json.data.id,
      Module: 'CYLINDERS',
      ActionType: 'SWAP',
      FieldName: 'SwapCylinder',
      User: 'tech1',
    })
  })

  it('keeps the audit append successful when the realtime change-log write fails', async () => {
    const { db, statements } = makeDb('technician', { failChangeLog: true })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const res = await postAppend(db, 'technician', {
        Module: 'PM',
        ActionType: 'CHECK_PLAN',
        FieldName: 'CenterCheck',
      })

      expect(res.status).toBe(200)
      expect(statements.some((s) => s.sql.startsWith('INSERT INTO auditlogs'))).toBe(true)
      expect(warnSpy).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })
})
