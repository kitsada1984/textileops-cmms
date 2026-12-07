// functions/api/line-quota.js
// Cloudflare Pages Function: Fetch and calculate LINE Messaging API Quota & Usage
// Directly retrieves channel_access_token from D1 (appconfigs: line_settings)
// Guarantees zero credential leaks and calculates real-time usage metrics.
import {
  corsHeaders,
  getBearerToken,
  verifyAuthToken,
  resolveLiveAuthUser,
} from './_auth.js'
import {
  sendLinePush,
  resolveSupervisorPersonalLineIdServer,
  resolveSpareAppBaseUrl,
} from './line-dispatch.js'

const LINE_QUOTA_API = 'https://api.line.me/v2/bot/message/quota'
const LINE_CONSUMPTION_API = 'https://api.line.me/v2/bot/message/quota/consumption'
const LINE_BOT_INFO_API = 'https://api.line.me/v2/bot/info'

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context?.request),
  })
}

/**
 * Computes structured quota statistics from raw LINE API responses.
 * @param {object} quotaData - Response from /v2/bot/message/quota ({ type: 'limited'|'none', value?: number })
 * @param {object} consumptionData - Response from /v2/bot/message/quota/consumption ({ totalUsage: number })
 * @param {object} botInfo - Response from /v2/bot/info
 * @param {object} options - Optional config (warningThreshold: percent number)
 */
export function computeLineQuotaStats(quotaData = {}, consumptionData = {}, botInfo = null, options = {}) {
  const isUnlimited = quotaData.type === 'none'
  const limit = isUnlimited ? null : (Number(quotaData.value) || 0)
  const used = Number(consumptionData.totalUsage) || 0
  const remaining = isUnlimited ? null : Math.max(0, limit - used)

  let percent = 0
  if (!isUnlimited && limit > 0) {
    percent = Number(((used / limit) * 100).toFixed(1))
  }

  const warningThreshold = Number(options.warningThreshold) || 15
  const remainingPercent = isUnlimited ? 100 : Number((100 - percent).toFixed(1))

  let level = 'normal'
  let isLowQuota = false
  if (!isUnlimited && limit > 0) {
    if (percent >= 95 || remaining <= 15) {
      level = 'critical'
      isLowQuota = true
    } else if (remainingPercent <= warningThreshold || remaining <= Math.round(limit * (warningThreshold / 100))) {
      level = 'warning'
      isLowQuota = true
    } else if (percent >= 80) {
      level = 'warning'
    }
  }

  const warningTitle = isLowQuota
    ? (level === 'critical' ? '🚨 โควต้า LINE เข้าขั้นวิกฤต (< 5%)' : `⚠️ โควต้า LINE ใกล้หมด (< ${warningThreshold}%)`)
    : null
  const warningMessage = isLowQuota
    ? `โควต้าข้อความ Push ประจำเดือนเหลือเพียง ${remaining} ข้อความ (คงเหลือ ${remainingPercent}%) กรุณาระวังข้อความแจ้งซ่อมส่งไม่ถึงช่าง`
    : null

  return {
    ok: true,
    is_unlimited: isUnlimited,
    type: quotaData.type || 'limited',
    limit,
    used,
    remaining,
    percent,
    remaining_percent: remainingPercent,
    warning_threshold: warningThreshold,
    level,
    is_low_quota: isLowQuota,
    warning_title: warningTitle,
    warning_message: warningMessage,
    bot_info: botInfo ? {
      display_name: botInfo.displayName || '',
      picture_url: botInfo.pictureUrl || '',
      basic_id: botInfo.basicId || '',
    } : null,
    last_updated: new Date().toISOString(),
  }
}

/**
 * Builds a rich Flex Message for LINE Quota alerts (both test and automated alerts).
 */
export function buildQuotaAlertFlexMessage({ stats, appBaseUrl = '', isTest = false }) {
  const isCritical = stats.level === 'critical'
  const headerColor = isCritical ? '#e11d48' : '#d97706'
  const title = isTest
    ? '🧪 [ทดสอบระบบ] แจ้งเตือนโควต้า LINE'
    : (isCritical ? '🚨 แจ้งเตือนวิกฤต: โควต้า LINE เข้าขั้นวิกฤต' : '⚠️ แจ้งเตือน: โควต้า LINE Messaging API ใกล้หมด')

  const resolvedBase = resolveSpareAppBaseUrl(appBaseUrl, 'https://textileops-cmms.pages.dev') || 'https://textileops-cmms.pages.dev'
  const webUrl = `${resolvedBase}/settings`

  return [
    {
      type: 'flex',
      altText: title,
      contents: {
        type: 'bubble',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: headerColor,
          paddingTop: '14px',
          paddingBottom: '14px',
          paddingStart: '16px',
          paddingEnd: '16px',
          contents: [
            {
              type: 'text',
              text: title,
              weight: 'bold',
              color: '#ffffff',
              size: 'md',
              wrap: true,
            },
            {
              type: 'text',
              text: 'TextileOps CMMS (ระบบแจ้งเตือนบำรุงรักษา)',
              color: '#ffffffcc',
              size: 'xxs',
              margin: 'xs',
            },
          ],
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingTop: '16px',
          paddingBottom: '16px',
          paddingStart: '16px',
          paddingEnd: '16px',
          spacing: 'md',
          contents: [
            {
              type: 'box',
              layout: 'vertical',
              backgroundColor: isCritical ? '#fff1f2' : '#fffbeb',
              cornerRadius: '8px',
              paddingAll: '12px',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: `📊 โควต้าคงเหลือ: ${stats.remaining?.toLocaleString() || 0} / ${stats.limit?.toLocaleString() || 0} ข้อความ`,
                  weight: 'bold',
                  size: 'sm',
                  color: isCritical ? '#9f1239' : '#92400e',
                },
                {
                  type: 'text',
                  text: `• ใช้งานไปแล้ว: ${stats.used?.toLocaleString() || 0} ข้อความ (${stats.percent}%)`,
                  size: 'xs',
                  color: '#475569',
                },
                {
                  type: 'text',
                  text: `• คงเหลือ: ${stats.remaining_percent}% (เกณฑ์เตือนที่ ${stats.warning_threshold}%)`,
                  size: 'xs',
                  color: '#475569',
                },
              ],
            },
            {
              type: 'text',
              text: isTest
                ? 'นี่คือข้อความทดสอบเพื่อยืนยันว่าการส่งแจ้งเตือนโควต้าไปยัง LINE ส่วนตัวของหัวหน้าช่างทำงานได้ถูกต้อง 100%'
                : 'คำเตือน: หากโควต้าหมด ข้อความแจ้งซ่อมเครื่องจักรจะไม่ถูกส่งไปยังช่าง กรุณาตรวจสอบหรืออัปเกรดแพ็กเกจใน LINE OA Manager',
              size: 'xs',
              color: '#64748b',
              wrap: true,
            },
          ],
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingTop: '8px',
          paddingBottom: '14px',
          paddingStart: '16px',
          paddingEnd: '16px',
          contents: [
            {
              type: 'button',
              action: {
                type: 'uri',
                label: '⚙️ เปิดดูสถานะโควต้าใน PWA',
                uri: webUrl,
              },
              style: 'primary',
              color: headerColor,
              height: 'sm',
            },
          ],
        },
      },
    },
  ]
}

/**
 * Main GET handler for /api/line-quota
 */
export async function onRequestGet({ request, env }) {
  const jsonHeaders = {
    ...corsHeaders(request),
    'Content-Type': 'application/json',
  }

  const db = env?.DB || env?.textileops_db
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth) auth = await resolveLiveAuthUser(db, auth)
  if (!auth || auth._inactive) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }),
      { status: 401, headers: jsonHeaders }
    )
  }
  if (auth.role !== 'admin') {
    return new Response(
      JSON.stringify({ ok: false, error: 'Forbidden: admin access required' }),
      { status: 403, headers: jsonHeaders }
    )
  }

  try {

    // 1. Resolve Channel Access Token & Warning Threshold from D1 or ENV
    let token = (env?.LINE_CHANNEL_ACCESS_TOKEN || '').trim()
    let warningThreshold = 15

    if (db && typeof db.prepare === 'function') {
      try {
        const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
        if (row?.value) {
          const cfg = JSON.parse(row.value)
          if (!token && cfg?.channel_access_token) {
            token = String(cfg.channel_access_token).trim()
          }
          if (cfg?.quota_warning_threshold) {
            warningThreshold = Number(cfg.quota_warning_threshold) || 15
          }
        }
      } catch (err) {
        console.warn('[LINE Quota] DB token lookup failed:', err?.message)
      }
    }

    if (!token) {
      return new Response(
        JSON.stringify({
          ok: false,
          not_configured: true,
          error: 'ยังไม่ได้กำหนด Channel Access Token ในระบบการตั้งค่า LINE',
        }),
        { status: 200, headers: jsonHeaders }
      )
    }

    // 2. Fetch Quota and Consumption from LINE Messaging API in parallel
    const authHeader = { Authorization: `Bearer ${token}` }

    const [quotaRes, consumptionRes, botInfoRes] = await Promise.all([
      fetch(LINE_QUOTA_API, { headers: authHeader }),
      fetch(LINE_CONSUMPTION_API, { headers: authHeader }),
      fetch(LINE_BOT_INFO_API, { headers: authHeader }).catch(() => null),
    ])

    if (quotaRes.status === 401 || consumptionRes.status === 401) {
      return new Response(
        JSON.stringify({
          ok: false,
          invalid_token: true,
          error: 'Channel Access Token ไม่ถูกต้องหรือหมดอายุ (LINE API 401 Unauthorized)',
        }),
        { status: 200, headers: jsonHeaders }
      )
    }

    if (!quotaRes.ok || !consumptionRes.ok) {
      const qErr = await quotaRes.text().catch(() => '')
      const cErr = await consumptionRes.text().catch(() => '')
      return new Response(
        JSON.stringify({
          ok: false,
          error: `ดึงข้อมูลจาก LINE API ไม่สำเร็จ (Quota: ${quotaRes.status}, Usage: ${consumptionRes.status})`,
          details: { quotaError: qErr, consumptionError: cErr },
        }),
        { status: 502, headers: jsonHeaders }
      )
    }

    const quotaData = await quotaRes.json()
    const consumptionData = await consumptionRes.json()
    const botInfoData = botInfoRes && botInfoRes.ok ? await botInfoRes.json().catch(() => null) : null

    const stats = computeLineQuotaStats(quotaData, consumptionData, botInfoData, { warningThreshold })

    return new Response(JSON.stringify(stats), {
      status: 200,
      headers: jsonHeaders,
    })
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์ LINE',
      }),
      { status: 500, headers: jsonHeaders }
    )
  }
}

/**
 * POST handler for /api/line-quota:
 * Dispatches a test or automated low-quota alert directly to the supervisor's personal LINE ID.
 */
export async function onRequestPost({ request, env }) {
  const jsonHeaders = {
    ...corsHeaders(request),
    'Content-Type': 'application/json',
  }

  const db = env?.DB || env?.textileops_db
  let auth = await verifyAuthToken(env, getBearerToken(request))
  if (auth) auth = await resolveLiveAuthUser(db, auth)
  if (!auth || auth._inactive) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid token' }),
      { status: 401, headers: jsonHeaders }
    )
  }
  if (auth.role !== 'admin') {
    return new Response(
      JSON.stringify({ ok: false, error: 'Forbidden: admin access required' }),
      { status: 403, headers: jsonHeaders }
    )
  }

  try {
    const body = await request.json().catch(() => ({}))
    const isTest = body?.action === 'test_alert'

    let token = (env?.LINE_CHANNEL_ACCESS_TOKEN || '').trim()
    let supervisorId = ''
    let appBaseUrl = ''
    let warningThreshold = 15

    if (db && typeof db.prepare === 'function') {
      try {
        const row = await db.prepare("SELECT value FROM appconfigs WHERE key = 'line_settings' LIMIT 1").first()
        if (row?.value) {
          const cfg = JSON.parse(row.value)
          if (!token && cfg?.channel_access_token) token = String(cfg.channel_access_token).trim()
          if (cfg?.app_base_url) {
            const origin = (() => { try { return new URL(request.url).origin } catch { return '' } })()
            appBaseUrl = resolveSpareAppBaseUrl(cfg.app_base_url, origin || 'https://textileops-cmms.pages.dev')
          }
          if (cfg?.quota_warning_threshold) warningThreshold = Number(cfg.quota_warning_threshold) || 15
          supervisorId = resolveSupervisorPersonalLineIdServer(cfg)
        }
      } catch (err) {
        console.warn('[LINE Quota Alert] D1 config lookup failed:', err?.message)
      }
    }

    if (!token) {
      return new Response(
        JSON.stringify({ ok: false, error: 'ไม่พบ Channel Access Token ในระบบ' }),
        { status: 400, headers: jsonHeaders }
      )
    }

    if (!supervisorId) {
      return new Response(
        JSON.stringify({ ok: false, error: 'ไม่พบ User ID LINE ของหัวหน้าช่างในระบบ กรุณาตั้งค่าหัวหน้างานก่อน' }),
        { status: 400, headers: jsonHeaders }
      )
    }

    // Fetch quota & consumption from LINE
    const authHeader = { Authorization: `Bearer ${token}` }
    const [quotaRes, consumptionRes] = await Promise.all([
      fetch(LINE_QUOTA_API, { headers: authHeader }),
      fetch(LINE_CONSUMPTION_API, { headers: authHeader }),
    ])

    if (!quotaRes.ok || !consumptionRes.ok) {
      return new Response(
        JSON.stringify({ ok: false, error: 'ไม่สามารถดึงข้อมูลโควต้าจาก LINE API เพื่อส่งแจ้งเตือนได้' }),
        { status: 502, headers: jsonHeaders }
      )
    }

    const quotaData = await quotaRes.json()
    const consumptionData = await consumptionRes.json()
    const stats = computeLineQuotaStats(quotaData, consumptionData, null, { warningThreshold })

    // Build rich Flex Message
    const flexMessages = buildQuotaAlertFlexMessage({ stats, appBaseUrl, isTest })

    // Send single push to supervisor's personal LINE ID
    const pushRes = await sendLinePush(token, supervisorId, flexMessages)

    if (!pushRes.ok) {
      return new Response(
        JSON.stringify({ ok: false, error: pushRes.error || 'ส่งแจ้งเตือนเข้า LINE ไม่สำเร็จ' }),
        { status: 502, headers: jsonHeaders }
      )
    }

    return new Response(
      JSON.stringify({
        ok: true,
        sent_to: supervisorId,
        is_test: isTest,
        stats,
        message: `ส่งข้อความแจ้งเตือนโควต้าไปยัง LINE ส่วนตัวหัวหน้าช่าง (${supervisorId}) สำเร็จเรียบร้อย`,
      }),
      { status: 200, headers: jsonHeaders }
    )
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err.message || 'เกิดข้อผิดพลาดในการส่งข้อความแจ้งเตือน' }),
      { status: 500, headers: jsonHeaders }
    )
  }
}
