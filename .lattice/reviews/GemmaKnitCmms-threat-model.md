# Threat Model — GemmaKnitCmms (TextileOps CMMS)

วันที่: 2026-11-08 | scope: `src/`, `functions/`, `api/`, `scripts/` (563 ไฟล์ JS/JSX) | สถานะ: ทำครั้งแรก
ผู้ใช้ยืนยัน: ข้อมูลเจ็บสุด = ข้อมูลภายในโรงงาน (รหัสผ่าน + ข้อมูลเครื่องจักร/การผลิต) | ผู้ใช้ = พนักงานหลักสิบคน | เปิดอินเทอร์เน็ตสาธารณะทั้ง Cloudflare Pages + Vercel

## 1) System model (มีหลักฐานใน repo)
- **Client**: React 18 + Vite PWA (`src/`, `index.html`, `public/sw.js` v1.3.280), ติดตั้งเป็นแอปมือถือได้
- **API หลัก**: Cloudflare Pages Functions `functions/api/d1/query.js` (Universal Query API ต่อ D1) + `functions/api/d1/auth/*` (login/me/change-password)
- **DB**: Cloudflare D1 (`textileops-db`) ผ่าน binding `DB`; fallback Supabase (`src/supabase.js`, `src/api/*`) ผ่าน anon key
- **Realtime**: `_d1_change_log` + BroadcastChannel/SSE (`src/api/realtimeSync.js`, `functions/api/d1/realtime.js` ถ้ามี)
- **Integrations**: LINE Login/Webhook/Notify (`functions/api/line-*.js`, `functions/api/auth/line/*`), Google Sheets sync (`/api/sheets-sync`), Google Drive อัปโหลดรูป, Gemini/OpenAI vision (`src/utils/geminiVision.js`)
- **Deploy**: Cloudflare Pages (หลัก, Direct Upload) + Vercel (รอง), `dist/` คือ build output

## 2) Trust boundaries / Assets / Entry points
| Boundary | โปรโตคอล/การป้องกัน (มีอยู่) |
|---|---|
| Browser → Pages Functions `/api/*` | HTTPS, Bearer token (HMAC, 30 วัน), CORS `*`, viewer ถูกบล็อกเขียน |
| Browser → Supabase (fallback) | anon key ใน bundle, RLS (ต้องยืนยันว่าเปิด — ไม่เห็นไฟล์ policy ใน repo) |
| LINE Platform → `/api/line-webhook` | HMAC-SHA256 verify, แต่ fail-open เมื่อไม่มี secret |
| D1 query builder | `assertIdent` + `.bind()` ทุกค่า, บล็อกตาราง `_d1_change_log` |
| รูปแนบ → Google Drive | ผ่าน server-side webhook, HEIC normalize + compress client-side |

**Assets**: รหัสผ่านผู้ใช้ (hash), สิทธิ์ RBAC 5 ระดับ, ข้อมูลเครื่องจักร/กระบอก/แผน PM/ใบสั่งงาน, token (localStorage), AUTH_SECRET/LINE secrets (env), audit logs
**Entry points**: `/api/d1/query` (CRUD ทุกตาราง), `/api/d1/auth/*`, `/api/line-webhook`, `/api/auth/line/*`, ช่องอัปโหลดรูป, QR deep-link `/repair/:serial`, ฟอร์มทุกเมนู (42+ ฟอร์ม)

## 3) Attacker capabilities (ตามที่ยืนยัน)
- ทำได้: เปิดเว็บสาธารณะได้, สมัคร/เดารหัส, ดัก token ถ้ามี XSS, ยิง API ตรงจาก origin ใดก็ได้ (CORS *), ปลอม LINE webhook ถ้า secret ไม่ตั้ง
- ทำไม่ได้ (สมมติฐาน): ไม่มี RCE ฝั่ง server (Pages sandbox), ไม่เห็น env บน server, ไม่แก้ DNS/Cloudflare account
- สมมติฐานเสี่ยงสุด: RLS Supabase เปิดครบทุกตาราง — **ยังไม่พิสูจน์** (ไม่มี migration/policy ใน repo ที่ตรวจได้)

## 4) Abuse paths (เรียงตาม priority)
| # | เส้นโจมตี → ผลกระทบ | Likelihood × Impact = Priority |
|---|---|---|
| T1 | ถอดรหัส hash SHA-256 เปลือยฝั่ง Supabase (`AuthContext.jsx:9-12,215-221`) → ยึดบัญชี admin | Medium × High = **Critical** |
| T2 | ขโมย Bearer token ผ่าน XSS (token ใน localStorage, อายุ 30 วัน, ส่งใน URL ได้) → สวมรอยถาวร | Medium × High = **High** |
| T3 | ปลอม LINE webhook ช่วงที่ secret ไม่ตั้ง → สร้าง/ยึดบัญชีผ่าน login ผูก LINE | Low × High = **High** (ลดลงเมื่อตั้ง secret แล้ว) |
| T4 | ยิง `/api/d1/query` จากเว็บอันตรายด้วย token ที่ขโมยมา (CORS *) → ดูด/แก้ข้อมูลทั้งโรงงาน | Medium × High = **High** |
| T5 | อัปโหลดไฟล์อันตรายผ่านช่องแนบรูป → ถ้า validator หลวมอาจเป็นมัลแวร์ค้าง Drive/แพร่ต่อ | Low × Medium = **Medium** |
| T6 | Deps dev มี critical (vitest chain) → เสี่ยงเฉพาะเครื่อง build, ไม่ถึง production | Low × Low = **Low** |

## 5) Mitigations
**มีอยู่แล้ว (มีหลักฐาน)**: D1 parameterized ทั้งหมด + viewer block + audit log, AUTH_SECRET fail-closed, salted rehash ฝั่ง D1, `check-secrets.mjs`, semgrep 0 findings (124 rules/580 ไฟล์, OSS ไม่มี taint ข้ามไฟล์), `assertIdent` กัน table/column injection
**แนะนำ (เรียงตามคุ้มสุด)**:
1. ย้าย Supabase login ไป verify ฝั่ง server (หรือปิด path นี้ถ้าใช้ D1 หลัก) — ปิด T1
2. ล็อก CORS เหลือ 2 โดเมน + ลดอายุ token เหลือ ~7 วัน + เลิกส่ง token ใน URL — ปิด T2/T4
3. ตั้ง `LINE_CHANNEL_SECRET` บน prod ให้ verify ผ่านจริง (fail-closed) — ปิด T3
4. ยืนยัน RLS ทุกตารางบน Supabase dashboard (SELECT policy รายตาราง) — ปิดสมมติฐานเสี่ยงสุด
5. ใส่ rate-limit ฝั่ง login + query (Cloudflare Rate Limiting rules, ไม่ต้องแก้โค้ด)

## 6) Quality check
- [x] entry points ครบทุกตัวที่ค้นพบ (query/auth/LINE/upload/QR/forms)
- [x] ทุก boundary มี threat ผูกอยู่ (T1–T5)
- [x] แยก runtime vs dev แล้ว (T6 = dev-only, ไม่ปน prod)
- [x] ความเห็นผู้ใช้สะท้อนแล้ว (ข้อมูลภายในเจ็บสุด, หลักสิบคน, เปิดเน็ต)
- [x] สมมติฐาน (RLS) ระบุชัด + มีวิธีพิสูจน์
