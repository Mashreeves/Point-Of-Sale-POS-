import { store } from "../../core/store.js";
import { esc } from "../../core/utils.js";

export const servicesModule = {
  async render(container) {
    const branch = store.getState().activeBranch?.name || "Branch";
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Appointments, Staff &amp; Commissions</h1>
          <p class="page-sub">${esc(branch)} · Enabled because Salon/Services module is active for this business.</p>
        </div>
        <span class="badge teal">Business Type: Services</span>
      </div>
      <div class="card empty-state">
        <strong>Appointment calendar, stylist/technician assignment, and commission ledger deliver in Phase 7.</strong>
      </div>
    `;
  },
};
