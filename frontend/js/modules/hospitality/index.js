import { store } from "../../core/store.js";
import { esc } from "../../core/utils.js";

export const hospitalityModule = {
  async render(container) {
    const branch = store.getState().activeBranch?.name || "Branch";
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Tables, Tabs &amp; Kitchen Tickets</h1>
          <p class="page-sub">${esc(branch)} · Enabled because Hospitality module is active for this business.</p>
        </div>
        <span class="badge teal">Business Type: Hospitality</span>
      </div>
      <div class="card empty-state">
        <strong>Floor zones, open table tabs, course firing, and bill splitting deliver in Phase 7.</strong>
      </div>
    `;
  },
};
