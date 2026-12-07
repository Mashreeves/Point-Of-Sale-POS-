# Till — Automated & Live Browser Testing Matrix (`TESTING.md`)

**Last Verified:** 2026-12-07  
**Backend Stack:** Python 3.14 / 3.12+ · Django 5.2.20 · DRF 3.16 · SQLite 3 (`WAL` mode + `IMMEDIATE` transactions)  
**Frontend Stack:** Vanilla HTML/CSS/ES Modules · Node.js `v24.20.0` (`node --test`) · Chromium (`playwright-1.65.3`)

---

## 1. One-Command CI Quality Gate

Run all 5 static, schema, backend, and frontend automated gates together:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run_ci_checks.ps1
```

1. `manage.py check` — Django system & configuration verification (`0 issues`).
2. `manage.py makemigrations --check --dry-run` — Zero unapplied model/migration drift.
3. `manage.py spectacular --validate --fail-on-warn --file docs\openapi-v1.yaml` — OpenAPI 3.0 schema validation (`0 warnings, 0 errors`).
4. `pytest -v` — Multi-tenant isolation, Argon2id auth, registered-device PIN login, lockout, RBAC/PBAC, hash-chained `AuditLog`, fixed-point money/VAT math, PII log scrubbing, background job queue, and query-count (`no N+1`) budgets.
5. `node --test frontend\tests\core.test.mjs` — Pure ES-module unit tests for `BigInt` zero-float money math, XSS escaping, validators, English/Swahili `i18n`, and permission + business-type screen resolution.

---

## 2. Phase 1 Automated Test Checklist

### Multi-Tenant & Branch Isolation (`backend/tests/test_tenant_isolation.py`)
- [x] Unscoped ORM queries on `Branch`, `Register`, `Role`, `RegisteredDevice`, and `AuditLog` raise `TenantContextRequiredError`.
- [x] `TenantManager` returns strictly active-tenant rows when multiple businesses share identical branch codes (`MAIN`) and usernames (`owner`, `cashier`).
- [x] Cross-tenant `save()` and mutating `tenant_id` on an existing row are blocked (`TenantScopeViolationError` / `ImmutableRecordError`).
- [x] API requests probing another business's Branch or User UUID return `404 Not Found` (zero ID enumeration leakage); spoofing `X-Branch-ID` across tenants returns `403`.

### Security, Authentication, RBAC/PBAC & Audit (`backend/tests/test_auth_security_and_audit.py`)
- [x] Passwords and cashier PINs are hashed exclusively with `argon2$argon2id$`.
- [x] Password login issues short-lived in-memory Access JWT + rotating `HttpOnly` Refresh Session cookie (`till_refresh`).
- [x] Replaying an already-rotated refresh cookie triggers theft detection and revokes all active sessions for that user.
- [x] Cashier PIN login (`POST /api/v1/auth/pin-login/`) is blocked (`403 DEVICE_NOT_ENROLLED`) on unenrolled browsers, succeeds after device enrollment, and is blocked immediately upon device revocation.
- [x] 5 consecutive failed sign-in attempts lock the account for 15 minutes (`423 ACCOUNT_LOCKED`) and emit `AUTH_ACCOUNT_LOCKED` to `AuditLog`; Owner/Manager unlock clears the lockout.
- [x] Granular capabilities (`HasCapability`), `UserPermissionOverride(DENY)`, single-purpose 120s Supervisor PIN override tokens, and Last-Active-Owner protection are enforced server-side.
- [x] `AuditLog` blocks `.save()` edits, `.delete()`, and bulk queryset `.update()`/`.delete()`, and `verify_tenant_audit_chain()` validates the full SHA-256 hash chain from genesis.

### Money Math, Jobs, PII Scrubbing & Performance (`backend/tests/test_money_jobs_and_schema.py`)
- [x] `to_money()` and frontend `parseMinorUnits()` reject floating-point numbers (`TypeError`).
- [x] VAT-inclusive and VAT-exclusive `16.000%` tax breakdowns and nearest-shilling cash rounding adjustments compute exact `Decimal("0.01")` results.
- [x] `PIIRedactingFilter` scrubs 10-digit East African phone numbers (`0712****78`) and secret fields (`pin`, `password`, `token`).
- [x] Atomic `allocate_next_sequence()` and DB-backed `drain_pending_jobs()` execute idempotently.
- [x] `/api/v1/users/` passes `django_assert_max_num_queries(7)` with 18 staff accounts (zero N+1 queries).

---

## 3. Phase 1 Live Browser E2E Verification (`scripts/verify_browser_phase1.py`)

Verified against live server (`http://127.0.0.1:8000`):
- [x] **Unauthenticated Redirect:** `/` redirects cleanly to `/login.html`.
- [x] **Bad Input & Plain-Language Errors:** Empty fields, invalid passwords, and unenrolled PIN attempts render actionable `.error-box` guidance with zero uncaught JS errors.
- [x] **Happy Path & Business-Type Switching:** Owner login loads Retail navigation; switching `business_type` to `HOSPITALITY` dynamically activates `Tables & Kitchen`; switching to `PHARMACY` activates `Pharmacy & Rx` and hides `Tables & Kitchen`; restoring `RETAIL` hides both.
- [x] **Device Enrollment & Cashier PIN Keypad:** Enrolling browser under `Users & Audit -> Registered Till Devices` binds `HttpOnly` device cookie; after logout, `/login.html` defaults to `Cashier PIN` tab and signs in `cashier` via on-screen numeric keypad (`3456`).
- [x] **RBAC Route Gating:** Cashier sees only `Sell` and `Customers`; direct navigation to `#/settings` is blocked and redirected to `#/sell`.
- [x] **Session Refresh Persistence:** Browser reload (`F5`) restores session seamlessly via `HttpOnly` refresh cookie without storing access JWT in `localStorage`.
- [x] **Inactivity / Keyboard Lock:** `Alt+L` hides `#app-shell`, opens `#lock-screen`, rejects bad PIN `0000`, and unlocks with `1234`.
- [x] **Dark Mode & Kiswahili (`SW`):** Theme switcher applies `data-theme="dark"`; language switcher translates navigation (`Mauzo`, `Wateja`, `Funga`, `Toka`).
- [x] **Keyboard-Only & Empty States:** `F2` focuses `#pos-search-input`; receipt-paper empty cart displays cleanly.
- [x] **Mobile `360x800` Width:** Responsive layout verified with zero horizontal document overflow.
- [x] **Offline Mode & Service Worker:** Network offline emulation switches header badge to `Offline Mode` and loads cached `/login.html` via `sw.js`.
