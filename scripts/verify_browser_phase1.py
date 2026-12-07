"""
Automated Real-Browser E2E Quality Gate Verification for Phase 1.
Drives real Chromium against the live local Django server (`http://127.0.0.1:8000`)
and verifies:
  1. Unauthenticated redirect & bad input plain-language error handling
  2. Owner password login & business-type module navigation switching (Retail -> Hospitality -> Pharmacy -> Retail)
  3. Users, roles, tamper-evident audit log, and device enrollment
  4. Browser refresh (`F5`) session persistence via HttpOnly refresh cookie
  5. Keyboard `Alt+L` lock screen, wrong PIN rejection, and valid PIN unlock
  6. Cashier PIN login on enrolled device using on-screen touch keypad + RBAC route blocking
  7. Dark theme, Kiswahili (`SW`) i18n, `F2` keyboard search focus, empty states, 360px mobile layout, and Offline Service Worker + offline indicator
"""
from __future__ import annotations

import sys
from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:8000"


def run_checks() -> None:
    page_errors: list[str] = []

    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(headless=True)
        except Exception:
            browser = p.chromium.launch(channel="chrome", headless=True)

        context = browser.new_context(viewport={"width": 1280, "height": 820})
        page = context.new_page()
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.route("https://fonts.googleapis.com/**", lambda route: route.abort())
        page.route("https://fonts.gstatic.com/**", lambda route: route.abort())

        # 1. Unauthenticated redirect & Bad Input
        page.goto(BASE_URL + "/", wait_until="domcontentloaded")
        page.wait_for_url("**/login.html**")
        page.wait_for_selector("#pwd-submit")
        print("[PASS] 1a. Unauthenticated visitor redirected cleanly to /login.html")

        page.click("#pwd-submit")
        assert page.locator("#pwd-error .error-box").is_visible()
        page.fill("#pwd-username", "owner")
        page.fill("#pwd-password", "WrongPassword123")
        page.click("#pwd-submit")
        page.wait_for_selector("#pwd-error .error-box")
        err_txt = page.locator("#pwd-error .error-box").inner_text()
        assert "Invalid" in err_txt
        print("[PASS] 1b. Empty and wrong credentials render plain-language actionable error boxes")

        page.click("#tab-pin")
        assert page.locator("#pin-error .error-box").is_visible()
        page.fill("#pin-username", "cashier")
        page.fill("#pin-code", "3456")
        page.click("#pin-submit")
        page.wait_for_selector("#pin-error .error-box")
        assert "registered till" in page.locator("#pin-error .error-box").inner_text().lower()
        print("[PASS] 1c. Unenrolled browser strictly blocked from Cashier PIN sign-in")

        # 2. Owner Happy Path & Dynamic Business-Type Navigation
        page.click("#tab-password")
        page.fill("#pwd-username", "owner")
        page.fill("#pwd-password", "TillOwner#2026!")
        page.click("#pwd-submit")
        page.wait_for_selector("#app-shell:not([hidden])")
        assert "Simba Mart Nakuru" in page.locator("#header-biz-badge").inner_text()
        nav_text = page.locator("#nav-tabs").inner_text()
        assert "Sell" in nav_text and "Settings" in nav_text and "Users & Audit" in nav_text
        assert "Tables & Kitchen" not in nav_text and "Pharmacy & Rx" not in nav_text
        print("[PASS] 2a. Owner login loaded Retail workspace with isolated Retail navigation")

        # Switch Business Type -> HOSPITALITY -> PHARMACY -> RETAIL
        page.click('a[data-route="settings"]')
        page.wait_for_selector("#tenant-profile-form")
        page.select_option("#set-btype", "HOSPITALITY")
        page.click('#tenant-profile-form button[type="submit"]')
        page.wait_for_selector('a[data-route="hospitality"]')
        assert "Tables & Kitchen" in page.locator("#nav-tabs").inner_text()

        page.select_option("#set-btype", "PHARMACY")
        page.click('#tenant-profile-form button[type="submit"]')
        page.wait_for_selector('a[data-route="pharmacy"]')
        assert "Pharmacy & Rx" in page.locator("#nav-tabs").inner_text()
        assert page.locator('a[data-route="hospitality"]').count() == 0

        page.select_option("#set-btype", "RETAIL")
        page.click('#tenant-profile-form button[type="submit"]')
        page.wait_for_timeout(300)
        assert page.locator('a[data-route="pharmacy"]').count() == 0
        print("[PASS] 2b. Switching business_type dynamically activates Hospitality / Pharmacy / Retail modules")

        # 3. Users, Audit Log, Device Enrollment, Refresh & Lock Screen
        page.click('a[data-route="users"]')
        page.wait_for_selector("#device-enroll-form")
        page_content = page.locator("#workspace-view").inner_text()
        assert "Miriam Wanjiku" in page_content
        assert "Tamper-Evident Security & Audit Log" in page_content
        assert "#" in page_content  # SHA-256 chain hash badge

        page.fill('#device-enroll-form input[name="device_name"]', "Counter 1 Playwright Till")
        page.click('#device-enroll-form button[type="submit"]')
        page.wait_for_selector(".device-badge:has-text('This browser is enrolled')")
        print("[PASS] 3a. Users, Roles, Hash-Chained Audit Log rendered & browser enrolled as registered till")

        # Page Refresh (F5) restores session via HttpOnly cookie
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#app-shell:not([hidden])")
        assert "Miriam Wanjiku" in page.locator("#who-name").inner_text()
        print("[PASS] 3b. Browser refresh seamlessly restored session from HttpOnly refresh cookie")

        # Keyboard Alt+L Lock & PIN Unlock
        page.keyboard.press("Alt+l")
        page.wait_for_selector("#lock-screen:not([hidden])")
        assert page.locator("#app-shell").is_hidden()
        page.fill("#unlock-pin", "0000")
        page.click("#unlock-submit")
        page.wait_for_selector("#unlock-error .error-box")
        page.fill("#unlock-pin", "1234")
        page.click("#unlock-submit")
        page.wait_for_selector("#app-shell:not([hidden])")
        print("[PASS] 3c. Keyboard Alt+L locked till, rejected bad PIN, and unlocked with valid PIN")

        # 4. Cashier PIN Sign-In via Touch Keypad & RBAC Route Protection
        page.click("#logout-btn")
        page.wait_for_url("**/login.html**")
        page.wait_for_selector("#device-status-banner:not([hidden])")
        assert "TILL-01" in page.locator("#device-status-banner").inner_text()
        assert not page.locator("#pin-login-form").is_hidden()

        page.fill("#pin-username", "cashier")
        for digit in ("3", "4", "5", "6"):
            page.click(f'#pin-keypad button[data-key="{digit}"]')
        page.click("#pin-submit")
        page.wait_for_selector("#app-shell:not([hidden])")
        cashier_nav = page.locator("#nav-tabs").inner_text()
        assert "Sell" in cashier_nav and "Customers" in cashier_nav
        assert "Settings" not in cashier_nav and "Users & Audit" not in cashier_nav

        # Direct hash navigation to restricted #/settings is blocked and redirected to #/sell
        page.goto(BASE_URL + "/#/settings")
        page.wait_for_timeout(300)
        assert page.url.endswith("#/sell")
        print("[PASS] 4. Cashier signed in with keypad PIN on enrolled device; unauthorized #/settings route blocked")

        # 5. Dark Mode, Kiswahili i18n, F2 Keyboard Shortcut, Empty State, 360px Mobile, Offline Mode
        while page.evaluate("document.documentElement.getAttribute('data-theme')") != "dark":
            page.click("#theme-toggle-btn")
        assert page.evaluate("document.documentElement.getAttribute('data-theme')") == "dark"
        print("[PASS] 5a. Dark theme toggled cleanly (`data-theme='dark'`)")

        page.click("#lang-toggle-btn")
        assert "Mauzo" in page.locator("#nav-tabs").inner_text()
        page.click("#lang-toggle-btn")
        assert "Sell" in page.locator("#nav-tabs").inner_text()
        print("[PASS] 5b. Bilingual English / Kiswahili toggle verified")

        # Keyboard F2 focuses search input & empty cart receipt state visible
        page.keyboard.press("F2")
        assert page.evaluate("document.activeElement?.id") == "pos-search-input"
        assert "Cart is empty" in page.locator(".slip").inner_text()
        print("[PASS] 5c. F2 keyboard shortcut focuses search input & empty receipt slip displays")

        # Mobile 360px width check
        page.set_viewport_size({"width": 360, "height": 800})
        page.wait_for_timeout(200)
        overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 2")
        assert not overflow, "Horizontal overflow detected at 360px width!"
        page.set_viewport_size({"width": 1280, "height": 820})
        print("[PASS] 5d. Mobile 360x800 responsive layout verified with zero horizontal overflow")

        # Wait briefly for Service Worker activation, then go Offline
        page.evaluate("navigator.serviceWorker.ready")
        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        page.wait_for_selector("#sync-status-pill.offline")
        assert "Offline" in page.locator("#sync-status-text").inner_text()

        # Reload cached /login.html while completely offline via Service Worker!
        page.goto(BASE_URL + "/login.html", wait_until="domcontentloaded")
        assert page.locator("#login-heading").is_visible()
        context.set_offline(False)
        print("[PASS] 5e. Offline status indicator and Service Worker offline page load verified")

        assert not page_errors, f"Uncaught page JS errors occurred: {page_errors}"
        print("[PASS] 6. Zero uncaught browser JS errors across entire session")
        browser.close()


if __name__ == "__main__":
    try:
        run_checks()
        print("ALL PHASE 1 LIVE BROWSER QUALITY GATES PASSED.")
    except Exception as exc:
        print(f"BROWSER VERIFICATION FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
