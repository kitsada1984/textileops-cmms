// src/api/d1Client.js
// Supabase-compatible client adapter for Cloudflare D1 + Realtime SSE
import { checkLoopGuard } from '../utils/loopGuard'

const AUTH_TOKEN_KEY = 'textileops_auth_token'

export function buildD1LoopGuardKey(action, table, filters = [], data = null) {
  const base = `d1:${action}:${table}`
  if (String(table || '').toLowerCase() !== 'appconfigs') return base
  const keyFilter = Array.isArray(filters)
    ? filters.find((f) => String(f?.column || '').toLowerCase() === 'key' && String(f?.op || 'eq').toLowerCase() === 'eq' && f?.value)
    : null
  const dataKey = !Array.isArray(data) && data && typeof data === 'object' ? data.key : null
  const configKey = String(keyFilter?.value || dataKey || '').trim()
  return configKey ? `${base}:${configKey}` : base
}

export function getAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token)
    else localStorage.removeItem(AUTH_TOKEN_KEY)
  } catch {}
}

function authHeaders(extra = {}) {
  const token = getAuthToken()
  return token ? { Authorization: `Bearer ${token}`, ...extra } : { ...extra }
}

function buildEmptySelectResult(selectOptions) {
  return { data: selectOptions?.count ? null : [], count: selectOptions?.count === 'exact' ? 0 : null, error: null }
}

async function executeCountQuery(apiUrl, headers, payload) {
  const res = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  })
  if (!res.ok) {
    const { error } = await parseErrorBody(res)
    return { data: null, count: null, error }
  }
  const result = await res.json()
  if (result.error) {
    return { data: null, count: null, error: { message: result.error } }
  }
  return { data: null, count: result.count ?? 0, error: null }
}

async function parseErrorBody(res) {
  let errMsg = `${res.status} ${res.statusText}`
  const headerRetry = Number(res.headers?.get?.('Retry-After')) || 0
  let retryAfter = headerRetry
  try {
    const errJson = await res.json()
    if (errJson?.error) errMsg = errJson.error
    retryAfter = Number(errJson?.retry_after ?? headerRetry) || 0
  } catch {}
  return { data: null, error: { message: errMsg, status: res.status, retryAfter } }
}

function normalizeSingleResult(data, isSingle) {
  if (isSingle) {
    if (Array.isArray(data)) {
      data = data.length > 0 ? data[0] : null
    }
    // Non-array mutation result (object) passes through unchanged
  }
  return data
}

function broadcastMutation(table, action, data) {
  // Broadcast mutation to same-browser tabs for 0ms multi-tab sync
  if (['insert', 'update', 'delete', 'upsert'].includes(action)) {
    try {
      if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('txops_d1_realtime')
        bc.postMessage({
          table,
          eventType: action.toUpperCase(),
          recordId: Array.isArray(data) ? data[0]?.id : data?.id,
          new: Array.isArray(data) ? data[0] : data,
          time: Date.now()
        })
        bc.close()
      }
    } catch {}
  }
}

class D1QueryBuilder {
  constructor(table, client) {
    this.table = table
    this.client = client
    this.action = 'select'
    this.selectColumns = '*'
    this.selectOptions = {}
    this.filters = []
    this.orderClause = null
    this.limitCount = null
    this.offsetCount = null
    this.mutationData = null
    this.mutationOptions = null
    this.onConflictCol = null
    this.isSingle = false
    this.emptyResult = false
  }

  select(columns = '*', options = {}) {
    // .select() after a mutation keeps the mutation action (server uses RETURNING *)
    if (this.action === 'select') {
      this.selectColumns = columns
      this.selectOptions = options || {}
    }
    return this
  }

  insert(data, options = null) {
    this.action = 'insert'
    this.mutationData = data
    this.mutationOptions = options || null
    return this
  }

  update(data, options = null) {
    this.action = 'update'
    this.mutationData = data
    this.mutationOptions = options || null
    return this
  }

  delete() {
    this.action = 'delete'
    return this
  }

  upsert(data, options = {}) {
    this.action = 'upsert'
    this.mutationData = data
    this.onConflictCol = options.onConflict || 'id'
    return this
  }

  eq(column, value) {
    this.filters.push({ column, op: 'eq', value })
    return this
  }

  neq(column, value) {
    this.filters.push({ column, op: 'neq', value })
    return this
  }

  gt(column, value) {
    this.filters.push({ column, op: 'gt', value })
    return this
  }

  gte(column, value) {
    this.filters.push({ column, op: 'gte', value })
    return this
  }

  lt(column, value) {
    this.filters.push({ column, op: 'lt', value })
    return this
  }

  lte(column, value) {
    this.filters.push({ column, op: 'lte', value })
    return this
  }

  like(column, value) {
    this.filters.push({ column, op: 'like', value })
    return this
  }

  ilike(column, value) {
    this.filters.push({ column, op: 'ilike', value })
    return this
  }

  in(column, values) {
    if (Array.isArray(values) && values.length === 0) {
      // Empty IN() matches nothing
      this.emptyResult = true
    }
    this.filters.push({ column, op: 'in', value: values })
    return this
  }

  is(column, value) {
    this.filters.push({ column, op: 'is', value })
    return this
  }

  match(obj = {}) {
    for (const [k, v] of Object.entries(obj)) {
      this.filters.push({ column: k, op: 'eq', value: v })
    }
    return this
  }

  order(column, { ascending = true } = {}) {
    this.orderClause = { column, ascending }
    return this
  }

  limit(count) {
    this.limitCount = count
    return this
  }

  range(from, to) {
    this.offsetCount = from
    this.limitCount = to - from + 1
    return this
  }

  single() {
    this.isSingle = true
    this.singleStrict = true
    return this
  }

  maybeSingle() {
    this.isSingle = true
    this.singleStrict = false
    return this
  }

  async execute() {
    if (this.emptyResult && this.action === 'select') {
      if (this.singleStrict) {
        return {
          data: null,
          error: {
            code: 'PGRST116',
            status: 404,
            message: 'JSON object requested, multiple (or no) rows returned',
          },
        }
      }
      return buildEmptySelectResult(this.selectOptions)
    }

    try {
      const payload = {
        table: this.table,
        action: this.action,
        select: this.selectColumns,
        filters: this.filters,
        order: this.orderClause,
        limit: this.limitCount,
        offset: this.offsetCount,
        data: this.mutationData,
        onConflict: this.onConflictCol,
        ...(this.mutationOptions?.skipNotification ? { skipNotification: true } : {}),
      }

      const guardMode = this.action === 'select' ? 'read' : 'write'
      const guardResult = checkLoopGuard(
        buildD1LoopGuardKey(this.action, this.table, this.filters, this.mutationData),
        guardMode
      )
      if (!guardResult.allowed) {
        return { data: null, error: { message: guardResult.message, code: guardResult.code } }
      }

      // Supabase-style head count: only the number of rows is needed
      if (this.action === 'select' && this.selectOptions?.count === 'exact') {
        payload.action = 'count'
        return executeCountQuery(this.client.apiUrl, authHeaders({ 'Content-Type': 'application/json' }), payload)
      }

      const res = await fetch(this.client.apiUrl, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload)
      })

      if (!res.ok) {
        return parseErrorBody(res)
      }

      const result = await res.json()
      if (result.error) {
        return { data: null, error: { message: result.error } }
      }

      // Match PostgREST: `.single()` on a SELECT requires exactly one row,
      // `.maybeSingle()` returns null. Without this, every isMissingRowError
      // guard is dead on D1 while it still works on Supabase.
      if (this.singleStrict && this.action === 'select' && Array.isArray(result.data) && result.data.length !== 1) {
        return {
          data: null,
          error: {
            code: 'PGRST116',
            status: 404,
            message: 'JSON object requested, multiple (or no) rows returned',
          },
        }
      }

      let data = normalizeSingleResult(result.data, this.isSingle)

      broadcastMutation(this.table, this.action, data)

      return { data, error: null }
    } catch (err) {
      return { data: null, error: { message: err.message } }
    }
  }

  // Makes query builder awaitable like Supabase
  then(onFulfilled, onRejected) {
    return this.execute().then(onFulfilled, onRejected)
  }
}

class D1RealtimeChannel {
  constructor(name, client) {
    this.name = name
    this.client = client
    this.eventSource = null
    this.listeners = []
    this.pollInterval = null
    this.lastEventId = 0
    this.isSubscribed = false
    this.bc = null
  }

  on(type, filter, callback) {
    // Mimics: .on('postgres_changes', { event: '*', schema: 'public', table: 'machines' }, callback)
    const table = filter?.table || '*'
    const event = filter?.event || '*'
    this.listeners.push({ type, table, event, callback })
    return this
  }

  subscribe(statusCallback) {
    const isBrowser = typeof window !== 'undefined'
    if (!isBrowser) return this

    this.statusCallback = statusCallback

    if (this.isSubscribed && (this.eventSource || this.pollInterval)) {
      if (statusCallback) statusCallback('SUBSCRIBED')
      return this
    }
    this.isSubscribed = true

    // Quota Saver: Auto-suspend realtime stream when tab is hidden/minimized
    if (typeof document !== 'undefined' && !this._visibilityHandler) {
      this._visibilityHandler = () => {
        if (document.visibilityState === 'hidden') {
          this._suspendStream()
          if (this.statusCallback) this.statusCallback('PAUSED_IDLE')
        } else if (document.visibilityState === 'visible' && this.isSubscribed) {
          this._resumeStream()
        }
      }
      document.addEventListener('visibilitychange', this._visibilityHandler)
    }

    // Multi-tab listener for 0ms same-device sync
    if (typeof BroadcastChannel !== 'undefined' && !this.bc) {
      try {
        this.bc = new BroadcastChannel('txops_d1_realtime')
        this.bc.onmessage = (e) => {
          if (e?.data?.table && e?.data?.eventType) {
            this._notifyListeners(e.data)
          }
        }
      } catch {}
    }

    this._connectSSE(statusCallback)
    return this
  }

  _connectSSE(statusCallback) {
    const cb = statusCallback || this.statusCallback
    const token = getAuthToken()
    this._lastAuthToken = token
    this._authRejected = false
    const streamUrl = `${this.client.realtimeUrl}?stream=true&since_id=${this.lastEventId}${token ? `&token=${encodeURIComponent(token)}` : ''}`

    if (typeof EventSource !== 'undefined') {
      try {
        this.eventSource = new EventSource(streamUrl)

        this.eventSource.addEventListener('connected', (e) => {
          // Stop any polling fallback once SSE is (re)established
          this._stopPolling()
          // Start from the server's current max_id on a fresh connection
          try {
            const info = JSON.parse(e.data)
            if (info?.max_id && this.lastEventId <= 0) {
              this.lastEventId = info.max_id
            }
          } catch {}
          if (cb) cb('SUBSCRIBED')
        })

        this.eventSource.addEventListener('change', (e) => {
          try {
            const payload = JSON.parse(e.data)
            this.lastEventId = Math.max(this.lastEventId, payload.id || 0)
            this._notifyListeners(payload)
          } catch (err) {
            console.error('Failed parsing realtime event:', err)
          }
        })

        this.eventSource.onerror = () => {
          // EventSource auto-reconnects; only fall back to polling when it gives up
          if (this.eventSource && this.eventSource.readyState === EventSource.CLOSED) {
            this.eventSource = null
            this._startPolling()
          }
        }
      } catch {
        this._startPolling()
      }
    } else {
      this._startPolling()
    }
  }

  _suspendStream() {
    if (this.eventSource) {
      this.eventSource.close()
      this.eventSource = null
    }
    this._stopPolling()
  }

  _resumeStream() {
    if (!this.isSubscribed || this.eventSource || this.pollInterval) return
    if (this._authRejected && getAuthToken() === this._lastAuthToken) return
    this._connectSSE(this.statusCallback)
  }

  _startPolling() {
    if (this.pollInterval) return
    if (this._authRejected && getAuthToken() === this._lastAuthToken) return
    this.pollInterval = setInterval(async () => {
      if (!this.isSubscribed || this._pollInFlight) return
      this._pollInFlight = true
      try {
        const res = await fetch(`${this.client.realtimeUrl}?since_id=${this.lastEventId}`, {
          headers: authHeaders()
        })
        if (!this.isSubscribed) return
        if (res.status === 401 || res.status === 403) {
          this._authRejected = true
          this._lastAuthToken = getAuthToken()
          this._stopPolling()
          if (this.statusCallback) this.statusCallback('UNAUTHORIZED')
          return
        }
        if (res.ok) {
          const json = await res.json()
          if (!this.isSubscribed) return
          if (typeof json.last_id === 'number' || (json.last_id !== undefined && json.last_id !== null)) {
            const parsedLastId = Number(json.last_id)
            if (Number.isFinite(parsedLastId)) {
              this.lastEventId = Math.max(this.lastEventId, parsedLastId)
            }
          }
          if (Array.isArray(json.events) && json.events.length > 0) {
            for (const ev of json.events) {
              this.lastEventId = Math.max(this.lastEventId, ev.id || 0)
              this._notifyListeners(ev)
            }
          }
        }
      } catch {}
      finally {
        this._pollInFlight = false
      }
    }, 2000)
  }

  _stopPolling() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval)
      this.pollInterval = null
    }
  }

  _notifyListeners(payload) {
    for (const listener of this.listeners) {
      if (listener.table === '*' || listener.table === payload.table) {
        if (listener.event === '*' || listener.event.toUpperCase() === payload.eventType.toUpperCase()) {
          listener.callback({
            eventType: payload.eventType,
            new: payload.new,
            old: payload.old || null,
            table: payload.table
          })
        }
      }
    }
  }

  unsubscribe() {
    this.isSubscribed = false
    if (typeof document !== 'undefined' && this._visibilityHandler) {
      document.removeEventListener('visibilitychange', this._visibilityHandler)
      this._visibilityHandler = null
    }
    if (this.eventSource) {
      this.eventSource.close()
      this.eventSource = null
    }
    if (this.bc) {
      try { this.bc.close() } catch {}
      this.bc = null
    }
    this._stopPolling()
    this.listeners = []
    this.client?.channels?.delete(this.name)
  }
}

export class D1Client {
  constructor(options = {}) {
    this.apiUrl = options.apiUrl || '/api/d1/query'
    this.realtimeUrl = options.realtimeUrl || '/api/d1/realtime'
    this.channels = new Map()
  }

  from(table) {
    return new D1QueryBuilder(table, this)
  }

  channel(name) {
    if (!this.channels.has(name)) {
      this.channels.set(name, new D1RealtimeChannel(name, this))
    }
    return this.channels.get(name)
  }

  removeChannel(channel) {
    if (channel) {
      channel.unsubscribe()
      this.channels.delete(channel.name)
    }
  }
}

export const createD1Client = (options) => new D1Client(options)
export const d1 = new D1Client()
export default d1
