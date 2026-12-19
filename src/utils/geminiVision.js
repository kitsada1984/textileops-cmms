// src/utils/geminiVision.js
// Google Gemini Vision AI Integration (Free Tier) for Precision Spare Part Reverse Image Search
import { getSystemConfig, saveSystemConfig, saveSystemConfigVersioned } from '../modules/systemConfig/systemConfigRepository'
import { getAuthToken } from '../api/d1Client'

export const GEMINI_CONFIG_KEY = 'gemini_settings'
export const GEMINI_PROXY_URL = '/api/gemini-proxy'
export const GEMINI_LOCAL_CACHE_KEY = 'textileops_gemini_config'
export const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite'
export const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models'
export const FALLBACK_GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-3.5-flash',
]

function isModelUnavailableError(status, message = '') {
  if (status === 404) return true
  const msg = String(message || '').toLowerCase()
  return (
    msg.includes('not found') ||
    msg.includes('not supported') ||
    msg.includes('no longer available') ||
    msg.includes('deprecated') ||
    msg.includes('retired')
  )
}

async function fetchDynamicFlashModels(apiKey, signal, serverManaged = false) {
  try {
    const authToken = serverManaged ? getAuthToken() : ''
    const headers = {
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...(serverManaged ? { 'Content-Type': 'application/json' } : {}),
    }
    const res = serverManaged
      ? await fetch(GEMINI_PROXY_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'models' }),
          signal,
        })
      : await fetch(`${GEMINI_API_BASE_URL}?key=${encodeURIComponent(apiKey)}`, {
          method: 'GET',
          signal,
        })
    if (!res.ok) return []
    const json = await res.json().catch(() => ({}))
    const models = Array.isArray(json?.models) ? json.models : []
    return models
      .filter(
        (m) =>
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          typeof m?.name === 'string' &&
          !m.name.includes('embedding') &&
          !m.name.includes('tts') &&
          !m.name.includes('imagen')
      )
      .map((m) => m.name.replace(/^models\//, ''))
      .sort((a, b) => {
        const aFlash = a.includes('flash') ? 0 : 1
        const bFlash = b.includes('flash') ? 0 : 1
        return aFlash - bFlash
      })
  } catch {
    return []
  }
}

async function callGeminiGenerateContent({ apiKey, model, body, signal, serverManaged = false }) {
  const primaryModel = String(model || DEFAULT_GEMINI_MODEL).trim()
  const trySingleModel = async (targetModel) => {
    const authToken = serverManaged ? getAuthToken() : ''
    const headers = {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }
    const endpoint = serverManaged
      ? GEMINI_PROXY_URL
      : `${GEMINI_API_BASE_URL}/${targetModel}:generateContent?key=${encodeURIComponent(apiKey)}`
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(serverManaged
        ? { action: 'generateContent', model: targetModel, body }
        : body),
      signal,
    })
    const json = await res.json().catch(() => ({}))
    if (res.ok && json?.ok !== false) {
      return {
        ok: true,
        data: serverManaged ? (json.data || {}) : json,
        modelUsed: serverManaged ? (json.modelUsed || targetModel) : targetModel,
      }
    }
    const errMsg = json?.error?.message
      || json?.error
      || `HTTP ${res.status}: ไม่สามารถเชื่อมต่อกับ Gemini API`
    return { ok: false, status: json?.status || res.status, message: errMsg }
  }

  const firstAttempt = await trySingleModel(primaryModel)
  if (firstAttempt.ok) return firstAttempt

  if (!isModelUnavailableError(firstAttempt.status, firstAttempt.message)) {
    throw new Error(firstAttempt.message)
  }

  // Model was retired/unavailable (e.g. gemini-1.5-flash) — auto-discover & fallback seamlessly
  const dynamicModels = await fetchDynamicFlashModels(apiKey, signal, serverManaged)
  const candidates = [...new Set([...FALLBACK_GEMINI_MODELS, ...dynamicModels])].filter(
    (m) => m && m !== primaryModel
  )

  let lastError = firstAttempt.message
  for (const fallbackModel of candidates) {
    const attempt = await trySingleModel(fallbackModel)
    if (attempt.ok) return attempt
    lastError = attempt.message
    if (!isModelUnavailableError(attempt.status, attempt.message)) {
      break
    }
  }

  throw new Error(lastError)
}

let inMemoryConfig = null

export function clearGeminiConfigCache() {
  inMemoryConfig = null
  if (typeof localStorage !== 'undefined') {
    try { localStorage.removeItem(GEMINI_LOCAL_CACHE_KEY) } catch {}
  }
}

/**
 * Cloud-first refresh for Settings so a stale in-memory/local cache cannot be
 * displayed or written back over another admin's change.
 */
export async function refreshGeminiConfig() {
  const read = await getSystemConfig(GEMINI_CONFIG_KEY, {
    localCacheKey: GEMINI_LOCAL_CACHE_KEY,
    defaultValue: null,
    throwOnCloudError: true,
    withMeta: true,
  })
  const value = read && typeof read === 'object' && Object.prototype.hasOwnProperty.call(read, 'value')
    ? read.value
    : read
  const updatedAt = read && typeof read === 'object' ? (read.updatedAt ?? null) : null
  if (value && typeof value === 'object' && value.apiKey) {
    inMemoryConfig = value
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, JSON.stringify(value)) } catch {}
    }
  } else {
    inMemoryConfig = null
    if (typeof localStorage !== 'undefined') {
      try { localStorage.removeItem(GEMINI_LOCAL_CACHE_KEY) } catch {}
    }
  }
  return { config: value && typeof value === 'object' ? value : null, updatedAt }
}

/**
 * Retrieves the current Gemini configuration.
 * Checks in-memory cache, then localStorage, then appconfigs table, then VITE_GEMINI_API_KEY.
 */
function canUseCachedGeminiKey() {
  if (typeof localStorage === 'undefined') return true
  try {
    const raw = localStorage.getItem('app_user')
    if (!raw) return true
    const user = JSON.parse(raw)
    return String(user?.role || '').trim().toLowerCase() === 'admin'
  } catch {
    return false
  }
}

export async function getGeminiConfig() {
  const cachedKeyAllowed = canUseCachedGeminiKey()
  if (cachedKeyAllowed && inMemoryConfig?.apiKey) {
    return inMemoryConfig
  }

  // 1. Check browser localStorage. Never expose an admin-cached key to a
  // non-admin session on the same browser; those sessions must use the
  // redacted cloud config + server proxy.
  if (cachedKeyAllowed && typeof localStorage !== 'undefined') {
    try {
      const cached = localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)
      if (cached) {
        const parsed = JSON.parse(cached)
        if (parsed?.apiKey) {
          inMemoryConfig = parsed
          return parsed
        }
      }
    } catch {}
  }

  // 2. Check cloud appconfigs
  try {
    const cloudConfig = await getSystemConfig(GEMINI_CONFIG_KEY, {
      localCacheKey: GEMINI_LOCAL_CACHE_KEY,
      defaultValue: null,
      throwOnCloudError: !cachedKeyAllowed,
    })
    if (cachedKeyAllowed && cloudConfig && typeof cloudConfig === 'object' && cloudConfig.apiKey) {
      inMemoryConfig = cloudConfig
      return cloudConfig
    }
    // Non-admin cloud reads are redacted (apiKey removed). The key stays on the
    // server; AI calls go through GEMINI_PROXY_URL with this marker.
    if (cloudConfig && typeof cloudConfig === 'object' && cloudConfig.isEnabled === true) {
      const serverConfig = { ...cloudConfig, apiKey: 'server', serverManaged: true }
      inMemoryConfig = serverConfig
      return serverConfig
    }
  } catch {}

  // 3. Fallback to Vite environment variable
  const envKey = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY) || ''
  const defaultConfig = {
    apiKey: envKey,
    model: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL,
    isEnabled: Boolean(envKey),
  }

  if (envKey) {
    inMemoryConfig = defaultConfig
  }

  return defaultConfig
}

/**
 * Saves Gemini API Key and settings.
 * Persists immediately to localStorage, in-memory cache, and cloud appconfigs.
 */
export async function saveGeminiConfig({ apiKey, model = DEFAULT_GEMINI_MODEL, isEnabled = true }) {
  const config = {
    apiKey: String(apiKey || '').trim(),
    model: String(model || DEFAULT_GEMINI_MODEL).trim(),
    isEnabled: Boolean(isEnabled && apiKey),
    updatedAt: new Date().toISOString(),
  }

  const previousMemory = inMemoryConfig
  const previousLocal = typeof localStorage !== 'undefined'
    ? localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)
    : null
  try {
    await saveSystemConfig(GEMINI_CONFIG_KEY, config, {
      localCacheKey: GEMINI_LOCAL_CACHE_KEY,
    })
    inMemoryConfig = config
    return config
  } catch (err) {
    inMemoryConfig = previousMemory
    if (typeof localStorage !== 'undefined') {
      try {
        if (previousLocal === null) localStorage.removeItem(GEMINI_LOCAL_CACHE_KEY)
        else localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, previousLocal)
      } catch {}
    }
    throw err
  }
}

/**
 * Compare-and-set save for Settings. Rejects when another device changed the
 * row since load instead of overwriting the newer key/model.
 */
export async function saveGeminiConfigVersioned(input = {}, options = {}) {
  // A redacted non-admin editor has no key to send back. It may still save the
  // model while keeping the server-managed key enabled; the server restores the
  // stored secret when apiKey is empty. Do not derive isEnabled from apiKey here
  // or a routine model edit silently disables AI for every non-admin.
  const config = {
    apiKey: String(input.apiKey || '').trim(),
    model: String(input.model || DEFAULT_GEMINI_MODEL).trim(),
    isEnabled: Boolean(input.isEnabled),
    updatedAt: new Date().toISOString(),
  }
  const previousMemory = inMemoryConfig
  const previousLocal = typeof localStorage !== 'undefined'
    ? localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)
    : null
  try {
    await saveSystemConfigVersioned(GEMINI_CONFIG_KEY, config, {
      localCacheKey: GEMINI_LOCAL_CACHE_KEY,
      expectedUpdatedAt: options?.expectedUpdatedAt ?? null,
    })
    inMemoryConfig = config
    return config
  } catch (err) {
    inMemoryConfig = previousMemory
    if (typeof localStorage !== 'undefined') {
      try {
        if (previousLocal === null) localStorage.removeItem(GEMINI_LOCAL_CACHE_KEY)
        else localStorage.setItem(GEMINI_LOCAL_CACHE_KEY, previousLocal)
      } catch {}
    }
    if (err?.code === 'TECH_REGISTRY_CONFLICT') {
      const conflict = new Error('มีการแก้ไขการตั้งค่า Gemini พร้อมกัน กรุณาลองใหม่อีกครั้ง')
      conflict.code = 'GEMINI_CONFIG_CONFLICT'
      throw conflict
    }
    throw err
  }
}

/**
 * Synchronous check if Gemini Vision is configured and enabled in memory or localStorage.
 */
export function isGeminiConfigured() {
  if (inMemoryConfig?.apiKey && inMemoryConfig.isEnabled !== false) {
    return true
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const cached = localStorage.getItem(GEMINI_LOCAL_CACHE_KEY)
      if (cached) {
        const parsed = JSON.parse(cached)
        return Boolean(parsed?.apiKey && parsed.isEnabled !== false)
      }
    } catch {}
  }
  return Boolean(typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_API_KEY)
}

/**
 * Asynchronous check if Gemini Vision is configured, querying Cloudflare D1 appconfigs if needed.
 */
export async function checkGeminiReady() {
  try {
    const config = await getGeminiConfig()
    return Boolean(config?.apiKey && config?.isEnabled !== false)
  } catch {
    return false
  }
}

/**
 * Tests the Gemini API Key connection with a minimal text prompt.
 */
export async function testGeminiConnection(apiKey, model = DEFAULT_GEMINI_MODEL) {
  const key = String(apiKey || '').trim()
  if (!key) throw new Error('กรุณาระบุ Gemini API Key')

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null

  try {
    const { data, modelUsed } = await callGeminiGenerateContent({
      apiKey: key,
      model,
      body: {
        contents: [{ parts: [{ text: 'Ping test. Reply with JSON: {"ok": true}' }] }],
        generationConfig: { responseMimeType: 'application/json' },
      },
      signal: controller?.signal,
    })

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
    return { ok: true, rawText: text, modelUsed }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

/**
 * Converts various image source types (DataURL, Blob, File, ImageData) to raw Base64 string.
 */
export async function imageSourceToBase64(imageSource) {
  if (!imageSource) throw new Error('Missing imageSource')

  // If already a Data URL
  if (typeof imageSource === 'string' && imageSource.startsWith('data:')) {
    const commaIdx = imageSource.indexOf(',')
    const mimeMatch = imageSource.slice(0, commaIdx).match(/data:([^;]+)/)
    return {
      mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg',
      data: imageSource.slice(commaIdx + 1),
    }
  }

  // If Blob or File
  if (typeof Blob !== 'undefined' && imageSource instanceof Blob) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(imageSource)
    })
    const commaIdx = dataUrl.indexOf(',')
    return {
      mimeType: imageSource.type || 'image/jpeg',
      data: dataUrl.slice(commaIdx + 1),
    }
  }

  // If raw ImageData or pixel buffer { data, width, height }
  if (typeof imageSource === 'object' && imageSource.data && imageSource.width && imageSource.height) {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas')
      canvas.width = imageSource.width
      canvas.height = imageSource.height
      const ctx = canvas.getContext('2d')
      if (imageSource instanceof ImageData) {
        ctx.putImageData(imageSource, 0, 0)
      } else {
        const imgData = ctx.createImageData(imageSource.width, imageSource.height)
        imgData.data.set(imageSource.data)
        ctx.putImageData(imgData, 0, 0)
      }
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      const commaIdx = dataUrl.indexOf(',')
      return {
        mimeType: 'image/jpeg',
        data: dataUrl.slice(commaIdx + 1),
      }
    }
  }

  // If http/https URL string
  if (typeof imageSource === 'string' && (imageSource.startsWith('http://') || imageSource.startsWith('https://'))) {
    const res = await fetch(imageSource)
    const blob = await res.blob()
    return imageSourceToBase64(blob)
  }

  throw new Error('Unsupported imageSource format')
}

/**
 * Safely parses JSON response from Gemini, removing Markdown code fences if present.
 */
export function parseGeminiJsonResponse(rawText = '') {
  if (!rawText) return null
  let cleaned = String(rawText).trim()

  // Remove ```json ... ``` code fence
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim()
  }

  try {
    return JSON.parse(cleaned)
  } catch (err) {
    console.warn('[GeminiVision] JSON parse fallback on raw text:', err)
    // Attempt to extract JSON object substring
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
      } catch {}
    }
    return null
  }
}

/**
 * Identifies a spare part from an image using Google Gemini 1.5 Flash Vision.
 *
 * @param {string|Blob|File|ImageData} imageSource - The query photo
 * @param {Array<Object>} candidates - List of candidate spare parts from inventory
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=12000]
 * @returns {Promise<Object>} Structured match result
 */
export async function identifySparePartWithGemini(imageSource, candidates = [], options = {}) {
  const config = await getGeminiConfig()
  const apiKey = config.apiKey
  const serverManaged = config.serverManaged === true
  if (!apiKey && !serverManaged) {
    throw new Error('ยังไม่ได้กำหนด Google Gemini API Key')
  }

  const model = config.model || DEFAULT_GEMINI_MODEL
  const { mimeType, data: base64Data } = await imageSourceToBase64(imageSource)

  // Build a compact representation of inventory candidates to keep token usage minimal & fast
  const catalogList = candidates.slice(0, 100).map((p) => ({
    code: p.Part_Code || p.code || p.id || '',
    name: p.Part_Name_EN || p.Part_Name_TH || p.Name || p.name || '',
    cat: p.Category || p.category || '',
    spec: (p.Remark || p.Specification || p.Description || p.spec || '').slice(0, 100),
  }))

  const prompt = [
    `คุณคือ AI ผู้เชี่ยวชาญด้านอะไหล่และชิ้นส่วนเครื่องจักรสิ่งทอ (Textile Knitting Machine Spare Parts Specialist)`,
    `ภารกิจ: วิเคราะห์รูปถ่ายอะไหล่ที่ผู้ใช้ส่งมาอย่างละเอียด ตรวจสอบรูปทรง วัสดุ สี โครงสร้าง ประเภทชิ้นส่วน ตัวหนังสือ/รหัสสกรีน`,
    `แล้วนำมาเปรียบเทียบกับรายการอะไหล่ในคลังโรงงานด้านล่าง เพื่อค้นหาอะไหล่ที่ตรงกันมากที่สุด`,
    ``,
    `รายการอะไหล่ในคลัง:`,
    JSON.stringify(catalogList),
    ``,
    `ข้อกำหนดสำคัญ:`,
    `1. ดูรูปทรงและประเภทวัตถุจริงเป็นหลัก (ห้ามสับสนเพราะพื้นหลังสีขาวหรือแสง)`,
    `2. ระบุชื่อวัตถุที่ตรวจพบ (identified_object) และลักษณะสำคัญ (identified_features) เป็นภาษาไทย`,
    `3. ระบุรหัสอะไหล่ที่ตรงที่สุด (best_match_code) พร้อมค่าความมั่นใจ (confidence 0-100)`,
    `4. ให้เหตุผลการวิเคราะห์อย่างชัดเจน (reasoning) เช่น อธิบายว่าทำไมถึงตรงกับชิ้นนี้ และทำไมถึงไม่ใช่ชิ้นอื่น`,
    `5. ให้คะแนนความคล้ายของอะไหล่แต่ละชิ้น (similarity 0-100) โดยอะไหล่คนละประเภท (เช่น สายพาน vs ข้อต่อลม) ต้องได้คะแนนต่ำมาก (0-15%)`,
    ``,
    `ตอบกลับเป็น JSON ตามรูปแบบนี้เท่านั้น:`,
    `{`,
    `  "identified_object": "ชื่อวัตถุอะไหล่ที่เห็นในภาพ",`,
    `  "identified_features": "ลักษณะเด่นของอะไหล่ เช่น สี รูปทรง ขนาด เกลียว",`,
    `  "best_match_code": "รหัสอะไหล่ที่ตรงที่สุด (เช่น SP-062)",`,
    `  "best_match_confidence": 98,`,
    `  "reasoning": "คำอธิบายเหตุผลภาษาไทยสั้นๆ ชัดเจน",`,
    `  "ranked_candidates": [`,
    `    { "part_code": "SP-062", "similarity": 98, "reason": "ตรงกันทั้งประเภทและขนาด" },`,
    `    { "part_code": "SP-020", "similarity": 2, "reason": "คนละประเภท เป็นสายพาน" }`,
    `  ]`,
    `}`,
  ].join('\n')

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timeoutMs = options.timeoutMs || 25000
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null

  try {
    const { data, modelUsed } = await callGeminiGenerateContent({
      apiKey,
      model,
      serverManaged,
      body: {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      },
      signal: controller?.signal,
    })

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
    const parsed = parseGeminiJsonResponse(rawText)

    if (!parsed || !parsed.best_match_code) {
      throw new Error('Gemini API ส่งคืนรูปแบบคำตอบที่ไม่สมบูรณ์')
    }

    const rawConfidence = parsed.best_match_confidence ?? parsed.confidence
    const parsedConfidence = rawConfidence == null || (typeof rawConfidence === 'string' && rawConfidence.trim() === '')
      ? null
      : Number(rawConfidence)
    const confidence = Number.isFinite(parsedConfidence) ? parsedConfidence : 90

    return {
      identifiedObject: parsed.identified_object || 'ไม่ระบุประเภท',
      identifiedFeatures: parsed.identified_features || '',
      bestMatchCode: String(parsed.best_match_code).trim(),
      confidence,
      reasoning: parsed.reasoning || '',
      rankedCandidates: Array.isArray(parsed.ranked_candidates) ? parsed.ranked_candidates : [],
      modelUsed,
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}
