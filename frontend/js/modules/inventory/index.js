import { store } from "../../core/store.js";
import { esc } from "../../core/utils.js";

export const inventoryModule = {
  async render(container) {
    const branch = store.getState().activeBranch?.name || "Branch";
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Catalog &amp; Branch Inventory</h1>
          <p class="page-sub">${esc(branch)} · Products, variants, barcodes, batches, stock movements, transfers, and stock-take.</p>
        </div>
      </div>
      <div class="card empty-state">
        <strong>Catalog, stock ledger, inter-branch transfers, stock-take, and CSV import/export deliver next in Phase 2.</strong>
      </div>
    `;
  },
};
