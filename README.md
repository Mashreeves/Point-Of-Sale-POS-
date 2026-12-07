# Till — Multi-Business, Multi-Branch POS & Back-Office Platform

Till is an East African multi-tenant, multi-branch Point-of-Sale and ERP-lite platform supporting **Retail/Wholesale**, **Pharmacy**, **Restaurant/Hospitality**, **Salon/Services**, and **Mobile Money Agency** operations from a single installation through configuration.

- **Frontend:** Semantic HTML5, modular CSS tokens/themes, vanilla JavaScript ES modules (PWA, Service Worker, IndexedDB — zero frameworks, zero build step).
- **Backend:** Python 3.12+, Django 5.2 + Django REST Framework (`/api/v1/`), OpenAPI 3.0 (`drf-spectacular`), Argon2id hashing.
- **Database:** SQLite 3 (`WAL` journal mode, `IMMEDIATE` transactions, `foreign_keys=ON`) — runs anywhere (local counter PC, Linux VPS, or shared cPanel Passenger hosting) with zero Docker, Redis, or Celery dependencies.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full system specification, ERD, RBAC/PBAC matrix, sync rules, and deployment blueprints.

## Quick Start (Local Development)

```powershell
# 1. Create virtualenv and install dependencies
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements\dev.txt

# 2. Copy .env.example to .env (gitignored)
Copy-Item .env.example .env

# 3. Run migrations and seed demo business ("Simba Mart Nakuru")
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py seed_demo_business

# 4. Start local server
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000
```

Open `http://127.0.0.1:8000/`:
- **Demo Owner (Password login):** `owner` / `TillOwner#2026!` (PIN: `1234`)
- **Demo Branch Manager:** `manager` / `TillManager#2026!` (PIN: `2345`)
- **Demo Supervisor:** `supervisor` / `TillSuper#2026!` (PIN: `4567`)
- **Demo Cashier:** `cashier` / `TillCashier#2026!` (PIN: `3456` — enroll browser under **Users & Audit -> Registered Till Devices** to enable fast Cashier PIN sign-in).
- **Interactive API Docs:** `http://127.0.0.1:8000/api/v1/docs/`

## Running Quality Gates & Tests

```powershell
# Full 5-stage CI check (Django check, migration drift, OpenAPI validation, pytest, Node unit tests)
powershell -ExecutionPolicy Bypass -File scripts\run_ci_checks.ps1

# Automated real-browser Chromium E2E smoke suite (with server running on 127.0.0.1:8000)
.\.venv\Scripts\python.exe scripts\verify_browser_phase1.py
```
