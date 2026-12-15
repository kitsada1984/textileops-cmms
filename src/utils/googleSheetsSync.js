const SHEETS_SYNC_ENDPOINT = import.meta.env.VITE_SHEETS_SYNC_WEBHOOK || '/api/sheets-sync'
const AUTH_TOKEN_KEY = 'textileops_auth_token'

function authHeader() {
  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTH_TOKEN_KEY) || '' : ''
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch {
    return {}
  }
}

function normalizeValue(value) {
  if (value === null || value === undefined) return ''
  let out
  if (Array.isArray(value)) out = value.join(', ')
  else if (value instanceof Date) out = value.toISOString()
  else if (typeof value === 'object') out = JSON.stringify(value)
  else out = value
  if (typeof out === 'string' && /^[=+\-@\t\r]/.test(out)) return `'${out}`
  return out
}

function getColumnKey(col = {}) {
  return col.field || col.key || col.id || ''
}

export async function syncRowsToGoogleSheet({ sheetName, columns = [], rows = [], valueGetters = {} }) {
  const normalizedColumns = columns
    .map((col) => ({
      key: getColumnKey(col),
      label: col.label || col.header || getColumnKey(col),
    }))
    .filter((col) => col.key)

  if (!normalizedColumns.length) throw new Error('ไม่มีคอลัมน์สำหรับอัปเดต Google Sheet')

  const normalizedRows = rows.map((row) => {
    const next = {}
    normalizedColumns.forEach((col) => {
      const getter = valueGetters[col.key]
      next[col.key] = normalizeValue(typeof getter === 'function' ? getter(row) : row?.[col.key])
    })
    return next
  })

  const res = await fetch(SHEETS_SYNC_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({
      sheetName,
      columns: normalizedColumns,
      rows: normalizedRows,
    }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.error || 'อัปเดต Google Sheet ไม่สำเร็จ')
  return json
}
