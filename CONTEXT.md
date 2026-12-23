# TextileOps CMMS — Project Context & Glossary

เอกสารคู่มือมาตรฐานศัพท์เฉพาะ (Domain Terminology), โครงสร้างระบบ และแนวทางการพัฒนาสำหรับระบบบริหารจัดการงานบำรุงรักษาโรงงานถักผ้า (**TextileOps CMMS - บริษัท เจมม่านิต จำกัด (Gemma Knits (Thailand)Co., Ltd.)**)

---

## 🏢 1. โครงสร้างธุรกิจและข้อมูลหลัก (Core Domain Entities)

| คำศัพท์ / โมดูล | รหัส / Key | คำอธิบาย |
| :--- | :--- | :--- |
| **เครื่องจักรหลัก** | `Machines` / `Mc` | เครื่องถักผ้าประจำโรงงาน (เช่น LA341M, GK1) มีข้อมูล Gauge, Diameter, Feeder, Serial, สถานะการเดินเครื่อง |
| **กระบอกเข็ม** | `Cylinders` | กระบอกเข็มถักผ้า มี Serial NOW, Serial OLD, สถานะ (STANDARD, SWAPPED, SPARE, REPAIR) |
| **สภาพเข็ม** | `NeedleCondition` | การบันทึกตรวจสภาพความสึกหรอของเข็มในกระบอกถักผ้า มีระดับ: `สึกเล็กน้อย`, `สึกปานกลาง`, `สึกมาก`, `สึกมาก(ควรเปลี่ยน)`, `ระบุเอง` |
| **เช็คศูนย์เข็ม** | `CenterCheck` | การตรวจวัดตั้งศูนย์เข็ม Single Jersey และ Double Jersey ตามมาตรฐาน 10 ข้อ พร้อมค่าก่อนทำ/หลังทำ |
| **การซิงค์แผน PM จากเช็คศูนย์** | `CenterCheck → PMPlan Sync` | กฎทางธุรกิจ: การเช็คศูนย์แต่ละครั้งซิงค์ไปยังแผน PM **ของประเภทเครื่องเดียวกันเท่านั้น** (เช็คศูนย์ Single → แผน PM Single, เช็คศูนย์ Double → แผน PM Double) ประเภทอนุมานจากเลขเอกสาร (CS-S-/CS-D-) |
| **แผนบำรุงรักษา** | `PMPlan` | แผนการบำรุงรักษาเชิงป้องกันตามรอบเวลา (30, 60, 90 วัน) หรือรอบการทำงาน (Runtime Cycles) |
| **ใบสั่งงานช่าง** | `WorkOrders` | ใบสั่งงานซ่อมบำรุง (Repair, Design Adjustment, PM) บันทึกช่างผู้รับผิดชอบ, เวลาทำงาน, ค่าใช้จ่าย |
| **อะไหล่ & สต็อก** | `SpareParts` | คลังอะไหล่และอุปกรณ์ มีการคุม Min/Max Stock, การเบิก-รับ-ปรับยอดสต็อก |
| **ใบแจ้งซ่อม** | `RepairRequests` | ใบแจ้งซ่อมเครื่องจักรจากฝ่ายผลิต/โอเปอเรเตอร์ส่งถึงฝ่ายช่าง |
| **วงจรชีวิตใบแจ้งซ่อม** | `RepairLifecycle` | โมดูลจัดการวงจรชีวิตงานแจ้งซ่อม (แจ้ง > อนุมัติ > ปิดงาน) พร้อมระบบ Schema Resilience และ Multi-Channel Dispatch (LINE + Telegram) |
| **ลิงก์สาธารณะสำหรับฟอร์มหน้างาน** | `Public Action Link` | ลิงก์จากแจ้งเตือน LINE/Telegram ที่เปิดดูและดำเนินขั้นตอนถัดไปของใบแจ้งซ่อมหรือใบเบิกเข็ม Spare บนหน้า `/repair/:serial` ได้โดยไม่ต้อง login (ตาม ADR-0018) ไม่ครอบคลุมเมนูใบสั่งงาน |
| **การบันทึกผ่านลิงก์แจ้งเตือน** | `public_link` | ค่าช่องทางการทำรายการในประวัติ/Audit Trail เมื่อผู้ใช้กดอนุมัติ ปิดงาน จัดเตรียม หรือรับเข็มผ่านลิงก์โดยไม่ได้ login โดยบังคับระบุชื่อผู้ทำรายการทุกครั้ง |
| **การสร้างเอกสารและพิมพ์ PDF** | `DocumentGeneration` | โมดูลการสร้างและพรีวิวเอกสาร PDF A4 ทั้ง 9 ประเภท โดยแยก Pure Projection, Cross-Entity Context Hydration และ LocalStorage Fallback Adapter ออกจากกันอย่างเด็ดขาด |
| **การตั้งค่าและข้อมูลระบบ** | `SystemConfigRepository` | โมดูลจัดการข้อมูลระบบและการตั้งค่า (Technicians, Standards, Checklist Config) ผ่านตาราง `appconfigs` พร้อมระบบ Dual-Write และ Self-Healing ย้ายจาก `workorders.Comment` เดิมแบบไร้รอยต่อ |
| **ประวัติการทำงาน** | `AuditLogs` | บันทึกประวัติการ เพิ่ม/แก้ไข/ลบ ข้อมูลทั้งหมดในระบบเพื่อความโปร่งใสและตรวจสอบได้ |

---

## 🧩 2. มาตรฐาน 6 เสาหลักของ UI/UX ทุกเมนู (6 Core Pillars)

ทุกเมนูหลักและเมนูย่อยในระบบ TextileOps CMMS ต้องประกอบด้วย 6 ชิ้นส่วนมาตรฐาน:

1. **Top KPI Summary Cards:** การ์ดสถิติสรุปตัวเลขสำคัญ 4 ช่องด้านบนสุด
2. **Action Toolbar:** แถบเครื่องมือค้นหา (Search), ตัวกรองแบบไดนามิก (Multi-Filter/Sort), ปุ่มส่งออกข้อมูล (GoogleSheetSyncButton) และปุ่ม Action หลัก (เพิ่มข้อมูล / สแกน QR)
3. **Data Table & Tri-View Presentation:** สถาปัตยกรรมแสดงผลแยกตามอุปกรณ์ (Mobile: Rich Card List + FAB, Tablet: 2-Column Grid, Desktop: Full High-Density Table) โดยใช้ Headless Logic Hook ร่วมกัน 100% (ตาม ADR-0002) พร้อมปุ่ม Action ประจำรายการ (ดูรายละเอียด, ดูรูปพรีวิว, ดู PDF, แก้ไข, ลบ)
4. **Form Modal with Validation:** หน้าต่างฟอร์มบันทึกและแก้ไขข้อมูล พร้อมระบบตัวเลือกแบบ Preset และกล่องพิมพ์ "ระบุเอง" เมื่อเลือก Custom
5. **Detail Drawer:** ลิ้นชักเปิดแสดงข้อมูลเชิงลึกเมื่อผู้ใช้คลิกเลือกแถวข้อมูล
6. **Standard A4 PDF & Print Modal:** หน้าต่างพรีวิวและพิมพ์เอกสารมาตรฐาน A4 พร้อมหัวกระดาษบริษัท Gemma Knits, ตารางข้อมูล, ช่องลายเซ็น 4 ฝ่าย และ QR Code สำหรับสแกนตรวจสอบออนไลน์

---

## 📸 3. มาตรฐานการจัดการรูปถ่ายและไฟล์แนบ (Media Standard)

1. **Auto HEIC-to-JPEG Normalization:** รองรับไฟล์ภาพจาก iPhone / มือถือทุกรุ่น โดยตรวจจับและแปลงไฟล์ `.heic` เป็น `.jpeg` อัตโนมัติด้วย `heic2any` และ `normalizeImageFile`
2. **Client-Side Compression:** บีบอัดภาพไม่เกิน 1920px คุณภาพ 85% เพื่อความรวดเร็วในการเปิดดูและประหยัดพื้นที่จัดเก็บ
3. **Dedicated Google Drive Folder:** อัปโหลดภาพลงโฟลเดอร์แยกตามชื่อเมนู (เช่น `'สภาพเข็ม'`, `'รูปกระบอก'`, `'ประวัติเช็คศูนย์'`) พร้อม Base64 Local Fallback
4. **Standard Preview UI:** ใช้คอมโพเนนต์ `ImageThumbnail`, `ImagePreviewModal` และ `FormPhotoCard` ในการแสดงผลตัวอย่างภาพอย่างถูกต้องทุกจุด

---

## 🚀 4. กระบวนการอัปเดตเวอร์ชันและ Deploy (Release Protocol & Account Policy)

> **⚠️ บัญชีที่ได้รับอนุญาต:** โปรเจกต์นี้ผูกกับบัญชี **`kitsada1984@gmail.com`** (Account ID: `392e2aeb2648effccebd585e5c29611b`) เท่านั้น ห้ามสลับไปใช้บัญชีอื่นโดยเด็ดขาด ดูรายละเอียดใน [CLOUDFLARE_ACCOUNT.md](file:///c:/Users/kitsa/Documents/TextileOpsV1/TextileOpsV1/TextileOps/CLOUDFLARE_ACCOUNT.md)

เมื่อมีการพัฒนา แก้ไข หรือเพิ่มเติมฟังก์ชันในระบบ ให้ดำเนินการตามขั้นตอน:

1. **Verify Unit Tests:** รัน `npm test` เพื่อให้แน่ใจว่า Test Suites ทั้งหมดผ่าน 100%
2. **Bump Version (3 จุดพร้อมกัน):**
   - `npm run ship` จะ bump patch version อัตโนมัติก่อน test/build/deploy ทุกครั้ง (`--no-bump` ใช้เฉพาะ hotfix ที่ตั้งใจใช้เวอร์ชันเดิม)
   - `src/version.js` (`APP_VERSION`)
   - `package.json` (`version`)
   - `public/sw.js` (`CACHE_NAME`)
3. **Build Verification:** รัน `npm run build` เพื่อตรวจสอบว่าไม่มี Syntax Error หรือ Module Missing และสร้างโฟลเดอร์ `dist`
   - **⚠️ ลำดับบังคับ: ต้อง Bump (ข้อ 2) ก่อน Build เสมอ** ห้าม build ก่อน bump เพราะ `dist` จะค้างเวอร์ชันเก่าแล้วถูก deploy ผิดเวอร์ชัน (เคยหลุด 2 รอบติด)
4. **Git Commit & Push:** บันทึกการเปลี่ยนแปลงด้วย Semantic Commit Message และ Push ขึ้น GitHub (`origin/master`)
5. **Cloudflare Pages Production Deploy:** รันคำสั่ง `npx wrangler pages deploy dist --project-name textileops-cmms` เพื่อ Deploy ขึ้นระบบจริง (`https://textileops-cmms.pages.dev`) *โดยต้องตรวจสอบว่า wrangler เชื่อมต่อกับ `kitsada1984@gmail.com` เสมอ*
6. **Verify Live Chunk & Cache:** ตรวจสอบผ่าน `https://textileops-cmms.pages.dev/sw.js` ว่า Cache Name ตรงกับเวอร์ชันล่าสุด
7. **Force Refresh:** ผู้ใช้สามารถกดปุ่มไอคอน `🔄` (ล้างแคช & รีเฟรช) ที่แถบด้านบนขวาของเว็บ หรือรีเฟรชแอพ PWA เพื่อโหลดเวอร์ชันล่าสุดทันที
 
---

## 📱 5. มาตรฐานการแสดงผลแบบแยกอุปกรณ์ (Device-Adaptive Tri-View Architecture)

ตามข้อตกลงสถาปัตยกรรม **ADR-0002** ทุกหน้าที่นำร่องและพัฒนาใหม่จะต้องแยกการแสดงผลตามอุปกรณ์อย่างชัดเจน:

| ระดับอุปกรณ์ | Breakpoint | รูปแบบการแสดงผลหลัก | ฟังก์ชันเด่นเฉพาะอุปกรณ์ |
| :--- | :--- | :--- | :--- |
| **Mobile** | `< 640px` | Rich Card List (Single Column) | Sticky Top Search + Floating Action Button (FAB) + Touch Actions (PDF/Edit/Delete) |
| **Tablet** | `640px - 1024px` | 2-Column Responsive Cards Grid | สองคอลัมน์กะทัดรัด แตะการ์ดเพื่อเปิด Drawer ดูสเปกเต็ม |
| **Desktop / PC** | `> 1024px` | Full High-Density Data Table | ตารางข้อมูลครบทุกคอลัมน์ แถบ Action Toolbar แนวนอน และ Quick Actions ประจำแถว |

- **ศูนย์กลาง Logic:** ห้ามเขียน Logic ดัก Event, ฟอร์ม หรือ Query ฐานข้อมูลซ้ำใน View Components โดยเด็ดขาด ให้รวมศูนย์ใน `use*Logic.js` เสมอ
