# สถาปัตยกรรมระบบ: Standalone Form vs Main Web App

> **สถานะ: LOCKED (ล็อกถาวร)**  
> **ห้ามเปลี่ยนแปลงขอบเขตหรือหลักการนี้ จนกว่าเจ้าของระบบจะแจ้งให้เปลี่ยนโดยตรง**  
> วันที่บันทึก: 2026-12-24  
> เอกสารอ้างอิง: [ADR 0018](./adr/0018-public-link-repair-and-spare-needle-workflow.md) · [ADR 0010](./adr/0010-server-side-repair-notification-dispatch.md) · [CONTEXT.md](../CONTEXT.md)

---

## หลักการหลัก (Core Policy)

- **ทำงานผ่านฟอร์มแยกหน้างาน (Standalone Form)** → **ไม่ต้อง Login**
- **เข้าถึงหรือทำงานภายในตัวเว็บหลัก (Main Web App)** → **ต้อง Login ทุกหน้า**

```text
[1] ฟอร์มแยกสำหรับหน้างาน (Standalone Form — ไม่ต้อง Login)
    Route: /repair, /repair/:serial  (อยู่นอก <ProtectedRoute>)
    Backend:
      ├─ อ่านข้อมูลเครื่อง/กระบอก/ตัวเลือกอาการ/รายชื่อช่าง(ตัด PII) → narrow allowlist ใน /api/d1/query
      ├─ สร้างใบใหม่ (แจ้งซ่อม / เบิกเข็ม) → public INSERT เท่านั้น
      ├─ ดู/อนุมัติ/ไม่อนุมัติ/ปิดงาน/จัดเตรียม/รับเข็ม → /api/public-action (API เฉพาะทาง)
      └─ ส่งแจ้งเตือน LINE / Telegram → D1-verified event relay

[2] ตัวเว็บหลัก (Main Web App — ต้อง Login ทุกหน้า)
    Route: /, /workorders, /repair-requests, /needlestock, /machines, /cylinders, /pm, /settings
    Backend:
      └─ /api/d1/query บังคับ JWT + live user + menu write permissions
```

---

## ตารางขอบเขตสิทธิ์ที่ล็อกไว้

### 1. แจ้งซ่อม — งานง่าย (`EASY`)
| ขั้นตอน | เส้นทาง | สิทธิ์ |
|---|---|---|
| ผู้แจ้งสแกน QR แจ้งซ่อม | `/repair/:serial` → `POST /api/d1/query` (`insert repair_requests`) | ไม่ต้อง Login |
| ช่างผู้รับแจ้งบันทึกผลซ่อม/ปิดงาน (`COMPLETED`) | `/repair/:serial?req=<id>&step=complete` → `POST /api/public-action` (`repair_complete`) | ไม่ต้อง Login |

### 2. แจ้งซ่อม — งานยาก (`COMPLEX`)
| ขั้นตอน | เส้นทาง | สิทธิ์ |
|---|---|---|
| ผู้แจ้งสแกน QR แจ้งซ่อม | `/repair/:serial` → `POST /api/d1/query` (`insert repair_requests`) | ไม่ต้อง Login |
| หัวหน้าช่างอนุมัติ (`APPROVED`) / ไม่อนุมัติ (`REJECTED`) | `/repair/:serial?req=<id>&step=approve` → `POST /api/public-action` (`repair_approve` / `repair_reject`, ไม่ต้องกรอกชื่อ) | ไม่ต้อง Login |
| ช่างผู้รับแจ้งบันทึกผลซ่อม/ปิดงาน (`COMPLETED`) | `/repair/:serial?req=<id>&step=complete` → `POST /api/public-action` (`repair_complete`) | ไม่ต้อง Login |
| เปลี่ยนสถานะเป็น `CANCELLED` ในหน้า `step=complete` | — | **ต้อง Login** |

### 3. เบิกเข็ม Spare
| ขั้นตอน | เส้นทาง | สิทธิ์ |
|---|---|---|
| ช่างผู้แจ้งสแกน QR เบิกเข็ม | `/repair/:serial` → `POST /api/d1/query` (`insert spare_needle_requests`) | ไม่ต้อง Login |
| คนคัดเข็มกดจัดเตรียมเข็ม (1-click, โหลด `trackNeedleConfig` ผ่าน `/api/public-action`) | `/repair/:serial?needle_req=<id>&step=prepare` → `POST /api/public-action` (`spare_prepare`, ไม่ต้องกรอกชื่อ) | ไม่ต้อง Login |
| ช่างกดรับเข็ม/ปิดงาน (`COMPLETED`) | `/repair/:serial?needle_req=<id>&step=ack` → `POST /api/public-action` (`spare_ack`) | ไม่ต้อง Login |

### 4. การแจ้งเตือน (LINE & Telegram)
- **Event แจ้งซ่อม / เบิกเข็ม** (`repair_new`, `repair_approve`, `repair_complete`, `spare_needle_*` / `supervisor`, `technician`, `completed`, `spare_*`) → **ส่งได้ทั้ง Login และไม่ Login** (ตรวจแถวจริงใน D1 + status check + IP rate limit + server-side message rebuild / escape HTML ตาม A21)
- **Event ภายในเว็บหลัก** (`workorder_assigned`, `interruption_assigned`, `pm_report`, `center_check`, `test`, `crash`, generic `flex`/`messaging`/`text`/`notify`) → **ต้อง Login**

---

## กฎห้ามละเมิด (Guardrails)

1. **ห้ามเปิด** `repair_requests`, `spare_needle_requests`, `needle_sets`, `needle_history_logs`, หรือ `workorders` เป็น public `SELECT`/`UPDATE` ใน `/api/d1/query`
2. **ห้ามเปิด** generic `flex` / `messaging` / `text` LINE relay ให้ผู้ที่ไม่ได้ login หรือไม่ใช่ `admin` (คง A21)
3. **ห้ามถอด** `<ProtectedRoute>` ออกจากหน้าตัวเว็บหลัก (`/workorders`, `/needlestock`, `/machines`, `/cylinders`, `/pm`, `/settings`, ฯลฯ)
4. **ทุกการเปลี่ยนสถานะผ่านฟอร์มแยก** ต้องทำผ่าน `/api/public-action` ด้วย atomic conditional update (`WHERE status = ...`) และติดแท็ก `(public_link)` ในชื่อผู้ทำรายการ
5. **การเปลี่ยนแปลงใดๆ ต่อสถาปัตยกรรมนี้** ต้องได้รับการยืนยันจากเจ้าของระบบก่อนเสมอ
