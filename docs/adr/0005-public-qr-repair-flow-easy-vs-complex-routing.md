# 0005. สถาปัตยกรรมและตรรกะระบบแจ้งซ่อม QR สาธารณะ พร้อมระบบคัดแยกงานทั่วไป (EASY) และงานยาก (COMPLEX)

* **สถานะ (Status):** ยอมรับ (Accepted)
* **วันที่บันทึก (Date):** 2026-11-10
* **ผู้มีส่วนได้ส่วนเสีย (Deciders):** ผู้ดูแลระบบ TextileOps CMMS, ทีมพัฒนาสถาปัตยกรรมระบบ

---

## 📌 บริบท (Context)

ระบบซ่อมบำรุงในโรงงานทอผ้า (Textile Knitting Plant) ต้องการความรวดเร็วในการแจ้งปัญหาหน้างานเพื่อลด Downtime ของเครื่องจักรและกระบอกสูบ ขณะเดียวกันลักษณะของปัญหาหน้างานมีความแตกต่างกันอย่างชัดเจนระหว่าง:
1. **งานทั่วไป / งานแก้ปัญหาเฉพาะหน้า (EASY):** เช่น เข็มหัก, เส้นเข็ม, ผ้าแตกมีรู, ด้ายขาด, ยางพลิก ซึ่งโอเปอเรเตอร์หรือช่างประจำกะสามารถระบุช่างที่อยู่ใกล้เคียงเข้าดำเนินการได้ทันที หากต้องรอหัวหน้างานอนุมัติจะทำให้เครื่องจักรหยุดทำงานโดยไม่จำเป็น
2. **งานยาก / งานซ่อมใหญ่ (COMPLEX):** เช่น เครื่องมีเสียงดังผิดปกติ, รอบกระบอกสะดุด, มอเตอร์ร้อนจัด, ระบบส่งกำลัง/เกียร์ขัดข้อง ซึ่งต้องได้รับการวินิจฉัย วางแผนอะไหล่ และสั่งการมอบหมายช่างผู้เชี่ยวชาญโดยหัวหน้างาน (Supervisor)

เพื่อตอบโจทย์ดังกล่าว ระบบต้องรองรับข้อกำหนดหลัก 5 ประการ:
1. ป้าย QR Code ที่สร้างขึ้นจากเมนูกระบอกสูบในระบบ
2. พนักงานหน้างานสแกนแจ้งซ่อมได้ทันทีผ่านสมาร์ตโฟนโดยไม่ต้องล็อกอินหรือมีบัญชีผู้ใช้ในระบบ
3. มีการแยกประเภทงานแจ้งซ่อมเป็น 2 ระบบชัดเจน: งานทั่วไป (EASY) และ งานยาก (COMPLEX)
4. งานทั่วไป: แจ้งตรงถึงช่างในระบบได้ทันที พร้อมอนุมัติอัตโนมัติ (Auto-Approve)
5. งานยาก: ส่งเข้ากระบวนการรอหัวหน้างานอนุมัติและมอบหมายช่างผู้รับผิดชอบ

---

## 🎯 การตัดสินใจและการออกแบบสถาปัตยกรรม (Architectural Decisions)

### 1. ระบบสร้างป้าย QR Code จากเมนูกระบอกสูบ (Cylinder Smart Tagging)
- **ตำแหน่งโค้ด:** [`src/components/CylinderQR.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/components/CylinderQR.jsx), [`src/components/CylinderQRBatch.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/components/CylinderQRBatch.jsx), [`src/features/cylinders/Cylinders.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/cylinders/Cylinders.jsx)
- **กลไกการทำงาน:**
  - เมนูกระบอกสูบ (Cylinders View) รองรับการสร้าง QR Code ทั้งแบบรายตัว (Individual QR Modal) และแบบกลุ่มทั้งหมด (Batch QR Zip Export)
  - รูปแบบ URL ของ QR Code:
    ```
    ${getAppBaseUrl()}/repair/${cylinder.Serial_NOW}
    ```
  - รองรับการปรับแต่งการแสดงผลป้ายสติกเกอร์ (ขนาด QR, ข้อมูล M/C, Standard, Location) ผ่าน `qrSettings.js`

### 2. ทางเข้าสาธารณะแบบไม่ต้องยืนยันตัวตน (Public Unauthenticated Entry Route)
- **ตำแหน่งโค้ด:** [`src/App.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/App.jsx#L207), [`src/features/repairflow/RepairPage.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/repairflow/RepairPage.jsx)
- **กลไกการทำงาน:**
  - ใน `src/App.jsx` บรรทัดที่ 207 เส้นทาง `/repair/:serial` ถูกประกาศอยู่นอก `<ProtectedRoute>` และอยู่นอก `<AppInner />`
  - ไม่มีการตรวจสอบ Session, JWT Token, หรือบัญชีผู้ใช้งาน ทำให้สมาร์ตโฟนของพนักงานทุกคนสามารถเปิดฟอร์มแจ้งซ่อมได้ทันทีเมื่อสแกนป้าย QR
  - ผู้แจ้งซ่อมกรอกเพียงชื่อตนเองในช่อง `reported_by` เพื่อใช้อ้างอิงในใบสั่งงาน

### 3. การคัดแยกประเภทงาน 2 รูปแบบ (Dual Workflow Architecture)
- **ตำแหน่งโค้ด:** [`src/features/repairflow/stepReportTypeSelector.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/repairflow/stepReportTypeSelector.jsx), [`src/features/repairflow/stepReportProblem.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/repairflow/stepReportProblem.jsx)
- **กลไกการทำงาน:**
  - `repairType` มี 2 สถานะ: `'EASY'` และ `'COMPLEX'`
  - หน้าจอมี Segmented Selector แสดงความแตกต่างอย่างชัดเจนระหว่าง "⚡ ไม่ต้องรออนุมัติ (Auto-Approve)" กับ "🛡️ ต้องรอหัวหน้าอนุมัติ"
  - รายการตัวเลือกอาการเสียด่วน (Quick Issue Chips) ถูกจัดกลุ่มแยกกัน และแท็บจะสลับอัตโนมัติตาม `repairType` ที่ผู้ใช้เลือก

### 4. โลจิกงานทั่วไป (EASY Workflow: Direct Tech Notification & Auto-Approve)
- **ตำแหน่งโค้ด:** [`src/features/repairflow/stepReportPayload.js`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/repairflow/stepReportPayload.js), [`src/modules/repair/repairLifecycle.js`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/modules/repair/repairLifecycle.js), [`src/modules/repair/repairDispatcher.js`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/modules/repair/repairDispatcher.js)
- **กลไกการทำงาน:**
  - บังคับเลือกช่าง: ผู้แจ้งซ่อมต้องเลือกช่างจากฐานข้อมูล (`techList`) หรือระบุชื่อช่าง
  - เมื่อกดบันทึก (`submit`):
    - `status = 'APPROVED'` (อนุมัติอัตโนมัติทันที ไม่ค้าง PENDING)
    - `technician_name = assignedTech`
    - `approved_by = 'ผู้แจ้งซ่อม (งานง่าย)'`
    - `approved_at = new Date().toISOString()`
  - การแจ้งเตือน:
    - ส่งแจ้งเตือนตรงเข้า **Telegram และ LINE ของช่างผู้รับผิดชอบทันที** (`notifyTechnician`, `notifyLineTechnician`)
    - ส่งแจ้งเตือนข้อมูลสรุปเข้ากลุ่มหัวหน้างาน (FYI)

### 5. โลจิกงานยาก (COMPLEX Workflow: Supervisor Approval Gate)
- **ตำแหน่งโค้ด:** [`src/features/repairflow/stepReportPayload.js`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/repairflow/stepReportPayload.js), [`src/modules/repair/repairLifecycle.js`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/modules/repair/repairLifecycle.js), [`src/features/repairflow/RepairPage.jsx`](file:///home/kitsada/Documents/opencode/GemmaKnitCmms/src/features/repairflow/RepairPage.jsx)
- **กลไกการทำงาน:**
  - ซ่อนช่องเลือกช่าง: ผู้แจ้งซ่อมไม่สามารถเลือกช่างเองได้
  - เมื่อกดบันทึก (`submit`):
    - `status = 'PENDING'` (รอการอนุมัติ)
    - `technician_name = null`
    - `approved_by = null`
  - การแจ้งเตือน:
    - ส่งแจ้งเตือนด่วนเข้ากลุ่มหัวหน้างาน (Supervisors / Admins) ทาง Telegram และ LINE เพื่อพิจารณา
  - ขั้นตอนการอนุมัติ (Step 2: `StepApprove`):
    - หัวหน้างานเปิดลิงก์ `/repair/:serial` หรือเข้าผ่านเมนูหลังบ้าน `/workorders?tab=repair_requests`
    - หัวหน้างานระบุช่างผู้รับผิดชอบและบันทึกข้อความสั่งการ (`notes`)
    - เมื่อกด "อนุมัติและมอบหมายช่าง": เรียกฟังก์ชัน `approveRepairRequest` ซึ่งเปลี่ยนสถานะเป็น `APPROVED` และส่งแจ้งเตือนมอบหมายงานเข้า Telegram & LINE ของช่างทันที

---

## 🔄 แผนภาพลำดับการทำงาน (Sequence & State Diagram)

```mermaid
flowchart TD
    A([1. พนักงานสแกน QR Code ประจำกระบอกสูบ]) --> B["เปิดหน้าเว็บสาธารณะ /repair/:serial (ไม่ต้องล็อกอิน)"]
    B --> C{"เลือกประเภทงานซ่อมบำรุง (Repair Workflow)"}

    %% Easy Branch
    C -->|⚡ งานทั่วไป EASY| D["เลือกช่างผู้รับผิดชอบจากระบบ (techList)"]
    D --> E["เลือกอาการเสียด่วน (Easy Chips) + ระบุรายละเอียด"]
    E --> F["บันทึกข้อมูล: status = APPROVED, approved_by = ผู้แจ้งซ่อม"]
    F --> G["ยิงแจ้งเตือนตรงเข้า Telegram & LINE ของช่างทันที"]
    G --> H["ช่างเข้าดำเนินการซ่อมบำรุงหน้างานได้เลย"]

    %% Complex Branch
    C -->|🛡️ งานยาก COMPLEX| I["เลือกอาการเสียด่วน (Complex Chips) + ระบุรายละเอียด"]
    I --> J["บันทึกข้อมูล: status = PENDING (ยังไม่มีช่าง)"]
    J --> K["ยิงแจ้งเตือนหาหัวหน้างาน (Supervisors) ทาง Telegram & LINE"]
    K --> L["หัวหน้างานเปิดฟอร์มอนุมัติ (StepApprove / Web CMMS)"]
    L --> M["หัวหน้างานเลือกช่าง + บันทึกข้อความสั่งการ"]
    M --> N["ระบบอัปเดต status = APPROVED พร้อมยิงแจ้งเตือนมอบหมายงานเข้าช่าง"]
    N --> H

    %% Completion
    H --> O["ช่างบันทึกผลการซ่อม อะไหล่ที่ใช้ และเวลาทำงาน (StepComplete)"]
    O --> P["สถานะเปลี่ยนเป็น COMPLETED + ซิงก์ข้อมูลเข้า WorkOrders & Tech KPI"]
```

---

## 📊 ผลที่ตามมา (Consequences)

### ข้อดี (Benefits)
1. **Zero Barrier Entry:** โอเปอเรเตอร์และพนักงานหน้างานทุกคนแจ้งซ่อมได้ทันทีโดยไม่ต้องจำรหัสผ่านหรือล็อกอิน
2. **Fast Response on Easy Repairs:** งานแก้ไขเร่งด่วนประจำวันไม่ต้องค้างรอในคิวอนุมัติ ช่างรับทราบและเริ่มงานได้ทันที
3. **Control & Oversight on Complex Repairs:** งานใหญ่ที่กระทบต่อระบบกลไกหรือใช้เวลาซ่อมสูง จะต้องผ่านการพิจารณาและวางแผนโดยหัวหน้างานเสมอ
4. **Automated Multi-Channel Notifications:** รองรับการสื่อสารแบบ Real-time ข้ามแพลตฟอร์มทั้ง LINE และ Telegram
5. **High Test Coverage:** มีชุดทดสอบ Unit/Integration Tests ครอบคลุมทั้งฝั่ง Payload Validation, Lifecycle API, State Transition, และ UI Components ผ่าน 100% (62 tests ในโฟลเดอร์ที่เกี่ยวข้อง)

### การดูแลรักษาในอนาคต (Maintenance Guidelines)
- ตารางฐานข้อมูล `repair_requests` ต้องรักษาคอลัมน์ `repair_type`, `status`, `technician_name`, `approved_by` ให้สอดคล้องกัน
- หากมีการเพิ่มช่องทางการแจ้งเตือนใหม่ ให้เพิ่มใน `src/modules/repair/repairDispatcher.js`
