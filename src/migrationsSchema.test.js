import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'migrations')
const orderedSql = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => `-- ${name}\n${fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf-8')}`)
  .join('\n')

describe('migrations schema ordering', () => {
  it('creates center_checks before 0004 backfills it', () => {
    const createIndex = orderedSql.search(/CREATE TABLE IF NOT EXISTS\s+["']?center_checks/i)
    const updateIndex = orderedSql.search(/UPDATE\s+["']?center_checks/i)
    expect(createIndex).toBeGreaterThanOrEqual(0)
    expect(updateIndex).toBeGreaterThan(createIndex)
  })

  it('0003 covers the columns the CenterCheck client reads and writes', () => {
    const create = orderedSql.match(/CREATE TABLE IF NOT EXISTS\s+["']?center_checks[\s\S]*?\);/i)?.[0] || ''
    for (const column of [
      'doc_no', 'doc_date', 'type', 'mc', 'serial', 'location', 'mechanic',
      'needle_cond', 'needle_arr', 'needle_images', 'items', 'greasing',
      'oil_change', 'belt_tape1', 'belt_tape5', 'timestamp', 'id',
      'created_at', 'updated_at',
    ]) {
      expect(create, `center_checks must define ${column}`).toMatch(new RegExp(`\\b${column}\\b`, 'i'))
    }
  })

  it('adds cylinders.Last_Check_Date used by the inspection sync', () => {
    expect(orderedSql).toMatch(
      /ALTER TABLE\s+["']?cylinders["']?\s+ADD COLUMN\s+["']?Last_Check_Date/i
    )
  })

  it('numeric 4-digit migration prefixes are unique', () => {
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .sort()
    const byPrefix = new Map()
    for (const fileName of files) {
      const match = fileName.match(/^(\d{4})_/)
      if (!match) continue
      const prefix = match[1]
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, [])
      byPrefix.get(prefix).push(fileName)
    }
    const duplicates = [...byPrefix.entries()].filter(([, names]) => names.length > 1)
    expect(duplicates).toEqual([])
  })

  it('0014_technician_locks is additive, ordered after the previous migration, and defines the lock schema', () => {
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .sort()
    const fileName = '0014_technician_locks.sql'
    expect(files).toContain(fileName)
    const fileIndex = files.indexOf(fileName)
    expect(fileIndex).toBeGreaterThan(0)

    const previousMarker = `-- ${files[fileIndex - 1]}\n`
    const currentMarker = `-- ${fileName}\n`
    const previousIndex = orderedSql.indexOf(previousMarker)
    const currentIndex = orderedSql.indexOf(currentMarker)
    expect(previousIndex).toBeGreaterThanOrEqual(0)
    expect(currentIndex).toBeGreaterThan(previousIndex)

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, fileName), 'utf-8')
    expect(sql).not.toMatch(/\bALTER\s+TABLE\b/i)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS\s+["']?technician_locks["']?/i)
    const create =
      sql.match(/CREATE TABLE IF NOT EXISTS\s+["']?technician_locks["']?[\s\S]*?\);/i)?.[0] || ''
    for (const column of [
      'tech_key', 'tech_name', 'holder_type', 'holder_id', 'holder_label',
      'lease_id', 'state', 'acquired_at', 'updated_at', 'expires_at',
    ]) {
      expect(create, `technician_locks must define ${column}`).toMatch(
        new RegExp(`\\b${column}\\b`, 'i')
      )
    }
    expect(create).toMatch(/tech_key\s+TEXT\s+PRIMARY KEY/i)
    expect(create).toMatch(/state\s+TEXT\s+NOT\s+NULL[\s\S]*'pending'[\s\S]*'committed'/i)
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS\s+["']?idx_technician_locks_holder["']?\s+ON\s+["']?technician_locks["']?\s*\(\s*holder_type\s*,\s*holder_id\s*\)/i
    )
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS\s+["']?idx_technician_locks_lease["']?\s+ON\s+["']?technician_locks["']?\s*\(\s*lease_id\s*\)/i
    )
  })
})
