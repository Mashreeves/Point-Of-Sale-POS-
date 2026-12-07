import { api } from './api.js';
import { $, esc, money, todayKey, fmtDateTime } from './utils.js';
import { toast, showDialog, closeDialog } from './ui.js';
import { getUser, can } from './auth.js';
import { showReceipt } from './sell.js';

let sales = [];

function fmtQty(qty) {
  const n = Number(qty);
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(3))).replace(/\.?0+$/, '');
}

export async function loadSales() {
  const res = await api.sales.list();
  sales = res.sales;
}

export function renderSales() {
  if (!can('viewAllSales')) {
    $('#stats').innerHTML = '';
    $('#hist').innerHTML = '<tr><td colspan="8">You do not have permission to view all sales.</td></tr>';
    $('#reset').hidden = true;
    return;
  }

  const day = todayKey();
  const today = sales.filter((s) => s.day === day && s.status === 'completed');
  const sum = (method) => today.filter((s) => !method || s.method === method).reduce((acc, s) => acc + s.total, 0);

  const cards = [
    ['Sales today', String(today.length)],
    ['Total today', money(sum())],
    ['Cash', money(sum('cash'))],
    ['M-Pesa', money(sum('mpesa'))],
    ['Credit owed', money(sum('credit'))],
  ];

  $('#stats').innerHTML = cards.map(([label, value]) =>
    `<div><small>${esc(label)}</small><b>${esc(value)}</b></div>`
  ).join('');

  const visible = [...sales].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 80);
  $('#hist').innerHTML = visible.length ? visible.map((s) => {
    const status = s.status || 'completed';
    const canVoid = can('voidSale') && status === 'completed';
    const canRefund = can('voidSale') && (status === 'completed' || status === 'partial_refund') && !s.refundOf;
    return `
    <tr>
      <td>#${esc(String(s.receiptNo).padStart(4, '0'))}</td>
      <td>${esc(fmtDateTime(s.at))}</td>
      <td>${esc(s.cashierName || '—')}</td>
      <td>${esc(String(s.lines.reduce((a, l) => a + Number(l.qty), 0)))}</td>
      <td>${esc(s.method)}</td>
      <td><span class="status ${esc(status)}">${esc(status.replace('_', ' '))}</span></td>
      <td class="n">${money(s.total)}</td>
      <td>
        <button type="button" class="ghost" data-sale-id="${esc(s.id)}">View</button>
        ${canRefund ? `<button type="button" class="ghost" data-refund-id="${esc(s.id)}">Refund</button>` : ''}
        ${canVoid ? `<button type="button" class="ghost" data-void-id="${esc(s.id)}">Void</button>` : ''}
      </td>
    </tr>`;
  }).join('') : '<tr><td colspan="8">No sales yet. Complete a sale on the Sell tab and it will appear here.</td></tr>';

  $('#reset').hidden = !can('manageStock');
}

export function bindSalesEvents() {
  $('#hist').addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-sale-id]');
    const voidBtn = e.target.closest('[data-void-id]');
    const refundBtn = e.target.closest('[data-refund-id]');
    const { sales: list } = await api.sales.list();
    if (viewBtn) {
      const sale = list.find((s) => s.id === viewBtn.dataset.saleId);
      if (sale) showReceipt(sale, false);
      return;
    }
    if (voidBtn) {
      const sale = list.find((s) => s.id === voidBtn.dataset.voidId);
      if (sale) openVoidDialog(sale);
      return;
    }
    if (refundBtn) {
      const sale = list.find((s) => s.id === refundBtn.dataset.refundId);
      if (sale) openRefundDialog(sale, list);
    }
  });

  $('#reset').addEventListener('click', async () => {
    if (!can('manageStock')) { toast('You do not have permission to reset test data.'); return; }
    const ok = window.confirm('Delete all sales and restore the sample items? This cannot be undone.');
    if (!ok) return;
    await api.resetTestData();
    await loadSales();
    renderSales();
    document.dispatchEvent(new CustomEvent('till:products-changed'));
    document.dispatchEvent(new CustomEvent('till:sales-changed'));
    toast('Test data reset.');
  });
}

function openVoidDialog(sale) {
  showDialog(`
    <h2 id="dlg-title">Void receipt #${esc(String(sale.receiptNo).padStart(4, '0'))}</h2>
    <p style="margin:0;color:var(--mute)">This will restock the items and mark the sale as voided. It cannot be undone.</p>
    <form id="void-form" novalidate>
      <label for="void-reason">Reason (required)</label>
      <input id="void-reason" placeholder="e.g. Wrong items entered" required>
      <label for="void-pin">Manager PIN</label>
      <input id="void-pin" type="password" inputmode="numeric" required>
      <p class="err" id="void-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="void-cancel">Cancel</button>
        <button type="submit" class="go">Void sale</button>
      </div>
    </form>
  `);
  $('#void-cancel').addEventListener('click', closeDialog);
  $('#void-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = $('#void-reason').value.trim();
    const managerPin = $('#void-pin').value.trim();
    const errEl = $('#void-error');
    if (!reason) { errEl.textContent = 'Enter a reason for the void.'; return; }
    if (!managerPin) { errEl.textContent = 'Enter a manager PIN.'; return; }
    try {
      const user = getUser();
      await api.sales.void({ id: sale.id, reason, managerPin, actorName: user?.name || '' });
      closeDialog();
      await loadSales();
      renderSales();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      toast('Sale voided and stock restored.');
    } catch (err) {
      errEl.textContent = err.message || 'Could not void the sale.';
    }
  });
}

function openRefundDialog(sale, allSales) {
  const priorRefunds = allSales.filter((s) => s.refundOf === sale.id && s.status === 'completed');
  const refundedByIndex = {};
  priorRefunds.forEach((r) => r.lines.forEach((l) => {
    const idx = Number(l.sourceLineIndex);
    if (Number.isFinite(idx)) refundedByIndex[idx] = (refundedByIndex[idx] || 0) + Number(l.qty || 0);
  }));

  const rows = sale.lines.map((l, idx) => {
    const already = refundedByIndex[idx] || 0;
    const remaining = Math.max(0, Number(l.qty) - already);
    return { ...l, idx, remaining };
  }).filter((l) => l.remaining > 0.0001);

  if (!rows.length) { toast('All items on this receipt have already been refunded.'); return; }

  showDialog(`
    <h2 id="dlg-title">Refund receipt #${esc(String(sale.receiptNo).padStart(4, '0'))}</h2>
    <p style="margin:0;color:var(--mute)">Select quantities to return. Stock will be restored.</p>
    <form id="refund-form" novalidate>
      <div style="display:grid;gap:8px;margin-top:10px;max-height:35vh;overflow:auto">
        ${rows.map((l) => `
          <label style="display:grid;grid-template-columns:1fr 110px;gap:8px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:8px">
            <span>
              <strong>${esc(l.name)}</strong><br>
              <span style="color:var(--mute);font-size:13px">${esc(fmtQty(l.remaining))} available to refund @ ${money(l.price)}</span>
            </span>
            <input data-refund-idx="${l.idx}" data-refund-max="${l.remaining}" type="number" min="0" max="${l.remaining}" step="any" value="${l.remaining}" inputmode="decimal">
          </label>
        `).join('')}
      </div>
      <label for="refund-reason">Reason (required)</label>
      <input id="refund-reason" placeholder="e.g. Damaged item returned">
      <label for="refund-pin">Manager PIN</label>
      <input id="refund-pin" type="password" inputmode="numeric" required>
      <p class="err" id="refund-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="refund-cancel">Cancel</button>
        <button type="submit" class="go">Create refund</button>
      </div>
    </form>
  `);
  $('#refund-cancel').addEventListener('click', closeDialog);
  $('#refund-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#refund-error');
    const reason = $('#refund-reason').value.trim();
    const managerPin = $('#refund-pin').value.trim();
    if (!reason) { errEl.textContent = 'Enter a reason for the refund.'; return; }
    if (!managerPin) { errEl.textContent = 'Enter a manager PIN.'; return; }
    const lines = [...$('#refund-form').querySelectorAll('[data-refund-idx]')].map((input) => ({
      lineIndex: Number(input.dataset.refundIdx),
      qty: Number(input.value),
      max: Number(input.dataset.refundMax),
    })).filter((l) => l.qty > 0);
    if (!lines.length) { errEl.textContent = 'Select at least one item quantity to refund.'; return; }
    for (const l of lines) {
      if (!Number.isFinite(l.qty) || l.qty < 0 || l.qty > l.max + 0.0001) {
        errEl.textContent = 'Refund quantities must be between 0 and the available amount.';
        return;
      }
    }
    try {
      const user = getUser();
      const res = await api.sales.refund({ saleId: sale.id, lines: lines.map(({ lineIndex, qty }) => ({ lineIndex, qty })), reason, managerPin, cashierId: user?.id || '', cashierName: user?.name || '' });
      closeDialog();
      await loadSales();
      renderSales();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      showReceipt(res.refund, false);
      toast('Refund recorded and stock restored.');
    } catch (err) {
      errEl.textContent = err.message || 'Could not create refund.';
    }
  });
}
