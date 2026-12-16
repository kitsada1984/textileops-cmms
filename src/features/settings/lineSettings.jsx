import { MessageSquare } from 'lucide-react'
import { LineOaToggle } from './lineOaToggle.jsx'
import { LineOaForm } from './lineOaForm.jsx'
import { LineNotifyForm } from './lineNotifyForm.jsx'
import { LineAppUrl } from './lineAppUrl.jsx'
import { LineOauthActions } from './lineOauthActions.jsx'
import { SectionCard } from './settingsComponents.jsx'

export function LineSettings({ canManageSecurityFields = true, line, setLine, lineContacts, lineContactLoading, lineTesting, lineIsOk, lineMsg, webhookCopied, setWebhookCopied, showLineToken, setShowLineToken, loadLineContactsList, addLineContact, saveLine, handleTestLine, toast }) {
  const isLineOaEnabled = line?.provider === 'line_oa' || Boolean(line?.channel_access_token)

  return (
      <SectionCard icon={MessageSquare} title="ตั้งค่าการแจ้งเตือน LINE (LINE Official Account & Group)">
        <div className="space-y-5">
      <LineOaToggle line={line} setLine={setLine} />

      {/* Moved to 'โควต้าฟรี > lineโควต้า' */}
      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
          <MessageSquare size={16} className="text-emerald-500 flex-shrink-0" />
          <span>สถานะโควต้า LINE Messaging API ถูกย้ายไปรวมไว้ที่เมนู <strong>โควต้าฟรี (lineโควต้า)</strong></span>
        </div>
        <a
          href="/d1-test?tab=line_quota"
          className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-all shadow-xs flex-shrink-0 text-center"
        >
          ดู lineโควต้า
        </a>
      </div>

      <LineOaForm canManageSecurityFields={canManageSecurityFields} line={line} setLine={setLine} lineContacts={lineContacts} lineContactLoading={lineContactLoading} webhookCopied={webhookCopied} setWebhookCopied={setWebhookCopied} showLineToken={showLineToken} setShowLineToken={setShowLineToken} loadLineContactsList={loadLineContactsList} addLineContact={addLineContact} />

      <LineNotifyForm canManageSecurityFields={canManageSecurityFields} line={line} setLine={setLine} />

      <LineAppUrl canManageSecurityFields={canManageSecurityFields} line={line} setLine={setLine} />

      <LineOauthActions canManageSecurityFields={canManageSecurityFields} line={line} setLine={setLine} lineTesting={lineTesting} lineIsOk={lineIsOk} lineMsg={lineMsg} saveLine={saveLine} handleTestLine={handleTestLine} toast={toast} />

        </div>
      </SectionCard>
  )
}
