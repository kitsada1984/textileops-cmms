// src/components/pm/usePMMonthlyScheduleFilters.js
// Custom hook for search, multi-select filtering, and sorting in PM Monthly Schedule View.

import { useState, useMemo, useCallback } from 'react'
import { matchesLocation, AVAILABLE_LOCATIONS, SCHEDULE_STATUS_OPTIONS } from './monthlyPlanGenerate'

export const MONTHLY_SORT_OPTIONS = [
  { key: 'plannedStartDate', label: 'วันที่ตามแผน' },
  { key: 'mc', label: 'เครื่องจักร' },
  { key: 'location', label: 'โรงงาน' },
  { key: 'status', label: 'สถานะ' },
]

export function usePMMonthlyScheduleFilters(items = []) {
  // 1. Search Query
  const [searchQuery, setSearchQuery] = useState('')

  // 2. Multi-Select Status Filters: ['ALL'] | ['SCHEDULED', 'IN_PROGRESS', ...]
  const [selectedStatuses, setSelectedStatuses] = useState(['ALL'])

  // 3. Multi-Select Location Filters: ['ALL'] | ['GMK1', 'GMK3', ...]
  const [selectedLocations, setSelectedLocations] = useState(['ALL'])

  // 4. Multi-Select Type Filters: ['ALL'] | ['Single', 'Double', ...]
  const [selectedTypes, setSelectedTypes] = useState(['ALL'])

  // 5. Sort Options
  const [sortKey, setSortKey] = useState('')
  const [sortDir, setSortDir] = useState('asc') // 'asc' | 'desc'

  // 6. Accordion Expand/Collapse with localStorage persistence
  const [isFilterOpen, setIsFilterOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('pm_monthly_schedule_filter_open')
      return saved !== null ? JSON.parse(saved) : false
    } catch {
      return false
    }
  })

  const toggleAccordion = useCallback(() => {
    setIsFilterOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem('pm_monthly_schedule_filter_open', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  // ── FILTER COUNTS COMPUTATION ────────────────────────────
  const statusCounts = useMemo(() => {
    const counts = { ALL: items.length }
    SCHEDULE_STATUS_OPTIONS.forEach((opt) => {
      counts[opt.value] = 0
    })
    items.forEach((item) => {
      if (item?.status) {
        counts[item.status] = (counts[item.status] || 0) + 1
      }
    })
    return counts
  }, [items])

  const locationCounts = useMemo(() => {
    const counts = { ALL: items.length }
    AVAILABLE_LOCATIONS.forEach((loc) => {
      counts[loc.id] = 0
    })
    items.forEach((item) => {
      AVAILABLE_LOCATIONS.forEach((loc) => {
        if (matchesLocation(item?.location, [loc.id])) {
          counts[loc.id] = (counts[loc.id] || 0) + 1
        }
      })
    })
    return counts
  }, [items])

  const availableTypes = useMemo(() => {
    const typeSet = new Set()
    items.forEach((item) => {
      if (item?.type) {
        typeSet.add(String(item.type).trim())
      }
    })
    return Array.from(typeSet).sort()
  }, [items])

  const typeCounts = useMemo(() => {
    const counts = { ALL: items.length }
    availableTypes.forEach((t) => {
      counts[t] = 0
    })
    items.forEach((item) => {
      if (item?.type) {
        const val = String(item.type).trim()
        counts[val] = (counts[val] || 0) + 1
      }
    })
    return counts
  }, [items, availableTypes])

  // ── TOGGLE & CLEAR HANDLERS ──────────────────────────────
  const handleToggleStatus = useCallback((val) => {
    setSelectedStatuses((prev) => {
      if (!prev || prev.includes('ALL')) return [val]
      if (prev.includes(val)) {
        const next = prev.filter((v) => v !== val)
        return next.length === 0 ? ['ALL'] : next
      }
      return [...prev, val]
    })
  }, [])

  const handleClearStatuses = useCallback(() => {
    setSelectedStatuses(['ALL'])
  }, [])

  const handleToggleLocation = useCallback((val) => {
    setSelectedLocations((prev) => {
      if (!prev || prev.includes('ALL')) return [val]
      if (prev.includes(val)) {
        const next = prev.filter((v) => v !== val)
        return next.length === 0 ? ['ALL'] : next
      }
      return [...prev, val]
    })
  }, [])

  const handleClearLocations = useCallback(() => {
    setSelectedLocations(['ALL'])
  }, [])

  const handleToggleType = useCallback((val) => {
    setSelectedTypes((prev) => {
      if (!prev || prev.includes('ALL')) return [val]
      if (prev.includes(val)) {
        const next = prev.filter((v) => v !== val)
        return next.length === 0 ? ['ALL'] : next
      }
      return [...prev, val]
    })
  }, [])

  const handleClearTypes = useCallback(() => {
    setSelectedTypes(['ALL'])
  }, [])

  const handleToggleSort = useCallback((key) => {
    setSortKey((prevKey) => {
      if (prevKey === key) {
        setSortDir((prevDir) => (prevDir === 'asc' ? 'desc' : 'asc'))
        return prevKey
      }
      setSortDir('asc')
      return key
    })
  }, [])

  const handleSetSortDir = useCallback((dir) => {
    setSortDir(dir)
  }, [])

  const handleClearAllFilters = useCallback(() => {
    setSearchQuery('')
    setSelectedStatuses(['ALL'])
    setSelectedLocations(['ALL'])
    setSelectedTypes(['ALL'])
    setSortKey('')
    setSortDir('asc')
  }, [])

  const hasActiveFilters = useMemo(() => {
    const isSearchActive = Boolean(searchQuery.trim())
    const isStatusActive = Boolean(selectedStatuses && selectedStatuses.length > 0 && !selectedStatuses.includes('ALL'))
    const isLocationActive = Boolean(selectedLocations && selectedLocations.length > 0 && !selectedLocations.includes('ALL'))
    const isTypeActive = Boolean(selectedTypes && selectedTypes.length > 0 && !selectedTypes.includes('ALL'))
    const isSortActive = Boolean(sortKey)

    return isSearchActive || isStatusActive || isLocationActive || isTypeActive || isSortActive
  }, [searchQuery, selectedStatuses, selectedLocations, selectedTypes, sortKey])

  // ── FILTERED & SORTED ITEMS COMPUTATION ───────────────────
  const filteredItems = useMemo(() => {
    let result = items.filter((item) => {
      // 1. Status Filter
      if (selectedStatuses && selectedStatuses.length > 0 && !selectedStatuses.includes('ALL')) {
        if (!selectedStatuses.includes(item.status)) return false
      }

      // 2. Location Filter
      if (!matchesLocation(item.location, selectedLocations)) {
        return false
      }

      // 3. Type Filter
      if (selectedTypes && selectedTypes.length > 0 && !selectedTypes.includes('ALL')) {
        const itemType = String(item.type || '').trim().toLowerCase()
        const matchType = selectedTypes.some((t) => {
          const selType = String(t).trim().toLowerCase()
          return itemType === selType || itemType.includes(selType)
        })
        if (!matchType) return false
      }

      // 4. Search Filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim()
        const matchMC = String(item.mc || '').toLowerCase().includes(q)
        const matchKI = String(item.ki || '').toLowerCase().includes(q)
        const matchLoc = String(item.location || '').toLowerCase().includes(q)
        const matchType = String(item.type || '').toLowerCase().includes(q)
        const matchNotes = String(item.notes || '').toLowerCase().includes(q)
        const matchTech = String(item.actualTech || item.assignedTech || '').toLowerCase().includes(q)

        if (!matchMC && !matchKI && !matchLoc && !matchType && !matchNotes && !matchTech) {
          return false
        }
      }

      return true
    })

    // 5. Sort
    if (sortKey) {
      result = [...result].sort((a, b) => {
        let valA = a[sortKey] ?? ''
        let valB = b[sortKey] ?? ''

        if (typeof valA === 'string') valA = valA.toLowerCase()
        if (typeof valB === 'string') valB = valB.toLowerCase()

        let cmp = 0
        if (valA < valB) cmp = -1
        else if (valA > valB) cmp = 1

        return sortDir === 'asc' ? cmp : -cmp
      })
    }

    return result
  }, [items, selectedStatuses, selectedLocations, selectedTypes, searchQuery, sortKey, sortDir])

  return {
    searchQuery,
    setSearchQuery,
    selectedStatuses,
    selectedLocations,
    selectedTypes,
    sortKey,
    sortDir,
    isFilterOpen,
    toggleAccordion,
    statusCounts,
    locationCounts,
    availableTypes,
    typeCounts,
    hasActiveFilters,
    filteredItems,
    handleToggleStatus,
    handleClearStatuses,
    handleToggleLocation,
    handleClearLocations,
    handleToggleType,
    handleClearTypes,
    handleToggleSort,
    handleSetSortDir,
    handleClearAllFilters,
  }
}
