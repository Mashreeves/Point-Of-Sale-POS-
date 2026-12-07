# Changelog

## [Unreleased]

### Phase 1 — Multi-Tenant Foundation, Auth, RBAC/PBAC, Audit Log & Modular Frontend Shell (2026-12-07)

#### Added (Backend — Django 5.2 + DRF + SQLite 3 WAL)
- **Project & Split Settings:** Created `/backend/config/settings/` (`base.py`, `dev.py`, `test.py`, `prod.py`), `manage.py`, and cPanel-ready `passenger_wsgi.py`.
- **SQLite 3 WAL Configuration:** Configured `django.db.backends.sqlite3` with `WAL` journal mode, `transaction_mode="IMMEDIATE"`, `foreign_keys=ON`, and `30s` busy timeout (zero external DB daemon, Redis, Celery, or Docker dependencies).
- **Shared Kernel (`/backend/common`):**
  - `ExecutionContext` (`contextvars`) + `TenantContextMiddleware` + `TenantManager` + `TenantScopedModel` + `BranchScopedModel` blocking unscoped queries and cross-tenant mutations automatically.
  - `AppendOnlyTenantModel` & `AppendOnlyTenantManager` blocking `UPDATE` and `DELETE` on immutable financial and audit ledgers.
  - `money.py` exact `Decimal` quantizers (`ROUND_HALF_UP`), float rejection (`TypeError`), VAT inclusive/exclusive calculators, and cash rounding helpers.
  - Plain-language DRF exception handler (`{ error: { code, message, how_to_fix, field_errors, request_id } }`).
  - `PIIRedactingFilter` scrubbing East African phone numbers and secrets (`pin`, `password`, `token`, `secret`) from logs.
  - Database-backed background job table (`common_backgroundjob`) + `manage.py process_jobs` cron worker.
- **Tenants Domain (`/backend/apps/tenants`):**
  - `Tenant` (5 configurable business types: `RETAIL`, `PHARMACY`, `HOSPITALITY`, `SERVICES`, `AGENCY` + hybrid module flags), `Branch`, `Register`, `BusinessSettings`, and atomic `SequenceCounter`.
  - Endpoints: `/api/v1/tenant/profile/`, `/api/v1/tenant/settings/`, `/api/v1/branches/`, `/api/v1/registers/`.
- **Accounts, Security & Audit Domain (`/backend/apps/accounts`):**
  - `Permission` catalog (37 granular capabilities across all domains), customizable `Role` & `RolePermission` bundles, `UserPermissionOverride` (`ALLOW`/`DENY`), and `UserBranchAssignment`.
  - `User` model with per-tenant unique usernames, **Argon2id** password and PIN hashing, last-active-owner protection, and 5-attempt / 15-minute DB-backed lockout.
  - `RegisteredDevice` cryptographic browser enrollment required for Cashier PIN login (`/api/v1/auth/pin-login/`), plus instant device revocation.
  - Short-lived in-memory Access JWT + rotating `HttpOnly` Refresh Session cookie (`/api/v1/auth/refresh/`) with replay/theft revocation, `/api/v1/auth/unlock/`, and single-purpose 120s Supervisor PIN override tokens (`/api/v1/auth/override-token/`).
  - Append-only SHA-256 hash-chained `AuditLog` (`record_audit_event` + `verify_tenant_audit_chain`) and `/api/v1/audit-logs/`.
- **OpenAPI 3.0 & Health:** `/api/v1/health/`, `/api/v1/schema/`, `/api/v1/docs/`, and validated `docs/openapi-v1.yaml` (`--fail-on-warn`).
- **Demo Seeder & CI Runner:** `manage.py seed_demo_business` and `scripts/run_ci_checks.ps1` / `scripts/run_ci_checks.sh`.

#### Added (Frontend — Modular Vanilla ES Modules + PWA Shell)
- Refactored UI into `/frontend` (`index.html`, `login.html`, `customer-display.html`, `manifest.webmanifest`, `sw.js`).
- Preserved design system (`--teal`, `--amber`, `#fffef9` receipt-paper slip, Bricolage Grotesque + IBM Plex Mono) across `/frontend/css/` (`tokens.css`, `base.css`, `components.css`, `print-80mm.css`, `themes/light.css`, `themes/dark.css`).
- Built `/frontend/js/core/` (`api.js`, `db.js`, `sync.js`, `store.js`, `router.js`, `i18n.js` [English + Kiswahili], `permissions.js`, `utils.js` [BigInt zero-float money helpers]) and `/frontend/js/components/` (`dialog.js`, `table.js`, `toast.js`, `keypad.js`, `chart.js`, `scanner.js`).
- Implemented live Phase 1 screens (`settings` and `users`) and permission- & business-type-gated module shells (`sell`, `hospitality`, `pharmacy`, `services`, `inventory`, `purchasing`, `customers`, `reports`).

---

### Prototype History (Pre-Backend Baseline)
- Prototype Phases 1–4 (`index.html`, `style.css`, `js/*` in root) preserved as design reference during phased migration to `/frontend` + `/backend`.
