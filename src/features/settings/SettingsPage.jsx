import { useState, useEffect, useRef } from 'react'
import { TelegramSettings } from './telegramSettings.jsx'
import { LineSettings } from './lineSettings.jsx'
import { AiVisionSettings } from './aiVisionSettings.jsx'
import { RepairIssueSettings } from './repairIssueSettings.jsx'
import { R2QuotaMonitor } from './R2QuotaMonitor.jsx'
import { AdminSecurityModal } from './adminSecurityModal.jsx'
import { db, getActiveDbProvider } from '../../api/dbClient'
import { getAuthToken, setAuthToken } from '../../api/d1Client'
import {
  Save, Database, User, Shield,
  Smartphone, Download, Bell,
  AlertTriangle, KeyRound, Sparkles, ExternalLink, BookOpen
} from 'lucide-react'
import { useT } from '../../contexts/LanguageContext'
import { useAuth, hashPassword, hashSaltedPassword } from '../../contexts/AuthContext'
import { APP_VERSION, APP_BUILD_DATE } from '../../version'
import { fetchTelegramContacts, loadTelegramSettings, saveTelegramSettings, saveTelegramSettingsDB, loadTelegramSettingsDB, testTelegram } from '../../utils/telegram'
import { fetchLineContacts, loadLineSettings, saveLineSettingsDB, loadLineSettingsDB, testLineNotification, DEFAULT_LINE_SETTINGS } from '../../utils/line'
import { useRealtimeTables } from '../../api/realtimeSync'
import { useToast } from '../../components/ui/Toast'
import usePagePerms from '../../hooks/usePagePerms'
import { syncNotificationTechsToRegistry } from '../../utils/technicianSync'
import { telegramAdminSchema } from '../../schemas/telegramAdminSchema'
import * as geminiVision from '../../utils/geminiVision'

import Card from '../../components/ui/Card'
import { TABLES, SectionCard } from './settingsComponents.jsx'

const DEFAULT_GEMINI_MODEL = geminiVision.DEFAULT_GEMINI_MODEL

async function assertAppConfigReadable(key) {
  const res = await db.from('appconfigs').select('value').eq('key', key).maybeSingle()
  if (res?.error) {
    throw new Error(res.error.message || `อ่านการตั้งค่า ${key} ไม่สำเร็จ`)
  }
  if (typeof res?.data?.value === 'string' && res.data.value.trim()) {
    JSON.parse(res.data.value)
  }
}

function parseTelegramSettingsValue(raw) {
  const cfg = JSON.parse(raw)
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Error('Invalid telegram_settings payload')
  }
  return cfg
}

export default function SettingsPage() {
  const { t } = useT()
  const { user, refreshUser } = useAuth()
  const { canEdit, canDelete } = usePagePerms('settings')
  const toast = useToast()
  const [counts,     setCounts]     = useState({})
  const [currentPwd, setCurrentPwd] = useState('')
  const [newPwd,     setNewPwd]     = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [pwdMsg,     setPwdMsg]     = useState('')
  const [pwdLoading, setPwdLoading] = useState(false)

  const [tg,        setTg]         = useState(() => {
    const saved = loadTelegramSettings()
    if (!saved.admins) saved.admins = [{ name: 'กฤษดา (Admin)', chat_id: '6981653027' }]
    if (!saved.supervisors) saved.supervisors = saved.supervisor_chat_id ? [{ name: 'Supervisor', chat_id: saved.supervisor_chat_id }] : []
    if (!saved.technicians) saved.technicians = saved.technician_chat_id ? [{ name: 'ช่างเทคนิค', chat_id: saved.technician_chat_id }] : []
    return saved
  })
  const [tgMsg,     setTgMsg]      = useState('')
  const [tgTesting, setTgTesting]  = useState(false)
  const [tgContacts, setTgContacts] = useState([])
  const [tgContactLoading, setTgContactLoading] = useState(false)

  // Admin Management & Double-Confirmation Password Security Modal
  const [adminModalOpen, setAdminModalOpen] = useState(false)
  const [adminModalMode, setAdminModalMode] = useState('add') // 'add' | 'edit' | 'delete'
  const [adminModalIndex, setAdminModalIndex] = useState(-1)
  const [adminFormName, setAdminFormName] = useState('')
  const [adminFormChatId, setAdminFormChatId] = useState('')
  const [adminAuthPwd, setAdminAuthPwd] = useState('')
  const [adminAuthError, setAdminAuthError] = useState('')
  const [adminStep, setAdminStep] = useState(1) // 1: Password Auth, 2: Final Double Confirmation
  const [adminSubmitting, setAdminSubmitting] = useState(false)
  const [showAdminPwd, setShowAdminPwd] = useState(false)

  // LINE Notification State
  const [line, setLine] = useState(DEFAULT_LINE_SETTINGS)
  const [lineMsg, setLineMsg] = useState('')
  const [lineIsOk, setLineIsOk] = useState(true)
  const [lineTesting, setLineTesting] = useState(false)
  const [showLineToken, setShowLineToken] = useState(false)
  const [lineContacts, setLineContacts] = useState([])
  const [lineContactLoading, setLineContactLoading] = useState(false)
  const [webhookCopied, setWebhookCopied] = useState(false)

  // Gemini AI Vision State
  const [geminiKey, setGeminiKey] = useState('')
  const [geminiModel, setGeminiModel] = useState(DEFAULT_GEMINI_MODEL)
  const [geminiTesting, setGeminiTesting] = useState(false)
  const [geminiSaving, setGeminiSaving] = useState(false)
  const [showGeminiKey, setShowGeminiKey] = useState(false)
  const [geminiStatus, setGeminiStatus] = useState(null)
  const [geminiServerManaged, setGeminiServerManaged] = useState(false)
  const [settingsLoadErrors, setSettingsLoadErrors] = useState({ tg: false, line: false, gemini: false })
  const settingsLoadErrorsRef = useRef({ tg: false, line: false, gemini: false })
  const reloadSeqRef = useRef(0)
  const geminiVersionRef = useRef(null)
  const dirtySectionsRef = useRef({ tg: false, line: false, gemini: false })
  const markSettingsLoadErrors = (nextErrors) => {
    const normalized = {
      tg: Boolean(nextErrors?.tg),
      line: Boolean(nextErrors?.line),
      gemini: Boolean(nextErrors?.gemini),
    }
    settingsLoadErrorsRef.current = normalized
    setSettingsLoadErrors(normalized)
  }
  const canManageSecurityFields = user?.role === 'admin'

  const updateTg = (updater) => {
    dirtySectionsRef.current.tg = true
    setTg(updater)
  }
  const updateLine = (updater) => {
    dirtySectionsRef.current.line = true
    setLine(updater)
  }
  const updateGeminiKey = (val) => {
    dirtySectionsRef.current.gemini = true
    setGeminiKey(val)
  }
  const updateGeminiModel = (val) => {
    dirtySectionsRef.current.gemini = true
    setGeminiModel(val)
  }

  const reloadSettings = async () => {
    const seq = ++reloadSeqRef.current
    const stale = () => seq !== reloadSeqRef.current
    const nextErrors = { ...settingsLoadErrorsRef.current }
    try {
      if (!adminModalOpen) {
        try {
          const { data, error: tgReadErr } = await db.from('appconfigs').select('value').eq('key', 'telegram_settings').maybeSingle()
          if (stale()) return
          if (tgReadErr) throw tgReadErr
          if (data?.value) {
            // Validate even while dirty so a failed/cloud-unreadable config
            // still blocks saving; only skip applying it over the draft.
            const cfg = parseTelegramSettingsValue(data.value)
            if (!dirtySectionsRef.current.tg && !adminModalOpen) {
              if (!cfg.admins) cfg.admins = cfg.supervisors?.length ? cfg.supervisors : [{ name: 'กฤษดา (Admin)', chat_id: '6981653027' }]
              if (!cfg.supervisors) cfg.supervisors = []
              if (!cfg.technicians) cfg.technicians = []
              setTg(cfg)
              saveTelegramSettings(cfg)
            }
            nextErrors.tg = false
          } else {
            nextErrors.tg = false
          }
        } catch {
          nextErrors.tg = true
        }
      }
      try {
        await assertAppConfigReadable('line_settings')
        if (stale()) return
        if (!dirtySectionsRef.current.line) {
          const lineCfg = await loadLineSettingsDB({ throwOnCloudError: true })
          if (stale()) return
          if (!dirtySectionsRef.current.line && lineCfg) setLine(lineCfg)
        }
        nextErrors.line = false
      } catch {
        nextErrors.line = true
      }
      try {
        await assertAppConfigReadable('gemini_settings')
        if (stale()) return
        if (!dirtySectionsRef.current.gemini) {
          const geminiResult = typeof geminiVision.refreshGeminiConfig === 'function'
            ? await geminiVision.refreshGeminiConfig()
            : { config: await geminiVision.getGeminiConfig(), updatedAt: null }
          if (stale()) return
          if (!dirtySectionsRef.current.gemini) {
            const geminiCfg = geminiResult?.config ?? geminiResult
            geminiVersionRef.current = geminiResult && typeof geminiResult === 'object' && 'config' in geminiResult
              ? (geminiResult.updatedAt ?? null)
              : null
            if (geminiCfg) {
              setGeminiKey(geminiCfg.apiKey || '')
              setGeminiServerManaged(Boolean(
                !String(geminiCfg.apiKey || '').trim() && geminiCfg.isEnabled === true
              ))
              const loadedModel = geminiCfg.model || DEFAULT_GEMINI_MODEL
              setGeminiModel(
                loadedModel.startsWith('gemini-1.5') || loadedModel === 'gemini-2.5-flash'
                  ? DEFAULT_GEMINI_MODEL
                  : loadedModel
              )
            } else {
              setGeminiKey('')
              setGeminiServerManaged(false)
              setGeminiModel(DEFAULT_GEMINI_MODEL)
            }
          }
        }
        nextErrors.gemini = false
      } catch {
        nextErrors.gemini = true
      }
    } finally {
      if (!stale()) markSettingsLoadErrors(nextErrors)
    }
  }

  const reloadCounts = () => {
    Promise.allSettled(
      TABLES.map(([tb]) => db.from(tb).select('id', { count: 'exact', head: true }))
    ).then(results => {
      const c = {}
      results.forEach((r, i) => {
        c[TABLES[i][0]] = r.status === 'fulfilled' ? (r.value.count ?? '—') : '—'
      })
      setCounts(c)
    })
  }

  useEffect(() => {
    const seq = ++reloadSeqRef.current
    const stale = () => seq !== reloadSeqRef.current
    ;(async () => {
      const loadErrors = { tg: false, line: false, gemini: false }
      try {
        const { data, error: tgReadErr } = await db
          .from('appconfigs')
          .select('value')
          .eq('key', 'telegram_settings')
          .maybeSingle()
        if (stale()) return
        if (tgReadErr) {
          loadErrors.tg = true
        } else if (data?.value) {
          // Validate even while dirty so malformed/unreadable config still
          // blocks saving; only skip applying it over the draft.
          const cfg = parseTelegramSettingsValue(data.value)
          if (!dirtySectionsRef.current.tg) {
            if (!cfg.admins) cfg.admins = cfg.supervisors?.length ? cfg.supervisors : [{ name: 'กฤษดา (Admin)', chat_id: '6981653027' }]
            if (!cfg.supervisors) cfg.supervisors = []
            if (!cfg.technicians) cfg.technicians = []
            setTg(cfg)
            saveTelegramSettings(cfg)
          }
        } else {
          // DB genuinely empty (not read error) — populate state and only seed DB if privileged
          if (!dirtySectionsRef.current.tg) {
            const local = loadTelegramSettings()
            if (!local.admins) local.admins = [{ name: 'กฤษดา (Admin)', chat_id: '6981653027' }]
            if (!local.supervisors) local.supervisors = []
            if (!local.technicians) local.technicians = []
            setTg(local)
            if (canEdit) saveTelegramSettingsDB(local).catch(() => {})
          }
        }
      } catch {
        if (!stale()) loadErrors.tg = true
      }

      // Load LINE settings from DB. Validate even while dirty so not reading
      // an unreadable config never bypasses the save guard.
      try {
        await assertAppConfigReadable('line_settings')
        if (stale()) return
        const lineCfg = await loadLineSettingsDB({ throwOnCloudError: true })
        if (stale()) return
        if (!dirtySectionsRef.current.line && lineCfg) setLine(lineCfg)
      } catch {
        if (!stale()) loadErrors.line = true
      }
      try {
        await assertAppConfigReadable('gemini_settings')
        if (stale()) return
        if (!dirtySectionsRef.current.gemini) {
          const geminiResult = typeof geminiVision.refreshGeminiConfig === 'function'
            ? await geminiVision.refreshGeminiConfig()
            : { config: await geminiVision.getGeminiConfig(), updatedAt: null }
          if (stale()) return
          if (!dirtySectionsRef.current.gemini) {
            const geminiCfg = geminiResult?.config ?? geminiResult
            geminiVersionRef.current = geminiResult && typeof geminiResult === 'object' && 'config' in geminiResult
              ? (geminiResult.updatedAt ?? null)
              : null
            if (geminiCfg) {
              setGeminiKey(geminiCfg.apiKey || '')
              setGeminiServerManaged(Boolean(
                !String(geminiCfg.apiKey || '').trim() && geminiCfg.isEnabled === true
              ))
              const loadedModel = geminiCfg.model || DEFAULT_GEMINI_MODEL
              setGeminiModel(
                loadedModel.startsWith('gemini-1.5') || loadedModel === 'gemini-2.5-flash'
                  ? DEFAULT_GEMINI_MODEL
                  : loadedModel
              )
            } else {
              setGeminiKey('')
              setGeminiServerManaged(false)
              setGeminiModel(DEFAULT_GEMINI_MODEL)
            }
          }
        }
      } catch {
        if (!stale()) loadErrors.gemini = true
      }
      if (!stale()) markSettingsLoadErrors(loadErrors)
    })()
  }, [])

  useEffect(() => {
    reloadCounts()
  }, [])

  useRealtimeTables(['appconfigs'], () => {
    reloadSettings()
  }, { syncOnFocus: false })

  useRealtimeTables(TABLES.map(t => t[0]), () => {
    reloadCounts()
  })

  const verifySupabasePassword = async (plain, storedHash, storedSalt) => {
    if (!storedHash) return false
    const expected = await hashPassword(storedSalt ? `${storedSalt}${plain}` : plain)
    return expected === storedHash
  }

  const changePassword = async () => {
    setPwdMsg('')
    if (!newPwd) { setPwdMsg(t('set_pwd_req')); return }
    if (newPwd.length < 6) { setPwdMsg(t('set_pwd_short')); return }
    if (newPwd !== confirmPwd) { setPwdMsg('รหัสผ่านไม่ตรงกัน'); return }
    if (!currentPwd) {
      setPwdMsg('กรุณาระบุรหัสผ่านปัจจุบัน')
      return
    }

    const isD1 = getActiveDbProvider() === 'd1'
    setPwdLoading(true)
    try {
      if (isD1) {
        const token = getAuthToken()
        const res = await fetch('/api/d1/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ currentPassword: currentPwd, newPassword: newPwd }),
        })
        const result = await res.json().catch(() => ({}))
        if (!res.ok || !result.ok) {
          throw new Error(result.error || 'เปลี่ยนรหัสผ่านไม่สำเร็จ')
        }
        // Password change bumps token_version and invalidates every old token;
        // keep this session alive with the freshly issued one.
        if (result.token) setAuthToken(result.token)
      } else {
        const { data: userRow, error: readErr } = await db
          .from('users')
          .select('id, password_hash, password_salt')
          .eq('id', user.id)
          .maybeSingle()
        if (readErr) throw new Error(readErr.message)
        const currentOk = await verifySupabasePassword(currentPwd, userRow?.password_hash, userRow?.password_salt)
        if (!currentOk) throw new Error('รหัสผ่านปัจจุบันไม่ถูกต้อง')

        const nextCreds = typeof hashSaltedPassword === 'function'
          ? await hashSaltedPassword(newPwd)
          : { salt: null, hash: await hashPassword(newPwd) }
        const { error } = await db
          .from('users')
          .update({
            password_hash: nextCreds.hash,
            password_salt: nextCreds.salt,
            updated_at: new Date().toISOString(),
          })
          .eq('id', user.id)

        if (error) throw new Error(error.message)
      }
      setPwdMsg(t('set_pwd_ok'))
      setCurrentPwd('')
      setNewPwd('')
      setConfirmPwd('')
    } catch (e) {
      setPwdMsg(e.message)
    }
    setPwdLoading(false)
  }

  const isOk = pwdMsg.includes('✓') || pwdMsg.toLowerCase().includes('success') || pwdMsg.includes('สำเร็จ')

  const blockSaveWhenSettingsLoadFailed = (section) => {
    if (!settingsLoadErrors?.[section]) return false
    toast.error(
      'โหลดการตั้งค่าไม่สำเร็จ',
      'กรุณารีเฟรชหน้าก่อนบันทึกเพื่อป้องกันการเขียนทับค่าเดิม'
    )
    return true
  }

  const findPreservedSettingsFields = (submitted, persisted, fields) => {
    if (!submitted || !persisted) return []
    return fields.filter((field) => {
      if (!Object.prototype.hasOwnProperty.call(submitted, field)) return false
      if (!Object.prototype.hasOwnProperty.call(persisted, field)) return false
      return JSON.stringify(submitted[field] ?? null) !== JSON.stringify(persisted[field] ?? null)
    })
  }

  const saveTg = async () => {
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    if (blockSaveWhenSettingsLoadFailed('tg')) return
    try {
      const prevTgTechs = loadTelegramSettings()?.technicians || []
      await saveTelegramSettingsDB(tg)
      const persistedTg = loadTelegramSettings()
      setTg(persistedTg)
      dirtySectionsRef.current.tg = false
      const preservedFields = canManageSecurityFields
        ? []
        : findPreservedSettingsFields(
            tg,
            persistedTg,
            ['admins', 'supervisors', 'technicians', 'needle_keepers', 'technician_chat_id']
          )
      if (preservedFields.length > 0) {
        const msg = `บันทึกบางส่วนแล้ว: ฟิลด์ที่ต้องใช้สิทธิ์ Admin ไม่ถูกเปลี่ยน (${preservedFields.join(', ')})`
        setTgMsg(msg)
        toast.warning('บันทึกบางส่วนแล้ว (ต้องใช้สิทธิ์ Admin)', `ไม่ได้เปลี่ยนแปลง: ${preservedFields.join(', ')}`)
      } else {
        // The settings are already saved; a registry-mirror failure is a warning,
        // not a failed save.
        let syncResult = null
        try {
          syncResult = await syncNotificationTechsToRegistry(persistedTg.technicians, 'TELEGRAM', {
            previousNotificationTechs: prevTgTechs,
          })
        } catch (syncErr) {
          console.warn('Technician registry sync warning (Telegram):', syncErr)
          toast.warning('บันทึกการตั้งค่าแล้ว แต่ซิงค์ทะเบียนช่างไม่สำเร็จ', syncErr?.message || '')
        }
        if (syncResult?.createdCount > 0) {
          setTgMsg(`บันทึกแล้ว ✓ (เพิ่มเข้าทะเบียนช่าง ${syncResult.createdCount} ท่าน: ${syncResult.createdNames.join(', ')})`)
          toast.success('บันทึกและซิงค์ทะเบียนช่างสำเร็จ', `เพิ่มช่างใหม่เข้าทะเบียนช่าง: ${syncResult.createdNames.join(', ')}`)
        } else if (syncResult?.updatedCount > 0) {
          setTgMsg('บันทึกแล้ว ✓ (อัปเดตเชื่อมโยงทะเบียนช่างเรียบร้อย)')
        } else {
          setTgMsg('บันทึกแล้ว ✓')
        }
      }
    } catch (e) {
      setTgMsg(`ผิดพลาด: ${e.message}`)
      toast.error('เกิดข้อผิดพลาดในการบันทึก', e.message)
    }
    setTimeout(() => setTgMsg(''), 5000)
  }

  const handleTestTg = async () => {
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    if (settingsLoadErrors?.tg) {
      toast.error('โหลดการตั้งค่าไม่สำเร็จ', 'กรุณารีเฟรชหน้าก่อนทดสอบเพื่อป้องกันการเขียนทับค่าเดิม')
      return
    }
    setTgTesting(true); setTgMsg('')
    try {
      await saveTelegramSettingsDB(tg)   // save current state first before testing
      dirtySectionsRef.current.tg = false
      setTg(loadTelegramSettings())
      const r = await testTelegram()
      setTgMsg(r.ok ? '✓ ส่งข้อความทดสอบสำเร็จ' : `ผิดพลาด: ${r.description || r.error || 'unknown'}`)
    } catch (e) {
      setTgMsg(`ผิดพลาด: ${e.message}`)
    }
    setTgTesting(false)
  }

  const saveLine = async () => {
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    if (blockSaveWhenSettingsLoadFailed('line')) return
    try {
      const prevLineTechs = loadLineSettings()?.technicians || []
      await saveLineSettingsDB(line)
      const persistedLine = loadLineSettings()
      setLine(persistedLine)
      dirtySectionsRef.current.line = false
      setLineIsOk(true)
      const preservedFields = canManageSecurityFields
        ? []
        : findPreservedSettingsFields(
            line,
            persistedLine,
            ['admins', 'supervisors', 'technicians', 'needle_keepers']
          )
      if (preservedFields.length > 0) {
        const msg = `บันทึกบางส่วนแล้ว: ฟิลด์ที่ต้องใช้สิทธิ์ Admin ไม่ถูกเปลี่ยน (${preservedFields.join(', ')})`
        setLineMsg(msg)
        toast.warning('บันทึกบางส่วนแล้ว (ต้องใช้สิทธิ์ Admin)', `ไม่ได้เปลี่ยนแปลง: ${preservedFields.join(', ')}`)
      } else {
        // The settings are already saved; a registry-mirror failure is a warning,
        // not a failed save.
        let syncResult = null
        try {
          syncResult = await syncNotificationTechsToRegistry(persistedLine.technicians, 'LINE', {
            previousNotificationTechs: prevLineTechs,
          })
        } catch (syncErr) {
          console.warn('Technician registry sync warning (LINE):', syncErr)
          toast.warning('บันทึกการตั้งค่าแล้ว แต่ซิงค์ทะเบียนช่างไม่สำเร็จ', syncErr?.message || '')
        }
        if (syncResult?.createdCount > 0) {
          setLineMsg(`บันทึกการตั้งค่า LINE สำเร็จ ✓ (เพิ่มเข้าทะเบียนช่าง ${syncResult.createdCount} ท่าน: ${syncResult.createdNames.join(', ')})`)
          toast.success('บันทึกและซิงค์ทะเบียนช่างสำเร็จ', `เพิ่มช่างใหม่เข้าทะเบียนช่าง: ${syncResult.createdNames.join(', ')}`)
        } else if (syncResult?.updatedCount > 0) {
          setLineMsg('บันทึกการตั้งค่า LINE สำเร็จ ✓ (อัปเดตเชื่อมโยงทะเบียนช่างเรียบร้อย)')
        } else {
          setLineMsg('บันทึกการตั้งค่า LINE สำเร็จ ✓')
        }
      }
    } catch (e) {
      setLineIsOk(false)
      setLineMsg(`ผิดพลาด: ${e.message}`)
      toast.error('เกิดข้อผิดพลาดในการบันทึก', e.message)
    }
    setTimeout(() => setLineMsg(''), 5000)
  }

  const handleTestLine = async () => {
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    if (settingsLoadErrors?.line) {
      toast.error('โหลดการตั้งค่าไม่สำเร็จ', 'กรุณารีเฟรชหน้าก่อนทดสอบเพื่อป้องกันการเขียนทับค่าเดิม')
      return
    }
    setLineTesting(true)
    setLineMsg('')
    try {
      await saveLineSettingsDB(line)
      dirtySectionsRef.current.line = false
      setLine(loadLineSettings())
      const r = await testLineNotification()
      if (r.ok) {
        setLineIsOk(true)
        setLineMsg('✓ ส่งข้อความแจ้งเตือนทดสอบเข้า LINE สำเร็จเรียบร้อย!')
      } else {
        setLineIsOk(false)
        setLineMsg(`ผิดพลาด: ${r.error || 'ไม่สามารถส่งข้อความเข้า LINE ได้'}`)
      }
    } catch (e) {
      setLineIsOk(false)
      setLineMsg(`ผิดพลาด: ${e.message}`)
    }
    setLineTesting(false)
  }

  const handleTestGemini = async () => {
    if (!canManageSecurityFields) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะผู้ดูแลระบบเท่านั้นที่ทดสอบ Gemini API Key ได้')
      return
    }
    if (!geminiKey.trim()) {
      toast.warning('กรุณาระบุ Gemini API Key ก่อนทดสอบ')
      return
    }
    setGeminiTesting(true)
    setGeminiStatus(null)
    try {
      const res = await geminiVision.testGeminiConnection(geminiKey, geminiModel)
      const activeModel = res?.modelUsed || geminiModel
      if (res?.modelUsed && res.modelUsed !== geminiModel) {
        setGeminiModel(res.modelUsed)
      }
      setGeminiStatus({ ok: true, text: `เชื่อมต่อสำเร็จ! โมเดล ${activeModel} พร้อมใช้งาน` })
      toast.success('เชื่อมต่อ Google Gemini สำเร็จ', `API Key ใช้งานได้ปกติ (${activeModel})`)
    } catch (err) {
      setGeminiStatus({ ok: false, text: err.message || 'เชื่อมต่อไม่สำเร็จ' })
      toast.error('ทดสอบการเชื่อมต่อไม่สำเร็จ', err.message)
    } finally {
      setGeminiTesting(false)
    }
  }

  const handleSaveGemini = async () => {
    if (!canManageSecurityFields && geminiKey.trim()) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะผู้ดูแลระบบเท่านั้นที่จัดการ Gemini API Key ได้')
      return
    }
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    if (blockSaveWhenSettingsLoadFailed('gemini')) return
    setGeminiSaving(true)
    try {
      const trimmedKey = geminiKey.trim()
      const payload = {
        apiKey: trimmedKey,
        model: geminiModel,
        // A server-managed key stays enabled when a non-admin saves the model;
        // an explicit new key enables it, and an admin clearing the key disables.
        isEnabled: trimmedKey ? true : geminiServerManaged,
      }
      if (typeof geminiVision.saveGeminiConfigVersioned === 'function') {
        await geminiVision.saveGeminiConfigVersioned(payload, {
          expectedUpdatedAt: geminiVersionRef.current,
        })
        const fresh = typeof geminiVision.refreshGeminiConfig === 'function'
          ? await geminiVision.refreshGeminiConfig().catch(() => null)
          : null
        if (fresh) {
          geminiVersionRef.current = fresh.updatedAt ?? null
          const freshCfg = fresh.config
          if (freshCfg) {
            setGeminiServerManaged(Boolean(
              !String(freshCfg.apiKey || '').trim() && freshCfg.isEnabled === true
            ))
          }
        }
      } else {
        await geminiVision.saveGeminiConfig(payload)
      }
      dirtySectionsRef.current.gemini = false
      toast.success('บันทึกการตั้งค่า Gemini AI สำเร็จ', 'ระบบพร้อมสำหรับการค้นหาอะไหล่ด้วยภาพแบบ AI Vision (ความแม่นยำ 98%+)')
    } catch (err) {
      if (err?.code === 'GEMINI_CONFIG_CONFLICT' && typeof geminiVision.refreshGeminiConfig === 'function') {
        const fresh = await geminiVision.refreshGeminiConfig().catch(() => null)
        if (fresh) geminiVersionRef.current = fresh.updatedAt ?? null
      }
      toast.error('บันทึกไม่สำเร็จ', err.message)
    } finally {
      setGeminiSaving(false)
    }
  }

  const loadLineContactsList = async () => {
    setLineContactLoading(true)
    setLineMsg('')
    try {
      const r = await fetchLineContacts()
      if (r.ok && r.contacts) {
        setLineContacts(r.contacts)
        setLineIsOk(true)
        setLineMsg(r.contacts.length
          ? `✓ พบผู้ใช้ที่ทัก LINE บอท ${r.contacts.length} บัญชี`
          : 'ยังไม่พบบัญชี LINE ใหม่ ให้ช่างหรือหัวหน้าเปิดแชตกับบอทแล้วพิมพ์ข้อความทักทายก่อนครับ')
      } else {
        setLineIsOk(false)
        setLineMsg('ไม่พบรายชื่อในระบบ Webhook')
      }
    } catch (e) {
      setLineIsOk(false)
      setLineMsg(`ผิดพลาด: ${e.message}`)
    }
    setLineContactLoading(false)
  }

  const addLineContact = (role, contact) => {
    let key = 'supervisors'
    let label = 'หัวหน้างาน'
    if (role === 'technician') {
      key = 'technicians'
      label = 'ช่างเทคนิค'
    } else if (role === 'needle_keeper') {
      key = 'needle_keepers'
      label = 'ผู้ดูแลเข็ม'
    }
    updateLine((p) => {
      const current = p[key] || []
      if (current.some((item) => item.user_id === contact.user_id)) return p
      return { ...p, [key]: [...current, { name: contact.name, user_id: contact.user_id }] }
    })
    setLineIsOk(true)
    setLineMsg(`เพิ่ม ${contact.name} ใน ${label} เรียบร้อยแล้ว (กดบันทึกการตั้งค่าเพื่อเริ่มใช้งานและซิงค์เข้าทะเบียนช่าง)`)
  }

  const loadTgContacts = async () => {
    setTgContactLoading(true); setTgMsg('')
    try {
      const r = await fetchTelegramContacts(tg.bot_token)
      if (!r.ok) {
        setTgMsg(`ผิดพลาด: ${r.error || 'ไม่สามารถดึงรายชื่อจาก Telegram ได้'}`)
      } else {
        setTgContacts(r.contacts || [])
        setTgMsg((r.contacts || []).length
          ? `พบรายชื่อจาก Telegram ${r.contacts.length} รายการ`
          : 'ยังไม่พบรายชื่อ ให้ผู้ใช้เปิดแชตกับบอทแล้วกด Start หรือส่งข้อความก่อน')
      }
    } catch (e) {
      setTgMsg(`ผิดพลาด: ${e.message}`)
    }
    setTgContactLoading(false)
  }

  const handleVerifyAdminPassword = async (e) => {
    e?.preventDefault()
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    setAdminAuthError('')
    if (!adminAuthPwd) {
      setAdminAuthError('กรุณากรอกรหัสผ่านเพื่อดำเนินการ')
      return
    }
    if (adminModalMode !== 'delete') {
      const parseResult = telegramAdminSchema.safeParse({
        name: adminFormName,
        chat_id: adminFormChatId,
      })
      if (!parseResult.success) {
        setAdminAuthError(parseResult.error.issues[0]?.message || 'ข้อมูลแอดมินไม่ถูกต้อง')
        return
      }
    }

    setAdminSubmitting(true)
    try {
      if (getActiveDbProvider() === 'd1') {
        const res = await fetch('/api/d1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: user?.username, password: adminAuthPwd }),
        })
        const result = await res.json().catch(() => ({}))
        if (!res.ok || !result.ok) {
          setAdminAuthError('รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง')
          setAdminSubmitting(false)
          return
        }
      } else {
        const { data, error } = await db
          .from('users')
          .select('id, role, password_hash, password_salt')
          .eq('id', user?.id)
          .maybeSingle()

        const validPwd = data && (await verifySupabasePassword(adminAuthPwd, data.password_hash, data.password_salt))
        if (error || !validPwd) {
          setAdminAuthError('รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง')
          setAdminSubmitting(false)
          return
        }
      }

      setAdminStep(2)
    } catch (err) {
      setAdminAuthError(`เกิดข้อผิดพลาดในการตรวจสอบ: ${err.message}`)
    }
    setAdminSubmitting(false)
  }

  const handleConfirmAdminAction = async () => {
    if (!canEdit) {
      toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
      return
    }
    if (blockSaveWhenSettingsLoadFailed('tg')) return
    setAdminSubmitting(true)
    try {
      let updatedAdmins = [...(tg.admins || [])]
      let actionDesc = ''

      if (adminModalMode === 'add') {
        updatedAdmins.push({ name: adminFormName.trim(), chat_id: adminFormChatId.trim() })
        actionDesc = `เพิ่มแอดมิน ${adminFormName.trim()}`
      } else if (adminModalMode === 'edit') {
        if (adminModalIndex >= 0 && adminModalIndex < updatedAdmins.length) {
          updatedAdmins[adminModalIndex] = { name: adminFormName.trim(), chat_id: adminFormChatId.trim() }
          actionDesc = `แก้ไขข้อมูลแอดมิน ${adminFormName.trim()}`
        }
      } else if (adminModalMode === 'delete') {
        const removed = updatedAdmins[adminModalIndex]?.name || 'แอดมิน'
        updatedAdmins = updatedAdmins.filter((_, i) => i !== adminModalIndex)
        actionDesc = `ลบแอดมิน ${removed}`
      }

      const newTg = { ...tg, admins: updatedAdmins }
      await saveTelegramSettingsDB(newTg)
      dirtySectionsRef.current.tg = false
      setTg(loadTelegramSettings())

      setAdminModalOpen(false)
      toast.success('บันทึกสำเร็จ', `${actionDesc} เรียบร้อยแล้ว`)
      setTgMsg(`${actionDesc} เรียบร้อยแล้ว ✓`)
    } catch (err) {
      setAdminAuthError(`เกิดข้อผิดพลาดในการบันทึก: ${err.message}`)
      toast.error('เกิดข้อผิดพลาด', err.message)
    }
    setAdminSubmitting(false)
  }

  const addTgContact = (role, contact) => {
    if (role === 'admin') {
      if (!canEdit) {
        toast.error('ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์แก้ไขการตั้งค่าระบบ')
        return
      }
      setAdminModalMode('add')
      setAdminModalIndex(-1)
      setAdminFormName(contact.name || '')
      setAdminFormChatId(contact.chat_id || '')
      setAdminAuthPwd('')
      setAdminAuthError('')
      setAdminStep(1)
      setAdminModalOpen(true)
      return
    }
    let key = 'supervisors'
    let label = 'หัวหน้างาน'
    if (role === 'technician') {
      key = 'technicians'
      label = 'ช่าง'
    } else if (role === 'needle_keeper') {
      key = 'needle_keepers'
      label = 'ผู้ดูแลเข็ม'
    }
    updateTg(p => {
      const current = p[key] || []
      if (current.some(item => item.chat_id === contact.chat_id)) return p
      return { ...p, [key]: [...current, { name: contact.name, chat_id: contact.chat_id }] }
    })
    setTgMsg(`เพิ่ม ${contact.name} ใน ${label} แล้ว (กดบันทึกเพื่อเริ่มใช้งานและซิงค์เข้าทะเบียนช่าง)`)
  }

  const tgIsOk = tgMsg.startsWith('✓') || tgMsg.includes('สำเร็จ') || tgMsg.includes('บันทึกแล้ว') || tgMsg.includes('พบรายชื่อ') || tgMsg.includes('เพิ่ม ')

  return (
    <div className="space-y-6 max-w-2xl">

      {/* DB Info */}
      <SectionCard icon={Database} title={t('set_db_title')}>
        <div className="space-y-0 -mx-6 -mb-6">
          {[
            ['รหัสโปรเจกต์', <code key="pid" style={{background:'var(--bg-thead)',padding:'2px 8px',borderRadius:6,fontSize:11,fontFamily:'monospace'}}>fyulqejkzuhwppstezko</code>],
            ['ภูมิภาค',   'ap-northeast-1 (Tokyo)'],
            ['ฐานข้อมูล', <span key="db" style={{color:'#10b981',fontWeight:600}}>PostgreSQL ✓</span>],
            ['ระบบล็อกอิน', <span key="auth" style={{color:'#10b981',fontWeight:600}}>ล็อกอินกำหนดเอง ✓</span>],
          ].map(([k, v], i, arr) => (
            <div key={k} className="flex items-center justify-between px-6 py-3 text-sm"
              style={{borderBottom: i < arr.length-1 ? '1px solid var(--border-subtle)' : 'none'}}>
              <span style={{color:'var(--text-500)'}}>{k}</span>
              <span style={{color:'var(--text-900)'}}>{v}</span>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Table record counts */}
      <SectionCard icon={Database} title={t('set_tables')}>
        <div className="space-y-0 -mx-6 -mb-6">
          {TABLES.map(([table, label], i) => (
            <div key={table} className="flex items-center justify-between px-6 py-2.5 text-sm"
              style={{borderBottom: i < TABLES.length-1 ? '1px solid var(--border-subtle)' : 'none'}}>
              <span style={{color:'var(--text-700)'}}>{label}</span>
              <div className="flex items-center gap-3">
                <code className="text-xs font-mono" style={{color:'var(--text-400)'}}>{table}</code>
                <span className="font-bold w-8 text-right tabular-nums" style={{color:'var(--text-900)'}}>{counts[table] ?? '...'}</span>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Current user info */}
      <SectionCard icon={User} title={t('set_cur_user')}>
        <div className="space-y-0 -mx-6 -mb-6">
          {[
            ['ชื่อผู้ใช้', user?.username],
            ['ชื่อ-นามสกุล', user?.full_name || '—'],
            ['บทบาท', <span key="role" style={{
              padding:'2px 10px', borderRadius:20, fontSize:11, fontWeight:700,
              textTransform:'uppercase', letterSpacing:'0.06em',
              background:'rgba(99,102,241,0.12)', color:'#818cf8',
              border:'1px solid rgba(99,102,241,0.2)',
            }}>{user?.role}</span>],
            ['User ID', <code key="uid" style={{background:'var(--bg-thead)',padding:'2px 8px',borderRadius:6,fontSize:10,fontFamily:'monospace',color:'var(--text-400)'}}>{user?.id ? `${String(user.id).slice(0,18)}…` : '—'}</code>],
            ['เวอร์ชันระบบ', <span key="ver" style={{fontWeight:700,color:'var(--text-900)'}}>{APP_VERSION}</span>],
            ['วันที่เผยแพร่', <span key="bdate" style={{color:'var(--text-500)',fontSize:12}}>{APP_BUILD_DATE}</span>],
          ].map(([k, v], i, arr) => (
            <div key={k} className="flex items-center justify-between px-6 py-3 text-sm"
              style={{borderBottom: i < arr.length-1 ? '1px solid var(--border-subtle)' : 'none'}}>
              <span style={{color:'var(--text-500)'}}>{k}</span>
              <span style={{color:'var(--text-900)'}}>{v}</span>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Telegram / QR settings */}
      <TelegramSettings canEdit={canEdit} canManageSecurityFields={canManageSecurityFields} tg={tg} setTg={updateTg} tgContacts={tgContacts} tgContactLoading={tgContactLoading} tgTesting={tgTesting} tgIsOk={tgIsOk} tgMsg={tgMsg} loadTgContacts={loadTgContacts} addTgContact={addTgContact} saveTg={saveTg} handleTestTg={handleTestTg} setAdminModalMode={setAdminModalMode} setAdminModalIndex={setAdminModalIndex} setAdminFormName={setAdminFormName} setAdminFormChatId={setAdminFormChatId} setAdminAuthPwd={setAdminAuthPwd} setAdminAuthError={setAdminAuthError} setAdminStep={setAdminStep} setAdminModalOpen={setAdminModalOpen} />


      {/* LINE Notification Settings */}
      <LineSettings canManageSecurityFields={canManageSecurityFields} line={line} setLine={updateLine} lineContacts={lineContacts} lineContactLoading={lineContactLoading} lineTesting={lineTesting} lineIsOk={lineIsOk} lineMsg={lineMsg} webhookCopied={webhookCopied} setWebhookCopied={setWebhookCopied} showLineToken={showLineToken} setShowLineToken={setShowLineToken} loadLineContactsList={loadLineContactsList} addLineContact={addLineContact} saveLine={saveLine} handleTestLine={handleTestLine} toast={toast} />


      {/* ── GOOGLE GEMINI AI VISION SETTINGS ─────────────────────── */}
      <AiVisionSettings canManageSecurityFields={canManageSecurityFields} geminiKey={geminiKey} setGeminiKey={updateGeminiKey} geminiModel={geminiModel} setGeminiModel={updateGeminiModel} showGeminiKey={showGeminiKey} setShowGeminiKey={setShowGeminiKey} geminiTesting={geminiTesting} geminiStatus={geminiStatus} setGeminiStatus={setGeminiStatus} geminiSaving={geminiSaving} handleSaveGemini={handleSaveGemini} handleTestGemini={handleTestGemini} />

      {/* ── CLOUDFLARE R2 STORAGE QUOTA MONITOR ─────────────────── */}
      <R2QuotaMonitor isEnabled={canEdit} />

      {/* ── REPAIR ISSUE OPTIONS SETTINGS (EASY vs COMPLEX) ───────── */}
      <RepairIssueSettings canEdit={canEdit} />


      {/* Change password */}
      <SectionCard icon={Shield} title={t('set_change_pwd')}>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="label">รหัสผ่านปัจจุบัน</label>
              <input className="input" type="password" value={currentPwd}
                onChange={e => setCurrentPwd(e.target.value)}
                placeholder="กรอกรหัสผ่านปัจจุบัน" />
            </div>
            <div>
              <label className="label">{t('set_pwd_label')}</label>
              <input className="input" type="password" value={newPwd}
                onChange={e => setNewPwd(e.target.value)}
                placeholder="รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)" />
            </div>
            <div>
              <label className="label">ยืนยันรหัสผ่าน</label>
              <input className="input" type="password" value={confirmPwd}
                onChange={e => setConfirmPwd(e.target.value)}
                placeholder="พิมพ์รหัสผ่านซ้ำ" />
            </div>
          </div>

          {pwdMsg && (
            <div className="text-sm px-4 py-2.5 rounded-xl" style={{
              color: isOk ? '#10b981' : '#ef4444',
              background: isOk ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.08)',
              border: `1px solid ${isOk ? 'rgba(16,185,129,0.2)' : 'rgba(239,68,68,0.2)'}`,
            }}>{pwdMsg}</div>
          )}

          <button className="btn-primary" onClick={changePassword} disabled={pwdLoading}>
            <Save size={14}/> {pwdLoading ? t('saving') : t('set_pwd_btn')}
          </button>
        </div>
      </SectionCard>

{/* User Manual Documentation Card */}
      <SectionCard icon={BookOpen} title="คู่มือการใช้งานระบบ (User Manual & Documentation)">
        <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <p>
            คู่มือการใช้งานระบบ TextileOps CMMS ฉบับสมบูรณ์ ({APP_VERSION}) ครอบคลุม 14 เมนูหลัก พร้อมภาพประกอบจริงจากระบบ ขั้นตอนการบันทึกงานซ่อม การนับเวลา SLA 12 ชม./วัน และแนวปฏิบัติหน้างาน
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <a
              href="/manual/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary px-4 py-2 text-xs flex items-center gap-2"
              style={{ background: 'linear-gradient(135deg, #059669, #10b981)', textDecoration: 'none', color: '#ffffff' }}
            >
              <BookOpen size={14} />
              <span>เปิดดูคู่มือออนไลน์ (Interactive Web)</span>
              <ExternalLink size={12} />
            </a>
            <a
              href="/manual/TextileOps_CMMS_User_Manual.pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 text-xs flex items-center gap-2 rounded-xl font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-750 transition-colors"
              style={{ textDecoration: 'none' }}
            >
              <Download size={14} />
              <span>ดาวน์โหลดคู่มือ PDF (A4 คมชัด)</span>
            </a>
          </div>
        </div>
      </SectionCard>

      {/* PWA Mobile App Card */}
      <SectionCard icon={Smartphone} title="แอปพลิเคชันมือถือ (PWA Mobile App)">
        <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <p>
            ท่านสามารถติดตั้ง <b>TextileOps CMMS</b> เป็นแอปพลิเคชันลงบนหน้าจอมือถือ (Android / iPhone / iPad) เพื่อเปิดใช้งานแบบเต็มหน้าจอ (Full Screen) รวดเร็ว และรองรับการแจ้งเตือนงานซ่อม
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={() => {
                localStorage.removeItem('pwa_prompt_dismissed')
                window.location.reload()
              }}
              className="btn-primary px-4 py-2 text-xs flex items-center gap-2"
            >
              <Download size={14} />
              <span>แสดงปุ่มติดตั้งแอปบนมือถือ</span>
            </button>
          </div>
        </div>
      </SectionCard>

      {/* Admin Security Gate Modal (2-Step Confirmation + Password Verification) */}
      <AdminSecurityModal adminModalOpen={adminModalOpen} setAdminModalOpen={setAdminModalOpen} adminSubmitting={adminSubmitting} adminModalMode={adminModalMode} adminFormName={adminFormName} setAdminFormName={setAdminFormName} adminFormChatId={adminFormChatId} setAdminFormChatId={setAdminFormChatId} adminAuthPwd={adminAuthPwd} setAdminAuthPwd={setAdminAuthPwd} adminAuthError={adminAuthError} setAdminAuthError={setAdminAuthError} adminStep={adminStep} setAdminStep={setAdminStep} showAdminPwd={showAdminPwd} setShowAdminPwd={setShowAdminPwd} handleVerifyAdminPassword={handleVerifyAdminPassword} handleConfirmAdminAction={handleConfirmAdminAction} user={user} />


    </div>
  )
}
