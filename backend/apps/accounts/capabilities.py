"""
Canonical capability catalog and default role templates for RBAC + PBAC.
Rule 6: Permissions are granular capabilities (`module.action`), never role names alone.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CapabilitySpec:
    code: str
    module: str
    name: str
    description: str
    supports_pin_override: bool = False


CAPABILITIES: tuple[CapabilitySpec, ...] = (
    # Sales
    CapabilitySpec("sales.create", "sales", "Create sales", "Ring up items, park carts, and complete sales."),
    CapabilitySpec("sales.view_own", "sales", "View own sales", "View own completed sales for the active shift/day."),
    CapabilitySpec("sales.view_branch", "sales", "View branch sales", "View all sales and receipts across the branch."),
    CapabilitySpec(
        "sales.discount_within_limit",
        "sales",
        "Apply standard discount",
        "Apply line or cart discounts within configured cashier percentage limit.",
    ),
    CapabilitySpec(
        "sales.discount_override",
        "sales",
        "Approve discount above limit",
        "Apply or approve discounts exceeding the standard cashier threshold.",
        supports_pin_override=True,
    ),
    CapabilitySpec(
        "sales.price_override",
        "sales",
        "Override selling price",
        "Change unit selling price at the register when permitted by product policy.",
        supports_pin_override=True,
    ),
    CapabilitySpec(
        "sales.void",
        "sales",
        "Void completed sale",
        "Void a sale with mandatory reason and compensating stock/payment reversals.",
        supports_pin_override=True,
    ),
    CapabilitySpec(
        "sales.refund",
        "sales",
        "Process return / refund",
        "Create partial or full sale returns linked to an original receipt.",
        supports_pin_override=True,
    ),
    # Payments & Shifts
    CapabilitySpec("payments.open_close_shift", "payments", "Open & close shift", "Open till shifts and submit blind cash counts."),
    CapabilitySpec(
        "payments.no_sale_drawer_open",
        "payments",
        "No-sale cash drawer open",
        "Trigger cash drawer open or record cash drops/payouts outside a sale.",
        supports_pin_override=True,
    ),
    CapabilitySpec("payments.view_z_report", "payments", "View full Z-reports", "Inspect expected vs counted cash and shift variances."),
    CapabilitySpec("payments.manage_agency_float", "payments", "Operate agency float", "Record mobile money / airtime deposits, withdrawals, and float rebalancing."),
    # Catalog
    CapabilitySpec("catalog.view", "catalog", "View catalog", "Search and view products, barcodes, units, and prices."),
    CapabilitySpec("catalog.manage_products", "catalog", "Manage products", "Create, edit, import, and archive catalog items."),
    CapabilitySpec("catalog.edit_prices", "catalog", "Edit prices & price lists", "Modify selling prices, wholesale tiers, and promotions."),
    # Inventory
    CapabilitySpec("inventory.view", "inventory", "View stock balances", "View branch stock on hand, batches, and expiry alerts."),
    CapabilitySpec("inventory.view_cost", "inventory", "View buying cost & valuation", "Inspect buying prices, FIFO layers, and stock valuation."),
    CapabilitySpec(
        "inventory.adjust_stock",
        "inventory",
        "Post stock adjustments",
        "Approve damage, shrinkage, expiry write-offs, and manual stock adjustments.",
        supports_pin_override=True,
    ),
    CapabilitySpec("inventory.transfer_stock", "inventory", "Transfer stock between branches", "Dispatch and receive inter-branch stock transfers."),
    CapabilitySpec("inventory.stock_take", "inventory", "Conduct stock-take", "Count physical inventory and post stock-take variances."),
    # Purchasing
    CapabilitySpec("purchasing.view", "purchasing", "View suppliers & POs", "View supplier directory, purchase orders, and goods receipts."),
    CapabilitySpec("purchasing.manage_po_grn", "purchasing", "Manage POs & receive goods", "Create purchase orders, receive GRNs, and post supplier bills."),
    # Customers
    CapabilitySpec("customers.view", "customers", "View customers", "Search customers, view loyalty points, and check credit availability."),
    CapabilitySpec("customers.manage", "customers", "Create & edit customers", "Register and update customer profiles."),
    CapabilitySpec("customers.manage_credit_limit", "customers", "Manage credit limits", "Set or modify customer credit limits and unfreeze credit."),
    CapabilitySpec("customers.record_repayment", "customers", "Record credit repayments", "Accept cash or M-Pesa repayments toward customer debt."),
    # Business-Type Modules
    CapabilitySpec("pharmacy.verify_prescription", "pharmacy", "Verify prescriptions", "Record and verify medical prescriptions for Rx items."),
    CapabilitySpec(
        "pharmacy.dispense_controlled",
        "pharmacy",
        "Dispense controlled drugs",
        "Dispense and co-sign entries in the controlled-drug register.",
        supports_pin_override=True,
    ),
    CapabilitySpec("hospitality.manage_tables", "hospitality", "Manage tables & kitchen orders", "Open table tabs, fire courses to kitchen/bar, and split bills."),
    CapabilitySpec("services.manage_appointments", "services", "Manage appointments & staff", "Book service appointments and assign commissionable staff."),
    # Accounting, Reports & Sync
    CapabilitySpec("accounting.view", "accounting", "View accounting & VAT", "View chart of accounts, expenses, journals, P&L, and VAT ledger."),
    CapabilitySpec("accounting.manage_journals", "accounting", "Post expenses & journals", "Record operating expenses and manual accounting entries."),
    CapabilitySpec("reports.view", "reports", "View operational reports", "Access sales summaries, cashier reports, and CSV/Excel/PDF exports."),
    CapabilitySpec("reports.view_profit_margins", "reports", "View profit & margins", "View COGS, gross profit, and net profit dashboards."),
    CapabilitySpec("sync.resolve_conflicts", "sync", "Resolve offline sync conflicts", "Review and sign off offline negative-stock or price-drift anomalies."),
    # Administration
    CapabilitySpec("tenants.manage_settings", "tenants", "Manage business & branch settings", "Configure business profile, branches, registers, VAT, and business type."),
    CapabilitySpec("accounts.manage_users_roles", "accounts", "Manage users & roles", "Create staff accounts, reset PINs, assign branches, and customize roles."),
    CapabilitySpec("accounts.enroll_device", "accounts", "Enroll & revoke till devices", "Register POS devices for cashier PIN login and revoke lost devices."),
    CapabilitySpec("accounts.view_audit_logs", "accounts", "View security audit logs", "Inspect immutable audit trails and security events."),
)

ALL_CAPABILITY_CODES: frozenset[str] = frozenset(c.code for c in CAPABILITIES)

DEFAULT_ROLE_TEMPLATES: dict[str, dict[str, object]] = {
    "owner": {
        "name": "Owner",
        "description": "Full business, branch, financial, user, and security control.",
        "capabilities": sorted(ALL_CAPABILITY_CODES),
    },
    "branch_manager": {
        "name": "Branch Manager",
        "description": "Full daily branch operations, stock, purchasing, approvals, Z-reports, and reports.",
        "capabilities": [
            "sales.create",
            "sales.view_own",
            "sales.view_branch",
            "sales.discount_within_limit",
            "sales.discount_override",
            "sales.price_override",
            "sales.void",
            "sales.refund",
            "payments.open_close_shift",
            "payments.no_sale_drawer_open",
            "payments.view_z_report",
            "payments.manage_agency_float",
            "catalog.view",
            "catalog.manage_products",
            "catalog.edit_prices",
            "inventory.view",
            "inventory.view_cost",
            "inventory.adjust_stock",
            "inventory.transfer_stock",
            "inventory.stock_take",
            "purchasing.view",
            "purchasing.manage_po_grn",
            "customers.view",
            "customers.manage",
            "customers.manage_credit_limit",
            "customers.record_repayment",
            "hospitality.manage_tables",
            "services.manage_appointments",
            "reports.view",
            "reports.view_profit_margins",
            "sync.resolve_conflicts",
            "accounts.enroll_device",
            "accounts.view_audit_logs",
        ],
    },
    "supervisor": {
        "name": "Supervisor",
        "description": "Counter floor lead authorized to approve voids, refunds, discounts, and shift closes.",
        "capabilities": [
            "sales.create",
            "sales.view_own",
            "sales.view_branch",
            "sales.discount_within_limit",
            "sales.discount_override",
            "sales.price_override",
            "sales.void",
            "sales.refund",
            "payments.open_close_shift",
            "payments.no_sale_drawer_open",
            "payments.view_z_report",
            "payments.manage_agency_float",
            "catalog.view",
            "inventory.view",
            "inventory.stock_take",
            "customers.view",
            "customers.manage",
            "customers.record_repayment",
            "hospitality.manage_tables",
            "services.manage_appointments",
        ],
    },
    "cashier": {
        "name": "Cashier",
        "description": "Fast counter checkout, shift drawer operation, customer lookup, and own sales today.",
        "capabilities": [
            "sales.create",
            "sales.view_own",
            "sales.discount_within_limit",
            "payments.open_close_shift",
            "payments.manage_agency_float",
            "catalog.view",
            "customers.view",
            "customers.record_repayment",
            "hospitality.manage_tables",
            "services.manage_appointments",
        ],
    },
    "storekeeper": {
        "name": "Storekeeper",
        "description": "Catalog maintenance, goods receiving, inter-branch transfers, and stock counts.",
        "capabilities": [
            "catalog.view",
            "catalog.manage_products",
            "inventory.view",
            "inventory.view_cost",
            "inventory.transfer_stock",
            "inventory.stock_take",
            "purchasing.view",
            "purchasing.manage_po_grn",
        ],
    },
    "pharmacist": {
        "name": "Pharmacist",
        "description": "Prescription verification, FEFO batch dispensing, and controlled-drug register sign-off.",
        "capabilities": [
            "sales.create",
            "sales.view_own",
            "sales.discount_within_limit",
            "payments.open_close_shift",
            "catalog.view",
            "catalog.manage_products",
            "inventory.view",
            "inventory.view_cost",
            "inventory.transfer_stock",
            "inventory.stock_take",
            "purchasing.view",
            "purchasing.manage_po_grn",
            "customers.view",
            "customers.manage",
            "pharmacy.verify_prescription",
            "pharmacy.dispense_controlled",
        ],
    },
    "waiter": {
        "name": "Waiter / Server",
        "description": "Floor tables, dine-in tabs, course firing to kitchen/bar, and bill split preparation.",
        "capabilities": [
            "sales.create",
            "sales.view_own",
            "catalog.view",
            "customers.view",
            "hospitality.manage_tables",
        ],
    },
    "accountant": {
        "name": "Accountant",
        "description": "Financial journals, expenses, VAT reconciliation, supplier bills, and profit reports.",
        "capabilities": [
            "sales.view_branch",
            "payments.view_z_report",
            "catalog.view",
            "inventory.view",
            "inventory.view_cost",
            "purchasing.view",
            "purchasing.manage_po_grn",
            "customers.view",
            "customers.manage_credit_limit",
            "customers.record_repayment",
            "accounting.view",
            "accounting.manage_journals",
            "reports.view",
            "reports.view_profit_margins",
        ],
    },
}
