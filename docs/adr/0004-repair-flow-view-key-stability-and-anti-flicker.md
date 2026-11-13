# 0004. เสถียรภาพของ View Key และการป้องกันหน้าจอกระพริบในระบบแจ้งซ่อม QR (Repair Flow View Key Stability & Anti-Flicker)

* **สถานะ (Status):** ยอมรับ (Accepted)
* **วันที่บันทึก (Date):** 2026-11-09
* **ผู้มีส่วนได้ส่วนเสีย (Deciders):** ผู้ดูแลระบบ TextileOps CMMS

---

## 📌 บริบท (Context)

เมื่อผู้ใช้งาน (ช่างซ่อมบำรุง หรือ โอเปอเรเตอร์หน้างาน) สแกนป้าย QR Code (Smart Tag ประจำเครื่องจักรหรือกระบอกสูบ) เพื่อเข้าสู่หน้าแจ้งซ่อม (`/repair/:serial`) พบปัญหาหน้าจอเกิดอาการ **กระพริบ/วูบดับชั่วขณะ (UI Flash / Flicker)** หลังการโหลดหน้าเว็บและระหว่างเปิดฟอร์มแจ้งซ่อม

จากการสืบสวนเชิงลึกด้วยกระบวนการ Root Cause Analysis (ตามแนวทางของสกิล `hunt` และ `debugger`) พบสาเหตุหลัก 3 ประการ:
1. **View Key Instability & DOM Remount:** ใน `src/features/repairflow/RepairPage.jsx` มีการครอบคอนเทนเนอร์ด้วย `<div key={getRepairViewKey(...)} className="repair-step-enter">` โดยฟังก์ชัน `getRepairViewKey` มีการนำ `status: request?.status` และ `id: request?.id` มาร่วมเป็น key ซึ่งในช่วงเริ่มต้น (Data Loading) ค่าเหล่านี้จะเป็น `null`/`undefined` และเมื่อข้อมูลโหลดเสร็จจะกลายเป็นค่าจริง ส่งผลให้ React ถือเป็นคนละ key จึงทำการ Unmount DOM เดิมและ Remount DOM ใหม่ทั้งก้อน กระตุ้นให้ CSS `@keyframes repairStepIn` (opacity: 0 → 1) เริ่มเล่นใหม่จาก 0% ทำให้เกิดอาการจอดับ/กระพริบ
2. **Layout Shift จาก Custom Technician Input:** ใน `src/features/repairflow/stepReportTypeSelector.jsx` ฟิลด์พิมพ์ชื่อช่างเองมีเงื่อนไข `{!techList.some((t) => t.name === assignedTech) && <input ... />}` ซึ่งเมื่อเปิดฟอร์มครั้งแรก `techList` ยังเป็น `[]` ทำให้เงื่อนไขเป็นจริงและวาดกล่อง input ขึ้นมาทันที เมื่อรายชื่อช่างโหลดเสร็จ กล่อง input จึงหายไปหรือเปลี่ยนตำแหน่ง ก่อให้เกิด Layout Shift และการกระตุกของฟอร์ม
3. **Cascading Re-renders จาก Realtime Sync บน Window Focus:** เมื่อผู้ใช้สแกน QR ผ่านมือถือแล้วเปิดเบราว์เซอร์ อีเวนต์ `visibilitychange` และ `focus` จะกระตุ้น `useRealtimeTables` ให้เรียก `load({ silent: true })` ซ้ำทันที ซึ่งการเรียก `setCylinder` และ `setMachine` ด้วย Object Instance ใหม่จากฐานข้อมูลจะกระตุ้นให้ฟอร์ม Re-render ซ้ำซ้อน

---

## 🎯 การตัดสินใจ (Decision)

1. **Decouple Data Hydration from View Key:**
   - ปรับ `getRepairViewKey` ใน `repairStepTransition.js` ให้ผูกเฉพาะ **Logical Step Identity** (`needleReqId`, `effectiveStep`, `reqId`, `activeAction`, `done`) เท่านั้น
   - ตัด `status` และ `id` ที่เป็นผลลัพธ์จากการโหลดข้อมูลเชิงลึกออกจาก View Key อย่างเด็ดขาด เพื่อไม่ให้การโหลดข้อมูล (Hydration) มาทำลาย DOM Node เดิม
2. **Smooth & Snappy Micro-Animation:**
   - ปรับปรุง `@keyframes repairStepIn` จาก `240ms ease-out translateY(10px)` เป็น `180ms cubic-bezier(0.16, 1, 0.3, 1) translateY(6px)` ให้แอนิเมชันกระชับ ลื่นไหล และคงการรองรับ `prefers-reduced-motion`
3. **Controlled Technician Selector Display:**
   - ใน `stepReportTypeSelector.jsx` กำหนดให้แสดงกล่อง input พิมพ์ชื่อช่างเฉพาะกรณีที่จำเป็นจริงเท่านั้น:
     - เมื่อเลือกตัวเลือก `"➕ พิมพ์ระบุชื่อเอง"` (`assignedTech === '__custom__'`)
     - หรือเมื่อมีค่า custom ที่ไม่ได้อยู่ในลิสต์ช่าง (`assignedTech && !techList.some(...)`)
     - หรือเมื่อระบบยังไม่มีลิสต์ช่างในระบบ (`techList.length === 0`)
     - **ไม่แสดงผลเมื่อ `assignedTech === ''`** ซึ่งเป็นสถานะเริ่มต้นของฟอร์ม
4. **Shallow Equality State Guard:**
   - ใน `RepairPage.jsx` เพิ่ม Guard ตรวจสอบความเปลี่ยนแปลงของ `cylinder`, `machine` และ `request` ก่อนตั้งค่า State เพื่อป้องกันการกระตุ้น Re-render เมื่อข้อมูลไม่ได้เปลี่ยนแปลงจริง

---

## 📊 ผลที่ตามมา (Consequences)

### ข้อดี
- **Zero Flicker:** หน้าฟอร์มแจ้งซ่อมเปิดขึ้นมาอย่างนิ่งสนิท ไม่มีการวูบดับของหน้าจอหรือการกระโดดของฟอร์มอีกต่อไป
- **Regression Guarded:** มี Unit Test เพิ่มเติม 2 ชุดคุ้มกันพฤติกรรมนี้:
  - `src/features/repairflow/repairStepTransition.test.js`: ยืนยันว่า Key จะต้องเสถียรระหว่างสถานะ Data Loading
  - `src/features/repairflow/stepReportTypeSelector.test.jsx`: ยืนยันว่า Input พิมพ์ชื่อช่างจะไม่แสดงผลแทรกบน Initial Load
- **Compositor Friendly:** แอนิเมชันใช้เฉพาะ `opacity` และ `transform` ไม่กระทบต่อ Reflow/Layout ของเบราว์เซอร์

### สิ่งที่ต้องระวัง
- หากมีการเพิ่ม Step ใหม่ในระบบแจ้งซ่อม ต้องส่งค่าเข้ามายัง `getRepairViewKey` ให้ถูกต้องตามลำดับ
