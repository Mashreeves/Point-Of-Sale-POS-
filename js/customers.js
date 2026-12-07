import { api } from './api.js';
import { $, esc, money, fmtTime } from './utils.js';
import { toast, showDialog, closeDialog } from './ui.js';
import { getUser, can } from './auth.js';

let customers = [];
let selectedCustomerId = '';

function fmtDateTime(ts) {
  return new Date(ts).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function loadCustomers() {
  const res = await api.customers.list();
  customers = res.customers || [];
  // keep selection if still present
  if (selectedCustomerId && !customers.some((c) => String(c.id) === String(selectedCustomerId))) {
    selectedCustomerId = '';
  }
}

export function renderCustomers() {
  const tbody = $('#customer-rows');
  if (!tbody) return;
  tbody.innerHTML = customers.length ? customers.map((c) => {
    const available = Math.max(0, (c.creditLimit || 0) - (c.balance || 0));
    const selected = String(c.id) === String(selectedCustomerId);
    return `<tr${selected ? ' style="background:var(--line);"' : ''}>
      <td><strong>${esc(c.name)}</strong></td>
      <td>${esc(c.phone)}</td>
      <td class="n">${money(c.balance || 0)}</td>
      <td class="n">${money(c.creditLimit || 0)}</td>
      <td class="n">${money(available)}</td>
      <td>
        <div class="table-actions">
          <button type="button" class="ghost" data-cust-view="${esc(String(c.id))}">View</button>
          <button type="button" class="ghost" data-cust-pay="${esc(String(c.id))}">Record payment</button>
          <button type="button" class="ghost" data-cust-edit="${esc(String(c.id))}">Edit</button>
          <button type="button" class="ghost" data-cust-statement="${esc(String(c.id))}">Statement</button>
        </div>
      </td>
    </tr>`;
  }).join('') : '<tr><td colspan="6" class="muted">No customers yet. Add a customer to start tracking credit.</td></tr>';

  renderSelectedCustomer();
}

async function renderSelectedCustomer() {
  const nameEl = $('#customer-detail-name');
  const salesTbody = $('#customer-sales-rows');
  const payTbody = $('#customer-payments-rows');
  if (!nameEl || !salesTbody || !payTbody) return;

  if (!selectedCustomerId) {
    nameEl.textContent = 'Select a customer to view history and statement.';
    salesTbody.innerHTML = '<tr><td colspan="4" class="muted">No customer selected.</td></tr>';
    payTbody.innerHTML = '<tr><td colspan="4" class="muted">No customer selected.</td></tr>';
    return;
  }

  try {
    const { customer, sales, payments } = await api.customers.statement(selectedCustomerId);
    nameEl.textContent = `${customer.name} — Balance ${money(customer.balance)} / Limit ${money(customer.creditLimit)}`;
    salesTbody.innerHTML = sales.length ? sales.slice().reverse().map((s) => `
      <tr>
        <td>${esc(fmtDateTime(s.at))}</td>
        <td>#${esc(String(s.receiptNo))}</td>
        <td>${esc(s.status || 'completed')}</td>
        <td class="n">${money(s.total)}</td>
      </tr>
    `).join('') : '<tr><td colspan="4" class="muted">No credit sales.</td></tr>';
    payTbody.innerHTML = payments.length ? payments.slice().reverse().map((p) => `
      <tr>
        <td>${esc(fmtDateTime(p.at))}</td>
        <td>${esc(p.method === 'mpesa' ? 'M-Pesa' : 'Cash')}${p.reference ? ` (${esc(p.reference)})` : ''}</td>
        <td class="n">${money(p.amount)}</td>
        <td class="n">${money(p.balanceAfter)}</td>
      </tr>
    `).join('') : '<tr><td colspan="4" class="muted">No repayments yet.</td></tr>';
  } catch (err) {
    nameEl.textContent = 'Could not load customer details.';
    salesTbody.innerHTML = '<tr><td colspan="4" class="muted">—</td></tr>';
    payTbody.innerHTML = '<tr><td colspan="4" class="muted">—</td></tr>';
  }
}

export function bindCustomersEvents() {
  $('#customer-add-btn')?.addEventListener('click', () => openCustomerDialog());

  $('#customer-rows')?.addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-cust-view]');
    const payBtn = e.target.closest('[data-cust-pay]');
    const editBtn = e.target.closest('[data-cust-edit]');
    const stmtBtn = e.target.closest('[data-cust-statement]');
    if (viewBtn) {
      selectedCustomerId = String(viewBtn.dataset.custView);
      renderCustomers();
    }
    if (payBtn) {
      const c = customers.find((x) => String(x.id) === String(payBtn.dataset.custPay));
      if (c) openPaymentDialog(c);
    }
    if (editBtn) {
      const c = customers.find((x) => String(x.id) === String(editBtn.dataset.custEdit));
      if (c) openCustomerDialog(c);
    }
    if (stmtBtn) {
      const c = customers.find((x) => String(x.id) === String(stmtBtn.dataset.custStatement));
      if (c) openStatementDialog(c);
    }
  });
}

function openCustomerDialog(customer = null) {
  const isEdit = Boolean(customer);
  showDialog(`
    <h2 id="dlg-title">${isEdit ? 'Edit customer' : 'Add customer'}</h2>
    <form id="customer-form" novalidate>
      <label for="c-name">Name</label>
      <input id="c-name" value="${esc(customer?.name || '')}" required>
      <label for="c-phone">Phone</label>
      <input id="c-phone" inputmode="tel" placeholder="0712345678" value="${esc(customer?.phone || '')}" required>
      <label for="c-limit">Credit limit (KSh)</label>
      <input id="c-limit" type="number" min="0" step="1" inputmode="numeric" value="${esc(String(customer?.creditLimit ?? 0))}">
      <label for="c-notes">Notes (optional)</label>
      <input id="c-notes" value="${esc(customer?.notes || '')}" placeholder="e.g. Shop owner, pays weekly">
      <p class="err" id="customer-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="customer-cancel">Cancel</button>
        <button type="submit" class="go">${isEdit ? 'Save changes' : 'Add customer'}</button>
      </div>
    </form>
  `);
  $('#customer-cancel').addEventListener('click', closeDialog);
  $('#customer-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#customer-error');
    errEl.textContent = '';
    const name = $('#c-name').value.trim();
    const phone = String($('#c-phone').value || '').trim().replace(/\s+/g, '');
    const creditLimit = Math.round(Number($('#c-limit').value || 0));
    const notes = $('#c-notes').value.trim();
    if (!name) { errEl.textContent = 'Enter the customer name.'; return; }
    if (!/^(07|01)\d{8}$/.test(phone)) { errEl.textContent = 'Enter a valid phone number (07XXXXXXXX or 01XXXXXXXX).'; return; }
    if (!Number.isFinite(creditLimit) || creditLimit < 0) { errEl.textContent = 'Credit limit must be zero or more.'; return; }
    try {
      if (isEdit) {
        await api.customers.update(customer.id, { name, phone, creditLimit, notes });
        toast('Customer updated.');
      } else {
        const res = await api.customers.create({ name, phone, creditLimit, notes });
        selectedCustomerId = String(res.customer.id);
        toast('Customer added.');
      }
      closeDialog();
      document.dispatchEvent(new CustomEvent('till:customers-changed'));
    } catch (err) {
      errEl.textContent = err.message || 'Could not save customer.';
    }
  });
}

function openPaymentDialog(customer) {
  const owed = Math.max(0, Number(customer.balance || 0));
  if (owed <= 0) { toast(`${customer.name} has no balance owed.`); return; }
  showDialog(`
    <h2 id="dlg-title">Record repayment</h2>
    <p style="margin:0;color:var(--mute)">${esc(customer.name)} · Owed: ${money(owed)}</p>
    <form id="payment-form" novalidate>
      <label for="p-amount">Amount (KSh)</label>
      <input id="p-amount" type="number" min="1" max="${owed}" step="1" inputmode="numeric" value="${owed}">
      <label for="p-method">Method</label>
      <select id="p-method" style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card)">
        <option value="cash">Cash</option>
        <option value="mpesa">M-Pesa</option>
      </select>
      <label for="p-ref">Reference (optional)</label>
      <input id="p-ref" placeholder="M-Pesa code / note">
      <p class="err" id="payment-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="payment-cancel">Cancel</button>
        <button type="submit" class="go">Save payment</button>
      </div>
    </form>
  `);
  $('#payment-cancel').addEventListener('click', closeDialog);
  $('#payment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#payment-error');
    errEl.textContent = '';
    const amount = Math.round(Number($('#p-amount').value));
    const method = $('#p-method').value;
    const reference = $('#p-ref').value.trim();
    if (!Number.isFinite(amount) || amount <= 0) { errEl.textContent = 'Enter a payment amount greater than zero.'; return; }
    if (amount > owed) { errEl.textContent = `Payment cannot be more than ${money(owed)}.`; return; }
    try {
      const user = getUser();
      await api.customers.pay(customer.id, { amount, method, reference, note: '', actorId: user?.id || '', actorName: user?.name || '' });
      closeDialog();
      selectedCustomerId = String(customer.id);
      document.dispatchEvent(new CustomEvent('till:customers-changed'));
      toast('Payment recorded.');
    } catch (err) {
      errEl.textContent = err.message || 'Could not record payment.';
    }
  });
}

async function openStatementDialog(customer) {
  try {
    const { customer: c, sales, payments } = await api.customers.statement(customer.id);
    const rows = [];
    sales.forEach((s) => rows.push({ at: s.at, label: `Credit sale #${s.receiptNo}${s.status && s.status !== 'completed' ? ` (${s.status})` : ''}`, debit: s.total, credit: 0 }));
    payments.forEach((p) => rows.push({ at: p.at, label: `Payment (${p.method === 'mpesa' ? 'M-Pesa' : 'Cash'})${p.reference ? ` ${p.reference}` : ''}`, debit: 0, credit: p.amount }));
    rows.sort((a, b) => new Date(a.at) - new Date(b.at));

    let running = 0;
    const body = rows.map((r) => {
      running += (r.debit || 0) - (r.credit || 0);
      return `<tr>
        <td>${esc(fmtDateTime(r.at))}</td>
        <td>${esc(r.label)}</td>
        <td class="n">${r.debit ? money(r.debit) : ''}</td>
        <td class="n">${r.credit ? money(r.credit) : ''}</td>
        <td class="n">${money(running)}</td>
      </tr>`;
    }).join('');

    showDialog(`
      <div class="rcp" id="statement-print">
        <h2 id="dlg-title" style="margin-bottom:2px">Customer statement</h2>
        <p style="margin:0 0 8px;color:var(--mute)">${esc(c.name)} · ${esc(c.phone)}</p>
        <p style="margin:0 0 10px;font-size:13px">Credit limit: ${money(c.creditLimit)} · Balance owed: <strong>${money(c.balance)}</strong></p>
        <table class="total-table" style="width:100%;font-size:13px">
          <thead><tr><th>Date</th><th>Details</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
          <tbody>${body || '<tr><td colspan="5" class="muted">No transactions.</td></tr>'}</tbody>
        </table>
        <p style="margin:10px 0 0;font-size:12px;color:var(--mute)">Generated ${esc(new Date().toLocaleString('en-KE'))}</p>
      </div>
      <div class="row row-wrap" style="margin-top:14px">
        <button type="button" class="alt" id="stmt-close">Close</button>
        <button type="button" class="go" id="stmt-print">Print / Save PDF</button>
      </div>
    `);
    $('#stmt-close').addEventListener('click', closeDialog);
    $('#stmt-print').addEventListener('click', () => window.print());
  } catch (err) {
    toast(err.message || 'Could not load statement.');
  }
}
