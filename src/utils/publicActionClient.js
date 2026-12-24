// src/utils/publicActionClient.js
// Client helper for Public Action Links on /repair/:serial (ADR-0018).
// Used ONLY when the visitor has no active login session (!getAuthToken()).

export async function fetchPublicAction(kind, id) {
  if (!id || (kind !== 'repair' && kind !== 'spare')) {
    return { ok: false, status: 400, error: 'ต้องระบุ kind และ id' }
  }
  try {
    const url = `/api/public-action?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(String(id))}`
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? { signal: AbortSignal.timeout(10000) }
        : {}),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json?.ok !== true) {
      return { ok: false, status: res.status, error: json?.error || 'ไม่สามารถโหลดข้อมูลได้' }
    }
    return {
      ok: true,
      status: res.status,
      data: json.data,
      needleSets: json.needleSets || [],
      trackNeedleConfig: json.trackNeedleConfig || null,
      technicians: json.technicians || [],
    }
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'เครือข่ายมีปัญหา กรุณาลองใหม่' }
  }
}

export async function submitPublicAction(payload) {
  try {
    const res = await fetch('/api/public-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? { signal: AbortSignal.timeout(12000) }
        : {}),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json?.ok !== true) {
      return { ok: false, status: res.status, error: json?.error || 'บันทึกไม่สำเร็จ' }
    }
    return { ok: true, status: res.status, data: json.data }
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'เครือข่ายมีปัญหา กรุณาลองใหม่' }
  }
}
