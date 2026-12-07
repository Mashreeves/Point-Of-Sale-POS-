import { api } from './api.js';
import { $, $$, esc, money, fmtTime, isValidPhone, normalizePhone, todayKey } from './utils.js';
import { toast, showDialog, closeDialog, isDialogOpen } from './ui.js';
import { getUser } from './auth.js';

let products = [];
let cart = []; // { productId, qty, lineDiscountType, lineDiscountValue }
let category = 'All';
let payMethod = 'cash';
let discountType = 'amount'; // amount | percent
let discountValue = 0;
let nextReceipt = 1;
let pendingQty = 1;
let settings = { shopName: 'Till Shop', address: '', phone: '', kraPin: '', receiptFooter: 'Thank you. Karibu again.', vatEnabled: false, vatRate: 16, vatMode: 'inclusive' };

export function setSettingsCache(s) { settings = { ...settings, ...(s || {}) }; renderCart(); }

function getProduct(id) { return products.find((p) => String(p.id) === String(id)); }
function cartLine(id) { return cart.find((l) => String(l.productId) === String(id)); }
function isWeightedUnit(unit) { return ['kg', 'litre', 'l', 'g', 'ml'].includes(String(unit || '').toLowerCase()); }

function parseQtyInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  // limit to 3 decimals for weighted items
  return Math.round(n * 1000) / 1000;
}

function fmtQty(qty) {
  const n = Number(qty);
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(3))).replace(/\.?0+$/, '');
}

function lineGross(line, p) { return Math.round(Number(line.qty) * Number(p.price)); }
function lineDiscountAmount(line, p) {
  const gross = lineGross(line, p);
  if (line.lineDiscountType === 'percent') {
    const pct = Math.min(100, Math.max(0, Number(line.lineDiscountValue) || 0));
    return Math.min(gross, Math.round(gross * (pct / 100)));
  }
  return Math.min(gross, Math.max(0, Math.round(Number(line.lineDiscountValue) || 0)));
}
function lineTotal(line, p) { return Math.max(0, lineGross(line, p) - lineDiscountAmount(line, p)); }

function subtotal() {
  return cart.reduce((sum, l) => {
    const p = getProduct(l.productId);
    return sum + (p ? lineTotal(l, p) : 0);
  }, 0);
}

function saleDiscountAmount() {
  const sub = subtotal();
  if (discountType === 'percent') {
    const pct = Math.min(100, Math.max(0, Number(discountValue) || 0));
    return Math.min(sub, Math.round(sub * (pct / 100)));
  }
  return Math.min(sub, Math.max(0, Math.round(Number(discountValue) || 0)));
}

function taxableAmount() { return Math.max(0, subtotal() - saleDiscountAmount()); }

function taxAmount() {
  if (!settings.vatEnabled) return 0;
  const rate = Number(settings.vatRate) || 0;
  const base = taxableAmount();
  if (rate <= 0) return 0;
  // VAT-inclusive: show VAT portion inside total.
  return Math.round(base - (base / (1 + rate / 100)));
}

function total() {
  const base = taxableAmount();
  if (!settings.vatEnabled) return base;
  const rate = Number(settings.vatRate) || 0;
  if (rate <= 0) return base;
  // inclusive mode keeps total = base
  if ((settings.vatMode || 'inclusive') === 'inclusive') return base;
  return base + Math.round(base * (rate / 100));
}

function activeProducts() { return products.filter((p) => !p.archived); }

function filteredProducts() {
  const q = $('#q').value.trim().toLowerCase();
  return activeProducts().filter((p) => {
    const matchesCat = category === 'All' || p.category === category;
    const matchesQ = !q || p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q);
    return matchesCat && matchesQ;
  });
}

export async function loadSellData() {
  const [prodRes, receiptRes] = await Promise.all([api.products.list(), api.sales.nextReceipt()]);
  products = prodRes.products;
  nextReceipt = receiptRes.receiptNo;
}

export async function refreshHeldCount() {
  try {
    const { heldSales } = await api.heldSales.list();
    $('#held-count').textContent = String(heldSales.length);
  } catch {
    $('#held-count').textContent = '0';
  }
}

export function renderSell() {
  renderCategories();
  renderGrid();
  renderCart();
}

function renderCategories() {
  const cats = ['All', ...new Set(activeProducts().map((p) => p.category).filter(Boolean))];
  if (!cats.includes(category)) category = 'All';
  $('#cats').innerHTML = cats.map((c) =>
    `<button type="button" class="${c === category ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`
  ).join('');
}

function renderGrid() {
  const list = filteredProducts();
  $('#grid').innerHTML = list.length ? list.map((p) => {
    const inCart = cartLine(p.id)?.qty || 0;
    const left = Number((p.stock - inCart).toFixed(3));
    const out = left <= 0;
    const low = left > 0 && left <= (p.reorderLevel ?? 5);
    const status = out ? 'Out of stock' : `${fmtQty(left)} ${esc(p.unit || 'piece')} left`;
    return `<button type="button" class="item" data-id="${esc(String(p.id))}" ${out ? 'disabled' : ''}>
      <b>${esc(p.name)}</b>
      <small class="${low || out ? 'low' : ''}">${status}</small>
      <span class="p">${money(p.price)}${p.unit && p.unit !== 'piece' ? `<span style="font-size:11px;color:var(--mute)"> / ${esc(p.unit)}</span>` : ''}</span>
    </button>`;
  }).join('') : '<p>No items match. Check the spelling or pick another category.</p>';
}

function renderCart() {
  $('#saleno').textContent = `Sale #${String(nextReceipt).padStart(4, '0')}`;

  if (!cart.length) {
    $('#lines').innerHTML = '<li class="empty">No items yet. Tap an item or scan a barcode. Type <b>5*</b> then scan to add 5.</li>';
  } else {
    $('#lines').innerHTML = cart.map((line) => {
      const p = getProduct(line.productId);
      if (!p) return '';
      const ld = lineDiscountAmount(line, p);
      const qtyLabel = fmtQty(line.qty);
      const discountLabel = ld > 0
        ? `<span style="color:#a35a00">disc ${line.lineDiscountType === 'percent' ? `${fmtQty(line.lineDiscountValue)}%` : money(ld)}</span>`
        : `<button type="button" class="link-btn" data-line-disc="${esc(String(p.id))}">Discount</button>`;
      return `<li>
        <span>${esc(p.name)}</span>
        <span>${money(lineTotal(line, p))}</span>
        <span class="line-meta">
          <span class="qty">
            <button type="button" data-d="-1" data-id="${esc(String(p.id))}" aria-label="Remove one ${esc(p.name)}">−</button>
            <button type="button" class="link-btn" data-edit-qty="${esc(String(p.id))}" aria-label="Edit quantity for ${esc(p.name)}">${esc(qtyLabel)}</button>
            <button type="button" data-d="1" data-id="${esc(String(p.id))}" aria-label="Add one ${esc(p.name)}">+</button>
          </span>
          ${discountLabel}
        </span>
        <span style="color:#6b7a7d">@ ${money(p.price)}${p.unit && p.unit !== 'piece' ? `/${esc(p.unit)}` : ''}</span>
      </li>`;
    }).join('');
  }

  const sub = subtotal();
  const discAmt = saleDiscountAmount();
  const tax = taxAmount();
  $('#sub').textContent = money(sub);
  $('#disc-amt').textContent = `- ${money(discAmt)}`;
  $('#tax-line').hidden = !(settings.vatEnabled && tax > 0);
  $('#tax-amt').textContent = `${money(tax)} (${fmtQty(settings.vatRate)}%)`;
  $('#tot').textContent = money(total());
  $('#charge').textContent = cart.length ? `Charge ${money(total())}` : 'Charge';
  $('#charge').disabled = cart.length === 0;
  $('#disc-type').value = discountType;
  $('#disc').value = String(discountValue || 0);
  renderGrid();
}

function addToCart(productId, qtyToAdd = pendingQty) {
  const p = getProduct(productId);
  if (!p) return;
  const qty = parseQtyInput(qtyToAdd);
  if (!qty) { toast('Enter a valid quantity.'); return; }
  if (!isWeightedUnit(p.unit) && !Number.isInteger(qty)) {
    toast(`${p.name} is sold as whole units.`);
    return;
  }
  const line = cartLine(p.id);
  const current = line?.qty || 0;
  const nextQty = Math.round((current + qty) * 1000) / 1000;
  if (nextQty > Number(p.stock) + 0.0001) {
    toast(`${p.name}: not enough stock. ${fmtQty(Math.max(0, p.stock - current))} left.`);
    return;
  }
  if (line) line.qty = nextQty;
  else cart.push({ productId: p.id, qty, lineDiscountType: 'amount', lineDiscountValue: 0 });
  pendingQty = 1;
  updateQtyIndicator();
  renderCart();
}

function changeQty(productId, delta) {
  const line = cartLine(productId);
  if (!line) return;
  const p = getProduct(productId);
  if (!p) return;
  const step = isWeightedUnit(p.unit) ? 0.25 : 1;
  const nextQty = Math.round((Number(line.qty) + (delta * step)) * 1000) / 1000;
  if (delta > 0 && nextQty > Number(p.stock) + 0.0001) { toast('No more in stock.'); return; }
  line.qty = nextQty;
  if (line.qty <= 0.0001) cart = cart.filter((l) => l !== line);
  renderCart();
}

function editQty(productId) {
  const line = cartLine(productId);
  const p = getProduct(productId);
  if (!line || !p) return;
  const raw = window.prompt(`Quantity for ${p.name} (${p.unit || 'piece'})`, fmtQty(line.qty));
  if (raw === null) return;
  const qty = parseQtyInput(raw);
  if (!qty) { toast('Enter a valid quantity greater than zero.'); return; }
  if (!isWeightedUnit(p.unit) && !Number.isInteger(qty)) { toast('This item uses whole-number quantities.'); return; }
  if (qty > Number(p.stock) + 0.0001) { toast(`Only ${fmtQty(p.stock)} ${p.unit || 'piece'} in stock.`); return; }
  line.qty = qty;
  renderCart();
}

function editLineDiscount(productId) {
  const line = cartLine(productId);
  const p = getProduct(productId);
  if (!line || !p) return;
  showDialog(`
    <h2 id="dlg-title">Line discount</h2>
    <p style="margin:0;color:var(--mute)">${esc(p.name)}</p>
    <form id="line-disc-form" novalidate>
      <label for="line-disc-type">Discount type</label>
      <select id="line-disc-type" style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card)">
        <option value="amount" ${line.lineDiscountType === 'amount' ? 'selected' : ''}>Amount (KSh)</option>
        <option value="percent" ${line.lineDiscountType === 'percent' ? 'selected' : ''}>Percent (%)</option>
      </select>
      <label for="line-disc-value">Discount value</label>
      <input id="line-disc-value" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(String(line.lineDiscountValue || 0))}">
      <p class="err" id="line-disc-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="line-disc-cancel">Cancel</button>
        <button type="submit" class="go">Apply</button>
      </div>
    </form>
  `);
  $('#line-disc-cancel').addEventListener('click', closeDialog);
  $('#line-disc-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const type = $('#line-disc-type').value === 'percent' ? 'percent' : 'amount';
    const val = Number($('#line-disc-value').value);
    if (!Number.isFinite(val) || val < 0) { $('#line-disc-error').textContent = 'Enter a discount of zero or more.'; return; }
    if (type === 'percent' && val > 100) { $('#line-disc-error').textContent = 'Percent discount cannot be more than 100.'; return; }
    line.lineDiscountType = type;
    line.lineDiscountValue = val;
    closeDialog();
    renderCart();
  });
}

function clearCart() {
  cart = [];
  discountType = 'amount';
  discountValue = 0;
  $('#disc').value = '0';
  $('#disc-type').value = 'amount';
  pendingQty = 1;
  updateQtyIndicator();
  renderCart();
}

export function resetSellState() {
  cart = [];
  discountType = 'amount';
  discountValue = 0;
  category = 'All';
  payMethod = 'cash';
  pendingQty = 1;
  const q = $('#q'); if (q) q.value = '';
  const disc = $('#disc'); if (disc) disc.value = '0';
  const dt = $('#disc-type'); if (dt) dt.value = 'amount';
  $$('#pay button').forEach((b) => b.classList.toggle('on', b.dataset.p === 'cash'));
  updateQtyIndicator();
}

function updateQtyIndicator() {
  const input = $('#q');
  if (!input) return;
  input.placeholder = pendingQty === 1
    ? 'Search, scan barcode, or type 5* to set quantity'
    : `Quantity set to ${fmtQty(pendingQty)}. Scan or search to add.`;
}

export function focusSearch() { $('#q')?.focus(); }

export function handleGlobalKeydown(e) {
  if (e.key === 'F2') { e.preventDefault(); focusSearch(); }
  if (e.key === 'F9' && !isDialogOpen()) { e.preventDefault(); openCheckout(); }
}

function parseSearchInput(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\*(.*)$/);
  if (m) {
    const qty = parseQtyInput(m[1]);
    const term = (m[2] || '').trim();
    return { qty: qty || 1, term, isMultiplierOnly: term === '' };
  }
  return { qty: pendingQty, term: s, isMultiplierOnly: false };
}

function bindEvents() {
  $('#grid').addEventListener('click', (e) => {
    const btn = e.target.closest('.item');
    if (!btn || btn.disabled) return;
    addToCart(btn.dataset.id);
  });

  $('#lines').addEventListener('click', (e) => {
    const discBtn = e.target.closest('[data-line-disc]');
    if (discBtn) { editLineDiscount(discBtn.dataset.lineDisc); return; }
    const qtyBtn = e.target.closest('[data-edit-qty]');
    if (qtyBtn) { editQty(qtyBtn.dataset.editQty); return; }
    const btn = e.target.closest('button[data-id]');
    if (!btn) return;
    changeQty(btn.dataset.id, Number(btn.dataset.d));
  });

  $('#cats').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-c]');
    if (!btn) return;
    category = btn.dataset.c;
    renderCategories();
    renderGrid();
  });

  $('#q').addEventListener('input', renderGrid);

  $('#q').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = $('#q').value.trim();
    if (!raw) return;
    const parsed = parseSearchInput(raw);
    if (parsed.isMultiplierOnly) {
      pendingQty = parsed.qty;
      $('#q').value = '';
      updateQtyIndicator();
      toast(`Quantity set to ${fmtQty(pendingQty)}. Scan or pick an item.`);
      return;
    }
    if (raw.match(/^(\d+(?:\.\d+)?)\*(.*)$/)) {
      // explicit qty prefix for this add
      pendingQty = parsed.qty;
    }
    const term = parsed.term.toLowerCase();
    const exact = activeProducts().find((p) => p.barcode.toLowerCase() === term);
    const list = activeProducts().filter((p) => (category === 'All' || p.category === category) && (p.name.toLowerCase().includes(term) || p.barcode.toLowerCase().includes(term)));
    const hit = exact || (list.length === 1 ? list[0] : null);
    if (hit) {
      if (Number(hit.stock) - (cartLine(hit.id)?.qty || 0) <= 0) {
        toast(`${hit.name} is out of stock.`);
      } else {
        addToCart(hit.id, parsed.qty);
        $('#q').value = '';
        renderGrid();
      }
    } else {
      toast('No single match. Narrow the search or scan the barcode again.');
    }
  });

  $('#disc').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    discountValue = Number.isFinite(v) && v >= 0 ? v : 0;
    renderCart();
  });
  $('#disc-type').addEventListener('change', (e) => {
    discountType = e.target.value === 'percent' ? 'percent' : 'amount';
    discountValue = 0;
    $('#disc').value = '0';
    renderCart();
  });

  $('#pay').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-p]');
    if (!btn) return;
    payMethod = btn.dataset.p;
    $$('#pay button').forEach((b) => b.classList.toggle('on', b === btn));
  });

  $('#clear').addEventListener('click', clearCart);
  $('#charge').addEventListener('click', openCheckout);
}

async function holdCurrentSale() {
  if (!cart.length) { toast('There is nothing to hold.'); return; }
  const user = getUser();
  const name = window.prompt('Name this held sale (optional):', `Customer ${new Date().toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}`);
  if (name === null) return;
  try {
    await api.heldSales.create({
      name: name.trim(),
      cart,
      discountType,
      discountValue,
      payMethod,
      cashierId: user?.id || '',
      cashierName: user?.name || '',
    });
    clearCart();
    await refreshHeldCount();
    toast('Sale held. You can serve the next customer.');
  } catch (err) {
    toast(err.message || 'Could not hold this sale.');
  }
}

async function openRecallDialog() {
  const { heldSales } = await api.heldSales.list();
  if (!heldSales.length) { toast('No held sales.'); return; }
  showDialog(`
    <h2 id="dlg-title">Recall a held sale</h2>
    <div style="display:grid;gap:8px;max-height:50vh;overflow:auto;margin-top:10px">
      ${heldSales.map((h) => {
        const count = h.cart.reduce((a, l) => a + Number(l.qty || 0), 0);
        return `<div style="border:1px solid var(--line);border-radius:10px;padding:10px;display:flex;justify-content:space-between;gap:10px;align-items:center">
          <div>
            <div style="font-weight:500">${esc(h.name)}</div>
            <div style="color:var(--mute);font-size:13px">${esc(fmtQty(count))} item(s) · ${esc(new Date(h.heldAt).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }))}${h.cashierName ? ` · ${esc(h.cashierName)}` : ''}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="mini-btn" data-recall="${esc(h.id)}">Recall</button>
            <button type="button" class="mini-btn" data-del-held="${esc(h.id)}">Delete</button>
          </div>
        </div>`;
      }).join('')}
    </div>
    <div class="row"><button type="button" class="alt" id="recall-close">Close</button></div>
  `);
  $('#recall-close').addEventListener('click', closeDialog);
  $('#dbody').addEventListener('click', async (e) => {
    const recallBtn = e.target.closest('[data-recall]');
    const delBtn = e.target.closest('[data-del-held]');
    if (recallBtn) {
      if (cart.length) {
        const ok = window.confirm('Replace the current cart with this held sale? The current cart will be lost.');
        if (!ok) return;
      }
      try {
        const { heldSale } = await api.heldSales.recall(recallBtn.dataset.recall);
        cart = (heldSale.cart || []).map((l) => ({ ...l }));
        discountType = heldSale.discountType || 'amount';
        discountValue = heldSale.discountValue || 0;
        payMethod = heldSale.payMethod || 'cash';
        $$('#pay button').forEach((b) => b.classList.toggle('on', b.dataset.p === payMethod));
        closeDialog();
        renderCart();
        await refreshHeldCount();
        toast('Held sale recalled.');
      } catch (err) { toast(err.message || 'Could not recall sale.'); }
    }
    if (delBtn) {
      const ok = window.confirm('Delete this held sale?');
      if (!ok) return;
      await api.heldSales.remove(delBtn.dataset.delHeld);
      closeDialog();
      openRecallDialog();
      await refreshHeldCount();
    }
  }, { once: true });
}

async function openCheckout() {
  if (!cart.length) return;
  const t = total();
  const user = getUser();
  if (!user) { toast('Please sign in again.'); return; }

  const methodLabel = { cash: 'Cash', mpesa: 'M-Pesa', split: 'Split payment', credit: 'Credit sale' }[payMethod];
  const fields = {
    cash: `
      <label for="pay-cash">Cash received (KSh)</label>
      <input id="pay-cash" type="number" min="${t}" step="1" inputmode="numeric" value="${t}">
      <div class="change" id="change-out">Change: ${money(0)}</div>`,
    mpesa: `
      <label for="pay-phone">Customer M-Pesa phone</label>
      <input id="pay-phone" inputmode="tel" placeholder="0712345678" autocomplete="tel">
      <p class="small-note">STK Push will be connected in the backend phase. For now this records the sale as M-Pesa paid.</p>`,
    split: `
      <div class="split-grid">
        <div>
          <label for="pay-split-cash">Cash amount (KSh)</label>
          <input id="pay-split-cash" type="number" min="0" step="1" inputmode="numeric" value="${t}">
        </div>
        <div>
          <label for="pay-split-mpesa">M-Pesa amount (KSh)</label>
          <input id="pay-split-mpesa" type="number" min="0" step="1" inputmode="numeric" value="0">
        </div>
        <div>
          <label for="pay-phone">M-Pesa phone (for M-Pesa portion)</label>
          <input id="pay-phone" inputmode="tel" placeholder="0712345678" autocomplete="tel">
        </div>
      </div>
      <p class="small-note" id="split-note">Amounts must add up to ${money(t)}.</p>`,
    credit: `
      <label for="pay-customer-id">Customer</label>
      <select id="pay-customer-id" style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card)">
        <option value="">Loading customers...</option>
      </select>
      <p class="small-note" id="credit-customer-info">Select a customer. Credit sales are blocked above the customer's limit.</p>
      <button type="button" class="mini-btn" id="credit-new-customer" style="margin-top:8px">+ New customer</button>
      <div id="credit-new-wrap" hidden style="margin-top:10px;padding:10px;border:1px solid var(--line);border-radius:10px">
        <label for="nc-name">Name</label><input id="nc-name" placeholder="Customer name">
        <label for="nc-phone">Phone</label><input id="nc-phone" inputmode="tel" placeholder="0712345678">
        <label for="nc-limit">Credit limit (KSh)</label><input id="nc-limit" type="number" min="0" step="1" value="0">
        <p class="err" id="nc-error" role="alert" aria-live="polite"></p>
        <button type="button" class="go small-go" id="nc-save" style="margin-top:8px">Save customer</button>
      </div>`, 
  }[payMethod];

  showDialog(`
    <h2 id="dlg-title">Collect ${money(t)}</h2>
    <p style="margin:0;color:var(--mute)">${esc(methodLabel)}</p>
    <form id="checkout-form" novalidate>
      ${fields}
      <p class="err" id="checkout-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="checkout-cancel">Back</button>
        <button type="submit" class="go" id="checkout-ok">Complete sale</button>
      </div>
    </form>
  `);

  const cashInput = $('#pay-cash');
  if (cashInput) {
    const updateChange = () => {
      const tendered = Math.max(0, Math.round(Number(cashInput.value) || 0));
      $('#change-out').textContent = `Change: ${money(Math.max(0, tendered - t))}`;
    };
    cashInput.addEventListener('input', updateChange);
    cashInput.focus();
    cashInput.select();
    updateChange();
  }

  const splitCash = $('#pay-split-cash');
  const splitMpesa = $('#pay-split-mpesa');
  if (splitCash && splitMpesa) {
    const sync = (source) => {
      const c = Math.max(0, Math.round(Number(splitCash.value) || 0));
      const m = Math.max(0, Math.round(Number(splitMpesa.value) || 0));
      if (source === 'cash') splitMpesa.value = String(Math.max(0, t - c));
      if (source === 'mpesa') splitCash.value = String(Math.max(0, t - m));
      const c2 = Math.max(0, Math.round(Number(splitCash.value) || 0));
      const m2 = Math.max(0, Math.round(Number(splitMpesa.value) || 0));
      $('#split-note').textContent = `Cash ${money(c2)} + M-Pesa ${money(m2)} = ${money(c2 + m2)} (total ${money(t)})`;
    };
    splitCash.addEventListener('input', () => sync('cash'));
    splitMpesa.addEventListener('input', () => sync('mpesa'));
    sync('cash');
    splitCash.focus();
    splitCash.select();
  }

  if (payMethod === 'credit') {
    await setupCreditCustomerPicker(t);
  }

  if (!cashInput && !splitCash && payMethod !== 'credit') $('#dbody').querySelector('input')?.focus();
  $('#checkout-cancel').addEventListener('click', closeDialog);
  $('#checkout-form').addEventListener('submit', async (e) => { e.preventDefault(); await completeSale(); });
}

async function setupCreditCustomerPicker(saleTotal) {
  const sel = $('#pay-customer-id');
  const info = $('#credit-customer-info');
  const wrap = $('#credit-new-wrap');
  const newBtn = $('#credit-new-customer');

  async function loadCustomers(selectedId = '') {
    const { customers } = await api.customers.list();
    if (!customers.length) {
      sel.innerHTML = '<option value="">No customers yet — add one</option>';
      info.textContent = 'No customers found. Add a customer to sell on credit.';
      return;
    }
    sel.innerHTML = '<option value="">Select customer</option>' + customers.map((c) => {
      const available = Math.max(0, (c.creditLimit || 0) - (c.balance || 0));
      return `<option value="${esc(String(c.id))}" data-name="${esc(c.name)}" data-phone="${esc(c.phone)}" data-balance="${esc(String(c.balance||0))}" data-limit="${esc(String(c.creditLimit||0))}" data-available="${esc(String(available))}">${esc(c.name)} — ${esc(c.phone)}</option>`;
    }).join('');
    if (selectedId) sel.value = String(selectedId);
    updateInfo();
  }

  function updateInfo() {
    const opt = sel.options[sel.selectedIndex];
    if (!opt || !sel.value) { info.textContent = 'Select a customer. Credit sales are blocked above the customer\'s limit.'; info.style.color = ''; return; }
    const balance = Number(opt.dataset.balance || 0);
    const limit = Number(opt.dataset.limit || 0);
    const available = Number(opt.dataset.available || 0);
    const ok = (balance + saleTotal) <= limit;
    info.textContent = `Balance owed: ${money(balance)} · Limit: ${money(limit)} · Available: ${money(available)}${ok ? '' : ' · Not enough credit for this sale.'}`;
    info.style.color = ok ? '' : 'var(--red)';
  }

  sel.addEventListener('change', updateInfo);
  newBtn.addEventListener('click', () => { wrap.hidden = !wrap.hidden; if (!wrap.hidden) $('#nc-name').focus(); });
  $('#nc-save').addEventListener('click', async () => {
    const err = $('#nc-error');
    err.textContent = '';
    const name = $('#nc-name').value.trim();
    const phone = normalizePhone($('#nc-phone').value);
    const creditLimit = Math.round(Number($('#nc-limit').value || 0));
    if (!name) { err.textContent = 'Enter the customer name.'; return; }
    if (!isValidPhone(phone)) { err.textContent = 'Enter a valid phone number (07XXXXXXXX or 01XXXXXXXX).'; return; }
    if (!Number.isFinite(creditLimit) || creditLimit < 0) { err.textContent = 'Credit limit must be zero or more.'; return; }
    try {
      const res = await api.customers.create({ name, phone, creditLimit });
      wrap.hidden = true;
      $('#nc-name').value = ''; $('#nc-phone').value = ''; $('#nc-limit').value = '0';
      await loadCustomers(res.customer.id);
      toast('Customer added.');
    } catch (e) { err.textContent = e.message || 'Could not save customer.'; }
  });

  await loadCustomers();
}

async function completeSale() {
  const errEl = $('#checkout-error');
  const showErr = (msg) => { errEl.textContent = msg; };
  const t = total();
  const extra = {};

  if (payMethod === 'cash') {
    const tendered = Math.round(Number($('#pay-cash').value));
    if (!Number.isFinite(tendered) || tendered < t) { showErr(`Cash received must be at least ${money(t)}.`); return; }
    extra.tendered = tendered;
  }

  if (payMethod === 'mpesa') {
    const phone = normalizePhone($('#pay-phone').value);
    if (!isValidPhone(phone)) { showErr('Enter a valid M-Pesa phone number, for example 0712345678.'); return; }
    extra.phone = phone;
  }

  if (payMethod === 'split') {
    const cashAmount = Math.max(0, Math.round(Number($('#pay-split-cash').value) || 0));
    const mpesaAmount = Math.max(0, Math.round(Number($('#pay-split-mpesa').value) || 0));
    const phone = normalizePhone($('#pay-phone').value);
    if (cashAmount + mpesaAmount !== t) { showErr(`Cash + M-Pesa must equal ${money(t)}.`); return; }
    if (mpesaAmount > 0 && !isValidPhone(phone)) { showErr('Enter a valid M-Pesa phone number for the M-Pesa portion.'); return; }
    extra.cashAmount = cashAmount;
    extra.mpesaAmount = mpesaAmount;
    extra.phone = phone;
  }

  if (payMethod === 'credit') {
    const customerId = String($('#pay-customer-id')?.value || '').trim();
    if (!customerId) { showErr('Select a customer for this credit sale.'); return; }
    const opt = $('#pay-customer-id').options[$('#pay-customer-id').selectedIndex];
    const balance = Number(opt?.dataset.balance || 0);
    const limit = Number(opt?.dataset.limit || 0);
    if (balance + t > limit) { showErr('This sale exceeds the customer\'s available credit.'); return; }
    extra.customerId = customerId;
    extra.customer = opt?.dataset.name || '';
    extra.phone = opt?.dataset.phone || '';
  }

  const user = getUser();
  try {
    const res = await api.sales.create({
      lines: cart.map((l) => ({
        productId: l.productId,
        qty: l.qty,
        lineDiscountType: l.lineDiscountType || 'amount',
        lineDiscountValue: l.lineDiscountValue || 0,
      })),
      discountType,
      discountValue,
      method: payMethod,
      extra,
      customerId: extra.customerId || '',
      cashierId: user?.id || '',
      cashierName: user?.name || 'Cashier',
    });

    cart = [];
    discountType = 'amount';
    discountValue = 0;
    $('#disc').value = '0';
    $('#disc-type').value = 'amount';
    await loadSellData();
    renderSell();
    await renderMySalesToday();
    document.dispatchEvent(new CustomEvent('till:sale-completed', { detail: { sale: res.sale } }));
    showReceipt(res.sale, true);
  } catch (err) {
    showErr(err.message || 'Could not complete the sale. Please try again.');
  }
}

function receiptText(sale) {
  const s = settings;
  const lines = [];
  lines.push(s.shopName || 'Till Shop');
  if (s.address) lines.push(s.address);
  if (s.phone) lines.push(`Tel: ${s.phone}`);
  if (s.kraPin) lines.push(`Tax PIN: ${s.kraPin}`);
  lines.push(`Receipt #${String(sale.receiptNo).padStart(4, '0')}`);
  lines.push(new Date(sale.at).toLocaleString('en-KE'));
  lines.push(`Cashier: ${sale.cashierName || ''}`);
  lines.push('------------------------');
  sale.lines.forEach((l) => {
    lines.push(`${fmtQty(l.qty)} x ${l.name} @ ${money(l.price)}`);
    lines.push(`  ${money(l.lineTotal)}`);
  });
  lines.push('------------------------');
  lines.push(`Subtotal: ${money(sale.sub)}`);
  if (sale.discount) lines.push(`Discount: -${money(sale.discount)}`);
  if (sale.tax) lines.push(`VAT: ${money(sale.tax)}`);
  lines.push(`TOTAL: ${money(sale.total)}`);
  lines.push(`Paid by: ${sale.method}`);
  if (sale.extra?.cashAmount !== undefined) lines.push(`Cash: ${money(sale.extra.cashAmount)} / M-Pesa: ${money(sale.extra.mpesaAmount)}`);
  if (sale.extra?.tendered !== undefined) lines.push(`Received: ${money(sale.extra.tendered)} Change: ${money(sale.extra.change || 0)}`);
  if (s.receiptFooter) lines.push(s.receiptFooter);
  return lines.join('\n');
}

export function showReceipt(sale, fresh) {
  const receiptNo = String(sale.receiptNo).padStart(4, '0');
  const method = { cash: 'Cash', mpesa: 'M-Pesa', credit: 'Credit', split: 'Split (Cash + M-Pesa)' }[sale.method] || sale.method;
  const when = new Date(sale.at).toLocaleString('en-KE');
  const statusBadge = sale.status && sale.status !== 'completed'
    ? `<p class="c"><span class="status ${esc(sale.status)}">${esc(sale.status.replace('_', ' '))}</span></p>`
    : '';
  const vatLine = sale.tax ? `<p><span>VAT${sale.taxRate ? ` (${fmtQty(sale.taxRate)}%)` : ''}</span><span>${money(sale.tax)}</span></p>` : '';
  const splitLines = (sale.method === 'split')
    ? `<p><span>Cash part</span><span>${money(sale.extra?.cashAmount || 0)}</span></p><p><span>M-Pesa part</span><span>${money(sale.extra?.mpesaAmount || 0)}</span></p>`
    : '';

  showDialog(`
    <div class="paper" id="slip">
      <h3>${esc(settings.shopName || 'Till Shop')}</h3>
      ${settings.address ? `<p class="c">${esc(settings.address)}</p>` : ''}
      ${settings.phone ? `<p class="c">Tel: ${esc(settings.phone)}</p>` : ''}
      ${settings.kraPin ? `<p class="c">Tax PIN: ${esc(settings.kraPin)}</p>` : ''}
      <p class="c">Receipt #${esc(receiptNo)}</p>
      <p class="c">${esc(when)}</p>
      <p class="c">Cashier: ${esc(sale.cashierName || 'Cashier')}</p>
      ${statusBadge}
      <hr>
      ${sale.lines.map((l) => `
        <p><span>${esc(fmtQty(l.qty))} Ã— ${esc(l.name)}${l.lineDiscount ? ` (disc ${money(l.lineDiscount)})` : ''}</span><span>${money(l.lineTotal)}</span></p>
      `).join('')}
      <hr>
      <p><span>Subtotal</span><span>${money(sale.sub)}</span></p>
      ${sale.discount ? `<p><span>Discount${sale.discountType === 'percent' ? ` (${fmtQty(sale.discountValue)}%)` : ''}</span><span>−${money(sale.discount)}</span></p>` : ''}
      ${vatLine}
      <p><b>Total</b><b>${money(sale.total)}</b></p>
      <p><span>Paid by</span><span>${esc(method)}</span></p>
      ${splitLines}
      ${sale.extra?.tendered !== undefined ? `<p><span>Received</span><span>${money(sale.extra.tendered)}</span></p><p><span>Change</span><span>${money(sale.extra.change || 0)}</span></p>` : ''}
      ${sale.extra?.phone && sale.method !== 'split' ? `<p><span>Phone</span><span>${esc(sale.extra.phone)}</span></p>` : ''}
      ${sale.extra?.phone && sale.method === 'split' ? `<p><span>M-Pesa phone</span><span>${esc(sale.extra.phone)}</span></p>` : ''}
      ${sale.extra?.customer ? `<p><span>On credit</span><span>${esc(sale.extra.customer)}</span></p>` : ''}
      ${sale.voidReason ? `<p><span>Void reason</span><span>${esc(sale.voidReason)}</span></p>` : ''}
      ${sale.refundOf ? `<p><span>Refund for</span><span>Receipt #${esc(String(sale.extra?.originalReceiptNo || ''))}</span></p>` : ''}
      <hr>
      <p class="c">${esc(settings.receiptFooter || 'Thank you. Karibu again.')}</p>
    </div>
    <div class="receipt-actions">
      <button type="button" class="alt" id="receipt-print">Download as PDF / Print</button>
      <button type="button" class="alt" id="receipt-wa">WhatsApp</button>
      <button type="button" class="go" id="receipt-close">${fresh ? 'New sale' : 'Close'}</button>
    </div>
  `);

  $('#receipt-print').addEventListener('click', () => window.print());
  $('#receipt-wa').addEventListener('click', () => {
    const text = receiptText(sale);
    const url = 'https://wa.me/?text=' + encodeURIComponent(text);
    window.open(url, '_blank', 'noopener');
  });
  $('#receipt-close').addEventListener('click', () => { closeDialog(); $('#q')?.focus(); });
}

export async function renderMySalesToday() {
  const panel = $('#my-sales');
  const user = getUser();
  if (!panel || !user) return;
  const show = user.role === 'cashier';
  panel.hidden = !show;
  if (!show) return;

  const { sales } = await api.sales.list();
  const mineToday = sales
    .filter((s) => s.cashierId === user.id && s.day === todayKey() && s.status !== 'voided')
    .sort((a, b) => new Date(b.at) - new Date(a.at));

  const totalSum = mineToday.filter((s) => s.status === 'completed' || s.status === 'partial_refund').reduce((sum, s) => sum + s.total, 0);
  $('#my-sales-summary').textContent = mineToday.length
    ? `${mineToday.length} sale${mineToday.length === 1 ? '' : 's'} · ${money(totalSum)} total`
    : 'No completed sales yet today.';

  $('#my-sales-rows').innerHTML = mineToday.length ? mineToday.map((s) => `
    <tr>
      <td>#${esc(String(s.receiptNo).padStart(4, '0'))}</td>
      <td>${esc(fmtTime(s.at))}</td>
      <td>${esc(String(s.lines.reduce((a, l) => a + Number(l.qty), 0)))}</td>
      <td>${esc(s.method)}</td>
      <td class="n">${money(s.total)}</td>
      <td><button type="button" class="ghost" data-sale-id="${esc(s.id)}">View</button></td>
    </tr>
  `).join('') : '<tr><td colspan="6">No sales yet today.</td></tr>';
}

export function bindSellEvents() {
  bindEvents();
  // Bound here as well so Hold/Recall still work even if bindEvents changes.
  $('#hold-sale')?.addEventListener('click', holdCurrentSale);
  $('#recall-sale')?.addEventListener('click', openRecallDialog);
  $('#my-sales-rows').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-sale-id]');
    if (!btn) return;
    const { sales } = await api.sales.list();
    const sale = sales.find((s) => s.id === btn.dataset.saleId);
    if (sale) showReceipt(sale, false);
  });
}

export function setNextReceipt(no) { nextReceipt = no; }
