import { api } from './api.js';
import { $, $$, esc, money, todayKey } from './utils.js';
import { toast, showDialog, closeDialog } from './ui.js';
import { getUser, can } from './auth.js';

let products = [];
let movements = [];
let purchases = [];

function fmtQty(qty) {
  const n = Number(qty);
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(3))).replace(/\.?0+$/, '');
}

function fmtDateTime(ts) {
  return new Date(ts).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d - today) / 86400000);
}

function isWeightedUnit(unit) {
  return ['kg', 'litre', 'l', 'g', 'ml'].includes(String(unit || '').toLowerCase());
}

export async function loadStock() {
  const [pRes, mRes, puRes] = await Promise.all([api.products.list(), api.stockMovements.list(), api.purchases.list()]);
  products = pRes.products;
  movements = mRes.movements || [];
  purchases = puRes.purchases || [];
}

export function renderStock() {
  renderProducts();
  renderLowStock();
  renderExpiring();
  renderMovements();
  renderPurchases();
  const form = $('#add');
  if (form) form.hidden = !can('manageStock');
}

function activeProducts() { return products.filter((p) => !p.archived); }

function renderProducts() {
  const tbody = $('#rows');
  const list = activeProducts();
  tbody.innerHTML = list.length ? list.map((p) => {
    const low = Number(p.stock) <= Number(p.reorderLevel ?? 5);
    const tag = Number(p.stock) <= 0 ? '<span class="tag low">Out</span>' : (low ? '<span class="tag low">Low</span>' : '');
    const expDays = daysUntil(p.expiryDate);
    const expTag = expDays === null ? '<span class="muted">—</span>'
      : expDays < 0 ? `<span class="tag low">Expired</span>`
      : expDays <= 30 ? `<span class="tag low">${expDays}d</span>`
      : esc(p.expiryDate);
    return `<tr>
      <td>${esc(p.name)}${p.supplier ? `<br><small class="muted">${esc(p.supplier)}</small>` : ''}</td>
      <td class="n">${esc(p.barcode)}</td>
      <td>${esc(p.category)}</td>
      <td>${esc(p.unit || 'piece')}</td>
      <td class="n">${money(p.buyingPrice || 0)}</td>
      <td class="n">${money(p.price)}</td>
      <td class="n">${esc(fmtQty(p.stock))} ${tag}</td>
      <td>${expTag}</td>
      <td>
        ${can('manageStock') ? `<div class="table-actions">
          <button type="button" class="ghost" data-edit="${esc(String(p.id))}">Edit</button>
          <button type="button" class="ghost" data-adjust="${esc(String(p.id))}">Adjust</button>
          <button type="button" class="ghost danger-link" data-archive="${esc(String(p.id))}">Archive</button>
        </div>` : ''}
      </td>
    </tr>`;
  }).join('') : '<tr><td colspan="9">No products yet. Add your first item above.</td></tr>';
}

function renderLowStock() {
  const list = activeProducts().filter((p) => Number(p.stock) <= Number(p.reorderLevel ?? 5))
    .sort((a, b) => Number(a.stock) - Number(b.stock));
  $('#low-stock-list').innerHTML = list.length ? list.map((p) => `
    <div class="panel-item">
      <div><strong>${esc(p.name)}</strong><small>${esc(fmtQty(p.stock))} ${esc(p.unit || 'piece')} left · reorder at ${esc(fmtQty(p.reorderLevel))}</small></div>
      <span class="tag low">${Number(p.stock) <= 0 ? 'Out' : 'Low'}</span>
    </div>
  `).join('') : '<p class="muted">No low-stock items.</p>';
}

function renderExpiring() {
  const list = activeProducts().map((p) => ({ ...p, days: daysUntil(p.expiryDate) }))
    .filter((p) => p.days !== null && p.days <= 30)
    .sort((a, b) => a.days - b.days);
  $('#expiring-list').innerHTML = list.length ? list.map((p) => `
    <div class="panel-item">
      <div><strong>${esc(p.name)}</strong><small>${esc(p.expiryDate)}${p.supplier ? ` · ${esc(p.supplier)}` : ''}</small></div>
      <span class="tag low">${p.days < 0 ? 'Expired' : `${p.days}d`}</span>
    </div>
  `).join('') : '<p class="muted">No items expiring in the next 30 days.</p>';
}

function renderMovements() {
  const list = movements.slice(0, 12);
  $('#movement-rows').innerHTML = list.length ? list.map((m) => `
    <tr>
      <td>${esc(fmtDateTime(m.at))}</td>
      <td>${esc(m.productName)}</td>
      <td>${esc(m.type)}</td>
      <td class="n" style="color:${m.qtyChange < 0 ? 'var(--red)' : 'var(--ok)'}">${m.qtyChange > 0 ? '+' : ''}${esc(fmtQty(m.qtyChange))}</td>
      <td class="n">${esc(fmtQty(m.afterStock))}</td>
      <td>${esc(m.reason || m.note || '')}</td>
    </tr>
  `).join('') : '<tr><td colspan="6" class="muted">No stock movements yet.</td></tr>';
}

function renderPurchases() {
  const list = purchases.slice(0, 8);
  $('#purchase-rows').innerHTML = list.length ? list.map((p) => `
    <tr>
      <td>${esc(fmtDateTime(p.at))}</td>
      <td>${esc(p.supplier)}</td>
      <td>${esc(String(p.lines.length))}</td>
      <td class="n">${money(p.totalCost)}</td>
    </tr>
  `).join('') : '<tr><td colspan="4" class="muted">No purchases recorded yet.</td></tr>';
}

function showStockError(message) { $('#stock-error').textContent = message || ''; }

function readImageAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    if (!file.type.startsWith('image/')) return reject(new Error('Please choose an image file.'));
    if (file.size > 300 * 1024) return reject(new Error('Image is too large. Use an image under 300 KB.'));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the image file.'));
    reader.readAsDataURL(file);
  });
}

export function bindStockEvents() {
  $('#rows').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit]');
    const adjustBtn = e.target.closest('[data-adjust]');
    const archiveBtn = e.target.closest('[data-archive]');
    if (editBtn) {
      const p = products.find((x) => String(x.id) === String(editBtn.dataset.edit));
      if (p) openEditDialog(p);
    }
    if (adjustBtn) {
      const p = products.find((x) => String(x.id) === String(adjustBtn.dataset.adjust));
      if (p) openAdjustDialog(p);
    }
    if (archiveBtn) {
      const p = products.find((x) => String(x.id) === String(archiveBtn.dataset.archive));
      if (p) archiveProduct(p);
    }
  });

  $('#add').addEventListener('submit', async (e) => {
    e.preventDefault();
    showStockError('');
    if (!can('manageStock')) { showStockError('You do not have permission to add items.'); return; }
    const form = e.target;
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    const barcode = String(fd.get('barcode') || '').trim();
    const category = String(fd.get('category') || '').trim();
    const unit = String(fd.get('unit') || 'piece').trim().toLowerCase();
    const buyingPrice = Number(fd.get('buyingPrice') || 0);
    const price = Number(fd.get('price'));
    const stock = Number(fd.get('stock') || 0);
    const reorderLevel = Number(fd.get('reorderLevel') || 0);
    const expiryDate = String(fd.get('expiryDate') || '').trim();
    const supplier = String(fd.get('supplier') || '').trim();
    const imageFile = fd.get('image');

    if (!name) return showStockError('Enter the item name.');
    if (!barcode) return showStockError('Enter a barcode or item code.');
    if (!category) return showStockError('Enter a category.');
    if (!['piece', 'kg', 'litre'].includes(unit)) return showStockError('Choose a valid unit.');
    if (!Number.isFinite(buyingPrice) || buyingPrice < 0 || !Number.isInteger(buyingPrice)) return showStockError('Buying price must be a whole number (0 or more).');
    if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(price)) return showStockError('Selling price must be a whole number greater than zero.');
    if (!Number.isFinite(stock) || stock < 0) return showStockError('Stock must be zero or more.');
    if (!isWeightedUnit(unit) && !Number.isInteger(stock)) return showStockError('Whole-unit items must use whole-number stock.');
    if (!Number.isFinite(reorderLevel) || reorderLevel < 0 || !Number.isInteger(reorderLevel)) return showStockError('Reorder level must be a whole number (0 or more).');
    if (expiryDate && Number.isNaN(new Date(expiryDate + 'T00:00:00').getTime())) return showStockError('Enter a valid expiry date.');

    try {
      const image = imageFile && imageFile.size ? await readImageAsDataUrl(imageFile) : '';
      await api.products.create({ name, barcode, category, unit, buyingPrice, price, stock, reorderLevel, expiryDate, supplier, image });
      form.reset();
      await loadStock();
      renderStock();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      toast('Product added.');
    } catch (err) {
      showStockError(err.message || 'Could not add the product.');
    }
  });

  $('#stock-export').addEventListener('click', exportCsv);
  $('#stock-import').addEventListener('change', importCsvFile);
  $('#stock-take-btn').addEventListener('click', openStockTake);
  $('#stock-purchase-btn').addEventListener('click', () => openPurchaseDialog());
  $('#low-stock-purchase').addEventListener('click', () => {
    const low = activeProducts().filter((p) => Number(p.stock) <= Number(p.reorderLevel ?? 5));
    openPurchaseDialog(low);
  });
}

function openEditDialog(product) {
  showDialog(`
    <h2 id="dlg-title">Edit product</h2>
    <form id="edit-product-form" novalidate>
      <label for="ep-name">Name</label><input id="ep-name" value="${esc(product.name)}" required>
      <label for="ep-barcode">Barcode</label><input id="ep-barcode" value="${esc(product.barcode)}" required>
      <label for="ep-category">Category</label><input id="ep-category" value="${esc(product.category)}" required>
      <label for="ep-unit">Unit</label>
      <select id="ep-unit" style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card)">
        <option value="piece" ${product.unit==='piece'?'selected':''}>piece</option>
        <option value="kg" ${product.unit==='kg'?'selected':''}>kg</option>
        <option value="litre" ${product.unit==='litre'?'selected':''}>litre</option>
      </select>
      <label for="ep-buy">Buying price (KSh)</label><input id="ep-buy" type="number" min="0" step="1" inputmode="numeric" value="${esc(String(product.buyingPrice||0))}">
      <label for="ep-price">Selling price (KSh)</label><input id="ep-price" type="number" min="1" step="1" inputmode="numeric" value="${esc(String(product.price||0))}">
      <label for="ep-reorder">Reorder level</label><input id="ep-reorder" type="number" min="0" step="1" inputmode="numeric" value="${esc(String(product.reorderLevel||0))}">
      <label for="ep-expiry">Expiry date</label><input id="ep-expiry" type="date" value="${esc(product.expiryDate||'')}">
      <label for="ep-supplier">Supplier</label><input id="ep-supplier" value="${esc(product.supplier||'')}">
      <label for="ep-image">Replace image (optional)</label><input id="ep-image" type="file" accept="image/*">
      <p class="err" id="edit-product-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="edit-product-cancel">Cancel</button>
        <button type="submit" class="go">Save changes</button>
      </div>
    </form>
  `);
  $('#edit-product-cancel').addEventListener('click', closeDialog);
  $('#edit-product-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#edit-product-error');
    const name = $('#ep-name').value.trim();
    const barcode = $('#ep-barcode').value.trim();
    const category = $('#ep-category').value.trim();
    const unit = $('#ep-unit').value;
    const buyingPrice = Number($('#ep-buy').value);
    const price = Number($('#ep-price').value);
    const reorderLevel = Number($('#ep-reorder').value);
    const expiryDate = $('#ep-expiry').value;
    const supplier = $('#ep-supplier').value.trim();
    if (!name || !barcode || !category) { errEl.textContent = 'Name, barcode and category are required.'; return; }
    if (!Number.isInteger(buyingPrice) || buyingPrice < 0) { errEl.textContent = 'Buying price must be a whole number (0 or more).'; return; }
    if (!Number.isInteger(price) || price <= 0) { errEl.textContent = 'Selling price must be a whole number greater than zero.'; return; }
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) { errEl.textContent = 'Reorder level must be a whole number (0 or more).'; return; }
    try {
      const file = $('#ep-image').files[0];
      const image = file ? await readImageAsDataUrl(file) : product.image || '';
      await api.products.update(product.id, { name, barcode, category, unit, buyingPrice, price, reorderLevel, expiryDate, supplier, image });
      closeDialog();
      await loadStock(); renderStock();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      toast('Product updated.');
    } catch (err) { errEl.textContent = err.message || 'Could not update product.'; }
  });
}

function openAdjustDialog(product) {
  showDialog(`
    <h2 id="dlg-title">Adjust stock</h2>
    <p style="margin:0;color:var(--mute)">${esc(product.name)} · Current: ${esc(fmtQty(product.stock))} ${esc(product.unit||'piece')}</p>
    <form id="adjust-form" novalidate>
      <label for="adj-qty">Quantity change</label>
      <input id="adj-qty" type="number" step="any" inputmode="decimal" placeholder="e.g. -2 for damage, 3 for correction">
      <label for="adj-reason">Reason</label>
      <select id="adj-reason" style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card)">
        <option value="">Select reason</option>
        <option value="Damage">Damage</option>
        <option value="Theft">Theft / missing</option>
        <option value="Count correction">Count correction</option>
        <option value="Expired">Expired / disposed</option>
        <option value="Other">Other</option>
      </select>
      <label for="adj-note">Note (optional)</label>
      <input id="adj-note" placeholder="Details">
      <p class="err" id="adjust-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="adjust-cancel">Cancel</button>
        <button type="submit" class="go">Save adjustment</button>
      </div>
    </form>
  `);
  $('#adjust-cancel').addEventListener('click', closeDialog);
  $('#adjust-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const qtyChange = Number($('#adj-qty').value);
    const reason = $('#adj-reason').value;
    const note = $('#adj-note').value.trim();
    const errEl = $('#adjust-error');
    if (!Number.isFinite(qtyChange) || qtyChange === 0) { errEl.textContent = 'Enter a quantity change (negative for loss, positive for gain).'; return; }
    if (!isWeightedUnit(product.unit) && !Number.isInteger(qtyChange)) { errEl.textContent = 'This item uses whole-number quantities.'; return; }
    if (!reason) { errEl.textContent = 'Select a reason for the adjustment.'; return; }
    try {
      const user = getUser();
      await api.products.adjust({ id: product.id, qtyChange, reason, note, actorId: user?.id || '', actorName: user?.name || '' });
      closeDialog();
      await loadStock(); renderStock();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      toast('Stock adjustment saved.');
    } catch (err) { errEl.textContent = err.message || 'Could not save adjustment.'; }
  });
}

async function archiveProduct(product) {
  if (!can('manageStock')) return;
  const ok = window.confirm(`Archive ${product.name}? It will be hidden from selling but kept for history.`);
  if (!ok) return;
  try {
    await api.products.archive(product.id, true);
    await loadStock(); renderStock();
    document.dispatchEvent(new CustomEvent('till:products-changed'));
    toast('Product archived.');
  } catch (err) { toast(err.message || 'Could not archive product.'); }
}

function openPurchaseDialog(prefillProducts = []) {
  const opts = activeProducts().map((p) => `<option value="${esc(String(p.id))}">${esc(p.name)} (${esc(p.barcode)})</option>`).join('');
  const prefill = prefillProducts.length ? prefillProducts : [];
  const lineRow = (p) => {
    const prod = p || activeProducts()[0];
    if (!prod) return '';
    return `<div class="purchase-line" style="display:grid;grid-template-columns:1.4fr .6fr .7fr auto;gap:8px;align-items:end;margin-bottom:8px">
      <label><span style="display:block;font-size:12px;color:var(--mute)">Product</span>
        <select class="pl-product" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card)">${activeProducts().map((x)=>`<option value="${esc(String(x.id))}" ${String(x.id)===String(prod.id)?'selected':''}>${esc(x.name)}</option>`).join('')}</select>
      </label>
      <label><span style="display:block;font-size:12px;color:var(--mute)">Qty</span><input class="pl-qty" type="number" min="0.001" step="any" value="${esc(String(Math.max(1, (prod.reorderLevel||5) - Number(prod.stock||0))))}" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card)"></label>
      <label><span style="display:block;font-size:12px;color:var(--mute)">Buying price</span><input class="pl-buy" type="number" min="0" step="1" value="${esc(String(prod.buyingPrice||0))}" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card)"></label>
      <button type="button" class="ghost pl-remove">Remove</button>
    </div>`;
  };

  if (!activeProducts().length) { toast('Add a product before recording a purchase.'); return; }

  showDialog(`
    <h2 id="dlg-title">Receive purchase</h2>
    <p style="margin:0;color:var(--mute)">Record stock received from a supplier. Buying price and stock will be updated.</p>
    <form id="purchase-form" novalidate>
      <label for="pu-supplier">Supplier</label>
      <input id="pu-supplier" placeholder="Supplier name" required>
      <label for="pu-ref">Reference (optional)</label>
      <input id="pu-ref" placeholder="Invoice / delivery note">
      <div style="margin-top:10px;margin-bottom:6px;font-weight:500">Items</div>
      <div id="purchase-lines">${(prefill.length ? prefill : [activeProducts()[0]]).map(lineRow).join('')}</div>
      <button type="button" class="mini-btn" id="pu-add-line">Add item</button>
      <p class="err" id="purchase-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="pu-cancel">Cancel</button>
        <button type="submit" class="go">Save purchase</button>
      </div>
    </form>
  `);

  $('#pu-cancel').addEventListener('click', closeDialog);
  $('#pu-add-line').addEventListener('click', () => {
    $('#purchase-lines').insertAdjacentHTML('beforeend', lineRow(activeProducts()[0]));
  });
  $('#purchase-lines').addEventListener('click', (e) => {
    const btn = e.target.closest('.pl-remove');
    if (!btn) return;
    const row = btn.closest('.purchase-line');
    if ($('#purchase-lines').querySelectorAll('.purchase-line').length <= 1) { toast('A purchase needs at least one item.'); return; }
    row?.remove();
  });
  $('#purchase-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#purchase-error');
    const supplier = $('#pu-supplier').value.trim();
    if (!supplier) { errEl.textContent = 'Enter the supplier name.'; return; }
    const lines = [...$('#purchase-lines').querySelectorAll('.purchase-line')].map((row) => ({
      productId: row.querySelector('.pl-product').value,
      qty: Number(row.querySelector('.pl-qty').value),
      buyingPrice: Number(row.querySelector('.pl-buy').value),
    }));
    for (const l of lines) {
      if (!l.productId) { errEl.textContent = 'Select a product for each line.'; return; }
      if (!Number.isFinite(l.qty) || l.qty <= 0) { errEl.textContent = 'Each quantity must be greater than zero.'; return; }
      if (!Number.isFinite(l.buyingPrice) || l.buyingPrice < 0 || !Number.isInteger(l.buyingPrice)) { errEl.textContent = 'Buying price must be a whole number (0 or more).'; return; }
    }
    try {
      const user = getUser();
      await api.purchases.create({ supplier, reference: $('#pu-ref').value.trim(), note: '', lines, actorId: user?.id || '', actorName: user?.name || '' });
      closeDialog();
      await loadStock(); renderStock();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      toast('Purchase received and stock updated.');
    } catch (err) { errEl.textContent = err.message || 'Could not save purchase.'; }
  });
}

function openStockTake() {
  const list = activeProducts();
  if (!list.length) { toast('No products to count.'); return; }
  showDialog(`
    <h2 id="dlg-title">Stock take</h2>
    <p style="margin:0;color:var(--mute)">Enter the counted quantity for each item. Differences will be logged as count corrections.</p>
    <form id="stocktake-form" novalidate>
      <div style="max-height:50vh;overflow:auto;margin-top:10px;display:grid;gap:8px">
        ${list.map((p) => `
          <div style="display:grid;grid-template-columns:1.4fr .6fr .6fr .6fr;gap:8px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:8px">
            <div><strong>${esc(p.name)}</strong><br><small class="muted">${esc(p.barcode)}</small></div>
            <div><small class="muted">System</small><div>${esc(fmtQty(p.stock))}</div></div>
            <label><small class="muted">Counted</small><input data-st-id="${esc(String(p.id))}" data-st-system="${esc(String(p.stock))}" type="number" min="0" step="any" value="${esc(String(p.stock))}" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card)"></label>
            <div><small class="muted">Difference</small><div class="st-diff" data-diff-for="${esc(String(p.id))}">0</div></div>
          </div>
        `).join('')}
      </div>
      <p class="err" id="stocktake-error" role="alert" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="alt" id="st-cancel">Cancel</button>
        <button type="submit" class="go">Apply corrections</button>
      </div>
    </form>
  `);

  const updateDiffs = () => {
    $$('#stocktake-form [data-st-id]').forEach((input) => {
      const sys = Number(input.dataset.stSystem);
      const counted = Number(input.value);
      const diff = (Number.isFinite(counted) ? counted : sys) - sys;
      const el = $(`[data-diff-for="${CSS.escape(input.dataset.stId)}"]`, $('#stocktake-form'));
      if (el) {
        el.textContent = (diff > 0 ? '+' : '') + fmtQty(Math.round(diff * 1000) / 1000);
        el.style.color = diff === 0 ? '' : (diff < 0 ? 'var(--red)' : 'var(--ok)');
      }
    });
  };
  $('#stocktake-form').addEventListener('input', updateDiffs);
  updateDiffs();
  $('#st-cancel').addEventListener('click', closeDialog);
  $('#stocktake-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#stocktake-error');
    const inputs = [...$('#stocktake-form').querySelectorAll('[data-st-id]')];
    const changes = [];
    for (const input of inputs) {
      const id = input.dataset.stId;
      const system = Number(input.dataset.stSystem);
      const counted = Number(input.value);
      if (!Number.isFinite(counted) || counted < 0) { errEl.textContent = 'Counted stock must be zero or more.'; return; }
      const diff = Math.round((counted - system) * 1000) / 1000;
      if (diff !== 0) changes.push({ id, diff });
    }
    if (!changes.length) { closeDialog(); toast('No differences to apply.'); return; }
    const ok = window.confirm(`Apply ${changes.length} stock correction(s)?`);
    if (!ok) return;
    try {
      const user = getUser();
      for (const c of changes) {
        await api.products.adjust({ id: c.id, qtyChange: c.diff, reason: 'Count correction', note: 'Stock take', actorId: user?.id || '', actorName: user?.name || '' });
      }
      closeDialog();
      await loadStock(); renderStock();
      document.dispatchEvent(new CustomEvent('till:products-changed'));
      toast(`Stock take applied (${changes.length} correction${changes.length === 1 ? '' : 's'}).`);
    } catch (err) { errEl.textContent = err.message || 'Could not apply stock take.'; }
  });
}

function toCsvValue(value) {
  const s = String(value ?? '');
  if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

async function exportCsv() {
  const { products: list } = await api.products.exportAll();
  const cols = ['name','barcode','category','unit','buyingPrice','price','stock','reorderLevel','expiryDate','supplier','archived'];
  const lines = [cols.join(',')];
  list.forEach((p) => lines.push(cols.map((c) => toCsvValue(p[c])).join(',')));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `till-products-${todayKey()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toast('Products exported to CSV.');
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { cur += '"'; i++; }
      else if (ch === '"') { inQuotes = false; }
      else { cur += ch; }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
      else { cur += ch; }
    }
  }
  if (cur.length || row.length) { row.push(cur.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

async function importCsvFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const rows = parseCsv(text);
    if (rows.length < 2) { toast('CSV file has no data rows.'); return; }
    const headers = rows[0].map((h) => String(h).trim());
    const items = rows.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, i) => { obj[h] = r[i] ?? ''; });
      return obj;
    });
    const res = await api.products.importRows({ rows: items });
    await loadStock(); renderStock();
    document.dispatchEvent(new CustomEvent('till:products-changed'));
    const errMsg = res.errors.length ? ` ${res.errors.length} row(s) skipped.` : '';
    toast(`Import done: ${res.created} created, ${res.updated} updated.${errMsg}`);
    if (res.errors.length) console.warn('CSV import errors', res.errors);
  } catch (err) {
    toast(err.message || 'Could not import CSV.');
  }
}
