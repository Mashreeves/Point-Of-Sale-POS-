# Till — System Architecture (`ARCHITECTURE.md`)

**Status:** Phase 1 Implemented & Verified (Phase 2 Next)  
**Target Stack:** Vanilla HTML/CSS/JS (ES Modules, PWA) · Python 3.12+ · Django 5.2 + DRF · SQLite 3 (`WAL` mode, `IMMEDIATE` transactions, `foreign_keys=ON`)  
**Deployment Targets:** Linux VPS (`nginx` + `gunicorn` + `cron`) and Shared cPanel Hosting (`Passenger/WSGI` + `cron`) — **No Docker, Redis, or Celery required.**

---

## 1. Architectural Vision & Non-Negotiable Invariants

**Till** is a multi-business (multi-tenant), multi-branch Point-of-Sale and ERP-lite platform engineered for East African retail, pharmacy, hospitality, salon/service, and mobile-money agency operations. A single installation runs all five business models strictly through tenant and branch configuration—never code forks.

### Ten Core Engineering Invariants

1. **Strict Multi-Tenancy:** Every business-owned table carries `tenant_id` (and `branch_id` where branch-scoped). Queries are automatically scoped via `TenantManager` and request-scoped context variables; cross-tenant joins or foreign keys are rejected at validation, service, and ORM layers.
2. **Exact Money Arithmetic:** All monetary amounts are modeled with `DecimalField(max_digits=14, decimal_places=2)`, serialized over JSON as exact 2-decimal strings, and handled as `BigInt` minor units (cents) on the client. Floating-point numbers (`float`) are forbidden for money, tax, discounts, and quantities. Server calculations are authoritative (`ROUND_HALF_UP`).
3. **Append-Only Ledgers:** Completed sales, sale lines, payments, cash drawer events, stock movements, customer credit ledger entries, loyalty points, controlled-drug register entries, agency float movements, and accounting journal lines are immutable (`INSERT`-only). Corrections create compensating records (`SaleVoid`, `SaleReturn`, `StockAdjustment`, `JournalEntry` reversal) linked to the original record with `actor_id`, `approver_id`, `branch_id`, `device_id`, `created_at`, and `reason`.
4. **Atomic & Idempotent Writes:** Every transactional write executes inside `@transaction.atomic` (`BEGIN IMMEDIATE` on SQLite 3 WAL). Every POS mutation endpoint requires a client-generated UUID (`client_uuid` / `Idempotency-Key`) enforced by a unique constraint `(tenant_id, client_uuid)`. Stock rows are locked and updated in deterministic primary-key order to prevent overselling and lock contention.
5. **Offline-First Selling:** Registered tills keep selling when internet drops. Catalog, price rules, active batches, and customers are cached in IndexedDB; completed offline sales queue in an IndexedDB outbox with deterministic UUIDs and sync automatically upon reconnection using documented server conflict-resolution rules.
6. **Defense-in-Depth Security:** Argon2id hashing for passwords and cashier PINs; PIN sign-in restricted exclusively to enrolled `RegisteredDevice` records; short-lived access tokens + rotating `HttpOnly` refresh cookies; combined Role-Based and granular Permission-Based Access Control (RBAC + PBAC); DB-backed rate limiting and lockout; zero PII/secrets in logs; tamper-evident audit logging for all sensitive actions.
7. **Predictable Performance:** Product search `< 100 ms` at 50,000 SKUs per tenant (composite B-Tree + `FULLTEXT` + exact barcode index + local IndexedDB index); sale completion `< 500 ms` server-side; mandatory pagination; zero N+1 queries enforced by automated query-count assertions.
8. **Thin Views, Rich Domain Services:** DRF views and serializers handle HTTP parsing, authentication, and schema formatting only. All business rules, math, locking, ledger writes, and audit events live in domain `services.py` and read queries in `selectors.py`.
9. **Hosting Portability:** Background jobs, webhooks, M-Pesa reconciliation, and scheduled reports run via a database-backed queue (`common_backgroundjob` protected by `BEGIN IMMEDIATE` / `SELECT ... FOR UPDATE`) drained by idempotent Django management commands invoked via `cron`.
10. **Counter-First UX & Accessibility:** Preserves Till's visual identity (`--teal: #0e4f4c`, `--amber: #f0b03a`, `#fffef9` torn receipt slip, `Bricolage Grotesque` + `IBM Plex Mono`), WCAG AA contrast, light/dark themes, `prefers-reduced-motion`, 360px-to-desktop responsiveness, full keyboard operation (`F2` search, `F4` hold, `F8` payment, `F9` charge), 44×44px touch targets, and plain-language actionable errors in English and Swahili.

---

## 2. Business Types & Configuration-Driven Module Matrix

A `Tenant` selects a primary `business_type` during onboarding, which activates default `enabled_modules` and operational policies. Individual branches in a multi-format business (e.g., a supermarket with an in-store pharmacy or cafe) can enable additional module flags on `Branch.enabled_modules`.

| Business TypePreset | Always-On Core Modules | Domain Modules Enabled | Key Operational Switches Enabled |
|---|---|---|---|
| **`RETAIL`** *(Supermarket, Duka, Hardware, Wholesale)* | `accounts`, `tenants`, `catalog`, `inventory`, `purchasing`, `sales`, `payments`, `customers`, `accounting`, `reports`, `integrations`, `sync` | — | Barcode wedge fast-scan, multi-UOM conversions (piece/carton/kg/metre), wholesale & quantity-break price lists, credit limits. |
| **`PHARMACY`** *(Chemist, Agrovet, Clinic Dispensary)* | Core Modules | `pharmacy` | Mandatory batch & expiry on goods receipt, automatic **FEFO** (First-Expiry, First-Out) picking, hard block on expired batches, prescription capture, controlled-drug register with pharmacist sign-off. |
| **`HOSPITALITY`** *(Restaurant, Bar, Cafe, Lounge)* | Core Modules | `hospitality` | Floor zones & table map, dine-in / takeaway / delivery order modes, course firing, kitchen & bar ticket routing, open tabs, split bills (by seat/item/amount), tip capture & staff tip pool. |
| **`SERVICES`** *(Salon, Barbershop, Spa, Repair Shop)* | Core Modules | `services` | Service duration & resource booking, appointment calendar, staff assignment per sale line, retail + service mixed carts, automated staff commission ledger. |
| **`AGENCY`** *(M-Pesa Agent, Airtime, Mobile Money Kiosk)* | Core Modules | `agency` *(mode inside `payments` + `accounting`)* | Physical cash float vs per-network e-float accounts, customer deposit/withdrawal workflows, float rebalancing transfers, automated commission accrual ledger. |

---

## 3. Repository Structure & Domain Module Map

### 3.1 Top-Level Layout

```text
till/
├── ARCHITECTURE.md
├── CHANGELOG.md
├── README.md
├── TESTING.md
├── passenger_wsgi.py               # cPanel Passenger WSGI entrypoint
├── manage.py                       # Django CLI entrypoint
├── requirements/
│   ├── base.txt                    # Django 5.2, DRF, drf-spectacular, argon2-cffi, cryptography, whitenoise
│   ├── dev.txt                     # pytest, pytest-django, factory-boy, coverage
│   └── prod.txt                    # gunicorn
├── backend/
│   ├── config/
│   │   ├── settings/
│   │   │   ├── base.py             # Shared settings, SQLite3 WAL+IMMEDIATE, Argon2, DRF, Spectacular, i18n
│   │   │   ├── dev.py              # Local development settings
│   │   │   ├── test.py             # Fast test runner settings against SQLite3 test DB
│   │   │   └── prod.py             # HSTS, Secure cookies, CSRF/CORS, structured logging
│   │   ├── urls.py                 # /api/v1/* + static frontend serving fallback
│   │   └── wsgi.py
│   ├── common/                     # Shared kernel (NOT a business domain)
│   │   ├── context.py              # ContextVar tenant/branch/user/device state
│   │   ├── middleware.py           # TenantContextMiddleware, RequestIDMiddleware, SecurityHeaders
│   │   ├── models.py               # TimeStampedModel, TenantScopedModel, AppendOnlyModel
│   │   ├── managers.py             # TenantManager, TenantQuerySet
│   │   ├── money.py                # Decimal quantization, tax math, currency rounding
│   │   ├── permissions.py          # DRF HasCapability permission class
│   │   ├── idempotency.py          # Atomic idempotency decorator / service helper
│   │   ├── jobs.py                 # DB-backed background queue & cron runner
│   │   └── exceptions.py           # DomainError -> plain-language API error handler
│   └── apps/                       # 15 Domain Django Apps
│       ├── accounts/
│       ├── tenants/
│       ├── catalog/
│       ├── inventory/
│       ├── purchasing/
│       ├── sales/
│       ├── payments/
│       ├── customers/
│       ├── hospitality/
│       ├── services/
│       ├── pharmacy/
│       ├── accounting/
│       ├── reports/
│       ├── integrations/
│       └── sync/
└── frontend/
    ├── index.html                  # Main POS & back-office shell
    ├── login.html                  # Standalone sign-in & device enrollment entry
    ├── customer-display.html       # Second-screen customer-facing pole/tablet display
    ├── manifest.webmanifest        # Installable PWA manifest
    ├── sw.js                       # Offline app-shell Service Worker
    ├── css/
    │   ├── tokens.css              # Design tokens (--teal, --amber, receipt paper, spacing, type)
    │   ├── base.css                # Reset, typography, focus-visible, reduced-motion
    │   ├── components.css          # Buttons, tables, dialogs, receipt slip, badges, keypad
    │   ├── print-80mm.css          # 80mm & 58mm thermal receipt print rules
    │   └── themes/
    │       ├── light.css
    │       └── dark.css
    ├── js/
    │   ├── app.js                  # Shell bootstrap, session restore, keyboard shortcuts
    │   ├── core/
    │   │   ├── api.js              # Single fetch wrapper (auth refresh, retries, Idempotency-Key)
    │   │   ├── db.js               # IndexedDB schema, transactions, local search indexes
    │   │   ├── sync.js             # Outbox queue processor, delta pull, conflict badge state
    │   │   ├── store.js            # Reactive pub/sub client state store
    │   │   ├── router.js           # Permission- & business-type-guarded hash router
    │   │   ├── i18n.js             # English (en) + Swahili (sw) dictionary & formatter
    │   │   ├── permissions.js      # Client UX capability & module-visibility checks
    │   │   ├── hardware.js         # Barcode wedge detector, WebUSB ESC/POS, cash drawer, BroadcastChannel
    │   │   └── utils.js            # Integer/Decimal money display, HTML escaping, phone/PIN validators
    │   ├── components/
    │   │   ├── dialog.js           # Accessible modal & supervisor PIN prompt
    │   │   ├── table.js            # Paginated, keyboard-navigable data table
    │   │   ├── toast.js            # ARIA live status notifications
    │   │   ├── keypad.js           # Touch numeric pad for PIN, qty, cash tendered
    │   │   ├── chart.js            # Zero-dependency hand-written SVG/Canvas charts
    │   │   └── scanner.js          # Wedge + camera BarcodeDetector fallback
    │   └── modules/
    │       ├── sell/               # Register cart, held sales, split pay, shift & drawer, agency float
    │       ├── hospitality/        # Floor plan, table tabs, course firing, KDS/kitchen tickets, bill split
    │       ├── pharmacy/           # FEFO batch picker, prescription entry, controlled-drug log
    │       ├── services/           # Appointment board, staff assignment, commission view
    │       ├── inventory/          # Products, price lists, batches, adjustments, transfers, stock-take, CSV
    │       ├── purchasing/         # Suppliers, POs, GRNs, supplier bills & returns
    │       ├── customers/          # Customer directory, credit statements, repayments, loyalty
    │       ├── accounting/         # COA-lite, expenses, daily ledger, VAT summary, P&L, cash flow
    │       ├── reports/            # Dashboards, Z-reports, CSV/Excel/PDF exports
    │       ├── settings/           # Business profile, branches, registers, tax/eTIMS, M-Pesa config
    │       └── users/              # Staff, custom roles/permissions, registered devices, audit log
    └── tests/                      # Pure Node (`node --test`) unit tests for money, cart, sync, i18n
```

### 3.2 Internal Structure of Every Django Domain App

Every app under `backend/apps/<domain>/` follows one uniform layout:

- `models.py` — Data definitions, DB constraints (`CheckConstraint`, `UniqueConstraint`), and `AppendOnlyModel` inheritance for ledgers. No cross-app side effects in `save()` or Django signals.
- `selectors.py` — Read-only queries using `select_related` / `prefetch_related`, strictly tenant-scoped.
- `services.py` — Transactional business operations (`@transaction.atomic`), permission/threshold enforcement, stock locking, ledger creation, and `AuditLog` emission.
- `serializers.py` — Input validation and output representation only (no DB writes inside serializers).
- `views.py` — Thin DRF `APIView` / `ViewSet` classes delegating immediately to `services.py` and `selectors.py`.
- `urls.py` — Mounted under `/api/v1/<domain>/`.
- `tests/` — `test_models.py`, `test_services.py`, `test_api.py`, `test_isolation.py`.

### 3.3 Domain Dependency Graph

```mermaid
flowchart TD
    Common["common (Context, Money, Jobs, Base Models)"]
    Tenants["tenants (Business, Branches, Registers, Settings)"]
    Accounts["accounts (Users, Roles, Permissions, Devices, AuditLog)"]
    Catalog["catalog (Products, Variants, UOM, Barcodes, PriceLists)"]
    Customers["customers (Customers, Credit Ledger, Loyalty)"]
    Inventory["inventory (StockBalance, Batches, Movements, CostLayers)"]
    Purchasing["purchasing (Suppliers, PO, GRN, Invoices)"]
    Sales["sales (Carts, Sales, Lines, Returns, Voids, GiftCards)"]
    Payments["payments (Shifts, CashDrawer, Payments, M-Pesa, Agency Float, Z-Report)"]
    Hospitality["hospitality (Tables, Orders, Kitchen Tickets, Splits, Tips)"]
    Services["services (Staff, Appointments, Commissions)"]
    Pharmacy["pharmacy (FEFO Rules, Prescriptions, Controlled Register)"]
    Accounting["accounting (COA-Lite, Journals, Expenses, VAT Ledger)"]
    Integrations["integrations (eTIMS Adapter, SMS/Email, Webhooks)"]
    Sync["sync (Offline Outbox Ingest, Cursors, Conflict Log)"]
    Reports["reports (Read-Only Aggregations & Exports)"]

    Tenants --> Common
    Accounts --> Tenants
    Catalog --> Tenants
    Customers --> Tenants
    Inventory --> Catalog
    Purchasing --> Inventory
    Sales --> Catalog
    Sales --> Inventory
    Sales --> Customers
    Payments --> Sales
    Hospitality --> Sales
    Services --> Sales
    Pharmacy --> Inventory
    Pharmacy --> Sales
    Accounting --> Sales
    Accounting --> Payments
    Accounting --> Purchasing
    Integrations --> Sales
    Sync --> Sales
    Sync --> Payments
    Sync --> Inventory
    Reports --> Accounting
    Reports --> Inventory
```

**Rule:** Arrows represent allowed service calls. Circular dependencies and Django post-save signals across apps are prohibited; `sales.services.complete_sale()` explicitly orchestrates `inventory`, `payments`, `customers`, `pharmacy`/`services`/`hospitality` hooks, `accounting`, and `integrations` inside one database transaction.

---

## 4. Multi-Tenant & Multi-Branch Isolation Model

### 4.1 Ownership Hierarchy

```text
Platform Installation
 └── Tenant (Business / Legal Entity — e.g., "Simba Mart Ltd", KRA PIN, Currency, BusinessType)
      ├── Tenant-Wide Master Data (Catalog, UOMs, Categories, Customers, Suppliers, Roles, COA)
      └── Branch (Physical Location — e.g., "Nakuru CBD", "Naivasha Branch")
           ├── Branch-Overridable Config (Branch PriceList, Tax/eTIMS Branch Serial, Reorder Levels)
           ├── Branch Stock & Ledgers (StockBalance, Batches, Sales, Expenses, Controlled Register)
           └── Register / Till (e.g., "Till 01 - Front Counter")
                ├── RegisteredDevice (Cryptographically bound browser/POS terminal)
                └── Shift (Cashier drawer session -> CashDrawerEvents -> Z-Report)
```

### 4.2 Scoping Classification

| Scope Level | Mandatory Columns | Example Tables | Operational Reason |
|---|---|---|---|
| **System / Global** | None (`id` only) | `common_backgroundjob` (carries `tenant_id` payload), system health | Platform scheduling only. |
| **Tenant-Scoped** | `tenant_id` | `User`, `Role`, `Category`, `UnitOfMeasure`, `Product`, `ProductVariant`, `Barcode`, `Customer`, `Supplier`, `Account` | A chain shares one SKU catalog, one customer credit/loyalty profile, and one chart of accounts across branches. |
| **Tenant + Optional Branch** | `tenant_id`, `branch_id NULL` | `PriceList`, `Promotion`, `StaffProfile`, `AuditLog` | `branch_id IS NULL` applies chain-wide; non-null overrides or scopes to a single branch. |
| **Tenant + Mandatory Branch** | `tenant_id`, `branch_id` | `Register`, `Shift`, `StockBalance`, `Batch`, `StockMovement`, `Sale`, `Payment`, `CashDrawerEvent`, `PurchaseOrder`, `GoodsReceipt`, `DiningTable`, `Appointment`, `Expense` | Physical stock, cash drawers, tables, and tax receipts always occur at a concrete physical branch. |

### 4.3 Three-Layer Isolation Enforcement

1. **Request & Context Layer (`TenantContextMiddleware`):**
   - Extracts `tenant_id` from the authenticated user/token (never from an unverified query parameter or request body).
   - Validates requested `X-Branch-ID` against `UserBranchAssignment` (Owners have `all_branches=True`; Cashiers/Managers are restricted to assigned branches).
   - Binds `(tenant_id, branch_id, user_id, device_id)` into `contextvars.ContextVar` and clears it unconditionally in `finally`.
2. **ORM Layer (`TenantManager` & `TenantScopedModel`):**
   - `objects = TenantManager()` automatically appends `.filter(tenant_id=get_current_tenant_id())` on every queryset.
   - Calling `Model.objects.all()` with no active tenant context raises `TenantContextRequiredError` (preventing accidental unscoped queries in views or management commands). System cron jobs iterate tenants explicitly via `with tenant_context(tenant.id):`.
   - `TenantScopedModel.save()` auto-populates `tenant_id` on creation and raises `SuspiciousTenantMutation` if code attempts to alter `tenant_id`.
3. **Relational Integrity Layer (`TenantPrimaryKeyRelatedField` + Composite Unique Indexes):**
   - Every child table carries `tenant_id` directly (denormalized on line tables too, e.g., `SaleLine.tenant_id`), enabling composite foreign-key validation and direct partition/index pruning without joining parent headers.
   - Cross-tenant object lookups return HTTP `404 Not Found` (never `403 Forbidden`) so attackers cannot probe whether an ID exists in another business.

---

## 5. SQLite 3 ERD & Physical Database Schema

### 5.1 Engine Pragmas, Primary Keys & Precision Conventions

- **SQLite 3 Production Tuning (`DATABASES['default']['OPTIONS']`):**
  - `PRAGMA journal_mode=WAL;` — Concurrent readers never block writers and writers never block readers.
  - `PRAGMA synchronous=NORMAL;` — Durable WAL commits with fast fsync performance on SSDs.
  - `PRAGMA foreign_keys=ON;` — Enforces relational `ON DELETE PROTECT` constraints on every connection.
  - `PRAGMA busy_timeout=30000;` + `transaction_mode="IMMEDIATE"` — Acquires write locks upfront at `BEGIN IMMEDIATE`, eliminating mid-transaction `SQLITE_BUSY` deadlocks under concurrent tills.
- **Dual Key Pattern:**
  - `id`: `INTEGER PRIMARY KEY AUTOINCREMENT` (`BigAutoField`) — compact 8-byte SQLite rowid B-Tree key for fast joins and deterministic ordering.
  - `public_id` / `client_uuid`: `CHAR(36) NOT NULL` (UUIDv4) — exposed in APIs and generated offline by tills for idempotency.
- **Numeric Types (Zero Floats):**
  - Money totals, prices, balances, payments: `DECIMAL(14,2)` (supports up to `999,999,999,999.99`).
  - Unit cost layers (FIFO / Weighted Average Cost): `DECIMAL(14,4)` (prevents bulk-pack division rounding drift, e.g., carton of 144 items).
  - Quantities & UOM conversion factors: `DECIMAL(14,4)` (supports weighted goods like `0.1250 kg` and fractional recipes).
  - Percentages / Tax rates: `DECIMAL(6,3)` (e.g., `16.000` for 16% VAT, `1.500` for 1.5% levy).
- **Timestamps:** Stored in UTC (`DATETIME(6)`), converted to `Branch.timezone` (default `Africa/Nairobi`) for receipts and business-day Z-reports.

### 5.2 Core Entity-Relationship Diagram (SQLite 3)

```mermaid
erDiagram
    TENANT ||--o{ BRANCH : "owns"
    TENANT ||--o{ USER : "employs"
    TENANT ||--o{ ROLE : "defines"
    TENANT ||--o{ PRODUCT : "catalogs"
    TENANT ||--o{ CUSTOMER : "serves"
    TENANT ||--o{ SUPPLIER : "buys_from"

    BRANCH ||--o{ REGISTER : "operates"
    REGISTER ||--o{ REGISTERED_DEVICE : "binds"
    REGISTER ||--o{ SHIFT : "opens"
    USER ||--o{ SHIFT : "runs"

    ROLE ||--o{ ROLE_PERMISSION : "grants"
    USER }o--o{ BRANCH : "assigned_via_user_branch"

    PRODUCT ||--o{ PRODUCT_VARIANT : "has"
    PRODUCT_VARIANT ||--o{ BARCODE : "identifies"
    PRODUCT_VARIANT ||--o{ PRICE_LIST_ITEM : "priced_in"
    PRODUCT_VARIANT ||--o{ STOCK_BALANCE : "stocked_at_branch"
    PRODUCT_VARIANT ||--o{ BATCH : "tracked_by_lot"
    BATCH ||--o{ STOCK_MOVEMENT : "moves_in"
    STOCK_BALANCE ||--o{ STOCK_MOVEMENT : "audit_trail"

    SUPPLIER ||--o{ PURCHASE_ORDER : "receives_po"
    PURCHASE_ORDER ||--o{ GOODS_RECEIPT : "fulfilled_by"
    GOODS_RECEIPT ||--o{ STOCK_MOVEMENT : "posts_inbound"

    SHIFT ||--o{ SALE : "records"
    CUSTOMER ||--o{ SALE : "buys"
    SALE ||--|{ SALE_LINE : "contains"
    SALE ||--o{ PAYMENT : "settled_by"
    SALE ||--o{ SALE_RETURN : "reversed_by"
    SALE ||--o| SALE_VOID : "voided_by"
    PAYMENT ||--o| MPESA_TRANSACTION : "daraja_ref"
    SHIFT ||--o{ CASH_DRAWER_EVENT : "logs_cash"
    SHIFT ||--o| Z_REPORT : "closes_with"

    CUSTOMER ||--o{ CUSTOMER_LEDGER_ENTRY : "owes_or_pays"
    SALE ||--o{ JOURNAL_ENTRY : "posts_accounting"
    JOURNAL_ENTRY ||--|{ JOURNAL_LINE : "debits_credits"

    BRANCH ||--o{ DINING_TABLE : "hospitality"
    DINING_TABLE ||--o{ HOSPITALITY_ORDER : "opens_tab"
    HOSPITALITY_ORDER ||--o{ KITCHEN_TICKET : "fires"
    SALE ||--o| PRESCRIPTION_RECORD : "pharmacy_rx"
    SALE_LINE ||--o| CONTROLLED_DRUG_REGISTER : "pharmacy_schedule"
    SALE_LINE ||--o| COMMISSION_LEDGER_ENTRY : "service_staff"
```

### 5.3 Complete Domain Table Catalog

#### A. `tenants`
- `tenants_tenant`: `id`, `public_id`, `name`, `legal_name`, `slug` (unique), `business_type` (`RETAIL|PHARMACY|HOSPITALITY|SERVICES|AGENCY`), `enabled_modules` (JSON), `currency_code` (`KES`), `cash_rounding_step` (`DECIMAL(6,2)`, e.g. `0.01` or `1.00`), `kra_pin`, `default_timezone`, `is_active`, `created_at`.
- `tenants_branch`: `id`, `tenant_id`, `public_id`, `code`, `name`, `address`, `phone`, `email`, `timezone`, `enabled_modules_override` (JSON nullable), `receipt_header`, `receipt_footer`, `etims_bhf_id` (branch tax ID), `is_active`. *Unique:* `(tenant_id, code)`.
- `tenants_register`: `id`, `tenant_id`, `branch_id`, `public_id`, `code` (`TILL-01`), `name`, `receipt_prefix`, `allow_offline_sales`, `is_active`. *Unique:* `(tenant_id, branch_id, code)`.
- `tenants_sequencecounter`: `id`, `tenant_id`, `branch_id`, `register_id` (nullable), `sequence_type` (`RECEIPT|INVOICE|PO|GRN|ZREPORT|RETURN`), `fiscal_year`, `current_value` (`BIGINT UNSIGNED`). Locked via `SELECT ... FOR UPDATE` on number allocation.
- `tenants_businesssettings`: `id`, `tenant_id`, `branch_id` (nullable), `tax_inclusive_pricing` (bool), `default_vat_rate`, `allow_negative_stock_online` (bool, default `False`), `inactivity_lock_seconds` (default `300`), `max_cashier_discount_pct` (`DECIMAL(6,3)`), `loyalty_earn_rate`, `loyalty_redeem_value`, `mpesa_config_encrypted` (JSON).

#### B. `accounts`
- `accounts_user`: `id`, `tenant_id` (nullable for platform superadmin only), `public_id`, `username`, `email`, `phone`, `full_name`, `password` (Argon2), `pin_hash` (Argon2, nullable), `primary_role_id`, `all_branches` (bool), `max_discount_pct_override` (`DECIMAL(6,3)` nullable), `is_active`, `failed_login_count`, `locked_until`, `last_login_at`. *Unique:* `(tenant_id, username)`.
- `accounts_role`: `id`, `tenant_id`, `code`, `name`, `description`, `is_system_role` (bool). *Unique:* `(tenant_id, code)`.
- `accounts_permission`: `id`, `code` (`sales.create`, `sales.void`, etc. — seeded catalog), `module`, `description`.
- `accounts_rolepermission`: `id`, `tenant_id`, `role_id`, `permission_id`. *Unique:* `(role_id, permission_id)`.
- `accounts_userpermissionoverride`: `id`, `tenant_id`, `user_id`, `permission_id`, `effect` (`ALLOW|DENY`).
- `accounts_userbranchassignment`: `id`, `tenant_id`, `user_id`, `branch_id`, `role_override_id` (nullable). *Unique:* `(user_id, branch_id)`.
- `accounts_registereddevice`: `id`, `tenant_id`, `branch_id`, `register_id`, `device_uuid`, `device_name`, `device_secret_hash` (Argon2), `enrolled_by_id`, `last_seen_at`, `revoked_at`, `is_active`. *Unique:* `(tenant_id, device_uuid)`.
- `accounts_loginattempt`: `id`, `tenant_id`, `username`, `device_uuid`, `ip_address`, `auth_method` (`PASSWORD|PIN|OVERRIDE`), `succeeded` (bool), `failure_reason`, `created_at`.
- `accounts_auditlog` (**Append-Only**): `id`, `tenant_id`, `branch_id`, `actor_id`, `approver_id` (nullable), `device_id` (nullable), `ip_address`, `action`, `entity_type`, `entity_id`, `before_state` (JSON), `after_state` (JSON), `reason`, `prev_hash` (`CHAR(64)`), `entry_hash` (`CHAR(64)`), `created_at`.

#### C. `catalog`
- `catalog_category`: `id`, `tenant_id`, `parent_id` (nullable), `name`, `sort_order`, `is_archived`.
- `catalog_unitofmeasure`: `id`, `tenant_id`, `code` (`pcs`, `kg`, `ltr`, `ctn`), `name`, `allow_decimal_qty` (bool), `decimal_places` (0–4).
- `catalog_unitconversion`: `id`, `tenant_id`, `product_id` (nullable), `from_uom_id`, `to_uom_id`, `factor` (`DECIMAL(14,4)` — e.g., `1 carton = 24 pieces`).
- `catalog_taxclass`: `id`, `tenant_id`, `code` (`VAT_16`, `ZERO_RATED`, `EXEMPT`), `name`, `rate` (`DECIMAL(6,3)`), `etims_tax_code`.
- `catalog_product`: `id`, `tenant_id`, `public_id`, `category_id`, `tax_class_id`, `base_uom_id`, `item_type` (`STOCK|SERVICE|BUNDLE|MODIFIER|AGENCY_FLOAT`), `name`, `sku`, `description`, `track_inventory` (bool), `track_batches` (bool), `track_expiry` (bool), `track_serials` (bool), `has_variants` (bool), `cost_method` (`FIFO|WAV`), `image_path`, `search_keywords`, `is_archived`, `updated_at`.
- `catalog_productvariant`: `id`, `tenant_id`, `product_id`, `public_id`, `variant_name` (default `"Standard"` for single-variant items), `sku`, `attributes` (JSON, e.g. `{"size":"500ml"}`), `default_cost_price` (`DECIMAL(14,4)`), `default_selling_price` (`DECIMAL(14,2)`), `min_selling_price` (`DECIMAL(14,2)` nullable), `allow_price_override` (bool), `is_archived`, `updated_at`. *Unique:* `(tenant_id, sku)`.
- `catalog_barcode`: `id`, `tenant_id`, `variant_id`, `uom_id` (supports carton barcode vs single-unit barcode!), `code`, `is_primary`. *Unique:* `(tenant_id, code)`.
- `catalog_pricelist`: `id`, `tenant_id`, `branch_id` (nullable), `customer_group_id` (nullable), `name`, `list_type` (`RETAIL|WHOLESALE|PROMO`), `valid_from` (nullable), `valid_to` (nullable), `priority`, `is_active`.
- `catalog_pricelistitem`: `id`, `tenant_id`, `price_list_id`, `variant_id`, `uom_id`, `min_qty` (`DECIMAL(14,4)`, default `1`), `unit_price` (`DECIMAL(14,2)`).
- `catalog_modifiergroup` & `catalog_modifieroption` & `catalog_productmodifiergroup`: Add-ons/modifiers (e.g., extra shot, cooking preference, gift wrap) with `price_delta` (`DECIMAL(14,2)`).
- `catalog_bundleitem`: `id`, `tenant_id`, `parent_variant_id`, `component_variant_id`, `component_qty` (`DECIMAL(14,4)`).

#### D. `inventory`
- `inventory_stockbalance`: `id`, `tenant_id`, `branch_id`, `variant_id`, `qty_on_hand` (`DECIMAL(14,4)`), `qty_reserved` (`DECIMAL(14,4)`), `reorder_level` (`DECIMAL(14,4)`), `reorder_qty` (`DECIMAL(14,4)`), `avg_unit_cost` (`DECIMAL(14,4)`), `updated_at`. *Unique:* `(tenant_id, branch_id, variant_id)`.
- `inventory_batch`: `id`, `tenant_id`, `branch_id`, `variant_id`, `batch_number`, `manufactured_date` (nullable), `expiry_date` (nullable), `unit_cost` (`DECIMAL(14,4)`), `qty_on_hand` (`DECIMAL(14,4)`), `is_blocked`, `created_at`. *Unique:* `(tenant_id, branch_id, variant_id, batch_number)`.
- `inventory_serialnumber`: `id`, `tenant_id`, `branch_id`, `variant_id`, `batch_id` (nullable), `serial_no`, `status` (`IN_STOCK|SOLD|RETURNED|DEFECTIVE`), `last_sale_line_id` (nullable). *Unique:* `(tenant_id, variant_id, serial_no)`.
- `inventory_costlayer`: `id`, `tenant_id`, `branch_id`, `variant_id`, `batch_id` (nullable), `source_movement_id`, `qty_initial` (`DECIMAL(14,4)`), `qty_remaining` (`DECIMAL(14,4)`), `unit_cost` (`DECIMAL(14,4)`), `received_at`. Used for exact FIFO COGS depletion.
- `inventory_stockmovement` (**Append-Only**): `id`, `tenant_id`, `branch_id`, `client_uuid`, `variant_id`, `batch_id` (nullable), `movement_type` (`OPENING|PURCHASE_RECEIPT|SUPPLIER_RETURN|SALE|SALE_VOID|SALE_RETURN|ADJUSTMENT|TRANSFER_OUT|TRANSFER_IN|STOCK_TAKE`), `qty_delta` (`DECIMAL(14,4)` — signed), `balance_after` (`DECIMAL(14,4)`), `unit_cost` (`DECIMAL(14,4)`), `reference_type`, `reference_id`, `reason`, `actor_id`, `approver_id` (nullable), `device_id` (nullable), `created_at`. *Unique:* `(tenant_id, client_uuid)`.
- `inventory_stockadjustment`: Header + lines for damage, shrinkage, expiry write-off, or count variance with mandatory `reason_code` and approval workflow.
- `inventory_stocktransfer` & `inventory_stocktransferline`: Inter-branch stock transfer (`DRAFT -> DISPATCHED -> RECEIVED_PARTIAL | RECEIVED_FULL | CANCELLED`) managing in-transit stock cleanly without vanishing inventory.
- `inventory_stocktake` & `inventory_stocktakeline`: Blind or guided stock count sessions capturing `expected_qty`, `counted_qty`, `variance_qty`, `unit_cost`, generating adjustment movements atomically upon posting.

#### E. `purchasing`
- `purchasing_supplier`: `id`, `tenant_id`, `public_id`, `code`, `name`, `kra_pin`, `phone`, `email`, `address`, `payment_terms_days`, `payable_balance` (`DECIMAL(14,2)`), `is_active`.
- `purchasing_purchaseorder` & `purchasing_purchaseorderline`: `DRAFT -> APPROVED -> PARTIALLY_RECEIVED -> RECEIVED -> CANCELLED`.
- `purchasing_goodsreceipt` & `purchasing_goodsreceiptline`: Records physical stock received (including batch number, expiry date, landed buying cost), creating `Batch`, `CostLayer`, and `PURCHASE_RECEIPT` `StockMovement` rows.
- `purchasing_supplierinvoice`, `purchasing_supplierpayment`, `purchasing_supplierreturn` (**Append-Only ledger events** updating supplier payable balance and accounting journals).

#### F. `sales`
- `sales_heldcart`: `id`, `tenant_id`, `branch_id`, `register_id`, `client_uuid`, `label`, `customer_id` (nullable), `payload` (JSON), `held_by_id`, `status` (`HELD|RECALLED|ABANDONED`), `created_at`.
- `sales_sale` (**Immutable Financial Core once `COMPLETED`**): `id`, `tenant_id`, `branch_id`, `register_id`, `shift_id` (nullable if back-office invoice), `client_uuid`, `receipt_no` (`VARCHAR(40)`), `offline_receipt_no` (`VARCHAR(40)` nullable), `sale_channel` (`COUNTER|HOSPITALITY|SERVICE|INVOICE|AGENCY`), `customer_id` (nullable), `cashier_id`, `discount_approver_id` (nullable), `currency_code`, `subtotal_amount` (`DECIMAL(14,2)`), `line_discount_total` (`DECIMAL(14,2)`), `cart_discount_type` (`NONE|AMOUNT|PERCENT`), `cart_discount_value` (`DECIMAL(14,2)`), `cart_discount_amount` (`DECIMAL(14,2)`), `tax_total` (`DECIMAL(14,2)`), `rounding_adjustment` (`DECIMAL(14,2)`), `tip_amount` (`DECIMAL(14,2)`), `grand_total` (`DECIMAL(14,2)`), `cogs_total` (`DECIMAL(14,2)`), `paid_total` (`DECIMAL(14,2)`), `balance_due` (`DECIMAL(14,2)`), `lifecycle_state` (`COMPLETED|PARTIALLY_RETURNED|RETURNED|VOIDED` — derived state summary), `etims_status` (`NOT_APPLICABLE|PENDING|SIGNED|FAILED`), `etims_control_number`, `etims_qr_url`, `sold_at_client`, `created_at`. *Unique:* `(tenant_id, client_uuid)` and `(tenant_id, branch_id, receipt_no)`.
- `sales_saleline` (**Append-Only**): `id`, `tenant_id`, `branch_id`, `sale_id`, `line_no`, `variant_id`, `batch_id` (nullable), `serial_id` (nullable), `uom_id`, `uom_factor` (`DECIMAL(14,4)`), `product_name_snapshot`, `sku_snapshot`, `qty` (`DECIMAL(14,4)`), `base_qty` (`DECIMAL(14,4)`), `unit_price` (`DECIMAL(14,2)`), `unit_cost_snapshot` (`DECIMAL(14,4)`), `discount_type`, `discount_value`, `discount_amount` (`DECIMAL(14,2)`), `tax_class_id`, `tax_rate_snapshot` (`DECIMAL(6,3)`), `tax_inclusive` (bool), `net_amount` (`DECIMAL(14,2)`), `tax_amount` (`DECIMAL(14,2)`), `line_total` (`DECIMAL(14,2)`), `modifiers_snapshot` (JSON), `staff_id` (nullable, for salon commissions), `notes`.
- `sales_salereturn` & `sales_salereturnline` (**Append-Only**): Linked to `original_sale_id` and `original_sale_line_id`, enforces `sum(returned_qty) <= original_qty`, records `restock_items` (bool — defective/expired returns can go to quarantine/write-off instead of sellable stock!), `refund_total`, `reason`, `cashier_id`, `approver_id`.
- `sales_salevoid` (**Append-Only**): Full same-shift/same-day reversal linked 1:1 to `sale_id`, mandatory `reason`, `voided_by_id`, `approver_id`, creates compensating `SALE_VOID` stock movements, payment reversals, and accounting reversal journal.
- `sales_quote` & `sales_deliverynote`: B2B/hardware proforma quotes and dispatch notes convertible into a `Sale`.
- `sales_giftcard` & `sales_giftcardledger` (**Append-Only**): Issue, redeem, and refund balance ledger.

#### G. `payments`
- `payments_paymentmethod`: `id`, `tenant_id`, `code` (`CASH`, `MPESA_STK`, `MPESA_C2B`, `CARD`, `CREDIT`, `GIFT_CARD`, `LOYALTY`), `name`, `method_type`, `requires_reference` (bool), `opens_cash_drawer` (bool), `is_active`.
- `payments_shift`: `id`, `tenant_id`, `branch_id`, `register_id`, `client_uuid`, `opened_by_id`, `closed_by_id` (nullable), `opened_at`, `closed_at` (nullable), `opening_float` (`DECIMAL(14,2)`), `expected_cash` (`DECIMAL(14,2)` nullable), `counted_cash` (`DECIMAL(14,2)` nullable), `cash_variance` (`DECIMAL(14,2)` nullable), `status` (`OPEN|CLOSED`), `closing_notes`.
- `payments_cashdrawerevent` (**Append-Only**): `id`, `tenant_id`, `branch_id`, `shift_id`, `client_uuid`, `event_type` (`OPEN_FLOAT|CASH_SALE|CASH_REFUND|CASH_IN_DROP|PAID_OUT_EXPENSE|NO_SALE_OPEN|CLOSE_COUNT`), `amount_delta` (`DECIMAL(14,2)`), `reason`, `actor_id`, `approver_id` (nullable), `reference_type`, `reference_id`, `created_at`.
- `payments_payment` (**Append-Only**): `id`, `tenant_id`, `branch_id`, `shift_id` (nullable), `client_uuid`, `sale_id` (nullable), `sale_return_id` (nullable), `credit_repayment_id` (nullable), `payment_method_id`, `direction` (`INBOUND|OUTBOUND_REFUND|REVERSAL`), `amount` (`DECIMAL(14,2)`), `cash_tendered` (`DECIMAL(14,2)` nullable), `change_given` (`DECIMAL(14,2)` nullable), `external_reference` (M-Pesa receipt / card slip ref), `payer_phone_masked`, `status` (`PENDING|CONFIRMED|FAILED|UNVERIFIED_OFFLINE`), `actor_id`, `created_at`. *Unique:* `(tenant_id, client_uuid)`.
- `payments_mpesatransaction`: `id`, `tenant_id`, `branch_id`, `payment_id` (nullable until matched for C2B), `tx_type` (`STK_PUSH|C2B_PAYBILL|C2B_TILL`), `merchant_request_id`, `checkout_request_id` (indexed), `mpesa_receipt_number` (unique per tenant when non-null), `phone_hash` (`CHAR(64)`), `phone_masked` (`2547****78`), `amount` (`DECIMAL(14,2)`), `result_code`, `result_desc`, `status` (`INITIATED|CALLBACK_RECEIVED|MATCHED|FAILED|TIMED_OUT|REVERSED`), `created_at`, `updated_at`.
- `payments_mpesacallbacklog` (**Append-Only**): Raw JSON webhook audit log with source IP, headers, signature/token validity, processing result, and `received_at`.
- `payments_zreport` (**Append-Only**): Immutable end-of-shift / end-of-day snapshot generated on shift close (gross sales, discounts, returns, voids, net sales, VAT breakdown by rate, totals by payment method, opening float, cash drops, expected vs counted cash, variance, agency float summary).
- `payments_agencyfloataccount` & `payments_agencyfloatledger` (**Append-Only** — enabled for `AGENCY` shops): Tracks e-float balances per provider (`MPESA_AGENT`, `AIRTEL_MONEY`, `EQUITY_AGENCY`, `AIRTIME_POOL`) alongside cash drawer impacts and earned agent commissions.

#### H. `customers`
- `customers_customergroup`: `id`, `tenant_id`, `name`, `default_price_list_id` (nullable), `default_discount_pct`.
- `customers_customer`: `id`, `tenant_id`, `public_id`, `group_id` (nullable), `code`, `name`, `phone`, `email`, `kra_pin`, `credit_limit` (`DECIMAL(14,2)`), `current_balance` (`DECIMAL(14,2)` — cached projection of ledger), `credit_frozen` (bool), `loyalty_points_balance` (`INT`), `notes`, `is_active`, `updated_at`.
- `customers_customerledgerentry` (**Append-Only**): `id`, `tenant_id`, `branch_id`, `customer_id`, `client_uuid`, `entry_type` (`CREDIT_SALE|SALE_VOID_REVERSAL|RETURN_CREDIT|REPAYMENT|OPENING_BALANCE|WRITE_OFF_ADJUSTMENT`), `amount_delta` (`DECIMAL(14,2)` — positive increases debt, negative reduces debt), `balance_after` (`DECIMAL(14,2)`), `reference_type`, `reference_id`, `actor_id`, `notes`, `created_at`.
- `customers_creditrepayment`: Links customer repayment receipt to `Payment` and `CustomerLedgerEntry`.
- `customers_loyaltyledgerentry` (**Append-Only**): Points earned, redeemed, reversed on return, or expired.

#### I. `hospitality` *(Business-Type Module)*
- `hospitality_floorzone` & `hospitality_diningtable`: Floor layout (`x`, `y`, `shape`, `capacity`, `status`: `AVAILABLE|OCCUPIED|BILL_PRINTED`).
- `hospitality_order`: Open tab / order header (`DINE_IN|TAKEAWAY|DELIVERY`, `table_id`, `guest_count`, `server_id`, `status`: `OPEN|FIRED|BILLED|PAID|VOIDED`, `linked_sale_id`).
- `hospitality_kitchenstation` (`KITCHEN`, `GRILL`, `BAR`, `PASTRY`), `hospitality_kitchenticket`, `hospitality_kitchenticketline`: Course number (`STARTER|MAIN|DESSERT|DRINK`), seat number, modifiers, allergy notes, firing status (`QUEUED|PREPARING|READY|SERVED|CANCELLED_WASTE`), timestamps for prep-time SLA reporting.
- `hospitality_billsplit` & `hospitality_tiprecord`: Split by item, seat, or equal shares into child payments/sales; tips attributed to server or tip pool.

#### J. `services` *(Business-Type Module)*
- `services_staffprofile`: Service provider skills, working hours, active flag, default commission rule.
- `services_appointment`: `customer_id`, `staff_id`, `branch_id`, `start_at`, `end_at`, `status` (`BOOKED|CHECKED_IN|IN_PROGRESS|COMPLETED|NO_SHOW|CANCELLED`), `deposit_payment_id`, `linked_sale_id`.
- `services_commissionrule`: Flat amount or percentage of net service/retail revenue (with tiered monthly targets).
- `services_commissionledgerentry` (**Append-Only**): Accrued commission on `complete_sale`, reversed automatically on `void`/`refund`.

#### K. `pharmacy` *(Business-Type Module)*
- `pharmacy_productmeta`: `product_id`, `generic_name`, `strength`, `dosage_form`, `drug_schedule` (`OTC|PHARMACY_ONLY|PRESCRIPTION_ONLY|CONTROLLED_NARCOTIC`), `requires_prescription` (bool), `block_days_before_expiry` (default `0`).
- `pharmacy_prescription`: `id`, `tenant_id`, `branch_id`, `customer_id`, `patient_name`, `prescriber_name`, `prescriber_reg_no`, `facility_name`, `diagnosis_code_optional`, `rx_date`, `notes`, `verified_by_pharmacist_id`.
- `pharmacy_controlleddrugregister` (**Append-Only**): Statutory narcotics/psychotropics register recording `variant_id`, `batch_id`, `entry_type` (`RECEIPT|DISPENSE|RETURN_DESTRUCTION`), `prescription_id`, `patient_identifier`, `qty_in`, `qty_out`, `running_balance`, `dispensed_by_id`, `pharmacist_witness_id`, `created_at`.

#### L. `accounting`
- `accounting_account`: Chart of Accounts Lite seeded automatically per tenant (`1010 Cash on Hand`, `1020 Cash in Till`, `1030 M-Pesa Clearing`, `1040 Agency E-Float`, `1100 Accounts Receivable`, `1200 Inventory Asset`, `2000 Accounts Payable`, `2100 VAT Output/Input Payable`, `2200 Customer Deposits & Gift Cards`, `2300 Staff Tips & Commissions Payable`, `3000 Owner Equity`, `4000 Sales Revenue`, `4100 Agency Commission Income`, `5000 Cost of Goods Sold`, `6000+ Operating Expenses`).
- `accounting_journalentry` & `accounting_journalline` (**Append-Only**): Double-entry postings enforcing `SUM(debit) == SUM(credit)` inside `services.post_journal()`.
- `accounting_expensecategory` & `accounting_expense`: Petty cash (paid directly from shift drawer via `PAID_OUT_EXPENSE`) or bank/M-Pesa operating expenses.
- `accounting_taxledgerentry` (**Append-Only**): Output VAT on sales, reversal on credit notes/returns, Input VAT on supplier invoices.

#### M. `reports`, `integrations`, `sync`
- `reports_exportjob` & `reports_scheduledsubscription`: Tracks async CSV/XLSX/PDF exports and daily/weekly email/SMS owner digests.
- `integrations_taxsubmission`: Pluggable e-invoicing log (Kenya KRA **eTIMS** OSCU/VSCU adapter interface + NullAdapter default) with retry queue so eTIMS downtime never blocks customer checkout.
- `integrations_outboundmessage` & `integrations_webhookdelivery`: DB-queued SMS (Africa's Talking / generic HTTP adapter), Email (SMTP), and signed HMAC-SHA256 webhooks.
- `sync_devicesyncstate`, `sync_idempotencyrecord`, `sync_conflictlog`: Tracks per-device delta cursors, cached idempotent HTTP responses, and manager-actionable offline anomalies.

### 5.4 Performance Indexing Strategy (50,000+ Products `< 100 ms`)

1. **Exact Barcode Scan (`< 5 ms`):** `UNIQUE INDEX ux_barcode_tenant_code (tenant_id, code)` on `catalog_barcode`.
2. **Prefix SKU & Name Filter (`< 25 ms`):** `INDEX ix_product_tenant_arch_name (tenant_id, is_archived, name(80))` and `UNIQUE INDEX ux_variant_tenant_sku (tenant_id, sku)`.
3. **Multi-Token Product Search (`< 60 ms`):** Composite B-Tree indexes `(tenant_id, is_archived, name)` + SQLite `FTS5` / indexed token search combined with `WHERE tenant_id = ? AND is_archived = 0` + client-side 150ms debounce + instant `< 10 ms` local IndexedDB search for active registers.
4. **FEFO Batch Picking (`< 10 ms`):** `INDEX ix_batch_fefo (tenant_id, branch_id, variant_id, is_blocked, expiry_date ASC)` selecting batches where `qty_on_hand > 0` and `(expiry_date IS NULL OR expiry_date > CURRENT_DATE)`.
5. **Time-Series Ledger Queries:** `INDEX ix_sale_branch_created (tenant_id, branch_id, created_at DESC)` and `INDEX ix_movement_branch_variant_time (tenant_id, branch_id, variant_id, created_at DESC)`.

### 5.5 Concurrency & Serialization under SQLite 3 WAL

When concurrent tills sell items at the same branch:
1. SQLite `journal_mode=WAL` allows unlimited concurrent read requests (`catalog`, `me`, `reports`) without blocking an active sale transaction.
2. `transaction_mode="IMMEDIATE"` + `busy_timeout=30000` acquires the write lock cleanly at `BEGIN IMMEDIATE` and queues concurrent writers in FIFO order up to 30s without mid-transaction `SQLITE_BUSY` upgrade deadlocks.
3. All stock balance checks and deductions run inside that single `@transaction.atomic` block in deterministic `variant_id` order (`< 15 ms` write transaction hold time on SSD).

---

## 6. Role-Based & Permission-Based Access Control (RBAC + PBAC)

Access checks never test `user.role == 'owner'`. Every endpoint and service checks `user.has_perm('domain.capability', branch_id=...)`. Roles are editable permission bundles per tenant, seeded with practical defaults:

| Capability Code | Owner | Branch Mgr | Supervisor | Cashier | Storekeeper | Pharmacist | Waiter | Accountant | Supervisor PIN Override? | Audit Logged? |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `sales.create` | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | No | Ledger |
| `sales.view_own` | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | No | No |
| `sales.view_branch` | ✓ | ✓ | ✓ | — | — | — | — | ✓ | No | No |
| `sales.discount_within_limit` | ✓ | ✓ | ✓ | ✓ | — | ✓ | — | — | No | Ledger |
| `sales.discount_override` | ✓ | ✓ | ✓ | — | — | — | — | — | **Yes** | **Yes** |
| `sales.price_override` | ✓ | ✓ | ✓ | — | — | — | — | — | **Yes** | **Yes** |
| `sales.void` | ✓ | ✓ | ✓ | — | — | — | — | — | **Yes** | **Yes** |
| `sales.refund` | ✓ | ✓ | ✓ | — | — | — | — | — | **Yes** | **Yes** |
| `payments.open_close_shift` | ✓ | ✓ | ✓ | ✓ | — | ✓ | — | — | No | **Yes** |
| `payments.no_sale_drawer_open` | ✓ | ✓ | ✓ | — | — | — | — | — | **Yes** | **Yes** |
| `payments.view_z_report` | ✓ | ✓ | ✓ | *Blind*\* | — | — | — | ✓ | No | **Yes** |
| `catalog.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | No | No |
| `catalog.manage_products` | ✓ | ✓ | — | — | ✓ | ✓ | — | — | No | **Yes** |
| `catalog.edit_prices` | ✓ | ✓ | — | — | — | — | — | — | No | **Yes** |
| `inventory.view_cost` | ✓ | ✓ | — | — | ✓ | ✓ | — | ✓ | No | No |
| `inventory.adjust_stock` | ✓ | ✓ | — | — | *Draft* | — | — | — | **Yes** | **Yes** |
| `inventory.transfer_stock` | ✓ | ✓ | — | — | ✓ | ✓ | — | — | No | **Yes** |
| `inventory.stock_take` | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | — | No | **Yes** |
| `purchasing.manage_po_grn` | ✓ | ✓ | — | — | ✓ | ✓ | — | ✓ | No | **Yes** |
| `customers.manage_credit_limit` | ✓ | ✓ | — | — | — | — | — | ✓ | No | **Yes** |
| `customers.record_repayment` | ✓ | ✓ | ✓ | ✓ | — | — | — | ✓ | No | Ledger |
| `pharmacy.verify_prescription` | ✓ | — | — | — | — | ✓ | — | — | No | **Yes** |
| `pharmacy.dispense_controlled` | ✓ | — | — | — | — | ✓ | — | — | Pharmacist PIN | **Yes** |
| `hospitality.manage_tables` | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — | No | No |
| `services.manage_appointments` | ✓ | ✓ | ✓ | ✓ | — | — | — | — | No | No |
| `accounting.manage_journals` | ✓ | — | — | — | — | — | — | ✓ | No | **Yes** |
| `reports.view_profit_margins` | ✓ | ✓ | — | — | — | — | — | ✓ | No | No |
| `sync.resolve_conflicts` | ✓ | ✓ | — | — | — | — | — | — | No | **Yes** |
| `tenants.manage_settings` | ✓ | — | — | — | — | — | — | — | No | **Yes** |
| `accounts.manage_users_roles` | ✓ | — | — | — | — | — | — | — | No | **Yes** |
| `accounts.enroll_device` | ✓ | ✓ | — | — | — | — | — | — | No | **Yes** |

*\*Blind Close:* Cashiers count physical cash and submit `counted_cash` without seeing `expected_cash` first; variance is logged on the Z-report for Manager review.

### Supervisor PIN Override Flow
When a Cashier attempts a gated action (e.g., voiding a sale or giving a 15% discount when their limit is 5%):
1. UI opens the Supervisor Override modal prompting for `supervisor_username` (or quick-select from branch supervisors) + `PIN` + `reason`.
2. Client calls `POST /api/v1/auth/override-token/` with `{ username, pin, permission: "sales.void", branch_id }`.
3. Server validates PIN on the registered device, confirms the supervisor holds `sales.void` at that branch, logs the approval, and returns a single-use, 2-minute signed `override_token` bound to `(tenant_id, branch_id, permission, approver_id)`.
4. The subsequent `POST /api/v1/sales/<uuid>/void/` consumes the `override_token` and records both `actor_id` (cashier) and `approver_id` (supervisor).

---

## 7. Versioned REST API Specification (`/api/v1/`)

### 7.1 API Conventions

- **Base Path:** `/api/v1/` · **OpenAPI 3.0 Schema:** `/api/v1/schema/` & interactive docs at `/api/v1/docs/`.
- **Required Headers on POS Writes:**
  - `Authorization: Bearer <access_jwt>`
  - `X-Branch-ID: <branch_public_id>`
  - `X-Device-ID: <device_uuid>` (for registered till terminals)
  - `Idempotency-Key: <client_uuid>` (UUIDv4)
- **Pagination:** Cursor pagination (`?cursor=...&page_size=50`, max `200`) for ledgers and sync pulls; standard page pagination for admin tables.
- **Money Serialization:** Strings with exact 2 decimal places (`"1250.00"`) alongside integer minor units where helpful, avoiding JS `JSON.parse` float inaccuracies.
- **Plain-Language Error Envelope:**
  ```json
  {
    "error": {
      "code": "CREDIT_LIMIT_EXCEEDED",
      "message": "This sale of KSh 4,500.00 exceeds Wanjiku's available credit of KSh 2,000.00.",
      "how_to_fix": "Collect at least KSh 2,500.00 by Cash or M-Pesa using Split Payment, or ask a manager to raise the credit limit.",
      "field_errors": {},
      "request_id": "req_01J..."
    }
  }
  ```

### 7.2 Endpoint Inventory by Domain

| Module | Endpoints (`/api/v1/...`) | Key Methods & Purpose |
|---|---|---|
| **Health & Docs** | `health/`, `schema/`, `docs/` | `GET` DB connectivity & worker heartbeat; OpenAPI 3.0 YAML/JSON. |
| **Auth & Accounts** | `auth/login/` *(password)*, `auth/pin-login/` *(registered device)*, `auth/refresh/`, `auth/logout/`, `auth/me/`, `auth/unlock/`, `auth/override-token/`, `users/`, `users/{id}/`, `roles/`, `permissions/`, `devices/enroll/`, `devices/{id}/revoke/`, `audit-logs/` | Full authentication lifecycle, staff & role administration, device binding, filterable audit trail. |
| **Tenants** | `tenant/profile/`, `tenant/settings/`, `branches/`, `branches/{id}/`, `registers/`, `registers/{id}/` | Business profile, business-type & module toggles, branch and register setup. |
| **Catalog** | `catalog/categories/`, `catalog/uoms/`, `catalog/tax-classes/`, `catalog/products/`, `catalog/products/{id}/`, `catalog/products/lookup-barcode/{code}/`, `catalog/products/import-csv/`, `catalog/products/export-csv/`, `catalog/price-lists/`, `catalog/modifiers/`, `catalog/bundles/` | Fast search (`?q=`), exact barcode lookup, price list evaluation, bulk CSV import/export. |
| **Inventory** | `inventory/balances/`, `inventory/batches/`, `inventory/expiring/`, `inventory/low-stock/`, `inventory/movements/`, `inventory/adjustments/`, `inventory/transfers/`, `inventory/transfers/{id}/dispatch/`, `inventory/transfers/{id}/receive/`, `inventory/stock-takes/`, `inventory/stock-takes/{id}/post/`, `inventory/valuation/` | Branch stock levels, FEFO batches, append-only movement ledger, adjustments, inter-branch transfers, stock-take, FIFO/WAV valuation. |
| **Purchasing** | `purchasing/suppliers/`, `purchasing/orders/`, `purchasing/orders/{id}/approve/`, `purchasing/receipts/` *(GRN)*, `purchasing/invoices/`, `purchasing/payments/`, `purchasing/returns/` | Purchase-to-pay lifecycle and supplier payables. |
| **Sales** | `sales/`, `sales/{id}/`, `sales/{id}/receipt/`, `sales/{id}/void/`, `sales/{id}/returns/`, `sales/held-carts/`, `sales/quotes/`, `sales/delivery-notes/`, `sales/gift-cards/` | Idempotent atomic sale creation, held carts, supervisor-approved voids & partial/full returns, quotes, gift cards. |
| **Payments** | `payments/methods/`, `payments/shifts/open/`, `payments/shifts/current/`, `payments/shifts/{id}/cash-event/`, `payments/shifts/{id}/close/`, `payments/z-reports/`, `payments/mpesa/stk-push/`, `payments/mpesa/{id}/status/`, `payments/mpesa/callbacks/stk/{token}/`, `payments/mpesa/callbacks/c2b-validation/{token}/`, `payments/mpesa/callbacks/c2b-confirmation/{token}/`, `payments/mpesa/unmatched-c2b/`, `payments/mpesa/{id}/match/`, `payments/agency/float-accounts/`, `payments/agency/transactions/` | Shifts, cash drawer drops/payouts, Z-reports, M-Pesa STK & C2B flows, agency float deposits/withdrawals. |
| **Customers** | `customers/`, `customers/{id}/`, `customers/{id}/statement/`, `customers/{id}/repayments/`, `customers/{id}/loyalty/`, `customers/groups/` | Customer CRM, running credit statement, debt repayments, loyalty redemption. |
| **Hospitality** | `hospitality/zones/`, `hospitality/tables/`, `hospitality/orders/`, `hospitality/orders/{id}/fire-course/`, `hospitality/orders/{id}/split/`, `hospitality/kitchen-tickets/`, `hospitality/kitchen-tickets/{id}/status/`, `hospitality/tips/` | Table management, open tabs, course firing, KDS/printer tickets, bill splitting, tips. |
| **Services** | `services/staff/`, `services/appointments/`, `services/commissions/`, `services/commission-rules/` | Salon/service scheduling, staff assignment, commission statements. |
| **Pharmacy** | `pharmacy/fefo-pick/`, `pharmacy/prescriptions/`, `pharmacy/controlled-register/` | Earliest-expiry non-expired batch recommendation, Rx logging, statutory controlled-drug register. |
| **Accounting** | `accounting/accounts/`, `accounting/journals/`, `accounting/expenses/`, `accounting/vat-ledger/`, `accounting/profit-and-loss/`, `accounting/cash-flow/` | COA-lite, double-entry journals, expenses, VAT periods, P&L, cash flow. |
| **Reports** | `reports/dashboard/`, `reports/sales-summary/`, `reports/item-performance/`, `reports/cashier-performance/`, `reports/debtors-aging/`, `reports/exports/`, `reports/schedules/` | Live SVG dashboard metrics, synchronous CSV & queued Excel/PDF exports, scheduled email/SMS digests. |
| **Integrations** | `integrations/etims/submissions/`, `integrations/etims/{sale_id}/retry/`, `integrations/notifications/`, `integrations/webhooks/` | KRA eTIMS adapter management, SMS/email outbox, outgoing webhooks. |
| **Sync** | `sync/pull/` *(delta since cursor)*, `sync/push/` *(ordered offline outbox batch)*, `sync/status/`, `sync/conflicts/`, `sync/conflicts/{id}/resolve/` | Offline-first synchronization and manager conflict resolution workflow. |

---

## 8. Offline-First Selling & Sync Engine Design

### 8.1 Client Storage Architecture (Service Worker + IndexedDB)

1. **Service Worker (`frontend/sw.js`):**
   - Precaches the static App Shell (`index.html`, `login.html`, `customer-display.html`, all `/css/*`, `/js/*`, icons, local font fallbacks) under versioned cache key `till-shell-v<semver>`.
   - Serves App Shell cache-first so refreshing the browser or rebooting the POS PC with zero internet loads the register in `< 300 ms`.
   - Never caches `/api/v1/*` responses in Cache Storage (all structured business data lives in IndexedDB scoped by `(tenant_id, branch_id)` and is wiped on device revocation).

2. **IndexedDB (`till_pos_db`) Object Stores:**
   - `meta`: `device_uuid`, `tenant_id`, `branch_id`, `register_id`, `sync_cursors` (`catalog`, `customers`, `batches`, `settings`), `offline_receipt_seq`.
   - `catalog`: Active variants, barcodes (indexed by `barcode_code`), UOM conversions, tax rates, modifiers, price list items.
   - `batches`: Branch batch balances & expiry dates for offline pharmacy FEFO picking and expiry blocking.
   - `customers`: Customer profiles with `credit_limit` and last-synced `current_balance` (+ local pending offline credit delta!).
   - `active_shift`: Current open shift (`shift_client_uuid`) + local drawer events.
   - `held_carts`: Parked carts persisted locally and mirrored to server when online.
   - `outbox`: Strictly ordered FIFO mutation records:
     ```json
     {
       "seq": 1042,
       "client_uuid": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
       "op_type": "SALE_CREATE",
       "endpoint": "/api/v1/sales/",
       "payload": { "...": "captured unit prices, lines, payments, shift_client_uuid" },
       "offline_receipt_no": "OFF-T01-20261207-0014",
       "created_at_client": "2026-12-07T14:22:10.120Z",
       "status": "PENDING",
       "attempts": 0,
       "last_error": null,
       "server_receipt_no": null
     }
     ```

### 8.2 Sync State Machine & UI Transparency

- **Header Sync Pill (Always Visible on Register):**
  - **Synced (Green):** Outbox empty (`0 pending`), last delta pull `< 5 min` ago.
  - **Offline / Pending (Amber):** `"Offline · 4 sales queued"` — clicking opens the Outbox Drawer listing every queued sale, receipt number, timestamp, and total.
  - **Syncing (Teal pulse):** Pushing outbox items in FIFO order (`SHIFT_OPEN` -> `SALE_CREATE` -> `CASH_EVENT` -> `CREDIT_REPAYMENT`).
  - **Action Needed (Red):** `"1 item needs manager review"` — a permanent validation failure (e.g., malformed payload) halted that specific item while non-dependent sales continue syncing; exports a signed JSON backup button so zero data can ever be stranded on a broken browser.
- **Offline Receipt Numbering:** Offline receipts print immediately with `OFF-<REG>-<YYYYMMDD>-<SEQ>` and a clear `"Provisional Receipt — Fiscal Sync Pending"` footer; once synced, the server assigns the sequential `receipt_no` (and submits to eTIMS if enabled) while storing `offline_receipt_no` permanently for cross-reference.

### 8.3 Deterministic Server Conflict Resolution Rules

Because an offline retail sale represents goods and cash that have **already physically changed hands**, rejecting the sale on sync would corrupt cash drawer counts and hide revenue. The server resolves conflicts deterministically:

| Offline Scenario | Server Resolution Rule on `/api/v1/sync/push/` | Audit & Manager Visibility |
|---|---|---|
| **1. Network timeout retry (same `client_uuid` sent twice)** | Matches existing `(tenant_id, client_uuid)` record; returns original committed `Sale` (`HTTP 200`, `idempotent_replay: true`). | No duplicate sale, payment, or stock deduction. |
| **2. Insufficient stock on server (two tills sold last units while offline)** | **Sale succeeds.** `StockBalance.qty_on_hand` is decremented below zero; FIFO cost falls back to `last_unit_cost / avg_unit_cost`. | Creates `SyncConflictLog(type="NEGATIVE_STOCK")` and highlights item in Stock-Take / Manager alert banner. |
| **3. Product selling price or promo changed on server while till was offline** | **Sale succeeds at `captured_unit_price`** (server still recomputes all line totals, discounts, and VAT from `captured_unit_price × qty`). | If `captured_unit_price != current_server_price`, logs `SyncConflictLog(type="PRICE_DRIFT", variance_amount=...)` for review. |
| **4. Product archived while till was offline** | **Sale succeeds** against the historical `variant_id` (products are never hard-deleted). | Logs `SyncConflictLog(type="ARCHIVED_ITEM_SOLD")`. |
| **5. Pharmacy batch depleted or crossed expiry boundary while offline** | Offline client blocks expired batches locally using device clock; if clock/stock drifted on sync, server records the dispense against the captured `batch_id` so physical lot traceability stays intact. | Logs high-priority `SyncConflictLog(type="PHARMACY_BATCH_ANOMALY")` requiring Pharmacist sign-off. |
| **6. Customer exceeded credit limit across multiple offline tills** | **Sale and `CustomerLedgerEntry` succeed** so the receivable debt is legally recorded; server automatically sets `customer.credit_frozen = True`. | Logs `SyncConflictLog(type="CREDIT_LIMIT_BREACH_OFFLINE")` and alerts Branch Manager. |
| **7. Offline M-Pesa sale recorded with SMS code (`QWE12345RT`)** | Sale commits with `Payment(status="UNVERIFIED_OFFLINE", external_reference="QWE12345RT")`. Background reconciler matches against incoming Daraja C2B confirmations. | Unmatched codes appear on the Shift Close / Z-Report variance checklist until matched or reclassified. |
| **8. Cashier deactivated while offline till had unsynced sales** | Sales with `sold_at_client <= user.deactivated_at + grace_window` on an active enrolled shift are ingested so shift cash reconciles; post-revocation timestamps are quarantined in `OfflineQuarantine` for Owner inspection. | Emits critical `AuditLog` + `SyncConflictLog(type="DEACTIVATED_ACTOR_SYNC")`. |

---

## 9. M-Pesa Daraja Architecture & Flow Diagram

Supports **STK Push (Lipa na M-Pesa Online)**, **STK Query Fallback**, **C2B Paybill / Buy Goods Till Webhooks**, and **Offline Manual Reference Reconciliation**.

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant POS as Till Frontend
    participant API as Django Payments Service
    participant DB as SQLite 3 (WAL)
    participant Daraja as Safaricom Daraja API
    actor Customer

    Cashier->>POS: Click Charge (M-Pesa, 0712345678, KSh 1,250.00)
    POS->>API: POST /api/v1/payments/mpesa/stk-push/ (Idempotency-Key: uuid)
    API->>DB: INSERT MpesaTransaction(INITIATED, client_uuid)
    API->>Daraja: OAuth Token (cached in DB encrypted) + STKPush processrequest
    Daraja-->>API: CheckoutRequestID, ResponseCode=0
    API->>DB: UPDATE MpesaTransaction SET checkout_request_id=...
    API-->>POS: 202 Accepted { mpesa_tx_id, status: "PENDING" }

    Daraja->>Customer: SIM Toolkit PIN Prompt (KSh 1,250.00)
    Customer->>Daraja: Enters M-Pesa PIN

    par Async Webhook Callback (Primary Path)
        Daraja->>API: POST /api/v1/payments/mpesa/callbacks/stk/<secret_token>/
        API->>DB: INSERT MpesaCallbackLog (raw JSON, IP)
        API->>DB: SELECT MpesaTransaction FOR UPDATE
        alt ResultCode == 0 and not yet MATCHED
            API->>DB: Complete Payment + Sale + StockMovement + Accounting Journal (1 TX)
            API->>DB: UPDATE MpesaTransaction(MATCHED, mpesa_receipt_number)
        else ResultCode != 0
            API->>DB: UPDATE MpesaTransaction(FAILED, result_desc)
        end
        API-->>Daraja: 200 {"ResultCode": 0, "ResultDesc": "Accepted"}
    and Till Status Polling (Every 3s up to 45s)
        POS->>API: GET /api/v1/payments/mpesa/{mpesa_tx_id}/status/
        API-->>POS: { status: "MATCHED", sale_id, receipt_no, mpesa_receipt }
    end

    opt Callback Delayed > 30s or Cashier clicks "Verify Now"
        POS->>API: POST /api/v1/payments/mpesa/{mpesa_tx_id}/query/
        API->>Daraja: POST /mpesa/stkpushquery/v1/query
        Daraja-->>API: ResultCode=0 / 1032 (Cancelled) / Pending
        API->>DB: Reconcile idempotently under SELECT ... FOR UPDATE
    end
```

### Key M-Pesa Safeguards
- **Zero Double-Claiming on C2B Till Payments:** When customers pay directly to a Buy Goods Till Number, Safaricom sends a C2B Confirmation callback creating an unallocated `MpesaTransaction(payment_id=NULL)`. Matching it to a cart acquires `SELECT ... FOR UPDATE` on that `MpesaTransaction` and checks `payment_id IS NULL` + exact amount, preventing two cashiers from claiming the same M-Pesa payment.
- **Webhook Authenticity:** Callback URLs include a high-entropy per-tenant secret token (`/callbacks/stk/<64-char-hmac-token>/`), optional Safaricom source-IP allowlist check, and cross-verification via `STKPushQuery` for high-value thresholds before releasing goods if configured.
- **Refunds:** M-Pesa refunds record an `OUTBOUND_REFUND` `Payment` (cash payout from drawer or manual B2C reversal reference number) with manager PIN approval—never mutating the original `MpesaTransaction`.

---

## 10. Security & Audit Model

| Control Area | Implementation Specification |
|---|---|
| **Password & PIN Hashing** | Django `Argon2PasswordHasher` (`argon2id`). Passwords require ≥ 10 chars for Owners/Managers/Accountants. Cashier PINs (4–6 digits) are hashed with Argon2 per user and never logged or returned. |
| **Device-Bound PIN Login** | `POST /api/v1/auth/pin-login/` requires both `X-Device-ID` and an `HttpOnly; Secure; SameSite=Lax` signed device credential issued during Owner/Manager `POST /api/v1/devices/enroll/`. Unenrolled browsers cannot use PIN login—they require full username + password. |
| **Tokens, Sessions & Auto-Lock** | 15-minute signed Access JWT held in JS memory only (never `localStorage`!) + 12-hour shift-scoped rotating Refresh Token in `HttpOnly; Secure; SameSite=Lax` cookie. Frontend auto-locks after 5 minutes of inactivity (configurable per tenant), hiding the DOM shell and requiring PIN unlock. Offline unlock verifies against a shift-scoped WebCrypto verifier derived at login and erased on logout/shift close. |
| **Rate Limiting & Lockout** | Database-backed `accounts_loginattempt` counter: max **5 failed attempts in 15 minutes** per `(tenant, username)` or `(device_uuid, ip_address)` triggers a 15-minute temporary lockout and records an `AUTH_ACCOUNT_LOCKED` audit log. Managers can clear staff lockouts after identity verification. |
| **CSRF, CORS & Headers** | Same-origin deployment in production (`CORS_ALLOW_ALL_ORIGINS = False`). Explicit `CSRF_TRUSTED_ORIGINS` and `CORS_ALLOWED_ORIGINS` from env vars if decoupled. Strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; object-src 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, HSTS in production. |
| **Input Validation & XSS** | Strict DRF typed serializers (`DecimalField`, regex validators, max lengths, enum choices). Frontend escapes all dynamic strings through `utils.esc()` or `textContent` / DOM nodes; `innerHTML` with unescaped user strings is banned. |
| **Secrets & PII Hygiene** | All secrets (`DJANGO_SECRET_KEY`, `DB_PASSWORD`, `MPESA_CONSUMER_SECRET`, `MPESA_PASSKEY`, `FIELD_ENCRYPTION_KEY`) loaded from environment variables (`.env` excluded via `.gitignore`). Custom Python ` logging.Filter` masks phone numbers (`2547****78`) and redacts `pin`, `password`, `token`, `secret`, `authorization` keys. |
| **Tamper-Evident Audit Log** | Mandatory `AuditLog` entries for: login/logout/lockout, device enroll/revoke, user/role/permission edits, product price/cost edits, discounts above cashier limit, price overrides, sale voids, refunds/returns, no-sale cash drawer opens, stock adjustments, stock-take postings, credit limit edits, conflict resolutions, and settings changes. Each row computes `entry_hash = SHA256(prev_hash + canonical_payload)` per tenant. |

---

## 11. Deployment Architecture (VPS and cPanel — Zero Docker/Redis/Celery)

### 11.1 Database-Backed Background Worker (`common.jobs`)

To run reliably on both a \$6/month Ubuntu VPS and shared cPanel hosting without Redis or Celery:
- Async tasks (eTIMS invoice submission, M-Pesa timeout reconciliation, outbound SMS/email receipts, webhook retries, scheduled PDF/CSV report generation) insert a row into `common_backgroundjob(queue, payload, status='PENDING', run_after, max_attempts)`.
- Cron runs `python manage.py process_jobs --max-runtime 55` every minute (`* * * * *`).
- Workers claim batches atomically inside `BEGIN IMMEDIATE` transactions (`status = 'PENDING' AND run_after <= now`), marking claimed jobs `RUNNING` before releasing the write lock so overlapping cron runs never execute the same job twice.

### 11.2 Target A: Linux VPS (`Ubuntu 24.04 LTS` + `Nginx` + `Gunicorn` + `SQLite 3 WAL`)

```text
Internet (HTTPS / TLS 1.3)
  └── Nginx (:443)
        ├── /                 -> Serves /var/www/till/frontend/ directly (gzip, immutable cache on versioned assets, no-cache on sw.js)
        ├── /static/          -> Serves Django staticfiles (OpenAPI docs UI)
        ├── /media/           -> Protected / signed product images
        └── /api/v1/          -> proxy_pass unix:/run/till/gunicorn.sock
                                   └── Gunicorn (systemd: till.service, --workers 4 --timeout 60)
                                         └── Django 5.2 (Python 3.12+ venv) -> SQLite 3 WAL (/var/lib/till/db.sqlite3)
```

- **Cron (`/etc/cron.d/till`):**
  - `* * * * *` — `manage.py process_jobs --max-runtime 55`
  - `*/2 * * * *` — `manage.py reconcile_mpesa_pending`
  - `15 2 * * *` — `manage.py backup_tenant_db --encrypt --retain-days 30` *(uses SQLite online backup API `sqlite3.Connection.backup()` — safe during live writes!)*

### 11.3 Target B: Shared cPanel Hosting (`Passenger/WSGI` + `SQLite 3 WAL`)

1. **Application Placement:** Upload repository outside webroot to `/home/<cpanel_user>/till_app/` so Python source, `db.sqlite3`, and `.env` are never web-accessible (`chmod 600 db.sqlite3 .env`).
2. **Frontend Document Root:** Point domain/subdomain document root (or copy/symlink `/frontend/*`) to `public_html/`, with `.htaccess` forwarding `/api/*` to Passenger while serving static `/css`, `/js`, `sw.js`, and `manifest.webmanifest` directly via Apache/LiteSpeed (or let `WhiteNoise` + Django serve both seamlessly under Passenger).
3. **cPanel "Setup Python App":**
   - Python version: `3.12`
   - Application root: `till_app`
   - Application startup file: `passenger_wsgi.py` (`from backend.config.wsgi import application`)
   - Environment variables configured in cPanel UI or `/home/<cpanel_user>/till_app/.env` (`chmod 600`).
4. **Database Initialization:** Run `python manage.py migrate --noinput` and `python manage.py collectstatic --noinput` from cPanel Terminal / SSH (SQLite WAL file resides on local SSD storage—never NFS).
5. **cPanel Cron Jobs:**
   - Every minute (`* * * * *`): `/home/<user>/virtualenv/till_app/3.12/bin/python /home/<user>/till_app/manage.py process_jobs --max-runtime 55 >/dev/null 2>&1`
   - Every 5 minutes (`*/5 * * * *`): `.../manage.py reconcile_mpesa_pending >/dev/null 2>&1`
   - Daily (`0 3 * * *`): `.../manage.py backup_tenant_db --retain-days 14 >/dev/null 2>&1`
6. **Zero-Downtime Restart:** `touch /home/<user>/till_app/tmp/restart.txt`.

---

## 12. Quality Gates, Testing & Performance Verification

Every phase must pass automated and interactive verification before advancing:

1. **Backend Test Suite (`pytest`):**
   - Tenant & branch isolation proofs (cross-tenant read/write/FK attempts assert `404` / `ValidationError`).
   - Money & VAT math invariants (inclusive vs exclusive VAT, multi-line discounts, split payments, partial refunds, credit ledger running balances — property-tested against penny rounding errors).
   - Concurrency & idempotency tests (duplicate `client_uuid` POSTs, negative-stock locking assertions).
   - Query-count budgets using `django_assert_max_num_queries` (zero N+1 regressions).
   - M-Pesa callback idempotency, signature validation, C2B double-claim prevention, and timeout recovery.
2. **Frontend Pure Logic Suite (`node --test`):**
   - Zero-dependency Node 20+ unit tests covering `utils.js` money formatting/parsing, `permissions.js` capability gating, cart preview math, IndexedDB sync queue ordering, and English/Swahili `i18n.js` keys.
3. **Live Browser & Accessibility Verification:**
   - Happy path, empty states, bad input messages, browser refresh session persistence, offline mode (`navigator.onLine = false` / DevTools offline), 360px mobile viewport, dark theme, `prefers-reduced-motion`, and keyboard-only checkout (`Tab`, `F2`, `F9`, `Enter`, `Escape`).
