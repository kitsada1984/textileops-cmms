# System-wide bug-hunt report — เว็บทั้งระบบ (read-only)

**วันที่:** 2026-12-15
**HEAD ที่ตรวจ:** `58291ea`
**Baseline "การแก้ล่าสุด":** `5dc13fe..58291ea` (7 commits ล่าสุด)
**โหมด:** ตรวจและรายงานเท่านั้น ไม่แก้โค้ด/ไฟล์ในรอบตรวจ
**Method:** 5 finders (logic / error handling / edge / concurrency / API-security) → 4 adversarial verifier batches

## สรุปผล

- Unique candidates: 33
- **CONFIRMED: 32** (A 25 / B 4 / C 3)
- **REFUTED: 1** (M1 — RepairPage StepApprove rollback เป็น accepted R6 design ที่ test lock ไว้)
- Known accepted per `AGENTS.md` §4: C3, C5 (ไม่ต้องแก้)

| หมวด | Critical | High | Medium | Low | รวม |
|---|---:|---:|---:|---:|---:|
| **A — บัคเก่า (มีอยู่ก่อน `5dc13fe`)** | 0 | 9 | 11 | 5 | **25** |
| **B — บัคใหม่ (เกิดจาก `5dc13fe..58291ea`)** | 0 | 1 | 1 | 2 | **4** |
| **C — ความเสี่ยง (ยังไม่พัง แต่มีโอกาสพัง)** | 0 | 0 | 3 | 0 | **3** |
| **รวม** | **0** | **10** | **15** | **7** | **32** |

> หมายเหตุ: finder เสนอ Critical 2 รายการ (last-admin TOCTOU, SpareParts stock) แต่ verifier ปรับเป็น High หลังตรวจเงื่อนไขการเกิด; ไม่มี Critical ที่ยืนยันแล้วในรอบนี้

---

## หมวด A — บัคเก่า (มีอยู่ก่อนการแก้ล่าสุด) — 25 รายการ

### A-01 [High] LINE bot auto-provision ผู้ใช้ภายนอกเป็น active viewer + ส่ง magic login link
- **ตำแหน่ง:** `functions/api/line-webhook.js` — `upsertLineUserInDb` (55-68, 115-150, 384-430, 456-513, 598-611); `functions/api/auth/line/login.js` (170-181, 204-235)
- **อาการ/เงื่อนไข:** ผู้ใช้ LINE ใดก็ได้ที่เพิ่ม OA สาธารณะ `@418mmtcs` แล้วส่ง follow/message จะถูกสร้างเป็น `users` active role `viewer` พร้อมสิทธิ์ดูทุกเมนู (รวม `logs`) และได้รับ magic login link ในข้อความตอบกลับทันที; ผู้ใช้ที่ถูกลบรวมถึง hardcoded supervisor id จะถูกสร้างกลับเป็น `admin`
- **หลักฐาน:** webhook เรียก `upsertLineUserInDb` ทุก direct event โดยไม่มี allowlist/approval; `defaultRole = isSupervisorId ? 'admin' : ... || 'viewer'`; magic URL ถูกส่งใน reply ทุก message/follow; `login.js` แลก token เป็น session ปกติ — **ยืนยันแล้ว**
- **แนวทางแก้:** ปิด auto-provision หรือบังคับ allowlist/approval (inactive รอ admin), ไม่ส่ง magic link ก่อนอนุมัติ, ไม่คืนสิทธิ์ admin จาก supervisor id ที่ถูกลบแล้ว

### A-02 [High] Legacy Node/Vercel API ไม่ตรวจ live role/revocation + `line-notify` ไม่มี target allowlist
- **ตำแหน่ง:** `api/_nodeAuth.js:30-48` — `verifyBearerPayload`; `api/line-notify.js:29-35,43-106`; `api/sheets-sync.js:187-197`; `api/drive-upload.js:202-208`
- **อาการ/เงื่อนไข:** token ที่เซ็นแล้วมีอายุ 7 วันและไม่ตรวจ `token_version`/live status → ผู้ใช้ที่ถูกระงับ/ลด role ยังเรียก endpoint ได้; `api/line-notify.js` รับ `targetId`/messages อิสระแล้วยิงด้วย LINE token ขององค์กร; `api/sheets-sync.js` ไม่ตรวจ viewer; verifier live-probe พบ legacy Vercel endpoints ยัง live
- **หลักฐาน:** `api/_nodeAuth.js` ตรวจแค่ signature/exp ไม่มี DB check; `api/line-notify.js` ไม่มี `resolveAllowedLineTargets` แบบ Functions; `vercel.json` rewrite `/api/(.*)` — **ยืนยันแล้ว (โค้ด + live probe)**
- **แนวทางแก้:** ตรวจ live `users`/`token_version`/role หรือปิด `api/*` legacy; เพิ่ม target allowlist/role check ให้ตรงกับ Functions

### A-03 [High] PII ทะเบียนช่างรั่วเข้า `auditlogs` ที่ทุก role อ่านได้
- **ตำแหน่ง:** `functions/api/d1/query.js` — `logAuditEvent` (1259-1270), SELECT auditlogs (1313-1378, 1366-1368), `sanitizeRowForRole` (613-641, 1592-1599)
- **อาการ/เงื่อนไข:** การบันทึก/ลบ legacy row `workorders.WO_ID='SYS_TECHNICIANS'` เก็บ `Comment` ที่มี `Line_ID/Telegram_ID/Phone/User_ID` ครบลง `oldDiff/newDiff` ของ `auditlogs`; `sanitizeRowForRole` ไม่มี case `auditlogs` → viewer อ่านได้ทั้งหมด
- **หลักฐาน:** redaction มีเฉพาะ `users`/`appconfigs`; SELECT auditlogs คืนแถวดิบ; INSERT/UPDATE/DELETE ของ workorders เก็บ Comment เต็ม — **ยืนยันแล้ว**
- **แนวทางแก้:** redact `SYS_TECHNICIANS` old/new ใน `logAuditEvent`; จำกัด/sanitize การอ่าน `auditlogs` ของ non-admin และล้างข้อมูลเก่า

### A-04 [High] Last-admin check เป็น TOCTOU — concurrent demote/delete ลบ admin สุดท้ายได้
- **ตำแหน่ง:** `functions/api/d1/query.js` — `wouldRemoveLastActiveAdmin` (823-867), `onRequestPost` (1088), UPDATE (1573-1575)
- **อาการ/เงื่อนไข:** มี admin 2 คน A,B; A demote/delete B พร้อมกับ B demote/delete A; ทั้งสอง SELECT เห็น 2 admins และ affectedCount=1<2 ผ่าน guard ทั้งคู่ ก่อน UPDATE แยกคำสั่ง commit ต่อกัน → เหลือ admin 0 คน
- **หลักฐาน:** SELECT admin list (826-829) แยกจาก UPDATE (1573-1575) ไม่มี transaction/conditional guard — **ยืนยันแล้ว** (verifier ปรับ Critical→High)
- **แนวทางแก้:** รวม guard+UPDATE ใน `db.batch()`/conditional UPDATE เดียว และตรวจ `meta.changes = 0` → 409

### A-05 [High] SpareParts edit เขียน `Stock_Qty` ทั้งแถวทับ stock ที่เปลี่ยนผ่าน CAS (รวมกรณี live-read fail fallback snapshot)
- **ตำแหน่ง:** `src/features/spareparts/SpareParts.jsx` — `submit` (782-815); `src/utils/inventory.js` — `resolveLatestPartRecord` (264-281); `src/api/supabaseClient.js` — `update` (297-310)
- **อาการ/เงื่อนไข:** (1) A เปิด modal แก้ metadata (`Stock_Qty=10`) ระหว่างนั้น B เบิก 3 → 7; A save payload มี `Stock_Qty=10` แล้ว `api.update` WHERE id อย่างเดียว → stock กลับเป็น 10 โดย `stockDelta=0` ไม่มี StockTxn; (2) ถ้า `get` ล้มเหลวชั่วคราว `resolveLatestPartRecord` คืน snapshot เก่าแล้วเขียนทับ
- **หลักฐาน:** `SpareParts.jsx:782-815`; `inventory.js:276-280` catch non-missing return snapshot; `supabaseClient.js:297-310` `.update(nextPayload).eq('id',id)` ไม่มี CAS — **ยืนยันแล้ว** (verifier ปรับ Critical→High)
- **แนวทางแก้:** metadata-only patch + `updateCas(expectedUpdatedAt)`; แก้ stock ผ่าน `updateStockCas` + txn; abort เมื่อ live read ล้มเหลวชั่วคราว

### A-06 [High] PO receive สร้าง pending StockTxn marker ก่อน stock CAS แล้วทิ้ง marker เมื่อ CAS แพ้
- **ตำแหน่ง:** `src/features/purchasing/Purchasing.jsx` — `updateSparePartStock` (831-843), replay (662-706), catch (1454-1473); `src/features/purchasing/purchaseOrderUtils.jsx` — `resolvePOReceiveReplay` (703-718)
- **อาการ/เงื่อนไข:** marker pendingTxn ถูกสร้างก่อน `updateStockCas`; ถ้า CAS 409 อื่นเปลี่ยน stock ระหว่างนั้น marker ไม่ถูกลบ (ไม่เข้า rollbackOps) → retry เห็น marker เก่าแล้วได้ `conflict` บล็อกการรับ หรือ `skip` แล้วบันทึก PO ว่า RECEIVED โดยไม่ apply ส่วนต่าง
- **หลักฐาน:** `Purchasing.jsx:831-843` สร้าง marker ก่อน writePartStock; `:686-705` skip/conflict; `resolvePOReceiveReplay` ตัดสินจาก `live===Qty_After`/`Qty_Before` — **ยืนยันแล้ว**
- **แนวทางแก้:** ลบ marker ที่เพิ่งสร้างเมื่อ CAS ล้มเหลวแบบ definite 409 หรือทำ marker state PENDING + resolve แบบ delta/CAS ปัจจุบัน

### A-07 [High] QuickSparePartPurchaseModal คงรหัสอะไหล่เดิมเมื่อพิมพ์ชื่อใหม่ทับ → ออก PO/รับ stock ผิดรายการ
- **ตำแหน่ง:** `src/components/inventory/QuickSparePartPurchaseModal.jsx` — `handleSelectOrTypePartName` (283-321, บรรทัด 319); `src/features/purchasing/purchaseOrderUtils.jsx` — `isNewCatalogPOItem` (1215-1234)
- **อาการ/เงื่อนไข:** เปิด modal จากอะไหล่เดิม (`partCode` มีอยู่) หรือเลือกอะไหล่เดิมก่อน แล้วพิมพ์ชื่ออะไหล่ใหม่ที่ไม่ match รายการใด → branch ไม่เจอ match ยังใช้ `partCode: prev.partCode || ...`; `isNewCatalogPOItem` เห็นรหัสเดิมมีอยู่แล้วคืน false → ไม่สร้างอะไหล่ใหม่, immediate receipt ไปบวก stock/ledger ของอะไหล่เดิม
- **หลักฐาน:** `QuickSparePartPurchaseModal.jsx:316-320`; `purchaseOrderUtils.jsx:1223-1229`; `QuickSparePartPurchaseModal.jsx:69-96,142-183` — **ยืนยันแล้ว**
- **แนวทางแก้:** เมื่อชื่อใหม่ไม่ match ต้องเคลียร์/สร้าง `partCode` ใหม่ และเพิ่ม test เปลี่ยนชื่อในโหมด ORDERED/RECEIVED

### A-08 [High] ช่องโหว่สิทธิ์ยกเลิกใบแจ้งซ่อม: non-privileged ยกเลิก APPROVED/IN_PROGRESS ได้
- **ตำแหน่ง:** `src/features/workorders/RepairRequests.jsx` (462-471, 675-686, 1576-1591); `src/features/repairflow/repairSteps.jsx` (1191-1195, 1533-1544); `src/features/workorders/workOrderPermissions.js` (110-119)
- **อาการ/เงื่อนไข:** ผู้ใช้ `canEdit` หรือช่างที่ถูก assign เปลี่ยนสถานะใบแจ้งซ่อม active เป็น `CANCELLED` ได้ทาง (1) dropdown quick status (guard ตรวจเฉพาะ `isPendingDecision PENDING/REJECTED/CANCELLED`), (2) edit modal (`isPendingExit` false เมื่อสถานะเดิม active), (3) StepComplete ที่มี `CANCELLED` ใน `WORK_ORDER_STATUS_OPTIONS` และส่ง `closingStatus` ตรงเข้า `completeRepairRequest`
- **หลักฐาน:** `RepairRequests.jsx:464-471,677-686`; `repairSteps.jsx:1533-1544`; `repairSteps.jsx:1191-1208` — **ยืนยันแล้ว**
- **แนวทางแก้:** helper กลาง `requiresPrivilegedRepairTransition(prev,next)` เมื่อ next เป็น CANCELLED/REJECTED ทุก prior status; ใช้ทั้ง three paths + disable option

### A-09 [High] Deep link `action=interrupt` เปิดงานแทรกผิดใบสั่งงานเมื่อ `jobId`/`tech` ไม่พบ
- **ตำแหน่ง:** `src/features/workorders/WorkOrders.jsx` (930-962, fallback 956-958)
- **อาการ/เงื่อนไข:** URL `?action=interrupt&jobId=<deleted/missing>` หรือ `tech` หาไม่เจอ → fallback เลือกงาน `IN_PROGRESS` ใบแรกในระบบเสมอ แล้วเปิด interruption modal บนงานนั้น; ถ้ากดบันทึกจะเขียน log/ตัดช่างผิดงาน
- **หลักฐาน:** `WorkOrders.jsx:938-958`: ถ้า `targetJobId`/`targetTech` miss จะ `targetJob = allJobs.find(... IN_PROGRESS)` — **ยืนยันแล้ว**
- **แนวทางแก้:** ถ้ามี `jobId`/`tech` ระบุชัดเจนแต่หาไม่เจอ ให้หยุด/แจ้งเตือน/ล้าง URL; fallback เฉพาะเมื่อไม่มี identity

### A-10 [Medium] Tech roster mirror read-modify-upsert ทั้ง blob โดยไม่มี CAS ทับ token/secret/supervisors
- **ตำแหน่ง:** `src/features/workorders/workOrderTechSync.js` (49-84); `src/utils/line.js` (108-128); `src/utils/telegram.js` (51-67)
- **อาการ/เงื่อนไข:** Admin A แก้ `line_settings` (token/secret) ขณะ Admin B แก้ทะเบียนช่าง → mirror อ่าน blob เก่า แก้ technicians แล้ว upsert ทั้ง blob ทับค่าที่ A เพิ่งบันทึก; กลับกัน `saveLineSettingsDB`/`saveTelegramSettingsDB` อ่าน technicians เก่าแล้ว upsert ทับ roster ใหม่ได้
- **หลักฐาน:** `mirrorChannelRoster` `select('value')` → parse → `upsert` ไม่มี `.eq('updated_at')`; `line.js:114-123`, `telegram.js:60-61` — **ยืนยันแล้ว** (verifier ปรับ High→Medium)
- **แนวทางแก้:** CAS `appconfigs.updated_at` + retry merge หรือแยก technicians เป็นคีย์/อัปเดตเฉพาะ field

### A-11 [Medium] Inspection → Cylinder auto-sync เขียนแบบไม่มี CAS ทำให้ `Last_Check_Date`/Status ถอยหลังได้
- **ตำแหน่ง:** `src/features/pm/CenterCheck.jsx` (800-827); `src/features/pm/NeedleCondition.jsx` (694-720); `src/api/entities.js:115`; `src/api/supabaseClient.js:297-310`
- **อาการ/เงื่อนไข:** 2 inspections ของ cylinder เดียวกัน (วันที่เก่า/ใหม่) อ่าน live เดิมพร้อมกันแล้วต่าง `CylinderAPI.update` แบบ plain; ตัวเก่าเขียนทีหลังทับ date/status ของตัวใหม่ (หรือ transient get fail fallback snapshot ก็ได้)
- **หลักฐาน:** ทั้งสองไฟล์ live-read → ตรวจ monotonic → `CylinderAPI.update(cylId, fields)` โดยไม่มี `updated_at`/conditional — **ยืนยันแล้ว** (verifier ปรับ High→Medium)
- **แนวทางแก้:** ใช้ `updateCas(expectedUpdatedAt)` + retry monotonic check หรือ conditional SQL `Last_Check_Date <= incoming`

### A-12 [Medium] LINE magic token / QR login session ใช้แบบ read-then-delete จึง replay ได้
- **ตำแหน่ง:** `functions/api/auth/line/login.js` — `handleCheckSession` (83-121), magic exchange (135-154)
- **อาการ/เงื่อนไข:** สองคำขอใช้ `magic_token` เดียวกันอ่านค่าก่อนมีใคร DELETE ทั้งคู่ตรวจ consumed ไม่มีแล้วต่างออก token สำเร็จ; `check_session` poll พร้อมกันอ่าน authenticated row ก่อน delete ทั้งคู่จึงได้ bearer token เดิม
- **หลักฐาน:** `login.js:85-105` read → check → delete → return token; `:139-153` read → delete; ไม่มี atomic DELETE/UPDATE RETURNING — **ยืนยันแล้ว**
- **แนวทางแก้:** consume แบบ atomic (`DELETE ... RETURNING` / `UPDATE ... WHERE consumed IS NULL RETURNING`) ก่อนออก token; 0 row = expired

### A-13 [Medium] `getLiveTokenVersion` catch error เป็น 0 → mint token ที่ถูก revoke / false 401
- **ตำแหน่ง:** `functions/api/_auth.js` (147-158); `functions/api/d1/auth/login.js` (59-60); `functions/api/d1/auth/me.js` (31-33)
- **อาการ/เงื่อนไข:** ผู้ใช้มี `token_version > 0`; D1 error ชั่วคราวตอน SELECT → คืน 0 → login ออก token `ver:0` แต่ request ถัดไปเทียบ live version N → 401 ทันที; `/me` error ก็คืน 0 → valid session ถูก revoke 401
- **หลักฐาน:** `_auth.js:155-157` `catch { return 0 }`; `login.js:59-60`; `me.js:31-34` — **ยืนยันแล้ว**
- **แนวทางแก้:** แยก missing column ออกจาก transient error (throw/500), อย่า mint token ver 0 เมื่ออ่านไม่ได้

### A-14 [Medium] LINE webhook read failure เขียนทับ `line_contacts` เหลือ contact ล่าสุดรายการเดียว
- **ตำแหน่ง:** `functions/api/line-webhook.js` — `getConfigValue` (26-34), POST (373-376, 407-421, 644-646)
- **อาการ/เงื่อนไข:** `SELECT line_contacts` ล้มเหลวชั่วคราว → getConfigValue คืน null → `contacts=[]` → event ถัดไป push contact ใหม่แล้ว `saveConfigValue` เขียนทั้ง blob → รายชื่อเดิมหาย; (parse error จริงจะ throw 500 ไม่ใช่เคสหลัก)
- **หลักฐาน:** `getConfigValue` catch คืน null; `:644-646` saveConfigValue; verifier ปรับ High→Medium — **ยืนยันแล้ว**
- **แนวทางแก้:** แยก not-found กับ DB error; ถ้าอ่าน fail ให้ข้ามการเขียน contacts (หรือ merge จาก raw) และ log error

### A-15 [Medium] Server repair LINE dispatch คืน `ok:true` แม้ push ล้มเหลวทั้งหมด/ไม่มีผู้รับ
- **ตำแหน่ง:** `functions/api/line-dispatch.js` — `dispatchServerRepairNotification` (815, 828-900, 925, 950, 955); `functions/api/line-notify.js` (247-251, 296-305)
- **อาการ/เงื่อนไข:** push 4xx/5xx/network error, ช่างไม่มี LINE ID, LINE Notify non-2xx → `results.ok` ยัง true; `sent:{0,0}` + `errors` แต่ `/api/line-notify` ตอบ 200 `{ok:true}` → client คิดว่าส่งสำเร็จ
- **หลักฐาน:** `line-dispatch.js:815` init `ok:true`; push fail แค่ push errors; `line-notify.js:303` ใช้ `res.ok` — **ยืนยันแล้ว**
- **แนวทางแก้:** ตั้ง `ok = sentCount>0 && errors.length===0` (หรือ policy partial) และเพิ่ม error เมื่อ LINE Notify non-ok/no target

### A-16 [Medium] `/api/sheets-sync` (Cloudflare Function) ให้ viewer เขียนทับ Google Sheet ได้
- **ตำแหน่ง:** `functions/api/sheets-sync.js` — `onRequestPost` (69-81,84-91); `integrations/google-drive-webhook/Code.gs` (142-149)
- **อาการ/เงื่อนไข:** token viewer POST `{sheetName,columns,rows}` → ผ่าน auth แค่ active → forward ไป Apps Script `clearContents()` + `setValues` → ล้าง/เขียนทับชีททั้งระบบ
- **หลักฐาน:** ไม่มี `auth.role === 'viewer'` check ต่างจาก drive-upload/line-notify; test `sheets-sync.auth.test.js:44-50` ยังคาด viewer ได้ 200 — **ยืนยันแล้ว**
- **แนวทางแก้:** ปฏิเสธ viewer 403 และตรวจ permission ที่เหมาะสม; แก้ test ให้สอดคล้อง

### A-17 [Medium] Formula injection ยังเหลือใน NeedleStock CSV / Google Sheets sync
- **ตำแหน่ง:** `src/features/needlestock/NeedleStock.jsx` — `csvCell` (737,738-812); `functions/api/sheets-sync.js` (19-48,84-90); `src/utils/googleSheetsSync.js` (13-19,35-51); `api/sheets-sync.js` (52-58,149-154); `integrations/google-drive-webhook/Code.gs` (145-149)
- **อาการ/เงื่อนไข:** ข้อความเริ่ม `=`, `+`, `-`, `@` (เช่น `=HYPERLINK(...)` ใน remarks) ถูกใส่ CSV โดย quote อย่างเดียว หรือส่งเข้า Sheets ที่ตีความเป็นสูตร (Cloudflare `setValues`, service-account `USER_ENTERED`) → เปิด Excel/Sheets แล้ว execute สูตร
- **หลักฐาน:** `csvCell` ไม่มี prefix guard; `normalizeCell` ทั้งสอง endpoint ไม่มี guard; baseline `58291ea` แก้เฉพาะ `Logs.jsx`/`WorkOrdersReportModal.jsx` — **ยืนยันแล้ว**
- **แนวทางแก้:** shared escape helper (`/^[=+\-@\t\r]/` → prefix `'`) ใช้ทุก CSV/Sheets path

### A-18 [Medium] CenterCheckAPI / NeedleConditionAPI ไม่ merge legacy blob หลังตารางมี row แรก → ข้อมูล legacy หายจากรายการ
- **ตำแหน่ง:** `src/api/entities.js` — CenterCheck list/create (638-682,733-745); NeedleCondition list/create (829-840,869-887)
- **อาการ/เงื่อนไข:** deployment ที่ข้อมูลเดิมอยู่ใน `appconfigs` blob และตารางว่าง: list คืน blob; เมื่อ create รายการใหม่ลงตารางได้ ครั้งถัดไป list เห็น table `data.length>0` แล้ว return table ทันที → legacy rows ทั้งหมดหายจาก UI/ไม่ถูก migrate
- **หลักฐาน:** `entities.js:642-650` early return when `data.length > 0`; `:733-745` create table only; `:832-839` NeedleCondition pattern; ไม่มี lazy merge — **ยืนยันแล้ว (โค้ด) — ผลกระทบขึ้นกับข้อมูล legacy ที่ยังเหลือใน deployment**
- **แนวทางแก้:** lazy merge/migrate blob-only rows แบบเดียวกับ `NeedleSetAPI`/`NeedleHistoryAPI` (idempotent upsert, ไม่ลบ blob, schema fallback เดิม)

### A-19 [Medium] `repair_requests.created_at` บน D1 เป็น UTC ไม่มี zone แต่ frontend parse เป็น local (คลาด 7 ชม./วันที่ผิด)
- **ตำแหน่ง:** `functions/api/d1/query.js` (154-172); `migrations/0001_initial_schema.sql` (253-254); `src/modules/repair/repairLifecycle.js` (142-160); `src/features/workorders/RepairRequests.jsx` (101-140,1292); `src/features/workorders/repairRequestFilters.js` (8-13); `src/features/workorders/workOrderNormalize.js` (317-329); `src/features/repairflow/RepairPage.jsx` (1037,1277); `src/utils/lineFlexBuilder.js` (48); `functions/api/line-dispatch.js` (167-168)
- **อาการ/เงื่อนไข:** D1 `DEFAULT (datetime('now'))` เก็บ `'YYYY-MM-DD HH:MM:SS'` UTC; `new Date(raw)` ใน browser ตีเป็นเวลาท้องถิ่น → แสดง 13:00 แทน 20:00; เคส 03:00 วันที่ 16 เก็บวันที่ 15 UTC แต่ filter/date key ใช้ raw prefix → วันที่/เดือน/ปีผิด และ notification LINE คลาด 7 ชม.
- **หลักฐาน:** `query.js:154-172` public payload ไม่ส่ง created_at; `repairLifecycle.js:145-160` ไม่ส่ง created_at; migration default naive UTC; frontend ใช้ `new Date(dt)`/`extractLocalDate` raw — **ยืนยันแล้ว**
- **แนวทางแก้:** ส่ง ISO UTC `Z` ตอนสร้างทุก path; normalize legacy SQLite datetime → ISO Z; ใช้ helper กลางใน fmt/filter/RepairPage/lineFlexBuilder

### A-20 [Medium] Cylinder machine import ตั้ง `Standard` เป็น literal `'Standard'` แทนรหัสเครื่อง
- **ตำแหน่ง:** `src/utils/cylinderMachineImport.js` (71-93 บรรทัด 82); `src/features/cylinders/Cylinders.jsx` (143-158); compare batch builder `:102-129`
- **อาการ/เงื่อนไข:** machine record จาก Machines Form มี `Mc` แต่ไม่มี `Standard` → `Standard: machine.Standard || 'Standard'` ได้คำว่า Standard; batch import ใช้ `machine.Mc` → cylinder ทีละเครื่องมี Standard ผิด กระทบ display/search/fallback lookup
- **หลักฐาน:** `cylinderMachineImport.js:82` vs `:107-109`; test fixture มี `Standard` ติดมาทำให้ไม่จับ — **ยืนยันแล้ว**
- **แนวทางแก้:** fallback เป็น `machine.Mc || ...` + test machine record ไม่มี Standard

### A-21 [Low] `extractPendingTasks` ซ่อน pending RR เมื่อมี WO linked จบ/ยกเลิก
- **ตำแหน่ง:** `src/features/workorders/workOrderPendingMachines.js` (84-119; :87-90, :101-104, :112-117)
- **อาการ/เงื่อนไข:** linked repair key ถูกเพิ่มจากทุก WO non-deleted ก่อนตรวจสถานะ WO; RR ที่ request_no ตรงจะถูก skip ทันทีแม้ WO linked เป็น COMPLETED/CANCELLED และ RR ยัง pending → RR ไม่ปรากฏในรายการงานค้าง
- **หลักฐาน:** `:86-90` adds linked sets; `:101-104` filters only pending WOs; `:112-115` skips RR by linked set — **ยืนยันแล้ว**
- **แนวทางแก้:** เก็บ linked set เป็น map `repairKey -> isPending` และ skip RR เฉพาะเมื่อ WO ที่ link ยัง pending

### A-22 [Low] `saveSystemConfigVersioned` ไม่มี CAS เมื่อ row เดิม `updated_at` เป็น NULL
- **ตำแหน่ง:** `src/modules/systemConfig/systemConfigRepository.js` (333-363)
- **อาการ/เงื่อนไข:** legacy appconfigs row `updated_at=NULL`; 2 admin อ่าน `updatedAt=null` พร้อมกัน; guard ตรวจเฉพาะเมื่อ liveRow.updated_at truthy, filter `.eq('updated_at')` ใส่เฉพาะเมื่อ expected truthy → ทั้งคู่ update unguarded, last writer wins
- **หลักฐาน:** `:346`, `:354`, `:360`; test `systemConfigRepository.test.js:495-507` lock only `.eq('id')` — **ยืนยันแล้ว** (verifier ปรับ High→Low)
- **แนวทางแก้:** กรณี expected null/live row มีอยู่ ให้ CAS `updated_at IS NULL` และ fail `TECH_REGISTRY_CONFLICT` เมื่อ matched 0 (อัปเดต test)

### A-23 [Low] WorkOrders ใช้รายการ cylinder เก่าจาก localStorage เมื่อ API คืน `[]` สำเร็จ
- **ตำแหน่ง:** `src/features/workorders/workOrderTechHandlers.js` (269-290); `src/features/workorders/WorkOrders.jsx` (455-466)
- **อาการ/เงื่อนไข:** localStorage มี `cylinders` เก่า; API `CylinderAPI.list()` สำเร็จคืน `[]`; branch `cylRes.value.length > 0` false → ไม่ `setCylinders([])` แล้ว fallback localStorage (ถูก mirror เขียน `[]` แล้ว) → state ยังเป็นรายการเก่า → in-use machines/badges/datalist ค้าง
- **หลักฐาน:** `workOrderTechHandlers.js:269` เงื่อนไข `length > 0`; `WorkOrders.jsx:455-466` initial state จาก localStorage — **ยืนยันแล้ว** (verifier ปรับ Medium→Low)
- **แนวทางแก้:** เมื่อ fulfilled & Array.isArray ให้ `setCylinders(cylRes.value)` เสมอ (รวม `[]`), fallback localStorage เฉพาะ rejected/missing table

### A-24 [Low] NeedleStock ลบ non-stock ledger logs จาก `historyLogs` state เก่าแทน `liveLogs`
- **ตำแหน่ง:** `src/features/needlestock/NeedleStock.jsx` (426-433, 522-531)
- **อาการ/เงื่อนไข:** `liveLogs` fetch ใหม่ใช้เฉพาะ block in-system refund; cleanup `nonStockLogIds` กรองจาก `historyLogs` state เก่า → log ที่อุปกรณ์อื่นเพิ่มหลังโหลดหน้าจะไม่ถูกลบ (orphan) หรือส่ง id เก่าเข้า deleteManyByIds; ถ้า request มีเฉพาะ non-stock ไม่ fetch live เลย
- **หลักฐาน:** `:427-430` liveLogs local; `:524-526` ใช้ `historyLogs` — **ยืนยันแล้ว**
- **แนวทางแก้:** ย้าย live fetch ออกนอก `if (inSystemItems.length > 0)` ใช้ `liveLogs` คำนวณ `nonStockLogIds` + fallback historyLogs เมื่อ fetch fail

### A-25 [Low] SpareParts summary `lowStock` นับรวม `OUT_OF_STOCK` แต่ card/dashboard/report แยก
- **ตำแหน่ง:** `src/features/spareparts/SpareParts.jsx` (404-409, 475-490); `src/features/spareparts/sparePartsStats.jsx` (30-35); `src/features/dashboard/Dashboard.jsx` (158-159); `src/components/inventory/SparePartsReportModal.jsx` (92-116)
- **อาการ/เงื่อนไข:** `stats.lowStock = getSparePartStatus(p) !== 'IN_STOCK'` รวม LOW_STOCK + OUT_OF_STOCK; ขณะที่ status cards/dashboard/report แยก `LOW_STOCK` กับ `OUT_OF_STOCK` → summary "สต็อกต่ำกว่าเกณฑ์" ไม่ตรงกับ pill/รายงาน
- **หลักฐาน:** `SpareParts.jsx:406-407` vs `:482-488`; `sparePartsStats.jsx:32-34` — **ยืนยันแล้ว**
- **แนวทางแก้:** ใช้ `=== 'LOW_STOCK'` หรือเปลี่ยนชื่อ/นิยามการ์ดเป็น "ต่ำ/หมด (ต้องสั่งซื้อ)" และใช้ helper เดียวทุกหน้า

---

## หมวด B — บัคใหม่ (เกิดจากการเปลี่ยนแปลงล่าสุด `5dc13fe..58291ea`) — 4 รายการ

### B-01 [High] PO reverse key ชนกันเองในรอบ remove → re-add → remove (call site ใหม่ใน `58291ea`)
- **ตำแหน่ง:** `src/features/purchasing/Purchasing.jsx` (997-1007 ใหม่; pattern เดิม 1056-1080); `src/features/purchasing/purchaseOrderUtils.jsx` — `buildPOReverseKey` (589-598), `findStockTxnByReceiveKey` (668-693), `resolvePOReceiveReplay` (703-718)
- **อาการ/เงื่อนไข:** PO RECEIVED qty 5 (stock 5→10) → แก้ลบรายการ (reverse key `PO_RECEIVE:<poId>:REVERSE:<code>:5:0`, stock 10→5) → แก้เพิ่ม qty 5 กลับ (5→10) → แก้ลบอีกครั้ง → สร้าง key เดิม; `findStockTxnByReceiveKey` เจอ reverse txn เก่าแล้ว `resolvePOReceiveReplay` ตัดสินจากยอดเก่า → `conflict` (บล็อกการแก้) หรือ `skip` (ไม่ตัด stock จริง) หรือ reuse แถวเดิม (ledger หายรอบใหม่); กรณีเดิม pattern 1056-1080 ก็ทำให้ edit 5→3→5→3 กับ ISSUE 2 ได้ skip โดยไม่ตัด -2
- **หลักฐาน:** key ไม่มี cycle/attempt id; `58291ea` diff เพิ่ม `receiveKey: buildPOReverseKey(...)` ที่ `Purchasing.jsx:1002-1007`; `findStockTxnByReceiveKey` return candidate ทันทีเมื่อ `parsed.isReverse` — **ยืนยันแล้ว**
- **แนวทางแก้:** เพิ่ม attempt/cycle discriminator (editRevision/idempotency op id) หรือ resolve จาก applied state ปัจจุบัน/claimed cycle ไม่ replay reverse txn เก่า

### B-02 [Medium] `quickRepairStatus` เขียน `problem_description` จาก `rec` snapshot เก่า (commit `6a40fd2` ลบ guard)
- **ตำแหน่ง:** `src/features/workorders/RepairRequests.jsx` — `quickRepairStatus` (745-770); `src/modules/repair/repairLifecycle.js` (463-466)
- **อาการ/เงื่อนไข:** Drawer มี rec PENDING, description ว่าง; User B แก้ description โดย status ยัง PENDING; User A เปลี่ยน quick status เป็น APPROVED → `updateRepairRequest(id, updateData, {expectedStatus: rec.status})` CAS แค่ `status` (ไม่ตรวจ `updated_at`) และ payload มี `problem_description = encode(rec.problem_description || '', {...meta rec เก่า})` → overwrites description/meta ที่ B เพิ่ม; commit `6a40fd2` ลบ `if (rec.raw_problem_description || rec.problem_description)` และเขียนทุกครั้ง
- **หลักฐาน:** `RepairRequests.jsx:749-770`; `repairLifecycle.js:463-466` filter only status; diff `6a40fd2` — **ยืนยันแล้ว**
- **แนวทางแก้:** ส่ง `expectedUpdatedAt: rec.updated_at` และ/หรือ live-read ก่อนสร้าง payload; ถ้า snapshot description ว่างและไม่ได้แก้ description ไม่ต้องเขียน `problem_description` ทับ ให้ merge กับ live

### B-03 [Low] StockMovement edit preview ใช้ `Part_ID` เก่าหลังเปลี่ยนรหัส/คลัง
- **ตำแหน่ง:** `src/features/stock/StockMovement.jsx` (351-381, 383-414, 332-346); `src/features/stock/stockMovementPayload.js` (168-196)
- **อาการ/เงื่อนไข:** `openEdit` spread `...tx` (มี `Part_ID` เดิม); เปลี่ยน `Part_Code`/`Location_Store` ผ่าน `applyPartToForm`/`applyPartNameToForm` ซึ่งไม่อัปเดต/ล้าง `Part_ID`; effect หา `partById` ก่อนแล้วใช้คำนวณ `Qty_Before/Qty_After` จากอะไหล่เดิม ขณะที่ submit reconcile ถูกต้อง → preview ผิด
- **หลักฐาน:** `StockMovement.jsx:354-357` (`const partById = form.Part_ID ? ...; const part = partById || ...`); `applyPartToForm` 383-398 ไม่มี `Part_ID`; diff `58291ea` เพิ่ม block นี้ — **ยืนยันแล้ว**
- **แนวทางแก้:** resolve ด้วย code+location ก่อนเมื่อ identity เปลี่ยน (เหมือน `resolveNextStockTxnPart`) หรือ clear/update `Part_ID` ใน apply handlers + dependency

### B-04 [Low] ปุ่มคัดลอก Webhook URL แสดง "คัดลอกแล้ว!" แม้ clipboard ใช้ไม่ได้
- **ตำแหน่ง:** `src/features/settings/lineOaForm.jsx` (17-30)
- **อาการ/เงื่อนไข:** HTTP LAN/non-secure context หรือ browser ไม่มี `navigator.clipboard` → `if` ถูกข้าม แต่ `setWebhookCopied(true)` อยู่นอก if ยังทำงาน → UI โชว์ "คัดลอกแล้ว!" ทั้งที่ clipboard ว่าง; ถ้า `writeText` reject ก็ catch เงียบ
- **หลักฐาน:** `lineOaForm.jsx:19-25`; `lineOauthActions.jsx:36-45` แก้เป็น warning แล้วแต่ปุ่มนี้ไม่ได้ทำ; diff `58291ea` — **ยืนยันแล้ว**
- **แนวทางแก้:** ตั้ง copied true เฉพาะเมื่อ `writeText` สำเร็จ; ถ้าไม่มี clipboard/catch ให้ warning หรือ fallback copy + แจ้งผลจริง

---

## หมวด C — ความเสี่ยง (ยังไม่พัง แต่มีโอกาสพัง) — 3 รายการ

### C-01 [Medium] Supabase login/RLS ขัดแย้งกัน: anon key อ่าน `password_hash` vs migration revoke anon/RLS
- **ตำแหน่ง:** `functions/api/supabase/auth/login.js` — `onRequestPost` (48-70); `supabase/migrations/20261208_enable_rls_revoke_anon.sql` (19-29); `src/api/dbClient.js`
- **อาการ/เงื่อนไข:** endpoint login ใช้ `Authorization: Bearer ${anonKey}` query `users` รวม `password_hash,password_salt`; ถ้า migration RLS ถูก apply แล้ว anon ถูก revoke/RLS ไม่มี policy → login 502; ถ้ายังไม่ apply → anon key ใน browser bundle เรียก REST อ่าน hashes/ข้อมูลได้; verifier live probe `/api/supabase/auth/login` = 502 และ Supabase host NXDOMAIN, build ใช้ `VITE_DB_PROVIDER=d1`
- **หลักฐาน:** `login.js:55-56`; migration `:23-25` revoke anon + `:19` RLS; dbClient ยังเลือก supabase ได้ — **ยืนยันแล้ว (โค้ด); ผลกระทบขึ้นกับ deployment — ปัจจุบัน legacy path ดูไม่ได้ใช้งาน**
- **แนวทางแก้:** ใช้ service-role/server secret หรือ Supabase Auth admin API ไม่ใช้ anon อ่าน hashes; กำหนด policy ชัดเจนหรือปิด legacy Supabase path

### C-02 [Medium] Drive upload ล้มเหลวแต่รายงานสำเร็จและเก็บ base64 inline ใน CenterCheck/NeedleCondition
- **ตำแหน่ง:** `src/features/pm/CenterCheck.jsx` — `handleImageUpload` (699-711); `src/features/pm/NeedleCondition.jsx` — `handlePhotoUpload` (594-606); `src/modules/media/mediaUploader.js` (71-84)
- **อาการ/เงื่อนไข:** Drive upload ล้มเหลว แต่ `uploadMedia(..., { fallbackToLocal:true })` คืน `{imageUrl:dataUrl, source:'local', isLocalFallback:true}`; ทั้งสองหน้าเช็คแค่ `r.imageUrl || r.url || r.dataUrl` ไม่ตรวจ `isLocalFallback` → toast เขียว "อัปโหลดรูปสำเร็จ" และเก็บ base64 ใน `needle_images`/`images`; กดบันทึกจะเขียน base64 ก้อนใหญ่ลง D1 row (เสี่ยง limit/quota) และผู้ใช้เข้าใจรูปอยู่ Drive
- **หลักฐาน:** `mediaUploader.js:71-84` catch→local fallback; `CenterCheck.jsx:700-711` toast success ทุกกรณี; `NeedleCondition.jsx:595-606` — **ยืนยันแล้วว่าโค้ดเป็นอย่างนั้น; fallback เป็นดีไซน์เดิม แต่การซ่อน failure/เก็บ inline เป็นความเสี่ยง**
- **แนวทางแก้:** ตรวจ `r.isLocalFallback || r.source==='local'` แจ้ง warning/ขอ confirm ก่อนเก็บ base64 หรือปฏิเสธ fallback สำหรับงาน long-term; อย่างน้อยไม่ toast "สำเร็จ"

### C-03 [Medium] Settings page กลืน config-load failure; Save/Test อาจเขียนทับ LINE/Telegram settings ด้วย default
- **ตำแหน่ง:** `src/features/settings/SettingsPage.jsx` (146-189, 101-131, 315, 366); `src/utils/line.js` (81-108,108-127); `src/utils/telegram.js` (51-64)
- **อาการ/เงื่อนไข:** อ่าน `appconfigs`/JSON.parse `telegram_settings`/`line_settings`/`gemini_settings` ล้มเหลว→empty catch ปล่อย state เป็น default/local cache ไม่มี error banner; จากนั้นกด Test (`handleTestTg`/`handleTestLine`) ซึ่ง save state ปัจจุบันลง DB ก่อน test → token/admins/supervisors เดิมถูกเขียนทับด้วย state ว่าง/default
- **หลักฐาน:** `SettingsPage.jsx:148-188` empty catch; `:315` `await saveTelegramSettingsDB(tg)`, `:366` `await saveLineSettingsDB(line)`; `line.js:81-105` catches DB error→local/defaults — **ยืนยันแล้วว่าโค้ดเป็นอย่างนั้น (58291ea ทำให้การกลืนชัดขึ้น แต่ช่องว่างไม่มี error state มีมาก่อน)**
- **แนวทางแก้:** เก็บ `settingsLoadError` + banner/disable save-test จนโหลดสำเร็จ; อย่า save ก่อน test หรือ merge live row ก่อนเขียน

---

## Known Accepted / Won't-Fix (ตาม `AGENTS.md` §4)
- **C3 (`src/components/workorder/WorkOrdersReportModal.jsx` — `handleOpenLineApp`):** `window.open(url, '_blank')` ไม่ใส่ `'noopener,noreferrer'` — accepted/test-locked, target trusted `https://line.me`
- **C5 (`src/api/entities.js` — `TechnicianAPI.update` & `src/features/workorders/workOrderTechHandlers.js` — `saveTech`):** แก้ technician ที่ถูกลบพร้อมกัน → silent no-op + reload removing row — accepted harmless UX, no DB corruption

## รายการที่ถูกหักล้าง (ไม่รายงานเป็นบัค)
- **M1 RepairPage StepApprove rollback failure swallowed** (`src/features/repairflow/RepairPage.jsx:647-687`): verifier ยืนยันเป็น accepted R6 design/test-locked (`stepApproveInterruption.test.jsx:603-627`) — rollback ตั้งใจไม่ overwrite concurrent edits

---

## Top 3 ที่ควรแก้ก่อน
1. **A-01 LINE auto-provision + magic login (High, A):** ผู้ใช้ LINE ภายนอกคนใดก็ได้สร้าง active viewer และได้ magic login link เข้าระบบทันที รวมถึง recreate deleted supervisor เป็น admin — ช่องโหว่ access control ตรงที่สุด
2. **A-02 Legacy Vercel API ไม่ตรวจ live role/revocation + line-notify ไม่มี allowlist (High, A):** verifier ยืนยัน endpoint legacy ยัง live; token ที่ถูก revoke/ลด role ยังใช้งานได้ และยิง LINE ไปเป้าหมายใดก็ได้ — ควรปิด legacy หรือรวม auth เป็น live check
3. **A-05 SpareParts edit เขียน `Stock_Qty` ทับโดยไม่มี CAS (High, A):** แก้ชื่อ/หมวดหมู่ระหว่างมีคนเบิก/รับสต็อกทำให้ยอด stock ย้อนกลับโดยไม่มี ledger ชดเชย — กระทบ data integrity โดยตรงและเกิดได้ใน flow ปกติ

*(ตัวเลือกใกล้เคียง: A-03 auditlogs PII leak, A-04 last-admin TOCTOU, A-06 PO pending marker)*

## ข้อจำกัด / ส่วนที่ยังไม่ได้ตรวจ
- ตรวจแบบ whole-system ผ่าน 5 lenses + recent diff `5dc13fe..58291ea` แต่ไม่ได้ audit line-by-line ทั้ง 442 product files; finder แต่ละตัวเก็บสูงสุด 8 candidates จึงอาจมีบัคอื่นนอกเหนือจากนี้
- ไม่ได้รัน runtime browser/E2E/DB tests เพิ่ม (ยกเว้น verifier ตรวจ endpoint Vercel แบบ read-only), ไม่ได้ตรวจ performance profiling, dependency CVE audit, accessibility, full Supabase migration parity, third-party Apps Script/webhook ทั้งไฟล์, `scripts/`, `public/manual` assets, และ coverage ของ test suite
- ไม่ได้ตรวจ branch `fix/tech-lock-v2` (ยังไม่ merge เข้า master) — รายงานนี้ตรวจ HEAD `58291ea` บน master เท่านั้น
