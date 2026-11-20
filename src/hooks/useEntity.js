import { useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeTables, triggerLocalTableChange } from '../api/realtimeSync'

export default function useEntity(api) {
  const [data,    setData]    = useState([])
  const [loading, setLoading] = useState(false)
  const [error,   setError]   = useState(null)
  const isMountedRef = useRef(true)

  const load = useCallback(async (filtersOrOptions = {}) => {
    const isSilent = Boolean(filtersOrOptions && filtersOrOptions.silent)
    let queryFilters = filtersOrOptions
    if (isSilent && typeof filtersOrOptions === 'object') {
      const { silent, ...rest } = filtersOrOptions
      queryFilters = rest
    }

    if (!isSilent) setLoading(true)
    setError(null)
    try {
      const res = await api.list(queryFilters)
      if (isMountedRef.current) {
        setData(Array.isArray(res) ? res : res.data || res.items || [])
      }
    } catch(e) {
      if (isMountedRef.current) setError(e.message)
    } finally {
      if (!isSilent && isMountedRef.current) setLoading(false)
    }
  }, [api])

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

  const save = async (item) => {
    const isUpdate = Boolean(item._id || item.id)
    const targetId = item._id || item.id

    // Optimistic local update so UI reflects immediately without lag
    if (isUpdate && targetId) {
      setData((prev) => {
        if (!Array.isArray(prev)) return prev
        return prev.map((r) => {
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
      })
    }

    const res = isUpdate
      ? await api.update(targetId, item)
      : await api.create(item)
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
    setData((prev) => (
      Array.isArray(prev)
        ? prev.filter((r) => r && r.id !== id && r._id !== id)
        : prev
    ))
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
