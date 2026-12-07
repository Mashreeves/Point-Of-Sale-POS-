/**
 * Capability & Business-Type Navigation Resolver.
 * Screens are driven strictly by granular capabilities AND enabled business-type modules:
 * - Restaurant (`hospitality: true`) sees Tables & Kitchen
 * - Pharmacy (`pharmacy: true`) sees Pharmacy & Rx
 * - Salon (`services: true`) sees Appointments
 * - Retail shop sees none of those three
 * - Cashier sees only capabilities granted to their role/overrides
 */

export const SCREEN_CATALOG = [
  {
    id: "sell",
    labelKey: "nav.sell",
    anyCapability: ["sales.create", "sales.view_own"],
    requiredModule: null,
  },
  {
    id: "hospitality",
    labelKey: "nav.hospitality",
    anyCapability: ["hospitality.manage_tables"],
    requiredModule: "hospitality",
  },
  {
    id: "pharmacy",
    labelKey: "nav.pharmacy",
    anyCapability: ["pharmacy.verify_prescription", "pharmacy.dispense_controlled", "inventory.view"],
    requiredModule: "pharmacy",
  },
  {
    id: "services",
    labelKey: "nav.services",
    anyCapability: ["services.manage_appointments"],
    requiredModule: "services",
  },
  {
    id: "inventory",
    labelKey: "nav.inventory",
    anyCapability: ["inventory.view", "catalog.manage_products"],
    requiredModule: null,
  },
  {
    id: "purchasing",
    labelKey: "nav.purchasing",
    anyCapability: ["purchasing.view", "purchasing.manage_po_grn"],
    requiredModule: null,
  },
  {
    id: "customers",
    labelKey: "nav.customers",
    anyCapability: ["customers.view", "customers.manage"],
    requiredModule: null,
  },
  {
    id: "reports",
    labelKey: "nav.reports",
    anyCapability: ["reports.view", "sales.view_branch"],
    requiredModule: null,
  },
  {
    id: "users",
    labelKey: "nav.users",
    anyCapability: ["accounts.manage_users_roles", "accounts.view_audit_logs", "accounts.enroll_device"],
    requiredModule: null,
  },
  {
    id: "settings",
    labelKey: "nav.settings",
    anyCapability: ["tenants.manage_settings"],
    requiredModule: null,
  },
];

export function hasCapability(capabilities, code) {
  if (!capabilities) return false;
  if (capabilities instanceof Set) return capabilities.has(code);
  if (Array.isArray(capabilities)) return capabilities.includes(code);
  return false;
}

export function resolveAllowedScreens({ capabilities = [], enabledModules = {} } = {}) {
  const capSet = capabilities instanceof Set ? capabilities : new Set(capabilities);
  return SCREEN_CATALOG.filter((screen) => {
    if (screen.requiredModule && !enabledModules?.[screen.requiredModule]) {
      return false;
    }
    return screen.anyCapability.some((cap) => capSet.has(cap));
  });
}
