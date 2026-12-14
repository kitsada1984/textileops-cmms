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
})
