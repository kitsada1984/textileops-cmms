#!/usr/bin/env python3
"""Repeatable Playwright E2E Audit Script for TextileOps CMMS (GemmaKnitCmms).

Uses mocked in-memory D1 API routes so ZERO writes ever touch production data.

Usage:
  /home/kitsada/.venvs/playwright/bin/python \
    /home/kitsada/.gemini/config/skills/webapp-testing/scripts/with_server.py \
    --server "npm run preview -- --port 4173" --port 4173 \
    -- /home/kitsada/.venvs/playwright/bin/python scripts/e2e_playwright_audit.py \
    --url http://localhost:4173 --out-dir test-artifacts/playwright-audit
"""

import argparse
import json
import os
import re
import time
from datetime import datetime
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

TEST_USER = {
    "id": "usr-test-admin",
    "username": "test_admin",
    "full_name": "ผู้ดูแลระบบ ทดสอบ",
    "role": "admin",
    "is_active": 1,
    "permissions": {
        "dashboard": ["view", "add", "edit", "delete"],
        "machines": ["view", "add", "edit", "delete"],
        "cylinders": ["view", "add", "edit", "delete"],
        "workorders": ["view", "add", "edit", "delete"],
        "pm": ["view", "add", "edit", "delete"],
        "designbom": ["view", "add", "edit", "delete"],
        "needlestock": ["view", "add", "edit", "delete"],
        "spareparts": ["view", "add", "edit", "delete"],
        "purchasing": ["view", "add", "edit", "delete"],
        "stock": ["view", "add", "edit", "delete"],
        "reports": ["view", "add", "edit", "delete"],
        "logs": ["view"],
        "users": ["view", "add", "edit", "delete"],
        "settings": ["view", "add", "edit", "delete"],
        "webbuilder": ["view", "add", "edit", "delete"],
    },
}

MOCK_TABLES = {
    "machines": [
        {
            "id": "mc-001",
            "MachineNo": "MC-01",
            "machine_no": "MC-01",
            "Serial": "SN-TEST-001",
            "Brand": "Mayer & Cie",
            "Model": "Relanit 3.2",
            "Gauge": "28",
            "Inch": "30",
            "Status": "Running",
            "Zone": "A",
            "updated_at": "2026-12-20T08:00:00Z",
        },
        {
            "id": "mc-002",
            "MachineNo": "MC-02",
            "machine_no": "MC-02",
            "Serial": "SN-TEST-002",
            "Brand": "Terrot",
            "Model": "I3P 196",
            "Gauge": "24",
            "Inch": "34",
            "Status": "Repair",
            "Zone": "B",
            "updated_at": "2026-12-21T10:30:00Z",
        },
    ],
    "cylinders": [
        {
            "id": "cyl-001",
            "Serial": "CYL-001",
            "MachineNo": "MC-01",
            "Gauge": "28",
            "Inch": "30",
            "Status": "In Use",
            "Last_Check_Date": "2026-12-15",
            "updated_at": "2026-12-15T09:00:00Z",
        }
    ],
    "workorders": [
        {
            "id": "wo-001",
            "WO_No": "WO-2026-0001",
            "MachineNo": "MC-02",
            "Serial": "SN-TEST-002",
            "Problem": "เข็มหัก 2 เล่ม ระหว่างทอลายทดสอบ",
            "Status": "OPEN",
            "Priority": "HIGH",
            "Technicians": "ช่างสมชาย",
            "Tech": "ช่างสมชาย",
            "CreatedDate": "2026-12-27T08:15:00Z",
            "created_at": "2026-12-27T08:15:00Z",
        }
    ],
    "repairrequests": [
        {
            "id": "rr-001",
            "request_no": "RR-2026-0001",
            "machine_no": "MC-02",
            "serial": "SN-TEST-002",
            "symptom": "เข็มหัก",
            "priority": "urgent",
            "reporter": "พนักงานทดสอบ",
            "status": "pending",
            "created_at": "2026-12-27T08:10:00Z",
        }
    ],
    "spareparts": [
        {
            "id": "sp-001",
            "PartNo": "SP-NEEDLE-28G",
            "Name": "เข็มทอ Mayer 28G (ทดสอบ)",
            "Category": "Needle",
            "Stock": 1250,
            "MinStock": 500,
            "Unit": "เล่ม",
            "UnitPrice": 12.5,
            "Location": "A-01-01",
            "updated_at": "2026-12-20T00:00:00Z",
        }
    ],
    "appconfigs": [
        {
            "id": "cfg-tech",
            "key": "technicians",
            "value": json.dumps([
                {"id": "t1", "name": "ช่างสมชาย", "nickname": "ชาย", "active": True},
                {"id": "t2", "name": "ช่างวิชัย", "nickname": "วิชัย", "active": True},
            ]),
            "updated_at": "2026-12-20T00:00:00Z",
        }
    ],
    "users": [TEST_USER],
    "activitylogs": [
        {
            "id": "log-001",
            "action": "LOGIN",
            "username": "test_admin",
            "detail": "เข้าสู่ระบบทดสอบ",
            "created_at": "2026-12-28T08:00:00Z",
        }
    ],
}


def build_mock_handler(state):
    def handle_route(route):
        req = route.request
        url = req.url
        parsed = urlparse(url)
        path = parsed.path
        method = req.method.upper()

        # Delay hook for double-submit tests
        if path == "/api/d1/auth/login" and method == "POST":
            state["login_calls"] += 1
            if state["login_delay_ms"] > 0:
                time.sleep(state["login_delay_ms"] / 1000.0)
            try:
                body = json.loads(req.post_data or "{}")
            except Exception:
                body = {}
            username = body.get("username", "")
            password = body.get("password", "")
            if username == "test_admin" and password == "test-pass-123":
                state["authed"] = True
                return route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "ok": True,
                        "token": "mock-jwt-token-test-only",
                        "user": TEST_USER,
                    }),
                )
            return route.fulfill(
                status=401,
                content_type="application/json",
                body=json.dumps({
                    "ok": False,
                    "error": "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง",
                }),
            )

        if path == "/api/d1/auth/me":
            auth = req.headers.get("authorization", "")
            if state["authed"] and "mock-jwt-token-test-only" in auth:
                return route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"ok": True, "user": TEST_USER}),
                )
            return route.fulfill(
                status=401,
                content_type="application/json",
                body=json.dumps({"ok": False, "error": "Unauthorized"}),
            )

        if path == "/api/d1/auth/logout":
            state["logout_calls"] += 1
            state["authed"] = False
            return route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"ok": True}),
            )

        if path == "/api/auth/line/login":
            return route.fulfill(
                status=503,
                content_type="application/json",
                body=json.dumps({
                    "ok": False,
                    "error": "ระบบ LINE Login ปิดใช้งานในโหมดทดสอบอัตโนมัติ",
                }),
            )

        if path == "/api/d1/realtime":
            return route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"events": [], "last_id": 0}),
            )

        if path == "/api/d1/query" and method == "POST":
            try:
                body = json.loads(req.post_data or "{}")
            except Exception:
                body = {}
            table = str(body.get("table", "")).lower()
            action = str(body.get("action", "select")).lower()
            rows = MOCK_TABLES.get(table, [])

            if action == "select":
                if body.get("options", {}).get("count") == "exact":
                    return route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({"data": rows, "count": len(rows), "error": None}),
                    )
                return route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"data": rows, "error": None}),
                )

            if action in ("insert", "upsert", "update", "delete"):
                state["mutations"].append({
                    "table": table,
                    "action": action,
                    "data": body.get("data"),
                    "ts": time.time(),
                })
                if state["mutation_delay_ms"] > 0:
                    time.sleep(state["mutation_delay_ms"] / 1000.0)
                data = body.get("data") or {}
                if isinstance(data, list):
                    ret = [dict(r, id=r.get("id", f"mock-{i}")) for i, r in enumerate(data)]
                else:
                    ret = [dict(data, id=data.get("id", f"mock-{len(state['mutations'])}"))]
                return route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"data": ret, "error": None}),
                )

            return route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"data": [], "error": None}),
            )

        # Fallback for any other /api/* request
        if path.startswith("/api/"):
            return route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"ok": True, "data": []}),
            )

        return route.continue_()

    return handle_route


def check_text_quality(text):
    issues = []
    if "\ufffd" in text:
        issues.append("พบอักขระเสีย (replacement char )")
    if re.search(r"\bNaN\b", text):
        issues.append("พบค่า NaN บนหน้าจอ")
    if re.search(r"Invalid Date", text, re.IGNORECASE):
        issues.append("พบค่า Invalid Date บนหน้าจอ")
    if re.search(r"\bundefined\b", text):
        issues.append("พบคำว่า undefined บนหน้าจอ")
    return issues


def run_audit(base_url, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    results = []
    bugs = []

    def record(test_id, title, passed, evidence):
        results.append({
            "id": test_id,
            "title": title,
            "status": "ผ่าน" if passed else "ไม่ผ่าน",
            "evidence": evidence,
        })
        mark = "PASS" if passed else "FAIL"
        print(f"[{mark}] {test_id}: {title} — {evidence}")

    def add_bug(severity, title, steps, expected, actual, fix_hint, screenshot=None):
        bugs.append({
            "severity": severity,
            "title": title,
            "steps": steps,
            "expected": expected,
            "actual": actual,
            "fix_hint": fix_hint,
            "screenshot": screenshot,
        })

    state = {
        "authed": False,
        "login_calls": 0,
        "logout_calls": 0,
        "login_delay_ms": 0,
        "mutation_delay_ms": 0,
        "mutations": [],
    }

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="th-TH")
        page = context.new_page()

        console_errors = []
        page_errors = []
        failed_requests = []

        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("response", lambda r: failed_requests.append(f"{r.status} {r.request.method} {r.url}") if r.status >= 400 else None)

        page.route("**/api/**", build_mock_handler(state))

        # ── 1. AUTH TESTS ────────────────────────────────────────────
        page.goto(f"{base_url}/", wait_until="networkidle", timeout=20000)
        page.wait_for_selector("#login-username", timeout=10000)
        page.wait_for_timeout(400)
        shot_login = os.path.join(out_dir, "01_login_1440.png")
        page.screenshot(path=shot_login, full_page=True)

        body_text = page.inner_text("body")
        has_thai = bool(re.search(r"[\u0e00-\u0e7f]", body_text))
        record(
            "TC-AUTH-01",
            "เปิดหน้า Login แสดงผลภาษาไทยครบถ้วน ไม่มี console/page error",
            has_thai and len(page_errors) == 0 and len(console_errors) == 0,
            f"thai={has_thai}, console_err={len(console_errors)}, page_err={len(page_errors)}, screenshot={os.path.basename(shot_login)}",
        )

        # TC-AUTH-02: Empty login
        state["login_calls"] = 0
        page.click("button[type='submit']")
        page.wait_for_timeout(300)
        alert_text = page.locator("[role='alert']").first.inner_text() if page.locator("[role='alert']").count() > 0 else ""
        passed_empty = bool(alert_text) and state["login_calls"] == 0
        shot_empty = os.path.join(out_dir, "02_login_empty.png")
        page.screenshot(path=shot_empty, full_page=True)
        record(
            "TC-AUTH-02",
            "Login ค่าว่าง (ไม่กรอกชื่อผู้ใช้/รหัสผ่าน)",
            passed_empty,
            f"alert='{alert_text.strip()}', api_calls={state['login_calls']}",
        )

        # TC-AUTH-03: Wrong password
        failed_requests.clear()
        page.fill("#login-username", "test_admin")
        page.fill("#login-password", "wrong-password")
        page.click("button[type='submit']")
        page.wait_for_selector("[role='alert']", timeout=5000)
        wrong_alert = page.locator("[role='alert']").first.inner_text().strip()
        shot_wrong = os.path.join(out_dir, "03_login_wrong_password.png")
        page.screenshot(path=shot_wrong, full_page=True)
        record(
            "TC-AUTH-03",
            "Login รหัสผ่านผิด แสดงข้อความแจ้งเตือนภาษาไทย",
            "ไม่ถูกต้อง" in wrong_alert or len(wrong_alert) > 0,
            f"alert='{wrong_alert}', screenshot={os.path.basename(shot_wrong)}",
        )

        # TC-AUTH-04: QR Login tab graceful error
        page.click("button:has-text('สแกน QR Code')")
        page.wait_for_timeout(600)
        qr_body = page.inner_text("body")
        qr_handled = ("ปิดใช้งานในโหมดทดสอบ" in qr_body) or ("ไม่สามารถ" in qr_body) or ("ผิดพลาด" in qr_body)
        shot_qr = os.path.join(out_dir, "04_login_qr_error.png")
        page.screenshot(path=shot_qr, full_page=True)
        record(
            "TC-AUTH-04",
            "สลับแท็บ QR Code เมื่อ API ไม่พร้อมใช้งาน แสดง error อย่างปลอดภัย",
            qr_handled,
            f"handled={qr_handled}, screenshot={os.path.basename(shot_qr)}",
        )
        page.click("button:has-text('ชื่อผู้ใช้ / รหัสผ่าน')")
        page.wait_for_timeout(200)

        # TC-AUTH-05: Double-click submit prevention + Valid login
        state["login_calls"] = 0
        state["login_delay_ms"] = 800
        page.fill("#login-username", "test_admin")
        page.fill("#login-password", "test-pass-123")
        submit_btn = page.locator("button[type='submit']")
        submit_btn.click()
        page.wait_for_timeout(100)
        try:
            submit_btn.click(timeout=300, force=True)
        except Exception:
            pass
        page.wait_for_timeout(1400)
        state["login_delay_ms"] = 0
        logged_in = page.locator("#login-username").count() == 0
        token_stored = page.evaluate("() => localStorage.getItem('textileops_auth_token') || ''")
        record(
            "TC-AUTH-05",
            "Login สำเร็จและป้องกันการกดปุ่มซ้ำระหว่างโหลด",
            logged_in and state["login_calls"] == 1 and bool(token_stored),
            f"logged_in={logged_in}, login_calls={state['login_calls']}, has_token={bool(token_stored)}",
        )
        if state["login_calls"] > 1:
            add_bug(
                "กลาง",
                "ปุ่มเข้าสู่ระบบส่ง request ซ้ำได้เมื่อกดติดกัน",
                "กรอกชื่อผู้ใช้/รหัสผ่านแล้วกดปุ่มเข้าสู่ระบบซ้ำ 2 ครั้งติดกันขณะรอเซิร์ฟเวอร์ตอบ",
                "ส่ง request /api/d1/auth/login เพียง 1 ครั้ง",
                f"ส่ง request {state['login_calls']} ครั้ง",
                "ตรวจสอบ disabled={loading} และ guard ใน submit() ก่อนเรียก login()",
            )

        page.wait_for_timeout(1000)
        shot_dash = os.path.join(out_dir, "05_dashboard_1440.png")
        page.screenshot(path=shot_dash, full_page=True)

        # ── 2. CORE PAGES & I18N CHECK ───────────────────────────────
        core_routes = [
            ("/", "Dashboard"),
            ("/machines", "Machines"),
            ("/cylinders", "Cylinders"),
            ("/workorders", "WorkOrders"),
            ("/pm", "PMPlan"),
            ("/spareparts", "SpareParts"),
            ("/reports", "Reports"),
            ("/logs", "Logs"),
            ("/users", "Users"),
            ("/settings", "Settings"),
        ]
        page_issues = []
        i18n_issues = []
        for route_path, label in core_routes:
            pe_before = len(page_errors)
            page.goto(f"{base_url}{route_path}", wait_until="domcontentloaded", timeout=15000)
            page.wait_for_timeout(900)
            txt = page.inner_text("body").strip()
            has_err_boundary = "เกิดข้อผิดพลาด" in txt and "ลองใหม่อีกครั้ง" in txt
            pe_new = page_errors[pe_before:]
            if len(txt) < 20 or has_err_boundary or pe_new:
                shot = os.path.join(out_dir, f"err_{label}.png")
                page.screenshot(path=shot, full_page=True)
                page_issues.append(f"{route_path}: len={len(txt)}, errBoundary={has_err_boundary}, pageErr={len(pe_new)}")
                add_bug(
                    "สูง",
                    f"หน้า {label} ({route_path}) เกิดข้อผิดพลาดในการโหลด",
                    f"เข้าสู่ระบบแล้วเปิด {route_path}",
                    "แสดงเนื้อหาหน้าปกติไม่มี ErrorBoundary หรือ page error",
                    f"len={len(txt)}, errBoundary={has_err_boundary}, pageErr={pe_new[:1]}",
                    "ตรวจสอบ console/page error และข้อมูล null/undefined ในคอมโพเนนต์",
                    screenshot=os.path.basename(shot),
                )
            tq = check_text_quality(txt)
            if tq:
                i18n_issues.append(f"{route_path}: {', '.join(tq)}")

            if label in ("Machines", "WorkOrders", "SpareParts"):
                page.screenshot(path=os.path.join(out_dir, f"page_{label.lower()}_1440.png"), full_page=True)

        record(
            "TC-CORE-01",
            "เปิดหน้าเมนูหลักครบ 10 หน้า (Dashboard ถึง Settings)",
            len(page_issues) == 0,
            "ทุกหน้าโหลดสำเร็จไม่มี ErrorBoundary/pageerror" if not page_issues else "; ".join(page_issues),
        )

        record(
            "TC-I18N-01",
            "ตรวจสอบข้อความภาษาไทย ตัวเลข และวันที่ (ไม่มี NaN/undefined/Invalid Date/อักขระเสีย)",
            len(i18n_issues) == 0,
            "ไม่พบค่า NaN/undefined/Invalid Date/อักขระเสีย" if not i18n_issues else "; ".join(i18n_issues),
        )
        if i18n_issues:
            add_bug(
                "กลาง",
                "พบข้อความผิดปกติ (NaN / undefined / Invalid Date / อักขระเสีย)",
                "เข้าดูหน้าหลักหลัง login แล้วตรวจสอบข้อความบนหน้าจอ",
                "แสดงผลภาษาไทย ตัวเลข และวันที่ถูกต้องทั้งหมด",
                "; ".join(i18n_issues),
                "เพิ่ม guard สำหรับค่าว่าง/null ก่อน format ตัวเลขและวันที่",
            )

        # ── 3. AUTH LOGOUT ───────────────────────────────────────────
        page.goto(f"{base_url}/", wait_until="domcontentloaded", timeout=15000)
        page.wait_for_timeout(500)
        logout_clicked = False
        for sel in [
            "button:has-text('ออกจากระบบ')",
            "button[aria-label*='ออกจากระบบ']",
            "button[title*='ออกจากระบบ']",
            "button:has-text('Logout')",
        ]:
            loc = page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                loc.click()
                logout_clicked = True
                break
        if not logout_clicked:
            # Try opening profile/user menu button in topbar
            avatar = page.locator("header button").last
            if avatar.count() > 0:
                avatar.click()
                page.wait_for_timeout(300)
                loc = page.locator("button:has-text('ออกจากระบบ'), [role='menuitem']:has-text('ออกจากระบบ')").first
                if loc.count() > 0:
                    loc.click()
                    logout_clicked = True
        page.wait_for_timeout(700)
        back_to_login = page.locator("#login-username").count() > 0
        token_after_logout = page.evaluate("() => localStorage.getItem('textileops_auth_token') || ''")
        record(
            "TC-AUTH-06",
            "Logout ล้าง token และกลับสู่หน้า Login",
            logout_clicked and back_to_login and not token_after_logout,
            f"clicked={logout_clicked}, back_to_login={back_to_login}, token_cleared={not token_after_logout}, logout_api={state['logout_calls']}",
        )

        # ── 4. REPAIR PUBLIC FORM & VALIDATION ───────────────────────
        state["mutations"].clear()
        page.goto(f"{base_url}/repair", wait_until="networkidle", timeout=20000)
        page.wait_for_timeout(400)
        page.locator("button:has-text('แจ้งซ่อมเครื่องจักร')").first.click()
        page.wait_for_timeout(500)

        # TC-FORM-01: Empty submit
        page.locator("button:has-text('ยืนยันส่งใบแจ้งซ่อม')").click()
        page.wait_for_timeout(500)
        empty_mutations = len(state["mutations"])
        shot_rep_empty = os.path.join(out_dir, "06_repair_empty_submit.png")
        page.screenshot(path=shot_rep_empty, full_page=True)
        record(
            "TC-FORM-01",
            "ฟอร์มแจ้งซ่อม: กดยืนยันทั้งที่ค่าว่าง",
            empty_mutations == 0,
            f"mutations_sent={empty_mutations}, screenshot={os.path.basename(shot_rep_empty)}",
        )

        # TC-FORM-02: Negative numbers on KI / เลขม้วน
        ki_input = page.locator("input[placeholder='เช่น 12345']")
        roll_input = page.locator("input[placeholder='เช่น 12']")
        ki_min = ki_input.get_attribute("min")
        roll_min = roll_input.get_attribute("min")
        ki_input.fill("-999")
        roll_input.fill("-5")
        ki_val = ki_input.input_value()
        roll_val = roll_input.input_value()
        accepts_negative = (ki_val == "-999" or roll_val == "-5")
        shot_rep_neg = os.path.join(out_dir, "07_repair_negative_numbers.png")
        page.screenshot(path=shot_rep_neg, full_page=True)
        record(
            "TC-FORM-02",
            "ฟอร์มแจ้งซ่อม: ตรวจสอบค่าติดลบในช่อง KI และเลขม้วน",
            not accepts_negative,
            f"KI_val='{ki_val}' (min={ki_min}), Roll_val='{roll_val}' (min={roll_min}), screenshot={os.path.basename(shot_rep_neg)}",
        )
        if accepts_negative:
            add_bug(
                "กลาง",
                "ช่อง KI และเลขม้วนในฟอร์มแจ้งซ่อมยอมรับค่าติดลบได้",
                "เปิด /repair -> แจ้งซ่อมเครื่องจักร -> กรอก -999 ในช่อง KI และ -5 ในช่องเลขม้วน",
                "บล็อกค่าติดลบ (min='0' / validation error)",
                f"ช่อง KI รับค่า '{ki_val}' (min={ki_min}) และช่องเลขม้วนรับค่า '{roll_val}' (min={roll_min})",
                "เพิ่ม min=\"0\" และตรวจสอบค่าตัวเลข >= 0 ใน handler ตอน submit",
                screenshot=os.path.basename(shot_rep_neg),
            )

        # Copy terminology check on Repair Form
        rep_txt = page.inner_text("body")
        if "กระบอกสูบ" in rep_txt:
            add_bug(
                "ต่ำ",
                "คำศัพท์ภาษาไทยในหน้าแจ้งซ่อมใช้ 'กระบอกสูบ' แทน 'กระบอกเข็ม'",
                "เปิด /repair -> แจ้งซ่อมเครื่องจักร -> ดูหัวข้อใบแจ้งซ่อมและกล่อง Target Asset",
                "ใช้คำว่า 'กระบอกเข็ม' ให้ตรงกับคำศัพท์ในระบบโรงทอ",
                "พบคำว่า 'กระบอกสูบ' บนหัวข้อใบแจ้งซ่อมและกล่อง TARGET ASSET",
                "แก้ข้อความใน RepairPage / component ที่เกี่ยวข้องจาก 'กระบอกสูบ' เป็น 'กระบอกเข็ม'",
                screenshot=os.path.basename(shot_rep_neg),
            )

        # TC-FORM-03: Double-click submit on Repair Form
        tech_input = page.locator("input[placeholder='พิมพ์ชื่อช่างผู้รับผิดชอบ...']")
        if tech_input.count() > 0:
            tech_input.fill("ช่างสมชาย")
        ki_input.fill("12345")
        roll_input.fill("12")
        page.locator("input[placeholder*='ชื่อ-นามสกุล']").fill("ผู้ทดสอบระบบ")
        page.locator("button:has-text('เข็มหัก')").first.click()
        state["mutations"].clear()
        state["mutation_delay_ms"] = 800
        submit_rep = page.locator("button:has-text('ยืนยันส่งใบแจ้งซ่อม')")
        submit_rep.click()
        page.wait_for_timeout(100)
        try:
            submit_rep.click(timeout=300, force=True)
        except Exception:
            pass
        page.wait_for_timeout(1500)
        state["mutation_delay_ms"] = 0
        shot_rep_done = os.path.join(out_dir, "08_repair_after_submit.png")
        page.screenshot(path=shot_rep_done, full_page=True)
        rep_mutations = len([m for m in state["mutations"] if m["table"] == "repairrequests"])
        record(
            "TC-FORM-03",
            "ฟอร์มแจ้งซ่อม: ส่งข้อมูลทดสอบและป้องกันการกดบันทึกซ้ำ",
            rep_mutations <= 1,
            f"repairrequests_mutations={rep_mutations}, screenshot={os.path.basename(shot_rep_done)}",
        )
        if rep_mutations > 1:
            add_bug(
                "สูง",
                "ฟอร์มแจ้งซ่อมส่งบันทึกซ้ำได้เมื่อกดปุ่มยืนยันติดกัน",
                "กรอกฟอร์ม /repair แล้วกดปุ่มยืนยันส่งใบแจ้งซ่อมซ้ำ 2 ครั้งติดกัน",
                "สร้างใบแจ้งซ่อมเพียง 1 รายการ",
                f"ส่ง mutation ไป {rep_mutations} ครั้ง",
                "เพิ่ม submitting lock และ disabled={submitting} ที่ปุ่มยืนยันส่งใบแจ้งซ่อม",
                screenshot=os.path.basename(shot_rep_done),
            )

        # ── 5. RESPONSIVE CHECK (1440 / 768 / 390) ───────────────────
        viewports = [
            (1440, 900, "1440"),
            (768, 1024, "768"),
            (390, 844, "390"),
        ]
        for width, height, tag in viewports:
            vp_issues = []
            page.set_viewport_size({"width": width, "height": height})

            # Login screen
            page.goto(f"{base_url}/", wait_until="domcontentloaded", timeout=15000)
            page.wait_for_timeout(500)
            ov = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })")
            if ov["sw"] > ov["cw"] + 1:
                vp_issues.append(f"Login overflowX {ov['sw']}/{ov['cw']}")
            page.screenshot(path=os.path.join(out_dir, f"resp_login_{tag}.png"), full_page=True)

            # Repair form
            page.goto(f"{base_url}/repair", wait_until="domcontentloaded", timeout=15000)
            page.wait_for_timeout(400)
            btn_rep = page.locator("button:has-text('แจ้งซ่อมเครื่องจักร')").first
            if btn_rep.count() > 0:
                btn_rep.click()
                page.wait_for_timeout(400)
            ov2 = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })")
            if ov2["sw"] > ov2["cw"] + 1:
                vp_issues.append(f"Repair overflowX {ov2['sw']}/{ov2['cw']}")
            page.screenshot(path=os.path.join(out_dir, f"resp_repair_{tag}.png"), full_page=True)

            # Presentation
            page.goto(f"{base_url}/presentation", wait_until="domcontentloaded", timeout=15000)
            page.wait_for_timeout(400)
            ov3 = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })")
            if ov3["sw"] > ov3["cw"] + 1:
                vp_issues.append(f"Presentation overflowX {ov3['sw']}/{ov3['cw']}")
            if tag == "390":
                page.screenshot(path=os.path.join(out_dir, f"resp_presentation_{tag}.png"), full_page=False)

            record(
                f"TC-RESP-{tag}",
                f"Responsive ที่ความกว้าง {width}px (Login, Repair, Presentation)",
                len(vp_issues) == 0,
                "ไม่มี horizontal overflow" if not vp_issues else "; ".join(vp_issues),
            )
            if vp_issues:
                add_bug(
                    "กลาง",
                    f"หน้าเว็บมี horizontal overflow ที่ความกว้าง {width}px",
                    f"เปิดหน้าเว็บที่ viewport {width}x{height}",
                    "ไม่มีแถบเลื่อนแนวนอน (scrollWidth <= clientWidth)",
                    "; ".join(vp_issues),
                    "ตรวจสอบความกว้างคงที่ (min-w / px) และเพิ่ม overflow-x-hidden หรือ responsive grid",
                    screenshot=f"resp_login_{tag}.png",
                )

        browser.close()

    report = {
        "generated_at": datetime.now().isoformat(),
        "base_url": base_url,
        "results": results,
        "bugs": bugs,
        "console_errors": console_errors,
        "page_errors": page_errors,
        "failed_requests": failed_requests,
    }
    report_path = os.path.join(out_dir, "report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    print(f"\nAUDIT COMPLETE: {sum(1 for r in results if r['status'] == 'ผ่าน')}/{len(results)} passed, {len(bugs)} bugs found")
    print(f"Report saved to: {report_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="TextileOps CMMS Playwright Audit")
    parser.add_argument("--url", default="http://localhost:4173", help="Base URL of running server")
    parser.add_argument("--out-dir", default="test-artifacts/playwright-audit", help="Directory for screenshots and report.json")
    args = parser.parse_args()
    run_audit(args.url.rstrip("/"), args.out_dir)
