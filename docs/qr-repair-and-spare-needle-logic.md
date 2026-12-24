# บันทึก Logic มาตรฐาน: สแกน QR แจ้งซ่อม และ เบิกเข็ม Spare

> **สถานะ: LOCKED (ล็อกถาวร)**  
> **ห้ามเปลี่ยนแปลง Logic นี้ จนกว่าเจ้าของระบบจะอนุมัติให้เปลี่ยนโดยตรง**  
> วันที่บันทึก: 2026-12-24 (อ้างอิงสถานะโค้ดล่าสุด: `fcab3bb`)  
> เอกสารอ้างอิง: [architecture-standalone-form-vs-main-web.md](./architecture-standalone-form-vs-main-web.md) · [ADR 0018](./adr/0018-public-link-repair-and-spare-needle-workflow.md) · [ADR 0010](./adr/0010-server-side-repair-notification-dispatch.md)

---

## หลักการหลัก

- **ฟอร์มแยกหน้างาน (`/repair`, `/repair/:serial`):** **ไม่ต้อง Login** (รองรับทั้งเปิดใหม่และเปิดจากลิงก์ LINE/Telegram แม้เครื่องจะมี token เก่าหมดอายุค้าง)
- **ตัวเว็บหลัก (`/workorders`, `/needlestock`, `/machines`, `/cylinders`, `/pm`, `/settings`):** **ต้อง Login ทุกหน้า**

---

## 1. Flow สแกน QR แจ้งซ่อม (`/repair/:serial`)

| ขั้นตอน | URL / API | Logic ที่ล็อกไว้ | ต้อง Login? |
|---|---|---|---|
| **สแกน QR เปิดฟอร์ม** | `/repair/:serial` → `/api/d1/query` (`isPublicSerialRead`) | โหลดข้อมูลเครื่อง/กระบอก + รายชื่อช่าง (ตัด PII) + ตัวเลือกอาการเสีย | ❌ ไม่ต้อง |
| **Step 1: สร้างใบแจ้งซ่อม** | `POST /api/d1/query` (`insert repair_requests`) | แยก **งานง่าย (`EASY`)** → แจ้ง LINE/Telegram ตรงหาช่าง · **งานยาก (`COMPLEX`)** → แจ้ง LINE/Telegram หาหัวหน้าช่าง | ❌ ไม่ต้อง |
| **Step 2: อนุมัติ / ไม่อนุมัติ (งานยาก)** | `?req=<id>&step=approve` → `GET/POST /api/public-action` | คำนวณสถานะช่างฝั่งเซิร์ฟเวอร์จาก `workorders.Tech` + `repair_requests` (ตัด PII) แยก **ช่างว่าง** (dropdown) / **ช่างไม่ว่าง** (เลือกแทรกงาน) · กด **อนุมัติ (`APPROVED`)** หรือ **ไม่อนุมัติ (`REJECTED`)** ได้โดยไม่ต้องกรอกชื่อ (ดึงชื่อหัวหน้าจาก `line_settings` + `(public_link)`) · ล็อกสถานะทางเดียว `WHERE status = 'PENDING'` · ส่งแจ้งเตือน LINE หาช่าง | ❌ ไม่ต้อง |
| **Step 3: บันทึกผลซ่อม / ปิดงาน** | `?req=<id>&step=complete` → `POST /api/public-action` (`repair_complete`) | บันทึกวิธีแก้ไข / อะไหล่ → เปลี่ยนเป็น `COMPLETED` + ส่งแจ้งเตือน LINE หาหัวหน้า *(เฉพาะการเปลี่ยนเป็น `CANCELLED` ในหน้า `step=complete` ยังบังคับ Login)* | ❌ ไม่ต้อง |
| **Step 4: ดูรายละเอียด** | `?req=<id>&step=view` → `GET /api/public-action` | แสดงสถานะและรายละเอียดใบแจ้งซ่อมแบบ minimize | ❌ ไม่ต้อง |

---

## 2. Flow สแกน QR เบิกเข็ม Spare (`/repair/:serial`)

| ขั้นตอน | URL / API | Logic ที่ล็อกไว้ | ต้อง Login? |
|---|---|---|---|
| **Step 1: ขอเบิกเข็ม** | `POST /api/d1/query` (`insert spare_needle_requests`) | เลือก Track & จำนวน → บันทึกสถานะ `PENDING` → แจ้งเตือน LINE/Telegram หาคนคัดเข็ม | ❌ ไม่ต้อง |
| **Step 2: จัดเตรียมเข็ม** | `?needle_req=<id>&step=prepare` → `GET/POST /api/public-action` | แปลง `tracks_requested` JSON ให้แสดงครบ (`Dial Track 1/2`, `Cyl Track 1–4` + รหัสเข็มอัตโนมัติ) · โหลด `trackNeedleConfig` ผ่าน `/api/public-action` (fallback default ไม่ขึ้น error 401) · มีช่อง **หมายเหตุผู้จัดเตรียม (`issuer_comment`, ไม่บังคับ)** · กด **1-click** ไม่ต้องกรอกชื่อ (ดึงชื่อสโตร์จาก `line_settings` + `(public_link)`) · ข้ามการหัก `needle_sets` สำหรับ `TRACK_AUTO` พร้อมลง `needle_history_logs` · เปลี่ยนเป็น `PREPARED` + แจ้งเตือน LINE หาช่าง | ❌ ไม่ต้อง |
| **Step 3: ช่างกดรับเข็ม / ปิดงาน** | `?needle_req=<id>&step=ack` → `POST /api/public-action` (`spare_ack`) | แสดงรายการที่จัดเตรียม (ป้าย `Dial Track 1/2`, `Cyl Track 1–4`) + หมายเหตุผู้จัดเตรียม → กดรับทราบเปลี่ยนเป็น `COMPLETED` + แจ้งเตือน LINE ปิดงาน | ❌ ไม่ต้อง |

---

## กลไกความปลอดภัยที่ล็อกไว้ (ห้ามลดทอน)

1. `/api/d1/query` ยัง **บล็อก `401`** สำหรับ anonymous `SELECT`/`UPDATE` บน `repair_requests`, `spare_needle_requests`, `needle_sets`, `needle_history_logs`, `workorders`
2. ทุก action ไม่ login ผ่าน `/api/public-action` ต้องมี **IP rate limit**, **atomic one-way status lock** (`409` เมื่อกดซ้ำ/สถานะไม่ตรง), **data minimization** (ไม่รั่ว PII), และติดแท็ก `(public_link)` ในประวัติ
3. การแจ้งเตือน LINE/Telegram คง **A21** (สร้างข้อความจาก D1 ฝั่งเซิร์ฟเวอร์ + escape HTML, บล็อก generic `flex`/`text` สำหรับ non-admin)
4. การfallback ไป `/api/public-action` ต้องทำงานแม้เครื่องจะมี token เก่าหมดอายุค้าง (`!activeUserId || isAuthError(err)`)
5. **การแก้ไข/เปลี่ยน Logic ในเอกสารนี้** ต้องได้รับการอนุมัติจากเจ้าของระบบก่อนทุกครั้ง
