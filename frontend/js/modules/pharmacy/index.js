import { store } from "../../core/store.js";
import { esc } from "../../core/utils.js";

export const pharmacyModule = {
  async render(container) {
    const branch = store.getState().activeBranch?.name || "Branch";
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Pharmacy, FEFO Batches &amp; Controlled Register</h1>
          <p class="page-sub">${esc(branch)} · Enabled because Pharmacy module is active for this business.</p>
        </div>
        <span class="badge teal">Business Type: Pharmacy</span>
      </div>
      <div class="card empty-state">
        <strong>Earliest-expiry batch picking, expiry blocking, prescriptions, and controlled-drug register deliver in Phase 7.</strong>
      </div>
    `;
  },
};
