export const purchasingModule = {
  async render(container) {
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Suppliers &amp; Purchasing</h1>
          <p class="page-sub">Purchase orders, goods received notes (GRN), supplier bills, and returns.</p>
        </div>
      </div>
      <div class="card empty-state">
        <strong>Suppliers, POs, GRNs, and supplier ledger deliver in Phase 6.</strong>
      </div>
    `;
  },
};
