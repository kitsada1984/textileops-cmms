/**
 * useSparePartCategories Hook
 *
 * React hook to manage spare part categories with cloud persistence,
 * local fallback, and full CRUD (Add, Edit, Delete, Reset).
 */

import { useState, useEffect, useMemo, useCallback } from 'react'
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

export function useSparePartCategories(sparePartsData = []) {
  const [storedCategories, setStoredCategories] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  // Load persisted categories on mount
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const fetched = await fetchSparePartCategories()
        if (active) {
          // null = never configured (keep merging data rows); [] = configured
          // empty (the operator deleted every category — trust it).
          setStoredCategories(Array.isArray(fetched) ? fetched : null)
          setLoadError(false)
        }
      } catch {
        if (active) {
          setStoredCategories(null)
          setLoadError(true)
        }
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }
    load()
    return () => {
      active = false
    }
  }, [])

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

  // 1. Add Category
  const addCategory = useCallback(
    async (rawName) => {
      const clean = cleanCategoryName(rawName)
      if (!clean) {
        return { success: false, error: 'กรุณากรอกชื่อหมวดหมู่' }
      }
      if (loadError) {
        return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
      }
      if (loading) {
        return { success: false, error: 'กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่' }
      }

      const lower = clean.toLowerCase()
      const currentList = storedCategories || allCategories
      const alreadyExists = currentList.some((c) => c.toLowerCase() === lower)
      if (alreadyExists) {
        return { success: true, name: clean, existed: true }
      }

      const previousStored = storedCategories
      const next = [...currentList, clean].sort((a, b) =>
        a.localeCompare(b, 'th', { numeric: true, sensitivity: 'base' })
      )
      setStoredCategories(next)
      try {
        await saveSparePartCategories(next)
      } catch (err) {
        // The optimistic list must not survive a failed persistence: the UI
        // would otherwise show a category the saved config does not contain.
        setStoredCategories((prev) => (prev === next ? previousStored : prev))
        return { success: false, name: clean, error: err?.message || 'บันทึกหมวดหมู่ไม่สำเร็จ' }
      }

      return { success: true, name: clean, existed: false }
    },
    [allCategories, storedCategories, loadError, loading]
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
      if (loadError) {
        return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
      }
      if (loading) {
        return { success: false, error: 'กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่' }
      }

      const previousStored = storedCategories
      const currentList = storedCategories || allCategories
      const next = renameCategoryInList(currentList, cleanOld, cleanNew)
      setStoredCategories(next)
      try {
        await saveSparePartCategories(next)
      } catch (err) {
        setStoredCategories((prev) => (prev === next ? previousStored : prev))
        return { success: false, oldName: cleanOld, newName: cleanNew, error: err?.message || 'บันทึกหมวดหมู่ไม่สำเร็จ' }
      }

      return { success: true, oldName: cleanOld, newName: cleanNew }
    },
    [allCategories, storedCategories, loadError, loading]
  )

  // 3. Delete Category
  const deleteCategory = useCallback(
    async (rawName) => {
      const clean = cleanCategoryName(rawName)
      if (!clean) {
        return { success: false, error: 'ชื่อหมวดหมู่ไม่ถูกต้อง' }
      }
      if (loadError) {
        return { success: false, error: 'โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข' }
      }
      if (loading) {
        return { success: false, error: 'กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่' }
      }

      const previousStored = storedCategories
      const currentList = storedCategories || allCategories
      const next = deleteCategoryFromList(currentList, clean)
      setStoredCategories(next)
      try {
        await saveSparePartCategories(next)
      } catch (err) {
        setStoredCategories((prev) => (prev === next ? previousStored : prev))
        return { success: false, name: clean, error: err?.message || 'บันทึกหมวดหมู่ไม่สำเร็จ' }
      }

      return { success: true, name: clean }
    },
    [allCategories, storedCategories, loadError, loading]
  )

  // 4. Reset to Default Categories
  const resetToDefaults = useCallback(async () => {
    if (loadError) throw new Error('โหลดหมวดหมู่ไม่สำเร็จ กรุณาลองรีเฟรชก่อนแก้ไข')
    if (loading) throw new Error('กำลังโหลดหมวดหมู่ กรุณารอสักครู่แล้วลองใหม่')
    const previousStored = storedCategories
    setStoredCategories(DEFAULT_SPARE_PART_CATEGORIES)
    try {
      await saveSparePartCategories(DEFAULT_SPARE_PART_CATEGORIES)
    } catch (err) {
      setStoredCategories((prev) => (prev === DEFAULT_SPARE_PART_CATEGORIES ? previousStored : prev))
      throw err
    }
    return { success: true }
  }, [storedCategories, loadError, loading])

  return {
    categories: allCategories,
    defaultCategories: DEFAULT_SPARE_PART_CATEGORIES,
    storedCategories,
    categoryCounts,
    loading,
    loadError,
    addCategory,
    editCategory,
    deleteCategory,
    resetToDefaults,
    isDefaultCategory: isDefaultSparePartCategory,
  }
}

export default useSparePartCategories
