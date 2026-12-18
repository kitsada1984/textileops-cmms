/**
 * useSparePartCategories Hook
 *
 * React hook to manage spare part categories with cloud persistence,
 * local fallback, and full CRUD (Add, Edit, Delete, Reset).
 */

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  DEFAULT_SPARE_PART_CATEGORIES,
  cleanCategoryName,
  isDefaultSparePartCategory,
  mergeSparePartCategories,
  fetchSparePartCategories,
  saveSparePartCategories,
  renameCategoryInList,
  deleteCategoryFromList,
} from './sparePartCategories'

export const CATEGORY_LOAD_WAIT_TIMEOUT_MS = 5000

export function useSparePartCategories(sparePartsData = []) {
  const [storedCategories, setStoredCategories] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const storedCategoriesRef = useRef(null)
  const loadingRef = useRef(true)
  const loadErrorRef = useRef(false)
  const sparePartsDataRef = useRef(sparePartsData)
  const loadPromiseRef = useRef(Promise.resolve())
  sparePartsDataRef.current = sparePartsData

  // Load persisted categories on mount
  useEffect(() => {
    let active = true
    const loadPromise = (async () => {
      try {
        const fetched = await fetchSparePartCategories()
        if (active) {
          // null = never configured (keep merging data rows); [] = configured
          // empty (the operator deleted every category — trust it).
          const next = Array.isArray(fetched) ? fetched : null
          storedCategoriesRef.current = next
          setStoredCategories(next)
          loadErrorRef.current = false
          setLoadError(false)
        }
      } catch {
        if (active) {
          storedCategoriesRef.current = null
          setStoredCategories(null)
          loadErrorRef.current = true
          setLoadError(true)
        }
      } finally {
        if (active) {
          loadingRef.current = false
          setLoading(false)
        }
      }
    })()
    loadPromiseRef.current = loadPromise
    return () => {
      active = false
    }
  }, [])

  const currentAllCategories = useCallback(
    () => mergeSparePartCategories(storedCategoriesRef.current, sparePartsDataRef.current),
    []
  )

  // Dynamic active categories list
  const allCategories = useMemo(() => {
    return mergeSparePartCategories(storedCategories, sparePartsData)
  }, [storedCategories, sparePartsData])

  // Count active parts per category
  const categoryCounts = useMemo(() => {
    const counts = {}
    if (Array.isArray(sparePartsData)) {
      sparePartsData.forEach((part) => {
        const cat = cleanCategoryName(part?.Category) || 'อะไหล่'
        counts[cat] = (counts[cat] || 0) + 1
      })
    }
    return counts
  }, [sparePartsData])

  const addCategoryInternal = useCallback(
    async (rawName, { waitForLoading = false } = {}) => {
      const clean = cleanCategoryName(rawName)
      if (!clean) {
        return { success: false, error: 'กรุณากรอกชื่อหมวดหมู่' }
      }
      if (loadErrorRef.current) {
        return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
      }
      if (loadingRef.current) {
        if (!waitForLoading) {
          return { success: false, error: 'กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่' }
        }
        let timerId = null
        let settled = false
        try {
          settled = await Promise.race([
            Promise.resolve(loadPromiseRef.current).then(() => true, () => true),
            new Promise((resolve) => {
              timerId = setTimeout(() => resolve(false), CATEGORY_LOAD_WAIT_TIMEOUT_MS)
            }),
          ])
        } finally {
          if (timerId) clearTimeout(timerId)
        }
        if (!settled) {
          return { success: false, error: 'โหลดหมวดหมู่ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง' }
        }
        if (loadErrorRef.current) {
          return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
        }
      }

      const lower = clean.toLowerCase()
      const currentList = storedCategoriesRef.current || currentAllCategories()
      const alreadyExists = currentList.some((c) => c.toLowerCase() === lower)
      if (alreadyExists) {
        return { success: true, name: clean, existed: true }
      }

      const previousStored = storedCategoriesRef.current
      const next = [...currentList, clean].sort((a, b) =>
        a.localeCompare(b, 'th', { numeric: true, sensitivity: 'base' })
      )
      storedCategoriesRef.current = next
      setStoredCategories(next)
      try {
        await saveSparePartCategories(next)
      } catch (err) {
        // The optimistic list must not survive a failed persistence: the UI
        // would otherwise show a category the saved config does not contain.
        if (storedCategoriesRef.current === next) {
          storedCategoriesRef.current = previousStored
          setStoredCategories(previousStored)
        }
        return { success: false, name: clean, error: err?.message || 'บันทึกหมวดหมู่ไม่สำเร็จ' }
      }

      return { success: true, name: clean, existed: false }
    },
    [currentAllCategories]
  )

  // 1. Add Category
  const addCategory = useCallback(
    (rawName) => addCategoryInternal(rawName, { waitForLoading: false }),
    [addCategoryInternal]
  )

  // 1b. Add Category from background save flows that must not drop the
  // category just because the initial list load is still in flight.
  const addCategoryWhenReady = useCallback(
    (rawName) => addCategoryInternal(rawName, { waitForLoading: true }),
    [addCategoryInternal]
  )

  // 2. Edit Category (Rename)
  const editCategory = useCallback(
    async (oldName, newName) => {
      const cleanOld = cleanCategoryName(oldName)
      const cleanNew = cleanCategoryName(newName)

      if (!cleanOld || !cleanNew) {
        return { success: false, error: 'กรุณากรอกชื่อหมวดหมู่ให้ถูกต้อง' }
      }

      if (cleanOld.toLowerCase() === cleanNew.toLowerCase()) {
        return { success: true, oldName: cleanOld, newName: cleanNew, unchanged: true }
      }
      if (loadErrorRef.current) {
        return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
      }
      if (loadingRef.current) {
        return { success: false, error: 'กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่' }
      }

      const previousStored = storedCategoriesRef.current
      const currentList = storedCategoriesRef.current || currentAllCategories()
      const next = renameCategoryInList(currentList, cleanOld, cleanNew)
      storedCategoriesRef.current = next
      setStoredCategories(next)
      try {
        await saveSparePartCategories(next)
      } catch (err) {
        if (storedCategoriesRef.current === next) {
          storedCategoriesRef.current = previousStored
          setStoredCategories(previousStored)
        }
        return { success: false, oldName: cleanOld, newName: cleanNew, error: err?.message || 'บันทึกหมวดหมู่ไม่สำเร็จ' }
      }

      return { success: true, oldName: cleanOld, newName: cleanNew }
    },
    [currentAllCategories]
  )

  // 3. Delete Category
  const deleteCategory = useCallback(
    async (rawName) => {
      const clean = cleanCategoryName(rawName)
      if (!clean) {
        return { success: false, error: 'ชื่อหมวดหมู่ไม่ถูกต้อง' }
      }
      if (loadErrorRef.current) {
        return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
      }
      if (loadingRef.current) {
        return { success: false, error: 'กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่' }
      }

      const previousStored = storedCategoriesRef.current
      const currentList = storedCategoriesRef.current || currentAllCategories()
      const next = deleteCategoryFromList(currentList, clean)
      storedCategoriesRef.current = next
      setStoredCategories(next)
      try {
        await saveSparePartCategories(next)
      } catch (err) {
        if (storedCategoriesRef.current === next) {
          storedCategoriesRef.current = previousStored
          setStoredCategories(previousStored)
        }
        return { success: false, name: clean, error: err?.message || 'บันทึกหมวดหมู่ไม่สำเร็จ' }
      }

      return { success: true, name: clean }
    },
    [currentAllCategories]
  )

  // 4. Reset to Default Categories
  const resetToDefaults = useCallback(async () => {
    if (loadErrorRef.current) throw new Error('โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข')
    if (loadingRef.current) throw new Error('กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่')
    const previousStored = storedCategoriesRef.current
    storedCategoriesRef.current = DEFAULT_SPARE_PART_CATEGORIES
    setStoredCategories(DEFAULT_SPARE_PART_CATEGORIES)
    try {
      await saveSparePartCategories(DEFAULT_SPARE_PART_CATEGORIES)
    } catch (err) {
      if (storedCategoriesRef.current === DEFAULT_SPARE_PART_CATEGORIES) {
        storedCategoriesRef.current = previousStored
        setStoredCategories(previousStored)
      }
      throw err
    }
    return { success: true }
  }, [])

  return {
    categories: allCategories,
    defaultCategories: DEFAULT_SPARE_PART_CATEGORIES,
    storedCategories,
    categoryCounts,
    loading,
    loadError,
    addCategory,
    addCategoryWhenReady,
    editCategory,
    deleteCategory,
    resetToDefaults,
    isDefaultCategory: isDefaultSparePartCategory,
  }
}

export default useSparePartCategories
