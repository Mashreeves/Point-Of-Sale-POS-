/**
 * Sell Counter Shell (Phase 1 Foundation -> Full Catalog & Checkout Service wired in Phases 2–3).
 */
import { store } from "../../core/store.js";
import { esc, formatMoney } from "../../core/utils.js";

export const sellModule = {
  async render(container) {
    const st = store.getState();
    const currency = st.tenant?.currency_code || "KES";
    const isAgency = Boolean(st.enabledModules?.agency);

    container.innerHTML = `
      <div class="counter-layout">
        <section class="card">
          <div class="page-head" style="margin-bottom:12px">
            <div>
              <h1 class="page-title">Register Counter</h1>
              <p class="page-sub">
                ${esc(st.activeBranch?.name || "Main Branch")}
                ${st.device ? ` · <span class="mono">${esc(st.device.register_code)}</span>` : " · Unregistered Browser"}
                ${isAgency ? ' · <span class="badge teal">Agency Float Enabled</span>' : ""}
              </p>
            </div>
            <span class="badge ok">Keyboard: F2 Search · Alt+L Lock</span>
          </div>
          <label class="sr-only" for="pos-search-input">Search or scan barcode</label>
          <input id="pos-search-input" type="search" placeholder="Search items, scan barcode, or type 5* to set quantity (F2)" autocomplete="off">
          <div class="empty-state" style="margin-top:16px">
            <strong>Catalog &amp; Inventory connect in Phase 2 · Atomic Checkout connects in Phase 3</strong>
            <p style="margin:6px 0 0">Foundation verified: multi-tenant session, branch context, RBAC capabilities, and offline app-shell are active.</p>
          </div>
        </section>

        <aside class="slip" aria-label="Current receipt slip">
          <h2>${esc(st.tenant?.name || "Till Receipt")}</h2>
          <p class="muted" style="margin:0 0 12px">${esc(st.activeBranch?.name || "")} · Cashier: ${esc(st.user?.full_name || "")}</p>
          <div style="padding:18px 0;border-bottom:1px dotted var(--paper-line);color:var(--paper-mute)">
            Cart is empty. Scan an item to start a sale.
          </div>
          <div style="margin-top:12px;display:grid;gap:6px">
            <div style="display:flex;justify-content:space-between"><span>Subtotal</span><span>${esc(formatMoney("0.00", currency))}</span></div>
            <div style="display:flex;justify-content:space-between"><span>VAT</span><span>${esc(formatMoney("0.00", currency))}</span></div>
            <div style="display:flex;justify-content:space-between;font-size:18px;font-weight:700;padding-top:6px;border-top:2px dashed var(--paper-line)">
              <span>Total</span><span>${esc(formatMoney("0.00", currency))}</span>
            </div>
          </div>
          <button type="button" class="go" style="width:100%;margin-top:14px" disabled>Charge (${esc(formatMoney("0.00", currency))})</button>
        </aside>
      </div>
    `;
  },
};
