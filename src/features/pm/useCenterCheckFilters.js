// src/features/pm/useCenterCheckFilters.js
// Custom hook managing search, multi-select filters, and sorting for Center Checks (ประวัติเช็คศูนย์)

import { useState, useMemo } from 'react'

export const CENTER_CHECK_SORT_OPTIONS = [
  { key: 'mc', label: 'เครื่อง (M/C)' },
  { key: 'type', label: 'ประเภท' },
  { key: 'status', label: 'ผลการตรวจ' },
]

export function toggleMultiFilter(currentList = ['ALL'], key, allKeys = []) {
  if (key === 'ALL') return ['ALL']
  const prev = (currentList || []).filter((k) => k !== 'ALL')
  let next
  if (prev.includes(key)) {
    next = prev.filter((k) => k !== key)
  } else {
    next = [...prev, key]
  }
  if (next.length === 0 || (allKeys.length > 0 && next.length === allKeys.length)) {
    return ['ALL']
  }
  return next
}

export function matchesMultiFilter(recordValue, filterList) {
  if (!filterList || filterList.length === 0 || filterList.includes('ALL')) return true
  const normVal = String(recordValue || '').trim()
  return filterList.some((f) => String(f).trim().toLowerCase() === normVal.toLowerCase())
}

export function useCenterCheckFilters(records = []) {
  const [search, setSearch] = useState('')
  const [selectedMcs, setSelectedMcs] = useState(['ALL'])
  const [selectedTypes, setSelectedTypes] = useState(['ALL'])
  const [selectedStatuses, setSelectedStatuses] = useState(['ALL'])
  const [sortKey, setSortKey] = useState('')
  const [sortDir, setSortDir] = useState('asc')

  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('gemma_center_check_filter_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleAccordion = () => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('gemma_center_check_filter_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  // 1. Compute distinct MC machines with counts from all records
  const mcStats = useMemo(() => {
    const map = new Map()
    records.forEach((r) => {
      const mc = String(r.mc || '').trim()
      if (mc && mc !== '—') {
        map.set(mc, (map.get(mc) || 0) + 1)
      }
    })
    return Array.from(map.entries())
      .map(([key, count]) => ({ key, label: key, count }))
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' }))
  }, [records])

  const allMcKeys = useMemo(() => mcStats.map((m) => m.key), [mcStats])

  // 2. Compute Type stats from all records
  const typeStats = useMemo(() => {
    const singleCount = records.filter((r) => (r.type || 'Single') === 'Single').length
    const doubleCount = records.filter((r) => r.type === 'Double').length
    return [
      { key: 'Single', label: 'Single Jersey', count: singleCount },
      { key: 'Double', label: 'Double Jersey', count: doubleCount },
    ]
  }, [records])

  const allTypeKeys = useMemo(() => typeStats.map((t) => t.key), [typeStats])

  // 3. Compute Status stats from all records
  const statusStats = useMemo(() => {
    const passCount = records.filter((r) => (r.status || 'ผ่าน') === 'ผ่าน').length
    const failCount = records.filter((r) => r.status === 'ไม่ผ่าน').length
    return [
      { key: 'ผ่าน', label: 'ผ่านเกณฑ์', count: passCount },
      { key: 'ไม่ผ่าน', label: 'ไม่ผ่านเกณฑ์', count: failCount },
    ]
  }, [records])

  const allStatusKeys = useMemo(() => statusStats.map((s) => s.key), [statusStats])

  // Handlers for toggling and clearing filters
  const handleToggleMc = (key) => {
    setSelectedMcs((prev) => toggleMultiFilter(prev, key, allMcKeys))
  }
  const handleClearMcs = () => setSelectedMcs(['ALL'])

  const handleToggleType = (key) => {
    setSelectedTypes((prev) => toggleMultiFilter(prev, key, allTypeKeys))
  }
  const handleClearTypes = () => setSelectedTypes(['ALL'])

  const handleToggleStatus = (key) => {
    setSelectedStatuses((prev) => toggleMultiFilter(prev, key, allStatusKeys))
  }
  const handleClearStatuses = () => setSelectedStatuses(['ALL'])

  const handleToggleSort = (key) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const handleSetSortDir = (dir) => {
    setSortDir(dir)
  }

  const handleClearAllFilters = () => {
    setSearch('')
    setSelectedMcs(['ALL'])
    setSelectedTypes(['ALL'])
    setSelectedStatuses(['ALL'])
    setSortKey('')
    setSortDir('asc')
  }

  const hasActiveFilters = Boolean(
    search.trim() ||
      (!selectedMcs.includes('ALL') && selectedMcs.length > 0) ||
      (!selectedTypes.includes('ALL') && selectedTypes.length > 0) ||
      (!selectedStatuses.includes('ALL') && selectedStatuses.length > 0) ||
      sortKey
  )

  // Filtered and Sorted Records
  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase()

    const list = records.filter((r) => {
      // 1. Search filter
      if (q) {
        const docNo = String(r.doc_no || '').toLowerCase()
        const mc = String(r.mc || '').toLowerCase()
        const mech = String(r.mechanic || '').toLowerCase()
        const serial = String(r.serial || '').toLowerCase()
        const matchSearch =
          docNo.includes(q) || mc.includes(q) || mech.includes(q) || serial.includes(q)
        if (!matchSearch) return false
      }

      // 2. Machine (MC) filter
      if (!matchesMultiFilter(r.mc, selectedMcs)) {
        return false
      }

      // 3. Type filter
      const rType = r.type || 'Single'
      if (!matchesMultiFilter(rType, selectedTypes)) {
        return false
      }

      // 4. Status filter
      const rStatus = r.status || 'ผ่าน'
      if (!matchesMultiFilter(rStatus, selectedStatuses)) {
        return false
      }

      return true
    })

    // Sorting
    if (!sortKey) {
      return list
    }

    return [...list].sort((a, b) => {
      let valA = ''
      let valB = ''

      if (sortKey === 'mc') {
        valA = String(a.mc || '')
        valB = String(b.mc || '')
        const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' })
        return sortDir === 'asc' ? cmp : -cmp
      }

      if (sortKey === 'type') {
        valA = String(a.type || 'Single')
        valB = String(b.type || 'Single')
      } else if (sortKey === 'status') {
        valA = String(a.status || 'ผ่าน')
        valB = String(b.status || 'ผ่าน')
      }

      const cmp = valA.localeCompare(valB, 'th', { sensitivity: 'base' })
      return sortDir === 'asc' ? cmp : -cmp
    })
  }, [records, search, selectedMcs, selectedTypes, selectedStatuses, sortKey, sortDir])

  return {
    search,
    setSearch,
    selectedMcs,
    selectedTypes,
    selectedStatuses,
    sortKey,
    sortDir,
    isFilterOpen,
    toggleAccordion,
    mcStats,
    typeStats,
    statusStats,
    filteredRecords,
    hasActiveFilters,
    handleToggleMc,
    handleClearMcs,
    handleToggleType,
    handleClearTypes,
    handleToggleStatus,
    handleClearStatuses,
    handleToggleSort,
    handleSetSortDir,
    handleClearAllFilters,
  }
}
