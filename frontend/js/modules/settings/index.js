/**
 * Settings Screen Module (`/api/v1/tenant/profile/`, `/api/v1/tenant/settings/`, `/api/v1/branches/`, `/api/v1/registers/`).
 */
import { renderErrorBox } from "../../components/dialog.js";
import { renderDataTable } from "../../components/table.js";
import { toast } from "../../components/toast.js";
import { api } from "../../core/api.js";
import { store } from "../../core/store.js";
import { esc } from "../../core/utils.js";

const BUSINESS_TYPES = [
  { value: "RETAIL", label: "Retail / Supermarket / Hardware / Wholesale" },
  { value: "PHARMACY", label: "Pharmacy / Chemist / Agrovet" },
  { value: "HOSPITALITY", label: "Restaurant / Bar / Cafe" },
  { value: "SERVICES", label: "Salon / Spa / Services" },
  { value: "AGENCY", label: "Mobile Money / Airtime / Agency Shop" },
];

export const settingsModule = {
  async render(container) {
    container.innerHTML = `<p class="muted">Loading business settings…</p>`;
    try {
      const [{ tenant }, { settings }, { branches }, { registers }] = await Promise.all([
        api.tenant.getProfile(),
        api.tenant.getSettings(),
        api.branches.list(true),
        api.registers.list(),
      ]);

      const mods = tenant.resolved_modules || {};
      container.innerHTML = `
        <div class="page-head">
          <div>
            <h1 class="page-title">Business &amp; Branch Settings</h1>
            <p class="page-sub">Configure business type, modules, tax rules, branches, and till registers.</p>
          </div>
        </div>

        <div class="grid-cards">
          <form id="tenant-profile-form" class="card form-stack" novalidate>
            <h2>Business Profile &amp; Type</h2>
            <p class="muted" style="margin:0 0 6px">Switching business type activates tailored modules without code changes.</p>
            <label class="field"><span>Business name</span><input name="name" value="${esc(tenant.name)}" required></label>
            <label class="field"><span>Business type</span>
              <select name="business_type" id="set-btype">
                ${BUSINESS_TYPES.map((bt) => `<option value="${bt.value}" ${tenant.business_type === bt.value ? "selected" : ""}>${esc(bt.label)}</option>`).join("")}
              </select>
            </label>
            <fieldset style="border:1px solid var(--line);border-radius:var(--radius-md);padding:10px 12px">
              <legend style="font-size:13px;color:var(--mute);padding:0 6px">Additional hybrid modules</legend>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">
                <label class="check-row"><input type="checkbox" name="mod_hospitality" ${mods.hospitality ? "checked" : ""}> Tables &amp; Kitchen</label>
                <label class="check-row"><input type="checkbox" name="mod_pharmacy" ${mods.pharmacy ? "checked" : ""}> Pharmacy &amp; FEFO</label>
                <label class="check-row"><input type="checkbox" name="mod_services" ${mods.services ? "checked" : ""}> Appointments</label>
                <label class="check-row"><input type="checkbox" name="mod_agency" ${mods.agency ? "checked" : ""}> Agency Float</label>
              </div>
            </fieldset>
            <div class="form-grid">
              <label class="field"><span>Currency</span><input name="currency_code" maxlength="3" value="${esc(tenant.currency_code)}"></label>
              <label class="field"><span>Cash rounding step</span>
                <select name="cash_rounding_step">
                  <option value="0.01" ${String(tenant.cash_rounding_step) === "0.01" ? "selected" : ""}>0.01 (Exact cents)</option>
                  <option value="1.00" ${String(tenant.cash_rounding_step) === "1.00" ? "selected" : ""}>1.00 (Nearest shilling)</option>
                </select>
              </label>
            </div>
            <div class="form-grid">
              <label class="field"><span>KRA PIN / Tax ID</span><input name="kra_pin" value="${esc(tenant.kra_pin)}"></label>
              <label class="field"><span>Phone</span><input name="phone" value="${esc(tenant.phone)}"></label>
            </div>
            <label class="field"><span>Address</span><input name="address" value="${esc(tenant.address)}"></label>
            <label class="field"><span>Receipt footer</span><input name="receipt_footer" value="${esc(tenant.receipt_footer)}"></label>
            <div id="profile-err"></div>
            <button type="submit" class="go">Save business profile</button>
          </form>

          <form id="policy-settings-form" class="card form-stack" novalidate>
            <h2>Tax (VAT) &amp; Register Policies</h2>
            <p class="muted" style="margin:0 0 6px">Server-enforced tax calculation, cashier discount limits, and auto-lock.</p>
            <label class="check-row"><input type="checkbox" name="vat_enabled" ${settings.vat_enabled ? "checked" : ""}> Enable VAT on receipts</label>
            <label class="check-row"><input type="checkbox" name="tax_inclusive_pricing" ${settings.tax_inclusive_pricing ? "checked" : ""}> Prices are VAT-inclusive</label>
            <div class="form-grid">
              <label class="field"><span>Default VAT rate (%)</span><input name="default_vat_rate" type="number" step="0.001" min="0" max="100" value="${esc(settings.default_vat_rate)}"></label>
              <label class="field"><span>Max cashier discount (%)</span><input name="max_cashier_discount_pct" type="number" step="0.1" min="0" max="100" value="${esc(settings.max_cashier_discount_pct)}"></label>
            </div>
            <label class="field"><span>Inactivity lock timer (seconds)</span>
              <input name="inactivity_lock_seconds" type="number" min="30" max="7200" value="${esc(settings.inactivity_lock_seconds)}">
            </label>
            <div id="policy-err"></div>
            <button type="submit" class="go">Save tax &amp; counter rules</button>
          </form>

          <section class="card card-wide">
            <div class="page-head" style="margin-bottom:10px">
              <div>
                <h2>Branches (${branches.length})</h2>
                <p class="muted" style="margin:2px 0 0">Each branch maintains isolated stock balances, registers, and Z-reports.</p>
              </div>
            </div>
            ${renderDataTable({
              columns: [
                { key: "code", label: "Code" },
                { key: "name", label: "Branch Name" },
                { key: "address", label: "Address" },
                { key: "phone", label: "Phone" },
                {
                  key: "is_active",
                  label: "Status",
                  render: (b) =>
                    `<span class="badge ${b.is_active ? "ok" : "warn"}">${b.is_active ? "Active" : "Inactive"}</span>`,
                },
              ],
              rows: branches,
            })}
            <form id="branch-add-form" class="form-grid" style="margin-top:14px;align-items:end" novalidate>
              <label class="field"><span>Branch code</span><input name="code" placeholder="e.g. NBI-03" required></label>
              <label class="field"><span>Branch name</span><input name="name" placeholder="e.g. Westlands Branch" required></label>
              <label class="field"><span>Address</span><input name="address" placeholder="Street / Town"></label>
              <button type="submit" class="alt-btn">Add branch</button>
            </form>
            <div id="branch-err" style="margin-top:8px"></div>
          </section>

          <section class="card card-wide">
            <h2>Till Registers (${registers.length})</h2>
            <p class="muted" style="margin:2px 0 10px">Logical checkout lanes within your branches.</p>
            ${renderDataTable({
              columns: [
                { key: "code", label: "Register Code" },
                { key: "name", label: "Register Name" },
                { key: "branch_name", label: "Branch" },
                { key: "receipt_prefix", label: "Receipt Prefix" },
                {
                  key: "allow_offline_sales",
                  label: "Offline Queue",
                  render: (r) => (r.allow_offline_sales ? "Enabled" : "Online only"),
                },
              ],
              rows: registers,
            })}
            <form id="register-add-form" class="form-grid" style="margin-top:14px;align-items:end" novalidate>
              <label class="field"><span>Branch</span>
                <select name="branch_id">
                  ${branches.filter((b) => b.is_active).map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("")}
                </select>
              </label>
              <label class="field"><span>Register code</span><input name="code" placeholder="TILL-02" required></label>
              <label class="field"><span>Register name</span><input name="name" placeholder="Express Counter" required></label>
              <label class="field"><span>Receipt prefix</span><input name="receipt_prefix" placeholder="EXP" maxlength="10"></label>
              <button type="submit" class="alt-btn">Add register</button>
            </form>
            <div id="register-err" style="margin-top:8px"></div>
          </section>
        </div>
      `;

      bindSettingsHandlers(container);
    } catch (err) {
      container.innerHTML = renderErrorBox(err);
    }
  },
};

function bindSettingsHandlers(container) {
  const btypeSelect = container.querySelector("#set-btype");
  btypeSelect?.addEventListener("change", () => {
    const val = btypeSelect.value;
    const map = {
      PHARMACY: "mod_pharmacy",
      HOSPITALITY: "mod_hospitality",
      SERVICES: "mod_services",
      AGENCY: "mod_agency",
    };
    ["mod_hospitality", "mod_pharmacy", "mod_services", "mod_agency"].forEach((name) => {
      const cb = container.querySelector(`input[name="${name}"]`);
      if (cb) cb.checked = map[val] === name;
    });
  });

  container.querySelector("#tenant-profile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#profile-err");
    errEl.innerHTML = "";
    const fd = new FormData(e.target);
    try {
      await api.tenant.updateProfile({
        name: String(fd.get("name") || "").trim(),
        business_type: String(fd.get("business_type")),
        enabled_modules: {
          hospitality: fd.get("mod_hospitality") === "on",
          pharmacy: fd.get("mod_pharmacy") === "on",
          services: fd.get("mod_services") === "on",
          agency: fd.get("mod_agency") === "on",
        },
        currency_code: String(fd.get("currency_code") || "KES").trim().toUpperCase(),
        cash_rounding_step: String(fd.get("cash_rounding_step") || "0.01"),
        kra_pin: String(fd.get("kra_pin") || "").trim(),
        phone: String(fd.get("phone") || "").trim(),
        address: String(fd.get("address") || "").trim(),
        receipt_footer: String(fd.get("receipt_footer") || "").trim(),
      });
      const me = await api.auth.me();
      store.applySessionPayload(me);
      toast("Business profile and modules updated.");
      await settingsModule.render(container);
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
    }
  });

  container.querySelector("#policy-settings-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#policy-err");
    errEl.innerHTML = "";
    const fd = new FormData(e.target);
    try {
      await api.tenant.updateSettings({
        vat_enabled: fd.get("vat_enabled") === "on",
        tax_inclusive_pricing: fd.get("tax_inclusive_pricing") === "on",
        default_vat_rate: String(fd.get("default_vat_rate") || "16.000"),
        max_cashier_discount_pct: String(fd.get("max_cashier_discount_pct") || "5.000"),
        inactivity_lock_seconds: Number(fd.get("inactivity_lock_seconds") || 300),
      });
      const me = await api.auth.me();
      store.applySessionPayload(me);
      toast("Tax and register policies saved.");
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
    }
  });

  container.querySelector("#branch-add-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#branch-err");
    errEl.innerHTML = "";
    const fd = new FormData(e.target);
    try {
      await api.branches.create({
        code: String(fd.get("code") || "").trim(),
        name: String(fd.get("name") || "").trim(),
        address: String(fd.get("address") || "").trim(),
      });
      const me = await api.auth.me();
      store.applySessionPayload(me);
      toast("Branch created with default Till 01.");
      await settingsModule.render(container);
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
    }
  });

  container.querySelector("#register-add-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#register-err");
    errEl.innerHTML = "";
    const fd = new FormData(e.target);
    try {
      await api.registers.create({
        branch_id: String(fd.get("branch_id")),
        code: String(fd.get("code") || "").trim(),
        name: String(fd.get("name") || "").trim(),
        receipt_prefix: String(fd.get("receipt_prefix") || "RCP").trim(),
      });
      toast("Register added.");
      await settingsModule.render(container);
    } catch (err) {
      errEl.innerHTML = renderErrorBox(err);
    }
  });
}
