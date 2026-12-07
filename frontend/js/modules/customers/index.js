export const customersModule = {
  async render(container) {
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Customers, Credit &amp; Loyalty</h1>
          <p class="page-sub">Customer profiles, credit limits, statements, repayments, and loyalty points.</p>
        </div>
      </div>
      <div class="card empty-state">
        <strong>Customer credit ledger, statements, repayments, and loyalty points deliver in Phase 6.</strong>
      </div>
    `;
  },
};
