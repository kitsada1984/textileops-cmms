import { useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeTables, triggerLocalTableChange } from '../api/realtimeSync'
import { reportDataLoadError, clearDataLoadError, entityLabel } from '../stores/dataLoadErrors'

function sameFieldValue(a, b) {
  if (Object.is(a, b)) return true
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b)
    } catch {
      return false
    }
  }
  return false
}

export default function useEntity(api) {
  const [data,    setData]    = useState([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState(null)
  const isMountedRef = useRef(true)
  const dataRef = useRef([])
  const loadSeqRef = useRef(0)
  const errorTokenRef = useRef({})
  const lastFiltersRef = useRef({})
  const loadRef = useRef(null)
  const entityKey =
    api?.tableName ||
    (Array.isArray(api?.realtimeTables) && api.realtimeTables.length > 0 ? api.realtimeTables[0] : '') ||
    'unknown'

  const commitData = useCallback((nextRows) => {
    const safeRows = Array.isArray(nextRows) ? nextRows : []
    dataRef.current = safeRows
    setData(safeRows)
  }, [])

  const load = useCallback(async (filtersOrOptions = {}) => {
    const reqSeq = ++loadSeqRef.current
    const isSilent = Boolean(filtersOrOptions && filtersOrOptions.silent)
    let queryFilters = filtersOrOptions
    if (isSilent && typeof filtersOrOptions === 'object') {
      const { silent, ...rest } = filtersOrOptions
      queryFilters = rest
    }

    lastFiltersRef.current = queryFilters
    if (!isSilent) setLoading(true)
    setError(null)
    try {
      const res = await api.list(queryFilters)
      if (isMountedRef.current && reqSeq === loadSeqRef.current) {
        commitData(Array.isArray(res) ? res : res.data || res.items || [])
        clearDataLoadError(entityKey, errorTokenRef.current)
      }
    } catch(e) {
      if (isMountedRef.current && reqSeq === loadSeqRef.current) {
        setError(e.message)
        // A failed read must never look like a genuinely empty list: publish it
        // to the persistent banner (with a retry that reuses the same filters).
        reportDataLoadError(entityKey, {
          token: errorTokenRef.current,
          label: entityLabel(entityKey),
          message: e?.message || String(e || ''),
          retry: () => loadRef.current?.(lastFiltersRef.current),
        })
      }
    } finally {
      if (isMountedRef.current && reqSeq === loadSeqRef.current) setLoading(false)
    }
  }, [api, commitData, entityKey])

  useEffect(() => {
    loadRef.current = load
  }, [load])

  useEffect(
    () => () => clearDataLoadError(entityKey, errorTokenRef.current),
    [entityKey]
  )

  const realtimeTables = api?.realtimeTables || (api?.tableName ? [api.tableName] : [])

  useRealtimeTables(realtimeTables, () => {
    load({ silent: true })
  }, {
    debounceMs: 250,
    enabled: Array.isArray(realtimeTables) && realtimeTables.length > 0,
    syncOnFocus: true,
  })

  useEffect(() => {
    isMountedRef.current = true
    load()
    return () => {
      isMountedRef.current = false
    }
  }, [load])

  const save = async (item, options = {}) => {
    const isUpdate = Boolean(item._id || item.id)
    const targetId = item._id || item.id
    const previousSnapshot = isUpdate && Array.isArray(dataRef.current) ? [...dataRef.current] : null

    // Optimistic local update so UI reflects immediately without lag (captured synchronously for React 18 batching)
    if (isUpdate && targetId && Array.isArray(previousSnapshot)) {
      const optimisticRows = previousSnapshot.map((r) => {
        if (
          (r.id && r.id === targetId) ||
          (r._id && r._id === targetId) ||
          (r.WO_ID && r.WO_ID === targetId) ||
          (r.Job_ID && r.Job_ID === targetId)
        ) {
          return { ...r, ...item }
        }
        return r
      })
      commitData(optimisticRows)
    }

    let res
    try {
      const expectedUpdatedAt = options?.expectedUpdatedAt
      res = isUpdate
        ? (expectedUpdatedAt
            ? await api.updateCas(targetId, item, { expectedUpdatedAt, conflictCode: 'RECORD_CONFLICT' })
            : await api.update(targetId, item))
        : await api.create(item)
    } catch (err) {
      // Revert only the optimistic row. Restoring the whole pre-save snapshot
      // would drop peer rows that arrived via realtime while this save was in
      // flight.
      if (isUpdate && Array.isArray(previousSnapshot) && isMountedRef.current) {
        const matchesTarget = (r) =>
          (r?.id && r.id === targetId) ||
          (r?._id && r._id === targetId) ||
          (r?.WO_ID && r.WO_ID === targetId) ||
          (r?.Job_ID && r.Job_ID === targetId)
        const previousRow = previousSnapshot.find(matchesTarget)
        const current = dataRef.current
        if (previousRow) {
          // Restore only the optimistic fields that were not changed by a newer
          // realtime update to the same row. When the row vanished (another
          // device deleted it while this save was in flight), leave the live
          // list alone so a ghost row is never resurrected.
          const currentRow = current.find(matchesTarget)
          if (currentRow) {
            const optimisticRow = { ...previousRow, ...item }
            const nextRow = { ...currentRow }
            for (const key of Object.keys(item)) {
              if (!sameFieldValue(currentRow[key], optimisticRow[key])) continue
              if (Object.prototype.hasOwnProperty.call(previousRow, key)) {
                nextRow[key] = previousRow[key]
              } else {
                delete nextRow[key]
              }
            }
            commitData(current.map((r) => (matchesTarget(r) ? nextRow : r)))
          }
        } else {
          commitData(current.filter((r) => !matchesTarget(r)))
        }
      }
      throw err
    }

    await load({ silent: true })
    const targetTable = api?.tableName || (Array.isArray(realtimeTables) ? realtimeTables[0] : null)
    if (targetTable) {
      try {
        triggerLocalTableChange(targetTable, { eventType: isUpdate ? 'UPDATE' : 'INSERT', new: res || item })
      } catch {}
    }
    return res
  }

  const remove = async (id) => {
    await api.delete(id)
    const current = Array.isArray(dataRef.current) ? dataRef.current : []
    commitData(current.filter((r) => r && r.id !== id && r._id !== id))
    await load({ silent: true })
    const targetTable = api?.tableName || (Array.isArray(realtimeTables) ? realtimeTables[0] : null)
    if (targetTable) {
      try {
        triggerLocalTableChange(targetTable, { eventType: 'DELETE', old: { id } })
      } catch {}
    }
  }

  return { data, loading, error, load, save, remove }
}
