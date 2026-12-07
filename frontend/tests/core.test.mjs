import test from "node:test";
import assert from "node:assert/strict";

import {
  esc,
  formatMoney,
  isValidPhone,
  isValidPin,
  minorUnitsToDecimalString,
  parseMinorUnits,
  uuidv4,
} from "../js/core/utils.js";
import { getLang, setLang, t } from "../js/core/i18n.js";
import { hasCapability, resolveAllowedScreens } from "../js/core/permissions.js";

test("money utilities reject floats and compute exact BigInt minor units", () => {
  assert.equal(parseMinorUnits("1250.50"), 125050n);
  assert.equal(parseMinorUnits("65"), 6500n);
  assert.equal(parseMinorUnits(100), 10000n);
  assert.equal(parseMinorUnits("-42.05"), -4205n);
  assert.equal(minorUnitsToDecimalString(125050n), "1250.50");
  assert.equal(minorUnitsToDecimalString(-5n), "-0.05");
  assert.equal(formatMoney("1250.50", "KES"), "KSh 1,250.50");
  assert.throws(() => parseMinorUnits(12.34), /Floats are forbidden/);
});

test("HTML escaping neutralizes XSS characters", () => {
  assert.equal(
    esc(`<script>alert("x" & 'y')</script>`),
    "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;"
  );
});

test("PIN, East African phone, and UUIDv4 helpers validate properly", () => {
  assert.equal(isValidPin("1234"), true);
  assert.equal(isValidPin("123456"), true);
  assert.equal(isValidPin("123"), false);
  assert.equal(isValidPin("12a4"), false);

  assert.equal(isValidPhone("0712345678"), true);
  assert.equal(isValidPhone("+254112345678"), true);
  assert.equal(isValidPhone("0812345678"), false);

  assert.match(uuidv4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("i18n switches between English and Swahili with interpolation", () => {
  setLang("en");
  assert.equal(getLang(), "en");
  assert.equal(t("nav.sell"), "Sell");
  assert.equal(t("lock.subtitle", { name: "Miriam" }), "Signed in as Miriam. Enter your PIN to unlock.");

  setLang("sw");
  assert.equal(getLang(), "sw");
  assert.equal(t("nav.sell"), "Mauzo");
  assert.equal(t("lock.subtitle", { name: "Miriam" }), "Umeingia kama Miriam. Weka PIN kuendelea.");
  setLang("en");
});

test("resolveAllowedScreens adapts strictly to business-type modules and user capabilities", () => {
  const ownerCaps = [
    "sales.create",
    "hospitality.manage_tables",
    "pharmacy.verify_prescription",
    "services.manage_appointments",
    "inventory.view",
    "purchasing.view",
    "customers.view",
    "reports.view",
    "accounts.manage_users_roles",
    "tenants.manage_settings",
  ];

  // Retail shop sees neither tables, pharmacy, nor appointments
  const retailScreens = resolveAllowedScreens({
    capabilities: ownerCaps,
    enabledModules: { hospitality: false, pharmacy: false, services: false, agency: false },
  }).map((s) => s.id);
  assert.deepEqual(retailScreens, ["sell", "inventory", "purchasing", "customers", "reports", "users", "settings"]);

  // Restaurant sees hospitality
  const restaurantScreens = resolveAllowedScreens({
    capabilities: ownerCaps,
    enabledModules: { hospitality: true, pharmacy: false, services: false },
  }).map((s) => s.id);
  assert.equal(restaurantScreens.includes("hospitality"), true);
  assert.equal(restaurantScreens.includes("pharmacy"), false);

  // Pharmacy sees pharmacy
  const pharmacyScreens = resolveAllowedScreens({
    capabilities: ownerCaps,
    enabledModules: { hospitality: false, pharmacy: true, services: false },
  }).map((s) => s.id);
  assert.equal(pharmacyScreens.includes("pharmacy"), true);
  assert.equal(pharmacyScreens.includes("hospitality"), false);

  // Retail Cashier sees only permitted counter tabs (Sell & Customers), never Users/Settings/Reports
  const cashierCaps = ["sales.create", "sales.view_own", "customers.view"];
  const cashierScreens = resolveAllowedScreens({
    capabilities: cashierCaps,
    enabledModules: { hospitality: false, pharmacy: false, services: false },
  }).map((s) => s.id);
  assert.deepEqual(cashierScreens, ["sell", "customers"]);
  assert.equal(hasCapability(cashierCaps, "tenants.manage_settings"), false);
});
